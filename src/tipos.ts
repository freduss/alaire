// Tipos que comparten el servidor y el panel de cabina.
// Todo lo que viaja por la API o por los eventos SSE está descrito aquí.

export interface Cancion {
  id: string;
  artista: string;
  titulo: string;
  url: string;
}

/**
 * Quién metió la canción a la fila. "anuncio": spot de una campaña de la pauta comercial;
 * "evento": un evento programado (archivo o enlace a una señal de internet); "cortinilla": la pone el reloj de formato;
 * "hora": hora y temperatura con locuciones pregrabadas (o con la voz del locutor si no hay).
 */
export type FuenteItem = "rotacion" | "operador" | "peticion" | "anuncio" | "evento" | "cortinilla" | "hora";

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
  /** Si es un anuncio: la campaña de la pauta (en `titulo` va el nombre de la campaña y en `artista` el cliente). */
  campanaId?: string;
  /** Si es un evento programado: cuál. */
  eventoId?: string;
  /** Segundos que dura, para los enlaces a una señal de internet (que no terminan solos). */
  duracion?: number;
  /** El reloj de formato pide que el locutor entre antes de esta canción. */
  hablar?: boolean;
  /** Hora y temperatura: las locuciones que se tocan una tras otra (se arman justo al salir al aire). */
  partes?: string[];
  /** Hora y temperatura sin locuciones grabadas: lo que dice la voz del locutor. */
  texto?: string;
}

// ---------------------------------------------------------------- Clima (Open-Meteo)

export interface ClimaActual {
  /** °C, redondeada. */
  temperatura: number;
  /** % de humedad relativa. */
  humedad: number;
  /** km/h. */
  viento: number;
  /** "despejado", "con lluvia"…; puede ir vacío. */
  descripcion: string;
  icono: string;
  /** Ciudad, estado y país. */
  lugar: string;
  /** Cuándo se consultó (ISO). */
  actualizado: string;
}

// ---------------------------------------------------------------- Configuración (apartado del panel)

export const SECCIONES_CONFIG = ["estacion", "ia", "voz", "whatsapp", "limites"] as const;
export type SeccionConfig = (typeof SECCIONES_CONFIG)[number];

/** Una clave o contraseña: el panel nunca recibe el valor, solo si está puesta y cómo termina. */
export interface Secreto {
  configurada: boolean;
  /** Últimos caracteres ("…a1b2") para reconocerla; vacío si es muy corta. */
  final: string;
  desde: "panel" | "env" | null;
}

export interface VistaConfiguracion {
  estacion: {
    nombre: string;
    lema: string;
    locutor: string;
    numeroCabina: string;
    sitioWeb: string;
    /** Ciudad para el clima, como la escribió el operador. */
    ciudad: string;
    /** Cómo la encontró el buscador ("Puebla, Puebla, México"); vacío si no hay. */
    lugar: string;
  };
  ia: {
    /** "" = automático. */
    proveedor: "" | "claude" | "gemini";
    enUso: "claude" | "gemini";
    disponible: boolean;
    anthropicKey: Secreto;
    modeloClaude: string;
    geminiKey: Secreto;
    modeloGemini: string;
  };
  voz: { encendida: boolean; disponible: boolean; voz: string; estilo: string; modelo: string };
  whatsapp: {
    verifyToken: Secreto;
    appSecret: Secreto;
    token: Secreto;
    phoneNumberId: string;
    responder: boolean;
    configurado: boolean;
    puedeResponder: boolean;
    /** Dónde escucha el webhook en esta PC (lo que se expone con el túnel). */
    webhook: string;
  };
  limites: { mensajes: number; minutosEntrePeticiones: number; minutosRepetirCancion: number };
  /** Secciones con cambios guardados en el panel; las demás salen del .env. */
  desdePanel: SeccionConfig[];
}

export type RespuestaConfiguracion = { ok: true; configuracion: VistaConfiguracion } | { ok: false; errores: string[] };

export interface ResultadoPrueba {
  ok: boolean;
  mensaje: string;
}

// ---------------------------------------------------------------- Carpetas (se eligen desde el panel)

export const TIPOS_CARPETA = ["musica", "jingles", "anuncios", "locuciones"] as const;
export type TipoCarpeta = (typeof TIPOS_CARPETA)[number];

export interface InfoCarpeta {
  tipo: TipoCarpeta;
  ruta: string | null;
  /** De dónde salió: elegida en el panel, del .env, o sin configurar. */
  desde: "panel" | "env" | null;
  /** Archivos de audio encontrados. */
  archivos: number;
  /** La del .env, para poder regresar a ella. */
  rutaEnv: string | null;
}

/** Lo que muestra el explorador de carpetas del panel. Sin `ruta`: la lista de unidades (C:, D:…). */
export interface ContenidoCarpeta {
  ruta: string | null;
  /** Carpeta de arriba; null si ya es la raíz de una unidad. */
  padre: string | null;
  carpetas: string[];
  unidades: string[];
  /** Carpeta del usuario, para empezar. */
  inicio: string;
}

export type RespuestaCarpeta = { ok: true; carpetas: InfoCarpeta[] } | { ok: false; error: string };

// ---------------------------------------------------------------- Bitácora de emisión

export type TipoBitacora = "cancion" | "anuncio" | "locutor" | "evento" | "cortinilla" | "hora";

/** Lo que salió al aire, en el orden en que salió. Se guarda un archivo por día (data/bitacora/AAAA-MM-DD.jsonl). */
export interface EntradaBitacora {
  /** Momento exacto (ISO). */
  en: string;
  /** Hora en la zona de la estación, "HH:MM:SS". */
  hora: string;
  tipo: TipoBitacora;
  /** Título de la canción, nombre de la campaña o "Locutor". */
  titulo: string;
  /** Artista, cliente o vacío. */
  artista: string;
  /** Archivo relativo a su carpeta (canciones y anuncios). */
  archivo?: string;
  fuente?: FuenteItem;
  programa?: string | null;
  pedidaPor?: string;
  campanaId?: string;
  /** Lo que dijo el locutor. */
  texto?: string;
}

export interface DiaBitacora {
  /** "AAAA-MM-DD" en la zona de la estación. */
  fecha: string;
  entradas: EntradaBitacora[];
}

// ---------------------------------------------------------------- Eventos programados

export const TIPOS_EVENTO = ["archivo", "enlace", "locucion"] as const;
/** archivo: pone un audio · enlace: conecta una señal de internet un rato · locucion: el locutor lee un texto. */
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

/** Un evento a hora fija (el Himno Nacional, La Hora Nacional, la cortina del noticiero…). */
export interface Evento {
  id: string;
  nombre: string;
  tipo: TipoEvento;
  dias: Dia[];
  /** "HH:MM" en la zona horaria de la estación. */
  hora: string;
  /** "inmediato": a la hora exacta, bajando lo que suena · "espera": en cuanto termine la canción. */
  modo: "inmediato" | "espera";
  activo: boolean;
  /** Para "archivo": de qué carpeta y cuál (ruta relativa a esa carpeta). */
  biblioteca: "jingles" | "musica";
  archivo: string;
  /** Para "enlace": la dirección de la señal y cuántos minutos dura. */
  url: string;
  duracionMin: number;
  /** Para "locucion": lo que dice el locutor. */
  texto: string;
}

export interface EstadoAgenda {
  eventos: Evento[];
  /** El siguiente evento activo que va a sonar, con su momento (ISO). */
  proximo: { id: string; nombre: string; cuando: string } | null;
  avisos: string[];
}

export type RespuestaAgenda = { ok: true; agenda: EstadoAgenda } | { ok: false; errores: string[] };

// ---------------------------------------------------------------- Pauta comercial

/** Una campaña: los spots de un cliente, cuándo van y cuántas veces al día. */
export interface Campana {
  id: string;
  cliente: string;
  nombre: string;
  /** Archivos de CARPETA_ANUNCIOS; si son varios, se van turnando. */
  anuncios: string[];
  /** Vigencia, "AAAA-MM-DD" (los dos días cuentan). */
  desde: string;
  hasta: string;
  dias: Dia[];
  /** Franja del día en que puede sonar, "HH:MM" (fin puede ser "24:00"; no cruza la medianoche). */
  inicio: string;
  fin: string;
  impactosPorDia: number;
  activa: boolean;
}

export interface AjustesPauta {
  /** Minutos de cada hora en que va una tanda comercial (por ejemplo 15 y 45). */
  minutosTanda: number[];
  /** Máximo de anuncios en una tanda. */
  maxPorTanda: number;
}

export interface EstadoPauta {
  ajustes: AjustesPauta;
  campanas: Campana[];
  /** Archivos de CARPETA_ANUNCIOS. */
  anuncios: Cancion[];
  carpetaAnuncios: string | null;
  /** Hoy en la zona de la estación, y cuántas veces salió hoy cada campaña (por id). */
  fecha: string;
  emitidosHoy: Record<string, number>;
  /** Problemas de la pauta guardada (anuncios que ya no existen…). */
  avisos: string[];
}

/** Resultado de guardar algo de la pauta: el estado nuevo o los errores. */
export type RespuestaPauta = { ok: true; pauta: EstadoPauta } | { ok: false; errores: string[] };

export interface FilaReportePauta {
  fecha: string;
  campanaId: string;
  cliente: string;
  campana: string;
  programados: number;
  emitidos: number;
}

export interface ReportePauta {
  desde: string;
  hasta: string;
  filas: FilaReportePauta[];
  /** Cada vez que salió un anuncio de las campañas del reporte, con su día ("AAAA-MM-DD"). */
  emisiones: Array<EntradaBitacora & { fecha: string }>;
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

/** Un programa tal como se guarda en programacion.json (lo edita el apartado Programación del panel). */
export interface ProgramaEditable {
  nombre: string;
  descripcion: string;
  dias: Dia[];
  /** "HH:MM" de 24 horas; `fin` puede ser "24:00" o menor que `inicio` (cruza la medianoche). */
  inicio: string;
  fin: string;
  /** Subcarpetas de CARPETA_MUSICA. */
  carpetas: string[];
  /** Artistas, tal como aparecen en "Artista - Título.mp3". */
  artistas: string[];
  /** Id del reloj de formato del programa; vacío: sin reloj (música al azar y el locutor cada N canciones). */
  reloj: string;
}

/** Un paso del reloj: una canción (del programa o de una carpeta), una cortinilla, una entrada del locutor o la hora y temperatura. */
export interface PasoReloj {
  tipo: "cancion" | "cortinilla" | "locutor" | "hora";
  /** Canción: subcarpeta de la música (vacío = la música del programa). Cortinilla: subcarpeta o archivo de cortinillas (vacío = cualquiera). */
  carpeta: string;
}

/** Reloj de formato: la plantilla de cada hora. La secuencia se repite; al empezar cada hora puede ir una identificación. */
export interface RelojEditable {
  id: string;
  nombre: string;
  secuencia: PasoReloj[];
  /** Cortinilla (archivo o subcarpeta de cortinillas) al empezar cada hora; vacío = sin identificación. */
  identificacion: string;
  /** Minutos de tanda propios; null = los de la pauta comercial. */
  minutosTanda: number[] | null;
}

/** Todo programacion.json. Si dos programas se enciman, gana el que está primero en `programas`. */
export interface ProgramacionEditable {
  zonaHoraria: string;
  separacionArtista: number;
  identificarCadaHora: boolean;
  programas: ProgramaEditable[];
  relojes: RelojEditable[];
  /** Reloj para las horas sin programa (rotación general); vacío = sin reloj. */
  relojGeneral: string;
}

/** Lo que el panel necesita para abrir el editor. */
export interface EditorProgramacion {
  archivo: string;
  existe: boolean;
  /** Problemas del archivo actual (por ejemplo, si se editó a mano y tiene errores). */
  avisos: string[];
  datos: ProgramacionEditable;
}

/** Resultado de revisar (o guardar) una programación desde el editor. */
export interface RevisionProgramacion {
  /** false si hay errores: no se puede guardar. */
  ok: boolean;
  errores: string[];
  /** Se puede guardar, pero conviene revisarlo (programas encimados, carpetas sin canciones…). */
  avisos: string[];
  /** Canciones de la fonoteca que le tocan a cada programa, en el mismo orden. Vacío si hay errores. */
  canciones: number[];
}

export type EstadoMensaje ="analizando" | "pendiente" | "aprobado" | "rechazado" | "leido";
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
  totalAnuncios: number;
  /** Locuciones de hora y temperatura reconocidas en su carpeta. */
  locuciones: { hora: number; minuto: number; temperatura: number; humedad: number };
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
  clima: ClimaActual | null;
  /** Cambió la agenda de eventos o ya salió uno (para el próximo evento de la barra de estado). */
  agenda: EstadoAgenda;
  /** Un evento puntual: los paneles al aire bajan lo que suena y pasan a lo siguiente de la fila. */
  interrumpir: { eventoId: string };
  /** Un evento de locución: el panel lo dice al aire. */
  decir: { texto: string; eventoId: string };
}
