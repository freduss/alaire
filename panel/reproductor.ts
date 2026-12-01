// Reproducción: pide al servidor la siguiente canción, la toca y mete la voz del locutor.
// La fila y cuándo habla el locutor los decide el servidor (src/emision.ts).
import type { Cancion, ItemCola, Mensaje } from "../src/tipos.ts";
import { api } from "./api.ts";
import { $, al, mmss } from "./dom.ts";
import { guardarDuracion } from "./duraciones.ts";
import { ajustes, estado, MAX_ERRORES_SEGUIDOS, PREPARAR_ANTES, VOL_FONDO } from "./estado.ts";
import { activarMedidor } from "./medidor.ts";
import { pintarActual, pintarAire, pintarCartuchos } from "./vista.ts";
import { callar, hablar, turnosEsperando, vozPara } from "./voz.ts";

const audio = $<HTMLAudioElement>("#reproductor");
const audioJingle = $<HTMLAudioElement>("#jingle");
const audioCartucho = $<HTMLAudioElement>("#cartucho");

// ---------------------------------------------------------------- Volumen y fundidos

export function aplicarVolumen(): void {
  audio.volume = Math.min(1, Math.max(0, ajustes.volumen * estado.nivelMusica));
  audioJingle.volume = ajustes.volumen;
  audioCartucho.volume = ajustes.volumen;
}

let fundidoActual = 0;

/** Lleva el volumen de la música a `destino`. Un fundido nuevo reemplaza al que estuviera en curso. */
function fundir(destino: number, ms = 900): Promise<void> {
  const yo = ++fundidoActual;
  const inicio = estado.nivelMusica;
  const t0 = performance.now();
  return new Promise((resolve) => {
    const paso = (t: number) => {
      if (yo !== fundidoActual) return resolve();
      const k = Math.min(1, (t - t0) / ms);
      estado.nivelMusica = inicio + (destino - inicio) * k;
      aplicarVolumen();
      if (k < 1) requestAnimationFrame(paso);
      else resolve();
    };
    requestAnimationFrame(paso);
  });
}

// ---------------------------------------------------------------- Reproducción

async function tocarJingle(): Promise<void> {
  const jingle = al(estado.jingles);
  if (!jingle) return;
  audioJingle.src = jingle.url;
  try {
    await audioJingle.play();
    await new Promise((r) => {
      audioJingle.onended = r;
      audioJingle.onerror = r;
    });
  } catch {
    /* si falla el jingle seguimos */
  }
}

/** Fin programado de un enlace a una señal de internet (que no termina sola). */
let finEnlace: ReturnType<typeof setTimeout> | undefined;

async function reproducir(cancion: ItemCola, nivel = 1): Promise<void> {
  clearTimeout(finEnlace);
  // Un enlace dura lo que diga su evento: al cumplirse, se baja y se pasa a lo siguiente.
  if (cancion.duracion && cancion.fuente === "evento") {
    finEnlace = setTimeout(() => void interrumpir(), cancion.duracion * 1000);
  }
  estado.sonando = cancion;
  estado.nivelMusica = nivel;
  aplicarVolumen();
  audio.src = cancion.url;
  pintarActual();
  try {
    await audio.play();
  } catch (err) {
    console.warn("No se pudo reproducir", cancion.id, err);
  }
}

const marcarLeido = (id: string) => api.cambiarEstado(id, "leido").catch(() => {});

/** Pide al servidor la siguiente canción y la toca, con locutor cuando toca. */
export async function transicion({ tipo = "transicion", forzar = false }: { tipo?: "apertura" | "transicion"; forzar?: boolean } = {}): Promise<void> {
  if (estado.enTransicion || !estado.alAire) return;
  estado.enTransicion = true;
  let reintentar = false;
  try {
    $("#locutor-estado").textContent = "Preparando intervención…";
    let r;
    try {
      r = await api.siguiente(tipo, forzar);
    } catch (err) {
      console.error("No se pudo pedir la siguiente canción:", err);
      $("#locutor-estado").textContent = "Sin conexión con el servidor; reintentando…";
      reintentar = true;
      return;
    }
    if (!estado.alAire) return;

    const { cancion: siguiente, plan } = r;
    if (!siguiente) {
      $("#estado-aire").textContent = "Sin canciones en la fonoteca";
      $("#locutor-estado").textContent = "En silencio";
      return;
    }

    if (plan) {
      if (ajustes.usarJingle) await tocarJingle();
      if (!estado.alAire) return;
      if (ajustes.vozSobreIntro) {
        await reproducir(siguiente, VOL_FONDO);
        await hablar(plan.texto, {}, plan.audio);
        fundir(1, 1500);
      } else {
        estado.sonando = siguiente;
        pintarActual();
        await hablar(plan.texto, {}, plan.audio);
        if (!estado.alAire) return;
        await reproducir(siguiente, 1);
      }
      plan.mensajeIds.forEach(marcarLeido);
      if (siguiente.msgId) marcarLeido(siguiente.msgId);
    } else {
      $("#locutor-estado").textContent = "En silencio";
      await reproducir(siguiente, 1);
    }
  } finally {
    estado.enTransicion = false;
    if (reintentar && estado.alAire) setTimeout(() => transicion({ tipo, forzar }), 3000);
  }
}

// ---------------------------------------------------------------- Aire

export async function salirAlAire(): Promise<void> {
  if (!estado.canciones.length) {
    alert("No hay canciones. Elige la carpeta de música en Configuración → Carpetas.");
    return;
  }
  estado.alAire = true;
  estado.erroresSeguidos = 0;
  pintarAire();
  // Se arranca aquí porque el navegador solo deja iniciar audio después de un clic.
  void activarMedidor([audio, audioJingle, audioCartucho]);
  try {
    await api.aire(true);
  } catch (err) {
    console.error(err);
  }
  await transicion({ tipo: "apertura" });
}

export function salirDelAire(): void {
  clearTimeout(finEnlace);
  estado.alAire = false;
  audio.pause();
  audioJingle.pause();
  callar();
  pintarAire();
  api.aire(false).catch(() => {});
}

/**
 * Corta lo que suena con un fundido y pasa a lo siguiente de la fila: para los eventos puntuales
 * (el servidor ya los puso al frente) y para terminar un enlace a su hora.
 */
export async function interrumpir(): Promise<void> {
  if (!estado.alAire || estado.enTransicion) return;
  clearTimeout(finEnlace);
  callar();
  if (!audio.paused) await fundir(0, 1200);
  audio.pause();
  await transicion();
}

/** ▶: sale al aire, o reanuda si estaba en pausa. */
export function reproducirOReanudar(): void {
  if (!estado.alAire) void salirAlAire();
  else if (audio.paused) void audio.play();
}

export function pausarReanudar(): void {
  if (!estado.alAire) return;
  if (audio.paused) void audio.play();
  else audio.pause();
}

export function saltar(): void {
  if (!estado.alAire || estado.enTransicion) return;
  audio.pause();
  callar();
  void transicion();
}

// ---------------------------------------------------------------- Acciones del operador

/**
 * Dice algo ahora (o en cuanto termine lo que esté diciendo el locutor), bajando la música mientras.
 * @param voz voz natural ya generada; si no viene, se pide al servidor (si está elegida la voz de Gemini).
 */
export async function decirAhora(texto: string, voz?: string, alEmpezar?: () => void): Promise<void> {
  if (!texto) return;
  voz ??= await vozPara(texto);
  let bajo = false;
  await hablar(texto, {
    antes: async () => {
      alEmpezar?.();
      bajo = estado.alAire && !audio.paused && estado.nivelMusica > VOL_FONDO;
      if (bajo) await fundir(VOL_FONDO, 700);
    },
    // Si después viene otra locución (por ejemplo la presentación de la siguiente canción), la música sigue abajo.
    despues: () => {
      if (bajo && turnosEsperando() === 0) void fundir(1, 1200);
    },
  }, voz);
}

export async function leerAhora(m: Mensaje): Promise<void> {
  const r = await api.guion({ tipo: "mensaje", mensajeIds: [m.id] });
  await decirAhora(r.texto, r.audio);
  marcarLeido(m.id);
}

// ---------------------------------------------------------------- Eventos del reproductor

// ---------------------------------------------------------------- Cartuchos

/** El cartucho que está sonando (por su url). */
let cartuchoUrl: string | null = null;
/** Si fue el cartucho el que bajó la música (para subirla al terminar). */
let bajoMusica = false;

function marcarCartucho(url: string | null): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>(".cartucho")) b.classList.toggle("sonando", b.dataset.url === url);
}

function terminarCartucho(): void {
  if (!cartuchoUrl) return;
  cartuchoUrl = null;
  pintarCartuchos(); // regresa la duración que se usó como cuenta regresiva
  if (bajoMusica && turnosEsperando() === 0) void fundir(1, 900);
  bajoMusica = false;
}

/** Dispara una cortinilla encima de la música (la baja mientras suena). Otro clic en el mismo la corta. */
export async function tocarCartucho(c: Cancion): Promise<void> {
  if (cartuchoUrl === c.url) {
    audioCartucho.pause();
    terminarCartucho();
    return;
  }
  if (cartuchoUrl) audioCartucho.pause();
  cartuchoUrl = c.url;
  audioCartucho.src = c.url;
  marcarCartucho(c.url);
  if (estado.alAire && !audio.paused && estado.nivelMusica > VOL_FONDO) {
    bajoMusica = true;
    void fundir(VOL_FONDO, 400);
  }
  try {
    await audioCartucho.play();
  } catch (err) {
    console.warn("No se pudo tocar el cartucho", c.id, err);
    terminarCartucho();
  }
}

export function escucharReproductor(): void {
  audioCartucho.addEventListener("ended", terminarCartucho);
  audioCartucho.addEventListener("error", terminarCartucho);
  // En el botón del cartucho que suena, la duración se vuelve cuenta regresiva.
  audioCartucho.addEventListener("timeupdate", () => {
    const d = audioCartucho.duration;
    const dur = document.querySelector<HTMLElement>(".cartucho.sonando .dur");
    if (dur && Number.isFinite(d)) dur.textContent = `-${mmss(d - audioCartucho.currentTime)}`;
  });
  audio.addEventListener("timeupdate", () => {
    // Los enlaces a una señal de internet no tienen duración propia: se usa la de su evento.
    const t = audio.currentTime;
    // Si el evento fija la duración, manda esa (aunque el archivo o la señal duren más).
    const fija = estado.sonando?.fuente === "evento" ? estado.sonando.duracion : undefined;
    const d = fija ? Math.min(fija, Number.isFinite(audio.duration) ? audio.duration : Infinity) : Number.isFinite(audio.duration) ? audio.duration : Number.NaN;
    $("#t-actual").textContent = mmss(t);
    $("#t-total").textContent = mmss(d);
    const restante = d ? d - t : 0;
    $("#t-restante").textContent = d ? `-${mmss(restante)}` : "0:00";
    // Los últimos 15 segundos se marcan, como en los programas de cabina.
    $("#t-restante").classList.toggle("termina", Boolean(d) && restante < 15);
    if (estado.sonando && d) guardarDuracion(estado.sonando.url, d);
    $("#barra-progreso").style.width = d ? `${(t / d) * 100}%` : "0";
    const uid = estado.sonando?.uid;
    if (estado.alAire && !estado.enTransicion && uid && estado.preparadoPara !== uid && d && d - t < PREPARAR_ANTES) {
      estado.preparadoPara = uid;
      api.preparar(uid).catch(() => {});
    }
  });
  audio.addEventListener("playing", () => (estado.erroresSeguidos = 0));
  audio.addEventListener("ended", () => void transicion());
  audio.addEventListener("error", () => {
    if (!estado.alAire || !audio.src) return;
    console.warn("Archivo con error, se salta:", estado.sonando?.id);
    if (++estado.erroresSeguidos >= MAX_ERRORES_SEGUIDOS) {
      salirDelAire();
      alert(`Fallaron ${MAX_ERRORES_SEGUIDOS} canciones seguidas. Revisa la carpeta de música y vuelve a salir al aire.`);
      return;
    }
    setTimeout(() => void transicion(), 500);
  });
}
