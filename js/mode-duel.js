// Modo B: duelo 2P en el mismo móvil, vista Horizontal O Vertical.
// - Horizontal: mitades izquierda/derecha (J1 izq., J2 der.).
// - Vertical: mitades apiladas (J1 arriba, J2 abajo), cámara 9:16.
// - Detección estricta en ambas: pose de frente con torso entero
//   (poseQuality), cada jugador FIJO en su mitad; duplicados o
//   solapamientos se rechazan y las identidades/temporizador se CONGELAN.
// - Pantalla partida: en tu mitad ves al RIVAL de frente y grande, copiando
//   sus movimientos, y una ventanita «TÚ» con tu propia skin.
// - El puñetazo tarda 400 ms en llegar: aviso ¡ESQUIVA! para agacharte o
//   subir la guardia antes de que aterrice.
import {
  POSE, createFighter, regenStamina, Match, poseCenter, poseZones,
  isGuarding, isDucking, checkShadowHit, strictDuelPair,
  createIncomingPunch, resolveIncomingPunch, PUNCH_FLIGHT_SECONDS,
} from './combat.js';
import { MotionTracker } from './motion.js';
import { drawSkin } from './skins.js';

const reasonHint = (reason, layout) => ({
  faltan: 'Esperando jugadores: colocaos uno en cada mitad, de frente y con el torso entero en cuadro.',
  calidad: '⚠ Pose no válida: de frente a la cámara, torso entero visible y buena luz.',
  mitad: layout === 'vertical'
    ? '⚠ Cada uno en su mitad: J1 arriba, J2 abajo, sin cruzar el centro.'
    : '⚠ Cada uno en su mitad: J1 a la izquierda, J2 a la derecha, sin cruzar el centro.',
  duplicado: '⚠ Detección duplicada rechazada: separaos, que no os tape uno al otro.',
  solapados: '⚠ Estáis solapados: separaos, cada uno en su mitad. Identidades congeladas.',
}[reason] || 'Esperando jugadores…');

// Reubica una pose en un punto de pantalla con una altura objetivo,
// opcionalmente espejada (rival de frente). aspect = h/w para no deformar.
function remapPose(lm, cx, cy, targetH, aspect, mirrorX = false) {
  const pts = [lm[0], lm[11], lm[12], lm[23], lm[24], lm[27], lm[28]].filter(Boolean);
  const ys = pts.map(p => p.y);
  const hgt = Math.max(0.2, Math.max(...ys) - Math.min(...ys));
  const c = poseCenter(lm);
  const sy = targetH / hgt;
  const sx = sy * aspect * (mirrorX ? -1 : 1);
  return lm.map(p => p ? { ...p, x: cx + (p.x - c.x) * sx, y: cy + (p.y - c.y) * sy } : p);
}

export class DuelMode {
  constructor({ hud, audio, rounds = 3, roundSeconds = 60, onFinish, fallback = false, skins = ['pedro', 'abascal'], sampleColor = null, layout = 'horizontal' }) {
    this.hud = hud; this.audio = audio; this.onFinish = onFinish;
    this.fighters = [createFighter('Jugador 1'), createFighter('Jugador 2')];
    this.match = new Match({ rounds, roundSeconds });
    this.phase = 'calibration'; // calibration | fight | finished
    this.calibrationT = 0;
    this.centers = null;
    this.baselineHeadY = [null, null];
    this.cooldowns = [[0, 0], [0, 0]];
    this.time = 0;
    this.finished = false;
    this.poses = null;          // última pareja estricta válida [J1, J2]
    this.rawPoses = [];
    this.detectedCount = 0;
    this.frozen = false;        // pareja inválida: identidades y reloj parados
    this.freezeReason = null;
    this.incoming = [];         // puñetazos en vuelo (400 ms)
    this.impacts = [];
    this.prevWrists = [null, null];
    this.fallback = fallback;
    this.skins = [...skins];
    this.sampleColor = sampleColor;
    this.signatures = [null, null];
    this.confidence = [0, 0];
    this.selecting = null;
    this.wristTrackers = [[new MotionTracker({ minSpeed: 0.5 }), new MotionTracker({ minSpeed: 0.5 })],
                          [new MotionTracker({ minSpeed: 0.5 }), new MotionTracker({ minSpeed: 0.5 })]];
    this.trails = [[[], []], [[], []]];
    this.trailLinear = [[false, false], [false, false]];
    this.colorTimer = 0;
    this.layout = layout === 'vertical' ? 'vertical' : 'horizontal';
    hud.show(['Jugador 1', 'Jugador 2']);
    hud.hint(`Vista ${this.layout}: golpes EN SOMBRA, sin contacto. En tu mitad ves al rival de frente.`);
    hud.message(fallback ? 'Sin tracking: botones J1/J2' : `Calibración: ${this.halfLabels()}`, 2500);
    if (fallback) hud.hint('⚠ El modelo de visión no cargó: jugáis con los botones J1/J2 sobre la cámara.');
  }

  setSkin(i, skinId) { this.skins[i] = skinId; }
  halfLabels() { return this.layout === 'vertical' ? 'J1 arriba, J2 abajo' : 'J1 izquierda, J2 derecha'; }
  // Centro de la mitad del jugador i en coords normalizadas.
  halfCenter(i) {
    return this.layout === 'vertical' ? { x: 0.5, y: i === 0 ? 0.25 : 0.75 }
                                      : { x: i === 0 ? 0.25 : 0.75, y: 0.5 };
  }
  inOwnHalf(i, lm) {
    const c = poseCenter(lm);
    const v = this.layout === 'vertical' ? c.y : c.x;
    return i === 0 ? v <= 0.44 : v >= 0.56;
  }
  // Cambio de vista (botón Vista, en pausa): recalibra desde cero.
  setLayout(layout) {
    this.layout = layout === 'vertical' ? 'vertical' : 'horizontal';
    this.recalibrate();
    this.hud.hint(`Vista ${this.layout}: ${this.halfLabels()}, de frente y torso entero.`);
    return this.layout;
  }
  beginSelect(i) { this.selecting = i; this.hud.message(`Toca a la persona que es J${i + 1} (en su mitad)`, 2500); }
  signatureOf(lm, color) {
    const d = (a, b) => Math.hypot(lm[a].x - lm[b].x, lm[a].y - lm[b].y);
    const shoulder = d(11, 12), hip = d(23, 24);
    const torso = Math.hypot((lm[11].x + lm[12].x - lm[23].x - lm[24].x) / 2,
                             (lm[11].y + lm[12].y - lm[23].y - lm[24].y) / 2);
    const height = Math.abs(((lm[27].y + lm[28].y) / 2) - lm[0].y);
    return { ratio: shoulder / Math.max(hip, 0.01), torsoRatio: torso / Math.max(shoulder, 0.01),
             heightRatio: height / Math.max(shoulder, 0.01), color: color || null };
  }
  sigDistance(a, b) {
    if (!a || !b) return 1;
    let d = Math.abs(a.ratio - b.ratio) * 0.5 + Math.abs(a.torsoRatio - b.torsoRatio) * 0.3 +
            Math.abs(a.heightRatio - b.heightRatio) * 0.15;
    if (a.color && b.color) d += Math.hypot(a.color[0] - b.color[0], a.color[1] - b.color[1], a.color[2] - b.color[2]) / 441 * 1.2;
    return d;
  }
  selectAt(x, y) {
    if (this.selecting == null || !this.rawPoses.length) return false;
    // Solo vale tocar a alguien de la mitad de ese jugador: identidad fija.
    const inHalf = (lm) => this.inOwnHalf(this.selecting, lm);
    const candidates = this.rawPoses.filter(inHalf);
    if (!candidates.length) { this.hud.message(`J${this.selecting + 1} debe estar en su mitad`, 1600); return false; }
    let best = null, bd = 1e9;
    candidates.forEach(lm => { const c = poseCenter(lm); const d = Math.hypot(c.x - x, c.y - y); if (d < bd) { bd = d; best = lm; } });
    this.signatures[this.selecting] = this.signatureOf(best, this.sampleColor?.(best));
    this.confidence[this.selecting] = 100;
    this.hud.message(`J${this.selecting + 1} registrado`, 1400);
    this.selecting = null;
    return true;
  }
  swapIdentities() {
    // Las mitades no se mueven; se intercambian firma y skin entre jugadores.
    this.signatures.reverse(); this.confidence.reverse(); this.skins.reverse();
    this.hud.message('Identidades intercambiadas', 1200);
  }
  recalibrate() {
    this.signatures = [null, null]; this.confidence = [0, 0]; this.centers = null;
    this.poses = null; this.incoming = []; this.frozen = false;
    this.phase = 'calibration'; this.calibrationT = 0;
    this.hud.message(`Recalibrando: ${this.halfLabels()}`, 2000);
  }

  update(dt, poseResults) {
    if (this.finished) return;
    this.time += dt;
    this.colorTimer -= dt;
    const poses = (poseResults || []).map(p => p.landmarks);
    const velocities = (poseResults || []).map(p => p.velocities);
    this.rawPoses = poses;
    this.detectedCount = Math.min(2, poses.length);

    const strict = strictDuelPair(poses, this.layout);
    if (!strict.ok) {
      // Rechazo estricto: no reasignar nada. Si ya peleábamos, congelar
      // identidades, temporizador y vuelos hasta que la pareja sea válida.
      this.calibrationT = 0;
      this.frozen = this.phase === 'fight' && !!this.poses;
      this.freezeReason = strict.reason;
      if (this.frozen) this.incoming.forEach(p => { p.launchedAt += dt; p.landsAt += dt; });
      else if (this.phase === 'calibration') this.poses = null;
      this.hud.hint(reasonHint(strict.reason, this.layout));
      this.hud.update(this.fighters, this.match);
      return;
    }
    this.frozen = false;
    this.freezeReason = null;
    const ordered = strict.pair;
    const orderedVel = ordered.map(lm => velocities[poses.indexOf(lm)] || []);
    this.poses = ordered;
    this.centers = ordered.map(poseCenter);

    // Firma + confianza por mitad fija (nunca se cruzan las asignaciones).
    const colors = ordered.map(lm => this.colorTimer <= 0 ? this.sampleColor?.(lm) : null);
    if (this.colorTimer <= 0) this.colorTimer = 0.5;
    ordered.forEach((lm, i) => {
      const sig = this.signatureOf(lm, colors[i]);
      if (!this.signatures[i]) this.signatures[i] = sig;
      else {
        const a = this.signatures[i], k = 0.04;
        a.ratio += (sig.ratio - a.ratio) * k;
        a.torsoRatio += (sig.torsoRatio - a.torsoRatio) * k;
        a.heightRatio += (sig.heightRatio - a.heightRatio) * k;
        if (sig.color) a.color = a.color ? a.color.map((c, j) => c + (sig.color[j] - c) * 0.08) : sig.color;
      }
      const match = Math.max(0, 100 - this.sigDistance(sig, this.signatures[i]) * 60);
      this.confidence[i] = Math.round(Math.min(99, (strict.quality[i].score + match) / 2));
    });

    if (this.phase === 'calibration') {
      this.calibrationT += dt;
      const left = Math.ceil(3 - this.calibrationT);
      this.hud.hint(`Calibrando… ${this.halfLabels()}, de frente. Empezamos en ${Math.max(0, left)}`);
      this.hud.update(this.fighters, this.match);
      if (this.calibrationT >= 3) {
        this.baselineHeadY = ordered.map(p => p[POSE.nose].y);
        this.phase = 'fight';
        this.audio.bell();
        this.hud.message('¡Pelea en sombra!', 1300);
        this.hud.hint('En tu mitad tienes al rival de frente: golpea al aire y esquiva agachándote o con guardia cuando veas ¡ESQUIVA!');
      }
      return;
    }

    regenStamina(this.fighters[0], dt); regenStamina(this.fighters[1], dt);
    this.cooldowns = this.cooldowns.map(row => row.map(c => Math.max(0, c - dt)));
    ordered.forEach((lm, i) => {
      this.fighters[i].blocking = isGuarding(lm);
      this.fighters[i].ducking = isDucking(lm, this.baselineHeadY[i]);
    });

    // Aterrizaje de puñetazos en vuelo: manda el estado del defensor AHORA.
    this.incoming = this.incoming.filter(punch => {
      const result = resolveIncomingPunch(punch, this.fighters[punch.attacker],
                                           this.fighters[punch.defender], this.time);
      if (!result) return true;
      const hc = this.halfCenter(punch.defender);
      const ix = this.layout === 'vertical' ? 0.5 : hc.x;
      const iy = this.layout === 'vertical' ? hc.y : 0.34;
      if (result.evaded) {
        this.impacts.push({ x: ix, y: iy, t: this.time, text: `¡ESQUIVADO J${punch.defender + 1}!` });
        this.audio.whiff();
      } else {
        this.impacts.push({ x: ix, y: iy, t: this.time,
          text: result.blocked ? `🛡 -${result.damage}` : `J${punch.attacker + 1} -${result.damage}` });
        if (result.blocked) this.audio.block(); else { this.audio.hit(0.8); this.audio.vibrate(50); }
      }
      return false;
    });

    // Lanzamiento: muñeca lineal rápida hacia el rival = puñetazo en vuelo.
    if (this.match.phase === 'fight') {
      [0, 1].forEach(attackerIdx => {
        const defenderIdx = 1 - attackerIdx;
        if (this.incoming.some(p => p.attacker === attackerIdx)) return;
        const zones = poseZones(ordered[defenderIdx]);
        [POSE.lWrist, POSE.rWrist].forEach((wristIdx, w) => {
          const motion = this.wristTrackers[attackerIdx][w].push(ordered[attackerIdx][wristIdx], this.time);
          this.trails[attackerIdx][w] = this.wristTrackers[attackerIdx][w].trail;
          this.trailLinear[attackerIdx][w] = motion.linear;
          if (this.cooldowns[attackerIdx][w] > 0) return;
          if (this.incoming.some(p => p.attacker === attackerIdx)) return;
          const vz = orderedVel[attackerIdx]?.[wristIdx]?.z ?? 0;
          if (!motion.linear && vz > -0.6) return;
          const hit = checkShadowHit({
            wrist: ordered[attackerIdx][wristIdx],
            prevWrist: this.prevWrists[attackerIdx]?.[w],
            velocity: orderedVel[attackerIdx]?.[wristIdx],
            opponentZones: zones,
            attackerCenter: this.centers[attackerIdx],
            opponentCenter: this.centers[defenderIdx],
            layout: this.layout,
          });
          if (!hit) return;
          this.cooldowns[attackerIdx][w] = 0.45;
          this.wristTrackers[attackerIdx][w].markHit();
          this.fighters[attackerIdx].stats.thrown++;
          this.incoming.push(createIncomingPunch({
            attacker: attackerIdx, defender: defenderIdx,
            speed: hit.speed, zonePart: hit.zone.part, now: this.time,
          }));
          this.audio.whiff(); // aviso sonoro del vuelo: 400 ms para esquivar
        });
      });
    }

    this.prevWrists = ordered.map(lm => [{ ...lm[POSE.lWrist] }, { ...lm[POSE.rWrist] }]);
    const event = this.match.update(dt, this.fighters);
    if (event === 'ko') {
      this.audio.ko();
      this.finish(`¡KO! Gana el Jugador ${this.match.winner + 1}`);
    } else if (event === 'roundEnd') {
      this.audio.bell();
      this.hud.message(`Fin de la ronda ${this.match.round}`, 2000);
    } else if (event === 'roundStart') {
      this.audio.bell();
      this.hud.message(`Ronda ${this.match.round}: ¡pelea!`, 1400);
    } else if (event === 'finished') {
      this.finish(this.match.winner === 'draw' ? 'Empate' :
        `Gana el Jugador ${this.match.winner + 1} por decisión`);
    }
    this.hud.update(this.fighters, this.match);
  }

  finish(title) {
    if (this.finished) return;
    this.finished = true;
    this.phase = 'finished';
    setTimeout(() => this.onFinish?.(title, this.fighters, this.match), 900);
  }

  // Rectángulo de la mitad del jugador i (píxeles).
  halfRect(i, w, h) {
    if (this.layout === 'vertical')
      return { x: 0, y: i === 0 ? 0 : h / 2, w, h: h / 2 };
    return { x: i === 0 ? 0 : w / 2, y: 0, w: w / 2, h };
  }

  drawOverlay(ctx, w, h) {
    ctx.save();
    const colors = ['#19b8d6', '#ff5964'];
    const aspect = h / w;
    const vertical = this.layout === 'vertical';

    if (this.phase === 'calibration' || !this.poses) {
      // Calibración sobre la cámara: guías de mitad + skins en su sitio real.
      [0, 1].forEach(i => {
        const r = this.halfRect(i, w, h);
        const gx = r.x + r.w * 0.06, gy = r.y + r.h * 0.10;
        const gw = r.w * 0.88, gh = r.h * 0.80;
        ctx.fillStyle = i === 0 ? 'rgba(25,184,214,.08)' : 'rgba(255,89,100,.08)';
        ctx.fillRect(gx, gy, gw, gh);
        ctx.strokeStyle = colors[i]; ctx.lineWidth = 4; ctx.setLineDash([14, 10]);
        ctx.strokeRect(gx, gy, gw, gh);
        ctx.setLineDash([]);
        ctx.fillStyle = colors[i]; ctx.textAlign = 'center';
        ctx.font = `bold ${Math.max(22, Math.min(w, h) * 0.055)}px system-ui`;
        ctx.fillText(`J${i + 1}${vertical ? (i === 0 ? ' ▲' : ' ▼') : (i === 0 ? ' ◀' : ' ▶')}`,
                     gx + gw / 2, gy - 10);
      });
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 3;
      ctx.beginPath();
      if (vertical) { ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); }
      else { ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); }
      ctx.stroke();
      if (this.poses) this.poses.forEach((lm, i) => drawSkin(ctx, lm, this.skins[i], w, h));
      if (this.selecting != null) {
        this.rawPoses.forEach(lm => {
          const c = poseCenter(lm);
          const inHalf = this.inOwnHalf(this.selecting, lm);
          ctx.strokeStyle = inHalf ? '#ffd166' : 'rgba(160,170,185,.5)';
          ctx.lineWidth = 5; ctx.setLineDash([12, 8]);
          ctx.beginPath(); ctx.arc(c.x * w, c.y * h, Math.min(w, h) * 0.16, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          if (inHalf) {
            ctx.fillStyle = '#ffd166'; ctx.textAlign = 'center';
            ctx.font = `bold ${Math.max(16, Math.min(w, h) * 0.04)}px system-ui`;
            ctx.fillText(`TOCA = J${this.selecting + 1}`, c.x * w, c.y * h - Math.min(w, h) * 0.18);
          }
        });
      }
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
      ctx.font = `bold ${Math.max(18, Math.min(w, h) * 0.042)}px system-ui`;
      ctx.fillText(`Personas detectadas: ${this.detectedCount}/2`, w / 2, h * 0.94);
      ctx.restore();
      return;
    }

    // ---- Pantalla partida: tu mitad = rival de frente grande + ventanita TÚ ----
    [0, 1].forEach(i => {
      const rival = 1 - i;
      const r = this.halfRect(i, w, h);
      const hc = this.halfCenter(i);
      // Fondo de mitad (atenúa la cámara para leer el combate).
      ctx.fillStyle = i === 0 ? 'rgba(6,24,38,.55)' : 'rgba(38,8,14,.55)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      // Rival grande, espejado para tenerlo de frente, copiando sus landmarks.
      const targetH = vertical ? 0.40 : 0.84;
      const rivalPose = remapPose(this.poses[rival], hc.x, vertical ? hc.y + 0.02 : 0.56, targetH, aspect, true);
      drawSkin(ctx, rivalPose, this.skins[rival], w, h);
      // Nombre del rival + confianza.
      ctx.fillStyle = colors[rival]; ctx.textAlign = 'center';
      ctx.font = `bold ${Math.max(18, Math.min(w, h) * 0.04)}px system-ui`;
      const labelY = r.y + Math.max(26, r.h * 0.09);
      ctx.fillText(`RIVAL J${rival + 1} · ${this.confidence[rival]}%`, hc.x * w, labelY);
      if (this.fighters[rival].blocking) ctx.fillText('🛡', hc.x * w + w * 0.16, labelY);
      // Ventanita «TÚ»: tu skin en pequeño, esquina de tu mitad.
      const miniCx = vertical ? 0.14 : (i === 0 ? 0.085 : 0.585);
      const miniCy = vertical ? (i === 0 ? 0.36 : 0.86) : 0.78;
      const bw = (vertical ? 0.26 : 0.15) * w, bh = (vertical ? 0.20 : 0.34) * h;
      const bx = miniCx * w - bw / 2, by = miniCy * h - bh / 2;
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.strokeStyle = colors[i]; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 14); ctx.fill(); ctx.stroke();
      drawSkin(ctx, remapPose(this.poses[i], miniCx, miniCy + 0.01, vertical ? 0.16 : 0.30, aspect, false), this.skins[i], w, h);
      ctx.fillStyle = colors[i];
      ctx.font = `bold ${Math.max(15, Math.min(w, h) * 0.032)}px system-ui`;
      ctx.fillText(`TÚ · J${i + 1}`, miniCx * w, by + 22);
      if (this.fighters[i].ducking) ctx.fillText('⬇ esquivando', miniCx * w, by + bh - 8);
      else if (this.fighters[i].blocking) ctx.fillText('🛡 guardia', miniCx * w, by + bh - 8);
    });
    // Divisor central.
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 4;
    ctx.beginPath();
    if (vertical) { ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); }
    else { ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); }
    ctx.stroke();

    // Puñetazos en vuelo: guante que crece hacia ti + aviso ¡ESQUIVA!
    for (const punch of this.incoming) {
      const p = Math.min(1, Math.max(0, 1 - (punch.landsAt - this.time) / PUNCH_FLIGHT_SECONDS));
      const r = this.halfRect(punch.defender, w, h);
      const hc = this.halfCenter(punch.defender);
      const cx = hc.x * w;
      const cy = vertical ? hc.y * h : h * (0.42 - p * 0.04);
      const flash = Math.sin(this.time * 30) > 0;
      ctx.strokeStyle = flash ? '#ff5964' : '#ffd166'; ctx.lineWidth = 8;
      ctx.strokeRect(r.x + 6, r.y + 6, r.w - 12, r.h - 12);
      ctx.font = `${Math.round(Math.min(w, h) * (0.16 + p * 0.34))}px system-ui`;
      ctx.textAlign = 'center';
      ctx.fillText('🥊', cx, cy + Math.min(w, h) * (0.05 + p * 0.11));
      ctx.fillStyle = flash ? '#ff5964' : '#ffd166';
      ctx.font = `900 ${Math.max(24, Math.min(w, h) * 0.065)}px system-ui`;
      ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 5;
      const label = punch.zonePart === 'head' ? '¡ESQUIVA! ⬇ o 🛡' : '¡GUARDIA! 🛡';
      const ly = r.y + r.h * 0.20;
      ctx.strokeText(label, cx, ly);
      ctx.fillText(label, cx, ly);
    }

    if (this.frozen) {
      ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, h * 0.42, w, h * 0.16);
      ctx.fillStyle = '#ffd166'; ctx.textAlign = 'center';
      ctx.font = `900 ${Math.max(20, Math.min(w, h) * 0.05)}px system-ui`;
      ctx.fillText('⏸ CONGELADO — cada uno en su mitad, sin solaparos', w / 2, h * 0.52);
    }

    this.impacts = this.impacts.filter(i => this.time - i.t < 0.9);
    ctx.font = `bold ${Math.max(20, Math.min(w, h) * 0.045)}px system-ui`;
    ctx.textAlign = 'center';
    for (const i of this.impacts) {
      const age = this.time - i.t;
      ctx.globalAlpha = 1 - age / 0.9;
      ctx.fillStyle = '#ffd166'; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 4;
      ctx.strokeText(i.text, i.x * w, i.y * h - age * 50);
      ctx.fillText(i.text, i.x * w, i.y * h - age * 50);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }
}
