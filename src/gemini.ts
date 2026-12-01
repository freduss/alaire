// Cliente mínimo de la API de Gemini (Google AI Studio), para probar el locutor con la capa gratuita.
// Se usa la API REST directamente para no agregar dependencias.
import { config } from "./config.ts";

const URL_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** Gemini no devolvió texto (bloqueo por seguridad, límite de tokens…). */
export class GeminiSinRespuesta extends Error {}

/** Gemini respondió con un error HTTP. `estado` 429 = se acabó la cuota gratuita. */
export class ErrorGemini extends Error {
  readonly estado: number;
  constructor(estado: number, mensaje: string) {
    super(`Gemini respondió ${estado}: ${mensaje}`);
    this.estado = estado;
  }
}

interface ParteGemini {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType?: string; data?: string };
}

interface RespuestaGemini {
  candidates?: { content?: { parts?: ParteGemini[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
}

export interface PeticionGemini {
  sistema: string;
  usuario: string;
  maxTokens: number;
  /** JSON Schema: si viene, Gemini responde solo con un JSON que lo cumple. */
  esquemaJson?: unknown;
}

/** Pide una respuesta a Gemini y devuelve el texto. Lanza `GeminiSinRespuesta` si no hubo texto. */
export async function pedirGemini({ sistema, usuario, maxTokens, esquemaJson }: PeticionGemini): Promise<string> {
  const generationConfig: Record<string, unknown> = { maxOutputTokens: maxTokens };
  if (esquemaJson) {
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseJsonSchema = esquemaJson;
  }
  const datos = await llamar(config.gemini.modelo, {
    systemInstruction: { parts: [{ text: sistema }] },
    contents: [{ role: "user", parts: [{ text: usuario }] }],
    generationConfig,
  });
  const candidato = datos.candidates?.[0];
  const texto = (candidato?.content?.parts ?? [])
    .flatMap((p) => (p.text && !p.thought ? [p.text] : []))
    .join("")
    .trim();
  if (!texto) throw new GeminiSinRespuesta(`Gemini no devolvió texto (${candidato?.finishReason ?? "sin respuesta"}).`);
  return texto;
}

async function llamar(modelo: string, cuerpo: unknown): Promise<RespuestaGemini> {
  const res = await fetch(`${URL_BASE}/${encodeURIComponent(modelo)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.gemini.apiKey },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(30_000),
  });
  const datos = (await res.json().catch(() => ({}))) as RespuestaGemini;
  if (!res.ok) throw new ErrorGemini(res.status, datos.error?.message ?? res.statusText);
  if (datos.promptFeedback?.blockReason) {
    throw new GeminiSinRespuesta(`Gemini bloqueó el texto (${datos.promptFeedback.blockReason}).`);
  }
  return datos;
}

// ---------------------------------------------------------------- Voz (texto a audio)

/** Convierte el texto en la voz del locutor. Devuelve un archivo WAV. */
export async function vozGemini(texto: string): Promise<Buffer> {
  const { modelo, voz, estilo } = config.gemini.voz;
  const datos = await llamar(modelo, {
    contents: [{ role: "user", parts: [{ text: `${estilo}:\n${texto}` }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voz } } },
    },
  });
  const audio = datos.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!audio?.data) throw new GeminiSinRespuesta(`Gemini no devolvió audio (${datos.candidates?.[0]?.finishReason ?? "sin respuesta"}).`);
  const bytes = Buffer.from(audio.data, "base64");
  // Unos modelos mandan el WAV completo; otros, audio crudo (audio/L16;rate=24000) al que hay que ponerle cabecera.
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF") return bytes;
  const tasa = Number(/rate=(\d+)/.exec(audio.mimeType ?? "")?.[1]) || 24_000;
  return conCabeceraWav(bytes, tasa);
}

/** Envuelve audio PCM de 16 bits mono en un archivo WAV. */
function conCabeceraWav(pcm: Buffer, tasa: number): Buffer {
  const c = Buffer.alloc(44);
  c.write("RIFF", 0, "ascii");
  c.writeUInt32LE(36 + pcm.length, 4);
  c.write("WAVEfmt ", 8, "ascii");
  c.writeUInt32LE(16, 16);
  c.writeUInt16LE(1, 20); // PCM
  c.writeUInt16LE(1, 22); // mono
  c.writeUInt32LE(tasa, 24);
  c.writeUInt32LE(tasa * 2, 28);
  c.writeUInt16LE(2, 32);
  c.writeUInt16LE(16, 34);
  c.write("data", 36, "ascii");
  c.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([c, pcm]);
}
