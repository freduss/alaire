// Integración con WhatsApp Cloud API (Meta): verificación de webhook, firma y envío de respuestas.
import crypto from "node:crypto";
import { config } from "./config.ts";

const cfg = config.whatsapp;

/** Un mensaje entrante tal como lo necesita la cabina. `texto` es null si no es texto (audio, foto…). */
export interface MensajeEntrante {
  waId: string;
  de: string;
  nombre: string;
  tipo: string;
  texto: string | null;
  recibido: string;
}

// Forma mínima del payload del webhook que usamos (https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks).
interface PayloadWebhook {
  entry?: Array<{
    changes?: Array<{
      value?: {
        contacts?: Array<{ wa_id: string; profile?: { name?: string } }>;
        messages?: Array<{
          id: string;
          from: string;
          timestamp?: string;
          type: string;
          text?: { body?: string };
          button?: { text?: string };
          interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
        }>;
      };
    }>;
  }>;
}

export const configurado = (): boolean => Boolean(cfg.appSecret && cfg.verifyToken);

// GET /webhook: Meta manda hub.mode, hub.verify_token y hub.challenge al registrar el webhook.
export function verificarSuscripcion(query: Record<string, unknown>): string | null {
  if (cfg.verifyToken && query["hub.mode"] === "subscribe" && query["hub.verify_token"] === cfg.verifyToken) {
    return String(query["hub.challenge"] ?? "");
  }
  return null;
}

// Valida X-Hub-Signature-256 = "sha256=" + HMAC_SHA256(app_secret, cuerpo crudo).
export function firmaValida(cuerpoCrudo: Buffer, encabezado: string | undefined): boolean {
  if (!cfg.appSecret) return false;
  if (typeof encabezado !== "string" || !encabezado.startsWith("sha256=")) return false;
  const esperado = Buffer.from(crypto.createHmac("sha256", cfg.appSecret).update(cuerpoCrudo).digest("hex"), "hex");
  const recibido = Buffer.from(encabezado.slice("sha256=".length), "hex");
  return esperado.length === recibido.length && crypto.timingSafeEqual(esperado, recibido);
}

// Extrae los mensajes entrantes del payload del webhook.
export function extraerMensajes(payload: unknown): MensajeEntrante[] {
  const salida: MensajeEntrante[] = [];
  for (const entry of (payload as PayloadWebhook)?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value ?? {};
      const contactos = new Map((value.contacts ?? []).map((c) => [c.wa_id, c.profile?.name ?? ""]));
      for (const m of value.messages ?? []) {
        let texto: string | null = null;
        if (m.type === "text") texto = m.text?.body ?? "";
        else if (m.type === "button") texto = m.button?.text ?? "";
        else if (m.type === "interactive")
          texto = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
        salida.push({
          waId: m.id,
          de: m.from,
          nombre: contactos.get(m.from) || "",
          tipo: m.type,
          texto,
          recibido: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : new Date().toISOString(),
        });
      }
    }
  }
  return salida;
}

export function puedeResponder(): boolean {
  return cfg.responder && Boolean(cfg.token && cfg.phoneNumberId);
}

// Envía un texto al oyente (dentro de la ventana de 24 h que abre su mensaje).
export async function enviarTexto(para: string, cuerpo: string): Promise<void> {
  const res = await fetch(`https://graph.facebook.com/${cfg.versionGraph}/${cfg.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "text", text: { body: cuerpo } }),
  });
  if (!res.ok) {
    throw new Error(`WhatsApp respondió ${res.status}: ${await res.text()}`);
  }
}

/** Comprueba el token y el ID del número consultando el número en Meta. Devuelve cómo se ve el número. */
export async function probarConexion(): Promise<string> {
  if (!cfg.token || !cfg.phoneNumberId) throw new Error("Faltan el token de acceso y el ID del número.");
  const res = await fetch(
    `https://graph.facebook.com/${cfg.versionGraph}/${cfg.phoneNumberId}?fields=display_phone_number,verified_name`,
    { headers: { Authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(15_000) },
  );
  const datos = (await res.json().catch(() => ({}))) as { display_phone_number?: string; verified_name?: string; error?: { message?: string } };
  if (!res.ok) throw new Error(datos.error?.message ?? `Meta respondió ${res.status}`);
  return [datos.display_phone_number, datos.verified_name].filter(Boolean).join(" · ") || "Conexión correcta";
}
