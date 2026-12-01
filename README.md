# Locutor virtual para radio

Un locutor automático para estaciones de radio pequeñas y comunitarias. Corre en la PC de cabina: pone canciones
de una carpeta, lee al aire los mensajes que llegan por WhatsApp, atiende peticiones y dedicatorias, y presenta
cada canción con una voz sintetizada. Claude (o Gemini) se encarga de filtrar los mensajes y de escribir lo que
dice el locutor.

Nació en la cabina de **Huitzi Radio 98.5 FM** ("Naranjeros por Excelencia") y se publica como código abierto
para cualquier estación que lo quiera usar o mejorar. Software libre bajo [licencia MIT](LICENSE).

```
Oyente ──WhatsApp──▶ Meta Cloud API ──webhook──▶ túnel ──▶ :3001 /webhook
                                                              │
                                Claude (filtro + guion) ◀─────┤
                                                              ▼
Encoder (BUTT / OBS) ◀── salida de audio de la PC ◀── Panel de cabina :3000 (Edge)
        │                                              música + voz del locutor
        ▼
Servidor de streaming (Icecast / Shoutcast) ──▶ sitio y apps de la estación
```

## 1. Instalar

Necesitas Node.js 22.18 o más nuevo (ejecuta TypeScript directamente).

```powershell
cd locutorVirtual
npm install
copy .env.example .env
```

Edita `.env`:

- `NOMBRE_ESTACION` y `LEMA_ESTACION`: cómo se identifica tu estación al aire.
- `NOMBRE_LOCUTOR` (opcional): nombre con el que se presenta el locutor.
- `NUMERO_CABINA` (opcional): WhatsApp de la cabina; el locutor invita a escribir ahí.
- `CARPETA_MUSICA`: carpeta con las canciones. Nombra los archivos `Artista - Título.mp3`.
- `CARPETA_JINGLES` (opcional): cortinillas de la estación.
- `ANTHROPIC_API_KEY`: clave de [console.anthropic.com](https://console.anthropic.com). Sin clave el locutor
  usa frases fijas y todos los mensajes quedan para revisión manual.

```powershell
npm start
```

`npm start` primero empaqueta el panel (`panel/*.ts` → `public/app.js`) y luego arranca el servidor.

Abre **http://localhost:3000 en Microsoft Edge**: Edge trae gratis las voces naturales de Windows en español
de México (por ejemplo "Microsoft Dalia Online (Natural)" o "Jorge"), que suenan mucho mejor que las clásicas.
Elige la voz en la tarjeta **Locutor** y pulsa **Salir al aire**.

## 2. Mandar el audio al stream

El panel suena por la salida de audio de Windows. Para que llegue al aire:

- **Lo más simple:** en el encoder (BUTT, OBS, Mixxx…) elige como entrada la *mezcla estéreo* / "Stereo Mix"
  de la tarjeta de sonido, o la salida que usas para la consola.
- **Más limpio:** instala un cable de audio virtual (por ejemplo VB-CABLE). En Windows, *Configuración > Sonido >
  Mezclador de volumen*, manda la salida de Edge a "CABLE Input" y en el encoder elige "CABLE Output".
  Así los sonidos del sistema no salen al aire.

## 3. Conectar WhatsApp (API oficial de Meta)

> Al registrar un número en la API de WhatsApp Business deja de funcionar en la app normal de
> WhatsApp de ese teléfono. Si quieres seguir usando la app, registra otro número para la cabina.

1. En [developers.facebook.com](https://developers.facebook.com) crea una app de tipo **Empresa** y agrégale
   el producto **WhatsApp**. Vincúlala a tu cuenta de Meta Business.
2. En **WhatsApp > Configuración de la API** agrega y verifica el número. Copia el **Identificador del número
   de teléfono** a `WHATSAPP_PHONE_NUMBER_ID`.
3. En Meta Business > Usuarios del sistema crea un usuario del sistema con permisos `whatsapp_business_messaging`
   y genera un **token permanente** → `WHATSAPP_TOKEN` (solo hace falta si activas las respuestas por WhatsApp).
4. En **Configuración de la app > Básica** copia la **clave secreta de la app** → `WHATSAPP_APP_SECRET`.
   Sin ella el servidor rechaza todo lo que llegue al webhook.
5. Expón **solo el puerto del webhook** a internet con un túnel. Con Cloudflare (gratis):

   ```powershell
   cloudflared tunnel --url http://localhost:3001
   ```

   Te da una dirección `https://algo.trycloudflare.com`. Para uso diario conviene un túnel con nombre
   y dominio fijo, para no cambiar la URL en Meta cada vez.
6. En **WhatsApp > Configuración > Webhook** pon `https://TU-TUNEL/webhook` como URL de devolución de llamada
   y el mismo valor de `WHATSAPP_VERIFY_TOKEN` como token de verificación. Suscríbete al campo **messages**.

Seguridad:

- El panel (puerto 3000) solo escucha en `127.0.0.1`: nadie de fuera puede controlarlo aunque el túnel esté activo.
  Ábrelo siempre como **http://localhost:3000** (con la IP o el nombre de la PC se rechaza).
- Tampoco lo pueden controlar otras páginas abiertas en el mismo navegador: el panel solo acepta peticiones
  hechas por él mismo, para que una página web no pueda sacar la estación del aire ni leer los mensajes.
- El webhook (puerto 3001) también escucha solo en `127.0.0.1`, porque el túnel corre en esta PC. Si el túnel
  está en otra máquina, pon `HOST_WEBHOOK=0.0.0.0`. Todo lo que llega se valida con la firma de Meta.

## 4. Programación por horario

Sin programación, suena toda la fonoteca al azar. Para tener programas:

```powershell
copy programacion.ejemplo.json programacion.json
```

y edita `programacion.json`. Cada programa lleva:

| Campo | Qué es |
|---|---|
| `nombre` | Cómo lo presenta el locutor ("Despertar Ranchero") |
| `descripcion` | Una línea para el locutor y el panel (opcional) |
| `dias` | `["lun","mar","mie","jue","vie","sab","dom"]`; si lo omites, todos los días |
| `inicio`, `fin` | Hora de 24 h, `"06:00"`. Puede cruzar la medianoche (`"20:00"` a `"02:00"`); usa `"24:00"` para terminar a medianoche |
| `carpetas` | Subcarpetas de `CARPETA_MUSICA` de donde sale la música (`"Rancheras"`, `"Banda/Clásicos"`) |
| `artistas` | Artistas sueltos que también entran, como en `Artista - Título.mp3` |

Si un programa no lleva ni `carpetas` ni `artistas`, usa toda la fonoteca. Si dos programas se enciman, gana el que
está primero en la lista. En las horas sin programa, suena toda la fonoteca.

Opciones generales: `zonaHoraria` (por defecto `America/Mexico_City`), `separacionArtista` (canciones que deben pasar
antes de repetir artista, por defecto 3) e `identificarCadaHora` (el locutor da la hora e identifica la estación al
empezar cada hora).

Después de editarlo, pulsa **Volver a leer música y programación** en el panel; no hace falta reiniciar. Si el archivo
tiene un error, el panel lo muestra en **Programación de hoy** y se queda la programación anterior.

Cómo se comporta al aire:

- La fila se llena con música del programa en curso. Al cambiar de programa, la música del anterior que seguía
  en la fila se cambia por la del nuevo; las peticiones y lo que agregaste a mano se quedan.
- El locutor presenta el programa cuando empieza y da la hora al empezar cada hora.
- Las peticiones de los oyentes se ponen aunque no sean del programa.

## Cómo trabaja

- **Mensajes:** cada mensaje pasa por Claude, que decide si es apto para una radio familiar, lo limpia
  (sin emojis, teléfonos ni enlaces) y detecta si pide una canción y a quién va dedicada.
  - Moderación **automática**: lo apto entra solo a "Por leer"; lo dudoso queda en "Revisar".
  - Moderación **manual**: tú apruebas cada mensaje.
  - Si el mensaje **solo pregunta algo** ("¿qué canción es?", "¿a qué hora son las cumbias?"), se le contesta
    por WhatsApp y no se lee al aire.
- **Peticiones:** si la canción pedida está en la fonoteca, se forma al frente de la fila y el locutor la
  presenta con el nombre del oyente y la dedicatoria. No se forma si no está, si ya estaba en la fila, si sonó
  hace menos de `MINUTOS_REPETIR_CANCION` o si ese número ya pidió otra hace menos de `MINUTOS_ENTRE_PETICIONES`
  (si tú apruebas el mensaje a mano, el límite por número no aplica). En esos casos el locutor lee el mensaje
  y explica por qué no la pone ahora.
- **Límite de mensajes:** más de `LIMITE_MENSAJES` mensajes de un número en 10 minutos se descartan sin pasar
  por Claude, y al oyente se le pide una sola vez que espere.
- **Respuestas por WhatsApp** (`WHATSAPP_RESPONDER=true`): Claude contesta a cada oyente con datos reales (qué suena,
  qué programa va, la programación de hoy, en qué lugar de la fila quedó su canción) y sin inventar nada más.
  Además se le avisa cuando empieza a sonar su canción o cuando se lee su mensaje al aire. WhatsApp solo permite
  escribirle dentro de las 24 h desde su último mensaje; después no se le manda nada. Lo que se le contestó se ve
  en la tarjeta del mensaje en el panel.
- **Locutor:** habla cada N canciones (ajustable) o antes si hay mensajes o peticiones. El guion se pide a
  Claude unos 45 segundos antes de que termine la canción, para no dejar aire muerto. Si Claude no responde,
  usa una frase de respaldo.
- **Voz sobre la intro:** la siguiente canción empieza bajita mientras habla el locutor y luego sube.
- **Cabina:** puedes escribir algo para que el locutor lo diga ya, capturar mensajes de llamadas, reordenar
  la fila o buscar canciones en la fonoteca.

- **Quién manda:** la fila, lo que suena y cuándo habla el locutor los decide el servidor (`src/emision.ts`).
  El panel solo reproduce: pide la siguiente canción y avisa cuándo preparar el guion. Si recargas la
  pestaña o reinicias el servidor, la fila se conserva y lo que sonaba vuelve al frente. Al cerrar el
  último panel, la emisión queda fuera del aire; pulsa **Salir al aire** para retomarla.

Los mensajes se guardan en `data/mensajes.json` (últimos 500) y la fila e historial en `data/emision.json`.

## Costos

Cada mensaje y cada intervención es una llamada corta a Claude (`claude-opus-5-5`, esfuerzo bajo).
Si un modelo declina por sus filtros de seguridad, la API reintenta sola con un modelo de respaldo.
Puedes cambiar el modelo con `MODELO_CLAUDE` en `.env`.

**Para pruebas sin costo** se puede usar Gemini con la capa gratuita de Google AI Studio: saca una clave en
[aistudio.google.com/apikey](https://aistudio.google.com/apikey) y pon en `.env`:

```
PROVEEDOR_IA=gemini
GEMINI_API_KEY=tu-clave
```

La capa gratuita tiene límites de peticiones por minuto y por día; cuando se acaban, el locutor usa frases fijas y los
mensajes quedan para revisión manual. Además, en la capa gratuita Google puede usar los textos que recibe para mejorar
sus productos, así que conviene usarla solo para pruebas. El modelo se cambia con `MODELO_GEMINI`
(por defecto `gemini-flash-lite-latest`, que contesta en un segundo; en pruebas `gemini-flash-latest` tardó tanto en la capa gratuita que el locutor caía en frases fijas).

**Voz natural con Gemini:** con `GEMINI_API_KEY` el locutor también puede hablar con una voz generada por Gemini, que suena
mucho más natural que la del navegador (sobre todo en celulares). En la tarjeta **Locutor** elige "Gemini · voz natural".
El audio se genera junto con el guion, unos 45 segundos antes de que termine la canción, así que no deja silencio; lo que
escribes en "Decir ahora" tarda unos segundos. Si Gemini falla o se acaba la cuota, el panel habla con la voz del navegador.
La voz y el tono se cambian con `VOZ_GEMINI_NOMBRE` y `ESTILO_VOZ_GEMINI`, y `VOZ_GEMINI=false` la apaga.

## Código

Todo está en TypeScript. El servidor no se compila: Node quita los tipos al cargar los `.ts`.
El panel sí se empaqueta con esbuild, porque el navegador no entiende TypeScript.

```
src/                    Servidor
  server.ts             Arranque: crea la cabina y abre los dos puertos
  cabina.ts             Une todas las piezas; las rutas solo llaman a esta clase
  emision.ts            Fila, lo que suena, peticiones y cuándo habla el locutor
  programacion.ts       Programas por horario (lee programacion.json)
  buzon.ts              Mensajes de los oyentes
  atencion.ts           Límites por número, respuestas por WhatsApp y avisos al oyente
  locutor-ia.ts         IA: moderación y guiones (y plantillas de respaldo)
  gemini.ts             Cliente de Gemini (alternativa gratuita para pruebas, texto y voz)
  voz-ia.ts             Voz natural del locutor: genera el audio de cada guion por adelantado
  biblioteca.ts         Fonoteca: escanea la carpeta y busca canciones pedidas
  whatsapp.ts           Firma del webhook, lectura de mensajes y respuestas
  eventos.ts            Eventos en vivo (SSE) hacia el panel
  almacen.ts            Archivos JSON en data/
  config.ts             Variables del .env
  tipos.ts              Tipos compartidos con el panel
  rutas/panel.ts        API del panel (solo 127.0.0.1)
  rutas/webhook.ts      Webhook de WhatsApp (lo que se expone con el túnel)
panel/                  Panel de cabina (navegador)
  main.ts               Arranque, controles y eventos en vivo
  reproductor.ts        Música, jingles y voz al aire
  vista.ts              Pintado de la pantalla
  voz.ts                Voz del locutor (Web Speech API)
  api.ts                Cliente tipado de la API
  estado.ts, dom.ts     Estado del panel y utilidades
public/                 index.html, styles.css y app.js (generado)
```

| Comando | Para qué |
|---|---|
| `npm start` | Empaqueta el panel y arranca |
| `npm run dev` | Igual, y reinicia el servidor al guardar cambios en `src/` |
| `npm run dev:panel` | Reempaqueta el panel al guardar cambios en `panel/` (en otra terminal) |
| `npm run typecheck` | Revisa los tipos del servidor y del panel |

## Contribuir

Las mejoras son bienvenidas: abre un *issue* para reportar un problema o proponer una idea, o manda un *pull request*.

- El código, los comentarios, la interfaz y la documentación están en **español**; mantenlo así.
- Antes de mandar cambios, corre `npm run typecheck` (no hay pruebas automatizadas todavía).
- El servidor ejecuta TypeScript directo con Node: solo sintaxis borrable (sin `enum`, `namespace` ni propiedades
  en parámetros del constructor), imports con extensión `.ts` e `import type` para los tipos.
- Nunca subas tu `.env`, `programacion.json` ni la carpeta `data/` (tienen claves y mensajes de oyentes).

## Licencia

[MIT](LICENSE). Puedes usarlo, modificarlo y distribuirlo libremente, también con fines comerciales,
conservando el aviso de copyright.
