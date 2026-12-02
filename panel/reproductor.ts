// Reproducción: pide al servidor la siguiente canción, la toca y mete la voz del locutor.
// La fila y cuándo habla el locutor los decide el servidor (src/emision.ts).
//
// Hay dos reproductores ("decks") que se turnan: unos segundos antes de que termine una canción, la siguiente
// empieza en el otro mientras la anterior baja (crossfade). Entre canciones el cruce es completo; hacia o desde
// cortinillas, anuncios y eventos es corto, y lo que no es música termina entero (un anuncio pagado no se corta).
import type { Cancion, ItemCola, Mensaje } from "../src/tipos.ts";
import { api } from "./api.ts";
import { $, al, mmss } from "./dom.ts";
import { guardarDuracion } from "./duraciones.ts";
import { ajustes, estado, MAX_ERRORES_SEGUIDOS, PREPARAR_ANTES, VOL_FONDO } from "./estado.ts";
import { activarMedidor } from "./medidor.ts";
import { ganancia } from "./niveles.ts";
import { pintarActual, pintarAire, pintarCartuchos } from "./vista.ts";
import { callar, hablar, turnosEsperando, vozPara } from "./voz.ts";

const audioJingle = $<HTMLAudioElement>("#jingle");
const audioCartucho = $<HTMLAudioElement>("#cartucho");

/** Un reproductor de música: su nivel (fundidos, locutor encima) y su ajuste de volumen parejo. */
interface Deck {
  el: HTMLAudioElement;
  nivel: number;
  /** Multiplicador del volumen parejo (≤ 1) del archivo que tiene cargado. */
  ganancia: number;
  /** Fundido en curso: uno nuevo reemplaza al anterior. */
  fundido: number;
}
const decks: [Deck, Deck] = [
  { el: $<HTMLAudioElement>("#reproductor"), nivel: 1, ganancia: 1, fundido: 0 },
  { el: $<HTMLAudioElement>("#reproductor-b"), nivel: 1, ganancia: 1, fundido: 0 },
];
/** El que está al aire; el otro está libre o terminando de bajar la canción anterior. */
let activo: Deck = decks[0];
const libre = (): Deck => (activo === decks[0] ? decks[1] : decks[0]);

const esMusica = (c: ItemCola | null | undefined) => Boolean(c) && c!.fuente !== "anuncio" && c!.fuente !== "evento" && c!.fuente !== "cortinilla" && c!.fuente !== "hora";

/** Hora y temperatura: las locuciones que faltan por tocar en el reproductor activo, una tras otra. */
let partesPendientes: string[] = [];

// ---------------------------------------------------------------- Volumen y fundidos

export function aplicarVolumen(): void {
  for (const d of decks) d.el.volume = Math.min(1, Math.max(0, ajustes.volumen * d.nivel * d.ganancia));
  audioJingle.volume = ajustes.volumen;
  audioCartucho.volume = ajustes.volumen;
}

/** Lleva el nivel de un reproductor a `destino` en `ms`. Un fundido nuevo en ese reproductor reemplaza al anterior. */
function fundir(destino: number, ms = 900, deck: Deck = activo): Promise<void> {
  const yo = ++deck.fundido;
  const inicio = deck.nivel;
  const t0 = performance.now();
  return new Promise((resolve) => {
    const paso = (t: number) => {
      if (yo !== deck.fundido) return resolve();
      const k = Math.min(1, (t - t0) / ms);
      deck.nivel = inicio + (destino - inicio) * k;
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
/** uid para el que ya empezó el cruce (para no pedirlo dos veces). */
let cruzadoPara: number | null = null;

/** Pone `cancion` en el reproductor libre y lo vuelve el activo. El anterior sigue sonando (si estaba cruzando). */
async function reproducir(cancion: ItemCola, nivel = 1): Promise<void> {
  clearTimeout(finEnlace);
  // Un enlace dura lo que diga su evento: al cumplirse, se baja y se pasa a lo siguiente.
  if (cancion.duracion && cancion.fuente === "evento") {
    finEnlace = setTimeout(() => void interrumpir(), cancion.duracion * 1000);
  }
  const deck = libre();
  deck.fundido++; // cancela un fundido que quedara en ese reproductor
  deck.nivel = nivel;
  deck.ganancia = ajustes.volumenParejo ? ganancia(cancion.url) : 1;
  activo = deck;
  for (const d of decks) d.el.classList.toggle("activo", d === deck);
  estado.sonando = cancion;
  aplicarVolumen();
  // La hora y temperatura son varias locuciones cortas que se tocan seguidas en el mismo reproductor.
  partesPendientes = cancion.partes?.slice(1) ?? [];
  deck.el.src = cancion.url;
  pintarActual();
  try {
    await deck.el.play();
  } catch (err) {
    console.warn("No se pudo reproducir", cancion.id, err);
  }
}

/** Espera a que termine lo que suena en un reproductor (con un tope, por si el navegador no avisa). */
function esperarFin(deck: Deck): Promise<void> {
  if (deck.el.paused || deck.el.ended) return Promise.resolve();
  const falta = Number.isFinite(deck.el.duration) ? deck.el.duration - deck.el.currentTime : 10;
  return new Promise((resolve) => {
    const listo = () => {
      clearTimeout(tope);
      deck.el.removeEventListener("ended", listo);
      deck.el.removeEventListener("pause", listo);
      resolve();
    };
    const tope = setTimeout(listo, (falta + 2) * 1000);
    deck.el.addEventListener("ended", listo);
    deck.el.addEventListener("pause", listo);
  });
}

/** Baja y detiene lo que sonaba en un reproductor (el que sale en un cruce). */
function soltar(deck: Deck, segundos: number): Promise<void> {
  if (deck.el.paused) return Promise.resolve();
  return fundir(0, segundos * 1000, deck).then(() => {
    // Si mientras bajaba se volvió a usar este reproductor, ya no se toca.
    if (deck !== activo) deck.el.pause();
  });
}

const marcarLeido = (id: string) => api.cambiarEstado(id, "leido").catch(() => {});

/**
 * Pide al servidor la siguiente canción y la toca, con locutor cuando toca.
 * Con `cruce`, la canción actual sigue sonando y baja mientras entra la siguiente.
 */
export async function transicion({ tipo = "transicion", forzar = false, cruce = false }: { tipo?: "apertura" | "transicion"; forzar?: boolean; cruce?: boolean } = {}): Promise<void> {
  if (estado.enTransicion || !estado.alAire) return;
  estado.enTransicion = true;
  let reintentar = false;
  /** Al terminar, pasar ya a lo siguiente (después de una hora dicha con voz, que no usa los reproductores). */
  let encadenar = false;
  const saliente = activo;
  const anterior = estado.sonando;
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

    // Hora y temperatura sin locuciones grabadas: la dice la voz del locutor cuando termina lo que suena.
    if (siguiente.fuente === "hora" && !siguiente.partes?.length) {
      if (cruce) await esperarFin(saliente);
      estado.sonando = siguiente;
      pintarActual();
      if (siguiente.texto) await hablar(siguiente.texto, {}, await vozPara(siguiente.texto));
      encadenar = true;
      return;
    }

    // Entre canciones se enciman (la anterior baja mientras entra la siguiente). Si lo que sigue no es música
    // o el locutor habla antes de la canción, la anterior termina entera y luego sigue lo demás.
    const completo = cruce && esMusica(anterior) && esMusica(siguiente) && (!plan || ajustes.vozSobreIntro);
    const salida = !cruce ? Promise.resolve() : completo ? soltar(saliente, ajustes.cruce) : esperarFin(saliente);

    if (plan) {
      if (ajustes.usarJingle) {
        await salida;
        await tocarJingle();
      }
      if (!estado.alAire) return;
      if (ajustes.vozSobreIntro) {
        await reproducir(siguiente, VOL_FONDO);
        await hablar(plan.texto, {}, plan.audio);
        fundir(1, 1500);
      } else {
        await salida;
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
      // Lo que no es música entra cuando la anterior ya bajó (no se enciman un anuncio y una canción).
      if (!completo) await salida;
      await reproducir(siguiente, 1);
    }
  } finally {
    estado.enTransicion = false;
    if (reintentar && estado.alAire) setTimeout(() => transicion({ tipo, forzar }), 3000);
    else if (encadenar && estado.alAire) void transicion();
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
  void activarMedidor([decks[0].el, decks[1].el, audioJingle, audioCartucho]);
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
  for (const d of decks) d.el.pause();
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
  const deck = activo;
  if (!deck.el.paused) await fundir(0, 1200, deck);
  deck.el.pause();
  await transicion();
}

/** ▶: sale al aire, o reanuda si estaba en pausa. */
export function reproducirOReanudar(): void {
  if (!estado.alAire) void salirAlAire();
  else if (activo.el.paused) void activo.el.play();
}

export function pausarReanudar(): void {
  if (!estado.alAire) return;
  if (activo.el.paused) void activo.el.play();
  else activo.el.pause();
}

export function saltar(): void {
  if (!estado.alAire || estado.enTransicion) return;
  for (const d of decks) d.el.pause();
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
      bajo = estado.alAire && !activo.el.paused && activo.nivel > VOL_FONDO;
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
  if (estado.alAire && !activo.el.paused && activo.nivel > VOL_FONDO) {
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

// ---------------------------------------------------------------- Hora y temperatura a un clic

/** Esc: corta el cartucho o la hora que suenan encima de la música. Devuelve si había algo. */
export function cortarEncima(): boolean {
  if (horaSonando) {
    horaSonando.cortar();
    return true;
  }
  if (!cartuchoUrl) return false;
  audioCartucho.pause();
  terminarCartucho();
  return true;
}

/** Para cortar la hora que suena con otro clic. */
let horaSonando: { cortar: () => void } | null = null;

/**
 * Dice la hora y la temperatura encima de la música (la baja mientras), con las locuciones grabadas;
 * si no hay, la dice la voz del locutor. Otro clic la corta.
 */
export async function darHora(): Promise<void> {
  if (horaSonando) {
    horaSonando.cortar();
    return;
  }
  const boton = document.querySelector<HTMLButtonElement>("#btn-hora");
  const { partes, texto } = await api.hora();
  if (!partes.length) {
    await decirAhora(texto);
    return;
  }
  if (cartuchoUrl) {
    audioCartucho.pause();
    terminarCartucho();
  }
  let cortada = false;
  horaSonando = { cortar: () => { cortada = true; audioCartucho.pause(); audioCartucho.dispatchEvent(new Event("ended")); } };
  boton?.classList.add("sonando");
  const bajo = estado.alAire && !activo.el.paused && activo.nivel > VOL_FONDO;
  if (bajo) await fundir(VOL_FONDO, 400);
  for (const url of partes) {
    if (cortada) break;
    audioCartucho.src = url;
    try {
      await audioCartucho.play();
      await new Promise((r) => {
        audioCartucho.addEventListener("ended", r, { once: true });
        audioCartucho.addEventListener("error", r, { once: true });
      });
    } catch (err) {
      console.warn("No se pudo tocar la locución", url, err);
    }
  }
  horaSonando = null;
  boton?.classList.remove("sonando");
  if (bajo && turnosEsperando() === 0) void fundir(1, 900);
}

// ---------------------------------------------------------------- Eventos de los reproductores

/** Duración que manda: la del evento si la fija (enlaces), si no la del archivo. NaN si no se sabe. */
function duracionDe(el: HTMLAudioElement): number {
  const fija = estado.sonando?.fuente === "evento" ? estado.sonando.duracion : undefined;
  if (fija) return Math.min(fija, Number.isFinite(el.duration) ? el.duration : Infinity);
  return Number.isFinite(el.duration) ? el.duration : Number.NaN;
}

export function escucharReproductor(): void {
  audioCartucho.addEventListener("ended", terminarCartucho);
  audioCartucho.addEventListener("error", terminarCartucho);
  // En el botón del cartucho que suena, la duración se vuelve cuenta regresiva.
  audioCartucho.addEventListener("timeupdate", () => {
    if (!cartuchoUrl) return; // la hora y temperatura también usa este reproductor, pero no lleva cuenta regresiva
    const d = audioCartucho.duration;
    const dur = document.querySelector<HTMLElement>(".cartucho.sonando .dur");
    if (dur && Number.isFinite(d)) dur.textContent = `-${mmss(d - audioCartucho.currentTime)}`;
  });

  for (const deck of decks) {
    const el = deck.el;
    // Solo cuenta lo que pasa en el reproductor activo; el otro puede estar bajando la canción anterior.
    el.addEventListener("timeupdate", () => {
      if (deck !== activo) return;
      const t = el.currentTime;
      const d = duracionDe(el);
      $("#t-actual").textContent = mmss(t);
      $("#t-total").textContent = mmss(d);
      const restante = d ? d - t : 0;
      $("#t-restante").textContent = d ? `-${mmss(restante)}` : "0:00";
      // Los últimos 15 segundos se marcan, como en los programas de cabina.
      $("#t-restante").classList.toggle("termina", Boolean(d) && restante < 15);
      if (estado.sonando && d && estado.sonando.fuente !== "evento" && estado.sonando.fuente !== "hora") guardarDuracion(estado.sonando.url, d);
      $("#barra-progreso").style.width = d ? `${(t / d) * 100}%` : "0";
      const uid = estado.sonando?.uid;
      if (estado.alAire && !estado.enTransicion && uid && estado.preparadoPara !== uid && d && d - t < PREPARAR_ANTES) {
        estado.preparadoPara = uid;
        api.preparar(uid).catch(() => {});
      }
      // Cruce: unos segundos antes del final de una canción, entra la siguiente mientras esta baja.
      if (ajustes.cruce > 0 && estado.alAire && !estado.enTransicion && uid && cruzadoPara !== uid && esMusica(estado.sonando) && !el.paused && d && restante <= ajustes.cruce) {
        cruzadoPara = uid;
        void transicion({ cruce: true });
      }
    });
    el.addEventListener("playing", () => {
      if (deck === activo) estado.erroresSeguidos = 0;
    });
    el.addEventListener("ended", () => {
      if (deck !== activo) return;
      const parte = partesPendientes.shift();
      if (parte && estado.alAire) {
        el.src = parte;
        void el.play().catch(() => void transicion());
        return;
      }
      void transicion();
    });
    el.addEventListener("error", () => {
      if (deck !== activo || !estado.alAire || !el.src) return;
      console.warn("Archivo con error, se salta:", estado.sonando?.id);
      if (++estado.erroresSeguidos >= MAX_ERRORES_SEGUIDOS) {
        salirDelAire();
        alert(`Fallaron ${MAX_ERRORES_SEGUIDOS} canciones seguidas. Revisa la carpeta de música y vuelve a salir al aire.`);
        return;
      }
      setTimeout(() => void transicion(), 500);
    });
  }
}
