// «99 ночей» — клиент прототипа (GDD v0.5): рендер (Three.js r160), ввод, HUD, звук и эффекты. v0.9: своего меню нет — игра стартует сразу,
//   число игроков приходит из меню Тапышей (?players=1|2|4), итог игры уходит хосту событиями (см. EMBED.md).
// Вся игровая логика — в js/sim.js (чистое сериализуемое состояние + команды), клиент её только рисует.
import * as THREE from 'three';
import { ASSETS, PET_MODELS } from './assets.js?v=0.10.20';
import * as SIM from './sim.js?v=0.10.20';
import { GameSfx } from './sfx.js?v=0.10.20';
import { GameVFX, applyCampfireHalo } from './fx/vfx.js?v=0.10.20';
const { CFG, PETS, RECIPES, STAGES } = SIM;

// ---------- параметры ----------
const Q = new URLSearchParams(location.search);
const FAST = Q.has('fast') ? Math.min(12, Math.max(2, Math.round(+Q.get('fast') || 6))) : 1;   // ?fast=1 — весь мир ×6 (или ?fast=10, максимум ×12)
// v0.8 (QA2-08): ?fast больше не трогает timeScale (раньше ускорялись только часы, а враги и питомец ходили с ×1 — баланс с ?fast был недостоверен);
//   теперь симуляция делает FAST обычных шагов за кадр — ускорено всё: часы, движение, враги, урон. Только для тестов.
const DEBUG = Q.get('debug') === '1';
const NOADAPT = Q.has('noadapt');
// QA-флаг (только вместе с ?debug=1): night=N — сразу соло в ночь N (1–12) со стартовым набором этой части игры
const QA_NIGHT = DEBUG && Q.has('night') ? Math.max(1, Math.min(12, Math.floor(+Q.get('night')) || 1)) : 0;
const VERSION = '0.10.20';
// v0.9 (решение владельца): игра на 1, 2 или 4 игроков; число — из меню Тапышей: ?players=1|2|4, нет или другое значение → 1. Трёх нет.
const PLAYERS = ['1', '2', '4'].includes(Q.get('players')) ? +Q.get('players') : 1;
const TUT_KEY = '99n_tut', MUTE_KEY = '99n_mute'; let PID = 'p1';   // в localStorage — только «обучение пройдено» и звук; прогресса ночей нет
// v0.9: сохранений между ночами нет — каждая игра один заход. Старые ключи (сейв забега, аккаунт этапов/монет, питомец v0.6) удаляем.
try { for (const k of ['99n_v2_save', '99n_acc', '99n_v1_pet']) localStorage.removeItem(k); } catch (_) {}
// Кооп (2 или 4 игрока) — только с ?server=ws://127.0.0.1:…/localhost: публичного сервера нет; без него — понятный экран по-русски
const NET = /^wss?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{2,5})?\/?$/.test(Q.get('server') || '') ? Q.get('server') : null; let COOP = null;
const QUALITY = Q.get('q') || (matchMedia('(pointer:coarse)').matches ? 'low' : 'high');   // слабый телефон — 'low' (по README пака)
const $ = id => document.getElementById(id);
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;   // только для декора
const R = (a, b) => a + (b - a) * rnd();
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- иконки (SVG, без эмодзи-шрифтов) ----------
const IC = {
 log:'<svg viewBox="0 0 32 32"><rect x="3" y="11" width="24" height="11" rx="5.5" fill="#c9824a"/><ellipse cx="26" cy="16.5" rx="4" ry="5.5" fill="#f2c27f"/><ellipse cx="26" cy="16.5" rx="1.8" ry="2.6" fill="#c9824a"/><path d="M7 14h10M9 19h9" stroke="#a7643a" stroke-width="1.6" stroke-linecap="round"/></svg>',
 stick:'<svg viewBox="0 0 32 32"><path d="M5 26L26 6M15 16l8 2M11 20l-2-7" stroke="#b5743f" stroke-width="3.2" stroke-linecap="round"/><circle cx="23.5" cy="18" r="2" fill="#7ccf5a"/></svg>',
 stone:'<svg viewBox="0 0 32 32"><path d="M5 22l3-9 8-5 9 4 2 10-6 4H11z" fill="#a9b1c6"/><path d="M8 13l8-5 9 4-8 4z" fill="#cfd5e3"/></svg>',
 berry:'<svg viewBox="0 0 32 32"><path d="M16 10c2-4 6-5 9-4-1 3-4 5-9 4z" fill="#62c35a"/><circle cx="11" cy="19" r="6" fill="#ff4f6d"/><circle cx="20" cy="21" r="6" fill="#e8365a"/><circle cx="9" cy="17" r="1.6" fill="#fff" opacity=".8"/><circle cx="18" cy="19" r="1.6" fill="#fff" opacity=".8"/></svg>',
 axe:'<svg viewBox="0 0 32 32"><path d="M9 28L22 7" stroke="#b5743f" stroke-width="3.4" stroke-linecap="round"/><path d="M16 8c3-5 10-5 12 0l-4 7c-2-2-5-3-8-3z" fill="#9aa6bf"/><path d="M24 15l4-7" stroke="#e6ebf5" stroke-width="2"/></svg>',
 torch:'<svg viewBox="0 0 32 32"><path d="M13 29l3-15" stroke="#b5743f" stroke-width="3.4" stroke-linecap="round"/><path d="M17 3c4 4 6 7 3 11-2 2-6 2-7-1-1-3 3-5 4-10z" fill="#ff8a3c"/><path d="M17 8c2 2 3 4 1 6-1 1-3 0-3-1 0-2 2-3 2-5z" fill="#ffe066"/></svg>',
 fire:'<svg viewBox="0 0 32 32"><path d="M16 3c6 6 10 11 7 18-2 5-12 5-14 0-2-5 2-8 4-10 0 3 1 4 3 5 1-4-1-8 0-13z" fill="#ff8a3c"/><path d="M16 14c3 3 4 5 3 8-1 2-5 2-6 0-1-2 1-4 3-8z" fill="#ffe066"/></svg>',
 camp:'<svg viewBox="0 0 32 32"><path d="M16 2c5 5 8 9 6 14-2 4-10 4-12 0-1-4 2-6 3-8 0 2 1 3 2 4 1-3-1-6 1-10z" fill="#ff8a3c"/><ellipse cx="6" cy="25" rx="5" ry="4" fill="#a9b1c6"/><ellipse cx="26" cy="25" rx="5" ry="4" fill="#a9b1c6"/><ellipse cx="16" cy="27" rx="5" ry="4" fill="#cfd5e3"/></svg>',
 fence:'<svg viewBox="0 0 32 32"><g fill="#c9824a"><path d="M5 28V9l3-4 3 4v19z"/><path d="M14 28V7l3-4 3 4v21z"/><path d="M23 28V9l3-4 3 4v19z"/></g><rect x="3" y="13" width="27" height="3" rx="1.5" fill="#a7643a"/><rect x="3" y="21" width="27" height="3" rx="1.5" fill="#a7643a"/></svg>',
 heart:'<svg viewBox="0 0 32 32"><path d="M16 28S3 20 3 11a6.5 6.5 0 0113-2 6.5 6.5 0 0113 2c0 9-13 17-13 17z" fill="#ff5470"/></svg>',
 food:'<svg viewBox="0 0 32 32"><path d="M16 9c-6-4-13 0-12 8 1 7 6 12 12 10 6 2 11-3 12-10 1-8-6-12-12-8z" fill="#ff9a3c"/><path d="M16 9c0-3 1-5 3-6" stroke="#8a5a2b" stroke-width="2.2" stroke-linecap="round" fill="none"/><path d="M17 7c3-3 7-2 8 0-3 2-6 2-8 0z" fill="#62c35a"/></svg>',
 sun:'<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="7" fill="#ffc83c"/><path d="M16 2v4M16 26v4M2 16h4M26 16h4M6 6l3 3M23 23l3 3M6 26l3-3M23 9l3-3" stroke="#ffc83c" stroke-width="3" stroke-linecap="round"/></svg>',
 moon:'<svg viewBox="0 0 32 32"><path d="M21 4a12 12 0 100 24A13 13 0 0121 4z" fill="#7d8cff"/><circle cx="25" cy="9" r="1.6" fill="#ffd45c"/></svg>',
 hand:'<svg viewBox="0 0 32 32"><path d="M10 17V9a2 2 0 014 0v6-9a2 2 0 014 0v9-7a2 2 0 014 0v8-4a2 2 0 014 0v9c0 6-4 10-10 10-5 0-8-3-10-7l-3-5a2 2 0 013-2z" fill="#ffd9b3" stroke="#d29a6a" stroke-width="1.4"/></svg>',
 paw:'<svg viewBox="0 0 32 32"><path d="M6 24L14 6M13 26L21 8M20 27L27 12" stroke="#ff5470" stroke-width="3.4" stroke-linecap="round"/></svg>',
 craft:'<svg viewBox="0 0 32 32"><path d="M7 27l12-12" stroke="#b5743f" stroke-width="3.6" stroke-linecap="round"/><path d="M15 9l6-5 7 7-5 6z" fill="#7d8cff"/><path d="M19 7l6 6" stroke="#c9d1ff" stroke-width="2"/></svg>',
 cloth:'<svg viewBox="0 0 32 32"><path d="M5 9l9-3 4 4 9-2-2 15-10 4-9-3z" fill="#ff8fb8"/><path d="M9 12l6 2 6-3M8 18l7 2 8-3" stroke="#fff" stroke-width="1.8" stroke-dasharray="2 2" fill="none"/></svg>',
 bolt:'<svg viewBox="0 0 32 32"><path d="M18 3L7 18h7l-2 11 11-15h-7z" fill="#4f9dff"/></svg>',
 flash:'<svg viewBox="0 0 32 32"><path d="M17 12l10-6v20l-10-6z" fill="#ffe27a"/><rect x="4" y="11" width="14" height="10" rx="3" fill="#7d8cff"/><rect x="7" y="14" width="5" height="4" rx="1.5" fill="#c9d1ff"/></svg>',
 chest:'<svg viewBox="0 0 32 32"><rect x="4" y="13" width="24" height="14" rx="3" fill="#c9824a"/><path d="M4 14a6 6 0 016-6h12a6 6 0 016 6z" fill="#e0a46a"/><rect x="4" y="13" width="24" height="3" fill="#ffd36b"/><rect x="14" y="14" width="4" height="6" rx="1.5" fill="#ffd36b"/></svg>',
 pie:'<svg viewBox="0 0 32 32"><path d="M3 19c0-6 6-10 13-10s13 4 13 10z" fill="#f2b766"/><rect x="3" y="19" width="26" height="6" rx="3" fill="#d9914a"/><path d="M9 14l2 2M15 12l1 3M21 14l-2 2" stroke="#c0392b" stroke-width="2.4" stroke-linecap="round"/></svg>',
 bag:'<svg viewBox="0 0 32 32"><path d="M11 10a5 5 0 0110 0" stroke="#a7643a" stroke-width="2.6" fill="none"/><rect x="5" y="10" width="22" height="18" rx="6" fill="#ffb13b"/><rect x="11" y="16" width="10" height="6" rx="2" fill="#ffd36b"/></svg>',
 bench:'<svg viewBox="0 0 32 32"><rect x="3" y="11" width="26" height="5" rx="2" fill="#c9824a"/><path d="M6 16v11M26 16v11" stroke="#a7643a" stroke-width="3"/><path d="M14 4l6 6-2 2-6-6z" fill="#9aa6bf"/></svg>',
 wake:'<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="11" fill="#ffd36b"/><path d="M11 14h3M18 14h3M11 20q5 4 10 0" stroke="#33405a" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>',
 lamp:'<svg viewBox="0 0 32 32"><path d="M16 3v6" stroke="#a7643a" stroke-width="2.6"/><rect x="9" y="9" width="14" height="16" rx="4" fill="#ffd36b"/><rect x="12" y="12" width="8" height="10" rx="3" fill="#fff6c9"/></svg>',
 trap:'<svg viewBox="0 0 32 32"><circle cx="16" cy="18" r="11" fill="none" stroke="#b5743f" stroke-width="2.4"/><path d="M8 12l16 12M24 12L8 24M5 18h22M16 7v22" stroke="#d9a46a" stroke-width="1.6"/></svg>',
 rain:'<svg viewBox="0 0 32 32"><path d="M9 18a6 6 0 010-12 8 8 0 0115 2 5 5 0 011 10z" fill="#b9c6e6"/><path d="M11 22l-2 5M17 22l-2 5M23 22l-2 5" stroke="#4f9dff" stroke-width="2.4" stroke-linecap="round"/></svg>',
 fog:'<svg viewBox="0 0 32 32"><path d="M4 11h20M8 16h20M4 21h18M10 26h14" stroke="#9fb0d6" stroke-width="3" stroke-linecap="round"/></svg>',
 wind:'<svg viewBox="0 0 32 32"><path d="M4 12h15a4 4 0 10-4-4M4 18h21a4 4 0 11-4 4M4 24h9" stroke="#7fb8d9" stroke-width="2.8" stroke-linecap="round" fill="none"/></svg>',
 moth:'<svg viewBox="0 0 32 32"><ellipse cx="16" cy="17" rx="2" ry="7" fill="#6d5daa"/><path d="M15 14C9 6 3 10 6 16c2 3 6 3 9 0zM17 14c6-8 12-4 9 2-2 3-6 3-9 0z" fill="#d9e4ff"/><path d="M15 19c-5 1-7 6-4 7 2 1 4-2 4-7zM17 19c5 1 7 6 4 7-2 1-4-2-4-7z" fill="#bcd0ff"/></svg>',
 snd:'<svg viewBox="0 0 32 32"><path d="M5 12h5l7-6v20l-7-6H5z" fill="#6b7590"/><path d="M21 11a7 7 0 010 10M24 7a12 12 0 010 18" stroke="#6b7590" stroke-width="2.6" stroke-linecap="round" fill="none"/></svg>',
 mute:'<svg viewBox="0 0 32 32"><path d="M5 12h5l7-6v20l-7-6H5z" fill="#9aa3b8"/><path d="M21 12l7 8M28 12l-7 8" stroke="#ff6b7f" stroke-width="2.8" stroke-linecap="round"/></svg>',
 coin:'<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#ffc83c"/><circle cx="16" cy="16" r="8.5" fill="#ffdf6e"/><path d="M13 11h5a3 3 0 010 6h-4M13 11v10" stroke="#d99a1a" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>',
 lock:'<svg viewBox="0 0 32 32"><rect x="7" y="14" width="18" height="13" rx="4" fill="#b4bccf"/><path d="M11 14v-3a5 5 0 0110 0v3" stroke="#b4bccf" stroke-width="3" fill="none"/></svg>',
 star:'<svg viewBox="0 0 32 32"><path d="M16 3l4 8.5 9 1.2-6.6 6.2 1.7 9.1L16 23.6 7.9 28l1.7-9.1L3 12.7l9-1.2z" fill="#ffc83c"/></svg>',
 save:'<svg viewBox="0 0 32 32"><path d="M6 5h16l5 5v16a2 2 0 01-2 2H7a2 2 0 01-2-2V6z" fill="#7d8cff"/><rect x="10" y="5" width="11" height="7" rx="1" fill="#e3e8ff"/><rect x="9" y="17" width="14" height="8" rx="2" fill="#fff"/></svg>',
 pause:'<svg viewBox="0 0 32 32"><rect x="8" y="6" width="6" height="20" rx="2.5" fill="#6b7590"/><rect x="18" y="6" width="6" height="20" rx="2.5" fill="#6b7590"/></svg>',
};
const RES = [['log','Брёвна'],['stick','Ветки'],['stone','Камни'],['berry','Ягоды']];
// ---------- рендерер ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: (devicePixelRatio || 1) < 2, powerPreference: 'high-performance', stencil: false });
const PR_CAP = Math.min(devicePixelRatio || 1, QUALITY === 'low' ? 1.35 : 1.5); let pixelRatio = PR_CAP;   // v0.7: на слабых (low) старт ниже, дальше — адаптивно в обе стороны
renderer.setPixelRatio(pixelRatio);
renderer.shadowMap.enabled = false;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x8fd3ff, 24, 62);
scene.background = new THREE.Color(0x8fd3ff);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 90);
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 70 : 55; camera.updateProjectionMatrix(); if (typeof invSlot === 'function') invSlot(); }
addEventListener('resize', resize); resize();

const hemi = new THREE.HemisphereLight(0xdff2ff, 0x7fbf5a, 2.2); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 1.8); sun.position.set(20, 40, 12); scene.add(sun);
const fireLight = new THREE.PointLight(0xffa04a, 0, 20, 1.3); fireLight.position.set(0, 1.6, 0); scene.add(fireLight);
const torchLight = new THREE.PointLight(0xffb060, 0, 9, 1.4); scene.add(torchLight);

// ---------- геометрия: «запекание» деталей в один меш с цветами вершин ----------
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();
function part(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.applyMatrix4(_m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)));
  const n = g.attributes.position.count, col = new Float32Array(n * 3); _c.set(color);
  for (let i = 0; i < n; i += 3) { const k = 1 + (rnd() - .5) * .1; for (let j = 0; j < 3; j++) { col[(i + j) * 3] = _c.r * k; col[(i + j) * 3 + 1] = _c.g * k; col[(i + j) * 3 + 2] = _c.b * k; } }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
}
function merge(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3); let o = 0;
  for (const g of list) { const p = g.attributes.position, c = g.attributes.color;
    for (let i = 0; i < p.count; i++, o++) { pos[o*3] = p.getX(i); pos[o*3+1] = p.getY(i); pos[o*3+2] = p.getZ(i);
      if (c) { col[o*3] = c.getX(i); col[o*3+1] = c.getY(i); col[o*3+2] = c.getZ(i); } else col.fill(1, o*3, o*3+3); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals(); g.computeBoundingSphere(); return g;
}
// запечь загруженный GLB (все меши, цвета материалов) в одну геометрию; a.include/a.exclude — фильтр по именам узлов.
// Обычные части → {geo} (освещаемый, цвет = baseColor + слабый emissive); яркие emissive-части → {glow} (без освещения).
const ASSET_STATE = { loaded: [], failed: [], tris: {} };
function bakeObject(root, a = {}) {
  root.updateMatrixWorld(true); const list = [], glowList = []; const ec = new THREE.Color();
  root.traverse(o => { if (!o.isMesh) return; const nm = o.name || (o.parent && o.parent.name) || '';
    if (a.include && !a.include.test(nm)) return; if (a.exclude && a.exclude.test(nm)) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(o.matrixWorld);
    const mats = Array.isArray(o.material) ? o.material : [o.material]; const n = g.attributes.position.count;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: n, materialIndex: 0 }];
    const m0 = mats[groups[0].materialIndex || 0] || mats[0]; const ei = m0.emissive ? (m0.emissiveIntensity ?? 1) : 0;
    const bright = m0.emissive && ei * Math.max(m0.emissive.r, m0.emissive.g, m0.emissive.b) > (a.glowMin ?? .35);
    const col = new Float32Array(n * 3);
    for (const gr of groups) { const m = mats[gr.materialIndex || 0] || mats[0];
      if (bright) ec.copy(m.emissive).multiplyScalar(Math.min(1.25, m.emissiveIntensity ?? 1)).add(_c.copy(m.color || _c.set(0, 0, 0)).multiplyScalar(.25)); else { ec.copy(m.color || _c.set(1, 1, 1)); if (m.emissive) ec.r = Math.min(1, ec.r + m.emissive.r * (m.emissiveIntensity ?? 1) * .5), ec.g = Math.min(1, ec.g + m.emissive.g * (m.emissiveIntensity ?? 1) * .5), ec.b = Math.min(1, ec.b + m.emissive.b * (m.emissiveIntensity ?? 1) * .5); }
      for (let i = gr.start; i < Math.min(n, gr.start + gr.count); i++) { col[i*3] = ec.r; col[i*3+1] = ec.g; col[i*3+2] = ec.b; } }
    if (g.attributes.color) { const vc = g.attributes.color; for (let i = 0; i < n; i++) { col[i*3] *= vc.getX(i); col[i*3+1] *= vc.getY(i); col[i*3+2] *= vc.getZ(i); } }
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', g.attributes.position); ng.setAttribute('color', new THREE.BufferAttribute(col, 3)); (bright ? glowList : list).push(ng); });
  if (!list.length && !glowList.length) throw new Error('нет мешей под фильтр');
  if (!list.length) { const gg = merge(glowList); gg.scale(a.scale || 1, a.scale || 1, a.scale || 1); gg.computeBoundingSphere(); return { geo: null, glow: gg }; }
  const fin = (g, y0) => { g.rotateY(a.ry || 0); g.scale(a.scale || 1, a.scale || 1, a.scale || 1); g.translate(0, -y0, 0); g.computeBoundingSphere(); return g; };
  const geo = merge(list); geo.rotateY(a.ry || 0); geo.scale(a.scale || 1, a.scale || 1, a.scale || 1); geo.computeBoundingBox(); const y0 = a.noGround ? 0 : geo.boundingBox.min.y; geo.translate(0, -y0, 0); geo.computeBoundingSphere();
  return { geo, glow: glowList.length ? fin(merge(glowList), y0) : null, tris: (geo.attributes.position.count + (glowList.length ? 0 : 0)) / 3 };
}

const C = { trunk: '#b9773f', trunk2: '#9c6234', g1: '#47b956', g2: '#5ccd63', g3: '#86df6b', o1: '#7ed957', o2: '#9be56a', o3: '#62c94f', rock: '#b9c0d6', rock2: '#d3d8e6', berry: '#ff4f6d', bush: '#4cbc5a', wood: '#c9824a' };
const Cyl = (a, b, h, s) => new THREE.CylinderGeometry(a, b, h, s), Cone = (r, h, s) => new THREE.ConeGeometry(r, h, s), Ico = (r, d = 0) => new THREE.IcosahedronGeometry(r, d), Dod = r => new THREE.DodecahedronGeometry(r, 0), Box = (a, b, c) => new THREE.BoxGeometry(a, b, c);
const GEO = {
  pine: () => merge([part(Cyl(.16, .24, 1.3, 6), C.trunk, 0, .65), part(Cone(1.35, 1.7, 7), C.g1, 0, 1.75), part(Cone(1.02, 1.45, 7), C.g2, 0, 2.55, 0, 0, .3), part(Cone(.66, 1.2, 7), C.g3, 0, 3.25, 0, 0, .6)]),
  oak: () => merge([part(Cyl(.18, .27, 1.5, 6), C.trunk, 0, .75), part(Ico(1.15), C.o1, 0, 2.3, 0, .3, .2), part(Ico(.8), C.o2, .65, 2.05, .3), part(Ico(.75), C.o3, -.55, 2.65, -.2, .5)]),
  stump: () => merge([part(Cyl(.26, .31, .36, 7), C.trunk, 0, .18), part(Cyl(.22, .22, .02, 7), '#f2c27f', 0, .37)]),
  rock: () => merge([part(Dod(.9), C.rock, 0, .35, 0, 0, 0, 0, 1, .62, 1), part(Dod(.45), C.rock2, .7, .18, .3, .4, .5, 0, 1, .7, 1)]),
  stone: () => merge([part(Dod(.22), '#a3abc2', 0, .13, 0, 0, 0, 0, 1, .7, 1), part(Dod(.13), '#c7cddd', .2, .08, .1)]),
  branch: () => merge([part(Cyl(.045, .06, 1, 5), C.wood, 0, .06, 0, 0, 0, Math.PI / 2), part(Cyl(.03, .04, .4, 4), C.wood, .15, .08, .14, 0, -.8, Math.PI / 2), part(Ico(.08), '#7ccf5a', -.4, .1, .05)]),
  bush: () => merge([part(Ico(.62), C.bush, 0, .45, 0, 0, 0, 0, 1, .85, 1), part(Ico(.45), '#5fd06a', .45, .32, .2), part(Ico(.4), '#45b052', -.4, .3, -.15)]),
  berries: () => merge([[.35, .7, .35], [-.3, .75, .3], [.1, .95, -.2], [.55, .45, .45], [-.55, .45, .1], [.2, .6, .55], [-.15, .55, -.5], [.5, .7, -.2]].map(p => part(new THREE.OctahedronGeometry(.11), C.berry, ...p))),
  fence: () => { const L = []; for (let i = 0; i < 5; i++) { const x = -1 + i * .5, h = 1.05 + (i % 2) * .15; L.push(part(Cyl(.08, .09, h, 5), C.wood, x, h / 2), part(Cone(.09, .2, 5), '#e0a46a', x, h + .1)); } L.push(part(Box(2.3, .1, .06), C.trunk2, 0, .4, .09), part(Box(2.3, .1, .06), C.trunk2, 0, .85, .09)); return merge(L); },
  grass: () => { const L = []; const cols = ['#6fd35a', '#8be06a', '#5cc24f', '#7fd860']; for (let i = 0; i < 4; i++) { const a = i * 1.6, h = .3 + (i % 2) * .14, tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-.06, 0, 0, .06, 0, 0, .02, h, .04], 3)); L.push(part(tri, cols[i], Math.cos(a) * .08, 0, Math.sin(a) * .08, 0, a, (i - 1.5) * .15)); } return merge(L); },
  flower: () => merge([part(new THREE.CylinderGeometry(.015, .015, .3, 3, 1, true), '#5cc24f', 0, .15), part(new THREE.CylinderGeometry(.09, .05, .04, 5), '#ffffff', 0, .31), part(new THREE.OctahedronGeometry(.035), '#ffd23c', 0, .34)]),
  lstump: () => merge([part(Cyl(.34, .42, .5, 8), C.trunk, 0, .25), part(Cyl(.3, .3, .02, 8), '#f2c27f', 0, .51), part(Ico(.12), '#62c35a', .3, .1, .3)]),
  scraps: () => merge([part(Box(.32, .05, .26), '#ff8fb8', .05, .55, .02, 0, .4, .08), part(Box(.2, .05, .2), '#7fd6ff', -.12, .58, -.08, 0, -.3, -.1)]),
  campfire: () => merge([part(Cyl(.13, .15, 1.3, 6), C.trunk, 0, .14, 0, 0, 0, Math.PI / 2), part(Cyl(.13, .15, 1.3, 6), C.trunk2, 0, .3, 0, Math.PI / 2, 0, Math.PI / 2), part(Cyl(.12, .14, 1.2, 6), C.trunk, 0, .22, 0, 0, .8, Math.PI / 2), ...Array.from({ length: 8 }, (_, i) => part(Dod(.17), i % 2 ? C.rock : C.rock2, Math.cos(i / 8 * 6.283) * .8, .1, Math.sin(i / 8 * 6.283) * .8, i, i))]),
  trap: () => { const L = [part(new THREE.TorusGeometry(.62, .05, 4, 14), '#b5743f', 0, .04, 0, Math.PI / 2)]; for (let i = 0; i < 4; i++) L.push(part(Box(1.2, .02, .03), '#e0b27a', 0, .04, 0, 0, i * Math.PI / 4)); return merge(L); },
  mist: () => merge([part(Ico(.5, 1), '#5b4c94', 0, .55), part(Ico(.32), '#6d5daa', .35, .75, -.1), part(Ico(.3), '#4d3f82', -.35, .45, -.15), part(Ico(.26), '#6d5daa', -.1, .95, -.25)]),
  mistEyes: () => merge([part(Ico(.08), '#ffffff', -.15, .68, .44), part(Ico(.08), '#ffffff', .15, .68, .44)]),
  crow: () => merge([part(Ico(.32), '#3d4670', 0, 0, 0, 0, 0, 0, 1, .9, 1.25), part(Ico(.22), '#4b5585', 0, .2, .32), part(Cone(.07, .22, 4), '#ffc24a', 0, .17, .58, Math.PI / 2), part(Box(.7, .05, .32), '#2f3760', -.42, .05, 0, 0, 0, .25), part(Box(.7, .05, .32), '#2f3760', .42, .05, 0, 0, 0, -.25), part(Cone(.12, .35, 4), '#2f3760', 0, 0, -.45, -Math.PI / 2)]),
  crowEyes: () => merge([part(Box(.08, .03, .02), '#ffe9a8', -.09, .26, .52), part(Box(.08, .03, .02), '#ffe9a8', .09, .26, .52)]),
  moose: () => { const L = [part(Box(.75, .7, 1.5), '#8e9be0', 0, 1.75), part(Box(.6, .5, .4), '#a9b4ee', 0, 1.75, .55), part(Box(.32, .9, .32), '#8e9be0', 0, 2.35, .75, -.35), part(Box(.42, .4, .55), '#8e9be0', 0, 2.75, 1.0), part(Box(.3, .26, .3), '#f1e6d2', 0, 2.62, 1.32), part(Box(.12, .06, .05), '#5a5f8a', 0, 2.7, 1.48)];
    for (const [x, z] of [[-.25, .55], [.25, .55], [-.25, -.55], [.25, -.55]]) L.push(part(Cyl(.06, .05, 1.45, 5), '#7480c8', x, .72, z), part(Box(.14, .1, .16), '#f1e6d2', x, .05, z));
    for (const sx of [-1, 1]) { L.push(part(Cyl(.04, .05, .7, 4), '#f6e9c8', sx * .32, 3.15, .95, 0, 0, sx * -.9)); for (let k = 0; k < 3; k++) L.push(part(Cyl(.03, .04, .35, 4), '#f6e9c8', sx * (.45 + k * .14), 3.32 + k * .04, .95 + (k - 1) * .12, 0, 0, sx * -.2)); L.push(part(Box(.2, .1, .08), '#7480c8', sx * .26, 2.98, .95, 0, 0, sx * .5)); }
    L.push(part(Cone(.1, .35, 4), '#a9b4ee', 0, 1.95, -.85, -2.2)); return merge(L); },
  mooseEyes: () => merge([part(Box(.08, .1, .03), '#e9f1ff', -.14, 2.85, 1.28), part(Box(.08, .1, .03), '#e9f1ff', .14, 2.85, 1.28)]),
  moth: () => merge([part(Cyl(.05, .03, .36, 4), '#6d5daa', 0, 0, 0, Math.PI / 2), part(new THREE.CircleGeometry(.28, 5), '#e6edff', -.2, 0, .02, -Math.PI / 2, 0, .3), part(new THREE.CircleGeometry(.28, 5), '#e6edff', .2, 0, .02, -Math.PI / 2, 0, -.3), part(new THREE.CircleGeometry(.18, 5), '#c9d6ff', -.15, 0, -.18, -Math.PI / 2), part(new THREE.CircleGeometry(.18, 5), '#c9d6ff', .15, 0, -.18, -Math.PI / 2)]),
  mothEyes: () => merge([part(Ico(.05), '#fff6a8', -.04, .03, .18), part(Ico(.05), '#fff6a8', .04, .03, .18)]),
  bench: () => merge([part(Box(1.7, .14, .9), C.wood, 0, .85), part(Box(1.5, .06, .7), '#e0a46a', 0, .95), ...[[-.7, -.35], [.7, -.35], [-.7, .35], [.7, .35]].map(([x, z]) => part(Box(.12, .8, .12), C.trunk2, x, .4, z)), part(Box(.5, .08, .3), '#9aa6bf', -.3, 1.02, .05, 0, .4), part(Cyl(.03, .03, .45, 4), C.trunk, -.1, 1.0, .1, 0, 1.1, Math.PI / 2), part(Box(.3, .25, .25), '#ffd36b', .5, 1.05, -.1), part(Box(.32, .08, .27), '#ff8fb8', .5, 1.2, -.1)]),
  chest: () => merge([part(Box(1.1, .6, .7), C.wood, 0, .3), part(Box(1.14, .28, .74), '#e0a46a', 0, .72), part(Box(1.16, .08, .76), '#ffd36b', 0, .58), part(Box(.16, .24, .06), '#ffd36b', 0, .55, .38), part(Box(.06, .7, .74), '#ffd36b', -.4, .45), part(Box(.06, .7, .74), '#ffd36b', .4, .45)]),
  bed: () => merge([part(Box(1.3, .12, .8), '#ffb3c7', 0, .06), part(Box(1.36, .06, .86), '#ff8fb8', 0, .02), part(Box(.4, .12, .6), '#fff2f6', -.4, .16)]),
  lamp: () => merge([part(Cyl(.06, .08, 2.2, 5), C.trunk2, 0, 1.1), part(Box(.6, .08, .08), C.trunk2, .2, 2.15), part(Box(.36, .44, .36), '#ffd36b', .42, 1.85), part(Box(.26, .32, .26), '#fff6c9', .42, 1.85), part(Cone(.26, .18, 4), '#c9824a', .42, 2.17, 0, 0, Math.PI / 4)]),
};const matVC = new THREE.MeshLambertMaterial({ vertexColors: true });
// ветер по кронам: дешёвый сдвиг вершин в шейдере (без новой геометрии), сила — uWind
const WIND = { uTime: { value: 0 }, uWind: { value: .25 } };
const matTree = new THREE.MeshLambertMaterial({ vertexColors: true });
matTree.onBeforeCompile = sh => { Object.assign(sh.uniforms, WIND); sh.vertexShader = 'uniform float uTime; uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  float hh = max(transformed.y - .9, 0.); vec3 ip = vec3(0.);
  #ifdef USE_INSTANCING
  ip = instanceMatrix[3].xyz;
  #endif
  float ph = uTime * 1.9 + ip.x * .37 + ip.z * .23; transformed.x += hh * hh * .05 * uWind * (sin(ph) + .6); transformed.z += hh * hh * .03 * uWind * cos(ph * 1.3);`); };
matTree.customProgramCacheKey = () => 'tree-wind';
const matFor = k => /^(pine|oak)/.test(k) ? matTree : matVC;
const matGlow = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
const _q2 = new THREE.Quaternion();

// ---------- земля (48×48 игровое поле + декоративная опушка) ----------
{
  const SZ = 110, seg = 44; const g = new THREE.PlaneGeometry(SZ, SZ, seg, seg).toNonIndexed(); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, n = p.count, col = new Float32Array(n * 3);
  const cA = new THREE.Color('#8fd66a'), cB = new THREE.Color('#79c95c'), cC = new THREE.Color('#a6e07a'), cD = new THREE.Color('#e3cf8f'), cE = new THREE.Color('#6cb956');
  for (let i = 0; i < n; i++) { const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z); if (r > CFG.MAP + 8) p.setY(i, Math.min(5, (r - CFG.MAP - 8) * .3) * (1 + Math.sin(x * .3) * Math.cos(z * .27) * .5)); else if (r > 7) p.setY(i, Math.sin(x * .35) * Math.cos(z * .3) * .12); }
  for (let i = 0; i < n; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3, r = Math.hypot(x, z);
    const nn = Math.sin(x * .21) * Math.cos(z * .17) + Math.sin(x * .07 + z * .11) * .7 + (rnd() - .5) * .5;
    _c.copy(nn > .4 ? cC : nn < -.5 ? cB : cA); if (r < 6.5) _c.lerp(cD, sstep(6.5, 3.5, r) * .85); if (r > CFG.MAP + 2) _c.lerp(cE, .5);
    for (let j = 0; j < 3; j++) { col[(i + j) * 3] = _c.r; col[(i + j) * 3 + 1] = _c.g; col[(i + j) * 3 + 2] = _c.b; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); scene.add(new THREE.Mesh(g, matVC));
}
// ручей-лента (декор)
{ const pts = []; for (let i = 0; i <= 40; i++) { const t = i / 40, x = -30 + t * 60, z = 15 + Math.sin(t * 6) * 3; pts.push(new THREE.Vector3(x, .03, z)); }
  const L = [], w = .9; for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz), nx = -dz / l * w, nz = dx / l * w; L.push(a.x + nx, .03, a.z + nz, a.x - nx, .03, a.z - nz, b.x + nx, .03, b.z + nz, a.x - nx, .03, a.z - nz, b.x - nx, .03, b.z - nz, b.x + nx, .03, b.z + nz); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(L, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x8fd8ff })); m.position.y = .02; scene.add(m); }

// ---------- инстансы ----------
GEO.pineFar = GEO.pine; GEO.oakFar = GEO.oak; GEO.basket = () => merge([part(Cyl(.2, .16, .26, 7), C.wood, 0, .13), part(Cyl(.21, .21, .04, 7), C.trunk2, 0, .27)]);
function IM(key, count, mat = matFor(key)) { const im = new THREE.InstancedMesh(GEO[key](), mat, Math.max(1, count)); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.userData.key = key; im.frustumCulled = false; scene.add(im); for (let i = 0; i < im.count; i++) hideI(im, i); return im; }
function setI(im, i, x, y, z, ry, s, sy = s, rx = 0, rz = 0) { im.setMatrixAt(i, _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(s, sy, s))); im.instanceMatrix.needsUpdate = true; }
const hideI = (im, i) => setI(im, i, 0, -50, 0, 0, .0001);
// декор опушки (клиентский, не влияет на логику)
{ const border = []; for (let i = 0; i < 64; i++) { const a = rnd() * 6.283, r = R(CFG.MAP + 1.2, CFG.MAP + 12); border.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, s: R(1, 1.5), ry: R(0, 6), pine: rnd() < .65 }); }
  const bp = border.filter(b => b.pine), bo = border.filter(b => !b.pine); const ip = IM('pineFar', bp.length), io = IM('oakFar', bo.length);  // дальнее кольцо — дешёвые заглушки (экономия треугольников)
  bp.forEach((b, i) => setI(ip, i, b.x, 0, b.z, b.ry, b.s)); bo.forEach((b, i) => setI(io, i, b.x, 0, b.z, b.ry, b.s));
  const nG = 360, nF = 80, ig = IM('grass', nG, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })), iff = IM('flower', nF);
  for (let i = 0; i < nG; i++) { const a = rnd() * 6.283, r = Math.sqrt(R(20, (CFG.MAP + 6) ** 2)); setI(ig, i, Math.cos(a) * r, 0, Math.sin(a) * r, R(0, 6), R(.8, 1.4)); }
  for (let i = 0; i < nF; i++) { const a = rnd() * 6.283, r = Math.sqrt(R(40, CFG.MAP ** 2)); setI(iff, i, Math.cos(a) * r, 0, Math.sin(a) * r, R(0, 6), R(.8, 1.3)); } }

// узлы мира из состояния: id → {im, i}
const NV = { map: new Map(), ims: {}, sig: new Map() }; const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere(); const NOCULL = Q.has('nocull'); const SHAKE = new Map();
// вспышка узла при ударе/сборе (v0.7): instanceColor > 1 подсвечивает инстанс на ~0,18 с, без новых draw calls
const FLASH = new Map(), FLASH_KINDS = ['pine', 'oak', 'bush', 'lstump', 'rock'];
function updFlash(dt) { if (!FLASH.size && !FLASH.dirty) return; FLASH.dirty = false;
  for (const [id, t0] of FLASH) { const t = t0 - dt; const n = S && S.nodes.find(q => q.id === id), v = NV.map.get(id); const k = t > 0 ? 1 + 1.6 * (t / .18) : 1;
    if (n && v) for (const kk of FLASH_KINDS) { const i = v[kk]; if (i == null) continue; const im = NV.ims[kk]; if (!im || !im.instanceColor) continue; im.setColorAt(i, _c.setRGB(k, k, k * .92)); im.instanceColor.needsUpdate = true; }
    if (t <= 0) FLASH.delete(id); else FLASH.set(id, t); } }
function buildNodeViews(s) {
  const kinds = { pine: [], oak: [], stump: [], rock: [], bush: [], berries: [], branch: [], stone: [], lstump: [], scraps: [] };
  for (const n of s.nodes) { if (n.k === 'tree') { kinds[n.sub ? 'oak' : 'pine'].push(n); kinds.stump.push(n); } else if (n.k === 'bush') { kinds.bush.push(n); kinds.berries.push(n); } else if (n.k === 'stump') { kinds.lstump.push(n); kinds.scraps.push(n); } else kinds[n.k].push(n); }
  for (const k in kinds) { const im = NV.ims[k] = IM(k, kinds[k].length); if (FLASH_KINDS.includes(k)) { im.setColorAt(0, _c.set(1, 1, 1)); im.instanceColor.array.fill(1); } kinds[k].forEach(n => { const v = NV.map.get(n.id) || {}; v[k] = null; NV.map.set(n.id, v); }); }
  NV.sig = new Map(); syncNodes(s, true);
}
// v0.7: инстансы узлов «упакованы» — видимые идут подряд, im.count = число видимых. Раньше спрятанные инстансы (пни под живыми
// деревьями, собранные ветки) всё равно рисовались масштабом 0: ~15k лишних треугольников. Пустой тип не даёт draw call.
// Индекс узла в инстансе (NV.map: id → {kind: i}) меняется при пересборке, поэтому окклюзия и вспышки берут его заново.
const nodeSig = n => n.k === 'tree' ? (n.alive ? 1 : 0) : n.k === 'bush' ? (n.berry ? 1 : 0) : n.k === 'stump' ? (n.loot ? 1 : 0) : (n.alive ? 1 : 0);
function syncNodes(s, force) {
  let dirty = !!force; for (const n of s.nodes) { const sig = nodeSig(n); if (NV.sig.get(n.id) !== sig) { NV.sig.set(n.id, sig); dirty = true; } }
  if (!dirty && !SHAKE.size) return;
  const cnt = {}; for (const k in NV.ims) cnt[k] = 0;
  // v0.8: отсечение по пирамиде камеры и дальности тумана — InstancedMesh не отсекается сам (frustumCulled=false),
  // поэтому деревья за спиной рисовались целиком. Пересборка раз в 0,2 с при движении камеры (см. frame), запас по радиусу.
  const cull = mode === 'play' && !NOCULL; if (cull) { camera.updateMatrixWorld(); _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _fr.setFromProjectionMatrix(_pm); }
  const far2 = (scene.fog.far + 4) ** 2, cx = camera.position.x, cz = camera.position.z;
  const vis = (n, r) => { if (!cull) return true; const dx = n.x - cx, dz = n.z - cz; if (dx * dx + dz * dz > far2) return false; _sph.center.set(n.x, r * .8, n.z); _sph.radius = r + 1.5; return _fr.intersectsSphere(_sph); };
  const put = (k, n, sc, rx = 0, rz = 0) => { const im = NV.ims[k]; const i = cnt[k]++; setI(im, i, n.x, 0, n.z, n.ry, sc, sc, rx, rz); NV.map.get(n.id)[k] = i; };
  for (const n of s.nodes) { const v = NV.map.get(n.id); for (const k in v) v[k] = null;
    if (!vis(n, n.k === 'tree' ? 2.6 * (n.s || 1) : n.k === 'rock' ? 1.4 * (n.s || 1) : 1)) continue;
    if (n.k === 'tree') { const sc = n.s * .85; const sh = SHAKE.get(n.id) || 0, w = sh > 0 ? Math.sin(sh * 40) * sh * .5 : 0; if (n.alive) put(n.sub ? 'oak' : 'pine', n, sc, w, w * .6); else put('stump', n, sc); }
    else if (n.k === 'bush') { put('bush', n, n.s); if (n.berry) put('berries', n, n.s); }
    else if (n.k === 'stump') { put('lstump', n, 1); if (n.loot) put('scraps', n, 1); }
    else if (n.k === 'rock') put('rock', n, n.s);
    else if (n.alive) put(n.k, n, 1); }
  for (const k in NV.ims) { const im = NV.ims[k]; im.count = cnt[k]; im.visible = cnt[k] > 0; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) { im.instanceColor.array.fill(1); im.instanceColor.needsUpdate = true; } }
  FLASH.dirty = true;
}
// лагерь
const camp = new THREE.Group(); scene.add(camp);
const addMesh = (key, x, z, ry = 0) => { const m = new THREE.Mesh(GEO[key](), matVC); m.userData.key = key; m.position.set(x, 0, z); m.rotation.y = ry; camp.add(m); return m; };
addMesh('bench', CFG.BENCH.x, CFG.BENCH.z, -.5); addMesh('chest', CFG.CHEST.x, CFG.CHEST.z, .5); addMesh('bed', CFG.BED.x, CFG.BED.z + .2, 0);
// QA11-06: замок — GLB на крышке сундука (y = 0,58, rotation.y как у сундука), не спрайт. Показ только ночью, fade 0,35 с, при появлении pop → idle, без тряски.
const KEEP = {};   // модели без bakeObject (замок, кольцо автосдачи)
const chestLock = new THREE.Group();
chestLock.position.set(CFG.CHEST.x, 0.58, CFG.CHEST.z); chestLock.rotation.y = 0.5; chestLock.scale.setScalar(1);
chestLock.visible = false; chestLock.userData.opacity = 0; chestLock.userData.glb = false; scene.add(chestLock);
let chestLockHint = false, chestLockMixer = null, chestLockActs = {}, chestLockPopped = false;
function setLockOpacity(op) {
  chestLock.userData.opacity = op;
  chestLock.traverse(o => { if (!o.isMesh || !o.material) return; const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) { if (m.userData.baseOp == null) m.userData.baseOp = m.opacity ?? 1; m.transparent = true; m.depthWrite = false; m.opacity = op * m.userData.baseOp; } });
}
function playLockPop() {
  if (!chestLockMixer) return; chestLockMixer.stopAllAction();
  const pop = chestLockActs.pop, idle = chestLockActs.idle;
  if (pop) { pop.reset().setLoop(THREE.LoopOnce, 1); pop.clampWhenFinished = true; pop.play();
    const done = e => { if (e.action !== pop) return; chestLockMixer.removeEventListener('finished', done); if (idle) idle.reset().setLoop(THREE.LoopRepeat, Infinity).play(); };
    chestLockMixer.addEventListener('finished', done); }
  else if (idle) idle.reset().setLoop(THREE.LoopRepeat, Infinity).play();
}
function attachKeepModels() {
  const lock = KEEP.chest_lock;
  if (lock && !chestLock.userData.glb) { const root = lock.root; root.position.set(0, 0, 0); root.rotation.set(0, 0, 0); root.scale.setScalar(1);
    chestLock.add(root); chestLock.userData.glb = true; chestLockMixer = new THREE.AnimationMixer(root); chestLockActs = {};
    for (const c of lock.clips || []) chestLockActs[c.name] = chestLockMixer.clipAction(c); setLockOpacity(chestLock.userData.opacity); }
  const ring = KEEP.autodrop_ring;
  if (ring && !autoRingFire) { const mk = sxz => { const g = ring.root.clone(true); g.traverse(o => { if (o.isMesh && o.material) { const ms = Array.isArray(o.material) ? o.material.map(m => m.clone()) : o.material.clone();
      const list = Array.isArray(ms) ? ms : [ms]; for (const m of list) { m.transparent = true; m.depthWrite = false; } o.material = Array.isArray(ms) ? ms : ms; } });
      g.scale.set(sxz, 1, sxz); g.visible = false; scene.add(g); return g; };
    autoRingFire = mk(2.9); autoRingFire.position.set(0, 0, 0);
    autoRingChest = mk(2.3); autoRingChest.position.set(CFG.CHEST.x, 0, CFG.CHEST.z); }
}
let autoRingFire = null, autoRingChest = null;
function updAutoRings() {
  if (!autoRingFire) return;
  const p = me(), play = !!(S && mode === 'play' && !S.result), day = play && S.phase === 'day';
  const fireOn = !!(play && !S.result && p && (p.inv.stick || 0) > 0 && S.fire.fuel > 0 && !SIM.fireFull(S) && Math.hypot(p.x, p.z) < 8);
  autoRingFire.visible = fireOn;
  const take = !!(day && p && INV.some(([k]) => (p.inv[k] || 0) > 0) && Math.hypot(p.x - CFG.CHEST.x, p.z - CFG.CHEST.z) < 8);   // v0.10.5: мягкая подсветка зоны кнопки «В сундук» (радиус 2,3 м), без текста
  autoRingChest.visible = take;
}
function updChestLock(dt) {
  const on = !!(S && mode === 'play' && S.phase === 'night' && !S.result);
  const tgt = on ? 1 : 0, step = dt / .35; let op = chestLock.userData.opacity ?? 0;
  op = op + Math.sign(tgt - op) * Math.min(Math.abs(tgt - op), step);
  if (on && op > .01 && !chestLockPopped) { chestLockPopped = true; playLockPop(); }
  if (!on && op <= .01) { chestLockPopped = false; if (chestLockMixer) chestLockMixer.stopAllAction(); }
  setLockOpacity(op); chestLock.visible = op > .01; if (chestLock.visible && chestLockMixer) chestLockMixer.update(dt);

}
const lampMesh = addMesh('lamp', CFG.LAMP.x, CFG.LAMP.z); lampMesh.visible = false;
const imFence = IM('fence', CFG.FENCE_MAX), imTrap = IM('trap', CFG.TRAP_MAX);
function syncBuilds(s) { let f = 0, t = 0; lampMesh.visible = false; for (const b of s.builds) { if (b.k === 'fence') setI(imFence, f++, b.x, 0, b.z, b.ry, 1); else if (b.k === 'trap') setI(imTrap, t++, b.x, 0, b.z, 0, b.cd > 0 ? .7 : 1); else if (b.k === 'lamp') lampMesh.visible = true; } imFence.count = f; imTrap.count = t; imFence.visible = f > 0; imTrap.visible = t > 0; if (f) imFence.instanceMatrix.needsUpdate = true; if (t) imTrap.instanceMatrix.needsUpdate = true; }   // v0.7: пустые — без draw call

// ---------- костёр (вид) ----------
const fireG = new THREE.Group(); scene.add(fireG);
const fireLogs = new THREE.Mesh(GEO.campfire(), matVC); fireLogs.userData.key = 'campfire';
fireG.add(fireLogs);
const ringGeo = lv => { const L = [], n = lv === 2 ? 10 : 13, rr = lv === 2 ? 1.0 : 1.25; for (let i = 0; i < n; i++) { const a = i / n * 6.283; L.push(part(Dod(lv === 2 ? .24 : .3), i % 2 ? C.rock : C.rock2, Math.cos(a) * rr, .16, Math.sin(a) * rr, a, a)); } if (lv === 3) L.push(part(Cyl(1.5, 1.6, .18, 12), '#cfd5e3', 0, .05)); return merge(L); };
const RG = {}; GEO.campfire_addon_2 = () => RG[2] || (RG[2] = ringGeo(2)); GEO.campfire_addon_3 = () => RG[3] || (RG[3] = ringGeo(3));   // насадки костра (ур. 2 / ур. 3 вместо 2)
const fireRing = new THREE.Mesh(GEO.campfire_addon_2(), matVC); fireRing.visible = false; fireG.add(fireRing); let shownLv = 1;
// пламя, искры и дым — из пака эффектов (/fx/vfx.js). Камни/поленья/круг света рисуем свои (запечённые, 1 draw call),
// поэтому у костра из пака прячем его меши-основания, кольцо и свечение, а PointLight снимаем (свет костра — один, наш).
const vfx = new GameVFX({ quality: QUALITY });
// v0.8 (пак 0.6.1+): у пака берём только пламя, искры и дым — диск, кольцо, камни, поленья и PointLight не создаются вовсе
const fireFx = vfx.createCampfire(scene, { level: 1, position: [0, 0, 0], base: false, ring: false, stones: false, logs: false, light: false });
vfx.setCamera(camera);   // нужен и дождю 0.6.1+ (штрихи вокруг камеры)
const fogFx = vfx.createNightFog(scene, { radius: 11 });   // на 'high' — низкие простыни тумана ночью; цвет/дальность ниже подстраиваем под палитру
// погода из пака: дождь, листья на ветру, мотыльки (vfx.setWeather по данным симуляции). Пак рисует лужи только на 'high',
// поэтому на телефоне добавляем 6 простых луж-инстансов (один draw call). Ветер по кронам — наш шейдер matTree.
const PUD = 6, imPud = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x9fb8d8, transparent: true, opacity: .4, depthWrite: false }), PUD);
imPud.frustumCulled = false; imPud.visible = false; scene.add(imPud); const puddles = Array.from({ length: PUD }, (_, i) => { const a = i / PUD * 6.283 + rnd(), r = 3.6 + rnd() * 8; return { x: Math.cos(a) * r, z: Math.sin(a) * r, s: .45 + rnd() * .5 }; });
let wetness = 0, vfxWxSig = '';
const fogName = f => f >= .9 ? 'dense' : f > 0 ? 'soft' : 'off';
function updWeather(dt) {
  const wx = S && mode !== 'menu' ? S.wx : {}, raining = !!wx.rain, windy = !!wx.wind;
  const sig = [raining, windy, wx.fog, !!wx.moths].join(); if (sig !== vfxWxSig) { vfxWxSig = sig; vfx.setWeather({ rain: raining, wind: windy, fog: fogName(wx.fog || 0), moths: !!wx.moths }); }
  wetness = clamp(wetness + (raining ? dt / 12 : -dt / 20), 0, 1);
  imPud.visible = QUALITY === 'low' && wetness > .01; if (imPud.visible) puddles.forEach((q, i) => setI(imPud, i, q.x, .045, q.z, 0, q.s * wetness));
  WIND.uWind.value += ((windy ? 1.6 : .25) - WIND.uWind.value) * Math.min(1, dt); WIND.uTime.value += dt;
}
function radialTex(stops, size = 64) { const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d'); const h = size / 2, gr = x.createRadialGradient(h, h, 0, h, h, h); stops.forEach(([o, col]) => gr.addColorStop(o, col)); x.fillStyle = gr; x.fillRect(0, 0, size, size); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex([[0, 'rgba(255,200,90,.9)'], [.4, 'rgba(255,150,60,.35)'], [1, 'rgba(255,120,40,0)']]), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
glow.position.y = 1; fireG.add(glow);
// (v0.5.2) убран открытый цилиндр-«столб дыма» с жёсткими краями — ночью читался как белый прямоугольный столб света.
// Дым над костром теперь только частицы пака (мягкие радиальные точки).
const safeDisc = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: radialTex([[0, 'rgba(255,190,90,0)'], [.7, 'rgba(255,190,90,.14)'], [.97, 'rgba(255,200,100,.42)'], [1, 'rgba(255,200,100,0)']]), transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
safeDisc.position.y = .05; scene.add(safeDisc);
const safeRing = new THREE.Mesh(new THREE.RingGeometry(.975, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: .6, depthWrite: false, fog: false }));
safeRing.position.y = .06; scene.add(safeRing);
// туман границы открытой зоны
const wallTex = (() => { const c = document.createElement('canvas'); c.width = 4; c.height = 64; const x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.55, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,.9)'); x.fillStyle = gr; x.fillRect(0, 0, 4, 64); const t = new THREE.CanvasTexture(c); return t; })();
const fogWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 5, 48, 1, true), new THREE.MeshBasicMaterial({ map: wallTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, color: 0xffffff }));
fogWall.position.y = 2.5; scene.add(fogWall);

// ---------- тени-кружки, частицы, маркер цели, звёзды ----------
const blobMat = new THREE.MeshBasicMaterial({ map: radialTex([[0, 'rgba(30,50,40,.45)'], [1, 'rgba(30,50,40,0)']]), transparent: true, depthWrite: false });
const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
// v0.7: тени-кружки всех питомцев и врагов — один InstancedMesh (было по draw call на каждого). blob() отдаёт невидимый «якорь».
const BLOB_N = 48, imBlob = new THREE.InstancedMesh(blobGeo, blobMat, BLOB_N); imBlob.instanceMatrix.setUsage(THREE.DynamicDrawUsage); imBlob.frustumCulled = false; imBlob.renderOrder = 1; imBlob.count = 0; scene.add(imBlob);
const blob = s => { const b = new THREE.Object3D(); b.userData.blobS = s; return b; };
const _bp = new THREE.Vector3();
function updBlobs() { let n = 0; const put = (v, a) => { if (!a || !a.visible || !v.g.parent || n >= BLOB_N) return; const k = a.userData.blobS * v.g.scale.x; imBlob.setMatrixAt(n++, _m.compose(_bp.set(v.g.position.x, .04, v.g.position.z), _q.identity(), _s.set(k, 1, k))); };
  for (const [, v] of PV) put(v, v.sh); for (const [, v] of EV) put(v, v.sh); imBlob.count = n; imBlob.visible = n > 0; if (n) imBlob.instanceMatrix.needsUpdate = true; }
const marker = new THREE.Mesh(new THREE.RingGeometry(.8, .95, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .85, depthWrite: false })); marker.position.y = .07; marker.visible = false; scene.add(marker);
const PN = 48; const imPart = new THREE.InstancedMesh(Box(.12, .12, .12), new THREE.MeshBasicMaterial(), PN); imPart.instanceMatrix.setUsage(THREE.DynamicDrawUsage); imPart.frustumCulled = false; scene.add(imPart);
const parts = []; for (let i = 0; i < PN; i++) { parts.push({ t: 0, p: new THREE.Vector3(), v: new THREE.Vector3() }); hideI(imPart, i); imPart.setColorAt(i, _c.set(1, 1, 1)); }
let pIdx = 0;
function burst(x, y, z, color, n = 6, spd = 3) { _c.set(color); for (let k = 0; k < n; k++) { const q = parts[pIdx]; imPart.setColorAt(pIdx, _c); q.t = .7; q.p.set(x, y, z); q.v.set(R(-1, 1) * spd, R(1.5, 3.5), R(-1, 1) * spd); pIdx = (pIdx + 1) % PN; } imPart.instanceColor.needsUpdate = true; }
function updParts(dt) { for (let i = 0; i < PN; i++) { const q = parts[i]; if (q.t <= 0) continue; q.t -= dt; q.v.y -= 9 * dt; q.p.addScaledVector(q.v, dt); if (q.p.y < .06) { q.p.y = .06; q.v.multiplyScalar(.5); } if (q.t <= 0) hideI(imPart, i); else setI(imPart, i, q.p.x, q.p.y, q.p.z, q.t * 8, Math.min(1, q.t * 2.5)); } }
const stars = new THREE.Points((() => { const g = new THREE.BufferGeometry(), a = new Float32Array(240 * 3); for (let i = 0; i < 240; i++) { const th = rnd() * 6.283, ph = R(.12, 1.4), r = 80; a[i*3] = Math.cos(th) * Math.cos(ph) * r; a[i*3+1] = Math.sin(ph) * r; a[i*3+2] = Math.sin(th) * Math.cos(ph) * r; } g.setAttribute('position', new THREE.BufferAttribute(a, 3)); return g; })(), new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0, depthWrite: false }));
stars.frustumCulled = false; scene.add(stars);

// ---------- питомцы (вид) ----------
let gltfMod = null; const getLoader = async () => { if (!gltfMod) gltfMod = await import('../vendor/GLTFLoader.js'); return new gltfMod.GLTFLoader(); };
const petCache = {};
// Питомец ночью: френель-обводка (лунный rim) + слабая лунная подсветка + тёплый свет костра по близости (в view-space).
// Один общий набор uniform'ов на все материалы питомцев, 0 доп. draw calls, ~10 ALU во фрагменте.
const PETU = { uRim: { value: new THREE.Color(0, 0, 0) }, uFill: { value: new THREE.Color(0, 0, 0) }, uWarm: { value: new THREE.Color(0, 0, 0) }, uFireV: { value: new THREE.Vector3() }, uFireR: { value: 8 } };
function petMat(m) { m.onBeforeCompile = sh => { Object.assign(sh.uniforms, PETU);
  sh.fragmentShader = 'uniform vec3 uRim; uniform vec3 uFill; uniform vec3 uWarm; uniform vec3 uFireV; uniform float uFireR;\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
    `float fr = pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 2.2);
     float fw = 1.0 - smoothstep(0.0, uFireR, length(-vViewPosition - uFireV));
     outgoingLight += uRim * fr + diffuseColor.rgb * (uFill + uWarm * fw * (0.55 + 0.45 * fr));
     #include <opaque_fragment>`); }; m.customProgramCacheKey = () => 'pet-night'; return m; }
const _fv = new THREE.Vector3();
function updPetLight(n, on, k) {   // n — «ночность» 0..1, on/k — костёр горит и его сила
  PETU.uRim.value.setRGB(.42, .52, .95).multiplyScalar(.06 + .38 * n); PETU.uFill.value.setRGB(.22, .26, .45).multiplyScalar(.9 * n);
  PETU.uWarm.value.setRGB(1, .62, .32).multiplyScalar(on ? .85 * n * k : 0); PETU.uFireR.value = Math.max(3, lightRv * 1.15);
  PETU.uFireV.value.copy(_fv.set(0, 1, 0).applyMatrix4(camera.matrixWorldInverse)); }
// v0.7: питомец склеивается в 3 меша (тело+голова+хвост+крылья / левая лапа / правая лапа) с цветами вершин из baseColor,
// нормали сохраняются. Было 14–23 draw calls на питомца (по примитиву на материал), стало 3 — в коопе на четверых экономия ~60.
const matPet = petMat(new THREE.MeshLambertMaterial({ vertexColors: true }));
function bakePetMeshes(meshes, inv) { let n = 0; const parts = [];
  for (const o of meshes) { const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(_m.multiplyMatrices(inv, o.matrixWorld)); if (!g.attributes.normal) g.computeVertexNormals(); parts.push([g, o.material.color || _c.set(1, 1, 1)]); n += g.attributes.position.count; }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3); let off = 0;
  for (const [g, c] of parts) { const cnt = g.attributes.position.count; pos.set(g.attributes.position.array.subarray(0, cnt * 3), off * 3); nor.set(g.attributes.normal.array.subarray(0, cnt * 3), off * 3); for (let i = 0; i < cnt; i++) { col[(off + i) * 3] = c.r; col[(off + i) * 3 + 1] = c.g; col[(off + i) * 3 + 2] = c.b; } off += cnt; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeBoundingSphere(); return new THREE.Mesh(g, matPet); }
function mergePet(root) {
  root.updateMatrixWorld(true); const arms = [], rest = []; const isArm = o => { for (let q = o; q && q !== root; q = q.parent) if (/Arm_[LR]/.test(q.name)) return q; return null; };
  root.traverse(o => { if (!o.isMesh) return; const a = isArm(o); if (a) { let e = arms.find(x => x.node === a); if (!e) arms.push(e = { node: a, meshes: [] }); e.meshes.push(o); } else rest.push(o); });
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert(); const out = [];
  if (rest.length) out.push(bakePetMeshes(rest, rootInv));
  for (const { node, meshes } of arms) { const g = new THREE.Group(); g.name = node.name; node.updateMatrixWorld(true); _m.multiplyMatrices(rootInv, node.matrixWorld).decompose(g.position, g.quaternion, g.scale);
    g.add(bakePetMeshes(meshes, new THREE.Matrix4().copy(node.matrixWorld).invert())); out.push(g); }
  root.clear(); for (const o of out) root.add(o); }
function loadPet(pet) {
  if (petCache[pet]) return petCache[pet]; const a = PET_MODELS[pet];
  return petCache[pet] = (async () => { const gltf = await (await getLoader()).loadAsync(vu(a.url)); const root = gltf.scene;
    mergePet(root);
    root.scale.setScalar(a.scale || 1); const box = new THREE.Box3().setFromObject(root); root.position.y = -box.min.y; return root; })();
}
let PH_GEO = null;   // v0.8: заглушка, текстура «z z» и луч фонарика — общие (раньше создавались на каждый вид питомца и утекали)
function placeholderPet() { return new THREE.Mesh(PH_GEO || (PH_GEO = merge([part(Box(.6, .55, .5), '#9aa3b5', 0, .45), part(Box(.6, .5, .55), '#9aa3b5', 0, 1.0), part(Box(.5, .12, .05), '#3d4458', 0, 1.02, .28), part(Cone(.1, .2, 4), '#6f7890', -.2, 1.33, 0), part(Cone(.1, .2, 4), '#6f7890', .2, 1.33, 0)])), matVC); }
let ZZ_TEX = null, BEAM = null;
// v0.8 (QA1-10, GDD §5): шарфик цвета слота (модель художника slot_scarf.glb) — только в коопе. Материал SlotColor красим в цвет слота,
// SlotAccent (узелок) не трогаем; геометрия запекается с цветами вершин один раз на цвет, материал — общий питомцев (ночная обводка). +1 draw call на питомца.
const SCARF_AT = { raccoon: [.47, 1], capybara: [.47, 1.05], dragon: [.48, 1], goose: [.50, .95] }; let scarfP = null; const scarfGeo = {};
// v0.8: модели художника обновляются под тем же именем — версия в URL, чтобы кэш браузера/Pages не отдавал старые .glb
function vu(u) { return u + '?v=0.10.20'; }
function loadScarf() { return scarfP || (scarfP = getLoader().then(L => L.loadAsync(vu('models/art/slot_scarf.glb'))).then(g => { const root = g.scene; root.updateMatrixWorld(true); const ms = []; root.traverse(o => { if (o.isMesh) ms.push(o); }); return { root, ms }; })); }
function scarfMesh(sc, petK, color) { let g = scarfGeo[color];
  if (!g) { for (const o of sc.ms) if (o.material.name === 'SlotColor') o.material.color = new THREE.Color(color); g = scarfGeo[color] = bakePetMeshes(sc.ms, new THREE.Matrix4().copy(sc.root.matrixWorld).invert()).geometry; }
  const m = new THREE.Mesh(g, matPet), [y, k] = SCARF_AT[petK] || SCARF_AT.raccoon; m.position.set(0, y, 0); m.scale.setScalar(k); m.userData.scarf = color; return m; }
const PV = new Map();   // id игрока → вид
function playerView(p) {
  let v = PV.get(p.id); if (v) return v;
  v = { g: new THREE.Group(), body: new THREE.Group(), arms: [], walk: 0, pet: p.pet, zzz: null };
  v.g.add(v.body); v.g.add(v.sh = blob(1.3)); v.body.add(placeholderPet()); scene.add(v.g);
  if (!BEAM) BEAM = [new THREE.ConeGeometry(2.2, 7.5, 16, 1, true).translate(0, -3.75, 0).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xfff1a8, transparent: true, opacity: .18, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false })];
  const beam = new THREE.Mesh(BEAM[0], BEAM[1]);
  beam.position.set(0, .9, .3); beam.visible = false; v.g.add(beam); v.beam = beam;
  const zz = new THREE.Sprite(new THREE.SpriteMaterial({ map: ZZ_TEX || (ZZ_TEX = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d'); x.font = '900 34px Nunito, sans-serif'; x.fillStyle = '#fff'; x.strokeStyle = '#7d8cff'; x.lineWidth = 6; x.strokeText('z z', 6, 44); x.fillText('z z', 6, 44); return new THREE.CanvasTexture(c); })()), transparent: true, depthWrite: false, fog: false }));
  zz.scale.set(1, 1, 1); zz.position.y = 2; zz.visible = false; v.g.add(zz); v.zzz = zz;
  loadPet(p.pet).then(root => { const m = root.clone(true); v.body.clear(); v.body.add(m); v.arms = [];
    if (S && S.mode === 'coop') loadScarf().then(sc => { if (v.body.children[0] === m) m.add(scarfMesh(sc, p.pet, p.color || SIM.SLOT_COLORS[(p.slot - 1) % 4])); }).catch(e => console.warn('scarf', e.message)); m.traverse(o => { if (/Arm_[LR]/.test(o.name)) { o.userData.q0 = o.quaternion.clone(); o.userData.side = /_L/.test(o.name) ? 1 : -1; v.arms.push(o); } }); }).catch(e => console.warn('pet', e.message));
  PV.set(p.id, v); return v;
}
const id_is_me = p => p.id === PID;
function syncPlayers(s, dt) { FB.squash = Math.max(0, FB.squash - dt * 1.4);
  for (const [id, v] of PV) if (!s.players[id]) { scene.remove(v.g); PV.delete(id); }
  for (const p of Object.values(s.players)) { const v = playerView(p); v.g.position.set(p.x, 0, p.z); v.g.rotation.y = p.face;
    const sp = Math.hypot(p.vx, p.vz), asleep = p.sleep > 0 || p.rest > 0; v.walk += dt * sp * 2.4;
    v.body.position.y = sp > .3 ? Math.abs(Math.sin(v.walk)) * .08 : 0; v.body.rotation.z = asleep ? 1.35 : sp > .3 ? Math.sin(v.walk) * .06 : 0; v.body.rotation.x = Math.sin(p.swing * Math.PI) * .3;
    v.body.position.x = asleep ? .5 : 0; v.zzT = Math.max(0, (v.zzT || 0) - dt); v.zzz.visible = asleep && v.zzT <= 0; if (id_is_me(p)) { const q = FB.squash; v.body.scale.set(1 + q * .35, 1 - q * .3, 1 + q * .35); } if (asleep) v.zzz.position.y = 1.6 + Math.sin(performance.now() * .003) * .15;
    for (const a of v.arms) { const sw = sp > .3 ? Math.sin(v.walk) * .6 * a.userData.side : 0, hit = p.swing > 0 && a.userData.side < 0 ? -Math.sin(p.swing * Math.PI) * 1.8 : 0; a.quaternion.copy(a.userData.q0).multiply(_q2.setFromEuler(_e.set(sw + hit, 0, 0))); }
    if ((p.has.basket || p.has.basket2) && !v.basket) { v.basket = new THREE.Mesh(GEO.basket(), matVC); v.basket.userData.key = 'basket'; v.basket.position.set(0, .55, -.42); v.basket.scale.setScalar(.8); v.g.add(v.basket); }
    v.beam.visible = p.flash.on; if (p.flash.on) BEAM[1].opacity = .14 + Math.sin(performance.now() * .02) * .02; }
  updSpot(dt);
}
// v0.8 (GDD §5): енот «замечает спрятанные запасы» — мерцающие искорки над кустами с ягодами и пнями с лоскутками рядом (1 draw call, только у енота)
const SPOT_N = 24, spotGeo = new THREE.BufferGeometry(); spotGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPOT_N * 3), 3));
const spotPts = new THREE.Points(spotGeo, new THREE.PointsMaterial({ map: radialTex([[0, 'rgba(255,255,220,1)'], [.35, 'rgba(255,230,120,.8)'], [1, 'rgba(255,210,80,0)']]), size: .55, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
spotPts.frustumCulled = false; spotPts.visible = false; scene.add(spotPts); let spotT = 0;
function updSpot(dt) { const p = S && S.players[PID]; if (!p || !PETS[p.pet].spot || mode === 'menu') { spotPts.visible = false; return; }
  if ((spotT -= dt) <= 0) { spotT = .5; const a = spotGeo.attributes.position.array; let n = 0;
    for (const q of S.nodes) { if (n >= SPOT_N) break; if (!((q.k === 'bush' && q.berry) || (q.k === 'stump' && q.loot))) continue; const d = Math.hypot(q.x - p.x, q.z - p.z); if (d > PETS[p.pet].spot || d < 1.2) continue;   /* §11.4: радиус 6 м */ a[n * 3] = q.x; a[n * 3 + 1] = q.k === 'bush' ? .85 * (q.s || 1) : .95; a[n * 3 + 2] = q.z; n++; }
    spotGeo.setDrawRange(0, n); spotGeo.attributes.position.needsUpdate = true; spotPts.visible = n > 0; }
  spotPts.material.opacity = .55 + .35 * Math.sin(performance.now() * .004); }
// ---------- враги (вид) ----------
const EG = {}; for (const k of ['mist', 'crow', 'moose', 'moth']) EG[k] = [GEO[k](), GEO[k + 'Eyes']()];
const matMoth = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false, transparent: true, opacity: .92 });
const EV = new Map();
// существа художника: граф сцены + AnimationMixer. v0.8: все меши существа (под всеми узлами-костями, и обычные, и светящиеся)
// склеены в ОДИН SkinnedMesh: каждая вершина жёстко привязана к своему узлу (вес 1), светящиеся части — атрибут aGlow
// (неосвещаемый цвет и слабее туман). Было по 2 draw call на узел (лось 11, ворон 6, клубочек 3, мотылёк 4) — стало 1 на врага.
const CR = {};
const matCreature = new THREE.MeshLambertMaterial({ vertexColors: true });
matCreature.onBeforeCompile = sh => {
  sh.vertexShader = 'attribute float aGlow;\nvarying float vGlow;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGlow = aGlow;');
  sh.fragmentShader = 'varying float vGlow;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * vGlow; diffuseColor.rgb *= 1.0 - vGlow;')
    .replace('#include <fog_fragment>', `#ifdef USE_FOG
  #ifdef FOG_EXP2
  float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
  float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor * ( 1.0 - .7 * vGlow ) );
#endif`); };
matCreature.customProgramCacheKey = () => 'creature-glow';
function mergeSkin(parts) {
  let n = 0; for (const q of parts) n += q.g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), gl = new Float32Array(n); let o = 0;
  for (const { g, bi, glow } of parts) { const c = g.attributes.position.count; pos.set(g.attributes.position.array.subarray(0, c * 3), o * 3); nor.set(g.attributes.normal.array.subarray(0, c * 3), o * 3); col.set(g.attributes.color.array.subarray(0, c * 3), o * 3);
    for (let i = 0; i < c; i++) { si[(o + i) * 4] = bi; sw[(o + i) * 4] = 1; gl[o + i] = glow; } o += c; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4)); g.setAttribute('aGlow', new THREE.BufferAttribute(gl, 1)); g.computeBoundingSphere(); return g;
}
function prepCreature(gltf, a) {
  const root = gltf.scene; root.position.set(0, 0, 0); root.quaternion.identity(); root.scale.set(1, 1, 1); root.updateMatrixWorld(true); const hosts = new Map();
  root.traverse(o => { if (o.isMesh) { const h = o.parent; if (!hosts.has(h)) hosts.set(h, []); hosts.get(h).push(o); } });
  const bones = [], parts = [];
  for (const [h, ms] of hosts) { const tmp = new THREE.Group(); const inv = new THREE.Matrix4().copy(h.matrixWorld).invert();
    for (const o of ms) { const c = new THREE.Mesh(o.geometry, o.material); c.name = o.name; c.matrixAutoUpdate = false; c.matrix.multiplyMatrices(inv, o.matrixWorld); tmp.add(c); h.remove(o); }
    tmp.updateMatrixWorld(true); const { lit, glow } = bakeParts(tmp, a); const bi = bones.length; bones.push(h);
    if (lit) parts.push({ g: lit.applyMatrix4(h.matrixWorld), bi, glow: 0 }); if (glow) parts.push({ g: glow.applyMatrix4(h.matrixWorld), bi, glow: 1 }); }
  const mesh = new THREE.SkinnedMesh(mergeSkin(parts), matCreature); mesh.frustumCulled = false; root.add(mesh); root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  root.scale.setScalar(a.scale || 1); root.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(root); root.position.y = -box.min.y;
  return { root, clips: gltf.animations };
}
// клон существа: Object3D.clone не перепривязывает скелет — строим новый Skeleton из склонированных узлов (обратные матрицы общие)
function cloneCreature(src) { const m = src.clone(true), a = [], b = []; src.traverse(o => a.push(o)); m.traverse(o => b.push(o)); const map = new Map(a.map((o, i) => [o, b[i]]));
  m.traverse(o => { if (o.isSkinnedMesh) o.bind(new THREE.Skeleton(o.skeleton.bones.map(x => map.get(x)), o.skeleton.boneInverses), o.bindMatrix); }); return m; }
// v0.8: вид врага убирается с освобождением текстуры костей и кэша анимаций (раньше копились за долгий забег)
function dropEnemyView(v) { scene.remove(v.g); if (v.mixer) { v.mixer.stopAllAction(); v.mixer.uncacheRoot(v.mixer.getRoot()); } v.g.traverse(o => { if (o.isSkinnedMesh) o.skeleton.dispose(); }); }
function bakeParts(group, a) { const r = bakeObject(group, { glowMin: a.glowMin, scale: 1, noGround: true }); return { lit: r.geo, glow: r.glow }; }
const CLIP = { mist: e => e.st === 'go' || e.st === 'flee' || e.leave ? 'walk' : 'idle', crow: e => e.st === 'peck' ? 'peck' : e.y > .25 ? 'fly' : 'idle', moose: e => e.st === 'watch' || e.st === 'blow' ? 'idle' : 'walk', moth: e => e.st === 'land' ? 'idle' : 'fly' };
function enemyView(e) {
  let v = EV.get(e.id); if (v) return v; v = { g: new THREE.Group(), body: new THREE.Group(), t: Math.random() * 6 };
  const cr = CR[e.k];
  if (cr) { const m = cloneCreature(cr.root); v.body.add(m); v.glb = true; v.mixer = new THREE.AnimationMixer(m); v.acts = {}; for (const c of cr.clips) v.acts[c.name] = v.mixer.clipAction(c); v.clip = ''; }
  else { const m = new THREE.Mesh(EG[e.k][0], e.k === 'moth' ? matMoth : matVC), eyes = new THREE.Mesh(EG[e.k][1], matGlow); eyes.visible = !!EG[e.k][1].attributes.position; v.body.add(m, eyes); } v.g.add(v.body); v.g.add(v.sh = blob(e.k === 'moose' ? 1.5 : e.k === 'mist' ? 1.2 : e.k === 'moth' ? .4 : .8));
  scene.add(v.g); EV.set(e.id, v); return v;
}
function syncEnemies(s, dt) {
  const alive = new Set(s.enemies.map(e => e.id)); for (const [id, v] of EV) if (!alive.has(id)) { dropEnemyView(v); EV.delete(id); }
  for (const e of s.enemies) { const v = enemyView(e); v.t += dt; v.g.position.set(e.x, 0, e.z); v.g.rotation.y = e.ry; const sc = e.dead ? Math.max(.01, 2 - e.dead) : 1; v.g.scale.setScalar(sc);
    if (v.glb) { const want = CLIP[e.k](e), act = v.acts[want] || v.acts.idle; if (want !== v.clip && act) { const prev = v.acts[v.clip]; act.reset().play(); if (prev) act.crossFadeFrom(prev, .25, false); v.clip = want; } v.mixer.update(dt);
      if (e.k === 'crow' || e.k === 'moth') { v.body.position.y = e.y; v.sh.visible = e.k === 'crow' && e.y < 3; } if (e.k === 'mist') v.body.position.y = e.st === 'blow' && S.fire.lv === 3 ? .14 : 0;   /* v0.8 (QA2-09): новая модель художника не уходит в землю; у костра ур. 3 — на высоту постамента */
      if (e.k === 'mist' && e.st === 'blow') v.body.scale.set(1 + Math.sin(v.t * 12) * .08, 1, 1); else v.body.scale.set(1, 1, 1); continue; }
    if (e.k === 'mist') { v.body.position.y = Math.abs(Math.sin(v.t * 6)) * .15; v.body.rotation.x = v.t * 3; if (e.st === 'blow') v.body.scale.set(1 + Math.sin(v.t * 12) * .08, 1, 1); }
    else if (e.k === 'crow') { v.body.position.y = e.y; v.sh.visible = e.y < 3; v.body.rotation.z = e.st === 'peck' ? 0 : Math.sin(v.t * 14) * .25; v.body.rotation.x = e.st === 'peck' ? Math.sin(v.t * 10) * .3 : 0; }
    else if (e.k === 'moth') { v.body.position.y = e.y; v.body.scale.x = .35 + Math.abs(Math.sin(v.t * (e.st === 'land' ? 9 : 22))) * .75; v.body.rotation.x = e.st === 'land' ? .5 : .15; v.sh.visible = false; }
    else if (e.k === 'moose') { v.body.position.y = Math.abs(Math.sin(v.t * 3)) * .05; v.body.rotation.x = e.st === 'flee' ? -.15 : e.st === 'blow' ? .12 : 0; } }
}

// ---------- игра: состояние и связь с симуляцией ----------
let S = null;                 // состояние мира (из sim.js)
let mode = 'menu';            // menu (вне игры: загрузка, ожидание игроков, нет сервера) | play | pause | over
let pet = Q.get('pet') || 'raccoon'; if (!PETS[pet]) pet = 'raccoon';   // GDD: питомец только из профиля Тапышей (в прототипе — ?pet= или профиль-заглушка 99n_v1_pet); выбора в меню нет
const cmdQ = [];              // очередь команд → step()
const send = c => COOP && COOP.active() ? COOP.send(c) : cmdQ.push({ pid: PID, ...c });
const ico = (el, k) => { if (el) el.innerHTML = IC[k]; };
function initWorld(state) { S = state; OCC.set.clear(); for (const k in OCC.ghosts) { OCC.ghosts[k].count = 0; OCC.ghosts[k].visible = false; } S.timeScale = 1; for (const im of Object.values(NV.ims)) { scene.remove(im); im.dispose(); } NV.map.clear(); NV.ims = {}; buildNodeViews(S); syncBuilds(S); for (const [id, v] of PV) { scene.remove(v.g); } PV.clear(); for (const [, v] of EV) dropEnemyView(v); EV.clear(); audioSig = ''; }

// ---------- звук: разблокировка из первого жеста, mute, настроение/погода из состояния ----------
const sfx = new GameSfx({ masterVolume: .3, quality: QUALITY }); sfx.muted = localStorage.getItem(MUTE_KEY) === '1';
const unlockAudio = () => { if (!sfx.ready || sfx._ctx.state !== 'running') sfx.init().then(ok => { if (ok) syncAudio(true); }).catch(() => {}); };
addEventListener('pointerdown', unlockAudio, true); addEventListener('keydown', unlockAudio, true);
function setMute(m) { sfx.setMuted(m); try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch (e) {} document.querySelectorAll('.mute').forEach(b => { ico(b, m ? 'mute' : 'snd'); b.setAttribute('aria-label', m ? 'Включить звук' : 'Выключить звук'); }); }
let audioSig = '';
function syncAudio(force) {
  const inGame = S && mode !== 'menu', night = !!(inGame && S.phase === 'night'), wx = inGame ? S.wx : {};
  const mood = !inGame ? 'menu' : night ? (wx.special || wx.fog > .5 ? 'fog' : 'night') : 'day';
  const sig = [mood, night, wx.rain, wx.wind, wx.fog, inGame ? S.fire.lv : 1, inGame ? S.fire.fuel > 0 : 1].join();
  if (sig === audioSig && !force) return; audioSig = sig;
  if (sfx.night !== night) sfx.setNight(night); sfx.setWeather({ rain: !!wx.rain, wind: !!wx.wind, fog: fogName(wx.fog || 0), moths: !!wx.moths }); sfx.setFireLevel(inGame ? S.fire.lv : 1); sfx.setLit(inGame ? S.fire.fuel > 0 : true);
}

// ---------- события для хоста (Тапыши): window.parent.postMessage + CustomEvent('99nights') на window. Описание — EMBED.md ----------
const HOST_ORIGIN = Q.get('host_origin') || '*';   // хост может передать свой origin — тогда postMessage уйдёт только ему
const hostLog = [];
function hostEvent(type, data = {}) {
  const msg = { source: '99nights', v: 1, type, version: VERSION, ...data, ts: Date.now() }; hostLog.push(msg);
  try { if (window.parent && window.parent !== window) window.parent.postMessage(msg, HOST_ORIGIN); } catch (_) {}
  try { window.dispatchEvent(new CustomEvent('99nights', { detail: msg })); } catch (_) {}
}
// ---------- сессия: одна игра = один заход, ночи 1–12 подряд (после 6-й ночи — тот же лагерь); сохранений нет ----------
let sess = null, qaRun = false;
const sessInfo = () => ({ session: sess.id, players: sess.players, mode: sess.mode });
function sessionStart(mode, players, extra = {}) {
  sess = { id: Math.random().toString(36).slice(2, 10), t0: performance.now(), players, mode, over: false };
  hostEvent('game_start', { ...sessInfo(), pet, seed: S.seed, night: S.night, ...(qaRun ? { qa: true } : {}), ...extra });
}
// конец игры: win — пережиты все 12 ночей; reason: fire_out | all_nights | connection_lost | restart | closed
function sessionEnd(win, reason, extra = {}) {
  if (!sess || sess.over) return; sess.over = true; const r = (S && S.result) || {}, night = r.night || (S ? S.night : 0);
  const data = { ...sessInfo(), win, reason, night, nights_survived: win ? night : Math.max(0, night - 1), duration_s: Math.round((performance.now() - sess.t0) / 1000), coins: (r.coins != null ? r.coins : S && S.coins) || 0, ...extra };
  if (sess.qa) data.qa = true; if (win) hostEvent('win', data); hostEvent('game_over', data);
}
addEventListener('pagehide', () => { if (sess && !sess.over && mode !== 'menu') sessionEnd(false, 'closed'); });
// v0.9.1: тестовый крючок для стенда — __g.sessionEnd({ night, win, reason, coins }). Работает только с ?debug=1, иначе ничего не делает.
// Завершает текущую игру как настоящую: экран итога + события win/game_over (в данных qa: true, чтобы хост мог отличить от игры).
const END_REASONS = ['fire_out', 'all_nights', 'connection_lost', 'restart', 'closed'];
function qaSessionEnd(o = {}) {
  if (!DEBUG) { console.warn('99nights: __g.sessionEnd работает только с ?debug=1'); return false; }
  if (!S || !sess || sess.over || mode === 'menu') return false;
  // v0.9.2 (QA9-02): победа — всегда «все 12 ночей»: переданный night при win не учитывается, иначе экран и события расходятся
  const win = !!o.win, night = win ? CFG.MVP_NIGHTS : Math.max(1, Math.min(CFG.MVP_NIGHTS, Math.floor(+o.night) || S.night));
  const reason = win ? 'all_nights' : END_REASONS.includes(o.reason) && o.reason !== 'all_nights' ? o.reason : 'fire_out';
  const coins = o.coins != null ? Math.max(0, Math.floor(+o.coins) || 0) : S.coins;
  if (COOP && COOP.active()) COOP.leave();
  S.night = night; S.result = { win, night, stage: night > 6 ? 2 : 1, coins, mvpEnd: win }; sess.qa = true;
  if (win) stageWin(); else if (reason === 'connection_lost') { sessionEnd(false, reason); showNet('lost'); } else gameOver(reason);   // restart/closed — нейтральный экран «Игра прервана» (см. gameOver)
  return true;
}
function startSolo(extra) {
  const seed = +Q.get('seed') || (1 + Math.floor(Math.random() * 99990)); let tutDone = false; try { tutDone = !!localStorage.getItem(TUT_KEY); } catch (_) {}
  const s = SIM.createState({ seed, timeScale: 1, mode: 'solo', nPlayers: 1 }); SIM.addPlayer(s, PID, pet); SIM.beginStage(s, 1, { firstEver: !tutDone });   // первый раз — костёр разжигаешь сам
  qaRun = false; TUT.stop(false); clearToasts(); initWorld(s); startPlay();
  if (!tutDone) TUT.start(S.fire.fuel > 0);
  sessionStart('solo', 1, extra);
}
// QA: сразу в ночь N (1–12) со стартовым набором этой части игры (ночи 1–6 / 7–12)
function startQaNight(n) {
  const stage = SIM.stageOf(n), seed = +Q.get('seed') || 7; const s = SIM.createState({ seed, timeScale: 1, mode: 'solo', nPlayers: 1 }); SIM.addPlayer(s, PID, pet); SIM.beginStage(s, stage, {});
  s.night = n; s.t = SIM.dayLen(s) - 2; qaRun = true; TUT.stop(false); initWorld(s); startPlay();
  sessionStart('solo', 1);
}
const me = () => S.players[PID];

// ---------- HUD ----------
ico($('icHp'), 'bolt'); ico($('icHu'), 'food'); ico($('icFu'), 'fire'); ico($('pause'), 'pause');
ico($('bCraft').querySelector('.ico'), 'bench'); ico($('bTorch').querySelector('.ico'), 'flash'); ico($('bEat').querySelector('.ico'), 'berry'); ico($('bAct').querySelector('.ico'), 'hand');
const INV = [['stick', 'Ветки'], ['stone', 'Камешки'], ['berry', 'Ягоды'], ['cloth', 'Лоскутки']];
$('inv').innerHTML = INV.map(([k, n]) => `<div class="chip card" id="iv_${k}" title="${n}">${IC[k]}<b>0</b></div>`).join('') + `<div class="chip card bag" id="iv_bag">${IC.bag}<b>0/8</b></div>`;
function invSlot() { const el = $('inv'); if (!el) return; document.body.style.setProperty('--invB', (el.getBoundingClientRect().bottom + 8) + 'px'); }
invSlot();
const lastInv = {};
function bump(k) { const el = $('iv_' + k); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
const fmt = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
let lastPhaseIco = '';
// v0.9 (перф): HUD пишет в DOM только изменения — каждая запись текста/ширины/иконки перерисовывает слой HUD поверх WebGL
const setT = (el, v) => { v = String(v); if (el._t !== v) { el._t = v; el.textContent = v; } };
const setW = (el, pct) => { const v = Math.round(Math.max(0, Math.min(100, pct)) * 2) / 2; if (el._w !== v) { el._w = v; el.style.width = v + '%'; } };
const icoC = (el, k) => { if (el && el._ico !== k) { el._ico = k; el.innerHTML = IC[k]; } };
function updHUD() {
  const p = me(), night = S.phase === 'night', len = night ? SIM.nightLen(S) : SIM.dayLen(S);
  setT($('nTxt'), S.night); setT($('nOf'), '/' + CFG.MVP_NIGHTS);   // v0.10.5: значок «🌙 3/12» вместо слова «Ночь»
  const wx = S.wx, wsig = [wx.rain, wx.fog, wx.wind, wx.moths, wx.special].join(); if (wsig !== updHUD.wsig) { updHUD.wsig = wsig; const ks = [wx.rain && 'rain', wx.fog > 0 && 'fog', wx.wind && 'wind', wx.moths && 'moth'].filter(Boolean); $('wx').innerHTML = ks.map(k => IC[k]).join('') ; $('wx').classList.toggle('hide', !ks.length); $('top').classList.toggle('special', !!wx.special); }
  const pi = night ? 'moon' : 'sun'; if (pi !== lastPhaseIco) { ico($('nIco'), pi); lastPhaseIco = pi; document.body.classList.toggle('isnight', night); }

  setW($('tbar').firstChild, (100 * S.t / len));
  setW($('hpb').firstChild, p.str); setW($('hub').firstChild, p.hunger); setW($('fub').firstChild, (100 * S.fire.fuel / SIM.fireMax(S)));
  $('stHp').classList.toggle('calm', p.str >= 92); $('stHu').classList.toggle('calm', p.hunger >= 65);   // v0.10.5: сытый и бодрый — полоски не нужны

  for (const [k] of INV) { const v = p.inv[k] || 0; if (lastInv[k] !== v) { if (lastInv[k] !== undefined && v > lastInv[k]) bump(k); lastInv[k] = v; $('iv_' + k).querySelector('b').textContent = v; $('iv_' + k).classList.toggle('zero', !v); } }   // v0.10.5: пустые камешки / ягоды / лоскутки не показываются, рюкзак — только когда полон (красный)
  // v0.10: «Костёр не горит — подойди и нажми «Разжечь»» теперь в строке цели (один слой текста вместо трёх)
  const used = SIM.bagSlots(p.inv), cap = SIM.bagCap(p); setT($('iv_bag').querySelector('b'), used + '/' + cap); $('iv_bag').classList.toggle('full', used >= cap);
  const food = (p.inv.berry || 0) + (p.inv.pie || 0) + (SIM.nearFood(p) && !(p.inv.berry > 0) ? S.chest.berry || 0 : 0); setT($('bEat').querySelector('.n'), food);   /* §11.5: у костра — и ягоды из сундука */ $('bEat').classList.toggle('off', !food);   /* v0.10.5: «Съесть» появляется, только когда голодно (updCues) */ icoC($('bEat').querySelector('.ico'), SIM.eatPick(S, p) === 'pie' ? 'pie' : 'berry');   /* QA5-04: значок — то, что реально съестся */
  const bt = $('bTorch'); bt.classList.toggle('hide', !p.has.flash); setT(bt.querySelector('.n'), Math.round(p.flash.charge) + '%'); bt.classList.toggle('down', p.flash.on);
  const sl = p.sleep > 0; $('sleepCard').classList.toggle('hide', !sl);   // v0.10.5: только значок сна и «Нет сил…»
  updStars();

}
// ---------- единый диспетчер текста (v0.10.5, решение ГД: «простой интерфейс, понятно без чтения») ----------
// ОДИН слот текста — строка цели (#tut). Всё, что раньше шло в #hint, тосты, строку цели, баннеры и float text, сведено сюда:
//   • «состояния» (считаются 5 раз в секунду по миру): 1 «Костёр гаснет!» → 2 «Враг рядом!» → 3 «Помоги другу!» → 3,5 обучение показом → 4 «Ветки в костёр» → 5 «Улучши костёр» → 6 цель дня.
//     Текст состояния виден 4 с, потом не чаще раза в 20 с; иконка / пульс / стрелка живут, пока состояние держится (вместо слов).
//   • «события» (MSG.say): короткие 2–3 с, ждут в очереди (до 3), старшие перебивают младших; одна и та же надпись — не чаще раза в 20 с.
//   • баннер утра (#toast) — один, 2 с; строка цели в это время пустая. Всё остальное — иконки: числа без слов, пульс кнопки, бейдж «!».
// Число меньше — приоритет выше. Событие и состояние одного приоритета — побеждает событие.

function worldProj(x, y, z) { _v.set(x, y, z).project(camera); const behind = _v.z > 1; if (behind) { _v.x = -_v.x; _v.y = -_v.y; } return { x: (_v.x * .5 + .5) * innerWidth, y: (-_v.y * .5 + .5) * innerHeight, z: _v.z, behind }; }
function worldOnScr(x, y, z) { const p = worldProj(x, y, z); return !p.behind && p.x > 46 && p.x < innerWidth - 46 && p.y > 80 && p.y < innerHeight - 130; }
function hudBoxes(skip) { const ids = ['top', 'inv', 'pause', 'muteH', 'jbase', 'bAct', 'bEat', 'bCraft', 'bTorch', 'tut', 'toast', 'sleepCard']; const out = [];
  for (const id of ids) { const e = $(id); if (!e || e === skip) continue; const cs = getComputedStyle(e); if (cs.display === 'none' || +cs.opacity < .05 || e.classList.contains('hide')) continue;
    if (id === 'tut' && e.classList.contains('off')) continue; if (id === 'toast' && !e.classList.contains('on')) continue; if (id === 'sleepCard' && e.classList.contains('hide')) continue;
    const r = e.getBoundingClientRect(); if (r.width && r.height) out.push({ l: r.left - 8, t: r.top - 8, r: r.right + 8, b: r.bottom + 8 }); } return out; }
function startCam() {   // v0.10.10: только первый старт сессии. Питомец между камерой и костром; взгляд у костра (чуть к дереву); дерево дальше, за костром наискосок
  const p = me(); if (!p || !S) return;
  const inCone = n => n.x <= -2.8 && n.x >= -4.2 && n.z <= -4.2 && n.z >= -6.6;
  let tree = S.nodes.find(n => n.alive && n.k === 'tree' && n.start) || null, bd = 1e9;
  if (!tree) for (const n of S.nodes) if (n.alive && n.k === 'tree' && inCone(n)) { const d = Math.hypot(n.x - p.x, n.z - p.z); if (d < bd) { bd = d; tree = n; } }
  if (!tree) { bd = 1e9; for (const n of S.nodes) if (n.alive && n.k === 'tree') { const d = Math.hypot(n.x - p.x, n.z - p.z); if (d < bd) { bd = d; tree = n; } } }
  const yawBack = Math.atan2(p.x, p.z);   // камера за питомцем, взгляд через него на костёр
  const yawTree = tree ? Math.atan2(p.x - tree.x, p.z - tree.z) : yawBack;
  let dy = yawTree - yawBack; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  cam.yaw = yawBack + dy * .2;   // чуть к дереву за костром, костёр ближе к центру
  const LOOK_T = .12, LOOK_Y = .8;
  cam.mid.set(tree ? tree.x * LOOK_T : 0, LOOK_Y, tree ? tree.z * LOOK_T : 0);
  cam.dist = CAM_START; cam.eff = CAM_START;
  cam.intro = true; cam.introT = 0; cam.introDur = CAM_INTRO; cam.introK0 = 0; cam.introK = 0; cam.introMove = false; cam.holdLook = true; cam.relLook = false; cam.relT = 0;
  const cp = Math.cos(cam.pitch), d = cam.dist;
  camera.position.set(p.x + Math.sin(cam.yaw) * cp * d, 1.1 + Math.sin(cam.pitch) * d, p.z + Math.cos(cam.yaw) * cp * d);
  cam.look.copy(cam.mid); camera.lookAt(cam.look); }
function playCam() {   // v0.10.9 QA17-01: смена этапа / ресинк — дистанция 7 (или как была, без intro), взгляд за питомцем, угол сохраняется
  const p = me(); if (!p) return;
  if (cam.intro) { cam.dist = CAM_PLAY; cam.eff = CAM_PLAY; }
  cam.intro = false; cam.holdLook = false; cam.relLook = false; cam.relT = 0; cam.introMove = false; cam.introK = 1;
  cam.dist = Math.max(5, Math.min(12, cam.dist || CAM_PLAY)); cam.eff = cam.dist;
  const cp = Math.cos(cam.pitch), d = cam.dist;
  camera.position.set(p.x + Math.sin(cam.yaw) * cp * d, 1.1 + Math.sin(cam.pitch) * d, p.z + Math.cos(cam.yaw) * cp * d);
  cam.look.set(p.x, 1.05, p.z); cam.lead.set(0, 0, 0); camera.lookAt(cam.look); }
function faceTut(snap) { if (!TUT.on || !S) return; const at = TUT_STEPS[Math.min(TUT.i, TUT_STEPS.length - 1)].at(); if (!at || at.btn || at.x == null) return;
  if (snap) { startCam(); return; }
  const p = me(), dx = at.x - p.x, dz = at.z - p.z; if (Math.hypot(dx, dz) < .4) return; cam.yaw = Math.atan2(-dx, -dz); }
function edgeArrowPos(dx, dy) {   // v0.10.8 QA15-01: стрелка у края, обходит HUD (#tut, джойстик, кнопки)
  const w = innerWidth, h = innerHeight, boxes = hudBoxes(), half = 22, pad = 28, L = pad + half, T = pad + half, R = w - pad - half, B = h - pad - half, step = 8;
  const hits = (x, y) => { const a = { l: x - half, t: y - half, r: x + half, b: y + half }; for (const b of boxes) if (a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t) return true; return false; };
  const pts = []; for (let x = L; x <= R; x += step) { pts.push([x, T]); pts.push([x, B]); } for (let y = T; y <= B; y += step) { pts.push([L, y]); pts.push([R, y]); }
  const ang = Math.atan2(dy, dx); let best = null, bestD = 1e9;
  for (const [x, y] of pts) { if (hits(x, y)) continue; const a = Math.atan2(y - h / 2, x - w / 2), d = Math.abs(Math.atan2(Math.sin(a - ang), Math.cos(a - ang))); if (d < bestD) { bestD = d; best = [x, y]; } }
  if (!best) best = [w / 2, Math.max(T + 40, Math.min(B - 40, h * .42))];
  return { px: best[0], py: best[1], ang: Math.atan2(dy, dx) * 180 / Math.PI + 90 }; }
function placeEdgeArrow(el, dx, dy, onScr) { if (onScr) { el.classList.add('hide'); return; } const p = edgeArrowPos(dx, dy); el.classList.remove('hide'); el.style.transform = `translate(${p.px.toFixed(1)}px,${p.py.toFixed(1)}px) translate(-50%,-50%) rotate(${p.ang.toFixed(1)}deg)`; }
function updTutArrow() { const el = $('tArrow'); if (!el) return; if (!TUT.on || mode !== 'play' || !S || S.result) { el.classList.add('hide'); return; }
  const at = TUT_STEPS[Math.min(TUT.i, TUT_STEPS.length - 1)].at(); if (!at || at.btn || at.x == null) { el.classList.add('hide'); return; }
  const y = at.y == null ? (at.x === 0 && at.z === 0 ? 3.4 : 2.5) : at.y; _v.set(at.x, y, at.z).project(camera);
  const w = innerWidth, h = innerHeight, cx = w / 2, cy = h / 2; let nx = _v.x, ny = _v.y; if (_v.z > 1) { nx = -nx; ny = -ny; } const dx = nx * cx, dy = -ny * cy;
  placeEdgeArrow(el, dx, dy, _v.z <= 1 && Math.abs(dx) < cx - 46 && Math.abs(dy) < cy - 130); }

const MSG = { clock: 0, t: 0, log: [], cur: null, q: [], seen: {}, st: {}, stc: null, banner: null, bnQ: [], lineKey: '', lblKey: '', lineTimer: 0, shown: '', anch: null,
  say(text, o = {}) { const { key = text, prio = 4, dur = 2.4, warn = false, ok = null, rate = 20, cut = false, keep = false } = o, t = this.clock;
    if (rate && this.seen[key] != null && t - this.seen[key] < rate) return false;
    const { hold = false } = o, m = { text, key, prio, dur, warn, ok, at: t, cut, keep, hold };
    if (cut) { this.banner = null; this.bnQ.length = 0; this.show(m); return true; }   // любую надпись перебивает только «Связь пропала…»
    const last = this.q.length ? this.q[this.q.length - 1] : (this.cur && this.cur.until > t ? this.cur : null);
    if (last && last.key === m.key) return 'merged';
    if (this.cur && this.cur.until > t) {
      if (this.q.length >= 3) { const i = this.q.findIndex(x => !x.keep && !x.hold); if (i >= 0) this.q.splice(i, 1);
        else { const j = this.q.findIndex(x => x.keep && !x.hold); if (j >= 0 && (m.hold || m.keep)) this.q.splice(j, 1); else if (!m.hold && !m.keep) return 'dropped'; } }
      this.q.push(m); return 'queued'; }
    this.show(m); return true; },
  show(m) { this.cur = { ...m, until: this.clock + m.dur }; this.seen[m.key] = this.clock; },
  banner_(html, dur = 2) { const b = { html, text: html.replace(/<[^>]+>/g, ''), dur, until: 0 };
    if (this.banner && this.banner.until > this.clock) { this.bnQ.push(b); return; }   // v0.10.6: очередь баннеров утра (ночь, затем «Этап пройден»)
    b.until = this.clock + dur; this.banner = b; this.seen['banner'] = this.clock; this.log.push(b.text); if (this.log.length > 60) this.log.shift(); },
  reset() { this.cur = null; this.q.length = 0; this.banner = null; this.bnQ.length = 0; this.seen = {}; this.st = {}; this.stc = null; this.t = 0; },
  pump() { const t = this.clock; if (this.cur && this.cur.until <= t) this.cur = null;
    for (let i = this.q.length - 1; i >= 0; i--) { if (this.q[i].hold) { if (this.q[i].ok && !this.q[i].ok()) this.q.splice(i, 1); continue; }   // v0.10.8: ошибка чата ждёт без предела
      const wait = this.q[i].keep ? 10 : 5; if (t - this.q[i].at > wait || (this.q[i].ok && !this.q[i].ok())) this.q.splice(i, 1); }   // имя крафта — до 10 с, пинг — 5 с
    if (!this.cur && this.q.length) { let k = 0; for (let i = 1; i < this.q.length; i++) if (this.q[i].prio < this.q[k].prio) k = i; this.show(this.q.splice(k, 1)[0]); } },
  render(st) { const now = this.clock, tut = $('tut'), tb = $('tutT'), lbl = $('tutLbl'), tst = $('toast');
    if (this.banner && this.banner.until <= now) { this.banner = null; if (this.bnQ.length) { const n = this.bnQ.shift(); n.until = now + n.dur; this.banner = n; this.seen['banner'] = now; this.log.push(n.text); if (this.log.length > 60) this.log.shift(); } }
    const bn = this.banner && this.banner.until > now ? this.banner : null; if (!bn) this.banner = null;
    let w = null; if (!bn) { const c = this.cur; w = c && (!st || c.prio <= st.prio) ? c : st; }
    if (bn) { if (tst._h !== bn.html) { tst._h = bn.html; tst.innerHTML = bn.html; } tst.classList.add('on'); } else tst.classList.remove('on');
    const a0 = w && w.anchor || null, worldOff = a0 && !a0.btn && !worldOnScr(a0.x, a0.y == null ? (a0.x === 0 && a0.z === 0 ? 3.4 : 2.5) : a0.y, a0.z);
    const anch = a0 && !worldOff ? a0 : null, line = w && !anch ? w : null;
    const key = line ? (line.html || line.text) + (line.warn ? '!' : '') : '';
    if (key !== this.lineKey) { const was = !!this.lineKey; this.lineKey = key; if (line) { this.log.push(line.text); if (this.log.length > 60) this.log.shift(); }
      clearTimeout(this.lineTimer);
      const put = () => { if (line) { if (line.html) tb.innerHTML = line.html; else tb.textContent = line.text; tut.classList.toggle('warn', !!line.warn); tut.classList.remove('off'); } else tut.classList.add('off'); tut.classList.remove('fade'); };
      if (line && was) { tut.classList.add('fade'); this.lineTimer = setTimeout(put, 180); } else put(); }
    const lk = anch ? w.text : '';
    if (lk !== this.lblKey) { this.lblKey = lk; if (lk) { lbl.textContent = lk; lbl.classList.remove('off'); this.log.push(lk); if (this.log.length > 60) this.log.shift(); } else lbl.classList.add('off'); }
    this.anch = anch; this.shown = bn ? bn.text : anch ? w.text : line ? line.text : ''; },
  place() { const lbl = $('tutLbl'), a = this.anch; if (!a || lbl.classList.contains('off')) return; let x, y, dir = a.dir || 'up';
    if (a.btn) { const r = $(a.btn).getBoundingClientRect(); if (dir === 'left') { x = r.left - 14; y = r.top + r.height / 2; } else { x = r.left + r.width / 2; y = r.top - 14; dir = 'up'; } }
    else { const p = worldProj(a.x, a.y == null ? 2.9 : a.y, a.z); x = p.x; y = p.y - 20; dir = 'up'; }
    const boxes = hudBoxes(lbl), hw = lbl.offsetWidth / 2 + 6, hh = lbl.offsetHeight;
    const fits = (X, Y, D) => { const L = D === 'left' ? X - 2 * hw : X - hw, R = D === 'left' ? X : X + hw, T = D === 'left' ? Y - hh / 2 : Y - hh, B = D === 'left' ? Y + hh / 2 : Y;
      if (L < 4 || T < 4 || R > innerWidth - 4 || B > innerHeight - 4) return false;
      for (const b of boxes) if (L < b.r && R > b.l && T < b.b && B > b.t) return false; return true; };
    const cands = [[x, y, dir], [x, y, 'up'], [x, y - 36, 'up'], [x, y - 64, 'up'], [x + 48, y - 20, 'up'], [x - 48, y - 20, 'up'], [innerWidth / 2, Math.max(120, innerHeight * .38), 'up']];
    let okp = null; for (const c of cands) if (fits(c[0], c[1], c[2])) { okp = c; break; }
    if (okp) { x = okp[0]; y = okp[1]; dir = okp[2]; } else { x = clamp(x, hw + 4, innerWidth - hw - 4); y = clamp(y, 120, innerHeight - 160); dir = 'up'; }
    lbl.className = lbl.className.replace(/\b(dn|lf|wd)\b/g, '').trim() + ' ' + (dir === 'left' ? 'lf' : 'dn');
    lbl.style.transform = dir === 'left' ? `translate(${x}px,${y}px) translate(-100%,-50%)` : `translate(${x}px,${y}px) translate(-50%,-100%)`; } };
// старые вызовы (coop.js, тесты) — тонкие обёртки над диспетчером
function hint(t, dur = 2.2, warn = false, prio = 0, ok = null) {
  const o = dur && typeof dur === 'object' ? { dur: 2.2, warn: false, prio: 4, ok: null, keep: false, hold: false, ...dur } : { dur, warn, prio: warn ? 2 : 4, ok, keep: false, hold: false };
  const cut = typeof t === 'string' && t.startsWith('Связь пропала');
  return MSG.say(t, { dur: o.dur, warn: !!o.warn, ok: o.ok, prio: cut ? 0 : o.prio, rate: 0, cut, keep: !!o.keep, hold: !!o.hold }) !== false; }
function toast(t, sub, dur) { MSG.banner_(t, (dur || 2600) / 1000); }
function clearToasts() { MSG.cur = null; MSG.q.length = 0; MSG.banner = null; }
const hintLog = MSG.log, hintQ = MSG.q;
const floats = []; for (let i = 0; i < 8; i++) { const el = document.createElement('div'); el.className = 'ft'; el.style.display = 'none'; $('hud').appendChild(el); floats.push({ el, t: 0, p: new THREE.Vector3() }); }
let fIdx = 0; function floatText(txt, x, y, z, bad) { const f = floats[fIdx]; fIdx = (fIdx + 1) % floats.length; f.el.innerHTML = txt; f.el.className = 'ft' + (bad ? ' bad' : ''); f.t = 1.1; f.w = 0; f.p.set(x, y, z); f.el.style.display = ''; }
function updFloats(dt) { updFloats.top = null; updFloats.cards = null; for (const f of floats) { if (f.t <= 0) continue; f.t -= dt; f.p.y += dt * 1.2; if (f.t <= 0) { f.el.style.display = 'none'; continue; } _v.copy(f.p).project(camera); const sc = f.t > .95 ? 1 + (f.t - .95) * 4 : 1; const hw = Math.min(innerWidth / 2 - 4, (f.w || (f.w = f.el.offsetWidth || 80)) / 2 + 6);   // v0.8 (QA1-15): не уезжает за край экрана
    const fx = clamp((_v.x * .5 + .5) * innerWidth, hw, innerWidth - hw); let fy = clamp((-_v.y * .5 + .5) * innerHeight, 70, innerHeight - 40);
    const tr = updFloats.top || (updFloats.top = $('top').getBoundingClientRect()); if (fx - hw < tr.right && fy < tr.bottom + 16) fy = tr.bottom + 16;   // и не ложится на HUD-панель
    if (!updFloats.cards) { updFloats.cards = []; for (const id of ['tut', 'toast', 'tutLbl']) { const el = $(id); if (!el || el.classList.contains('hide') || el.style.display === 'none' || !el.offsetParent || +getComputedStyle(el).opacity < .05) continue; const r = el.getBoundingClientRect(); if (r.height) updFloats.cards.push(r); } }
    { const hit = y => updFloats.cards.some(r => fx + hw > r.left - 4 && fx - hw < r.right + 4 && y + 14 > r.top - 4 && y - 14 < r.bottom + 4);   // QA5-03 (v0.8.9/v0.8.12): не ложится ни на плашку подсказки, ни на карточку обучения —
      if (hit(fy)) { let best = null; for (const r of updFloats.cards) for (const y of [r.top - 18, r.bottom + 18]) if (y >= tr.bottom + 16 && y <= innerHeight - 40 && !hit(y) && (best == null || Math.abs(y - fy) < Math.abs(best - fy))) best = y; if (best != null) fy = best; } }   //   ближайшая свободная высота над/под любой из них (обе сразу)
    f.el.style.transform = `translate(${fx}px,${fy}px) translate(-50%,-50%) scale(${sc.toFixed(2)})`; f.el.style.opacity = Math.min(1, f.t * 2); } }
const icoTxt = (k, n) => `+${n} <span style="display:inline-block;width:20px;height:20px;vertical-align:-4px">${IC[k]}</span>`;

// ---------- обучение показом и состояния (v0.10.5) ----------
// Обучение — только первый соло-заход (localStorage 99n_tut не задан): стрелка над местом + подпись из 2–3 слов, шаг закрывается сам, когда игрок это сделал. Без кнопок «Понятно» / «Пропустить».
//   Руби дерево → Подбери ветки → Ветки в костёр (стрелка над кнопкой, она пульсирует; первые ветки этой же кнопкой разжигают костёр, отдельного шага нет) → Крафт тут (над кнопкой «Крафт»).
//   v0.10.11: если костёр уже разожжён до шага 3, шаг «Ветки в костёр» засчитывается и не показывается — после «Подбери ветки» сразу «Крафт тут». Стрелка на шаге 3 не застревает.
const TUT_STEPS = [
  { id: 'chop', t: 'Руби дерево', at: () => (S && S.nodes.find(n => n.alive && n.k === 'tree' && n.start)) || nearestNode('tree') },   // v0.10.8: обучение указывает на стартовое дерево в кадре
  { id: 'gather', t: 'Подбери ветки', at: () => nearestNode('branch') },
  { id: 'carry', t: 'Ветки в костёр', at: () => { const p = me(); return Math.hypot(p.x, p.z) < 3.4 && (p.inv.stick || 0) > 0 ? { btn: 'bAct', dir: 'up' } : { x: 0, z: 0 }; } },
  { id: 'craft', t: 'Крафт тут', at: () => ({ btn: 'bCraft', dir: 'up' }) },
];
const TUT_CRAFT = 3;
function nearestNode(kind) { const p = me(); let b = null, bd = 1e9; for (const n of S.nodes) { if (!n.alive || n.k !== kind) continue; const d = Math.hypot(n.x - p.x, n.z - p.z); if (d < bd) { bd = d; b = n; } } return b; }
function nearEnemy() { let b = null, bd = 1e9; const p = me(); for (const e of S.enemies) { if (e.dead || e.leave || !['mist', 'moth', 'crow', 'moose'].includes(e.k)) continue; const df = Math.hypot(e.x, e.z), dp = Math.hypot(e.x - p.x, e.z - p.z); if (df < 8 || dp < 6) { const d = Math.min(df, dp); if (d < bd) { bd = d; b = e; } } } return b; }
const tutArrow = new THREE.Mesh(new THREE.ConeGeometry(.32, .7, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xffd23c, fog: false, depthTest: false, transparent: true }));
tutArrow.renderOrder = 5; tutArrow.visible = false; scene.add(tutArrow);
const CRAFT_NEW = { shown: false, opened: false, afterTut: false, waitDay2: false };   // бейдж «!» на «Крафт» — один раз за игру, пока не откроют крафт: сразу после обучения в этой игре, иначе с начала дня 2
const TUT = { on: false, i: 0, log: [],
  start(_firstLit) { this.on = true; this.i = 0; this.log = [TUT_STEPS[0].id]; CRAFT_NEW.waitDay2 = false; CRAFT_NEW.afterTut = false; MSG.t = 0; faceTut(true); },   // v0.10.5: шага «Разожги костёр» нет — всегда с «Руби дерево»; v0.10.6: камера сразу на ближайшее дерево
  stop(done) { if (!this.on) return; const full = this.i >= TUT_CRAFT; this.on = false; tutArrow.visible = false; MSG.t = 0; if (done) { try { localStorage.setItem(TUT_KEY, '1'); } catch (_) {}
    if (full) { if (!CRAFT_NEW.opened) CRAFT_NEW.afterTut = true; } else CRAFT_NEW.waitDay2 = true; } },   // ГД: бейдж «!» сразу после обучения — только у прошедшего до конца; не дошёл (ночь настала раньше) = «обучения не было» → утро дня 2
  go(id) { const k = TUT_STEPS.findIndex(q => q.id === id); if (k > this.i) { this.i = k; this.log.push(id); MSG.t = 0; } },
  show() { MSG.t = 0; },
  ev(t, e, nn) { if (!this.on) return; const id = TUT_STEPS[Math.min(this.i, TUT_STEPS.length - 1)].id;
    if (t === 'fuel' && id === 'carry') this.go('craft');   // и розжиг первыми ветками, и подкидывание в уже горящий — один шаг «Ветки в костёр»
    else if (t === 'hit' && id === 'chop') this.go('gather');
    else if (t === 'gain' && e.k === 'stick' && (id === 'chop' || id === 'gather') && nn && nn.k === 'branch') this.go(S.fire.fuel > 0 ? 'craft' : 'carry');   // v0.10.11: костёр уже горит — шаг 3 пропускаем
    else if (t === 'craftOpen' && id === 'craft') this.stop(true);
    else if (t === 'night' || t === 'dawn') this.stop(true); },   // ночь до конца обучения = «обучения не было»: стрелки убираются в stop, бейдж «!» — утром дня 2
  update(dt) { if (!this.on || mode !== 'play') return;
    if (TUT_STEPS[Math.min(this.i, TUT_STEPS.length - 1)].id === 'carry' && S.fire.fuel > 0) this.go('craft');   // v0.10.11: стрелка не застревает на «Ветки в костёр», если костёр уже горит
    this.i = Math.min(this.i, TUT_STEPS.length - 1); const id = TUT_STEPS[this.i].id;
    const at = TUT_STEPS[this.i].at(), w = at && at.btn == null && at.x != null ? at : null, wy = w ? (w.x === 0 && w.z === 0 ? 2.8 : 1.9) : 0;
    tutArrow.visible = !!(w && worldOnScr(w.x, wy + .4, w.z));
    if (w) { tutArrow.position.set(w.x, wy + Math.abs(Math.sin(performance.now() * .005)) * .35, w.z); tutArrow.rotation.y += dt * 2; } } };
const GOAL = { t: 0, fed: 0, dayKey: '', log: MSG.log };
const goalSticks = () => S.night <= 3 ? 6 : S.night <= 9 ? 8 : 12;   // ориентир для счётчика «🪵 n/N» (на баланс не влияет)
const updGoal = () => { MSG.t = 0; };
// окно показа состояния: 4 с текста, потом не чаще раза в 20 с (иконки и пульс продолжаются, пока состояние держится)
function stWin(key, on, hold = 4, gap = 20) { const r = MSG.st[key] || (MSG.st[key] = { on: false, at: -1e9 }); if (!on) { r.on = false; return false; } r.on = true; if (MSG.clock - r.at >= gap) r.at = MSG.clock; return MSG.clock - r.at < hold; }
function stateCalc() {
  const p = me(), night = S.phase === 'night', fr = S.fire.fuel / SIM.fireMax(S), asleep = p.sleep > 0 || p.rest > 0;
  const dk = S.night + ':' + S.phase; if (GOAL.dayKey !== dk) { GOAL.dayKey = dk; GOAL.fed = 0; }
  if (S.result && S.result.win) return null;
  MSG.foe = null; if (asleep) { for (const k of ['out', 'low', 'enemy', 'help']) stWin(k, false); return null; }   // «Нет сил…» — карточка сна, строка пуста
  MSG.foe = nearEnemy();
  const n1Cue = !night && S.night === 2 && S.n1Floor && GOAL.fed === 0 && !S.n1Fed && S.fire.fuel > 0;   // v0.10.12/14: после пола — «Ветки в костёр»; уходит, когда ветку положил любой (GOAL.fed / n1Fed)
  const wOut = stWin('out', night && S.fire.fuel <= 0), wLow = stWin('low', S.fire.fuel > 0 && fr < .25 && !n1Cue), wFoe = stWin('enemy', !!MSG.foe), wHelp = stWin('help', S.mode !== 'solo' && Object.values(S.players).some(q => q.id !== PID && q.sleep > 0));
  if (wOut) return { key: 'out', text: 'Костёр погас!', prio: 1, warn: true };   // 1: костёр
  if (wLow) return { key: 'low', text: 'Костёр гаснет!', prio: 1, warn: true };
  const sc = MSG.st.mooseScare; if (sc && MSG.clock < (sc.until || 0)) return { key: 'enemy:scare', text: 'Лось напугал! Иди к костру', prio: 2, warn: true };   // v0.10.19 QA27-04: 2 с на месте «Враг рядом!»
  if (wFoe) return { key: 'enemy', text: 'Враг рядом!', prio: 2, warn: true };   // 2: угроза (красная стрелка с края экрана — отдельно, пока враг рядом)
  if (wHelp) return { key: 'help', text: 'Помоги другу!', prio: 3, warn: true };   // 3: в коопе кто-то без сил
  if (TUT.on) { const st = TUT_STEPS[Math.min(TUT.i, TUT_STEPS.length - 1)], at = st.at(); return { key: 'tut:' + st.id, text: st.t, prio: 3.5, anchor: at ? (at.btn ? { btn: at.btn, dir: at.dir } : { x: at.x, z: at.z, y: (at.x === 0 && at.z === 0 ? 3.4 : 2.5) }) : null }; }
  const tk = target && !target.full && !target.closed ? target.kind : null;   // 4: действие у костра
  const nightEarly = night && S.t < 5;   // v0.10.9: ночью «Ветки в костёр» только после 5 с и при огне <50%; старое правило у цели «fuel» ночью выключено
  if (!night && tk === 'fuel' && stWin('feed', true)) return { key: 'feed', text: 'Ветки в костёр', prio: 4 };
  if (night || tk !== 'fuel') stWin('feed', false);
  if (night && !nightEarly && (p.inv.stick || 0) > 0 && fr < .5 && S.fire.fuel > 0) return { key: 'feed', text: 'Ветки в костёр', prio: 4 };
  // 6: цель дня
  // v0.10.17 QA25-02: «Возьми ветки на ночь» только в день 2 после пола ночи 1; QA25-01: 3 с от первого реального показа (клиент ставит флаг, в коопе шлёт на сервер)
  if (!(COOP && COOP.active()) && S.phase === 'day' && (S.duskN2Day || 0) !== S.night) { S.duskN2Day = S.night; for (const q of Object.values(S.players)) { q.duskN2 = 0; q.duskN2At = 0; } }   // соло: новый день сбрасывает флаг; в коопе это делает сервер (resync не сбрасывает)
  const duskN2Ok = !night && S.night === 2 && S.n1Floor && SIM.dayLen(S) - S.t <= 25 && (p.inv.stick || 0) < 4;
  if (duskN2Ok) {   // v0.10.14/17 QA22-02 / QA25-02: только день 2 после пола; условие по рюкзаку этого игрока всё окно
    if (!p.duskN2) { p.duskN2 = 1; p.duskN2At = S.t; if (COOP && COOP.active() && COOP.noteDuskN2) COOP.noteDuskN2(S.t); }
    if (S.t - (p.duskN2At || 0) < 3) return { key: 'goal:duskN2', text: 'Возьми ветки на ночь', prio: 6 };
  }
  if (!TUT.on && S.night >= 3) {   // v0.10.19: подсказка upg только с дня 3 (как fire2.ok / цель «Улучши костёр»); 3 с от фактического показа, 60 с — от него
    const stickGoal = n1Cue || (!night && ((SIM.dayLen(S) - S.t <= 25 && (p.inv.stick || 0) < (S.night >= 10 ? 8 : 4)) || ((p.inv.stick || 0) > 0 && !SIM.fireFull(S))));
    const upgOn = !night && S.fire.fuel > 0 && fr >= .25 && SIM.fireUpgPaid(S, p), r = MSG.st.upg || (MSG.st.upg = { on: false, shownAt: -1e9 }), bnr = MSG.banner && MSG.banner.until > MSG.clock;
    if (!upgOn) r.on = false; else { r.on = true; if (!bnr && !stickGoal) { if (MSG.clock - r.shownAt >= 60) r.shownAt = MSG.clock; if (MSG.clock - r.shownAt < 3) return { key: 'upg', text: 'Улучши костёр', prio: 5 }; } } }   // v0.10.18: платная подсказка не перебивает цели про ветки (в коопе стартовый сундук уже покрывает новую цену)
  // 6: цель дня (duskN2 — выше, чтобы выйти поверх «Улучши костёр»)
  if (S.fire.fuel <= 0) return night ? null : { key: 'goal:out', text: 'Разожги костёр', prio: 6 };
  if (night) return null;
  const have = p.inv.stick || 0;
  if (SIM.dayLen(S) - S.t <= 25 && have < (S.night >= 10 ? 8 : 4)) return { key: 'goal:dusk', text: S.night >= 10 ? 'Возьми ветки на ночь' : 'Ветки в рюкзак', prio: 6 };
  if (have > 0 && !SIM.fireFull(S)) return { key: 'goal:toFire', text: 'Ветки в костёр', prio: 6 };
  if (n1Cue) return { key: 'goal:n1feed', text: 'Ветки в костёр', prio: 6 };   // v0.10.12: после пола ночи 1 утром дня 2 сразу «Ветки в костёр»
  if (S.night >= 3 && S.fire.lv === 1) {   // v0.10.16/17 QA25-03: строка цели, ниже всех подсказок про ветки; в последние 25 с не перебивает «Ветки в рюкзак»
    const rec = RECIPES.find(r => r.id === 'fire2'), cost = rec ? SIM.costOf(S, rec) : { stick: 8, stone: 5 };
    const bit = (lab, have, need) => { const n = Math.min(have, need), num = n + '/' + need; return '<span class="nw">' + lab + '\u00A0' + (have >= need ? '<span class="ok">' + num + '</span>' : num) + '</span>'; };   // v0.10.20: N не больше цены; N/M зелёный, когда хватает; неразрывный кусок «ветки N/M»
    const html = 'Костёр 2: ' + bit('ветки', SIM.have(S, p, 'stick'), cost.stick) + ', ' + bit('камни', SIM.have(S, p, 'stone'), cost.stone);
    return { key: 'goal:fireUpg', text: 'Костёр 2', html, prio: 6 };
  }
  const need = goalSticks(), n = Math.min(need, GOAL.fed + have);
  if (n < need) { let br = false; for (const q of S.nodes) if (q.alive && q.k === 'branch' && Math.hypot(q.x - p.x, q.z - p.z) < 12) { br = true; break; }
    return br ? { key: 'goal:gather:' + n, text: 'Собери ветки', html: `Собери ветки <span class="cnt">${IC.stick}${n}/${need}</span>`, prio: 6 } : { key: 'goal:chop', text: 'Руби дерево', prio: 6 }; }
  return null;
}
function msgTick(dt) { MSG.clock += dt; if (!S || mode !== 'play') { MSG.render(null); return; } if (me().sleep > 0) { MSG.cur = null; MSG.q.length = 0; } MSG.pump();   // QA13-01: пока идёт карточка сна, слот пуст
  if ((MSG.t -= dt) <= 0) { MSG.t = .2; MSG.stc = stateCalc(); updCues(); }
  MSG.render(MSG.stc); MSG.place(); updEnemyArrow(); updTutArrow(); }
// визуальные подсказки вместо текста: пульс кнопки, бейдж, мигающая иконка костра, красная стрелка к врагу
function craftBadge() { if (CRAFT_NEW.opened || !S) return false; if (!CRAFT_NEW.shown && ((TUT.on && TUT.i >= TUT_CRAFT) || (S.phase === 'day' && !TUT.on && (CRAFT_NEW.afterTut || (CRAFT_NEW.waitDay2 && S.night >= 2))))) CRAFT_NEW.shown = true; return CRAFT_NEW.shown; }
function updCues() { const p = me(), night = S.phase === 'night', fr = S.fire.fuel / SIM.fireMax(S);
  const tk = target && !target.full && !target.closed ? target.kind : null, st = TUT.on ? TUT_STEPS[Math.min(TUT.i, TUT_STEPS.length - 1)].id : '';
  const atFire = tk === 'fuel' || tk === 'ignite' || (st === 'carry' && !!target && (target.kind === 'fuel' || target.kind === 'ignite'));
  $('bAct').classList.toggle('beat', tk === 'deposit' || (atFire && (night || fr < .25)));   // v0.10.18: днём «В костёр» пульсирует только если огонь < 25 %; ночью как было
  const badge = craftBadge(), upg = !night && !TUT.on && S.night >= 3 && S.fire.fuel > 0 && SIM.fireUpgPaid(S, p);
  const cb = $('bCraft'); cb.classList.toggle('hide', TUT.on && TUT.i < TUT_CRAFT); cb.classList.toggle('sleep', night); cb.classList.toggle('beat', !night && (badge || upg || st === 'craft')); $('bCraftB').classList.toggle('hide', !badge || night);   // v0.10.6 §26: ночью «!» на серой «Крафт» скрыт, утром возвращается
  const food = (p.inv.berry || 0) + (p.inv.pie || 0) + (SIM.nearFood(p) ? S.chest.berry || 0 : 0);
  $('bEat').classList.toggle('hide', p.hunger >= 60); $('bEat').classList.toggle('beat', p.hunger < 30 && food > 0);
  const lowF = S.fire.fuel <= 0 || fr < .25; $('fub').classList.toggle('low', lowF); $('stFu').classList.toggle('low', lowF); $('stHu').classList.toggle('low', p.hunger < 20);
  const n1Cue = !night && S.night === 2 && S.n1Floor && GOAL.fed === 0 && !S.n1Fed && S.fire.fuel > 0; $('stFu').classList.toggle('cue', n1Cue); }   // v0.10.12/14: мигание уходит, когда ветку положил любой
function enemyOnScreen(e) { const w = innerWidth, h = innerHeight, pad = 6, R = e.k === 'moose' ? 1.5 : e.k === 'mist' ? 1 : e.k === 'moth' ? .5 : .8, Y = e.k === 'moose' ? 1.4 : .9;
  const pts = [[e.x, Y, e.z], [e.x + R, Y, e.z], [e.x - R, Y, e.z], [e.x, Y, e.z + R], [e.x, Y, e.z - R], [e.x, Y + (e.k === 'moose' ? 1.4 : .7), e.z]];
  for (const [x, y, z] of pts) { _v.set(x, y, z).project(camera); if (_v.z > 1) continue; const sx = (_v.x * .5 + .5) * w, sy = (-_v.y * .5 + .5) * h; if (sx >= pad && sx <= w - pad && sy >= pad && sy <= h - pad) return true; } return false; }   // QA27-03: враг в кадре — любая точка габарита
function updEnemyArrow() { const el = $('eArrow'), e = S && mode === 'play' && !(S.result) && MSG.foe && !MSG.foe.dead && !MSG.foe.leave && S.phase === 'night' ? MSG.foe : null;
  if (!e) { el.classList.remove('on'); el.classList.remove('hide'); return; }
  _v.set(e.x, 1, e.z).project(camera); let nx = _v.x, ny = _v.y; if (_v.z > 1) { nx = -nx; ny = -ny; if (Math.abs(nx) < .05 && Math.abs(ny) < .05) ny = -1; }
  const w = innerWidth, h = innerHeight, cx = w / 2, cy = h / 2, dx = nx * cx, dy = -ny * cy;
  if (enemyOnScreen(e)) { el.classList.remove('on'); el.classList.remove('hide'); return; }   // v0.10.19 QA27-03: в кадре стрелку прячем плавно (CSS opacity), без .hide
  const p = edgeArrowPos(dx, dy); el.classList.remove('hide'); el.style.transform = `translate(${p.px.toFixed(1)}px,${p.py.toFixed(1)}px) translate(-50%,-50%) rotate(${p.ang.toFixed(1)}deg)`; el.classList.add('on'); }

// Звёздочки: одна за каждое пережитое утро (п. 3.6, лёгкая часть). DOM — только когда число меняется; новая звезда проявляется плавно.
$('stars').innerHTML = Array.from({ length: CFG.MVP_NIGHTS }, () => '<i>★</i>').join('');
function updStars() { const n = Math.max(0, (S.night - 1) + (S.result && S.result.win ? 1 : 0)); if (updStars.n === n) return; const st = $('stars').children, prev = updStars.n ?? n;
  for (let i = 0; i < st.length; i++) { st[i].classList.toggle('on', i < n); st[i].classList.toggle('new', i >= prev && i < n); } updStars.n = n; }

// Какой рецепт подсветить: первый из порядка, который можно сделать сейчас (ready) — или ближайшая цель. Ничего не запирается: остальные — под «Ещё».
const CRAFT_ORDER = ['fire2', 'pie', 'flash', 'basket', 'fence', 'bench2', 'fire3', 'lamp', 'trap', 'basket2'];
function craftPick(ready) { const p = me(); let can = null, next = null;
  for (const id of CRAFT_ORDER) { const r = RECIPES.find(q => q.id === id); if (!r) continue; const st = SIM.recipeState(S, p, r); if (st.done) continue;
    if ((r.bench || 1) > S.bench.lv || (r.need && r.need(S, p)) || (r.ok && !r.ok(S, p))) continue;   // заперто уровнем, прошлым рецептом или лимитом
    if (id === 'pie' && p.hunger >= 60) continue;   // пирожок советуем, только когда голодно
    if (st.ok) return r;                                            // можно прямо здесь
    if (!can && SIM.canPay(S, p, SIM.costOf(S, r))) can = r;        // хватает, но надо подойти к верстаку / костру
    if (!next) next = r; }
  return can || (ready ? null : next); }
const CH = { log: [] };   // v0.10.5: контекстные подсказки заменены состояниями диспетчера (stateCalc)

// ---------- крафт-панель ----------
function renderRecipes() {
  const p = me(); const ch = S.chest;
  $('store').innerHTML = `Рюкзак ${SIM.bagSlots(p.inv)}/${SIM.bagCap(p)} · Сундук: ` + SIM.RES.map(k => `<i>${IC[k]}${ch[k] || 0}</i>`).join('') + (p.inv.pie ? ` · <i>${IC.pie}${p.inv.pie}</i>` : '');
  // v0.10 (п. 3.3): один подсвеченный рецепт сверху — «Сделай сейчас» (или «Следующая цель»), остальные — под «Ещё рецепты». Ничего не запирается.
  const pick = craftPick(false), pst = pick && SIM.recipeState(S, p, pick), tag = !pick ? '' : pst.ok ? 'Сделай сейчас' : SIM.canPay(S, p, SIM.costOf(S, pick)) ? 'Можно сделать' : 'Следующая цель';
  const card = (r, top) => { const st = SIM.recipeState(S, p, r);
    const cost = Object.entries(SIM.costOf(S, r)).map(([k, v]) => { const h = SIM.have(S, p, k); return `<i class="${h >= v ? '' : 'no'}">${IC[k]}${h}/${v}</i>`; }).join('');
    const icon = { pie: 'pie', fire2: 'camp', fire3: 'fire', flash: 'flash', basket: 'bag', basket2: 'bag', fence: 'fence', bench2: 'bench', lamp: 'lamp', trap: 'trap' }[r.id];
    return `<div class="rc ${st.done ? 'done' : ''}${top ? ' pick' : ''}">${top ? `<small class="rcTag">${tag}</small>` : ''}<div class="ic">${IC[icon]}</div><div class="tx"><b>${r.name}</b><em>${r.desc}</em><div class="cost">${cost}</div></div><button data-r="${r.id}" ${st.ok ? '' : 'disabled'}>${st.done ? 'Есть' : st.need || 'Создать'}</button></div>`; };
  const rest = RECIPES.filter(r => r !== pick);
  $('recipes').innerHTML = (pick ? card(pick, true) : '') + `<button id="rcMoreB" class="rcMore">${craftMore ? 'Скрыть' : 'Ещё рецепты (' + rest.length + ')'}</button><div id="rcMore" class="${craftMore ? '' : 'hide'}">` + rest.map(r => card(r, false)).join('') + '</div>';
  renderRecipes.sig = recipeSig();
}
const recipeSig = () => { const p = me(); return JSON.stringify([p.inv, S.chest, S.fire.lv, S.bench.lv, p.has, S.builds.length, S.night, SIM.nearBench(S, p), SIM.nearFire(S, p)]); };
let craftMore = false;
$('recipes').addEventListener('click', e => { if (e.target.closest('#rcMoreB')) { craftMore = !craftMore; renderRecipes(); return; } const b = e.target.closest('button[data-r]'); if (b) send({ t: 'craft', id: b.dataset.r }); });
function openCraft(on) { const el = $('sheet'); on = on ?? !el.classList.contains('on'); if (on) { renderRecipes(); CRAFT_NEW.opened = true; $('bCraft').classList.remove('beat'); $('bCraftB').classList.add('hide'); TUT.on && TUT.ev('craftOpen'); } el.classList.toggle('on', on); }
$('sClose').onclick = () => openCraft(false);

// ---------- отклик (v0.7): вибрация, «прыжок» питомца, иконка летит в рюкзак, вспышка костра ----------
let buzzT = 0; const buzz = ms => { if (!navigator.vibrate || sfx.muted) return; const t = performance.now(); if (t < buzzT) return; buzzT = t + 70; try { navigator.vibrate(ms); } catch (_) {} };
const FB = { squash: 0, fire: 0, n: { gain: 0, hit: 0, fly: 0, shake: 0, buzz: 0 } };
const flys = []; for (let i = 0; i < 6; i++) { const el = document.createElement('div'); el.className = 'fly'; el.style.display = 'none'; $('hud').appendChild(el); flys.push({ el, h: 0 }); }
let flyI = 0;
function flyToInv(k, x, y, z) { const tgt = $('iv_' + k); if (!tgt) return; _v.set(x, y, z).project(camera); if (_v.z > 1) return;
  const f = flys[flyI]; flyI = (flyI + 1) % flys.length; const r = tgt.getBoundingClientRect(), sx = (_v.x * .5 + .5) * innerWidth, sy = (-_v.y * .5 + .5) * innerHeight;
  const el = f.el; clearTimeout(f.h); el.innerHTML = IC[k]; el.style.transition = 'none'; el.style.display = ''; el.style.opacity = 1; el.style.transform = `translate(${sx - 14}px,${sy - 14}px) scale(1.25)`; void el.offsetWidth;
  el.style.transition = 'transform .5s cubic-bezier(.5,-0.3,.7,1), opacity .5s ease-in'; el.style.transform = `translate(${r.left + 6}px,${r.top + r.height / 2 - 14}px) scale(.7)`; el.style.opacity = .85;
  f.h = setTimeout(() => { el.style.display = 'none'; bump(k); }, 520); FB.n.fly++; }

// ---------- события симуляции → эффекты и подсказки ----------
const RN = { stick: 'ветки', stone: 'камешки', berry: 'ягоды', cloth: 'лоскутки' };
function handleEvents() {
  const evs = S.ev.splice(0); let nodesChanged = false;
  for (const e of evs) {
    const mine = !e.pid || e.pid === PID;   // в коопе чужие действия — тише/без подсказок
    if (!mine && !['spawn', 'ping', 'wake', 'waking'].includes(e.t) && e.by !== PID) continue;
    switch (e.t) {
      case 'gain': { floatText(icoTxt(e.k, e.n), e.x, 1.4, e.z); { const p = me(); vfx.collect([e.x, .5, e.z], [p.x, 1.2, p.z], { item: { stick: 'sticks', stone: 'stones', berry: 'berries', cloth: 'scraps' }[e.k] }); } sfx.play('collect', { item: { stick: 'sticks', stone: 'stones', berry: 'berries', cloth: 'scraps' }[e.k] }); nodesChanged = true;
        flyToInv(e.k, e.x, .8, e.z); FB.squash = .22; buzz(12); FB.n.gain++; const nn = S.nodes.find(q => Math.abs(q.x - e.x) < .01 && Math.abs(q.z - e.z) < .01); if (nn) FLASH.set(nn.id, .18); TUT.on && TUT.ev('gain', e, nn); break; }
      case 'hit': { const n = S.nodes.find(q => q.id === e.id); if (n) { SHAKE.set(n.id, .3); FLASH.set(n.id, .18); } vfx.hit([e.x, 1, e.z], { kind: 'tree' }); sfx.play('chop'); shake(.18); FB.squash = .16; buzz(18); FB.n.hit++; TUT.on && TUT.ev('hit', e); break; }
      case 'node': nodesChanged = true; break;
      case 'full': bump('bag'); $('iv_bag').classList.add('full'); sfx.play('ui', { kind: 'timeout' }); break;   // v0.10.5: «Рюкзак полон» — красная плашка рюкзака вместо текста
      case 'fuel': floatText(icoTxt('fire', e.n), 0, 2.4, 0); if (!e.relit) { GOAL.fed += e.sticks || 1; if (S.night === 2 && S.phase === 'day') S.n1Fed = 1; } burst(0, 1, 0, '#ffb13b', 8, 1.8); fireFx.burst(); FB.fire = 1; buzz(10); TUT.on && TUT.ev('fuel', e); sfx.play('fire', { kind: e.relit ? 'ignite' : 'feed' }); break;
      case 'deposit': { floatText(Object.entries(e.moved).map(([k, n]) => icoTxt(k, n)).join(' '), CFG.CHEST.x, 1.8, CFG.CHEST.z); TUT.on && TUT.ev('deposit', e); burst(CFG.CHEST.x, 1, CFG.CHEST.z, '#ffd36b', 8, 1.5); sfx.play('chest', { kind: 'in' }); break; }
      case 'craft': { MSG.say(e.name, { prio: 4, dur: 2.2, rate: 0, keep: true }); const p = me(); burst(p.x, 1, p.z, '#ffd36b', 10, 2);
        if (e.id === 'fire2' || e.id === 'fire3') { sfx.play('fire', { kind: 'upgrade' }); fireFx.burst(); FB.fire = 1.5; } else sfx.play('craft'); buzz(25); syncBuilds(S); renderRecipes(); TUT.on && TUT.ev('craft', e); break; }
      case 'eat': sfx.play('eat', { item: e.k === 'pie' ? 'pie' : 'berries' }); break;
      case 'msg': { if (e.full && e.pid !== PID) break; if (e.full) break;   /* v0.10.5: «Костёр полный» / «Ночью сундук закрыт» — без текста: серая «В костёр», пульс «В сундук», замок на сундуке */
        const short = /^Сундук полон/.test(e.text) ? 'Сундук полон' : /^Нет еды/.test(e.text) ? 'Нет еды' : /^Здесь не поставить/.test(e.text) ? 'Не здесь' : null;
        if (short && e.pid === PID) MSG.say(short, { prio: 4, dur: 2, warn: !!e.warn }); if (e.warn) sfx.play('ui', { kind: 'timeout' }); break; }
      case 'push': { TUT.on && TUT.ev('push', e); const p = me(); vfx.hit([p.x + Math.sin(p.face), .8, p.z + Math.cos(p.face)], { kind: 'enemy' }); sfx.play('push'); shake(.22); FB.squash = .2; buzz(20); break; }
      case 'poof': vfx.poof([e.x, e.k === 'moth' ? 1.6 : .7, e.z], { kind: e.k === 'moth' ? 'moth' : 'mist' }); sfx.play('poof'); break;
      case 'shoo': burst(e.x, 1.5, e.z, '#3d4670', 5, 2); sfx.play('crow', { kind: 'flap' }); break;
      case 'steal': floatText('-1 <span style="display:inline-block;width:20px;height:20px;vertical-align:-4px">' + IC[e.k] + '</span>', CFG.CHEST.x, 2, CFG.CHEST.z, true); sfx.play('crow', { kind: 'caw' }); break;
      case 'peck': sfx.play('crow', { kind: 'caw' }); break;
      case 'blow': sfx.play('mist', { kind: 'blow' }); break;
      case 'mothLand': sfx.play('moth'); break;
      case 'trap': burst(e.x, .3, e.z, '#ffe27a', 8, 2); syncBuilds(S); sfx.play('craft'); break;
      case 'scare': { const p = me(); MSG.st.mooseScare = { at: MSG.clock, until: MSG.clock + 2 }; MSG.t = 0; floatText('-27 ' + '<span style="display:inline-block;width:20px;height:20px;vertical-align:-4px">' + IC.bolt + '</span>', p.x, 2.2, p.z, true); $('vig').style.opacity = 1; setTimeout(() => $('vig').style.opacity = 0, 350); shake(.45); sfx.play('moose', { kind: 'breath' }); buzzT = 0; buzz(80); break; }
      case 'mooseLit': sfx.play('moose', { kind: 'light' }); break;
      case 'spawn': if (e.k === 'moose') { sfx.play('moose', { kind: 'steps' }); }
        else if (e.k === 'moth') sfx.play('moth'); else if (e.k === 'crow') sfx.play('crow', { kind: 'caw' });
        else if (e.k === 'mist') sfx.play('mist', { kind: 'puff' }); break;
      // v0.8.1 (§11.4): гусь гогочет за 5 с до того, как угроза дойдёт до костра (событие симуляции), — звук и значок над гусем
      case 'honk': sfx.play('pet', { kind: 'idle', pet: 'goose' }); break;   // v0.10.5: гусь — только звук («Враг рядом!» и красная стрелка — у диспетчера)
      case 'ember': sfx.play('lamp', { kind: 'charge' }); break;
      case 'flash': sfx.play('lamp', { kind: e.on ? 'on' : 'charge' }); break;
      case 'sleep': { const pv = PV.get(e.pid || PID); if (pv) { vfx.petTired(pv.g); pv.zzT = 3; } } sfx.play('pet', { kind: 'sleep', pet: me().pet }); sfx.play('ping', { tired: true }); break;   // QA11-05: пузырь не дублирует карточку сна
      case 'dream': sfx.play('dream'); break;
      case 'wake': { const q = S.players[e.pid] || me(); sfx.play('pet', { kind: 'wake', pet: q.pet }); break; }
      case 'waking': break;
      case 'tired': if (e.k === 'crow') sfx.play('crow', { kind: 'flap' }); break;
      case 'ping': sfx.play('ping'); break;
      case 'fireOut': sfx.play('fire', { kind: 'extinguish' }); shake(.3); buzzT = 0; buzz(60); break;
      case 'openBench': openCraft(true); sfx.play('ui', { kind: 'click' }); break;
      case 'night': { sfx.play('night'); vfx.nightfall(camera); syncAudio(true); TUT.on && TUT.ev('night', e); break; }   // v0.10.5: начало ночи — затемнение и звук, без текста
      case 'dawn': { nodesChanged = true; TUT.on && TUT.ev('dawn', e); sfx.play('morning'); vfx.dawn(camera); syncAudio(true);
        if (e.total != null) S.coins = e.total;   // кооп: монеты за игру приходят с событием (в снимке их нет) — QA8-02
        if (sess && !sess.over) hostEvent('dawn', { ...sessInfo(), night: e.n, coins: e.coins, total_coins: S.coins });
        if (!(S.result && S.result.mvpEnd)) MSG.banner_(`Ночь ${e.n} пережита <span class="coin">${IC.coin}</span>+${e.coins}`, 2); break; }   // баннер утра на 2 с; после ночи этапа следом «Этап пройден +100»
      case 'stageWin': vfx.stageWin([0, 1.3, 0]); if (!(S.result && S.result.mvpEnd)) MSG.banner_(`Этап пройден <span class="coin">${IC.coin}</span>+100`, 2); stageWin(); break;   // v0.10.6 §26: второй баннер утра, 2 с
      case 'lose': sfx.play('lose'); gameOver(); break;
    }
  }
  if (nodesChanged) syncNodes(S);
}

// ---------- ввод → команды ----------
const input = { jx: 0, jy: 0, keys: {}, hold: false };
const joy = $('joy'), jbase = $('jbase'), jknob = $('jknob'); let joyId = null, jcx = 0, jcy = 0; const JR = 46, JDZ = .14, JFOLLOW = 1.5;
let lastMove = '';
// v0.7: мёртвая зона 14% (дрожь пальца не двигает питомца), отклик сразу после неё (перемасштабирование 0..1), полный ход раньше (радиус 46),
// а если палец уехал дальше 1,5 радиуса — база джойстика едет за пальцем (не нужно возвращать палец назад, чтобы развернуться)
function joyHome() { const r = joy.getBoundingClientRect(); jbase.style.left = '92px'; jbase.style.top = Math.max(70, r.height - 120) + 'px'; jbase.style.opacity = .55; jknob.style.transform = ''; }
// v0.10.3 (P1, iOS): свернуть игру с пальцем на джойстике — pointerup может не прийти, joyId остаётся занят. Сброс без сверки pointerId; в кооп сразу уходит ход 0,0.
function sendMove(x, z) { const key = x + ',' + z; if (key !== lastMove) { lastMove = key; send({ t: 'move', x, z }); } }
function joyReset() { joyId = null; input.jx = input.jy = 0; joyHome(); sendMove(0, 0); }
function dragReset() { dragId = null; }
const btnResets = [];
function inputReset() { joyReset(); dragReset(); for (const r of btnResets) r(); input.keys = {}; input.hold = false; }
joy.addEventListener('pointerdown', e => { if (joyId !== null) return; joyId = e.pointerId; try { joy.setPointerCapture(e.pointerId); } catch (_) {} const r = joy.getBoundingClientRect(); jcx = e.clientX; jcy = e.clientY; jbase.style.left = (jcx - r.left) + 'px'; jbase.style.top = (jcy - r.top) + 'px'; jbase.style.opacity = 1; e.preventDefault(); });
joy.addEventListener('pointermove', e => { if (e.pointerId !== joyId) return; let dx = e.clientX - jcx, dy = e.clientY - jcy; let l = Math.hypot(dx, dy);
  if (l > JR * JFOLLOW) { const k = (l - JR * JFOLLOW) / l; jcx += dx * k; jcy += dy * k; const r = joy.getBoundingClientRect(); jbase.style.left = (jcx - r.left) + 'px'; jbase.style.top = (jcy - r.top) + 'px'; dx = e.clientX - jcx; dy = e.clientY - jcy; l = Math.hypot(dx, dy); }
  const kx = l > JR ? JR / l : 1; jknob.style.transform = `translate(${dx * kx}px,${dy * kx}px)`;
  const m = Math.min(1, l / JR), a = m < JDZ ? 0 : Math.min(1, (m - JDZ) / (1 - JDZ) * 1.08); input.jx = l > 0 ? dx / l * a : 0; input.jy = l > 0 ? dy / l * a : 0; });
const joyEnd = e => { if (e.pointerId !== joyId) return; joyReset(); };
joy.addEventListener('pointerup', joyEnd); joy.addEventListener('pointercancel', joyReset); joy.addEventListener('lostpointercapture', joyReset);
let dragId = null, dragX = 0, dragY = 0, dragT = 0, dragSX = 0, dragSY = 0;
canvas.addEventListener('pointerdown', e => { if (dragId !== null) return; dragId = e.pointerId; dragX = e.clientX; dragY = e.clientY; dragSX = e.clientX; dragSY = e.clientY; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} });
canvas.addEventListener('pointermove', e => { if (e.pointerId !== dragId) return; cam.yaw -= (e.clientX - dragX) * .008; cam.pitch = clamp(cam.pitch + (e.clientY - dragY) * .004, .3, 1.05); dragX = e.clientX; dragY = e.clientY; dragT = performance.now(); if (Math.hypot(e.clientX - dragSX, e.clientY - dragSY) > 20) releaseLook(); });   // v0.10.10 QA18-01: порог свайпа 20 px, переход к питомцу плавный
const dragEnd = e => { if (e.pointerId === dragId) dragReset(); }; canvas.addEventListener('pointerup', dragEnd); canvas.addEventListener('pointercancel', dragReset); canvas.addEventListener('lostpointercapture', dragReset);
canvas.addEventListener('wheel', e => { cam.dist = clamp(cam.dist + e.deltaY * .01, 5, 12); cam.intro = false; releaseLook(); }, { passive: true });
function holdBtn(id, down, up) { const b = $(id); let pidB = null; b.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); pidB = e.pointerId; try { b.setPointerCapture(e.pointerId); } catch (_) {} b.classList.add('down'); down(); }); const u = e => { if (pidB === null || (e && e.pointerId !== pidB)) return; pidB = null; b.classList.remove('down'); up && up(); }; btnResets.push(() => u(null)); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, u); addEventListener('pointerup', u, true); addEventListener('pointercancel', u, true); }
holdBtn('bAct', () => { input.hold = true; send({ t: 'act' }); }, () => { input.hold = false; });
holdBtn('bEat', () => send({ t: 'eat' })); holdBtn('bTorch', () => send({ t: 'flash' })); holdBtn('bCraft', () => openCraft());
$('pause').onclick = () => setPause(true);
addEventListener('keydown', e => { const k = e.code; input.keys[k] = true; if (mode === 'play') { if ((k === 'KeyE' || k === 'Space') && !e.repeat) { input.hold = true; send({ t: 'act' }); e.preventDefault(); } if (k === 'KeyQ') send({ t: 'eat' }); if (k === 'KeyF') send({ t: 'flash' }); if (k === 'KeyC') openCraft(); if (DEBUG && k === 'KeyN') { S.t = S.phase === 'day' ? SIM.dayLen(S) : SIM.nightLen(S); } }
  if (k === 'Escape') { if ($('sheet').classList.contains('on')) openCraft(false); else if (mode === 'play') setPause(true); else if (mode === 'pause') setPause(false); } });
addEventListener('keyup', e => { input.keys[e.code] = false; if (e.code === 'KeyE' || e.code === 'Space') input.hold = false; });
addEventListener('blur', () => inputReset());
document.addEventListener('gesturestart', e => e.preventDefault()); document.addEventListener('dblclick', e => e.preventDefault()); document.addEventListener('contextmenu', e => e.preventDefault());
function readInput() {
  let ix = input.jx, iy = input.jy; const K = input.keys;
  if (K.KeyW || K.ArrowUp) iy -= 1; if (K.KeyS || K.ArrowDown) iy += 1; if (K.KeyA || K.ArrowLeft) ix -= 1; if (K.KeyD || K.ArrowRight) ix += 1;
  const l = Math.hypot(ix, iy); if (l > 1) { ix /= l; iy /= l; } readInput.iy = iy;
  const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw); const x = +(sy * iy + cy * ix).toFixed(3), z = +(cy * iy - sy * ix).toFixed(3);
  sendMove(x, z);
  return Math.min(1, l);
}

// ---------- камера: сзади питомца, мягко доворачивает за ним ----------
// v0.7: камера чуть ниже и ближе (на 390×844 питомец крупнее, видно горизонт и врагов), смотрит немного вперёд по ходу
const CAM_PLAY = 7, CAM_START = 9, CAM_INTRO = 2;
const cam = { yaw: 0, pitch: .55, dist: CAM_PLAY, eff: CAM_PLAY, look: new THREE.Vector3(0, 1, 3), lead: new THREE.Vector3(), shake: 0, intro: false, introT: 0, introDur: CAM_INTRO, introK0: 0, introK: 1, mid: new THREE.Vector3(), holdLook: false, relLook: false, relT: 0, relDur: .8, relFrom: new THREE.Vector3() };   // v0.10.10: 9 только на первом старте; снятие holdLook за 0,8 с с ease-out
function releaseLook() {   // QA18-01: свайп ≥20 px или первый шаг — взгляд едет к питомцу за ~0,8 с, замедление в конце
  if (!cam.holdLook) return; cam.holdLook = false; cam.relLook = true; cam.relT = 0; cam.relDur = .8; cam.relFrom.copy(cam.look); }
function shake(a) { cam.shake = Math.min(.5, Math.max(cam.shake, a)); }
// ---------- окклюзия камеры (как в Roblox): деревья/кусты/камни между камерой и питомцем становятся полупрозрачными,
// а если камера «влезла» в крону/куст — плавно подъезжает ближе. Проверка дешёвая: отрезок камера→питомец против
// вертикальных цилиндров узлов (XZ-расстояние + высота отрезка в ближайшей точке), раз в 0,1 с, ~100 узлов.
// Прозрачность: инстанс прячем в основном InstancedMesh и рисуем в «призрачном» InstancedMesh своего типа
// (+1 draw call на тип только пока есть заслонители).
const OCC = { set: new Map(), t: 0, ghosts: {}, pull: 99, near: new Set() };
const ghostMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: .28, depthWrite: false });
const OCC_KINDS = n => n.k === 'tree' ? (n.alive ? [n.sub ? 'oak' : 'pine'] : null) : n.k === 'bush' ? (n.berry ? ['bush', 'berries'] : ['bush']) : n.k === 'rock' ? ['rock'] : null;
// v0.8: размеры по новым моделям художника — куст ниже и шире (0,52 × r 0,64), кроны выше (сосна с 1,56 м, дуб с 1,85 м), стволы тоньше.
// [радиус, высота, низ кроны]: ниже кроны заслоняет только ствол, его не прячем
const OCC_DIM = n => n.k === 'tree' ? (n.sub ? [1.22 * n.s * .85, 3.68 * n.s * .85, 1.85 * n.s * .85] : [1.16 * n.s * .85, 4.21 * n.s * .85, 1.56 * n.s * .85]) : n.k === 'bush' ? [.64 * (n.s || 1), .52 * (n.s || 1), 0] : [.55 * (n.s || 1), .6 * (n.s || 1), 0];
function ghost(k) { let g = OCC.ghosts[k]; if (!g) { g = OCC.ghosts[k] = new THREE.InstancedMesh(GEO[k](), ghostMat, 8); g.userData.key = k; g.frustumCulled = false; g.count = 0; g.renderOrder = 2; scene.add(g); } return g; }
function updOcclusion(dt, px, pz, cx, cy, cz) {
  if (!S || !NV.ims.pine) return; OCC.t -= dt;
  if (OCC.t <= 0) { OCC.t = .1; const want = new Set(), hideNear = OCC.near = new Set(); let pull = 99; const dx = cx - px, dz = cz - pz, L2 = dx * dx + dz * dz || 1, L = Math.sqrt(L2);
    const ccx = camera.position.x, ccz = camera.position.z, fx = px - ccx, fz = pz - ccz, fl = Math.hypot(fx, fz) || 1;
    for (const n of S.nodes) { const ks = OCC_KINDS(n); if (!ks) continue; const [R, H, CB] = OCC_DIM(n);
      // v0.8 (QA1-18): кусты/деревья у самой камеры (сбоку, в кадре) тоже становятся полупрозрачными
      //   совсем вплотную (≤ R + 0,9 м) — не рисуем вовсе: полупрозрачная крона во весь экран мешает больше, чем помогает
      { const ex = n.x - ccx, ez = n.z - ccz, ed = Math.hypot(ex, ez); if (ed < R + 1.6 && (ex * fx + ez * fz) / fl > -R) { want.add(n.id); if (ed < R + .9) hideNear.add(n.id); } }   // без continue: «подъезд» камеры (pull) ниже считаем и для близких
      const t = clamp(((n.x - px) * dx + (n.z - pz) * dz) / L2, 0, 1); if (t < .04) continue;   // за спиной питомца не трогаем
      const qx = px + dx * t - n.x, qz = pz + dz * t - n.z, d = Math.hypot(qx, qz); if (d > R + .25) continue;
      const y = 1.1 + (cy - 1.1) * t; if (y > H + .3 || (y < CB - .2 && d > .4)) continue; want.add(n.id);
      if (n.k !== 'rock' && Math.hypot(cx - n.x, cz - n.z) < R + .5 && cy < H + .8) pull = Math.min(pull, Math.max(3.2, t * cam.dist - R - .3));   // камера в кроне/кусте
    }
    OCC.pull = pull;
    for (const [id, o] of OCC.set) if (!want.has(id) || o.sig !== NV.sig.get(id) || o.ks.some(k => (NV.map.get(id) || {})[k] == null)) { OCC.set.delete(id); OCC.dirty = true; }
    if (OCC.dirty) { OCC.dirty = false; syncNodes(S, true); }
    for (const id of want) if (!OCC.set.has(id)) { const n = S.nodes.find(q => q.id === id), v = NV.map.get(id); if (!n || !v) continue;
      const ks = OCC_KINDS(n).filter(k => NV.ims[k]); if (ks.some(k => v[k] == null)) continue;   /* отсечён камерой — возьмём на следующем шаге */ OCC.set.set(id, { ks, m: ks.map(k => { const m = new THREE.Matrix4(); NV.ims[k].getMatrixAt(v[k], m); return m; }), sig: NV.sig.get(id) }); }
    for (const k in OCC.ghosts) { OCC.ghosts[k].count = 0; OCC.ghosts[k].visible = false; }
    for (const [id, o] of OCC.set) if (!hideNear.has(id)) o.ks.forEach((k, i) => { const g = ghost(k); if (g.count < 8) { g.setMatrixAt(g.count++, o.m[i]); g.instanceMatrix.needsUpdate = true; g.visible = true; } }); }
  for (const [id, o] of OCC.set) { const v = NV.map.get(id); if (v) for (const k of o.ks) if (v[k] != null) hideI(NV.ims[k], v[k]); }   // индекс берём свежий (инстансы упакованы)
}
function updCamera(dt, moveAmt) {
  const p = me(), fwd = Math.max(0, -readInput.iy); if (moveAmt > .2 && fwd > .3 && performance.now() - dragT > 1500) { let d = (p.face + Math.PI) - cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); cam.yaw += d * Math.min(1, dt * 1.5 * fwd); }
  if (moveAmt > .2) releaseLook();
  if (cam.intro) {   // v0.10.8: с 9 к 7 за ~2 с; если игрок двинулся раньше — доигрываем за 0,5 с
    if (moveAmt > .2 && !cam.introMove) { cam.introMove = true; cam.introK0 = Math.min(1, cam.introT / Math.max(.001, cam.introDur)); cam.introT = 0; cam.introDur = .5; }
    cam.introT += dt; const u = Math.min(1, cam.introT / cam.introDur), sm = u * u * (3 - 2 * u), k = cam.introK0 + (1 - cam.introK0) * sm;
    cam.dist = CAM_START + (CAM_PLAY - CAM_START) * k; cam.introK = k; if (k >= 1) { cam.dist = CAM_PLAY; cam.intro = false; cam.introK = 1; } }
  if (vfx.setFollow) vfx.setFollow(p);   // пак 0.6.4 (QA1-08): объём дождя следует за питомцем
  let tgt = Math.min(cam.dist, OCC.pull);
  // v0.8 (QA1-07): камера не уходит за стену тумана открытой зоны — подъезжает так, чтобы её точка была внутри (R − 0,7 м)
  { const OR = SIM.openR(S); if (OR < CFG.MAP) { const cpz = Math.cos(cam.pitch), ux = Math.sin(cam.yaw), uz = Math.cos(cam.yaw), Rm = OR - .7, b = p.x * ux + p.z * uz, c = p.x * p.x + p.z * p.z - Rm * Rm, D = b * b - c;
      { const dmax = D > 0 ? (-b + Math.sqrt(D)) / cpz : -1; if (dmax < tgt) tgt = Math.max(3.2, dmax);   // D ≤ 0: питомец за R − 0,7 и луч назад мимо зоны (в 0.8 этот случай пропускался — QA1-07)
        // v0.8.2 (QA1-07): у самого края места «за спиной» внутри зоны нет — плавно доворачиваем камеру внутрь (±60° от направления к центру), а не прижимаем к питомцу
        if (dmax < 6 && performance.now() - dragT > 1500) { const yc = Math.atan2(-p.x, -p.z), A = d => Math.atan2(Math.sin(d), Math.cos(d)), d1 = A(yc + 1.05 - cam.yaw), d2 = A(yc - 1.05 - cam.yaw), d = Math.abs(d1) < Math.abs(d2) ? d1 : d2;
          cam.yaw += d * Math.min(1, dt * 2.5 * (1 - Math.max(0, dmax) / 6)); } } } }
  cam.eff += (tgt - cam.eff) * (1 - Math.exp(-(tgt < cam.eff ? 6 : 2) * dt));   // подъезд быстрее, отъезд мягче
  const cp = Math.cos(cam.pitch);
  updOcclusion(dt, p.x, p.z, p.x + Math.sin(cam.yaw) * cp * cam.dist, 1.1 + Math.sin(cam.pitch) * cam.dist, p.z + Math.cos(cam.yaw) * cp * cam.dist);   // до _v: hideI портит общий _v
  _v.set(p.x + Math.sin(cam.yaw) * cp * cam.eff, 1.1 + Math.sin(cam.pitch) * cam.eff, p.z + Math.cos(cam.yaw) * cp * cam.eff);
  cam.lead.lerp(_s.set(p.vx, 0, p.vz).multiplyScalar(.28), 1 - Math.exp(-3 * dt));
  camera.position.lerp(_v, 1 - Math.exp(-8 * dt));
  _s.set(p.x + cam.lead.x, 1.05, p.z + cam.lead.z);
  if (cam.holdLook) cam.look.lerp(cam.mid, 1 - Math.exp(-10 * dt));
  else if (cam.relLook) { cam.relT += dt; const u = Math.min(1, cam.relT / Math.max(.001, cam.relDur)), k = 1 - (1 - u) * (1 - u); cam.look.lerpVectors(cam.relFrom, _s, k); if (u >= 1) cam.relLook = false; }
  else cam.look.lerp(_s, 1 - Math.exp(-10 * dt));
  if (cam.shake > .001) { const a = cam.shake * cam.shake, t = performance.now() * .05; camera.position.x += Math.sin(t * 1.7) * a * .35; camera.position.y += Math.sin(t * 2.3) * a * .25; cam.shake = Math.max(0, cam.shake - dt * 1.8); }
  camera.lookAt(cam.look);
}

// ---------- свет: день / закат / ночь ----------
const PAL = {
  day: { bg: new THREE.Color('#8fd3ff'), sky: new THREE.Color('#e4f4ff'), gnd: new THREE.Color('#88c45e'), sun: new THREE.Color('#fff1d6'), hI: 2.2, sI: 1.8, fn: 22, ff: 52 },
  dusk: { bg: new THREE.Color('#ffb48f'), sky: new THREE.Color('#ffd2b0'), gnd: new THREE.Color('#8a8a6a'), sun: new THREE.Color('#ffb070'), hI: 1.6, sI: 1.1, fn: 16, ff: 44 },
  night: { bg: new THREE.Color('#2a3570'), sky: new THREE.Color('#7d8fe8'), gnd: new THREE.Color('#34427a'), sun: new THREE.Color('#b4c2ff'), hI: 1.35, sI: .55, fn: 9, ff: 34 },
};
const cA = new THREE.Color();
const mixC = (n, k) => n < .5 ? cA.copy(PAL.day[k]).lerp(PAL.dusk[k], n * 2) : cA.copy(PAL.dusk[k]).lerp(PAL.night[k], (n - .5) * 2);
const mixN = (n, k) => n < .5 ? lerp(PAL.day[k], PAL.dusk[k], n * 2) : lerp(PAL.dusk[k], PAL.night[k], (n - .5) * 2);
function nightness() { if (!S || mode === 'menu') return 0; if (S.phase === 'night') return S.t > SIM.nightLen(S) - 3 ? 1 - (S.t - SIM.nightLen(S) + 3) / 6 : 1; if (S.dawnFlag && S.t < 3) return .5 - S.t / 6; return sstep(SIM.dayLen(S) - 8, SIM.dayLen(S), S.t); }
const FOG10 = new THREE.Color('#4d5f86'), RAINC = new THREE.Color('#6f7f99');
function applyLight(n, dt = .016) {
  // туман пака (пресеты night/soft/dense, спрайты-простыни) уже обновлён в vfx.update(); здесь смешиваем его дальность
  // с нашей светлой палитрой: в ясную ночь — наша палитра, в туман 10–12 — ближе к пресету пака, но светлее (мило-жутко, читаемо)
  fogFx.setNight(n); const wx = S && mode !== 'menu' ? S.wx : null, fz = wx ? (wx.fog || 0) * n : 0, rz = wx && wx.rain ? n : 0;
  const pNear = scene.fog.near, pFar = scene.fog.far;
  const bg = mixC(n, 'bg'); if (fz) bg.lerp(FOG10, fz * .55); if (rz) bg.lerp(RAINC, rz * .3);
  scene.background.copy(bg); scene.fog.color.copy(bg); scene.fog.near = lerp(mixN(n, 'fn'), pNear, fz); scene.fog.far = lerp(mixN(n, 'ff'), pFar + 2, fz);
  hemi.color.copy(mixC(n, 'sky')); hemi.groundColor.copy(mixC(n, 'gnd')); hemi.intensity = mixN(n, 'hI'); sun.color.copy(mixC(n, 'sun')); sun.intensity = mixN(n, 'sI');
  stars.material.opacity = sstep(.6, 1, n); fogWall.material.color.copy(scene.background).lerp(_c.set(0xffffff), .35 * (1 - n));
}
let lightRv = 8;
function animFire(dt) {
  const t = performance.now() * .001, fuel = S ? S.fire.fuel : 60, max = S ? SIM.fireMax(S) : 100, lv = S ? S.fire.lv : 1, on = fuel > 0, k = on ? .45 + .55 * Math.sqrt(fuel / max) : 0, big = lv === 3 ? 1.5 : lv === 2 ? 1.2 : 1;
  if (S && lv !== shownLv) { shownLv = lv; fireRing.visible = lv >= 2; if (lv >= 2) { fireRing.geometry = GEO['campfire_addon_' + lv](); fireRing.userData.key = 'campfire_addon_' + lv; } }
  const low = on && fuel / max < .15, flick = low ? (Math.sin(t * 20) > 0 ? 1 : .6) : 1;
  if (lv !== fireFx.level) fireFx.setLevel(lv); if (fireFx.lit !== on) fireFx.setLit(on); fireFx.setFuel(fuel / max);
  const LR = S ? SIM.lightR(S) : 8; lightRv += (LR - lightRv) * Math.min(1, dt * 3);
  // v0.8 (QA1-17): ореол больше не растёт с радиусом света (на ур. 3 был аддитивный билборд ~8 м — «столб» над костром)
  // QA2-09: когда враг у самого костра — ореол мягко приглушаем (×0,7), чтобы клубочек/мотылёк читались на фоне огня
  const foe = S && S.enemies.some(e => !e.dead && !e.leave && (e.k === 'mist' || e.k === 'moth') && e.x * e.x + e.z * e.z < 9); animFire.dim = (animFire.dim || 1) + ((foe ? .7 : 1) - (animFire.dim || 1)) * Math.min(1, dt * 4);
  applyCampfireHalo(glow, { level: lv, fuelK: k, on }); glow.scale.multiplyScalar(animFire.dim);   // пак 0.6.2: 2,2 / 2,7 / 3,2 м у пламени, depthTest, renderOrder −1
  FB.fire = Math.max(0, FB.fire - dt * 2.2);
  const n = nightness(); updPetLight(n, on, k); fireLight.intensity = on ? (1.2 + 28.8 * n) * k * flick * (1 + Math.sin(t * 17) * .06) * (1 + FB.fire * .6) + FB.fire * 3 : 0; fireLight.distance = lightRv * 1.9 + 2;
  const vis = lightRv > .2; safeDisc.visible = safeRing.visible = vis; if (vis) { safeDisc.scale.setScalar(lightRv); safeRing.scale.setScalar(lightRv); }
  safeRing.material.opacity = (.25 + .5 * n) * (low ? flick : 1); safeDisc.material.opacity = .35 + .65 * n;
  const OR = S ? SIM.openR(S) : 16; fogWall.scale.set(OR + .3, 1, OR + .3); fogWall.visible = OR < CFG.MAP;
}

// ---------- кадр ----------
const STEP = 1 / 60; let acc = 0, hudT = 0, tgtT = 0, target = null, actShown = '';
const ACT = { push: ['paw', 'Толкнуть'], fuel: ['fire', 'В костёр'], ignite: ['fire', 'В костёр'], deposit: ['chest', 'В сундук'], tree: ['axe', 'Рубить'], bush: ['berry', 'Собрать'], branch: ['stick', 'Подобрать'], stone: ['stone', 'Подобрать'], stump: ['cloth', 'Обыскать'], bench: ['bench', 'Верстак'], wake: ['wake', 'Держи: будить'], none: ['hand', 'Действие'] };
function updActBtn() { const k = target ? target.kind : 'none', full = !!(target && (target.full || target.closed)), key = k + (full ? ':full' : ''), b = $('bAct'); b.classList.remove('sleep'); if (key === actShown) return; actShown = key; ico(b.querySelector('.ico'), ACT[k][0]); b.querySelector('span').textContent = ACT[k][1]; b.classList.toggle('dim', k === 'none' || full); b.classList.toggle('full', full); }   // §15.1: полный костёр, §17: ночью без веток в рюкзаке — серая; v0.10.2: «В костёр» ночью не спит — ею кладут ветки
let actPulsed = false;
function maybePulseAct() {
  if (!S || mode !== 'play' || S.phase !== 'night') return;
  if (maybePulseAct.n === S.night) return;
  const p = me(); if (!p || p.sleep > 0 || p.rest > 0) return;
  if ((p.inv.stick || 0) <= 0 || Math.hypot(p.x, p.z) >= 2.9 || S.fire.fuel <= 0) return;
  const b = $('bAct'), span = b.querySelector('span');
  if (!span || span.textContent !== 'В костёр') return;
  maybePulseAct.n = S.night; actPulsed = true; b.classList.add('pulse'); setTimeout(() => b.classList.remove('pulse'), 2000);
}

function frame(dt) {
  sfx.update(dt); vfx.update(dt);
  if (mode === 'menu') { const a = performance.now() * .00006; camera.position.set(Math.sin(a) * 13, 6.5, Math.cos(a) * 13); camera.lookAt(0, 1.2, 0); applyLight(0, dt); animFire(dt); updWeather(dt); syncAudio(); if (S) { syncPlayers(S, dt); } return; }
  if (mode !== 'play') return;
  const moveAmt = readInput(); if (input.hold && me().cd <= 0 && cmdQ.length === 0) send({ t: 'act' });
  if (COOP && COOP.active()) { cmdQ.length = 0; COOP.frame(dt); handleEvents(); if (mode !== 'play') return; }   // кооп: мир с сервера, свой питомец — предсказание
  else { acc += dt; let n = 0; while (acc >= STEP && n < 5) { for (let k = 0; k < FAST; k++) { SIM.step(S, STEP, k ? [] : cmdQ.splice(0)); handleEvents(); if (mode !== 'play') return; } acc -= STEP; n++; } if (n >= 5) acc = 0; }
  if (S) { for (const n of S.nodes) if (NV.sig.get(n.id) !== nodeSig(n)) { syncNodes(S, true); break; } }   // v0.10.8: меш сразу следует за sim (пень, если alive=false), не ждёт события
  if ((frame.nsT = (frame.nsT || 0) - dt) <= 0) { frame.nsT = .2; const c = camera.position, q = camera.quaternion, cs = c.x.toFixed(1) + c.z.toFixed(1) + q.y.toFixed(2) + q.w.toFixed(2) + q.x.toFixed(2);
    syncNodes(S, cs !== frame.camSig); frame.camSig = cs; }   // страховка (узлы, изменённые не событием, отрастание, тесты) + пересборка при движении камеры
  if (SHAKE.size) { for (const [id, sh] of SHAKE) { if (sh - dt <= 0) SHAKE.delete(id); else SHAKE.set(id, sh - dt); } syncNodes(S, true); }
  updFlash(dt);
  syncPlayers(S, dt); syncEnemies(S, dt); updCamera(dt, moveAmt);
  if ((tgtT -= dt) <= 0) { tgtT = .08; target = SIM.context(S, PID); updActBtn(); }
  if (target && target.id != null) { const n = S.nodes.find(q => q.id === target.id); const dead = !n || ((target.kind === 'tree' || target.kind === 'branch' || target.kind === 'stone') && !n.alive) || (target.kind === 'bush' && !n.berry) || (target.kind === 'stump' && !n.loot);
    if (dead) { target = SIM.context(S, PID); updActBtn(); } }
  if (target && target.kind !== 'bench') { marker.visible = true; let tx = target.x, tz = target.z; if (target.kind === 'push') { const e = S.enemies.find(q => q.id === target.id); if (e) { tx = e.x; tz = e.z; } } marker.position.x = tx; marker.position.z = tz; marker.scale.setScalar((target.kind === 'fuel' ? 1.6 : target.kind === 'deposit' ? 1.2 : 1) * (1 + Math.sin(performance.now() * .008) * .06)); marker.material.color.set(target.kind === 'push' ? 0xff6b7f : 0xffffff); } else marker.visible = false;
  applyLight(nightness(), dt); animFire(dt); updWeather(dt); stars.position.copy(camera.position); syncAudio();
  { const p = me(), sp = Math.hypot(p.vx, p.vz); if (sp > 1.2 && (frame.stepT = (frame.stepT || 0) - dt * sp / 4.4) <= 0) { frame.stepT = .34; const r = Math.hypot(p.x, p.z); sfx.play('step', { surface: r < 2.6 ? 'stone' : 'grass' }); } }
  TUT.update(dt); msgTick(dt); updChestLock(dt); updAutoRings();
  if ((hudT -= dt) <= 0) { hudT = .1; updHUD(); if ($('sheet').classList.contains('on') && recipeSig() !== renderRecipes.sig) renderRecipes(); }
  maybePulseAct();
}

// ---------- экраны: ожидание / нет сервера, пауза, итог. Своего меню нет (v0.9) ----------
const OVS = ['netOv', 'pauseOv', 'overOv', 'winOv', 'loading'];
const only = id => { OVS.forEach(o => $(o).classList.toggle('hide', o !== id)); if (id === 'winOv' || id === 'overOv') { MSG.reset(); MSG.render(null); } };   // на экране итога слот текста пуст (кадр игры уже не крутится)
const UIK = { bAgain: 'start', bAgain2: 'start', bRestart: 'start', bNetSolo: 'start', bNetRetry: 'click', bResume: 'play' };
document.addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.disabled || b.closest('#acts')) return; sfx.play('ui', { kind: UIK[b.id] || 'click' }); }, true);
function startPlay(opts = {}) { goalReset(); mode = 'play'; acc = 0; only(null); $('hud').classList.remove('hide'); actShown = ''; lastMove = ''; updHUD.wsig = ''; updHUD(); joyHome(); const p = me(); if (opts.first !== false) { cam.yaw = 0; camera.position.set(p.x, 6, p.z + CAM_PLAY); cam.look.set(p.x, 1.1, p.z); startCam(); } else playCam(); clock.getDelta(); syncAudio(true); }
function setPause(on) { if (on && mode !== 'play') return; if (!on && mode !== 'pause') return; if (on) inputReset(); mode = on ? 'pause' : 'play'; $('pauseOv').classList.toggle('hide', !on); const solo = !!S && S.mode === 'solo'; $('bTutAgain').classList.toggle('hide', !solo); $('bRestart').classList.toggle('hide', !solo); input.hold = false; if (!on) clock.getDelta(); }
function goalReset() { Object.assign(GOAL, { fed: 0, dayKey: '', t: 0 }); MSG.reset(); updStars.n = undefined; craftMore = false; chestLockHint = false; chestLockPopped = false; setLockOpacity(0); chestLock.visible = false; if (chestLockMixer) chestLockMixer.stopAllAction(); CRAFT_NEW.shown = CRAFT_NEW.opened = CRAFT_NEW.afterTut = false; CRAFT_NEW.waitDay2 = true; actPulsed = false; maybePulseAct.n = 0; for (const id of ['bAct', 'bCraft', 'bEat']) $(id).classList.remove('pulse', 'beat'); $('eArrow').classList.remove('on'); $('tArrow').classList.add('hide'); $('bCraft').classList.remove('hide'); $('bCraftB').classList.add('hide'); }
function idle() { TUT.stop(false); mode = 'menu'; openCraft(false); $('hud').classList.add('hide'); if (S) { S.enemies = []; for (const [, v] of EV) dropEnemyView(v); EV.clear(); } }
// экран сети: kind = nosrv (нет ?server=) | wait (ждём игроков) | lost (связь потеряна) | err (сервер не ответил). Тексты — по-русски.
function showNet(kind, info = {}) {
  idle(); only('netOv'); const many = PLAYERS === 4 ? 'вчетвером' : 'вдвоём';
  const T = { nosrv: ['Игра ' + many + ' пока недоступна', 'Для игры ' + many + ' нужен сервер Тапышей, а он не подключён. Открой игру из меню Тапышей или сыграй соло.'],
    wait: ['Ждём игроков', 'В комнате ' + (info.n || 1) + ' из ' + PLAYERS + (info.code ? ' · комната ' + info.code : '') + '. Игра начнётся, когда соберутся все.'],
    err: ['Сервер не отвечает', 'Не удалось подключиться к игре ' + many + '. Проверь связь и попробуй ещё раз.'],
    lost: ['Связь потеряна', 'Комната закрыта или время на возврат вышло. Новую игру начни из меню Тапышей.'] }[kind] || ['', ''];
  if (info.msg) console.warn('net', kind, info.msg);   // техническая причина — только в консоль
  $('netT').textContent = T[0]; $('netS').textContent = T[1]; $('netOv').dataset.kind = kind;
  $('bNetRetry').classList.toggle('hide', kind !== 'err');
  $('bNetSolo').classList.toggle('hide', kind === 'wait' || kind === 'lost');   // ГД v0.6: после обрыва начатой игры — только из меню Тапышей; «Играть одному» — пока игра не началась
}
$('bNetRetry').onclick = () => { if (COOP) COOP.connect(); };
$('bNetSolo').onclick = () => { if (COOP) COOP.leave(); startSolo({ fallback_from: PLAYERS }); };
// поражение: костёр погас к рассвету. Соло — «Сыграть снова» (новый заход с ночи 1); кооп — новая игра из меню Тапышей
function gameOver(reason = 'fire_out') { clearToasts();
  mode = 'over'; input.hold = false; openCraft(false); const r = S.result || {}, n = r.night || S.night, solo = S.mode === 'solo';
  // v0.9.2 (QA9-02): restart / closed бывают на этом экране только из тестового крючка (в игре «Начать заново» сразу стартует новую игру, closed — уход со страницы без экрана)
  const cut = reason === 'restart' || reason === 'closed';
  $('overT').textContent = cut ? 'Игра прервана' : 'Костёр погас';
  $('overS').innerHTML = (cut ? (reason === 'restart' ? 'Нажато «Начать заново».<br>' : 'Страницу игры закрыли.<br>') : '') + `Ночь ${n} из ${CFG.MVP_NIGHTS} · пережито ночей: ${Math.max(0, n - 1)}<br><span class="coin">${IC.coin}</span> за игру: ${r.coins || 0}` + (solo ? '' : '<br>Новая игра — из меню Тапышей.');
  $('bAgain').classList.toggle('hide', !solo); only('overOv'); sessionEnd(false, reason);
}
// 6-я ночь позади — игра идёт дальше тем же лагерем (в коопе это делает сервер); после 12-й — победа
function stageWin() { const r = S.result || {};
  if (!r.mvpEnd) { if (S.mode === 'solo') { SIM.continueNextStage(S); /* v0.10.6: второй баннер «Этап пройден +100» ставится в очередь из события stageWin */ } return; }   // кооп: тост — по сообщению 'stage' (coop.js)
  clearToasts(); mode = 'over'; input.hold = false; openCraft(false); sfx.play('win'); const solo = S.mode === 'solo';
  $('winT').textContent = 'Все ' + CFG.MVP_NIGHTS + ' ночей пережиты!';
  $('winS').innerHTML = `Утро после ${r.night}-й ночи, костёр горит.<br>Этап пройден <span class="coin">${IC.coin}</span>+100<br><span class="coin">${IC.coin}</span> за игру: ${r.coins || 0}` + (solo ? '' : '<br>Новая игра — из меню Тапышей.');
  $('bAgain2').classList.toggle('hide', !solo); only('winOv'); updStars(); updGoal(true); sessionEnd(true, 'all_nights');
}
$('bAgain').onclick = () => startSolo(); $('bAgain2').onclick = () => startSolo();
$('bRestart').onclick = () => { if (!S || S.mode !== 'solo') return; sessionEnd(false, 'restart'); $('pauseOv').classList.add('hide'); startSolo(); };
// v0.8: «Повторить обучение» в паузе — подсказки первого дня запускаются заново прямо в текущем соло-заходе
$('bTutAgain').onclick = () => { try { localStorage.removeItem(TUT_KEY); } catch (_) {} setPause(false); TUT.stop(false); TUT.start(S.fire.fuel > 0); };
$('bResume').onclick = () => setPause(false);
document.querySelectorAll('.mute').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); setMute(!sfx.muted); })); setMute(sfx.muted);
document.addEventListener('visibilitychange', () => { if (document.hidden) { inputReset(); if (mode === 'play' && !(COOP && COOP.active())) setPause(true); } if (sfx._ctx) { if (document.hidden) sfx._ctx.suspend().catch(() => {}); else if (sfx.ready) sfx._ctx.resume().catch(() => {}); } });

// ---------- цикл, FPS, адаптивное качество ----------
const clock = new THREE.Clock(); let fpsAcc = 0, fpsN = 0, fps = 60, lowT = 0, hiT = 0; const dbg = $('dbg'); if (DEBUG) dbg.classList.remove('hide');
function loop() {
  requestAnimationFrame(loop); if (document.hidden) return; const raw = clock.getDelta(), dt = Math.min(.05, raw);
  frame(dt); updParts(dt); updFloats(dt); updBlobs(); renderer.render(scene, camera);
  fpsAcc += raw; fpsN++; if (fpsAcc >= .5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0;
    // v0.7: вниз быстрее, вверх осторожно (FPS > 55 восемь секунд → +0,1 до потолка). v0.9 (перф): порог «вниз» 30 → 40 FPS —
    //   на телефоне 30–40 FPS уже заметно дёргается; лучше чуть мягче картинка, но ровные кадры (пол — 0,75)
    // v0.9.1: при FPS < 25 разрешение снижается уже через 1 с и сразу на 0,3 (было: 2 с и 0,2) — от 1,35 до 0,75 за ~2 с, а не за ~6 с
    if (!NOADAPT && mode === 'play') { if (fps < 40) { lowT += fps < 25 ? 1 : .5; hiT = 0; } else { lowT = 0; hiT = fps > 55 ? hiT + .5 : 0; }
      if (lowT >= 2 && pixelRatio > .75) { pixelRatio = Math.max(.75, pixelRatio - (fps < 25 ? .3 : .2)); renderer.setPixelRatio(pixelRatio); resize(); lowT = 0; }
      if (hiT >= 8 && pixelRatio < PR_CAP) { pixelRatio = Math.min(PR_CAP, pixelRatio + .1); renderer.setPixelRatio(pixelRatio); resize(); hiT = 0; } }
    if (DEBUG) { const i = renderer.info.render; dbg.textContent = `FPS ${fps.toFixed(0)}  calls ${i.calls}  tris ${i.triangles}  px ${pixelRatio.toFixed(2)}  врагов ${S ? S.enemies.length : 0}  ×${FAST}`; } }
}
// API для тестов и отладки (только чтение/служебное)
window.__g = { scene, input, joyReset, inputReset, setPause, get joyId() { return joyId; }, get dragId() { return dragId; }, SIM, get S() { return S; }, get mode() { return mode; }, send, startSolo, showNet, hostLog, sessionEnd: qaSessionEnd, PLAYERS, VERSION, sfx, vfx, fireFx, setMute, renderer, camera, cam, quality: QUALITY, assets: ASSET_STATE, occ: OCC, get coop() { return COOP; }, get PID() { return PID; },
  teleport: (x, z) => { const p = me(); p.x = x; p.z = z; const cp = Math.cos(cam.pitch); camera.position.set(x + Math.sin(cam.yaw) * cp * cam.dist, 1.1 + Math.sin(cam.pitch) * cam.dist, z + Math.cos(cam.yaw) * cp * cam.dist); cam.look.set(x, 1.1, z); },
  look: (yaw, pitch) => { cam.yaw = yaw; if (pitch) cam.pitch = pitch; dragT = performance.now(); },
  screenBox: obj => { if (!obj) return null; const b = new THREE.Box3().setFromObject(obj), v = new THREE.Vector3(), pts = [b.min.x, b.max.x].flatMap(x => [b.min.y, b.max.y].flatMap(y => [b.min.z, b.max.z].map(z => [x, y, z])));
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, n = 0; for (const p of pts) { v.set(p[0], p[1], p[2]).project(camera); if (v.z > 1) continue; const x = (v.x * .5 + .5) * innerWidth, y = (-v.y * .5 + .5) * innerHeight; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); n++; }
    return n ? { left: x0, top: y0, right: x1, bottom: y1 } : null; },
  get autoRingFire() { return autoRingFire; }, get autoRingChest() { return autoRingChest; }, get chestMesh() { return camp.children.find(o => o.userData && o.userData.key === 'chest'); },
  startCam, playCam, startPlay, releaseLook, tut: TUT, goal: GOAL, updGoal, updStars, stageWin, CRAFT_NEW, get actPulsed() { return actPulsed; }, craftPick: () => craftPick(false), chestLock, updChestLock, get chestLockHint() { return chestLockHint; }, fb: FB, ch: CH, IC, startQaNight, hintLog, msg: MSG, stateCalc, msgTick, updCues, toastTest: (a, b) => toast(a, b), hintTest: t => MSG.say(t, { dur: 3, rate: 0 }), hintP: (t, d, w, pr, ok) => MSG.say(t, { dur: d, warn: w, prio: pr, ok, rate: 0 }), get hintQ() { return hintQ; }, floats, floatText, stats: () => ({ fps: Math.round(fps), calls: renderer.info.render.calls, tris: renderer.info.render.triangles, geos: renderer.info.memory.geometries, px: pixelRatio }), get target() { return target; }, setTarget: t => { target = t; }, enemyOnScreen, ready: false };

// подмена процедурных заглушек на GLB художника (js/assets.js): запекаем и меняем геометрию у инстансов, мешей лагеря и врагов.
// Нет url или файл не загрузился — остаётся заглушка. Один GLB может кормить несколько ключей (include/exclude).
async function loadStaticAssets() {
  const keys = Object.keys(ASSETS).filter(k => ASSETS[k] && ASSETS[k].url); if (!keys.length) return; const L = await getLoader(); const files = {};
  await Promise.all(keys.map(async k => { const a = ASSETS[k];
    try { const gltf = await (files[a.url] || (files[a.url] = L.loadAsync(vu(a.url))));
      if (a.keep) { let t = 0, calls = 0; gltf.scene.traverse(o => { if (o.isMesh) { calls++; t += (o.geometry.attributes.position ? o.geometry.attributes.position.count : 0) / 3; if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const m of ms) { m.transparent = true; if (k === 'autodrop_ring') m.depthWrite = false; } } } });
        KEEP[k] = { root: gltf.scene, clips: gltf.animations || [] }; ASSET_STATE.tris[k] = Math.round(t); ASSET_STATE.calls = { ...(ASSET_STATE.calls || {}), [k]: calls }; ASSET_STATE.loaded.push(k); return; }
      if (a.anim) { const c = CR[k] = prepCreature(gltf, a); let t = 0, calls = 0; c.root.traverse(o => { if (o.isMesh) { calls++; t += o.geometry.attributes.position.count / 3; } }); ASSET_STATE.tris[k] = Math.round(t); ASSET_STATE.calls = { ...(ASSET_STATE.calls || {}), [k]: calls }; ASSET_STATE.loaded.push(k); return; }
      const { geo, glow } = bakeObject(gltf.scene, a);
      ASSET_STATE.tris[k] = Math.round(geo.attributes.position.count / 3 + (glow ? glow.attributes.position.count / 3 : 0));
      const withGlow = m => { if (!glow || m.isInstancedMesh) return; let gm = m.children.find(c => c.userData.glow); if (!gm) { gm = new THREE.Mesh(glow, matGlow); gm.userData.glow = true; m.add(gm); } else gm.geometry = glow; };
      if (a.decor) for (const [x, z, ry] of a.decor) { const m = new THREE.Mesh(geo, matVC); m.position.set(x, 0, z); m.rotation.y = ry || 0; m.userData.key = k; camp.add(m); withGlow(m); }
      else { GEO[k] = () => geo; scene.traverse(o => { if (o.isMesh && o.userData.key === k) { o.geometry = geo; withGlow(o); } }); if (k.startsWith('campfire_addon')) RG[k.slice(-1)] = geo; }
      ASSET_STATE.loaded.push(k); } catch (e) { ASSET_STATE.failed.push(k); console.warn('asset', k, e.message); } }));
  attachKeepModels();
  // виды врагов, созданные до загрузки, пересоздаём уже с моделями
  for (const [, v] of EV) dropEnemyView(v); EV.clear();
}
// v0.9 (перф): прогрев шейдеров до игры — враги (скин-материал, мотыльки, глаза) и всё, что днём скрыто (ночные частицы):
//   иначе наступление ночи и первый выход врагов давали рывок 100–300 мс на компиляции
function prewarm() {
  try { const ids = []; for (const k of ['mist', 'crow', 'moose', 'moth']) { if (!CR[k] && !EG[k]) continue; const id = 'warm_' + k; const v = enemyView({ id, k, x: 0, z: 0, y: 0, ry: 0, st: 'idle' }); v.g.position.set(0, -40, 0); ids.push(id); }
    if (vfx._ensureFb) vfx._ensureFb();   // эффекты-«отклики» (искры рассвета/ночи, победы) создаются лениво — создаём заранее
    const hid = []; scene.traverse(o => { if (!o.visible) { hid.push(o); o.visible = true; } });   // скрытое днём (ночные частицы и т. п.) тоже компилируем
    renderer.compile(scene, camera); for (const o of hid) o.visible = false; renderer.render(scene, camera); for (const id of ids) { const v = EV.get(id); if (v) dropEnemyView(v); EV.delete(id); } }
  catch (e) { console.warn('prewarm', e.message); }
}
// API для кооп-модуля (грузится только с ?server=)
const API = { get msg() { return MSG; }, get S() { return S; }, setS: v => { S = v; }, get PID() { return PID; }, setPID: id => { PID = id; }, get mode() { return mode; }, setMode: m => { mode = m; }, get pet() { return pet; },
  initWorld, startPlay, startCam, playCam, only, toast, hint, showNet, idle, handleEvents, syncNodes, syncBuilds, sessionStart, sessionEnd, clearToasts, PLAYERS, PV, scene, camera, THREE, sfx, IC, me, input, setPause };
(async () => {
  idle(); only('loading'); loop();
  const coopP = NET && PLAYERS > 1 && !QA_NIGHT ? import('./coop.js?v=0.10.20') : null;
  const assetsP = loadStaticAssets().catch(e => console.warn('assets', e.message));
  try { await Promise.race([loadPet(pet), new Promise(r => setTimeout(r, 6000))]); } catch (e) { console.warn('pet', e.message); }
  await Promise.race([assetsP, new Promise(r => setTimeout(r, 8000))]); prewarm(); $('loading').classList.add('hide'); window.__g.ready = true;
  if (QA_NIGHT) return startQaNight(QA_NIGHT);
  if (PLAYERS === 1) return startSolo();
  if (!coopP) return showNet('nosrv');
  showNet('wait'); try { const m = await coopP; COOP = m.initCoop(API, NET, PLAYERS); window.__g.coopReady = true; } catch (e) { console.error('coop', e); showNet('err', { msg: e.message }); }
})();
