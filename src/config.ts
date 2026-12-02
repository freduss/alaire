// Configuración en un solo lugar. Los valores salen del .env y se pueden cambiar desde el panel
// (apartado Configuración, ver configuracion.ts): por eso no es `as const` y hay que leerlos en cada uso,
// no copiarlos a constantes al cargar el módulo. Los objetos anidados se modifican en su lugar.
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = process.env;

/** Lee un número entero positivo del .env, o usa el valor por defecto. */
function entero(valor: string | undefined, porDefecto: number): number {
  const n = Number(valor);
  return valor && Number.isInteger(n) && n >= 0 ? n : porDefecto;
}

export type Proveedor = "claude" | "gemini";

function proveedorDelEnv(): Proveedor | "" {
  const elegido = (env.PROVEEDOR_IA || "").trim().toLowerCase();
  if (elegido === "claude" || elegido === "gemini") return elegido;
  if (elegido) console.warn(`[config] PROVEEDOR_IA="${env.PROVEEDOR_IA}" no se reconoce; usa "claude" o "gemini".`);
  return "";
}

export const config = {
  estacion: env.NOMBRE_ESTACION || "Mi Radio",
  lema: env.LEMA_ESTACION || "La voz de tu comunidad",
  /** Nombre con el que se presenta el locutor ("Soy Pepe…"). Vacío: no se presenta con nombre. */
  locutor: env.NOMBRE_LOCUTOR || "",
  numeroCabina: env.NUMERO_CABINA || "",

  carpetaMusica: env.CARPETA_MUSICA || null,
  carpetaJingles: env.CARPETA_JINGLES || null,
  /** Spots de la pauta comercial (los anuncios de las campañas salen de aquí). */
  carpetaAnuncios: env.CARPETA_ANUNCIOS || null,
  /** Locuciones pregrabadas de hora y temperatura (HRS07, MIN15, TMP25, HUM60…). */
  carpetaLocuciones: env.CARPETA_LOCUCIONES || null,

  puertoPanel: Number(env.PUERTO_PANEL || 3000),
  puertoWebhook: Number(env.PUERTO_WEBHOOK || 3001),
  /**
   * Interfaz donde escucha el webhook. El túnel (cloudflared/ngrok) corre en esta misma PC, así que basta
   * con 127.0.0.1; usa 0.0.0.0 solo si el túnel está en otra máquina de la red.
   */
  hostWebhook: env.HOST_WEBHOOK || "127.0.0.1",

  /**
   * Qué IA modera y escribe: "claude" o "gemini". Si no se indica, se usa Claude cuando hay clave de
   * Anthropic y, si no, Gemini cuando hay clave de Google.
   */
  /** "" = automático (ver `proveedorIa`). */
  proveedorElegido: proveedorDelEnv(),
  /** El proveedor en uso: el elegido o, en automático, Claude si hay clave de Anthropic y si no Gemini si hay clave de Google. */
  get proveedorIa(): Proveedor {
    if (this.proveedorElegido) return this.proveedorElegido;
    if (!this.anthropicKey && !env.ANTHROPIC_AUTH_TOKEN && this.gemini.apiKey) return "gemini";
    return "claude";
  },
  anthropicKey: env.ANTHROPIC_API_KEY || "",
  modeloClaude: env.MODELO_CLAUDE || "claude-opus-5-5",
  /** Gemini (Google AI Studio). La capa gratuita sirve para pruebas. */
  gemini: {
    apiKey: env.GEMINI_API_KEY || "",
    modelo: env.MODELO_GEMINI || "gemini-flash-lite-latest",
    /** Voz natural del locutor generada por Gemini. Si falla o se acaba la cuota, el panel usa la voz del navegador. */
    voz: {
      /** Se puede apagar aunque haya clave de Gemini. */
      encendida: env.VOZ_GEMINI !== "false",
      /** Hay voz natural: encendida y con clave de Gemini. */
      get activa(): boolean {
        return this.encendida && Boolean(config.gemini.apiKey);
      },
      modelo: env.MODELO_VOZ_GEMINI || "gemini-3.8-flash-lite-tts",
      /** Voces de Gemini: Puck, Charon, Fenrir, Orus, Kore, Aoede… */
      voz: env.VOZ_GEMINI_NOMBRE || "Puck",
      estilo: env.ESTILO_VOZ_GEMINI || "Dilo como locutor de radio regional mexicano, con voz cálida, alegre y con energía",
    },
  },
  /** Si Claude tarda más que esto en escribir un guion, el locutor usa una plantilla. */
  limiteGuionMs: 15_000,

  /** Ciudad de la estación para el clima (Open-Meteo). Las coordenadas se buscan a partir del nombre. */
  clima: {
    ciudad: env.CIUDAD_CLIMA || "",
    latitud: null as number | null,
    longitud: null as number | null,
    lugar: "",
  },

  /** Dónde escuchar la estación; se menciona al avisar que suena una petición (opcional). */
  sitioWeb: env.SITIO_ESTACION || "",

  /** Límites por oyente (número de WhatsApp). Los mensajes capturados en cabina no tienen límite. */
  limites: {
    /** Mensajes por número cada 10 minutos; los demás se descartan sin pasar por Claude. */
    mensajes: entero(env.LIMITE_MENSAJES, 5),
    ventanaMensajesMin: 10,
    /** Minutos que debe esperar un número entre una petición y otra. */
    minutosEntrePeticiones: entero(env.MINUTOS_ENTRE_PETICIONES, 30),
    /** Minutos antes de que una canción pueda volver a pedirse. */
    minutosRepetirCancion: entero(env.MINUTOS_REPETIR_CANCION, 60),
  },

  whatsapp: {
    verifyToken: env.WHATSAPP_VERIFY_TOKEN || "",
    appSecret: env.WHATSAPP_APP_SECRET || "",
    token: env.WHATSAPP_TOKEN || "",
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || "",
    versionGraph: env.GRAPH_API_VERSION || "v23.0",
    responder: env.WHATSAPP_RESPONDER === "true",
  },

  archivos: {
    mensajes: path.join(raiz, "data", "mensajes.json"),
    emision: path.join(raiz, "data", "emision.json"),
    /** Campañas y tandas de la pauta comercial (tienen datos de clientes: no se suben al repositorio). */
    pauta: path.join(raiz, "data", "pauta.json"),
    /** Volumen parejo: cuánto bajar cada archivo (lo mide el panel). */
    niveles: path.join(raiz, "data", "niveles.json"),
    /** Eventos programados (Himno Nacional, enlaces, cortinas a hora fija). */
    agenda: path.join(raiz, "data", "agenda.json"),
    /** Carpetas elegidas desde el panel (mandan sobre las del .env). */
    carpetas: path.join(raiz, "data", "carpetas.json"),
    /** Un archivo por día con lo que salió al aire. */
    bitacora: path.join(raiz, "data", "bitacora"),
    /** Horario de programas. Lo edita la estación; ver programacion.ejemplo.json. */
    programacion: env.PROGRAMACION ? path.resolve(env.PROGRAMACION) : path.join(raiz, "programacion.json"),
    /** Lo que se cambia desde el apartado Configuración del panel (manda sobre el .env). Tiene claves: no se sube. */
    configuracion: path.join(raiz, "data", "configuracion.json"),
    publico: path.join(raiz, "public"),
  },
};
