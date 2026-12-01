// Panel de cabina: arranque, controles y eventos en vivo del servidor.
// esbuild lo empaqueta en public/app.js (npm run build).
import type { CadaN, MapaEventos, Mensaje, Moderacion } from "../src/tipos.ts";
import { api } from "./api.ts";
import { $ } from "./dom.ts";
import { ajustes, estado, guardarAjustes } from "./estado.ts";
import {
  aplicarVolumen,
  decirAhora,
  escucharReproductor,
  leerAhora,
  pausarReanudar,
  saltar,
  salirAlAire,
  salirDelAire,
} from "./reproductor.ts";
import {
  acciones,
  pintarAire,
  pintarCola,
  pintarHistorial,
  pintarMensajes,
  pintarPrograma,
  pintarProgramacion,
  pintarResultados,
  pintarServidor,
} from "./vista.ts";
import { cargarVoces, hablar, vozPara } from "./voz.ts";

const TITULO = "Cabina · Locutor virtual";

// ---------------------------------------------------------------- Datos del servidor

async function cargarEstado(): Promise<void> {
  estado.servidor = await api.estado();
  pintarServidor(estado.servidor);
  cargarVoces(); // agrega la voz de Gemini si el servidor la tiene
}

async function cargarFonoteca(): Promise<void> {
  [estado.canciones, estado.jingles] = await Promise.all([api.canciones(), api.jingles()]);
  pintarResultados();
}

async function cargarProgramacion(): Promise<void> {
  pintarProgramacion(await api.programacion());
}

function aplicarEmision(foto: MapaEventos["emision"]): void {
  const cambioPrograma = foto.programa?.nombre !== estado.emision.programa?.nombre;
  estado.emision = foto;
  $<HTMLSelectElement>("#cada-n").value = String(foto.cadaN);
  pintarPrograma();
  pintarCola();
  pintarHistorial();
  // Al cambiar de programa (o de día) se marca el nuevo en la lista de hoy.
  if (cambioPrograma) cargarProgramacion().catch((err) => console.warn(err));
}

async function cargarEmision(): Promise<void> {
  aplicarEmision(await api.emision());
}

function recibirMensaje(m: Mensaje): void {
  const previo = estado.mensajes.get(m.id);
  estado.mensajes.set(m.id, m);
  if (!previo && m.origen === "whatsapp") document.title = `● Nuevo mensaje · ${TITULO}`;
  pintarMensajes();
}

async function cargarMensajes(): Promise<void> {
  for (const m of await api.mensajes()) recibirMensaje(m);
}

// ---------------------------------------------------------------- Eventos en vivo (SSE)

function escuchar<K extends keyof MapaEventos>(fuente: EventSource, evento: K, fn: (datos: MapaEventos[K]) => void): void {
  fuente.addEventListener(evento, (e) => fn(JSON.parse((e as MessageEvent<string>).data)));
}

function conectarEventos(): void {
  const fuente = new EventSource("/api/eventos");
  let primera = true;
  // Al reconectar se recarga todo, por si se perdieron eventos mientras no había conexión.
  escuchar(fuente, "hola", () => {
    if (primera) {
      primera = false;
      return;
    }
    Promise.all([cargarEmision(), cargarMensajes()]).catch((err) => console.warn(err));
    if (estado.alAire) api.aire(true).catch(() => {});
  });
  escuchar(fuente, "mensaje", recibirMensaje);
  escuchar(fuente, "emision", aplicarEmision);
  escuchar(fuente, "config", ({ moderacion }) => ($<HTMLSelectElement>("#moderacion").value = moderacion));
  fuente.onerror = () => console.warn("Conexión de eventos perdida; reintentando…");
}

// ---------------------------------------------------------------- Controles

function enlazarRango(selector: string, valor: number, alCambiar: (v: number) => void): void {
  const input = $<HTMLInputElement>(selector);
  input.value = String(valor);
  input.oninput = () => {
    alCambiar(Number(input.value));
    guardarAjustes();
  };
}

function enlazarCasilla(selector: string, valor: boolean, alCambiar: (v: boolean) => void): void {
  const input = $<HTMLInputElement>(selector);
  input.checked = valor;
  input.onchange = () => {
    alCambiar(input.checked);
    guardarAjustes();
  };
}

function enlazarControles(): void {
  acciones.leerAhora = (m) => void leerAhora(m).catch((err: Error) => alert(err.message));

  $("#btn-aire").onclick = () => (estado.alAire ? salirDelAire() : void salirAlAire());
  $("#btn-pausa").onclick = pausarReanudar;
  $("#btn-saltar").onclick = saltar;

  enlazarRango("#volumen", ajustes.volumen, (v) => {
    ajustes.volumen = v;
    aplicarVolumen();
  });
  enlazarRango("#velocidad", ajustes.velocidad, (v) => (ajustes.velocidad = v));
  enlazarRango("#tono", ajustes.tono, (v) => (ajustes.tono = v));
  enlazarCasilla("#voz-sobre-intro", ajustes.vozSobreIntro, (v) => (ajustes.vozSobreIntro = v));
  enlazarCasilla("#usar-jingle", ajustes.usarJingle, (v) => (ajustes.usarJingle = v));

  const voz = $<HTMLSelectElement>("#voz");
  voz.onchange = () => {
    ajustes.voz = voz.value;
    guardarAjustes();
  };
  const cadaN = $<HTMLSelectElement>("#cada-n");
  cadaN.onchange = () => api.ajustes(Number(cadaN.value) as CadaN).catch((err) => console.warn(err));
  const moderacion = $<HTMLSelectElement>("#moderacion");
  moderacion.onchange = () => api.moderacion(moderacion.value as Moderacion).catch((err) => console.warn(err));

  const textoLibre = $<HTMLTextAreaElement>("#texto-libre");
  $("#btn-decir").onclick = () => {
    const t = textoLibre.value.trim();
    textoLibre.value = "";
    void decirAhora(t);
  };
  $("#btn-probar").onclick = async () => {
    const t = `Hola, soy el locutor virtual de ${estado.servidor?.estacion || "la estación"}. ¡Qué gusto acompañarte!`;
    void hablar(t, {}, await vozPara(t));
  };
  $("#btn-reescanear").onclick = async () => {
    await api.reescanear();
    await Promise.all([cargarEstado(), cargarFonoteca(), cargarProgramacion()]);
  };
  $("#buscar").oninput = pintarResultados;
  $("#pestanas").onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b?.dataset.filtro) return;
    estado.filtro = b.dataset.filtro as typeof estado.filtro;
    pintarMensajes();
  };

  const nombre = $<HTMLInputElement>("#m-nombre");
  const texto = $<HTMLTextAreaElement>("#m-texto");
  $("#btn-capturar").onclick = async () => {
    const t = texto.value.trim();
    if (!t) return;
    await api.capturar(nombre.value.trim(), t);
    texto.value = "";
    nombre.value = "";
    estado.filtro = "pendiente";
    pintarMensajes();
  };
  window.addEventListener("focus", () => (document.title = TITULO));
}

// ---------------------------------------------------------------- Arranque

speechSynthesis.onvoiceschanged = cargarVoces;
cargarVoces();
enlazarControles();
escucharReproductor();
aplicarVolumen();
pintarAire();
pintarCola();
await Promise.all([cargarEstado(), cargarFonoteca(), cargarEmision(), cargarProgramacion()]);
await cargarMensajes();
pintarMensajes();
conectarEventos();
