# AlAire

Software de radio para estaciones pequeñas y comunitarias, con locutor virtual. Corre en la PC de cabina: pone
canciones de una carpeta según la programación de cada hora, lee al aire los mensajes que llegan por WhatsApp,
atiende peticiones y dedicatorias, y presenta cada canción con una voz sintetizada. Claude (o Gemini) se encarga
de filtrar los mensajes y de escribir lo que dice el locutor.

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
cd alaire
npm install
copy .env.example .env
```

Edita `.env`:

- `NOMBRE_ESTACION` y `LEMA_ESTACION`: cómo se identifica tu estación al aire.
- `NOMBRE_LOCUTOR` (opcional): nombre con el que se presenta el locutor.
- `NUMERO_CABINA` (opcional): WhatsApp de la cabina; el locutor invita a escribir ahí.
- `CARPETA_MUSICA`: carpeta con las canciones. Nombra los archivos `Artista - Título.mp3`.
- `CARPETA_JINGLES` (opcional): cortinillas de la estación.
- `CARPETA_ANUNCIOS` (opcional): los spots de la pauta comercial (ver sección 5).
- `CARPETA_LOCUCIONES` (opcional): la hora y temperatura grabadas por tu locutor (ver sección 10).

Casi todo esto también se configura desde el panel, sin editar el `.env` ni reiniciar: el botón **⚙** de la barra
abre la ventana de **Configuración**, con la estación (nombre, lema, locutor), la IA (Claude o Gemini, con un botón para probar la
clave), la voz natural, WhatsApp, los límites por oyente, la ciudad para el clima y las carpetas (con un explorador de las carpetas de la
PC). Lo que guardes ahí va a `data/configuracion.json` y `data/carpetas.json` y manda sobre el `.env`, que queda
como valor por defecto (**Usar el .env** regresa a él). Las claves nunca se muestran completas en el panel. Los
puertos solo se cambian en el `.env`.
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

Sin programación, suena toda la fonoteca al azar. La forma fácil de armar los programas es el apartado
**Programación** del panel (botón arriba, junto a **Cabina**; la música sigue sonando mientras lo usas):

- **Semana:** cuadrícula de lunes a domingo con cada programa en su horario. La línea roja marca la hora actual.
  Lo que se encima con un programa de más arriba en la lista se ve rayado: a esa hora no suena.
- **Programas:** la lista en orden de prioridad; con ↑ y ↓ decides cuál gana si dos se enciman.
- **Editar:** nombre, descripción, días, horario y la música (carpetas y artistas, con sugerencias sacadas de tu
  fonoteca). Mientras escribes te dice cuántas canciones le tocan y te avisa de errores, horarios encimados y
  carpetas o artistas que no existen.
- **Ajustes generales:** zona horaria, canciones antes de repetir artista y si el locutor da la hora.

Nada cambia hasta que pulsas **Guardar y aplicar**: se escribe `programacion.json` y se aplica al aire sin
reiniciar. La versión anterior queda en `programacion.anterior.json`, por si necesitas recuperarla. Si hay
errores, no se guarda nada.

También puedes editar el archivo a mano. Para empezar desde el ejemplo:

```powershell
copy programacion.ejemplo.json programacion.json
```

Cada programa lleva:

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

Después de editarlo a mano, pulsa **Volver a leer música y programación** en el panel; no hace falta reiniciar. Si
el archivo tiene un error, el panel lo muestra en **Programación de hoy** y se queda la programación anterior. Al
guardar desde el apartado **Programación**, el archivo se reescribe con formato (se pierde el orden o espaciado que
le hayas dado a mano).

### Relojes de formato

Un **reloj** es la plantilla de cada hora (en **Programación → Relojes de formato**):

- Una **secuencia que se repite**: canciones del programa o de una carpeta (tus "categorías", por ejemplo
  `Éxitos` o `Novedades`), cortinillas, entradas del locutor y la **hora y temperatura** (sección 10). Por ejemplo: canción, canción, cortinilla,
  canción, locutor.
- Una **identificación** al empezar cada hora (una cortinilla, o una al azar de una carpeta de cortinillas).
- Si quieres, **minutos de tanda propios** (si no, los de la pauta comercial).

Cada programa elige su reloj en su ficha, y hay uno para la rotación general. Sin reloj, todo sigue como antes:
música al azar del programa y el locutor cada N canciones. Si un reloj tiene pasos de "Locutor", el locutor habla
ahí y no "cada N canciones" (los mensajes, peticiones y la hora siguen igual).

Cómo se comporta al aire:

- La fila se llena con música del programa en curso. Al cambiar de programa, la música del anterior que seguía
  en la fila se cambia por la del nuevo; las peticiones y lo que agregaste a mano se quedan.
- El locutor presenta el programa cuando empieza y da la hora al empezar cada hora.
- Las peticiones de los oyentes se ponen aunque no sean del programa.

## 5. Pauta comercial

En el apartado **Pauta** del panel das de alta las campañas de tus anunciantes. Primero pon en `.env` la carpeta
con los spots: **⚙ Configuración → Carpetas → Anuncios** (o `CARPETA_ANUNCIOS=C:\Radio\Anuncios` en `.env`).
Cada campaña lleva:

| Campo | Qué es |
|---|---|
| Cliente y campaña | Quién anuncia y cómo se llama la campaña ("Panadería La Espiga", "Temporada de muertos") |
| Anuncios | Uno o varios spots de la carpeta; si son varios, se turnan |
| Desde / hasta | Vigencia; los dos días cuentan |
| Días y franja | Qué días y entre qué horas puede sonar (por ejemplo, lun a vie de 07:00 a 14:00) |
| Impactos por día | Cuántas veces debe salir al día |

Los anuncios salen en **tandas** entre canción y canción, en los minutos de cada hora que elijas (por defecto :15 y
:45). En cada tanda entran las campañas que van atrasadas respecto a un reparto parejo de sus impactos en su franja,
primero las más atrasadas, hasta el máximo de anuncios por tanda. El locutor no habla justo antes de un anuncio.
Puedes pausar una campaña sin borrarla.

El **reporte para el cliente** muestra, entre dos fechas, cuántos impactos estaban programados y cuántos salieron
al aire, y se descarga en CSV (resumen por día o cada emisión con su hora) para mandárselo al anunciante. Los
programados se calculan con la configuración actual de la campaña.

Las campañas se guardan en `data/pauta.json` (no se sube al repositorio: tiene datos de tus clientes).

## 6. Eventos programados

En el apartado **Eventos** pones lo que tiene que salir a una hora fija, gane a lo que esté sonando o no:

- **Archivo:** un audio de tus cortinillas o de la fonoteca (el Himno Nacional al abrir y cerrar la transmisión,
  la cortina del noticiero…).
- **Enlace:** una señal de internet durante cierto tiempo, y al terminar regresa a la música (por ejemplo, La Hora
  Nacional los domingos a las 22:00 durante 60 minutos; pon la dirección de la transmisión que vas a enlazar).
- **Locución:** el locutor lee un texto (avisos a la comunidad).

Cada evento lleva días y hora, y entra **a la hora exacta** (baja lo que suena con un fundido) o **al terminar la
canción**. Solo suenan si la estación está al aire; antes de un evento el locutor no habla y las tandas comerciales
esperan. Los botones **+ Himno Nacional** y **+ La Hora Nacional** llenan el formulario por ti, y **Probar ahora**
lo pone al aire en ese momento. En la barra de estado de la cabina se ve el próximo evento con su cuenta regresiva,
y todo queda en la bitácora. Se guardan en `data/agenda.json`.

## 7. Clima

Con la ciudad de la estación (**⚙ Configuración → Estación → Ciudad para el clima**, o `CIUDAD_CLIMA` en `.env`), el
panel muestra junto al reloj la temperatura, la humedad y el viento, y el locutor dice "hora y temperatura" al
empezar cada hora. Los datos son de [Open-Meteo](https://open-meteo.com) (gratis, sin clave) y se actualizan cada
10 minutos; a ese servicio solo se le manda el nombre de la ciudad y sus coordenadas.

## 8. Bitácora de emisión

Todo lo que sale al aire queda anotado con su hora: canciones (y si fueron rotación, petición o puestas en
cabina), anuncios y lo que dijo el locutor. En el apartado **Bitácora** eliges el día, filtras y descargas el CSV
(se abre en Excel). Sirve para comprobar la pauta y para los reportes de derechos de autor. Se guarda un archivo
por día en `data/bitacora/`.

## 9. Audio

En la pestaña **Ajustes** de la cabina:

- **Transición entre canciones:** sin mezcla, o mezcla de 3, 5 u 8 segundos (crossfade): unos segundos antes de que
  termine una canción, la siguiente entra mientras la anterior baja. Los anuncios, eventos y cortinillas no se
  mezclan: la canción anterior termina entera y luego entran completos.
- **Volumen parejo:** el panel mide en segundo plano qué tan fuerte está cada archivo (y lo guarda en
  `data/niveles.json` para no repetir) y baja los más fuertes al nivel de referencia. Solo puede **bajar**: los
  archivos suaves se quedan como están, así que el nivel general puede quedar algo más bajo; compénsalo con el
  volumen del equipo o del codificador.

## 10. Hora y temperatura

Como en los programas de cabina: tu locutor graba la hora, los minutos y los grados una sola vez, y AlAire los arma
al momento ("Son las siete" + "con quince minutos" + "veinticinco grados"). Pon los archivos en una carpeta y elígela
en **⚙ Configuración → Carpetas → Hora y temperatura** (o `CARPETA_LOCUCIONES` en `.env`). Se reconocen por su nombre
(sin importar mayúsculas ni el formato de audio):

| Archivos | Qué dicen |
| --- | --- |
| `HRS00` … `HRS23` (o `HORA07`) | La hora: "son las siete". Si solo grabas 12 (`HRS01` … `HRS12`), se usan para las dos mitades del día. |
| `MIN00` … `MIN59` | Los minutos: "con quince minutos". `MIN00` ("en punto") es opcional. |
| `TMP-5` … `TMP45` (o `TEMP25`; bajo cero también `TMPM3`) | La temperatura: "veinticinco grados". |
| `HUM00` … `HUM100` (opcional) | La humedad: "sesenta por ciento de humedad". |

La temperatura y la humedad salen del clima de la ciudad de la estación (sección de Configuración). Si un grado o una
humedad no están grabados, se omiten; si falta la hora o el minuto, la hora completa la dice la voz del locutor (nunca
se dice una hora a medias). Sin carpeta, siempre la dice la voz del locutor. Si grabas dos versiones de un mismo
archivo (en dos subcarpetas, por ejemplo con dos voces), se turnan al azar.

Para ponerla al aire:

- **En el reloj de formato:** agrega el paso **🕐 Hora y temperatura** a la secuencia (por ejemplo, después de cada
  segunda canción). Se arma justo cuando sale al aire, así que siempre dice la hora real.
- **A un clic:** el botón **🕐 Hora y temperatura** de los cartuchos la dice encima de la música (la baja mientras
  suena); otro clic la corta.

Lo que sale por el reloj queda en la bitácora como "Hora y temperatura".

## 11. Atajos de teclado

En la vista **Cabina** (cuando no estás escribiendo en un campo). El botón **⌨** de la barra, o la tecla **?**, los muestra.

| Tecla | Qué hace |
| --- | --- |
| **1** … **9**, **0** | Toca los cartuchos 1 al 10 encima de la música; otra vez, lo corta. También con el teclado numérico. Cada cartucho muestra su tecla. |
| **H** | Hora y temperatura encima de la música |
| **Esc** | Corta el cartucho o la hora que suenan |
| **Ctrl + →** | Pasa a lo siguiente de la lista (con locutor) |
| **Ctrl + Espacio** | Pausa o reanuda |
| **/** | Buscar en la fonoteca |

Lo que puede cortar la música al aire (siguiente, pausa) lleva **Ctrl** para que no pase por accidente.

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
  pauta.ts              Pauta comercial: campañas, tandas y reparto de impactos
  agenda.ts             Eventos programados (Himno, enlaces, cortinas y avisos a hora fija)
  clima.ts              Clima de la ciudad (Open-Meteo) para el panel y el locutor
  hora.ts               Hora y temperatura con locuciones grabadas (HRS07, MIN15, TMP25…)
  configuracion.ts      Lo que se cambia en el apartado Configuración (manda sobre el .env)
  carpetas.ts           Explorador de carpetas para elegir música, cortinillas y anuncios
  bitacora.ts           Bitácora de emisión (un archivo por día) y CSV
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
  vista.ts              Pintado de la cabina (franja, lista de emisión, cartuchos)
  atajos.ts             Atajos de teclado de la cabina (cartuchos 1…0, H, Esc, Ctrl+→…)
  tema.ts               Tema claro u oscuro (sigue al sistema o se fija en Ajustes)
  configuracion.ts      Ventana de Configuración (estación, IA, voz, WhatsApp, límites)
  medidor.ts            Medidor de nivel (escucha una copia del audio)
  niveles.ts            Volumen parejo: mide cada archivo y calcula cuánto bajarlo
  relojes.ts            Editor de relojes de formato (en Programación)
  duraciones.ts         Duración de cada archivo, para la hora estimada
  programacion.ts       Apartado Programación (editor de programacion.json)
  pauta.ts              Apartado Pauta (campañas, tandas y reporte para el cliente)
  agenda.ts             Apartado Eventos
  bitacora.ts           Apartado Bitácora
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
