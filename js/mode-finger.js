// Modo A: mano/dedos reales contra el bot 3D.
import { ATTACKS, createFighter, classifyHand, evaluateStrike, applyHit, regenStamina, Match, speedOf, botAttackPlan, resolveBotDefense } from './combat.js';
import { MotionTracker } from './motion.js';

export class FingerMode {
  constructor({ bot, hud, audio, difficulty = 'facil', rounds = 3, roundSeconds = 60, onFinish }) {
    this.hud = hud; this.audio = audio; this.onFinish = onFinish;
    this.player = createFighter('Tú');
    this.botFighter = createFighter('Bot');
    this.bot = bot; // Bot 3D (bot.js) o Bot2D de reserva (bot2d.js), misma interfaz
    this.match = new Match({ rounds, roundSeconds });
    this.cooldowns = [0, 0];
    this.time = 0;
    this.finished = false;
    this.shake = 0;
    this.impacts = []; // {x,y,t,text}
    this.trackers = new Map(); // id mano -> MotionTracker (anti-fantasma)
    this.gestureStable = new Map(); // id -> {type,count}
    this.difficulty = difficulty;
    this.warnedAttackId = null;  // aviso sonoro ya emitido para este ataque
    this.defense = null;         // {attackId, evaded, dodgeInput} durante el aviso
    hud.show(['Tú', `Bot · ${difficulty}`]);
    hud.hint('Puño = puñetazo · Palma = golpe · Índice = finger jab · Cuando el bot avise en rojo: mueve la mano rápido hacia la flecha para esquivar, o palma abierta para bloquear.');
    hud.message('¡Pelea!', 1200);
    audio.bell();
  }

  // hands: [{landmarks, velocities, type?}] — type forzado en demo.
  update(dt, t, hands) {
    if (this.finished) { this.bot.update(dt, t, false); return; }
    this.time += dt;
    regenStamina(this.player, dt); regenStamina(this.botFighter, dt);
    this.cooldowns = this.cooldowns.map(c => Math.max(0, c - dt));

    // Aviso del bot en curso (telegraph): tono distinto puño/patada, una vez.
    const pending = this.bot.pendingAttack;
    const warning = pending?.phase === 'telegraph' ? pending : null;
    if (warning && this.warnedAttackId !== warning.id) {
      this.warnedAttackId = warning.id;
      this.defense = { attackId: warning.id, evaded: false, dodgeInput: 0 };
      this.audio.warning(warning.type);
      this.audio.vibrate(60);
    }
    // Bloqueo del jugador: palma abierta frente a cámara. Durante el aviso
    // es permisivo (vale aunque la palma se mueva algo, <0,8 pantallas/s).
    this.player.blocking = hands.some(h => {
      const type = h.type || classifyHand(h.landmarks);
      const v = h.velocities?.[9] || { x: 0, y: 0 };
      return type === 'palm' && speedOf(v) < (warning ? 0.8 : 0.35);
    });
    // Esquiva: mano rápida hacia la flecha indicada durante el aviso.
    if (warning && this.defense && !this.defense.evaded) {
      const plan = warning.plan || botAttackPlan(warning.type);
      const handVx = Math.max(0, ...hands.map(h => (h.velocities?.[9]?.x || 0) * plan.dodgeDir)) * plan.dodgeDir;
      if (resolveBotDefense({ plan, handVelocityX: handVx, dodgeInput: this.defense.dodgeInput }) === 'evaded') {
        this.defense.evaded = true;
        this.hud.message('¡Esquiva lista! 💨', 700);
      }
    }
    this.botFighter.blocking = this.bot.state === 'block';

    this.lastHands = hands;
    hands.slice(0, 2).forEach((hand, i) => this.tryPlayerStrike(hand, i));

    const launched = this.bot.update(dt, t, this.match.phase === 'fight');
    if (launched) this.botStrike(launched.type, launched.plan);

    const event = this.match.update(dt, [this.player, this.botFighter]);
    this.handleMatchEvent(event);
    this.hud.update([this.player, this.botFighter], this.match);
    this.shake = Math.max(0, this.shake - dt * 4);
  }

  tryPlayerStrike(hand, index) {
    const id = hand.id ?? index;
    const rawType = hand.type || classifyHand(hand.landmarks);
    // Gesto estable varios frames (demo/fallback con type forzado pasa directo).
    let type = rawType;
    if (!hand.type) {
      const g = this.gestureStable.get(id) || { type: null, count: 0 };
      if (g.type === rawType) g.count++; else { g.type = rawType; g.count = 1; }
      this.gestureStable.set(id, g);
      if (g.count < 3) type = null;
    }
    const pointIndex = type === 'finger' ? 8 : 9;
    const point = hand.landmarks[pointIndex];
    if (!this.trackers.has(id)) this.trackers.set(id, new MotionTracker({ minSpeed: 0.55 }));
    const tracker = this.trackers.get(id);
    const motion = tracker.push(point, this.time);
    hand._trail = tracker.trail; hand._linear = motion.linear;
    if (this.match.phase !== 'fight' || this.cooldowns[index] > 0 || !type) return;
    // Anti-fantasma: solo trayectoria lineal rápida sostenida cuenta.
    if (!motion.linear) return;
    const velocity = { x: motion.direction.x * motion.speed, y: motion.direction.y * motion.speed };
    const hit = evaluateStrike({ point, velocity, type, zones: this.bot.zones() });
    if (!hit) {
      if (motion.speed >= ATTACKS[type].minSpeed * 1.4) {
        this.player.stats.thrown++;
        this.cooldowns[index] = ATTACKS[type].cooldown;
        tracker.markHit();
        this.audio.whiff();
      }
      return;
    }
    this.player.stats.thrown++;
    this.cooldowns[index] = ATTACKS[type].cooldown;
    tracker.markHit(); // rearmar: frenar/volver a guardia antes del siguiente
    if (this.player.stamina < ATTACKS[type].staminaCost) {
      this.hud.message('¡Sin stamina!', 700);
      return;
    }
    const reaction = this.bot.reactToIncoming();
    if (reaction === 'dodge') {
      this.hud.message('¡El bot esquiva!', 800);
      this.audio.whiff();
      return;
    }
    this.botFighter.blocking = reaction === 'block';
    const result = applyHit(this.player, this.botFighter, {
      type, speed: hit.speed, zonePart: hit.zone.part, now: this.time,
    });
    this.bot.onHit(result.damage);
    this.impacts.push({ x: hit.zone.x, y: hit.zone.y, t: this.time, text: `-${result.damage}` });
    if (result.blocked) { this.audio.block(); this.hud.message('Bloqueado', 700); }
    else { this.audio.hit(0.7 + hit.speed * 0.4); this.audio.vibrate(35); }
    if (this.player.combo >= 3) this.hud.message(`¡Combo x${this.player.combo}!`, 900);
  }

  // Botones táctiles/demo y flechas del teclado: dir -1 izquierda, +1 derecha, 0 bloqueo.
  inputDefense(dir) {
    const pending = this.bot.pendingAttack;
    if (pending?.phase !== 'telegraph') return false;
    if (!this.defense || this.defense.attackId !== pending.id)
      this.defense = { attackId: pending.id, evaded: false, dodgeInput: 0 };
    if (dir === 0) { this.player.blocking = true; this.defense.blockInput = true; return true; }
    this.defense.dodgeInput = dir;
    const plan = pending.plan || botAttackPlan(pending.type);
    if (resolveBotDefense({ plan, dodgeInput: dir }) === 'evaded') {
      this.defense.evaded = true;
      this.hud.message('¡Esquiva lista! 💨', 700);
    } else this.hud.message('¡Hacia el otro lado!', 600);
    return true;
  }

  botStrike(type, plan = null) {
    this.botFighter.stats.thrown++;
    this.audio.whiff();
    const defense = resolveBotDefense({
      plan: plan || botAttackPlan(type),
      dodgeInput: this.defense?.evaded ? (plan?.dodgeDir ?? 1) : 0,
      blocking: this.player.blocking || !!this.defense?.blockInput,
    });
    this.defense = null;
    if (defense === 'evaded') {
      this.hud.message('¡ESQUIVADO! 💨', 900);
      this.impacts.push({ x: 0.5, y: 0.38, t: this.time, text: '¡ESQUIVADO!' });
      return;
    }
    if (defense === 'blocked') this.player.blocking = true;
    // El golpe del bot conecta salvo bloqueo del jugador (prob. según stamina).
    const result = applyHit(this.botFighter, this.player, {
      type, speed: 1.1, zonePart: Math.random() < 0.45 ? 'head' : 'torso', now: this.time,
    });
    const scaled = Math.round(result.damage * this.bot.cfg.damage * 10) / 10;
    this.player.health = Math.max(0, this.player.health + result.damage - scaled);
    if (result.blocked) { this.audio.block(); this.hud.message('¡Bloqueado!', 800); }
    else {
      this.audio.hit(1); this.audio.vibrate(90); this.shake = 1;
      this.hud.message(`${ATTACKS[type].label} del bot: -${scaled}`, 900);
    }
  }

  handleMatchEvent(event) {
    if (!event) return;
    if (event === 'ko') {
      this.audio.ko();
      if (this.botFighter.health <= 0) this.bot.setState('ko');
      this.finish(this.match.winner === 0 ? '¡KO! Has ganado' : 'KO. El bot gana');
    } else if (event === 'roundEnd') {
      this.audio.bell();
      this.hud.message(`Fin de la ronda ${this.match.round}`, 2000);
    } else if (event === 'roundStart') {
      this.audio.bell();
      this.hud.message(`Ronda ${this.match.round}: ¡pelea!`, 1400);
    } else if (event === 'finished') {
      this.finish(this.match.winner === 0 ? 'Victoria por decisión' :
        this.match.winner === 1 ? 'El bot gana por decisión' : 'Empate');
    }
  }

  finish(title) {
    if (this.finished) return;
    this.finished = true;
    setTimeout(() => this.onFinish?.(title, [this.player, this.botFighter], this.match), 900);
  }

  // Aviso claro del ataque entrante: golpe, lado, flecha de esquiva y
  // barra de tiempo hasta el impacto. Borde rojo pulsante en el lado malo.
  drawWarning(ctx, w, h) {
    const pending = this.bot.pendingAttack;
    if (pending?.phase !== 'telegraph') return;
    const plan = pending.plan || botAttackPlan(pending.type);
    const remain = Math.max(0, pending.warning - pending.t);
    const frac = pending.warning > 0 ? remain / pending.warning : 0;
    const u = Math.min(w, h);
    ctx.save();
    const flash = Math.sin(this.time * 16) > 0;
    ctx.strokeStyle = flash ? '#ff2233' : '#ffd166'; ctx.lineWidth = Math.max(6, u * 0.014);
    const badX = plan.side === 'left' ? 4 : w / 2;
    ctx.strokeRect(badX, 4, w / 2 - 4, h - 8);
    // Banner superior con golpe + lado + instrucción.
    ctx.fillStyle = 'rgba(60,4,10,.82)';
    const bw = Math.min(w * 0.92, 640), bx = (w - bw) / 2, by = h * 0.15;
    ctx.beginPath(); ctx.roundRect(bx, by, bw, u * 0.17, 16); ctx.fill();
    ctx.strokeStyle = '#ff2233'; ctx.lineWidth = 3; ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = `900 ${Math.max(20, u * 0.045)}px system-ui`;
    ctx.fillText(`⚠ ${ATTACKS[pending.type].label.toUpperCase()} — ${plan.label}`, w / 2, by + u * 0.062);
    ctx.fillStyle = '#ffd166';
    ctx.font = `800 ${Math.max(17, u * 0.038)}px system-ui`;
    ctx.fillText(this.defense?.evaded ? '💨 ¡Esquiva lista!' :
      `Esquiva ${plan.arrow}${plan.arrow}${plan.arrow}  o bloquea 🛡`, w / 2, by + u * 0.118);
    // Barra de tiempo del aviso.
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.fillRect(bx + 14, by + u * 0.135, bw - 28, Math.max(6, u * 0.014));
    ctx.fillStyle = frac > 0.35 ? '#ffd166' : '#ff2233';
    ctx.fillRect(bx + 14, by + u * 0.135, (bw - 28) * frac, Math.max(6, u * 0.014));
    // Flecha grande en el lado seguro.
    const ax = plan.dodgeDir > 0 ? w * 0.88 : w * 0.12;
    ctx.font = `900 ${Math.round(u * 0.16)}px system-ui`;
    ctx.fillStyle = flash ? '#2ee6a8' : '#ffd166';
    ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = 6;
    ctx.strokeText(plan.arrow, ax, h * 0.55);
    ctx.fillText(plan.arrow, ax, h * 0.55);
    ctx.restore();
  }

  drawOverlay(ctx, w, h) {
    this.bot.draw?.(ctx, w, h);
    // Estela: gris = ruido, dorada = movimiento lineal de verdad.
    ctx.save(); ctx.lineCap = 'round';
    (this.lastHands || []).forEach(hand => {
      const trail = hand._trail || [];
      if (trail.length < 2) return;
      ctx.strokeStyle = hand._linear ? 'rgba(255,209,102,.95)' : 'rgba(160,170,185,.55)';
      ctx.lineWidth = hand._linear ? 7 : 4;
      ctx.beginPath();
      trail.forEach((pt, i) => i ? ctx.lineTo(pt.x * w, pt.y * h) : ctx.moveTo(pt.x * w, pt.y * h));
      ctx.stroke();
    });
    ctx.restore(); // solo el bot 2D de reserva se dibuja aquí
    this.drawWarning(ctx, w, h);
    this.impacts = this.impacts.filter(i => this.time - i.t < 0.8);
    ctx.save();
    ctx.font = `bold ${Math.max(18, w * 0.045)}px system-ui`;
    ctx.textAlign = 'center';
    for (const i of this.impacts) {
      const age = this.time - i.t;
      ctx.globalAlpha = 1 - age / 0.8;
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 4;
      const y = i.y * h - age * 60;
      ctx.strokeText(i.text, i.x * w, y);
      ctx.fillText(i.text, i.x * w, y);
      ctx.beginPath();
      ctx.arc(i.x * w, i.y * h, 14 + age * 55, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,209,102,.8)'; ctx.lineWidth = 3; ctx.stroke();
    }
    ctx.restore();
  }
}
