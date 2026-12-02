// Relojes de formato (dentro del apartado Programación): la plantilla de cada hora.
// Se editan en el mismo borrador que los programas y se guardan con "Guardar y aplicar".
import type { PasoReloj, ProgramacionEditable, RelojEditable } from "../src/tipos.ts";
import { $, h } from "./dom.ts";
import { estado } from "./estado.ts";

let obtener = (): ProgramacionEditable | null => null;
let cambio = (): void => {};
let elegido: string | null = null;

const NOMBRE_PASO: Record<PasoReloj["tipo"], string> = { cancion: "🎵 Canción", cortinilla: "🔔 Cortinilla", locutor: "🎙️ Locutor", hora: "🕐 Hora y temperatura" };
/** Pasos sin carpeta, con lo que hacen. */
const NOTA_PASO: Partial<Record<PasoReloj["tipo"], string>> = {
  locutor: "El locutor entra antes de la siguiente canción",
  hora: "Locuciones grabadas (o la voz del locutor si no hay)",
};

const reloj = (): RelojEditable | null => obtener()?.relojes.find((r) => r.id === elegido) ?? null;

/** "Canción · Canción de Éxitos · Cortinilla · Locutor…" */
export function resumenReloj(r: RelojEditable): string {
  return r.secuencia
    .map((p) => (p.tipo === "locutor" ? "Locutor" : p.tipo === "hora" ? "Hora" : `${p.tipo === "cancion" ? "Canción" : "Cortinilla"}${p.carpeta ? ` de ${p.carpeta}` : ""}`))
    .join(" · ");
}

/** Carpetas y archivos de cortinillas, para sugerir en la identificación y en los pasos de cortinilla. */
function opcionesCortinillas(): HTMLOptionElement[] {
  const carpetas = new Set<string>();
  for (const c of estado.jingles) {
    const partes = c.id.split("/").slice(0, -1);
    for (let i = 1; i <= partes.length; i++) carpetas.add(partes.slice(0, i).join("/"));
  }
  return [...[...carpetas].sort().map((c) => h("option", { value: c }, "carpeta")), ...estado.jingles.map((c) => h("option", { value: c.id }, "archivo"))];
}

export function pintarRelojes(): void {
  const b = obtener();
  if (!b) return;
  const ul = $("#relojes-lista");
  ul.replaceChildren(
    ...(b.relojes.length
      ? b.relojes.map((r) => {
          const usan = b.programas.filter((p) => p.reloj === r.id).map((p) => p.nombre);
          if (b.relojGeneral === r.id) usan.push("rotación general");
          return h("li", { class: r.id === elegido ? "elegido" : "" },
            h("button", { class: "info enlace", onclick: () => elegir(r.id) },
              h("div", { class: "t" }, r.nombre),
              h("div", { class: "a" }, usan.length ? `Lo usan: ${usan.join(", ")}` : "Ningún programa lo usa todavía"),
            ),
          );
        })
      : [h("li", { class: "vacio" }, "Sin relojes: la música sale al azar del programa y el locutor habla cada N canciones.")]),
  );
  // Selectores de reloj del formulario de programa y de los ajustes generales.
  for (const sel of document.querySelectorAll<HTMLSelectElement>("select.selector-reloj")) {
    const valor = sel.value;
    sel.replaceChildren(h("option", { value: "" }, "Sin reloj (al azar; el locutor cada N canciones)"), ...b.relojes.map((r) => h("option", { value: r.id }, r.nombre)));
    sel.value = b.relojes.some((r) => r.id === valor) ? valor : "";
  }
  $("#lista-cortinillas").replaceChildren(...opcionesCortinillas());
  // Las carpetas de música (categorías) para los pasos de canción, si la ficha de programa no las llenó.
  const listaCarpetas = $("#lista-carpetas");
  if (!listaCarpetas.childElementCount) {
    const carpetas = new Set<string>();
    for (const c of estado.canciones) {
      const partes = c.id.split("/").slice(0, -1);
      for (let i = 1; i <= partes.length; i++) carpetas.add(partes.slice(0, i).join("/"));
    }
    listaCarpetas.replaceChildren(...[...carpetas].sort().map((c) => h("option", { value: c })));
  }
  pintarEditor();
}

function elegir(id: string | null): void {
  elegido = id;
  pintarRelojes();
  if (id) $("#reloj-editor").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/** Pasa el reloj elegido al editor. Los campos de texto solo se llenan al elegir (para no mover el cursor). */
function pintarEditor(llenarTextos = false): void {
  const r = reloj();
  $("#reloj-editor").hidden = !r;
  if (!r) return;
  if (llenarTextos || document.activeElement?.closest("#reloj-editor") === null) {
    $<HTMLInputElement>("#rl-nombre").value = r.nombre;
    $<HTMLInputElement>("#rl-identificacion").value = r.identificacion;
    $<HTMLInputElement>("#rl-tandas-propias").checked = r.minutosTanda !== null;
    $<HTMLInputElement>("#rl-minutos").value = (r.minutosTanda ?? []).map((m) => String(m).padStart(2, "0")).join(", ");
  }
  $("#rl-minutos-l").hidden = r.minutosTanda === null;
  pintarSecuencia();
  $("#rl-resumen").textContent = `Cada hora: ${r.identificacion ? "identificación · " : ""}${resumenReloj(r)} · y se repite.`;
}

function pintarSecuencia(): void {
  const r = reloj();
  if (!r) return;
  const n = r.secuencia.length;
  $("#rl-secuencia").replaceChildren(
    ...r.secuencia.map((p, i) => {
      const tipo = h("select", { "aria-label": `Paso ${i + 1}` },
        ...(["cancion", "cortinilla", "locutor", "hora"] as const).map((t) => h("option", { value: t }, NOMBRE_PASO[t])),
      );
      tipo.value = p.tipo;
      tipo.onchange = () => {
        p.tipo = tipo.value as PasoReloj["tipo"];
        p.carpeta = "";
        listo();
      };
      const carpeta = h("input", {
        placeholder: p.tipo === "cancion" ? "Música del programa (o una carpeta: Éxitos…)" : "Cualquier cortinilla (o una carpeta o archivo)",
        list: p.tipo === "cancion" ? "lista-carpetas" : "lista-cortinillas",
        "aria-label": `Carpeta del paso ${i + 1}`,
      });
      carpeta.value = p.carpeta;
      carpeta.hidden = p.tipo in NOTA_PASO;
      carpeta.onchange = () => {
        p.carpeta = carpeta.value.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        listo();
      };
      const mover = (d: 1 | -1) => {
        [r.secuencia[i], r.secuencia[i + d]] = [r.secuencia[i + d]!, r.secuencia[i]!];
        listo();
      };
      return h("li", { class: `paso paso-${p.tipo}` },
        h("span", { class: "num paso-n" }, i + 1),
        tipo,
        NOTA_PASO[p.tipo] ? h("span", { class: "tenue paso-nota" }, NOTA_PASO[p.tipo]) : carpeta,
        h("button", { type: "button", class: "mini sec", title: "Subir", "aria-label": `Subir paso ${i + 1}`, disabled: i === 0, onclick: () => mover(-1) }, "↑"),
        h("button", { type: "button", class: "mini sec", title: "Bajar", "aria-label": `Bajar paso ${i + 1}`, disabled: i === n - 1, onclick: () => mover(1) }, "↓"),
        h("button", { type: "button", class: "mini peligro", title: "Quitar", "aria-label": `Quitar paso ${i + 1}`, onclick: () => {
          r.secuencia.splice(i, 1);
          listo();
        } }, "✕"),
      );
    }),
  );
}

/** Algo cambió en el reloj: se repinta y se marca el borrador con cambios. */
function listo(): void {
  pintarRelojes();
  cambio();
}

function nuevo(): void {
  const b = obtener();
  if (!b) return;
  const id = `r${Date.now().toString(36)}`;
  b.relojes.push({
    id,
    nombre: `Reloj ${b.relojes.length + 1}`,
    // Un punto de partida común: dos canciones, cortinilla, dos canciones y locutor.
    secuencia: [
      { tipo: "cancion", carpeta: "" },
      { tipo: "cancion", carpeta: "" },
      { tipo: "cortinilla", carpeta: "" },
      { tipo: "cancion", carpeta: "" },
      { tipo: "locutor", carpeta: "" },
    ],
    identificacion: "",
    minutosTanda: null,
  });
  elegido = id;
  listo();
  pintarEditor(true);
  $<HTMLInputElement>("#rl-nombre").select();
}

function borrar(): void {
  const b = obtener();
  const r = reloj();
  if (!b || !r) return;
  const usan = b.programas.filter((p) => p.reloj === r.id);
  if (!confirm(`¿Borrar el reloj "${r.nombre}"?${usan.length ? ` Los programas que lo usan (${usan.map((p) => p.nombre).join(", ")}) se quedan sin reloj.` : ""}`)) return;
  for (const p of usan) p.reloj = "";
  if (b.relojGeneral === r.id) b.relojGeneral = "";
  b.relojes = b.relojes.filter((x) => x.id !== r.id);
  elegido = null;
  listo();
}

export function iniciarRelojes(borrador: () => ProgramacionEditable | null, alCambiar: () => void): void {
  obtener = borrador;
  cambio = alCambiar;
  $("#reloj-nuevo").onclick = nuevo;
  $("#rl-borrar").onclick = borrar;
  $("#rl-listo").onclick = () => elegir(null);
  for (const b of document.querySelectorAll<HTMLButtonElement>("#rl-agregar button")) {
    b.onclick = () => {
      reloj()?.secuencia.push({ tipo: b.dataset.paso as PasoReloj["tipo"], carpeta: "" });
      listo();
    };
  }
  const nombre = $<HTMLInputElement>("#rl-nombre");
  nombre.oninput = () => {
    const r = reloj();
    if (!r) return;
    r.nombre = nombre.value;
    cambio();
    pintarRelojesSinEditor();
  };
  const identificacion = $<HTMLInputElement>("#rl-identificacion");
  identificacion.onchange = () => {
    const r = reloj();
    if (!r) return;
    r.identificacion = identificacion.value.trim().replace(/\\/g, "/");
    listo();
  };
  const propias = $<HTMLInputElement>("#rl-tandas-propias");
  propias.onchange = () => {
    const r = reloj();
    if (!r) return;
    r.minutosTanda = propias.checked ? [15, 45] : null;
    pintarEditor(true);
    cambio();
  };
  const minutos = $<HTMLInputElement>("#rl-minutos");
  minutos.onchange = () => {
    const r = reloj();
    if (!r) return;
    const texto = minutos.value.trim();
    r.minutosTanda = texto ? texto.split(/[\s,;]+/).filter(Boolean).map(Number) : [];
    cambio();
  };
}

/** Al escribir el nombre: solo la lista y los selectores (sin tocar el campo que se está escribiendo). */
function pintarRelojesSinEditor(): void {
  const b = obtener();
  if (!b) return;
  for (const li of document.querySelectorAll<HTMLElement>("#relojes-lista li.elegido .t")) li.textContent = reloj()?.nombre ?? "";
  for (const sel of document.querySelectorAll<HTMLSelectElement>("select.selector-reloj")) {
    const op = [...sel.options].find((o) => o.value === elegido);
    if (op) op.textContent = reloj()?.nombre ?? "";
  }
}

/** Al cargar la programación de nuevo (por ejemplo, al descartar cambios). */
export function reiniciarRelojes(): void {
  elegido = null;
  pintarRelojes();
}
