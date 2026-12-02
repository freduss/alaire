// Hora y temperatura con locuciones pregrabadas, como en los programas de cabina.
// La estación graba un archivo por hora, por minuto, por grado y (si quiere) por humedad, y aquí se arman al momento:
// "HRS07" (son las siete) + "MIN15" (con quince minutos) + "TMP25" (veinticinco grados) + "HUM60" (60 % de humedad).
// Si no hay grabaciones de la hora, se devuelve el texto para que lo diga la voz del locutor.
import path from "node:path";
import type { Cancion, ClimaActual } from "./tipos.ts";

type Clase = "hora" | "minuto" | "temperatura" | "humedad";

/**
 * Nombres que se reconocen (sin importar mayúsculas, con o sin "_", "-" o espacio antes del número):
 * HRS07 / HORA07 / H07 · MIN15 / M15 · TMP25 / TEMP25 / T25 (bajo cero: TMP-3, TMPM3 o TMPN3) · HUM60.
 */
const PATRONES: Array<[Clase, RegExp]> = [
  ["hora", /^(?:HRS|HORA|H)[ _-]?(\d{1,2})$/],
  ["minuto", /^(?:MIN|M)[ _-]?(\d{1,2})$/],
  ["temperatura", /^(?:TMP|TEMP|T)[ _]?(-|M|N)?(\d{1,2})$/],
  ["humedad", /^(?:HUM)[ _-]?(\d{1,3})$/],
];

/** Clase y valor de una locución por su nombre de archivo, o null si no es de hora ni de clima. */
export function interpretarLocucion(archivo: string): { clase: Clase; valor: number } | null {
  const base = path.basename(archivo, path.extname(archivo)).trim().toUpperCase();
  for (const [clase, re] of PATRONES) {
    const m = re.exec(base);
    if (!m) continue;
    if (clase === "temperatura") return { clase, valor: Number(m[2]) * (m[1] ? -1 : 1) };
    return { clase, valor: Number(m[1]) };
  }
  return null;
}

/** Locuciones indexadas por clase y valor; si hay varias versiones de la misma (por ejemplo dos voces), se turnan al azar. */
export class Locuciones {
  #indice = new Map<string, string[]>();

  /** Vuelve a indexar con los archivos de la carpeta de locuciones. */
  indexar(archivos: readonly Cancion[]): void {
    this.#indice.clear();
    for (const a of archivos) {
      const l = interpretarLocucion(a.id);
      if (!l) continue;
      const clave = `${l.clase}:${l.valor}`;
      this.#indice.set(clave, [...(this.#indice.get(clave) ?? []), a.url]);
    }
  }

  #una(clase: Clase, valor: number): string | undefined {
    const opciones = this.#indice.get(`${clase}:${valor}`);
    return opciones?.[Math.floor(Math.random() * opciones.length)];
  }

  /** Cuántas locuciones de cada clase hay (para mostrar en el panel). */
  resumen(): Record<Clase, number> {
    const r: Record<Clase, number> = { hora: 0, minuto: 0, temperatura: 0, humedad: 0 };
    for (const clave of this.#indice.keys()) r[clave.split(":")[0] as Clase]++;
    return r;
  }

  /**
   * Arma la hora y la temperatura. `hora` (0–23) y `minuto` en la zona de la estación.
   * Devuelve las partes (urls en orden) y el texto equivalente, por si hay que decirlo con voz sintetizada.
   */
  armar(hora: number, minuto: number, clima: ClimaActual | null): { partes: string[]; texto: string } {
    // Hay quien graba las 24 horas ("las trece" o "la una de la tarde") y quien solo graba 12.
    const h12 = hora % 12 || 12;
    const archivoHora = this.#una("hora", hora) ?? this.#una("hora", h12) ?? (hora === 0 ? this.#una("hora", 24) : undefined);
    const archivoMinuto = this.#una("minuto", minuto);
    // Si falta el minuto (salvo en punto, que puede no grabarse), no se dice una hora a medias: va con voz.
    const grabada = Boolean(archivoHora) && (Boolean(archivoMinuto) || minuto === 0);
    const partes: string[] = [];
    if (grabada) partes.push(archivoHora!, ...(archivoMinuto ? [archivoMinuto] : []));
    // La temperatura y la humedad solo acompañan a la hora grabada; sin hora grabada, todo va con voz.
    if (grabada && clima) {
      const t = this.#una("temperatura", Math.round(clima.temperatura));
      if (t) partes.push(t);
      const hum = this.#una("humedad", Math.round(clima.humedad));
      if (hum) partes.push(hum);
    }
    const mm = String(minuto).padStart(2, "0");
    let texto = `${h12 === 1 ? "Es la" : "Son las"} ${minuto ? `${h12}:${mm}` : `${h12} en punto`}`;
    if (clima) texto += `, con ${Math.round(clima.temperatura)} grados y ${Math.round(clima.humedad)} por ciento de humedad`;
    return { partes, texto: `${texto}.` };
  }
}
