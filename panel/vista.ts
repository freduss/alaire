// Pintado del panel. Solo lee el estado y llama a la API; no decide nada de la emisión.
import type {
  AccionCola,
  Cancion,
  ClimaActual,
  EstadoEditable,
  EstadoPeticion,
  EstadoServidor,
  FuenteItem,
  ItemCola,
  Mensaje,
  ProgramaInfo,
  TipoCarpeta,
  ResumenProgramacion,
} from "../src/tipos.ts";
import { api } from "./api.ts";
import { $, h, mmss, nombreCancion, normalizar } from "./dom.ts";
import { duracion, pedirDuraciones } from "./duraciones.ts";
import { medirNiveles } from "./niveles.ts";
import { ajustes, estado } from "./estado.ts";

/** Acciones que la vista dispara pero que viven en otros módulos (las conecta main.ts). */
export const acciones = {
  leerAhora: (_m: Mensaje): void => {},
  elegirCarpeta: (_tipo: TipoCarpeta): void => {},
  tocarCartucho: (_c: Cancion): void => {},
  abrirConfiguracion: (): void => {},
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
    ...(s.totalAnuncios ? [h("span", { class: "chip" }, `${s.totalAnuncios} anuncios`)] : []),
  );
}

export function pintarAire(): void {
  const b = $("#btn-aire");
  b.textContent = estado.alAire ? "■ Salir del aire" : "▶ Salir al aire";
  b.classList.toggle("activo", estado.alAire);
  $("#punto-aire").classList.toggle("vivo", estado.alAire);
  $("#estado-aire").textContent = estado.alAire ? "En el aire" : "Fuera del aire";
  $("#btn-play").classList.toggle("activo", estado.alAire);
  for (const id of ["#btn-pausa", "#btn-saltar", "#btn-stop"]) $<HTMLButtonElement>(id).disabled = !estado.alAire;
}

const ORIGEN: Record<FuenteItem, string> = { rotacion: "Rotación", operador: "Cabina", peticion: "Petición", anuncio: "Pauta", evento: "Evento", cortinilla: "Cortinilla", hora: "Hora" };
const origenDe = (c: ItemCola) => (c.fuente === "peticion" && c.pedidaPor ? `Petición de ${c.pedidaPor}` : ORIGEN[c.fuente ?? "rotacion"]);
const nombreCorto = (c: ItemCola | null | undefined) => (c ? `${c.titulo}${c.artista ? ` — ${c.artista}` : ""}` : "—");

/** "HH:MM:SS" en la zona de la estación. */
const horaDe = (fecha: Date) =>
  fecha.toLocaleTimeString("es-MX", { timeZone: estado.zona, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** El reproductor de música que está al aire (hay dos que se turnan para mezclar). */
const reproductor = () => document.querySelector<HTMLAudioElement>("audio.deck.activo") ?? $<HTMLAudioElement>("#reproductor");

/** Segundos que le faltan a lo que suena (0 si no se sabe). */
function restanteActual(): number {
  const a = reproductor();
  const actual = estado.emision.actual;
  if (!actual || estado.sonando?.uid !== actual.uid || !Number.isFinite(a.duration)) return 0;
  return Math.max(0, a.duration - a.currentTime);
}

export function pintarActual(): void {
  const c = estado.sonando;
  $("#titulo-actual").textContent = c?.titulo || "—";
  $("#artista-actual").textContent = c ? c.artista || "" : estado.alAire ? "" : "Pulsa “Salir al aire” para empezar";
  const origen = $("#origen-actual");
  origen.hidden = !c;
  if (c) {
    origen.textContent = c.fuente === "anuncio" ? "📢 Anuncio" : origenDe(c);
    origen.className = `origen ${c.fuente ?? "rotacion"}`;
  }
  const p = $("#pedida-actual");
  p.hidden = !c?.dedicatoria;
  p.textContent = c?.dedicatoria ? `Para ${c.dedicatoria}` : "";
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
  // El que sigue en la programación de hoy.
  const hoy = estado.programasHoy;
  const i = hoy.findIndex((x) => x.activo);
  const siguiente = i >= 0 ? hoy[i + 1] : hoy.find((x) => x.inicio > (p?.inicio ?? horaDe(new Date()).slice(0, 5)));
  $("#programa-siguiente").textContent = siguiente ? `Después: ${siguiente.nombre} · ${siguiente.inicio}` : "";
}

export function pintarProgramacion(r: ResumenProgramacion): void {
  estado.zona = r.zonaHoraria;
  estado.programasHoy = r.hoy;
  pintarPrograma();
  const avisos = r.avisos.map((a) => h("li", {}, a));
  if (!r.existe) {
    avisos.unshift(h("li", { class: "info" }, "Sin programación: suena toda la fonoteca. Crea tus programas en «Editar programación»."));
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
          h("div", { class: "a" }, `${p.canciones === 1 ? "1 canción" : `${p.canciones} canciones`}${p.descripcion ? ` · ${p.descripcion}` : ""}`),
        ),
        h("span", { class: "horario" }, horario(p)),
      ),
    ),
  );
}

// ---------------------------------------------------------------- Lista de emisión

/** Celdas de hora de lo que sigue, para actualizar la estimación cada segundo sin repintar la tabla. */
let horasEstimadas: Array<{ celda: HTMLTableCellElement; uid: number }> = [];

/** Lo que sonó (atenuado), lo que suena y lo que sigue, con hora real o estimada y duración. */
export function pintarLista(): void {
  const { actual, cola, historial } = estado.emision;
  pedirDuraciones([...(actual ? [actual.url] : []), ...cola.map((c) => c.url)], () => {
    clearTimeout(repintarPronto);
    repintarPronto = setTimeout(pintarLista, 200);
  });
  // El volumen parejo mide en segundo plano lo que viene.
  if (ajustes.volumenParejo) medirNiveles([...(actual ? [actual.url] : []), ...cola.map((c) => c.url)]);
  const sonaron = historial.slice(0, 5).reverse();
  horasEstimadas = [];
  let n = 0;
  const fila = (c: ItemCola, clase: string, hora: HTMLTableCellElement, acciones: HTMLElement[] = []) => {
    const d = c.fuente === "hora" ? undefined : (c.duracion ?? duracion(c.url));
    // Solo se marca el origen cuando no es rotación normal (petición, puesta en cabina o anuncio).
    const origen = c.fuente && c.fuente !== "rotacion" ? h("span", { class: `etiqueta-origen ${c.fuente}`, title: origenDe(c) }, ORIGEN[c.fuente]) : null;
    return h("tr", { class: `${clase} fuente-${c.fuente ?? "rotacion"}`, title: origenDe(c) },
      h("td", { class: "num pos" }, ++n),
      hora,
      h("td", { class: "t" }, origen, c.titulo),
      h("td", { class: "a" }, c.artista),
      h("td", { class: "num" }, d ? mmss(d) : "—"),
      h("td", { class: "acciones" }, ...acciones),
    );
  };
  const filas = [
    ...sonaron.map((c) => fila(c, "sono", h("td", { class: "hora" }, c.sonoEn ? horaDe(new Date(c.sonoEn)) : ""))),
    ...(actual ? [fila(actual, "al-aire", h("td", { class: "hora" }, actual.sonoEn ? horaDe(new Date(actual.sonoEn)) : ""))] : []),
    ...cola.map((c, i) => {
      const celda = h("td", { class: "hora estimada" });
      horasEstimadas.push({ celda, uid: c.uid });
      return fila(c, i === 0 ? "siguiente" : "", celda, [
        i > 0 ? h("button", { class: "mini sec", title: "Subir", "aria-label": `Subir ${c.titulo}`, onclick: () => editarCola({ accion: "mover", uid: c.uid, d: -1 }) }, "↑") : h("span", {}),
        h("button", { class: "mini peligro", title: "Quitar de la fila", "aria-label": `Quitar ${c.titulo}`, onclick: () => editarCola({ accion: "quitar", uid: c.uid }) }, "✕"),
      ]);
    }),
  ];
  $("#lista-emision").replaceChildren(
    ...(filas.length ? filas : [h("tr", {}, h("td", { colspan: 6, class: "vacio" }, ...filaVacia()))]),
  );
  $("#siguiente-actual").textContent = nombreCorto(cola[0]);
  $("#anterior-actual").textContent = nombreCorto(historial[0]);
  // Que lo que suena quede a la vista aunque haya historial arriba.
  document.querySelector("#lista-emision tr.al-aire")?.scrollIntoView({ block: "nearest", container: "nearest" } as ScrollIntoViewOptions);
  actualizarHoras();
}
let repintarPronto: ReturnType<typeof setTimeout> | undefined;

/** Qué decir cuando no hay nada en la lista: si falta la música, cómo elegirla. */
function filaVacia(): Array<Node | string> {
  if (estado.servidor && !estado.servidor.totalCanciones) {
    return [
      "No hay canciones. ",
      h("button", { class: "mini", onclick: () => acciones.elegirCarpeta("musica") }, "Elegir la carpeta de música…"),
    ];
  }
  return ["La fila está vacía. Pulsa “Salir al aire” para empezar."];
}

/** Recalcula a qué hora sale cada cosa de la fila: ahora + lo que le falta a la actual + lo de antes. */
/** Lo que suele durar la hora y temperatura (hora, minutos, grados y humedad), para las horas estimadas de la fila. */
const SEGUNDOS_HORA = 6;

export function actualizarHoras(): void {
  let t = Date.now() + restanteActual() * 1000;
  let conocida = true;
  for (const { celda, uid } of horasEstimadas) {
    const c = estado.emision.cola.find((x) => x.uid === uid);
    celda.textContent = conocida ? horaDe(new Date(t)) : "—";
    // La hora y temperatura se arma al salir al aire: se calcula con lo que suele durar.
    const d = c ? (c.fuente === "hora" ? SEGUNDOS_HORA : (c.duracion ?? duracion(c.url))) : undefined;
    if (d === undefined) conocida = false;
    else t += d * 1000;
  }
  const n = estado.emision.cola.length;
  $("#lista-resumen").textContent = n ? `${n} en fila${conocida ? ` · termina ≈ ${horaDe(new Date(t)).slice(0, 5)}` : ""}` : "";
}

// ---------------------------------------------------------------- Clima

/** Temperatura, humedad y viento junto al reloj. Sin ciudad configurada, un botón para ponerla. */
export function pintarClima(c: ClimaActual | null): void {
  const caja = $("#clima");
  if (!c) {
    $("#clima-icono").textContent = "🌡️";
    $("#clima-temp").textContent = "--°";
    $("#clima-detalle").replaceChildren(h("button", { class: "mini sec", onclick: () => acciones.abrirConfiguracion() }, "Poner ciudad…"));
    caja.title = "Configura la ciudad de la estación para ver el clima";
    return;
  }
  $("#clima-icono").textContent = c.icono;
  $("#clima-temp").textContent = `${c.temperatura}°`;
  $("#clima-detalle").replaceChildren(
    h("span", { title: "Humedad" }, `💧 ${c.humedad}%`),
    h("span", { title: "Viento" }, `🌬️ ${c.viento} km/h`),
  );
  const hora = new Date(c.actualizado).toLocaleTimeString("es-MX", { timeZone: estado.zona, hour: "numeric", minute: "2-digit" });
  caja.title = `${c.lugar}${c.descripcion ? ` · ${c.descripcion}` : ""} · actualizado a las ${hora}`;
}

// ---------------------------------------------------------------- Próximo evento (barra de estado)

/** "Próximo evento: Himno Nacional en 1:23:45" (o la hora y el día si falta más de un día). */
export function pintarProximoEvento(): void {
  const p = estado.proximoEvento;
  const el = $("#proximo-evento");
  if (!p) {
    el.textContent = "";
    return;
  }
  const falta = Math.max(0, Math.round((Date.parse(p.cuando) - Date.now()) / 1000));
  const cuando =
    falta < 86_400
      ? `en ${Math.floor(falta / 3600)}:${String(Math.floor((falta % 3600) / 60)).padStart(2, "0")}:${String(falta % 60).padStart(2, "0")}`
      : new Date(p.cuando).toLocaleString("es-MX", { timeZone: estado.zona, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  el.textContent = `⏰ ${p.nombre} ${cuando}`;
  el.classList.toggle("pronto", falta < 300);
}

// ---------------------------------------------------------------- Reloj

export function iniciarReloj(): void {
  const pintar = () => {
    const ahora = new Date();
    $("#reloj-hora").textContent = horaDe(ahora);
    $("#reloj-dia").textContent = ahora.toLocaleDateString("es-MX", { timeZone: estado.zona, weekday: "long" });
    $("#reloj-fecha").textContent = ahora.toLocaleDateString("es-MX", { timeZone: estado.zona, day: "numeric", month: "long", year: "numeric" });
    actualizarHoras();
    pintarProximoEvento();
  };
  pintar();
  setInterval(pintar, 1000);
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
        h("button", { class: "mini", title: "Ponerla como la siguiente", "aria-label": `Poner ${c.titulo} como la siguiente`, onclick: () => editarCola({ accion: "agregar", id: c.id, alFrente: true }) }, "Sig."),
        h("button", { class: "mini sec", title: "Agregar al final de la fila", "aria-label": `Agregar ${c.titulo} a la fila`, onclick: () => editarCola({ accion: "agregar", id: c.id }) }, "+"),
      ),
    ),
  );
}

// ---------------------------------------------------------------- Cartuchos (cortinillas a un clic)

/** Tecla de cada cartucho, en orden (los atajos están en atajos.ts): 1…9 y 0. */
const TECLAS_CARTUCHO = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

const COLORES_CARTUCHO = ["#9fd6a0", "#f5a3a3", "#f7e08a", "#8fd0e8", "#c9aeea", "#f5b77a", "#9fe0c9", "#eaa6cb", "#b8c6f0", "#d6e68a"];

/** Una botonera con las cortinillas: un clic la pone al aire encima de la música. */
export function pintarCartuchos(): void {
  const cont = $("#cartuchos");
  const jingles = estado.jingles;
  if (!jingles.length) {
    cont.replaceChildren(
      h("p", { class: "vacio" },
        "Sin cortinillas. ",
        h("button", { class: "mini", onclick: () => acciones.elegirCarpeta("jingles") }, "Elegir carpeta…"),
      ),
    );
    return;
  }
  pedirDuraciones(jingles.map((j) => j.url), () => {
    clearTimeout(repintarCartuchos);
    repintarCartuchos = setTimeout(pintarCartuchos, 200);
  });
  cont.replaceChildren(
    ...jingles.map((j, i) => {
      const d = duracion(j.url);
      return h("button", {
        class: "cartucho",
        style: `background:${COLORES_CARTUCHO[i % COLORES_CARTUCHO.length]}`,
        "data-url": j.url,
        title: `${j.artista ? `${j.artista} - ` : ""}${j.titulo} (clic${TECLAS_CARTUCHO[i] ? ` o tecla ${TECLAS_CARTUCHO[i]}` : ""} para tocar; otra vez para cortar)`,
        onclick: () => acciones.tocarCartucho(j),
      },
        TECLAS_CARTUCHO[i] ? h("kbd", { class: "tecla" }, TECLAS_CARTUCHO[i]) : null,
        h("span", { class: "nombre" }, j.titulo),
        h("span", { class: "dur" }, d ? mmss(d) : ""),
      );
    }),
  );
}
let repintarCartuchos: ReturnType<typeof setTimeout> | undefined;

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
  // En la pestaña "Mensajes" del panel lateral: cuántos esperan (por leer + por revisar).
  const porLeer = todos.filter((m) => enPestana(m, "aprobado")).length;
  const porRevisar = todos.filter((m) => enPestana(m, "pendiente")).length;
  const insignia = $("#cuenta-mensajes");
  insignia.textContent = porLeer + porRevisar ? String(porLeer + porRevisar) : "";
  insignia.classList.toggle("alerta", porRevisar > 0);
  insignia.title = porRevisar ? `${porRevisar} por revisar` : "";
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
