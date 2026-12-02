// Duración de cada archivo de la fila, para calcular a qué hora sale cada cosa.
// El servidor no lee los archivos de audio: el navegador pide solo sus metadatos (no los descarga completos).

/** url → segundos (NaN si no se pudo leer). */
const cache = new Map<string, number>();
const pendientes = new Set<string>();

export const duracion = (url: string): number | undefined => {
  const d = cache.get(url);
  return d !== undefined && Number.isFinite(d) ? d : undefined;
};

/** Anota la duración de algo que ya se está reproduciendo. */
export function guardarDuracion(url: string, segundos: number): void {
  if (Number.isFinite(segundos) && segundos > 0) cache.set(url, segundos);
}

/** Pide la duración de lo que falte; `listo` se llama cada vez que llega una. */
export function pedirDuraciones(urls: readonly string[], listo: () => void): void {
  for (const url of urls) {
    // Sin archivo (la hora y temperatura en la fila se arma hasta que sale al aire).
    if (!url || cache.has(url) || pendientes.has(url)) continue;
    pendientes.add(url);
    const a = new Audio();
    a.preload = "metadata";
    const terminar = (segundos: number) => {
      pendientes.delete(url);
      cache.set(url, segundos);
      a.removeAttribute("src");
      a.load(); // suelta el archivo
      listo();
    };
    a.onloadedmetadata = () => terminar(a.duration);
    a.onerror = () => terminar(Number.NaN);
    a.src = url;
  }
}
