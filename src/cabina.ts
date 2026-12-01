// La cabina une todas las piezas: fonoteca, buzón de mensajes, emisión, locutor y WhatsApp.
// Las rutas HTTP solo traducen peticiones a llamadas de esta clase.
import crypto from "node:crypto";
import { ArchivoJson } from "./almacen.ts";
import { Atencion } from "./atencion.ts";
import { Biblioteca } from "./biblioteca.ts";
import { Buzon } from "./buzon.ts";
import { config } from "./config.ts";
import { Emision, type EstadoGuardado } from "./emision.ts";
import { Eventos } from "./eventos.ts";
import { analisisManual, analizarMensaje, generarGuion, guionPlantilla, iaDisponible, nombreIa, SinDecision, type DatosGuion } from "./locutor-ia.ts";
import { Programador } from "./programacion.ts";
import type { Situacion } from "./locutor-ia.ts";
import { VozIa } from "./voz-ia.ts";
import type { EstadoEditable, EstadoServidor, Guion, Mensaje, Moderacion, Origen, PeticionGuion, ResumenProgramacion } from "./tipos.ts";
import * as whatsapp from "./whatsapp.ts";

/** Un mensaje que llega por WhatsApp o que el operador captura a mano. */
export interface EntradaMensaje {
  waId?: string;
  de?: string;
  nombre?: string;
  tipo?: string;
  /** null si no es texto (audio, foto…). */
  texto: string | null;
  recibido?: string;
  origen?: Origen;
}

/** Cada cuánto se revisa si cambió el programa al aire. */
const REVISAR_PROGRAMA_MS = 30_000;

export class Cabina {
  readonly musica = new Biblioteca(config.carpetaMusica, "/musica");
  readonly jingles = new Biblioteca(config.carpetaJingles, "/jingles");
  readonly programador = new Programador(config.archivos.programacion);
  readonly buzon = new Buzon(new ArchivoJson<Mensaje[]>(config.archivos.mensajes));
  // Si se cierra el último panel, ya nada suena.
  readonly eventos = new Eventos(() => this.emision.salir());
  readonly emision = new Emision({
    musica: this.musica,
    programador: this.programador,
    mensajes: () => this.buzon.todos(),
    guion: (p) => this.escribirGuion(p),
    archivo: new ArchivoJson<EstadoGuardado>(config.archivos.emision),
    alCambiar: (foto) => this.eventos.emitir("emision", foto),
    alSonarPeticion: (item) => {
      const msg = item.msgId ? this.buzon.porId(item.msgId) : undefined;
      if (msg) void this.atencion.avisarQueSuena(msg, item);
    },
    minutosRepetirCancion: config.limites.minutosRepetirCancion,
  });
  readonly atencion = new Atencion({
    buzon: this.buzon,
    emision: this.emision,
    programador: this.programador,
    publicar: (msg) => this.#publicar(msg),
  });
  readonly voz = new VozIa();
  /** "auto": lo apto entra solo · "manual": el operador aprueba todo. */
  moderacion: Moderacion = "auto";

  async iniciar(): Promise<void> {
    await this.buzon.cargar();
    await this.#leerMusicaYProgramacion();
    await this.emision.cargar();
    for (const aviso of this.programador.resumen(new Date()).avisos) console.warn(`[programacion] ${aviso}`);
    // Al cambiar de programa, la fila se rehace aunque nadie esté pidiendo canciones.
    setInterval(() => this.emision.revisarPrograma(), REVISAR_PROGRAMA_MS).unref();
  }

  /** Vuelve a leer la carpeta de música y programacion.json (botón del panel). */
  async reescanear(): Promise<void> {
    await this.#leerMusicaYProgramacion();
    this.emision.revisarPrograma({ forzar: true });
  }

  async #leerMusicaYProgramacion(): Promise<void> {
    await Promise.all([this.musica.escanear(), this.jingles.escanear(), this.programador.cargar()]);
    this.programador.indexar(this.musica);
  }

  programacion(): ResumenProgramacion {
    return this.programador.resumen(new Date());
  }

  estado(): EstadoServidor {
    return {
      estacion: config.estacion,
      ia: iaDisponible(),
      iaNombre: nombreIa(),
      vozIa: this.voz.disponible,
      whatsapp: whatsapp.configurado(),
      responder: whatsapp.puedeResponder(),
      carpetaMusica: this.musica.carpeta,
      totalCanciones: this.musica.total,
      totalJingles: this.jingles.total,
      moderacion: this.moderacion,
    };
  }

  cambiarModeracion(moderacion: Moderacion): void {
    this.moderacion = moderacion;
    this.eventos.emitir("config", { moderacion });
  }

  // ---------------------------------------------------------------- Mensajes

  async recibirMensaje(entrada: EntradaMensaje): Promise<void> {
    if (entrada.waId && this.buzon.yaRecibido(entrada.waId)) return;
    const msg: Mensaje = {
      id: crypto.randomUUID(),
      waId: entrada.waId || null,
      de: entrada.de || null,
      nombre: entrada.nombre || "",
      tipo: entrada.tipo || "text",
      texto: entrada.texto ?? "",
      recibido: entrada.recibido || new Date().toISOString(),
      origen: entrada.origen || "whatsapp",
      estado: "analizando",
      analisis: null,
      cancion: null,
    };
    this.buzon.agregar(msg);

    // Demasiados mensajes seguidos del mismo número: ni siquiera pasan por Claude.
    if (this.atencion.excedeMensajes(msg)) {
      const { mensajes, ventanaMensajesMin } = config.limites;
      msg.estado = "rechazado";
      msg.analisis = analisisManual(`Más de ${mensajes} mensajes en ${ventanaMensajesMin} minutos de este número.`, msg.nombre, msg.texto);
      this.#publicar(msg);
      void this.atencion.avisarLimite(msg);
      return;
    }

    if (!msg.texto) {
      msg.estado = "rechazado";
      msg.analisis = analisisManual(`Mensaje de tipo "${msg.tipo}" (no es texto).`, msg.nombre, "");
      this.#publicar(msg);
      void this.atencion.avisarNoTexto(msg);
      return;
    }
    this.eventos.emitir("mensaje", msg);

    try {
      if (iaDisponible()) {
        const a = await analizarMensaje({ texto: msg.texto, nombre: msg.nombre });
        msg.analisis = a;
        if (a.es_peticion) msg.cancion = this.musica.buscar({ titulo: a.peticion_titulo, artista: a.peticion_artista });
        const soloPregunta = a.leer_al_aire === false && !a.es_peticion;
        if (!a.apto) msg.estado = "rechazado";
        // Una pregunta se contesta por WhatsApp y no se lee al aire. Si no se puede contestar, la ve la cabina.
        else if (soloPregunta) msg.estado = whatsapp.puedeResponder() && msg.origen === "whatsapp" ? "leido" : "pendiente";
        else msg.estado = this.moderacion === "auto" ? "aprobado" : "pendiente";
      } else {
        msg.analisis = analisisManual(`Sin clave de ${nombreIa()}: revisión manual.`, msg.nombre, msg.texto);
        msg.estado = "pendiente";
      }
    } catch (err) {
      // Claude declinó, no respondió o falló la red: no se rechaza, lo decide la cabina.
      const motivo = err instanceof SinDecision ? err.message : "No se pudo analizar automáticamente.";
      if (!(err instanceof SinDecision)) console.error("[ia] Error al analizar mensaje:", (err as Error).message);
      msg.analisis = analisisManual(`${motivo} Revísalo a mano.`, msg.nombre, msg.texto);
      msg.estado = "pendiente";
    }
    if (msg.estado === "aprobado" && msg.analisis?.es_peticion) msg.peticion = this.atencion.resolverPeticion(msg);
    this.#publicar(msg);

    const situacion: Situacion | null =
      msg.estado === "aprobado" ? "aprobado" : msg.estado === "pendiente" ? "pendiente" : msg.estado === "leido" ? "pregunta" : null;
    if (situacion) await this.atencion.contestar(msg, situacion);
  }

  cambiarEstado(id: string, estado: EstadoEditable): Mensaje | null {
    const msg = this.buzon.porId(id);
    if (!msg) return null;
    const previo = msg.estado;
    msg.estado = estado;
    // El operador decide: no se le aplica el límite de peticiones por número.
    if (estado === "aprobado" && msg.analisis?.es_peticion) {
      msg.peticion = this.atencion.resolverPeticion(msg, { porOperador: true });
    }
    if (estado === "rechazado" || estado === "pendiente") {
      this.emision.quitarPeticion(msg.id);
      if (msg.peticion?.estado === "en_fila") msg.peticion = null;
    }
    this.#publicar(msg);
    // Leído al aire: se le avisa al oyente, salvo si era su petición (ya le avisó "ya está sonando").
    if (previo === "aprobado" && estado === "leido" && msg.peticion?.estado !== "en_fila") {
      void this.atencion.avisarLeido(msg);
    }
    return msg;
  }

  #publicar(msg: Mensaje): void {
    this.eventos.emitir("mensaje", msg);
    this.buzon.guardar();
  }

  // ---------------------------------------------------------------- Locutor

  /** Escribe un guion y empieza a generar su voz natural. Nunca falla (ver `#escribirTexto`). */
  async escribirGuion(p: PeticionGuion): Promise<Guion> {
    const guion = await this.#escribirTexto(p);
    const audio = this.voz.preparar(guion.texto);
    return audio ? { ...guion, audio } : guion;
  }

  /** Escribe el texto del guion y nunca falla: si la IA no responde a tiempo, usa una plantilla para no dejar aire muerto. */
  async #escribirTexto(p: PeticionGuion): Promise<Guion> {
    const enCurso = this.emision.programa;
    const datos: DatosGuion = {
      tipo: p.tipo,
      hora: new Date().toLocaleTimeString("es-MX", {
        timeZone: this.programador.zonaHoraria,
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      }),
      programa: p.programa !== undefined ? p.programa : enCurso && { nombre: enCurso.nombre, descripcion: enCurso.descripcion },
      inicioPrograma: p.inicioPrograma === true,
      identificarHora: p.identificarHora === true,
      anterior: p.anterior,
      siguiente: p.siguiente,
      mensajes: this.buzon
        .todos()
        .filter((m) => p.mensajeIds.includes(m.id))
        .flatMap((m) => (m.analisis ? [m.analisis] : [])),
      notas: p.notas.slice(0, 5),
    };
    if (!iaDisponible()) return { texto: guionPlantilla(datos), fuente: "plantilla" };
    let reloj: NodeJS.Timeout | undefined;
    try {
      const limite = new Promise<never>((_, rechazar) => {
        reloj = setTimeout(() => rechazar(new Error(`${nombreIa()} tardó demasiado`)), config.limiteGuionMs);
      });
      return { texto: await Promise.race([generarGuion(datos), limite]), fuente: "ia" };
    } catch (err) {
      console.error("[ia] Error al generar guion:", (err as Error).message);
      return { texto: guionPlantilla(datos), fuente: "plantilla" };
    } finally {
      clearTimeout(reloj);
    }
  }
}
