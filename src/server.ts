// AlAire: software de radio con locutor virtual.
// Dos servidores:
//   - Panel de cabina en 127.0.0.1:PUERTO_PANEL (solo esta PC). Aquí suena la música y la voz.
//   - Webhook de WhatsApp en PUERTO_WEBHOOK: lo único que se expone a internet con el túnel.
import { Cabina } from "./cabina.ts";
import { config } from "./config.ts";
import { iaDisponible, nombreIa } from "./locutor-ia.ts";
import { crearPanel } from "./rutas/panel.ts";
import { crearWebhook } from "./rutas/webhook.ts";

const cabina = new Cabina();
await cabina.iniciar();

// Express 5 llama al callback de listen también cuando falla (por ejemplo, puerto ocupado).
function siFalla(err: Error | undefined, puerto: number): void {
  if (!err) return;
  const ocupado = (err as NodeJS.ErrnoException).code === "EADDRINUSE";
  console.error(ocupado ? `\n✖ El puerto ${puerto} ya está en uso: ¿hay otro locutor corriendo?` : `\n✖ No se pudo abrir el puerto ${puerto}: ${err.message}`);
  process.exit(1);
}

crearPanel(cabina).listen(config.puertoPanel, "127.0.0.1", (err?: Error) => {
  siFalla(err, config.puertoPanel);
  const { musica, jingles } = cabina;
  console.log(`\n🎙️  Panel de cabina:  http://localhost:${config.puertoPanel}`);
  console.log(`   Canciones: ${musica.total}${musica.carpeta ? ` (${musica.carpeta})` : " — elige la carpeta en Configuración del panel"}`);
  console.log(`   Jingles:   ${jingles.total}`);
  const loc = cabina.locuciones.resumen();
  console.log(`   Hora:      ${loc.hora ? `${loc.hora} horas, ${loc.minuto} minutos, ${loc.temperatura} temperaturas grabadas` : "sin locuciones grabadas (la dice la voz del locutor)"}`);
  console.log(`   Anuncios:  ${cabina.anuncios.total}${cabina.anuncios.carpeta ? "" : " — elige la carpeta en Configuración del panel para la pauta comercial"}`);
  console.log(`   IA:        ${nombreIa()} ${iaDisponible() ? "activo" : "sin clave (se usan plantillas)"}`);
  const { voz } = config.gemini;
  console.log(`   Voz:       ${cabina.voz.disponible ? `Gemini (${voz.voz}, ${voz.modelo})` : "la del navegador"}`);
});

crearWebhook(cabina).listen(config.puertoWebhook, config.hostWebhook, (err?: Error) => {
  siFalla(err, config.puertoWebhook);
  console.log(`📲 Webhook WhatsApp: http://${config.hostWebhook}:${config.puertoWebhook}/webhook  (expónlo con el túnel)`);
  if (!config.whatsapp.appSecret) console.log("   ⚠ Falta WHATSAPP_APP_SECRET: se rechazarán todos los mensajes entrantes.");
});
