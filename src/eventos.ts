// Server-Sent Events hacia el panel de cabina.
import type { Request, Response } from "express";
import type { MapaEventos } from "./tipos.ts";

const LATIDO_MS = 25_000;

export class Eventos {
  readonly #clientes = new Set<Response>();
  readonly #alVaciarse: () => void;

  /** @param alVaciarse se llama cuando se desconecta el último panel. */
  constructor(alVaciarse: () => void) {
    this.#alVaciarse = alVaciarse;
  }

  get conectados(): number {
    return this.#clientes.size;
  }

  conectar(req: Request, res: Response): void {
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.flushHeaders();
    this.#escribir(res, "hola", {});
    this.#clientes.add(res);
    const latido = setInterval(() => res.write(": latido\n\n"), LATIDO_MS);
    req.on("close", () => {
      clearInterval(latido);
      this.#clientes.delete(res);
      if (!this.#clientes.size) this.#alVaciarse();
    });
  }

  emitir<K extends keyof MapaEventos>(evento: K, datos: MapaEventos[K]): void {
    for (const res of this.#clientes) this.#escribir(res, evento, datos);
  }

  #escribir<K extends keyof MapaEventos>(res: Response, evento: K, datos: MapaEventos[K]): void {
    res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
  }
}
