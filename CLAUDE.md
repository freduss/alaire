# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es

**AlAire**: software de radio (automatización de cabina) con locutor virtual, para estaciones pequeñas y comunitarias. Corre en la PC de cabina. Pone canciones de una carpeta local según la programación por horario, mete las tandas de la pauta comercial, lleva la bitácora de lo que sale al aire, lee al aire los mensajes de WhatsApp, atiende peticiones y dedicatorias, y presenta las canciones con la voz sintetizada del navegador. Claude modera los mensajes y escribe los guiones del locutor. El código, los identificadores, los comentarios, la interfaz y el README están en **español**; el código nuevo debe seguir igual.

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

**Pauta comercial (`src/pauta.ts`, `panel/pauta.ts`):** campañas en `data/pauta.json` (validadas con Zod; si el archivo está dañado se respalda antes de seguir sin campañas). Los spots salen de `CARPETA_ANUNCIOS` (otra `Biblioteca`, servida en `/anuncios`). `Emision.#siguiente` pide `tanda()` en cada transición (no en la apertura): si ya pasó un minuto de tanda que no ha salido (hasta 20 min tarde), mete al frente de la fila los anuncios (`fuente: "anuncio"`, `campanaId`, título = campaña, artista = cliente) de las campañas atrasadas respecto a un reparto parejo de sus impactos en su franja. Antes de un anuncio no hay guion; los anuncios no cuentan como lugares de la fila, ni para separar artistas, ni para "cada N canciones". Lo emitido se cuenta cuando de verdad empieza a sonar (`alSonar` → bitácora → `Pauta.sumar`); al arrancar se recuenta con la bitácora de hoy.

**Bitácora (`src/bitacora.ts`, `panel/bitacora.ts`):** `data/bitacora/AAAA-MM-DD.jsonl`, una línea JSON por cosa que salió al aire (canción, anuncio o lo que dijo el locutor), con la fecha y hora en la zona horaria de la programación. Solo se agregan líneas; al leer se saltan las dañadas. Los CSV llevan BOM para Excel.

**Pantalla de Cabina (`panel/vista.ts`):** acomodo de programa de cabina: franja arriba (reloj, anterior, en el aire con barra y restante, siguiente), fonoteca a la izquierda, lista de emisión al centro (lo que sonó, lo que suena en color fuerte, lo que sigue, con hora estimada) con los botones ▶ ⏸ ⏭ ⏹ abajo, cartuchos (cortinillas a un clic y el botón 🕐 de hora y temperatura, en su propio `<audio id="cartucho">` que baja la música mientras suena) y pestañas a la derecha, y barra de estado. Las duraciones las lee el navegador (`panel/duraciones.ts`, solo metadatos); el servidor no conoce la duración de los archivos. El medidor (`panel/medidor.ts`) escucha una copia del audio con `captureStream()`: **no** conectar los `<audio>` a Web Audio con `createMediaElementSource`, porque eso desviaría la salida al aire por un `AudioContext` que puede quedar suspendido y podría ignorar el volumen que usan los fundidos.

**Atajos de teclado (`panel/atajos.ts`):** un solo `keydown` en `document`; solo en la vista Cabina, sin `<dialog>` abierto y sin foco en un campo de texto. Los cartuchos van por `e.code` (`Digit1`…`Digit0` y `Numpad`, no dependen de la distribución del teclado); lo que corta la música (siguiente, pausa) lleva Ctrl. La ayuda es `<dialog id="dlg-atajos">` (botón ⌨ o `?`). Un atajo nuevo va también en esa ayuda y en el README.

**Tema claro/oscuro (`panel/tema.ts`):** todos los colores son variables con `light-dark()` en `public/styles.css`; no poner colores fijos en reglas nuevas. Por defecto sigue al sistema; Ajustes → Apariencia lo fija guardando `alaire.tema` en localStorage y cambiando `<meta name="color-scheme">` (un script en línea en `index.html` lo aplica antes de pintar).

**Eventos programados (`src/agenda.ts`, `panel/agenda.ts`):** archivo, enlace (señal de internet con duración) o locución a hora fija, en `data/agenda.json`. `Cabina` revisa cada 5 s (`#revisarAgenda`, con 3 min de tolerancia y una vez por día por evento) y solo dispara si la emisión está al aire. Archivo y enlace entran al frente de la fila (`Emision.insertarEvento`, `fuente: "evento"`); si el modo es `inmediato`, el SSE `interrumpir` hace que los paneles bajen lo que suena y pasen a lo siguiente. La locución va por el SSE `decir`. Los eventos, como los anuncios, no son música (`noEsMusica` en `emision.ts`) y las tandas se insertan después de un evento que ya espera. Un enlace lleva `duracion` (s): el panel lo corta a ese tiempo.

**Relojes de formato (en `programacion.json`, `panel/relojes.ts`):** cada programa (y la rotación general, `relojGeneral`) puede tener un reloj: una `secuencia` que se repite (canción del programa o de una carpeta, cortinilla, locutor), una `identificacion` al empezar cada hora y `minutosTanda` propios. `Emision.#rellenar` sigue la secuencia (`#posReloj`, se guarda en `emision.json`); las cortinillas del reloj van con `fuente: "cortinilla"` (no son música, cuentan como rotación al cambiar de programa); un paso de locutor marca la siguiente canción con `hablar` y, si el reloj tiene pasos de locutor, se ignora "cada N canciones". La identificación entra en la primera transición de cada hora (no en la apertura), antes de la tanda.

**Audio (`panel/reproductor.ts`, `panel/niveles.ts`):** dos `<audio class="deck">` que se turnan (`activo` lleva la clase `activo`); el cruce empieza `ajustes.cruce` segundos antes del final y solo entre música (si lo que sigue no es música o el locutor habla antes, la canción termina entera). Los eventos de los reproductores solo cuentan para el activo. El volumen parejo multiplica `el.volume` (solo puede bajar, porque la salida no pasa por Web Audio); las mediciones las hace el panel con `OfflineAudioContext` y se guardan en `data/niveles.json` (`/api/niveles`).

**Hora y temperatura (`src/hora.ts`):** locuciones grabadas en `CARPETA_LOCUCIONES` (otra `Biblioteca`, servida en `/locuciones`, cuarta carpeta del panel) que `Locuciones` reconoce por nombre (`HRS07`, `MIN15`, `TMP25`, `HUM60`). El paso de reloj `hora` mete un `ItemCola` con `fuente: "hora"` y sin archivo; las `partes` (urls) y el `texto` se arman en `Emision.#siguiente` justo al salir al aire (`horaYClima` de la cabina), para que la hora sea la real. El panel toca las partes seguidas en el mismo reproductor (`partesPendientes`); sin partes (falta la hora o el minuto grabados), dice el `texto` con la voz del locutor y pasa a lo siguiente. El botón 🕐 de los cartuchos pide `/api/hora` y la toca encima de la música en el `<audio id="cartucho">`. Como los anuncios, no es música (`noEsMusica`): no se mezcla ni habla el locutor antes.

**Clima (`src/clima.ts`):** temperatura, humedad y viento de la ciudad de la estación desde Open-Meteo (sin clave), cada 10 min; llega al panel por SSE (`clima`) y el locutor lo dice al identificar la hora (`DatosGuion.clima`). La ciudad se busca al guardarla en Configuración (sus coordenadas las pone solo el servidor).

**Configuración (`src/configuracion.ts`, `panel/configuracion.ts`):** ventana (`<dialog id="dlg-config">`, botón ⚙ de la barra) para estación, IA (proveedor, claves, modelos, con botón de prueba), voz natural, WhatsApp y límites por oyente. Lo guardado va a `data/configuracion.json` (tiene claves: nunca versionarlo) y manda sobre el `.env`; `Configuracion.#aplicar()` lo escribe en `config` al momento. Por eso `config` **no** es `as const`: hay que leer `config.x` en cada uso (no copiarlo a constantes al cargar el módulo) y los objetos anidados (`config.whatsapp`, `config.limites`, `config.gemini.voz`) se modifican en su lugar porque otros módulos guardan la referencia. Las claves nunca se mandan al navegador: la vista solo dice si están puestas y sus últimos caracteres; al guardar, una clave vacía se conserva y `null` la quita. Los puertos solo salen del `.env`.

**Carpetas (`src/carpetas.ts`, `panel/carpetas.ts`):** música, cortinillas y anuncios se eligen desde el apartado Configuración (explorador en un `<dialog>` modal). Lo elegido va a `data/carpetas.json` y manda sobre el `.env`. `Biblioteca.usar()` cambia la carpeta en caliente; las rutas `/musica`, `/jingles` y `/anuncios` se sirven con `servirCarpeta()`, que sigue a la carpeta actual. Al cambiar la música, `Emision.depurar()` quita de la fila lo que ya no existe. `GET /api/explorar` solo lista nombres de carpetas (no archivos).

**Tipos compartidos:** el panel importa `src/tipos.ts` (`import type ... from "../src/tipos.ts"`), así que debe quedarse con solo tipos y sin nada exclusivo de Node. El panel tiene su propio tsconfig (lib DOM, resolución `bundler`).

**Uso de Claude (`src/locutor-ia.ts`):** la moderación usa `claude().beta.messages.parse` con un esquema Zod vía `betaZodOutputFormat` (el esquema hace `satisfies z.ZodType<Analisis>` para no desalinearse de `tipos.ts`); los guiones usan `beta.messages.create`. Todas las llamadas usan `output_config.effort: "low"` y el beta `server-side-fallback-2026-07-01` con `fallbacks: "default"`. El modelo sale de `MODELO_CLAUDE` (por defecto `claude-opus-5-5`). Cada camino con IA tiene un respaldo sin IA (`analisisManual`, `guionPlantilla`, `respuestaPlantilla`).

**Gemini como alternativa para pruebas:** `PROVEEDOR_IA=gemini` (o solo `GEMINI_API_KEY` sin clave de Anthropic) cambia las tres llamadas (moderación, guion, respuesta) a Gemini. `src/gemini.ts` llama a la API REST con `fetch` (sin SDK); la moderación le pasa el mismo esquema Zod convertido con `z.toJSONSchema` y valida la respuesta con `safeParse`. Un bloqueo de Gemini se convierte en `SinDecision` (revisión manual). Los prompts son los mismos para los dos proveedores; si se cambia uno, se cambia para ambos.

**Voz natural (Gemini TTS):** `Cabina.escribirGuion` arranca la síntesis en segundo plano con `VozIa` (`src/voz-ia.ts`, caché en memoria de 20 audios) y agrega `audio: "/api/voz/<id>"` al `Guion`; como el guion se escribe en `preparar` (~45 s antes), el audio suele estar listo al hacer la transición. `GET /api/voz/:id` espera a que termine. En el panel (`panel/voz.ts`) la opción "gemini" del selector de voz reproduce ese audio y, si no llega en 15 s o falla, habla con la Web Speech API. Tras un 429 el servidor deja de pedir voz 10 minutos.

**Persistencia:** `ArchivoJson` (`src/almacen.ts`) guarda archivos JSON en `data/` con escrituras en orden: `data/mensajes.json` (últimos 500 mensajes) y `data/emision.json` (fila e historial; al reiniciar se restauran y lo que sonaba vuelve al frente) y `data/pauta.json` (campañas y tandas). La bitácora va aparte, en `data/bitacora/`.

**Programación:** `programacion.json` (copia de `programacion.ejemplo.json`) se valida con Zod en `programacion.ts`. Los programas pueden cruzar la medianoche; si se enciman, gana el primero de la lista; la música se elige por subcarpeta de `CARPETA_MUSICA` o por artista, tomado de los nombres `Artista - Título.mp3`. `Cabina` revisa cada 30 s qué programa va; al cambiar, la música del programa anterior que seguía en la fila se reemplaza, y las peticiones y lo agregado a mano se quedan. El botón de volver a leer del panel recarga música y programación sin reiniciar, y si el archivo tiene un error se conserva la programación anterior.

**Apartado Programación (`panel/programacion.ts`):** vista aparte del panel (botones Cabina / Programación; `#programacion` en la dirección) que edita un borrador de `programacion.json`. Mientras se edita, el panel manda el borrador a `/api/programacion/revisar` (errores, programas encimados, carpetas o artistas sin canciones y cuántas canciones le tocan a cada uno); `/api/programacion/guardar` lo valida igual, deja la versión anterior en `programacion.anterior.json`, escribe el archivo (temporal + renombrar) y lo aplica al aire. La fila solo se rehace si cambió la música del programa en curso. A diferencia de la carga desde archivo, al guardar desde el editor una zona horaria inválida o nombres repetidos son errores, no avisos. El panel no repite la validación: todo lo decide `revisar()` en `src/programacion.ts`.
