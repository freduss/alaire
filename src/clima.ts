// Clima de la ciudad de la estación (temperatura, humedad, viento), para el panel y para que el locutor
// diga "hora y temperatura". Sale de Open-Meteo (https://open-meteo.com): gratis y sin clave.
// Solo se manda la ciudad (al buscarla) y sus coordenadas; nada de los oyentes.
import { config } from "./config.ts";
import type { ClimaActual } from "./tipos.ts";

const CADA_MS = 10 * 60_000;

/** Busca una ciudad por nombre. null si no aparece. */
export async function buscarCiudad(nombre: string): Promise<{ latitud: number; longitud: number; lugar: string } | null> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(nombre)}&count=1&language=es&format=json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`El buscador de ciudades respondió ${res.status}`);
  const datos = (await res.json()) as { results?: Array<{ name: string; latitude: number; longitude: number; admin1?: string; country?: string }> };
  const r = datos.results?.[0];
  if (!r) return null;
  return { latitud: r.latitude, longitud: r.longitude, lugar: [r.name, r.admin1, r.country].filter(Boolean).join(", ") };
}

/** Códigos del tiempo de la OMM (los que usa Open-Meteo) → descripción e ícono. */
function describir(codigo: number, esDeDia: boolean): { descripcion: string; icono: string } {
  if (codigo === 0) return { descripcion: "despejado", icono: esDeDia ? "☀️" : "🌙" };
  if (codigo <= 2) return { descripcion: "parcialmente nublado", icono: esDeDia ? "⛅" : "☁️" };
  if (codigo === 3) return { descripcion: "nublado", icono: "☁️" };
  if (codigo === 45 || codigo === 48) return { descripcion: "con neblina", icono: "🌫️" };
  if (codigo >= 51 && codigo <= 57) return { descripcion: "con llovizna", icono: "🌦️" };
  if ((codigo >= 61 && codigo <= 67) || (codigo >= 80 && codigo <= 82)) return { descripcion: "con lluvia", icono: "🌧️" };
  if ((codigo >= 71 && codigo <= 77) || codigo === 85 || codigo === 86) return { descripcion: "con nieve", icono: "❄️" };
  if (codigo >= 95) return { descripcion: "con tormenta", icono: "⛈️" };
  return { descripcion: "", icono: "🌡️" };
}

export class Clima {
  #actual: ClimaActual | null = null;
  readonly #alCambiar: (c: ClimaActual | null) => void;
  #pidiendo: Promise<void> | null = null;

  constructor(alCambiar: (c: ClimaActual | null) => void) {
    this.#alCambiar = alCambiar;
  }

  get actual(): ClimaActual | null {
    return this.#actual;
  }

  iniciar(): void {
    void this.actualizar();
    setInterval(() => void this.actualizar(), CADA_MS).unref();
  }

  /** Vuelve a consultar el clima (por ejemplo, al cambiar la ciudad). Un error no detiene nada: se reintenta luego. */
  actualizar(): Promise<void> {
    this.#pidiendo ??= this.#consultar().finally(() => (this.#pidiendo = null));
    return this.#pidiendo;
  }

  async #consultar(): Promise<void> {
    const c = config.clima;
    try {
      if (!c.ciudad) {
        this.#poner(null);
        return;
      }
      // Ciudad puesta en el .env (sin coordenadas): se busca una vez.
      if (c.latitud === null || c.longitud === null) {
        const encontrada = await buscarCiudad(c.ciudad);
        if (!encontrada) {
          console.warn(`[clima] No encontré la ciudad "${c.ciudad}".`);
          this.#poner(null);
          return;
        }
        Object.assign(c, encontrada);
      }
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${c.latitud}&longitude=${c.longitud}` +
        "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day&wind_speed_unit=kmh&timezone=auto";
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`Open-Meteo respondió ${res.status}`);
      const d = (await res.json()) as {
        current?: { temperature_2m: number; relative_humidity_2m: number; wind_speed_10m: number; weather_code: number; is_day: number };
      };
      if (!d.current) throw new Error("Open-Meteo no mandó el clima actual");
      const { descripcion, icono } = describir(d.current.weather_code, d.current.is_day === 1);
      this.#poner({
        temperatura: Math.round(d.current.temperature_2m),
        humedad: Math.round(d.current.relative_humidity_2m),
        viento: Math.round(d.current.wind_speed_10m),
        descripcion,
        icono,
        lugar: c.lugar || c.ciudad,
        actualizado: new Date().toISOString(),
      });
    } catch (err) {
      // Se conserva el último dato; si es muy viejo (más de una hora), se quita.
      console.warn("[clima] No se pudo consultar:", (err as Error).message);
      if (this.#actual && Date.now() - Date.parse(this.#actual.actualizado) > 60 * 60_000) this.#poner(null);
    }
  }

  #poner(c: ClimaActual | null): void {
    this.#actual = c;
    this.#alCambiar(c);
  }

  /** "18 grados, parcialmente nublado" para el locutor; null si no hay dato reciente. */
  paraLocutor(): string | null {
    const c = this.#actual;
    if (!c || Date.now() - Date.parse(c.actualizado) > 45 * 60_000) return null;
    return `${c.temperatura} grados${c.descripcion ? `, ${c.descripcion}` : ""}`;
  }
}
