// Skins 2D articuladas que siguen una pose de MediaPipe (33 landmarks,
// coordenadas normalizadas [0,1] de pantalla). Sin dependencias: solo canvas.
//
// Índices usados: 0 nariz, 2/5 ojos, 7/8 orejas, 11/12 hombros,
// 13/14 codos, 15/16 muñecas, 23/24 caderas, 25/26 rodillas,
// 27/28 tobillos, 31/32 punta de los pies.
//
// drawSkin(ctx, lm, skinId, w, h, opts?) — opts: { alpha, scale, shadow }
//   alpha: 0..1 (def. 1) · scale: tamaño de la cabeza (def. 1) ·
//   shadow: sombra elíptica bajo los pies (def. true).
// Devuelve true si dibujó algo; false si no había landmarks utilizables.
// Es robusto ante landmarks ausentes/no finitos o de visibilidad baja:
// las articulaciones que faltan se estiman colgando del torso, y si la foto
// de cabeza aún no cargó se dibuja una cabeza de reserva.

export const SKINS = [
  { id: 'muneco', label: 'Muñeco articulado' },
  { id: 'tungtung', label: 'Tung Tung Sahur' },
  { id: 'pedro', label: 'Pedro Sánchez' },
  { id: 'abascal', label: 'Santiago Abascal' },
  { id: 'mcgregor', label: 'Conor McGregor' },
  { id: 'jones', label: 'Jon Jones' },
];

const PHOTO_SKINS = new Set(['pedro', 'abascal', 'mcgregor', 'jones']);

export function skinLabel(id) {
  return (SKINS.find(s => s.id === id) || SKINS[0]).label;
}

export function skinOptionsHTML(selectedId) {
  const esc = (s) => String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return SKINS.map(s =>
    `<option value="${esc(s.id)}"${s.id === selectedId ? ' selected' : ''}>${esc(s.label)}</option>`
  ).join('');
}

// ---- Paletas por personaje ----
const PALETTES = {
  muneco: {
    kind: 'wood', skin: '#d9b078', wood: '#c89b62', woodDark: '#9a6f3f',
    joint: '#8a5a33', outline: 'rgba(70,45,20,.55)', hair: '#8a5a33', beard: null,
  },
  tungtung: {
    kind: 'log', skin: '#c98d54', wood: '#a9743f', woodDark: '#7c4f26',
    joint: '#7c4f26', outline: 'rgba(60,35,12,.6)', hair: null, beard: null,
  },
  pedro: {
    kind: 'suit', skin: '#e8b48f', suit: '#16294d', suitDark: '#0e1c36',
    shirt: '#f5f7fa', tie: '#c8102e', trousers: '#16294d', shoes: '#2a1a12',
    outline: 'rgba(8,14,28,.55)', hair: '#3a3a3a', beard: 'rgba(105,105,105,.75)',
  },
  abascal: {
    kind: 'suit', skin: '#e2a87e', suit: '#23262b', suitDark: '#14161a',
    shirt: '#bcd9ea', tie: '#6e1423', trousers: '#23262b', shoes: '#171310',
    outline: 'rgba(10,10,12,.6)', hair: '#2b2320', beard: 'rgba(70,58,50,.9)',
  },
  mcgregor: {
    kind: 'fighter', skin: '#e0a878', skinDark: '#c07f4e', shorts: '#169b62',
    shortsTrim: '#f5f7fa', glove: '#15181c', gloveTrim: '#169b62',
    outline: 'rgba(60,35,18,.5)', hair: '#6b3a1f', beard: 'rgba(107,58,31,.95)',
    tattoo: 'rgba(38,52,64,.8)',
  },
  jones: {
    kind: 'fighter', skin: '#7a4a2b', skinDark: '#5d371f', shorts: '#141414',
    shortsTrim: '#d4af37', glove: '#b30d24', gloveTrim: '#141414',
    outline: 'rgba(25,14,8,.6)', hair: '#111111', beard: 'rgba(17,17,17,.95)',
    tattoo: 'rgba(20,16,12,.75)',
  },
};

// ---- Fotos de cabeza (carga perezosa, con reserva dibujada) ----
const headImages = new Map();
function headImage(id) {
  if (!PHOTO_SKINS.has(id) || typeof Image === 'undefined') return null;
  let entry = headImages.get(id);
  if (!entry) {
    entry = { img: new Image(), ready: false };
    entry.img.onload = () => { entry.ready = true; };
    entry.img.onerror = () => { entry.ready = false; };
    try {
      entry.img.src = new URL(`../assets/skins/${id}-head.png`, import.meta.url).href;
    } catch {
      entry.img.src = `assets/skins/${id}-head.png`;
    }
    headImages.set(id, entry);
  }
  if (entry.img.complete && entry.img.naturalWidth > 0) entry.ready = true;
  return entry.ready ? entry.img : null;
}

// ---- Geometría básica ----
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const mid = (a, b) => lerp(a, b, 0.5);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function unit(a, b) {
  const d = dist(a, b) || 1;
  return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
}

// Segmento ahusado con contorno y brillo: la pieza básica de brazos/piernas.
function limb(ctx, a, b, w1, w2, color, outline) {
  if (!a || !b) return;
  const u = unit(a, b), n = { x: -u.y, y: u.x };
  ctx.beginPath();
  ctx.moveTo(a.x + n.x * w1 / 2, a.y + n.y * w1 / 2);
  ctx.lineTo(b.x + n.x * w2 / 2, b.y + n.y * w2 / 2);
  ctx.lineTo(b.x - n.x * w2 / 2, b.y - n.y * w2 / 2);
  ctx.lineTo(a.x - n.x * w1 / 2, a.y - n.y * w1 / 2);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (outline) { ctx.strokeStyle = outline; ctx.lineWidth = Math.max(1, w2 * 0.09); ctx.stroke(); }
  // Tapas redondas en las articulaciones.
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(a.x, a.y, w1 / 2, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(b.x, b.y, w2 / 2, 0, Math.PI * 2); ctx.fill();
  // Brillo lateral suave para dar volumen.
  ctx.strokeStyle = 'rgba(255,255,255,.16)';
  ctx.lineWidth = Math.max(1, w2 * 0.22);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x + n.x * w1 * 0.2, a.y + n.y * w1 * 0.2);
  ctx.lineTo(b.x + n.x * w2 * 0.2, b.y + n.y * w2 * 0.2);
  ctx.stroke();
}

function ball(ctx, p, r, color, outline) {
  if (!p) return;
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = color; ctx.fill();
  if (outline) { ctx.strokeStyle = outline; ctx.lineWidth = Math.max(1, r * 0.14); ctx.stroke(); }
  ctx.beginPath(); ctx.arc(p.x - r * 0.32, p.y - r * 0.32, r * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fill();
}

function poly(ctx, pts, color, outline) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  if (color) { ctx.fillStyle = color; ctx.fill(); }
  if (outline) { ctx.strokeStyle = outline; ctx.lineWidth = 1.5; ctx.stroke(); }
}

// ---- Extracción robusta de articulaciones en píxeles ----
function joints(lm, w, h) {
  const P = (i) => {
    const p = lm[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    if (p.visibility != null && p.visibility < 0.2) return null;
    return { x: p.x * w, y: p.y * h };
  };
  const nose = P(0);
  let shL = P(11), shR = P(12), hipL = P(23), hipR = P(24);
  // Centro de referencia para estimar lo que falte.
  const known = [shL, shR, hipL, hipR, nose].filter(Boolean);
  if (!known.length) return null;
  const c = known.reduce((s, p) => ({ x: s.x + p.x / known.length, y: s.y + p.y / known.length }), { x: 0, y: 0 });
  const u0 = Math.min(w, h) * 0.16;
  if (!shL && !shR) { shL = { x: c.x - u0 / 2, y: c.y - u0 * 0.4 }; shR = { x: c.x + u0 / 2, y: c.y - u0 * 0.4 }; }
  else if (!shL) shL = { x: 2 * c.x - shR.x, y: shR.y };
  else if (!shR) shR = { x: 2 * c.x - shL.x, y: shL.y };
  const shMid = mid(shL, shR);
  if (!hipL && !hipR) {
    const drop = Math.max(dist(shL, shR) * 1.15, u0);
    hipL = { x: shMid.x - dist(shL, shR) * 0.32, y: shMid.y + drop };
    hipR = { x: shMid.x + dist(shL, shR) * 0.32, y: shMid.y + drop };
  } else if (!hipL) hipL = { x: 2 * shMid.x - hipR.x, y: hipR.y };
  else if (!hipR) hipR = { x: 2 * shMid.x - hipL.x, y: hipL.y };
  const hipMid = mid(hipL, hipR);
  const torsoLen = Math.max(dist(shMid, hipMid), 1);
  const shoulderW = Math.max(dist(shL, shR), 1);
  // Unidad de escala del personaje (grosores, cabeza…).
  const u = clamp(Math.max(shoulderW, torsoLen * 0.62), 18, Math.max(w, h));
  const hang = (from, dx, dy) => ({ x: from.x + dx * u, y: from.y + dy * u });
  const side = (sh, el, wr, hip, knee, ankle, foot, sign) => {
    const elbow = el || hang(sh, sign * 0.18, 0.55);
    const wrist = wr || hang(elbow, sign * 0.05, 0.55);
    const kn = knee || hang(hip, sign * 0.06, 0.85);
    const an = ankle || hang(kn, sign * 0.03, 0.85);
    return { sh, elbow, wrist, hip, knee: kn, ankle: an, foot };
  };
  return {
    nose: nose || { x: shMid.x, y: shMid.y - u * 0.52 },
    earL: P(7), earR: P(8),
    shL, shR, shMid, hipL, hipR, hipMid, torsoLen, shoulderW, u,
    left: side(shL, P(13), P(15), hipL, P(25), P(27), P(31), -1),
    right: side(shR, P(14), P(16), hipR, P(26), P(28), P(32), 1),
  };
}

// ---- Piezas del cuerpo ----
function drawLeg(ctx, s, pal, u) {
  const { hip, knee, ankle, foot } = s;
  if (pal.kind === 'suit') {
    limb(ctx, hip, knee, u * 0.34, u * 0.26, pal.trousers, pal.outline);
    limb(ctx, knee, ankle, u * 0.26, u * 0.19, pal.trousers, pal.outline);
    // Pliegue del pantalón.
    ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = Math.max(1, u * 0.03);
    ctx.beginPath(); ctx.moveTo(hip.x, hip.y); ctx.lineTo(ankle.x, ankle.y); ctx.stroke();
    drawShoe(ctx, ankle, foot, u, pal.shoes, pal.outline);
  } else if (pal.kind === 'fighter') {
    // Pantalón corto sobre el muslo, resto piel.
    const hem = lerp(hip, knee, 0.58);
    limb(ctx, hem, knee, u * 0.30, u * 0.26, pal.skin, pal.outline);
    limb(ctx, knee, ankle, u * 0.27, u * 0.18, pal.skin, pal.outline);
    limb(ctx, hip, hem, u * 0.42, u * 0.38, pal.shorts, pal.outline);
    limb(ctx, lerp(hip, knee, 0.5), hem, u * 0.40, u * 0.39, pal.shortsTrim, null);
    drawBareFoot(ctx, ankle, foot, u, pal);
  } else if (pal.kind === 'wood') {
    limb(ctx, hip, knee, u * 0.24, u * 0.20, pal.wood, pal.outline);
    limb(ctx, knee, ankle, u * 0.20, u * 0.16, pal.wood, pal.outline);
    ball(ctx, knee, u * 0.13, pal.joint, pal.outline);
    ball(ctx, ankle, u * 0.10, pal.joint, pal.outline);
    drawShoe(ctx, ankle, foot, u, pal.woodDark, pal.outline);
  } else { // log: piernas de palo
    limb(ctx, hip, knee, u * 0.13, u * 0.11, pal.woodDark, pal.outline);
    limb(ctx, knee, ankle, u * 0.11, u * 0.09, pal.woodDark, pal.outline);
    ctx.fillStyle = pal.woodDark;
    ctx.beginPath();
    ctx.ellipse(ankle.x, ankle.y + u * 0.04, u * 0.16, u * 0.07, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function footDir(ankle, foot) {
  if (foot && dist(ankle, foot) > 4) return unit(ankle, foot);
  return { x: ankle.x >= 0 ? 1 : -1, y: 0.12 };
}

function drawShoe(ctx, ankle, foot, u, color, outline) {
  const d = footDir(ankle, foot);
  const toe = { x: ankle.x + d.x * u * 0.34, y: ankle.y + Math.abs(d.y) * u * 0.1 + u * 0.05 };
  const heel = { x: ankle.x - d.x * u * 0.1, y: toe.y };
  poly(ctx, [
    { x: ankle.x - u * 0.09, y: ankle.y - u * 0.02 },
    { x: ankle.x + u * 0.09, y: ankle.y - u * 0.02 },
    toe, heel,
  ], color, outline);
  ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = Math.max(1, u * 0.025);
  ctx.beginPath(); ctx.moveTo(heel.x, heel.y); ctx.lineTo(toe.x, toe.y); ctx.stroke();
}

function drawBareFoot(ctx, ankle, foot, u, pal) {
  const d = footDir(ankle, foot);
  ctx.save();
  ctx.translate(ankle.x + d.x * u * 0.1, ankle.y + u * 0.05);
  ctx.rotate(Math.atan2(Math.abs(d.y), Math.abs(d.x)) * Math.sign(d.x || 1) * 0.4);
  ctx.beginPath(); ctx.ellipse(0, 0, u * 0.19, u * 0.075, 0, 0, Math.PI * 2);
  ctx.fillStyle = pal.skin; ctx.fill();
  ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.restore();
}

// Contorno del torso con cintura, reutilizable para recortar detalles.
function torsoPath(ctx, J, u, expand = 1) {
  const { shL, shR, hipL, hipR, shMid, hipMid } = J;
  const out = (p, c, k) => ({ x: p.x + (p.x - c.x) * k, y: p.y + (p.y - c.y) * k * 0.25 });
  const a = out(shL, shMid, 0.16 * expand), b = out(shR, shMid, 0.16 * expand);
  const cR = out(hipR, hipMid, 0.14 * expand), cL = out(hipL, hipMid, 0.14 * expand);
  const waistL = lerp(a, cL, 0.55), waistR = lerp(b, cR, 0.55);
  waistL.x += (shMid.x - waistL.x) * 0.10; waistR.x += (shMid.x - waistR.x) * 0.10;
  const neckDip = { x: shMid.x, y: shMid.y + u * 0.05 };
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(shMid.x, shMid.y - u * 0.10, b.x, b.y);
  ctx.quadraticCurveTo(waistR.x, waistR.y, cR.x, cR.y);
  ctx.quadraticCurveTo(hipMid.x, hipMid.y + u * 0.10, cL.x, cL.y);
  ctx.quadraticCurveTo(waistL.x, waistL.y, a.x, a.y);
  ctx.closePath();
  return { a, b, cL, cR, neckDip };
}

function drawSuitTorso(ctx, J, pal, u) {
  const { shMid, hipMid } = J;
  const t = torsoPath(ctx, J, u);
  ctx.fillStyle = pal.suit; ctx.fill();
  ctx.save();
  torsoPath(ctx, J, u); ctx.clip();
  // Camisa en V y corbata.
  const chest = lerp(shMid, hipMid, 0.46);
  const neckL = { x: shMid.x - u * 0.17, y: shMid.y - u * 0.02 };
  const neckR = { x: shMid.x + u * 0.17, y: shMid.y - u * 0.02 };
  poly(ctx, [neckL, neckR, chest], pal.shirt, null);
  const knot = lerp(shMid, hipMid, 0.10);
  poly(ctx, [
    { x: knot.x - u * 0.055, y: knot.y - u * 0.07 },
    { x: knot.x + u * 0.055, y: knot.y - u * 0.07 },
    { x: knot.x + u * 0.04, y: knot.y + u * 0.05 },
    { x: knot.x - u * 0.04, y: knot.y + u * 0.05 },
  ], pal.tie, pal.outline);
  const tieEnd = lerp(shMid, hipMid, 0.62);
  poly(ctx, [
    { x: knot.x - u * 0.045, y: knot.y + u * 0.05 },
    { x: knot.x + u * 0.045, y: knot.y + u * 0.05 },
    { x: tieEnd.x + u * 0.06, y: tieEnd.y - u * 0.08 },
    { x: tieEnd.x, y: tieEnd.y },
    { x: tieEnd.x - u * 0.06, y: tieEnd.y - u * 0.08 },
  ], pal.tie, pal.outline);
  // Solapas.
  poly(ctx, [neckL, chest, { x: shMid.x - u * 0.34, y: lerp(shMid, hipMid, 0.3).y }], pal.suitDark, null);
  poly(ctx, [neckR, chest, { x: shMid.x + u * 0.34, y: lerp(shMid, hipMid, 0.3).y }], pal.suitDark, null);
  // Pañuelo de bolsillo y botones.
  const pocket = { x: shMid.x - u * 0.36, y: lerp(shMid, hipMid, 0.34).y };
  poly(ctx, [
    { x: pocket.x - u * 0.07, y: pocket.y }, { x: pocket.x + u * 0.07, y: pocket.y },
    { x: pocket.x, y: pocket.y - u * 0.09 },
  ], '#ffffff', null);
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  [0.68, 0.82].forEach(f => {
    const p = lerp(shMid, hipMid, f);
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.5, u * 0.028), 0, Math.PI * 2); ctx.fill();
  });
  // Cinturón.
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.fillRect(Math.min(t.cL.x, t.cR.x) - u * 0.1, hipMid.y - u * 0.03,
    Math.abs(t.cR.x - t.cL.x) + u * 0.2, u * 0.07);
  ctx.restore();
  torsoPath(ctx, J, u);
  ctx.strokeStyle = pal.outline; ctx.lineWidth = Math.max(1.5, u * 0.02); ctx.stroke();
}

function drawFighterTorso(ctx, J, pal, u, skinId) {
  const { shMid, hipMid, hipL, hipR, left, right } = J;
  torsoPath(ctx, J, u);
  ctx.fillStyle = pal.skin; ctx.fill();
  ctx.save();
  torsoPath(ctx, J, u); ctx.clip();
  // Sombra lateral y musculatura.
  ctx.fillStyle = 'rgba(0,0,0,.12)';
  ctx.fillRect(shMid.x + u * 0.18, shMid.y - u * 0.2, u * 0.6, J.torsoLen + u * 0.4);
  ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = Math.max(1.2, u * 0.022);
  ctx.lineCap = 'round';
  [-1, 1].forEach(sign => { // pectorales
    ctx.beginPath();
    ctx.arc(shMid.x + sign * u * 0.24, lerp(shMid, hipMid, 0.24).y, u * 0.2,
      sign > 0 ? 0.15 * Math.PI : 0.55 * Math.PI, sign > 0 ? 0.75 * Math.PI : 1.15 * Math.PI);
    ctx.stroke();
  });
  [0.48, 0.62, 0.76].forEach(f => { // abdominales
    const p = lerp(shMid, hipMid, f);
    ctx.beginPath(); ctx.moveTo(p.x - u * 0.16, p.y); ctx.lineTo(p.x + u * 0.16, p.y); ctx.stroke();
  });
  ctx.beginPath();
  ctx.moveTo(lerp(shMid, hipMid, 0.42).x, lerp(shMid, hipMid, 0.42).y);
  ctx.lineTo(lerp(shMid, hipMid, 0.88).x, lerp(shMid, hipMid, 0.88).y);
  ctx.stroke();
  if (skinId === 'mcgregor') drawMcGregorTattoos(ctx, J, pal, u);
  else drawJonesTattoo(ctx, J, pal, u);
  ctx.restore();
  torsoPath(ctx, J, u);
  ctx.strokeStyle = pal.outline; ctx.lineWidth = Math.max(1.5, u * 0.02); ctx.stroke();
  // Cinturilla del pantalón corto sobre las caderas.
  const hemL = lerp(hipL, left.knee, 0.34), hemR = lerp(hipR, right.knee, 0.34);
  poly(ctx, [
    { x: hipL.x - u * 0.14, y: hipL.y - u * 0.1 },
    { x: hipR.x + u * 0.14, y: hipR.y - u * 0.1 },
    { x: hemR.x + u * 0.1, y: hemR.y }, { x: hemL.x - u * 0.1, y: hemL.y },
  ], pal.shorts, pal.outline);
  ctx.strokeStyle = pal.shortsTrim; ctx.lineWidth = Math.max(2, u * 0.045);
  ctx.beginPath();
  ctx.moveTo(hipL.x - u * 0.14, hipL.y - u * 0.04);
  ctx.lineTo(hipR.x + u * 0.14, hipR.y - u * 0.04);
  ctx.stroke();
  // Cordón.
  ctx.strokeStyle = '#f5f7fa'; ctx.lineWidth = Math.max(1.2, u * 0.025);
  [-1, 1].forEach(sign => {
    ctx.beginPath();
    ctx.moveTo(hipMid.x, hipMid.y - u * 0.02);
    ctx.quadraticCurveTo(hipMid.x + sign * u * 0.07, hipMid.y + u * 0.1,
      hipMid.x + sign * u * 0.05, hipMid.y + u * 0.18);
    ctx.stroke();
  });
}

function drawMcGregorTattoos(ctx, J, pal, u) {
  const { shMid, hipMid } = J;
  ctx.strokeStyle = pal.tattoo; ctx.fillStyle = pal.tattoo;
  ctx.lineCap = 'round';
  // Alas del pecho.
  [-1, 1].forEach(sign => {
    for (let i = 0; i < 3; i++) {
      const y = lerp(shMid, hipMid, 0.16 + i * 0.07).y;
      ctx.lineWidth = Math.max(1.5, u * (0.045 - i * 0.008));
      ctx.beginPath();
      ctx.moveTo(shMid.x + sign * u * 0.08, y);
      ctx.quadraticCurveTo(shMid.x + sign * u * 0.34, y - u * 0.1,
        shMid.x + sign * u * 0.5, y + u * 0.04);
      ctx.stroke();
    }
  });
  // Corona central.
  const crown = lerp(shMid, hipMid, 0.2);
  poly(ctx, [
    { x: crown.x - u * 0.11, y: crown.y + u * 0.07 },
    { x: crown.x - u * 0.11, y: crown.y - u * 0.05 },
    { x: crown.x - u * 0.04, y: crown.y + u * 0.01 },
    { x: crown.x, y: crown.y - u * 0.09 },
    { x: crown.x + u * 0.04, y: crown.y + u * 0.01 },
    { x: crown.x + u * 0.11, y: crown.y - u * 0.05 },
    { x: crown.x + u * 0.11, y: crown.y + u * 0.07 },
  ], pal.tattoo, null);
  // Gorila estilizado del abdomen.
  const g = lerp(shMid, hipMid, 0.58);
  ctx.beginPath(); ctx.ellipse(g.x, g.y, u * 0.17, u * 0.2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = pal.skin;
  ctx.beginPath(); ctx.ellipse(g.x, g.y - u * 0.03, u * 0.09, u * 0.1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = pal.tattoo;
  [-1, 1].forEach(sign => {
    ctx.beginPath(); ctx.arc(g.x + sign * u * 0.04, g.y - u * 0.05, Math.max(1.2, u * 0.018), 0, Math.PI * 2); ctx.fill();
  });
  ctx.beginPath(); ctx.ellipse(g.x, g.y + u * 0.05, u * 0.055, u * 0.03, 0, 0, Math.PI * 2); ctx.fill();
}

function drawJonesTattoo(ctx, J, pal, u) {
  const { shMid, hipMid } = J;
  ctx.strokeStyle = pal.tattoo; ctx.lineCap = 'round';
  // Letra manuscrita del pecho (garabato) y líneas tribales del hombro.
  const y = lerp(shMid, hipMid, 0.22).y;
  ctx.lineWidth = Math.max(1.4, u * 0.03);
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const x = shMid.x - u * 0.3 + (i / 24) * u * 0.6;
    const yy = y + Math.sin(i * 1.7) * u * 0.035;
    i ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy);
  }
  ctx.stroke();
  [-1, 1].forEach(sign => {
    for (let i = 0; i < 2; i++) {
      ctx.beginPath();
      ctx.arc(shMid.x + sign * u * 0.42, lerp(shMid, hipMid, 0.1).y, u * (0.12 + i * 0.07),
        sign > 0 ? -0.4 : Math.PI - 1.2, sign > 0 ? 1.2 : Math.PI + 0.4);
      ctx.stroke();
    }
  });
}

function drawWoodTorso(ctx, J, pal, u) {
  const { shMid, hipMid } = J;
  torsoPath(ctx, J, u, 0.9);
  ctx.fillStyle = pal.wood; ctx.fill();
  ctx.save();
  torsoPath(ctx, J, u, 0.9); ctx.clip();
  // Vetas y junta de cintura del maniquí.
  ctx.strokeStyle = 'rgba(122,79,38,.45)'; ctx.lineWidth = Math.max(1, u * 0.02);
  [-0.28, -0.12, 0.05, 0.22].forEach(dx => {
    ctx.beginPath();
    ctx.moveTo(shMid.x + dx * u, shMid.y - u * 0.1);
    ctx.quadraticCurveTo(shMid.x + (dx + 0.05) * u, mid(shMid, hipMid).y,
      hipMid.x + dx * u, hipMid.y + u * 0.12);
    ctx.stroke();
  });
  [0.38, 0.72].forEach(f => {
    const p = lerp(shMid, hipMid, f);
    ctx.strokeStyle = 'rgba(90,58,28,.65)'; ctx.lineWidth = Math.max(1.5, u * 0.03);
    ctx.beginPath(); ctx.moveTo(p.x - u * 0.42, p.y); ctx.lineTo(p.x + u * 0.42, p.y); ctx.stroke();
  });
  ctx.restore();
  torsoPath(ctx, J, u, 0.9);
  ctx.strokeStyle = pal.outline; ctx.lineWidth = Math.max(1.5, u * 0.02); ctx.stroke();
  ball(ctx, hipMid, u * 0.14, pal.joint, pal.outline);
}

function drawLogBody(ctx, J, pal, u) {
  // Tronco único cabeza+torso, de encima de la nariz a las caderas.
  const { nose, shMid, hipMid } = J;
  const top = { x: nose.x, y: nose.y - u * 0.62 };
  const bottom = { x: hipMid.x, y: hipMid.y + u * 0.16 };
  const halfTop = u * 0.34, halfBottom = u * 0.44;
  const axis = unit(top, bottom), n = { x: -axis.y, y: axis.x };
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(top.x - n.x * halfTop, top.y - n.y * halfTop);
    ctx.quadraticCurveTo(top.x + axis.x * -u * 0.18, top.y + axis.y * -u * 0.18,
      top.x + n.x * halfTop, top.y + n.y * halfTop);
    ctx.quadraticCurveTo(mid(top, bottom).x + n.x * halfBottom * 1.08,
      mid(top, bottom).y + n.y * halfBottom * 1.08,
      bottom.x + n.x * halfBottom, bottom.y + n.y * halfBottom);
    ctx.quadraticCurveTo(bottom.x + axis.x * u * 0.14, bottom.y + axis.y * u * 0.14,
      bottom.x - n.x * halfBottom, bottom.y - n.y * halfBottom);
    ctx.quadraticCurveTo(mid(top, bottom).x - n.x * halfBottom * 1.08,
      mid(top, bottom).y - n.y * halfBottom * 1.08,
      top.x - n.x * halfTop, top.y - n.y * halfTop);
    ctx.closePath();
  };
  path();
  ctx.fillStyle = pal.wood; ctx.fill();
  ctx.save();
  path(); ctx.clip();
  // Corteza: vetas verticales onduladas y nudos.
  ctx.strokeStyle = 'rgba(90,55,22,.5)'; ctx.lineCap = 'round';
  [-0.3, -0.16, 0.02, 0.18, 0.32].forEach((dx, i) => {
    ctx.lineWidth = Math.max(1.2, u * (0.028 + (i % 2) * 0.014));
    ctx.beginPath();
    ctx.moveTo(top.x + dx * u, top.y - u * 0.1);
    ctx.quadraticCurveTo(shMid.x + (dx + 0.06) * u, mid(shMid, hipMid).y,
      bottom.x + dx * u * 1.2, bottom.y + u * 0.1);
    ctx.stroke();
  });
  [[-0.22, 0.55], [0.24, 0.78]].forEach(([dx, f]) => {
    const p = lerp(top, bottom, f);
    ctx.strokeStyle = 'rgba(80,48,18,.7)'; ctx.lineWidth = Math.max(1.2, u * 0.025);
    ctx.beginPath(); ctx.ellipse(p.x + dx * u, p.y, u * 0.07, u * 0.1, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(p.x + dx * u, p.y, u * 0.032, u * 0.05, 0, 0, Math.PI * 2); ctx.stroke();
  });
  // Anillos de la parte superior del tronco.
  ctx.strokeStyle = 'rgba(240,210,160,.55)';
  [0.16, 0.24].forEach(r => {
    ctx.beginPath();
    ctx.ellipse(top.x, top.y + u * 0.02, u * r, u * r * 0.42, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
  });
  ctx.restore();
  path();
  ctx.strokeStyle = pal.outline; ctx.lineWidth = Math.max(1.5, u * 0.022); ctx.stroke();
}

function drawArm(ctx, s, pal, u, skinId) {
  const { sh, elbow, wrist } = s;
  if (pal.kind === 'suit') {
    limb(ctx, sh, elbow, u * 0.30, u * 0.24, pal.suit, pal.outline);
    limb(ctx, elbow, wrist, u * 0.24, u * 0.18, pal.suit, pal.outline);
    // Puño de camisa.
    limb(ctx, lerp(elbow, wrist, 0.82), wrist, u * 0.20, u * 0.19, pal.shirt, pal.outline);
  } else if (pal.kind === 'fighter') {
    limb(ctx, sh, elbow, u * 0.32, u * 0.26, pal.skin, pal.outline);
    limb(ctx, elbow, wrist, u * 0.26, u * 0.20, pal.skin, pal.outline);
    if (skinId === 'mcgregor') { // manga de tatuaje
      ctx.strokeStyle = pal.tattoo; ctx.lineCap = 'round';
      [0.25, 0.5, 0.75].forEach(f => {
        const p = lerp(sh, elbow, f), q = lerp(elbow, wrist, f);
        ctx.lineWidth = Math.max(1.5, u * 0.05);
        ctx.beginPath(); ctx.moveTo(p.x - u * 0.1, p.y); ctx.lineTo(p.x + u * 0.1, p.y + u * 0.05); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(q.x - u * 0.08, q.y); ctx.lineTo(q.x + u * 0.08, q.y + u * 0.04); ctx.stroke();
      });
    }
  } else if (pal.kind === 'wood') {
    limb(ctx, sh, elbow, u * 0.22, u * 0.18, pal.wood, pal.outline);
    limb(ctx, elbow, wrist, u * 0.18, u * 0.15, pal.wood, pal.outline);
    ball(ctx, sh, u * 0.15, pal.joint, pal.outline);
    ball(ctx, elbow, u * 0.12, pal.joint, pal.outline);
  } else { // log: brazos de palo
    limb(ctx, sh, elbow, u * 0.12, u * 0.10, pal.woodDark, pal.outline);
    limb(ctx, elbow, wrist, u * 0.10, u * 0.09, pal.woodDark, pal.outline);
  }
}

function drawHand(ctx, s, pal, u) {
  const { elbow, wrist } = s;
  const d = unit(elbow, wrist);
  if (pal.kind === 'fighter') { // guante de MMA
    const c = { x: wrist.x + d.x * u * 0.1, y: wrist.y + d.y * u * 0.1 };
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(Math.atan2(d.y, d.x));
    ctx.beginPath(); ctx.ellipse(0, 0, u * 0.20, u * 0.17, 0, 0, Math.PI * 2);
    ctx.fillStyle = pal.glove; ctx.fill();
    ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(u * 0.05, -u * 0.13, u * 0.09, u * 0.07, 0.5, 0, Math.PI * 2);
    ctx.fillStyle = pal.glove; ctx.fill(); ctx.stroke(); // pulgar
    ctx.fillStyle = pal.gloveTrim; // muñequera
    ctx.fillRect(-u * 0.22, -u * 0.13, u * 0.09, u * 0.26);
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = Math.max(1, u * 0.025);
    ctx.beginPath(); ctx.arc(u * 0.04, 0, u * 0.12, -1.1, 1.1); ctx.stroke();
    ctx.restore();
    return;
  }
  const r = pal.kind === 'log' ? u * 0.11 : u * 0.13;
  ball(ctx, wrist, r, pal.kind === 'wood' ? pal.wood : pal.skin, pal.outline);
  if (pal.kind === 'suit') { // dedos insinuados
    ctx.strokeStyle = 'rgba(90,55,35,.55)'; ctx.lineWidth = Math.max(1, u * 0.018);
    [-0.5, 0, 0.5].forEach(k => {
      ctx.beginPath();
      ctx.moveTo(wrist.x + d.x * r * 0.4 - d.y * r * k, wrist.y + d.y * r * 0.4 + d.x * r * k);
      ctx.lineTo(wrist.x + d.x * r * 1.25 - d.y * r * k, wrist.y + d.y * r * 1.25 + d.x * r * k);
      ctx.stroke();
    });
  }
}

// Bate de béisbol en la mano derecha de Tung Tung (dirección del antebrazo).
function drawBat(ctx, s, pal, u) {
  const { elbow, wrist } = s;
  const d = unit(elbow, wrist);
  const grip = { x: wrist.x - d.x * u * 0.16, y: wrist.y - d.y * u * 0.16 };
  const tip = { x: wrist.x + d.x * u * 1.05, y: wrist.y + d.y * u * 1.05 };
  limb(ctx, grip, lerp(grip, tip, 0.45), u * 0.09, u * 0.12, '#8a5a33', pal.outline);
  limb(ctx, lerp(grip, tip, 0.4), tip, u * 0.13, u * 0.24, '#d9b078', pal.outline);
  // Vetas del bate y pomo.
  ctx.strokeStyle = 'rgba(122,79,38,.6)'; ctx.lineWidth = Math.max(1, u * 0.022);
  ctx.beginPath();
  ctx.moveTo(lerp(grip, tip, 0.5).x, lerp(grip, tip, 0.5).y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ball(ctx, grip, u * 0.085, '#6e4525', pal.outline);
}

// ---- Cabezas ----
function headTilt(J) {
  if (!J.earL || !J.earR || dist(J.earL, J.earR) < 4) return 0;
  let a = Math.atan2(J.earR.y - J.earL.y, J.earR.x - J.earL.x);
  // En espejo el vector oreja→oreja puede apuntar al revés: quédate con la
  // inclinación, no con un giro de 180°.
  while (a > Math.PI / 2) a -= Math.PI;
  while (a < -Math.PI / 2) a += Math.PI;
  return clamp(a, -0.6, 0.6);
}

function drawPhotoHead(ctx, J, pal, u, skinId, scale) {
  const img = headImage(skinId);
  if (!img) return false;
  let headW = u * 0.82;
  if (J.earL && J.earR) headW = clamp(dist(J.earL, J.earR) * 2.3, u * 0.55, u * 1.05);
  headW *= scale;
  const headH = headW * (img.naturalHeight / img.naturalWidth);
  ctx.save();
  ctx.translate(J.nose.x, J.nose.y);
  ctx.rotate(headTilt(J));
  // La nariz queda aprox. al 57% de la altura del recorte elíptico.
  ctx.drawImage(img, -headW / 2, -headH * 0.57, headW, headH);
  ctx.restore();
  return true;
}

function drawDrawnHead(ctx, J, pal, u, skinId, scale) {
  const rx = u * 0.31 * scale, ry = u * 0.39 * scale;
  const c = { x: J.nose.x, y: J.nose.y - ry * 0.08 };
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(headTilt(J));
  if (skinId === 'tungtung') { // cara pintada sobre el tronco
    ctx.fillStyle = '#fff8ec';
    [-1, 1].forEach(sign => {
      ctx.beginPath(); ctx.ellipse(sign * rx * 0.42, -ry * 0.18, rx * 0.30, ry * 0.34, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#1b1208';
      ctx.beginPath(); ctx.arc(sign * rx * 0.42, -ry * 0.12, rx * 0.13, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff8ec';
      ctx.beginPath(); ctx.arc(sign * rx * 0.38, -ry * 0.2, rx * 0.05, 0, Math.PI * 2); ctx.fill();
    });
    ctx.strokeStyle = '#1b1208'; ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, u * 0.035);
    ctx.beginPath(); ctx.arc(0, ry * 0.28, rx * 0.42, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    ctx.lineWidth = Math.max(1.5, u * 0.028);
    [-1, 1].forEach(sign => { // cejas
      ctx.beginPath();
      ctx.moveTo(sign * rx * 0.18, -ry * 0.62);
      ctx.quadraticCurveTo(sign * rx * 0.45, -ry * 0.74, sign * rx * 0.7, -ry * 0.6);
      ctx.stroke();
    });
    ctx.restore();
    return;
  }
  const face = skinId === 'muneco' ? pal.wood : pal.skin;
  // Orejas y cara.
  [-1, 1].forEach(sign => {
    ctx.beginPath(); ctx.ellipse(sign * rx * 0.98, ry * 0.05, rx * 0.18, ry * 0.24, 0, 0, Math.PI * 2);
    ctx.fillStyle = face; ctx.fill();
    ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.2; ctx.stroke();
  });
  ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = face; ctx.fill();
  ctx.strokeStyle = pal.outline; ctx.lineWidth = Math.max(1.2, u * 0.018); ctx.stroke();
  if (skinId === 'muneco') { // vetas + cara pintada mínima
    ctx.strokeStyle = 'rgba(122,79,38,.5)'; ctx.lineWidth = Math.max(1, u * 0.02);
    [-0.45, 0, 0.45].forEach(dx => {
      ctx.beginPath();
      ctx.moveTo(dx * rx, -ry * 0.85);
      ctx.quadraticCurveTo((dx + 0.12) * rx, 0, dx * rx, ry * 0.85);
      ctx.stroke();
    });
    ctx.fillStyle = '#4a2f16';
    [-1, 1].forEach(sign => {
      ctx.beginPath(); ctx.arc(sign * rx * 0.36, -ry * 0.12, Math.max(1.5, rx * 0.09), 0, Math.PI * 2); ctx.fill();
    });
    ctx.strokeStyle = '#4a2f16'; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.5, u * 0.028);
    ctx.beginPath(); ctx.arc(0, ry * 0.3, rx * 0.4, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
    ctx.restore();
    return;
  }
  // Barba (bajo la boca, siguiendo la mandíbula).
  if (pal.beard) {
    ctx.strokeStyle = pal.beard;
    ctx.lineWidth = ry * (skinId === 'pedro' ? 0.34 : 0.48);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(0, ry * 0.12, rx * 0.78, ry * 0.72, 0, 0.12 * Math.PI, 0.88 * Math.PI);
    ctx.stroke();
  }
  // Pelo.
  if (pal.hair) {
    ctx.beginPath();
    ctx.ellipse(0, -ry * 0.42, rx * 1.0, ry * 0.62, 0, Math.PI * 0.95, Math.PI * 2.05);
    ctx.quadraticCurveTo(rx * 0.4, -ry * 0.52, 0, -ry * 0.46);
    ctx.quadraticCurveTo(-rx * 0.5, -ry * 0.58, -rx, -ry * 0.42);
    ctx.closePath();
    ctx.fillStyle = pal.hair; ctx.fill();
  }
  // Cejas, ojos, nariz, boca.
  ctx.strokeStyle = 'rgba(30,20,14,.85)'; ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.5, u * 0.03);
  [-1, 1].forEach(sign => {
    ctx.beginPath();
    ctx.moveTo(sign * rx * 0.16, -ry * 0.3);
    ctx.lineTo(sign * rx * 0.58, -ry * 0.34);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.ellipse(sign * rx * 0.37, -ry * 0.14, rx * 0.17, ry * 0.11, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1b1208';
    ctx.beginPath(); ctx.arc(sign * rx * 0.37, -ry * 0.14, Math.max(1.2, rx * 0.075), 0, Math.PI * 2); ctx.fill();
  });
  ctx.strokeStyle = 'rgba(90,55,35,.7)'; ctx.lineWidth = Math.max(1.2, u * 0.022);
  ctx.beginPath();
  ctx.moveTo(rx * 0.04, -ry * 0.05);
  ctx.quadraticCurveTo(-rx * 0.08, ry * 0.22, rx * 0.08, ry * 0.3);
  ctx.stroke();
  ctx.strokeStyle = skinId === 'jones' ? '#3d2113' : '#8a4a3a';
  ctx.lineWidth = Math.max(1.5, u * 0.032);
  ctx.beginPath();
  ctx.arc(0, ry * 0.42, rx * 0.34, 0.18 * Math.PI, 0.82 * Math.PI);
  ctx.stroke();
  if (skinId === 'mcgregor') { // tatuaje del cuello
    ctx.strokeStyle = pal.tattoo; ctx.lineWidth = Math.max(1.2, u * 0.025);
    ctx.beginPath(); ctx.moveTo(-rx * 0.3, ry * 0.92); ctx.lineTo(rx * 0.3, ry * 0.92); ctx.stroke();
  }
  ctx.restore();
}

// ---- API principal ----
export function drawSkin(ctx, lm, skinId, w, h, opts = {}) {
  if (!ctx || !Array.isArray(lm) || !(w > 0) || !(h > 0)) return false;
  const pal = PALETTES[skinId] || PALETTES.muneco;
  const id = PALETTES[skinId] ? skinId : 'muneco';
  const J = joints(lm, w, h);
  if (!J) return false;
  const u = J.u;
  const scale = Number.isFinite(opts.scale) ? clamp(opts.scale, 0.4, 2.5) : 1;

  ctx.save();
  if (Number.isFinite(opts.alpha)) ctx.globalAlpha *= clamp(opts.alpha, 0, 1);
  ctx.lineJoin = 'round';

  if (opts.shadow !== false) {
    const feetY = Math.max(J.left.ankle.y, J.right.ankle.y) + u * 0.08;
    ctx.beginPath();
    ctx.ellipse(J.hipMid.x, feetY, u * 0.62, u * 0.11, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.fill();
  }

  // Piernas → torso → brazos → bate → manos → cuello → cabeza.
  drawLeg(ctx, J.left, pal, u);
  drawLeg(ctx, J.right, pal, u);
  if (pal.kind === 'suit') drawSuitTorso(ctx, J, pal, u);
  else if (pal.kind === 'fighter') drawFighterTorso(ctx, J, pal, u, id);
  else if (pal.kind === 'wood') drawWoodTorso(ctx, J, pal, u);
  else drawLogBody(ctx, J, pal, u);

  drawArm(ctx, J.left, pal, u, id);
  drawArm(ctx, J.right, pal, u, id);
  if (id === 'tungtung') drawBat(ctx, J.right, pal, u);
  drawHand(ctx, J.left, pal, u);
  drawHand(ctx, J.right, pal, u);

  if (pal.kind !== 'log') { // cuello
    const neckTop = { x: J.nose.x, y: J.nose.y + u * 0.3 * scale };
    limb(ctx, neckTop, { x: J.shMid.x, y: J.shMid.y + u * 0.04 },
      u * 0.3, u * 0.36, pal.kind === 'wood' ? pal.woodDark : pal.skin, null);
  }
  if (!drawPhotoHead(ctx, J, pal, u, id, scale)) drawDrawnHead(ctx, J, pal, u, id, scale);

  ctx.restore();
  return true;
}

// ---- Pose sintética para dibujar una skin sobre el bot 2D ----
// Adapta la idea de syntheticPose (vision.js) a los estados del bot
// (guard|jab|cross|kick|dodge|block|stunned|ko) usando offsetX/state/stateT.
export function poseFromBot(bot) {
  const cx = clamp(0.5 + (Number.isFinite(bot?.offsetX) ? bot.offsetX : 0), 0.14, 0.86);
  const state = bot?.state || 'guard';
  const st = Number.isFinite(bot?.stateT) ? bot.stateT : 0;
  const punch = (speed) => Math.sin(clamp(st * speed, 0, 1) * Math.PI);

  const duck = state === 'dodge' ? 0.075 : 0;
  const lean = state === 'dodge' ? 0.05 : state === 'stunned' ? Math.sin(st * 11) * 0.03 : 0;
  const bounce = state === 'guard' || state === 'block' ? Math.sin(st * 5.2) * 0.008 : 0;

  const head = { x: cx + lean, y: 0.28 + duck + bounce };
  const shY = 0.40 + duck * 0.7 + bounce;
  const hipY = 0.62 + duck * 0.35 + bounce * 0.5;
  const twist = state === 'cross' ? punch(2.0) * 0.03 : state === 'jab' ? -punch(2.2) * 0.02 : 0;

  const lm = Array.from({ length: 33 }, () => ({ x: cx, y: hipY }));
  lm[0] = { ...head };                                            // nariz
  lm[2] = { x: head.x - 0.022, y: head.y - 0.012 };               // ojo izq.
  lm[5] = { x: head.x + 0.022, y: head.y - 0.012 };               // ojo der.
  lm[7] = { x: head.x - 0.045, y: head.y };                       // oreja izq.
  lm[8] = { x: head.x + 0.045, y: head.y };                       // oreja der.
  lm[11] = { x: cx - 0.075 + lean * 0.8 + twist, y: shY };        // hombro izq.
  lm[12] = { x: cx + 0.075 + lean * 0.8 - twist, y: shY };        // hombro der.
  lm[23] = { x: cx - 0.05, y: hipY };                             // cadera izq.
  lm[24] = { x: cx + 0.05, y: hipY };                             // cadera der.
  lm[25] = { x: cx - 0.07, y: 0.81 };                             // rodilla izq.
  lm[26] = { x: cx + 0.07, y: 0.81 };                             // rodilla der.
  lm[27] = { x: cx - 0.085, y: 0.96 };                            // tobillo izq.
  lm[28] = { x: cx + 0.085, y: 0.96 };                            // tobillo der.
  lm[29] = { x: cx - 0.095, y: 0.975 }; lm[30] = { x: cx + 0.095, y: 0.975 };
  lm[31] = { x: cx - 0.05, y: 0.985 };  lm[32] = { x: cx + 0.12, y: 0.985 };

  // Guardia por defecto: puños junto a la barbilla, codos fuera.
  lm[13] = { x: cx - 0.115 + lean * 0.6, y: 0.52 + duck * 0.5 };
  lm[14] = { x: cx + 0.115 + lean * 0.6, y: 0.52 + duck * 0.5 };
  lm[15] = { x: cx - 0.045 + lean, y: 0.345 + duck + bounce };
  lm[16] = { x: cx + 0.045 + lean, y: 0.345 + duck + bounce };

  const tele = bot?.pendingAttack?.phase === 'telegraph' ? bot.pendingAttack.type : null;
  if (tele === 'jab') {           // AVISO: puño izq. muy atrás y fuera, sostenido
    lm[13] = { x: cx - 0.20, y: 0.46 }; lm[15] = { x: cx - 0.24, y: 0.30 };
  } else if (tele === 'cross') {  // AVISO: puño der. muy atrás y fuera
    lm[14] = { x: cx + 0.20, y: 0.46 }; lm[16] = { x: cx + 0.24, y: 0.30 };
  } else if (tele === 'kick') {   // AVISO: rodilla der. cargada atrás
    lm[26] = { x: cx + 0.16, y: 0.74 }; lm[28] = { x: cx + 0.24, y: 0.90 };
    lm[32] = { x: lm[28].x + 0.04, y: lm[28].y + 0.01 };
    lm[15] = { x: cx - 0.09, y: 0.42 }; lm[16] = { x: cx + 0.1, y: 0.46 };
  } else if (state === 'jab') {          // puño izq. hacia la cámara/centro
    const p = punch(2.2);
    lm[15] = { x: lm[15].x + p * 0.035, y: lm[15].y - p * 0.02 };
    lm[13] = { x: lm[13].x - p * 0.02, y: lm[13].y + p * 0.03 };
  } else if (state === 'cross') { // puño der. hacia la cámara/centro
    const p = punch(2.0);
    lm[16] = { x: lm[16].x - p * 0.035, y: lm[16].y - p * 0.02 };
    lm[14] = { x: lm[14].x + p * 0.02, y: lm[14].y + p * 0.03 };
  } else if (state === 'kick') {  // patada lateral con la pierna der.
    const p = punch(1.7);
    lm[26] = { x: cx + 0.07 + p * 0.09, y: 0.81 - p * 0.17 };
    lm[28] = { x: cx + 0.085 + p * 0.19, y: 0.96 - p * 0.34 };
    lm[32] = { x: lm[28].x + 0.04, y: lm[28].y + 0.01 };
    lm[15] = { x: cx - 0.09, y: 0.42 }; // brazos de equilibrio
    lm[16] = { x: cx + 0.1, y: 0.46 };
  } else if (state === 'block') { // antebrazos delante de la cara
    lm[15] = { x: head.x - 0.028, y: head.y + 0.045 };
    lm[16] = { x: head.x + 0.028, y: head.y + 0.045 };
    lm[13] = { x: cx - 0.09, y: 0.5 };
    lm[14] = { x: cx + 0.09, y: 0.5 };
  } else if (state === 'stunned') { // brazos caídos, balanceo
    const sway = Math.sin(st * 9) * 0.02;
    lm[13] = { x: cx - 0.1 + sway, y: 0.55 };
    lm[14] = { x: cx + 0.1 + sway, y: 0.55 };
    lm[15] = { x: cx - 0.09 + sway, y: 0.68 };
    lm[16] = { x: cx + 0.09 + sway, y: 0.68 };
  }

  // Dedos de la mano junto a cada muñeca (17-22).
  [[17, 15, -0.012], [19, 15, 0.004], [21, 15, 0.014],
   [18, 16, 0.012], [20, 16, -0.004], [22, 16, -0.014]].forEach(([i, wrist, dx]) => {
    lm[i] = { x: lm[wrist].x + dx, y: lm[wrist].y + 0.018 };
  });

  if (state === 'ko') { // caída hacia atrás girando sobre los pies
    const p = clamp(st * 1.6, 0, 1);
    const ang = -p * (Math.PI / 2.15);
    const pivot = { x: cx, y: 0.96 };
    const cos = Math.cos(ang), sin = Math.sin(ang);
    for (let i = 0; i < lm.length; i++) {
      const dx = lm[i].x - pivot.x, dy = lm[i].y - pivot.y;
      lm[i] = { x: pivot.x + dx * cos - dy * sin, y: pivot.y + dx * sin + dy * cos };
    }
  }
  return lm;
}
