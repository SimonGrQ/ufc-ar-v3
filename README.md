# UFC AR 🥊

App web de realidad aumentada por cámara con dos modos de juego, usando computer
vision **en el propio dispositivo** (ningún frame de vídeo sale del móvil):

- **Modo A · Dedos vs Bot**: un luchador 3D procedural aparece sobre tu entorno
  real y le atacas con tu mano detectada por cámara.
- **Modo B · Duelo 2P en el mismo móvil**: dos personas frente a la cámara
  elegida pelean con golpes **en sombra, sin contacto**, puntuados por pose.
- **Modo C · Marioneta por landmarks**: una skin copia tus movimientos.
- **Cámara frontal o trasera** para los tres modos: selector en el menú y
  botón **🔄 Cámara** en caliente durante la partida (también en el PvP,
  donde cambiarla recalibra). La frontal va en espejo; la trasera sin
  espejo y con los landmarks sin invertir.

> La «AR» es *camera passthrough* (`getUserMedia`) + overlay Three.js + tracking
> con MediaPipe. En iPhone/Safari no hay WebXR `immersive-ar`, así que no hay
> anclaje SLAM ni oclusión real: el bot se superpone a la imagen de la cámara.

## Cómo jugar

### Modo A — Dedos vs Bot
1. Elige dificultad —**Fácil** (aviso de ~1,6 s, ataques lentos y flojos,
   el bot apenas esquiva/bloquea) o **Difícil** (aviso de ~1 s, ataques más
   fuertes y seguidos, esquiva/bloquea mucho más)— y cámara en el selector
   del menú (trasera recomendada para este modo) y pulsa **Jugar con cámara**.
2. Tu mano se detecta con MediaPipe HandLandmarker (hasta 2 manos):
   - ✊ **Puño en movimiento** = puñetazo (daño alto).
   - ✋ **Palma abierta en movimiento** = golpe de palma.
   - ☝ **Solo el índice extendido** = finger jab (rápido, daño bajo).
   - ✋ **Palma quieta frente a la cámara** = bloqueo (reduce el daño recibido).
3. Golpea la cabeza o el torso del bot con velocidad: el daño crece con la
   velocidad y si aciertas en la cabeza. Encadena combos, cuida la stamina.
4. El bot esquiva, bloquea y contraataca (jab, cross, patada). Antes de
   golpear hace un **telegraph exagerado y sostenido**: la extremidad
   atacante se echa muy atrás, se pone **en rojo con un anillo pulsante**,
   suena un tono distinto para puño (pitidos agudos) y patada (grave), y
   sale un aviso con el golpe, el lado, la **flecha de esquiva** y una
   barra de tiempo. Defiéndete moviendo la mano rápido hacia la flecha,
   con palma abierta permisiva para bloquear, con los botones táctiles
   ⬅/🛡/➡ o con las flechas del teclado (←/→ esquiva, ↓ bloqueo).
5. Hay rondas, temporizador, KO, decisión y pantalla de estadísticas.

### Modo B — Duelo 2P (pantalla partida, horizontal o vertical)
1. Elige **Vista** antes de calibrar: **Horizontal** (móvil apaisado a
   2–3 m, **J1 fijo en la mitad izquierda y J2 en la derecha**) o
   **Vertical** (móvil en vertical, cámara 9:16, **mitades apiladas:
   J1 arriba y J2 abajo**; colocaos uno detrás del otro en profundidad o
   a distinta altura para caber cada uno en su mitad). De frente, torso
   entero en cuadro y espacio libre. **Prohibido el contacto físico.**
   No hay pantalla obligatoria de girar: si el móvil no está como la vista
   elegida sale solo un **aviso no bloqueante** y el duelo sigue. En pausa,
   el botón **Vista** cambia Horizontal↔Vertical y **recalibra**.
2. **Detección estricta**: umbrales de pose 0.5 y validación de calidad
   (de frente, torso entero, landmarks visibles). Duplicados de la misma
   persona o torsos solapados se rechazan y las identidades y el
   temporizador se **congelan** hasta que cada uno vuelva a su mitad.
3. **Pantalla partida**: en tu mitad ves al **rival de frente y grande**,
   copiando sus movimientos, y una ventanita «TÚ» con tu skin.
4. Puntúa la muñeca lineal rápida hacia el rival, pero el puñetazo **tarda
   400 ms en llegar**: con el aviso **¡ESQUIVA!**, agacharte esquiva el golpe
   a la cabeza y la guardia (manos arriba) reduce el daño.
5. Rondas configurables (1/3/5 × 30/60/90 s), KO, decisión, estadísticas y revancha.

### Modo demo sin cámara
Ambos modos tienen demo jugable con ratón/táctil y landmarks sintéticos, sin
pedir permisos: en el Modo A mueve el puntero rápido sobre el bot y elige el
ataque con los botones (teclas 1–4); en el Modo B toca cada mitad de la
pantalla (o teclas A/L) para que golpee cada jugador.

## Requisitos

- Navegador moderno con WebGL y `getUserMedia` (Safari iOS 15+, Chrome Android).
- **HTTPS o `localhost`** para la cámara (exigencia del navegador).
- Conexión la primera vez para descargar Three.js y los modelos de MediaPipe
  desde CDN (ver «Vendorizar» para uso offline).
- Buena luz y fondo sin demasiadas personas para un tracking estable.

## Correr en local

La cámara no funciona abriendo `index.html` como archivo (`file://`): hace
falta servirlo por HTTP en `localhost` (cuenta como contexto seguro) o HTTPS.

```bash
python3 -m http.server 8000   # o: npx serve .
# abre http://localhost:8000
npm test                      # tests de la lógica de combate (Node)
```

## Desplegar en GitHub Pages (HTTPS gratis, cámara en el móvil)

1. Crea un repositorio **vacío** en GitHub (sin README ni .gitignore iniciales,
   el proyecto ya los trae), por ejemplo `ufc-ar`, público.
2. Sube el **contenido** de esta carpeta (con `index.html` en la raíz del repo,
   no dentro de otra carpeta):

   ```bash
   git init
   git add .
   git commit -m "UFC AR: dedos vs bot y duelo 2P con MediaPipe"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/ufc-ar.git
   git push -u origin main
   ```

3. En el repo: **Settings → Pages → Build and deployment → Source: Deploy from
   a branch → Branch: `main`, carpeta `/ (root)` → Save.**
4. En 1–2 minutos la app estará en `https://TU_USUARIO.github.io/ufc-ar/`.
   Como GitHub Pages sirve por **HTTPS**, la cámara funcionará en el móvil
   abriendo ese enlace en Safari/Chrome. Cada `git push` actualiza la web.

Alternativas equivalentes: Netlify/Vercel (sin build) o un túnel
(`npx localtunnel --port 8000`) sobre tu servidor local.

## Robustez / fallbacks

- **Cámara**: reintentos con restricciones cada vez más simples si la
  configuración pedida falla; timeout si no llegan frames; estado del permiso
  visible en el menú; mensajes de error con pasos para iPhone/Mac/Windows
  (incluido abrir en Safari/Chrome si un contenedor bloquea el permiso).
- **Modelos**: carga con timeout, GPU→CPU y CDN alternativo (jsDelivr→unpkg).
- **Si el modelo no carga pero la cámara sí**: el juego no se cierra; Modo A
  se juega tocando sobre el bot con la cámara en directo y Modo B con botones
  J1/J2, con aviso en pantalla.
- **Si Three.js/WebGL falla**: bot 2D de reserva (`js/bot2d.js`) con la misma
  interfaz; el Modo A sigue jugable.

## Privacidad

- El vídeo se procesa **localmente** con MediaPipe Tasks Vision (wasm/GPU en el
  dispositivo). No se sube, graba ni comparte ningún frame.
- El service worker cachea solo la shell de la app (HTML/CSS/JS/iconos), nunca vídeo.
- Sin cuentas, sin analítica, sin assets con copyright ni imagen de luchadores reales.

## Arquitectura

```
ufc-ar/
├── index.html              Menú, juego y resultados
├── manifest.webmanifest    PWA instalable
├── sw.js                   Service worker (shell)
├── css/styles.css
├── js/
│   ├── main.js             Orquestación, bucle, demo, resultados
│   ├── camera.js           getUserMedia y errores en español
│   ├── vision.js           MediaPipe manos/poses + suavizado + sintéticos demo
│   ├── combat.js           Lógica pura testeable (golpes, daño, rondas, duelo)
│   ├── bot.js              Luchador 3D procedural + IA y dificultades
│   ├── bot2d.js            Bot 2D de reserva si Three.js/WebGL falla
│   ├── mode-finger.js      Modo A
│   ├── mode-duel.js        Modo B
│   ├── hud.js              Vida/stamina/ronda/combo
│   └── audio.js            Sonido sintetizado WebAudio + vibración
├── assets/icons/
├── tests/combat.test.js    Tests con landmarks sintéticos (Node)
├── docs/GUIA.md            Cómo funciona el proyecto + guía GitHub paso a paso
└── README.md
```

Dependencias por CDN, con versión fijada (URLs verificadas el 22-12-2026):

- Three.js `0.160.0` — `https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js`
- MediaPipe Tasks Vision `0.10.14` — jsDelivr con reserva unpkg:
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs`
  / `https://unpkg.com/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs` (+ wasm)
- Modelos oficiales de Google:
  - `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`
  - `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`

## Vendorizar modelos para uso offline

1. Descarga el paquete `@mediapipe/tasks-vision@0.10.14` (bundle + carpeta
   `wasm/`), `three.module.js` y los dos archivos `.task` de arriba.
2. Guárdalos, por ejemplo, en `vendor/` y `models/` dentro del proyecto.
3. Cambia las rutas en `js/vision.js` (constante `MEDIAPIPE`) y el import map de
   `index.html` (`three`) a esas rutas locales.
4. Añade los archivos a la lista `SHELL` de `sw.js` si quieres que la PWA los cachee.

## Tests

```bash
node tests/combat.test.js
```

Cubren clasificación de mano (puño/palma/índice), detección de golpe por
velocidad y proximidad, daño/bloqueo/esquiva/combo/KO, rondas y decisión, y el
duelo (asignación P1/P2, tracking, guardia, agachado y golpe en sombra) con
landmarks sintéticos.

## Limitaciones conocidas

- Sin anclaje SLAM ni oclusión: el bot no se «apoya» en superficies reales.
- El tracking depende de luz, distancia y que las manos/cuerpos estén en cuadro;
  con poca luz o movimientos muy rápidos puede perder landmarks.
- En el duelo cada jugador está fijo en su mitad (izquierda/derecha en
  horizontal, arriba/abajo en vertical): si os cruzáis u os solapáis,
  el juego se congela hasta que volváis a vuestra mitad.
- La puntuación del duelo es por proximidad en pantalla, no por contacto real
  (a propósito: es un juego en sombra).
- **Sin probar en hardware real desde el entorno de desarrollo**: la cámara
  real con MediaPipe no se ha podido probar en el iPhone de Simón desde aquí
  (los arreglos de cámara/PvP están verificados por código, tests y demo sin
  cámara), y el PvP está pendiente de su prueba con el móvil en horizontal a
  2–3 m. Si algo falla ahí, los fallbacks táctil/botones mantienen el juego.
- Rendimiento objetivo ~30 fps en gama media; en móviles antiguos la inferencia
  puede bajar de ahí (se usa el modelo *lite* de pose y resolución adaptativa).


## Novedades: cámara frontal/trasera en los tres modos

- Selector **Frontal/Trasera** visible en el menú, aplicado a los Modos
  A, B y C (antes solo el Modo A dejaba elegir y PvP/marioneta forzaban
  la frontal).
- Botón **🔄 Cámara: Frontal/Trasera** en caliente durante la partida,
  también en el PvP, con la cámara actual en la etiqueta; al cambiar en
  el PvP se **recalibra**. Si la nueva cámara falla se reabre la anterior.
- **Trasera sin espejo** y landmarks sin invertir; frontal en espejo con
  landmarks invertidos para coincidir con lo que ves. Al cambiar se
  reinicia el tracking para no arrastrar velocidades falsas.

## Novedades: bot Fácil/Difícil y PvP horizontal/vertical

- **Modo A**: selector **Fácil/Difícil** (aviso 1,6 s vs 1 s), telegraph
  exagerado sostenido con extremidad en rojo + anillo, aviso con
  golpe/lado/flecha/barra de tiempo, tono distinto puño/patada, esquiva
  con la mano hacia la flecha o bloqueo con palma permisivo, botones
  táctiles y flechas del teclado.
- **Modo B**: selector **Horizontal/Vertical** antes de calibrar y botón
  **Vista** en pausa que recalibra; vertical con mitades apiladas
  (J1 arriba, J2 abajo) y cámara 9:16. Sin pantalla obligatoria de girar,
  solo aviso no bloqueante.

## Novedades: PvP rehecho (pantalla partida)

- **Detección estricta** (pose 0.5, frente/torso entero, mitades fijas,
  duplicados/solapamientos rechazados congelando identidades).
- **Pantalla partida**: rival de frente grande en tu mitad + ventanita «TÚ».
- **Puñetazo con vuelo de 400 ms** y aviso ¡ESQUIVA! (agacharse/guardia).

## Novedades: anti-fantasma, reconocimiento y skins

- **Anti-movimientos-fantasma**: un golpe solo cuenta con trayectoria lineal,
  rápida y sostenida (~100-300 ms) con desplazamiento real. Zona muerta
  anti-temblor, gesto estable varios frames, manos seguidas por identidad y
  rearmado tras frenar/volver a guardia. Estela gris = ruido, dorada = lineal.
  El bot está más calmado en reposo y avisa echando el brazo atrás.
- **Reconocimiento de jugadores (PvP)**: botones «Seleccionar J1/J2», tocas a
  la persona y la app aprende su firma (proporciones corporales + color de la
  ropa del torso, sin reconocimiento facial), con % de confianza, intercambiar
  identidades y recalibrar.
- **Skins**: muñeco articulado, Tung Tung Sahur con bate, Pedro Sánchez,
  Santiago Abascal, Conor McGregor y Jon Jones. Selector para el bot del
  Modo A, selectores en vivo J1/J2 en el PvP (defecto Pedro vs Abascal) y
  **Modo C · Marioneta por landmarks** con demo sin cámara.

### Atribución de fotos de skins (Wikimedia Commons)

- Pedro Sánchez: retrato oficial, © Pool Moncloa / La Moncloa (atribución),
  `assets/skins/pedro-head.png`, recortado del original
  «Pedro Sánchez Pérez-Castejón (Oficial) (cropped).jpg».
- Santiago Abascal: Vox España, CC0, `assets/skins/abascal-head.png`,
  recortado de «Santiago Abascal portrait.jpg».
- Conor McGregor: © Russian Presidential Press and Information Office
  (Kremlin.ru), CC BY 4.0, `assets/skins/mcgregor-head.png`, recortado de
  «Conor McGregor 2018.jpg».
- Jon Jones: © K.O. Artist Sports, CC BY 3.0
  (https://creativecommons.org/licenses/by/3.0),
  `assets/skins/jones-head.png`, recortado de
  «Jon Jones being interviewed.png» (2017).
