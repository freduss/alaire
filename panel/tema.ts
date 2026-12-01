// Tema claro u oscuro (Ajustes → Apariencia). Por defecto sigue al sistema.
// Se guarda en localStorage y se aplica cambiando <meta name="color-scheme">: el CSS lee ese meta.
// El script en línea de index.html aplica lo guardado antes de pintar, para que no parpadee.
import { $ } from "./dom.ts";

const CLAVE = "alaire.tema";
type Tema = "light" | "dark";

const meta = () => document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
const sistemaOscuro = matchMedia("(prefers-color-scheme: dark)");

function guardado(): Tema | null {
  try {
    const v = localStorage.getItem(CLAVE);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

function aplicar(tema: Tema | null): void {
  const m = meta();
  if (m) m.content = tema ?? "light dark";
  const select = $<HTMLSelectElement>("#tema");
  select.value = tema ?? "";
  // La opción "Como el sistema" dice qué tema tiene ahora el sistema.
  select.options[0]!.textContent = `Como el sistema (ahora: ${sistemaOscuro.matches ? "oscuro" : "claro"})`;
}

export function iniciarTema(): void {
  const select = $<HTMLSelectElement>("#tema");
  select.onchange = () => {
    const tema = select.value === "light" || select.value === "dark" ? select.value : null;
    try {
      if (tema) localStorage.setItem(CLAVE, tema);
      else localStorage.removeItem(CLAVE);
    } catch {
      /* sin almacenamiento: se aplica solo en esta pestaña */
    }
    aplicar(tema);
  };
  sistemaOscuro.addEventListener("change", () => aplicar(guardado()));
  // Si se cambia en otra pestaña del panel (por ejemplo, el teléfono no comparte almacenamiento, pero otra ventana sí).
  window.addEventListener("storage", (e) => {
    if (e.key === CLAVE) aplicar(guardado());
  });
  aplicar(guardado());
}
