// Pintado del panel. Solo lee el estado y llama a la API; no decide nada de la emisión.
import type {
  AccionCola,
  EstadoEditable,
  EstadoPeticion,
  EstadoServidor,
  Mensaje,
  ProgramaInfo,
  ResumenProgramacion,
} from "../src/tipos.ts";
import { api } from "./api.ts";
import { $, h, nombreCancion, normalizar } from "./dom.ts";
import { estado } from "./estado.ts";

/** Acciones que la vista dispara pero que viven en otros módulos (las conecta main.ts). */
export const acciones = {
  leerAhora: (_m: Mensaje): void => {},
};

// Los cambios a la fila los hace el servidor; el panel se repinta cuando llega la foto nueva por SSE.
const editarCola = (accion: AccionCola) => api.cola(accion).catch((err) => console.warn(err));

export function pintarServidor(s: EstadoServidor): void {
  $("#nombre-estacion").textContent = s.estacion;
  $<HTMLSelectElement>("#moderacion").value = s.moderacion;
  $("#chips").replaceChildren(
    h("span", { class: `chip ${s.ia ? "ok" : "mal"}` }, s.ia ? `${s.iaNombre} activo` : `${s.iaNombre} sin clave`),
    h("span", { class: `chip ${s.whatsapp ? "ok" : "mal"}` }, s.whatsapp ? "WhatsApp configurado" : "WhatsApp sin configurar"),
    h("span", { class: `chip ${s.totalCanciones ? "ok" : "mal"}` }, `${s.totalCanciones} canciones`),
    ...(s.totalJingles ? [h("span", { class: "chip" }, `${s.totalJingles} cortinillas`)] : []),
  );
}

export function pintarAire(): void {
  const b = $("#btn-aire");
  b.textContent = estado.alAire ? "■ Salir del aire" : "▶ Salir al aire";
  b.classList.toggle("activo", estado.alAire);
  $("#punto-aire").classList.toggle("vivo", estado.alAire);
  $("#estado-aire").textContent = estado.alAire ? "Al aire" : "Fuera del aire";
}

export function pintarActual(): void {
  const c = estado.sonando;
  $("#titulo-actual").textContent = c?.titulo || "—";
  $("#artista-actual").textContent = c?.artista || "";
  const p = $("#pedida-actual");
  p.hidden = !c?.pedidaPor;
  p.textContent = c?.pedidaPor ? `Petición de ${c.pedidaPor}${c.dedicatoria ? ` · para ${c.dedicatoria}` : ""}` : "";
  if ("mediaSession" in navigator && c) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: c.titulo, artist: c.artista, album: estado.servidor?.estacion });
  }
}

const horario = (p: ProgramaInfo) => `${p.inicio}–${p.fin}`;

export function pintarPrograma(): void {
  const p = estado.emision.programa;
  const el = $("#programa-actual");
  el.textContent = p ? `${p.nombre} · ${horario(p)}` : "Rotación general";
  el.classList.toggle("general", !p);
}

export function pintarProgramacion(r: ResumenProgramacion): void {
  const avisos = r.avisos.map((a) => h("li", {}, a));
  if (!r.existe) {
    avisos.unshift(h("li", { class: "info" }, "Sin programación: suena toda la fonoteca. Copia programacion.ejemplo.json como programacion.json y edítalo."));
  }
  $("#programacion-avisos").replaceChildren(...avisos);
  const ol = $("#programacion");
  if (!r.hoy.length) {
    ol.replaceChildren(h("li", { class: "vacio" }, r.existe ? "No hay programas hoy: rotación general" : ""));
    return;
  }
  ol.replaceChildren(
    ...r.hoy.map((p) =>
      h("li", { class: p.activo ? "activo" : "", title: p.descripcion },
        h("div", { class: "info" },
          h("div", { class: "t" }, p.nombre),
          h("div", { class: "a" }, `${p.canciones} canciones${p.descripcion ? ` · ${p.descripcion}` : ""}`),
        ),
        h("span", { class: "horario" }, horario(p)),
      ),
    ),
  );
}

export function pintarCola(): void {
  const ol = $("#cola");
  const { cola } = estado.emision;
  if (!cola.length) {
    ol.replaceChildren(h("li", { class: "vacio" }, "La fila está vacía"));
    return;
  }
  ol.replaceChildren(
    ...cola.map((c, i) =>
      h("li", {},
        h("div", { class: "info" },
          h("div", { class: "t" }, c.titulo),
          h("div", { class: "a" }, c.artista),
          c.pedidaPor ? h("div", { class: "peticion" }, `Pedida por ${c.pedidaPor}`) : null,
        ),
        i > 0 ? h("button", { class: "mini sec", title: "Subir", onclick: () => editarCola({ accion: "mover", uid: c.uid, d: -1 }) }, "↑") : null,
        h("button", { class: "mini peligro", title: "Quitar", onclick: () => editarCola({ accion: "quitar", uid: c.uid }) }, "✕"),
      ),
    ),
  );
}

export function pintarHistorial(): void {
  $("#historial").replaceChildren(
    ...estado.emision.historial.map((c) => h("li", {}, h("div", { class: "info" }, h("div", { class: "t" }, nombreCancion(c))))),
  );
}

export function pintarResultados(): void {
  const q = normalizar($<HTMLInputElement>("#buscar").value.trim());
  const lista = q ? estado.canciones.filter((c) => normalizar(`${c.artista} ${c.titulo}`).includes(q)) : estado.canciones;
  const ul = $("#resultados");
  if (!lista.length) {
    ul.replaceChildren(h("li", { class: "vacio" }, estado.canciones.length ? "Sin resultados" : "La fonoteca está vacía"));
    return;
  }
  ul.replaceChildren(
    ...lista.slice(0, 60).map((c) =>
      h("li", {},
        h("div", { class: "info" }, h("div", { class: "t" }, c.titulo), h("div", { class: "a" }, c.artista)),
        h("button", { class: "mini", onclick: () => editarCola({ accion: "agregar", id: c.id, alFrente: true }) }, "Siguiente"),
        h("button", { class: "mini sec", onclick: () => editarCola({ accion: "agregar", id: c.id }) }, "+ Fila"),
      ),
    ),
  );
}

// "Revisar" también muestra los que se están analizando.
const enPestana = (m: Mensaje, filtro: EstadoEditable) =>
  m.estado === filtro || (filtro === "pendiente" && m.estado === "analizando");

export function pintarMensajes(): void {
  const todos = [...estado.mensajes.values()];
  for (const b of document.querySelectorAll<HTMLButtonElement>("#pestanas button")) {
    const filtro = b.dataset.filtro as EstadoEditable;
    b.classList.toggle("activa", filtro === estado.filtro);
    const n = todos.filter((m) => enPestana(m, filtro)).length;
    const cuenta = b.querySelector("span");
    if (cuenta) cuenta.textContent = n ? String(n) : "";
  }
  const visibles = todos
    .filter((m) => enPestana(m, estado.filtro))
    .sort((a, b) => (estado.filtro === "aprobado" ? a.recibido.localeCompare(b.recibido) : b.recibido.localeCompare(a.recibido)));
  const ul = $("#mensajes");
  if (!visibles.length) {
    ul.replaceChildren(h("li", { class: "vacio" }, "No hay mensajes aquí"));
    return;
  }
  ul.replaceChildren(...visibles.slice(0, 100).map(tarjetaMensaje));
}

function tarjetaMensaje(m: Mensaje): HTMLLIElement {
  const a = m.analisis;
  const hora = new Date(m.recibido).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
  const cambiar = (e: EstadoEditable) => api.cambiarEstado(m.id, e).catch((err: Error) => alert(err.message));
  const botones: HTMLButtonElement[] = [];
  if (m.estado !== "aprobado" && m.estado !== "analizando") botones.push(h("button", { class: "mini", onclick: () => cambiar("aprobado") }, "✓ Aprobar"));
  if (m.estado !== "rechazado" && m.estado !== "analizando") botones.push(h("button", { class: "mini peligro", onclick: () => cambiar("rechazado") }, "✕ Rechazar"));
  if (m.estado === "aprobado") botones.push(h("button", { class: "mini sec", onclick: () => acciones.leerAhora(m) }, "🗣 Leer ya"));

  let cancion: HTMLDivElement | null = null;
  if (a?.es_peticion) {
    const pedida = [a.peticion_titulo, a.peticion_artista].filter(Boolean).join(" · ");
    const que = m.cancion ? nombreCancion(m.cancion) : `“${pedida}”`;
    const estadoPeticion = m.peticion?.estado ?? (m.cancion ? null : "no_encontrada");
    const detalle = estadoPeticion ? ` — ${TEXTO_PETICION[estadoPeticion]}${m.peticion?.posicion ? ` (lugar ${m.peticion.posicion})` : ""}` : "";
    cancion = h("div", { class: `cancion ${estadoPeticion && estadoPeticion !== "en_fila" ? "no-formada" : ""}` }, `🎵 ${que}${detalle}`);
  }
  const respuestas = (m.respuestas ?? []).map((r) => h("div", { class: "respuesta" }, r));
  return h("li", { class: "mensaje" },
    h("div", { class: "cab" },
      h("span", {}, h("span", { class: "quien" }, m.nombre || a?.nombre_al_aire || "Sin nombre"), m.de ? ` · …${m.de.slice(-4)}` : "", m.origen === "cabina" ? " · cabina" : ""),
      h("span", {}, m.estado === "analizando" ? "analizando…" : hora),
    ),
    h("div", { class: "original" }, m.texto),
    a?.texto_al_aire && a.texto_al_aire !== m.texto ? h("div", { class: "aire" }, a.texto_al_aire) : null,
    a?.motivo && m.estado !== "aprobado" && m.estado !== "leido" ? h("div", { class: "motivo" }, a.motivo) : null,
    cancion,
    respuestas,
    botones.length ? h("div", { class: "acciones" }, botones) : null,
  );
}

const TEXTO_PETICION: Record<EstadoPeticion, string> = {
  en_fila: "en la fila",
  ya_en_fila: "ya estaba en la fila",
  sono_hace_poco: "sonó hace poco",
  limite: "ya pidió otra hace poco",
  no_encontrada: "no está en la fonoteca",
};
