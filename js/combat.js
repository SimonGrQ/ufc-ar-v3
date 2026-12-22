// Lógica de combate pura: sin DOM, sin cámara, sin Three.js. Testeable con Node.
// Coordenadas normalizadas de pantalla: x,y en [0,1], y crece hacia abajo.

export const ATTACKS = {
  fist:   { label: 'Puñetazo',    baseDamage: 9, minSpeed: 0.9, staminaCost: 10, cooldown: 0.35 },
  palm:   { label: 'Golpe de palma', baseDamage: 6, minSpeed: 0.7, staminaCost: 7, cooldown: 0.30 },
  finger: { label: 'Finger jab',  baseDamage: 4, minSpeed: 0.6, staminaCost: 4, cooldown: 0.22 },
  jab:    { label: 'Jab',         baseDamage: 7, minSpeed: 0.8, staminaCost: 8, cooldown: 0.35 },
  cross:  { label: 'Cross',       baseDamage: 11, minSpeed: 0.9, staminaCost: 13, cooldown: 0.5 },
  kick:   { label: 'Patada',      baseDamage: 13, minSpeed: 0.9, staminaCost: 16, cooldown: 0.7 },
};

// Dificultad del bot (Modo A): solo Fácil/Difícil en el menú.
// Fácil: aviso largo (~1,6 s), ataques lentos y flojos, apenas esquiva/bloquea.
// Difícil: aviso corto (~1 s), ataques más fuertes y seguidos, esquiva/bloquea más.
export const BOT_DIFFICULTIES = {
  facil:   { label: 'Fácil',   warningSeconds: 1.6, attackEvery: [3.6, 5.4], damage: 0.65,
             dodgeChance: 0.08, blockChance: 0.10, speed: 0.75 },
  dificil: { label: 'Difícil', warningSeconds: 1.0, attackEvery: [1.7, 2.7], damage: 1.35,
             dodgeChance: 0.42, blockChance: 0.52, speed: 1.3 },
  // Compatibilidad con valores antiguos guardados: Normal = término medio.
  normal:  { label: 'Normal',  warningSeconds: 1.3, attackEvery: [2.6, 4.0], damage: 1.0,
             dodgeChance: 0.22, blockChance: 0.30, speed: 1.0 },
};
export const botDifficulty = (id) => BOT_DIFFICULTIES[id] || BOT_DIFFICULTIES.facil;

// Plan de un ataque del bot: de qué lado viene (en pantalla) y hacia dónde
// hay que esquivar. Jab = brazo izquierdo del bot (tu izquierda) -> esquiva
// a la derecha; cross/patada = lado derecho -> esquiva a la izquierda.
export function botAttackPlan(type) {
  const plans = {
    jab:   { type: 'jab',   side: 'left',  dodgeDir: 1,  arrow: '→', label: 'Jab por tu izquierda' },
    cross: { type: 'cross', side: 'right', dodgeDir: -1, arrow: '←', label: 'Cross por tu derecha' },
    kick:  { type: 'kick',  side: 'right', dodgeDir: -1, arrow: '←', label: 'Patada por tu derecha' },
  };
  return plans[type] || plans.jab;
}

// Defensa del jugador ante el aviso del bot. Permisiva a propósito:
// esquiva si la mano (o botón/flecha) se mueve rápido hacia la flecha
// indicada durante el aviso; bloqueo si hay palma de guardia permisiva.
// Devuelve 'evaded' | 'blocked' | 'hit'.
export function resolveBotDefense({ plan, handVelocityX = 0, dodgeInput = 0, blocking = false } = {}) {
  const dir = plan?.dodgeDir ?? 1;
  if (dodgeInput && Math.sign(dodgeInput) === dir) return 'evaded';
  if (handVelocityX * dir > 0.55) return 'evaded';
  if (blocking) return 'blocked';
  return 'hit';
}

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const speedOf = (v) => Math.hypot(v.x, v.y);

export function createFighter(name) {
  return {
    name, health: 100, stamina: 100, blocking: false, ducking: false,
    combo: 0, maxCombo: 0, lastHitAt: -Infinity,
    stats: { thrown: 0, landed: 0, blocked: 0, damageDealt: 0 },
  };
}

export function regenStamina(fighter, dt, rate = 14) {
  fighter.stamina = Math.min(100, fighter.stamina + rate * dt);
}

// Clasifica la mano a partir de 21 landmarks de MediaPipe HandLandmarker.
// Dedo extendido: la punta está más lejos de la muñeca que la articulación PIP.
export function classifyHand(lm) {
  if (!lm || lm.length < 21) return null;
  const wrist = lm[0];
  const fingers = [ // [punta, pip]
    [8, 6], [12, 10], [16, 14], [20, 18],
  ];
  const extended = fingers.map(([tip, pip]) => dist(lm[tip], wrist) > dist(lm[pip], wrist) * 1.08);
  const count = extended.filter(Boolean).length;
  if (extended[0] && count === 1) return 'finger';
  if (count >= 3) return 'palm';
  if (count <= 1) return 'fist';
  return 'palm';
}

// Zona objetivo circular {x,y,r,part}. Devuelve la zona golpeada o null.
export function evaluateStrike({ point, velocity, type, zones }) {
  const profile = ATTACKS[type];
  if (!profile || !point || !velocity) return null;
  const speed = speedOf(velocity);
  if (speed < profile.minSpeed) return null;
  for (const zone of zones) {
    if (dist(point, zone) <= zone.r) return { zone, speed, type };
  }
  return null;
}

// Aplica daño de un impacto. Devuelve {damage, blocked, ko}.
export function applyHit(attacker, defender, { type, speed = 1, zonePart = 'torso', now = 0 }) {
  const profile = ATTACKS[type] || ATTACKS.jab;
  const speedBonus = Math.min(1.8, 0.7 + speed * 0.45);
  const zoneBonus = zonePart === 'head' ? 1.35 : 1;
  let damage = profile.baseDamage * speedBonus * zoneBonus;
  let blocked = false;
  if (defender.blocking) { damage *= 0.25; blocked = true; defender.stats.blocked++; }
  if (defender.ducking && zonePart === 'head') damage = 0; // esquiva agachándose
  damage = Math.round(damage * 10) / 10;
  defender.health = Math.max(0, defender.health - damage);
  attacker.stamina = Math.max(0, attacker.stamina - profile.staminaCost);
  attacker.stats.landed++;
  attacker.stats.damageDealt += damage;
  if (now - attacker.lastHitAt <= 2.5) attacker.combo++; else attacker.combo = 1;
  attacker.lastHitAt = now;
  attacker.maxCombo = Math.max(attacker.maxCombo, attacker.combo);
  return { damage, blocked, ko: defender.health <= 0 };
}

export function accuracy(fighter) {
  return fighter.stats.thrown ? Math.round((fighter.stats.landed / fighter.stats.thrown) * 100) : 0;
}

// Máquina de rondas: KO, fin de ronda, decisión por vida/daño.
export class Match {
  constructor({ rounds = 3, roundSeconds = 60 } = {}) {
    this.totalRounds = rounds;
    this.roundSeconds = roundSeconds;
    this.round = 1;
    this.timeLeft = roundSeconds;
    this.phase = 'fight'; // fight | roundEnd | finished
    this.winner = null;   // 0 | 1 | 'draw'
    this.roundWins = [0, 0];
    this.restTimer = 0;
  }
  // fighters: [f0, f1]. Devuelve evento: null | 'ko' | 'roundEnd' | 'finished'
  update(dt, fighters) {
    if (this.phase === 'finished') return null;
    if (this.phase === 'roundEnd') {
      this.restTimer -= dt;
      if (this.restTimer <= 0) {
        if (this.round >= this.totalRounds) return this.finishByDecision(fighters);
        this.round++;
        this.timeLeft = this.roundSeconds;
        fighters.forEach(f => { f.health = 100; f.stamina = 100; f.combo = 0; });
        this.phase = 'fight';
        return 'roundStart';
      }
      return null;
    }
    const koIndex = fighters.findIndex(f => f.health <= 0);
    if (koIndex !== -1) {
      this.winner = 1 - koIndex;
      this.phase = 'finished';
      return 'ko';
    }
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      const [a, b] = fighters;
      if (a.health !== b.health) this.roundWins[a.health > b.health ? 0 : 1]++;
      else if (a.stats.damageDealt !== b.stats.damageDealt)
        this.roundWins[a.stats.damageDealt > b.stats.damageDealt ? 0 : 1]++;
      this.phase = 'roundEnd';
      this.restTimer = 4;
      return 'roundEnd';
    }
    return null;
  }
  finishByDecision(fighters) {
    this.phase = 'finished';
    if (this.roundWins[0] !== this.roundWins[1])
      this.winner = this.roundWins[0] > this.roundWins[1] ? 0 : 1;
    else if (fighters[0].stats.damageDealt !== fighters[1].stats.damageDealt)
      this.winner = fighters[0].stats.damageDealt > fighters[1].stats.damageDealt ? 0 : 1;
    else this.winner = 'draw';
    return 'finished';
  }
}

// ---------- Duelo 2P: poses ----------
// Índices MediaPipe Pose: 0 nariz, 11/12 hombros, 15/16 muñecas, 23/24 caderas.
export const POSE = { nose: 0, lShoulder: 11, rShoulder: 12, lWrist: 15, rWrist: 16, lHip: 23, rHip: 24 };

export function poseCenter(lm) {
  return { x: (lm[POSE.lHip].x + lm[POSE.rHip].x) / 2, y: (lm[POSE.lHip].y + lm[POSE.rHip].y) / 2 };
}

// Asigna P1 (izquierda en pantalla) y P2 (derecha) en la calibración.
export function assignPlayers(poses) {
  if (!poses || poses.length < 2) return null;
  const sorted = [...poses].sort((a, b) => poseCenter(a).x - poseCenter(b).x);
  return [sorted[0], sorted[1]];
}

// Mantiene identidad por proximidad al centro anterior. Devuelve [p1, p2] o null.
export function trackPlayers(prevCenters, poses) {
  if (!poses || poses.length < 2 || !prevCenters) return null;
  const centers = poses.map(poseCenter);
  const direct = dist(prevCenters[0], centers[0]) + dist(prevCenters[1], centers[1]);
  const crossed = dist(prevCenters[0], centers[1]) + dist(prevCenters[1], centers[0]);
  return crossed < direct ? [poses[1], poses[0]] : [poses[0], poses[1]];
}

export function poseZones(lm) {
  const shoulderMid = { x: (lm[POSE.lShoulder].x + lm[POSE.rShoulder].x) / 2, y: (lm[POSE.lShoulder].y + lm[POSE.rShoulder].y) / 2 };
  const hipMid = poseCenter(lm);
  const torso = { x: (shoulderMid.x + hipMid.x) / 2, y: (shoulderMid.y + hipMid.y) / 2 };
  const width = Math.max(0.08, dist(lm[POSE.lShoulder], lm[POSE.rShoulder]));
  return [
    { x: lm[POSE.nose].x, y: lm[POSE.nose].y, r: width * 0.55, part: 'head' },
    { x: torso.x, y: torso.y, r: width * 0.95, part: 'torso' },
  ];
}

// Guardia: ambas muñecas a la altura de la cara/hombros o por encima.
export function isGuarding(lm) {
  const shoulderY = Math.min(lm[POSE.lShoulder].y, lm[POSE.rShoulder].y);
  return lm[POSE.lWrist].y <= shoulderY + 0.04 && lm[POSE.rWrist].y <= shoulderY + 0.04;
}

// Agachado respecto a la Y de cabeza calibrada (y crece hacia abajo).
export function isDucking(lm, baselineHeadY) {
  return baselineHeadY != null && lm[POSE.nose].y > baselineHeadY + 0.07;
}

// Golpe en sombra: muñeca rápida que (a) entra en la zona del rival, (b) cruza
// el centro entre ambos jugadores hacia el rival, o (c) golpea hacia la cámara
// (z decrece: la muñeca se acerca) alineada con el rival. Sin contacto real.
// attackerCenter/opponentCenter/prevWrist son opcionales (compatibilidad).
export function checkShadowHit({ wrist, velocity, opponentZones, minSpeed = 0.6,
                                 attackerCenter = null, opponentCenter = null, prevWrist = null,
                                 layout = 'horizontal' }) {
  if (!wrist || !velocity) return null;
  const speed = speedOf(velocity);
  const towardCamera = (velocity.z ?? 0) < -0.6;
  if (speed < minSpeed && !towardCamera) return null;
  const nearestZone = () => opponentZones.reduce((best, z) =>
    (!best || dist(wrist, z) < dist(wrist, best)) ? z : best, null);

  // (a) Dentro de la zona de cabeza/torso del rival.
  for (const zone of opponentZones) {
    if (dist(wrist, zone) <= zone.r) return { zone, speed: Math.max(speed, Math.abs(velocity.z ?? 0)) };
  }
  if (!attackerCenter || !opponentCenter) return null;

  // Eje entre jugadores: x en horizontal (izq/der), y en vertical (arriba/abajo).
  const axis = layout === 'vertical' ? 'y' : 'x';
  const crossAxis = layout === 'vertical' ? 'x' : 'y';
  const dir = Math.sign(opponentCenter[axis] - attackerCenter[axis]) || 1;
  const mid = (attackerCenter[axis] + opponentCenter[axis]) / 2;
  const inBand = opponentZones.some(z => Math.abs(wrist[crossAxis] - z[crossAxis]) <= z.r * 1.6);
  if (!inBand) return null;

  // (b) Cruza el centro hacia el rival con velocidad en esa dirección.
  const crossed = prevWrist
    ? (prevWrist[axis] - mid) * dir < 0 && (wrist[axis] - mid) * dir >= 0
    : (wrist[axis] - mid) * dir >= 0;
  if (crossed && velocity[axis] * dir > minSpeed * 0.6)
    return { zone: nearestZone(), speed };

  // (c) Golpe hacia la cámara alineado horizontalmente con el rival.
  if (towardCamera && Math.abs(wrist.x - opponentCenter.x) < 0.28)
    return { zone: nearestZone(), speed: Math.abs(velocity.z) };

  return null;
}

// ---------- Duelo estricto: calidad, mitades fijas y vuelo de puñetazo ----------
// Calidad de una pose para el PvP: de frente, torso entero en cuadro y
// landmarks clave visibles. Devuelve {ok, score, reason}.
export function poseQuality(lm, layout = 'horizontal') {
  if (!lm || lm.length < 33) return { ok: false, score: 0, reason: 'sin-pose' };
  const key = [POSE.nose, POSE.lShoulder, POSE.rShoulder, POSE.lWrist, POSE.rWrist, POSE.lHip, POSE.rHip];
  for (const i of key) {
    const p = lm[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y))
      return { ok: false, score: 0, reason: 'landmark-ausente' };
    if (p.visibility != null && p.visibility < 0.5)
      return { ok: false, score: 0, reason: 'poca-visibilidad' };
  }
  const shoulderW = Math.abs(lm[POSE.rShoulder].x - lm[POSE.lShoulder].x);
  const hipW = Math.abs(lm[POSE.rHip].x - lm[POSE.lHip].x);
  const shoulderY = (lm[POSE.lShoulder].y + lm[POSE.rShoulder].y) / 2;
  const hipY = (lm[POSE.lHip].y + lm[POSE.rHip].y) / 2;
  const torsoH = hipY - shoulderY;
  const center = poseCenter(lm);
  // De frente: hombros y caderas con anchura real (de perfil colapsan).
  const maxShoulderW = layout === 'vertical' ? 0.62 : 0.42;
  const maxHipW = layout === 'vertical' ? 0.55 : 0.36;
  if (shoulderW < 0.05 || shoulderW > maxShoulderW) return { ok: false, score: 0, reason: 'no-frente' };
  if (hipW < 0.03 || hipW > maxHipW) return { ok: false, score: 0, reason: 'no-frente' };
  // Torso entero: caderas claramente bajo hombros, cabeza sobre hombros.
  // En vertical cada jugador ocupa media pantalla: el torso es más corto en
  // coords normalizadas, pero se sigue exigiendo torso entero y de frente.
  const [minTorsoH, maxTorsoH] = layout === 'vertical' ? [0.07, 0.35] : [0.12, 0.55];
  if (torsoH < minTorsoH || torsoH > maxTorsoH) return { ok: false, score: 0, reason: 'torso-incompleto' };
  if (lm[POSE.nose].y > shoulderY - 0.03) return { ok: false, score: 0, reason: 'cabeza-fuera' };
  // Nariz entre los hombros (de frente), con margen.
  const lo = Math.min(lm[POSE.lShoulder].x, lm[POSE.rShoulder].x) - shoulderW * 0.35;
  const hi = Math.max(lm[POSE.lShoulder].x, lm[POSE.rShoulder].x) + shoulderW * 0.35;
  if (lm[POSE.nose].x < lo || lm[POSE.nose].x > hi) return { ok: false, score: 0, reason: 'no-frente' };
  // Torso dentro del cuadro.
  if (center.x < 0.04 || center.x > 0.96 || shoulderY < 0.05 || hipY > 0.98)
    return { ok: false, score: 0, reason: 'fuera-de-cuadro' };
  const vis = key.reduce((s, i) => s + (lm[i].visibility ?? 1), 0) / key.length;
  const score = Math.round(Math.min(100, vis * 70 + Math.min(30, shoulderW * 120)));
  return { ok: true, score, reason: 'ok' };
}

const torsoBox = (lm) => {
  const xs = [lm[POSE.lShoulder].x, lm[POSE.rShoulder].x, lm[POSE.lHip].x, lm[POSE.rHip].x];
  const ys = [lm[POSE.nose].y, lm[POSE.lHip].y, lm[POSE.rHip].y];
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};

// Pareja estricta del PvP: exactamente un jugador válido en cada mitad.
// Horizontal: J1 centro x en [0.06,0.44], J2 en [0.56,0.94].
// Vertical: mitades apiladas, J1 centro y en [0.06,0.44] (arriba),
// J2 en [0.56,0.94] (abajo). Sin duplicados de la misma persona ni
// solapamiento de torsos. Si no se cumple, ok=false y el modo congela
// identidades/temporizador en vez de reasignar a lo loco.
// Devuelve {ok, pair:[lmJ1,lmJ2]|null, quality:[q1,q2], reason}.
export function strictDuelPair(poses, layout = 'horizontal') {
  const axis = layout === 'vertical' ? 'y' : 'x';
  const list = poses || [];
  if (list.length < 2) return { ok: false, pair: null, quality: [], reason: 'faltan' };
  // Duplicado: dos detecciones de la misma persona (caderas y hombros casi iguales).
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    if (!a?.[23] || !b?.[23]) continue;
    const hipD = dist(poseCenter(a), poseCenter(b));
    const shD = Math.hypot((a[11].x + a[12].x - b[11].x - b[12].x) / 2,
                           (a[11].y + a[12].y - b[11].y - b[12].y) / 2);
    if (hipD < 0.10 && shD < 0.10) return { ok: false, pair: null, quality: [], reason: 'duplicado' };
  }
  const valid = list.map(lm => ({ lm, q: poseQuality(lm, layout), c: lm?.[23] ? poseCenter(lm) : null }))
    .filter(v => v.q.ok && v.c);
  const left = valid.filter(v => v.c[axis] >= 0.06 && v.c[axis] <= 0.44);
  const right = valid.filter(v => v.c[axis] >= 0.56 && v.c[axis] <= 0.94);
  if (!left.length || !right.length)
    return { ok: false, pair: null, quality: valid.map(v => v.q), reason: valid.length < 2 ? 'calidad' : 'mitad' };
  const best = (arr) => arr.sort((a, b) => b.q.score - a.q.score)[0];
  const L = best(left), R = best(right);
  // Solapamiento: torsos que se invaden (centros pegados o cajas muy cruzadas).
  const ba = torsoBox(L.lm), bb = torsoBox(R.lm);
  const lo = axis === 'y' ? 'y0' : 'x0', hi = axis === 'y' ? 'y1' : 'x1';
  const overlap = Math.max(0, Math.min(ba[hi], bb[hi]) - Math.max(ba[lo], bb[lo]));
  const minW = Math.max(0.01, Math.min(ba[hi] - ba[lo], bb[hi] - bb[lo]));
  if (Math.abs(L.c[axis] - R.c[axis]) < 0.20 || overlap / minW > 0.45)
    return { ok: false, pair: null, quality: [L.q, R.q], reason: 'solapados' };
  return { ok: true, pair: [L.lm, R.lm], quality: [L.q, R.q], reason: 'ok' };
}

// Puñetazo en vuelo: tarda flightSeconds (0.4 s) en llegar; durante ese
// tiempo el defensor puede agacharse (esquiva a la cabeza) o subir guardia.
export const PUNCH_FLIGHT_SECONDS = 0.4;
export function createIncomingPunch({ attacker, defender, speed = 1, zonePart = 'head', now = 0, flightSeconds = PUNCH_FLIGHT_SECONDS }) {
  return { attacker, defender, speed, zonePart, launchedAt: now, landsAt: now + flightSeconds };
}
// Resuelve al aterrizar según el estado ACTUAL del defensor.
// Devuelve null si aún vuela; si no {evaded, blocked, damage, ko}.
export function resolveIncomingPunch(punch, attackerFighter, defenderFighter, now) {
  if (!punch || now < punch.landsAt) return null;
  if (defenderFighter.ducking && punch.zonePart === 'head')
    return { evaded: true, blocked: false, damage: 0, ko: false };
  const r = applyHit(attackerFighter, defenderFighter,
    { type: 'jab', speed: punch.speed, zonePart: punch.zonePart, now });
  return { evaded: false, ...r };
}
