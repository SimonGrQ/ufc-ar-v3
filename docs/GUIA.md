# UFC AR explicado paso a paso (y cómo subirlo a GitHub)

> Para leer sin agobio: lee solo los títulos y las frases en **negrita**. El resto es detalle para cuando quieras profundizar. Cada sección termina con una idea que te llevas.

---

## 0. La idea en una frase

**La cámara graba → una red neuronal convierte cada frame en puntos (landmarks) → reglas geométricas sencillas convierten esos puntos en "golpe / bloqueo / esquiva" → un motor de combate aplica daño → Three.js y un canvas 2D dibujan el resultado encima del vídeo.**

No hay servidor. No hay backend. Todo corre en el navegador del móvil. Ningún frame sale del dispositivo: lo único que se descarga de internet son las librerías (Three.js, MediaPipe) y los pesos de los modelos.

Analogía: es como tu trabajo con IMUs en el Cajal. Allí: sensor → señal cruda → filtrado → features (RMSE, correlación, DTW) → decisión. Aquí: cámara → píxeles → red neuronal → landmarks → features (velocidad de la muñeca, dedos extendidos) → decisión (¿ha golpeado?). Cambia el sensor, el pipeline es el mismo.

**Idea que te llevas:** computer vision moderna = una red que te da números útiles + tu lógica encima. Casi nunca escribes la red; la consumes.

---

## 1. Las capas de la pantalla (index.html)

La pantalla del juego son 4 capas apiladas, como hojas transparentes:

1. `<video id="camera-video">` — el vídeo de la cámara, a pantalla completa. Esto es el "AR": no es realidad aumentada con anclaje 3D real (eso sería WebXR, que Safari/iOS no soporta bien), es *camera passthrough*: vídeo real de fondo + cosas dibujadas encima.
2. `<canvas id="gl">` — lienzo WebGL donde Three.js dibuja el bot 3D. Tiene fondo transparente (`alpha: true`), por eso se ve el vídeo detrás.
3. `<canvas id="overlay">` — lienzo 2D para dibujos rápidos: esqueletos del PvP, círculos de impacto, números de daño.
4. HUD en HTML/CSS — barras de vida/stamina, temporizador, mensajes. HTML normal posicionado encima.

**Idea que te llevas:** separar capas por tecnología (vídeo / 3D / 2D / UI) es lo que hace que todo sea simple. Cada capa solo sabe hacer una cosa.

---

## 2. Abrir la cámara (js/camera.js)

Paso a paso cuando pulsas "Jugar con cámara":

1. Se comprueba `window.isSecureContext`. **La cámara solo funciona en HTTPS o en localhost.** Por eso abrir el `index.html` con doble clic (`file://`) no funciona, y por eso GitHub Pages (HTTPS gratis) es perfecto para esto.
2. Se llama a `navigator.mediaDevices.getUserMedia({ video: { facingMode, width: {ideal: 1280}, height: {ideal: 720}, frameRate: {ideal: 30, max: 30} }, audio: false })`.
   - `facingMode: 'user'` = cámara frontal (PvP). `'environment'` = trasera (modo bot, para ver tu mano y tu habitación).
   - `ideal` significa "si puedes": si el móvil no da 1280×720, da lo que tenga sin fallar.
3. El stream se conecta al `<video>` con `video.srcObject = stream` y `video.play()`.
4. Si es frontal, se espeja con CSS (`transform: scaleX(-1)`) para que se sienta como un espejo. Ojo: esto luego obliga a corregir las coordenadas (sección 4).
5. Los errores tienen nombre y se traducen a español: `NotAllowedError` (permiso denegado), `NotFoundError` (sin cámara), `NotReadableError` (cámara ocupada por otra app), `OverconstrainedError` (configuración imposible). **En la versión reparada de la app**, si falla con una configuración, reintenta con restricciones más simples antes de rendirse.

**Idea que te llevas:** `getUserMedia` es LA API de cámara en web. Todo proyecto de visión en navegador empieza ahí.

---

## 3. Los modelos de visión (js/vision.js)

Aquí está la "inteligencia". Se usa **MediaPipe Tasks Vision** de Google: modelos preentrenados, pequeños y rápidos, pensados para correr en el dispositivo.

- **HandLandmarker**: detecta hasta 2 manos y devuelve **21 landmarks por mano** (muñeca, nudillos, puntas de dedos...). Cada landmark es `{x, y, z}` con x,y normalizados en [0,1] respecto al frame.
- **PoseLandmarker** (versión *lite*, la más ligera): detecta hasta 2 personas (`numPoses: 2`) y devuelve **33 landmarks por persona** (nariz=0, hombros=11/12, muñecas=15/16, caderas=23/24...).

Cómo se carga, en orden:

1. `import()` dinámico del bundle desde CDN (jsDelivr), versión fijada `0.10.14`. Fijar versión = que mañana no se rompa solo.
2. `FilesetResolver.forVisionTasks(wasm)` carga el runtime WebAssembly: el motor que ejecuta la red en el navegador.
3. `HandLandmarker.createFromOptions(...)` descarga el archivo `.task` (los pesos) desde Google Storage y crea el detector con `runningMode: 'VIDEO'` (optimizado para frames consecutivos, reutiliza el tracking entre frames en vez de detectar desde cero) y `delegate: 'GPU'`. Si la GPU falla, se reintenta con `'CPU'`. **En la versión reparada** además hay timeout y CDN alternativo.
4. Solo se carga el modelo que necesita el modo elegido (manos o poses), no los dos. Menos descarga, arranque más rápido.

En cada frame: `detectForVideo(video, performance.now())`. El timestamp importa: el modelo espera tiempos crecientes para su tracking interno.

**Idea que te llevas:** un "modelo de visión" aquí no clasifica imágenes; hace **regresión de puntos clave** (keypoint detection). La red aprendió de millones de manos/cuerpos etiquetados dónde está cada articulación. Tú recibes coordenadas limpias y programas geometría.

---

## 4. De píxeles a números útiles: espejo, suavizado y velocidad

Los landmarks crudos tienen tres problemas, y `vision.js` los resuelve:

1. **Espejo**: si el vídeo se muestra espejado, un punto que el modelo ve en x=0.2 se ve en pantalla en x=0.8. Corrección: `x = 1 - x`. Sin esto, golpearías a la izquierda y el juego creería que golpeas a la derecha.
2. **Ruido (jitter)**: los landmarks tiemblan unos píxeles aunque no te muevas. Se aplica un **filtro EMA** (media móvil exponencial), igual que filtrar una señal de IMU:
   `suavizado = anterior + (nuevo - anterior) * alpha`, con alpha=0.55 (manos) y 0.5 (poses). Alpha alto = responde rápido pero tiembla; alpha bajo = suave pero con retardo. Es el clásico compromiso latencia/ruido.
3. **Velocidad**: un golpe no es una posición, es un movimiento rápido. Se calcula por diferencias finitas: `v = (posición_suavizada - posición_anterior) / dt`, en unidades de "pantallas por segundo" (como las coordenadas están en [0,1], v=1 significa cruzar toda la pantalla en 1 segundo). Si pasan más de 300 ms sin detección, se resetea para no inventar velocidades gigantes al reaparecer la mano.

**Idea que te llevas:** esto es procesado de señal puro, tu terreno. Landmark = señal; EMA = filtro paso bajo; velocidad = derivada. La derivada amplifica el ruido, por eso se suaviza antes de derivar.

---

## 5. Modo A: tu mano contra el bot

### 5.1 ¿Qué gesto estás haciendo? (classifyHand en js/combat.js)

Sin otra red neuronal: **geometría**. Para cada dedo (índice, medio, anular, meñique) se compara la distancia de la punta a la muñeca contra la distancia de la articulación intermedia (PIP) a la muñeca:

- Si `dist(punta, muñeca) > dist(PIP, muñeca) * 1.08` → dedo extendido. (El 1.08 es un margen para no dudar en el límite.)
- Solo índice extendido → `finger` (finger jab).
- 3 o más extendidos → `palm` (golpe de palma; y si la palma está quieta, velocidad < 0.35, cuenta como **bloqueo**).
- 1 o ninguno → `fist` (puñetazo).

Esto se llama *heurística* o sistema basado en reglas. Funciona porque el gesto es simple y los landmarks son buenos. Un clasificador aprendido (p. ej. un MLP sobre los 21 puntos) sería el siguiente nivel si quisieras más gestos.

### 5.2 ¿Ha impactado? (evaluateStrike)

Un golpe cuenta si cumple **dos** condiciones a la vez:

1. **Velocidad suficiente**: cada ataque tiene `minSpeed` (puño 0.9, palma 0.7, dedo 0.6 pantallas/s). Mover la mano despacio hasta el bot no es golpear.
2. **Posición dentro de una zona**: el bot tiene dos círculos invisibles en pantalla — cabeza (centro ≈ (0.5+offset, 0.30), radio 0.115) y torso (≈ (0.5+offset, 0.52), radio 0.17). El punto que se comprueba es el nudillo central (landmark 9) o la punta del índice (landmark 8) para el finger jab. Si `distancia(punto, centro) <= radio` → impacto.

Además hay **cooldown** por mano (0.22–0.35 s) para que un solo puñetazo no cuente 10 veces en 10 frames, y si pegas rápido al aire cuenta como golpe lanzado y fallado (para las estadísticas de precisión).

### 5.3 El bot (js/bot.js)

- **Cuerpo**: construido por código con primitivas de Three.js (cápsulas para torso/brazos/piernas, esfera para la cabeza, guantes rojos). Sin modelos 3D descargados: cero problemas de licencias y cero peso. Las articulaciones son `Group` (pivotes) anidados: hombro → codo → guante, como un esqueleto de verdad. Animarlo = rotar pivotes según el estado.
- **Cerebro**: una **máquina de estados finita**: `guard | jab | cross | kick | dodge | block | stunned | ko`. En guardia se balancea y se desplaza lateralmente al azar; cada cierto tiempo (según dificultad) ataca con *telegraph* (aviso visual de ~0.55 s antes de que el golpe "conecte", para que puedas bloquear reaccionando, como en los juegos de lucha de verdad).
- **Reacción a tus golpes**: al detectar tu impacto, tira un dado: en normal, 22% esquiva (se aparta y las zonas se mueven con él), 30% bloquea (daño ×0.25), resto recibe. En difícil: 38%/48% y pega más fuerte y más a menudo.
- **Daño**: `daño = base * bonusVelocidad * bonusZona`, donde pegar más rápido pega más (bonus hasta ×1.8) y a la cabeza ×1.35. Todo en `applyHit` (combat.js), junto a stamina, combos (golpes encadenados en <2.5 s) y estadísticas.

### 5.4 Rondas (clase Match en combat.js)

Máquina de rondas compartida por ambos modos: KO si alguien llega a 0 de vida; si se acaba el tiempo, gana la ronda quien tenga más vida (o más daño infligido si empatan); 4 s de descanso, se restaura vida/stamina, siguiente ronda; al final, decisión por rondas ganadas.

**Idea que te llevas:** el juego entero es "puntos + umbrales + máquinas de estados". La parte de IA de verdad (la red) es una librería; el diseño del juego es lógica clásica.

---

## 6. Modo B: PvP 1 vs 1 en el mismo móvil

Mismo pipeline, cambiando manos por cuerpos:

1. **Calibración (3 s)**: con las dos personas en cuadro, se asigna Jugador 1 = el de la izquierda en pantalla, Jugador 2 = el de la derecha (ordenando por el centro de caderas). Se guarda la altura de la nariz de cada uno como referencia (*baseline*) para detectar agachadas después. **En la versión reparada**, el temporizador del round no corre hasta detectar a los dos, y hay guías J1/J2 en pantalla.
2. **Identidad entre frames** (trackPlayers): MediaPipe no garantiza que la persona [0] sea siempre la misma. Solución: comparar los centros actuales con los del frame anterior y elegir la asignación (directa o cruzada) con menor distancia total. Es *data association* por vecino más cercano, la idea base de todo tracking (ByteTrack y compañía hacen esto con más sofisticación). Limitación honesta: si os cruzáis, las identidades pueden intercambiarse.
3. **Defensa**: guardia = ambas muñecas a la altura de los hombros o por encima (`isGuarding`, comparando Y; ojo, en imagen la Y crece hacia abajo). Agacharse = la nariz baja más de 0.07 respecto a su baseline (`isDucking`); si te agachas, los golpes a la cabeza hacen daño 0.
4. **Golpe en sombra** (checkShadowHit): tu muñeca (landmarks 15/16) rápida (≥0.85 pantallas/s en el ZIP; umbral más amable en la versión reparada) **y** dentro del círculo de cabeza/torso del rival, cuyos radios escalan con el ancho de sus hombros (así funciona igual de cerca que de lejos: normalización por tamaño corporal, como normalizar por altura en biomecánica). **En la versión reparada** también cuenta cruzar el centro hacia el rival o golpear hacia la cámara, porque exigir entrar físicamente en su zona era demasiado estricto. Cooldown de 0.45 s por muñeca.
5. **Dibujo**: el esqueleto de cada uno se pinta en el canvas 2D uniendo landmarks con líneas (hombro-codo-muñeca, etc.), en cian para P1 y rojo para P2, con etiqueta y escudo si está en guardia. Esto es exactamente lo mismo que hacías dibujando esqueletos sobre el vídeo de UFC, pero en vivo.

**Idea que te llevas:** pose estimation + tracking por proximidad + zonas normalizadas por el cuerpo. Y la lección de diseño: en interacción con visión, los umbrales se ajustan probando con personas reales; el primer valor casi nunca es el bueno (por eso el PvP fallaba y hubo que repararlo).

---

## 7. El bucle principal y el modo demo (js/main.js)

- `requestAnimationFrame(loop)`: el navegador llama a `loop` antes de cada repintado (~60 veces/s). Se calcula `dt` (tiempo desde el frame anterior, limitado a 0.05 s para que un tirón no teletransporte nada) y todo se actualiza en función de `dt`, no de frames: así el juego va igual a 30 que a 60 fps.
- Cada iteración: detectar (manos o poses) → actualizar modo → dibujar overlay → renderizar Three.js.
- **Modo demo sin cámara**: la joya didáctica del proyecto. `syntheticHand()` y `syntheticPose()` fabrican landmarks falsos con el mismo formato que MediaPipe (una mano de 21 puntos según el botón de ataque; dos cuerpos de 33 puntos que golpean al tocar la pantalla). Como los modos solo consumen landmarks, no saben ni les importa si vienen de la red o de un ratón. Eso es **inversión de dependencias** sin llamarlo así: la lógica depende de una interfaz (landmarks), no de la cámara. Por eso se pudo probar el juego sin cámara y por eso los tests existen.
- **Tests** (`tests/combat.test.js`, `npm test`): como `combat.js` es lógica pura (sin DOM, sin cámara, sin Three.js), se prueba en Node en milisegundos: clasificar manos sintéticas, daño, KO, asignación de jugadores... 7/7 en verde.
- **Audio** (js/audio.js): sonidos sintetizados con WebAudio (golpe, bloqueo, campana) sin archivos de audio, más vibración del móvil al recibir.
- **PWA** (manifest + sw.js): instalable en pantalla de inicio; el service worker cachea solo el "cascarón" (HTML/CSS/JS), no los modelos.

**Idea que te llevas:** estructura en módulos con una sola responsabilidad cada uno: `camera` (hardware), `vision` (red + señal), `combat` (reglas puras testeables), `bot` (3D + IA), `mode-*` (orquestación de cada modo), `hud`/`audio` (presentación), `main` (arranque y bucle). Si mañana cambias MediaPipe por YOLO-Pose, solo tocas `vision.js`.

---

## 8. Limitaciones honestas (lo que NO hace)

- No hay anclaje AR real: el bot no está "pegado" a tu mesa; si mueves el móvil, el bot se mueve con la pantalla. WebXR en iOS no lo permite de forma usable hoy.
- La profundidad (z) de los landmarks es relativa y ruidosa: por eso los golpes se juzgan en 2D (posición en pantalla + velocidad), no en 3D real.
- Oclusión: si tu mano tapa tu cara o un jugador tapa al otro, los landmarks se degradan. Es EL problema clásico de pose estimation (lo viste en el clinch del vídeo UFC).
- Los umbrales (velocidades, radios) están ajustados a ojo. Con datos de varias personas se podrían calibrar en serio.

---

## 9. Subirlo a GitHub, paso a paso

### Antes de empezar (una sola vez)

1. Cuenta en github.com (si no tienes).
2. Git instalado: en terminal, `git --version`. Si no está: git-scm.com o, en Mac, `xcode-select --install`.
3. Identidad de Git (solo la primera vez):
   ```
   git config --global user.name "Tu Nombre"
   git config --global user.email "tu@email.com"
   ```
   Usa el mismo email de tu cuenta de GitHub para que los commits se te atribuyan.

### Crear el repositorio en GitHub

4. En github.com: botón **New** (o github.com/new).
5. Nombre: `ufc-ar`. Descripción breve. **Public** (para GitHub Pages gratis y para que sirva de portfolio).
6. **No marques** "Add a README" ni .gitignore ni licencia: el repo debe nacer vacío, porque tu proyecto ya trae su README. (Si lo creas con README, el primer push dará conflicto y tendrás que hacer pull antes; evítalo.)
7. Create repository. GitHub te mostrará una URL tipo `https://github.com/TU_USUARIO/ufc-ar.git`. Cópiala.

### Subir el código desde tu ordenador

8. Descarga el ZIP, descomprímelo y entra en la carpeta del proyecto (la que contiene `index.html`, `js/`, `css/`...). **Ojo:** sube el *contenido* de esa carpeta, no una carpeta dentro de otra, o GitHub Pages no encontrará el `index.html` en la raíz.
9. En terminal, dentro de esa carpeta:
   ```
   git init
   git add .
   git commit -m "UFC AR: dedos vs bot y duelo 2P con MediaPipe"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/ufc-ar.git
   git push -u origin main
   ```
   Qué hace cada uno: `init` crea el repo local; `add .` prepara todos los archivos; `commit` guarda la foto inicial; `branch -M main` nombra la rama principal; `remote add origin` apunta a GitHub; `push -u` sube y deja el enlace hecho para futuros `git push` a secas.
10. Al hacer push te pedirá autenticarte. GitHub ya no acepta tu contraseña normal por HTTPS: o te abre el navegador para autorizar (con Git Credential Manager, lo habitual en Windows/Mac), o usas un **Personal Access Token** (Settings → Developer settings → Personal access tokens) como contraseña. Alternativa cómoda: instalar la CLI oficial `gh` y hacer `gh auth login` una vez.

### Publicarlo como web jugable (GitHub Pages)

11. En el repo: **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main`, carpeta `/ (root)` → Save.**
12. En 1-2 minutos tendrás `https://TU_USUARIO.github.io/ufc-ar/`. Como es HTTPS, **la cámara funcionará en el móvil** abriendo ese enlace en Safari/Chrome. Ese enlace es el que puedes poner en tu CV/LinkedIn.

### Buenas prácticas mínimas para que parezca proyecto serio

13. Añade un `.gitignore` con `node_modules/` y `.DS_Store` (aunque hoy no haya node_modules, es costumbre).
14. En el README: qué es, GIF o captura, cómo jugar, cómo correrlo en local (`python3 -m http.server 8000` y abrir `http://localhost:8000`), stack y limitaciones. Ya trae base; añade una captura tuya jugando.
15. Topics del repo (rueda dentada junto a "About"): `computer-vision`, `mediapipe`, `threejs`, `pose-estimation`, `hand-tracking`, `pwa`. Ayuda a que lo encuentren.
16. Licencia: si quieres que otros puedan usarlo, añade MIT (Add file → Create new file → nombre `LICENSE` → GitHub te ofrece la plantilla). Sin licencia, por defecto nadie puede reutilizarlo legalmente. Tú decides.
17. Flujo de trabajo futuro: cada cambio, `git add .` → `git commit -m "qué cambié"` → `git push`. Pages se actualiza solo. Mensajes de commit que expliquen el porqué, no "cambios".

### Aviso importante sobre versiones

El ZIP contiene la versión original del proyecto. Las reparaciones de cámara y PvP se aplicaron a la app jugable dentro de Muse. Antes de publicar el repo como "la versión que funciona", conviene sincronizar esos arreglos al proyecto del ZIP (reintentos de cámara, fallback J1/J2, umbrales del PvP). Pídemelo y te dejo el ZIP actualizado y listo para subir.

---

## 10. Si quieres seguir aprendiendo con este proyecto

Experimentos pequeños, en orden de dificultad:

1. Cambia los umbrales (`minSpeed`, radios de zona, alpha del EMA) y siente cómo cambia el juego. Es calibrar un sistema de visión con las manos.
2. Dibuja los 21 landmarks de la mano en el overlay (como el esqueleto del PvP). Ver los puntos es entender el modelo.
3. Añade un gesto nuevo con reglas (p. ej. "pistola" = índice+pulgar) y su ataque.
4. Registra velocidades de golpe y grafícalas: tu yo de señales biomédicas va a reconocer el patrón.
5. Sustituye `classifyHand` por un MLP entrenado por ti con landmarks etiquetados (grabas ejemplos de cada gesto, entrenas en Python, exportas pesos, infieres en JS). Ahí ya es ML tuyo de principio a fin.
