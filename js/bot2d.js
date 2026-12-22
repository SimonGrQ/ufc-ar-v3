import { drawSkin, poseFromBot } from './skins.js';
import { botDifficulty, botAttackPlan } from './combat.js';
// Bot 2D de reserva: misma interfaz que Bot (bot.js) pero dibujado en el
// canvas overlay, por si Three.js no carga (CDN caído, WebGL no disponible).
// El Modo A sigue jugable: zonas, reacciones, ataques y estados equivalentes.
const DIFFICULTY = { facil: botDifficulty('facil'), dificil: botDifficulty('dificil') };

export class Bot2D {
  constructor(difficulty = 'normal') {
    this.cfg = botDifficulty(difficulty); this.difficulty = difficulty;
    this.state = 'guard'; // guard|jab|cross|kick|dodge|block|stunned|ko
    this.stateT = 0;
    this.attackTimer = 2.5;
    this.pendingAttack = null;
    this.attackSeq = 0;
    this.offsetX = 0;
    this.targetX = 0;
    this.flash = 0;
    this.skinId = 'muneco';
    this.reactCooldown = 0;
  }
  setState(state) { this.state = state; this.stateT = 0; }
  setSkin(skinId) { this.skinId = skinId; }
  zones() {
    const cx = 0.5 + this.offsetX;
    const duck = this.state === 'dodge' ? 0.09 : 0;
    return [
      { x: cx, y: 0.30 + duck, r: 0.115, part: 'head' },
      { x: cx, y: 0.52 + duck * 0.5, r: 0.17, part: 'torso' },
    ];
  }
  reactToIncoming() {
    if (this.reactCooldown > 0) return 'hit'; // sin encadenar reacciones sin pausa
    this.reactCooldown = 0.9;
    const r = Math.random();
    if (r < this.cfg.dodgeChance) { this.setState('dodge'); this.targetX = (Math.random() < 0.5 ? -1 : 1) * 0.10; return 'dodge'; }
    if (r < this.cfg.dodgeChance + this.cfg.blockChance) { this.setState('block'); return 'block'; }
    return 'hit';
  }
  onHit(damage) {
    this.flash = 1;
    if (damage >= 11) this.setState('stunned');
    else if (this.state === 'guard') { this.setState('stunned'); this.stateT = 0.25; }
  }
  update(dt, t, canAttack = true) {
    this.stateT += dt;
    this.reactCooldown = Math.max(0, this.reactCooldown - dt);
    this.flash = Math.max(0, this.flash - dt * 5);
    this.offsetX += (this.targetX - this.offsetX) * Math.min(1, dt * 3);
    if (this.state === 'guard' && Math.random() < dt * 0.06)
      this.targetX = (Math.random() * 2 - 1) * 0.05;
    let launched = null;
    if (canAttack && this.state !== 'ko' && this.state !== 'stunned') {
      if (!this.pendingAttack) {
        this.attackTimer -= dt;
        if (this.attackTimer <= 0) {
          const type = ['jab', 'jab', 'cross', 'kick'][Math.floor(Math.random() * 4)];
          this.pendingAttack = { id: ++this.attackSeq, type, plan: botAttackPlan(type),
            phase: 'telegraph', t: 0, warning: this.cfg.warningSeconds };
          this.setState(type);
        }
      } else {
        this.pendingAttack.t += dt;
        const telegraph = this.pendingAttack.warning;
        if (this.pendingAttack.phase === 'telegraph' && this.pendingAttack.t >= telegraph) {
          this.pendingAttack.phase = 'strike';
          launched = { type: this.pendingAttack.type, plan: this.pendingAttack.plan };
        }
        if (this.pendingAttack.t >= telegraph + 0.45 / this.cfg.speed) {
          this.pendingAttack = null;
    this.attackSeq = 0;
          this.setState('guard');
          const [min, max] = this.cfg.attackEvery;
          this.attackTimer = min + Math.random() * (max - min);
        }
      }
    }
    if ((this.state === 'dodge' || this.state === 'block') && this.stateT > 0.55) this.setState('guard');
    if (this.state === 'stunned' && this.stateT > 0.8) this.setState('guard');
    return launched;
  }
  // Luchador simple con primitivas 2D, centrado en las zonas de impacto.
  // Extremidad atacante en rojo + anillo pulsante durante el aviso.
  drawTelegraph(ctx, w, h) {
    const pa = this.pendingAttack;
    if (pa?.phase !== 'telegraph') return;
    const pose = poseFromBot(this);
    const idx = pa.type === 'jab' ? 15 : pa.type === 'cross' ? 16 : 28;
    const rootIdx = pa.type === 'kick' ? 24 : pa.type === 'jab' ? 11 : 12;
    const p = pose[idx], root = pose[rootIdx];
    const u = Math.min(w, h), pulse = 1 + Math.sin(performance.now() / 70) * 0.18;
    ctx.save(); ctx.lineCap = 'round';
    ctx.strokeStyle = '#ff2233'; ctx.lineWidth = u * 0.055;
    ctx.beginPath(); ctx.moveTo(root.x * w, root.y * h); ctx.lineTo(p.x * w, p.y * h); ctx.stroke();
    ctx.strokeStyle = '#ff2233'; ctx.lineWidth = Math.max(4, u * 0.012);
    ctx.beginPath(); ctx.arc(p.x * w, p.y * h, u * 0.085 * pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,34,51,.55)';
    ctx.beginPath(); ctx.arc(p.x * w, p.y * h, u * 0.125 * pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ff2233';
    ctx.beginPath(); ctx.arc(p.x * w, p.y * h, u * 0.038, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  draw(ctx, w, h) {
    if (this.skinId && this.skinId !== 'muneco') {
      drawSkin(ctx, poseFromBot(this), this.skinId, w, h);
      this.drawTelegraph(ctx, w, h);
      return;
    }
    const cx = (0.5 + this.offsetX) * w;
    const bounce = Math.sin(performance.now() / 1000 * 2.6) * h * 0.004;
    const duck = this.state === 'dodge' ? h * 0.09 : 0;
    const headY = h * 0.30 + duck + bounce, torsoY = h * 0.52 + duck * 0.5 + bounce;
    const u = Math.min(w, h);
    ctx.save();
    if (this.state === 'ko') { ctx.translate(cx, h * 0.85); ctx.rotate(-Math.PI / 2.15); ctx.translate(-cx, -h * 0.85); }
    const skin = this.flash > 0.3 ? '#e0654f' : '#c98a5e';
    ctx.lineCap = 'round';
    // Piernas
    ctx.strokeStyle = skin; ctx.lineWidth = u * 0.055;
    const kick = this.pendingAttack?.phase !== 'telegraph' && this.state === 'kick' ? Math.sin(Math.min(1, this.stateT * 1.7) * Math.PI) : 0;
    ctx.beginPath(); ctx.moveTo(cx - u * 0.06, torsoY + u * 0.16); ctx.lineTo(cx - u * 0.10, h * 0.92); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + u * 0.06, torsoY + u * 0.16);
    ctx.lineTo(cx + u * 0.10 + kick * u * 0.22, h * 0.92 - kick * u * 0.38); ctx.stroke();
    // Torso y pantalón
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.ellipse(cx, torsoY, u * 0.13, u * 0.20, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#14213d';
    ctx.fillRect(cx - u * 0.13, torsoY + u * 0.10, u * 0.26, u * 0.14);
    ctx.fillStyle = '#19b8d6';
    ctx.fillRect(cx - u * 0.13, torsoY + u * 0.10, u * 0.26, u * 0.03);
    // Brazos con guantes (posición según estado)
    const tele = this.pendingAttack?.phase === 'telegraph' ? this.pendingAttack.type : null;
    const punchL = !tele && this.state === 'jab' ? Math.sin(Math.min(1, this.stateT * 2.2) * Math.PI) : 0;
    const punchR = !tele && this.state === 'cross' ? Math.sin(Math.min(1, this.stateT * 2.0) * Math.PI) : 0;
    const guard = this.state === 'block' ? 0.5 : 1;
    const glove = (x, y, s) => {
      ctx.fillStyle = '#d90429';
      ctx.beginPath(); ctx.ellipse(x, y, u * 0.055 * s, u * 0.07 * s, 0, 0, Math.PI * 2); ctx.fill();
    };
    ctx.strokeStyle = skin; ctx.lineWidth = u * 0.045;
    const gl = { x: cx - u * 0.13 * guard, y: headY + u * 0.10 - punchL * u * 0.04 };
    const gr = { x: cx + u * 0.13 * guard, y: headY + u * 0.10 - punchR * u * 0.04 };
    ctx.beginPath(); ctx.moveTo(cx - u * 0.12, torsoY - u * 0.12); ctx.lineTo(gl.x, gl.y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + u * 0.12, torsoY - u * 0.12); ctx.lineTo(gr.x, gr.y); ctx.stroke();
    glove(gl.x, gl.y, 1 + punchL * 0.9);
    glove(gr.x, gr.y, 1 + punchR * 0.9);
    // Cabeza
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.ellipse(cx, headY, u * 0.085, u * 0.10, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1b1b1b';
    ctx.beginPath(); ctx.ellipse(cx, headY - u * 0.045, u * 0.088, u * 0.055, 0, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#111';
    [-0.03, 0.03].forEach(dx => { ctx.beginPath(); ctx.arc(cx + dx * u, headY, u * 0.009, 0, Math.PI * 2); ctx.fill(); });
    ctx.restore();
    this.drawTelegraph(ctx, w, h);
  }
  dispose() { /* nada que liberar */ }
}
