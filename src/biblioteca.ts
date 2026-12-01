// Fonoteca: escanea la carpeta de música y busca canciones pedidas por los oyentes.
import fs from "node:fs/promises";
import path from "node:path";
import type { Cancion } from "./tipos.ts";

const EXTENSIONES = new Set([".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".wav", ".flac", ".webm"]);

/** Canción con los textos ya normalizados para buscar rápido. */
interface CancionIndexada extends Cancion {
  busqueda: string;
  tituloNormal: string;
}

export function normalizar(texto: unknown): string {
  return String(texto ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\(.*?\)|\[.*?\]/g, " ") // quita "(En Vivo)", "[Remaster]"
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// "Artista - Título.mp3" -> { artista, titulo }. Si no hay guion, usa la carpeta como artista.
function interpretarNombre(rutaRelativa: string): { artista: string; titulo: string } {
  const base = path
    .basename(rutaRelativa, path.extname(rutaRelativa))
    .replace(/^\d{1,3}[\s._-]+/, "") // quita número de pista "01 - "
    .replace(/_/g, " ")
    .trim();
  const partes = base.split(/\s+-\s+/);
  if (partes.length >= 2) {
    return { artista: partes[0]!.trim(), titulo: partes.slice(1).join(" - ").trim() };
  }
  const carpeta = path.basename(path.dirname(rutaRelativa));
  return { artista: carpeta && carpeta !== "." ? carpeta : "", titulo: base };
}

async function recorrer(dir: string, raiz: string, salida: string[]): Promise<void> {
  let entradas;
  try {
    entradas = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    console.warn(`[fonoteca] No se pudo leer ${dir}: ${(err as Error).message}`);
    return;
  }
  for (const e of entradas) {
    const completo = path.join(dir, e.name);
    if (e.isDirectory()) {
      await recorrer(completo, raiz, salida);
    } else if (EXTENSIONES.has(path.extname(e.name).toLowerCase())) {
      salida.push(path.relative(raiz, completo).split(path.sep).join("/"));
    }
  }
}

const publica = ({ id, artista, titulo, url }: Cancion): Cancion => ({ id, artista, titulo, url });

export class Biblioteca {
  #carpeta: string | null = null;
  readonly prefijoUrl: string;
  #canciones: CancionIndexada[] = [];

  constructor(carpeta: string | null, prefijoUrl: string) {
    this.usar(carpeta);
    this.prefijoUrl = prefijoUrl;
  }

  get carpeta(): string | null {
    return this.#carpeta;
  }

  /** Cambia de carpeta (desde el panel). Hay que llamar a `escanear` después. */
  usar(carpeta: string | null): void {
    this.#carpeta = carpeta ? path.resolve(carpeta) : null;
  }

  get total(): number {
    return this.#canciones.length;
  }

  async escanear(): Promise<void> {
    if (!this.carpeta) {
      this.#canciones = [];
      return;
    }
    const rutas: string[] = [];
    await recorrer(this.carpeta, this.carpeta, rutas);
    rutas.sort((a, b) => a.localeCompare(b, "es"));
    this.#canciones = rutas.map((ruta) => {
      const { artista, titulo } = interpretarNombre(ruta);
      return {
        id: ruta,
        artista,
        titulo,
        url: this.prefijoUrl + "/" + ruta.split("/").map(encodeURIComponent).join("/"),
        busqueda: normalizar(`${artista} ${titulo}`),
        tituloNormal: normalizar(titulo),
      };
    });
  }

  todas(): Cancion[] {
    return this.#canciones.map(publica);
  }

  porId(id: string): Cancion | null {
    const c = this.#canciones.find((x) => x.id === id);
    return c ? publica(c) : null;
  }

  aleatoria(): Cancion | null {
    const c = this.#canciones[Math.floor(Math.random() * this.#canciones.length)];
    return c ? publica(c) : null;
  }

  /** Busca la mejor coincidencia para una petición. */
  buscar({ titulo, artista }: { titulo?: string; artista?: string } = {}): Cancion | null {
    const qTitulo = normalizar(titulo);
    const qArtista = normalizar(artista);
    if (!qTitulo && !qArtista) return null;
    const palabrasTitulo = qTitulo.split(" ").filter((p) => p.length > 1);
    const palabrasArtista = qArtista.split(" ").filter((p) => p.length > 1);

    let mejor: CancionIndexada | null = null;
    let mejorPuntaje = 0;
    for (const c of this.#canciones) {
      let puntaje = 0;
      if (qTitulo) {
        if (c.tituloNormal === qTitulo) puntaje += 10;
        else if (c.tituloNormal.includes(qTitulo) || qTitulo.includes(c.tituloNormal)) puntaje += 6;
        const aciertos = palabrasTitulo.filter((p) => c.tituloNormal.includes(p)).length;
        if (palabrasTitulo.length) puntaje += 4 * (aciertos / palabrasTitulo.length);
      }
      if (qArtista) {
        const aciertos = palabrasArtista.filter((p) => c.busqueda.includes(p)).length;
        if (palabrasArtista.length) puntaje += 3 * (aciertos / palabrasArtista.length);
      }
      if (puntaje > mejorPuntaje) {
        mejorPuntaje = puntaje;
        mejor = c;
      }
    }
    // Umbral: con título exige al menos coincidencia parcial fuerte; solo artista, que coincida el artista.
    const umbral = qTitulo ? 5 : 2.5;
    return mejor && mejorPuntaje >= umbral ? publica(mejor) : null;
  }
}
