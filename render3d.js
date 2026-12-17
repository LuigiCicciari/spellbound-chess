/* Spellbound Chess — 3D board, original stone warriors, and the battle animation.
   Same interface as render.js (the 2D board), plus personality reactions. */
import * as THREE from './vendor/three.module.min.js?v=0.170.0'; // three.js 0.170.0 (MIT), served with the game: no third-party download, nothing a privacy blocker stops

const FILES = 'abcdefgh';
const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const audio = (name, arg) => window.SBAudio && window.SBAudio.play(name, arg);
let HURRY = 0;   // v1.7: while > now, the move being shown runs to its end at once (a player skipped it)
const pendingSleeps = new Set();   // pauses already under way end at once too
const sleep = (ms) => new Promise((r) => {
  if (performance.now() < HURRY) { r(); return; }
  const o = { r, t: setTimeout(() => { pendingSleeps.delete(o); r(); }, ms) }; pendingSleeps.add(o);
});
const wakeSleeps = () => { for (const o of pendingSleeps) { clearTimeout(o.t); o.r(); } pendingSleeps.clear(); };
const ease = {
  inOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  in: (t) => t * t * t,
  linear: (t) => t,
  back: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
};
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };

/* ---------- textures made in code (no image files) ---------- */
function stoneTexture(base, vein, seed) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 128, 128);
  let s = seed;
  const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + rnd() * 0.05})`;
    g.fillRect(rnd() * 128, rnd() * 128, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  g.strokeStyle = vein; g.lineWidth = 1;
  for (let i = 0; i < 3; i++) {
    g.beginPath(); let x = rnd() * 128, y = rnd() * 128; g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (rnd() - 0.5) * 50; y += (rnd() - 0.3) * 40; g.lineTo(x, y); }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function textTexture(text, color) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); g.fillStyle = color; g.font = '600 40px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 32, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function dustTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  gr.addColorStop(0, 'rgba(215,208,192,0.9)'); gr.addColorStop(1, 'rgba(215,208,192,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/* ---------- materials ---------- */
function makeMaterials() {
  const moon = new THREE.MeshStandardMaterial({ color: 0xE8E2D4, roughness: 0.82, metalness: 0.02, flatShading: true, map: stoneTexture('#e8e2d4', 'rgba(120,110,95,0.35)', 7) });
  const obsidian = new THREE.MeshStandardMaterial({ color: 0x5a5866, roughness: 0.4, metalness: 0.1, flatShading: true, map: stoneTexture('#c8c6d0', 'rgba(40,40,55,0.4)', 13) });
  return {
    w: { stone: moon, trim: new THREE.MeshStandardMaterial({ color: 0xb0a387, roughness: 0.9, flatShading: true }),
      rune: new THREE.MeshStandardMaterial({ color: 0x7FB8D8, emissive: 0x7FB8D8, emissiveIntensity: 2.2 }), dark: new THREE.MeshBasicMaterial({ color: 0x15151a }) },
    b: { stone: obsidian, trim: new THREE.MeshStandardMaterial({ color: 0x3a3944, roughness: 0.5, metalness: 0.2, flatShading: true }),
      rune: new THREE.MeshStandardMaterial({ color: 0xF28E2B, emissive: 0xF28E2B, emissiveIntensity: 2.2 }), dark: new THREE.MeshBasicMaterial({ color: 0x050507 }) },
  };
}

/* ---------- original piece designs, built from simple shapes (front = +z) ---------- */
const V2 = (r, y) => new THREE.Vector2(r, y);
function lathe(pts, seg) { return new THREE.LatheGeometry(pts.map(([r, y]) => V2(r, y)), seg || 9); }
function mesh(geo, mat, x, y, z, parent) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x || 0, y || 0, z || 0);
  m.castShadow = true; m.receiveShadow = true; if (parent) parent.add(m); return m;
}
function eyes(M, parent, y, z, spread, size) {
  for (const sx of [-1, 1]) mesh(new THREE.SphereGeometry(size || 0.022, 8, 6), M.rune, sx * (spread || 0.045), y, z, parent).castShadow = false;
}
function limb(parent, M, a, b, r) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
  const m = mesh(new THREE.CylinderGeometry(r, r * 0.9, len, 7), M.stone, 0, 0, 0, parent);
  m.position.copy(A.clone().add(B).multiplyScalar(0.5));
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}
function pivot(parent, x, y, z) { const p = new THREE.Group(); p.position.set(x, y, z); parent.add(p); return p; }

function buildPiece(type, side, MAT) {
  const M = MAT[side];
  const root = new THREE.Group();     // position on the board + facing
  const bob = new THREE.Group();      // idle breathing only
  const body = new THREE.Group();     // lean, hop, kneel (actions)
  root.add(bob); bob.add(body);
  body.scale.setScalar(1.12);
  // every piece stands on a two-step plinth with a trim band, like a classic chessman
  mesh(new THREE.CylinderGeometry(0.29, 0.33, 0.07, 14), M.trim, 0, 0.035, 0, body);
  mesh(new THREE.CylinderGeometry(0.25, 0.29, 0.05, 14), M.stone, 0, 0.095, 0, body);
  let weapon = pivot(body, 0, 0.5, 0), head = null, height = 0.8;
  const ring = (r, y, t) => { const m = mesh(new THREE.TorusGeometry(r, t || 0.022, 6, 16), M.trim, 0, y, 0, body); m.rotation.x = Math.PI / 2; return m; };
  switch (type) {
    case 'P': { // small foot soldier: classic round head on a collar, cap, little shield and club
      height = 0.62;
      mesh(lathe([[0, 0.12], [0.18, 0.12], [0.15, 0.22], [0.1, 0.34], [0, 0.36]], 12), M.stone, 0, 0, 0, body);
      mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.04, 12), M.trim, 0, 0.36, 0, body);
      head = pivot(body, 0, 0.47, 0);
      mesh(new THREE.SphereGeometry(0.11, 12, 9), M.stone, 0, 0, 0, head);
      mesh(new THREE.SphereGeometry(0.118, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2.4), M.trim, 0, 0.012, 0, head);
      mesh(new THREE.BoxGeometry(0.025, 0.07, 0.03), M.trim, 0, -0.01, 0.105, head);
      eyes(M, head, 0.0, 0.098, 0.042, 0.02);
      for (const sx of [-1, 1]) mesh(new THREE.SphereGeometry(0.055, 8, 6), M.trim, sx * 0.14, 0.33, 0, body);
      limb(body, M, [-0.15, 0.32, 0], [-0.17, 0.22, 0.08], 0.03);
      const shield = mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.035, 14), M.trim, -0.17, 0.24, 0.12, body); shield.rotation.x = Math.PI / 2;
      mesh(new THREE.SphereGeometry(0.035, 6, 4), M.stone, -0.17, 0.24, 0.145, body);
      weapon = pivot(body, 0.15, 0.32, 0.02);
      limb(weapon, M, [0, 0, 0], [0.04, -0.12, 0.08], 0.03);
      mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.34, 6), M.trim, 0.04, 0.02, 0.1, weapon).rotation.x = 0.2;
      mesh(new THREE.DodecahedronGeometry(0.07), M.stone, 0.04, 0.19, 0.13, weapon);
      break;
    }
    case 'R': { // a living castle tower: battlements on top, arrow-slit eyes, stone fists and a shield
      height = 0.88;
      mesh(lathe([[0, 0.12], [0.25, 0.12], [0.22, 0.2], [0.2, 0.62], [0.24, 0.66], [0, 0.66]], 12), M.stone, 0, 0, 0, body);
      ring(0.215, 0.3, 0.018);
      mesh(new THREE.CylinderGeometry(0.27, 0.24, 0.12, 12), M.trim, 0, 0.72, 0, body);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + Math.PI / 6; mesh(new THREE.BoxGeometry(0.09, 0.1, 0.09), M.trim, Math.sin(a) * 0.2, 0.83, Math.cos(a) * 0.2, body).rotation.y = a; }
      head = pivot(body, 0, 0.52, 0);
      mesh(new THREE.BoxGeometry(0.2, 0.06, 0.03), M.dark, 0, 0, 0.2, head);
      eyes(M, head, 0, 0.215, 0.055, 0.022);
      mesh(new THREE.BoxGeometry(0.04, 0.1, 0.03), M.dark, 0, -0.18, 0.205, head); // door slit
      for (const sx of [-1, 1]) { const arm = mesh(new THREE.BoxGeometry(0.1, 0.28, 0.11), M.stone, sx * 0.27, 0.42, 0.02, body); arm.rotation.z = sx * 0.12; }
      mesh(new THREE.DodecahedronGeometry(0.09), M.stone, 0.29, 0.26, 0.06, body);
      weapon = pivot(body, -0.2, 0.42, 0.2);
      mesh(new THREE.BoxGeometry(0.3, 0.42, 0.06), M.trim, 0, 0, 0, weapon);
      mesh(new THREE.BoxGeometry(0.3, 0.04, 0.07), M.stone, 0, 0.15, 0.005, weapon);
      mesh(new THREE.BoxGeometry(0.06, 0.06, 0.03), M.rune, 0, 0.05, 0.035, weapon).castShadow = false;
      break;
    }
    case 'N': { // warhorse: a carved horse-head profile (classic knight silhouette) with a stone mane
      height = 1.02;
      mesh(lathe([[0, 0.12], [0.22, 0.12], [0.19, 0.2], [0, 0.22]], 12), M.trim, 0, 0, 0, body);
      head = pivot(body, 0, 0, 0);
      const prof = new THREE.Shape();
      // x = forward, y = up
      prof.moveTo(-0.19, 0.2);
      prof.lineTo(0.17, 0.2);
      prof.quadraticCurveTo(0.22, 0.34, 0.11, 0.48);   // chest into throat
      prof.quadraticCurveTo(0.17, 0.57, 0.3, 0.6);     // jaw
      prof.quadraticCurveTo(0.39, 0.62, 0.37, 0.71);   // muzzle
      prof.quadraticCurveTo(0.3, 0.79, 0.16, 0.85);    // nose bridge
      prof.lineTo(0.08, 0.95);                          // forehead
      prof.lineTo(0.05, 1.05);                          // ear tip
      prof.lineTo(-0.02, 0.93);
      prof.quadraticCurveTo(-0.14, 0.9, -0.2, 0.74);    // poll and crest
      prof.quadraticCurveTo(-0.27, 0.5, -0.19, 0.2);    // back of neck
      const depth = 0.2;
      const geo = new THREE.ExtrudeGeometry(prof, { depth, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.03, bevelSegments: 1, curveSegments: 6 });
      geo.translate(0, 0, -depth / 2); geo.rotateY(-Math.PI / 2);
      mesh(geo, M.stone, 0, 0, 0, head);
      // mane: a ridge of stone fins down the back of the neck
      for (let i = 0; i < 7; i++) {
        const t = i / 6, y = 0.9 - t * 0.6, z = -0.12 - Math.sin(t * Math.PI) * 0.1 - t * 0.02;
        const fin = mesh(new THREE.BoxGeometry(0.06, 0.12, 0.09), M.trim, 0, y, z, head); fin.rotation.x = -0.5 - t * 0.4;
      }
      // bridle band, eyes and nostrils on both sides
      const band = mesh(new THREE.BoxGeometry(0.29, 0.035, 0.05), M.trim, 0, 0.72, 0.24, head); band.rotation.x = -0.6;
      for (const sx of [-1, 1]) {
        mesh(new THREE.SphereGeometry(0.03, 8, 6), M.rune, sx * 0.125, 0.8, 0.12, head).castShadow = false;
        mesh(new THREE.SphereGeometry(0.018, 6, 4), M.dark, sx * 0.1, 0.66, 0.35, head);
      }
      weapon = head;
      break;
    }
    case 'B': { // mystic: classic mitre with a slit, orb staff
      height = 1.12;
      mesh(lathe([[0, 0.12], [0.22, 0.12], [0.17, 0.3], [0.11, 0.62], [0.15, 0.66], [0, 0.68]], 12), M.stone, 0, 0, 0, body);
      ring(0.13, 0.66, 0.025);
      head = pivot(body, 0, 0.7, 0);
      mesh(lathe([[0, 0], [0.1, 0.02], [0.135, 0.11], [0.12, 0.2], [0.07, 0.29], [0.02, 0.34], [0, 0.35]], 12), M.stone, 0, 0, 0, head);
      const slit = mesh(new THREE.BoxGeometry(0.02, 0.16, 0.25), M.dark, 0.03, 0.2, 0.02, head); slit.rotation.z = -0.55;
      mesh(new THREE.SphereGeometry(0.035, 8, 6), M.trim, 0, 0.38, 0, head);
      eyes(M, head, 0.07, 0.115, 0.036, 0.018);
      for (const sx of [-1, 1]) mesh(new THREE.SphereGeometry(0.05, 8, 6), M.trim, sx * 0.12, 0.62, 0, body);
      limb(body, M, [-0.12, 0.6, 0], [-0.08, 0.4, 0.1], 0.03);
      weapon = pivot(body, 0.22, 0.56, 0.04);
      limb(weapon, M, [-0.1, 0.05, -0.04], [0, -0.05, 0], 0.03);
      mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.05, 6), M.trim, 0, -0.06, 0, weapon);
      mesh(new THREE.IcosahedronGeometry(0.085), M.rune, 0, 0.5, 0, weapon).castShadow = false;
      mesh(new THREE.TorusGeometry(0.11, 0.012, 5, 14), M.trim, 0, 0.5, 0, weapon);
      break;
    }
    case 'Q': { // sovereign: tall robe, spiked coronet, long blade
      height = 1.3;
      mesh(lathe([[0, 0.12], [0.25, 0.12], [0.2, 0.32], [0.12, 0.72], [0.17, 0.8], [0, 0.82]], 12), M.stone, 0, 0, 0, body);
      ring(0.16, 0.34, 0.02); ring(0.15, 0.8, 0.025);
      head = pivot(body, 0, 0.93, 0);
      mesh(new THREE.SphereGeometry(0.105, 12, 9), M.stone, 0, 0, 0, head);
      mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.06, 14), M.trim, 0, 0.1, 0, head);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; const sp = mesh(new THREE.ConeGeometry(0.025, 0.1, 5), M.trim, Math.sin(a) * 0.115, 0.17, Math.cos(a) * 0.115, head); sp.rotation.set(Math.cos(a) * 0.35, 0, -Math.sin(a) * 0.35); }
      mesh(new THREE.SphereGeometry(0.035, 8, 6), M.rune, 0, 0.2, 0, head).castShadow = false;
      eyes(M, head, 0.0, 0.095, 0.038, 0.019);
      for (const sx of [-1, 1]) mesh(new THREE.SphereGeometry(0.06, 8, 6), M.trim, sx * 0.15, 0.76, 0, body);
      limb(body, M, [-0.15, 0.74, 0], [-0.13, 0.52, 0.08], 0.032);
      weapon = pivot(body, 0.17, 0.62, 0.06);
      limb(weapon, M, [-0.02, 0.13, -0.06], [0, 0, 0], 0.032);
      mesh(new THREE.BoxGeometry(0.045, 0.78, 0.014), M.trim, 0, 0.44, 0, weapon);
      mesh(new THREE.ConeGeometry(0.032, 0.08, 4), M.trim, 0, 0.87, 0, weapon);
      mesh(new THREE.BoxGeometry(0.2, 0.035, 0.045), M.stone, 0, 0.04, 0, weapon);
      mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.1, 6), M.stone, 0, -0.03, 0, weapon);
      weapon.rotation.x = -0.12; weapon.rotation.z = -0.1;
      break;
    }
    case 'K': { // king: tallest, broad robe, crown topped with a stone cross, great sword
      height = 1.5;
      mesh(lathe([[0, 0.12], [0.27, 0.12], [0.22, 0.34], [0.14, 0.8], [0.19, 0.88], [0, 0.9]], 12), M.stone, 0, 0, 0, body);
      ring(0.18, 0.36, 0.022); ring(0.17, 0.88, 0.028);
      head = pivot(body, 0, 1.01, 0);
      mesh(new THREE.BoxGeometry(0.19, 0.19, 0.19), M.stone, 0, 0, 0, head);
      mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.08, 4), M.trim, 0, 0.13, 0, head).rotation.y = Math.PI / 4;
      mesh(new THREE.BoxGeometry(0.05, 0.24, 0.05), M.trim, 0, 0.3, 0, head);
      mesh(new THREE.BoxGeometry(0.17, 0.05, 0.05), M.trim, 0, 0.33, 0, head);
      mesh(new THREE.OctahedronGeometry(0.028), M.rune, 0, 0.33, 0.03, head).castShadow = false;
      eyes(M, head, 0.0, 0.097, 0.043, 0.021);
      for (const sx of [-1, 1]) mesh(new THREE.SphereGeometry(0.075, 8, 6), M.trim, sx * 0.18, 0.84, 0, body);
      weapon = pivot(body, 0, 0.58, 0.25);
      for (const sx of [-1, 1]) limb(weapon, M, [sx * 0.17, 0.24, -0.24], [sx * 0.03, 0.12, 0], 0.035);
      mesh(new THREE.BoxGeometry(0.07, 0.66, 0.022), M.trim, 0, -0.27, 0, weapon);
      mesh(new THREE.BoxGeometry(0.28, 0.04, 0.055), M.stone, 0, 0.06, 0, weapon);
      mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.14, 6), M.stone, 0, 0.14, 0, weapon);
      mesh(new THREE.OctahedronGeometry(0.035), M.rune, 0, 0.23, 0, weapon).castShadow = false;
      break;
    }
  }
  bob.rotation.order = 'YXZ';
  bob.name = 'bob'; body.name = 'body'; head.name = 'head'; if (weapon !== head) weapon.name = 'weapon';
  root.userData = { type, side, bob, body, head, weapon, height: height * 1.12, baseWeaponRot: weapon.rotation.clone(), phase: Math.random() * 10, facing: side === 'w' ? Math.PI : 0 };
  root.rotation.y = root.userData.facing;
  return root;
}

/* ---------- renderer ---------- */
export function create(container) {
  const MAT = makeMaterials();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  // quality tier: phones/tablets and small screens get lighter settings
  const LITE = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || Math.min(screen.width, screen.height) < 820;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, LITE ? 1.25 : 1.5));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  container.innerHTML = ''; container.appendChild(renderer.domElement);
  const el = renderer.domElement; el.style.touchAction = 'none'; el.setAttribute('aria-label', 'Chess board');
  // if the browser resets 3D graphics, let it restore instead of leaving a black board
  el.addEventListener('webglcontextlost', (e) => e.preventDefault(), false);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15161b);
  scene.fog = new THREE.Fog(0x15161b, 17, 30);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);
  const POLISH = !!window.SBPolish;   // v1.6 polish (sky, camera you can turn): on by default, ?polish=0 turns it off
  if (POLISH) {
    /* A painted night sky around the hall: stars, the moon behind the Obsidian army (where the cool rim light comes
       from), and layers of distant mountains with a castle. Drawn once on a canvas; no image files. */
    const c = document.createElement('canvas'); c.width = LITE ? 2048 : 4096; c.height = LITE ? 512 : 1024;
    const g = c.getContext('2d'), W = c.width, H = c.height;
    let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#05070f'); sky.addColorStop(0.38, '#101a33'); sky.addColorStop(0.6, '#2b3d66'); sky.addColorStop(0.7, '#283152'); sky.addColorStop(0.8, '#1a1d2a'); sky.addColorStop(1, '#15161b');
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    const moonU = 0.45, mx = moonU * W, my = H * 0.47, mr = H * 0.05;
    const glow = g.createRadialGradient(mx, my, mr, mx, my, mr * 9);
    glow.addColorStop(0, 'rgba(190,215,245,0.5)'); glow.addColorStop(1, 'rgba(190,215,245,0)');
    g.fillStyle = glow; g.fillRect(mx - mr * 9, my - mr * 9, mr * 18, mr * 18);
    for (let i = 0; i < (LITE ? 700 : 1600); i++) {                       // stars, thicker toward the top
      const y = Math.pow(rnd(), 1.6) * H * 0.62, x = rnd() * W, r = rnd() < 0.06 ? 1.6 : 0.8;
      g.fillStyle = `rgba(220,230,255,${0.25 + rnd() * 0.6})`; g.beginPath(); g.arc(x, y, r * (W / 4096) * 2, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = '#e8eef8'; g.beginPath(); g.arc(mx, my, mr, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(150,165,190,0.35)';                                   // a few craters
    for (const [dx, dy, rr] of [[-0.3, -0.2, 0.22], [0.25, 0.15, 0.16], [0.05, 0.4, 0.12], [-0.35, 0.3, 0.1]]) { g.beginPath(); g.arc(mx + dx * mr, my + dy * mr, rr * mr, 0, Math.PI * 2); g.fill(); }
    const ridge = (base, amp, color, rough, rimColor) => {                    // a mountain range across the whole sky band
      g.fillStyle = color; g.beginPath(); g.moveTo(0, H);
      let y = base; const pts = [];
      for (let x = 0; x <= W; x += W / 160) { y += (rnd() - 0.5) * amp * rough; y = Math.max(base - amp, Math.min(base + amp * 0.3, y)); pts.push([x, y]); }
      pts[pts.length - 1][1] = pts[0][1];                                     // wraps round without a seam
      for (const [x, yy] of pts) g.lineTo(x, yy);
      g.lineTo(W, H); g.closePath(); g.fill();
      if (rimColor) { g.strokeStyle = rimColor; g.lineWidth = Math.max(1.5, H / 400); g.beginPath(); pts.forEach(([x, yy], i) => (i ? g.lineTo(x, yy) : g.moveTo(x, yy))); g.stroke(); }
    };
    ridge(H * 0.66, H * 0.10, '#26304c', 0.9, 'rgba(170,195,235,0.35)');
    ridge(H * 0.71, H * 0.07, '#1a2136', 1.1, 'rgba(150,175,215,0.22)');
    // a castle on a far ridge, behind the moonstone side's left shoulder, with a few lit windows
    const cx = 0.56 * W, cy = H * 0.71, u = H / 512;
    g.fillStyle = '#10131d';
    for (const [x, w, h] of [[-46, 18, 70], [-24, 40, 44], [20, 16, 86], [40, 30, 40], [-60, 12, 34]]) g.fillRect(cx + x * u, cy - h * u, w * u, h * u + 40 * u);
    for (const [x, w, h] of [[-46, 18, 70], [20, 16, 86]]) { g.beginPath(); g.moveTo(cx + (x - 3) * u, cy - h * u); g.lineTo(cx + (x + w / 2) * u, cy - (h + 22) * u); g.lineTo(cx + (x + w + 3) * u, cy - h * u); g.fill(); }
    g.fillStyle = 'rgba(255,170,80,0.85)';
    for (const [x, y] of [[-40, 52], [26, 64], [26, 50], [-10, 30], [48, 26]]) g.fillRect(cx + x * u, cy - y * u, 3 * u, 5 * u);
    ridge(H * 0.77, H * 0.04, '#131623', 1.2);
    const haze = g.createLinearGradient(0, H * 0.64, 0, H * 0.84);                // mist in the valleys
    haze.addColorStop(0, 'rgba(60,75,105,0)'); haze.addColorStop(0.6, 'rgba(60,75,105,0.18)'); haze.addColorStop(1, 'rgba(21,22,27,1)');
    g.fillStyle = haze; g.fillRect(0, H * 0.64, W, H * 0.36);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const skyMesh = new THREE.Mesh(new THREE.CylinderGeometry(27, 27, 34, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false }));
    skyMesh.position.y = 7; skyMesh.renderOrder = -1; scene.add(skyMesh);
    scene.background = new THREE.Color(0x05070f);
  }

  // light: cool moonlight + warm torches
  scene.add(new THREE.HemisphereLight(0xc8d2e6, 0x3a332c, 1.35));
  const key = new THREE.DirectionalLight(0xfff1dc, 2.4);
  key.position.set(-5, 10, 4); key.castShadow = true;
  key.shadow.mapSize.set(LITE ? 1024 : 2048, LITE ? 1024 : 2048); key.shadow.camera.left = -6; key.shadow.camera.right = 6; key.shadow.camera.top = 6; key.shadow.camera.bottom = -6;
  key.shadow.bias = -0.0008; key.shadow.normalBias = 0.02;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fd0ee, 1.6); rim.position.set(5, 6, -7); scene.add(rim);
  const rim2 = new THREE.DirectionalLight(0xffd8b0, 0.9); rim2.position.set(-5, 4, 7); scene.add(rim2);
  // four stone fire bowls at the corners of the table, with layered flames and rising embers
  const torches = [], flames = [], embers = [], bowls = [];
  let fireBoost = 0;
  const bowlStone = new THREE.MeshStandardMaterial({ color: 0x4a4640, roughness: 0.95, flatShading: true });
  const add = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
  // flames are camera-facing sprites shaped like real flames, so they stay upright from any angle
  const FLAME_TEX = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d');
    g.beginPath(); g.moveTo(64, 4);
    g.bezierCurveTo(78, 60, 124, 110, 118, 170); g.bezierCurveTo(112, 230, 84, 252, 64, 252);
    g.bezierCurveTo(44, 252, 16, 230, 10, 170); g.bezierCurveTo(4, 110, 50, 60, 64, 4); g.closePath();
    const gr = g.createLinearGradient(0, 252, 0, 0);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fill();
    g.globalCompositeOperation = 'destination-in'; const rg = g.createRadialGradient(64, 190, 10, 64, 170, 120);
    rg.addColorStop(0, 'rgba(0,0,0,1)'); rg.addColorStop(1, 'rgba(0,0,0,0.25)'); g.fillStyle = rg; g.fillRect(0, 0, 128, 256);
    return new THREE.CanvasTexture(c);
  })();
  const flameSprite = (color, opacity) => new THREE.SpriteMaterial({ map: FLAME_TEX, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
  const flameLayers = [[2.1, 3.6, 0xff3c0a, 0.55], [1.6, 2.9, 0xff6a1a, 0.7], [1.1, 2.0, 0xffa040, 0.85], [0.6, 1.15, 0xfff0c0, 0.95]];
  const FIRE_BASE = 0.8;
  const EMBER_TEX = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); const gr = g.createRadialGradient(16, 16, 0, 16, 16, 15); gr.addColorStop(0, 'rgba(255,230,170,1)'); gr.addColorStop(0.4, 'rgba(255,140,40,0.9)'); gr.addColorStop(1, 'rgba(255,80,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c); })();
  for (const [x, z] of [[-5.5, -1.9], [5.5, -1.9]]) {
    mesh(new THREE.CylinderGeometry(0.34, 0.5, 0.9, 8), bowlStone, x, 0.08, z, scene);
    const bowl = mesh(new THREE.CylinderGeometry(0.62, 0.34, 0.34, 8, 1, true), bowlStone, x, 0.68, z, scene); bowl.material.side = THREE.DoubleSide;
    mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.04, 8), new THREE.MeshBasicMaterial({ color: 0x5a1e06 }), x, 0.78, z, scene);
    for (const [w, h, color, opacity] of flameLayers) {
      const f = new THREE.Sprite(flameSprite(color, opacity));
      f.position.set(x, FIRE_BASE + h / 2 - 0.1, z); f.userData.h = h; f.userData.w = w; f.userData.x = x; scene.add(f); flames.push(f);
    }
    const t = new THREE.PointLight(0xff9a40, 26, 16, 1.3); t.position.set(x, 1.8, z); scene.add(t); torches.push(t);
    bowls.push(new THREE.Vector3(x, FIRE_BASE + 0.1, z));
  }
  function spawnEmber(b, fast) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: EMBER_TEX, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    sp.position.set(b.x + (Math.random() - 0.5) * 0.5, b.y + Math.random() * 0.3, b.z + (Math.random() - 0.5) * 0.5);
    sp.scale.setScalar(0.05 + Math.random() * 0.06);
    scene.add(sp);
    embers.push({ sp, v: new THREE.Vector3((Math.random() - 0.5) * 0.3, (fast ? 1.8 : 0.7) + Math.random() * 0.9, (Math.random() - 0.5) * 0.3), life: 0, max: 1.2 + Math.random() * 1.4, ph: Math.random() * 6 });
  }
  /* The fires flare up whenever stone is smashed. */
  function flare(power) { fireBoost = Math.min(1.6, fireBoost + (power || 1)); if (!reducedMotion()) for (const b of bowls) for (let i = 0; i < 6; i++) spawnEmber(b, true); }

  // board
  const boardG = new THREE.Group(); scene.add(boardG);
  mesh(new THREE.BoxGeometry(9.2, 0.34, 9.2), new THREE.MeshStandardMaterial({ color: 0x3b3833, roughness: 0.95, map: stoneTexture('#6b665e', 'rgba(0,0,0,0.3)', 3) }), 0, -0.21, 0, boardG);
  const floorTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#3a3733'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#1e1c1a'; g.lineWidth = 4;
    for (let y = 0; y < 256; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); const off = (y / 64) % 2 ? 0 : 64; for (let x = off; x < 256; x += 128) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 64); g.stroke(); } }
    for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},0.05)`; g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(7, 7); return t; })();
  mesh(POLISH ? new THREE.CylinderGeometry(27, 27, 0.1, 64) : new THREE.BoxGeometry(40, 0.1, 40), new THREE.MeshStandardMaterial({ color: 0x8a847a, roughness: 0.95, map: floorTex }), 0, -0.42, 0, boardG); // polish: round, out to the sky
  const lightTile = new THREE.MeshStandardMaterial({ color: 0xB9B3A5, roughness: 0.9, map: stoneTexture('#c7c1b3', 'rgba(90,80,70,0.25)', 21) });
  const darkTile = new THREE.MeshStandardMaterial({ color: 0x5E5A55, roughness: 0.85, map: stoneTexture('#8a857e', 'rgba(20,20,20,0.35)', 34) });
  /* v1.4.1: stone styles and boards from the rune shop. Looks only: the same shapes, sizes, rune colours and hit areas;
     only the stone colour, its grain and the trim change, and white stays light, black stays dark. Each player sees
     their own choice. t = { w, b, light, dark } with { color, tex, vein, trim }; anything missing = the classic look. */
  const CLASSIC = { w: { color: 0xE8E2D4, tex: '#e8e2d4', vein: 'rgba(120,110,95,0.35)', trim: 0xb0a387 },
    b: { color: 0x5a5866, tex: '#c8c6d0', vein: 'rgba(40,40,55,0.4)', trim: 0x3a3944 },
    light: { color: 0xB9B3A5, tex: '#c7c1b3', vein: 'rgba(90,80,70,0.25)' }, dark: { color: 0x5E5A55, tex: '#8a857e', vein: 'rgba(20,20,20,0.35)' } };
  let themeKey = '';
  function setTheme(t) {
    t = t || {};
    const key = JSON.stringify(t); if (key === themeKey) return; themeKey = key;
    const paint = (mat, look, seed) => { const old = mat.map; mat.color.setHex(look.color); mat.map = stoneTexture(look.tex, look.vein, seed); mat.needsUpdate = true; if (old) old.dispose(); };
    const w = t.w || CLASSIC.w, b = t.b || CLASSIC.b;
    paint(MAT.w.stone, w, 7); MAT.w.trim.color.setHex(w.trim);
    paint(MAT.b.stone, b, 13); MAT.b.trim.color.setHex(b.trim);
    paint(lightTile, t.light || CLASSIC.light, 21); paint(darkTile, t.dark || CLASSIC.dark, 34);
    // v1.5.10: rune colours (pieces' runes, the floor circle's turn colour, embers)
    const rw = parseInt(String((t.runes && t.runes.w) || '#7FB8D8').slice(1), 16), rb = parseInt(String((t.runes && t.runes.b) || '#F28E2B').slice(1), 16);
    MAT.w.rune.color.setHex(rw); MAT.w.rune.emissive.setHex(rw); MAT.b.rune.color.setHex(rb); MAT.b.rune.emissive.setHex(rb);
    TURN_COLORS.w = rw; TURN_COLORS.b = rb;
    if (runeState.side && !runeState.inCheck) runeState.target.setHex(TURN_COLORS[runeState.side] || rw);
  }
  const tileGeo = new THREE.BoxGeometry(0.985, 0.08, 0.985);
  for (let s = 0; s < 64; s++) {
    const r = s >> 3, c = s & 7;
    mesh(tileGeo, (r + c) % 2 === 0 ? lightTile : darkTile, c - 3.5, -0.04, r - 3.5, boardG).castShadow = false;
  }
  // coordinates on the rim
  const labels = [];
  const labelGeo = new THREE.PlaneGeometry(0.34, 0.34);
  for (let i = 0; i < 8; i++) {
    for (const [txt, x, z] of [[FILES[i], i - 3.5, 4.3], [FILES[i], i - 3.5, -4.3], [String(8 - i), -4.3, i - 3.5], [String(8 - i), 4.3, i - 3.5]]) {
      const m = new THREE.Mesh(labelGeo, new THREE.MeshBasicMaterial({ map: textTexture(txt, '#d8d2c4'), transparent: true }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, -0.035, z); boardG.add(m); labels.push(m);
    }
  }

  /* ---------- the great hall: pillars, banners, moonbeams, dust, rune circle ---------- */
  const hall = new THREE.Group(); scene.add(hall);
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x6b665e, roughness: 0.95, flatShading: true, map: stoneTexture('#8a857c', 'rgba(0,0,0,0.3)', 51) });
  function pillar(x, z, h) {
    mesh(new THREE.BoxGeometry(1.3, 0.5, 1.3), pillarMat, x, -0.12, z, hall);
    mesh(new THREE.CylinderGeometry(0.42, 0.48, h, 10), pillarMat, x, h / 2, z, hall);
    for (let i = 0; i < 3; i++) mesh(new THREE.TorusGeometry(0.47, 0.05, 5, 10), pillarMat, x, 0.6 + i * (h / 3), z, hall).rotation.x = Math.PI / 2;
  }
  for (const [x, z] of [[-3.4, -7.6], [3.4, -7.6], [-8.2, -6.0], [8.2, -6.0], [-9.4, 0.6], [9.4, 0.6]]) pillar(x, z, 11);
  // banners with original sigils: a crescent for Moonstone, a flame for Obsidian
  function bannerTex(bg, fg, kind) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 320;
    const g = c.getContext('2d');
    g.fillStyle = bg; g.beginPath(); g.moveTo(0, 0); g.lineTo(128, 0); g.lineTo(128, 280); g.lineTo(64, 320); g.lineTo(0, 280); g.closePath(); g.fill();
    g.strokeStyle = fg; g.lineWidth = 5; g.strokeRect(10, 10, 108, 255);
    g.fillStyle = fg; g.translate(64, 140);
    if (kind === 'moon') { g.beginPath(); g.arc(0, 0, 36, 0, Math.PI * 2); g.fill(); g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(14, -8, 32, 0, Math.PI * 2); g.fill(); g.globalCompositeOperation = 'source-over'; }
    else { g.beginPath(); g.moveTo(0, -46); g.bezierCurveTo(28, -10, 34, 10, 22, 30); g.bezierCurveTo(14, 44, -14, 44, -22, 30); g.bezierCurveTo(-30, 14, -16, -4, -6, -12); g.bezierCurveTo(-2, 2, 6, 4, 8, -6); g.bezierCurveTo(10, -20, 4, -34, 0, -46); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  const banners = [];
  for (const [x, tex] of [[-3.4, bannerTex('#1d3550', '#cfe6f5', 'moon')], [3.4, bannerTex('#4a2410', '#ffb35c', 'flame')]]) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 3.25), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 1, side: THREE.DoubleSide }));
    b.position.set(x, 2.6, -7.05); hall.add(b); banners.push(b);
    mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.6, 6), pillarMat, x, 4.25, -7.05, hall).rotation.z = Math.PI / 2;
  }
  // moonbeams slanting in from high windows, and the window light they cast on the floor
  const beamTex = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, 'rgba(170,200,235,0)'); gr.addColorStop(0.3, 'rgba(170,200,235,0.55)'); gr.addColorStop(1, 'rgba(170,200,235,0.05)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 256); const h = g.createLinearGradient(0, 0, 64, 0); h.addColorStop(0, 'rgba(0,0,0,1)'); h.addColorStop(0.5, 'rgba(0,0,0,0)'); h.addColorStop(1, 'rgba(0,0,0,1)'); g.globalCompositeOperation = 'destination-out'; g.fillStyle = h; g.fillRect(0, 0, 64, 256); return new THREE.CanvasTexture(c); })();
  const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, opacity: 0.32 });
  const beams = [];
  for (const [x, z, w] of [[-6.5, -3.5, 1.6], [-4.8, 0.5, 1.3], [6.8, -2.0, 1.4]]) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(w, 13), beamMat);
    b.position.set(x, 5.6, z); b.rotation.set(0, Math.PI / 5 * Math.sign(x), Math.sign(x) * 0.5); hall.add(b); beams.push(b);
  }
  const windowTex = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d'); g.fillStyle = 'rgba(150,190,235,0.55)';
    for (const x0 of [12, 70]) { g.beginPath(); g.moveTo(x0, 250); g.lineTo(x0, 90); g.quadraticCurveTo(x0 + 23, 20, x0 + 46, 90); g.lineTo(x0 + 46, 250); g.closePath(); g.fill(); }
    g.globalCompositeOperation = 'destination-out'; g.fillRect(0, 160, 128, 6); g.fillRect(33, 60, 4, 200); g.fillRect(91, 60, 4, 200); return new THREE.CanvasTexture(c); })();
  for (const [x, z, r] of [[-6.6, -2.4, 0.5], [6.9, -0.6, -0.4]]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 4.2), new THREE.MeshBasicMaterial({ map: windowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.6 }));
    w.rotation.set(-Math.PI / 2, 0, r); w.position.set(x, -0.355, z); hall.add(w); beams.push(w);
  }
  // dust motes drifting through the moonlight
  const MOTES = 260, motePos = new Float32Array(MOTES * 3), moteSeed = [];
  for (let i = 0; i < MOTES; i++) { motePos[i * 3] = (Math.random() - 0.5) * 18; motePos[i * 3 + 1] = Math.random() * 6; motePos[i * 3 + 2] = -7 + Math.random() * 12; moteSeed.push(Math.random() * 10); }
  const moteGeo = new THREE.BufferGeometry(); moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ color: 0xcfe0f5, size: 0.045, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  hall.add(motes);
  // the rune circle on the floor and a glowing inlay around the board; both follow the turn
  const runeTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d');
    g.translate(512, 512); g.strokeStyle = '#ffffff'; g.lineCap = 'round';
    g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 500, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 430, 0, Math.PI * 2); g.stroke();
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const N = 40;
    for (let i = 0; i < N; i++) { // original rune-like glyphs, made from a few strokes each
      g.save(); g.rotate((i / N) * Math.PI * 2); g.translate(0, -465); g.lineWidth = 4; g.beginPath();
      g.moveTo(0, -22); g.lineTo(0, 22);
      const k = 1 + Math.floor(rnd() * 3);
      for (let j = 0; j < k; j++) { const y = -18 + rnd() * 36, d = rnd() < 0.5 ? -1 : 1; g.moveTo(0, y); g.lineTo(d * (8 + rnd() * 10), y + (rnd() - 0.5) * 20); }
      if (rnd() < 0.4) { g.moveTo(-8, 22); g.lineTo(8, 22); }
      g.stroke(); g.restore();
    }
    return new THREE.CanvasTexture(c);
  })();
  const runeMat = new THREE.MeshBasicMaterial({ map: runeTex, color: 0x7FB8D8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55 });
  const runeCircle = new THREE.Mesh(new THREE.PlaneGeometry(15.5, 15.5), runeMat);
  runeCircle.rotation.x = -Math.PI / 2; runeCircle.position.y = -0.36; hall.add(runeCircle);
  const runeState = { color: new THREE.Color(0x7FB8D8), target: new THREE.Color(0x7FB8D8), glow: 0.85, targetGlow: 0.85, flash: 0, pulse: 0, side: 'w' };
  const TURN_COLORS = { w: 0x7FB8D8, b: 0xF28E2B };
  function setTurn(side, inCheck) {
    if (side !== runeState.side) { runeState.side = side; audio('turn'); } // the runes change color (no flare) when the turn passes
    runeState.inCheck = !!inCheck;
    runeState.target.setHex(inCheck ? 0xff6a1a : TURN_COLORS[side] || 0x7FB8D8); runeState.targetGlow = inCheck ? 1.0 : 0.85;
  }
  function setAlert(kind, side) { if (kind === 'mate') { runeState.target.setHex(TURN_COLORS[side] || 0xffffff); runeState.targetGlow = 1.4; flare(1.6); } }
  /* Thunder: the moonlight flashes twice and the hall rumbles. */
  const hemiLight = scene.children.find((o) => o.isHemisphereLight);
  async function thunder() {
    if (reducedMotion()) return;
    audio('rumble');
    for (const [on, off] of [[90, 120], [60, 0]]) { runeState.flash = 1; await sleep(on); runeState.flash = 0.2; await sleep(off); }
    runeState.flash = 0;
  }

  const marksG = new THREE.Group(); scene.add(marksG);
  const piecesG = new THREE.Group(); scene.add(piecesG);
  const fxG = new THREE.Group(); scene.add(fxG);
  const hintG = new THREE.Group(); scene.add(hintG);

  /* ---------- state ---------- */
  let orient = 'w', view = 'battle';
  const pieceAt = new Map();
  const sqPos = (sq) => new THREE.Vector3((sq & 7) - 3.5, 0, (sq >> 3) - 3.5);
  // pieces face the enemy; knights stand side-on toward the middle so their horse profile reads from your seat
  const restFacing = (obj) => {
    const u = obj.userData, base = u.side === 'w' ? Math.PI : 0;
    if (u.type !== 'N') return base;
    return base + (obj.position.x < 0 ? 1 : -1) * 1.15 * (u.side === 'w' ? -1 : 1);
  };

  // the player's own turn of the camera (polish): yaw and tilt around the board's centre, and zoom; 0/0/1 = the preset
  const orbit = { yaw: 0, tilt: 0, zoom: 1 };
  const PHONE_FRAME = { closer: 0.09, aim: -0.5, drop: 0, steep: 0.35 };   // v1.7, tuned on an iPhone-sized 378 x 428 board area
  const orbitDefault = () => Math.abs(orbit.yaw) < 0.01 && Math.abs(orbit.tilt) < 0.01 && Math.abs(orbit.zoom - 1) < 0.01;
  const SPH = new THREE.Spherical();
  function camTarget() {
    const s = orient === 'w' ? 1 : -1;
    let fit = Math.max(1, 1.25 / (camera.aspect || 1)); // pull back on tall/narrow screens so the whole board fits
    // v1.7 phone layout: a tall board area leaves empty floor under the board; aim lower and come a little closer so
    // the board fills it: a slightly steeper, closer view (only with the phone layout)
    const T = PHONE_FRAME;
    const tall = window.SBPhone && view !== 'overhead' ? Math.max(0, Math.min(1, (1.1 - (camera.aspect || 1)) / 0.4)) : 0;
    fit *= 1 - T.closer * tall;
    const t = view === 'overhead'
      ? { pos: new THREE.Vector3(0, 11.4 * fit, 2.1 * s * fit), look: new THREE.Vector3(0, 0, 0.2 * s) }
      : { pos: new THREE.Vector3(0, 7.5 * fit * (1 + (T.steep || 0) * tall), 7.7 * s * fit * (1 - 0.45 * (T.steep || 0) * tall)), look: new THREE.Vector3(0, -0.6 - T.drop * tall, (0.55 + T.aim * tall) * s) };
    if (POLISH && !orbitDefault()) {
      SPH.setFromVector3(t.pos.clone().sub(t.look));
      SPH.theta += orbit.yaw; SPH.phi = Math.min(1.32, Math.max(0.12, SPH.phi + orbit.tilt)); SPH.radius *= orbit.zoom;
      t.pos = t.look.clone().add(new THREE.Vector3().setFromSpherical(SPH));
    }
    return t;
  }
  const camState = { pos: camTarget().pos.clone(), look: camTarget().look.clone() };
  let camGliding = false;
  let shakeAmp = 0;

  function resize() {
    const w = container.clientWidth || 600, h = container.clientHeight || w;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container); resize();

  /* ---------- tweens and particles ---------- */
  const tasks = new Set();
  let speed = 1; // 1 = Normal, 0.55 = Fast
  function tween(ms, fn, easing, idle) {
    ms *= speed;
    if (!idle && performance.now() < HURRY) { fn((easing || ease.inOut)(1)); return Promise.resolve(); }   // skipped: jump to the end now
    if (reducedMotion()) ms = Math.min(ms, 120);
    return new Promise((res) => tasks.add({ t0: performance.now(), ms: Math.max(1, ms), fn, e: easing || ease.inOut, res, idle: !!idle }));
  }
  const shards = [], dusts = [];
  const DUST_TEX = dustTexture();

  function puff(pos, n, spread) {
    if (reducedMotion()) return;
    for (let i = 0; i < n; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: DUST_TEX, transparent: true, depthWrite: false, opacity: 0.7 }));
      sp.position.set(pos.x + (Math.random() - 0.5) * spread, 0.08 + Math.random() * 0.15, pos.z + (Math.random() - 0.5) * spread);
      sp.scale.setScalar(0.25);
      fxG.add(sp);
      dusts.push({ sp, v: new THREE.Vector3((Math.random() - 0.5) * 0.9, 0.35 + Math.random() * 0.5, (Math.random() - 0.5) * 0.9), life: 0, max: 0.9 + Math.random() * 0.6 });
    }
  }

  /* Break a piece into rubble: chunks of its own stone fly, bounce, settle, then sink away. */
  function shatter(obj, impactDir) {
    const side = obj.userData.side, M = MAT[side];
    const center = obj.position.clone();
    const h = obj.userData.height;
    obj.visible = false;
    if (reducedMotion()) return;
    const n = 22;
    for (let i = 0; i < n; i++) {
      const sz = 0.05 + Math.random() * 0.09;
      const geo = Math.random() < 0.5 ? new THREE.TetrahedronGeometry(sz) : new THREE.BoxGeometry(sz, sz * 0.8, sz * 1.2);
      const m = new THREE.Mesh(geo, i % 5 === 0 ? M.trim : M.stone);
      m.castShadow = true;
      m.position.set(center.x + (Math.random() - 0.5) * 0.4, 0.1 + Math.random() * h, center.z + (Math.random() - 0.5) * 0.4);
      fxG.add(m);
      const out = new THREE.Vector3(m.position.x - center.x, 0, m.position.z - center.z).normalize();
      const v = out.multiplyScalar(0.8 + Math.random() * 1.6).add(impactDir.clone().multiplyScalar(1.4 + Math.random()));
      v.y = 1.5 + Math.random() * 2.4;
      shards.push({ m, v, av: new THREE.Vector3(Math.random() * 12 - 6, Math.random() * 12 - 6, Math.random() * 12 - 6), life: 0, sz });
    }
    for (let i = 0; i < 2; i++) { // the glowing eyes wink out last
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), new THREE.MeshBasicMaterial({ color: TURN_COLORS[side] || 0x7FB8D8, transparent: true }));
      e.position.set(center.x + (i ? 0.05 : -0.05), h * 0.8, center.z); fxG.add(e);
      shards.push({ m: e, v: new THREE.Vector3((Math.random() - 0.5) * 1.5, 1.2, (Math.random() - 0.5) * 1.5), av: new THREE.Vector3(), life: 0, sz: 0.03, glow: true });
    }
    puff(center, 10, 0.6);
  }

  /* ---------- main loop ---------- */
  const clock = new THREE.Clock();
  let thinking = { w: false, b: false };
  let hitStopUntil = 0, frameNo = 0, camOverride = null, cinematic = false, nextIdle = performance.now() + 4000;
  function frame() {
    requestAnimationFrame(frame);
    // when nothing is moving, draw every other frame (30 fps): cooler laptops, longer phone batteries
    let moving = false; for (const t of tasks) if (!t.idle) { moving = true; break; } // idle habits are slow enough for 30 fps
    const busy = moving || shards.length > 0 || drag || camOverride || shakeAmp > 0.002 || camGliding;
    if (!busy && (++frameNo & 1)) return;
    const dt = Math.min(0.05, clock.getDelta()), now = performance.now(), tsec = now / 1000;
    if (now < hitStopUntil) { for (const t of tasks) t.t0 += dt * 1000; } // hit-stop: everything freezes for a split second on impact
    for (const t of [...tasks]) {
      const p = now < HURRY && !t.idle ? 1 : Math.min(1, (now - t.t0) / t.ms);
      t.fn(t.e(p));
      if (p >= 1) { tasks.delete(t); t.res(); }
    }
    // idle breathing and rune glow
    const settle = Math.pow(0.02, dt);
    for (const obj of pieceAt.values()) {
      const u = obj.userData, br = u.bob.rotation;
      if (!u.idling || u.busy) { br.x *= settle; br.y *= settle; br.z *= settle; u.idleY *= settle; } // ease back after an interrupted habit
      u.bob.position.y = Math.sin(tsec * 1.6 + u.phase) * 0.006 + u.idleY;
    }
    for (const g of marksG.children) if (g.userData.gem) { g.rotation.y = tsec * 1.5; g.position.y += Math.sin(tsec * 3) * 0.0015; }
    if (now > nextIdle) { nextIdle = now + 3500 + Math.random() * 3500; idleHabit(); }
    const pulse = 1.2 + Math.sin(tsec * 6) * 1.1;
    MAT.w.rune.emissiveIntensity = thinking.w ? pulse : 2.2;
    MAT.b.rune.emissiveIntensity = thinking.b ? pulse : 2.2;
    fireBoost *= Math.pow(0.25, dt);
    torches.forEach((t, i) => { t.intensity = 25 + Math.sin(tsec * 9 + i * 2) * 3 + Math.sin(tsec * 23 + i) * 2 + fireBoost * 40; });
    flames.forEach((f, i) => {
      const k = 1 + Math.sin(tsec * 11 + i * 1.7) * 0.12 + Math.sin(tsec * 27 + i) * 0.07 + fireBoost * 0.7;
      const w = 1 / Math.sqrt(k) + fireBoost * 0.15;
      f.scale.set(f.userData.w * w, f.userData.h * k, 1); f.position.y = FIRE_BASE - 0.1 + (f.userData.h * k) / 2;
      f.position.x = f.userData.x + Math.sin(tsec * 5 + i * 1.3) * 0.04 * (1 + (i % 4));
    });
    if (!reducedMotion() && Math.random() < dt * (LITE ? 10 : 22)) spawnEmber(bowls[Math.floor(Math.random() * bowls.length)]);
    if (!reducedMotion() && Math.random() < dt * 5) {
      const b = bowls[Math.floor(Math.random() * bowls.length)];
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: DUST_TEX, color: 0x3a3632, transparent: true, depthWrite: false, opacity: 0.35 }));
      sp.position.set(b.x + (Math.random() - 0.5) * 0.3, b.y + 2.0, b.z + (Math.random() - 0.5) * 0.3); sp.scale.setScalar(0.5);
      fxG.add(sp); dusts.push({ sp, v: new THREE.Vector3((Math.random() - 0.5) * 0.15, 0.5 + Math.random() * 0.3, (Math.random() - 0.5) * 0.15), life: 0, max: 2.6, smoke: true });
    }
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i]; e.life += dt;
      e.sp.position.addScaledVector(e.v, dt); e.sp.position.x += Math.sin(tsec * 3 + e.ph) * dt * 0.15;
      e.sp.material.opacity = Math.max(0, 1 - e.life / e.max);
      if (e.life > e.max) { scene.remove(e.sp); e.sp.material.dispose(); embers.splice(i, 1); }
    }
    // rubble physics
    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i]; s.life += dt;
      s.v.y -= 9.8 * dt;
      s.m.position.addScaledVector(s.v, dt);
      s.m.rotation.x += s.av.x * dt; s.m.rotation.y += s.av.y * dt; s.m.rotation.z += s.av.z * dt;
      const floor = s.sz * 0.5;
      if (s.m.position.y < floor) { s.m.position.y = floor; s.v.y *= -0.32; s.v.x *= 0.6; s.v.z *= 0.6; s.av.multiplyScalar(0.55); }
      if (Math.abs(s.m.position.x) > 4.6 || Math.abs(s.m.position.z) > 4.6) { if (s.m.position.y <= floor + 0.01) s.v.y = -1; }
      if (s.glow) { s.m.material.opacity = Math.max(0, 1 - s.life / 0.9); }
      if (s.life > 1.6) s.m.position.y -= dt * 0.25; // sink away
      if (s.life > 2.4 || (s.glow && s.life > 0.9)) { fxG.remove(s.m); s.m.geometry.dispose(); if (s.glow) s.m.material.dispose(); shards.splice(i, 1); }
    }
    for (let i = dusts.length - 1; i >= 0; i--) {
      const d = dusts[i]; d.life += dt;
      if (d.spark) {                                              // polish: bright sparks with gravity that shrink out
        d.v.y -= 7 * dt; d.sp.position.addScaledVector(d.v, dt);
        if (d.sp.position.y < 0.02) { d.sp.position.y = 0.02; d.v.y *= -0.4; d.v.x *= 0.6; d.v.z *= 0.6; }
        const f = 1 - d.life / d.max; d.sp.scale.setScalar(d.s0 * f); d.sp.material.opacity = f;
        if (d.life > d.max) { fxG.remove(d.sp); d.sp.material.dispose(); dusts.splice(i, 1); }
        continue;
      }
      d.sp.position.addScaledVector(d.v, dt); d.v.multiplyScalar(0.96);
      d.sp.scale.setScalar(d.smoke ? 0.5 + d.life * 0.8 : 0.25 + d.life * 0.9);
      d.sp.material.opacity = Math.max(0, (d.smoke ? 0.35 : 0.7) * (1 - d.life / d.max));
      if (d.life > d.max) { fxG.remove(d.sp); d.sp.material.dispose(); dusts.splice(i, 1); }
    }
    // hall: dust motes drift, banners sway, runes follow the turn, thunder flashes
    const mp = moteGeo.attributes.position.array;
    for (let i = 0; i < MOTES; i++) { mp[i * 3 + 1] += dt * 0.08; mp[i * 3] += Math.sin(tsec * 0.5 + moteSeed[i]) * dt * 0.06; if (mp[i * 3 + 1] > 6) mp[i * 3 + 1] = 0; }
    moteGeo.attributes.position.needsUpdate = true;
    banners.forEach((b, i) => { b.rotation.y = Math.sin(tsec * 0.7 + i * 2) * 0.06; b.rotation.x = Math.sin(tsec * 0.9 + i) * 0.03; });
    runeState.color.lerp(runeState.target, 1 - Math.pow(0.0005, dt));
    runeState.glow += (runeState.targetGlow - runeState.glow) * (1 - Math.pow(0.02, dt));
    const breathe = 0.85 + Math.sin(tsec * 1.4) * 0.15;
    runeMat.color.copy(runeState.color); runeMat.opacity = Math.min(1, runeState.glow * breathe);
    runeCircle.rotation.z += dt * 0.03;
    beamMat.opacity = 0.32 + runeState.flash * 0.9;
    if (hemiLight) hemiLight.intensity = 1.35 + runeState.flash * 3.5;
    // camera (smooth follow + impact shake)
    const ct = camOverride || camTarget();
    const k = camOverride ? 0.03 : 0.002;
    camState.pos.lerp(ct.pos, 1 - Math.pow(k, dt));
    camState.look.lerp(ct.look, 1 - Math.pow(k, dt));
    camGliding = camState.pos.distanceToSquared(ct.pos) > 0.0004;
    camera.position.copy(camState.pos);
    if (shakeAmp > 0.001) { camera.position.x += (Math.random() - 0.5) * shakeAmp; camera.position.y += (Math.random() - 0.5) * shakeAmp; shakeAmp *= Math.pow(0.004, dt); }
    camera.lookAt(camState.look);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
  const shake = (a) => { if (!reducedMotion()) shakeAmp = Math.max(shakeAmp, a); };

  /* ---------- position ---------- */
  let gen = 0; // bumps on every rebuild so an animation from an old game can't touch the new one
  function clearPieces() {
    gen++;
    for (const o of [...piecesG.children]) piecesG.remove(o); pieceAt.clear();
    for (const s of shards) { s.m.geometry.dispose(); if (s.glow) s.m.material.dispose(); }
    for (const d of dusts) d.sp.material.dispose();
    for (const o of [...fxG.children]) fxG.remove(o); shards.length = 0; dusts.length = 0; // sweep away old rubble
  }
  function place(p, sq) {
    const side = p === p.toUpperCase() ? 'w' : 'b';
    const obj = makePiece(p.toUpperCase(), side);
    obj.position.copy(sqPos(sq)); obj.rotation.y = restFacing(obj); piecesG.add(obj); pieceAt.set(sq, obj);
    return obj;
  }
  const protos = {};
  function makePiece(type, side) {
    const key = type + side;
    if (!protos[key]) {
      const proto = buildPiece(type, side, MAT);
      const u = proto.userData;
      proto.userData = { type, side, height: u.height, facing: u.facing, weaponIsHead: u.weapon === u.head };
      protos[key] = proto;
    }
    const c = protos[key].clone(); // geometries and materials are shared, not copied
    const u = c.userData;
    u.bob = c.getObjectByName('bob'); u.body = c.getObjectByName('body'); u.head = c.getObjectByName('head');
    u.weapon = u.weaponIsHead ? u.head : c.getObjectByName('weapon');
    u.baseWeaponRot = u.weapon.rotation.clone(); u.phase = Math.random() * 10; u.idleY = 0; u.idling = false;
    return c;
  }
  function setPosition(board) { clearPieces(); board.forEach((p, sq) => { if (p) place(p, sq); }); }
  function setOrientation(o, board) {
    orient = o;
    for (const l of labels) l.rotation.z = o === 'w' ? 0 : Math.PI;
    if (board) setPosition(board);
  }
  function setView(v) { view = v; }

  /* ---------- marks ---------- */
  const basic = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: opacity === undefined ? 1 : opacity, depthWrite: false });
  const flat = (geo, mat, sq, y) => { const m = new THREE.Mesh(geo, mat); m.rotation.x = -Math.PI / 2; const p = sqPos(sq); m.position.set(p.x, y || 0.012, p.z); marksG.add(m); return m; };
  const G = { tile: new THREE.PlaneGeometry(0.98, 0.98), dot: new THREE.CircleGeometry(0.1, 20), halo: new THREE.RingGeometry(0.1, 0.16, 24),
    ringCore: new THREE.RingGeometry(0.4, 0.44, 32), ringHalo: new THREE.RingGeometry(0.37, 0.48, 32), check: new THREE.RingGeometry(0.36, 0.46, 32), checkOut: new THREE.RingGeometry(0.33, 0.49, 32),
    danger: new THREE.RingGeometry(0.42, 0.48, 6), dangerOut: new THREE.RingGeometry(0.4, 0.5, 6), dangerTri: new THREE.CircleGeometry(0.1, 3),
    dangerGem: new THREE.OctahedronGeometry(0.1) };
  const MK = { gem: new THREE.MeshBasicMaterial({ color: 0xF28E2B }), last: basic(0xF28E2B, 0.32), sel: basic(0x7FB8D8, 0.42), core: basic(0x1F4E79), halo: basic(0x8EC5E8), check: basic(0xF28E2B), outL: basic(0x2B2A2F), outD: basic(0xD8D2C4) };
  let checkMesh = null;
  function mark(state) {
    for (const o of [...marksG.children]) marksG.remove(o);
    checkMesh = null;
    const { lastMove, selected, targets, check, captures, danger } = state || {};
    if (lastMove) for (const s of [lastMove.from, lastMove.to]) flat(G.tile, MK.last, s, 0.004);
    for (const s of danger || []) { // orange ring with a square-matched outline, plus a corner marker
      const light = ((s >> 3) + (s & 7)) % 2 === 0;
      flat(G.dangerOut, light ? MK.outL : MK.outD, s, 0.008);
      flat(G.danger, MK.check, s, 0.01);
      const m = flat(G.dangerTri, MK.check, s, 0.011); const p = sqPos(s); m.position.x = p.x - 0.36; m.position.z = p.z - 0.36;
      // a floor ring hides under the piece's base in 3D, so a small orange diamond also floats over its head
      const o = pieceAt.get(s);
      const gem = new THREE.Mesh(G.dangerGem, MK.gem);
      gem.position.set(p.x, (o ? o.userData.height : 1) + 0.22, p.z); gem.userData.gem = true;
      marksG.add(gem);
    }
    if (selected !== undefined && selected !== null) flat(G.tile, MK.sel, selected, 0.006);
    if (check !== undefined && check !== null && check >= 0) {
      const light = ((check >> 3) + (check & 7)) % 2 === 0;
      flat(G.checkOut, light ? MK.outL : MK.outD, check, 0.014);
      checkMesh = flat(G.check, MK.check, check, 0.016);
    }
    for (const s of targets || []) {
      if ((captures || []).includes(s)) { flat(G.ringHalo, MK.halo, s, 0.018); flat(G.ringCore, MK.core, s, 0.02); }
      else { flat(G.halo, MK.halo, s, 0.018); flat(G.dot, MK.core, s, 0.02); }
    }
  }
  function clearMarks() { mark({}); }

  /* ---------- picking ---------- */
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  function planePoint(ev, y) {
    const r = el.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
    plane.constant = -(y || 0);
    return ray.ray.intersectPlane(plane, hit) ? hit.clone() : null;
  }
  let lastHitY = 0;
  function squareFromEvent(ev) {
    // prefer a piece under the pointer (tall pieces cover the square behind them)
    const r = el.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
    const hits = ray.intersectObjects(piecesG.children, true);
    lastHitY = hits.length ? hits[0].point.y : 0;
    if (hits.length) {
      let o = hits[0].object; while (o && o.parent !== piecesG) o = o.parent;
      for (const [sq, obj] of pieceAt) if (obj === o) return sq;
    }
    return groundSquareFromEvent(ev);
  }
  /* Every piece the pointer's ray passes through, nearest first (a tall piece can hide a short one behind it). */
  function piecesUnderPointer(ev) {
    const r = el.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
    const out = [];
    for (const h of ray.intersectObjects(piecesG.children, true)) {
      let o = h.object; while (o && o.parent !== piecesG) o = o.parent;
      for (const [sq, obj] of pieceAt) if (obj === o && !out.includes(sq)) out.push(sq);
    }
    return out;
  }
  /* The board square under the pointer, ignoring pieces (so tall pieces never block a target square). */
  function groundSquareFromEvent(ev) {
    const p = planePoint(ev, 0); if (!p) return -1;
    const c = Math.floor(p.x + 4), rr = Math.floor(p.z + 4);
    return c < 0 || c > 7 || rr < 0 || rr > 7 ? -1 : rr * 8 + c;
  }

  /* ---------- drag ---------- */
  let drag = null;
  function startDrag(sq, ev) { const o = pieceAt.get(sq); if (!o) return; drag = { sq, o }; o.userData.busy = true; moveDrag(ev); }
  function moveDrag(ev) { if (!drag) return; const p = planePoint(ev, 0); if (p) drag.o.position.set(p.x, 0.25, p.z); }
  function endDrag(snapBack) { if (!drag) return; const { sq, o } = drag; drag = null; o.userData.busy = false; if (snapBack) o.position.copy(sqPos(sq)); }
  const dragging = () => !!drag;

  /* ---------- personality ---------- */
  function faceTo(obj, target, ms) {
    const dx = target.x - obj.position.x, dz = target.z - obj.position.z;
    if (Math.abs(dx) + Math.abs(dz) < 1e-3) return Promise.resolve();
    const from = obj.rotation.y, to = Math.atan2(dx, dz);
    return tween(ms || 220, (t) => { obj.rotation.y = lerpAngle(from, to, t); });
  }
  function faceRest(obj, ms) { const from = obj.rotation.y, to = restFacing(obj); return tween(ms || 260, (t) => { obj.rotation.y = lerpAngle(from, to, t); }); }

  let attentive = null;
  function lift(sq, on) {
    const o = pieceAt.get(sq); if (!o) return;
    if (on) {
      if (attentive && attentive !== o) relaxObj(attentive);
      attentive = o; o.userData.busy = true;
      const b = o.userData.body;
      // stand to attention: little hop, turn slightly toward you
      faceTo(o, camera.position.clone().setY(0).multiplyScalar(1).add(o.position).multiplyScalar(0.5), 200);
      tween(260, (t) => { b.position.y = Math.sin(t * Math.PI) * 0.12; });
    }
  }
  function relaxObj(o) { if (!o || !o.parent) return; o.userData.busy = false; faceRest(o, 200); }
  function relax() { if (attentive) relaxObj(attentive); attentive = null; }

  async function hesitate(obj) {
    const base = obj.rotation.y, h = obj.userData.head;
    await tween(520, (t) => {
      const w = Math.sin(t * Math.PI * 4) * 0.35 * (1 - t);
      if (h) h.rotation.y = w; else obj.rotation.y = base + w;
    }, ease.linear);
    if (h) h.rotation.y = 0;
    audio('tap');
  }

  async function celebrate(obj) {
    const u = obj.userData, w = u.weapon, r0 = u.baseWeaponRot;
    await tween(420, (t) => {
      const k = Math.sin(t * Math.PI);
      u.body.position.y = k * 0.14;
      w.rotation.x = r0.x - k * 1.2;
    }, ease.out);
    w.rotation.copy(r0);
  }

  /* ---------- movement styles ---------- */
  async function travel(obj, from, toPos, type) {
    const start = obj.position.clone();
    const dist = start.distanceTo(toPos);
    if (dist < 1e-3) return;
    const u = obj.userData;
    u.busy = true;
    if (type === 'leap') { // castling rook: crouch, vault over the king in an arc, land hard
      await tween(200, (t) => { u.body.position.y = -0.08 * t; });
      await tween(620, (t) => {
        obj.position.lerpVectors(start, toPos, t);
        obj.position.y = Math.sin(t * Math.PI) * 1.55;
        u.body.position.y = -0.08 * (1 - t);
        u.body.rotation.x = Math.sin(t * Math.PI * 2) * 0.15;
      }, ease.inOut);
      obj.position.y = 0; u.body.rotation.x = 0;
      await tween(140, (t) => { u.body.position.y = -Math.sin(t * Math.PI) * 0.08; });
      audio('thud'); shake(0.08); puff(toPos, 6, 0.5);
      return;
    }
    if (type === 'N') { // rear up, then leap
      await tween(240, (t) => { u.body.rotation.x = -0.5 * Math.sin(t * Math.PI / 2); });
      await tween(560, (t) => {
        obj.position.lerpVectors(start, toPos, t);
        obj.position.y = Math.sin(t * Math.PI) * 1.1;
        u.body.rotation.x = lerp(-0.5, 0.3, t);
      }, ease.inOut);
      obj.position.y = 0;
      await tween(140, (t) => { u.body.rotation.x = lerp(0.3, 0, t); u.body.position.y = -Math.sin(t * Math.PI) * 0.06; });
      audio('thud'); shake(0.06); puff(toPos, 4, 0.4);
      return;
    }
    const steps = Math.max(1, Math.round(dist));
    const per = { P: 300, R: 420, B: 280, Q: 260, K: 420 }[type] || 300;
    const lift = { P: 0.08, R: 0.03, B: 0.0, Q: 0.02, K: 0.05 }[type];
    audio('grind', (per * steps) / 1000);
    await tween(per * steps, (t) => {
      obj.position.lerpVectors(start, toPos, t);
      const ph = t * steps;
      const step = Math.abs(Math.sin(ph * Math.PI));
      if (type === 'B' || type === 'Q') { // glide with a sway
        u.body.rotation.z = Math.sin(ph * Math.PI) * 0.06;
        u.body.position.y = 0.04 * Math.sin(t * Math.PI);
      } else {
        u.body.position.y = step * lift;
        u.body.rotation.z = Math.sin(ph * Math.PI) * (type === 'R' ? 0.05 : 0.08);
      }
    }, type === 'R' || type === 'K' ? ease.linear : ease.inOut);
    u.body.rotation.z = 0; u.body.position.y = 0;
    if (type === 'R') { shake(0.05); audio('thud'); }
  }

  /* ---------- attacks (one per piece type) ---------- */
  async function attack(att, victim) {
    const u = att.userData, w = u.weapon, b = u.body, r0 = u.baseWeaponRot;
    const type = u.type;
    const hitAt = { P: 0.62, R: 0.6, N: 0.6, B: 0.62, Q: 0.6, K: 0.62 }[type];
    let impact = false;
    const strike = (t) => { if (!impact && t >= hitAt) { impact = true; hitReact(victim, att); } };
    // anticipation: lean back and gather before the blow
    // anticipation: the attacker leans back and gathers; the defender braces for the blow
    const vb = victim && victim.userData.body;
    if (!reducedMotion()) await tween(180, (t) => {
      const k = ease.out(t);
      b.rotation.x = -0.18 * k; b.position.y = 0.03 * t;
      if (vb) { vb.rotation.x = 0.14 * k; vb.position.y = -0.035 * k; }
    });
    b.position.y = 0;
    switch (type) {
      case 'P': // club overhead, then a shield shove
        await tween(560, (t) => {
          const wind = t < 0.45 ? ease.out(t / 0.45) : 1 - ease.in((t - 0.45) / 0.55);
          w.rotation.x = r0.x - wind * 2.2 + (t > 0.45 ? 1.0 * ease.in((t - 0.45) / 0.55) : 0);
          b.rotation.x = t > 0.45 ? 0.25 * Math.sin(((t - 0.45) / 0.55) * Math.PI) : -0.1 * (t / 0.45);
          strike(t);
        }, ease.linear);
        break;
      case 'R': // raise the tower shield and slam it down
        await tween(700, (t) => {
          const up = t < 0.5 ? ease.out(t / 0.5) : 1 - ease.in((t - 0.5) / 0.5);
          w.position.y = 0.42 + up * 0.35; w.rotation.x = -up * 0.6;
          b.rotation.x = t > 0.5 ? 0.3 * Math.sin(((t - 0.5) / 0.5) * Math.PI) : -0.12 * up;
          strike(t);
        }, ease.linear);
        w.position.y = 0.42;
        break;
      case 'N': // rear up and stamp down
        await tween(680, (t) => {
          const up = t < 0.55 ? Math.sin((t / 0.55) * Math.PI / 2) : 1 - ease.in((t - 0.55) / 0.45);
          b.rotation.x = -0.75 * up; b.position.y = 0.18 * up;
          strike(t);
        }, ease.linear);
        b.position.y = 0;
        break;
      case 'B': // staff sweep
        await tween(640, (t) => {
          const k = t < 0.45 ? ease.out(t / 0.45) : 1 - ease.inOut((t - 0.45) / 0.55);
          w.rotation.z = r0.z + (t < 0.45 ? k * 1.1 : 1.1 - (1 - k) * 2.6);
          b.rotation.y = (t < 0.45 ? 0.35 * k : 0.35 - (1 - k) * 0.8);
          strike(t);
        }, ease.linear);
        break;
      case 'Q': // overhead blade strike
        await tween(620, (t) => {
          const k = t < 0.5 ? ease.out(t / 0.5) : 1 - ease.in((t - 0.5) / 0.5);
          w.rotation.x = r0.x - k * 2.6 + (t > 0.5 ? (1 - k) * 0.8 : 0);
          b.rotation.x = t > 0.5 ? 0.22 * Math.sin(((t - 0.5) / 0.5) * Math.PI) : -0.08 * k;
          strike(t);
        }, ease.linear);
        break;
      case 'K': // great sword sweep
        await tween(700, (t) => {
          const k = t < 0.5 ? ease.out(t / 0.5) : 1 - ease.in((t - 0.5) / 0.5);
          w.rotation.x = r0.x - k * 1.9;
          w.rotation.z = (t < 0.5 ? 0.8 * k : 0.8 - (1 - k) * 1.8);
          strike(t);
        }, ease.linear);
        break;
    }
    if (!impact) hitReact(victim, att);
    const wx = w.rotation.x, wz = w.rotation.z, bx = b.rotation.x, by = b.rotation.y;
    await tween(220, (t) => { w.rotation.x = lerp(wx, r0.x, t); w.rotation.z = lerp(wz, r0.z, t); b.rotation.x = lerp(bx, 0, t); b.rotation.y = lerp(by, 0, t); });
    w.rotation.copy(r0);
  }

  // how hard a capture lands: bigger pieces fall harder
  const WEIGHT = { P: 0.75, N: 1, B: 1, R: 1.25, Q: 1.5, K: 1.5 };
  function hitReact(victim, att) {
    if (!victim) return;
    const wgt = WEIGHT[victim.userData.type] || 1;
    audio('crack'); shake(0.11 * wgt); flare(wgt);
    if (!reducedMotion()) hitStopUntil = performance.now() + 60 + 40 * wgt; // a split-second freeze sells the weight of the blow
    const dir = victim.position.clone().sub(att.position).setY(0).normalize();
    victim.userData.hitDir = dir;
    const vb = victim.userData.body, p0 = victim.position.clone(), vx0 = vb.rotation.x, vy0 = vb.position.y;
    const side = new THREE.Vector3(dir.z, 0, -dir.x);
    impactFlash(victim.position.clone().setY((victim.userData.height || 1) * 0.6), victim.userData.side, wgt);
    impactFX(att.userData.type, victim, dir, wgt);
    // recoil: snapped back by the blow, a stagger to one side, then it starts to crack
    tween(240, (t) => {
      const k = ease.out(t);
      vb.rotation.x = lerp(vx0, -0.5 * wgt, k); vb.rotation.z = 0.2 * wgt * Math.sin(t * Math.PI * 0.9);
      vb.position.y = lerp(vy0, 0, k);
      victim.position.copy(p0).addScaledVector(dir, 0.16 * wgt * k).addScaledVector(side, Math.sin(t * Math.PI * 3) * 0.025 * wgt);
    }, ease.linear);
  }

  const FLASH_TEX = dustTexture();
  function impactFlash(pos, side, wgt) {
    if (reducedMotion()) return;
    const big = 1.3 * (wgt || 1);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: FLASH_TEX, color: side === 'w' ? 0xFFE3A8 : 0xFFB070, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 1 }));
    sp.position.copy(pos); sp.scale.setScalar(0.2); fxG.add(sp);
    tween(260, (t) => { sp.scale.setScalar(0.2 + big * ease.out(t)); sp.material.opacity = 1 - t; }, ease.linear).then(() => { fxG.remove(sp); sp.material.dispose(); });
  }

  /* ---------- polish: each attacker's own impact (short; runs alongside, never delays the move) ---------- */
  const fxAdd = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  function sparks(pos, color, n, power) {
    for (let i = 0; i < n; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: FLASH_TEX, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      sp.position.copy(pos); const s0 = 0.14 + Math.random() * 0.12; sp.scale.setScalar(s0); fxG.add(sp);
      const a = Math.random() * Math.PI * 2, up = 1.2 + Math.random() * 2.2;
      dusts.push({ sp, spark: true, s0, v: new THREE.Vector3(Math.cos(a) * (1 + Math.random() * 2) * power, up * power, Math.sin(a) * (1 + Math.random() * 2) * power), life: 0, max: 0.45 + Math.random() * 0.35 });
    }
  }
  function floorRing(pos, color, maxR, ms, width) {          // a ring spreading over the floor: shockwave, cracked ground, rune burst
    const m = new THREE.Mesh(new THREE.RingGeometry(0.8, 0.8 + (width || 0.12), 48), fxAdd(color, 0.7));
    m.rotation.x = -Math.PI / 2; m.position.set(pos.x, 0.03, pos.z); m.scale.setScalar(0.2); fxG.add(m);
    tween(ms, (t) => { m.scale.setScalar(0.2 + maxR * ease.out(t)); m.material.opacity = 0.7 * (1 - t); }, ease.linear).then(() => { fxG.remove(m); m.geometry.dispose(); m.material.dispose(); });
  }
  function slashArc(pos, dir, color, size, tilt) {           // a bright crescent along the blade's path
    const m = new THREE.Mesh(new THREE.RingGeometry(size * 0.78, size, 40, 1, -1.1, 2.2), fxAdd(color, 1));
    m.position.copy(pos); m.lookAt(pos.clone().add(dir)); m.rotateZ(tilt || 0); m.scale.setScalar(0.6); fxG.add(m);
    tween(300, (t) => { m.scale.setScalar(0.6 + 0.6 * ease.out(t)); m.material.opacity = 1 - t; }, ease.linear).then(() => { fxG.remove(m); m.geometry.dispose(); m.material.dispose(); });
  }
  function impactFX(attType, victim, dir, wgt) {
    if (!POLISH || reducedMotion()) return;
    const at = victim.position.clone(), chest = at.clone().setY((victim.userData.height || 1) * 0.6);
    switch (attType) {
      case 'P': sparks(chest, 0xffd28a, 14, 0.9); break;                                          // club on shield: sparks
      case 'N': floorRing(at, 0xd8c8a8, 1.1, 420, 0.06); floorRing(at, 0xd8c8a8, 0.7, 320, 0.05); puff(at, 8, 0.6); break; // hooves crack the ground
      case 'B': floorRing(at, 0x8ec5e8, 1.4, 520, 0.1); sparks(chest, 0x9fd8ff, 10, 0.7); break;  // staff: a burst of blue runes
      case 'R': floorRing(at, 0xffc98a, 2.0, 480, 0.18); puff(at, 10, 1.0); shake(0.12 * wgt); break; // tower slam: shockwave
      case 'Q': slashArc(chest, dir, 0xfff0d0, 0.75, 0.5); sparks(chest, 0xfff0d0, 10, 1.1); break; // blade: a bright slash
      case 'K': slashArc(chest, dir, 0xffd36b, 0.95, -0.2); sparks(chest, 0xffd36b, 16, 1.0); floorRing(at, 0xffd36b, 1.2, 420, 0.08); break; // great sword: a golden sweep
    }
  }

  /* ---------- habits and reactions (they move only the "bob" group, so they never fight a move or an attack) ---------- */
  function lean(o, ms, fn) {
    const u = o.userData, br = u.bob.rotation, myGen = gen;
    let dropped = false;
    u.idling = true;
    return tween(ms, (t) => {
      if (dropped) return;
      if (u.busy || gen !== myGen) { dropped = true; u.idling = false; return; } // a real move took over: the frame loop eases the pose back
      const p = fn(t); br.y = p.yaw || 0; br.x = p.pitch || 0; br.z = p.roll || 0; u.idleY = p.y || 0;
    }, ease.linear, true).then(() => { u.idling = false; });
  }
  const bell = (t, a, b) => (t <= a ? ease.inOut(t / a) : t >= b ? 1 - ease.inOut((t - b) / (1 - b)) : 1); // rise, hold, fall
  // yaw (relative to the piece's facing) that points it at a target
  function yawTo(o, target) {
    const w = Math.atan2(target.x - o.position.x, target.z - o.position.z) - o.rotation.y;
    return Math.atan2(Math.sin(w), Math.cos(w));
  }
  const clampYaw = (y, m) => Math.max(-m, Math.min(m, y));

  /* Newly attacked pieces react in character: a pawn flinches, a knight rears, a rook braces, a bishop sways back, the queen squares up. */
  function noticeThreats(attackerSq, targets) {
    if (reducedMotion() || !targets || !targets.length) return;
    const a = pieceAt.get(attackerSq); if (!a) return;
    for (const sq of targets.slice(0, 4)) {
      const o = pieceAt.get(sq); if (!o || o.userData.busy || o.userData.idling) continue;
      const yaw = clampYaw(yawTo(o, a.position), 1.2);
      switch (o.userData.type) {
        case 'P': lean(o, 1300, (t) => { const k = bell(t, 0.12, 0.7); return { yaw: yaw * 0.6 * k, pitch: -0.24 * k, y: -0.02 * k, roll: Math.sin(t * 40) * 0.025 * k }; }); break;
        case 'N': lean(o, 1300, (t) => { const k = bell(t, 0.2, 0.65); return { yaw: yaw * k, pitch: -0.42 * Math.sin(Math.min(1, t / 0.45) * Math.PI) * 1 + 0.05 * k, y: 0.06 * Math.sin(Math.min(1, t / 0.45) * Math.PI) }; }); break;
        case 'R': lean(o, 1400, (t) => { const k = bell(t, 0.15, 0.75); return { yaw: yaw * 0.8 * k, pitch: 0.1 * k, y: -0.04 * k }; }); break;
        case 'B': lean(o, 1400, (t) => { const k = bell(t, 0.2, 0.7); return { yaw: yaw * 0.7 * k, pitch: -0.12 * k, roll: Math.sin(t * Math.PI * 2) * 0.06 * k }; }); break;
        case 'Q': lean(o, 1500, (t) => { const k = bell(t, 0.25, 0.75); return { yaw: yaw * k, pitch: 0.12 * k, y: 0.02 * k }; }); break;
      }
    }
  }

  /* Every few seconds one idle piece shows a habit of its own. */
  function idleHabit() {
    if (reducedMotion() || drag) return;
    for (const t of tasks) if (!t.idle) return; // never during a move
    const idle = [...pieceAt.values()].filter((o) => !o.userData.busy && !o.userData.idling);
    if (idle.length < pieceAt.size - 2) return; // keep it to one or two at a time
    if (!idle.length) return;
    const o = idle[Math.floor(Math.random() * idle.length)];
    const dir = Math.random() < 0.5 ? -1 : 1;
    switch (o.userData.type) {
      case 'P': // looks around, a little nervous
        lean(o, 1500, (t) => ({ yaw: dir * 0.45 * Math.sin(t * Math.PI * 2) * (1 - t * 0.3), roll: Math.sin(t * Math.PI * 6) * 0.015 })); break;
      case 'N': // paws the ground, then tosses its head
        lean(o, 1400, (t) => t < 0.6
          ? { pitch: 0.14 * Math.abs(Math.sin(t / 0.6 * Math.PI * 2)), y: -0.01 * Math.abs(Math.sin(t / 0.6 * Math.PI * 2)) }
          : { pitch: -0.16 * Math.sin((t - 0.6) / 0.4 * Math.PI), roll: dir * 0.08 * Math.sin((t - 0.6) / 0.4 * Math.PI) }); break;
      case 'B': // a slow, thoughtful sway
        lean(o, 2200, (t) => ({ roll: dir * 0.07 * Math.sin(t * Math.PI * 2), yaw: dir * 0.12 * Math.sin(t * Math.PI) })); break;
      case 'R': // shifts and settles its weight with a thud
        lean(o, 1000, (t) => ({ y: 0.035 * Math.sin(Math.min(1, t / 0.55) * Math.PI), roll: dir * 0.03 * Math.sin(t * Math.PI) }))
          .then(() => { if (!o.userData.busy && o.parent) puff(o.position, 2, 0.35); }); break;
      case 'Q': // surveys the battlefield
        lean(o, 2600, (t) => ({ yaw: dir * 0.6 * bell(t, 0.3, 0.7) * Math.sin(Math.PI * 0.5 + (t - 0.5) * 0.6) })); break;
      case 'K': // shifts his weight on the sword
        lean(o, 2000, (t) => ({ roll: dir * 0.06 * Math.sin(t * Math.PI), pitch: 0.04 * Math.sin(t * Math.PI), y: -0.012 * Math.sin(t * Math.PI) })); break;
    }
  }

  /* Cinematic camera: swing low to frame a big moment, then hand back to the normal view. */
  let closeups = true;   // v1.5.9: players can switch the camera close-ups off (Close-ups: Off)
  function shotOn(target) {
    if (!closeups || !cinematic || reducedMotion() || !target) return false;
    const look = target.clone().setY(0.5);
    const off = camState.pos.clone().sub(look).setY(0).normalize().multiplyScalar(3.6);
    camOverride = { pos: look.clone().add(off).setY(2.3), look };
    return true;
  }
  function shotOff() { camOverride = null; }
  // polish, Normal camera: a short push toward a fight (a third of the way in, a little lower), then back
  function leanIn(a, b) {
    if (!closeups || reducedMotion() || speed < 1) return false;
    const look = a.clone().add(b).multiplyScalar(0.5).setY(0.45);
    const toCam = camState.pos.clone().sub(look).setY(0).normalize();
    const d = b.clone().sub(a).setY(0); let side = d.lengthSq() > 1e-6 ? new THREE.Vector3(d.z, 0, -d.x).normalize() : toCam.clone();
    if (side.dot(toCam) < 0) side.negate();                                          // the side of the fight that faces you
    const off = side.multiplyScalar(0.8).add(toCam.multiplyScalar(0.6)).normalize().multiplyScalar(4.0); // both fighters in profile
    camOverride = { pos: look.clone().add(off).setY(2.9), look };
    return true;
  }
  function setCinematic(b) { cinematic = !!b; if (!cinematic) camOverride = null; }

  /* ---------- the full move ---------- */
  // v1.7: skip the rest of the move being shown (a capture's close-up included); the next move plays normally
  let showing = 0;
  function hurry() {
    if (!showing) return false;
    HURRY = Infinity; hitStopUntil = 0; camOverride = null;
    for (const t of [...tasks]) if (!t.idle) { tasks.delete(t); t.fn(t.e(1)); t.res(); }   // steps under way end now too
    wakeSleeps(); return true;
  }
  async function animateMove(m, opts) {
    showing++;
    try { return await animateMoveInner(m, opts); } finally { if (--showing === 0) HURRY = 0; }
  }
  async function animateMoveInner(m, opts) {
    opts = opts || {};
    const obj = pieceAt.get(m.from); if (!obj) return;
    const myGen = gen, stale = () => gen !== myGen; // a new game or position wipes the board mid-animation
    relax();
    obj.userData.busy = true;
    const type = obj.userData.type;
    const capSq = m.flags === 'e' ? m.to + (m.piece === 'P' ? 8 : -8) : m.to;
    const victim = m.captured ? pieceAt.get(capSq) : null;
    const dest = sqPos(m.to);
    let celebrating = null;

    if (opts.hesitate && !reducedMotion()) { await hesitate(obj); if (stale()) return; }
    await faceTo(obj, dest, 200);                                  // 1 anticipation
    if (stale()) return;

    if (m.flags === 'k' || m.flags === 'q') {                      // castling: the king steps aside, then the rook vaults over him
      const rf = m.flags === 'k' ? m.to + 1 : m.to - 2, rt = m.flags === 'k' ? m.to - 1 : m.to + 1;
      const rook = pieceAt.get(rf);
      await travel(obj, m.from, dest, 'K'); if (stale()) return;
      if (rook) {
        rook.userData.busy = true;
        await faceTo(rook, sqPos(rt), 180); if (stale()) return;
        await travel(rook, rf, sqPos(rt), reducedMotion() ? 'R' : 'leap'); if (stale()) return;
        rook.position.copy(sqPos(rt));
        pieceAt.delete(rf); pieceAt.set(rt, rook);
        faceRest(rook).then(() => { rook.userData.busy = false; });
      }
    } else if (victim && !reducedMotion()) {
      victim.userData.busy = true;
      const big = victim.userData.type === 'Q' || victim.userData.type === 'R';
      const shot = POLISH ? (shotOn(sqPos(capSq)) || leanIn(obj.position, sqPos(capSq))) : big && shotOn(sqPos(capSq));
      await faceTo(victim, obj.position, 260);                     // the victim turns to face its attacker
      if (stale()) { if (shot) shotOff(); return; }
      const vp = sqPos(capSq), from = obj.position.clone();
      const toward = vp.clone().sub(from).setY(0);
      const len = toward.length(), dirN = toward.clone().normalize();
      // stand far enough back that weapons and bodies don't pass through each other
      const stand = type === 'N' ? vp.clone().sub(dirN.clone().multiplyScalar(0.8)) : from.clone().add(dirN.clone().multiplyScalar(Math.max(0, len - 0.8)));
      await travel(obj, m.from, stand, type);                      // 2 movement
      if (stale()) { if (shot) shotOff(); return; }
      await faceTo(obj, vp, 120);
      await attack(obj, victim);                                   // 3 contact
      if (stale()) { if (shot) shotOff(); return; }
      shatter(victim, victim.userData.hitDir || dirN);              // 4 defeat
      piecesG.remove(victim); pieceAt.delete(capSq);                // 5 removal
      await sleep(380 * speed);                                     // let the rubble land before moving on
      if (shot) shotOff();
      if (stale()) return;
      await travel(obj, m.from, dest, type === 'N' ? 'P' : type);
      if (stale()) return;
      if (opts.celebrate !== false) celebrating = celebrate(obj);
    } else {
      if (victim) { victim.visible = false; piecesG.remove(victim); pieceAt.delete(capSq); }
      await travel(obj, m.from, dest, type);
      if (stale()) return;
    }
    obj.position.copy(dest);
    pieceAt.delete(m.from); pieceAt.set(m.to, obj);

    if (m.promotion) {                                             // the pawn sinks; the new piece rises
      await tween(380, (t) => { obj.position.y = -0.8 * ease.in(t); });
      if (stale()) return;
      piecesG.remove(obj); pieceAt.delete(m.to);
      const np = place(m.promotion, m.to);
      np.position.y = -0.9; puff(dest, 12, 0.8); audio('grind', 0.6);
      await tween(560, (t) => { np.position.y = -0.9 + 0.9 * ease.back(t); });
      np.position.y = 0;
      np.userData.busy = true;
      await celebrate(np);
      np.userData.busy = false;
      return;
    }
    await Promise.all([faceRest(obj, 260), celebrating]);         // 6 recovery (the cheer and the turn back run together)
    obj.userData.busy = false;
  }

  /* ---------- check, surrender, draw ---------- */
  function pulseCheck() {
    audio('thud');
    if (checkMesh) { const m = checkMesh; tween(700, (t) => { const s = 1 - 0.12 * Math.sin(t * Math.PI * 4); m.scale.set(s, s, 1); }, ease.linear); }
  }
  async function checkGuard(kingSq) {
    const k = pieceAt.get(kingSq); if (!k) return;
    const u = k.userData, w = u.weapon, r0 = u.baseWeaponRot;
    // nearby allies turn toward their king
    for (const [sq, o] of pieceAt) {
      if (o === k || o.userData.side !== u.side) continue;
      if (o.userData.busy) continue;
      if (Math.abs((sq & 7) - (kingSq & 7)) <= 1 && Math.abs((sq >> 3) - (kingSq >> 3)) <= 1) {
        const myGen = gen;
        // they glance at their king; anyone sent off to block the check keeps facing where it's going
        faceTo(o, k.position, 260).then(() => sleep(700)).then(() => { if (gen === myGen && !o.userData.busy && o.parent) return faceRest(o, 300); });
      }
    }
    await tween(320, (t) => { w.rotation.x = r0.x - 1.3 * t; u.body.rotation.x = -0.12 * t; });
    await sleep(600);
    await tween(320, (t) => { w.rotation.x = r0.x - 1.3 * (1 - t); u.body.rotation.x = -0.12 * (1 - t); });
  }
  async function surrender(kingSq) {
    const k = pieceAt.get(kingSq); if (!k) return;
    const u = k.userData, w = u.weapon;
    u.busy = true; audio('rumble'); flare(1.6);
    const shot = shotOn(k.position.clone());
    // the victors raise their weapons (polish: a cheer that ripples out from the beaten king, twice)
    if (POLISH && !reducedMotion()) victoryFX(k, u.side);
    else for (const o of pieceAt.values()) if (o.userData.side !== u.side) { const ow = o.userData.weapon, r0 = ow.rotation.clone(); tween(700, (t) => { ow.rotation.x = r0.x - Math.sin(t * Math.PI) * 1.4; o.userData.body.position.y = Math.sin(t * Math.PI) * 0.1; }); }
    // the king kneels and lays down his sword
    await tween(1100, (t) => {
      u.body.position.y = -0.22 * t; u.body.rotation.x = 0.42 * t;
      w.rotation.x = u.baseWeaponRot.x + 1.25 * t; w.position.z = 0.26 + 0.25 * t; w.position.y = 0.58 - 0.18 * t;
    }, ease.inOut);
    shake(0.05); puff(k.position, 6, 0.5);
    if (shot) sleep(1600).then(shotOff);
  }
  /* polish: the winning moment. A pillar of light on the beaten king, a shockwave in the winners' rune colour, embers
     from both fires, and the winning army cheering in a wave. About 2 s, all running alongside: the result card is
     not held back by it. */
  function victoryFX(king, loserSide) {
    const winSide = loserSide === 'w' ? 'b' : 'w', col = TURN_COLORS[winSide];
    const kp = king.position.clone(), myGen = gen;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.55, 7, 24, 1, true), fxAdd(col, 0));
    beam.position.set(kp.x, 3.5, kp.z); fxG.add(beam);
    tween(2600, (t) => { beam.material.opacity = 0.6 * Math.sin(Math.min(1, t * 1.15) * Math.PI); beam.scale.set(1 + t * 0.4, 1, 1 + t * 0.4); }, ease.linear)
      .then(() => { fxG.remove(beam); beam.geometry.dispose(); beam.material.dispose(); });
    floorRing(kp, col, 6, 900, 0.22); sleep(220).then(() => floorRing(kp, col, 4, 800, 0.12));
    sparks(kp.clone().setY(0.9), col, 24, 1.2);
    for (const b of bowls) for (let i = 0; i < 10; i++) spawnEmber(b, true);
    for (const [sq, o] of pieceAt) {
      if (o.userData.side !== winSide || o.userData.busy) continue;
      const d = sqPos(sq).distanceTo(kp), ow = o.userData.weapon, ob = o.userData.body, r0 = ow.rotation.clone();
      sleep(120 + d * 70).then(() => {
        if (gen !== myGen || !o.parent) return;
        return tween(1100, (t) => {
          const k = Math.sin(t * Math.PI * 2) * (1 - t * 0.35);                         // two cheers, the second smaller
          ow.rotation.x = r0.x - Math.abs(k) * 1.5; ob.position.y = Math.abs(k) * 0.16;
        }, ease.linear).then(() => { ow.rotation.copy(r0); ob.position.y = 0; });
      });
    }
  }
  async function bow(squares) {
    await Promise.all(squares.map((sq) => { const o = pieceAt.get(sq); if (!o) return null; const b = o.userData.body; return tween(900, (t) => { b.rotation.x = 0.35 * Math.sin(t * Math.PI); }); }));
  }
  async function topple(kingSq) { return surrender(kingSq); }

  /* At the start of a game the armies rise out of the board, shake off the dust and stand ready. */
  async function intro() {
    if (reducedMotion()) return;
    const list = [...pieceAt.entries()];
    for (const [, o] of list) { o.position.y = -2.1; o.userData.busy = true; }
    audio('rumble'); shake(0.05);
    const near = orient === 'w' ? 7 : 0;
    await Promise.all(list.map(([sq, o]) => (async () => {
      const row = sq >> 3, dist = Math.min(Math.abs(row - near), Math.abs(row - (7 - near)));
      await sleep(dist * 140 + (sq & 7) * 35 + Math.random() * 80);
      puff(o.position, 3, 0.4);
      await tween(620, (t) => { o.position.y = -2.1 + 2.1 * t; }, ease.back);
      o.position.y = 0;
      const b = o.userData.body;
      await tween(260, (t) => { b.rotation.z = Math.sin(t * Math.PI * 3) * 0.06 * (1 - t); });
      o.userData.busy = false;
    })()));
    audio('thud'); shake(0.06);
  }

  function setThinking(side, on) { thinking[side] = !!on; }

  function showArrow(from, to) {
    for (const o of [...hintG.children]) { hintG.remove(o); o.geometry.dispose(); o.material.dispose(); } // shaft and tip share one material; disposing twice is harmless
    if (from < 0) return;
    const a = sqPos(from), b = sqPos(to), dir = b.clone().sub(a), len = dir.length();
    const mat = basic(0x8EC5E8, 0.9);
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(0.14, Math.max(0.01, len - 0.3)), mat);
    shaft.rotation.x = -Math.PI / 2; shaft.rotation.z = -Math.atan2(dir.x, -dir.z) + Math.PI;
    shaft.position.copy(a.clone().add(dir.clone().multiplyScalar((len - 0.3) / 2 / len))).setY(0.03);
    const tipShape = new THREE.Shape(); tipShape.moveTo(-0.22, 0); tipShape.lineTo(0.22, 0); tipShape.lineTo(0, 0.34); tipShape.lineTo(-0.22, 0);
    const tip = new THREE.Mesh(new THREE.ShapeGeometry(tipShape), mat);
    tip.rotation.x = -Math.PI / 2; tip.rotation.z = shaft.rotation.z;
    tip.position.copy(a.clone().add(dir.clone().multiplyScalar((len - 0.34) / len))).setY(0.031);
    hintG.add(shaft, tip);
  }

  /* ---------- turning the camera (polish) ----------
     Mouse: drag on empty space (off the board and pieces) or right-drag to turn; the wheel zooms when the page itself
     doesn't scroll. Touch: two fingers turn and pinch to zoom (one finger stays for the pieces). Double-click on empty
     space or the ⟲ button puts the camera back. Piece selection and moves are untouched. */
  let resetBtn = null, cameraGestureNow = () => false;
  function orbitChanged() { if (resetBtn) resetBtn.hidden = orbitDefault(); }
  function resetOrbit() { orbit.yaw = 0; orbit.tilt = 0; orbit.zoom = 1; orbitChanged(); }
  if (POLISH) {
    resetBtn = document.createElement('button'); resetBtn.type = 'button'; resetBtn.className = 'cam-reset'; resetBtn.hidden = true;
    resetBtn.textContent = '⟲'; resetBtn.title = 'Reset the view'; resetBtn.setAttribute('aria-label', 'Reset the camera view');
    resetBtn.addEventListener('click', (e) => { e.stopPropagation(); resetOrbit(); });
    container.style.position = container.style.position || 'relative'; container.appendChild(resetBtn);
    const turn = (dx, dy) => {
      orbit.yaw = Math.max(-1.15, Math.min(1.15, orbit.yaw - dx * 0.006));
      orbit.tilt = Math.max(-0.55, Math.min(0.45, orbit.tilt - dy * 0.004));
      orbitChanged();
    };
    const zoomBy = (f) => { orbit.zoom = Math.max(0.62, Math.min(1.4, orbit.zoom * f)); orbitChanged(); };
    const empty = (ev) => squareFromEvent(ev) < 0 && groundSquareFromEvent(ev) < 0 && !piecesUnderPointer(ev).length;
    const touches = new Map(); let mouseTurn = null, pinch = null;
    cameraGestureNow = (ev) => touches.size >= 2 || (ev.pointerType === 'mouse' && ev.button === 2) || !!(mouseTurn && mouseTurn.id === ev.pointerId);
    const pinchState = () => { const [a, b] = [...touches.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
    el.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'touch') {
        touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (touches.size === 2) {                         // second finger: the camera takes over; cancel any piece drag
          pinch = { ...pinchState(), zoom: orbit.zoom };
          el.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: ev.pointerId, pointerType: 'touch' }));
        } else if (touches.size === 1 && empty(ev)) mouseTurn = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
        return;
      }
      if (ev.button === 2 || (ev.button === 0 && empty(ev))) { mouseTurn = { x: ev.clientX, y: ev.clientY, id: ev.pointerId }; try { el.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ } }
    });
    el.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch' && touches.has(ev.pointerId)) {
        touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (pinch && touches.size === 2) {
          const now = pinchState(); turn(now.x - pinch.x, now.y - pinch.y);
          orbit.zoom = Math.max(0.62, Math.min(1.4, pinch.zoom * pinch.d / now.d)); orbitChanged();
          pinch.x = now.x; pinch.y = now.y; return;
        }
      }
      if (mouseTurn && ev.pointerId === mouseTurn.id) { turn(ev.clientX - mouseTurn.x, ev.clientY - mouseTurn.y); mouseTurn.x = ev.clientX; mouseTurn.y = ev.clientY; }
    });
    const up = (ev) => { touches.delete(ev.pointerId); if (touches.size < 2) pinch = null; if (mouseTurn && ev.pointerId === mouseTurn.id) mouseTurn = null; };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', (ev) => { if (ev.isTrusted) up(ev); });
    el.addEventListener('contextmenu', (ev) => ev.preventDefault());
    el.addEventListener('dblclick', (ev) => { if (empty(ev)) resetOrbit(); });
    el.addEventListener('wheel', (ev) => {
      const se = document.scrollingElement || document.documentElement;
      if (se.scrollHeight > window.innerHeight + 2) return;      // the page scrolls here (stacked/phone layouts): leave the wheel alone
      ev.preventDefault(); zoomBy(Math.exp(ev.deltaY * 0.0012));
    }, { passive: false });
  }

  return {
    el, is3D: true, setTheme, resetView: resetOrbit,
    // set the drawing size again, one pixel off and then back on the next frame: a real change makes the browser give the
    // board a fresh drawing buffer (Android's web view could keep showing a black board otherwise; the same size is skipped)
    refresh() { const w = container.clientWidth || 600, h = container.clientHeight || w; renderer.setSize(w, Math.max(1, h - 1), false); requestAnimationFrame(resize); },
    cameraGesture: (ev) => POLISH && (cameraGestureNow(ev)), setPosition, setOrientation, setView, mark, clearMarks, squareFromEvent, startDrag, moveDrag, endDrag, dragging,
    lift, relax, animateMove, topple, surrender, bow, pulseCheck, checkGuard, setThinking, showArrow,
    shake(sq) { const o = pieceAt.get(sq); if (o && !reducedMotion()) return hesitate(o); },
    flare, intro, setTurn, setAlert, thunder, groundSquareFromEvent, piecesUnderPointer, noticeThreats, setCinematic, hurry, isShowing: () => showing > 0, setCloseups(b) { closeups = !!b; if (!closeups) camOverride = null; }, lastHitHeight: () => lastHitY, setSpeed(f) { speed = f; }, get orientation() { return orient; }, get view() { return view; },
  };
}

window.SBRender3D = { create };
