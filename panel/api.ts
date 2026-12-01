// Cliente tipado de la API del servidor (src/rutas/panel.ts).
import type {
  AccionCola,
  CadaN,
  Cancion,
  ConfigCabina,
  EstadoEditable,
  EstadoServidor,
  FotoEmision,
  Guion,
  Mensaje,
  Moderacion,
  PeticionGuion,
  RespuestaSiguiente,
  ResumenProgramacion,
} from "../src/tipos.ts";

async function pedir<T>(ruta: string, cuerpo?: unknown): Promise<T> {
  const res = await fetch(
    ruta,
    cuerpo === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) },
  );
  if (!res.ok) throw new Error(`${ruta}: ${res.status}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  estado: () => pedir<EstadoServidor>("/api/estado"),
  canciones: () => pedir<Cancion[]>("/api/canciones"),
  jingles: () => pedir<Cancion[]>("/api/jingles"),
  reescanear: () => pedir<{ canciones: number; jingles: number }>("/api/reescanear", {}),
  moderacion: (moderacion: Moderacion) => pedir<ConfigCabina>("/api/config", { moderacion }),
  programacion: () => pedir<ResumenProgramacion>("/api/programacion"),

  mensajes: () => pedir<Mensaje[]>("/api/mensajes"),
  capturar: (nombre: string, texto: string) => pedir<{ ok: true }>("/api/mensajes", { nombre, texto }),
  cambiarEstado: (id: string, estado: EstadoEditable) =>
    pedir<Mensaje>(`/api/mensajes/${encodeURIComponent(id)}/estado`, { estado }),
  guion: (p: Partial<PeticionGuion>) => pedir<Guion>("/api/guion", p),
  voz: (texto: string) => pedir<{ audio: string | null }>("/api/voz", { texto }),

  emision: () => pedir<FotoEmision>("/api/emision"),
  aire: (alAire: boolean) => pedir<FotoEmision>("/api/emision/aire", { alAire }),
  siguiente: (tipo: "apertura" | "transicion", forzar: boolean) =>
    pedir<RespuestaSiguiente>("/api/emision/siguiente", { tipo, forzar }),
  preparar: (uid: number) => pedir<void>("/api/emision/preparar", { uid }),
  cola: (accion: AccionCola) => pedir<FotoEmision>("/api/emision/cola", accion),
  ajustes: (cadaN: CadaN) => pedir<FotoEmision>("/api/emision/ajustes", { cadaN }),
};
