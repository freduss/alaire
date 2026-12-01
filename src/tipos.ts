// Tipos que comparten el servidor y el panel de cabina.
// Todo lo que viaja por la API o por los eventos SSE está descrito aquí.

export interface Cancion {
  id: string;
  artista: string;
  titulo: string;
  url: string;
}

/** Quién metió la canción a la fila. */
export type FuenteItem = "rotacion" | "operador" | "peticion";

/** Una canción formada en la fila. `uid` distingue dos veces la misma canción. */
export interface ItemCola extends Cancion {
  uid: number;
  /** Sin valor en filas guardadas por versiones anteriores: se trata como rotación. */
  fuente?: FuenteItem;
  /** Programa para el que se eligió (solo rotación); null si fue rotación general. */
  programa?: string | null;
  /** Si es una petición: el mensaje que la pidió. */
  msgId?: string;
  pedidaPor?: string;
  dedicatoria?: string;
  /** Cuándo empezó a sonar (ISO); solo en lo que ya sonó o está sonando. */
  sonoEn?: string;
}

// ---------------------------------------------------------------- Programación

export const DIAS = ["dom", "lun", "mar", "mie", "jue", "vie", "sab"] as const;
export type Dia = (typeof DIAS)[number];

/** Un bloque de la programación, tal como lo ve el panel. */
export interface ProgramaInfo {
  nombre: string;
  descripcion: string;
  dias: Dia[];
  /** "HH:MM" en la zona horaria de la programación. */
  inicio: string;
  fin: string;
  /** Canciones de la fonoteca que caben en el programa. */
  canciones: number;
}

export interface ResumenProgramacion {
  archivo: string;
  /** false si no hay programacion.json: se usa rotación general. */
  existe: boolean;
  /** Problemas al leer el archivo (formato, carpetas vacías…). */
  avisos: string[];
  zonaHoraria: string;
  /** Programas de hoy en orden de inicio. */
  hoy: Array<ProgramaInfo & { activo: boolean }>;
}

export type EstadoMensaje = "analizando" | "pendiente" | "aprobado" | "rechazado" | "leido";
/** Estados que el operador puede poner a mano. */
export const ESTADOS_EDITABLES = ["pendiente", "aprobado", "rechazado", "leido"] as const satisfies readonly EstadoMensaje[];
export type EstadoEditable = (typeof ESTADOS_EDITABLES)[number];

export type Origen = "whatsapp" | "cabina";
export type Moderacion = "auto" | "manual";

/** Lo que Claude (o el operador) decide sobre un mensaje. */
export interface Analisis {
  apto: boolean;
  motivo: string;
  nombre_al_aire: string;
  texto_al_aire: string;
  es_peticion: boolean;
  peticion_titulo: string;
  peticion_artista: string;
  dedicatoria: string;
  /** Pregunta algo a la cabina (qué suena, horarios…). Falta en mensajes de versiones anteriores. */
  es_pregunta?: boolean;
  /** false si solo pregunta algo y no hay nada que leer al aire. */
  leer_al_aire?: boolean;
}

/** Qué pasó con la canción que pidió un oyente. */
export type EstadoPeticion =
  | "en_fila" // se formó en la fila
  | "ya_en_fila" // alguien más ya la había pedido o ya estaba formada
  | "sono_hace_poco" // sonó hace poco (o está sonando)
  | "limite" // este número ya pidió otra hace poco
  | "no_encontrada"; // no está en la fonoteca

export interface ResultadoPeticion {
  estado: EstadoPeticion;
  /** Lugar en la fila (1 = la siguiente), si está formada. */
  posicion?: number;
}

export interface Mensaje {
  id: string;
  /** Id de WhatsApp, para ignorar reintentos de Meta. */
  waId: string | null;
  /** Número del oyente. */
  de: string | null;
  nombre: string;
  tipo: string;
  texto: string;
  recibido: string;
  origen: Origen;
  estado: EstadoMensaje;
  analisis: Analisis | null;
  cancion: Cancion | null;
  /** Qué pasó con la petición, si pidió canción. */
  peticion?: ResultadoPeticion | null;
  /** Lo que se le contestó por WhatsApp, en orden. */
  respuestas?: string[];
}

// ---------------------------------------------------------------- Locutor

export type TipoIntervencion = "apertura" | "transicion" | "mensaje";
export type FuenteGuion = "ia" | "plantilla";

export interface CancionBreve {
  titulo: string;
  artista: string;
}

export interface CancionPresentada extends CancionBreve {
  pedidaPor?: string;
  dedicatoria?: string;
}

export interface ProgramaBreve {
  nombre: string;
  descripcion: string;
}

/** Lo que se pide para escribir un guion. */
export interface PeticionGuion {
  tipo: TipoIntervencion;
  anterior: CancionBreve | null;
  siguiente: CancionPresentada | null;
  mensajeIds: string[];
  notas: string[];
  /** Programa al aire. Si no se indica, se usa el que está en curso. */
  programa?: ProgramaBreve | null;
  /** El programa acaba de empezar: el locutor lo presenta. */
  inicioPrograma?: boolean;
  /** Empezó una hora nueva: el locutor da la hora e identifica la estación. */
  identificarHora?: boolean;
}

export interface Guion {
  texto: string;
  fuente: FuenteGuion;
  /** Ruta del audio con la voz natural (Gemini), si se está generando. Sin ella, el panel usa la voz del navegador. */
  audio?: string;
}

/** Lo que dice el locutor antes de una canción y qué mensajes lee. */
export interface Plan extends Guion {
  mensajeIds: string[];
}

// ---------------------------------------------------------------- Emisión

export const VALORES_CADA_N = [1, 2, 3, 4] as const;
export type CadaN = (typeof VALORES_CADA_N)[number];

export interface FotoEmision {
  alAire: boolean;
  /** Programa en curso según el horario; null si no hay ninguno (rotación general). */
  programa: ProgramaInfo | null;
  actual: ItemCola | null;
  cola: ItemCola[];
  historial: ItemCola[];
  cadaN: CadaN;
}

export interface RespuestaSiguiente {
  cancion: ItemCola | null;
  plan: Plan | null;
}

export type AccionCola =
  | { accion: "mover"; uid: number; d: 1 | -1 }
  | { accion: "quitar"; uid: number }
  | { accion: "agregar"; id: string; alFrente?: boolean };

// ---------------------------------------------------------------- Servidor

export interface EstadoServidor {
  estacion: string;
  ia: boolean;
  /** "Claude" o "Gemini". */
  iaNombre: string;
  /** Hay voz natural generada por Gemini. */
  vozIa: boolean;
  whatsapp: boolean;
  responder: boolean;
  carpetaMusica: string | null;
  totalCanciones: number;
  totalJingles: number;
  moderacion: Moderacion;
}

export interface ConfigCabina {
  moderacion: Moderacion;
}

/** Eventos SSE que el servidor manda al panel. */
export interface MapaEventos {
  hola: Record<string, never>;
  mensaje: Mensaje;
  emision: FotoEmision;
  config: ConfigCabina;
}
