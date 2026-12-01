// Apartado Eventos: lo que sale a hora fija (Himno Nacional, La Hora Nacional, cortinas, avisos).
// Cada evento se guarda al pulsar "Guardar"; el servidor lo valida y lo dispara a su hora (src/agenda.ts).
import type { Cancion, Dia, EstadoAgenda, Evento, TipoEvento } from "../src/tipos.ts";
import { api } from "./api.ts";
import { $, h, normalizar } from "./dom.ts";
import { estado } from "./estado.ts";
import { NOMBRE_DIA, SEMANA } from "./programacion.ts";

let agenda: EstadoAgenda | null = null;
/** El evento del formulario (copia; id vacío si es nuevo). */
let editando: Evento | null = null;
let alCambiar = (_a: EstadoAgenda): void => {};

const NOMBRE_TIPO: Record<TipoEvento, string> = { archivo: "🎵 Archivo", enlace: "📡 Enlace", locucion: "🎙️ Locución" };

function resumenDias(dias: Dia[]): string {
  if (dias.length === 7) return "Diario";
  const tiene = (lista: Dia[]) => lista.length === dias.length && lista.every((d) => dias.includes(d));
  if (tiene(["lun", "mar", "mie", "jue", "vie"])) return "Lun a vie";
  if (tiene(["sab", "dom"])) return "Sáb y dom";
  return SEMANA.filter((d) => dias.includes(d)).map((d) => NOMBRE_DIA[d]).join(", ");
}

const detalle = (e: Evento) =>
  e.tipo === "archivo" ? e.archivo : e.tipo === "enlace" ? `${e.duracionMin} min · ${e.url}` : `“${e.texto.slice(0, 60)}${e.texto.length > 60 ? "…" : ""}”`;

// ---------------------------------------------------------------- Pintado

function pintar(): void {
  if (!agenda) return;
  $("#agenda-avisos").replaceChildren(...agenda.avisos.map((a) => h("li", {}, a)));
  const p = agenda.proximo;
  $("#agenda-estado").textContent = `${agenda.eventos.length} eventos${p ? ` · el próximo es «${p.nombre}» el ${new Date(p.cuando).toLocaleString("es-MX", { timeZone: estado.zona, weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}` : ""}`;
  const tabla = $("#agenda-tabla");
  if (!agenda.eventos.length) {
    tabla.replaceChildren(h("tbody", {}, h("tr", {}, h("td", { class: "vacio" }, "Aún no hay eventos. Empieza con «+ Himno Nacional» o «+ La Hora Nacional»."))));
    return;
  }
  tabla.replaceChildren(
    h("thead", {}, h("tr", {}, h("th", {}, "Hora"), h("th", {}, "Evento"), h("th", {}, "Días"), h("th", {}, "Entra"), h("th", {}, "Estado"))),
    h("tbody", {},
      ...agenda.eventos.map((e) =>
        h("tr", { class: `clic${editando?.id === e.id ? " elegido" : ""}`, onclick: () => editar(e) },
          h("td", { class: "num hora-evento" }, e.hora),
          h("td", {}, h("div", { class: "t" }, e.nombre), h("div", { class: "a" }, `${NOMBRE_TIPO[e.tipo]} · ${detalle(e)}`)),
          h("td", {}, resumenDias(e.dias)),
          h("td", {}, e.modo === "inmediato" ? "A la hora exacta" : "Al terminar la canción"),
          h("td", {}, h("span", { class: `estado-campana ${e.activo ? "ok" : "apagada"}` }, e.activo ? "Activo" : "Pausado")),
        ),
      ),
    ),
  );
}

// ---------------------------------------------------------------- Formulario

const campo = <T extends HTMLElement = HTMLInputElement>(sel: string) => $<T>(sel);

function editar(e: Evento | null): void {
  editando = e && structuredClone(e);
  $("#evento-editor").hidden = !editando;
  pintar();
  if (!editando) return;
  const ev = editando;
  $("#evento-titulo").textContent = ev.id ? "Editar evento" : "Nuevo evento";
  $("#evento-errores").replaceChildren();
  $("#evento-aviso").textContent = "";
  campo("#ev-nombre").value = ev.nombre;
  campo<HTMLSelectElement>("#ev-tipo").value = ev.tipo;
  campo("#ev-hora").value = ev.hora;
  campo<HTMLSelectElement>("#ev-biblioteca").value = ev.biblioteca;
  campo("#ev-buscar").value = "";
  campo("#ev-url").value = ev.url;
  campo("#ev-duracion").value = String(ev.duracionMin);
  campo<HTMLTextAreaElement>("#ev-texto").value = ev.texto;
  campo("#ev-activo").checked = ev.activo;
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="ev-modo"]')) r.checked = r.value === ev.modo;
  $("#ev-probar").hidden = !ev.id;
  $("#ev-borrar").hidden = !ev.id;
  pintarDias();
  mostrarCampos();
  pintarArchivos();
  $("#evento-editor").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/** Solo se ven los campos del tipo de evento elegido. */
function mostrarCampos(): void {
  const tipo = campo<HTMLSelectElement>("#ev-tipo").value as TipoEvento;
  for (const t of ["archivo", "enlace", "locucion"] as const) $(`#ev-campos-${t}`).hidden = t !== tipo;
}

function pintarDias(): void {
  const ev = editando;
  if (!ev) return;
  $("#ev-dias").replaceChildren(
    ...SEMANA.map((d) =>
      h("button", {
        type: "button",
        class: `dia-btn${ev.dias.includes(d) ? " activa" : ""}`,
        "aria-pressed": String(ev.dias.includes(d)),
        onclick: () => {
          ev.dias = ev.dias.includes(d) ? ev.dias.filter((x) => x !== d) : SEMANA.filter((x) => x === d || ev.dias.includes(x));
          pintarDias();
        },
      }, NOMBRE_DIA[d]),
    ),
  );
}

const lista = (b: Evento["biblioteca"]): Cancion[] => (b === "jingles" ? estado.jingles : estado.canciones);

/** La lista de archivos para elegir (de cortinillas o de la fonoteca), con el elegido siempre visible. */
function pintarArchivos(): void {
  const ev = editando;
  if (!ev) return;
  const b = campo<HTMLSelectElement>("#ev-biblioteca").value as Evento["biblioteca"];
  const q = normalizar(campo("#ev-buscar").value.trim());
  const todos = lista(b);
  const visibles = todos.filter((c) => !q || normalizar(c.id).includes(q)).slice(0, 200);
  const sel = campo<HTMLSelectElement>("#ev-archivo");
  const elegido = b === ev.biblioteca ? ev.archivo : "";
  const opciones = visibles.map((c) => h("option", { value: c.id }, c.id));
  if (elegido && !visibles.some((c) => c.id === elegido)) {
    opciones.unshift(h("option", { value: elegido }, todos.some((c) => c.id === elegido) ? elegido : `${elegido} (ya no está en la carpeta)`));
  }
  sel.replaceChildren(...opciones);
  sel.value = elegido;
  $("#ev-archivo-vacio").textContent = todos.length ? "" : b === "jingles" ? "No hay cortinillas: elige su carpeta en ⚙ Configuración → Carpetas." : "La fonoteca está vacía.";
}

function leerFormulario(): Evento | null {
  const ev = editando;
  if (!ev) return null;
  const modo = document.querySelector<HTMLInputElement>('input[name="ev-modo"]:checked')?.value === "espera" ? "espera" : "inmediato";
  return {
    ...ev,
    nombre: campo("#ev-nombre").value,
    tipo: campo<HTMLSelectElement>("#ev-tipo").value as TipoEvento,
    hora: campo("#ev-hora").value,
    modo,
    activo: campo("#ev-activo").checked,
    biblioteca: campo<HTMLSelectElement>("#ev-biblioteca").value as Evento["biblioteca"],
    archivo: campo<HTMLSelectElement>("#ev-archivo").value,
    url: campo("#ev-url").value,
    duracionMin: campo("#ev-duracion").valueAsNumber,
    texto: campo<HTMLTextAreaElement>("#ev-texto").value,
  };
}

async function guardar(): Promise<void> {
  const ev = leerFormulario();
  if (!ev) return;
  const r = await api.guardarEvento(ev);
  if (!r.ok) {
    $("#evento-errores").replaceChildren(...r.errores.map((e) => h("li", {}, e)));
    return;
  }
  recibir(r.agenda);
  editar(null);
}

async function borrar(): Promise<void> {
  const ev = editando;
  if (!ev?.id || !confirm(`¿Borrar el evento "${ev.nombre}"?`)) return;
  const r = await api.borrarEvento(ev.id);
  if (!r.ok) {
    alert(r.errores.join("\n"));
    return;
  }
  recibir(r.agenda);
  editar(null);
}

async function probar(): Promise<void> {
  const ev = editando;
  if (!ev?.id) return;
  const r = await api.probarEvento(ev.id);
  $("#evento-aviso").textContent = r.mensaje;
  $("#evento-aviso").className = `config-estado ${r.ok ? "ok" : "mal"}`;
}

// ---------------------------------------------------------------- Plantillas

const base = (): Evento => ({
  id: "",
  nombre: "",
  tipo: "archivo",
  dias: [...SEMANA],
  hora: "06:00",
  modo: "inmediato",
  activo: true,
  biblioteca: "jingles",
  archivo: "",
  url: "",
  duracionMin: 60,
  texto: "",
});

/** Busca un archivo cuyo nombre se parezca (por ejemplo, el del Himno entre las cortinillas). */
const buscarArchivo = (patron: RegExp) =>
  estado.jingles.find((c) => patron.test(normalizar(c.id)))?.id ?? estado.canciones.find((c) => patron.test(normalizar(c.id)))?.id ?? "";

function plantilla(cual: "nuevo" | "himno" | "hora-nacional"): void {
  if (cual === "himno") {
    const archivo = buscarArchivo(/himno/);
    const enJingles = estado.jingles.some((c) => c.id === archivo);
    editar({ ...base(), nombre: "Himno Nacional (inicio de transmisiones)", archivo, biblioteca: archivo && !enJingles ? "musica" : "jingles" });
    if (!archivo) $("#evento-aviso").textContent = "Pon el archivo del Himno en tu carpeta de cortinillas y elígelo aquí.";
  } else if (cual === "hora-nacional") {
    editar({ ...base(), nombre: "La Hora Nacional", tipo: "enlace", dias: ["dom"], hora: "22:00", duracionMin: 60 });
    $("#evento-aviso").textContent = "Pon la dirección de la transmisión por internet que vas a enlazar.";
  } else {
    editar(base());
  }
  $("#evento-aviso").className = "config-estado";
  campo("#ev-nombre").focus();
}

// ---------------------------------------------------------------- Arranque

/** Llegó la agenda (al abrir, al guardar o por SSE). */
export function recibir(a: EstadoAgenda): void {
  agenda = a;
  alCambiar(a);
  if (!$("#vista-eventos").hidden) pintar();
}

/** `cambio` se llama cada vez que llega la agenda (para el próximo evento de la barra de estado). */
export function iniciarAgenda(cambio: (a: EstadoAgenda) => void): void {
  alCambiar = cambio;
  $("#ev-nuevo").onclick = () => plantilla("nuevo");
  $("#ev-himno").onclick = () => plantilla("himno");
  $("#ev-hora-nacional").onclick = () => plantilla("hora-nacional");
  $("#ev-tipo").onchange = mostrarCampos;
  $("#ev-biblioteca").onchange = pintarArchivos;
  $("#ev-buscar").oninput = pintarArchivos;
  $("#ev-guardar").onclick = () => void guardar().catch((err: Error) => alert(err.message));
  $("#ev-cancelar").onclick = () => editar(null);
  $("#ev-borrar").onclick = () => void borrar().catch((err: Error) => alert(err.message));
  $("#ev-probar").onclick = () => void probar().catch((err: Error) => alert(err.message));
}

/** Al entrar al apartado. */
export async function abrirAgenda(): Promise<void> {
  recibir(await api.agenda());
  pintar();
}
