// Utilidades de DOM y formato.
import type { CancionBreve } from "../src/tipos.ts";

/** Busca un elemento que debe existir en index.html. */
export function $<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Falta el elemento ${selector} en index.html`);
  return el;
}

type Valor = string | number | boolean | null | undefined;
type Props = Record<string, Valor | ((e: Event) => void)>;
type Hijo = Node | string | number | null | undefined | false | Hijo[];

/** Crea un elemento: h("li", { class: "x", onclick: fn }, "texto", otroNodo). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...hijos: Hijo[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = String(v ?? "");
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const hijo of (hijos as unknown[]).flat(Infinity) as Hijo[]) {
    if (hijo == null || hijo === false) continue;
    el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  }
  return el;
}

export function mmss(seg: number): string {
  if (!Number.isFinite(seg)) return "0:00";
  const s = Math.max(0, Math.floor(seg));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function normalizar(t: unknown): string {
  return String(t ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export const al = <T>(arr: readonly T[]): T | undefined => arr[Math.floor(Math.random() * arr.length)];

export const nombreCancion = (c: CancionBreve | null | undefined): string =>
  c ? (c.artista ? `${c.titulo} — ${c.artista}` : c.titulo) : "—";
