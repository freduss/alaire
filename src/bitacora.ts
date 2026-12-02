// Bitácora de emisión: todo lo que sale al aire (canciones, anuncios y lo que dice el locutor), con fecha y hora.
// Sirve para comprobarle a los anunciantes y para los reportes de derechos de autor.
// Un archivo por día en data/bitacora/AAAA-MM-DD.jsonl: una línea JSON por entrada, solo se agregan líneas.
import fs from "node:fs/promises";
import path from "node:path";
import type { EntradaBitacora } from "./tipos.ts";

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
/** Días como máximo en un reporte, para no leer años de bitácora por error. */
export const MAX_DIAS_REPORTE = 93;

/** "AAAA-MM-DD" y "HH:MM:SS" de `fecha` en la zona horaria `zona`. */
export function fechaYHora(fecha: Date, zona: string): { dia: string; hora: string } {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: zona,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(fecha);
  const v = (t: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === t)?.value ?? "";
  return { dia: `${v("year")}-${v("month")}-${v("day")}`, hora: `${v("hour")}:${v("minute")}:${v("second")}` };
}

export const esFecha = (v: unknown): v is string => typeof v === "string" && FECHA.test(v) && !Number.isNaN(Date.parse(v));

/** Los días de `desde` a `hasta` (incluidos), como "AAAA-MM-DD". Vacío si el rango está al revés o es muy largo. */
export function diasEntre(desde: string, hasta: string): string[] {
  const dias: string[] = [];
  const fin = Date.parse(`${hasta}T00:00:00Z`);
  for (let t = Date.parse(`${desde}T00:00:00Z`); t <= fin && dias.length <= MAX_DIAS_REPORTE; t += 86_400_000) {
    dias.push(new Date(t).toISOString().slice(0, 10));
  }
  return dias.length > MAX_DIAS_REPORTE ? [] : dias;
}

export class Bitacora {
  readonly carpeta: string;
  readonly #zona: () => string;
  #escrituras: Promise<void> = Promise.resolve();

  /** @param zona zona horaria de la estación (la de la programación). */
  constructor(carpeta: string, zona: () => string) {
    this.carpeta = carpeta;
    this.#zona = zona;
  }

  hoy(): string {
    return fechaYHora(new Date(), this.#zona()).dia;
  }

  /** Anota algo que acaba de salir al aire. Las escrituras van en orden y un error no detiene la emisión. */
  registrar(entrada: Omit<EntradaBitacora, "en" | "hora">, cuando = new Date()): EntradaBitacora {
    const { dia, hora } = fechaYHora(cuando, this.#zona());
    const completa: EntradaBitacora = { en: cuando.toISOString(), hora, ...entrada };
    const linea = JSON.stringify(completa) + "\n";
    this.#escrituras = this.#escrituras
      .then(async () => {
        await fs.mkdir(this.carpeta, { recursive: true });
        await fs.appendFile(path.join(this.carpeta, `${dia}.jsonl`), linea);
      })
      .catch((err: Error) => console.error("[bitacora] No se pudo anotar:", err.message));
    return completa;
  }

  /** Lo que salió al aire un día. Las líneas dañadas (por ejemplo, si se cortó la luz a media escritura) se saltan. */
  async leer(dia: string): Promise<EntradaBitacora[]> {
    if (!esFecha(dia)) return [];
    await this.#escrituras;
    let texto: string;
    try {
      texto = await fs.readFile(path.join(this.carpeta, `${dia}.jsonl`), "utf8");
    } catch {
      return [];
    }
    const entradas: EntradaBitacora[] = [];
    for (const linea of texto.split("\n")) {
      if (!linea.trim()) continue;
      try {
        entradas.push(JSON.parse(linea) as EntradaBitacora);
      } catch {
        /* línea a medias: se ignora */
      }
    }
    return entradas;
  }
}

// ---------------------------------------------------------------- CSV (para abrir en Excel)

const celda = (v: unknown) => {
  const t = String(v ?? "");
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** CSV con BOM para que Excel lo abra con acentos correctos. */
export function aCsv(encabezados: string[], filas: unknown[][]): string {
  return "﻿" + [encabezados, ...filas].map((f) => f.map(celda).join(",")).join("\r\n") + "\r\n";
}

export const NOMBRE_TIPO: Record<EntradaBitacora["tipo"], string> = { cancion: "Canción", anuncio: "Anuncio", locutor: "Locutor", evento: "Evento", cortinilla: "Cortinilla", hora: "Hora y temperatura" };
