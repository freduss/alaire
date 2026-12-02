// Apartado Bitácora: lo que salió al aire un día (canciones, anuncios y lo que dijo el locutor).
import type { DiaBitacora, EntradaBitacora, FuenteItem, TipoBitacora } from "../src/tipos.ts";
import { api } from "./api.ts";
import { $, h, normalizar } from "./dom.ts";

let dia: DiaBitacora | null = null;
/** Fecha de hoy según el servidor (zona de la estación). */
let hoy = "";

const ICONO: Record<TipoBitacora, string> = { cancion: "🎵", anuncio: "📢", locutor: "🎙️", evento: "⏰", cortinilla: "🔔", hora: "🕐" };
const NOMBRE: Record<TipoBitacora, string> = { cancion: "Canción", anuncio: "Anuncio", locutor: "Locutor", evento: "Evento", cortinilla: "Cortinilla", hora: "Hora y temperatura" };
const FUENTE: Record<FuenteItem, string> = { rotacion: "Rotación", operador: "Puesta en cabina", peticion: "Petición", anuncio: "Pauta", evento: "Evento programado", cortinilla: "Reloj de formato", hora: "Hora y temperatura" };

function detalle(e: EntradaBitacora): string {
  if (e.tipo === "locutor") return e.programa ?? "";
  if (e.tipo === "anuncio") return "Pauta comercial";
  if (e.tipo === "evento") return e.texto ? `Locución: ${e.texto}` : "Evento programado";
  const partes = [e.fuente === "peticion" && e.pedidaPor ? `Pedida por ${e.pedidaPor}` : e.fuente ? FUENTE[e.fuente] : "", e.programa ?? ""];
  return partes.filter(Boolean).join(" · ");
}

function pintar(): void {
  if (!dia) return;
  const tipo = $<HTMLSelectElement>("#bit-tipo").value as TipoBitacora | "";
  const q = normalizar($<HTMLInputElement>("#bit-buscar").value.trim());
  const cuenta = (t: TipoBitacora) => dia!.entradas.filter((e) => e.tipo === t).length;
  $("#bit-resumen").textContent = dia.entradas.length
    ? `${cuenta("cancion")} canciones · ${cuenta("anuncio")} anuncios · ${cuenta("evento")} eventos · ${cuenta("locutor")} intervenciones del locutor`
    : "";
  $<HTMLAnchorElement>("#bit-csv").href = `/api/bitacora.csv?fecha=${dia.fecha}`;

  // Lo más reciente arriba.
  const visibles = dia.entradas
    .filter((e) => !tipo || e.tipo === tipo)
    .filter((e) => !q || normalizar(`${e.titulo} ${e.artista} ${e.texto ?? ""} ${e.programa ?? ""} ${e.pedidaPor ?? ""}`).includes(q))
    .reverse();
  const tabla = $("#bit-tabla");
  if (!visibles.length) {
    const vacio = dia.entradas.length ? "Nada coincide con el filtro." : dia.fecha === hoy ? "Hoy aún no sale nada al aire." : "Ese día no hay nada en la bitácora.";
    tabla.replaceChildren(h("tbody", {}, h("tr", {}, h("td", { class: "vacio" }, vacio))));
    return;
  }
  tabla.replaceChildren(
    h("thead", {}, h("tr", {}, h("th", {}, "Hora"), h("th", {}, "Tipo"), h("th", {}, "Qué salió"), h("th", {}, "Detalle"))),
    h("tbody", {},
      ...visibles.slice(0, 1000).map((e) =>
        h("tr", { class: `bit-${e.tipo}` },
          h("td", { class: "num" }, e.hora),
          h("td", {}, `${ICONO[e.tipo]} ${NOMBRE[e.tipo]}`),
          e.tipo === "locutor"
            ? h("td", { class: "texto-locutor" }, e.texto ?? "")
            : h("td", {}, h("div", { class: "t" }, e.titulo), h("div", { class: "a" }, e.artista)),
          h("td", { class: "tenue" }, detalle(e)),
        ),
      ),
    ),
  );
}

async function cargar(fecha?: string): Promise<void> {
  dia = await api.bitacora(fecha);
  if (!fecha) hoy = dia.fecha;
  $<HTMLInputElement>("#bit-fecha").value = dia.fecha;
  pintar();
}

export function iniciarBitacora(): void {
  const fecha = $<HTMLInputElement>("#bit-fecha");
  fecha.onchange = () => void cargar(fecha.value || undefined).catch((err) => console.warn(err));
  $("#bit-tipo").onchange = pintar;
  $("#bit-buscar").oninput = pintar;
  $("#bit-recargar").onclick = () => void cargar(fecha.value || undefined).catch((err) => console.warn(err));
}

/** Al entrar al apartado: la primera vez se abre el día de hoy. */
export async function abrirBitacora(): Promise<void> {
  await cargar(dia?.fecha && dia.fecha !== hoy ? dia.fecha : undefined);
}

/** Si se está viendo el día de hoy, se vuelve a leer (llegó algo nuevo al aire). */
export async function refrescarBitacora(): Promise<void> {
  if (!dia || dia.fecha === hoy) await cargar();
}
