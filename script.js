/* =====================================================================
   CONFIG — tweak these values to change the feel of the game
   ===================================================================== */
const CONFIG = {
  lives: 3,                    // starting lives (hearts)
  killsPerLevel: 10,           // difficulty goes up every N kills

  // --- Mosquitoes ---
  mosquitoSize: 56,            // px
  hitRadius: 21,               // collision radius (px)
  baseFallSpeed: 52,           // px/sec downward at level 1
  horizontalSpeed: 130,        // px/sec sideways zig-zag
  wobbleAmp: 70,               // extra wavy sideways motion (px/sec)
  speedPerLevel: 0.14,         // +14% speed each level
  maxSpeedMult: 3,             // speed cap
  homingStrength: 2.5,         // how strongly they home in on the bed (it stays in the center)
  biteDepth: 85,               // how far down the bed (design px) a mosquito must reach to bite
  spawnIntervalStart: 1.6,     // seconds between spawns at level 1
  spawnIntervalMin: 0.45,      // fastest spawn rate
  spawnIntervalDrop: 0.1,      // spawn interval shrinks this much per level
  maxMosquitoesStart: 3,       // max on screen at level 1
  maxMosquitoesPerLevel: 1,    // +1 allowed on screen per level
  maxMosquitoesCap: 14,

  // --- Shooting & bed ---
  bulletSpeed: 1100,           // px/sec
  fireCooldown: 0.14,          // seconds between shots
  armFollow: 30,               // higher = the arm swings to the crosshair faster
  maxArmAngle: 1.5,            // how far the arm can swing left/right (radians, 1.57 = flat)
  bedBottomMargin: 6,          // px gap under the bed
  bedMinScale: 0.8,            // bed size on small screens
  bedMaxScale: 1.35,           // bed size on big screens

  // --- Audio ---
  musicVolume: 0.35,
  sfxVolume: 0.55,
  bpm: 150,
  voiceClip: 'clip.mp3',      // voice line played when a mosquito is shot (0.7s-1s clip)
  voiceVolume: 1,
  biteClip: 'bite.mp3',        // played when a mosquito hits the character (2s clip)
  biteVolume: 1,

  // --- Colors ---
  colors: {
    background: '#ecebe6',
    ink: '#1b1b1b',
    muted: '#8a877c',
    button: '#222222',
    blanket: '#9a9a9a',
    blood: '#d62828',
    mosquito: '#d62828',
    heart: '#e63946',
    bullet: '#ff8a00'
  },

  storageKey: 'mosquitoShooter.best',
  muteKey: 'mosquitoShooter.muted'
};

/* =====================================================================
   Small helpers
   ===================================================================== */
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
function retrigger(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

// Apply CONFIG colors to CSS variables
(function applyColors() {
  const c = CONFIG.colors, s = document.documentElement.style;
  s.setProperty('--bg', c.background); s.setProperty('--ink', c.ink); s.setProperty('--muted', c.muted);
  s.setProperty('--dark', c.button); s.setProperty('--blanket', c.blanket); s.setProperty('--blood', c.blood);
  s.setProperty('--mosq', c.mosquito); s.setProperty('--heart', c.heart); s.setProperty('--bullet', c.bullet);
})();

/* =====================================================================
   Sound — everything generated with the Web Audio API (no audio files)
   ===================================================================== */
const Sound = (() => {
  let ctx = null, master, musicGain, sfxGain, noiseBuf;
  let timer = null, step = 0, nextTime = 0, musicOn = false, tempo = 1;
  let muted = false;
  try { muted = localStorage.getItem(CONFIG.muteKey) === '1'; } catch (e) {}

  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  // Chiptune tune: 8 bars of 8 eighth-notes (C - Am - F - G, twice). 0 = rest
  const LEAD = [
    76,79,76,72,74,76,79,0,   81,76,72,76,81,79,76,0,   77,74,72,69,72,74,77,0,   79,74,71,74,79,83,79,0,
    84,79,76,79,84,0,79,0,    81,76,72,76,69,72,76,81,  77,81,77,74,72,74,77,81,   79,0,79,83,86,83,79,0
  ];
  const BASS_ROOTS = [48,45,41,43, 48,45,41,43];
  const BASS_PATTERN = [0,-1,12,-1,0,-1,7,-1];   // semitone offsets per 8th note, -1 = rest

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();    master.gain.value = muted ? 0 : 1;           master.connect(ctx.destination);
    musicGain = ctx.createGain(); musicGain.gain.value = CONFIG.musicVolume;   musicGain.connect(master);
    sfxGain = ctx.createGain();   sfxGain.gain.value = CONFIG.sfxVolume;       sfxGain.connect(master);
    // 1 second of white noise, reused for drums / pops
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    if (ctx.state === 'suspended') ctx.resume();
  }

  // One oscillator note with a quick attack and exponential decay
  function tone({ freq, to, start = 0, dur = 0.1, type = 'square', vol = 0.2, dest }) {
    if (!ctx) return;
    const t = ctx.currentTime + start;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || sfxGain);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function noise({ start = 0, dur = 0.08, vol = 0.2, hp = 1000, dest }) {
    if (!ctx) return;
    const t = ctx.currentTime + start;
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest || sfxGain);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }

  /* ----- Music sequencer (look-ahead scheduling, so it stays in time) ----- */
  const stepDur = () => (60 / CONFIG.bpm / 2) / tempo;

  function playStep(s, when) {
    const sd = stepDur();
    const abs = ctx.currentTime;
    const off = when - abs;                      // seconds from "now"
    const bar = Math.floor(s / 8) % 8, inBar = s % 8;

    const lead = LEAD[s];
    if (lead) tone({ freq: mtof(lead), start: off, dur: sd * 0.9, type: 'square', vol: 0.10, dest: musicGain });

    const b = BASS_PATTERN[inBar];
    if (b >= 0) tone({ freq: mtof(BASS_ROOTS[bar] + b), start: off, dur: sd * 0.95, type: 'triangle', vol: 0.32, dest: musicGain });

    if (inBar % 4 === 0) tone({ freq: 150, to: 40, start: off, dur: 0.13, type: 'sine', vol: 0.5, dest: musicGain });   // kick
    if (inBar === 2 || inBar === 6) noise({ start: off, dur: 0.1, vol: 0.16, hp: 1500, dest: musicGain });             // snare
    if (inBar % 2 === 1) noise({ start: off, dur: 0.03, vol: 0.07, hp: 7000, dest: musicGain });                       // hi-hat
  }

  function schedule() {
    if (!ctx) return;
    while (nextTime < ctx.currentTime + 0.15) {
      playStep(step, nextTime);
      nextTime += stepDur();
      step = (step + 1) % LEAD.length;
    }
  }

  function startMusic() {
    if (!ctx || musicOn) return;
    musicOn = true; step = 0; nextTime = ctx.currentTime + 0.06;
    musicGain.gain.cancelScheduledValues(ctx.currentTime);
    musicGain.gain.setTargetAtTime(CONFIG.musicVolume, ctx.currentTime, 0.02);
    timer = setInterval(schedule, 25);
  }
  function stopMusic() {
    if (!ctx || !musicOn) return;
    musicOn = false; clearInterval(timer);
    musicGain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
  }

  /* ----- Sound effects ----- */
  return {
    init, startMusic, stopMusic,
    pause()  { if (ctx && ctx.state === 'running') ctx.suspend(); },   // freezes music AND scheduler clock
    resume() { if (ctx && ctx.state === 'suspended') ctx.resume(); },
    isMuted: () => muted,
    toggleMute() {
      muted = !muted;
      try { localStorage.setItem(CONFIG.muteKey, muted ? '1' : '0'); } catch (e) {}
      if (master) master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.02);
      return muted;
    },
    setTempo(t) { tempo = t; },
    shoot() { tone({ freq: 1100, to: 260, dur: 0.11, type: 'square', vol: 0.18 }); },
    hit() {
      tone({ freq: 700, to: 1400, dur: 0.09, type: 'triangle', vol: 0.32 });
      tone({ freq: 1760, start: 0.07, dur: 0.14, type: 'sine', vol: 0.22 });
      noise({ dur: 0.05, vol: 0.2, hp: 800 });
    },
    hurt() { tone({ freq: 230, to: 70, dur: 0.35, type: 'sawtooth', vol: 0.3 }); },
    levelUp() { [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, start: i * 0.08, dur: 0.12, type: 'triangle', vol: 0.28 })); },
    gameOver() {
      [392, 330, 262, 196].forEach((f, i) => tone({ freq: f, start: i * 0.22, dur: 0.24, type: 'square', vol: 0.2 }));
      tone({ freq: 130, to: 90, start: 0.9, dur: 0.7, type: 'sawtooth', vol: 0.22 });
    }
  };
})();

/* =====================================================================
   Voice clip — the short mp3 line played whenever a mosquito is killed
   ===================================================================== */
const Voice = (() => {
  // One small controller per mp3 clip
  function makeClip(src, volume) {
    const a = new Audio(src);
    a.preload = 'auto'; a.volume = volume;
    let wasPlaying = false, failed = false;
    a.addEventListener('error', () => { failed = true; });
    return {
      // Unlock playback inside the first click (needed on phones / Safari)
      prime() {
        a.muted = true;
        const p = a.play();
        const done = () => { a.pause(); a.currentTime = 0; a.muted = false; };
        if (p && p.then) p.then(done).catch(() => { a.muted = false; }); else done();
      },
      // returns false only if the file could not be loaded (so a fallback beep can play)
      play() {
        if (failed) return false;
        if (Sound.isMuted()) return true;
        try { a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
        return true;
      },
      pause()  { wasPlaying = !a.paused && !a.ended; a.pause(); },
      resume() { if (wasPlaying && !Sound.isMuted()) { const p = a.play(); if (p && p.catch) p.catch(() => {}); } wasPlaying = false; },
      stop()   { a.pause(); try { a.currentTime = 0; } catch (e) {} }
    };
  }
  const kill = makeClip(CONFIG.voiceClip, CONFIG.voiceVolume);   // when you shoot a mosquito
  const bite = makeClip(CONFIG.biteClip, CONFIG.biteVolume);     // when a mosquito hits the character
  return {
    kill, bite,
    primeAll()  { kill.prime(); bite.prime(); },
    pauseAll()  { kill.pause(); bite.pause(); },
    resumeAll() { kill.resume(); bite.resume(); },
    stopAll()   { kill.stop(); bite.stop(); }
  };
})();

/* =====================================================================
   DOM references & SVG snippets
   ===================================================================== */
const game = $('game'), bed = $('bed'), bedInner = $('bedInner'), arm = $('arm');
const aim = $('aim'), crosshair = $('crosshair'), hurtEl = $('hurt');
const mosqLayer = $('mosqLayer'), bulletLayer = $('bulletLayer'), fxLayer = $('fxLayer');
const scoreNum = $('scoreNum'), heartsEl = $('hearts'), levelEl = $('level');
const pauseBtn = $('pauseBtn'), muteBtn = $('muteBtn');
const startOverlay = $('startOverlay'), overOverlay = $('overOverlay');
const headImg = $('headImg'), headFace = $('headFace');

const BED_W = 360, BED_H = 210;     // bed design size (px) before scaling
const ARM_PIVOT = { x: 120, y: 138 }; // shoulder position inside the bed drawing
const ARM_LEN = 64;                   // shoulder -> gun muzzle (design px)

const HEART_SVG = '<svg viewBox="0 0 24 22"><path d="M12 20.5C4 14.5 1.5 10.8 1.5 7.4 1.5 4.3 3.9 2 6.8 2c2 0 3.9 1.1 5.2 3C13.3 3.1 15.200 2 17.200 2c2.900 0 5.300 2.300 5.300 5.400 0 3.400-2.500 7.100-10.500 13.100z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="5" height="16" rx="1.5"/><rect x="14" y="4" width="5" height="16" rx="1.5"/></svg>';
const PLAY_ICON  = '<svg viewBox="0 0 24 24"><path d="M7 4.500v15l13-7.500z" stroke-linejoin="round"/></svg>';
const SOUND_ICON = '<svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3z" stroke-linejoin="round"/><path d="M15.500 8.500a5 5 0 0 1 0 7M18 6a8.500 8.500 0 0 1 0 12" fill="none" stroke-width="2" stroke-linecap="round"/></svg>';
const MUTE_ICON  = '<svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3z" stroke-linejoin="round"/><path d="M16 9l5 6M21 9l-5 6" fill="none" stroke-width="2" stroke-linecap="round"/></svg>';

// Mosquito drawn top-down, head pointing down (the direction it flies)
const MOSQ_SVG = `
<svg viewBox="0 0 56 56" xmlns="http://www.w3.org/2000/svg">
  <g class="wing-l"><ellipse cx="15" cy="25" rx="13" ry="4.600" transform="rotate(-18 15 25)" fill="rgba(200,225,255,.6)" stroke="#7a8aa0" stroke-width=".8"/></g>
  <g class="wing-r"><ellipse cx="41" cy="25" rx="13" ry="4.600" transform="rotate(18 41 25)" fill="rgba(200,225,255,.6)" stroke="#7a8aa0" stroke-width=".8"/></g>
  <g fill="none" stroke="#2a1a1a" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">
    <path d="M23 28 L11 22 L5 30"/><path d="M22.500 31 L9 34 L5 45"/><path d="M23 34 L13 44 L11 53"/>
    <path d="M33 28 L45 22 L51 30"/><path d="M33.500 31 L47 34 L51 45"/><path d="M33 34 L43 44 L45 53"/>
    <path d="M26.500 38 L22 33"/><path d="M29.500 38 L34 33"/>
  </g>
  <ellipse cx="28" cy="15" rx="5.500" ry="10.500" style="fill:var(--mosq)"/>
  <path d="M23.200 11 H32.800 M22.800 16 H33.200 M23.500 21 H32.500" stroke="#7a1414" stroke-width="1.200" fill="none"/>
  <circle cx="28" cy="30" r="6" fill="#8f1d1d"/>
  <circle cx="28" cy="40.500" r="4.300" fill="#5a1010"/>
  <path d="M28 44.500 L28 54" stroke="#222" stroke-width="1.300" stroke-linecap="round"/>
</svg>`;

/* =====================================================================
   Game state
   ===================================================================== */
let W = innerWidth, H = innerHeight;
let bedScale = 1, bedW = BED_W, bedH = BED_H, bedTopY = 0, bedX = W / 2;
let gunAngle = 0, recoil = 0, hurtT = 0;
const mouse = { x: W / 2, y: H * 0.35 };

const state = { mode: 'ready', score: 0, lives: CONFIG.lives, level: 0, cooldown: 0, spawnT: 0.6 };
const mosquitoes = [], bullets = [], fx = [];
let best = 0;
try { best = parseInt(localStorage.getItem(CONFIG.storageKey), 10) || 0; } catch (e) {}

/* =====================================================================
   Layout / input
   ===================================================================== */
function layout() {
  W = window.innerWidth; H = window.innerHeight;
  bedScale = clamp(W / 480, CONFIG.bedMinScale, CONFIG.bedMaxScale);
  bedW = BED_W * bedScale; bedH = BED_H * bedScale;
  bedTopY = H - bedH - CONFIG.bedBottomMargin;
  bedX = W / 2;                      // the bed never moves sideways
}

function setPointer(x, y) {
  mouse.x = x; mouse.y = y;
  crosshair.style.transform = `translate(${x}px, ${y}px)`;
}

window.addEventListener('resize', layout);
window.addEventListener('pointermove', e => setPointer(e.clientX, e.clientY));
game.addEventListener('pointerdown', e => {
  setPointer(e.clientX, e.clientY);
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  gunAngle = aimTarget();           // snap the arm to the tap, then fire
  shoot();
});
window.addEventListener('contextmenu', e => e.preventDefault());

// Buttons shouldn't also fire a bullet
[pauseBtn, muteBtn].forEach(b => b.addEventListener('pointerdown', e => e.stopPropagation()));

window.addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); shoot(); }
  else if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  else if (e.code === 'KeyM') toggleMute();
});
window.addEventListener('keyup', e => { if (e.code === 'Space') e.preventDefault(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && state.mode === 'playing') togglePause(); });

/* =====================================================================
   Character head image (falls back to emoji if character.png is missing)
   ===================================================================== */
function showImg()  { headImg.style.display = 'block'; headFace.style.display = 'none'; }
function showFace() { headImg.style.display = 'none';  headFace.style.display = 'grid'; }
headImg.addEventListener('load',  () => headImg.naturalWidth ? showImg() : showFace());
headImg.addEventListener('error', showFace);
if (headImg.complete && headImg.naturalWidth) showImg();

function setFace(kind) {
  headFace.textContent = kind === 'hurt' ? '😖' : kind === 'dead' ? '😵' : '🙂';
  headFace.classList.toggle('hurt', kind === 'hurt'); headImg.classList.toggle('hurt', kind === 'hurt');
}

/* =====================================================================
   HUD
   ===================================================================== */
function buildHearts() {
  heartsEl.innerHTML = '';
  for (let i = 0; i < CONFIG.lives; i++) {
    const h = document.createElement('span'); h.className = 'heart'; h.innerHTML = HEART_SVG; heartsEl.appendChild(h);
  }
}
function updateHearts() {
  [...heartsEl.children].forEach((h, i) => h.classList.toggle('lost', i >= state.lives));
}
function setScore(n) { scoreNum.textContent = n; retrigger(scoreNum, 'bump'); }
function setSoundIcon() { muteBtn.innerHTML = Sound.isMuted() ? MUTE_ICON : SOUND_ICON; }
function setMode(m) { state.mode = m; game.dataset.state = m; }

/* =====================================================================
   Effects (managed in game-time, so they freeze when paused)
   ===================================================================== */
function addFx(el, ttl) { fx.push({ el, ttl }); }
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    fx[i].ttl -= dt;
    if (fx[i].ttl <= 0) { fx[i].el.remove(); fx.splice(i, 1); }
  }
}
function splat(x, y, small) {
  const el = document.createElement('div'); el.className = 'splat';
  el.style.transform = `translate(${x}px, ${y}px)`;
  let html = '<i class="blob"></i>' + (small ? '' : '<span class="plus">+1</span>');
  const n = small ? 6 : 10;
  for (let i = 0; i < n; i++) {
    const a = rand(0, Math.PI * 2), d = rand(24, 60) * (small ? 0.6 : 1);
    html += `<b style="--dx:${(Math.cos(a) * d).toFixed(1)}px;--dy:${(Math.sin(a) * d).toFixed(1)}px;--s:${rand(5, 10).toFixed(1)}px"></b>`;
  }
  el.innerHTML = html; fxLayer.appendChild(el); addFx(el, 0.6);
}
function muzzleFlash(x, y) {
  const el = document.createElement('div'); el.className = 'flash';
  el.style.transform = `translate(${x}px, ${y}px) rotate(${gunAngle}rad)`;
  fxLayer.appendChild(el); addFx(el, 0.06);
}
function toast(text) {
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = text;
  fxLayer.appendChild(el); addFx(el, 1.4);
}

/* =====================================================================
   Bed (fixed in the center), swinging arm & shooting
   ===================================================================== */
// Shoulder position in screen pixels
function armPivot() {
  return { x: bedX - bedW / 2 + ARM_PIVOT.x * bedScale, y: bedTopY + ARM_PIVOT.y * bedScale };
}
// Angle (radians, 0 = straight up) from the shoulder to the crosshair
function aimTarget() {
  const p = armPivot();
  return clamp(Math.atan2(mouse.x - p.x, p.y - mouse.y), -CONFIG.maxArmAngle, CONFIG.maxArmAngle);
}

function updateBed(dt) {
  bedX = W / 2;                                         // bed stays in the exact center
  gunAngle += (aimTarget() - gunAngle) * (1 - Math.exp(-CONFIG.armFollow * dt));
  recoil = Math.max(0, recoil - 40 * dt);

  bed.style.transform = `translate3d(${bedX - bedW / 2}px, ${bedTopY}px, 0) scale(${bedScale})`;
  arm.style.transform = `rotate(${gunAngle}rad) translateY(${recoil}px)`;   // the right arm swings left/right

  // Dashed aim line: from the gun muzzle toward the crosshair
  const p = armPivot(), L = ARM_LEN * bedScale;
  const mx = p.x + Math.sin(gunAngle) * L, my = p.y - Math.cos(gunAngle) * L;
  aim.style.height = Math.max(0, Math.hypot(mouse.x - p.x, mouse.y - p.y) - L) + 'px';
  aim.style.transform = `translate(${mx}px, ${my}px) rotate(${gunAngle + Math.PI}rad)`;
}

function shoot() {
  if (state.mode !== 'playing' || state.cooldown > 0) return;
  state.cooldown = CONFIG.fireCooldown;

  const p = armPivot();
  const dx = Math.sin(gunAngle), dy = -Math.cos(gunAngle);
  const mx = p.x + dx * ARM_LEN * bedScale, my = p.y + dy * ARM_LEN * bedScale;

  const el = document.createElement('div'); el.className = 'bullet';
  bulletLayer.appendChild(el);
  bullets.push({ x: mx, y: my, dx, dy, ang: gunAngle, el });

  muzzleFlash(mx, my);
  recoil = 6;
  Sound.shoot();
}

/* =====================================================================
   Mosquitoes
   ===================================================================== */
const speedMult = () => Math.min(CONFIG.maxSpeedMult, 1 + state.level * CONFIG.speedPerLevel);
const maxMosquitoes = () => Math.min(CONFIG.maxMosquitoesCap, CONFIG.maxMosquitoesStart + state.level * CONFIG.maxMosquitoesPerLevel);
const spawnInterval = () => Math.max(CONFIG.spawnIntervalMin, CONFIG.spawnIntervalStart - state.level * CONFIG.spawnIntervalDrop);

function spawnMosquito() {
  const half = CONFIG.mosquitoSize / 2;
  const el = document.createElement('div'); el.className = 'mosq'; el.innerHTML = MOSQ_SVG;
  el.style.setProperty('--flap', rand(0.055, 0.085).toFixed(3) + 's');
  const m = {
    el, x: rand(half + 10, W - half - 10), y: -half - 10,
    vx: 0, vxT: 0, turn: 0, rot: 0,
    t: rand(0, 10), phase: rand(0, Math.PI * 2), freq: rand(2, 3.6),
    spd: rand(0.85, 1.2), vy: CONFIG.baseFallSpeed * rand(0.85, 1.2),
    aimOff: rand(-0.22, 0.22)           // where on the bed it will land (fraction of bed width)
  };
  mosqLayer.appendChild(el); mosquitoes.push(m);
}

function updateMosquitoes(dt) {
  const half = CONFIG.mosquitoSize / 2, mult = speedMult();
  const biteY = bedTopY + CONFIG.biteDepth * bedScale;
  const homeStart = H * 0.4;

  for (let i = mosquitoes.length - 1; i >= 0; i--) {
    const m = mosquitoes[i];
    m.t += dt;

    // Random zig-zag: pick a new sideways target every so often
    m.turn -= dt;
    if (m.turn <= 0) { m.turn = rand(0.4, 1.3); m.vxT = rand(-1, 1) * CONFIG.horizontalSpeed * mult * m.spd; }
    m.vx += (m.vxT - m.vx) * (1 - Math.exp(-3 * dt));

    // Near the bottom the zig-zag calms down and the mosquito homes in on the centered bed
    const prog = clamp((m.y - homeStart) / (biteY - homeStart), 0, 1);
    const calm = 1 - 0.85 * prog;
    m.x += (m.vx + Math.cos(m.t * m.freq + m.phase) * CONFIG.wobbleAmp * mult * m.spd) * calm * dt;
    const vyNow = m.vy * mult;
    m.y += (vyNow + Math.sin(m.t * m.freq * 1.7 + m.phase) * 18) * dt;
    m.x += (bedX + m.aimOff * bedW - m.x) * CONFIG.homingStrength * prog * dt;

    // Bounce off the screen edges
    if (m.x < half) { m.x = half; m.vx = Math.abs(m.vx); m.vxT = Math.abs(m.vxT); }
    if (m.x > W - half) { m.x = W - half; m.vx = -Math.abs(m.vx); m.vxT = -Math.abs(m.vxT); }

    // Tilt toward the flight direction
    const tgt = clamp(-Math.atan2(m.vx, vyNow) * 57.3, -40, 40);
    m.rot += (tgt - m.rot) * (1 - Math.exp(-8 * dt));
    m.el.style.transform = `translate3d(${m.x - half}px, ${m.y - half}px, 0) rotate(${m.rot}deg)`;

    // Collision with the character/bed (the second check is just a safety net)
    if ((m.y >= biteY && Math.abs(m.x - bedX) < bedW * 0.5) || m.y > H + 40) bite(i);
  }
}

function killMosquito(j) {
  const m = mosquitoes.splice(j, 1)[0];
  m.el.remove();
  splat(m.x, m.y, false);
  Sound.hit(); Voice.kill.play();
  state.score++; setScore(state.score);

  const lvl = Math.floor(state.score / CONFIG.killsPerLevel);
  if (lvl > state.level) {
    state.level = lvl;
    levelEl.textContent = 'LEVEL ' + (lvl + 1);
    toast('LEVEL ' + (lvl + 1));
    Sound.setTempo(1 + Math.min(lvl, 10) * 0.025);
    Sound.levelUp();
  }
}

function bite(i) {
  const m = mosquitoes.splice(i, 1)[0];
  m.el.remove();
  splat(m.x, m.y, true);
  state.lives--; updateHearts();
  retrigger(bedInner, 'shake'); retrigger(hurtEl, 'on');
  setFace('hurt'); hurtT = 0.5;
  if (!Voice.bite.play()) Sound.hurt();      // bite.mp3 plays here (beep only if the file is missing)
  if (state.lives <= 0) gameOver();
}

/* =====================================================================
   Bullets
   ===================================================================== */
function updateBullets(dt) {
  const R = CONFIG.hitRadius + 4;
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    let dist = CONFIG.bulletSpeed * dt, hit = false;

    // Move in small sub-steps so fast bullets can't skip through a mosquito
    while (dist > 0 && !hit) {
      const s = Math.min(dist, 10);
      b.x += b.dx * s; b.y += b.dy * s; dist -= s;
      for (let j = mosquitoes.length - 1; j >= 0; j--) {
        const ex = mosquitoes[j].x - b.x, ey = mosquitoes[j].y - b.y;
        if (ex * ex + ey * ey < R * R) { killMosquito(j); hit = true; break; }
      }
    }

    if (hit || b.y < -30 || b.x < -30 || b.x > W + 30 || b.y > H + 30) {
      b.el.remove(); bullets.splice(i, 1);
    } else {
      b.el.style.transform = `translate3d(${b.x - 2.5}px, ${b.y - 9}px, 0) rotate(${b.ang}rad)`;
    }
  }
}

/* =====================================================================
   Game flow
   ===================================================================== */
function update(dt) {
  state.cooldown = Math.max(0, state.cooldown - dt);
  if (hurtT > 0) { hurtT -= dt; if (hurtT <= 0 && state.mode === 'playing') setFace('normal'); }

  updateBed(dt);

  state.spawnT -= dt;
  if (state.spawnT <= 0 && mosquitoes.length < maxMosquitoes()) {
    spawnMosquito();
    state.spawnT = spawnInterval() * rand(0.7, 1.3);
  }

  updateMosquitoes(dt);
  if (state.mode === 'playing') updateBullets(dt);
  updateFx(dt);
}

function clearField() {
  mosquitoes.length = 0; bullets.length = 0; fx.length = 0;
  mosqLayer.innerHTML = ''; bulletLayer.innerHTML = ''; fxLayer.innerHTML = '';
}

function resetGame() {
  clearField();
  state.score = 0; state.lives = CONFIG.lives; state.level = 0; state.cooldown = 0; state.spawnT = 0.6;
  hurtT = 0; setFace('normal');
  scoreNum.textContent = '0'; levelEl.textContent = 'LEVEL 1';
  Sound.setTempo(1);
  buildHearts(); updateHearts();
}

function startGame() {
  Voice.stopAll();
  Voice.primeAll();
  Sound.init();                       // audio may only start after a user gesture
  resetGame();
  startOverlay.classList.remove('show'); overOverlay.classList.remove('show');
  game.classList.remove('paused'); pauseBtn.innerHTML = PAUSE_ICON;
  setMode('playing');
  Sound.startMusic();
  document.activeElement && document.activeElement.blur();
}

function gameOver() {
  setMode('over');
  Sound.stopMusic(); Sound.gameOver(); Voice.kill.stop();   // the bite clip is allowed to finish
  setFace('dead');
  const isNew = state.score > best;
  if (isNew) { best = state.score; try { localStorage.setItem(CONFIG.storageKey, String(best)); } catch (e) {} }
  $('finalScore').textContent = state.score;
  $('finalBest').textContent = best;
  $('newBest').style.display = isNew && state.score > 0 ? 'block' : 'none';
  setTimeout(() => { if (state.mode === 'over') { overOverlay.classList.add('show'); $('restartBtn').focus(); } }, 700);
}

function togglePause() {
  if (state.mode === 'playing') {
    setMode('paused'); game.classList.add('paused');
    pauseBtn.innerHTML = PLAY_ICON; Sound.pause(); Voice.pauseAll();
  } else if (state.mode === 'paused') {
    setMode('playing'); game.classList.remove('paused');
    pauseBtn.innerHTML = PAUSE_ICON; Sound.resume(); Voice.resumeAll();
  }
}

function toggleMute() { Sound.toggleMute(); setSoundIcon(); }

$('startBtn').addEventListener('click', startGame);
$('restartBtn').addEventListener('click', startGame);
pauseBtn.addEventListener('click', () => { togglePause(); pauseBtn.blur(); });
muteBtn.addEventListener('click', () => { toggleMute(); muteBtn.blur(); });

/* =====================================================================
   Main loop (requestAnimationFrame)
   ===================================================================== */
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);   // clamp so a lag spike can't teleport things
  last = now;

  if (state.mode === 'playing') update(dt);
  else if (state.mode === 'ready') updateBed(dt);
  else if (state.mode === 'over') updateFx(dt);

  requestAnimationFrame(frame);
}

/* ---------- Init ---------- */
layout();
setPointer(mouse.x, mouse.y);
pauseBtn.innerHTML = PAUSE_ICON;
setSoundIcon();
buildHearts(); updateHearts();
$('startBest').textContent = best;
updateBed(1);
requestAnimationFrame(frame);
