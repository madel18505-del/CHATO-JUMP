/* =====================================================================
   CHATO JUMP  -  an endless runner starring the CHATO biscuit
   Vanilla JS + HTML5 Canvas. No dependencies, no network, no assets.
   ===================================================================== */
(() => {
'use strict';

/* ---------------------------------------------------------------------
   0. CONFIG
   --------------------------------------------------------------------- */
const CFG = {
  baseH: 640,            // design height (logical px)
  minW: 360,             // narrowest logical width (phones in portrait)
  maxW: 800,             // widest logical width (desktop / landscape)
  groundRatio: 0.74,     // ground line as a fraction of canvas height
  gravity: 2600,         // px/s^2
  jumpVelocity: 930,     // px/s  (peak ~166px, air time ~0.72s)
  startSpeed: 380,       // px/s
  maxSpeed: 820,
  speedPerPoint: 0.3,    // speed gained per score point
  scoreDivisor: 30,      // distance px per score point
  bonusPoints: 20,       // points per chocolate
  dayCycleSeconds: 80,   // full day -> night -> day
  milestone: 100,        // ping + HUD pulse every N points
  firstObstacleDelay: 560,
  jumpBuffer: 0.12       // seconds a early tap is remembered
};

/* Optional: use your real CHATO artwork instead of the built-in vector
   mascot. Put the files in /assets, then set USE_CUSTOM_ART = true.
   See README.md for the exact file requirements. */
const USE_CUSTOM_ART = false;
const ART = {
  runSheet: { src: 'assets/chato-run.png', frames: 8 },  // 8 equal-width frames in one row
  jump: 'assets/chato-jump.png',
  idle: 'assets/chato-idle.png',
  logo: 'assets/chato-logo.png'
};

const INK = '#2a150b';
const FONT = '"Arial Rounded MT Bold","Trebuchet MS",system-ui,sans-serif';
const STORE_BEST = 'chatoJump.best';
const STORE_MUTE = 'chatoJump.muted';

/* ---------------------------------------------------------------------
   1. HELPERS
   --------------------------------------------------------------------- */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const mod = (a, n) => ((a % n) + n) % n;
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
};

const rgbCache = {};
function rgb(hex) {
  let c = rgbCache[hex];
  if (!c) { const n = parseInt(hex.slice(1), 16); c = rgbCache[hex] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  return c;
}
function mix(a, b, t) {
  const A = rgb(a), B = rgb(b);
  return 'rgb(' + ((A[0] + (B[0] - A[0]) * t) | 0) + ',' + ((A[1] + (B[1] - A[1]) * t) | 0) + ',' + ((A[2] + (B[2] - A[2]) * t) | 0) + ')';
}
const pad5 = n => String(n).padStart(5, '0');

/* ---------------------------------------------------------------------
   2. DOM
   --------------------------------------------------------------------- */
const $ = id => document.getElementById(id);
const app = $('app');
const canvas = $('game');
const c = canvas.getContext('2d', { alpha: false });
const el = {
  score: $('score'), hiscore: $('hiscore'), startBest: $('start-best'),
  finalScore: $('final-score'), finalBest: $('final-best'), newBest: $('new-best'),
  mute: $('btn-mute'), play: $('btn-play'), again: $('btn-again'), resume: $('btn-resume'),
  hudScore: document.querySelector('.hud-score'), logoSlot: $('logo-slot')
};

/* ---------------------------------------------------------------------
   3. SOUND  (Web Audio, fully synthesised - no audio files)
   --------------------------------------------------------------------- */
const Sound = (() => {
  let ctx = null, master = null, musicBus = null, sfxBus = null, noiseBuf = null;
  let muted = store.get(STORE_MUTE, '0') === '1';
  let musicOn = false, timer = null, step = 0, nextT = 0;
  const SPB = 0.19; // seconds per 8th note
  const LEAD = [76,79,81,79,76,74,72,0,  74,76,79,76,74,72,74,0,  76,79,81,84,81,79,76,0,  79,76,74,76,72,0,72,0];
  const ROOTS = [48, 43, 45, 41];
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  function init() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { ctx = new AC(); } catch (e) { ctx = null; return; }
      master = ctx.createGain(); master.gain.value = muted ? 0 : 1; master.connect(ctx.destination);
      musicBus = ctx.createGain(); musicBus.gain.value = 0.5; musicBus.connect(master);
      sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master);
      const len = (ctx.sampleRate * 0.5) | 0;
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
  }

  function tone(freq, t, dur, type, vol, bus, slideTo) {
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(bus || sfxBus);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(t, dur, vol, bus, hp) {
    if (!ctx) return;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = hp || 1000;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(bus || sfxBus);
    s.start(t); s.stop(t + dur + 0.02);
  }

  function playStep(s, t) {
    const lead = LEAD[s];
    if (lead) tone(mtof(lead), t, SPB * 0.9, 'square', 0.09, musicBus);
    const r = ROOTS[s >> 3], p = s & 7;
    if (p === 0 || p === 4) { tone(mtof(r), t, SPB * 1.6, 'triangle', 0.32, musicBus); tone(130, t, 0.12, 'sine', 0.3, musicBus, 45); }
    else if (p === 2 || p === 6) tone(mtof(r + 7), t, SPB * 0.8, 'triangle', 0.2, musicBus);
    if (p & 1) noise(t, 0.04, 0.05, musicBus, 7000);
  }
  function schedule() {
    if (!ctx) return;
    while (nextT < ctx.currentTime + 0.25) { playStep(step, nextT); step = (step + 1) % 32; nextT += SPB; }
  }

  return {
    get muted() { return muted; },
    unlock: init,
    startMusic() {
      init(); if (!ctx || musicOn) return;
      musicOn = true; step = 0; nextT = ctx.currentTime + 0.05; schedule();
      timer = setInterval(schedule, 60);
    },
    stopMusic() { musicOn = false; if (timer) { clearInterval(timer); timer = null; } },
    setMuted(m) {
      muted = m; store.set(STORE_MUTE, m ? '1' : '0');
      if (master) master.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, 0.02);
    },
    suspend() { if (ctx && ctx.state === 'running') ctx.suspend(); },
    resume() { if (ctx && ctx.state === 'suspended') ctx.resume(); },
    jump() { if (ctx) tone(300, ctx.currentTime, 0.17, 'square', 0.22, sfxBus, 720); },
    collect() { if (!ctx) return; const t = ctx.currentTime; tone(880, t, 0.08, 'triangle', 0.3); tone(1320, t + 0.07, 0.14, 'triangle', 0.3); },
    ping() { if (!ctx) return; const t = ctx.currentTime; tone(660, t, 0.08, 'square', 0.14); tone(990, t + 0.08, 0.12, 'square', 0.14); },
    hit() { if (!ctx) return; const t = ctx.currentTime; noise(t, 0.35, 0.5, sfxBus, 400); tone(240, t, 0.4, 'sawtooth', 0.3, sfxBus, 50); },
    over() { if (!ctx) return; const t = ctx.currentTime + 0.25; [523, 440, 349, 262].forEach((f, i) => tone(f, t + i * 0.16, 0.2, 'triangle', 0.28)); }
  };
})();

/* ---------------------------------------------------------------------
   4. OPTIONAL CUSTOM ART
   --------------------------------------------------------------------- */
const art = { run: null, jump: null, idle: null };
function loadImage(src, cb) { const i = new Image(); i.onload = () => cb(i); i.onerror = () => cb(null); i.src = src; }
if (USE_CUSTOM_ART) {
  loadImage(ART.runSheet.src, i => { art.run = i; });
  loadImage(ART.jump, i => { art.jump = i; });
  loadImage(ART.idle, i => { art.idle = i; });
  loadImage(ART.logo, i => {
    if (!i) return;
    el.logoSlot.innerHTML = '';
    i.className = 'logo-img'; i.alt = 'CHATO';
    el.logoSlot.appendChild(i);
  });
}

/* ---------------------------------------------------------------------
   5. STATE
   --------------------------------------------------------------------- */
let W = 360, H = 640, scale = 1, groundY = 474;
let mode = 'start';           // start | playing | paused | over
let pausedFrom = 'playing';
let scoreF = 0, shownScore = -1, lastMilestone = 0;
let best = parseInt(store.get(STORE_BEST, '0'), 10) || 0;
let speed = CFG.startSpeed;
let distToNext = CFG.firstObstacleDelay;
let clock = 0, dayPhase = 0, nw = 0;      // nw = "night weight" 0..1
let shake = 0, flash = 0, overAt = 0, newBest = false;
let groundX = 0, farX = 0, midX = 0, treeX = 0, cloudX = 0;
let overTimer = 0;

const player = { x: 90, y: 0, vy: 0, onGround: true, phase: 0, rot: 0, dx: 0, vx: 0, dead: false, buffer: 0, dust: 0 };
const obstacles = [];
const bonuses = [];
const parts = [];

const stars = Array.from({ length: 40 }, (_, i) => ({ x: hash(i + 1), y: hash(i + 50) * 0.55, r: 1 + hash(i + 90) * 1.6, tw: hash(i + 130) * 6 }));
const clouds = Array.from({ length: 6 }, (_, i) => ({ x: i * 190 + hash(i + 7) * 80, y: 0.06 + hash(i + 20) * 0.22, s: 0.7 + hash(i + 33) * 0.7, v: 0.6 + hash(i + 44) * 0.8 }));

/* ---------------------------------------------------------------------
   6. RESIZE  (fit any phone / desktop; logical units keep gameplay equal)
   --------------------------------------------------------------------- */
function resize() {
  const vw = window.innerWidth, vh = window.innerHeight;
  let s = vh / CFG.baseH;
  if (vw / s < CFG.minW) s = vw / CFG.minW;
  W = Math.min(vw / s, CFG.maxW);
  H = vh / s;
  scale = s;
  const cssW = Math.round(W * s);
  app.style.width = cssW + 'px';
  app.style.height = vh + 'px';
  app.style.setProperty('--u', s + 'px');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(vh * dpr);
  groundY = Math.round(H * CFG.groundRatio);
  player.x = clamp(W * 0.2, 64, 150);
}

/* ---------------------------------------------------------------------
   7. PARTICLES
   --------------------------------------------------------------------- */
const CRUMBS = ['#e5a04b', '#c47a2c', '#6b3a24', '#f3c27a', '#8a4f1e'];
function emit(p) { if (parts.length < 160) parts.push(p); }
function crumbs(x, y, n, o) {
  o = o || {};
  for (let i = 0; i < n; i++) {
    emit({
      kind: 'crumb', x, y,
      vx: (o.vx || 0) + rand(-1, 1) * (o.spread || 110),
      vy: -rand(40, o.up || 200),
      g: 900, life: rand(0.35, 0.7), max: 0.7,
      size: rand(2.5, o.size || 5), rot: rand(0, 6), vr: rand(-9, 9),
      color: CRUMBS[(Math.random() * CRUMBS.length) | 0]
    });
  }
}
function sparkles(x, y, n) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand(0, 0.5), v = rand(70, 170);
    emit({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 120, life: rand(0.3, 0.55), max: 0.55, size: rand(3, 6), rot: 0, vr: 0, color: Math.random() < 0.5 ? '#ffe27a' : '#fff6c9' });
  }
}
function floatText(x, y, text) {
  emit({ kind: 'text', x, y, vx: 0, vy: -70, g: 0, life: 0.8, max: 0.8, size: 20, rot: 0, vr: 0, color: '#fff1d6', text });
}
function updateParticles(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life -= dt;
    if (p.life <= 0) { parts.splice(i, 1); continue; }
    p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
  }
}

/* ---------------------------------------------------------------------
   8. GAME LOGIC
   --------------------------------------------------------------------- */
function setMode(m) { mode = m; app.dataset.mode = m; }

function resetGame() {
  obstacles.length = 0; bonuses.length = 0; parts.length = 0;
  scoreF = 0; shownScore = -1; lastMilestone = 0;
  speed = CFG.startSpeed; distToNext = CFG.firstObstacleDelay;
  shake = 0; flash = 0; newBest = false;
  Object.assign(player, { y: 0, vy: 0, onGround: true, phase: 0, rot: 0, dx: 0, vx: 0, dead: false, buffer: 0, dust: 0 });
  updateHud(true);
}

function startGame() {
  Sound.unlock();
  resetGame();
  setMode('playing');
  Sound.startMusic();
}

function endGame() {
  setMode('over');
  overAt = performance.now();
  player.dead = true; player.onGround = false; player.vy = 520; player.vx = -190; player.dust = 0;
  shake = 0.4; flash = 0.55;
  crumbs(player.x, groundY - player.y - 40, 26, { spread: 260, up: 520, size: 7 });
  const final = Math.floor(scoreF);
  newBest = final > best;
  if (newBest) { best = final; store.set(STORE_BEST, String(best)); }
  el.finalScore.textContent = final;
  el.finalBest.textContent = best;
  el.newBest.classList.toggle('hidden', !newBest);
  el.hiscore.textContent = pad5(best);
  el.startBest.textContent = best;
  Sound.stopMusic(); Sound.hit(); Sound.over();
}

function pauseGame() {
  if (mode !== 'playing') return;
  pausedFrom = mode; setMode('paused'); Sound.suspend();
}
function resumeGame() {
  if (mode !== 'paused') return;
  setMode(pausedFrom); Sound.resume();
  lastTs = 0;
}

function tryJump() {
  if (mode !== 'playing' || player.dead) return;
  if (player.onGround) doJump(); else player.buffer = CFG.jumpBuffer;
}
function doJump() {
  player.vy = CFG.jumpVelocity; player.onGround = false; player.buffer = 0;
  Sound.jump();
  crumbs(player.x - 8, groundY - 2, 9, { spread: 90, up: 170, vx: -speed * 0.25 });
}

/* ---- obstacles & bonuses ---- */
function makeObstacle() {
  const r = Math.random();
  const o = { type: r < 0.28 ? 'bar' : r < 0.56 ? 'stack' : r < 0.8 ? 'milk' : 'jar', x: 0, seed: Math.random() * 1000 };
  switch (o.type) {
    case 'bar':   o.w = 34; o.h = (rand(62, 74)) | 0; break;
    case 'stack': o.n = 2 + ((Math.random() * 3) | 0); o.w = 56; o.h = o.n * 15 + 4; break;
    case 'milk':  o.w = 38; o.h = (rand(60, 68)) | 0; break;
    default:      o.w = 50; o.h = (rand(54, 62)) | 0;
  }
  return o;
}

function spawnGroup() {
  let count = 1;
  if (speed > 520 && Math.random() < 0.28) count = 2;
  if (speed > 680 && Math.random() < 0.18) count = 3;
  const startX = W + 40;
  let x = startX, maxH = 0;
  for (let i = 0; i < count; i++) {
    const o = makeObstacle();
    o.x = x; obstacles.push(o);
    x += o.w + (i < count - 1 ? rand(10, 22) : 0);
    maxH = Math.max(maxH, o.h);
  }
  const groupW = x - startX;
  const gap = speed * rand(0.78, 1.25) + 80;
  distToNext = groupW + gap;

  const r = Math.random();
  if (r < 0.45) {                                   // arc of chocolates above the group
    const cx = startX + groupW / 2, base = clamp(maxH + 38, 96, 135);
    for (let k = -1; k <= 1; k++) bonuses.push({ x: cx + k * 36, y: base + (k === 0 ? 12 : 0), phase: rand(0, 6), taken: false });
  } else if (r < 0.7) {                             // ground line in the gap (just run through)
    const bx = startX + groupW + gap * 0.5 - 36;
    for (let k = 0; k < 3; k++) bonuses.push({ x: bx + k * 36, y: 38, phase: rand(0, 6), taken: false });
  }
}

function hitsObstacle(o) {
  const px = player.x - 15, pw = 30, feet = player.y + 6;
  const ox = o.x + 5, ow = o.w - 10, oh = o.h - 4;
  return px < ox + ow && px + pw > ox && feet < oh;
}

function scrollWorld(dt, spd) {
  groundX += spd * dt; farX += spd * dt * 0.08; midX += spd * dt * 0.22; treeX += spd * dt * 0.45;
  cloudX += spd * dt * 0.05 + 6 * dt;
}

function updateHud(force) {
  const s = Math.floor(scoreF);
  if (s !== shownScore || force) { shownScore = s; el.score.textContent = pad5(s); }
}

function updatePlaying(dt) {
  speed = Math.min(CFG.maxSpeed, CFG.startSpeed + scoreF * CFG.speedPerPoint);
  scoreF += speed * dt / CFG.scoreDivisor;
  dayPhase = (dayPhase + dt / CFG.dayCycleSeconds) % 1;

  // player physics
  if (!player.onGround) {
    player.vy -= CFG.gravity * dt;
    player.y += player.vy * dt;
    if (player.y <= 0) {
      player.y = 0; player.vy = 0; player.onGround = true;
      crumbs(player.x, groundY - 2, 6, { spread: 80, up: 110, vx: -speed * 0.2, size: 4 });
    }
  }
  if (player.buffer > 0) { player.buffer -= dt; if (player.onGround) doJump(); }
  player.phase += dt * (6 + speed * 0.011);
  if (player.onGround) {
    player.dust -= dt;
    if (player.dust <= 0) { player.dust = 0.1; crumbs(player.x - 12, groundY - 2, 1, { spread: 30, up: 70, vx: -speed * 0.35, size: 3.5 }); }
  }

  scrollWorld(dt, speed);

  const dx = speed * dt;
  for (let i = obstacles.length - 1; i >= 0; i--) {
    const o = obstacles[i]; o.x -= dx;
    if (o.x + o.w < -60) obstacles.splice(i, 1);
  }
  for (let i = bonuses.length - 1; i >= 0; i--) {
    const b = bonuses[i]; b.x -= dx;
    if (b.x < -40) { bonuses.splice(i, 1); continue; }
    if (Math.abs(b.x - player.x) < 31 && b.y > player.y - 12 && b.y < player.y + 100) {
      bonuses.splice(i, 1);
      scoreF += CFG.bonusPoints;
      Sound.collect();
      sparkles(b.x, groundY - b.y, 9);
      floatText(b.x, groundY - b.y - 18, '+' + CFG.bonusPoints);
    }
  }

  distToNext -= dx;
  if (distToNext <= 0) spawnGroup();

  for (let i = 0; i < obstacles.length; i++) {
    if (hitsObstacle(obstacles[i])) { endGame(); return; }
  }

  const m = Math.floor(scoreF / CFG.milestone);
  if (m > lastMilestone) {
    lastMilestone = m; Sound.ping();
    el.hudScore.classList.remove('pulse'); void el.hudScore.offsetWidth; el.hudScore.classList.add('pulse');
  }
  updateHud(false);
}

function update(dt) {
  clock += dt;
  if (mode === 'paused') return;
  nw = (1 - Math.cos(dayPhase * Math.PI * 2)) / 2;

  if (mode === 'playing') {
    updatePlaying(dt);
  } else if (mode === 'start') {
    dayPhase = (dayPhase + dt / (CFG.dayCycleSeconds * 3)) % 1;
    scrollWorld(dt, 110);
  } else if (mode === 'over') {
    if (!player.onGround) {
      player.vy -= CFG.gravity * dt; player.y += player.vy * dt;
      player.dx += player.vx * dt; player.vx *= 0.99; player.rot += dt * 7;
      if (player.y <= 0) { player.y = 0; player.onGround = true; player.vy = 0; crumbs(player.x + player.dx, groundY - 2, 8, { spread: 120, up: 140 }); }
    }
  }
  updateParticles(dt);
  if (shake > 0) shake = Math.max(0, shake - dt);
  if (flash > 0) flash = Math.max(0, flash - dt * 2.2);
}

/* ---------------------------------------------------------------------
   9. RENDERING
   --------------------------------------------------------------------- */
function rr(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
const night = (hex, amt) => mix(hex, '#2a2060', nw * (amt === undefined ? 0.6 : amt));
function skyMix(day, dusk, nightC) { return nw < 0.5 ? mix(day, dusk, nw * 2) : mix(dusk, nightC, (nw - 0.5) * 2); }

/* ---- Sky, sun, moon, stars, clouds ---- */
function drawSky() {
  const g = c.createLinearGradient(0, 0, 0, groundY);
  g.addColorStop(0, skyMix('#6fd0ff', '#ff8d6b', '#1b1740'));
  g.addColorStop(1, skyMix('#fff0c9', '#ffd29a', '#5a3a78'));
  c.fillStyle = g;
  c.fillRect(-30, -30, W + 60, H + 60);

  if (nw > 0.3) {
    const a = clamp((nw - 0.3) / 0.5, 0, 1);
    c.fillStyle = '#fff';
    for (const s of stars) {
      c.globalAlpha = a * (0.55 + 0.45 * Math.sin(clock * 2 + s.tw));
      c.fillRect(s.x * W, s.y * groundY, s.r, s.r);
    }
    c.globalAlpha = 1;
  }

  const ang = dayPhase * Math.PI * 2, R = groundY * 0.55;
  // sun = golden butter biscuit
  const sx = W / 2 + Math.sin(ang) * W * 0.4, sy = groundY - 60 - Math.cos(ang) * R;
  if (sy < groundY) {
    const glow = c.createRadialGradient(sx, sy, 6, sx, sy, 80);
    glow.addColorStop(0, 'rgba(255,225,140,.6)'); glow.addColorStop(1, 'rgba(255,225,140,0)');
    c.fillStyle = glow; c.fillRect(sx - 80, sy - 80, 160, 160);
    c.fillStyle = '#ffd36b'; c.strokeStyle = '#e8a232'; c.lineWidth = 3;
    c.beginPath(); c.arc(sx, sy, 26, 0, 7); c.fill(); c.stroke();
    c.fillStyle = '#e8a232';
    for (let i = 0; i < 8; i++) { const t = i / 8 * 6.283 + clock * 0.2; c.beginPath(); c.arc(sx + Math.cos(t) * 15, sy + Math.sin(t) * 15, 2.2, 0, 7); c.fill(); }
  }
  // moon = cream wafer with choc chips
  const ma = ang + Math.PI;
  const mx = W / 2 + Math.sin(ma) * W * 0.4, my = groundY - 60 - Math.cos(ma) * R;
  if (my < groundY) {
    c.fillStyle = '#fff3d6'; c.strokeStyle = '#d9bf8f'; c.lineWidth = 3;
    c.beginPath(); c.arc(mx, my, 22, 0, 7); c.fill(); c.stroke();
    c.fillStyle = '#c9a56e';
    for (const k of [[-7, -5, 4], [8, 3, 5], [-2, 10, 3]]) { c.beginPath(); c.arc(mx + k[0], my + k[1], k[2], 0, 7); c.fill(); }
  }
}

function drawClouds() {
  const span = W + 320;
  c.fillStyle = night('#ffffff', 0.55);
  c.globalAlpha = 0.92;
  for (const k of clouds) {
    const x = mod(k.x - cloudX * k.v, span) - 160, y = k.y * groundY, s = k.s;
    c.beginPath();
    c.arc(x, y, 16 * s, 0, 7); c.arc(x + 20 * s, y - 9 * s, 20 * s, 0, 7);
    c.arc(x + 44 * s, y - 2 * s, 17 * s, 0, 7); c.arc(x + 62 * s, y + 4 * s, 12 * s, 0, 7);
    c.rect(x, y, 62 * s, 16 * s);
    c.fill();
  }
  c.globalAlpha = 1;
}

/* ---- Parallax hills & candy forest ---- */
function hillLayer(base, amp, f1, f2, scroll, color) {
  c.fillStyle = color;
  c.beginPath(); c.moveTo(-10, H + 10);
  for (let x = -10; x <= W + 10; x += 10) {
    const wx = x + scroll;
    c.lineTo(x, base - (Math.sin(wx * f1) * amp + Math.sin(wx * f2 + 1.7) * amp * 0.5));
  }
  c.lineTo(W + 10, H + 10); c.closePath(); c.fill();
}
const CANDY = ['#ff6f91', '#ffc75f', '#7be0d6', '#b69cff', '#ff9f68'];
function drawTrees() {
  const gap = 150, first = Math.floor(treeX / gap) - 1, last = first + Math.ceil(W / gap) + 3;
  for (let i = first; i <= last; i++) {
    const x = i * gap + hash(i) * 70 - treeX, col = night(CANDY[(hash(i + 9) * CANDY.length) | 0], 0.5);
    const baseY = groundY - 2;
    if (hash(i * 3.1) > 0.5) {                      // lollipop
      c.strokeStyle = night('#fff1d6', 0.5); c.lineWidth = 4; c.lineCap = 'round';
      c.beginPath(); c.moveTo(x, baseY); c.lineTo(x, baseY - 46); c.stroke();
      c.fillStyle = col; c.beginPath(); c.arc(x, baseY - 56, 15, 0, 7); c.fill();
      c.strokeStyle = night('#ffffff', 0.5); c.lineWidth = 2.5;
      c.beginPath(); c.arc(x, baseY - 56, 9, 0.5, 4.6); c.stroke();
    } else {                                        // gumdrop
      c.fillStyle = col;
      c.beginPath(); c.moveTo(x - 16, baseY); c.quadraticCurveTo(x - 16, baseY - 38, x, baseY - 40); c.quadraticCurveTo(x + 16, baseY - 38, x + 16, baseY); c.closePath(); c.fill();
      c.fillStyle = 'rgba(255,255,255,.45)'; c.beginPath(); c.ellipse(x - 6, baseY - 24, 3, 7, 0.3, 0, 7); c.fill();
    }
  }
}

/* ---- Ground ---- */
function drawGround() {
  c.fillStyle = night('#e0a050', 0.5);
  c.fillRect(-10, groundY, W + 20, H - groundY + 10);
  // wafer grid
  c.strokeStyle = night('#c98a3e', 0.5); c.lineWidth = 2;
  const cell = 34, first = Math.floor(groundX / cell);
  c.beginPath();
  for (let i = first; i <= first + Math.ceil(W / cell) + 1; i++) { const x = i * cell - groundX; c.moveTo(x, groundY + 14); c.lineTo(x, H + 10); }
  for (let y = groundY + 46; y < H + 40; y += 34) { c.moveTo(-10, y); c.lineTo(W + 10, y); }
  c.stroke();
  // crumb dots
  c.fillStyle = night('#a8662a', 0.5);
  const dg = 46, df = Math.floor(groundX / dg);
  for (let i = df; i <= df + Math.ceil(W / dg) + 1; i++) {
    const x = i * dg + hash(i) * 20 - groundX;
    c.beginPath(); c.arc(x, groundY + 30 + hash(i + 5) * 14, 2.4, 0, 7); c.fill();
  }
  // chocolate icing with drips
  c.fillStyle = night('#5a2f1b', 0.35);
  c.fillRect(-10, groundY, W + 20, 9);
  const dd = 24, dfi = Math.floor(groundX / dd);
  for (let i = dfi; i <= dfi + Math.ceil(W / dd) + 1; i++) {
    const x = i * dd - groundX, len = 6 + hash(i + 2) * 13;
    rr(x + 3, groundY + 2, 14, len + 6, 7); c.fill();
  }
  c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(-10, groundY + 1, W + 20, 2);
}

/* ---- Obstacles ---- */
function drawObstacle(o) {
  c.save();
  c.translate(o.x, groundY);
  c.lineWidth = 2.4; c.strokeStyle = INK; c.lineJoin = 'round';
  const w = o.w, h = o.h;
  if (o.type === 'bar') {                           // chocolate bar, half unwrapped
    const split = h * 0.5;
    rr(1, -h, w - 2, h, 5); c.fillStyle = '#6b3a24'; c.fill(); c.stroke();
    c.strokeStyle = '#8a5230'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(w / 2, -h + 2); c.lineTo(w / 2, -split);
    for (let y = -h + split * 0.45; y < -split; y += split * 0.45) { c.moveTo(3, y); c.lineTo(w - 3, y); }
    c.stroke();
    c.save(); rr(1, -split, w - 2, split, 5); c.clip();
    c.fillStyle = '#e2483d'; c.fillRect(0, -split, w, split);
    c.fillStyle = '#f7c948'; c.fillRect(0, -split * 0.62, w, split * 0.22);
    c.fillStyle = 'rgba(255,255,255,.28)'; c.fillRect(4, -split, 5, split);
    c.restore();
    c.strokeStyle = INK; c.lineWidth = 2.4; rr(1, -h, w - 2, h, 5); c.stroke();
    c.beginPath(); c.moveTo(1, -split); c.lineTo(w - 1, -split - 3); c.stroke();
  } else if (o.type === 'stack') {                  // stack of cookies
    for (let i = 0; i < o.n; i++) {
      const yy = -(i + 1) * 15 - 2, ox = (hash(o.seed + i) - 0.5) * 6;
      rr(ox + 1, yy, w - 2, 17, 7); c.fillStyle = i % 2 ? '#d58f3a' : '#e8a74f'; c.fill(); c.strokeStyle = INK; c.lineWidth = 2.4; c.stroke();
      c.fillStyle = '#6b3a24';
      for (let k = 0; k < 4; k++) { c.beginPath(); c.arc(ox + 11 + k * 11 + (k % 2) * 1.5, yy + 6 + (k % 2) * 4, 2.1, 0, 7); c.fill(); }
    }
  } else if (o.type === 'milk') {                   // milk carton
    const top = -h + 14;
    c.fillStyle = '#fff';
    rr(2, top, w - 4, h - 14, 3); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(2, top); c.lineTo(8, -h + 2); c.lineTo(w - 8, -h + 2); c.lineTo(w - 2, top); c.closePath();
    c.fillStyle = '#4aa3e8'; c.fill(); c.stroke();
    rr(w / 2 - 9, -h - 3, 18, 6, 2); c.fillStyle = '#3d8fd1'; c.fill(); c.stroke();
    c.fillStyle = '#4aa3e8'; c.fillRect(3, top + 14, w - 6, 15);
    c.fillStyle = '#fff'; c.font = '900 9px ' + FONT; c.textAlign = 'center'; c.fillText('MILK', w / 2, top + 25);
    c.fillStyle = '#2a2a2a';
    c.beginPath(); c.ellipse(w - 11, top + 7, 5, 3.4, 0.3, 0, 7); c.ellipse(11, -8, 6, 4, -0.2, 0, 7); c.fill();
    c.strokeStyle = INK; c.lineWidth = 2.4; rr(2, top, w - 4, h - 14, 3); c.stroke();
  } else {                                          // cookie jar
    rr(4, -h, w - 8, 11, 4); c.fillStyle = '#e2483d'; c.fill(); c.stroke();
    rr(1, -h + 9, w - 2, h - 9, 11); c.fillStyle = 'rgba(200,236,255,.9)'; c.fill(); c.stroke();
    const pos = [[14, -14], [34, -14], [24, -29], [15, -41], [35, -42]];
    for (const p of pos) {
      if (-p[1] > h - 16) continue;
      c.fillStyle = '#e5a04b'; c.strokeStyle = INK; c.lineWidth = 1.8;
      c.beginPath(); c.arc(p[0], p[1], 8.5, 0, 7); c.fill(); c.stroke();
      c.fillStyle = '#6b3a24'; c.beginPath(); c.arc(p[0] - 2, p[1] - 2, 1.5, 0, 7); c.arc(p[0] + 3, p[1] + 2, 1.5, 0, 7); c.fill();
    }
    c.fillStyle = 'rgba(255,255,255,.55)'; rr(6, -h + 16, 5, h - 30, 2.5); c.fill();
  }
  c.restore();
}

/* ---- Chocolate bonus ---- */
function drawBonus(b) {
  const bob = Math.sin(clock * 4 + b.phase) * 3;
  const sx = 0.78 + 0.22 * Math.cos(clock * 3 + b.phase);
  c.save();
  c.translate(b.x, groundY - b.y + bob);
  const glow = c.createRadialGradient(0, 0, 2, 0, 0, 24);
  glow.addColorStop(0, 'rgba(255,225,120,.55)'); glow.addColorStop(1, 'rgba(255,225,120,0)');
  c.fillStyle = glow; c.fillRect(-24, -24, 48, 48);
  c.scale(sx, 1);
  rr(-12, -12, 24, 24, 6); c.fillStyle = '#6b3a24'; c.fill(); c.lineWidth = 2.4; c.strokeStyle = INK; c.stroke();
  c.strokeStyle = '#9a6038'; c.lineWidth = 1.8;
  c.beginPath(); c.moveTo(0, -9); c.lineTo(0, 9); c.moveTo(-9, 0); c.lineTo(9, 0); c.stroke();
  c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.moveTo(-9, -9); c.lineTo(-2, -9); c.lineTo(-9, -2); c.closePath(); c.fill();
  c.restore();
}

/* ---- The CHATO biscuit mascot ---- */
function drawCustom(m, p, o) {
  let img = null, sx = 0, sy = 0, sw = 0, sh = 0;
  if (m === 'run' && art.run) {
    const n = ART.runSheet.frames; img = art.run; sw = img.width / n; sh = img.height;
    sx = Math.floor(mod(p / (Math.PI * 2), 1) * n) * sw;
  } else if ((m === 'jump' || m === 'dead') && art.jump) { img = art.jump; sw = img.width; sh = img.height; }
  else if (m === 'idle' && art.idle) { img = art.idle; sw = img.width; sh = img.height; }
  else if (art.run && m !== 'run') { img = art.run; const n = ART.runSheet.frames; sw = img.width / n; sh = img.height; }
  if (!img) return false;
  const th = 104, tw = th * sw / sh;
  c.drawImage(img, sx, sy, sw, sh, -tw / 2, -th, tw, th);
  return true;
}

function glove(x, y) {
  c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = 1.8;
  c.beginPath(); c.arc(x, y, 6.6, 0, 7); c.fill(); c.stroke();
  c.strokeStyle = '#b8b8b8'; c.lineWidth = 1;
  c.beginPath(); c.arc(x, y, 3.4, 0.4, 2.4); c.stroke();
}
function limb(x0, y0, cx, cy, x1, y1) {
  c.strokeStyle = '#141414'; c.lineWidth = 4.6; c.lineCap = 'round';
  c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(cx, cy, x1, y1); c.stroke();
}
function drawLeg(hipX, F, bob) {
  const hy = -32 + bob, fy = -5 - F.lift;
  limb(hipX, hy, (hipX + F.fx) / 2 + 6, (hy + fy) / 2, F.fx, fy);
  c.save(); c.translate(F.fx + 2, fy); c.rotate(-F.lift * 0.02);
  c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = 1.9;
  c.beginPath(); c.ellipse(0, 0, 10.5, 6, 0, 0, 7); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(-9, 3); c.quadraticCurveTo(0, 6.8, 10, 3); c.stroke();
  c.restore();
}
function drawBody(face) {
  const bw = 46, bh = 58, bx = -23, by = -90;
  // cream layer peeking out behind
  rr(bx - 2.5, by + 4, bw, bh, 9); c.fillStyle = '#7b4326'; c.fill(); c.lineWidth = 2.4; c.strokeStyle = INK; c.stroke();
  // biscuit face
  rr(bx, by, bw, bh, 9); c.fillStyle = '#e8a54f'; c.fill(); c.stroke();
  c.strokeStyle = '#f6c985'; c.lineWidth = 1.6; rr(bx + 3, by + 3, bw - 6, bh - 6, 7); c.stroke();
  // wavy wafer lines
  c.strokeStyle = '#b86f27'; c.lineWidth = 1.8; c.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    const x0 = bx + 8 + i * 5.1;
    c.beginPath(); c.moveTo(x0, by + 6);
    for (let k = 1; k <= 4; k++) c.quadraticCurveTo(x0 + (k % 2 ? 2.4 : -2.4), by + 6 + k * 4 - 2, x0, by + 6 + k * 4);
    c.stroke();
  }
  for (let i = 0; i < 4; i++) {
    const x0 = bx + 8 + i * 5.1;
    c.beginPath(); c.moveTo(x0, by + 42);
    for (let k = 1; k <= 3; k++) c.quadraticCurveTo(x0 + (k % 2 ? 2.2 : -2.2), by + 42 + k * 4 - 2, x0, by + 42 + k * 4);
    c.stroke();
  }
  // brand stamp
  rr(bx + bw - 17, by + bh - 31, 11, 25, 3); c.strokeStyle = '#b86f27'; c.lineWidth = 1.4; c.stroke();
  c.save(); c.translate(bx + bw - 11.5, by + bh - 18.5); c.rotate(-Math.PI / 2);
  c.fillStyle = '#8a4f1e'; c.font = '900 6px ' + FONT; c.textAlign = 'center';
  c.fillText('CHATO', 0, 2, 21); c.restore();

  // face
  const gy = by + 25;
  if (face === 'dizzy') {
    for (const ex of [-10, 10]) {
      c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = 1.8;
      c.beginPath(); c.arc(ex, gy, 7, 0, 7); c.fill(); c.stroke();
      c.beginPath(); c.moveTo(ex - 3.5, gy - 3.5); c.lineTo(ex + 3.5, gy + 3.5); c.moveTo(ex + 3.5, gy - 3.5); c.lineTo(ex - 3.5, gy + 3.5); c.stroke();
    }
    c.fillStyle = '#3b2314'; c.beginPath(); c.ellipse(0, gy + 17, 4.5, 5.5, 0, 0, 7); c.fill();
  } else {
    c.lineJoin = 'round';
    c.fillStyle = '#141414'; c.strokeStyle = '#2f2f2f'; c.lineWidth = 2;
    rr(-25, gy - 7, 22, 15, 6); c.fill(); c.stroke();
    rr(3, gy - 7, 22, 15, 6); c.fill(); c.stroke();
    c.strokeStyle = '#3a3a3a'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(-26, gy - 6); c.lineTo(26, gy - 6); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.5)';
    for (const sx of [-21, 7]) { c.beginPath(); c.moveTo(sx, gy - 3); c.lineTo(sx + 5, gy - 3); c.lineTo(sx + 1, gy + 4); c.lineTo(sx - 3, gy + 4); c.closePath(); c.fill(); }
    // nose
    c.strokeStyle = INK; c.lineWidth = 1.6; c.beginPath(); c.moveTo(1, gy + 9); c.quadraticCurveTo(5, gy + 13, 1, gy + 15); c.stroke();
    if (face === 'open') {
      c.fillStyle = '#3b2314'; c.beginPath(); c.arc(0, gy + 18, 8, 0, Math.PI); c.closePath(); c.fill();
      c.fillStyle = '#e2625a'; c.beginPath(); c.ellipse(0, gy + 23.5, 4.6, 2.6, 0, 0, 7); c.fill();
    } else {
      c.strokeStyle = INK; c.lineWidth = 2.2; c.beginPath(); c.arc(0, gy + 13, 10, 0.25 * Math.PI, 0.75 * Math.PI); c.stroke();
    }
  }
}
function drawArm(side, h) {
  limb(side * 22, -60, side * (Math.abs(h.x) + 6), (-60 + h.y) / 2 + 8, h.x, h.y);
  glove(h.x, h.y);
}

function drawMascot(x, footY, o) {
  const m = o.mode, t = o.t || 0, p = o.phase || 0;
  c.save();
  c.translate(x, footY);
  if (o.scale && o.scale !== 1) c.scale(o.scale, o.scale);
  if (o.rot) { c.translate(0, -45); c.rotate(o.rot); c.translate(0, 45); }
  if (USE_CUSTOM_ART && drawCustom(m, p, o)) { c.restore(); return; }

  let L, R, hl, hr, bob = 0, face = 'smile', tilt = 0;
  if (m === 'run') {
    const s = Math.sin(p), co = Math.cos(p);
    L = { fx: s * 13, lift: Math.max(0, co) * 10 };
    R = { fx: -s * 13, lift: Math.max(0, -co) * 10 };
    hl = { x: -32 - s * 9, y: -52 + s * 7 };
    hr = { x: 32 + s * 9, y: -52 - s * 7 };
    bob = -Math.abs(co) * 3; tilt = 0.05;
  } else if (m === 'jump') {
    L = { fx: -11, lift: 15 }; R = { fx: 12, lift: 21 };
    hl = { x: -39, y: -98 }; hr = { x: 39, y: -98 }; face = 'open'; tilt = o.tilt || 0;
  } else if (m === 'dead') {
    L = { fx: -12, lift: 14 }; R = { fx: 13, lift: 8 };
    hl = { x: -40, y: -80 }; hr = { x: 40, y: -70 }; face = 'dizzy';
  } else {
    L = { fx: -8, lift: 0 }; R = { fx: 8, lift: 0 };
    hl = { x: -37, y: -96 + Math.sin(t * 9) * 6 }; hr = { x: 31, y: -50 };
    bob = Math.sin(t * 3) * 1.6;
  }
  if (tilt) { c.translate(0, -45); c.rotate(tilt); c.translate(0, 45); }
  drawLeg(-9, L, bob); drawLeg(9, R, bob);
  c.translate(0, bob);
  drawBody(face);
  drawArm(-1, hl); drawArm(1, hr);
  c.restore();
}

function drawPlayer() {
  const fy = groundY - player.y;
  // shadow
  const sh = clamp(1 - player.y / 220, 0.3, 1);
  c.fillStyle = 'rgba(40,20,10,' + (0.28 * sh) + ')';
  c.beginPath(); c.ellipse(player.x + player.dx, groundY + 2, 24 * sh, 5 * sh, 0, 0, 7); c.fill();

  if (mode === 'start') {
    drawMascot(W / 2, groundY, { mode: 'idle', t: clock, scale: 1.35 });
  } else if (player.dead || mode === 'over') {
    drawMascot(player.x + player.dx, fy, { mode: 'dead', rot: player.rot });
  } else if (!player.onGround) {
    drawMascot(player.x, fy, { mode: 'jump', tilt: clamp(-player.vy * 0.00018, -0.18, 0.18) });
  } else {
    drawMascot(player.x, fy, { mode: 'run', phase: player.phase });
  }
}

function drawParticles() {
  for (const p of parts) {
    const a = clamp(p.life / p.max, 0, 1);
    c.globalAlpha = a;
    if (p.kind === 'crumb') {
      c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.fillStyle = p.color;
      c.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.8); c.restore();
    } else if (p.kind === 'spark') {
      c.save(); c.translate(p.x, p.y); c.fillStyle = p.color; const s = p.size * (0.5 + a * 0.5);
      c.beginPath(); c.moveTo(0, -s); c.lineTo(s * 0.35, -s * 0.35); c.lineTo(s, 0); c.lineTo(s * 0.35, s * 0.35); c.lineTo(0, s); c.lineTo(-s * 0.35, s * 0.35); c.lineTo(-s, 0); c.lineTo(-s * 0.35, -s * 0.35); c.closePath(); c.fill(); c.restore();
    } else if (p.kind === 'text') {
      c.font = '900 ' + p.size + 'px ' + FONT; c.textAlign = 'center'; c.lineWidth = 5; c.lineJoin = 'round';
      c.strokeStyle = INK; c.strokeText(p.text, p.x, p.y); c.fillStyle = '#ffe27a'; c.fillText(p.text, p.x, p.y);
    }
  }
  c.globalAlpha = 1;
}

function render() {
  c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  c.save();
  if (shake > 0) { const m = shake * 18; c.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m); }
  drawSky();
  drawClouds();
  hillLayer(groundY - 78, 30, 0.006, 0.013, farX, night('#f0c488', 0.65));
  hillLayer(groundY - 32, 24, 0.009, 0.021, midX, night('#b9763f', 0.6));
  drawTrees();
  drawGround();
  for (const b of bonuses) drawBonus(b);
  for (const o of obstacles) drawObstacle(o);
  drawPlayer();
  drawParticles();
  c.restore();
  if (flash > 0) { c.fillStyle = 'rgba(255,255,255,' + flash + ')'; c.fillRect(0, 0, W, H); }
}

/* ---------------------------------------------------------------------
   10. MAIN LOOP
   --------------------------------------------------------------------- */
let lastTs = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  if (!lastTs) lastTs = ts;
  let dt = (ts - lastTs) / 1000; lastTs = ts;
  if (dt > 0.05) dt = 0.05;
  update(dt);
  render();
}

/* ---------------------------------------------------------------------
   11. INPUT
   --------------------------------------------------------------------- */
function onPointer(e) {
  if (e.target.closest && e.target.closest('button')) return;
  e.preventDefault();
  Sound.unlock();
  if (mode === 'playing') tryJump();
  else if (mode === 'start') startGame();
}
app.addEventListener('pointerdown', onPointer, { passive: false });
el.play.addEventListener('click', startGame);
el.again.addEventListener('click', startGame);
el.resume.addEventListener('click', resumeGame);
el.mute.addEventListener('click', () => { Sound.unlock(); Sound.setMuted(!Sound.muted); syncMute(); });
function syncMute() {
  el.mute.classList.toggle('muted', Sound.muted);
  el.mute.setAttribute('aria-label', Sound.muted ? 'Unmute sound' : 'Mute sound');
}

window.addEventListener('keydown', e => {
  const k = e.code;
  if (k === 'Space' || k === 'ArrowUp' || k === 'Enter') {
    e.preventDefault();
    if (e.repeat) return;
    Sound.unlock();
    if (mode === 'playing') { if (k !== 'Enter') tryJump(); }
    else if (mode === 'start') startGame();
    else if (mode === 'over') { if (performance.now() - overAt > 900) startGame(); }
    else if (mode === 'paused') resumeGame();
  } else if (k === 'KeyM') {
    Sound.unlock(); Sound.setMuted(!Sound.muted); syncMute();
  } else if (k === 'KeyP' || k === 'Escape') {
    if (mode === 'playing') pauseGame(); else if (mode === 'paused') resumeGame();
  }
});
window.addEventListener('keyup', e => { if (e.code === 'Space' || e.code === 'ArrowUp') e.preventDefault(); });

// Keep the page from scrolling / zooming / showing menus on touch devices
document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('contextmenu', e => e.preventDefault());

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (mode === 'playing') pauseGame(); else Sound.suspend(); }
  else if (mode !== 'paused') { Sound.resume(); lastTs = 0; }
});
window.addEventListener('blur', () => { if (mode === 'playing') pauseGame(); });
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));

/* ---------------------------------------------------------------------
   12. BOOT
   --------------------------------------------------------------------- */
resize();
el.hiscore.textContent = pad5(best);
el.startBest.textContent = best;
syncMute();
resetGame();
setMode('start');
requestAnimationFrame(frame);

/* Test hook - only active with ?debug in the URL (used for automated playtests) */
if (/[?&]debug\b/.test(location.search)) {
  const botJump = () => {
    for (const o of obstacles) {
      const gap = o.x - (player.x + 15);
      if (o.x + o.w < player.x - 15) continue;
      if (player.onGround && gap <= speed * 0.17 && gap > -o.w) tryJump();
      break;
    }
  };
  window.__chato = {
    state: () => ({ mode, score: Math.floor(scoreF), speed, best, obstacles: obstacles.length, bonuses: bonuses.length, groundY, W, H, nw }),
    start: startGame,
    jump: tryJump,
    sim(seconds, bot) {
      for (let t = 0; t < seconds && mode === 'playing'; t += 1 / 60) { if (bot) botJump(); update(1 / 60); }
      return window.__chato.state();
    },
    setScore(v) { scoreF = v; }
  };
}

})();
