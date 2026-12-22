// Arranque y orquestación: menú, cámara/visión, bucle de juego, demo y resultados.
// Three.js y el Bot 3D se importan dinámicamente: si el CDN o WebGL fallan,
// el Modo A sigue jugable con el bot 2D de reserva (bot2d.js).
import { startCamera, stopCamera, CameraError, cameraPermissionState } from './camera.js';
import { Vision, syntheticHand, syntheticPose } from './vision.js';
import { FingerMode } from './mode-finger.js';
import { DuelMode } from './mode-duel.js';
import { Hud } from './hud.js';
import { GameAudio } from './audio.js';
import { accuracy } from './combat.js';
import { skinOptionsHTML } from './skins.js';
import { PuppetMode } from './mode-puppet.js';

const $ = (id) => document.getElementById(id);
const els = {
  menu: $('menu'), game: $('game'), results: $('results'), error: $('menu-error'),
  video: $('camera-video'), demoBg: $('demo-bg'), gl: $('gl'), overlay: $('overlay'),
  loading: $('loading'), demoControls: $('demo-controls'), duelControls: $('duel-controls'),
  permission: $('camera-permission'), duelLive: $('duel-live'), puppetLive: $('puppet-live'),
  orientationTip: $('orientation-tip'), defenseControls: $('defense-controls'),
  cameraFacing: $('camera-facing'),
};
const hud = new Hud();
const audio = new GameAudio();
const vision = new Vision();
// Selectores de skin (menú y en vivo) con valores por defecto.
[['skin-bot','mcgregor'],['skin-j1','pedro'],['skin-j2','abascal'],['skin-puppet','pedro'],
 ['live-skin-j1','pedro'],['live-skin-j2','abascal'],['live-skin-puppet','pedro']]
 .forEach(([id,def])=>{ const el=$(id); if(el) el.innerHTML=skinOptionsHTML(def); });

let renderer, scene, camera3d;
let mode = null;          // FingerMode | DuelMode
let modeKind = null;      // 'finger' | 'duel' | 'puppet'
let demo = false;
let fallback = false; // cámara sí, modelo de visión no: entrada táctil/botones
let paused = false;
let raf = null;
let lastT = 0;
let mirror = false;
let facingMode = 'user'; // 'user' frontal (espejo) | 'environment' trasera (sin espejo)
let switchingCamera = false;
let lastConfig = null;

// Estado demo (ratón/táctil)
const demoPointer = { x: 0.5, y: 0.55, vx: 0, vy: 0, active: false, lastX: 0.5, lastY: 0.55, lastT: 0 };
let demoAttack = 'fist';
const demoTap = { t: 0, vx: 0, vy: 0 };
const demoDuel = { punch: [0, 0], punchVel: [0, 0] };

let THREE = null;
async function initThree() {
  if (renderer) return true;
  try {
    THREE = await Promise.race([
      import('three'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout Three.js')), 15000)),
    ]);
    renderer = new THREE.WebGLRenderer({ canvas: els.gl, alpha: true, antialias: true });
  } catch {
    renderer = null; THREE = null;
    return false; // sin 3D: bot 2D de reserva
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  scene = new THREE.Scene();
  camera3d = new THREE.PerspectiveCamera(55, 1, 0.1, 50);
  camera3d.position.set(0, 0.15, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x33415e, 1.15));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(2, 4, 3); scene.add(key);
  const rim = new THREE.DirectionalLight(0x19b8d6, 0.7);
  rim.position.set(-3, 2, -2); scene.add(rim);
  resize();
}
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer?.setSize(w, h, false);
  if (camera3d) { camera3d.aspect = w / h; camera3d.updateProjectionMatrix(); }
  els.overlay.width = w * Math.min(devicePixelRatio, 2);
  els.overlay.height = h * Math.min(devicePixelRatio, 2);
}
addEventListener('resize', resize);

const cameraLabel = (facing) => facing === 'environment' ? 'Trasera' : 'Frontal';
function updateCameraUI() {
  if (els.cameraFacing) els.cameraFacing.value = facingMode;
  document.querySelectorAll('.switch-camera-btn').forEach(btn => {
    btn.textContent = `🔄 Cámara: ${cameraLabel(facingMode)}`;
    btn.setAttribute('aria-label', `Cámara actual: ${cameraLabel(facingMode)}. Cambiar a ${cameraLabel(facingMode === 'user' ? 'environment' : 'user')}`);
    btn.classList.toggle('hidden', demo);
    btn.disabled = switchingCamera;
  });
}
function currentAspect() {
  return modeKind === 'duel' && mode?.layout === 'vertical' ? 'portrait' : 'landscape';
}

function showError(message) {
  els.error.textContent = message;
  els.error.classList.remove('hidden');
  els.error.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function startGame(kind, useDemo) {
  audio.unlock();
  els.error.classList.add('hidden');
  modeKind = kind; demo = useDemo; fallback = false; paused = false;
  lastConfig = { kind, useDemo };
  const rounds = Number($('rounds').value);
  const roundSeconds = Number($('round-seconds').value);

  els.menu.classList.add('hidden');
  els.results.classList.add('hidden');
  els.game.classList.remove('hidden');
  els.demoBg.classList.toggle('hidden', !useDemo);
  els.video.classList.toggle('hidden', useDemo);
  els.demoControls.classList.add('hidden');
  els.duelControls.classList.add('hidden');
  els.duelLive.classList.add('hidden');
  els.puppetLive.classList.add('hidden');
  els.defenseControls.classList.add('hidden');
  els.orientationTip.classList.add('hidden');
  facingMode = els.cameraFacing?.value === 'environment' ? 'environment' : 'user';
  mirror = facingMode === 'user';
  updateCameraUI();
  resize();

  if (!useDemo) {
    els.loading.textContent = 'Abriendo cámara…';
    els.loading.classList.remove('hidden');
    try {
      const aspect = kind === 'duel' && $('duel-layout').value === 'vertical' ? 'portrait' : 'landscape';
      const opened = await startCamera(els.video, facingMode, aspect);
      // Si el dispositivo solo tenía la otra cámara, la etiqueta y el espejo
      // siguen a la cámara realmente abierta.
      facingMode = opened?.facingMode || facingMode;
      mirror = facingMode === 'user';
      updateCameraUI();
    } catch (err) {
      els.loading.classList.add('hidden');
      quitToMenu();
      showError(err instanceof CameraError ? err.message : `No se pudo abrir la cámara (${err.message}).`);
      updatePermission();
      return;
    }
    els.loading.textContent = 'Cargando modelos de visión (se procesa en tu móvil)…';
    try {
      await vision.init({ hands: kind === 'finger', poses: kind !== 'finger' });
    } catch {
      // La cámara abrió pero el modelo no: no se cierra el juego, se degrada
      // a entrada táctil (Modo A) o botones J1/J2 (Modo B) sobre la cámara.
      fallback = true;
    }
    els.loading.classList.add('hidden');
  }

  const onFinish = (title, fighters, match) => showResults(title, fighters, match);
  if (kind === 'finger') {
    let bot = null;
    if (await initThree()) {
      try {
        const { Bot } = await import('./bot.js');
        bot = new Bot(scene, $('difficulty').value);
      } catch { bot = null; }
    }
    if (!bot) {
      const { Bot2D } = await import('./bot2d.js');
      bot = new Bot2D($('difficulty').value);
      if (!useDemo) hud.message('Bot 2D de reserva (sin 3D)', 1800);
    }
    bot.setSkin?.($('skin-bot').value);
    mode = new FingerMode({
      bot, hud, audio, difficulty: $('difficulty').value,
      rounds, roundSeconds, onFinish,
    });
    if (useDemo) hud.hint('Demo: mueve el ratón o el dedo rápido sobre el bot para golpear. Elige ataque abajo; Bloqueo te protege.');
    if (fallback) hud.hint('⚠ El modelo de visión no cargó: toca y arrastra rápido sobre el bot para golpear, con la cámara en directo.');
    els.demoControls.classList.toggle('hidden', !(useDemo || fallback));
    els.defenseControls.classList.remove('hidden');
    if (useDemo || fallback) els.defenseControls.style.bottom = '128px';
    else els.defenseControls.style.bottom = '';
  } else if (kind === 'duel') {
    mode = new DuelMode({ hud, audio, rounds, roundSeconds, onFinish, fallback,
      layout: $('duel-layout').value,
      skins: [$('skin-j1').value, $('skin-j2').value], sampleColor: sampleTorsoColor });
    updateViewButton();
    $('live-skin-j1').value = $('skin-j1').value;
    $('live-skin-j2').value = $('skin-j2').value;
    els.duelLive.classList.remove('hidden');
    if (useDemo) hud.hint(mode.layout === 'vertical'
      ? 'Demo vertical: toca la mitad de arriba para que golpee J1 y la de abajo para J2 (o teclas A / L).'
      : 'Demo pantalla partida: toca la mitad izquierda para que golpee J1 y la derecha para J2 (o teclas A / L). El puñetazo tarda 400 ms en llegar.');
    els.duelControls.classList.toggle('hidden', !(useDemo || fallback));
  } else {
    mode = new PuppetMode({ hud, audio, skin: $('skin-puppet').value, onFinish });
    $('live-skin-puppet').value = $('skin-puppet').value;
    els.puppetLive.classList.remove('hidden');
    if (useDemo) hud.hint('Demo marioneta: el personaje se mueve solo; cambia la skin abajo.');
    if (fallback) hud.hint('⚠ El modelo de visión no cargó: prueba la demo sin cámara.');
  }
  lastT = performance.now();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(loop);
}

// Color medio del torso desde el vídeo (para la firma de jugador; sin cara).
const sampleCanvas = document.createElement('canvas'); sampleCanvas.width=48; sampleCanvas.height=36;
function sampleTorsoColor(lm) {
  if (!els.video.videoWidth || demo || fallback) return null;
  try {
    const ctx=sampleCanvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(els.video,0,0,48,36);
    // Landmarks en pantalla espejada -> deshacer espejo para muestrear el frame.
    const cx=(lm[11].x+lm[12].x+lm[23].x+lm[24].x)/4, cy=(lm[11].y+lm[12].y+lm[23].y+lm[24].y)/4;
    const fx=mirror?1-cx:cx;
    const px=Math.max(0,Math.min(47,Math.floor(fx*48))), py=Math.max(0,Math.min(35,Math.floor(cy*36)));
    const d=ctx.getImageData(Math.max(0,px-2),Math.max(0,py-2),5,5).data;
    let r=0,g=0,b=0,n=0;
    for(let i=0;i<d.length;i+=4){r+=d[i];g+=d[i+1];b+=d[i+2];n++;}
    return [r/n,g/n,b/n];
  } catch { return null; }
}
function demoHands() {
  const type = demoAttack === 'block' ? 'palm' : demoAttack;
  const velocity = demoAttack === 'block' ? { x: 0, y: 0 } : { x: demoPointer.vx, y: demoPointer.vy };
  const landmarks = syntheticHand(demoPointer, type);
  const velocities = landmarks.map(() => velocity);
  return [{ landmarks, velocities, type }];
}

function demoPoses(t) {
  const vertical = mode?.layout === 'vertical';
  return [0, 1].map(i => {
    let landmarks, velocities;
    if (vertical) {
      // Cuerpos sintéticos escalados para caber en su mitad apilada.
      const cy = i === 0 ? 0.25 : 0.75;
      const raw = syntheticPose(0.5, { punch: demoDuel.punch[i], t,
        punchDir: [0, i === 0 ? 1 : -1] });
      const hipY = 0.62, scale = 0.42;
      landmarks = raw.map(p => ({ x: 0.5 + (p.x - 0.5) * 1.6, y: cy + (p.y - hipY) * scale }));
      velocities = landmarks.map(() => ({ x: 0, y: 0 }));
      velocities[15] = { x: 0, y: (i === 0 ? 1 : -1) * demoDuel.punchVel[i] };
    } else {
      const cx = i === 0 ? 0.28 : 0.72;
      landmarks = syntheticPose(cx, { punch: demoDuel.punch[i], t });
      velocities = landmarks.map(() => ({ x: 0, y: 0 }));
      velocities[15] = { x: (i === 0 ? 1 : -1) * demoDuel.punchVel[i], y: 0 };
    }
    return { landmarks, velocities };
  });
}

function loop(nowMs) {
  raf = requestAnimationFrame(loop);
  const dt = Math.min(0.05, (nowMs - lastT) / 1000 || 0.016);
  lastT = nowMs;
  if (paused || !mode) return;
  const t = nowMs / 1000;
  // Aviso de orientación NO bloqueante: si el móvil no está como la vista
  // elegida se avisa, pero el duelo sigue (nada de pantalla obligatoria).
  if (modeKind === 'duel' && mode) {
    const portrait = innerHeight > innerWidth;
    const mismatch = (mode.layout === 'vertical') !== portrait;
    els.orientationTip.textContent = mode.layout === 'vertical'
      ? '📱 Vista vertical: gira el móvil a vertical para verlo mejor'
      : '📱 Vista horizontal: gira el móvil a horizontal para verlo mejor';
    els.orientationTip.classList.toggle('hidden', !mismatch);
  } else els.orientationTip.classList.add('hidden');

  // Decaimiento de la velocidad del puntero demo y de los puñetazos demo.
  if (fallback && modeKind === 'finger' && demoTap.t > 0) {
    demoTap.t -= dt;
    demoPointer.x += demoTap.vx * dt; demoPointer.y += demoTap.vy * dt;
    demoPointer.vx = demoTap.vx; demoPointer.vy = demoTap.vy;
  } else { demoPointer.vx *= Math.pow(0.001, dt); demoPointer.vy *= Math.pow(0.001, dt); }
  demoDuel.punch = demoDuel.punch.map((p, i) => {
    const next = Math.max(0, p - dt * 2.4);
    demoDuel.punchVel[i] = (next - p) / Math.max(dt, 0.001) * -1 * (p > 0.85 ? 0 : 1) + demoDuel.punchVel[i] * 0.5;
    return next;
  });

  if (modeKind === 'finger') {
    const hands = (demo || fallback) ? demoHands() : vision.detectHands(els.video, mirror);
    mode.update(dt, t, hands);
    drawHandCursors(hands);
    if (mode.shake > 0) {
      els.gl.style.transform = `translate(${(Math.random() - 0.5) * 14 * mode.shake}px, ${(Math.random() - 0.5) * 10 * mode.shake}px)`;
    } else els.gl.style.transform = '';
    renderer?.render(scene, camera3d);
  } else if (modeKind === 'duel') {
    const poses = (demo || fallback) ? demoPoses(t) : vision.detectPoses(els.video, mirror);
    mode.update(dt, poses);
    renderer?.clear();
  } else {
    let poses;
    if (demo || fallback) {
      const lm = syntheticPose(0.5, { punch: Math.max(0,Math.sin(t*2.2)), t });
      lm[15].y = 0.32 - Math.max(0,Math.sin(t*3))*0.18; // saludo/brazo arriba
      poses = [{ landmarks: lm, velocities: lm.map(()=>({x:0,y:0,z:0})) }];
    } else poses = vision.detectPoses(els.video, mirror);
    mode.update(dt, t, poses);
    renderer?.clear();
  }
  drawOverlay();
}

function drawHandCursors(hands) {
  const ctx = els.overlay.getContext('2d');
  const w = els.overlay.width, h = els.overlay.height;
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  hands.forEach(hand => {
    const p = hand.landmarks[9];
    ctx.beginPath(); ctx.arc(p.x * w, p.y * h, Math.max(16, w * 0.035), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,89,100,.35)'; ctx.fill();
    ctx.strokeStyle = '#ff5964'; ctx.lineWidth = 3; ctx.stroke();
    ctx.font = `${Math.max(20, w * 0.045)}px system-ui`;
    ctx.textAlign = 'center'; ctx.fillText('🥊', p.x * w, p.y * h + 8);
  });
  ctx.restore();
}

function drawOverlay() {
  const ctx = els.overlay.getContext('2d');
  if (modeKind !== 'finger') ctx.clearRect(0, 0, els.overlay.width, els.overlay.height);
  mode?.drawOverlay(ctx, els.overlay.width, els.overlay.height);
}

function showResults(title, fighters, match) {
  $('results-title').textContent = title;
  $('results-body').innerHTML = fighters.map(f => `
    <div class="stat-card"><h3>${f.name}</h3><table>
      <tr><td>Vida restante</td><td>${Math.round(f.health)}%</td></tr>
      <tr><td>Golpes lanzados</td><td>${f.stats.thrown}</td></tr>
      <tr><td>Golpes conectados</td><td>${f.stats.landed}</td></tr>
      <tr><td>Precisión</td><td>${accuracy(f)}%</td></tr>
      <tr><td>Daño infligido</td><td>${Math.round(f.stats.damageDealt)}</td></tr>
      <tr><td>Combo máximo</td><td>x${f.maxCombo}</td></tr>
      <tr><td>Golpes bloqueados</td><td>${f.stats.blocked}</td></tr>
    </table></div>`).join('') +
    `<p class="tagline">Rondas ganadas: ${match.roundWins[0]} — ${match.roundWins[1]}</p>`;
  stopGame();
  els.results.classList.remove('hidden');
}

function stopGame() {
  cancelAnimationFrame(raf); raf = null;
  els.orientationTip.classList.add('hidden');
  stopCamera(els.video);
  mode?.bot?.dispose(scene);
  mode = null;
  hud.hide();
  els.game.classList.add('hidden');
}
function quitToMenu() {
  stopGame();
  els.results.classList.add('hidden');
  els.menu.classList.remove('hidden');
}

// ---- Entrada demo ----
function pointerPos(e) {
  const touch = e.touches?.[0] || e.changedTouches?.[0];
  const x = (touch ? touch.clientX : e.clientX) / innerWidth;
  const y = (touch ? touch.clientY : e.clientY) / innerHeight;
  return { x, y };
}
els.game.addEventListener('pointermove', (e) => {
  if (!demo && !fallback) return;
  const { x, y } = pointerPos(e);
  const now = performance.now();
  const dt = Math.max(8, now - demoPointer.lastT) / 1000;
  demoPointer.vx = (x - demoPointer.lastX) / dt;
  demoPointer.vy = (y - demoPointer.lastY) / dt;
  demoPointer.x = x; demoPointer.y = y;
  demoPointer.lastX = x; demoPointer.lastY = y; demoPointer.lastT = now;
});
els.game.addEventListener('pointerdown', (e) => {
  if (modeKind === 'duel' && mode?.selecting != null && !e.target.closest('button,select')) {
    const pos = pointerPos(e); mode.selectAt(pos.x, pos.y); return;
  }
  if (!demo && !fallback) return;
  if (e.target.closest('button')) return;
  if (modeKind === 'finger') {
    // Fallback táctil: un toque sobre el bot también golpea (sin arrastrar).
    const pos = pointerPos(e);
    demoPointer.x = pos.x; demoPointer.y = pos.y;
    demoPointer.lastX = pos.x; demoPointer.lastY = pos.y;
    demoPointer.lastT = performance.now();
    demoTap.t = 0.22; demoTap.vx = 1.1; demoTap.vy = -0.5; // trayectoria lineal breve
    return;
  }
  if (modeKind !== 'duel') return;
  const pos = pointerPos(e);
  const i = mode?.layout === 'vertical' ? (pos.y < 0.5 ? 0 : 1) : (pos.x < 0.5 ? 0 : 1);
  demoDuel.punch[i] = 1;
  demoDuel.punchVel[i] = 2.6;
});
addEventListener('keydown', (e) => {
  if (modeKind === 'finger' && mode?.inputDefense) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); mode.inputDefense(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); mode.inputDefense(1); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); mode.inputDefense(0); return; }
  }
  if (!demo && !fallback) return;
  const key = e.key.toLowerCase();
  if (modeKind === 'duel' && (key === 'a' || key === 'l')) {
    const i = key === 'a' ? 0 : 1;
    demoDuel.punch[i] = 1; demoDuel.punchVel[i] = 2.6;
  }
  const attacks = { 1: 'fist', 2: 'palm', 3: 'finger', 4: 'block' };
  if (attacks[key]) setDemoAttack(attacks[key]);
});
function setDemoAttack(attack) {
  demoAttack = attack;
  document.querySelectorAll('#demo-controls button').forEach(b =>
    b.classList.toggle('active', b.dataset.attack === attack));
}
document.querySelectorAll('#demo-controls button').forEach(b =>
  b.addEventListener('click', () => setDemoAttack(b.dataset.attack)));
setDemoAttack('fist');

// ---- Botones ----
$('start-finger').addEventListener('click', () => startGame('finger', false));
$('demo-finger').addEventListener('click', () => startGame('finger', true));
$('start-duel').addEventListener('click', () => startGame('duel', false));
$('start-puppet').addEventListener('click', () => startGame('puppet', false));
$('demo-puppet').addEventListener('click', () => startGame('puppet', true));
$('select-j1').addEventListener('click', () => mode?.beginSelect?.(0));
$('select-j2').addEventListener('click', () => mode?.beginSelect?.(1));
$('swap-ids').addEventListener('click', () => mode?.swapIdentities?.());
$('recalibrate').addEventListener('click', () => mode?.recalibrate?.());
$('live-skin-j1').addEventListener('change', (e) => mode?.setSkin?.(0, e.target.value));
$('live-skin-j2').addEventListener('change', (e) => mode?.setSkin?.(1, e.target.value));
$('live-skin-puppet').addEventListener('change', (e) => mode?.setSkin?.(e.target.value));
$('demo-duel').addEventListener('click', () => startGame('duel', true));
$('quit-btn').addEventListener('click', quitToMenu);
$('menu-btn').addEventListener('click', quitToMenu);
$('rematch-btn').addEventListener('click', () => lastConfig && startGame(lastConfig.kind, lastConfig.useDemo));
$('pause-btn').addEventListener('click', (e) => {
  paused = !paused;
  e.currentTarget.textContent = paused ? '▶' : '⏸';
  hud.message(paused ? 'Pausa' : '¡Sigue!', 900);
});

document.querySelectorAll('#defense-controls button').forEach(b =>
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    mode?.inputDefense?.(Number(b.dataset.defense));
  }));

function updateViewButton() {
  const btn = $('toggle-view');
  if (btn && mode?.layout) btn.textContent = `Vista: ${mode.layout === 'vertical' ? 'Vertical' : 'Horizontal'}`;
}
// Botón Vista: cambia Horizontal<->Vertical EN PAUSA y recalibra.
// Si hay cámara, la reabre en 9:16 o 16:9 según la nueva vista.
$('toggle-view').addEventListener('click', async () => {
  if (modeKind !== 'duel' || !mode?.setLayout) return;
  const next = mode.layout === 'vertical' ? 'horizontal' : 'vertical';
  if (!paused) { paused = true; $('pause-btn').textContent = '▶'; }
  mode.setLayout(next); // recalibra
  $('duel-layout').value = next;
  updateViewButton();
  hud.message(`Vista ${next} — recalibración al reanudar (▶)`, 2200);
  if (!demo && !fallback) {
    try {
      const opened = await startCamera(els.video, facingMode, next === 'vertical' ? 'portrait' : 'landscape');
      facingMode = opened?.facingMode || facingMode;
      mirror = facingMode === 'user';
      vision.resetTracking();
      updateCameraUI();
    } catch { /* se mantiene la cámara anterior; el aviso de orientación guía */ }
  }
});

// Cambio de cámara en caliente (botón 🔄 en los tres modos, también en PvP):
// pausa mientras abre la otra, actualiza espejo/landmarks (trasera sin
// invertir), olvida el tracking anterior y en el PvP recalibra desde cero.
// Si la nueva cámara falla, se reabre la anterior.
async function switchCamera() {
  if (demo || !mode || switchingCamera) return;
  const previous = facingMode;
  const next = previous === 'user' ? 'environment' : 'user';
  const wasPaused = paused;
  switchingCamera = true;
  paused = true;
  updateCameraUI();
  hud.message(`Cambiando a cámara ${cameraLabel(next).toLowerCase()}…`, 2500);
  try {
    const opened = await startCamera(els.video, next, currentAspect());
    facingMode = opened?.facingMode || next;
    mirror = facingMode === 'user';
    vision.resetTracking();
    if (modeKind === 'duel') mode.recalibrate?.();
    updateCameraUI();
    hud.message(modeKind === 'duel'
      ? `Cámara ${cameraLabel(facingMode).toLowerCase()} — recalibrando`
      : `Cámara ${cameraLabel(facingMode).toLowerCase()}`, 2200);
  } catch (err) {
    try {
      const reopened = await startCamera(els.video, previous, currentAspect());
      facingMode = reopened?.facingMode || previous;
    } catch { facingMode = previous; }
    mirror = facingMode === 'user';
    vision.resetTracking();
    updateCameraUI();
    hud.hint(`No se pudo cambiar de cámara: ${err instanceof CameraError ? err.message : err.message}`);
  } finally {
    switchingCamera = false;
    paused = wasPaused;
    $('pause-btn').textContent = paused ? '▶' : '⏸';
    updateCameraUI();
  }
}
document.querySelectorAll('.switch-camera-btn').forEach(b =>
  b.addEventListener('click', switchCamera));
els.cameraFacing?.addEventListener('change', (e) => {
  facingMode = e.target.value === 'environment' ? 'environment' : 'user';
  mirror = facingMode === 'user';
  updateCameraUI();
});
updateCameraUI();

document.querySelectorAll('#duel-controls button').forEach(b =>
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const i = Number(b.dataset.player);
    demoDuel.punch[i] = 1; demoDuel.punchVel[i] = 2.6;
  }));

// Estado del permiso de cámara en el menú (si el navegador lo expone).
async function updatePermission() {
  if (!els.permission) return;
  const state = await cameraPermissionState(() => updatePermission());
  const labels = {
    granted: '📷 Permiso de cámara: concedido',
    denied: '📷 Permiso de cámara: denegado. Actívalo en los ajustes del navegador o abre la página en Safari/Chrome.',
    prompt: '📷 Permiso de cámara: se pedirá al jugar con cámara',
    unknown: '📷 Permiso de cámara: se pedirá al jugar con cámara',
  };
  els.permission.textContent = labels[state] || labels.unknown;
}
updatePermission();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* PWA opcional */ });
}
