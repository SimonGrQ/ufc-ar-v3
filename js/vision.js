// Capa de visión: MediaPipe Tasks Vision en el dispositivo (ningún frame sale del móvil).
// URLs verificadas el 22-12-2026 (HTTP 200): paquete npm fijado y modelos oficiales de Google.
export const MEDIAPIPE = {
  // Dos CDN equivalentes: si jsDelivr falla o tarda, se reintenta con unpkg.
  cdns: [
    { bundle: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',
      wasm: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm' },
    { bundle: 'https://unpkg.com/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',
      wasm: 'https://unpkg.com/@mediapipe/tasks-vision@0.10.14/wasm' },
  ],
  handModel: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  poseModel: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
};

// Mapea un landmark normalizado del frame de cámara a coordenadas de pantalla
// teniendo en cuenta el recorte de `object-fit: cover`: en vertical, los lados
// del frame quedan fuera y sin esto el esqueleto sale desplazado/desencuadrado.
// vw/vh = tamaño del frame; dw/dh = tamaño mostrado del <video>.
export function mapCoverPoint(point, vw, vh, dw, dh) {
  if (!vw || !vh || !dw || !dh) return { ...point };
  const scale = Math.max(dw / vw, dh / vh);
  const rw = vw * scale, rh = vh * scale;
  return {
    ...point,
    x: ((dw - rw) / 2 + point.x * rw) / dw,
    y: ((dh - rh) / 2 + point.y * rh) / dh,
  };
}

const withTimeout = (promise, ms, label) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout cargando ${label}`)), ms)),
]);

class Smoother {
  constructor(alpha = 0.55) { this.alpha = alpha; this.prev = new Map(); }
  // Devuelve landmarks suavizados (EMA) y velocidad por índice (unidades/s normalizadas).
  process(key, landmarks, nowMs) {
    const prev = this.prev.get(key);
    if (!prev || nowMs - prev.t > 300) {
      const copy = landmarks.map(p => ({ x: p.x, y: p.y, z: p.z ?? 0, visibility: p.visibility }));
      this.prev.set(key, { t: nowMs, points: copy });
      return { landmarks: copy, velocities: copy.map(() => ({ x: 0, y: 0, z: 0 })) };
    }
    const dt = Math.max(1, nowMs - prev.t) / 1000;
    const velocities = [], smoothed = [];
    for (let i = 0; i < landmarks.length; i++) {
      const p = landmarks[i], q = prev.points[i] || p;
      // Zona muerta anti-temblor: micro-movimientos <0.004 se ignoran.
      const dx = Math.abs(p.x - q.x) < 0.004 ? 0 : (p.x - q.x) * this.alpha;
      const dy = Math.abs(p.y - q.y) < 0.004 ? 0 : (p.y - q.y) * this.alpha;
      const s = { x: q.x + dx, y: q.y + dy, z: p.z ?? 0, visibility: p.visibility };
      smoothed.push(s);
      velocities.push({ x: (s.x - q.x) / dt, y: (s.y - q.y) / dt, z: ((p.z ?? 0) - (q.z ?? 0)) / dt });
    }
    this.prev.set(key, { t: nowMs, points: smoothed });
    return { landmarks: smoothed, velocities };
  }
  reset() { this.prev.clear(); }
}

export class Vision {
  constructor() {
    this.handLandmarker = null;
    this.poseLandmarker = null;
    this.handSmoother = new Smoother();
    this.poseSmoother = new Smoother(0.5);
    this.lastVideoTime = -1;
    this.handIds = []; // centros previos para seguir manos por identidad
    this.poseIds = [];
  }
  // Reordena detecciones para que el índice sea identidad estable (vecino más cercano al centro previo).
  orderByIdentity(items, centers, prevKey) {
    const prev = this[prevKey];
    if (!prev.length || items.length < 2) { this[prevKey] = centers; return items.map((it,i)=>({it,id:i})); }
    const used = new Set(); const out = [];
    // Asignación voraz por distancia mínima global.
    const pairs=[];
    prev.forEach((pc,id)=>centers.forEach((c,j)=>pairs.push({d:Math.hypot(pc.x-c.x,pc.y-c.y),id,j})));
    pairs.sort((a,b)=>a.d-b.d);
    const assign=new Map();
    for(const pr of pairs){ if(!assign.has(pr.id)&&!used.has(pr.j)){assign.set(pr.id,pr.j);used.add(pr.j);} }
    items.forEach((it,j)=>{ const id=[...assign.entries()].find(([,jj])=>jj===j)?.[0] ?? j; out.push({it,id}); });
    const next=[]; out.forEach(({id},j)=>next[id]=centers[j]); this[prevKey]=next;
    return out;
  }
  async init({ hands = false, poses = false } = {}) {
    if ((!hands || this.handLandmarker) && (!poses || this.poseLandmarker)) return;
    let lastError = null;
    // Reintentos: CDN principal -> CDN alternativo; en cada uno, GPU -> CPU.
    for (const cdn of MEDIAPIPE.cdns) {
      try {
        const vision = await withTimeout(import(/* @vite-ignore */ cdn.bundle), 20000, 'MediaPipe');
        const fileset = await withTimeout(vision.FilesetResolver.forVisionTasks(cdn.wasm), 20000, 'wasm de MediaPipe');
        const make = async (Task, model, extra) => {
          const base = { baseOptions: { modelAssetPath: model, delegate: 'GPU' }, runningMode: 'VIDEO', ...extra };
          try { return await withTimeout(Task.createFromOptions(fileset, base), 25000, 'modelo de visión'); }
          catch {
            base.baseOptions.delegate = 'CPU';
            return withTimeout(Task.createFromOptions(fileset, base), 25000, 'modelo de visión (CPU)');
          }
        };
        if (hands && !this.handLandmarker)
          this.handLandmarker = await make(vision.HandLandmarker, MEDIAPIPE.handModel, {
            numHands: 2,
            minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4,
          });
        if (poses && !this.poseLandmarker)
          this.poseLandmarker = await make(vision.PoseLandmarker, MEDIAPIPE.poseModel, {
            numPoses: 2,
            // Umbrales estrictos (0.5): mejor perder un frame que inventar una
            // persona o duplicarla; la calidad/mitades se validan en combat.js
            // (strictDuelPair) y los duplicados se filtran en detectPoses.
            minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
          });
        return;
      } catch (err) {
        lastError = err; // prueba el siguiente CDN
      }
    }
    throw lastError || new Error('No se pudieron cargar los modelos de visión');
  }
  // Al cambiar de cámara (frontal<->trasera) el encuadre salta: se olvida el
  // suavizado y las identidades previas para no arrastrar velocidades falsas.
  resetTracking() {
    this.handSmoother.reset();
    this.poseSmoother.reset();
    this.handIds = [];
    this.poseIds = [];
    this.lastVideoTime = -1;
  }
  // Aplica espejo (si toca) + mapeo cover a una lista de landmarks.
  // mirror solo con frontal (vídeo en espejo); con trasera los landmarks van
  // tal cual, sin invertir x.
  toScreen(video, landmarks, mirror) {
    const dw = video.clientWidth || innerWidth, dh = video.clientHeight || innerHeight;
    return landmarks.map(p => mapCoverPoint(mirror ? { ...p, x: 1 - p.x } : p,
      video.videoWidth, video.videoHeight, dw, dh));
  }
  // mirror=true cuando la cámara frontal se muestra espejada: se invierte x para
  // que los landmarks coincidan con lo que el jugador ve en pantalla.
  detectHands(video, mirror) {
    if (!this.handLandmarker || video.readyState < 2) return [];
    const now = performance.now();
    const result = this.handLandmarker.detectForVideo(video, now);
    const rawHands = result.landmarks || [];
    const centers = rawHands.map(lm => { const p=this.toScreen(video,[lm[9]],mirror)[0]; return p; });
    return this.orderByIdentity(rawHands, centers, 'handIds').map(({it:lm,id}) => {
      const i = rawHands.indexOf(lm);
      const pts = this.toScreen(video, lm, mirror);
      const { landmarks, velocities } = this.handSmoother.process(`hand${id}`, pts, now);
      return { landmarks, velocities, id, handedness: result.handedness?.[i]?.[0]?.categoryName || '' };
    });
  }
  detectPoses(video, mirror) {
    if (!this.poseLandmarker || video.readyState < 2) return [];
    const now = performance.now();
    const result = this.poseLandmarker.detectForVideo(video, now);
    // Con confianzas bajas a veces la misma persona sale dos veces: si dos
    // poses tienen el centro de caderas casi en el mismo sitio, quédate una.
    const raw = result.landmarks || [];
    const deduped = raw.filter((lm, i) => !raw.some((other, j) => j < i &&
      Math.hypot((lm[23].x + lm[24].x - other[23].x - other[24].x) / 2,
                 (lm[23].y + lm[24].y - other[23].y - other[24].y) / 2) < 0.12));
    const centers = deduped.map(lm => this.toScreen(video,[{x:(lm[23].x+lm[24].x)/2,y:(lm[23].y+lm[24].y)/2}],mirror)[0]);
    return this.orderByIdentity(deduped, centers, 'poseIds').map(({it:lm,id}) => {
      const pts = this.toScreen(video, lm, mirror);
      const { landmarks, velocities } = this.poseSmoother.process(`pose${id}`, pts, now);
      return { landmarks, velocities, id };
    });
  }
}

// ---- Landmarks sintéticos para el modo demo sin cámara ----
export function syntheticHand(point, type = 'fist') {
  const ext = { fist: [0, 0, 0, 0], palm: [1, 1, 1, 1], finger: [1, 0, 0, 0] }[type] || [0, 0, 0, 0];
  const lm = Array.from({ length: 21 }, () => ({ x: point.x, y: point.y + 0.12 }));
  [[6, 8, -0.03], [10, 12, -0.01], [14, 16, 0.01], [18, 20, 0.03]].forEach(([pip, tip, dx], i) => {
    lm[pip] = { x: point.x + dx, y: point.y + 0.02 };
    lm[tip] = ext[i] ? { x: point.x + dx, y: point.y - 0.09 } : { x: point.x + dx, y: point.y + 0.07 };
  });
  lm[0] = { x: point.x, y: point.y + 0.14 };
  return lm;
}

// Pose sintética demo. cy desplaza el cuerpo en vertical (duelo apilado:
// J1 cy=-0.36 arriba, J2 cy=+0.14 abajo aprox.); punchDir: [dx,dy] del golpe.
export function syntheticPose(cx, { punch = 0, guard = true, duck = 0, t = 0, cy = 0, punchDir = null } = {}) {
  const bob = Math.sin(t * 3 + cx * 10) * 0.006;
  const headY = 0.24 + cy + duck * 0.12 + bob;
  const lm = Array.from({ length: 33 }, () => ({ x: cx, y: 0.65 + cy }));
  lm[0] = { x: cx, y: headY };
  lm[11] = { x: cx - 0.07, y: 0.38 + cy + duck * 0.06 }; lm[12] = { x: cx + 0.07, y: 0.38 + cy + duck * 0.06 };
  const dir = punchDir || [cx < 0.5 ? 1 : -1, 0];
  lm[15] = { x: cx - 0.05 + dir[0] * punch * 0.34, y: (guard ? 0.32 : 0.55) + cy + dir[1] * punch * 0.34 };
  lm[16] = { x: cx + 0.05, y: (guard ? 0.32 : 0.55) + cy };
  lm[13] = { x: cx - 0.1, y: 0.5 + cy }; lm[14] = { x: cx + 0.1, y: 0.5 + cy };
  lm[23] = { x: cx - 0.05, y: 0.62 + cy }; lm[24] = { x: cx + 0.05, y: 0.62 + cy };
  lm[25] = { x: cx - 0.07, y: 0.82 + cy }; lm[26] = { x: cx + 0.07, y: 0.82 + cy };
  lm[27] = { x: cx - 0.08, y: 0.98 + cy }; lm[28] = { x: cx + 0.08, y: 0.98 + cy };
  return lm;
}
