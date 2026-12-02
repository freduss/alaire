// Apartado Programación: crear, editar y borrar programas, ver la semana y guardar en programacion.json.
// Todo se edita en un borrador; el servidor lo revisa mientras se escribe y solo se aplica al pulsar Guardar.
import type { Dia, ProgramacionEditable, ProgramaEditable, RevisionProgramacion } from "../src/tipos.ts";
import { api } from "./api.ts";
import { $, h, normalizar } from "./dom.ts";
import { estado } from "./estado.ts";
import { iniciarRelojes, pintarRelojes, reiniciarRelojes } from "./relojes.ts";

/** Días en el orden en que se muestran (la semana empieza en lunes). */
export const SEMANA: Dia[] = ["lun", "mar", "mie", "jue", "vie", "sab", "dom"];
export const NOMBRE_DIA: Record<Dia, string> = { lun: "Lun", mar: "Mar", mie: "Mié", jue: "Jue", vie: "Vie", sab: "Sáb", dom: "Dom" };
const MIN_DIA = 24 * 60;

let borrador: ProgramacionEditable | null = null;
/** El borrador tal como está guardado en el servidor, para saber si hay cambios. */
let guardado = "";
let avisosArchivo: string[] = [];
let seleccion: number | null = null;
let revision: RevisionProgramacion | null = null;
let turnoRevision = 0;
let temporizador: ReturnType<typeof setTimeout> | undefined;
let alGuardar = (): void => {};

export const hayCambios = (): boolean => borrador !== null && JSON.stringify(borrador) !== guardado;

// ---------------------------------------------------------------- Utilidades

const aMinutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const color = (i: number) => `hsl(${(i * 67 + 25) % 360} 62% 42%)`;
const canciones = (n: number) => `${n} ${n === 1 ? "canción" : "canciones"}`;
const programa = (): ProgramaEditable | null => (borrador && seleccion !== null ? (borrador.programas[seleccion] ?? null) : null);

function resumenDias(dias: Dia[]): string {
  const tiene = (lista: Dia[]) => lista.length === dias.length && lista.every((d) => dias.includes(d));
  if (dias.length === 7) return "Todos los días";
  if (tiene(["lun", "mar", "mie", "jue", "vie"])) return "Lun a vie";
  if (tiene(["sab", "dom"])) return "Sáb y dom";
  return SEMANA.filter((d) => dias.includes(d)).map((d) => NOMBRE_DIA[d]).join(", ");
}

/** "24:00" se muestra como 00:00 (fin a medianoche); el campo de hora no acepta 24:00. */
const horaVisible = (hhmm: string) => (hhmm === "24:00" ? "00:00" : hhmm);

/** Tramos de cada día en que suena el programa (los que cruzan la medianoche siguen al día siguiente). */
function tramosPorDia(p: ProgramaEditable): Array<{ dia: Dia; desde: number; hasta: number }> {
  const inicio = aMinutos(p.inicio);
  const fin = aMinutos(p.fin);
  if (!/^\d\d:\d\d$/.test(p.inicio) || !/^\d\d:\d\d$/.test(p.fin) || inicio === fin) return [];
  const salida: Array<{ dia: Dia; desde: number; hasta: number }> = [];
  for (const dia of p.dias) {
    if (inicio < fin) {
      salida.push({ dia, desde: inicio, hasta: fin });
    } else {
      salida.push({ dia, desde: inicio, hasta: MIN_DIA });
      if (fin > 0) salida.push({ dia: SEMANA[(SEMANA.indexOf(dia) + 1) % 7]!, desde: 0, hasta: fin });
    }
  }
  return salida;
}

/** Día y minutos de ahora en la zona horaria de la programación (para marcar la hora en la semana). */
function ahoraEn(zona: string): { dia: Dia; minutos: number } | null {
  try {
    const partes = new Intl.DateTimeFormat("en-US", { timeZone: zona, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const v = (t: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === t)?.value ?? "";
    const dia = (["dom", "lun", "mar", "mie", "jue", "vie", "sab"] as const)[["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(v("weekday"))];
    return dia ? { dia, minutos: Number(v("hour")) * 60 + Number(v("minute")) } : null;
  } catch {
    return null; // zona mal escrita: no se marca la hora
  }
}

/** Carpetas y subcarpetas de la fonoteca, con cuántas canciones tienen. */
function carpetasFonoteca(): Map<string, number> {
  const carpetas = new Map<string, number>();
  for (const c of estado.canciones) {
    const partes = c.id.split("/").slice(0, -1);
    for (let i = 1; i <= partes.length; i++) {
      const ruta = partes.slice(0, i).join("/");
      carpetas.set(ruta, (carpetas.get(ruta) ?? 0) + 1);
    }
  }
  return carpetas;
}

function artistasFonoteca(): Map<string, number> {
  const artistas = new Map<string, number>();
  for (const c of estado.canciones) if (c.artista) artistas.set(c.artista, (artistas.get(c.artista) ?? 0) + 1);
  return artistas;
}

const opciones = (mapa: Map<string, number>) =>
  [...mapa]
    .sort(([a], [b]) => a.localeCompare(b, "es"))
    .map(([valor, n]) => h("option", { value: valor }, canciones(n)));

// ---------------------------------------------------------------- Cargar, revisar y guardar

async function cargar(): Promise<void> {
  const r = await api.editorProgramacion();
  borrador = r.datos;
  guardado = JSON.stringify(r.datos);
  avisosArchivo = r.existe ? r.avisos : ["Aún no hay programación: suena toda la fonoteca. Crea el primer programa con «+ Nuevo programa»."];
  seleccion = null;
  revision = null;
  llenarAjustes();
  pintar();
  reiniciarRelojes();
  revisarPronto(0);
}

/** Pide al servidor que revise el borrador (errores, encimados, canciones de cada programa). */
function revisarPronto(espera = 350): void {
  clearTimeout(temporizador);
  temporizador = setTimeout(async () => {
    if (!borrador) return;
    const turno = ++turnoRevision;
    try {
      const r = await api.revisarProgramacion(borrador);
      if (turno !== turnoRevision) return; // llegó una revisión más nueva
      revision = r;
      pintarRevision();
      pintarLista();
      pintarCanciones();
    } catch (err) {
      console.warn(err);
    }
  }, espera);
}

/** Algo cambió en el borrador. */
function cambio(): void {
  pintarBarra();
  pintarSemana();
  pintarLista();
  revisarPronto();
}

async function guardar(): Promise<void> {
  if (!borrador) return;
  const boton = $<HTMLButtonElement>("#prog-guardar");
  boton.disabled = true;
  try {
    const r = await api.guardarProgramacion(borrador);
    revision = r;
    if (r.ok) {
      guardado = JSON.stringify(borrador);
      avisosArchivo = [];
      alGuardar();
    }
    pintar();
    $("#prog-estado").textContent = r.ok ? "Guardado y aplicado al aire ✓" : "No se guardó: corrige los errores marcados arriba";
  } catch (err) {
    alert((err as Error).message);
    pintarBarra();
  }
}

// ---------------------------------------------------------------- Pintado

function pintar(): void {
  pintarBarra();
  pintarRevision();
  pintarSemana();
  pintarLista();
  pintarFormulario();
}

function pintarBarra(): void {
  const cambios = hayCambios();
  $("#prog-estado").textContent = cambios ? "Cambios sin guardar" : "Sin cambios";
  $("#prog-estado").classList.toggle("pendiente", cambios);
  $<HTMLButtonElement>("#prog-guardar").disabled = !cambios;
  $<HTMLButtonElement>("#prog-descartar").disabled = !cambios;
}

function pintarRevision(): void {
  $("#prog-errores").replaceChildren(...(revision?.errores ?? []).map((e) => h("li", {}, e)));
  $("#prog-avisos").replaceChildren(
    ...avisosArchivo.map((a) => h("li", { class: "info" }, a)),
    ...(revision?.avisos ?? []).map((a) => h("li", {}, a)),
  );
}

function pintarSemana(): void {
  if (!borrador) return;
  const ahora = ahoraEn(borrador.zonaHoraria);
  const horas = h("div", { class: "horas" }, ...Array.from({ length: 24 }, (_, i) => h("span", {}, `${String(i).padStart(2, "0")}:00`)));
  const columnas = SEMANA.map((dia) => {
    // Se dibuja en orden de prioridad. Lo que tapa un programa de más arriba no suena: va rayado, angosto y
    // a la derecha, para que se vea y se pueda elegir; el resto del programa se dibuja normal.
    const tramos = borrador!.programas.flatMap((p, i) => tramosPorDia(p).filter((t) => t.dia === dia).map((t) => ({ ...t, p, i })));
    const ocupado: Array<[number, number]> = [];
    const bloques = tramos.flatMap((t) => {
      const tapados = ocupado
        .map(([a, b]): [number, number] => [Math.max(a, t.desde), Math.min(b, t.hasta)])
        .filter(([a, b]) => a < b)
        .sort((x, y) => x[0] - y[0]);
      const libres: Array<[number, number]> = [];
      let desde = t.desde;
      for (const [a, b] of tapados) {
        if (a > desde) libres.push([desde, a]);
        desde = Math.max(desde, b);
      }
      if (desde < t.hasta) libres.push([desde, t.hasta]);
      ocupado.push([t.desde, t.hasta]);
      const bloque = ([a, b]: [number, number], tapado: boolean) =>
        h("button", {
          class: `bloque${t.i === seleccion ? " elegido" : ""}${tapado ? " tapado" : ""}`,
          style: `top:${(a / MIN_DIA) * 100}%;height:${((b - a) / MIN_DIA) * 100}%;${tapado ? "left:45%;z-index:150" : `left:3px;z-index:${100 - t.i}`};background-color:${color(t.i)}`,
          title: `${t.p.nombre} · ${t.p.inicio}–${t.p.fin}${tapado ? " (aquí no suena: se encima con un programa de más arriba en la lista)" : ""}`,
          onclick: () => seleccionar(t.i),
        },
          h("span", { class: "n" }, t.p.nombre || "Sin nombre"),
          b - a >= 60 ? h("span", { class: "hr" }, `${t.p.inicio}–${t.p.fin}`) : null,
        );
      return [...libres.map((l) => bloque(l, false)), ...tapados.map((x) => bloque(x, true))];
    });
    const marca = ahora?.dia === dia ? h("div", { class: "ahora", style: `top:${(ahora.minutos / MIN_DIA) * 100}%`, title: "Ahora" }) : null;
    return h("div", { class: `dia${ahora?.dia === dia ? " hoy" : ""}` },
      h("div", { class: "cab" }, NOMBRE_DIA[dia]),
      h("div", { class: "carril" }, ...bloques, marca),
    );
  });
  $("#semana").replaceChildren(horas, ...columnas);
}

function pintarLista(): void {
  if (!borrador) return;
  const ol = $("#prog-lista");
  if (!borrador.programas.length) {
    ol.replaceChildren(h("li", { class: "vacio" }, "No hay programas: toda la semana suena la fonoteca completa."));
    return;
  }
  const total = borrador.programas.length;
  ol.replaceChildren(
    ...borrador.programas.map((p, i) => {
      const n = revision?.ok ? revision.canciones[i] : undefined;
      return h("li", { class: i === seleccion ? "elegido" : "" },
        h("span", { class: "color", style: `background:${color(i)}` }),
        h("button", { class: "info enlace", onclick: () => seleccionar(i) },
          h("div", { class: "t" }, p.nombre || "Sin nombre"),
          h("div", { class: "a" }, `${resumenDias(p.dias)} · ${p.inicio}–${p.fin}${n !== undefined ? ` · ${canciones(n)}` : ""}`),
        ),
        h("button", { class: "mini sec", title: "Subir (más prioridad)", disabled: i === 0, onclick: () => mover(i, -1) }, "↑"),
        h("button", { class: "mini sec", title: "Bajar (menos prioridad)", disabled: i === total - 1, onclick: () => mover(i, 1) }, "↓"),
      );
    }),
  );
}

/** Pasa los datos del programa elegido al formulario (solo al elegirlo, para no mover el cursor mientras se escribe). */
function pintarFormulario(): void {
  const p = programa();
  $("#prog-editor").hidden = !p;
  if (!p) return;
  $<HTMLInputElement>("#pe-nombre").value = p.nombre;
  $<HTMLTextAreaElement>("#pe-descripcion").value = p.descripcion;
  $<HTMLInputElement>("#pe-inicio").value = horaVisible(p.inicio);
  $<HTMLInputElement>("#pe-fin").value = horaVisible(p.fin);
  $("#lista-carpetas").replaceChildren(...opciones(carpetasFonoteca()));
  $("#lista-artistas").replaceChildren(...opciones(artistasFonoteca()));
  pintarDias();
  pintarEtiquetas();
  pintarCanciones();
  pintarRelojes();
  $<HTMLSelectElement>("#pe-reloj").value = p.reloj;
}

function pintarDias(): void {
  const p = programa();
  if (!p) return;
  $("#pe-dias").replaceChildren(
    ...SEMANA.map((d) =>
      h("button", {
        class: `dia-btn${p.dias.includes(d) ? " activa" : ""}`,
        "aria-pressed": String(p.dias.includes(d)),
        onclick: () => {
          p.dias = p.dias.includes(d) ? p.dias.filter((x) => x !== d) : SEMANA.filter((x) => x === d || p.dias.includes(x));
          pintarDias();
          cambio();
        },
      }, NOMBRE_DIA[d]),
    ),
  );
}

/** Carpetas y artistas elegidos, como etiquetas que se pueden quitar. */
function pintarEtiquetas(): void {
  const p = programa();
  if (!p) return;
  const carpetas = carpetasFonoteca();
  const artistas = new Set([...artistasFonoteca().keys()].map(normalizar));
  const etiquetas = (lista: string[], existe: (v: string) => boolean, quitar: (v: string) => void) =>
    lista.length
      ? lista.map((v) =>
          h("span", { class: `etiqueta-sel${existe(v) ? "" : " falta"}`, title: existe(v) ? "" : "No está en la fonoteca" },
            v,
            h("button", { class: "quitar", title: "Quitar", onclick: () => quitar(v) }, "✕"),
          ),
        )
      : [h("span", { class: "tenue" }, "Ninguno")];
  $("#pe-carpetas").replaceChildren(
    ...etiquetas(p.carpetas, (v) => carpetas.has(v), (v) => {
      p.carpetas = p.carpetas.filter((x) => x !== v);
      pintarEtiquetas();
      cambio();
    }),
  );
  $("#pe-artistas").replaceChildren(
    ...etiquetas(p.artistas, (v) => artistas.has(normalizar(v)), (v) => {
      p.artistas = p.artistas.filter((x) => x !== v);
      pintarEtiquetas();
      cambio();
    }),
  );
}

function pintarCanciones(): void {
  const p = programa();
  const el = $("#pe-canciones");
  if (!p || seleccion === null) return;
  const n = revision?.ok ? revision.canciones[seleccion] : undefined;
  const libre = !p.carpetas.length && !p.artistas.length;
  el.classList.toggle("mal", n === 0 && estado.canciones.length > 0);
  if (n === undefined) el.textContent = revision && !revision.ok ? "Corrige los errores para contar las canciones." : "Contando canciones…";
  else if (libre) el.textContent = `Sin carpetas ni artistas: usa toda la fonoteca (${canciones(n)}).`;
  else if (n === 0) el.textContent = "No le toca ninguna canción: al aire sonará toda la fonoteca. Revisa las carpetas y artistas.";
  else el.textContent = n === 1 ? "Le toca 1 canción de la fonoteca." : `Le tocan ${n} canciones de la fonoteca.`;
}

function llenarAjustes(): void {
  if (!borrador) return;
  $<HTMLInputElement>("#prog-zona").value = borrador.zonaHoraria;
  $<HTMLInputElement>("#prog-separacion").value = String(borrador.separacionArtista);
  $<HTMLInputElement>("#prog-hora").checked = borrador.identificarCadaHora;
  pintarRelojes();
  $<HTMLSelectElement>("#prog-reloj-general").value = borrador.relojGeneral;
}

// ---------------------------------------------------------------- Acciones

function seleccionar(i: number | null): void {
  seleccion = i;
  pintarSemana();
  pintarLista();
  pintarFormulario();
  if (i !== null) $("#prog-editor").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function mover(i: number, d: 1 | -1): void {
  if (!borrador) return;
  const lista = borrador.programas;
  const j = i + d;
  if (j < 0 || j >= lista.length) return;
  [lista[i], lista[j]] = [lista[j]!, lista[i]!];
  if (seleccion === i) seleccion = j;
  else if (seleccion === j) seleccion = i;
  cambio();
}

function nuevo(): void {
  if (!borrador) return;
  const nombres = new Set(borrador.programas.map((p) => normalizar(p.nombre)));
  let nombre = "Programa nuevo";
  for (let n = 2; nombres.has(normalizar(nombre)); n++) nombre = `Programa nuevo ${n}`;
  borrador.programas.push({ nombre, descripcion: "", dias: [...SEMANA], inicio: "06:00", fin: "10:00", carpetas: [], artistas: [], reloj: "" });
  seleccionar(borrador.programas.length - 1);
  cambio();
  $<HTMLInputElement>("#pe-nombre").select();
}

function borrar(): void {
  const p = programa();
  if (!borrador || !p || seleccion === null) return;
  if (!confirm(`¿Borrar el programa "${p.nombre}"? Se quita al guardar.`)) return;
  borrador.programas.splice(seleccion, 1);
  seleccionar(null);
  cambio();
}

/** Agrega lo escrito en el campo a la lista de carpetas o artistas del programa. */
function agregarEtiqueta(campo: "carpetas" | "artistas", input: HTMLInputElement): void {
  const p = programa();
  const valor = input.value.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!p || !valor) return;
  if (!p[campo].some((x) => normalizar(x) === normalizar(valor))) p[campo].push(valor);
  input.value = "";
  pintarEtiquetas();
  cambio();
}

// ---------------------------------------------------------------- Arranque

/** Enlaza los controles del apartado. `guardo` se llama después de guardar (para refrescar la cabina). */
export function iniciarProgramacion(guardo: () => void): void {
  alGuardar = guardo;
  $("#prog-nuevo").onclick = nuevo;
  $("#prog-guardar").onclick = () => void guardar();
  $("#prog-descartar").onclick = () => {
    if (confirm("¿Descartar los cambios sin guardar?")) void cargar().catch((err: Error) => alert(err.message));
  };

  const texto = (selector: string, poner: (p: ProgramaEditable, v: string) => void) => {
    const el = $<HTMLInputElement | HTMLTextAreaElement>(selector);
    el.oninput = () => {
      const p = programa();
      if (!p) return;
      poner(p, el.value);
      cambio();
    };
  };
  texto("#pe-nombre", (p, v) => (p.nombre = v));
  texto("#pe-descripcion", (p, v) => (p.descripcion = v));
  texto("#pe-inicio", (p, v) => (p.inicio = v));
  // El campo de hora no acepta 24:00: un fin a las 00:00 se guarda como 24:00 (hasta la medianoche).
  texto("#pe-fin", (p, v) => (p.fin = v === "00:00" ? "24:00" : v));

  for (const b of document.querySelectorAll<HTMLButtonElement>("#pe-atajos button")) {
    b.onclick = () => {
      const p = programa();
      if (!p) return;
      const atajo = b.dataset.dias;
      p.dias = atajo === "semana" ? ["lun", "mar", "mie", "jue", "vie"] : atajo === "finde" ? ["sab", "dom"] : [...SEMANA];
      pintarDias();
      cambio();
    };
  }

  for (const campo of ["carpetas", "artistas"] as const) {
    const input = $<HTMLInputElement>(`#pe-${campo}-nuevo`);
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        agregarEtiqueta(campo, input);
      }
    };
    $(`#pe-${campo}-agregar`).onclick = () => agregarEtiqueta(campo, input);
  }
  $("#pe-listo").onclick = () => seleccionar(null);
  iniciarRelojes(() => borrador, cambio);
  const relojPrograma = $<HTMLSelectElement>("#pe-reloj");
  relojPrograma.onchange = () => {
    const p = programa();
    if (!p) return;
    p.reloj = relojPrograma.value;
    cambio();
    pintarRelojes();
  };
  const relojGeneral = $<HTMLSelectElement>("#prog-reloj-general");
  relojGeneral.onchange = () => {
    if (!borrador) return;
    borrador.relojGeneral = relojGeneral.value;
    cambio();
    pintarRelojes();
  };
  $("#pe-borrar").onclick = borrar;

  const zona = $<HTMLInputElement>("#prog-zona");
  zona.oninput = () => {
    if (!borrador) return;
    borrador.zonaHoraria = zona.value.trim();
    cambio();
  };
  const separacion = $<HTMLInputElement>("#prog-separacion");
  separacion.oninput = () => {
    if (!borrador) return;
    borrador.separacionArtista = separacion.valueAsNumber; // vacío → NaN → el servidor avisa
    cambio();
  };
  const hora = $<HTMLInputElement>("#prog-hora");
  hora.onchange = () => {
    if (!borrador) return;
    borrador.identificarCadaHora = hora.checked;
    cambio();
  };
  const zonas = (Intl as { supportedValuesOf?: (clave: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  $("#lista-zonas").replaceChildren(...zonas.map((z) => h("option", { value: z })));

  // La marca de "ahora" en la semana se mueve cada minuto.
  setInterval(() => {
    if (!$("#vista-programacion").hidden) pintarSemana();
  }, 60_000);
  window.addEventListener("beforeunload", (e) => {
    if (hayCambios()) e.preventDefault();
  });
}

/** Al entrar al apartado: la primera vez (o si no hay cambios pendientes) se lee lo guardado. */
export async function abrirProgramacion(): Promise<void> {
  if (hayCambios()) {
    pintar();
    return;
  }
  await cargar();
}
