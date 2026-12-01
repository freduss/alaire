// Carpetas de música, cortinillas y anuncios elegidas desde el panel.
// Lo elegido en el panel se guarda en data/carpetas.json y manda sobre el .env, que queda como valor por defecto.
// El explorador solo lista nombres de carpetas (no archivos) y solo lo usa el panel, que escucha en 127.0.0.1.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ContenidoCarpeta } from "./tipos.ts";

const MAX_CARPETAS = 1000;

/** ¿Existe y es una carpeta? */
export async function esCarpeta(ruta: string): Promise<boolean> {
  try {
    return (await fs.stat(ruta)).isDirectory();
  } catch {
    return false;
  }
}

/** Unidades de Windows que existen (C:\, D:\…); en otros sistemas, la raíz. */
async function unidades(): Promise<string[]> {
  if (process.platform !== "win32") return ["/"];
  const letras = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((l) => `${l}:\\`);
  const existen = await Promise.all(letras.map(esCarpeta));
  return letras.filter((_, i) => existen[i]);
}

/** Subcarpetas de `ruta` (sin las ocultas ni las del sistema). Sin ruta: las unidades. */
export async function explorar(ruta?: string): Promise<ContenidoCarpeta | { error: string }> {
  const base = { unidades: await unidades(), inicio: os.homedir() };
  if (!ruta) return { ...base, ruta: null, padre: null, carpetas: [] };
  const completa = path.resolve(ruta);
  let entradas;
  try {
    entradas = await fs.readdir(completa, { withFileTypes: true });
  } catch (err) {
    const codigo = (err as NodeJS.ErrnoException).code;
    return { error: codigo === "ENOENT" ? "Esa carpeta no existe." : codigo === "EPERM" || codigo === "EACCES" ? "No hay permiso para abrir esa carpeta." : "No se pudo abrir esa carpeta." };
  }
  const carpetas = entradas
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("$"))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }))
    .slice(0, MAX_CARPETAS);
  const padre = path.dirname(completa);
  return { ...base, ruta: completa, padre: padre === completa ? null : padre, carpetas };
}
