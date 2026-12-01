// Protege el panel de cabina de otras páginas abiertas en el mismo navegador.
//
// El panel solo escucha en 127.0.0.1, pero eso no basta: cualquier página web que el operador abra en
// esa PC puede intentar hablarle a http://localhost:3000.
//  - DNS rebinding: un dominio del atacante que resuelve a 127.0.0.1 podría leer la API (mensajes con
//    números de teléfono). Se evita aceptando solo los nombres de host locales.
//  - Peticiones de otros sitios: un formulario en otra página podría sacar la estación del aire o saltar
//    canciones. Se evita exigiendo JSON (que el navegador no deja mandar a otro sitio sin permiso) y,
//    cuando el navegador manda Origin, que sea el propio panel.
import type { NextFunction, Request, Response } from "express";

const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

export function protegerPanel(puerto: number) {
  const hosts = new Set([`localhost:${puerto}`, `127.0.0.1:${puerto}`, `[::1]:${puerto}`]);
  const origenes = new Set([...hosts].map((h) => `http://${h}`));

  return (req: Request, res: Response, next: NextFunction): void => {
    const host = (req.headers.host ?? "").toLowerCase();
    if (!hosts.has(host)) {
      res.status(403).type("text/plain").send("Host no permitido. Abre el panel en http://localhost:" + puerto);
      return;
    }
    if (!METODOS_SEGUROS.has(req.method)) {
      const origen = req.headers.origin;
      if (origen !== undefined && !origenes.has(origen.toLowerCase())) {
        res.status(403).json({ error: "Origen no permitido" });
        return;
      }
      if (!req.is("application/json")) {
        res.status(415).json({ error: "Se espera JSON" });
        return;
      }
    }
    next();
  };
}
