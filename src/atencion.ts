// Atención al oyente por WhatsApp: límites por número, respuestas con contexto y avisos
// ("ya está sonando tu canción", "acabamos de leer tu mensaje").
// Solo contesta si WHATSAPP_RESPONDER=true y hay token; si no, lo demás (límites) sigue funcionando.
import type { Buzon } from "./buzon.ts";
import { config } from "./config.ts";
import type { Emision } from "./emision.ts";
import {
  generarRespuesta,
  iaDisponible,
  respuestaPlantilla,
  type ContextoRespuesta,
  type Situacion,
} from "./locutor-ia.ts";
import type { Programador } from "./programacion.ts";
import type { CancionBreve, ItemCola, Mensaje, ResultadoPeticion } from "./tipos.ts";
import * as whatsapp from "./whatsapp.ts";

/** WhatsApp solo permite mensajes libres dentro de las 24 h desde el último mensaje del oyente. */
const VENTANA_WHATSAPP_MS = 23 * 60 * 60_000;

export interface DependenciasAtencion {
  buzon: Buzon;
  emision: Emision;
  programador: Programador;
  /** Avisa al panel y guarda el mensaje después de cambiarlo. */
  publicar: (msg: Mensaje) => void;
  limites?: {
    mensajes: number;
    ventanaMensajesMin: number;
    minutosEntrePeticiones: number;
  };
  // Se pueden cambiar en pruebas:
  ahora?: () => Date;
  enviar?: (para: string, texto: string) => Promise<void>;
  puedeResponder?: () => boolean;
  iaDisponible?: () => boolean;
}

const cita = (c: CancionBreve) => (c.artista ? `"${c.titulo}" de ${c.artista}` : `"${c.titulo}"`);

export class Atencion {
  readonly #d: Required<Omit<DependenciasAtencion, "limites">> & Pick<DependenciasAtencion, "limites">;
  readonly #limites: NonNullable<DependenciasAtencion["limites"]>;
  /** Último aviso automático por número y tipo, para no mandar el mismo aviso una y otra vez. */
  readonly #ultimoAviso = new Map<string, number>();

  constructor(d: DependenciasAtencion) {
    this.#d = {
      ahora: () => new Date(),
      enviar: whatsapp.enviarTexto,
      puedeResponder: whatsapp.puedeResponder,
      iaDisponible,
      ...d,
    };
    this.#limites = d.limites ?? config.limites;
  }

  // ---------------------------------------------------------------- Límites

  #recientesDe(msg: Mensaje, minutos: number): Mensaje[] {
    const desde = this.#d.ahora().getTime() - minutos * 60_000;
    return this.#d.buzon
      .todos()
      .filter((m) => m.de === msg.de && m.origen === "whatsapp" && Date.parse(m.recibido) >= desde);
  }

  /** ¿Este número ya mandó demasiados mensajes? (El mensaje ya debe estar en el buzón.) Cabina no tiene límite. */
  excedeMensajes(msg: Mensaje): boolean {
    const { mensajes, ventanaMensajesMin } = this.#limites;
    if (msg.origen !== "whatsapp" || !msg.de || !mensajes) return false;
    return this.#recientesDe(msg, ventanaMensajesMin).length > mensajes;
  }

  /**
   * Decide qué pasa con la canción que pidió el oyente y la forma en la fila si se puede.
   * Si la aprueba el operador, no se aplica el límite de peticiones por número.
   */
  resolverPeticion(msg: Mensaje, { porOperador = false } = {}): ResultadoPeticion {
    const { minutosEntrePeticiones } = this.#limites;
    if (msg.cancion && !porOperador && msg.origen === "whatsapp" && minutosEntrePeticiones) {
      const otra = this.#recientesDe(msg, minutosEntrePeticiones).some(
        (m) => m.id !== msg.id && m.peticion?.estado === "en_fila",
      );
      if (otra) return { estado: "limite" };
    }
    return this.#d.emision.encolarPeticion(msg);
  }

  // ---------------------------------------------------------------- Respuestas

  /** Contesta al oyente según lo que pasó con su mensaje. */
  async contestar(msg: Mensaje, situacion: Situacion): Promise<void> {
    if (!this.#puedeEscribirle(msg)) return;
    const contexto = this.#contexto(msg, situacion);
    let texto = respuestaPlantilla(contexto);
    if (this.#d.iaDisponible()) {
      try {
        texto = await generarRespuesta(contexto);
      } catch (err) {
        console.error("[atencion] No se pudo escribir la respuesta con la IA:", (err as Error).message);
      }
    }
    await this.#enviar(msg, texto);
  }

  avisarLimite(msg: Mensaje): Promise<void> {
    const { ventanaMensajesMin } = this.#limites;
    return this.#avisoUnico(msg, "limite", ventanaMensajesMin, "Recibimos varios mensajes tuyos seguidos. Espera unos minutos para escribirnos de nuevo. ¡Gracias por escuchar!");
  }

  avisarNoTexto(msg: Mensaje): Promise<void> {
    return this.#avisoUnico(msg, "no_texto", 60, "Por ahora solo podemos leer mensajes de texto. ¡Escríbenos tu saludo o tu petición!");
  }

  avisarQueSuena(msg: Mensaje, item: ItemCola): Promise<void> {
    const nombre = msg.analisis?.nombre_al_aire || msg.nombre;
    const donde = config.sitioWeb ? ` Escúchala en ${config.sitioWeb}` : "";
    return this.#enviarSiPuede(msg, `¡${nombre ? `${nombre}, y` : "Y"}a está sonando ${cita(item)} en ${config.estacion}! 📻${donde}`);
  }

  avisarLeido(msg: Mensaje): Promise<void> {
    const nombre = msg.analisis?.nombre_al_aire || msg.nombre;
    return this.#enviarSiPuede(msg, `¡${nombre ? `${nombre}, a` : "A"}cabamos de leer tu mensaje al aire en ${config.estacion}! Gracias por escucharnos. 📻`);
  }

  // ---------------------------------------------------------------- Internos

  #puedeEscribirle(msg: Mensaje): boolean {
    if (msg.origen !== "whatsapp" || !msg.de || !this.#d.puedeResponder()) return false;
    return this.#d.ahora().getTime() - Date.parse(msg.recibido) < VENTANA_WHATSAPP_MS;
  }

  async #avisoUnico(msg: Mensaje, tipo: string, minutos: number, texto: string): Promise<void> {
    if (!this.#puedeEscribirle(msg)) return;
    const clave = `${msg.de}:${tipo}`;
    const ahora = this.#d.ahora().getTime();
    const ultimo = this.#ultimoAviso.get(clave);
    if (ultimo !== undefined && ahora - ultimo < minutos * 60_000) return;
    this.#ultimoAviso.set(clave, ahora);
    await this.#enviar(msg, texto);
  }

  async #enviarSiPuede(msg: Mensaje, texto: string): Promise<void> {
    if (this.#puedeEscribirle(msg)) await this.#enviar(msg, texto);
  }

  async #enviar(msg: Mensaje, texto: string): Promise<void> {
    try {
      await this.#d.enviar(msg.de!, texto);
      msg.respuestas = [...(msg.respuestas ?? []), texto];
      this.#d.publicar(msg);
    } catch (err) {
      console.error("[whatsapp] No se pudo responder:", (err as Error).message);
    }
  }

  #contexto(msg: Mensaje, situacion: Situacion): ContextoRespuesta {
    const ahora = this.#d.ahora();
    const { emision, programador } = this.#d;
    const a = msg.analisis;
    const programa = emision.programa;
    let peticion: ContextoRespuesta["peticion"] = null;
    if (a?.es_peticion && msg.peticion) {
      peticion = {
        pedida: [a.peticion_titulo, a.peticion_artista].filter(Boolean).join(" de ") || "una canción",
        encontrada: msg.cancion ? cita(msg.cancion) : null,
        estado: msg.peticion.estado,
        posicion: msg.peticion.posicion,
      };
    }
    return {
      situacion,
      nombre: a?.nombre_al_aire || msg.nombre,
      mensaje: msg.texto,
      hora: ahora.toLocaleTimeString("es-MX", { timeZone: programador.zonaHoraria, hour: "numeric", minute: "2-digit", hour12: true }),
      sonando: emision.alAire && emision.cancionAlAire ? cita(emision.cancionAlAire) : null,
      programa: programa ? `${programa.nombre} (${programa.inicio}–${programa.fin})` : null,
      programacionHoy: programador.resumen(ahora).hoy.map((p) => `${p.inicio}–${p.fin} ${p.nombre}${p.descripcion ? `: ${p.descripcion}` : ""}`),
      peticion,
    };
  }
}
