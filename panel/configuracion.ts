// Apartado Configuración: un formulario por sección (estación, IA, voz, WhatsApp, límites).
// Las claves nunca llegan al navegador: su campo va vacío y solo dice si están puestas y cómo terminan.
// Dejar una clave vacía al guardar conserva la que estaba; "Quitar" la borra (regresa a la del .env).
import type { RespuestaConfiguracion, SeccionConfig, Secreto, VistaConfiguracion } from "../src/tipos.ts";
import { api } from "./api.ts";
import { $ } from "./dom.ts";

let vista: VistaConfiguracion | null = null;
let alGuardar = (): void => {};

const NOMBRE_IA = { claude: "Claude", gemini: "Gemini" } as const;
const formularios = () => [...document.querySelectorAll<HTMLFormElement>("#dlg-config form[data-seccion]")];
const seccionDe = (f: HTMLFormElement) => f.dataset.seccion as SeccionConfig;
const formulario = (s: SeccionConfig) => $<HTMLFormElement>(`#dlg-config form[data-seccion="${s}"]`);

function avisar(f: HTMLFormElement, texto: string, clase: "" | "ok" | "mal" = ""): void {
  const p = f.querySelector<HTMLElement>(".config-estado")!;
  p.textContent = texto;
  p.className = `config-estado ${clase}`;
}

const esSecreto = (v: unknown): v is Secreto => typeof v === "object" && v !== null && "configurada" in v;

const textoSecreto = (s: Secreto) =>
  s.configurada ? `Configurada${s.final ? ` (termina en ${s.final})` : ""}${s.desde === "env" ? " · del .env" : ""} — escribe otra para cambiarla` : "Sin configurar";

/** Pasa los valores de la vista a los formularios. */
function llenar(v: VistaConfiguracion): void {
  vista = v;
  for (const f of formularios()) {
    const s = seccionDe(f);
    const datos = v[s] as Record<string, unknown>;
    for (const campo of f.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("[name]")) {
      const valor = datos[campo.name];
      if (esSecreto(valor)) {
        campo.value = "";
        (campo as HTMLInputElement).placeholder = textoSecreto(valor);
        const quitar = f.querySelector<HTMLButtonElement>(`[data-quitar="${campo.name}"]`);
        // Solo se puede quitar lo que se guardó aquí; lo del .env se cambia en el archivo.
        if (quitar) quitar.hidden = valor.desde !== "panel";
      } else if (campo instanceof HTMLInputElement && campo.type === "checkbox") {
        campo.checked = Boolean(valor);
      } else {
        campo.value = String(valor ?? "");
      }
    }
    const origen = f.querySelector<HTMLElement>(".origen-seccion")!;
    const aqui = v.desdePanel.includes(s);
    origen.textContent = aqui ? "guardada aquí" : "del .env";
    origen.className = `origen-seccion ${aqui ? "aqui" : ""}`;
    f.querySelector<HTMLButtonElement>('[data-accion="restablecer"]')!.hidden = !aqui;
  }
  // Resúmenes de estado.
  const ia = v.ia;
  resumen("ia", ia.disponible ? `En uso: ${NOMBRE_IA[ia.enUso]} ✓` : `En uso: ${NOMBRE_IA[ia.enUso]}, pero falta su clave: el locutor usa frases fijas y los mensajes van a revisión manual.`, ia.disponible);
  resumen("voz", v.voz.disponible ? "La voz natural está activa ✓" : v.voz.encendida ? "Falta la clave de Gemini: se usa la voz del navegador." : "Apagada: se usa la voz del navegador.", v.voz.disponible);
  const w = v.whatsapp;
  resumen("whatsapp", w.configurado ? (w.puedeResponder ? "Recibe mensajes y contesta ✓" : "Recibe mensajes ✓ (no contesta: falta el token, el ID del número o activar las respuestas)") : "Sin configurar: faltan el token de verificación y la clave secreta de la app.", w.configurado);
  $("#cfg-webhook").textContent = w.webhook;
  $("#cfg-lugar").textContent = v.estacion.lugar
    ? `Se usa: ${v.estacion.lugar}.`
    : "El panel muestra temperatura, humedad y viento, y el locutor los dice al dar la hora.";
}

function resumen(s: SeccionConfig, texto: string, ok: boolean): void {
  const p = formulario(s).querySelector<HTMLElement>(".config-resumen");
  if (!p) return;
  p.textContent = texto;
  p.className = `config-resumen ${ok ? "ok" : "mal"}`;
}

/** Lee un formulario. Las claves vacías se mandan vacías (= dejar la que está); `quitar` manda null para borrar una. */
function leer(f: HTMLFormElement, quitar?: string): Record<string, unknown> {
  const valores: Record<string, unknown> = {};
  const datos = vista?.[seccionDe(f)] as Record<string, unknown> | undefined;
  for (const campo of f.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("[name]")) {
    if (campo.name === quitar) valores[campo.name] = null;
    else if (campo instanceof HTMLInputElement && campo.type === "checkbox") valores[campo.name] = campo.checked;
    else if (campo instanceof HTMLInputElement && campo.type === "number") valores[campo.name] = campo.valueAsNumber;
    else valores[campo.name] = esSecreto(datos?.[campo.name]) ? campo.value.trim() : campo.value;
  }
  return valores;
}

async function aplicar(f: HTMLFormElement, r: RespuestaConfiguracion, exito: string): Promise<boolean> {
  if (!r.ok) {
    avisar(f, r.errores.join(" · "), "mal");
    return false;
  }
  llenar(r.configuracion);
  avisar(f, exito, "ok");
  alGuardar();
  return true;
}

async function guardar(f: HTMLFormElement, quitar?: string): Promise<boolean> {
  avisar(f, "Guardando…");
  try {
    return await aplicar(f, await api.guardarConfiguracion(seccionDe(f), leer(f, quitar)), quitar ? "Clave quitada ✓" : "Guardado ✓ (ya está en uso)");
  } catch (err) {
    avisar(f, `No se pudo guardar: ${(err as Error).message}`, "mal");
    return false;
  }
}

async function probar(f: HTMLFormElement, que: string): Promise<void> {
  if (!(await guardar(f))) return;
  avisar(f, "Probando…");
  const boton = f.querySelector<HTMLButtonElement>("[data-probar]")!;
  boton.disabled = true;
  try {
    const r = await api.probarConfiguracion(que);
    avisar(f, r.ok ? `✓ ${r.mensaje}` : `✗ ${r.mensaje}`, r.ok ? "ok" : "mal");
  } catch (err) {
    avisar(f, `✗ ${(err as Error).message}`, "mal");
  } finally {
    boton.disabled = false;
  }
}

/** `guardo` se llama después de guardar (para refrescar los indicadores de la barra y las voces). */
export function iniciarConfiguracion(guardo: () => void): void {
  alGuardar = guardo;
  for (const f of formularios()) {
    f.onsubmit = (e) => {
      e.preventDefault();
      void guardar(f);
    };
    f.onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[type=button]");
      if (!b) return;
      if (b.dataset.probar) void probar(f, b.dataset.probar);
      else if (b.dataset.quitar && confirm("¿Quitar esta clave? Si el .env tiene una, se usará esa.")) void guardar(f, b.dataset.quitar);
      else if (b.dataset.accion === "restablecer" && confirm("¿Olvidar lo guardado en esta sección y usar lo del archivo .env?")) {
        avisar(f, "Restableciendo…");
        api.restablecerConfiguracion(seccionDe(f))
          .then((r) => aplicar(f, r, "Se usa lo del .env ✓"))
          .catch((err: Error) => avisar(f, err.message, "mal"));
      }
    };
  }
}

/** Abre la ventana de configuración con los valores actuales. */
export async function abrirConfiguracion(): Promise<void> {
  const dlg = $<HTMLDialogElement>("#dlg-config");
  for (const f of formularios()) avisar(f, "");
  if (!dlg.open) dlg.showModal();
  llenar(await api.configuracion());
}
