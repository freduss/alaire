// Apartado Configuración del panel: datos de la estación, IA, voz, WhatsApp y límites por oyente.
//
// Lo que se cambia en el panel se guarda en data/configuracion.json y manda sobre el .env, que queda como valor
// por defecto ("Usar el .env" lo regresa). Se aplica al momento, sin reiniciar, escribiendo en `config`.
// Las claves nunca regresan al navegador: solo se dice si están puestas y cómo terminan.
import { z } from "zod";
import type { ArchivoJson } from "./almacen.ts";
import { buscarCiudad } from "./clima.ts";
import { config } from "./config.ts";
import * as whatsapp from "./whatsapp.ts";
import { SECCIONES_CONFIG, type RespuestaConfiguracion, type SeccionConfig, type Secreto, type VistaConfiguracion } from "./tipos.ts";

// ---------------------------------------------------------------- Valores

/** Lo que venía del .env al arrancar, para regresar a ello. */
const base = {
  estacion: {
    nombre: config.estacion,
    lema: config.lema,
    locutor: config.locutor,
    numeroCabina: config.numeroCabina,
    sitioWeb: config.sitioWeb,
    ciudad: config.clima.ciudad,
    // Las coordenadas de la ciudad se guardan al elegirla en el panel; las del .env se buscan al consultar el clima.
    latitud: null as number | null,
    longitud: null as number | null,
    lugar: "",
  },
  ia: {
    proveedor: config.proveedorElegido,
    anthropicKey: config.anthropicKey,
    modeloClaude: config.modeloClaude,
    geminiKey: config.gemini.apiKey,
    modeloGemini: config.gemini.modelo,
  },
  voz: { encendida: config.gemini.voz.encendida, voz: config.gemini.voz.voz, estilo: config.gemini.voz.estilo, modelo: config.gemini.voz.modelo },
  whatsapp: {
    verifyToken: config.whatsapp.verifyToken,
    appSecret: config.whatsapp.appSecret,
    token: config.whatsapp.token,
    phoneNumberId: config.whatsapp.phoneNumberId,
    responder: config.whatsapp.responder,
  },
  limites: {
    mensajes: config.limites.mensajes,
    minutosEntrePeticiones: config.limites.minutosEntrePeticiones,
    minutosRepetirCancion: config.limites.minutosRepetirCancion,
  },
};
type Valores = typeof base;
type Guardado = { [S in SeccionConfig]?: Partial<Valores[S]> };

/** Campos que son claves: no se mandan al panel y un valor vacío significa "dejar la que está". */
const SECRETOS: Partial<Record<SeccionConfig, readonly string[]>> = {
  ia: ["anthropicKey", "geminiKey"],
  whatsapp: ["verifyToken", "appSecret", "token"],
};

// ---------------------------------------------------------------- Validación de lo que manda el panel

/** Una clave: texto nuevo la cambia; vacío o ausente la deja igual; null la quita (regresa a la del .env). */
const Clave = z.string().trim().max(2000).nullable().optional();
const Entero = (min: number, max: number) =>
  z.number("debe ser un número").int("debe ser un número entero").min(min, `de ${min} a ${max}`).max(max, `de ${min} a ${max}`);

const ESQUEMAS = {
  estacion: z.object({
    nombre: z.string().trim().min(1, "falta el nombre de la estación").max(80),
    lema: z.string().trim().max(120),
    locutor: z.string().trim().max(40),
    numeroCabina: z.string().trim().regex(/^[+\d\s-]*$/, "solo números (puede llevar + y espacios)").max(25),
    sitioWeb: z.string().trim().max(200),
    ciudad: z.string().trim().max(100),
    // Las pone el servidor al buscar la ciudad (no vienen del panel).
    latitud: z.number().nullable().optional(),
    longitud: z.number().nullable().optional(),
    lugar: z.string().optional(),
  }),
  ia: z.object({
    proveedor: z.enum(["", "claude", "gemini"]),
    anthropicKey: Clave,
    modeloClaude: z.string().trim().min(1, "falta el modelo de Claude").max(80),
    geminiKey: Clave,
    modeloGemini: z.string().trim().min(1, "falta el modelo de Gemini").max(80),
  }),
  voz: z.object({
    encendida: z.boolean(),
    voz: z.string().trim().min(1, "falta la voz").max(40),
    estilo: z.string().trim().max(300),
    modelo: z.string().trim().min(1, "falta el modelo de voz").max(80),
  }),
  whatsapp: z.object({
    verifyToken: Clave,
    appSecret: Clave,
    token: Clave,
    phoneNumberId: z.string().trim().regex(/^\d*$/, "el ID del número son solo dígitos").max(30),
    responder: z.boolean(),
  }),
  limites: z.object({
    mensajes: Entero(1, 100),
    minutosEntrePeticiones: Entero(0, 1440),
    minutosRepetirCancion: Entero(0, 1440),
  }),
} satisfies Record<SeccionConfig, z.ZodType>;

const CAMPOS: Record<string, string> = {
  nombre: "nombre", lema: "lema", ciudad: "ciudad", locutor: "nombre del locutor", numeroCabina: "WhatsApp de cabina", sitioWeb: "sitio web",
  proveedor: "proveedor", modeloClaude: "modelo de Claude", modeloGemini: "modelo de Gemini", voz: "voz", estilo: "estilo",
  modelo: "modelo", phoneNumberId: "ID del número", mensajes: "mensajes por número", minutosEntrePeticiones: "minutos entre peticiones",
  minutosRepetirCancion: "minutos para repetir canción",
};

const ocultar = (valor: string, desde: Secreto["desde"]): Secreto => ({
  configurada: Boolean(valor),
  final: valor.length >= 10 ? `…${valor.slice(-4)}` : "",
  desde: valor ? desde : null,
});

// ---------------------------------------------------------------- Configuración

export class Configuracion {
  readonly #archivo: ArchivoJson<Guardado>;
  #guardado: Guardado = {};

  constructor(archivo: ArchivoJson<Guardado>) {
    this.#archivo = archivo;
  }

  /** Lee lo guardado y lo aplica. Una sección dañada se ignora (queda la del .env). */
  async cargar(): Promise<void> {
    const crudo = (await this.#archivo.leer()) ?? {};
    for (const s of SECCIONES_CONFIG) {
      const datos = (crudo as Record<string, unknown>)[s];
      if (!datos || typeof datos !== "object") continue;
      const r = ESQUEMAS[s].partial().safeParse(datos);
      if (r.success) (this.#guardado as Record<string, unknown>)[s] = r.data;
      else console.warn(`[configuracion] Se ignora la sección "${s}" de ${this.#archivo.ruta}: tiene errores.`);
    }
    this.#aplicar();
  }

  #valores(): Valores {
    const v = structuredClone(base);
    for (const s of SECCIONES_CONFIG) Object.assign(v[s], this.#guardado[s] ?? {});
    return v;
  }

  /** Escribe los valores en `config` (los objetos anidados se cambian en su lugar: otros módulos los tienen). */
  #aplicar(): void {
    const v = this.#valores();
    config.estacion = v.estacion.nombre;
    config.lema = v.estacion.lema;
    config.locutor = v.estacion.locutor;
    config.numeroCabina = v.estacion.numeroCabina.replace(/[\s-]/g, "");
    config.sitioWeb = v.estacion.sitioWeb;
    Object.assign(config.clima, { ciudad: v.estacion.ciudad, latitud: v.estacion.latitud ?? null, longitud: v.estacion.longitud ?? null, lugar: v.estacion.lugar ?? "" });
    config.proveedorElegido = v.ia.proveedor;
    config.anthropicKey = v.ia.anthropicKey;
    config.modeloClaude = v.ia.modeloClaude;
    config.gemini.apiKey = v.ia.geminiKey;
    config.gemini.modelo = v.ia.modeloGemini;
    Object.assign(config.gemini.voz, { encendida: v.voz.encendida, voz: v.voz.voz, estilo: v.voz.estilo, modelo: v.voz.modelo });
    Object.assign(config.whatsapp, v.whatsapp);
    Object.assign(config.limites, v.limites);
  }

  #desde(seccion: SeccionConfig, campo: string): Secreto["desde"] {
    return (this.#guardado[seccion] as Record<string, unknown> | undefined)?.[campo] ? "panel" : "env";
  }

  vista(): VistaConfiguracion {
    const v = this.#valores();
    return {
      estacion: {
        nombre: v.estacion.nombre,
        lema: v.estacion.lema,
        locutor: v.estacion.locutor,
        numeroCabina: v.estacion.numeroCabina,
        sitioWeb: v.estacion.sitioWeb,
        ciudad: config.clima.ciudad,
        lugar: config.clima.lugar,
      },
      ia: {
        proveedor: v.ia.proveedor,
        enUso: config.proveedorIa,
        disponible: config.proveedorIa === "gemini" ? Boolean(config.gemini.apiKey) : Boolean(config.anthropicKey || process.env.ANTHROPIC_AUTH_TOKEN),
        anthropicKey: ocultar(v.ia.anthropicKey, this.#desde("ia", "anthropicKey")),
        modeloClaude: v.ia.modeloClaude,
        geminiKey: ocultar(v.ia.geminiKey, this.#desde("ia", "geminiKey")),
        modeloGemini: v.ia.modeloGemini,
      },
      voz: { ...v.voz, disponible: config.gemini.voz.activa },
      whatsapp: {
        verifyToken: ocultar(v.whatsapp.verifyToken, this.#desde("whatsapp", "verifyToken")),
        appSecret: ocultar(v.whatsapp.appSecret, this.#desde("whatsapp", "appSecret")),
        token: ocultar(v.whatsapp.token, this.#desde("whatsapp", "token")),
        phoneNumberId: v.whatsapp.phoneNumberId,
        responder: v.whatsapp.responder,
        configurado: whatsapp.configurado(),
        puedeResponder: whatsapp.puedeResponder(),
        webhook: `http://${config.hostWebhook}:${config.puertoWebhook}/webhook`,
      },
      limites: v.limites,
      desdePanel: SECCIONES_CONFIG.filter((s) => this.#guardado[s] && Object.keys(this.#guardado[s]!).length),
    };
  }

  /** Guarda una sección desde el panel y la aplica al momento. Si cambió la ciudad, la busca para el clima. */
  async guardar(seccion: unknown, datos: unknown): Promise<RespuestaConfiguracion> {
    if (!SECCIONES_CONFIG.includes(seccion as SeccionConfig)) return { ok: false, errores: ["Sección desconocida."] };
    const s = seccion as SeccionConfig;
    const r = ESQUEMAS[s].safeParse(datos);
    if (!r.success) {
      return { ok: false, errores: r.error.issues.map((i) => `${CAMPOS[String(i.path[0])] ?? String(i.path[0] ?? "")}: ${i.message}`) };
    }
    const nuevos = { ...(this.#guardado[s] ?? {}) } as Record<string, unknown>;
    // Las coordenadas y el lugar de la ciudad solo los pone el servidor (al buscarla), nunca el panel.
    if (s === "estacion") for (const campo of ["latitud", "longitud", "lugar"]) delete (r.data as Record<string, unknown>)[campo];
    if (s === "estacion") {
      const { ciudad } = r.data as { ciudad: string };
      if (!ciudad) {
        Object.assign(nuevos, { latitud: null, longitud: null, lugar: "" });
      } else if (ciudad !== config.clima.ciudad || config.clima.latitud === null) {
        let encontrada;
        try {
          encontrada = await buscarCiudad(ciudad);
        } catch (err) {
          return { ok: false, errores: [`No se pudo buscar la ciudad: ${(err as Error).message}`] };
        }
        if (!encontrada) return { ok: false, errores: [`No encontré la ciudad "${ciudad}". Prueba con el nombre y el estado, por ejemplo "Zacatlán, Puebla".`] };
        Object.assign(nuevos, encontrada);
      }
    }
    const secretos = SECRETOS[s] ?? [];
    for (const [campo, valor] of Object.entries(r.data as Record<string, unknown>)) {
      if (!secretos.includes(campo)) {
        nuevos[campo] = valor;
      } else if (valor === null) {
        delete nuevos[campo]; // se quita: regresa a la del .env (si hay)
      } else if (typeof valor === "string" && valor) {
        nuevos[campo] = valor;
      } // vacío o ausente: se deja la que estaba
    }
    (this.#guardado as Record<string, unknown>)[s] = nuevos;
    this.#archivo.guardar(this.#guardado);
    this.#aplicar();
    return { ok: true, configuracion: this.vista() };
  }

  /** Olvida lo guardado de una sección: regresa a lo del .env. */
  restablecer(seccion: unknown): RespuestaConfiguracion {
    if (!SECCIONES_CONFIG.includes(seccion as SeccionConfig)) return { ok: false, errores: ["Sección desconocida."] };
    delete this.#guardado[seccion as SeccionConfig];
    this.#archivo.guardar(this.#guardado);
    this.#aplicar();
    return { ok: true, configuracion: this.vista() };
  }
}

export type { Guardado as ConfiguracionGuardada };
