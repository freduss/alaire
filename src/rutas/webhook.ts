// Webhook de WhatsApp: lo único que se expone a internet con el túnel.
import express, { type Express } from "express";
import type { Cabina } from "../cabina.ts";
import * as whatsapp from "../whatsapp.ts";

export function crearWebhook(cabina: Cabina): Express {
  const app = express();

  // Meta lo llama una vez al registrar el webhook.
  app.get("/webhook", (req, res) => {
    const reto = whatsapp.verificarSuscripcion(req.query);
    if (reto !== null) {
      res.status(200).type("text/plain").send(reto);
      return;
    }
    res.sendStatus(403);
  });

  // La firma se calcula sobre el cuerpo crudo: por eso no se usa express.json aquí.
  app.post("/webhook", express.raw({ type: "*/*", limit: "1mb" }), (req, res) => {
    const crudo = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!whatsapp.firmaValida(crudo, req.get("x-hub-signature-256"))) {
      console.warn("[webhook] Firma inválida: petición ignorada");
      res.sendStatus(401);
      return;
    }
    res.sendStatus(200); // Meta espera 200 rápido; procesamos después
    let payload: unknown;
    try {
      payload = JSON.parse(crudo.toString("utf8"));
    } catch {
      return;
    }
    for (const m of whatsapp.extraerMensajes(payload)) {
      cabina.recibirMensaje(m).catch((err) => console.error("[webhook]", err));
    }
  });

  app.use((_req, res) => {
    res.sendStatus(404);
  });
  return app;
}
