// HUD: barras de vida/stamina, ronda, temporizador, combo y mensajes.
const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.els = {
      root: $('hud'), nameL: $('name-left'), nameR: $('name-right'),
      healthL: $('health-left'), healthR: $('health-right'),
      staminaL: $('stamina-left'), staminaR: $('stamina-right'),
      round: $('hud-round'), timer: $('hud-timer'), combo: $('hud-combo'),
      message: $('hud-message'), hint: $('hud-hint'),
    };
    this.messageTimer = null;
  }
  show(names) {
    this.els.root.classList.remove('hidden');
    this.els.nameL.textContent = names[0];
    this.els.nameR.textContent = names[1];
  }
  hide() { this.els.root.classList.add('hidden'); }
  update(fighters, match) {
    const [a, b] = fighters;
    this.els.healthL.style.width = `${a.health}%`;
    this.els.healthR.style.width = `${b.health}%`;
    this.els.staminaL.style.width = `${a.stamina}%`;
    this.els.staminaR.style.width = `${b.stamina}%`;
    this.els.healthL.classList.toggle('low', a.health < 30);
    this.els.healthR.classList.toggle('low', b.health < 30);
    this.els.round.textContent = `Ronda ${match.round}/${match.totalRounds}`;
    const s = Math.max(0, Math.ceil(match.timeLeft));
    this.els.timer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const combo = Math.max(a.combo, b.combo);
    this.els.combo.textContent = combo >= 2 ? `¡Combo x${combo}!` : '';
  }
  message(text, ms = 1600) {
    this.els.message.textContent = text;
    this.els.message.classList.add('visible');
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => this.els.message.classList.remove('visible'), ms);
  }
  hint(text) { this.els.hint.textContent = text || ''; }
}
