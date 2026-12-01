// Programación por horario: qué programa va al aire a cada hora y qué música le toca.
// Se lee de programacion.json (lo edita la estación). Sin ese archivo, todo es rotación general.
import fs from "node:fs/promises";
import { z } from "zod";
import { normalizar, type Biblioteca } from "./biblioteca.ts";
import { DIAS, type Cancion, type Dia, type ProgramaInfo, type ResumenProgramacion } from "./tipos.ts";

// ---------------------------------------------------------------- Formato del archivo

const Hora = z
  .string()
  .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'usa el formato "HH:MM" de 24 horas, por ejemplo "06:00" o "18:30"');

const EsquemaPrograma = z
  .object({
    nombre: z.string().trim().min(1, "falta el nombre"),
    descripcion: z.string().default(""),
    dias: z.array(z.enum(DIAS)).min(1).default([...DIAS]),
    inicio: Hora,
    fin: Hora,
    /** Subcarpetas de CARPETA_MUSICA, por ejemplo "Rancheras" o "Banda/Clásicos". */
    carpetas: z.array(z.string()).default([]),
    /** Artistas, tal como aparecen en "Artista - Título.mp3". */
    artistas: z.array(z.string()).default([]),
  })
  .refine((p) => p.inicio !== p.fin, { message: "inicio y fin no pueden ser iguales" });

const EsquemaProgramacion = z.object({
  zonaHoraria: z.string().default("America/Mexico_City"),
  /** Cuántas canciones deben pasar antes de repetir artista. */
  separacionArtista: z.number().int().min(0).max(20).default(3),
  /** El locutor da la hora e identifica la estación al empezar cada hora. */
  identificarCadaHora: z.boolean().default(true),
  programas: z.array(EsquemaPrograma).default([]),
});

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

// ---------------------------------------------------------------- Programador

export interface ProgramaEnCurso {
  info: ProgramaInfo;
  /** Vacío si sus carpetas/artistas no tienen canciones: se usa la rotación general. */
  canciones: Cancion[];
}

const VACIA: Configuracion = EsquemaProgramacion.parse({});

export class Programador {
  readonly archivo: string;
  #config: Configuracion = VACIA;
  #existe = false;
  #avisosArchivo: string[] = [];
  #avisosMusica: string[] = [];
  #canciones = new Map<Programa, Cancion[]>();

  constructor(archivo: string) {
    this.archivo = archivo;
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
    return p ? { info: this.#info(p), canciones: this.#canciones.get(p) ?? [] } : null;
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
