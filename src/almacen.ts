// Guarda y lee un archivo JSON. Las escrituras se hacen en orden para no corromper el archivo.
import fs from "node:fs/promises";
import path from "node:path";

export class ArchivoJson<T> {
  readonly ruta: string;
  #escrituras: Promise<void> = Promise.resolve();

  constructor(ruta: string) {
    this.ruta = ruta;
  }

  /** Devuelve el contenido, o null si el archivo no existe o está dañado. */
  async leer(): Promise<T | null> {
    try {
      return JSON.parse(await fs.readFile(this.ruta, "utf8")) as T;
    } catch {
      return null;
    }
  }

  guardar(datos: T): void {
    const texto = JSON.stringify(datos, null, 2);
    this.#escrituras = this.#escrituras
      .then(async () => {
        await fs.mkdir(path.dirname(this.ruta), { recursive: true });
        await fs.writeFile(this.ruta, texto);
      })
      .catch((err: Error) => console.error(`[almacen] No se pudo guardar ${path.basename(this.ruta)}:`, err.message));
  }

  /** Espera a que terminen las escrituras pendientes. */
  listo(): Promise<void> {
    return this.#escrituras;
  }
}
