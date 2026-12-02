// Carpetas de música, cortinillas y anuncios: se ven y se cambian en la pestaña Ajustes de la cabina.
// "Cambiar…" abre un explorador de las carpetas de esta PC (un <dialog> modal).
import type { ContenidoCarpeta, InfoCarpeta, TipoCarpeta } from "../src/tipos.ts";
import { api } from "./api.ts";
import { $, h } from "./dom.ts";

const NOMBRE: Record<TipoCarpeta, string> = { musica: "Música", jingles: "Cortinillas", anuncios: "Anuncios", locuciones: "Hora y temperatura" };
const AYUDA: Record<TipoCarpeta, string> = {
  musica: "La carpeta con tus canciones. Se leen también sus subcarpetas (sirven para armar los programas).",
  jingles: "La carpeta con las cortinillas e identificaciones de la estación.",
  anuncios: "La carpeta con los spots de la pauta comercial. Puedes tener una subcarpeta por cliente.",
  locuciones: "Las locuciones grabadas de hora y temperatura: HRS00…HRS23 (\"son las…\"), MIN00…MIN59, TMP-5…TMP45 y, si quieres, HUM00…HUM100.",
};

let carpetas: InfoCarpeta[] = [];
let tipoActual: TipoCarpeta = "musica";
let rutaActual: string | null = null;
/** Carpeta de arriba de la actual; null en la raíz de una unidad (se sube a la lista de unidades). */
let padreActual: string | null = null;
let alCambiar = (_tipo: TipoCarpeta): void => {};

const dialogo = () => $<HTMLDialogElement>("#dlg-carpeta");
const archivos = (n: number) => `${n} ${n === 1 ? "archivo" : "archivos"}`;

export async function cargarCarpetas(): Promise<void> {
  carpetas = await api.carpetas();
  pintar();
}

/** La sección "Carpetas" de la pestaña Ajustes. */
function pintar(): void {
  $("#carpetas").replaceChildren(
    ...carpetas.map((c) => {
      const origen = c.desde === "panel" ? "elegida aquí" : c.desde === "env" ? "del archivo .env" : "";
      return h("li", { class: c.ruta ? "" : "falta" },
        h("div", { class: "carpeta-cab" },
          h("strong", {}, NOMBRE[c.tipo]),
          h("span", { class: "tenue" }, c.ruta ? [archivos(c.archivos), origen].filter(Boolean).join(" · ") : "Sin carpeta"),
        ),
        c.ruta ? h("div", { class: "carpeta-ruta", title: c.ruta }, c.ruta) : null,
        h("div", { class: "fila" },
          h("button", { class: "mini", onclick: () => elegirCarpeta(c.tipo) }, c.ruta ? "Cambiar…" : "Elegir carpeta…"),
          c.desde === "panel"
            ? h("button", { class: "mini sec", onclick: () => void regresarAlEnv(c) }, c.rutaEnv ? "Usar la del .env" : "Quitar")
            : null,
        ),
      );
    }),
  );
}

async function regresarAlEnv(c: InfoCarpeta): Promise<void> {
  const pregunta = c.rutaEnv ? `¿Regresar ${NOMBRE[c.tipo].toLowerCase()} a la carpeta del .env (${c.rutaEnv})?` : `¿Quitar la carpeta de ${NOMBRE[c.tipo].toLowerCase()}?`;
  if (!confirm(pregunta)) return;
  const r = await api.cambiarCarpeta(c.tipo, null);
  if (!r.ok) {
    alert(r.error);
    return;
  }
  carpetas = r.carpetas;
  pintar();
  alCambiar(c.tipo);
}

// ---------------------------------------------------------------- Explorador

/** Abre el explorador para elegir la carpeta de `tipo`, empezando en la que tiene ahora. */
export function elegirCarpeta(tipo: TipoCarpeta): void {
  tipoActual = tipo;
  $("#dlg-carpeta-titulo").textContent = `Carpeta de ${NOMBRE[tipo].toLowerCase()}`;
  $("#dlg-carpeta-ayuda").textContent = AYUDA[tipo];
  $("#exp-error").textContent = "";
  dialogo().showModal();
  void ir(carpetas.find((c) => c.tipo === tipo)?.ruta ?? undefined);
}

/** Muestra las subcarpetas de `ruta` (sin ruta: las unidades). Si no se puede abrir, se queda donde estaba. */
async function ir(ruta?: string): Promise<void> {
  let r: ContenidoCarpeta | { error: string };
  try {
    r = await api.explorar(ruta);
  } catch {
    r = { error: "No se pudo leer la carpeta." };
  }
  if ("error" in r) {
    $("#exp-error").textContent = r.error;
    if (rutaActual === null && ruta) void ir(); // la carpeta guardada ya no existe: se empieza en las unidades
    return;
  }
  $("#exp-error").textContent = "";
  rutaActual = r.ruta;
  padreActual = r.padre;
  $<HTMLInputElement>("#exp-ruta").value = r.ruta ?? "";
  $<HTMLButtonElement>("#exp-subir").disabled = r.ruta === null;
  $<HTMLButtonElement>("#exp-usar").disabled = r.ruta === null;
  const contenido = r;
  $("#exp-unidades").replaceChildren(
    ...r.unidades.map((u) => h("button", { type: "button", class: "mini sec", onclick: () => void ir(u) }, u.replace(/\\$/, ""))),
    h("button", { type: "button", class: "mini sec", title: contenido.inicio, onclick: () => void ir(contenido.inicio) }, "🏠 Mi carpeta"),
  );
  const lista = $("#exp-lista");
  if (r.ruta === null) {
    lista.replaceChildren(h("li", { class: "vacio" }, "Elige una unidad o escribe la ruta arriba."));
    return;
  }
  if (!r.carpetas.length) {
    lista.replaceChildren(h("li", { class: "vacio" }, "No tiene subcarpetas. Si aquí están los archivos, pulsa «Usar esta carpeta»."));
    return;
  }
  const base = r.ruta;
  lista.replaceChildren(
    ...r.carpetas.map((nombre) =>
      h("li", {}, h("button", { type: "button", class: "exp-carpeta", onclick: () => void ir(`${base.replace(/[\\/]$/, "")}${base.includes("/") && !base.includes("\\") ? "/" : "\\"}${nombre}`) }, `📁 ${nombre}`)),
    ),
  );
  lista.scrollTop = 0;
}

/** Sube a la carpeta de arriba; desde la raíz de una unidad, a la lista de unidades. */
async function subir(): Promise<void> {
  if (rutaActual !== null) await ir(padreActual ?? undefined);
}

async function usar(e: Event): Promise<void> {
  // Se valida en el servidor antes de cerrar: si falla, el diálogo se queda abierto con el motivo.
  e.preventDefault();
  if (rutaActual === null) return;
  const boton = $<HTMLButtonElement>("#exp-usar");
  boton.disabled = true;
  $("#exp-error").textContent = "Leyendo la carpeta…";
  try {
    const r = await api.cambiarCarpeta(tipoActual, rutaActual);
    if (!r.ok) {
      $("#exp-error").textContent = r.error;
      return;
    }
    carpetas = r.carpetas;
    pintar();
    dialogo().close("usar");
    alCambiar(tipoActual);
  } finally {
    boton.disabled = false;
  }
}

/** `cambio` se llama después de cambiar una carpeta (para releer la fonoteca, la pauta…). */
export function iniciarCarpetas(cambio: (tipo: TipoCarpeta) => void): void {
  alCambiar = cambio;
  $("#exp-subir").onclick = () => void subir();
  const ruta = $<HTMLInputElement>("#exp-ruta");
  const irA = () => void ir(ruta.value.trim() || undefined);
  $("#exp-ir").onclick = irA;
  ruta.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      irA();
    }
  };
  $("#exp-usar").onclick = (e) => void usar(e);
  // Al cerrar (Cancelar, Esc o clic afuera) se limpia la respuesta para que no quede una vieja.
  dialogo().addEventListener("close", () => (dialogo().returnValue = ""));
}
