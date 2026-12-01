// Voz del locutor: la voz natural de Gemini (audio que genera el servidor) o la Web Speech API del navegador
// (en Edge trae las voces naturales de Windows). Si la de Gemini falla, se usa la del navegador.
import { api } from "./api.ts";
import { $, h } from "./dom.ts";
import { ajustes, estado } from "./estado.ts";

/** Valor de la opción "voz de Gemini" en el selector de voz. */
const VOZ_GEMINI = "gemini";

let voces: SpeechSynthesisVoice[] = [];

function puntajeVoz(v: SpeechSynthesisVoice): number {
  let p = 0;
  if (/es-MX/i.test(v.lang)) p += 4;
  else if (/es-US|es-419/i.test(v.lang)) p += 2;
  if (/natural|online|neural/i.test(v.name)) p += 3;
  return p;
}

export function cargarVoces(): void {
  voces = speechSynthesis
    .getVoices()
    .filter((v) => v.lang.toLowerCase().startsWith("es"))
    .sort((a, b) => puntajeVoz(b) - puntajeVoz(a));
  const sel = $<HTMLSelectElement>("#voz");
  const opciones = voces.map((v) => h("option", { value: v.voiceURI }, `${v.name} (${v.lang})`));
  // La voz de Gemini va primero: es la que se usa si no se ha elegido otra.
  if (estado.servidor?.vozIa) opciones.unshift(h("option", { value: VOZ_GEMINI }, "Gemini · voz natural"));
  sel.replaceChildren(...opciones);
  if (!sel.options.length) sel.append(h("option", { value: "" }, "No hay voces en español instaladas"));
  if (ajustes.voz && [...sel.options].some((o) => o.value === ajustes.voz)) sel.value = ajustes.voz;
}

/** Voz del navegador elegida, o la mejor en español (también es el respaldo de la de Gemini). */
function vozElegida(): SpeechSynthesisVoice | null {
  return voces.find((v) => v.voiceURI === $<HTMLSelectElement>("#voz").value) ?? voces[0] ?? null;
}

const usaGemini = () => $<HTMLSelectElement>("#voz").value === VOZ_GEMINI;

/** Pide al servidor la voz natural de un texto escrito en cabina. undefined si no se usa o no hay. */
export async function vozPara(texto: string): Promise<string | undefined> {
  if (!usaGemini()) return undefined;
  try {
    return (await api.voz(texto)).audio ?? undefined;
  } catch {
    return undefined;
  }
}

// Parte el texto en frases cortas: algunos navegadores cortan las locuciones largas a los ~15 s.
function trozos(texto: string): string[] {
  const frases = texto.replace(/\s+/g, " ").split(/(?<=[.!?…])\s+/);
  const salida: string[] = [];
  for (const f of frases) {
    const ultimo = salida.at(-1);
    if (ultimo && ultimo.length + f.length < 180) salida[salida.length - 1] = `${ultimo} ${f}`;
    else salida.push(f);
  }
  return salida.filter(Boolean);
}

// Las locuciones van por turnos: una nueva espera a que termine la anterior, así nunca se enciman
// (por ejemplo "Leer ya" mientras el locutor presenta una canción). `callar()` corta la actual y
// descarta las que estaban esperando.
let turno: Promise<void> = Promise.resolve();
let generacion = 0;
/** Termina la locución en curso aunque el navegador no avise que se canceló. */
let cortarActual: (() => void) | null = null;

export interface Ganchos {
  /** Se ejecuta al tocarle el turno, justo antes de hablar (por ejemplo, bajar la música). */
  antes?: () => unknown;
  /** Se ejecuta al terminar de hablar. */
  despues?: () => unknown;
}

/**
 * Dice el texto al aire cuando le toque. Se resuelve al terminar, o al callarlo.
 * @param audio ruta de la voz natural (Gemini) del texto; sin ella, o si falla, se usa la voz del navegador.
 */
export function hablar(texto: string, ganchos: Ganchos = {}, audio?: string): Promise<void> {
  const gen = generacion;
  esperando++;
  const esta = turno.then(async () => {
    esperando--;
    if (gen !== generacion) return; // se calló mientras esperaba
    await ganchos.antes?.();
    if (gen !== generacion) return;
    await decir(texto, gen, audio);
    if (gen === generacion) await ganchos.despues?.();
  });
  turno = esta.catch(() => {});
  return esta;
}

let esperando = 0;
/** Cuántas locuciones esperan turno detrás de la actual. */
export const turnosEsperando = () => esperando;

/** Corta lo que se está diciendo y lo que esperaba turno. */
export function callar(): void {
  generacion++;
  speechSynthesis.cancel();
  cortarActual?.();
}

async function decir(texto: string, gen: number, audio?: string): Promise<void> {
  const indicador = $("#locutor-estado");
  const guion = $("#ultimo-guion");
  indicador.textContent = "Hablando al aire";
  indicador.classList.add("hablando");
  guion.textContent = texto;
  guion.classList.remove("tenue");
  try {
    if (audio && usaGemini() && (await decirConGemini(audio, gen))) return;
    if (gen !== generacion) return;
    await decirConNavegador(texto, gen);
  } finally {
    indicador.textContent = "En silencio";
    indicador.classList.remove("hablando");
  }
}

/** Cuánto se espera el audio de Gemini antes de hablar con la voz del navegador. */
const ESPERA_AUDIO_MS = 15_000;

/** Toca la voz de Gemini. false si no se pudo (no llegó a tiempo, cuota, red…): entonces habla el navegador. */
async function decirConGemini(ruta: string, gen: number): Promise<boolean> {
  let datos: Blob;
  try {
    const res = await fetch(ruta, { signal: AbortSignal.timeout(ESPERA_AUDIO_MS) });
    if (!res.ok) return false;
    datos = await res.blob();
  } catch {
    return false;
  }
  if (gen !== generacion) return true; // se calló mientras llegaba el audio: ya no se dice
  const url = URL.createObjectURL(datos);
  const voz = new Audio(url);
  voz.playbackRate = ajustes.velocidad;
  return new Promise((resolve) => {
    let terminado = false;
    const fin = (ok: boolean) => {
      if (terminado) return;
      terminado = true;
      if (cortarActual === cortar) cortarActual = null;
      voz.pause();
      URL.revokeObjectURL(url);
      resolve(ok);
    };
    const cortar = () => fin(true);
    cortarActual = cortar;
    voz.onended = () => fin(true);
    voz.onerror = () => fin(false);
    voz.play().catch(() => fin(false));
  });
}

function decirConNavegador(texto: string, gen: number): Promise<void> {
  return new Promise((resolve) => {
    const partes = trozos(texto);
    const voz = vozElegida();
    let i = 0;
    let terminado = false;

    const fin = () => {
      if (terminado) return;
      terminado = true;
      if (cortarActual === fin) cortarActual = null;
      clearTimeout(guardia);
      resolve();
    };
    // Por si el navegador nunca avisa que terminó
    const guardia = setTimeout(() => {
      speechSynthesis.cancel();
      fin();
    }, texto.length * 120 + 10_000);

    const siguiente = () => {
      if (terminado) return;
      // Callado: no seguir con las frases que faltaban.
      if (gen !== generacion) return fin();
      const parte = partes[i++];
      if (parte === undefined) return fin();
      const u = new SpeechSynthesisUtterance(parte);
      if (voz) u.voice = voz;
      u.lang = voz?.lang || "es-MX";
      u.rate = ajustes.velocidad;
      u.pitch = ajustes.tono;
      u.onend = siguiente;
      u.onerror = siguiente;
      speechSynthesis.speak(u);
    };
    cortarActual = fin;
    siguiente();
  });
}
