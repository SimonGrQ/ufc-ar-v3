// Modo marioneta: la skin elegida sigue tu pose en tiempo real.
// Sin combate ni puntuación: solo tracking + dibujo (skins.js).
import { SKINS, drawSkin, skinLabel } from './skins.js';

const HINT_WAIT = 'Colócate frente a la cámara, a 2-3 m, para que se te vea entero.';
const HINT_LOST = 'No te veo: aléjate un poco y entra entero en cuadro.';
const GRACE_SECONDS = 0.35; // conserva la última pose un instante si se pierde

export class PuppetMode {
  constructor({ hud, audio, skin = 'pedro', onFinish } = {}) {
    this.hud = hud;
    this.audio = audio;
    this.onFinish = onFinish;
    this.skin = SKINS.some(s => s.id === skin) ? skin : 'pedro';
    this.pose = null;        // landmarks suavizados de la persona elegida
    this.velocities = null;
    this.hasPose = false;
    this.lostT = GRACE_SECONDS + 1;
    this.time = 0;
    this.finished = false;
    this._hint = null;
    this.hud?.show(['Marioneta', this.label]);
    this.hud?.message?.(`Marioneta: ${this.label}`, 1600);
    this.setHint(HINT_WAIT);
  }

  get label() { return skinLabel(this.skin); }

  setSkin(id) {
    if (!SKINS.some(s => s.id === id)) return false;
    this.skin = id;
    this.hud?.show(['Marioneta', this.label]);
    this.hud?.message?.(this.label, 1100);
    try { this.audio?.tone?.(660, 0.08, 'sine', 0.07); } catch { /* sin audio */ }
    return true;
  }

  setHint(text) {
    if (text === this._hint) return; // no tocar el DOM cada frame
    this._hint = text;
    this.hud?.hint(text);
  }

  // poseResults: [{landmarks, velocities}] ya suavizados por vision.js, o null.
  // También acepta update(dt, poseResults) por comodidad del llamador.
  update(dt, t, poseResults) {
    if (Array.isArray(t) && poseResults === undefined) { poseResults = t; t = undefined; }
    if (this.finished) return;
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    this.time = Number.isFinite(t) ? t : this.time + step;

    const results = (Array.isArray(poseResults) ? poseResults : [])
      .filter(r => r && Array.isArray(r.landmarks) && r.landmarks.length);
    if (results.length) {
      // Si hay varias personas, la de hombros más anchos (la más cercana).
      const width = (lm) => (lm[11] && lm[12])
        ? Math.hypot(lm[11].x - lm[12].x, lm[11].y - lm[12].y) : 0;
      const best = results.reduce((a, b) => (width(b.landmarks) > width(a.landmarks) ? b : a));
      this.pose = best.landmarks;
      this.velocities = best.velocities || null;
      this.hasPose = true;
      this.lostT = 0;
      this.setHint(`Mueve brazos y piernas: ${this.label} te sigue.`);
    } else {
      this.hasPose = false;
      this.lostT += step;
      if (this.lostT > GRACE_SECONDS) this.pose = null;
      this.setHint(this.lostT > 1 ? HINT_LOST : HINT_WAIT);
    }
  }

  drawOverlay(ctx, w, h) {
    if (!ctx || !(w > 0) || !(h > 0)) return;
    if (this.pose) {
      drawSkin(ctx, this.pose, this.skin, w, h);
      return;
    }
    // Sin pose: silueta guía + aviso sobre el canvas.
    ctx.save();
    const cx = w / 2, u = Math.min(w, h);
    ctx.strokeStyle = 'rgba(255,255,255,.75)';
    ctx.lineWidth = Math.max(2, u * 0.006);
    ctx.setLineDash([u * 0.025, u * 0.02]);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, h * 0.26, u * 0.09, 0, Math.PI * 2); ctx.stroke(); // cabeza
    ctx.beginPath(); // cuerpo, brazos y piernas
    ctx.moveTo(cx, h * 0.36); ctx.lineTo(cx, h * 0.62);
    ctx.moveTo(cx - u * 0.22, h * 0.46); ctx.lineTo(cx + u * 0.22, h * 0.46);
    ctx.moveTo(cx, h * 0.62); ctx.lineTo(cx - u * 0.14, h * 0.92);
    ctx.moveTo(cx, h * 0.62); ctx.lineTo(cx + u * 0.14, h * 0.92);
    ctx.stroke();
    ctx.setLineDash([]);

    const text = 'Ponte frente a la cámara';
    const sub = 'A 2-3 m, que se te vea entero';
    const fontSize = clampFont(u * 0.055, 18, 40);
    ctx.font = `bold ${fontSize}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    const boxW = Math.min(w * 0.92, ctx.measureText(text).width + fontSize * 1.6);
    const boxH = fontSize * 2.6, boxX = cx - boxW / 2, boxY = h * 0.06;
    ctx.beginPath();
    roundedRect(ctx, boxX, boxY, boxW, boxH, fontSize * 0.5);
    ctx.fillStyle = 'rgba(10,14,24,.72)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, cx, boxY + fontSize * 1.15);
    ctx.font = `${Math.round(fontSize * 0.62)}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillText(sub, cx, boxY + fontSize * 2.05);
    ctx.restore();
  }

  finish(title = 'Fin de la marioneta') {
    if (this.finished) return;
    this.finished = true;
    this.onFinish?.(title);
  }

  dispose() {
    this.pose = null;
    this.hasPose = false;
    this.setHint('');
  }
}

const clampFont = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function roundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}
