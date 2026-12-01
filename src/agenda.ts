// Eventos programados: algo que tiene que salir a una hora fija, gane a lo que esté sonando o no.
// Ejemplos: el Himno Nacional al abrir y cerrar la transmisión, el enlace con La Hora Nacional los domingos
// o la cortina del noticiero. Se guardan en data/agenda.json.
//
// La cabina revisa cada pocos segundos si ya pasó la hora de alguno (hasta unos minutos tarde, por si la PC
// estaba ocupada) y lo dispara una sola vez por día. Solo suenan si la estación está al aire.
import crypto from "node:crypto";
import { z } from "zod";
import type { ArchivoJson } from "./almacen.ts";
import type { Biblioteca } from "./biblioteca.ts";
import { DIAS, TIPOS_EVENTO, type EstadoAgenda, type Evento } from "./tipos.ts";

/** Hasta cuántos minutos tarde se dispara un evento (por ejemplo, si la PC se trabó un momento). */
const TOLERANCIA_MIN = 3;

const EsquemaEvento = z
  .object({
    id: z.string().max(40).default(""),
    nombre: z.string().trim().min(1, "falta el nombre").max(80, "máximo 80 letras"),
    tipo: z.enum(TIPOS_EVENTO),
    dias: z.array(z.enum(DIAS)).min(1, "elige al menos un día"),
    hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'usa el formato "HH:MM" de 24 horas'),
    modo: z.enum(["inmediato", "espera"]),
    activo: z.boolean().default(true),
    biblioteca: z.enum(["jingles", "musica"]).default("jingles"),
    archivo: z.string().max(500).default(""),
    url: z.string().trim().max(500).default(""),
    duracionMin: z.number("debe ser un número").int("debe ser un número entero").min(1, "de 1 a 240 minutos").max(240, "de 1 a 240 minutos").default(60),
    texto: z.string().trim().max(1000).default(""),
  })
  .refine((e) => e.tipo !== "archivo" || e.archivo, { message: "elige el archivo que va a sonar", path: ["archivo"] })
  .refine((e) => e.tipo !== "enlace" || /^https?:\/\/\S+$/i.test(e.url), { message: "pon la dirección de la señal (empieza con http:// o https://)", path: ["url"] })
  .refine((e) => e.tipo !== "locucion" || e.texto, { message: "escribe lo que va a decir el locutor", path: ["texto"] }) satisfies z.ZodType<Evento>;

const EsquemaAgenda = z.object({ eventos: z.array(EsquemaEvento).default([]) });
export type AgendaGuardada = z.infer<typeof EsquemaAgenda>;

const CAMPOS: Record<string, string> = {
  nombre: "nombre", dias: "días", hora: "hora", archivo: "archivo", url: "dirección de la señal", duracionMin: "duración", texto: "texto",
};

const aMinutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export class Agenda {
  readonly #archivo: ArchivoJson<AgendaGuardada>;
  readonly #bibliotecas: Record<Evento["biblioteca"], Biblioteca>;
  #eventos: Evento[] = [];
  /** Lo que ya salió: "AAAA-MM-DD id". Solo se guarda el día en curso. */
  readonly #disparados = new Set<string>();

  constructor(archivo: ArchivoJson<AgendaGuardada>, bibliotecas: Record<Evento["biblioteca"], Biblioteca>) {
    this.#archivo = archivo;
    this.#bibliotecas = bibliotecas;
  }

  get eventos(): Evento[] {
    return this.#eventos;
  }

  async cargar(): Promise<void> {
    const crudo = await this.#archivo.leer();
    if (crudo === null) return;
    const r = EsquemaAgenda.safeParse(crudo);
    if (r.success) this.#eventos = r.data.eventos;
    else console.error(`[agenda] ${this.#archivo.ruta} tiene errores; se empieza sin eventos (el archivo no se toca hasta guardar uno).`);
  }

  /** Crea (sin id) o reemplaza un evento. */
  guardar(datos: unknown): { ok: true; evento: Evento } | { ok: false; errores: string[] } {
    const r = EsquemaEvento.safeParse(datos);
    if (!r.success) {
      return { ok: false, errores: r.error.issues.map((i) => `${CAMPOS[String(i.path[0])] ?? String(i.path[0] ?? "")}: ${i.message}`.replace(/^: /, "")) };
    }
    const e = r.data;
    const i = e.id ? this.#eventos.findIndex((x) => x.id === e.id) : -1;
    if (e.id && i === -1) return { ok: false, errores: ["El evento ya no existe (¿lo borraron desde otro panel?)."] };
    if (i === -1) {
      e.id = crypto.randomUUID().slice(0, 8);
      this.#eventos.push(e);
    } else {
      this.#eventos[i] = e;
    }
    this.#eventos.sort((a, b) => a.hora.localeCompare(b.hora) || a.nombre.localeCompare(b.nombre, "es"));
    this.#archivo.guardar({ eventos: this.#eventos });
    return { ok: true, evento: e };
  }

  borrar(id: string): boolean {
    const i = this.#eventos.findIndex((e) => e.id === id);
    if (i === -1) return false;
    this.#eventos.splice(i, 1);
    this.#archivo.guardar({ eventos: this.#eventos });
    return true;
  }

  porId(id: string): Evento | undefined {
    return this.#eventos.find((e) => e.id === id);
  }

  /** Los eventos activos cuya hora ya llegó hoy (con tolerancia) y que no han salido. Los marca como salidos. */
  vencidos(fecha: string, dia: number, minutos: number): Evento[] {
    for (const clave of this.#disparados) if (!clave.startsWith(fecha)) this.#disparados.delete(clave);
    const hoy = DIAS[dia]!;
    const vencidos = this.#eventos.filter((e) => {
      const desde = minutos - aMinutos(e.hora);
      return e.activo && e.dias.includes(hoy) && desde >= 0 && desde <= TOLERANCIA_MIN && !this.#disparados.has(`${fecha} ${e.id}`);
    });
    for (const e of vencidos) this.#disparados.add(`${fecha} ${e.id}`);
    return vencidos;
  }

  /** El archivo de un evento, o null si ya no existe en su carpeta. */
  archivoDe(e: Evento) {
    return this.#bibliotecas[e.biblioteca].porId(e.archivo);
  }

  avisos(): string[] {
    return this.#eventos
      .filter((e) => e.activo && e.tipo === "archivo" && !this.archivoDe(e))
      .map((e) => `"${e.nombre}": no se encuentra el archivo "${e.archivo}" en ${e.biblioteca === "jingles" ? "cortinillas" : "la fonoteca"}.`);
  }

  /**
   * El próximo evento activo a partir de ahora, con su fecha y hora reales.
   * @param ahora el momento actual en la zona de la estación: día (0 = domingo) y minutos desde la medianoche.
   * @param base el instante de ahora, para convertir "en N minutos" a una fecha.
   */
  proximo(dia: number, minutos: number, base: Date): EstadoAgenda["proximo"] {
    let mejor: { e: Evento; en: number } | null = null;
    for (const e of this.#eventos) {
      if (!e.activo) continue;
      for (let d = 0; d <= 7; d++) {
        if (!e.dias.includes(DIAS[(dia + d) % 7]!)) continue;
        const en = d * 1440 + aMinutos(e.hora) - minutos;
        if (en <= 0) continue;
        if (!mejor || en < mejor.en) mejor = { e, en };
        break;
      }
    }
    if (!mejor) return null;
    // Se redondea al inicio del minuto del evento.
    const cuando = new Date(base.getTime() + mejor.en * 60_000);
    cuando.setSeconds(0, 0);
    return { id: mejor.e.id, nombre: mejor.e.nombre, cuando: cuando.toISOString() };
  }
}
