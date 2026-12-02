// Cliente tipado de la API del servidor (src/rutas/panel.ts).
import type {
  AccionCola,
  CadaN,
  Cancion,
  ClimaActual,
  ConfigCabina,
  ContenidoCarpeta,
  DiaBitacora,
  InfoCarpeta,
  RespuestaCarpeta,
  RespuestaConfiguracion,
  ResultadoPrueba,
  SeccionConfig,
  VistaConfiguracion,
  TipoCarpeta,
  EditorProgramacion,
  EstadoEditable,
  EstadoAgenda,
  EstadoPauta,
  Evento,
  RespuestaAgenda,
  AjustesPauta,
  Campana,
  EstadoServidor,
  FotoEmision,
  Guion,
  Mensaje,
  Moderacion,
  PeticionGuion,
  ProgramacionEditable,
  RespuestaSiguiente,
  RespuestaPauta,
  ReportePauta,
  ResumenProgramacion,
  RevisionProgramacion,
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
  editorProgramacion: () => pedir<EditorProgramacion>("/api/programacion/editor"),
  revisarProgramacion: (datos: ProgramacionEditable) => pedir<RevisionProgramacion>("/api/programacion/revisar", datos),
  guardarProgramacion: (datos: ProgramacionEditable) => pedir<RevisionProgramacion>("/api/programacion/guardar", datos),

  clima: () => pedir<ClimaActual | null>("/api/clima"),
  hora: () => pedir<{ partes: string[]; texto: string }>("/api/hora"),
  niveles: () => pedir<Record<string, number>>("/api/niveles"),
  guardarNivel: (url: string, db: number) => pedir<void>("/api/niveles", { url, db }),
  configuracion: () => pedir<VistaConfiguracion>("/api/configuracion"),
  guardarConfiguracion: (seccion: SeccionConfig, valores: Record<string, unknown>) =>
    pedir<RespuestaConfiguracion>("/api/configuracion", { seccion, valores }),
  restablecerConfiguracion: (seccion: SeccionConfig) => pedir<RespuestaConfiguracion>("/api/configuracion/restablecer", { seccion }),
  probarConfiguracion: (que: string) => pedir<ResultadoPrueba>("/api/configuracion/probar", { que }),
  carpetas: () => pedir<InfoCarpeta[]>("/api/carpetas"),
  cambiarCarpeta: (tipo: TipoCarpeta, ruta: string | null) => pedir<RespuestaCarpeta>("/api/carpetas", { tipo, ruta }),
  /** Responde también con { error } (400) para mostrar por qué no se pudo abrir la carpeta. */
  explorar: async (ruta?: string): Promise<ContenidoCarpeta | { error: string }> =>
    (await fetch(`/api/explorar${ruta ? `?ruta=${encodeURIComponent(ruta)}` : ""}`)).json(),

  agenda: () => pedir<EstadoAgenda>("/api/agenda"),
  guardarEvento: (e: Evento) => pedir<RespuestaAgenda>("/api/agenda/evento", e),
  borrarEvento: (id: string) => pedir<RespuestaAgenda>("/api/agenda/evento/borrar", { id }),
  probarEvento: (id: string) => pedir<ResultadoPrueba>("/api/agenda/evento/probar", { id }),

  bitacora: (fecha?: string) => pedir<DiaBitacora>(`/api/bitacora${fecha ? `?fecha=${encodeURIComponent(fecha)}` : ""}`),
  pauta: () => pedir<EstadoPauta>("/api/pauta"),
  guardarCampana: (c: Campana) => pedir<RespuestaPauta>("/api/pauta/campana", c),
  borrarCampana: (id: string) => pedir<RespuestaPauta>("/api/pauta/campana/borrar", { id }),
  ajustarPauta: (a: AjustesPauta) => pedir<RespuestaPauta>("/api/pauta/ajustes", a),
  reportePauta: (consulta: string) => pedir<ReportePauta>(`/api/pauta/reporte?${consulta}`),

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
