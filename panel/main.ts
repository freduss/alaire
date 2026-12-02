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
  interrumpir,
  pausarReanudar,
  reproducirOReanudar,
  saltar,
  tocarCartucho,
  darHora,
  salirAlAire,
  salirDelAire,
} from "./reproductor.ts";
import {
  acciones,
  pintarAire,
  iniciarReloj,
  pintarLista,
  pintarMensajes,
  pintarPrograma,
  pintarProgramacion,
  pintarCartuchos,
  pintarClima,
  pintarProximoEvento,
  pintarResultados,
  pintarServidor,
} from "./vista.ts";
import { abrirAgenda, iniciarAgenda, recibir as recibirAgenda } from "./agenda.ts";
import { abrirBitacora, iniciarBitacora, refrescarBitacora } from "./bitacora.ts";
import { cargarCarpetas, elegirCarpeta, iniciarCarpetas } from "./carpetas.ts";
import { cargarNiveles } from "./niveles.ts";
import { iniciarAtajos } from "./atajos.ts";
import { abrirConfiguracion, iniciarConfiguracion } from "./configuracion.ts";
import { abrirPauta, iniciarPauta, refrescarPauta } from "./pauta.ts";
import { abrirProgramacion, iniciarProgramacion } from "./programacion.ts";
import { iniciarTema } from "./tema.ts";
import { cargarVoces } from "./voz.ts";

const TITULO = "Cabina · AlAire";

// ---------------------------------------------------------------- Vistas (Cabina / Programación / Pauta / Bitácora)

const VISTAS = ["cabina", "programacion", "pauta", "eventos", "bitacora"] as const;
type Vista = (typeof VISTAS)[number];
let vista: Vista = "cabina";

const ABRIR: Record<Vista, (() => Promise<void>) | null> = {
  cabina: null,
  programacion: abrirProgramacion,
  pauta: abrirPauta,
  eventos: abrirAgenda,
  bitacora: abrirBitacora,
};

/** La configuración es una ventana encima de lo que se esté viendo. */
const abrirVentanaConfiguracion = () =>
  Promise.all([abrirConfiguracion(), cargarCarpetas()]).catch((err: Error) => alert(`No se pudo abrir la configuración: ${err.message}`));

/** Cambia de vista sin detener la música; la vista queda en la dirección (#pauta…) para recargar ahí. */
function mostrarVista(nueva: Vista): void {
  vista = nueva;
  for (const v of VISTAS) $(`#vista-${v}`).hidden = v !== nueva;
  for (const b of document.querySelectorAll<HTMLButtonElement>("#vistas button")) b.classList.toggle("activa", b.dataset.vista === nueva);
  history.replaceState(null, "", nueva === "cabina" ? location.pathname : `#${nueva}`);
  ABRIR[nueva]?.().catch((err: Error) => alert(`No se pudo abrir el apartado: ${err.message}`));
}

let refrescando: ReturnType<typeof setTimeout> | undefined;
/** Algo cambió al aire: la pauta (impactos de hoy) y la bitácora se vuelven a leer si están a la vista. */
function refrescarApartado(): void {
  clearTimeout(refrescando);
  refrescando = setTimeout(() => {
    if (vista === "pauta") refrescarPauta().catch((err) => console.warn(err));
    if (vista === "bitacora") refrescarBitacora().catch((err) => console.warn(err));
  }, 1000);
}

// ---------------------------------------------------------------- Datos del servidor

async function cargarEstado(): Promise<void> {
  estado.servidor = await api.estado();
  pintarServidor(estado.servidor);
  cargarVoces(); // agrega la voz de Gemini si el servidor la tiene
}

async function cargarFonoteca(): Promise<void> {
  [estado.canciones, estado.jingles] = await Promise.all([api.canciones(), api.jingles()]);
  pintarResultados();
  pintarCartuchos();
}

async function cargarProgramacion(): Promise<void> {
  pintarProgramacion(await api.programacion());
}

function aplicarEmision(foto: MapaEventos["emision"]): void {
  const cambioPrograma = foto.programa?.nombre !== estado.emision.programa?.nombre;
  estado.emision = foto;
  $<HTMLSelectElement>("#cada-n").value = String(foto.cadaN);
  pintarPrograma();
  pintarLista();
  // Al cambiar de programa (o de día) se marca el nuevo en la lista de hoy.
  if (cambioPrograma) cargarProgramacion().catch((err) => console.warn(err));
  refrescarApartado();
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
  escuchar(fuente, "clima", pintarClima);
  escuchar(fuente, "agenda", recibirAgenda);
  // Evento puntual: el servidor ya lo puso al frente de la fila; aquí se baja lo que suena.
  escuchar(fuente, "interrumpir", () => void interrumpir());
  escuchar(fuente, "decir", ({ texto }) => {
    if (estado.alAire) void decirAhora(texto);
  });
  escuchar(fuente, "config", ({ moderacion }) => ($<HTMLSelectElement>("#moderacion").value = moderacion));
  fuente.onerror = () => console.warn("Conexión de eventos perdida; reintentando…");
}

// ---------------------------------------------------------------- Pestañas del panel lateral (Mensajes, Fonoteca…)

/** Pestañas con teclado: las flechas cambian de pestaña (la selección sigue al foco). */
function enlazarPestanasLaterales(): void {
  const lista = $("#pestanas-lat");
  const pestanas = [...lista.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const elegir = (elegida: HTMLButtonElement, enfocar: boolean) => {
    for (const p of pestanas) {
      const sel = p === elegida;
      p.setAttribute("aria-selected", String(sel));
      p.tabIndex = sel ? 0 : -1;
      $(`#${p.dataset.panel}`).hidden = !sel;
    }
    if (enfocar) elegida.focus();
  };
  lista.onclick = (e) => {
    const p = (e.target as HTMLElement).closest<HTMLButtonElement>('[role="tab"]');
    if (p) elegir(p, false);
  };
  lista.onkeydown = (e) => {
    const i = pestanas.indexOf(document.activeElement as HTMLButtonElement);
    if (i === -1) return;
    const destino = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: pestanas.length - 1 }[e.key];
    if (destino === undefined) return;
    e.preventDefault();
    elegir(pestanas[(destino + pestanas.length) % pestanas.length]!, true);
  };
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
  $("#btn-play").onclick = reproducirOReanudar;
  $("#btn-pausa").onclick = pausarReanudar;
  $("#btn-stop").onclick = () => {
    if (estado.alAire && confirm("¿Sacar la estación del aire?")) salirDelAire();
  };
  acciones.tocarCartucho = (c) => void tocarCartucho(c);
  $("#btn-hora").onclick = () => void darHora().catch((err) => console.warn(err));
  iniciarTema();
  iniciarAtajos(() => vista === "cabina");
  $("#btn-saltar").onclick = saltar;

  enlazarRango("#volumen", ajustes.volumen, (v) => {
    ajustes.volumen = v;
    aplicarVolumen();
  });
  enlazarRango("#velocidad", ajustes.velocidad, (v) => (ajustes.velocidad = v));
  enlazarRango("#tono", ajustes.tono, (v) => (ajustes.tono = v));
  enlazarCasilla("#voz-sobre-intro", ajustes.vozSobreIntro, (v) => (ajustes.vozSobreIntro = v));
  enlazarCasilla("#usar-jingle", ajustes.usarJingle, (v) => (ajustes.usarJingle = v));
  enlazarCasilla("#volumen-parejo", ajustes.volumenParejo, (v) => (ajustes.volumenParejo = v));
  const cruce = $<HTMLSelectElement>("#cruce");
  cruce.value = String(ajustes.cruce);
  cruce.onchange = () => {
    ajustes.cruce = Number(cruce.value);
    guardarAjustes();
  };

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
  const aviso = $("#decir-estado");
  /** Dice un texto avisando junto a los botones qué está pasando (preparar la voz puede tardar unos segundos). */
  const decirConAviso = async (texto: string, boton: HTMLButtonElement) => {
    boton.disabled = true;
    aviso.textContent = "Preparando la voz…";
    try {
      await decirAhora(texto, undefined, () => (aviso.textContent = "🔊 Diciéndolo al aire…"));
      aviso.textContent = "";
    } catch (err) {
      aviso.textContent = `No se pudo decir: ${(err as Error).message}`;
    } finally {
      boton.disabled = false;
    }
  };
  $("#btn-decir").onclick = () => {
    const t = textoLibre.value.trim();
    if (!t) {
      aviso.textContent = "Escribe arriba lo que quieres que diga el locutor.";
      textoLibre.focus();
      return;
    }
    textoLibre.value = "";
    void decirConAviso(t, $<HTMLButtonElement>("#btn-decir"));
  };
  $("#btn-probar").onclick = () => {
    const t = `Hola, soy el locutor virtual de ${estado.servidor?.estacion || "la estación"}. ¡Qué gusto acompañarte!`;
    void decirConAviso(t, $<HTMLButtonElement>("#btn-probar"));
  };
  $("#btn-reescanear").onclick = async () => {
    await api.reescanear();
    await Promise.all([cargarEstado(), cargarFonoteca(), cargarProgramacion()]);
  };
  enlazarPestanasLaterales();
  $("#vistas").onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (VISTAS.includes(b?.dataset.vista as Vista)) mostrarVista(b!.dataset.vista as Vista);
  };
  $("#btn-editar-programacion").onclick = () => mostrarVista("programacion");
  // Después de guardar se refresca "Programación de hoy"; la fila nueva llega sola por SSE.
  iniciarProgramacion(() => void cargarProgramacion().catch((err) => console.warn(err)));
  iniciarPauta();
  // La agenda llega al abrir, al guardar y por SSE; su próximo evento va a la barra de estado.
  iniciarAgenda((a) => {
    estado.proximoEvento = a.proximo;
    pintarProximoEvento();
  });
  // Al guardar la configuración cambian los indicadores de la barra (IA, WhatsApp) y las voces disponibles.
  iniciarConfiguracion(() => void cargarEstado().catch((err) => console.warn(err)));
  $("#btn-config").onclick = () => void abrirVentanaConfiguracion();
  acciones.abrirConfiguracion = () => void abrirVentanaConfiguracion();
  acciones.elegirCarpeta = elegirCarpeta;
  // Al cambiar una carpeta se releen los totales, la fonoteca y lo que dependa de ella.
  iniciarCarpetas((tipo) => {
    const recargas: Array<Promise<void>> = [cargarEstado()];
    if (tipo === "musica") recargas.push(cargarFonoteca(), cargarProgramacion());
    if (tipo === "jingles") recargas.push(cargarFonoteca());
    if (vista === "pauta") recargas.push(refrescarPauta());
    Promise.all(recargas).catch((err) => console.warn(err));
  });
  iniciarBitacora();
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
const inicial = location.hash.slice(1) as Vista;
if (inicial !== "cabina" && VISTAS.includes(inicial)) mostrarVista(inicial);
if (location.hash === "#configuracion") void abrirVentanaConfiguracion();
// Si se cambia el # de la dirección a mano (por ejemplo, #pauta), se abre ese apartado.
window.addEventListener("hashchange", () => {
  const v = (location.hash.slice(1) || "cabina") as Vista;
  if (VISTAS.includes(v) && v !== vista) mostrarVista(v);
});
escucharReproductor();
aplicarVolumen();
pintarAire();
pintarLista();
iniciarReloj();
await Promise.all([cargarEstado(), cargarFonoteca(), cargarEmision(), cargarProgramacion(), cargarCarpetas()]);
api.clima().then(pintarClima).catch((err) => console.warn(err));
cargarNiveles().catch((err) => console.warn(err));
api.agenda().then(recibirAgenda).catch((err) => console.warn(err));
await cargarMensajes();
pintarMensajes();
conectarEventos();
