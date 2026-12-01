# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es

Locutor virtual para estaciones de radio que corre en la PC de cabina. Pone canciones de una carpeta local, lee al aire los mensajes de WhatsApp, atiende peticiones y dedicatorias, y presenta las canciones con la voz sintetizada del navegador. Claude modera los mensajes y escribe los guiones del locutor. El código, los identificadores, los comentarios, la interfaz y el README están en **español**; el código nuevo debe seguir igual.

## Proyecto público (código abierto, MIT)

Se publica en GitHub para que cualquier estación lo use o lo mejore. Nació en Huitzi Radio 98.5 FM (el README le da el crédito), pero el código es **genérico**:

- Nada específico de una estación en el código, los prompts ni la interfaz: nombre, lema, nombre del locutor, número de cabina y sitio salen del `.env` (`src/config.ts`), con valores por defecto neutros ("Mi Radio").
- Nunca poner en archivos versionados números de teléfono, dominios, rutas locales ni datos de clientes u oyentes reales. Los ejemplos (`.env.example`, `programacion.ejemplo.json`, README) usan datos inventados.
- `.env`, `programacion.json` y `data/` (mensajes de oyentes) están en `.gitignore`; no forzarlos ni leer/mostrar el contenido de `.env`.
- Opción nueva de configuración = variable en `.env.example` (con comentario), en `src/config.ts` y en el README.
- Cambios que rompan la configuración de quien ya lo usa (renombrar variables, cambiar el formato de `programacion.json`) se avisan en el README.

## Comandos

```powershell
npm start            # empaqueta el panel (prestart) y arranca el servidor
npm run dev          # igual, y node --watch reinicia el servidor al cambiar src/
npm run dev:panel    # esbuild --watch para panel/ (en otra terminal)
npm run build        # empaqueta panel/main.ts -> public/app.js
npm run typecheck    # tsc del servidor (tsconfig.json) Y del panel (panel/tsconfig.json)
```

No hay pruebas ni linter. `npm run typecheck` es la verificación.

Requiere Node >= 22.18: el servidor ejecuta los `.ts` directamente (Node quita los tipos al cargar; no hay compilación). Por eso el servidor solo puede usar sintaxis de TypeScript **borrable** (`erasableSyntaxOnly`: sin enums, namespaces ni propiedades en parámetros del constructor), los imports llevan la extensión `.ts` y los imports de solo tipos usan `import type` (`verbatimModuleSyntax`). El panel se empaqueta con esbuild porque el navegador no entiende TypeScript; `public/app.js` es generado y está en `.gitignore`.

La configuración sale de `.env` (ver `.env.example`; se carga con `--env-file-if-exists`) y se lee en `src/config.ts`. Sin `ANTHROPIC_API_KEY` todo sigue funcionando: se usan frases fijas y todos los mensajes quedan para revisión manual.

## Arquitectura

`src/server.ts` arranca dos servidores Express que comparten una sola instancia de `Cabina`:

- **Panel** (`src/rutas/panel.ts`) en `127.0.0.1:PUERTO_PANEL` (3000): la interfaz del operador y su API JSON. Lo protege `src/rutas/proteccion.ts`: solo acepta cabeceras `Host` locales (contra DNS rebinding), y las peticiones que no son GET deben ser `application/json` con un `Origin` del propio panel (contra CSRF). Cualquier ruta o llamada nueva del panel debe seguir mandando cuerpos JSON.
- **Webhook** (`src/rutas/webhook.ts`) en `HOST_WEBHOOK:PUERTO_WEBHOOK` (3001): lo único expuesto a internet (con el túnel). Todo lo que llega se valida con la firma de Meta usando `WHATSAPP_APP_SECRET`; sin ella se rechazan todos los mensajes.

**`Cabina` (`src/cabina.ts`) une todas las piezas**: fonoteca y jingles (`biblioteca.ts`), programación (`programacion.ts`), buzón de mensajes (`buzon.ts`), emisión (`emision.ts`), atención al oyente (`atencion.ts`: límites por número, respuestas por WhatsApp y avisos de "ya suena tu canción"), Claude (`locutor-ia.ts`) y SSE (`eventos.ts`). Las rutas solo traducen HTTP a llamadas de `Cabina`; las dependencias se pasan a las clases como objetos de callbacks (por ejemplo `DependenciasEmision`) en lugar de importarse.

**El servidor manda; el panel del navegador solo reproduce.** `Emision` decide la fila, lo que suena, las peticiones y cuándo habla el locutor. El reproductor del panel (`panel/reproductor.ts`) llama a `/api/emision/preparar` cuando a la canción le quedan unos 45 s (para que el servidor escriba el guion con Claude por adelantado) y a `/api/emision/siguiente` para avanzar. Las llamadas simultáneas a `siguiente` reciben la misma respuesta, y el guion se rehace si cambió la fila, el programa o la hora después de escribirlo. Los cambios llegan al panel por SSE (`/api/eventos`, tipados con `MapaEventos` en `src/tipos.ts`). Al desconectarse el último panel, la emisión sale del aire.

**Tipos compartidos:** el panel importa `src/tipos.ts` (`import type ... from "../src/tipos.ts"`), así que debe quedarse con solo tipos y sin nada exclusivo de Node. El panel tiene su propio tsconfig (lib DOM, resolución `bundler`).

**Uso de Claude (`src/locutor-ia.ts`):** la moderación usa `claude().beta.messages.parse` con un esquema Zod vía `betaZodOutputFormat` (el esquema hace `satisfies z.ZodType<Analisis>` para no desalinearse de `tipos.ts`); los guiones usan `beta.messages.create`. Todas las llamadas usan `output_config.effort: "low"` y el beta `server-side-fallback-2026-07-01` con `fallbacks: "default"`. El modelo sale de `MODELO_CLAUDE` (por defecto `claude-opus-5-5`). Cada camino con IA tiene un respaldo sin IA (`analisisManual`, `guionPlantilla`, `respuestaPlantilla`).

**Gemini como alternativa para pruebas:** `PROVEEDOR_IA=gemini` (o solo `GEMINI_API_KEY` sin clave de Anthropic) cambia las tres llamadas (moderación, guion, respuesta) a Gemini. `src/gemini.ts` llama a la API REST con `fetch` (sin SDK); la moderación le pasa el mismo esquema Zod convertido con `z.toJSONSchema` y valida la respuesta con `safeParse`. Un bloqueo de Gemini se convierte en `SinDecision` (revisión manual). Los prompts son los mismos para los dos proveedores; si se cambia uno, se cambia para ambos.

**Voz natural (Gemini TTS):** `Cabina.escribirGuion` arranca la síntesis en segundo plano con `VozIa` (`src/voz-ia.ts`, caché en memoria de 20 audios) y agrega `audio: "/api/voz/<id>"` al `Guion`; como el guion se escribe en `preparar` (~45 s antes), el audio suele estar listo al hacer la transición. `GET /api/voz/:id` espera a que termine. En el panel (`panel/voz.ts`) la opción "gemini" del selector de voz reproduce ese audio y, si no llega en 15 s o falla, habla con la Web Speech API. Tras un 429 el servidor deja de pedir voz 10 minutos.

**Persistencia:** `ArchivoJson` (`src/almacen.ts`) guarda archivos JSON en `data/` con escrituras en orden: `data/mensajes.json` (últimos 500 mensajes) y `data/emision.json` (fila e historial; al reiniciar se restauran y lo que sonaba vuelve al frente).

**Programación:** `programacion.json` (copia de `programacion.ejemplo.json`) se valida con Zod en `programacion.ts`. Los programas pueden cruzar la medianoche; si se enciman, gana el primero de la lista; la música se elige por subcarpeta de `CARPETA_MUSICA` o por artista, tomado de los nombres `Artista - Título.mp3`. `Cabina` revisa cada 30 s qué programa va; al cambiar, la música del programa anterior que seguía en la fila se reemplaza, y las peticiones y lo agregado a mano se quedan. El botón de volver a leer del panel recarga música y programación sin reiniciar, y si el archivo tiene un error se conserva la programación anterior.
