// Apartado Pauta: campañas de anunciantes, tandas comerciales y el reporte para comprobarle al cliente.
// Cada campaña se guarda al pulsar "Guardar campaña"; el servidor la valida (src/pauta.ts).
import type { Campana, Dia, EstadoPauta, ReportePauta } from "../src/tipos.ts";
import { api } from "./api.ts";
import { elegirCarpeta } from "./carpetas.ts";
import { $, h, normalizar } from "./dom.ts";
import { NOMBRE_DIA, SEMANA } from "./programacion.ts";

let pauta: EstadoPauta | null = null;
/** La campaña que está en el formulario (copia; id vacío si es nueva). */
let editando: Campana | null = null;

const DIA_JS: Dia[] = ["dom", "lun", "mar", "mie", "jue", "vie", "sab"];
const diaDe = (fecha: string): Dia => DIA_JS[new Date(`${fecha}T12:00:00Z`).getUTCDay()]!;
const sumarDias = (fecha: string, n: number) => new Date(Date.parse(`${fecha}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const fechaCorta = (fecha: string) => new Date(`${fecha}T12:00:00Z`).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const horaVisible = (hhmm: string) => (hhmm === "24:00" ? "00:00" : hhmm);
const veces = (n: number) => `${n} ${n === 1 ? "vez" : "veces"}`;

function resumenDias(dias: Dia[]): string {
  if (dias.length === 7) return "Diario";
  const tiene = (lista: Dia[]) => lista.length === dias.length && lista.every((d) => dias.includes(d));
  if (tiene(["lun", "mar", "mie", "jue", "vie"])) return "Lun a vie";
  if (tiene(["sab", "dom"])) return "Sáb y dom";
  return SEMANA.filter((d) => dias.includes(d)).map((d) => NOMBRE_DIA[d]).join(", ");
}

/** Cómo está la campaña hoy. */
function situacion(c: Campana, fecha: string): { texto: string; clase: string } {
  if (!c.activa) return { texto: "Pausada", clase: "apagada" };
  if (fecha < c.desde) return { texto: `Empieza ${fechaCorta(c.desde)}`, clase: "espera" };
  if (fecha > c.hasta) return { texto: "Terminó", clase: "apagada" };
  if (!c.dias.includes(diaDe(fecha))) return { texto: "Hoy no sale", clase: "espera" };
  return { texto: "Al aire hoy", clase: "ok" };
}

// ---------------------------------------------------------------- Pintado

function pintar(): void {
  if (!pauta) return;
  const activas = pauta.campanas.filter((c) => situacion(c, pauta!.fecha).clase === "ok");
  $("#pauta-estado").textContent = `${pauta.campanas.length} campañas · ${activas.length} al aire hoy · ${pauta.anuncios.length} anuncios en la carpeta`;
  const avisos: HTMLLIElement[] = pauta.avisos.map((a) => h("li", {}, a));
  if (!pauta.carpetaAnuncios) {
    avisos.unshift(
      h("li", {}, "Para usar la pauta, elige la carpeta donde están tus spots. ",
        h("button", { class: "mini", onclick: () => elegirCarpeta("anuncios") }, "Elegir carpeta de anuncios…"),
      ),
    );
  }
  $("#pauta-avisos").replaceChildren(...avisos);
  pintarCampanas();
  const clientes = [...new Set(pauta.campanas.map((c) => c.cliente))].sort((a, b) => a.localeCompare(b, "es"));
  $("#lista-clientes").replaceChildren(...clientes.map((c) => h("option", { value: c })));
  const sel = $<HTMLSelectElement>("#rep-cliente");
  const elegido = sel.value;
  sel.replaceChildren(h("option", { value: "" }, "Todos"), ...clientes.map((c) => h("option", { value: c }, c)));
  sel.value = clientes.includes(elegido) ? elegido : "";
}

function pintarCampanas(): void {
  if (!pauta) return;
  const tabla = $("#pauta-campanas");
  if (!pauta.campanas.length) {
    tabla.replaceChildren(h("tbody", {}, h("tr", {}, h("td", { class: "vacio" }, "Aún no hay campañas. Crea la primera con «+ Nueva campaña»."))));
    return;
  }
  const fecha = pauta.fecha;
  const orden = [...pauta.campanas].sort((a, b) => a.cliente.localeCompare(b.cliente, "es") || a.nombre.localeCompare(b.nombre, "es"));
  tabla.replaceChildren(
    h("thead", {}, h("tr", {}, h("th", {}, "Cliente y campaña"), h("th", {}, "Vigencia"), h("th", {}, "Cuándo"), h("th", {}, "Hoy"), h("th", {}, "Estado"))),
    h("tbody", {},
      ...orden.map((c) => {
        const s = situacion(c, fecha);
        const emitidos = pauta!.emitidosHoy[c.id] ?? 0;
        const completa = emitidos >= c.impactosPorDia;
        return h("tr", { class: `clic${editando?.id === c.id ? " elegido" : ""}`, onclick: () => editar(c) },
          h("td", {}, h("div", { class: "t" }, c.cliente), h("div", { class: "a" }, c.nombre)),
          h("td", { class: "num" }, `${fechaCorta(c.desde)} – ${fechaCorta(c.hasta)}`),
          h("td", {}, `${resumenDias(c.dias)} · ${c.inicio}–${c.fin}`),
          h("td", { class: `num ${s.clase === "ok" ? (completa ? "cumplido" : "") : "tenue"}` }, s.clase === "ok" ? `${emitidos} de ${c.impactosPorDia}` : "—"),
          h("td", {}, h("span", { class: `estado-campana ${s.clase}` }, s.texto)),
        );
      }),
    ),
  );
}

// ---------------------------------------------------------------- Formulario

function editar(c: Campana | null): void {
  editando = c && structuredClone(c);
  $("#campana-editor").hidden = !editando;
  pintarCampanas();
  if (!editando) return;
  $("#campana-titulo").textContent = editando.id ? "Editar campaña" : "Nueva campaña";
  $("#campana-errores").replaceChildren();
  $<HTMLInputElement>("#ca-cliente").value = editando.cliente;
  $<HTMLInputElement>("#ca-nombre").value = editando.nombre;
  $<HTMLInputElement>("#ca-desde").value = editando.desde;
  $<HTMLInputElement>("#ca-hasta").value = editando.hasta;
  $<HTMLInputElement>("#ca-inicio").value = horaVisible(editando.inicio);
  $<HTMLInputElement>("#ca-fin").value = horaVisible(editando.fin);
  $<HTMLInputElement>("#ca-impactos").value = String(editando.impactosPorDia);
  $<HTMLInputElement>("#ca-activa").checked = editando.activa;
  $<HTMLInputElement>("#ca-buscar").value = "";
  $("#ca-borrar").hidden = !editando.id;
  pintarDias();
  pintarAnuncios();
  $("#campana-editor").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function pintarDias(): void {
  const c = editando;
  if (!c) return;
  $("#ca-dias").replaceChildren(
    ...SEMANA.map((d) =>
      h("button", {
        class: `dia-btn${c.dias.includes(d) ? " activa" : ""}`,
        "aria-pressed": String(c.dias.includes(d)),
        onclick: () => {
          c.dias = c.dias.includes(d) ? c.dias.filter((x) => x !== d) : SEMANA.filter((x) => x === d || c.dias.includes(x));
          pintarDias();
        },
      }, NOMBRE_DIA[d]),
    ),
  );
}

/** Lista de spots de la carpeta para marcar; los elegidos van primero. */
function pintarAnuncios(): void {
  const c = editando;
  if (!c || !pauta) return;
  const q = normalizar($<HTMLInputElement>("#ca-buscar").value.trim());
  const existentes = new Set(pauta.anuncios.map((a) => a.id));
  const faltantes = c.anuncios.filter((a) => !existentes.has(a));
  const todos = [...faltantes, ...pauta.anuncios.map((a) => a.id)];
  const visibles = todos
    .filter((id) => !q || normalizar(id).includes(q))
    .sort((a, b) => Number(c.anuncios.includes(b)) - Number(c.anuncios.includes(a)) || a.localeCompare(b, "es"));
  const ul = $("#ca-anuncios");
  if (!todos.length) {
    ul.replaceChildren(h("li", { class: "vacio" }, pauta.carpetaAnuncios ? "La carpeta de anuncios está vacía." : "Primero elige la carpeta de anuncios (arriba, o en Configuración)."));
    return;
  }
  ul.replaceChildren(
    ...visibles.slice(0, 80).map((id) => {
      const caja = h("input", { type: "checkbox" });
      caja.checked = c.anuncios.includes(id);
      caja.onchange = () => {
        c.anuncios = caja.checked ? [...c.anuncios, id] : c.anuncios.filter((x) => x !== id);
      };
      return h("li", {}, h("label", { class: `check${existentes.has(id) ? "" : " falta"}`, title: existentes.has(id) ? id : "Ya no está en la carpeta" }, caja, id));
    }),
  );
}

function leerFormulario(): Campana | null {
  const c = editando;
  if (!c) return null;
  const fin = $<HTMLInputElement>("#ca-fin").value;
  return {
    ...c,
    cliente: $<HTMLInputElement>("#ca-cliente").value,
    nombre: $<HTMLInputElement>("#ca-nombre").value,
    desde: $<HTMLInputElement>("#ca-desde").value,
    hasta: $<HTMLInputElement>("#ca-hasta").value,
    inicio: $<HTMLInputElement>("#ca-inicio").value,
    // El campo de hora no acepta 24:00: un fin a las 00:00 es hasta la medianoche.
    fin: fin === "00:00" ? "24:00" : fin,
    impactosPorDia: $<HTMLInputElement>("#ca-impactos").valueAsNumber,
    activa: $<HTMLInputElement>("#ca-activa").checked,
  };
}

async function guardar(): Promise<void> {
  const c = leerFormulario();
  if (!c) return;
  const r = await api.guardarCampana(c);
  if (!r.ok) {
    $("#campana-errores").replaceChildren(...r.errores.map((e) => h("li", {}, e)));
    return;
  }
  pauta = r.pauta;
  editar(null);
  pintar();
}

async function borrar(): Promise<void> {
  const c = editando;
  if (!c?.id || !confirm(`¿Borrar la campaña "${c.nombre}" de ${c.cliente}? Lo que ya salió al aire sigue en la bitácora.`)) return;
  const r = await api.borrarCampana(c.id);
  if (!r.ok) {
    alert(r.errores.join("\n"));
    return;
  }
  pauta = r.pauta;
  editar(null);
  pintar();
}

function nueva(): void {
  if (!pauta) return;
  editar({
    id: "",
    cliente: "",
    nombre: "",
    anuncios: [],
    desde: pauta.fecha,
    hasta: sumarDias(pauta.fecha, 30),
    dias: [...SEMANA],
    inicio: "06:00",
    fin: "22:00",
    impactosPorDia: 6,
    activa: true,
  });
  $<HTMLInputElement>("#ca-cliente").focus();
}

// ---------------------------------------------------------------- Tandas

function llenarAjustes(): void {
  if (!pauta) return;
  $<HTMLInputElement>("#pa-minutos").value = pauta.ajustes.minutosTanda.map((m) => String(m).padStart(2, "0")).join(", ");
  $<HTMLInputElement>("#pa-max").value = String(pauta.ajustes.maxPorTanda);
}

async function guardarAjustes(): Promise<void> {
  const texto = $<HTMLInputElement>("#pa-minutos").value.trim();
  const minutosTanda = texto ? texto.split(/[\s,;]+/).filter(Boolean).map(Number) : [];
  const r = await api.ajustarPauta({ minutosTanda, maxPorTanda: $<HTMLInputElement>("#pa-max").valueAsNumber });
  $("#pa-errores").replaceChildren(...(r.ok ? [] : r.errores.map((e) => h("li", {}, e))));
  if (!r.ok) return;
  pauta = r.pauta;
  llenarAjustes();
  pintar();
}

// ---------------------------------------------------------------- Reporte

function consultaReporte(extra: Record<string, string> = {}): string | null {
  const desde = $<HTMLInputElement>("#rep-desde").value;
  const hasta = $<HTMLInputElement>("#rep-hasta").value;
  if (!desde || !hasta) return null;
  return new URLSearchParams({ desde, hasta, cliente: $<HTMLSelectElement>("#rep-cliente").value, ...extra }).toString();
}

async function verReporte(): Promise<void> {
  const consulta = consultaReporte();
  const salida = $("#rep-resultado");
  if (!consulta) {
    salida.replaceChildren(h("p", { class: "tenue" }, "Elige las dos fechas."));
    return;
  }
  let r: ReportePauta;
  try {
    r = await api.reportePauta(consulta);
  } catch {
    salida.replaceChildren(h("p", { class: "mal" }, "No se pudo armar el reporte: revisa que el rango vaya de la fecha menor a la mayor y no pase de 3 meses."));
    return;
  }
  if (!r.filas.length) {
    salida.replaceChildren(h("p", { class: "tenue" }, "No hay campañas programadas ni anuncios emitidos en esas fechas."));
    return;
  }
  // Totales por campaña en el rango.
  const totales = new Map<string, { cliente: string; campana: string; programados: number; emitidos: number }>();
  for (const f of r.filas) {
    const t = totales.get(f.campanaId) ?? { cliente: f.cliente, campana: f.campana, programados: 0, emitidos: 0 };
    t.programados += f.programados;
    t.emitidos += f.emitidos;
    totales.set(f.campanaId, t);
  }
  const porcentaje = (e: number, p: number) => (p ? `${Math.round((e / p) * 100)}%` : "—");
  salida.replaceChildren(
    h("div", { class: "tabla-env" },
      h("table", { class: "tabla" },
        h("thead", {}, h("tr", {}, h("th", {}, "Cliente y campaña"), h("th", { class: "num" }, "Programados"), h("th", { class: "num" }, "Emitidos"), h("th", { class: "num" }, "Cumplimiento"))),
        h("tbody", {},
          ...[...totales.values()].map((t) =>
            h("tr", {},
              h("td", {}, h("div", { class: "t" }, t.cliente), h("div", { class: "a" }, t.campana)),
              h("td", { class: "num" }, t.programados),
              h("td", { class: "num" }, t.emitidos),
              h("td", { class: `num ${t.programados && t.emitidos < t.programados ? "falta" : "cumplido"}` }, porcentaje(t.emitidos, t.programados)),
            ),
          ),
        ),
      ),
    ),
    h("details", {},
      h("summary", {}, `Por día (${r.filas.length} filas)`),
      h("div", { class: "tabla-env" },
        h("table", { class: "tabla" },
          h("tbody", {},
            ...r.filas.map((f) =>
              h("tr", {}, h("td", { class: "num" }, fechaCorta(f.fecha)), h("td", {}, `${f.cliente} · ${f.campana}`), h("td", { class: "num" }, `${f.emitidos} de ${f.programados}`)),
            ),
          ),
        ),
      ),
    ),
    h("p", { class: "tenue" }, `${veces(r.emisiones.length)} al aire en total. Los programados se calculan con la configuración actual de cada campaña.`),
    h("div", { class: "fila" },
      h("a", { class: "boton sec", href: `/api/pauta/reporte.csv?${consultaReporte()}`, download: true }, "Descargar resumen (CSV)"),
      h("a", { class: "boton sec", href: `/api/pauta/reporte.csv?${consultaReporte({ detalle: "1" })}`, download: true }, "Descargar cada emisión (CSV)"),
    ),
  );
}

// ---------------------------------------------------------------- Arranque

export function iniciarPauta(): void {
  $("#pauta-nueva").onclick = nueva;
  $("#ca-guardar").onclick = () => void guardar().catch((err: Error) => alert(err.message));
  $("#ca-cancelar").onclick = () => editar(null);
  $("#ca-borrar").onclick = () => void borrar().catch((err: Error) => alert(err.message));
  $("#ca-buscar").oninput = pintarAnuncios;
  $("#pa-guardar").onclick = () => void guardarAjustes().catch((err: Error) => alert(err.message));
  $("#rep-ver").onclick = () => void verReporte();
}

/** Al entrar al apartado. */
export async function abrirPauta(): Promise<void> {
  pauta = await api.pauta();
  llenarAjustes();
  if (!$<HTMLInputElement>("#rep-desde").value) {
    $<HTMLInputElement>("#rep-desde").value = `${pauta.fecha.slice(0, 8)}01`;
    $<HTMLInputElement>("#rep-hasta").value = pauta.fecha;
  }
  pintar();
}

/** Actualiza lo emitido hoy sin tocar el formulario (por ejemplo, después de una tanda). */
export async function refrescarPauta(): Promise<void> {
  pauta = await api.pauta();
  pintar();
}
