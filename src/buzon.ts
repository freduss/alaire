// Buzón de mensajes de los oyentes: la lista en memoria y su archivo.
import type { ArchivoJson } from "./almacen.ts";
import type { Mensaje } from "./tipos.ts";

const MAX_MENSAJES = 500;

export class Buzon {
  readonly #archivo: ArchivoJson<Mensaje[]>;
  #lista: Mensaje[] = [];

  constructor(archivo: ArchivoJson<Mensaje[]>) {
    this.#archivo = archivo;
  }

  async cargar(): Promise<void> {
    const guardados = await this.#archivo.leer();
    this.#lista = Array.isArray(guardados) ? guardados : [];
  }

  todos(): readonly Mensaje[] {
    return this.#lista;
  }

  recientes(n: number): Mensaje[] {
    return this.#lista.slice(-n);
  }

  porId(id: string): Mensaje | undefined {
    return this.#lista.find((m) => m.id === id);
  }

  /** Meta reintenta los webhooks: sirve para no recibir dos veces el mismo mensaje. */
  yaRecibido(waId: string): boolean {
    return this.#lista.some((m) => m.waId === waId);
  }

  agregar(msg: Mensaje): void {
    this.#lista.push(msg);
    if (this.#lista.length > MAX_MENSAJES) this.#lista = this.#lista.slice(-MAX_MENSAJES);
  }

  guardar(): void {
    this.#archivo.guardar(this.#lista);
  }
}
