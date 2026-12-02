// Estado del panel y ajustes guardados en este equipo.
import type { Cancion, EstadoAgenda, EstadoEditable, EstadoServidor, FotoEmision, ItemCola, Mensaje, ResumenProgramacion } from "../src/tipos.ts";

export const VOL_FONDO = 0.18; // volumen de la música mientras habla el locutor
export const PREPARAR_ANTES = 45; // segundos antes del final en que se pide el guion a Claude
export const MAX_ERRORES_SEGUIDOS = 5; // archivos que fallan seguidos antes de salir del aire

// Ajustes de este equipo (voz, volumen…). Cada cuánto habla el locutor se guarda en el servidor.
export interface Ajustes {
  vozSobreIntro: boolean;
  /** Segundos que se enciman dos canciones (crossfade); 0 = sin mezcla. */
  cruce: number;
  /** Bajar las canciones más fuertes para que todo suene parejo. */
  volumenParejo: boolean;
  usarJingle: boolean;
  volumen: number;
  velocidad: number;
  tono: number;
  voz: string;
}

const CLAVE_AJUSTES = "locutor.ajustes";

function leerAjustes(): Ajustes {
  const base: Ajustes = { vozSobreIntro: true, cruce: 5, volumenParejo: true, usarJingle: false, volumen: 1, velocidad: 1, tono: 1, voz: "" };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(CLAVE_AJUSTES) || "{}") };
  } catch {
    return base;
  }
}

export const ajustes = leerAjustes();
export const guardarAjustes = () => localStorage.setItem(CLAVE_AJUSTES, JSON.stringify(ajustes));

export const estado = {
  alAire: false,
  /** La canción cargada en el reproductor. */
  sonando: null as ItemCola | null,
  /** uid de la canción para la que ya se pidió el guion. */
  preparadoPara: null as number | null,
  erroresSeguidos: 0,
  enTransicion: false,
  /** Foto de la emisión que manda el servidor. */
  emision: { alAire: false, programa: null, actual: null, cola: [], historial: [], cadaN: 2 } as FotoEmision,
  canciones: [] as Cancion[],
  jingles: [] as Cancion[],
  mensajes: new Map<string, Mensaje>(),
  filtro: "aprobado" as EstadoEditable,
  servidor: null as EstadoServidor | null,
  /** Zona horaria de la estación (la de la programación), para el reloj y las horas de la lista. */
  zona: "America/Mexico_City",
  /** Programas de hoy, para mostrar cuál sigue. */
  programasHoy: [] as ResumenProgramacion["hoy"],
  /** El próximo evento programado, para la cuenta regresiva de la barra de estado. */
  proximoEvento: null as EstadoAgenda["proximo"],
};
