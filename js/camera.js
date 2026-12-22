// Capa de cámara: getUserMedia con cadena de reintentos y errores claros en español.
// Si la configuración pedida falla (resolución/facing no admitidos, cámara ocupada…)
// se reintenta con restricciones cada vez más simples antes de rendirse.
export class CameraError extends Error {}

export function cameraSupport() {
  if (!window.isSecureContext)
    return 'La cámara requiere HTTPS o localhost. Sirve la app por HTTPS (ver README) o usa el modo demo sin cámara.';
  if (!navigator.mediaDevices?.getUserMedia)
    return 'Este navegador no permite acceder a la cámara (getUserMedia no disponible). Prueba en Safari o Chrome actualizados, o usa el modo demo sin cámara.';
  return null;
}

// Estado del permiso para mostrarlo en el menú. Safari no siempre soporta
// navigator.permissions.query({name:'camera'}): en ese caso devolvemos 'unknown'
// sin romper nada. onChange (opcional) se llama si el usuario cambia el permiso.
export async function cameraPermissionState(onChange) {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    const status = await navigator.permissions.query({ name: 'camera' });
    if (onChange) status.onchange = () => onChange(status.state);
    return status.state; // 'granted' | 'denied' | 'prompt'
  } catch {
    return 'unknown';
  }
}

const PERMISSION_STEPS =
  'Si no te ha aparecido la ventana de permiso, puede que el contenedor de la app la esté bloqueando: abre esta misma página en Safari (iPhone/Mac) o Chrome (Windows/Android) y acepta el permiso allí. ' +
  'iPhone: Ajustes → Safari → Cámara → Permitir (y recarga la página). ' +
  'Mac: Ajustes del Sistema → Privacidad y seguridad → Cámara → activa tu navegador. ' +
  'Windows: Configuración → Privacidad y seguridad → Cámara → activa el acceso y tu navegador.';

function describeError(err) {
  const messages = {
    NotAllowedError: `Permiso de cámara denegado o bloqueado. ${PERMISSION_STEPS} O juega el modo demo sin cámara.`,
    SecurityError: `El navegador ha bloqueado la cámara por seguridad (¿página sin HTTPS o dentro de un contenedor sin permiso?). ${PERMISSION_STEPS}`,
    NotFoundError: 'No se ha encontrado ninguna cámara en este dispositivo. Usa el modo demo sin cámara.',
    NotReadableError: 'La cámara está ocupada por otra app o no se puede leer. Cierra otras apps que la usen (videollamadas, cámara) e inténtalo de nuevo.',
    OverconstrainedError: 'La cámara no admite la configuración pedida ni las de reserva. Prueba con la otra cámara o el modo demo.',
    AbortError: 'La apertura de la cámara se ha interrumpido. Inténtalo de nuevo o usa el modo demo.',
  };
  return messages[err?.name] ||
    `No se pudo abrir la cámara (${err?.name || 'error desconocido'}). ${PERMISSION_STEPS} O usa el modo demo sin cámara.`;
}

// Espera a que el vídeo tenga datos reproducibles, con timeout para no colgarse
// si el stream abre pero nunca llegan frames (pasa en algunos contenedores).
function waitForVideo(video, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 2) { resolve(); return; }
    const timer = setTimeout(() => {
      cleanup();
      reject(new CameraError(`La cámara abrió pero no llegan imágenes (timeout). ${PERMISSION_STEPS}`));
    }, timeoutMs);
    const onReady = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new CameraError('Error al reproducir el vídeo de la cámara. Inténtalo de nuevo o usa el modo demo.')); };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', onError);
    };
    // Handlers ANTES de asignar srcObject para no perder el evento.
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('error', onError);
    video._waitCleanup = cleanup;
  });
}

// aspect: 'landscape' (16:9) o 'portrait' (9:16, duelo vertical).
export async function startCamera(video, facingMode = 'user', aspect = 'landscape') {
  const problem = cameraSupport();
  if (problem) throw new CameraError(problem);
  stopCamera(video);

  // Cadena de reintentos: de lo ideal a lo mínimo que cualquier cámara acepta.
  const portrait = aspect === 'portrait';
  const [w1, h1, w2, h2] = portrait ? [720, 1280, 480, 640] : [1280, 720, 640, 480];
  // Primero se exige la cámara elegida (exact) para no abrir la contraria en
  // silencio; solo al final se acepta lo que haya (p. ej. portátil con una sola).
  const attempts = [
    { audio: false, video: { facingMode: { exact: facingMode }, width: { ideal: w1 }, height: { ideal: h1 },
        aspectRatio: { ideal: portrait ? 9 / 16 : 16 / 9 }, frameRate: { ideal: 30, max: 30 } } },
    { audio: false, video: { facingMode: { exact: facingMode }, width: { ideal: w2 }, height: { ideal: h2 } } },
    { audio: false, video: { facingMode } },
    { audio: false, video: true },
  ];

  let lastError = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const ready = waitForVideo(video);
      video.srcObject = stream;
      video.classList.toggle('mirrored', facingMode === 'user');
      await Promise.race([
        video.play(),
        new Promise((_, reject) => setTimeout(() => reject(new CameraError('La cámara no arranca (timeout al reproducir).')), 8000)),
      ]);
      await ready;
      // Si el navegador abrió la cámara contraria y aún quedan intentos que
      // exigen la elegida, se descarta y se sigue probando. En el último
      // intento se acepta la real y se informa de cuál es, para que el espejo
      // y la etiqueta coincidan con la cámara de verdad.
      const actual = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
      if (actual && actual !== facingMode && constraints !== attempts[attempts.length - 1]) {
        stopCamera(video);
        continue;
      }
      const opened = actual === 'user' || actual === 'environment' ? actual : facingMode;
      video.classList.toggle('mirrored', opened === 'user');
      return { stream, facingMode: opened };
    } catch (err) {
      lastError = err;
      stopCamera(video);
      // Permiso denegado/bloqueado: reintentar con otras restricciones no ayuda
      // y solo volvería a pedir permiso. Salimos con el mensaje con pasos.
      if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') break;
      if (err instanceof CameraError && /no llegan imágenes/.test(err.message)) break;
    }
  }
  throw lastError instanceof CameraError ? lastError : new CameraError(describeError(lastError));
}

export function stopCamera(video) {
  if (!video) return;
  // Restauración completa al parar/cambiar de cámara: sin stream, sin espejo
  // de la cámara anterior y sin handlers de espera colgando.
  video._waitCleanup?.();
  video._waitCleanup = null;
  const stream = video.srcObject;
  if (stream) stream.getTracks().forEach(t => t.stop());
  video.srcObject = null;
  video.classList.remove('mirrored');
}
