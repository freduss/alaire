// Estado de la emisión: lo que suena, la fila, el historial y cuándo habla el locutor.
// Vive en el servidor para que sobreviva a recargas del panel y para que otras partes
// (por ejemplo las respuestas de WhatsApp) sepan qué está al aire.
// El navegador solo reproduce: pide la siguiente canción y avisa cuándo preparar el guion.
//
// La música de rotación sale del programa en curso (programacion.ts); si no hay programa,
// de toda la fonoteca. Las peticiones y lo que agrega el operador se respetan siempre.
// Las tandas comerciales (pauta.ts) se meten al frente de la fila cuando toca; antes de un anuncio el locutor no habla.
import type { ArchivoJson } from "./almacen.ts";
import { normalizar, type Biblioteca } from "./biblioteca.ts";
import { enCarpeta, type Programador, type Reloj } from "./programacion.ts";
import {
  VALORES_CADA_N,
  type CadaN,
  type Cancion,
  type FotoEmision,
  type Guion,
  type ItemCola,
  type Mensaje,
  type PeticionGuion,
  type Plan,
  type ProgramaInfo,
  type RespuestaSiguiente,
  type ResultadoPeticion,
  type TipoIntervencion,
} from "./tipos.ts";

const TAM_COLA = 6;
const MAX_HISTORIAL = 100;
const MAX_MENSAJES_POR_INTERVENCION = 3;

/** Lo que se guarda en disco. */
export interface EstadoGuardado {
  actual: ItemCola | null;
  cola: ItemCola[];
  historial: ItemCola[];
  desdeIntervencion: number;
  cadaN: CadaN;
  uid: number;
  programaAnunciado?: string | null;
  horaAnunciada?: string | null;
  /** Por dónde va la secuencia del reloj de formato, y de qué reloj. */
  posReloj?: number;
  relojId?: string | null;
  /** Hora ("AAAA-MM-DD HH") en que ya salió la identificación del reloj. */
  horaIdentificada?: string | null;
}

export interface DependenciasEmision {
  musica: Biblioteca;
  /** Las cortinillas que pone el reloj de formato. */
  cortinillas: Biblioteca;
  programador: Programador;
  /** Devuelve los mensajes actuales. */
  mensajes: () => readonly Mensaje[];
  /** Escribe un guion. Nunca debe rechazar: si falla, devuelve una plantilla. */
  guion: (peticion: PeticionGuion) => Promise<Guion>;
  archivo: ArchivoJson<EstadoGuardado>;
  alCambiar?: (foto: FotoEmision) => void;
  /** Se llama cuando empieza a sonar una petición (para avisarle al oyente). */
  alSonarPeticion?: (item: ItemCola) => void;
  /** Se llama cuando empieza a sonar algo, con lo que dijo el locutor antes (para la bitácora). */
  alSonar?: (item: ItemCola, plan: Plan | null) => void;
  /** Si toca tanda comercial, sus anuncios (sin uid); si no, []. */
  tanda?: () => Array<Omit<ItemCola, "uid">>;
  /** Hora y temperatura al momento de salir al aire: locuciones grabadas (`partes`) y el texto por si no hay. */
  horaYClima?: () => { partes: string[]; texto: string };
  /** Minutos antes de que una canción pueda volver a pedirse. */
  minutosRepetirCancion?: number;
  /** Reloj; se puede cambiar en pruebas. */
  ahora?: () => Date;
}

/** Qué decirle al locutor sobre una petición que no se formó en la fila. */
const NOTA_PETICION: Partial<Record<ResultadoPeticion["estado"], (quien: string, pedida: string) => string>> = {
  no_encontrada: (q, p) => `${q} pidió ${p}, pero no la tenemos en la fonoteca; discúlpate brevemente.`,
  ya_en_fila: (q, p) => `${q} pidió ${p}, que ya está en la fila; dile que ya viene.`,
  sono_hace_poco: (q, p) => `${q} pidió ${p}, pero sonó hace poco; dile que la pondremos más tarde.`,
  limite: (q) => `${q} pidió otra canción, pero ya tiene una petición reciente; lee su mensaje sin prometer la canción.`,
};

/** Un guion con el contexto para el que se escribió. */
interface PlanEscrito {
  plan: Plan;
  programa: string | null;
  claveHora: string;
}

interface Preparado {
  /** uid de la canción que el guion presenta. */
  siguienteUid: number | undefined;
  programa: string | null;
  claveHora: string;
  promesa: Promise<PlanEscrito | null>;
}

const esCadaN = (n: unknown): n is CadaN => VALORES_CADA_N.includes(n as CadaN);
/** Lo que eligió la rotación (música y cortinillas del reloj): se rehace al cambiar de programa. */
const esRotacion = (c: ItemCola) => c.fuente === "rotacion" || c.fuente === "cortinilla" || c.fuente === "hora" || (!c.fuente && !c.msgId);
/** Anuncios, eventos programados, cortinillas y la hora: no son música (no cuentan como lugares de la fila ni separan artistas, y antes de ellos no habla el locutor). */
const noEsMusica = (c: ItemCola | null | undefined) => c?.fuente === "anuncio" || c?.fuente === "evento" || c?.fuente === "cortinilla" || c?.fuente === "hora";
/** Hora y temperatura en la fila; las locuciones se eligen hasta que sale al aire, para que la hora sea la de ese momento. */
const HORA = { id: "hora", artista: "", titulo: "Hora y temperatura", url: "", fuente: "hora" } as const;
const al = <T>(arr: readonly T[]): T | undefined => arr[Math.floor(Math.random() * arr.length)];

export class Emision {
  readonly #d: DependenciasEmision;
  readonly #ahora: () => Date;

  alAire = false;
  /** Programa en curso según el horario. */
  programa: ProgramaInfo | null = null;
  #cancionesPrograma: Cancion[] = [];
  actual: ItemCola | null = null;
  cola: ItemCola[] = [];
  historial: ItemCola[] = [];
  desdeIntervencion = 0;
  cadaN: CadaN = 2;
  #uid = 0;
  /** Último programa y hora que el locutor presentó, para no repetirlos. */
  #programaAnunciado: string | null = null;
  #horaAnunciada: string | null = null;
  /** Reloj de formato en uso (del programa o de la rotación general) y por dónde va su secuencia. */
  #reloj: Reloj | null = null;
  #posReloj = 0;
  #relojId: string | null = null;
  #horaIdentificada: string | null = null;
  #ultimaCortinilla: string | null = null;

  #preparado: Preparado | null = null;
  #avanzando: Promise<RespuestaSiguiente> | null = null;

  constructor(dependencias: DependenciasEmision) {
    this.#d = dependencias;
    this.#ahora = dependencias.ahora ?? (() => new Date());
  }

  // ---------------------------------------------------------------- Persistencia

  async cargar(): Promise<void> {
    const d = await this.#d.archivo.leer();
    if (d) {
      this.cola = Array.isArray(d.cola) ? d.cola : [];
      this.historial = Array.isArray(d.historial) ? d.historial : [];
      this.desdeIntervencion = Number(d.desdeIntervencion) || 0;
      this.cadaN = esCadaN(d.cadaN) ? d.cadaN : 2;
      this.#uid = Number(d.uid) || 0;
      this.#programaAnunciado = d.programaAnunciado ?? null;
      this.#horaAnunciada = d.horaAnunciada ?? null;
      this.#posReloj = Number(d.posReloj) || 0;
      this.#relojId = d.relojId ?? null;
      this.#horaIdentificada = d.horaIdentificada ?? null;
      // Lo que sonaba al apagar vuelve al frente de la fila.
      if (d.actual) this.cola.unshift(d.actual);
    }
    // Quita canciones que ya no están en la carpeta.
    this.cola = this.cola.filter((c) => this.#d.musica.porId(c.id));
    // Si al apagar sonaba otro programa, su rotación sale de la fila.
    if (!this.revisarPrograma()) this.#rellenar();
  }

  #guardar(): void {
    this.#d.archivo.guardar({
      actual: this.actual,
      cola: this.cola,
      historial: this.historial.slice(0, 50),
      desdeIntervencion: this.desdeIntervencion,
      cadaN: this.cadaN,
      uid: this.#uid,
      programaAnunciado: this.#programaAnunciado,
      horaAnunciada: this.#horaAnunciada,
      posReloj: this.#posReloj,
      relojId: this.#relojId,
      horaIdentificada: this.#horaIdentificada,
    });
  }

  foto(): FotoEmision {
    return {
      alAire: this.alAire,
      programa: this.programa,
      actual: this.actual,
      cola: this.cola,
      historial: this.historial.slice(0, 30),
      cadaN: this.cadaN,
    };
  }

  #cambio(): void {
    this.#guardar();
    this.#d.alCambiar?.(this.foto());
  }

  // ---------------------------------------------------------------- Programa en curso

  /**
   * Revisa qué programa toca según la hora. Si cambió (o con `forzar`, por ejemplo al releer
   * la programación), quita de la fila la rotación del programa anterior y la vuelve a llenar.
   * Devuelve true si hubo cambio. Con `avisar`, los paneles reciben la foto aunque no haya cambio
   * (por ejemplo, si se editó el horario o la descripción del programa en curso).
   */
  revisarPrograma({ forzar = false, avisar = false } = {}): boolean {
    const enCurso = this.#d.programador.enCurso(this.#ahora());
    const nombre = enCurso?.info.nombre ?? null;
    const cambio = nombre !== (this.programa?.nombre ?? null);
    this.programa = enCurso?.info ?? null;
    this.#cancionesPrograma = enCurso?.canciones ?? [];
    this.#reloj = enCurso ? enCurso.reloj : this.#d.programador.relojGeneral;
    // Con otro reloj, su secuencia empieza desde el principio.
    if ((this.#reloj?.id ?? null) !== this.#relojId) {
      this.#relojId = this.#reloj?.id ?? null;
      this.#posReloj = 0;
    }
    if (!cambio && !forzar) {
      if (avisar) this.#cambio();
      return false;
    }
    this.cola = this.cola.filter((c) => !esRotacion(c) || (!forzar && (c.programa ?? null) === nombre));
    this.#rellenar();
    this.#cambio();
    return true;
  }

  // ---------------------------------------------------------------- Fila

  /** Minutos de tanda del reloj en uso (undefined = los de la pauta). */
  get minutosTanda(): number[] | undefined {
    return this.#reloj?.minutosTanda ?? undefined;
  }

  /** El reloj en uso tiene pasos de locutor: entonces el locutor habla donde dice el reloj y no "cada N canciones". */
  get #relojDirigeLocutor(): boolean {
    return Boolean(this.#reloj?.secuencia.some((p) => p.tipo === "locutor"));
  }

  /**
   * Llena la fila hasta TAM_COLA canciones. Sin reloj de formato: música al azar del programa.
   * Con reloj: sigue su secuencia (canciones del programa o de una carpeta, cortinillas y entradas del locutor).
   */
  #rellenar(): void {
    const programa = this.programa?.nombre ?? null;
    // Si el programa no tiene canciones (carpetas mal escritas), se usa toda la fonoteca.
    const usaPrograma = this.#cancionesPrograma.length > 0;
    const fuente = usaPrograma ? this.#cancionesPrograma : this.#d.musica.todas();
    if (!fuente.length) return;

    // Lo que sonó y lo que ya está en fila, en orden de emisión (lo más reciente al final).
    const secuencia = [...this.historial.slice(0, 30).reverse(), ...(this.actual ? [this.actual] : []), ...this.cola].filter((c) => !noEsMusica(c));
    const reloj = this.#reloj;
    // Los anuncios, eventos y cortinillas formados no cuentan como lugares de la fila.
    let canciones = this.cola.filter((c) => !noEsMusica(c)).length;
    let hablar = false;
    // Tope por si una secuencia solo tuviera cortinillas y locutor (la validación lo impide, pero no se arriesga).
    for (let vueltas = 0; canciones < TAM_COLA && vueltas < 200; vueltas++) {
      const paso = reloj ? reloj.secuencia[this.#posReloj++ % reloj.secuencia.length]! : { tipo: "cancion" as const, carpeta: "" };
      if (paso.tipo === "locutor") {
        hablar = true;
        continue;
      }
      if (paso.tipo === "hora") {
        this.cola.push({ ...HORA, uid: ++this.#uid, programa });
        continue;
      }
      if (paso.tipo === "cortinilla") {
        const j = this.#elegirCortinilla(paso.carpeta);
        if (j) this.cola.push({ ...j, uid: ++this.#uid, fuente: "cortinilla", programa });
        continue;
      }
      // Canción de una carpeta (categoría) o, si no tiene o está vacía, la música del programa.
      const categoria = paso.carpeta ? enCarpeta(this.#d.musica.todas(), paso.carpeta) : [];
      const c = this.#elegir(categoria.length ? categoria : fuente, secuencia);
      if (!c) return;
      const item: ItemCola = { ...c, uid: ++this.#uid, fuente: "rotacion", programa: usaPrograma ? programa : null };
      if (hablar) item.hablar = true;
      hablar = false;
      this.cola.push(item);
      secuencia.push(item);
      canciones++;
    }
  }

  /**
   * Elige una canción al azar entre las que menos rompen las reglas. Con pocas canciones no siempre se pueden
   * cumplir todas; lo más grave es duplicar en la fila, luego repetir una que sonó hace poco y al final repetir artista.
   */
  #elegir(fuente: readonly Cancion[], secuencia: readonly ItemCola[]): Cancion | undefined {
    const separacion = this.#d.programador.separacionArtista;
    const cuantasRecientes = Math.min(30, Math.floor(fuente.length / 2));
    const enFila = new Set(this.cola.map((c) => c.id));
    const recientes = new Set(secuencia.slice(-cuantasRecientes).map((c) => c.id));
    const artistas = secuencia.slice(-separacion).map((c) => normalizar(c.artista));
    const penalizacion = (c: Cancion) => {
      let p = 0;
      if (enFila.has(c.id)) p += 8;
      if (recientes.has(c.id)) p += 4;
      const artista = normalizar(c.artista);
      if (separacion && artista) {
        const distancia = artistas.length - artistas.lastIndexOf(artista);
        if (distancia <= artistas.length) p += distancia === 1 ? 2 : 1;
      }
      return p;
    };
    let mejores: Cancion[] = [];
    let minimo = Infinity;
    for (const c of fuente) {
      const p = penalizacion(c);
      if (p < minimo) [minimo, mejores] = [p, [c]];
      else if (p === minimo) mejores.push(c);
    }
    // Con pocas opciones, primero el artista con más canciones disponibles: así sus repeticiones
    // quedan espaciadas y no se acorrala al final. Con muchas opciones se elige al azar, para no
    // favorecer a los artistas con más canciones.
    const disponibles = fuente.filter((x) => !enFila.has(x.id) && !recientes.has(x.id));
    if (disponibles.length <= TAM_COLA * 2) {
      const porArtista = new Map<string, number>();
      for (const x of disponibles) porArtista.set(normalizar(x.artista), (porArtista.get(normalizar(x.artista)) ?? 0) + 1);
      const cuenta = (x: Cancion) => porArtista.get(normalizar(x.artista)) ?? 0;
      const maximo = Math.max(...mejores.map(cuenta));
      mejores = mejores.filter((x) => cuenta(x) === maximo);
    }
    return al(mejores);
  }

  /** Una cortinilla de `carpeta` (subcarpeta o archivo de cortinillas; vacío = cualquiera), sin repetir la última. */
  #elegirCortinilla(carpeta: string): Cancion | undefined {
    const opciones = enCarpeta(this.#d.cortinillas.todas(), carpeta);
    const sinRepetir = opciones.length > 1 ? opciones.filter((c) => c.id !== this.#ultimaCortinilla) : opciones;
    const c = al(sinRepetir);
    if (c) this.#ultimaCortinilla = c.id;
    return c;
  }

  /** Pone un evento programado al frente de la fila (sale en la siguiente transición, o ya si el panel interrumpe). */
  insertarEvento(item: Omit<ItemCola, "uid">): ItemCola {
    const conUid: ItemCola = { ...item, uid: ++this.#uid };
    this.cola.unshift(conUid);
    this.#cambio();
    return conUid;
  }

  /** La canción al aire; si suena un anuncio, la última que sonó (para contestar "¿qué suena?"). */
  get cancionAlAire(): ItemCola | null {
    if (!noEsMusica(this.actual)) return this.actual;
    return this.historial.find((c) => !noEsMusica(c)) ?? null;
  }

  /**
   * Quita de la fila las canciones que ya no están en la fonoteca (por ejemplo, al cambiar de carpeta de música)
   * y la vuelve a llenar. Los anuncios se quedan: salen de otra carpeta.
   */
  depurar(): void {
    this.cola = this.cola.filter((c) => noEsMusica(c) || this.#d.musica.porId(c.id));
    this.revisarPrograma({ forzar: true });
  }

  /** Lugar en la fila (1 = la siguiente canción, sin contar anuncios) del primer elemento que cumpla, o undefined. */
  posicion(cumple: (c: ItemCola) => boolean): number | undefined {
    const i = this.cola.filter((c) => !noEsMusica(c)).findIndex(cumple);
    return i === -1 ? undefined : i + 1;
  }

  /**
   * Forma la canción que pidió un oyente. No la duplica si ya está en la fila (salvo como rotación,
   * que se reemplaza por la petición) ni la repite si sonó hace poco.
   */
  encolarPeticion(msg: Mensaje): ResultadoPeticion {
    if (!msg.cancion) return { estado: "no_encontrada" };
    const propia = this.posicion((c) => c.msgId === msg.id);
    if (propia) return { estado: "en_fila", posicion: propia };
    if (this.actual?.msgId === msg.id) return { estado: "en_fila" };

    const { id } = msg.cancion;
    const formada = this.posicion((c) => c.id === id && !esRotacion(c));
    if (formada) return { estado: "ya_en_fila", posicion: formada };
    const minutos = this.#d.minutosRepetirCancion ?? 60;
    const desde = this.#ahora().getTime() - minutos * 60_000;
    const sonoHacePoco = [this.actual, ...this.historial].some(
      (c) => c?.id === id && (c === this.actual || (c.sonoEn !== undefined && Date.parse(c.sonoEn) >= desde)),
    );
    if (sonoHacePoco) return { estado: "sono_hace_poco" };

    // Quita la misma canción si ya estaba en la fila como rotación normal.
    this.cola = this.cola.filter((c) => c.id !== id || !esRotacion(c));
    const item: ItemCola = {
      ...msg.cancion,
      uid: ++this.#uid,
      fuente: "peticion",
      msgId: msg.id,
      pedidaPor: msg.analisis?.nombre_al_aire || msg.nombre || "un oyente",
      dedicatoria: msg.analisis?.dedicatoria || "",
    };
    // Las peticiones van después de otras peticiones y antes de lo demás.
    const pos = this.cola.findIndex((c) => !c.msgId);
    if (pos === -1) this.cola.push(item);
    else this.cola.splice(pos, 0, item);
    this.#cambio();
    return { estado: "en_fila", posicion: this.posicion((c) => c.uid === item.uid) };
  }

  quitarPeticion(msgId: string): void {
    const antes = this.cola.length;
    this.cola = this.cola.filter((c) => c.msgId !== msgId);
    if (this.cola.length === antes) return;
    this.#rellenar();
    this.#cambio();
  }

  agregar(id: string, { alFrente = false } = {}): boolean {
    const c = this.#d.musica.porId(id);
    if (!c) return false;
    const item: ItemCola = { ...c, uid: ++this.#uid, fuente: "operador" };
    if (alFrente) this.cola.unshift(item);
    else this.cola.push(item);
    this.#cambio();
    return true;
  }

  mover(uid: number, d: 1 | -1): boolean {
    const i = this.cola.findIndex((c) => c.uid === uid);
    const j = i + d;
    if (i === -1 || j < 0 || j >= this.cola.length) return false;
    const [c] = this.cola.splice(i, 1);
    this.cola.splice(j, 0, c!);
    this.#cambio();
    return true;
  }

  quitar(uid: number): boolean {
    const i = this.cola.findIndex((c) => c.uid === uid);
    if (i === -1) return false;
    this.cola.splice(i, 1);
    this.#rellenar();
    this.#cambio();
    return true;
  }

  ajustar({ cadaN }: { cadaN: unknown }): void {
    if (esCadaN(cadaN)) this.cadaN = cadaN;
    this.#cambio();
  }

  // ---------------------------------------------------------------- Aire

  entrar(): void {
    this.alAire = true;
    if (!this.revisarPrograma()) {
      this.#rellenar();
      this.#cambio();
    }
  }

  salir(): void {
    if (!this.alAire && !this.#preparado) return;
    this.alAire = false;
    this.#preparado = null;
    this.#cambio();
  }

  /** Decide si el locutor entra antes de la siguiente canción y escribe el guion. null si no toca hablar. */
  async #planear(
    anterior: ItemCola | null,
    { tipo = "transicion", forzar = false }: { tipo?: TipoIntervencion; forzar?: boolean } = {},
  ): Promise<PlanEscrito | null> {
    const siguiente = this.cola[0] ?? null;
    // Antes de un anuncio no se habla (los mensajes esperan a la siguiente canción).
    if (noEsMusica(siguiente)) return null;
    // Si lo último fue un anuncio, el locutor viene de la última canción.
    if (noEsMusica(anterior)) anterior = this.historial.find((c) => !noEsMusica(c)) ?? null;
    const programa = this.programa;
    const { claveHora } = this.#d.programador.momento(this.#ahora());
    const inicioPrograma = Boolean(programa) && programa?.nombre !== this.#programaAnunciado;
    const identificarHora = this.#d.programador.identificarCadaHora && claveHora !== this.#horaAnunciada;

    const aprobados = this.#d
      .mensajes()
      .filter((m) => m.estado === "aprobado" && m.analisis)
      .sort((a, b) => a.recibido.localeCompare(b.recibido));
    const enFila = new Set(this.cola.map((c) => c.msgId).filter(Boolean));
    const ligados = aprobados.filter((m) => siguiente?.msgId === m.id);
    const sueltos = aprobados.filter((m) => !enFila.has(m.id));
    const leer = [...ligados, ...sueltos.slice(0, Math.max(0, MAX_MENSAJES_POR_INTERVENCION - ligados.length))];

    const toca =
      forzar ||
      tipo === "apertura" ||
      inicioPrograma ||
      identificarHora ||
      leer.length > 0 ||
      Boolean(siguiente?.pedidaPor) ||
      Boolean(siguiente?.hablar) ||
      (!this.#relojDirigeLocutor && this.desdeIntervencion + 1 >= this.cadaN);
    if (!toca) return null;

    const notas = leer.flatMap((m) => {
      const a = m.analisis;
      if (!a?.es_peticion || m.id === siguiente?.msgId) return [];
      // Mensajes de versiones anteriores no traen `peticion`: sin canción es que no se encontró.
      const estadoPeticion = m.peticion?.estado ?? (m.cancion ? "en_fila" : "no_encontrada");
      const nota = NOTA_PETICION[estadoPeticion];
      const pedida = [a.peticion_titulo, a.peticion_artista].filter(Boolean).join(" de ") || "una canción";
      return nota ? [nota(a.nombre_al_aire || "Un oyente", pedida)] : [];
    });

    const mensajeIds = leer.map((m) => m.id);
    const r = await this.#d.guion({
      tipo,
      anterior: anterior && { titulo: anterior.titulo, artista: anterior.artista },
      siguiente: siguiente && {
        titulo: siguiente.titulo,
        artista: siguiente.artista,
        pedidaPor: siguiente.pedidaPor,
        dedicatoria: siguiente.dedicatoria,
      },
      mensajeIds,
      notas,
      programa: programa && { nombre: programa.nombre, descripcion: programa.descripcion },
      inicioPrograma,
      identificarHora,
    });
    return { plan: { ...r, mensajeIds }, programa: programa?.nombre ?? null, claveHora };
  }

  /** El reproductor avisa que a la canción `uid` le queda poco: se escribe el guion por adelantado. */
  preparar(uid: number): void {
    if (!this.alAire || this.#avanzando || this.#preparado) return;
    if (!this.actual || this.actual.uid !== uid) return;
    this.#preparado = {
      siguienteUid: this.cola[0]?.uid,
      programa: this.programa?.nombre ?? null,
      claveHora: this.#d.programador.momento(this.#ahora()).claveHora,
      promesa: this.#planear(this.actual),
    };
  }

  /** Pasa a la siguiente canción. Llamadas simultáneas reciben la misma respuesta. */
  siguiente({ tipo = "transicion", forzar = false }: { tipo?: TipoIntervencion; forzar?: boolean } = {}): Promise<RespuestaSiguiente> {
    this.#avanzando ??= this.#siguiente(tipo, forzar).finally(() => {
      this.#avanzando = null;
    });
    return this.#avanzando;
  }

  async #siguiente(tipo: TipoIntervencion, forzar: boolean): Promise<RespuestaSiguiente> {
    this.alAire = true;
    const anterior = tipo === "apertura" ? null : this.actual;
    if (anterior) {
      this.historial.unshift(anterior);
      this.historial.length = Math.min(this.historial.length, MAX_HISTORIAL);
    }
    this.actual = null;
    this.revisarPrograma();
    this.#rellenar();
    // La tanda va antes de lo que siga (no al abrir la emisión).
    if (tipo !== "apertura") {
      const tanda = this.#d.tanda?.() ?? [];
      // Antes de lo que siga, pero después de un evento programado que ya esté esperando turno.
      const pos = this.cola.findIndex((c) => c.fuente !== "evento");
      this.cola.splice(pos === -1 ? this.cola.length : pos, 0, ...tanda.map((a) => ({ ...a, uid: ++this.#uid })));
    }
    // Identificación del reloj al empezar cada hora: después de un evento que espere, antes de la tanda.
    const { claveHora } = this.#d.programador.momento(this.#ahora());
    if (tipo === "apertura") {
      this.#horaIdentificada = claveHora;
    } else if (this.#reloj?.identificacion && claveHora !== this.#horaIdentificada) {
      this.#horaIdentificada = claveHora;
      const id = this.#elegirCortinilla(this.#reloj.identificacion);
      if (id) {
        const pos = this.cola.findIndex((c) => c.fuente !== "evento");
        this.cola.splice(pos === -1 ? this.cola.length : pos, 0, { ...id, uid: ++this.#uid, fuente: "cortinilla", programa: this.programa?.nombre ?? null });
      }
    }

    const preparado = tipo === "apertura" ? null : this.#preparado;
    this.#preparado = null;
    const vigente =
      preparado &&
      preparado.siguienteUid === this.cola[0]?.uid &&
      preparado.programa === (this.programa?.nombre ?? null) &&
      preparado.claveHora === this.#d.programador.momento(this.#ahora()).claveHora;
    let escrito: PlanEscrito | null;
    if (vigente) {
      escrito = await preparado.promesa;
    } else {
      // No había guion, o cambió la fila, el programa o la hora después de escribirlo:
      // se rehace para no presentar otra canción ni olvidar la presentación.
      const yaTocaba = preparado ? Boolean(await preparado.promesa) : false;
      escrito = await this.#planear(anterior, { tipo, forzar: forzar || yaTocaba });
    }

    const cancion = this.cola.shift() ?? null;
    if (cancion) cancion.sonoEn = this.#ahora().toISOString();
    if (cancion?.fuente === "hora") {
      const { partes, texto } = this.#d.horaYClima?.() ?? { partes: [], texto: "" };
      Object.assign(cancion, { partes, texto, url: partes[0] ?? "" });
    }
    this.actual = cancion;
    this.#rellenar();
    const plan = cancion ? (escrito?.plan ?? null) : null;
    if (plan && escrito) {
      this.desdeIntervencion = 0;
      this.#programaAnunciado = escrito.programa;
      this.#horaAnunciada = escrito.claveHora;
    } else if (cancion && !noEsMusica(cancion)) {
      this.desdeIntervencion++;
    }
    // Al salir de un programa a un hueco sin programa no hay nada que presentar.
    if (!this.programa) this.#programaAnunciado = null;
    this.#cambio();
    if (cancion) this.#d.alSonar?.(cancion, plan);
    if (cancion?.msgId) this.#d.alSonarPeticion?.(cancion);
    return { cancion, plan };
  }
}
