// API del panel de cabina. Solo escucha en 127.0.0.1: nadie de fuera puede controlarlo.
import express, { type Express } from "express";
import type { Cabina } from "../cabina.ts";
import type { Biblioteca } from "../biblioteca.ts";
import { aCsv, NOMBRE_TIPO } from "../bitacora.ts";
import { explorar } from "../carpetas.ts";
import { config } from "../config.ts";
import { protegerPanel } from "./proteccion.ts";
import {
  ESTADOS_EDITABLES,
  type CancionBreve,
  type CancionPresentada,
  type EstadoEditable,
  type FuenteItem,
  type PeticionGuion,
  type TipoIntervencion,
} from "../tipos.ts";

type Cuerpo = Record<string, unknown>;

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const esTipo = (v: unknown): v is TipoIntervencion => v === "apertura" || v === "transicion" || v === "mensaje";
const NOMBRE_FUENTE: Record<FuenteItem, string> = { rotacion: "Rotación", operador: "Cabina", peticion: "Petición", anuncio: "Pauta", evento: "Evento programado", cortinilla: "Reloj de formato", hora: "Hora y temperatura" };

/** Sirve los archivos de una fonoteca; si se cambia su carpeta desde el panel, sirve la nueva. */
function servirCarpeta(biblioteca: Biblioteca): express.RequestHandler {
  let carpeta: string | null = null;
  let estatico: express.RequestHandler | null = null;
  return (req, res, next) => {
    if (biblioteca.carpeta !== carpeta) {
      carpeta = biblioteca.carpeta;
      estatico = carpeta ? express.static(carpeta, { fallthrough: false }) : null;
    }
    if (!estatico) {
      res.sendStatus(404);
      return;
    }
    estatico(req, res, next);
  };
}

/** Manda un CSV como descarga. */
function descargar(res: express.Response, archivo: string, csv: string): void {
  res.type("text/csv; charset=utf-8").attachment(archivo).send(csv);
}

const esEstadoEditable = (v: unknown): v is EstadoEditable => ESTADOS_EDITABLES.includes(v as EstadoEditable);

function cancionDesde(v: unknown): CancionPresentada | null {
  if (!v || typeof v !== "object") return null;
  const c = v as Cuerpo;
  const breve: CancionBreve = { titulo: texto(c.titulo, 200), artista: texto(c.artista, 200) };
  return { ...breve, pedidaPor: texto(c.pedidaPor, 80) || undefined, dedicatoria: texto(c.dedicatoria, 200) || undefined };
}

// Convierte lo que manda el panel en una petición de guion válida.
function peticionGuionDesde(c: Cuerpo): PeticionGuion {
  return {
    tipo: esTipo(c.tipo) ? c.tipo : "transicion",
    anterior: cancionDesde(c.anterior),
    siguiente: cancionDesde(c.siguiente),
    mensajeIds: Array.isArray(c.mensajeIds) ? c.mensajeIds.filter((x): x is string => typeof x === "string") : [],
    notas: Array.isArray(c.notas) ? c.notas.slice(0, 5).map(String) : [],
  };
}

export function crearPanel(cabina: Cabina): Express {
  const { musica, jingles, emision, eventos, buzon } = cabina;
  const app = express();
  app.use(protegerPanel(config.puertoPanel));
  app.use(express.json({ limit: "100kb" }));
  app.use(express.static(config.archivos.publico));
  app.use("/musica", servirCarpeta(musica));
  app.use("/jingles", servirCarpeta(jingles));
  app.use("/anuncios", servirCarpeta(cabina.anuncios));
  app.use("/locuciones", servirCarpeta(cabina.carpetaLocuciones));

  const cuerpo = (req: express.Request): Cuerpo => (req.body && typeof req.body === "object" ? req.body : {});

  // ---------------------------------------------------------------- Estado y fonoteca

  app.get("/api/estado", (_req, res) => {
    res.json(cabina.estado());
  });
  app.get("/api/canciones", (_req, res) => {
    res.json(musica.todas());
  });
  app.get("/api/jingles", (_req, res) => {
    res.json(jingles.todas());
  });
  app.post("/api/reescanear", async (_req, res) => {
    await cabina.reescanear();
    res.json({ canciones: musica.total, jingles: jingles.total });
  });
  app.post("/api/config", (req, res) => {
    const { moderacion } = cuerpo(req);
    if (moderacion === "auto" || moderacion === "manual") cabina.cambiarModeracion(moderacion);
    res.json({ moderacion: cabina.moderacion });
  });
  // Carpetas de música, cortinillas y anuncios (se eligen desde la pestaña Ajustes de la cabina).
  // Apartado Configuración. Las claves nunca se mandan al navegador (ver configuracion.ts).
  app.get("/api/configuracion", (_req, res) => {
    res.json(cabina.configuracion.vista());
  });
  app.post("/api/configuracion", async (req, res) => {
    const { seccion, valores } = cuerpo(req);
    const r = await cabina.configuracion.guardar(seccion, valores);
    // Si cambió la ciudad, el clima se vuelve a consultar (llega al panel por SSE).
    if (r.ok && seccion === "estacion") void cabina.clima.actualizar();
    res.json(r);
  });
  // Volumen parejo: el panel mide cada archivo y aquí se guarda cuánto bajarlo.
  app.get("/api/niveles", (_req, res) => {
    res.json(cabina.niveles());
  });
  app.post("/api/niveles", (req, res) => {
    const { url, db } = cuerpo(req);
    res.sendStatus(cabina.guardarNivel(url, db) ? 204 : 400);
  });
  app.get("/api/clima", (_req, res) => {
    res.json(cabina.clima.actual);
  });
  app.post("/api/configuracion/restablecer", (req, res) => {
    const { seccion } = cuerpo(req);
    const r = cabina.configuracion.restablecer(seccion);
    if (r.ok && seccion === "estacion") void cabina.clima.actualizar();
    res.json(r);
  });
  app.post("/api/configuracion/probar", async (req, res) => {
    res.json(await cabina.probar(cuerpo(req).que));
  });
  app.get("/api/carpetas", (_req, res) => {
    res.json(cabina.carpetas());
  });
  app.post("/api/carpetas", async (req, res) => {
    const { tipo, ruta } = cuerpo(req);
    res.json(await cabina.cambiarCarpeta(tipo, ruta));
  });
  // ?ruta=… (sin ruta: las unidades). Solo nombres de carpetas, para el explorador del panel.
  app.get("/api/explorar", async (req, res) => {
    const r = await explorar(typeof req.query.ruta === "string" ? req.query.ruta : undefined);
    res.status("error" in r ? 400 : 200).json(r);
  });
  app.get("/api/programacion", (_req, res) => {
    res.json(cabina.programacion());
  });
  // Apartado Programación del panel: abrir, revisar mientras se edita y guardar en programacion.json.
  // Revisar y guardar responden 200 aunque haya errores: el panel los muestra (`ok: false`).
  app.get("/api/programacion/editor", (_req, res) => {
    res.json(cabina.editorProgramacion());
  });
  app.post("/api/programacion/revisar", (req, res) => {
    res.json(cabina.revisarProgramacion(cuerpo(req)));
  });
  app.post("/api/programacion/guardar", async (req, res) => {
    try {
      res.json(await cabina.guardarProgramacion(cuerpo(req)));
    } catch (err) {
      console.error("[programacion] No se pudo guardar:", (err as Error).message);
      res.status(500).json({ error: `No se pudo guardar: ${(err as Error).message}` });
    }
  });
  app.get("/api/eventos", (req, res) => {
    eventos.conectar(req, res);
  });

  // ---------------------------------------------------------------- Bitácora de emisión

  // ?fecha=AAAA-MM-DD (sin fecha: hoy, en la zona de la estación).
  app.get("/api/bitacora", async (req, res) => {
    res.json(await cabina.bitacoraDe(req.query.fecha));
  });
  app.get("/api/bitacora.csv", async (req, res) => {
    const { fecha, entradas } = await cabina.bitacoraDe(req.query.fecha);
    const csv = aCsv(
      ["Fecha", "Hora", "Tipo", "Título", "Artista o cliente", "Programa", "Origen", "Pedida por", "Archivo", "Lo que dijo el locutor"],
      entradas.map((e) => [fecha, e.hora, NOMBRE_TIPO[e.tipo], e.titulo, e.artista, e.programa ?? "", e.fuente ? NOMBRE_FUENTE[e.fuente] : "", e.pedidaPor ?? "", e.archivo ?? "", e.texto ?? ""]),
    );
    descargar(res, `bitacora-${fecha}.csv`, csv);
  });

  // ---------------------------------------------------------------- Eventos programados

  app.get("/api/agenda", (_req, res) => {
    res.json(cabina.estadoAgenda());
  });
  // Crea (sin id) o reemplaza un evento. Con errores responde 200 y ok: false para que el panel los muestre.
  app.post("/api/agenda/evento", (req, res) => {
    res.json(cabina.guardarEvento(cuerpo(req)));
  });
  app.post("/api/agenda/evento/borrar", (req, res) => {
    res.json(cabina.borrarEvento(cuerpo(req).id));
  });
  app.post("/api/agenda/evento/probar", (req, res) => {
    res.json(cabina.probarEvento(cuerpo(req).id));
  });

  // ---------------------------------------------------------------- Pauta comercial

  app.get("/api/pauta", (_req, res) => {
    res.json(cabina.estadoPauta());
  });
  // Crea (sin id) o reemplaza una campaña. Con errores responde 200 y ok: false para que el panel los muestre.
  app.post("/api/pauta/campana", (req, res) => {
    res.json(cabina.guardarCampana(cuerpo(req)));
  });
  app.post("/api/pauta/campana/borrar", (req, res) => {
    res.json(cabina.borrarCampana(cuerpo(req).id));
  });
  app.post("/api/pauta/ajustes", (req, res) => {
    res.json(cabina.ajustarPauta(cuerpo(req)));
  });
  // ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&cliente=… (cliente opcional).
  app.get("/api/pauta/reporte", async (req, res) => {
    const r = await cabina.reportePauta(req.query.desde, req.query.hasta, req.query.cliente);
    res.status("error" in r ? 400 : 200).json(r);
  });
  // Lo mismo en CSV: ?detalle=1 da cada emisión; si no, el resumen por día.
  app.get("/api/pauta/reporte.csv", async (req, res) => {
    const r = await cabina.reportePauta(req.query.desde, req.query.hasta, req.query.cliente);
    if ("error" in r) {
      res.status(400).type("text/plain").send(r.error);
      return;
    }
    const cliente = typeof req.query.cliente === "string" && req.query.cliente ? `-${req.query.cliente.replace(/[^\p{L}\p{N}]+/gu, "_")}` : "";
    if (req.query.detalle === "1") {
      const nombres = new Map(r.filas.map((f) => [f.campanaId, f]));
      descargar(
        res,
        `pauta-detalle${cliente}-${r.desde}-a-${r.hasta}.csv`,
        aCsv(
          ["Fecha", "Hora", "Cliente", "Campaña", "Archivo"],
          r.emisiones.map((e) => [e.fecha, e.hora, nombres.get(e.campanaId!)?.cliente ?? e.artista, nombres.get(e.campanaId!)?.campana ?? e.titulo, e.archivo ?? ""]),
        ),
      );
      return;
    }
    descargar(
      res,
      `pauta-resumen${cliente}-${r.desde}-a-${r.hasta}.csv`,
      aCsv(["Fecha", "Cliente", "Campaña", "Programados", "Emitidos"], r.filas.map((f) => [f.fecha, f.cliente, f.campana, f.programados, f.emitidos])),
    );
  });

  // ---------------------------------------------------------------- Mensajes

  app.get("/api/mensajes", (_req, res) => {
    res.json(buzon.recientes(200));
  });

  // Mensaje capturado a mano por el operador (llamada telefónica, Facebook, prueba...).
  app.post("/api/mensajes", async (req, res) => {
    const c = cuerpo(req);
    const t = texto(c.texto, 2000).trim();
    if (!t) {
      res.status(400).json({ error: "Falta el texto" });
      return;
    }
    res.status(202).json({ ok: true });
    await cabina.recibirMensaje({ nombre: texto(c.nombre, 80), texto: t, origen: "cabina" });
  });

  app.post("/api/mensajes/:id/estado", (req, res) => {
    const { estado } = cuerpo(req);
    if (!esEstadoEditable(estado)) {
      res.status(400).json({ error: "Estado inválido" });
      return;
    }
    const msg = cabina.cambiarEstado(req.params.id, estado);
    if (!msg) {
      res.status(404).json({ error: "No existe" });
      return;
    }
    res.json(msg);
  });

  // Guion suelto (por ejemplo "Leer ya" un mensaje sin presentar canción).
  app.post("/api/guion", async (req, res) => {
    res.json(await cabina.escribirGuion(peticionGuionDesde(cuerpo(req))));
  });

  // Voz natural (Gemini) para un texto escrito en cabina ("Decir ahora", "Probar voz").
  app.post("/api/voz", (req, res) => {
    const t = texto(cuerpo(req).texto, 2000).trim();
    res.json({ audio: t ? (cabina.voz.preparar(t) ?? null) : null });
  });
  // El audio se genera en segundo plano; si aún no está, la petición espera a que termine.
  app.get("/api/voz/:id", async (req, res) => {
    const audio = await cabina.voz.obtener(req.params.id);
    if (!audio) {
      res.status(404).json({ error: "Sin audio" });
      return;
    }
    res.type("audio/wav").set("Cache-Control", "no-store").send(audio);
  });

  // ---------------------------------------------------------------- Emisión (lo que suena y la fila)

  app.get("/api/emision", (_req, res) => {
    res.json(emision.foto());
  });

  app.post("/api/emision/aire", (req, res) => {
    if (cuerpo(req).alAire === true) emision.entrar();
    else emision.salir();
    res.json(emision.foto());
  });

  // El reproductor terminó (o saltó) una canción: devuelve la siguiente y, si toca, lo que dice el locutor.
  app.post("/api/emision/siguiente", async (req, res) => {
    const c = cuerpo(req);
    res.json(await emision.siguiente({ tipo: c.tipo === "apertura" ? "apertura" : "transicion", forzar: c.forzar === true }));
  });

  // Al reproductor le quedan pocos segundos de la canción `uid`: se escribe el guion por adelantado.
  // Hora y temperatura de este momento (el botón 🕐 de la cabina la pone al aire encima de la música).
  app.get("/api/hora", (_req, res) => {
    res.json(cabina.horaYClima());
  });

  app.post("/api/emision/preparar", (req, res) => {
    emision.preparar(Number(cuerpo(req).uid));
    res.sendStatus(204);
  });

  app.post("/api/emision/cola", (req, res) => {
    const { accion, uid, d, id, alFrente } = cuerpo(req);
    let ok = false;
    if (accion === "mover" && (d === 1 || d === -1)) ok = emision.mover(Number(uid), d);
    else if (accion === "quitar") ok = emision.quitar(Number(uid));
    else if (accion === "agregar" && typeof id === "string") ok = emision.agregar(id, { alFrente: alFrente === true });
    if (!ok) {
      res.status(400).json({ error: "Acción inválida" });
      return;
    }
    res.json(emision.foto());
  });

  app.post("/api/emision/ajustes", (req, res) => {
    emision.ajustar({ cadaN: Number(cuerpo(req).cadaN) });
    res.json(emision.foto());
  });

  return app;
}
