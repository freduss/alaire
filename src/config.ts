// Configuración leída del archivo .env, en un solo lugar.
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = process.env;

/** Lee un número entero positivo del .env, o usa el valor por defecto. */
function entero(valor: string | undefined, porDefecto: number): number {
  const n = Number(valor);
  return valor && Number.isInteger(n) && n >= 0 ? n : porDefecto;
}

function proveedorIa(): "claude" | "gemini" {
  const elegido = (env.PROVEEDOR_IA || "").trim().toLowerCase();
  if (elegido === "claude" || elegido === "gemini") return elegido;
  if (elegido) console.warn(`[config] PROVEEDOR_IA="${env.PROVEEDOR_IA}" no se reconoce; usa "claude" o "gemini".`);
  if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN && env.GEMINI_API_KEY) return "gemini";
  return "claude";
}

export const config = {
  estacion: env.NOMBRE_ESTACION || "Mi Radio",
  lema: env.LEMA_ESTACION || "La voz de tu comunidad",
  /** Nombre con el que se presenta el locutor ("Soy Pepe…"). Vacío: no se presenta con nombre. */
  locutor: env.NOMBRE_LOCUTOR || "",
  numeroCabina: env.NUMERO_CABINA || "",

  carpetaMusica: env.CARPETA_MUSICA || null,
  carpetaJingles: env.CARPETA_JINGLES || null,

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
  proveedorIa: proveedorIa(),
  modeloClaude: env.MODELO_CLAUDE || "claude-opus-5-5",
  /** Gemini (Google AI Studio). La capa gratuita sirve para pruebas. */
  gemini: {
    apiKey: env.GEMINI_API_KEY || "",
    modelo: env.MODELO_GEMINI || "gemini-flash-lite-latest",
    /** Voz natural del locutor generada por Gemini. Si falla o se acaba la cuota, el panel usa la voz del navegador. */
    voz: {
      activa: Boolean(env.GEMINI_API_KEY) && env.VOZ_GEMINI !== "false",
      modelo: env.MODELO_VOZ_GEMINI || "gemini-3.8-flash-lite-tts",
      /** Voces de Gemini: Puck, Charon, Fenrir, Orus, Kore, Aoede… */
      voz: env.VOZ_GEMINI_NOMBRE || "Puck",
      estilo: env.ESTILO_VOZ_GEMINI || "Dilo como locutor de radio regional mexicano, con voz cálida, alegre y con energía",
    },
  },
  /** Si Claude tarda más que esto en escribir un guion, el locutor usa una plantilla. */
  limiteGuionMs: 15_000,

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
    /** Horario de programas. Lo edita la estación; ver programacion.ejemplo.json. */
    programacion: env.PROGRAMACION ? path.resolve(env.PROGRAMACION) : path.join(raiz, "programacion.json"),
    publico: path.join(raiz, "public"),
  },
} as const;
