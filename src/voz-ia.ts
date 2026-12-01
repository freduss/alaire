// Voz natural del locutor generada con Gemini.
// El audio se empieza a generar en cuanto se escribe el guion (unos 45 s antes de que termine la canción),
// así que cuando el panel lo pide ya suele estar listo. Si no se puede generar, el panel usa la voz del navegador.
import crypto from "node:crypto";
import { config } from "./config.ts";
import { ErrorGemini, vozGemini } from "./gemini.ts";

/** Audios que se guardan en memoria; los más viejos se descartan. */
const MAX_AUDIOS = 20;
/** Si se acaba la cuota gratuita, no se vuelve a intentar durante este tiempo. */
const PAUSA_SIN_CUOTA_MS = 10 * 60_000;

export class VozIa {
  readonly #audios = new Map<string, Promise<Buffer | null>>();
  #pausaHasta = 0;

  get disponible(): boolean {
    return config.gemini.voz.activa;
  }

  /** Empieza a generar el audio del texto y devuelve la ruta donde el panel lo pide, o undefined si no hay voz IA. */
  preparar(texto: string): string | undefined {
    if (!this.disponible || !texto.trim() || Date.now() < this.#pausaHasta) return undefined;
    const id = crypto.randomUUID();
    const audio = vozGemini(texto).catch((err: Error) => {
      if (err instanceof ErrorGemini && err.estado === 429) {
        this.#pausaHasta = Date.now() + PAUSA_SIN_CUOTA_MS;
        console.warn("[voz] Se acabó la cuota de voz de Gemini; se usa la voz del navegador por 10 minutos.");
      } else {
        console.error("[voz] No se pudo generar la voz:", err.message);
      }
      return null;
    });
    this.#audios.set(id, audio);
    for (const viejo of this.#audios.keys()) {
      if (this.#audios.size <= MAX_AUDIOS) break;
      this.#audios.delete(viejo);
    }
    return `/api/voz/${id}`;
  }

  /** El audio (WAV) cuando esté listo; null si falló o ya no existe. */
  async obtener(id: string): Promise<Buffer | null> {
    return (await this.#audios.get(id)) ?? null;
  }
}
