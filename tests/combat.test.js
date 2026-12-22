// Tests de la lógica de combate con landmarks sintéticos. Ejecutar: node tests/combat.test.js
import assert from 'node:assert/strict';
import { mapCoverPoint } from '../js/vision.js';
import {
  ATTACKS, createFighter, classifyHand, evaluateStrike, applyHit, accuracy,
  Match, assignPlayers, trackPlayers, poseZones, isGuarding, isDucking, checkShadowHit,
  poseQuality, strictDuelPair, createIncomingPunch, resolveIncomingPunch, PUNCH_FLIGHT_SECONDS,
  BOT_DIFFICULTIES, botDifficulty, botAttackPlan, resolveBotDefense,
} from '../js/combat.js';
import { analyzeMotion, MotionTracker } from '../js/motion.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

// Mano sintética: muñeca en (0.5,0.8); dedos extendidos o cerrados según flags.
function hand({ index = false, middle = false, ring = false, pinky = false } = {}) {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8 }));
  const set = (pip, tip, ext, x) => {
    lm[pip] = { x, y: 0.62 };
    lm[tip] = ext ? { x, y: 0.38 } : { x, y: 0.72 }; // cerrada: punta cerca de la muñeca
  };
  set(6, 8, index, 0.44); set(10, 12, middle, 0.48); set(14, 16, ring, 0.52); set(18, 20, pinky, 0.56);
  return lm;
}

// Pose sintética centrada en cx, con muñecas y cabeza configurables.
function pose(cx, { wristY = 0.35, headY = 0.25 } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: cx, y: 0.6 }));
  lm[0] = { x: cx, y: headY };
  lm[11] = { x: cx - 0.07, y: 0.38 }; lm[12] = { x: cx + 0.07, y: 0.38 };
  lm[15] = { x: cx - 0.05, y: wristY }; lm[16] = { x: cx + 0.05, y: wristY };
  lm[23] = { x: cx - 0.05, y: 0.62 }; lm[24] = { x: cx + 0.05, y: 0.62 };
  return lm;
}

test('classifyHand: puño, palma e índice', () => {
  assert.equal(classifyHand(hand()), 'fist');
  assert.equal(classifyHand(hand({ index: true, middle: true, ring: true, pinky: true })), 'palm');
  assert.equal(classifyHand(hand({ index: true })), 'finger');
  assert.equal(classifyHand(null), null);
});

test('evaluateStrike exige velocidad y proximidad', () => {
  const zones = [{ x: 0.5, y: 0.35, r: 0.13, part: 'head' }];
  assert.ok(evaluateStrike({ point: { x: 0.5, y: 0.35 }, velocity: { x: 1.4, y: 0 }, type: 'fist', zones }));
  assert.equal(evaluateStrike({ point: { x: 0.5, y: 0.35 }, velocity: { x: 0.2, y: 0 }, type: 'fist', zones }), null, 'lento no golpea');
  assert.equal(evaluateStrike({ point: { x: 0.1, y: 0.9 }, velocity: { x: 2, y: 0 }, type: 'fist', zones }), null, 'fuera de zona no golpea');
});

test('applyHit: daño, cabeza, bloqueo, esquiva y combo', () => {
  const a = createFighter('A'), b = createFighter('B');
  const hit = applyHit(a, b, { type: 'fist', speed: 1.5, zonePart: 'head', now: 0 });
  assert.ok(hit.damage > ATTACKS.fist.baseDamage, 'cabeza+velocidad amplifican');
  assert.ok(b.health < 100 && a.stats.landed === 1 && a.combo === 1);
  applyHit(a, b, { type: 'fist', speed: 1.5, zonePart: 'torso', now: 1 });
  assert.equal(a.combo, 2, 'combo dentro de ventana');
  applyHit(a, b, { type: 'fist', speed: 1.5, zonePart: 'torso', now: 10 });
  assert.equal(a.combo, 1, 'combo caduca');
  b.blocking = true;
  const before = b.health;
  const blocked = applyHit(a, b, { type: 'cross', speed: 1.5, zonePart: 'torso', now: 11 });
  assert.ok(blocked.blocked && before - b.health < 5, 'bloqueo reduce daño');
  b.blocking = false; b.ducking = true;
  const ducked = applyHit(a, b, { type: 'jab', speed: 1.5, zonePart: 'head', now: 12 });
  assert.equal(ducked.damage, 0, 'agachado esquiva golpe a la cabeza');
});

test('KO y precisión', () => {
  const a = createFighter('A'), b = createFighter('B');
  b.health = 3; a.stats.thrown = 4;
  const r = applyHit(a, b, { type: 'kick', speed: 2, zonePart: 'head', now: 0 });
  assert.ok(r.ko && b.health === 0);
  assert.equal(accuracy(a), 25);
});

test('Match: KO termina, rondas y decisión', () => {
  const a = createFighter('A'), b = createFighter('B');
  const m = new Match({ rounds: 3, roundSeconds: 60 });
  b.health = 0;
  assert.equal(m.update(0.1, [a, b]), 'ko');
  assert.equal(m.winner, 0);

  const c = createFighter('C'), d = createFighter('D');
  const m2 = new Match({ rounds: 1, roundSeconds: 1 });
  d.health = 60;
  assert.equal(m2.update(1.1, [c, d]), 'roundEnd');
  assert.equal(m2.roundWins[0], 1);
  assert.equal(m2.update(4.1, [c, d]), 'finished');
  assert.equal(m2.winner, 0);
});

test('Duelo: asignación P1/P2 y tracking por proximidad', () => {
  const left = pose(0.3), right = pose(0.7);
  const [p1, p2] = assignPlayers([right, left]);
  assert.ok(p1[0].x < p2[0].x, 'P1 a la izquierda');
  // En el siguiente frame el detector devuelve el orden invertido: identidad estable.
  const left2 = pose(0.32), right2 = pose(0.68);
  const [t1, t2] = trackPlayers([{ x: 0.3, y: 0.62 }, { x: 0.7, y: 0.62 }], [right2, left2]);
  assert.ok(t1[0].x < 0.5 && t2[0].x > 0.5);
  assert.equal(assignPlayers([left]), null, 'con una persona no hay duelo');
});

test('Duelo: zonas, guardia, agachado y golpe en sombra', () => {
  const rival = pose(0.7);
  const zones = poseZones(rival);
  assert.equal(zones[0].part, 'head');
  assert.ok(isGuarding(pose(0.3, { wristY: 0.3 })), 'manos arriba = guardia');
  assert.ok(!isGuarding(pose(0.3, { wristY: 0.7 })), 'manos abajo = sin guardia');
  assert.ok(isDucking(pose(0.3, { headY: 0.38 }), 0.25), 'cabeza baja = agachado');
  assert.ok(!isDucking(pose(0.3), 0.25));
  const hit = checkShadowHit({ wrist: { x: 0.7, y: 0.25 }, velocity: { x: 1.6, y: 0 }, opponentZones: zones });
  assert.ok(hit && hit.zone.part === 'head', 'muñeca rápida en la cabeza puntúa');
  assert.equal(checkShadowHit({ wrist: { x: 0.7, y: 0.25 }, velocity: { x: 0.3, y: 0 }, opponentZones: zones }), null, 'sin velocidad no puntúa');
  // Cruce del centro hacia el rival (sin entrar en su zona) también puntúa.
  const cross = checkShadowHit({
    wrist: { x: 0.52, y: 0.4 }, prevWrist: { x: 0.46, y: 0.4 }, velocity: { x: 1.0, y: 0 },
    opponentZones: zones, attackerCenter: { x: 0.3, y: 0.62 }, opponentCenter: { x: 0.7, y: 0.62 },
  });
  assert.ok(cross, 'cruzar el centro hacia el rival puntúa');
  // Golpe hacia la cámara (z decrece) alineado con el rival.
  const toCam = checkShadowHit({
    wrist: { x: 0.66, y: 0.4 }, velocity: { x: 0.1, y: 0, z: -1.2 },
    opponentZones: zones, attackerCenter: { x: 0.3, y: 0.62 }, opponentCenter: { x: 0.7, y: 0.62 },
  });
  assert.ok(toCam, 'golpe hacia la cámara puntúa');
  // Alejarse del rival no puntúa aunque cruce el centro de vuelta.
  assert.equal(checkShadowHit({
    wrist: { x: 0.52, y: 0.4 }, prevWrist: { x: 0.58, y: 0.4 }, velocity: { x: -1.0, y: 0 },
    opponentZones: zones, attackerCenter: { x: 0.3, y: 0.62 }, opponentCenter: { x: 0.7, y: 0.62 },
  }), null, 'retroceder no puntúa');
});

test('mapCoverPoint: recorte object-fit cover en vertical', () => {
  // Frame 1280x720 mostrado en pantalla vertical 390x844: cover recorta lados.
  const center = mapCoverPoint({ x: 0.5, y: 0.5 }, 1280, 720, 390, 844);
  assert.ok(Math.abs(center.x - 0.5) < 1e-9 && Math.abs(center.y - 0.5) < 1e-9, 'el centro no se mueve');
  const left = mapCoverPoint({ x: 0.3, y: 0.5 }, 1280, 720, 390, 844);
  assert.ok(left.x < 0.3, 'un punto a la izquierda se desplaza hacia fuera (recorte)');
  const same = mapCoverPoint({ x: 0.3, y: 0.4 }, 1280, 720, 1280, 720);
  assert.ok(Math.abs(same.x - 0.3) < 1e-9 && Math.abs(same.y - 0.4) < 1e-9, 'sin recorte no cambia');
});

// Trayectoria sintética: n puntos desde t0, paso dt, posición según fn(i).
const traj = (n, fn, { t0 = 0, dt = 1 / 30 } = {}) =>
  Array.from({ length: n }, (_, i) => ({ ...fn(i), t: t0 + i * dt }));

test('motion: jitter de mano quieta, 0 golpes', () => {
  const tracker = new MotionTracker();
  let hits = 0;
  // Mano quieta en (0.5,0.5) con temblor determinista de ±0.004 a 60 fps.
  for (let i = 0; i < 60; i++) {
    const p = { x: 0.5 + Math.sin(i * 2.7) * 0.004, y: 0.5 + Math.cos(i * 3.9) * 0.004 };
    if (tracker.push(p, i / 60).linear) hits++;
  }
  assert.equal(hits, 0, 'el jitter nunca es lineal');
  assert.ok(tracker.trail.length > 0 && tracker.trail.every(p => !p.linear), 'estela toda gris');
});

test('motion: puñetazo recto y rápido detectado', () => {
  const punch = traj(7, i => ({ x: 0.3 + i * 0.04, y: 0.45 })); // 0.24 en 0.2 s
  const a = analyzeMotion(punch);
  assert.ok(a.linear && a.reason === 'ok', 'recto rápido es lineal');
  assert.ok(Math.abs(a.direction.x - 1) < 1e-9 && Math.abs(a.direction.y) < 1e-9);
  assert.ok(a.straightness > 0.95 && a.speed > 1 && a.displacement >= 0.07);
  const tracker = new MotionTracker();
  const results = punch.map(p => tracker.push(p, p.t));
  assert.ok(results.some(r => r.linear), 'el tracker lo detecta en algún frame');
  assert.ok(tracker.trail.some(p => p.linear), 'estela dorada en el golpe');
});

test('motion: zigzag rechazado', () => {
  // Avanza en x como el puñetazo pero oscilando en y: rápido, no recto.
  const zigzag = traj(15, i => ({ x: 0.3 + i * 0.02, y: i % 2 ? 0.54 : 0.46 }));
  const a = analyzeMotion(zigzag);
  assert.equal(a.linear, false, 'el zigzag no es lineal');
  assert.ok(a.straightness < 0.82, 'la rectitud lo delata');
});

test('motion: teletransporte rechazado', () => {
  // Recto y rápido, pero un frame salta 0.30 (pérdida de tracking).
  const pts = traj(6, i => ({ x: 0.3 + i * 0.03, y: 0.45 }));
  pts.push({ x: 0.75, y: 0.45, t: 6 / 30 });
  const a = analyzeMotion(pts);
  assert.equal(a.linear, false, 'el salto no es lineal');
  assert.equal(a.reason, 'teleport');
});

test('motion: deriva lenta y pico aislado rechazados', () => {
  const drift = traj(10, i => ({ x: 0.3 + i * 0.01, y: 0.45 })); // 0.09 en 0.3 s
  const d = analyzeMotion(drift);
  assert.equal(d.linear, false, 'la deriva lenta no es lineal');
  assert.equal(d.reason, 'slow');
  // Quieta, un frame salta 0.12 y vuelve: pico aislado, no golpe sostenido.
  const spike = traj(12, i => ({ x: i === 8 ? 0.52 : 0.4, y: 0.45 }));
  assert.equal(analyzeMotion(spike.slice(0, 9)).linear, false, 'el pico no es lineal');
  assert.equal(analyzeMotion(spike).linear, false, 'y al volver tampoco');
});

test('motion: rearmado tras frenar, sin doble conteo', () => {
  const tracker = new MotionTracker();
  const dt = 1 / 30;
  let t = 0, x = 0.3;
  const step = (nx) => { x = nx; const r = tracker.push({ x, y: 0.45 }, t); t += dt; return r; };
  // Puñetazo recto: se detecta y se registra el golpe.
  let detected = false;
  for (let i = 0; i < 7; i++) if (step(0.3 + i * 0.04).linear) detected = true;
  assert.ok(detected, 'primer puñetazo detectado');
  tracker.markHit();
  assert.equal(tracker.armed, false);
  // Sigue avanzando rápido en la misma dirección: desarmado, no repite.
  for (const nx of [0.58, 0.62]) {
    const r = step(nx);
    assert.equal(r.linear, false, 'desarmado no vuelve a puntuar');
    assert.equal(r.armed, false, 'aún sin frenar no rearma');
  }
  // Mano quieta en extensión: al frenar (speed < 0.25) rearma, sin puntuar.
  let rearmed = false;
  for (let i = 0; i < 15 && !rearmed; i++) {
    const r = step(0.62);
    assert.equal(r.linear, false, 'quieta no puntúa');
    rearmed = r.armed;
  }
  assert.ok(rearmed, 'frenar rearma');
  // Nuevo puñetazo desde donde frenó: vuelve a detectarse.
  let second = false;
  for (let i = 1; i <= 6; i++) if (step(0.62 + i * 0.04).linear) second = true;
  assert.ok(second, 'tras rearmar, el siguiente puñetazo cuenta');
});

test('motion: rearmado al volver a la guardia, retracción no puntúa', () => {
  const tracker = new MotionTracker();
  tracker.setGuard({ x: 0.3, y: 0.45 });
  const dt = 1 / 30;
  let t = 0;
  const step = (x) => { const r = tracker.push({ x, y: 0.45 }, t); t += dt; return r; };
  for (let i = 0; i < 7; i++) step(0.3 + i * 0.04); // puñetazo hasta 0.54
  tracker.markHit();
  // Retracción rápida y recta a la guardia: no puntúa, pero rearma al llegar.
  let rearmed = false;
  for (let i = 1; i <= 6; i++) {
    const r = step(0.54 - i * 0.04);
    assert.equal(r.linear, false, 'la retracción no es un golpe nuevo');
    rearmed = r.armed;
  }
  assert.ok(rearmed, 'volver a la guardia rearma');
  let second = false;
  for (let i = 1; i <= 6; i++) if (step(0.3 + i * 0.04).linear) second = true;
  assert.ok(second, 'desde la guardia, el siguiente puñetazo cuenta');
});

test('PvP estricto: calidad de frente y torso entero', () => {
  assert.ok(poseQuality(pose(0.3)).ok, 'pose frontal válida');
  const profile = pose(0.3); profile[11] = { x: 0.29, y: 0.38 }; profile[12] = { x: 0.31, y: 0.38 }; profile[23] = { x: 0.295, y: 0.62 }; profile[24] = { x: 0.31, y: 0.62 };
  assert.equal(poseQuality(profile).ok, false, 'de perfil se rechaza');
  const lowVis = pose(0.3); lowVis[11] = { ...lowVis[11], visibility: 0.2 };
  assert.equal(poseQuality(lowVis).reason, 'poca-visibilidad');
  const cut = pose(0.3); cut[23] = { x: 0.25, y: 0.44 }; cut[24] = { x: 0.35, y: 0.44 };
  assert.equal(poseQuality(cut).ok, false, 'torso incompleto se rechaza');
});

test('PvP estricto: mitades fijas, duplicados y solapamiento rechazados', () => {
  const ok = strictDuelPair([pose(0.72), pose(0.28)]);
  assert.ok(ok.ok && ok.pair[0][0].x < 0.5 && ok.pair[1][0].x > 0.5, 'J1 izquierda, J2 derecha');
  assert.equal(strictDuelPair([pose(0.28), pose(0.36)]).ok, false, 'los dos en la misma mitad no vale');
  assert.equal(strictDuelPair([pose(0.28), pose(0.30)]).reason, 'duplicado', 'misma persona dos veces');
  assert.equal(strictDuelPair([pose(0.44), pose(0.56)]).ok, false, 'pegados al centro/solapados no vale');
  assert.equal(strictDuelPair([pose(0.28)]).reason, 'faltan');
  const ghost = pose(0.72); ghost[11] = { ...ghost[11], visibility: 0.1 };
  assert.equal(strictDuelPair([pose(0.28), ghost]).ok, false, 'pose de baja calidad no entra');
});

test('PvP: puñetazo en vuelo de 400 ms esquivable', () => {
  assert.equal(PUNCH_FLIGHT_SECONDS, 0.4);
  const a = createFighter('A'), b = createFighter('B');
  const punch = createIncomingPunch({ attacker: 0, defender: 1, speed: 1.4, zonePart: 'head', now: 10 });
  assert.equal(resolveIncomingPunch(punch, a, b, 10.2), null, 'aún vuela: sin daño');
  assert.equal(b.health, 100);
  b.ducking = true; // se agacha durante el vuelo
  const evaded = resolveIncomingPunch(punch, a, b, 10.4);
  assert.ok(evaded.evaded && b.health === 100, 'agacharse esquiva al aterrizar');
  b.ducking = false; b.blocking = true;
  const p2 = createIncomingPunch({ attacker: 0, defender: 1, speed: 1.4, zonePart: 'head', now: 20 });
  const blocked = resolveIncomingPunch(p2, a, b, 20.41);
  assert.ok(blocked.blocked && blocked.damage > 0 && b.health < 100, 'guardia reduce pero no anula');
  b.blocking = false;
  const p3 = createIncomingPunch({ attacker: 0, defender: 1, speed: 1.4, zonePart: 'torso', now: 30 });
  const clean = resolveIncomingPunch(p3, a, b, 30.4);
  assert.ok(!clean.evaded && !clean.blocked && clean.damage > 5, 'sin defensa, impacto limpio');
});

test('Bot: Fácil aviso 1,6 s flojo / Difícil aviso 1 s fuerte y seguido', () => {
  assert.equal(BOT_DIFFICULTIES.facil.warningSeconds, 1.6);
  assert.equal(BOT_DIFFICULTIES.dificil.warningSeconds, 1.0);
  assert.ok(BOT_DIFFICULTIES.dificil.damage > BOT_DIFFICULTIES.facil.damage);
  assert.ok(BOT_DIFFICULTIES.dificil.attackEvery[1] < BOT_DIFFICULTIES.facil.attackEvery[0],
    'en difícil ataca más seguido');
  assert.ok(BOT_DIFFICULTIES.dificil.dodgeChance > BOT_DIFFICULTIES.facil.dodgeChance);
  assert.ok(BOT_DIFFICULTIES.dificil.blockChance > BOT_DIFFICULTIES.facil.blockChance);
  assert.equal(botDifficulty('lo-que-sea').label, 'Fácil', 'fallback seguro');
});

test('Bot: plan de ataque indica lado y flecha; defensa permisiva', () => {
  assert.equal(botAttackPlan('jab').dodgeDir, 1, 'jab por tu izquierda: esquiva a la derecha');
  assert.equal(botAttackPlan('cross').dodgeDir, -1);
  assert.equal(botAttackPlan('kick').arrow, '←');
  const jab = botAttackPlan('jab');
  assert.equal(resolveBotDefense({ plan: jab, handVelocityX: 0.8 }), 'evaded', 'mano rápida hacia la flecha');
  assert.equal(resolveBotDefense({ plan: jab, handVelocityX: -0.8 }), 'hit', 'hacia el lado malo no esquiva');
  assert.equal(resolveBotDefense({ plan: jab, dodgeInput: 1 }), 'evaded', 'botón/flecha correcta');
  assert.equal(resolveBotDefense({ plan: jab, dodgeInput: -1 }), 'hit');
  assert.equal(resolveBotDefense({ plan: jab, blocking: true }), 'blocked', 'palma permisiva bloquea');
  assert.equal(resolveBotDefense({ plan: jab }), 'hit');
});

// Pose escalada para mitades apiladas: centro de caderas en cy.
function poseV(cy) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: cy }));
  const sc = 0.42;
  lm[0] = { x: 0.5, y: cy - 0.37 * sc };
  lm[11] = { x: 0.39, y: cy - 0.24 * sc }; lm[12] = { x: 0.61, y: cy - 0.24 * sc };
  lm[15] = { x: 0.42, y: cy - 0.30 * sc }; lm[16] = { x: 0.58, y: cy - 0.30 * sc };
  lm[23] = { x: 0.42, y: cy }; lm[24] = { x: 0.58, y: cy };
  lm[25] = { x: 0.4, y: cy + 0.2 * sc }; lm[26] = { x: 0.6, y: cy + 0.2 * sc };
  lm[27] = { x: 0.38, y: cy + 0.36 * sc }; lm[28] = { x: 0.62, y: cy + 0.36 * sc };
  return lm;
}

test('PvP vertical: mitades apiladas J1 arriba J2 abajo, misma estrictud', () => {
  const ok = strictDuelPair([poseV(0.75), poseV(0.25)], 'vertical');
  assert.ok(ok.ok, 'pareja vertical válida');
  assert.ok(ok.pair[0][23].y < 0.5 && ok.pair[1][23].y > 0.5, 'J1 arriba, J2 abajo');
  assert.equal(strictDuelPair([poseV(0.25), poseV(0.33)], 'vertical').ok, false,
    'los dos arriba no vale');
  assert.equal(strictDuelPair([poseV(0.25), poseV(0.27)], 'vertical').reason, 'duplicado');
  assert.equal(strictDuelPair([poseV(0.44), poseV(0.56)], 'vertical').ok, false,
    'pegados al centro horizontal no vale');
  assert.equal(strictDuelPair([pose(0.28), pose(0.72)], 'vertical').ok, false,
    'pareja horizontal no cuela en vertical');
});

test('PvP vertical: golpe en sombra cruzando el centro en el eje Y', () => {
  const top = poseV(0.25), bottom = poseV(0.75);
  const hit = checkShadowHit({
    wrist: { x: 0.62, y: 0.51 }, prevWrist: { x: 0.62, y: 0.46 },
    velocity: { x: 0, y: 1.6, z: 0 }, opponentZones: poseZones(bottom),
    attackerCenter: { x: 0.5, y: 0.25 }, opponentCenter: { x: 0.5, y: 0.75 },
    layout: 'vertical',
  });
  assert.ok(hit, 'J1 golpea hacia abajo cruzando el centro');
  const miss = checkShadowHit({
    wrist: { x: 0.62, y: 0.51 }, prevWrist: { x: 0.62, y: 0.46 },
    velocity: { x: 0, y: -1.6, z: 0 }, opponentZones: poseZones(bottom),
    attackerCenter: { x: 0.5, y: 0.25 }, opponentCenter: { x: 0.5, y: 0.75 },
    layout: 'vertical',
  });
  assert.equal(miss, null, 'retraerse hacia arriba no puntúa');
  void top;
});

console.log(`\n${passed} tests superados`);
