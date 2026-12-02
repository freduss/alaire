// Volumen parejo: mide qué tan fuerte está cada archivo y calcula cuánto bajarlo para que todo suene parejo.
//
// La medición la hace el navegador en segundo plano (descarga el archivo de este mismo servidor y lo decodifica
// sin reproducirlo) y se guarda en el servidor (data/niveles.json) para no repetirla. Como la música sale por el
// elemento <audio> (no por Web Audio, ver medidor.ts), solo se puede BAJAR el volumen: los archivos fuertes se
// llevan al nivel de referencia y los suaves se quedan como están.
import { api } from "./api.ts";

/** Nivel de referencia (dB RMS sin silencios), parecido a -17 LUFS. */
const REFERENCIA_DB = -18;
/** Como mucho se baja esto, para no dejar inaudible un archivo con un pico raro. */
const MAX_BAJA_DB = -15;
/** Archivos más grandes no se miden (tardaría y ocuparía mucha memoria). */
const MAX_BYTES = 60 * 1024 * 1024;

/** url → ajuste en dB (≤ 0). */
const ajustes = new Map<string, number>();
const pendientes: string[] = [];
const enCola = new Set<string>();
let trabajando = false;

/** Lo ya medido (en el servidor) al abrir el panel. */
export async function cargarNiveles(): Promise<void> {
  for (const [url, db] of Object.entries(await api.niveles())) ajustes.set(url, db);
}

/** Multiplicador de volumen (0..1) para un archivo; 1 si aún no se mide. */
export function ganancia(url: string): number {
  const db = ajustes.get(url);
  return db === undefined ? 1 : 10 ** (db / 20);
}

/** Pide medir lo que falte (uno a la vez, sin estorbar la reproducción). Solo archivos de este servidor. */
export function medirNiveles(urls: readonly string[]): void {
  for (const url of urls) {
    if (!url.startsWith("/") || ajustes.has(url) || enCola.has(url)) continue;
    enCola.add(url);
    pendientes.push(url);
  }
  void trabajar();
}

async function trabajar(): Promise<void> {
  if (trabajando) return;
  trabajando = true;
  try {
    for (let url = pendientes.shift(); url; url = pendientes.shift()) {
      try {
        const db = await medir(url);
        if (db !== null) {
          ajustes.set(url, db);
          api.guardarNivel(url, db).catch(() => {});
        }
      } catch (err) {
        console.warn("[niveles] No se pudo medir", url, err);
      }
      // Un respiro entre archivos para no cargar la PC de cabina.
      await new Promise((r) => setTimeout(r, 500));
    }
  } finally {
    trabajando = false;
  }
}

/** Ajuste en dB para llevar el archivo al nivel de referencia (solo hacia abajo). */
async function medir(url: string): Promise<number | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  const tam = Number(res.headers.get("content-length") || 0);
  if (tam > MAX_BYTES) return null;
  const datos = await res.arrayBuffer();
  // Un contexto "fuera de línea" decodifica sin reproducir y sin pedir permiso de audio.
  const audio = await new OfflineAudioContext(1, 1, 44_100).decodeAudioData(datos);
  // RMS por bloques de 400 ms, sin contar los silencios (intro, final, pausas).
  const bloque = Math.round(audio.sampleRate * 0.4);
  const canales = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  let suma = 0;
  let cuenta = 0;
  for (let inicio = 0; inicio + bloque <= audio.length; inicio += bloque) {
    let energia = 0;
    for (const datosCanal of canales) {
      for (let i = inicio; i < inicio + bloque; i += 4) energia += datosCanal[i]! * datosCanal[i]!;
    }
    const media = energia / ((bloque / 4) * canales.length);
    if (media > 1e-5) {
      // Más de -50 dB: no es silencio.
      suma += media;
      cuenta++;
    }
  }
  if (!cuenta) return 0;
  const nivel = 10 * Math.log10(suma / cuenta);
  return Math.round(Math.max(MAX_BAJA_DB, Math.min(0, REFERENCIA_DB - nivel)) * 10) / 10;
}
