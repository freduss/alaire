// Programación por horario: qué programa va al aire a cada hora y qué música le toca.
// Se lee de programacion.json (lo edita la estación). Sin ese archivo, todo es rotación general.
import fs from "node:fs/promises";
import { z } from "zod";
import { normalizar, type Biblioteca } from "./biblioteca.ts";
import path from "node:path";
import {
  DIAS,
  type Cancion,
  type Dia,
  type EditorProgramacion,
  type ProgramacionEditable,
  type ProgramaInfo,
  type ResumenProgramacion,
  type RevisionProgramacion,
} from "./tipos.ts";

// ---------------------------------------------------------------- Formato del archivo

const Hora = z
  .string()
  .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'usa el formato "HH:MM" de 24 horas, por ejemplo "06:00" o "18:30"');

const EsquemaPrograma = z
  .object({
    nombre: z.string().trim().min(1, "falta el nombre"),
    descripcion: z.string().default(""),
    dias: z.array(z.enum(DIAS)).min(1, "elige al menos un día").default([...DIAS]),
    inicio: Hora,
    fin: Hora,
    /** Subcarpetas de CARPETA_MUSICA, por ejemplo "Rancheras" o "Banda/Clásicos". */
    carpetas: z.array(z.string()).default([]),
    /** Artistas, tal como aparecen en "Artista - Título.mp3". */
    artistas: z.array(z.string()).default([]),
    /** Id del reloj de formato; vacío = sin reloj. */
    reloj: z.string().default(""),
  })
  .refine((p) => p.inicio !== p.fin, { message: "inicio y fin no pueden ser iguales" });

const EsquemaPaso = z.object({
  tipo: z.enum(["cancion", "cortinilla", "locutor", "hora"]),
  carpeta: z.string().trim().max(300).default(""),
});

const EsquemaReloj = z
  .object({
    id: z.string().trim().min(1).max(40),
    nombre: z.string().trim().min(1, "falta el nombre del reloj").max(60),
    secuencia: z.array(EsquemaPaso).min(1, "agrega al menos un paso").max(40, "máximo 40 pasos"),
    identificacion: z.string().trim().max(300).default(""),
    minutosTanda: z
      .array(z.number().int().min(0, "minutos de 0 a 59").max(59, "minutos de 0 a 59"))
      .max(12, "máximo 12 tandas por hora")
      .transform((m) => [...new Set(m)].sort((a, b) => a - b))
      .nullable()
      .default(null),
  })
  .refine((r) => r.secuencia.some((p) => p.tipo === "cancion"), { message: "la secuencia necesita al menos una canción", path: ["secuencia"] });

const EsquemaProgramacion = z.object({
  zonaHoraria: z.string().default("America/Mexico_City"),
  /** Cuántas canciones deben pasar antes de repetir artista. */
  separacionArtista: z
    .number("debe ser un número")
    .int("debe ser un número entero")
    .min(0, "debe ser de 0 a 20")
    .max(20, "debe ser de 0 a 20")
    .default(3),
  /** El locutor da la hora e identifica la estación al empezar cada hora. */
  identificarCadaHora: z.boolean().default(true),
  programas: z.array(EsquemaPrograma).default([]),
  /** Relojes de formato: la plantilla de cada hora. */
  relojes: z.array(EsquemaReloj).default([]),
  /** Reloj para la rotación general (horas sin programa). */
  relojGeneral: z.string().default(""),
}) satisfies z.ZodType<ProgramacionEditable>;

export type Reloj = z.infer<typeof EsquemaReloj>;

type Programa = z.infer<typeof EsquemaPrograma>;
type Configuracion = z.infer<typeof EsquemaProgramacion>;

// ---------------------------------------------------------------- Horas

/** Día, hora y minutos de `fecha` en la zona horaria de la estación. */
export interface Momento {
  dia: number; // 0 = domingo
  hora: number;
  minutos: number; // desde la medianoche
  /** Identifica la hora exacta ("2026-11-24 09"), para saber cuándo empieza una nueva. */
  claveHora: string;
}

export function momento(fecha: Date, zona: string): Momento {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: zona,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(fecha);
  const v = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? "";
  const hora = Number(v("hour"));
  return {
    dia: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(v("weekday")),
    hora,
    minutos: hora * 60 + Number(v("minute")),
    claveHora: `${v("year")}-${v("month")}-${v("day")} ${v("hour")}`,
  };
}

const aMinutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** ¿El programa está al aire en este momento? Un programa que cruza la medianoche pertenece al día en que empieza. */
function alAire(p: Programa, m: Momento): boolean {
  const inicio = aMinutos(p.inicio);
  const fin = aMinutos(p.fin);
  const hoy = DIAS[m.dia]!;
  if (inicio < fin) return p.dias.includes(hoy) && m.minutos >= inicio && m.minutos < fin;
  const ayer = DIAS[(m.dia + 6) % 7]!;
  return (p.dias.includes(hoy) && m.minutos >= inicio) || (p.dias.includes(ayer) && m.minutos < fin);
}

// ---------------------------------------------------------------- Música de cada programa

const normalizarRuta = (ruta: string) =>
  ruta
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");

/** Canciones de una subcarpeta de la música (o de cortinillas), o el archivo si `carpeta` es uno. */
export function enCarpeta(canciones: readonly Cancion[], carpeta: string): Cancion[] {
  const c = normalizarRuta(carpeta);
  if (!c) return [...canciones];
  return canciones.filter((x) => {
    const ruta = normalizarRuta(x.id);
    return ruta === c || ruta.startsWith(c + "/");
  });
}

/** Canciones que caben en el programa: las de sus carpetas más las de sus artistas. Sin ninguno de los dos, toda la fonoteca. */
function cancionesDe(p: Programa, todas: Cancion[]): Cancion[] {
  if (!p.carpetas.length && !p.artistas.length) return todas;
  const carpetas = p.carpetas.map(normalizarRuta).filter(Boolean);
  const artistas = p.artistas.map(normalizar).filter(Boolean);
  return todas.filter((c) => {
    const ruta = normalizarRuta(c.id);
    if (carpetas.some((carpeta) => ruta.startsWith(carpeta + "/"))) return true;
    const artista = ` ${normalizar(c.artista)} `;
    return artistas.some((a) => artista.includes(` ${a} `));
  });
}

// ---------------------------------------------------------------- Programas encimados

const MIN_DIA = 24 * 60;
const MIN_SEMANA = 7 * MIN_DIA;
const NOMBRE_DIA: Record<Dia, string> = { dom: "dom", lun: "lun", mar: "mar", mie: "mié", jue: "jue", vie: "vie", sab: "sáb" };
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Tramos de la semana en que suena el programa, en minutos desde el domingo 00:00. */
function tramos(p: Programa): Array<[number, number]> {
  const inicio = aMinutos(p.inicio);
  const fin = aMinutos(p.fin);
  const salida: Array<[number, number]> = [];
  for (const dia of p.dias) {
    const a = DIAS.indexOf(dia) * MIN_DIA + inicio;
    const b = DIAS.indexOf(dia) * MIN_DIA + (inicio < fin ? fin : MIN_DIA + fin);
    // El del sábado que cruza la medianoche sigue el domingo.
    if (b <= MIN_SEMANA) salida.push([a, b]);
    else salida.push([a, MIN_SEMANA], [0, b - MIN_SEMANA]);
  }
  return salida;
}

/** Avisa de cada par de programas que se enciman: "lun, mar 10:00–11:00". */
function encimados(programas: Programa[]): string[] {
  const avisos: string[] = [];
  const todos = programas.map(tramos);
  for (let i = 0; i < programas.length; i++) {
    for (let j = i + 1; j < programas.length; j++) {
      // Horario encimado → días en que pasa.
      const grupos = new Map<string, string[]>();
      for (const [a1, b1] of todos[i]!) {
        for (const [a2, b2] of todos[j]!) {
          let desde = Math.max(a1, a2);
          const hasta = Math.min(b1, b2);
          // Se parte por día para decir "lun 23:00–24:00" y "mar 00:00–01:00".
          while (desde < hasta) {
            const dia = Math.floor(desde / MIN_DIA);
            const corte = Math.min(hasta, (dia + 1) * MIN_DIA);
            const clave = `${hhmm(desde - dia * MIN_DIA)}–${hhmm(corte - dia * MIN_DIA)}`;
            grupos.set(clave, [...(grupos.get(clave) ?? []), NOMBRE_DIA[DIAS[dia]!]]);
            desde = corte;
          }
        }
      }
      if (!grupos.size) continue;
      const cuando = [...grupos].map(([horario, dias]) => `${dias.join(", ")} ${horario}`).join("; ");
      const [a, b] = [programas[i]!.nombre, programas[j]!.nombre];
      avisos.push(`"${a}" y "${b}" se enciman (${cuando}). Suena "${a}", que está más arriba en la lista.`);
    }
  }
  return avisos;
}

// ---------------------------------------------------------------- Revisión de lo que manda el editor

const CAMPOS: Record<string, string> = {
  nombre: "nombre",
  descripcion: "descripción",
  dias: "días",
  inicio: "hora de inicio",
  fin: "hora de fin",
  carpetas: "carpetas",
  artistas: "artistas",
  zonaHoraria: "zona horaria",
  separacionArtista: "canciones antes de repetir artista",
  identificarCadaHora: "dar la hora",
};

/** "Programa 2 (Cumbia y Sabor) → hora de inicio: usa el formato…" */
function describirProblema(issue: z.core.$ZodIssue, datos: unknown): string {
  const [raiz, indice, campo] = issue.path;
  if (raiz === "programas" && typeof indice === "number") {
    const nombre = (datos as { programas?: Array<{ nombre?: unknown }> }).programas?.[indice]?.nombre;
    const quien = `Programa ${indice + 1}${typeof nombre === "string" && nombre.trim() ? ` (${nombre.trim()})` : ""}`;
    return campo === undefined ? `${quien}: ${issue.message}` : `${quien} → ${CAMPOS[String(campo)] ?? String(campo)}: ${issue.message}`;
  }
  return raiz === undefined ? issue.message : `${CAMPOS[String(raiz)] ?? String(raiz)}: ${issue.message}`;
}

const zonaValida = (zona: string) => {
  try {
    new Intl.DateTimeFormat("es-MX", { timeZone: zona });
    return true;
  } catch {
    return false;
  }
};

/** Valida una programación completa y cuenta las canciones de cada programa. Solo trae `config` si se puede guardar. */
function revisar(datos: unknown, todas: Cancion[]): { revision: RevisionProgramacion; config?: Configuracion } {
  const r = EsquemaProgramacion.safeParse(datos);
  if (!r.success) {
    return { revision: { ok: false, errores: r.error.issues.map((i) => describirProblema(i, datos)), avisos: [], canciones: [] } };
  }
  const config = r.data;
  const errores: string[] = [];
  if (!zonaValida(config.zonaHoraria)) errores.push(`Zona horaria desconocida: "${config.zonaHoraria}".`);
  const nombres = new Set<string>();
  for (const p of config.programas) {
    const clave = normalizar(p.nombre);
    if (nombres.has(clave)) errores.push(`Hay dos programas llamados "${p.nombre}"; ponles nombres distintos.`);
    nombres.add(clave);
  }
  const ids = new Set<string>();
  for (const r of config.relojes) {
    if (ids.has(r.id)) errores.push(`Hay dos relojes con el mismo id "${r.id}".`);
    ids.add(r.id);
  }
  for (const p of config.programas) {
    if (p.reloj && !ids.has(p.reloj)) errores.push(`"${p.nombre}" usa un reloj que ya no existe; elige otro.`);
  }
  if (config.relojGeneral && !ids.has(config.relojGeneral)) errores.push("La rotación general usa un reloj que ya no existe; elige otro.");
  if (errores.length) return { revision: { ok: false, errores, avisos: [], canciones: [] } };

  const avisos = encimados(config.programas);
  if (todas.length) {
    for (const r of config.relojes) {
      for (const paso of r.secuencia) {
        if (paso.tipo === "cancion" && paso.carpeta && !enCarpeta(todas, paso.carpeta).length) {
          avisos.push(`Reloj "${r.nombre}": la carpeta "${paso.carpeta}" no tiene canciones; en ese paso se usará la música del programa.`);
        }
      }
    }
    for (const p of config.programas) {
      for (const carpeta of p.carpetas) {
        if (!cancionesDe({ ...p, carpetas: [carpeta], artistas: [] }, todas).length) {
          avisos.push(`"${p.nombre}": la carpeta "${carpeta}" no existe o no tiene canciones.`);
        }
      }
      for (const artista of p.artistas) {
        if (!cancionesDe({ ...p, carpetas: [], artistas: [artista] }, todas).length) {
          avisos.push(`"${p.nombre}": no hay canciones de "${artista}".`);
        }
      }
    }
  }
  return {
    revision: { ok: true, errores: [], avisos, canciones: config.programas.map((p) => cancionesDe(p, todas).length) },
    config,
  };
}

// ---------------------------------------------------------------- Programador

export interface ProgramaEnCurso {
  info: ProgramaInfo;
  /** Vacío si sus carpetas/artistas no tienen canciones: se usa la rotación general. */
  canciones: Cancion[];
  /** Su reloj de formato, si tiene. */
  reloj: Reloj | null;
}

const VACIA: Configuracion = EsquemaProgramacion.parse({});

export class Programador {
  readonly archivo: string;
  #config: Configuracion = VACIA;
  #existe = false;
  #avisosArchivo: string[] = [];
  #avisosMusica: string[] = [];
  #canciones = new Map<Programa, Cancion[]>();

  #escrituras: Promise<unknown> = Promise.resolve();

  constructor(archivo: string) {
    this.archivo = archivo;
  }

  /** Copia de la versión anterior que se deja al guardar desde el panel (programacion.anterior.json). */
  get respaldo(): string {
    const { dir, name } = path.parse(this.archivo);
    return path.join(dir, `${name}.anterior.json`);
  }

  get zonaHoraria(): string {
    return this.#config.zonaHoraria;
  }
  get separacionArtista(): number {
    return this.#config.separacionArtista;
  }
  get identificarCadaHora(): boolean {
    return this.#config.identificarCadaHora;
  }

  /** Lee programacion.json. Si tiene errores, se queda con la programación anterior y avisa. */
  async cargar(): Promise<void> {
    let texto: string;
    try {
      texto = await fs.readFile(this.archivo, "utf8");
    } catch {
      this.#config = VACIA;
      this.#existe = false;
      this.#avisosArchivo = [];
      return;
    }
    this.#existe = true;
    let datos: unknown;
    try {
      datos = JSON.parse(texto);
    } catch (err) {
      this.#avisosArchivo = [`programacion.json no es JSON válido: ${(err as Error).message}`];
      return;
    }
    const r = EsquemaProgramacion.safeParse(datos);
    if (!r.success) {
      this.#avisosArchivo = r.error.issues.map((i) => `programacion.json → ${i.path.join(".") || "(raíz)"}: ${i.message}`);
      return;
    }
    const avisos: string[] = [];
    try {
      new Intl.DateTimeFormat("es-MX", { timeZone: r.data.zonaHoraria });
    } catch {
      avisos.push(`Zona horaria desconocida "${r.data.zonaHoraria}"; se usa America/Mexico_City.`);
      r.data.zonaHoraria = "America/Mexico_City";
    }
    const nombres = new Set<string>();
    for (const p of r.data.programas) {
      if (nombres.has(p.nombre)) avisos.push(`Hay dos programas llamados "${p.nombre}"; ponles nombres distintos.`);
      nombres.add(p.nombre);
    }
    this.#config = r.data;
    this.#avisosArchivo = avisos;
  }

  /** La programación en uso, para abrirla en el editor del panel. */
  editor(): EditorProgramacion {
    return { archivo: this.archivo, existe: this.#existe, avisos: [...this.#avisosArchivo], datos: structuredClone(this.#config) };
  }

  /** Revisa lo que manda el editor sin guardarlo. */
  revisar(datos: unknown, musica: Biblioteca): RevisionProgramacion {
    return revisar(datos, musica.todas()).revision;
  }

  /**
   * Guarda lo que manda el editor en programacion.json y lo pone en uso (luego hay que llamar a `indexar`).
   * Si tiene errores no toca nada. La versión anterior se queda en programacion.anterior.json.
   */
  guardar(datos: unknown, musica: Biblioteca): Promise<RevisionProgramacion> {
    const tarea = this.#escrituras.then(async () => {
      const { revision, config } = revisar(datos, musica.todas());
      if (!config) return revision;
      await fs.mkdir(path.dirname(this.archivo), { recursive: true });
      await fs.copyFile(this.archivo, this.respaldo).catch(() => {}); // si aún no existe, no hay nada que respaldar
      // Se escribe aparte y luego se cambia de nombre, para no dejar el archivo a medias si algo falla.
      const temporal = `${this.archivo}.tmp`;
      await fs.writeFile(temporal, JSON.stringify(config, null, 2) + "\n");
      await fs.rename(temporal, this.archivo);
      this.#config = config;
      this.#existe = true;
      this.#avisosArchivo = [];
      return revision;
    });
    this.#escrituras = tarea.catch(() => {});
    return tarea;
  }

  /** Calcula qué canciones le tocan a cada programa. Llamar después de escanear la fonoteca. */
  indexar(musica: Biblioteca): void {
    const todas = musica.todas();
    this.#canciones.clear();
    this.#avisosMusica = [];
    for (const p of this.#config.programas) {
      const canciones = cancionesDe(p, todas);
      this.#canciones.set(p, canciones);
      if (!canciones.length && todas.length) {
        this.#avisosMusica.push(`"${p.nombre}" no tiene canciones (revisa sus carpetas o artistas); se usará la rotación general.`);
      }
    }
  }

  momento(fecha: Date): Momento {
    return momento(fecha, this.zonaHoraria);
  }

  /** El primer programa de la lista que esté al aire en `fecha`. */
  enCurso(fecha: Date): ProgramaEnCurso | null {
    const m = this.momento(fecha);
    const p = this.#config.programas.find((x) => alAire(x, m));
    return p ? { info: this.#info(p), canciones: this.#canciones.get(p) ?? [], reloj: this.#reloj(p.reloj) } : null;
  }

  /** El reloj de la rotación general (horas sin programa), si hay. */
  get relojGeneral(): Reloj | null {
    return this.#reloj(this.#config.relojGeneral);
  }

  #reloj(id: string): Reloj | null {
    return id ? (this.#config.relojes.find((r) => r.id === id) ?? null) : null;
  }

  /** Identifica qué música lleva el programa en curso, para saber si cambió al editar la programación. */
  musicaEnCurso(fecha: Date): string {
    const m = this.momento(fecha);
    const p = this.#config.programas.find((x) => alAire(x, m));
    return p ? JSON.stringify([p.nombre, p.carpetas, p.artistas]) : "";
  }

  resumen(fecha: Date): ResumenProgramacion {
    const m = this.momento(fecha);
    const hoy: Dia = DIAS[m.dia]!;
    const activo = this.enCurso(fecha)?.info.nombre;
    return {
      archivo: this.archivo,
      existe: this.#existe,
      avisos: [...this.#avisosArchivo, ...this.#avisosMusica],
      zonaHoraria: this.zonaHoraria,
      hoy: this.#config.programas
        // Incluye el de anoche si sigue al aire después de medianoche.
        .filter((p) => p.dias.includes(hoy) || p.nombre === activo)
        .sort((a, b) => a.inicio.localeCompare(b.inicio))
        .map((p) => ({ ...this.#info(p), activo: p.nombre === activo })),
    };
  }

  #info(p: Programa): ProgramaInfo {
    return {
      nombre: p.nombre,
      descripcion: p.descripcion,
      dias: p.dias,
      inicio: p.inicio,
      fin: p.fin,
      canciones: this.#canciones.get(p)?.length ?? 0,
    };
  }
}
