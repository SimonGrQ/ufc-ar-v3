// Bot luchador 3D procedural (Three.js) + IA. Sin assets externos ni likeness real.
import * as THREE from 'three';
import { botDifficulty, botAttackPlan } from './combat.js';

export const DIFFICULTY = { facil: botDifficulty('facil'), dificil: botDifficulty('dificil') };

const mat = (color, rough = 0.6) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.05 });

function limb(radius, length, color) {
  const geo = new THREE.CapsuleGeometry(radius, length, 6, 12);
  const mesh = new THREE.Mesh(geo, mat(color));
  mesh.position.y = -length / 2;
  const pivot = new THREE.Group();
  pivot.add(mesh);
  return pivot;
}

export class Bot {
  constructor(scene, difficulty = 'normal') {
    this.cfg = botDifficulty(difficulty); this.difficulty = difficulty;
    this.state = 'guard'; // guard|jab|cross|kick|dodge|block|stunned|ko
    this.stateT = 0;
    this.attackTimer = 2.5;
    this.pendingAttack = null; // {id,type,plan,phase:'telegraph'|'strike',t,warning}
    this.attackSeq = 0;
    this.offsetX = 0;          // desplazamiento lateral en pantalla [-0.22, 0.22]
    this.targetX = 0;
    this.flash = 0;
    this.skinId = 'muneco';
    this.reactCooldown = 0;
    this.build(scene);
  }

  build(scene) {
    const skin = 0xc98a5e, shorts = 0x14213d, glove = 0xd90429, accent = 0x19b8d6;
    this.root = new THREE.Group();
    this.hips = new THREE.Group(); this.hips.position.y = 0.95; this.root.add(this.hips);

    this.torsoMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 8, 16), mat(skin, 0.55));
    this.torsoMesh.position.y = 0.38; this.torsoMesh.scale.set(1.15, 1, 0.72); this.hips.add(this.torsoMesh); this.legMeshes = [];
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.29, 0.16, 20), mat(shorts));
    belt.position.y = 0.02; belt.scale.z = 0.75; this.hips.add(belt);
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.035, 20), mat(accent, 0.4));
    stripe.position.y = 0.09; stripe.scale.z = 0.75; this.hips.add(stripe);

    this.head = new THREE.Group(); this.head.position.y = 0.86; this.hips.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 18), mat(skin, 0.5));
    skull.scale.set(0.92, 1.08, 0.98); this.head.add(skull);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.175, 24, 12, 0, Math.PI * 2, 0, 1.25), mat(0x1b1b1b, 0.85));
    hair.position.y = 0.02; this.head.add(hair);
    [-0.06, 0.06].forEach(x => {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), mat(0x111111, 0.3));
      eye.position.set(x, 0.02, 0.155); this.head.add(eye);
    });
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.018, 0.01), mat(0x7a3b2e));
    mouth.position.set(0, -0.075, 0.16); this.head.add(mouth);

    const makeArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(0.3 * side, 0.62, 0);
      const upper = limb(0.075, 0.26, skin); shoulder.add(upper);
      const elbow = new THREE.Group(); elbow.position.y = -0.34; upper.add(elbow);
      const fore = limb(0.065, 0.22, skin); elbow.add(fore);
      const gloveMesh = new THREE.Mesh(new THREE.SphereGeometry(0.105, 18, 14), mat(glove, 0.45));
      gloveMesh.position.y = -0.32; gloveMesh.scale.set(0.95, 1.15, 1.05); fore.add(gloveMesh);
      // Anillo de aviso (telegraph): oculto hasta que este brazo anuncia golpe.
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.20, 32),
        new THREE.MeshBasicMaterial({ color: 0xff2233, transparent: true, opacity: 0.95, side: THREE.DoubleSide }));
      ring.position.copy(gloveMesh.position); ring.visible = false; fore.add(ring);
      this.hips.add(shoulder);
      return { shoulder, elbow, meshes: [upper.children[0], fore.children[0], gloveMesh], ring };
    };
    this.armL = makeArm(-1); this.armR = makeArm(1);

    const makeLeg = (side) => {
      const hip = new THREE.Group(); hip.position.set(0.14 * side, -0.05, 0);
      const thigh = limb(0.095, 0.3, skin); hip.add(thigh);
      const shortLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.24, 14), mat(shorts));
      shortLeg.position.y = -0.14; thigh.add(shortLeg); this.legMeshes.push(shortLeg);
      const knee = new THREE.Group(); knee.position.y = -0.44; thigh.add(knee);
      const shin = limb(0.07, 0.3, skin); knee.add(shin);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.2), mat(skin));
      foot.position.set(0, -0.42, 0.05); shin.add(foot);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.21, 32),
        new THREE.MeshBasicMaterial({ color: 0xff2233, transparent: true, opacity: 0.95, side: THREE.DoubleSide }));
      ring.position.copy(foot.position); ring.visible = false; shin.add(ring);
      this.hips.add(hip);
      return { hip, knee, meshes: [thigh.children[0], shin.children[0], foot], ring };
    };
    this.legL = makeLeg(-1); this.legR = makeLeg(1);

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 32),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 }),
    );
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.01; this.root.add(shadow);

    this.root.position.set(0, -1.05, -3.1);
    scene.add(this.root);
    this.materials = [];
    this.root.traverse(o => { if (o.isMesh && o.material.emissive) this.materials.push(o.material); });
  }

  setState(state) { this.state = state; this.stateT = 0; }

  // Zonas de impacto en coordenadas normalizadas de pantalla (aprox. según offset).
  zones() {
    const cx = 0.5 + this.offsetX;
    const duck = this.state === 'dodge' ? 0.09 : 0;
    return [
      { x: cx, y: 0.30 + duck, r: 0.115, part: 'head' },
      { x: cx, y: 0.52 + duck * 0.5, r: 0.17, part: 'torso' },
    ];
  }

  // Decide reacción ante un golpe entrante: 'dodge' | 'block' | 'hit'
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
    else if (this.state === 'guard') this.setState('stunned'), this.stateT = 0.25;
  }

  // Devuelve ataque lanzado este frame: {type} | null. El modo resuelve el daño.
  update(dt, t, canAttack = true) {
    this.stateT += dt;
    this.reactCooldown = Math.max(0, this.reactCooldown - dt);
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
          this.setState('guard');
          const [min, max] = this.cfg.attackEvery;
          this.attackTimer = min + Math.random() * (max - min);
        }
      }
    }

    if ((this.state === 'dodge' || this.state === 'block') && this.stateT > 0.55) this.setState('guard');
    if (this.state === 'stunned' && this.stateT > 0.8) this.setState('guard');

    this.animate(dt, t);
    return launched;
  }

  animate(dt, t) {
    const s = this.state, st = this.stateT;
    const bounce = Math.sin(t * 2.6) * 0.010;
    this.root.position.x = this.offsetX * 3.4;
    this.root.position.y = -1.05 + (s === 'ko' ? 0 : bounce);
    this.root.rotation.y = Math.sin(t * 0.9) * 0.03;
    this.hips.rotation.z = Math.sin(t * 2.6) * 0.015;
    this.hips.position.y = 0.95;

    // Guardia por defecto
    let aL = { x: -0.75, z: 0.35, e: -1.9 }, aR = { x: -0.85, z: -0.35, e: -2.0 };
    let lL = { x: -0.12, k: 0.22 }, lR = { x: 0.14, k: 0.28 };
    const punch = (p) => Math.sin(Math.min(1, p) * Math.PI);

    const telegraphing = this.pendingAttack?.phase === 'telegraph';
    if (telegraphing) { // aviso exagerado SOSTENIDO todo el warning: extremidad muy atrás
      const shake = Math.sin(t * 26) * 0.05;
      if (this.pendingAttack.type === 'jab') aL = { x: 0.55 + shake, z: 0.95, e: -2.5 };
      if (this.pendingAttack.type === 'cross') aR = { x: 0.55 + shake, z: -0.95, e: -2.5 };
      if (this.pendingAttack.type === 'kick') { lR = { x: 0.85 + shake, k: 1.35 }; this.hips.rotation.z = 0.18; }
    } else if (s === 'jab') aL = { x: -0.75 - punch(st * 2.2) * 0.85, z: 0.1, e: -1.9 + punch(st * 2.2) * 1.75 };
    if (!telegraphing && s === 'cross') { aR = { x: -0.85 - punch(st * 2.0) * 0.9, z: -0.05, e: -2.0 + punch(st * 2.0) * 1.85 }; this.hips.rotation.y = -punch(st * 2.0) * 0.5; }
    else if (telegraphing && this.pendingAttack.type === 'cross') this.hips.rotation.y = 0.45;
    else if (telegraphing && this.pendingAttack.type === 'jab') this.hips.rotation.y = -0.4;
    else this.hips.rotation.y *= 0.8;
    if (!telegraphing && s === 'kick') { const p = punch(st * 1.7); lR = { x: 0.14 - p * 1.5, k: 0.28 - p * 0.2 }; this.hips.rotation.z = -p * 0.35; }
    if (s === 'block') { aL = { x: -1.15, z: 0.12, e: -2.25 }; aR = { x: -1.15, z: -0.12, e: -2.25 }; }
    if (s === 'dodge') { this.hips.position.y = 0.78; this.hips.rotation.z = 0.28; }
    if (s === 'stunned') { this.hips.rotation.z = Math.sin(st * 14) * 0.1; this.head.rotation.z = Math.sin(st * 11) * 0.22; }
    else this.head.rotation.z *= 0.8;
    if (s === 'ko') {
      const p = Math.min(1, st * 1.6);
      this.root.rotation.x = -p * Math.PI / 2.15;
      this.root.position.y = -1.05 + p * 0.15;
      aL = { x: -0.3, z: 0.9, e: -0.4 }; aR = { x: -0.3, z: -0.9, e: -0.4 };
    } else this.root.rotation.x *= 0.8;

    const lerp = (cur, target) => cur + (target - cur) * Math.min(1, dt * 14);
    const applyArm = (arm, pose) => {
      arm.shoulder.rotation.x = lerp(arm.shoulder.rotation.x, pose.x);
      arm.shoulder.rotation.z = lerp(arm.shoulder.rotation.z, pose.z);
      arm.elbow.rotation.x = lerp(arm.elbow.rotation.x, pose.e);
    };
    applyArm(this.armL, aL); applyArm(this.armR, aR);
    this.legL.hip.rotation.x = lerp(this.legL.hip.rotation.x, lL.x);
    this.legL.knee.rotation.x = lerp(this.legL.knee.rotation.x, lL.k);
    this.legR.hip.rotation.x = lerp(this.legR.hip.rotation.x, lR.x);
    this.legR.knee.rotation.x = lerp(this.legR.knee.rotation.x, lR.k);

    this.flash = Math.max(0, this.flash - dt * 5);
    this.materials.forEach(m => m.emissive?.setRGB(this.flash * 0.55, this.flash * 0.08, this.flash * 0.05));
    // Extremidad atacante en rojo + anillo pulsante durante todo el aviso.
    const limbs = { jab: this.armL, cross: this.armR, kick: this.legR };
    for (const [type, limbPart] of Object.entries(limbs)) {
      const active = telegraphing && this.pendingAttack.type === type;
      if (limbPart.ring) {
        limbPart.ring.visible = active;
        if (active) { const sc = 1 + Math.sin(t * 14) * 0.22; limbPart.ring.scale.set(sc, sc, 1); }
      }
      if (active) limbPart.meshes?.forEach(m => m.material.emissive?.setRGB(0.85, 0.04, 0.04));
    }
  }

  // Skin: recolorea materiales y, para caras reales, plano con la foto sobre la cabeza.
  setSkin(skinId) {
    this.skinId = skinId;
    const palettes = {
      muneco: [0xc9a06a, 0x8a6a42], tungtung: [0x9a6b3f, 0x6e4a28],
      pedro: [0x16294d, 0x16294d], abascal: [0x23262b, 0x23262b],
      mcgregor: [0xd9a37e, 0x1d7a3a], jones: [0x6b4a2f, 0x111111],
    };
    const [torsoColor, legColor] = palettes[skinId] || palettes.muneco;
    if (this.torsoMesh) this.torsoMesh.material.color.setHex(torsoColor);
    (this.legMeshes || []).forEach(m => m.material.color.setHex(legColor));
    if (this.facePlane) { this.head.remove(this.facePlane); this.facePlane = null; }
    if (this.batMesh) { this.armR.elbow.remove(this.batMesh); this.batMesh = null; }
    const faces = { pedro: 'assets/skins/pedro-head.png', abascal: 'assets/skins/abascal-head.png', mcgregor: 'assets/skins/mcgregor-head.png', jones: 'assets/skins/jones-head.png' };
    if (faces[skinId] && typeof THREE !== 'undefined') {
      const tex = new THREE.TextureLoader().load(faces[skinId]);
      this.facePlane = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.44),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
      this.facePlane.position.set(0, 0.02, 0.19);
      this.head.add(this.facePlane);
    }
    if (skinId === 'tungtung' && typeof THREE !== 'undefined') {
      this.batMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.055, 0.62, 10), mat(0x8a5a33));
      this.batMesh.position.y = -0.55; this.batMesh.rotation.z = 0.5;
      this.armR.elbow.add(this.batMesh);
    }
  }
  dispose(scene) { scene.remove(this.root); }
}
