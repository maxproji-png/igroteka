// «99 ночей» — кооп-клиент (Colyseus). Грузится только при ?players=2|4 и ?server=ws://localhost…/127.0.0.1 (публичного сервера нет).
// v0.9: своего лобби нет. Игроков сводит хост (Тапыши): у всех одинаковые ?players и ?room=<id матча>; игра стартует сама, когда комната полна.
// Сервер авторитарен (тот же sim.js). Клиент шлёт команды; свой питомец — предсказание (SIM.moveP) с мягкой коррекцией,
// чужие питомцы и враги — интерполяция по буферу снимков (~120 мс назад). Мир (узлы, сундук, постройки, рюкзаки) — сообщением 'world'.
// v0.8.2: компактный дельта-протокол (js/netproto.js): snap/world несут только изменения; полное состояние — 'start'/'resync'.
import * as SIM from './sim.js?v=0.10.19';
import * as NP from './netproto.js?v=0.10.19';
const { PETS, STAGES } = SIM;
const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TEMPLATES = ['К костру!', 'Нужны ветки', 'Складываю в сундук', 'Беру ягоды', 'Лось справа', 'Нет сил, помоги!', 'Сейчас разожгу', 'Молодцы!'];
const PINGS = ['Сюда!'];
const RT_KEY = '99n_rt', NAME_KEY = '99n_name', CHAT_OFF = '99n_chat_off', INTERP = 120;

function loadLib() {
  if (window.Colyseus) return Promise.resolve(window.Colyseus);
  return new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'vendor/colyseus.js?v=0.16.22'; sc.onload = () => ok(window.Colyseus); sc.onerror = () => no(new Error('colyseus.js не загрузился')); document.head.appendChild(sc); });
}

export function initCoop(G, url, players) {
  const st = { client: null, room: null, lobby: null, active: false, started: false, snaps: [], enemies: new Map(), nodeMap: null, cur: null, wait: false, chat: [], muted: new Set(), unread: 0,
    chatOff: localStorage.getItem(CHAT_OFF) === '1', lastSend: 0, pendMove: null, tags: new Map(), bubbles: [], pings: [] };
  const Q = new URLSearchParams(location.search);
  const match = String(Q.get('room') || '').replace(/[^\w-]/g, '').slice(0, 40);   // id матча от хоста; нет — локальная очередь по числу игроков
  const myName = () => (Q.get('name') || localStorage.getItem(NAME_KEY) || PETS[G.pet].name).slice(0, 16);
  const nameOf = id => (G.S && G.S.players[id] && G.S.players[id].name) || (st.lobby && (st.lobby.players.find(p => p.id === id) || {}).name) || 'Игрок';
  const colorOf = id => (G.S && G.S.players[id] && G.S.players[id].color) || SIM.SLOT_COLORS[Math.max(0, st.lobby ? st.lobby.players.findIndex(p => p.id === id) : 0) % 4];

  async function client() { if (!st.client) { const C = await loadLib(); st.client = new C.Client(url); } return st.client; }
  // вход: одна комната на id матча и число игроков; старт — сервер, когда соберутся все
  async function connect() {
    G.showNet('wait', { n: 0 });
    try { const c = await client(); if (st.room) await leave(); attach(await c.joinOrCreate('night', { kind: 'match', match, players, pet: G.pet, name: myName() })); }
    catch (e) { G.showNet('err', { msg: String(e && e.message || e).slice(0, 80) }); }
  }
  async function leave() { const r = st.room; st.room = null; st.active = false; st.lobby = null; sessionStorage.removeItem(RT_KEY); hud(false); if (r) try { await r.leave(true); } catch (e) {} }

  function attach(room) {
    st.room = room; sessionStorage.setItem(RT_KEY, room.reconnectionToken);
    room.onMessage('lobby', m => { st.lobby = m; if (!st.active) G.showNet('wait', { n: m.players.length, code: m.match || m.code }); });
    room.onMessage('note', () => {});
    room.onMessage('start', m => begin(m.snap, 'start'));
    room.onMessage('stage', m => begin(m.snap, 'stage'));   // 6-я ночь позади: сервер продолжил игру тем же лагерем (ночи 7–12)
    room.onMessage('resync', m => { st.wait = false; begin(m.snap, 'resync'); st.chat = []; $('chatFeed').innerHTML = ''; for (const c of m.chat || []) addChat(c, true); });
    room.onMessage('snap', m => !st.wait && onSnap(m));
    room.onMessage('world', m => !st.wait && onWorld(m));
    room.onMessage('ev', evs => { if (!st.active || !G.S) return; for (const e of evs) { if (e.t === 'ping') onPing(e); } G.S.ev.push(...evs); });
    room.onMessage('chat', m => addChat(m));
    room.onMessage('chatErr', m => G.hint(m, { dur: 1.6, warn: true, hold: true }));
    room.onMessage('result', () => { sessionStorage.removeItem(RT_KEY); });
    room.onLeave(code => { if (st.room !== room) return; st.room = null;
      if (st.active && G.mode !== 'over' && code !== 1000 && code !== 4000) reconnect(room.reconnectionToken || sessionStorage.getItem(RT_KEY));
      else { const was = st.active; st.active = false; hud(false);
        if (was && G.mode !== 'over') { G.sessionEnd(false, 'connection_lost'); G.showNet('lost', { msg: 'комната закрыта сервером, код ' + code }); }   // QA8-03: штатная остановка сервера (4000/1000) — как обрыв
        else if (!was && G.mode === 'menu') G.showNet('err', { msg: 'комната закрылась' }); } });
  }
  async function reconnect(tok, tries = 6) {
    if (!tok) return false; if (st.active) G.hint('Связь пропала — переподключаемся…', 3, true);
    for (let i = 0; i < tries; i++) { try { const c = await client(); const r = await c.reconnect(tok); st.wait = true; attach(r); r.send('resync'); return true; } catch (e) { await new Promise(r => setTimeout(r, 800 + i * 700)); } }
    sessionStorage.removeItem(RT_KEY); const was = st.active; st.active = false; hud(false); if (was) { G.sessionEnd(false, 'connection_lost'); G.showNet('lost'); } return false;
  }

  // ---------- старт / снимки ----------
  function begin(snap, why) {
    const cont = why === 'stage';
    if (cont && G.S && G.S.ev.length) G.handleEvents();   // QA8-01: в том же тике сервер прислал 'ev' (рассвет ночи 6, stageWin) и 'stage' — разбираем их до замены мира
    const s = SIM.deserialize(snap); G.setPID(st.room.sessionId); G.initWorld(s); s.timeScale = 1; st.snaps = []; st.enemies.clear(); st.nodeMap = new Map(s.nodes.map(n => [n.id, n])); st.cur = NP.makeCur(s);
    for (const e of s.enemies) st.enemies.set(e.id, e);
    const keepBn = cont ? G.msg.banner : null, keepBq = cont && G.msg.bnQ ? G.msg.bnQ.slice() : null;   // баннеры утра переживают пересборку мира
    st.active = true; G.startPlay({ first: why === 'start' }); if (keepBn) G.msg.banner = keepBn; if (keepBq) G.msg.bnQ = keepBq; hud(true); for (const [, t] of st.tags) t.parent && t.parent.remove(t); st.tags.clear();
    const n = Object.keys(s.players).length;
    if (cont) { /* v0.10.6: очередь баннеров («Ночь 6 пережита», затем «Этап пройден +100») уже собрана в handleEvents */ }
    else if (!st.started) { G.clearToasts(); }
    if (!st.started) { st.started = true; G.sessionStart('coop', n, { room: match || (st.lobby && st.lobby.code) || '' }); }
  }
  function onSnap(m) {
    const S = G.S; if (!st.active || !S || !st.cur) return; const fr = NP.applySnap(st.cur, m); st.snaps.push({ at: performance.now(), p: fr.p, e: fr.e }); if (st.snaps.length > 30) st.snaps.shift();
    S.t = m.t / 100; S.phase = NP.PH[m.ph]; S.fire.fuel = m.f / 10; if (m.n != null) S.night = m.n; if (m.lv != null) S.fire.lv = m.lv; if (m.wx) S.wx = m.wx; if (m.res) S.result = m.res;
    if (m.nf != null) S.n1Floor = m.nf ? 1 : 0; if (m.fd != null) S.n1Fed = m.fd ? 1 : 0;   // v0.10.14 QA22-01
    for (const [i, r] of st.cur.s) { const p = S.players[st.cur.slots[i]]; if (!p) continue; const o = NP.slowOf(r); p.str = o.str; p.hunger = o.hunger; p.sleep = o.sleep; p.flash.on = o.flash; p.away = o.away; p.rest = o.rest; if (o.duskN2) { p.duskN2 = 1; if (!(p.duskN2At > 0)) p.duskN2At = o.duskN2At || 0; } }   // v0.10.16/17 QA24-01 / QA25-01: не затирать локальный показ нулём из снимка
    for (const [id, a] of fr.p) { const p = S.players[id]; if (!p) continue; p.swing = a[5]; p.cd = a[6];
      if (id === G.PID) { const dx = a[0] - p.x, dz = a[1] - p.z, err = Math.hypot(dx, dz), moving = Math.hypot(p.in.x, p.in.z) > .1;   // мягкая коррекция предсказания — по «текущей» строке каждый снимок
        if (err > 2.5 || p.sleep > 0 || p.rest > 0) { p.x = a[0]; p.z = a[1]; } else { const k = moving ? .06 : .3; p.x += dx * k; p.z += dz * k; } } }
    // состав врагов — по «текущим» строкам (позиции интерполируются в frame)
    for (const [id, r] of st.cur.m) { const o = NP.metaOf(r), f = fr.e.get(id); let e = st.enemies.get(id);
      if (!e) { e = { id, k: o.k, x: f ? f[0] : 0, z: f ? f[1] : 0, y: f ? f[2] : 0, ry: f ? f[3] : 0, hp: 1, st: o.st, dead: 0, leave: false, tt: 0, cd: 0, lit: 0, held: 0 }; st.enemies.set(id, e); }
      e.st = o.st; e.dead = o.dead; e.leave = o.leave; }
    for (const id of [...st.enemies.keys()]) if (!st.cur.m.has(id)) st.enemies.delete(id);
    S.enemies = [...st.enemies.values()];
  }
  function onWorld(w) {
    const S = G.S; if (!st.active || !S || !st.cur) return; NP.applyWorld(S, st.nodeMap, st.cur.slots, w);
    G.syncNodes(S); G.syncBuilds(S);
  }
  // интерполяция: рендерим мир на INTERP мс в прошлом (кадры уже полные — дополнены из «текущих» строк)
  function interp() {
    const S = G.S, A = st.snaps; if (A.length < 1) return; const rt = performance.now() - INTERP; let i = A.length - 1; while (i > 0 && A[i - 1].at > rt) i--;
    const b = A[i], a = A[Math.max(0, i - 1)], k = b === a ? 1 : Math.min(1, Math.max(0, (rt - a.at) / (b.at - a.at || 1)));
    const ang = (x, y) => { let d = y - x; d = Math.atan2(Math.sin(d), Math.cos(d)); return x + d * k; };
    for (const [id, q] of b.p) { if (id === G.PID) continue; const p = S.players[id]; if (!p) continue; const o = a.p.get(id) || q;
      p.x = o[0] + (q[0] - o[0]) * k; p.z = o[1] + (q[1] - o[1]) * k; p.face = ang(o[2], q[2]); p.vx = q[3]; p.vz = q[4]; }
    for (const [id, q] of b.e) { const e = st.enemies.get(id); if (!e) continue; const o = a.e.get(id) || q; e.x = o[0] + (q[0] - o[0]) * k; e.z = o[1] + (q[1] - o[1]) * k; e.y = o[2] + (q[2] - o[2]) * k; e.ry = ang(o[3], q[3]); }
  }
  function frame(dt) {
    const S = G.S, p = S.players[G.PID]; S.t += dt;   // таймер тикает между снимками
    if (st.pendMove && performance.now() - st.lastSend > 66) flushMove();
    if (p && p.sleep <= 0 && p.rest <= 0 && !p.away) SIM.moveP(S, p, dt); else if (p) { p.vx = p.vz = 0; }
    interp(); tagsAndBubbles(dt);
  }
  function flushMove() { const m = st.pendMove; st.pendMove = null; st.lastSend = performance.now(); st.room && st.room.send('cmd', m); }
  function send(c) {
    if (!st.room) return; if (c.t === 'move') { const p = G.S.players[G.PID]; if (p) { const l = Math.hypot(c.x, c.z); p.in.x = l > 1 ? c.x / l : c.x; p.in.z = l > 1 ? c.z / l : c.z; } st.pendMove = { t: 'move', x: c.x, z: c.z }; if (performance.now() - st.lastSend > 66) flushMove(); return; }
    if (c.t === 'act') { const p = G.S.players[G.PID]; if (p && p.cd > 0) return; if (p) p.cd = .25; }   // не спамим: сервер всё равно проверит
    st.room.send('cmd', { ...c, pid: undefined });
  }

  // ---------- таблички, пузыри чата, пинги ----------
  function textSprite(text, color, big = false) {
    const c = document.createElement('canvas'), x = c.getContext('2d'), fs = big ? 30 : 34; x.font = `900 ${fs}px Nunito, sans-serif`;
    const lines = big ? wrap(x, text, 360) : [text]; const w = Math.min(420, Math.max(...lines.map(l => x.measureText(l).width)) + 36), h = lines.length * (fs + 8) + 20;
    c.width = w; c.height = h; x.font = `900 ${fs}px Nunito, sans-serif`; x.fillStyle = big ? 'rgba(255,255,255,.95)' : color; rr(x, 2, 2, w - 4, h - 4, 18); x.fill();
    if (big) { x.strokeStyle = color; x.lineWidth = 4; x.stroke(); } x.fillStyle = big ? '#33405a' : '#fff'; x.textBaseline = 'middle'; x.textAlign = 'center'; lines.forEach((l, i) => x.fillText(l, w / 2, 10 + (fs + 8) * (i + .5)));
    const tex = new G.THREE.CanvasTexture(c); tex.colorSpace = G.THREE.SRGBColorSpace; const sp = new G.THREE.Sprite(new G.THREE.SpriteMaterial({ map: tex, depthTest: false, fog: false, transparent: true }));
    sp.renderOrder = 10; const sc = big ? .0062 : .0052; sp.scale.set(w * sc, h * sc, 1); return sp;
  }
  function wrap(x, t, max) { const out = []; let line = ''; for (const w of t.split(' ')) { const tt = line ? line + ' ' + w : w; if (x.measureText(tt).width > max && line) { out.push(line); line = w; } else line = tt; } if (line) out.push(line); return out.slice(0, 3); }
  function rr(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
  function tagsAndBubbles(dt) {
    const S = G.S; for (const p of Object.values(S.players)) { const v = G.PV.get(p.id); if (!v) continue; let t = st.tags.get(p.id);
      if (!t) { t = textSprite(p.name + (p.id === G.PID ? ' (ты)' : ''), p.color); t.position.y = 2.15; v.g.add(t); st.tags.set(p.id, t); }
      t.material.opacity = p.away ? .45 : 1; }
    for (const b of st.bubbles) { b.t -= dt; b.sp.material.opacity = Math.min(1, b.t * 2); } st.bubbles = st.bubbles.filter(b => { if (b.t > 0) return true; b.sp.parent && b.sp.parent.remove(b.sp); return false; });
    for (const q of st.pings) { q.t -= dt; q.g.scale.setScalar(1 + Math.sin(performance.now() * .01) * .1); q.g.children.forEach(c => c.material.opacity = Math.min(1, q.t)); }
    st.pings = st.pings.filter(q => { if (q.t > 0) return true; G.scene.remove(q.g); return false; });
  }
  function bubble(id, text) { const v = G.PV.get(id); if (!v) return; for (const b of st.bubbles) if (b.id === id) b.t = 0; const sp = textSprite(text, colorOf(id), true); sp.position.y = 2.95; v.g.add(sp); st.bubbles.push({ id, sp, t: 2.8 }); }
  function onPing(e) {
    const T = G.THREE, col = new T.Color(colorOf(e.pid)), g = new T.Group();
    const ring = new T.Mesh(new T.RingGeometry(.55, .78, 24).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: col, transparent: true, depthWrite: false, fog: false })); ring.position.y = .06;
    const pole = new T.Mesh(new T.CylinderGeometry(.06, .06, 2.6, 6), new T.MeshBasicMaterial({ color: col, transparent: true, depthWrite: false, fog: false })); pole.position.y = 1.3;
    g.add(ring, pole); g.position.set(e.x, 0, e.z); G.scene.add(g); st.pings.push({ g, t: 4 });
    G.hint(nameOf(e.pid) + ': ' + (PINGS[e.msg] || PINGS[0]), 2.2); G.sfx.play('ping');
  }

  // ---------- чат (текст фильтрует и маскирует сервер; клиент рисует только то, что пришло) ----------
  $('chatTpl').innerHTML = TEMPLATES.map((t, i) => `<button data-tpl="${i}">${t}</button>`).join('');
  $('chatTpl').onclick = e => { const b = e.target.closest('button'); if (b && st.room) st.room.send('chat', { tpl: +b.dataset.tpl }); };
  const sendText = () => { const v = $('chatIn').value.trim(); if (!v || !st.room) return; st.room.send('chat', { text: v.slice(0, 80) }); $('chatIn').value = ''; };
  $('chatSend').onclick = sendText; $('chatIn').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') sendText(); }); $('chatIn').addEventListener('keyup', e => e.stopPropagation());
  $('bChat').onclick = () => { const on = $('chatPanel').classList.toggle('hide'); st.unread = 0; badge(); if (!on) {} };
  $('chatClose').onclick = () => $('chatPanel').classList.add('hide');
  $('chatOff').checked = st.chatOff; $('chatOff').onchange = e => { st.chatOff = e.target.checked; localStorage.setItem(CHAT_OFF, st.chatOff ? '1' : '0'); $('chatFeed').classList.toggle('hide', st.chatOff); };
  $('chatFeed').classList.toggle('hide', st.chatOff);
  $('chatFeed').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.mute) { st.muted.add(b.dataset.mute); G.hint('Игрок заглушён (пинги остаются)', 1.6); } if (b.dataset.rep && st.room) { st.room.send('report', { id: +b.dataset.rep }); G.hint('Жалоба отправлена', 1.6); } };
  $('bPing').onclick = () => send({ t: 'ping', msg: 0 });
  function badge() { const n = $('bChat').querySelector('.n'); n.textContent = st.unread; n.classList.toggle('hide', !st.unread); }
  function addChat(m, silent) {
    if (st.muted.has(m.from) || st.chatOff) return; st.chat.push(m); const mine = st.room && m.from === st.room.sessionId;
    const el = document.createElement('p'); el.style.setProperty('--c', colorOf(m.from)); el.innerHTML = `<b>${esc(nameOf(m.from))}:</b> ${esc(m.text)}` + (mine ? '' : ` <button class="mini" data-mute="${esc(m.from)}" title="Заглушить">🔇</button><button class="mini" data-rep="${m.id}" title="Пожаловаться">⚑</button>`);
    $('chatFeed').appendChild(el); while ($('chatFeed').children.length > 50) $('chatFeed').firstChild.remove(); $('chatFeed').scrollTop = 1e6;
    if (!silent) { bubble(m.from, m.text); if ($('chatPanel').classList.contains('hide') && !mine) { st.unread++; badge(); } G.sfx.play('chat'); }
  }
  function hud(on) { $('bChat').classList.toggle('hide', !on); $('bPing').classList.toggle('hide', !on); if (!on) $('chatPanel').classList.add('hide'); }

  // ---------- автозапуск: переподключение после перезагрузки страницы, иначе вход в матч ----------
  (async () => { const tok = sessionStorage.getItem(RT_KEY); if (tok) { if (await reconnect(tok, 2)) return; } connect(); })();

  function noteDuskN2(at) { if (st.room && st.active) st.room.send('duskN2', { at: +at || 0 }); }   // v0.10.17 QA25-01: факт первого показа — на сервер, resync не сбрасывает
  return { active: () => st.active && !!st.room, send, noteDuskN2, frame, state: st, leave, connect, get room() { return st.room; } };
}
