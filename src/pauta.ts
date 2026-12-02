// Pauta comercial: campañas de anunciantes y tandas.
//
// Cada campaña dice qué spots van, entre qué fechas, qué días, en qué franja y cuántas veces al día. Las tandas
// salen en minutos fijos de cada hora (por ejemplo :15 y :45), entre una canción y otra. En cada tanda entran
// las campañas que van atrasadas respecto a un reparto parejo de sus impactos a lo largo de su franja, primero
// las más atrasadas. Lo que cuenta como emitido es lo que de verdad empezó a sonar (lo anota la bitácora).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { z } from "zod";
import type { ArchivoJson } from "./almacen.ts";
import type { Biblioteca } from "./biblioteca.ts";
import { diasEntre, esFecha } from "./bitacora.ts";
import type { Momento } from "./programacion.ts";
import {
  DIAS,
  type AjustesPauta,
  type Campana,
  type EntradaBitacora,
  type FilaReportePauta,
  type ItemCola,
} from "./tipos.ts";

// ---------------------------------------------------------------- Formato

const Hora = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'usa el formato "HH:MM" de 24 horas');
const Fecha = z.string().refine(esFecha, "usa una fecha válida (AAAA-MM-DD)");
const aMinutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

const EsquemaCampana = z
  .object({
    id: z.string().max(40).default(""),
    cliente: z.string().trim().min(1, "falta el cliente").max(80, "máximo 80 letras"),
    nombre: z.string().trim().min(1, "falta el nombre de la campaña").max(80, "máximo 80 letras"),
    anuncios: z.array(z.string().min(1)).min(1, "elige al menos un anuncio").max(50),
    desde: Fecha,
    hasta: Fecha,
    dias: z.array(z.enum(DIAS)).min(1, "elige al menos un día"),
    inicio: Hora,
    fin: Hora,
    impactosPorDia: z.number("debe ser un número").int("debe ser un número entero").min(1, "al menos 1").max(100, "máximo 100"),
    activa: z.boolean().default(true),
  })
  .refine((c) => c.desde <= c.hasta, { message: "la fecha de inicio va antes que la de fin", path: ["hasta"] })
  .refine((c) => aMinutos(c.inicio) < aMinutos(c.fin), { message: "la franja debe terminar después de empezar (no cruza la medianoche)", path: ["fin"] }) satisfies z.ZodType<Campana>;

const EsquemaAjustes = z.object({
  minutosTanda: z
    .array(z.number().int().min(0, "minutos de 0 a 59").max(59, "minutos de 0 a 59"))
    .max(12, "máximo 12 tandas por hora")
    .transform((m) => [...new Set(m)].sort((a, b) => a - b)),
  maxPorTanda: z.number("debe ser un número").int("debe ser un número entero").min(1, "al menos 1").max(10, "máximo 10"),
}) satisfies z.ZodType<AjustesPauta>;

const EsquemaPauta = z.object({
  ajustes: EsquemaAjustes.default({ minutosTanda: [15, 45], maxPorTanda: 4 }),
  campanas: z.array(EsquemaCampana).default([]),
});

export type PautaGuardada = z.infer<typeof EsquemaPauta>;

const CAMPOS: Record<string, string> = {
  cliente: "cliente",
  nombre: "nombre",
  anuncios: "anuncios",
  desde: "desde",
  hasta: "hasta",
  dias: "días",
  inicio: "inicio de la franja",
  fin: "fin de la franja",
  impactosPorDia: "impactos por día",
  minutosTanda: "minutos de tanda",
  maxPorTanda: "anuncios por tanda",
};
const problemas = (e: z.ZodError) =>
  e.issues.map((i) => {
    const campo = i.path.find((p) => typeof p === "string" && p in CAMPOS);
    return campo ? `${CAMPOS[campo as string]}: ${i.message}` : i.message;
  });

// ---------------------------------------------------------------- Reparto de impactos

/** ¿La campaña está en su franja a esta hora? */
const enFranja = (c: Campana, minutos: number) => aMinutos(c.inicio) <= minutos && minutos < aMinutos(c.fin);

/** ¿La campaña puede sonar este día? */
const vigente = (c: Campana, fecha: string, m: Pick<Momento, "dia">) =>
  c.activa && c.desde <= fecha && fecha <= c.hasta && c.dias.includes(DIAS[m.dia]!);

/**
 * Cuántos impactos ya debería llevar la campaña a esta hora si se reparten parejo en su franja.
 * Los impactos se colocan a la mitad de cada tramo: con 4 impactos de 08:00 a 16:00, a las 09:00, 11:00, 13:00 y 15:00.
 */
function esperados(c: Campana, minutos: number): number {
  const inicio = aMinutos(c.inicio);
  const fin = aMinutos(c.fin);
  if (minutos < inicio) return 0;
  if (minutos >= fin) return c.impactosPorDia;
  const tramo = (fin - inicio) / c.impactosPorDia;
  return Math.min(c.impactosPorDia, Math.floor((minutos - inicio) / tramo + 0.5));
}

/** Una tanda solo sale si su minuto pasó hace poco (por ejemplo, no al encender la PC media hora después). */
const MAX_RETRASO_TANDA_MIN = 20;

// ---------------------------------------------------------------- Pauta

export class Pauta {
  readonly #archivo: ArchivoJson<PautaGuardada>;
  readonly #anuncios: Biblioteca;
  #datos: PautaGuardada = EsquemaPauta.parse({});
  /** Impactos emitidos por día y campaña: fecha → id → veces. */
  #emitidos = new Map<string, Map<string, number>>();
  /** Última tanda que ya salió ("AAAA-MM-DD HH:MM"), para no repetirla. */
  #ultimaTanda: string | null = null;

  constructor(archivo: ArchivoJson<PautaGuardada>, anuncios: Biblioteca) {
    this.#archivo = archivo;
    this.#anuncios = anuncios;
  }

  get ajustes(): AjustesPauta {
    return this.#datos.ajustes;
  }
  get campanas(): Campana[] {
    return this.#datos.campanas;
  }

  async cargar(): Promise<void> {
    const crudo = await this.#archivo.leer();
    if (crudo === null) return;
    const r = EsquemaPauta.safeParse(crudo);
    if (r.success) {
      this.#datos = r.data;
      return;
    }
    // No se sobrescribe a ciegas: se respalda el archivo dañado antes de seguir sin pauta.
    const respaldo = this.#archivo.ruta.replace(/\.json$/i, `.danado-${Date.now()}.json`);
    await fs.copyFile(this.#archivo.ruta, respaldo).catch(() => {});
    console.error(`[pauta] ${this.#archivo.ruta} tiene errores (${problemas(r.error).join("; ")}). Se respaldó en ${respaldo} y se empieza sin campañas.`);
  }

  /** Lleva la cuenta de lo emitido a partir de la bitácora (al arrancar). */
  contar(fecha: string, entradas: readonly EntradaBitacora[]): void {
    const cuenta = new Map<string, number>();
    for (const e of entradas) if (e.tipo === "anuncio" && e.campanaId) cuenta.set(e.campanaId, (cuenta.get(e.campanaId) ?? 0) + 1);
    this.#emitidos.set(fecha, cuenta);
  }

  /** Un anuncio acaba de empezar a sonar. */
  sumar(fecha: string, campanaId: string): void {
    // Solo se guarda el día en curso.
    for (const f of this.#emitidos.keys()) if (f !== fecha) this.#emitidos.delete(f);
    const cuenta = this.#emitidos.get(fecha) ?? new Map<string, number>();
    cuenta.set(campanaId, (cuenta.get(campanaId) ?? 0) + 1);
    this.#emitidos.set(fecha, cuenta);
  }

  emitidos(fecha: string): Record<string, number> {
    return Object.fromEntries(this.#emitidos.get(fecha) ?? []);
  }

  /** Anuncios de campañas que ya no existen en la carpeta de anuncios. */
  avisos(): string[] {
    const avisos: string[] = [];
    if (!this.#anuncios.carpeta && this.campanas.length) avisos.push("Falta la carpeta de anuncios: las campañas no pueden sonar.");
    for (const c of this.campanas) {
      const faltan = c.anuncios.filter((a) => !this.#anuncios.porId(a));
      if (faltan.length && this.#anuncios.carpeta) avisos.push(`"${c.nombre}" (${c.cliente}): no se encuentra ${faltan.map((f) => `"${f}"`).join(", ")}.`);
    }
    return avisos;
  }

  // ---------------------------------------------------------------- Edición

  /** Crea (sin id) o reemplaza una campaña. */
  guardarCampana(datos: unknown): { ok: true; campana: Campana } | { ok: false; errores: string[] } {
    const r = EsquemaCampana.safeParse(datos);
    if (!r.success) return { ok: false, errores: problemas(r.error) };
    const c = r.data;
    const i = c.id ? this.campanas.findIndex((x) => x.id === c.id) : -1;
    if (c.id && i === -1) return { ok: false, errores: ["La campaña ya no existe (¿la borraron desde otro panel?)."] };
    if (i === -1) {
      c.id = crypto.randomUUID().slice(0, 8);
      this.campanas.push(c);
    } else {
      this.campanas[i] = c;
    }
    this.#archivo.guardar(this.#datos);
    return { ok: true, campana: c };
  }

  borrarCampana(id: string): boolean {
    const i = this.campanas.findIndex((c) => c.id === id);
    if (i === -1) return false;
    this.campanas.splice(i, 1);
    this.#archivo.guardar(this.#datos);
    return true;
  }

  ajustar(datos: unknown): { ok: true } | { ok: false; errores: string[] } {
    const r = EsquemaAjustes.safeParse(datos);
    if (!r.success) return { ok: false, errores: problemas(r.error) };
    this.#datos.ajustes = r.data;
    this.#archivo.guardar(this.#datos);
    return { ok: true };
  }

  // ---------------------------------------------------------------- Tandas

  /**
   * Si ya toca una tanda que no ha salido, devuelve sus anuncios (sin uid) en el orden en que van.
   * Devuelve [] si no toca tanda o si ninguna campaña va atrasada.
   */
  tanda(m: Momento, fecha: string, minutosDelReloj?: number[]): Array<Omit<ItemCola, "uid">> {
    // El reloj de formato del programa puede tener sus propios minutos de tanda.
    const minutos = minutosDelReloj ?? this.ajustes.minutosTanda;
    if (!minutos.length) return [];
    // El último minuto de tanda de hoy que ya pasó.
    let ultimo = -1;
    for (let h = 0; h < 24; h++) for (const mm of minutos) if (h * 60 + mm <= m.minutos) ultimo = Math.max(ultimo, h * 60 + mm);
    if (ultimo < 0 || m.minutos - ultimo > MAX_RETRASO_TANDA_MIN) return [];
    const clave = `${fecha} ${String(Math.floor(ultimo / 60)).padStart(2, "0")}:${String(ultimo % 60).padStart(2, "0")}`;
    if (clave === this.#ultimaTanda) return [];
    this.#ultimaTanda = clave;

    const emitidos = this.#emitidos.get(fecha) ?? new Map<string, number>();
    const atrasadas = this.campanas
      .filter((c) => vigente(c, fecha, m) && enFranja(c, m.minutos))
      .map((c) => ({ c, emitidos: emitidos.get(c.id) ?? 0, atraso: esperados(c, m.minutos) - (emitidos.get(c.id) ?? 0) }))
      .filter((x) => x.atraso > 0 && x.emitidos < x.c.impactosPorDia)
      // Primero las más atrasadas; entre iguales, al azar para no favorecer siempre a la misma.
      .map((x) => ({ ...x, azar: Math.random() }))
      .sort((a, b) => b.atraso - a.atraso || a.azar - b.azar);

    const tanda: Array<Omit<ItemCola, "uid">> = [];
    for (const { c, emitidos: n } of atrasadas) {
      if (tanda.length >= this.ajustes.maxPorTanda) break;
      // Los spots de la campaña se turnan; si uno ya no existe, se usa el siguiente.
      const archivos = c.anuncios.map((_, k) => c.anuncios[(n + k) % c.anuncios.length]!);
      const spot = archivos.map((a) => this.#anuncios.porId(a)).find(Boolean);
      if (!spot) continue;
      tanda.push({ ...spot, titulo: c.nombre, artista: c.cliente, fuente: "anuncio", campanaId: c.id });
    }
    return tanda;
  }

  // ---------------------------------------------------------------- Reporte

  /**
   * Programados contra emitidos por día y campaña. Los programados salen de cómo está la campaña hoy
   * (si se cambió a media vigencia, los días anteriores se calculan con los datos nuevos).
   */
  reporte(desde: string, hasta: string, bitacora: Map<string, EntradaBitacora[]>, cliente?: string): FilaReportePauta[] {
    const campanas = this.campanas.filter((c) => !cliente || c.cliente === cliente);
    const filas: FilaReportePauta[] = [];
    for (const fecha of diasEntre(desde, hasta)) {
      const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay();
      const entradas = bitacora.get(fecha) ?? [];
      for (const c of campanas) {
        const programados = vigente(c, fecha, { dia }) ? c.impactosPorDia : 0;
        const emitidos = entradas.filter((e) => e.tipo === "anuncio" && e.campanaId === c.id).length;
        if (programados || emitidos) filas.push({ fecha, campanaId: c.id, cliente: c.cliente, campana: c.nombre, programados, emitidos });
      }
    }
    return filas;
  }
}
