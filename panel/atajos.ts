// Atajos de teclado de la cabina, como en los programas de cabina: cartuchos con los números, la hora, cortar, etc.
// Solo funcionan en la vista Cabina, sin una ventana abierta y cuando no se está escribiendo en un campo.
// Lo que puede sacar algo del aire (pasar a la siguiente, pausar) pide Ctrl para no hacerlo por accidente.
import { $ } from "./dom.ts";
import { estado } from "./estado.ts";
import { cortarEncima, darHora, pausarReanudar, saltar, tocarCartucho } from "./reproductor.ts";

/** ¿Se está escribiendo? (ahí los números y las letras son para el campo, no atajos). */
function escribiendo(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  return el instanceof HTMLInputElement && !["checkbox", "radio", "range", "button", "submit", "reset"].includes(el.type);
}

/** Cartucho (0 = el primero) por la tecla física 1…9 y 0 (Digit1, Numpad1…), para que no dependa de la distribución del teclado. */
function numeroCartucho(code: string): number {
  const m = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (!m) return -1;
  return m[1] === "0" ? 9 : Number(m[1]) - 1;
}

export function iniciarAtajos(enCabina: () => boolean): void {
  const ayuda = $<HTMLDialogElement>("#dlg-atajos");
  $("#btn-atajos").onclick = () => ayuda.showModal();

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.altKey || e.metaKey) return;
    if (document.querySelector("dialog[open]") || escribiendo(e.target)) return;
    if (e.key === "?") {
      e.preventDefault();
      ayuda.showModal();
      return;
    }
    if (!enCabina()) return;
    let hecho = true;
    if (e.ctrlKey) {
      if (e.code === "ArrowRight" && !e.repeat) saltar();
      else if (e.code === "Space" && !e.repeat) pausarReanudar();
      else hecho = false;
    } else if (e.key === "/") {
      $<HTMLInputElement>("#buscar").focus();
    } else if (e.repeat) {
      // Dejar la tecla apretada no repite cartuchos.
      hecho = numeroCartucho(e.code) !== -1 || e.code === "KeyH";
    } else if (numeroCartucho(e.code) !== -1 && !e.shiftKey) {
      const c = estado.jingles[numeroCartucho(e.code)];
      if (c) void tocarCartucho(c);
    } else if (e.code === "KeyH" && !e.shiftKey) {
      void darHora().catch((err) => console.warn(err));
    } else if (e.key === "Escape") {
      hecho = cortarEncima();
    } else {
      hecho = false;
    }
    if (hecho) e.preventDefault();
  });
}
