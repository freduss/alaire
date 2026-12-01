// Medidor de nivel (izquierdo y derecho) de la música y las cortinillas.
//
// Escucha una copia del audio (captureStream), así que NO toca el camino por el que el sonido sale al aire:
// si el medidor falla o el navegador no lo permite, la emisión sigue igual y solo se queda en cero.
import { $ } from "./dom.ts";

type ConCaptura = HTMLMediaElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream };

let ctx: AudioContext | null = null;
let mezcla: GainNode | null = null;
let analizadores: [AnalyserNode, AnalyserNode] | null = null;
const fuentes = new Map<HTMLMediaElement, MediaStreamAudioSourceNode>();

/** Conecta lo que está sonando en `el`. Al cambiar de archivo cambian las pistas, así que se reconecta en cada "playing". */
function conectar(el: ConCaptura): void {
  if (!ctx || !mezcla) return;
  try {
    const stream = el.captureStream?.() ?? el.mozCaptureStream?.();
    const pistas = stream?.getAudioTracks() ?? [];
    if (!pistas.length) return;
    fuentes.get(el)?.disconnect();
    const fuente = ctx.createMediaStreamSource(new MediaStream(pistas));
    fuente.connect(mezcla);
    fuentes.set(el, fuente);
  } catch (err) {
    console.warn("[medidor] No se pudo medir el audio:", err);
  }
}

/** dB de pico → 0..1 (de −48 dB a 0 dB). */
const aNivel = (pico: number) => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(pico, 1e-6)) + 48) / 48));

const niveles = [0, 0];
function dibujar(): void {
  if (!analizadores) return;
  const datos = new Float32Array(analizadores[0].fftSize);
  analizadores.forEach((a, i) => {
    a.getFloatTimeDomainData(datos);
    let pico = 0;
    for (const v of datos) pico = Math.max(pico, Math.abs(v));
    // Sube de golpe y baja despacio, como un medidor de cabina.
    niveles[i] = Math.max(aNivel(pico), niveles[i]! - 0.02);
  });
  // Cada barra es una tapa que deja ver el degradado: a más nivel, más angosta.
  $("#vu-i").style.inlineSize = `${(1 - niveles[0]!) * 100}%`;
  $("#vu-d").style.inlineSize = `${(1 - niveles[1]!) * 100}%`;
  requestAnimationFrame(dibujar);
}

/** Arranca el medidor. Llamar desde un clic (el navegador solo deja iniciar audio tras una acción del usuario). */
export async function activarMedidor(elementos: HTMLMediaElement[]): Promise<void> {
  if (ctx) {
    if (ctx.state !== "running") await ctx.resume().catch(() => {});
    return;
  }
  try {
    const c = new AudioContext();
    await c.resume().catch(() => {});
    // Se mezcla a estéreo: un archivo mono se ve igual en los dos lados.
    const m = c.createGain();
    m.channelCount = 2;
    m.channelCountMode = "explicit";
    m.channelInterpretation = "speakers";
    const division = c.createChannelSplitter(2);
    m.connect(division);
    const izquierdo = c.createAnalyser();
    const derecho = c.createAnalyser();
    izquierdo.fftSize = derecho.fftSize = 1024;
    division.connect(izquierdo, 0);
    division.connect(derecho, 1);
    // Los analizadores no van a la salida: el medidor no suena.
    ctx = c;
    mezcla = m;
    analizadores = [izquierdo, derecho];
    for (const el of elementos) {
      el.addEventListener("playing", () => conectar(el));
      if (!el.paused) conectar(el);
    }
    $("#vu").classList.add("activo");
    requestAnimationFrame(dibujar);
  } catch (err) {
    console.warn("[medidor] No disponible:", err);
  }
}
