// Análisis de movimiento puro: sin DOM, sin cámara. Testeable con Node.
// Anti-movimientos-fantasma: un golpe solo cuenta si la trayectoria reciente
// es rápida, recta y sostenida en una misma dirección. Coordenadas
// normalizadas de pantalla: x,y en [0,1], y crece hacia abajo; t en segundos.
// La z (si viene en los landmarks) se ignora: esto analiza el plano de
// pantalla; el golpe hacia la cámara lo cubre checkShadowHit en combat.js.

const DEFAULTS = {
  windowSeconds: 0.3,     // ventana de análisis: últimos 300 ms
  minDuration: 0.09,      // duración mínima de la ventana para fiarse
  minDisplacement: 0.07,  // desplazamiento neto mínimo
  minSpeed: 0.55,         // velocidad media mínima (recorrido/duración)
  minStraightness: 0.82,  // desplazamiento / longitud de trayectoria
  maxJump: 0.18,          // salto máximo entre frames (más = teletransporte)
};

const empty = (reason) => ({
  linear: false, speed: 0, displacement: 0, straightness: 0,
  duration: 0, direction: { x: 0, y: 0 }, reason,
});

// history: [{x, y, z?, t}] con t creciente en segundos. Analiza solo la
// ventana de los últimos 300 ms y devuelve {linear, speed, displacement,
// straightness, duration, direction:{x,y}, reason}. reason es un código:
// 'ok' | 'insufficient-data' | 'short-duration' | 'teleport' |
// 'small-displacement' | 'slow' | 'not-straight' | 'inconsistent-direction'.
// Jitter de mano quieta, zigzag, deriva lenta y pico aislado dan linear=false;
// un puñetazo recto y rápido da linear=true.
export function analyzeMotion(history, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const pts = (history || []).filter(p =>
    p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.t));
  if (pts.length < 2) return empty('insufficient-data');

  const lastT = pts[pts.length - 1].t;
  const win = pts.filter(p => p.t >= lastT - o.windowSeconds - 1e-9);
  if (win.length < 2) return empty('insufficient-data');

  const first = win[0], last = win[win.length - 1];
  const duration = last.t - first.t;
  const dx = last.x - first.x, dy = last.y - first.y;
  const displacement = Math.hypot(dx, dy);
  const direction = displacement > 0
    ? { x: dx / displacement, y: dy / displacement }
    : { x: 0, y: 0 };

  let pathLength = 0, maxSegment = 0, teleport = false;
  let alignedLength = 0, alignedSegments = 0;
  for (let i = 1; i < win.length; i++) {
    const sx = win[i].x - win[i - 1].x, sy = win[i].y - win[i - 1].y;
    const len = Math.hypot(sx, sy);
    pathLength += len;
    if (len > maxSegment) maxSegment = len;
    if (len > o.maxJump) teleport = true;
    // Segmento con movimiento real (sobre el jitter) y alineado con la
    // dirección neta (ángulo <= 60°): cuenta para la consistencia.
    if (len >= 0.006 && displacement > 0 &&
        (sx * direction.x + sy * direction.y) / len >= 0.5) {
      alignedLength += len;
      alignedSegments++;
    }
  }
  const straightness = pathLength > 0 ? displacement / pathLength : 0;
  // Velocidad media sobre el recorrido, no neta: al retraer la mano el
  // desplazamiento neto pasa por cero y parecería frenada yendo rápida.
  const speed = duration > 0 ? pathLength / duration : 0;
  const base = { speed, displacement, straightness, duration, direction };
  const reject = (reason) => ({ linear: false, ...base, reason });

  if (duration < o.minDuration) return reject('short-duration');
  if (teleport) return reject('teleport');
  if (displacement < o.minDisplacement) return reject('small-displacement');
  if (speed < o.minSpeed) return reject('slow');
  if (straightness < o.minStraightness) return reject('not-straight');
  // Dirección consistente: casi todo el recorrido va alineado con la
  // dirección neta, repartido en al menos 3 frames y sin que un único
  // salto domine (eso sería un pico aislado, no un golpe sostenido).
  if (alignedSegments < 3 || alignedLength / pathLength < 0.85 ||
      maxSegment / pathLength > 0.7)
    return reject('inconsistent-direction');
  return { linear: true, ...base, reason: 'ok' };
}

// Sigue un punto (muñeca/mano) frame a frame y decide si su movimiento es un
// golpe lineal. Tras markHit() queda desarmado: no vuelve a dar linear=true
// hasta frenar (speed < rearmSpeed en un push) o volver cerca del punto de
// guardia (setGuard), para que el mismo golpe no cuente dos veces ni la
// retracción a la guardia cuente como golpe nuevo.
export class MotionTracker {
  constructor(opts = {}) {
    this.opts = opts;
    this.rearmSpeed = opts.rearmSpeed ?? 0.25;
    this.guardRadius = opts.guardRadius ?? 0.06;
    this.historySeconds = opts.historySeconds ?? 0.35;
    this.guard = null;
    this.reset();
  }

  // Punto de guardia opcional; setGuard(null) lo borra.
  setGuard(point) {
    this.guard = point && Number.isFinite(point.x) && Number.isFinite(point.y)
      ? { x: point.x, y: point.y } : null;
  }

  // Registra que el golpe lineal actual ya puntuó: desarma hasta rearmar.
  markHit() {
    this.armed = false;
    this._settling = null;
    // La vuelta a guardia solo rearma si antes se salió de ella (si el golpe
    // se registró aún cerca de la guardia, no rearma al instante).
    const last = this.history[this.history.length - 1];
    this._awayFromGuard = !!(this.guard && last &&
      Math.hypot(last.x - this.guard.x, last.y - this.guard.y) > this.guardRadius);
  }

  // Rearmado manual: el siguiente golpe se mide desde el punto actual.
  rearm() {
    this.armed = true;
    this._settling = null;
    const last = this.history[this.history.length - 1];
    this._measureFrom = last ? last.t : -Infinity;
  }

  // Limpia historial y estela y rearma. Conserva el punto de guardia.
  reset() {
    this.history = [];
    this._flags = []; // linear de cada punto del historial, para la estela
    this.armed = true;
    this._awayFromGuard = false;
    this._measureFrom = -Infinity;
    this._settling = null; // 'guard' | 'brake': condición que rearmó, aún vigente
  }

  // Estela reciente [{x, y, linear}] para dibujar: gris si linear=false,
  // dorada si el punto formó parte de un movimiento lineal armado.
  get trail() {
    return this.history.map((p, i) => ({ x: p.x, y: p.y, linear: this._flags[i] }));
  }

  // Añade un punto en tSeconds, guarda 350 ms de historial y devuelve el
  // análisis (con linear ya filtrado por el estado armado/desarmado y el
  // campo extra armed).
  push(point, tSeconds) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        !Number.isFinite(tSeconds))
      return { ...empty('insufficient-data'), armed: this.armed };

    this.history.push({ x: point.x, y: point.y, t: tSeconds });
    this._flags.push(false);
    while (this.history.length && this.history[0].t < tSeconds - this.historySeconds) {
      this.history.shift();
      this._flags.shift();
    }

    // La frenada se juzga con todo el historial; el golpe, solo con lo
    // ocurrido desde el último rearmado (la retracción no contamina).
    const full = analyzeMotion(this.history, this.opts);
    let result;
    if (!this.armed) {
      const distGuard = this.guard
        ? Math.hypot(point.x - this.guard.x, point.y - this.guard.y) : Infinity;
      if (distGuard > this.guardRadius) this._awayFromGuard = true;
      const braked = full.speed < this.rearmSpeed;
      const backToGuard = this._awayFromGuard && distGuard <= this.guardRadius;
      if (braked || backToGuard) {
        // Este push rearma pero no puntúa: volver a la guardia rápido y
        // recto es una retracción, no un golpe nuevo.
        this.armed = true;
        this._measureFrom = tSeconds;
        this._settling = backToGuard ? 'guard' : 'brake';
        result = { ...full, linear: false, reason: 'rearmed', armed: true };
      } else {
        result = { ...full, linear: false, reason: 'disarmed', armed: false };
      }
    } else {
      // Mientras siga en la condición que rearmó (en la guardia o frenado),
      // la línea base avanza con el punto: el golpe nuevo se mide desde
      // donde salga, sin arrastrar el final de la retracción ni la espera.
      if (this._settling === 'guard') {
        if (this.guard &&
            Math.hypot(point.x - this.guard.x, point.y - this.guard.y) <= this.guardRadius)
          this._measureFrom = tSeconds;
        else this._settling = null;
      } else if (this._settling === 'brake') {
        if (full.speed < this.rearmSpeed) this._measureFrom = tSeconds;
        else this._settling = null;
      }
      const measured = this._measureFrom === -Infinity
        ? full
        : analyzeMotion(this.history.filter(p => p.t >= this._measureFrom), this.opts);
      result = { ...measured, armed: true };
    }
    this._flags[this._flags.length - 1] = result.linear;
    return result;
  }
}
