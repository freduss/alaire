// La cabina une todas las piezas: fonoteca, programación, pauta comercial, bitácora, buzón de mensajes,
// emisión, locutor y WhatsApp.
// Las rutas HTTP solo traducen peticiones a llamadas de esta clase.
import crypto from "node:crypto";
import path from "node:path";
import { Agenda, type AgendaGuardada } from "./agenda.ts";
import { ArchivoJson } from "./almacen.ts";
import { esCarpeta } from "./carpetas.ts";
import { Clima } from "./clima.ts";
import { Configuracion, type ConfiguracionGuardada } from "./configuracion.ts";
import { vozGemini } from "./gemini.ts";
import { Atencion } from "./atencion.ts";
import { Biblioteca } from "./biblioteca.ts";
import { Bitacora, diasEntre, esFecha, MAX_DIAS_REPORTE } from "./bitacora.ts";
import { Buzon } from "./buzon.ts";
import { config } from "./config.ts";
import { Emision, type EstadoGuardado } from "./emision.ts";
import { Eventos } from "./eventos.ts";
import { Locuciones } from "./hora.ts";
import { analisisManual, analizarMensaje, generarGuion, guionPlantilla, iaDisponible, nombreIa, probarIa, SinDecision, type DatosGuion } from "./locutor-ia.ts";
import { Pauta, type PautaGuardada } from "./pauta.ts";
import { Programador } from "./programacion.ts";
import type { Situacion } from "./locutor-ia.ts";
import { VozIa } from "./voz-ia.ts";
import {
  TIPOS_CARPETA,
  type InfoCarpeta,
  type RespuestaCarpeta,
  type ResultadoPrueba,
  type TipoCarpeta,
  type DiaBitacora,
  type EditorProgramacion,
  type EstadoAgenda,
  type Evento,
  type RespuestaAgenda,
  type EntradaBitacora,
  type EstadoPauta,
  type ItemCola,
  type Plan,
  type ReportePauta,
  type RespuestaPauta,
  type EstadoEditable,
  type EstadoServidor,
  type Guion,
  type Mensaje,
  type Moderacion,
  type Origen,
  type PeticionGuion,
  type ResumenProgramacion,
  type RevisionProgramacion,
} from "./tipos.ts";
import * as whatsapp from "./whatsapp.ts";

/** Un mensaje que llega por WhatsApp o que el operador captura a mano. */
export interface EntradaMensaje {
  waId?: string;
  de?: string;
  nombre?: string;
  tipo?: string;
  /** null si no es texto (audio, foto…). */
  texto: string | null;
  recibido?: string;
  origen?: Origen;
}

/** Cada cuánto se revisa si ya toca un evento programado. */
const REVISAR_AGENDA_MS = 5_000;

/** Cada cuánto se revisa si cambió el programa al aire. */
const REVISAR_PROGRAMA_MS = 30_000;

export class Cabina {
  readonly musica = new Biblioteca(config.carpetaMusica, "/musica");
  readonly jingles = new Biblioteca(config.carpetaJingles, "/jingles");
  readonly anuncios = new Biblioteca(config.carpetaAnuncios, "/anuncios");
  /** Hora y temperatura pregrabadas: la carpeta y sus archivos reconocidos por nombre. */
  readonly carpetaLocuciones = new Biblioteca(config.carpetaLocuciones, "/locuciones");
  readonly locuciones = new Locuciones();
  readonly programador = new Programador(config.archivos.programacion);
  /** Las fechas de la bitácora van en la zona horaria de la programación. */
  readonly bitacora = new Bitacora(config.archivos.bitacora, () => this.programador.zonaHoraria);
  readonly pauta = new Pauta(new ArchivoJson<PautaGuardada>(config.archivos.pauta), this.anuncios);
  /** Eventos programados (Himno Nacional, La Hora Nacional, cortinas a hora fija). */
  readonly agenda = new Agenda(new ArchivoJson<AgendaGuardada>(config.archivos.agenda), { jingles: this.jingles, musica: this.musica });
  readonly buzon = new Buzon(new ArchivoJson<Mensaje[]>(config.archivos.mensajes));
  // Si se cierra el último panel, ya nada suena.
  readonly eventos = new Eventos(() => this.emision.salir());
  readonly emision = new Emision({
    musica: this.musica,
    cortinillas: this.jingles,
    programador: this.programador,
    mensajes: () => this.buzon.todos(),
    guion: (p) => this.escribirGuion(p),
    archivo: new ArchivoJson<EstadoGuardado>(config.archivos.emision),
    alCambiar: (foto) => this.eventos.emitir("emision", foto),
    alSonarPeticion: (item) => {
      const msg = item.msgId ? this.buzon.porId(item.msgId) : undefined;
      if (msg) void this.atencion.avisarQueSuena(msg, item);
    },
    alSonar: (item, plan) => this.#anotar(item, plan),
    horaYClima: () => this.horaYClima(),
    tanda: () => this.pauta.tanda(this.programador.momento(new Date()), this.bitacora.hoy(), this.emision.minutosTanda),
    // Se lee en cada uso: se puede cambiar desde Configuración.
    get minutosRepetirCancion() {
      return config.limites.minutosRepetirCancion;
    },
  });
  readonly atencion = new Atencion({
    buzon: this.buzon,
    emision: this.emision,
    programador: this.programador,
    publicar: (msg) => this.#publicar(msg),
  });
  readonly voz = new VozIa();
  /** Clima de la ciudad de la estación (panel y "hora y temperatura" del locutor). */
  readonly clima = new Clima((c) => this.eventos.emitir("clima", c));
  /** Lo que se cambia en el apartado Configuración (estación, IA, voz, WhatsApp, límites). */
  readonly configuracion = new Configuracion(new ArchivoJson<ConfiguracionGuardada>(config.archivos.configuracion));
  /** "auto": lo apto entra solo · "manual": el operador aprueba todo. */
  moderacion: Moderacion = "auto";

  /** Carpetas elegidas en el panel; las que no estén aquí salen del .env. */
  readonly #archivoCarpetas = new ArchivoJson<Partial<Record<TipoCarpeta, string>>>(config.archivos.carpetas);
  #carpetasElegidas: Partial<Record<TipoCarpeta, string>> = {};

  /** Volumen parejo: url → dB a bajar, medido por el panel. Se guarda para no volver a medir. */
  readonly #archivoNiveles = new ArchivoJson<Record<string, number>>(config.archivos.niveles);
  #niveles: Record<string, number> = {};

  niveles(): Record<string, number> {
    return this.#niveles;
  }

  guardarNivel(url: unknown, db: unknown): boolean {
    if (typeof url !== "string" || !url.startsWith("/") || url.length > 1000) return false;
    if (typeof db !== "number" || !Number.isFinite(db) || db < -30 || db > 0) return false;
    // Tope por si algo raro manda muchísimos: se olvidan los más viejos.
    const claves = Object.keys(this.#niveles);
    if (claves.length >= 20_000) delete this.#niveles[claves[0]!];
    this.#niveles[url] = db;
    this.#archivoNiveles.guardar(this.#niveles);
    return true;
  }

  async iniciar(): Promise<void> {
    this.#niveles = (await this.#archivoNiveles.leer()) ?? {};
    // Primero la configuración: lo que sigue ya usa la zona, las claves y los límites del panel.
    await this.configuracion.cargar();
    await Promise.all([this.buzon.cargar(), this.pauta.cargar(), this.agenda.cargar(), this.#cargarCarpetas()]);
    await this.#leerMusicaYProgramacion();
    // Lo que ya salió hoy cuenta para la pauta (por si se reinició a media jornada).
    const hoy = this.bitacora.hoy();
    this.pauta.contar(hoy, await this.bitacora.leer(hoy));
    await this.emision.cargar();
    for (const aviso of this.programador.resumen(new Date()).avisos) console.warn(`[programacion] ${aviso}`);
    for (const aviso of this.pauta.avisos()) console.warn(`[pauta] ${aviso}`);
    this.clima.iniciar();
    for (const aviso of this.agenda.avisos()) console.warn(`[agenda] ${aviso}`);
    // Los eventos se revisan seguido para que los puntuales entren a la hora exacta.
    setInterval(() => this.#revisarAgenda(), REVISAR_AGENDA_MS).unref();
    // Al cambiar de programa, la fila se rehace aunque nadie esté pidiendo canciones.
    setInterval(() => this.emision.revisarPrograma(), REVISAR_PROGRAMA_MS).unref();
  }

  /** Vuelve a leer la carpeta de música y programacion.json (botón del panel). */
  async reescanear(): Promise<void> {
    await this.#leerMusicaYProgramacion();
    this.emision.revisarPrograma({ forzar: true });
  }

  async #leerMusicaYProgramacion(): Promise<void> {
    await Promise.all([this.musica.escanear(), this.jingles.escanear(), this.anuncios.escanear(), this.carpetaLocuciones.escanear(), this.programador.cargar()]);
    this.locuciones.indexar(this.carpetaLocuciones.todas());
    this.programador.indexar(this.musica);
  }

  /** La hora y temperatura de este momento: locuciones grabadas y el texto, por si no hay y lo dice el locutor. */
  horaYClima(): { partes: string[]; texto: string } {
    const m = this.programador.momento(new Date());
    // El clima viejo (sin conexión hace rato) no se dice.
    const c = this.clima.actual;
    const vigente = c && Date.now() - Date.parse(c.actualizado) < 45 * 60_000 ? c : null;
    return this.locuciones.armar(m.hora, m.minutos % 60, vigente);
  }

  // ---------------------------------------------------------------- Eventos programados

  #revisarAgenda(): void {
    const ahora = new Date();
    const m = this.programador.momento(ahora);
    const vencidos = this.agenda.vencidos(this.bitacora.hoy(), m.dia, m.minutos);
    for (const e of vencidos) {
      const r = this.#dispararEvento(e);
      console.log(`[agenda] ${e.nombre}: ${r.mensaje}`);
    }
    if (vencidos.length) this.eventos.emitir("agenda", this.estadoAgenda());
  }

  /** Pone el evento al aire: lo mete al frente de la fila (y si es puntual, los paneles cortan lo que suena) o lo dice. */
  #dispararEvento(e: Evento): { ok: boolean; mensaje: string } {
    if (!this.emision.alAire) return { ok: false, mensaje: "no salió: la estación está fuera del aire." };
    if (e.tipo === "locucion") {
      this.eventos.emitir("decir", { texto: e.texto, eventoId: e.id });
      this.bitacora.registrar({ tipo: "evento", titulo: e.nombre, artista: "Locución", texto: e.texto, fuente: "evento", programa: this.emision.programa?.nombre ?? null });
      return { ok: true, mensaje: "el locutor lo dice al aire." };
    }
    let item: Omit<ItemCola, "uid">;
    if (e.tipo === "archivo") {
      const c = this.agenda.archivoDe(e);
      if (!c) return { ok: false, mensaje: `no salió: no se encuentra el archivo "${e.archivo}".` };
      item = { ...c, titulo: e.nombre, artista: c.titulo, fuente: "evento", eventoId: e.id };
    } else {
      item = { id: `enlace:${e.id}`, titulo: e.nombre, artista: "Enlace en vivo", url: e.url, fuente: "evento", eventoId: e.id, duracion: e.duracionMin * 60 };
    }
    this.emision.insertarEvento(item);
    if (e.modo === "inmediato") {
      this.eventos.emitir("interrumpir", { eventoId: e.id });
      return { ok: true, mensaje: "entra ya (se baja lo que estaba sonando)." };
    }
    return { ok: true, mensaje: "entra en cuanto termine la canción." };
  }

  estadoAgenda(): EstadoAgenda {
    const ahora = new Date();
    const m = this.programador.momento(ahora);
    return { eventos: this.agenda.eventos, proximo: this.agenda.proximo(m.dia, m.minutos, ahora), avisos: this.agenda.avisos() };
  }

  guardarEvento(datos: unknown): RespuestaAgenda {
    const r = this.agenda.guardar(datos);
    if (!r.ok) return r;
    const estado = this.estadoAgenda();
    this.eventos.emitir("agenda", estado);
    return { ok: true, agenda: estado };
  }

  borrarEvento(id: unknown): RespuestaAgenda {
    if (typeof id !== "string" || !this.agenda.borrar(id)) return { ok: false, errores: ["El evento no existe."] };
    const estado = this.estadoAgenda();
    this.eventos.emitir("agenda", estado);
    return { ok: true, agenda: estado };
  }

  /** "Probar ahora": dispara un evento en este momento (sin esperar su hora). */
  probarEvento(id: unknown): { ok: boolean; mensaje: string } {
    const e = typeof id === "string" ? this.agenda.porId(id) : undefined;
    if (!e) return { ok: false, mensaje: "El evento no existe." };
    const r = this.#dispararEvento(e);
    return { ok: r.ok, mensaje: `${e.nombre}: ${r.mensaje}` };
  }

  // ---------------------------------------------------------------- Configuración

  /** Comprueba la IA, la voz o WhatsApp con la configuración actual. */
  async probar(que: unknown): Promise<ResultadoPrueba> {
    const conLimite = <T>(p: Promise<T>) =>
      Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("No respondió a tiempo.")), 30_000))]);
    try {
      if (que === "ia") {
        if (!iaDisponible()) return { ok: false, mensaje: `Falta la clave de ${nombreIa()}.` };
        const r = await conLimite(probarIa());
        return { ok: true, mensaje: `${nombreIa()} respondió: “${r.slice(0, 60)}”` };
      }
      if (que === "voz") {
        if (!config.gemini.apiKey) return { ok: false, mensaje: "La voz natural necesita la clave de Gemini." };
        const audio = await conLimite(vozGemini("Prueba de voz."));
        return { ok: true, mensaje: `Gemini generó la voz (${Math.round(audio.length / 1024)} KB).` };
      }
      if (que === "whatsapp") return { ok: true, mensaje: `Meta reconoce el número: ${await conLimite(whatsapp.probarConexion())}` };
      return { ok: false, mensaje: "Prueba desconocida." };
    } catch (err) {
      return { ok: false, mensaje: (err as Error).message };
    }
  }

  // ---------------------------------------------------------------- Carpetas (música, cortinillas y anuncios)

  #biblioteca(tipo: TipoCarpeta): Biblioteca {
    return { musica: this.musica, jingles: this.jingles, anuncios: this.anuncios, locuciones: this.carpetaLocuciones }[tipo];
  }

  #carpetaEnv(tipo: TipoCarpeta): string | null {
    return { musica: config.carpetaMusica, jingles: config.carpetaJingles, anuncios: config.carpetaAnuncios, locuciones: config.carpetaLocuciones }[tipo];
  }

  async #cargarCarpetas(): Promise<void> {
    const guardadas = (await this.#archivoCarpetas.leer()) ?? {};
    for (const tipo of TIPOS_CARPETA) {
      const ruta = guardadas[tipo];
      if (typeof ruta !== "string" || !ruta) continue;
      this.#carpetasElegidas[tipo] = ruta;
      this.#biblioteca(tipo).usar(ruta);
    }
  }

  carpetas(): InfoCarpeta[] {
    return TIPOS_CARPETA.map((tipo) => {
      const b = this.#biblioteca(tipo);
      const rutaEnv = this.#carpetaEnv(tipo);
      return { tipo, ruta: b.carpeta, desde: this.#carpetasElegidas[tipo] ? "panel" : rutaEnv ? "env" : null, archivos: b.total, rutaEnv };
    });
  }

  /** Cambia una carpeta desde el panel y la vuelve a leer. Con `ruta` null se regresa a la del .env. */
  async cambiarCarpeta(tipo: unknown, ruta: unknown): Promise<RespuestaCarpeta> {
    if (!TIPOS_CARPETA.includes(tipo as TipoCarpeta)) return { ok: false, error: "Tipo de carpeta desconocido." };
    const t = tipo as TipoCarpeta;
    if (ruta !== null && (typeof ruta !== "string" || !ruta.trim())) return { ok: false, error: "Elige una carpeta." };
    if (typeof ruta === "string") {
      const completa = path.resolve(ruta.trim());
      if (!(await esCarpeta(completa))) return { ok: false, error: "Esa carpeta no existe o no se puede abrir." };
      this.#carpetasElegidas[t] = completa;
    } else {
      delete this.#carpetasElegidas[t];
    }
    const b = this.#biblioteca(t);
    b.usar(this.#carpetasElegidas[t] ?? this.#carpetaEnv(t));
    this.#archivoCarpetas.guardar(this.#carpetasElegidas);
    await b.escanear();
    if (t === "locuciones") this.locuciones.indexar(b.todas());
    if (t === "musica") {
      // Lo que estaba en la fila de la carpeta anterior ya no existe.
      this.programador.indexar(this.musica);
      this.emision.depurar();
    }
    console.log(`[carpetas] ${t}: ${b.carpeta ?? "sin carpeta"} (${b.total} archivos)`);
    return { ok: true, carpetas: this.carpetas() };
  }

  programacion(): ResumenProgramacion {
    return this.programador.resumen(new Date());
  }

  editorProgramacion(): EditorProgramacion {
    return this.programador.editor();
  }

  revisarProgramacion(datos: unknown): RevisionProgramacion {
    return this.programador.revisar(datos, this.musica);
  }

  /** Guarda lo hecho en el editor del panel y lo aplica al aire sin reiniciar. */
  async guardarProgramacion(datos: unknown): Promise<RevisionProgramacion> {
    const antes = this.programador.musicaEnCurso(new Date());
    const r = await this.programador.guardar(datos, this.musica);
    if (!r.ok) return r;
    this.programador.indexar(this.musica);
    // La música de la fila solo se rehace si cambió la del programa en curso; si no, solo se avisa a los paneles.
    this.emision.revisarPrograma({ forzar: antes !== this.programador.musicaEnCurso(new Date()), avisar: true });
    return r;
  }

  // ---------------------------------------------------------------- Bitácora y pauta comercial

  /** Anota en la bitácora lo que empieza a sonar (y lo que dijo el locutor antes) y cuenta los anuncios. */
  #anotar(item: ItemCola, plan: Plan | null): void {
    const ahora = new Date();
    const programa = this.emision.programa?.nombre ?? null;
    if (plan) this.bitacora.registrar({ tipo: "locutor", titulo: "Locutor", artista: "", texto: plan.texto, programa }, ahora);
    const anuncio = item.fuente === "anuncio";
    this.bitacora.registrar(
      {
        tipo: anuncio ? "anuncio" : item.fuente === "evento" || item.fuente === "cortinilla" || item.fuente === "hora" ? item.fuente : "cancion",
        titulo: item.titulo,
        artista: item.artista,
        archivo: item.id,
        fuente: item.fuente ?? "rotacion",
        programa,
        pedidaPor: item.pedidaPor,
        campanaId: item.campanaId,
      },
      ahora,
    );
    if (anuncio && item.campanaId) this.pauta.sumar(this.bitacora.hoy(), item.campanaId);
  }

  async bitacoraDe(fecha?: unknown): Promise<DiaBitacora> {
    const dia = esFecha(fecha) ? fecha : this.bitacora.hoy();
    return { fecha: dia, entradas: await this.bitacora.leer(dia) };
  }

  estadoPauta(): EstadoPauta {
    const fecha = this.bitacora.hoy();
    return {
      ajustes: this.pauta.ajustes,
      campanas: this.pauta.campanas,
      anuncios: this.anuncios.todas(),
      carpetaAnuncios: this.anuncios.carpeta,
      fecha,
      emitidosHoy: this.pauta.emitidos(fecha),
      avisos: this.pauta.avisos(),
    };
  }

  guardarCampana(datos: unknown): RespuestaPauta {
    const r = this.pauta.guardarCampana(datos);
    return r.ok ? { ok: true, pauta: this.estadoPauta() } : r;
  }

  borrarCampana(id: unknown): RespuestaPauta {
    if (typeof id !== "string" || !this.pauta.borrarCampana(id)) return { ok: false, errores: ["La campaña no existe."] };
    return { ok: true, pauta: this.estadoPauta() };
  }

  ajustarPauta(datos: unknown): RespuestaPauta {
    const r = this.pauta.ajustar(datos);
    return r.ok ? { ok: true, pauta: this.estadoPauta() } : r;
  }

  /** Programados contra emitidos, y cada emisión, entre dos fechas (para comprobarle al cliente). */
  async reportePauta(desde: unknown, hasta: unknown, cliente?: unknown): Promise<ReportePauta | { error: string }> {
    if (!esFecha(desde) || !esFecha(hasta)) return { error: "Elige las dos fechas del reporte." };
    const dias = diasEntre(desde, hasta);
    if (!dias.length) return { error: `El rango va al revés o pasa de ${MAX_DIAS_REPORTE} días.` };
    const bitacora = new Map<string, EntradaBitacora[]>();
    for (const dia of dias) bitacora.set(dia, await this.bitacora.leer(dia));
    const delCliente = typeof cliente === "string" && cliente ? cliente : undefined;
    const filas = this.pauta.reporte(desde, hasta, bitacora, delCliente);
    const ids = new Set(filas.map((f) => f.campanaId));
    const emisiones = [...bitacora.entries()].flatMap(([dia, entradas]) =>
      entradas.filter((e) => e.tipo === "anuncio" && e.campanaId && ids.has(e.campanaId)).map((e) => ({ ...e, fecha: dia })),
    );
    return { desde, hasta, filas, emisiones };
  }

  estado(): EstadoServidor {
    return {
      estacion: config.estacion,
      ia: iaDisponible(),
      iaNombre: nombreIa(),
      vozIa: this.voz.disponible,
      whatsapp: whatsapp.configurado(),
      responder: whatsapp.puedeResponder(),
      carpetaMusica: this.musica.carpeta,
      totalCanciones: this.musica.total,
      totalJingles: this.jingles.total,
      totalAnuncios: this.anuncios.total,
      locuciones: this.locuciones.resumen(),
      moderacion: this.moderacion,
    };
  }

  cambiarModeracion(moderacion: Moderacion): void {
    this.moderacion = moderacion;
    this.eventos.emitir("config", { moderacion });
  }

  // ---------------------------------------------------------------- Mensajes

  async recibirMensaje(entrada: EntradaMensaje): Promise<void> {
    if (entrada.waId && this.buzon.yaRecibido(entrada.waId)) return;
    const msg: Mensaje = {
      id: crypto.randomUUID(),
      waId: entrada.waId || null,
      de: entrada.de || null,
      nombre: entrada.nombre || "",
      tipo: entrada.tipo || "text",
      texto: entrada.texto ?? "",
      recibido: entrada.recibido || new Date().toISOString(),
      origen: entrada.origen || "whatsapp",
      estado: "analizando",
      analisis: null,
      cancion: null,
    };
    this.buzon.agregar(msg);

    // Demasiados mensajes seguidos del mismo número: ni siquiera pasan por Claude.
    if (this.atencion.excedeMensajes(msg)) {
      const { mensajes, ventanaMensajesMin } = config.limites;
      msg.estado = "rechazado";
      msg.analisis = analisisManual(`Más de ${mensajes} mensajes en ${ventanaMensajesMin} minutos de este número.`, msg.nombre, msg.texto);
      this.#publicar(msg);
      void this.atencion.avisarLimite(msg);
      return;
    }

    if (!msg.texto) {
      msg.estado = "rechazado";
      msg.analisis = analisisManual(`Mensaje de tipo "${msg.tipo}" (no es texto).`, msg.nombre, "");
      this.#publicar(msg);
      void this.atencion.avisarNoTexto(msg);
      return;
    }
    this.eventos.emitir("mensaje", msg);

    try {
      if (iaDisponible()) {
        const a = await analizarMensaje({ texto: msg.texto, nombre: msg.nombre });
        msg.analisis = a;
        if (a.es_peticion) msg.cancion = this.musica.buscar({ titulo: a.peticion_titulo, artista: a.peticion_artista });
        const soloPregunta = a.leer_al_aire === false && !a.es_peticion;
        if (!a.apto) msg.estado = "rechazado";
        // Una pregunta se contesta por WhatsApp y no se lee al aire. Si no se puede contestar, la ve la cabina.
        else if (soloPregunta) msg.estado = whatsapp.puedeResponder() && msg.origen === "whatsapp" ? "leido" : "pendiente";
        else msg.estado = this.moderacion === "auto" ? "aprobado" : "pendiente";
      } else {
        msg.analisis = analisisManual(`Sin clave de ${nombreIa()}: revisión manual.`, msg.nombre, msg.texto);
        msg.estado = "pendiente";
      }
    } catch (err) {
      // Claude declinó, no respondió o falló la red: no se rechaza, lo decide la cabina.
      const motivo = err instanceof SinDecision ? err.message : "No se pudo analizar automáticamente.";
      if (!(err instanceof SinDecision)) console.error("[ia] Error al analizar mensaje:", (err as Error).message);
      msg.analisis = analisisManual(`${motivo} Revísalo a mano.`, msg.nombre, msg.texto);
      msg.estado = "pendiente";
    }
    if (msg.estado === "aprobado" && msg.analisis?.es_peticion) msg.peticion = this.atencion.resolverPeticion(msg);
    this.#publicar(msg);

    const situacion: Situacion | null =
      msg.estado === "aprobado" ? "aprobado" : msg.estado === "pendiente" ? "pendiente" : msg.estado === "leido" ? "pregunta" : null;
    if (situacion) await this.atencion.contestar(msg, situacion);
  }

  cambiarEstado(id: string, estado: EstadoEditable): Mensaje | null {
    const msg = this.buzon.porId(id);
    if (!msg) return null;
    const previo = msg.estado;
    msg.estado = estado;
    // El operador decide: no se le aplica el límite de peticiones por número.
    if (estado === "aprobado" && msg.analisis?.es_peticion) {
      msg.peticion = this.atencion.resolverPeticion(msg, { porOperador: true });
    }
    if (estado === "rechazado" || estado === "pendiente") {
      this.emision.quitarPeticion(msg.id);
      if (msg.peticion?.estado === "en_fila") msg.peticion = null;
    }
    this.#publicar(msg);
    // Leído al aire: se le avisa al oyente, salvo si era su petición (ya le avisó "ya está sonando").
    if (previo === "aprobado" && estado === "leido" && msg.peticion?.estado !== "en_fila") {
      void this.atencion.avisarLeido(msg);
    }
    return msg;
  }

  #publicar(msg: Mensaje): void {
    this.eventos.emitir("mensaje", msg);
    this.buzon.guardar();
  }

  // ---------------------------------------------------------------- Locutor

  /** Escribe un guion y empieza a generar su voz natural. Nunca falla (ver `#escribirTexto`). */
  async escribirGuion(p: PeticionGuion): Promise<Guion> {
    const guion = await this.#escribirTexto(p);
    const audio = this.voz.preparar(guion.texto);
    return audio ? { ...guion, audio } : guion;
  }

  /** Escribe el texto del guion y nunca falla: si la IA no responde a tiempo, usa una plantilla para no dejar aire muerto. */
  async #escribirTexto(p: PeticionGuion): Promise<Guion> {
    const enCurso = this.emision.programa;
    const datos: DatosGuion = {
      tipo: p.tipo,
      hora: new Date().toLocaleTimeString("es-MX", {
        timeZone: this.programador.zonaHoraria,
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      }),
      programa: p.programa !== undefined ? p.programa : enCurso && { nombre: enCurso.nombre, descripcion: enCurso.descripcion },
      inicioPrograma: p.inicioPrograma === true,
      identificarHora: p.identificarHora === true,
      clima: p.identificarHora === true ? this.clima.paraLocutor() : null,
      anterior: p.anterior,
      siguiente: p.siguiente,
      mensajes: this.buzon
        .todos()
        .filter((m) => p.mensajeIds.includes(m.id))
        .flatMap((m) => (m.analisis ? [m.analisis] : [])),
      notas: p.notas.slice(0, 5),
    };
    if (!iaDisponible()) return { texto: guionPlantilla(datos), fuente: "plantilla" };
    let reloj: NodeJS.Timeout | undefined;
    try {
      const limite = new Promise<never>((_, rechazar) => {
        reloj = setTimeout(() => rechazar(new Error(`${nombreIa()} tardó demasiado`)), config.limiteGuionMs);
      });
      return { texto: await Promise.race([generarGuion(datos), limite]), fuente: "ia" };
    } catch (err) {
      console.error("[ia] Error al generar guion:", (err as Error).message);
      return { texto: guionPlantilla(datos), fuente: "plantilla" };
    } finally {
      clearTimeout(reloj);
    }
  }
}
