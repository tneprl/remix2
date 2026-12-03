(() => {
  'use strict';

  /* =========================================================
   * 1. DEFAULT MEMBERS & CONSTANTS
   * ========================================================= */
  const DEFAULT_MEMBER_NAMES = [
    '권준혁', '김민경', '김윤빈', '김선태', '김재형',
    '박수연', '설중보', '이경건', '이경민', '이재',
    '전상엽', '조정일', '주강현', '김도곤', '김동현',
    '김종철', '김은성', '박주환', '윤지훈', '이승진',
    '최현주', '주강혁'
  ];

  const STORAGE_KEY = 'remix_fs_random_pick_v1';

  const MODE_LABELS = {
    slot: '슬롯머신',
    roulette: '룰렛',
    instant: '즉시 추첨'
  };

  const RAINBOW_COLORS = [
    '#ff3358', '#ff851b', '#ffd60a', '#22e584', '#18c8ff', '#5c6cff', '#c84bff'
  ];

  /* =========================================================
   * 2. CRYPTOGRAPHICALLY FAIR RANDOMNESS (UNIFORM, NO BIAS)
   * ========================================================= */
  function secureRandomInt(maxExclusive) {
    if (maxExclusive <= 1) return 0;
    if (window.crypto && window.crypto.getRandomValues) {
      const array = new Uint32Array(1);
      const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
      let value;
      do {
        window.crypto.getRandomValues(array);
        value = array[0];
      } while (value >= limit);
      return value % maxExclusive;
    }
    return Math.floor(Math.random() * maxExclusive);
  }

  function secureRandomFloat() {
    if (window.crypto && window.crypto.getRandomValues) {
      const array = new Uint32Array(1);
      window.crypto.getRandomValues(array);
      return array[0] / 0x100000000;
    }
    return Math.random();
  }

  function createDefaultMembers() {
    return DEFAULT_MEMBER_NAMES.map((name, idx) => ({
      id: `default_${idx + 1}`,
      name,
      included: true
    }));
  }

  /* =========================================================
   * 3. STATE MANAGEMENT & LOCALSTORAGE
   * ========================================================= */
  let state = loadState();
  let isDrawing = false;
  let editingMemberId = null;
  let currentBatchWinners = [];
  let confirmResolve = null;

  // Roulette wheel state
  let wheelAngle = 0;
  let wheelMembersSnapshot = [];
  let wheelHighlightIndex = -1;

  function getDefaultState() {
    return {
      initialized: true,
      members: createDefaultMembers(),
      winners: [],
      settings: {
        mode: 'slot',
        drawCount: 1,
        allowDuplicate: false,
        soundEnabled: true
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return getDefaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return getDefaultState();

      const defaultState = getDefaultState();
      const members = Array.isArray(parsed.members)
        ? parsed.members
            .filter(m => m && typeof m.name === 'string' && m.name.trim())
            .map((m, i) => ({
              id: typeof m.id === 'string' && m.id ? m.id : `m_${i}_${Date.now()}`,
              name: m.name.trim(),
              included: m.included !== false
            }))
        : defaultState.members;

      const winners = Array.isArray(parsed.winners)
        ? parsed.winners.filter(w => w && typeof w.name === 'string' && w.name.trim())
        : [];

      const mode = ['slot', 'roulette', 'instant'].includes(parsed.settings?.mode)
        ? parsed.settings.mode
        : 'slot';
      const drawCount = Math.max(1, Math.min(50, parseInt(parsed.settings?.drawCount, 10) || 1));

      return {
        initialized: true,
        members: parsed.initialized ? members : defaultState.members,
        winners,
        settings: {
          mode,
          drawCount,
          allowDuplicate: Boolean(parsed.settings?.allowDuplicate),
          soundEnabled: parsed.settings?.soundEnabled !== false
        }
      };
    } catch {
      return getDefaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota or storage restriction errors silently
    }
  }

  /* =========================================================
   * 4. DERIVED POOL HELPERS
   * ========================================================= */
  function getWonMemberIds() {
    const set = new Set();
    for (const w of state.winners) {
      if (w.memberId) set.add(w.memberId);
    }
    return set;
  }

  function getWonCountsById() {
    const map = new Map();
    for (const w of state.winners) {
      if (w.memberId) {
        map.set(w.memberId, (map.get(w.memberId) || 0) + 1);
      }
    }
    return map;
  }

  function getIncludedMembers() {
    return state.members.filter(m => m.included);
  }

  function getRemainingPool() {
    const included = getIncludedMembers();
    if (state.settings.allowDuplicate) return included;
    const wonIds = getWonMemberIds();
    return included.filter(m => !wonIds.has(m.id));
  }

  /* =========================================================
   * 5. WEB AUDIO SOUND ENGINE (NO EXTERNAL FILES NEEDED)
   * ========================================================= */
  const SoundEngine = (() => {
    let ctx = null;
    let lastTickAt = 0;

    function ensureContext() {
      if (!state.settings.soundEnabled) return null;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!ctx) ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function playTick(progress = 0.5) {
      const nowMs = performance.now();
      if (nowMs - lastTickAt < 34) return;
      lastTickAt = nowMs;

      const audio = ensureContext();
      if (!audio) return;
      const now = audio.currentTime;

      // Crisp percussive click/tick that rises slightly in pitch as excitement builds
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'triangle';
      const freq = 520 + progress * 340;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(170, now + 0.045);

      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(now);
      osc.stop(now + 0.055);
    }

    function playWinFanfare() {
      const audio = ensureContext();
      if (!audio) return;
      const now = audio.currentTime;

      // Bright stadium brass/synth fanfare chord progression (C5 -> E5 -> G5 -> C6 + sparkle)
      const notes = [
        { f: 523.25, t: 0.00, d: 0.22, v: 0.16, type: 'triangle' },
        { f: 659.25, t: 0.09, d: 0.24, v: 0.16, type: 'triangle' },
        { f: 783.99, t: 0.18, d: 0.28, v: 0.18, type: 'triangle' },
        { f: 1046.50, t: 0.27, d: 0.72, v: 0.20, type: 'triangle' },
        // Warm backing chord
        { f: 261.63, t: 0.27, d: 0.75, v: 0.12, type: 'sine' },
        { f: 523.25, t: 0.27, d: 0.72, v: 0.11, type: 'sine' },
        { f: 659.25, t: 0.27, d: 0.72, v: 0.11, type: 'sine' },
        { f: 783.99, t: 0.27, d: 0.72, v: 0.11, type: 'sine' },
        // High shimmer
        { f: 1318.51, t: 0.36, d: 0.45, v: 0.08, type: 'sine' },
        { f: 1567.98, t: 0.44, d: 0.50, v: 0.07, type: 'sine' }
      ];

      for (const n of notes) {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = n.type;
        osc.frequency.setValueAtTime(n.f, now + n.t);

        gain.gain.setValueAtTime(0.0001, now + n.t);
        gain.gain.linearRampToValueAtTime(n.v, now + n.t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + n.t + n.d);

        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(now + n.t);
        osc.stop(now + n.t + n.d + 0.03);
      }

      // Subtle celebratory bass punch
      const punch = audio.createOscillator();
      const pGain = audio.createGain();
      punch.type = 'sine';
      punch.frequency.setValueAtTime(150, now + 0.27);
      punch.frequency.exponentialRampToValueAtTime(42, now + 0.48);
      pGain.gain.setValueAtTime(0.24, now + 0.27);
      pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      punch.connect(pGain);
      pGain.connect(audio.destination);
      punch.start(now + 0.27);
      punch.stop(now + 0.52);
    }

    function playPopChime() {
      const audio = ensureContext();
      if (!audio) return;
      const now = audio.currentTime;
      const freqs = [587.33, 880.0, 1174.66];
      freqs.forEach((f, idx) => {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now + idx * 0.05);
        gain.gain.setValueAtTime(0.14, now + idx * 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.32);
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(now + idx * 0.05);
        osc.stop(now + idx * 0.05 + 0.35);
      });
    }

    return { playTick, playWinFanfare, playPopChime, ensureContext };
  })();

  /* =========================================================
   * 6. RAINBOW CONFETTI & FIREWORKS ENGINE
   * ========================================================= */
  const CelebrationFX = (() => {
    const canvas = document.getElementById('fxCanvas');
    const ctx = canvas.getContext('2d');
    let particles = [];
    let rafId = null;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    window.addEventListener('resize', resize);
    resize();

    function spawnConfetti(count = 110) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const palette = [...RAINBOW_COLORS, '#ffffff'];

      for (let i = 0; i < count; i++) {
        const fromLeft = i % 2 === 0;
        const x = fromLeft ? w * (0.1 + Math.random() * 0.25) : w * (0.65 + Math.random() * 0.25);
        const y = h * (0.35 + Math.random() * 0.2);
        const angle = fromLeft
          ? -Math.PI / 2 + (Math.random() * 0.9 - 0.15)
          : -Math.PI / 2 - (Math.random() * 0.9 - 0.15);
        const speed = 7 + Math.random() * 11;

        particles.push({
          kind: 'confetti',
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 2,
          size: 6 + Math.random() * 7,
          aspect: 0.45 + Math.random() * 0.35,
          color: palette[Math.floor(Math.random() * palette.length)],
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.24,
          tilt: Math.random() * Math.PI * 2,
          vtilt: 0.1 + Math.random() * 0.16,
          alpha: 1,
          decay: 0.006 + Math.random() * 0.005
        });
      }
      startLoop();
    }

    function spawnFirework(cx, cy, sparkCount = 46) {
      const palette = [...RAINBOW_COLORS, '#ffffff'];
      for (let i = 0; i < sparkCount; i++) {
        const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.14;
        const speed = 2.5 + Math.random() * 7.8;
        particles.push({
          kind: 'spark',
          x: cx,
          y: cy,
          px: cx,
          py: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          radius: 2 + Math.random() * 2.2,
          color: palette[Math.floor(Math.random() * palette.length)],
          alpha: 1,
          decay: 0.015 + Math.random() * 0.012
        });
      }
      startLoop();
    }

    function celebrate(intensity = 'full') {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (intensity === 'full') {
        spawnConfetti(120);
        spawnFirework(w * 0.26, h * 0.32, 48);
        spawnFirework(w * 0.74, h * 0.32, 48);
        setTimeout(() => spawnFirework(w * 0.5, h * 0.24, 56), 240);
      } else {
        spawnConfetti(60);
        spawnFirework(w * 0.5, h * 0.3, 36);
      }
    }

    function startLoop() {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(tick);
    }

    function tick() {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        if (p.kind === 'confetti') {
          p.x += p.vx;
          p.y += p.vy;
          p.vx *= 0.985;
          p.vy = p.vy * 0.985 + 0.24;
          p.rot += p.vrot;
          p.tilt += p.vtilt;
          p.alpha -= p.decay;

          if (p.alpha <= 0 || p.y > window.innerHeight + 40) {
            particles.splice(i, 1);
            continue;
          }

          ctx.save();
          ctx.globalAlpha = Math.max(0, p.alpha);
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(1, Math.cos(p.tilt));
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size * p.aspect / 2, p.size, p.size * p.aspect);
          ctx.restore();
        } else {
          p.px = p.x;
          p.py = p.y;
          p.x += p.vx;
          p.y += p.vy;
          p.vx *= 0.955;
          p.vy = p.vy * 0.955 + 0.11;
          p.alpha -= p.decay;

          if (p.alpha <= 0) {
            particles.splice(i, 1);
            continue;
          }

          ctx.save();
          ctx.globalAlpha = Math.max(0, p.alpha);
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.radius;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.px, p.py);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          ctx.restore();
        }
      }

      if (particles.length > 0) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    }

    return { celebrate };
  })();

  /* =========================================================
   * 7. DOM REFERENCES
   * ========================================================= */
  const els = {
    arenaCard: document.getElementById('arenaCard'),
    stageStatusBadge: document.getElementById('stageStatusBadge'),
    stageStatusText: document.getElementById('stageStatusText'),

    // Stages
    slotStage: document.getElementById('slotStage'),
    slotPrev: document.getElementById('slotPrev'),
    slotMainName: document.getElementById('slotMainName'),
    slotNext: document.getElementById('slotNext'),

    rouletteStage: document.getElementById('rouletteStage'),
    rouletteCanvas: document.getElementById('rouletteCanvas'),
    roulettePointer: document.getElementById('roulettePointer'),
    rouletteWinnerOverlay: document.getElementById('rouletteWinnerOverlay'),
    rouletteWinnerLabel: document.getElementById('rouletteWinnerLabel'),
    rouletteWinnerName: document.getElementById('rouletteWinnerName'),
    btnDismissRouletteOverlay: document.getElementById('btnDismissRouletteOverlay'),

    instantStage: document.getElementById('instantStage'),
    instantMainName: document.getElementById('instantMainName'),

    batchWinnersBar: document.getElementById('batchWinnersBar'),

    // Main CTA
    btnDraw: document.getElementById('btnDraw'),
    btnDrawText: document.getElementById('btnDrawText'),

    // Header
    btnToggleSound: document.getElementById('btnToggleSound'),
    iconSoundOn: document.getElementById('iconSoundOn'),
    iconSoundOff: document.getElementById('iconSoundOff'),
    soundLabel: document.getElementById('soundLabel'),
    btnFullscreen: document.getElementById('btnFullscreen'),
    iconFsEnter: document.getElementById('iconFsEnter'),
    iconFsExit: document.getElementById('iconFsExit'),
    fsLabel: document.getElementById('fsLabel'),
    btnOpenPanel: document.getElementById('btnOpenPanel'),
    headerWinnerBadge: document.getElementById('headerWinnerBadge'),

    // Meta Pills
    pillMode: document.getElementById('pillMode'),
    pillModeVal: document.getElementById('pillModeVal'),
    pillCountVal: document.getElementById('pillCountVal'),
    pillDupVal: document.getElementById('pillDupVal'),
    pillLatestVal: document.getElementById('pillLatestVal'),

    // Bottom Stats
    statTotal: document.getElementById('statTotal'),
    statEligible: document.getElementById('statEligible'),
    statRemaining: document.getElementById('statRemaining'),
    statWinners: document.getElementById('statWinners'),

    // Drawer & Tabs
    drawerBackdrop: document.getElementById('drawerBackdrop'),
    sideDrawer: document.getElementById('sideDrawer'),
    btnClosePanel: document.getElementById('btnClosePanel'),
    tabMembersCount: document.getElementById('tabMembersCount'),
    tabHistoryCount: document.getElementById('tabHistoryCount'),

    // Settings Controls
    inputDrawCount: document.getElementById('inputDrawCount'),
    btnCountMinus: document.getElementById('btnCountMinus'),
    btnCountPlus: document.getElementById('btnCountPlus'),
    countPresets: document.getElementById('countPresets'),
    chkAllowDuplicate: document.getElementById('chkAllowDuplicate'),
    chkSoundEnabled: document.getElementById('chkSoundEnabled'),

    // Members Controls
    addMemberForm: document.getElementById('addMemberForm'),
    inputNewMember: document.getElementById('inputNewMember'),
    btnSelectAll: document.getElementById('btnSelectAll'),
    btnDeselectAll: document.getElementById('btnDeselectAll'),
    btnRestoreDefault: document.getElementById('btnRestoreDefault'),
    memberList: document.getElementById('memberList'),

    // History Controls
    btnCopyHistory: document.getElementById('btnCopyHistory'),
    btnUndoLast: document.getElementById('btnUndoLast'),
    btnClearHistory: document.getElementById('btnClearHistory'),
    historyList: document.getElementById('historyList'),

    // Modal & Toast
    confirmModal: document.getElementById('confirmModal'),
    confirmTitle: document.getElementById('confirmTitle'),
    confirmMessage: document.getElementById('confirmMessage'),
    btnConfirmCancel: document.getElementById('btnConfirmCancel'),
    btnConfirmOk: document.getElementById('btnConfirmOk'),
    toastContainer: document.getElementById('toastContainer')
  };

  /* =========================================================
   * 8. TOAST & CUSTOM CONFIRM MODAL
   * ========================================================= */
  function showToast(message, isError = false) {
    const el = document.createElement('div');
    el.className = `toast${isError ? ' is-error' : ''}`;
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  function askConfirm(title, message, okLabel = '확인') {
    return new Promise(resolve => {
      confirmResolve = resolve;
      els.confirmTitle.textContent = title;
      els.confirmMessage.textContent = message;
      els.btnConfirmOk.textContent = okLabel;
      els.confirmModal.classList.add('open');
      els.btnConfirmOk.focus();
    });
  }

  function closeConfirm(result) {
    els.confirmModal.classList.remove('open');
    if (confirmResolve) {
      const fn = confirmResolve;
      confirmResolve = null;
      fn(result);
    }
  }

  els.btnConfirmCancel.addEventListener('click', () => closeConfirm(false));
  els.btnConfirmOk.addEventListener('click', () => closeConfirm(true));
  els.confirmModal.addEventListener('click', e => {
    if (e.target === els.confirmModal) closeConfirm(false);
  });

  /* =========================================================
   * 9. ROULETTE CANVAS RENDERING (EQUAL SLICES FOR ALL)
   * ========================================================= */
  const rouletteCtx = els.rouletteCanvas.getContext('2d');

  function drawRouletteWheel(membersList, angle, highlightIdx = -1) {
    const canvas = els.rouletteCanvas;
    const size = canvas.width;
    const cx = size / 2;
    const cy = size / 2;
    const outerR = size / 2 - 14;
    const innerR = outerR * 0.18;

    rouletteCtx.clearRect(0, 0, size, size);

    // Outer metallic / rainbow bezel
    const bezelGrad = rouletteCtx.createLinearGradient(0, 0, size, size);
    RAINBOW_COLORS.forEach((c, idx) => {
      bezelGrad.addColorStop(idx / (RAINBOW_COLORS.length - 1), c);
    });

    rouletteCtx.beginPath();
    rouletteCtx.arc(cx, cy, outerR + 8, 0, Math.PI * 2);
    rouletteCtx.fillStyle = '#0c0f18';
    rouletteCtx.fill();
    rouletteCtx.lineWidth = 6;
    rouletteCtx.strokeStyle = bezelGrad;
    rouletteCtx.stroke();

    const count = membersList.length;

    if (count === 0) {
      rouletteCtx.beginPath();
      rouletteCtx.arc(cx, cy, outerR, 0, Math.PI * 2);
      rouletteCtx.fillStyle = '#151926';
      rouletteCtx.fill();

      rouletteCtx.fillStyle = '#94a3b8';
      rouletteCtx.font = '700 32px "Noto Sans KR", sans-serif';
      rouletteCtx.textAlign = 'center';
      rouletteCtx.textBaseline = 'middle';
      rouletteCtx.fillText('추첨 대상 없음', cx, cy);
      return;
    }

    const sliceAngle = (Math.PI * 2) / count;

    for (let i = 0; i < count; i++) {
      const start = angle + i * sliceAngle;
      const end = start + sliceAngle;
      const hue = Math.round((i * 360) / count);
      const isHighlight = i === highlightIdx;

      // Rich dark-compatible rainbow gradient per slice
      const sliceGrad = rouletteCtx.createRadialGradient(cx, cy, innerR * 0.8, cx, cy, outerR);
      if (isHighlight) {
        sliceGrad.addColorStop(0, `hsl(${hue}, 88%, 52%)`);
        sliceGrad.addColorStop(1, `hsl(${hue}, 92%, 44%)`);
      } else {
        const lightnessOuter = i % 2 === 0 ? 38 : 32;
        const lightnessInner = i % 2 === 0 ? 22 : 18;
        sliceGrad.addColorStop(0, `hsl(${hue}, 62%, ${lightnessInner}%)`);
        sliceGrad.addColorStop(1, `hsl(${hue}, 78%, ${lightnessOuter}%)`);
      }

      rouletteCtx.beginPath();
      rouletteCtx.moveTo(cx, cy);
      rouletteCtx.arc(cx, cy, outerR, start, end);
      rouletteCtx.closePath();
      rouletteCtx.fillStyle = sliceGrad;
      rouletteCtx.fill();

      if (count > 1) {
        rouletteCtx.lineWidth = isHighlight ? 4 : 2;
        rouletteCtx.strokeStyle = isHighlight ? '#ffffff' : 'rgba(7, 8, 12, 0.78)';
        rouletteCtx.stroke();
      }

      // Member Name Label
      rouletteCtx.save();
      rouletteCtx.translate(cx, cy);
      const midAngle = start + sliceAngle / 2;
      rouletteCtx.rotate(midAngle);

      const fontSize = count <= 8 ? 30 : count <= 14 ? 24 : count <= 24 ? 20 : 16;
      rouletteCtx.font = `800 ${fontSize}px "Noto Sans KR", sans-serif`;
      rouletteCtx.textAlign = 'right';
      rouletteCtx.textBaseline = 'middle';
      rouletteCtx.fillStyle = '#ffffff';
      rouletteCtx.shadowColor = 'rgba(0, 0, 0, 0.78)';
      rouletteCtx.shadowBlur = 6;

      const label = membersList[i].name.length > 7
        ? membersList[i].name.slice(0, 6) + '…'
        : membersList[i].name;

      if (count === 1) {
        rouletteCtx.textAlign = 'center';
        rouletteCtx.font = '900 44px "Noto Sans KR", sans-serif';
        rouletteCtx.fillText(label, 0, -outerR * 0.45);
      } else {
        rouletteCtx.fillText(label, outerR - 26, 0);
      }
      rouletteCtx.restore();
    }

    // Pegs at slice borders
    if (count > 1) {
      for (let i = 0; i < count; i++) {
        const pegAngle = angle + i * sliceAngle;
        const px = cx + Math.cos(pegAngle) * (outerR - 6);
        const py = cy + Math.sin(pegAngle) * (outerR - 6);
        rouletteCtx.beginPath();
        rouletteCtx.arc(px, py, 4.2, 0, Math.PI * 2);
        rouletteCtx.fillStyle = '#ffffff';
        rouletteCtx.fill();
        rouletteCtx.lineWidth = 1.5;
        rouletteCtx.strokeStyle = '#07080c';
        rouletteCtx.stroke();
      }
    }

    // Center Hub
    rouletteCtx.beginPath();
    rouletteCtx.arc(cx, cy, innerR, 0, Math.PI * 2);
    rouletteCtx.fillStyle = '#0c0f18';
    rouletteCtx.fill();
    rouletteCtx.lineWidth = 4;
    rouletteCtx.strokeStyle = bezelGrad;
    rouletteCtx.stroke();

    rouletteCtx.fillStyle = '#ffffff';
    rouletteCtx.font = '700 22px "Bebas Neue", sans-serif';
    rouletteCtx.textAlign = 'center';
    rouletteCtx.textBaseline = 'middle';
    rouletteCtx.fillText('REMIX FS', cx, cy + 1);
  }

  /* =========================================================
   * 10. UI RENDERING
   * ========================================================= */
  function setStageStatus(text, type = 'idle') {
    els.stageStatusText.textContent = text;
    els.stageStatusBadge.classList.toggle('is-drawing', type === 'drawing');
    els.stageStatusBadge.classList.toggle('is-win', type === 'win');
  }

  function renderBatchChips(items) {
    if (!items || items.length <= 1) {
      els.batchWinnersBar.classList.remove('show');
      els.batchWinnersBar.innerHTML = '';
      return;
    }
    els.batchWinnersBar.innerHTML = items.map(item => `
      <div class="batch-chip">
        <span class="chip-order">#${item.order}</span>
        <span>${escapeHtml(item.name)}</span>
      </div>
    `).join('');
    els.batchWinnersBar.classList.add('show');
  }

  function renderStatsAndMeta() {
    const total = state.members.length;
    const included = getIncludedMembers().length;
    const remaining = getRemainingPool().length;
    const winnersCount = state.winners.length;

    els.statTotal.textContent = total;
    els.statEligible.textContent = included;
    els.statRemaining.textContent = remaining;
    els.statWinners.textContent = winnersCount;

    els.headerWinnerBadge.textContent = winnersCount;
    els.tabMembersCount.textContent = total;
    els.tabHistoryCount.textContent = winnersCount;

    // Meta pills
    els.pillModeVal.textContent = MODE_LABELS[state.settings.mode];
    els.pillMode.className = `meta-pill mode-${state.settings.mode}`;
    els.pillCountVal.textContent = `${state.settings.drawCount}명`;
    els.pillDupVal.textContent = state.settings.allowDuplicate ? '허용' : '금지';

    const latest = state.winners[state.winners.length - 1];
    els.pillLatestVal.textContent = latest ? `${latest.name} (#${state.winners.length})` : '없음';

    // Sound UI
    const soundOn = state.settings.soundEnabled;
    els.iconSoundOn.style.display = soundOn ? 'block' : 'none';
    els.iconSoundOff.style.display = soundOn ? 'none' : 'block';
    els.soundLabel.textContent = soundOn ? '효과음 ON' : '효과음 OFF';
    els.btnToggleSound.classList.toggle('is-muted', !soundOn);
    els.chkSoundEnabled.checked = soundOn;

    // Settings Controls sync
    els.inputDrawCount.value = state.settings.drawCount;
    els.chkAllowDuplicate.checked = state.settings.allowDuplicate;

    document.querySelectorAll('.mode-card').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === state.settings.mode);
    });
    document.querySelectorAll('#countPresets .preset-chip').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.count) === state.settings.drawCount);
    });
  }

  function renderStageMode() {
    const mode = state.settings.mode;
    els.slotStage.style.display = mode === 'slot' ? 'flex' : 'none';
    els.rouletteStage.style.display = mode === 'roulette' ? 'flex' : 'none';
    els.instantStage.style.display = mode === 'instant' ? 'flex' : 'none';

    if (!isDrawing && mode === 'roulette') {
      wheelMembersSnapshot = getRemainingPool();
      wheelHighlightIndex = -1;
      drawRouletteWheel(wheelMembersSnapshot, wheelAngle, -1);
    }
  }

  function renderMembersList() {
    const wonCounts = getWonCountsById();

    if (state.members.length === 0) {
      els.memberList.innerHTML = `<div class="empty-state">등록된 회원이 없습니다.<br>위에서 회원을 추가하거나 <strong>기본 명단 복구</strong>를 눌러 주세요.</div>`;
      return;
    }

    els.memberList.innerHTML = state.members.map(member => {
      const wonCount = wonCounts.get(member.id) || 0;
      const isEditing = editingMemberId === member.id;
      const classes = [
        'member-item',
        !member.included ? 'is-excluded' : '',
        wonCount > 0 ? 'is-won' : ''
      ].filter(Boolean).join(' ');

      if (isEditing) {
        return `
          <div class="${classes}" data-member-id="${member.id}">
            <div class="member-left">
              <input type="text" class="inline-edit-input" data-edit-input="${member.id}" value="${escapeAttr(member.name)}" maxlength="20" />
            </div>
            <div class="item-actions">
              <button type="button" class="btn btn-sm btn-primary" data-action="save-edit" data-id="${member.id}">저장</button>
              <button type="button" class="btn btn-sm" data-action="cancel-edit">취소</button>
            </div>
          </div>
        `;
      }

      return `
        <div class="${classes}" data-member-id="${member.id}">
          <label class="member-left" style="cursor:pointer;">
            <input type="checkbox" class="member-checkbox" data-action="toggle-include" data-id="${member.id}" ${member.included ? 'checked' : ''} />
            <span class="member-name">${escapeHtml(member.name)}</span>
            ${wonCount > 0 ? `<span class="badge badge-won">${wonCount > 1 ? `당첨 ×${wonCount}` : '당첨'}</span>` : ''}
            ${!member.included ? `<span class="badge badge-excluded">제외</span>` : ''}
          </label>
          <div class="item-actions">
            <button type="button" class="mini-icon-btn" data-action="start-edit" data-id="${member.id}" title="이름 수정" aria-label="${escapeAttr(member.name)} 수정">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 20h9"></path>
                <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path>
              </svg>
            </button>
            <button type="button" class="mini-icon-btn danger" data-action="delete-member" data-id="${member.id}" title="회원 삭제" aria-label="${escapeAttr(member.name)} 삭제">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                <path d="M10 11v6"></path>
                <path d="M14 11v6"></path>
              </svg>
            </button>
          </div>
        </div>
      `;
    }).join('');

    if (editingMemberId) {
      const input = els.memberList.querySelector(`[data-edit-input="${editingMemberId}"]`);
      if (input) {
        input.focus();
        input.select();
      }
    }
  }

  function renderHistoryList() {
    const hasHistory = state.winners.length > 0;
    els.btnCopyHistory.disabled = !hasHistory;
    els.btnUndoLast.disabled = !hasHistory;
    els.btnClearHistory.disabled = !hasHistory;

    if (!hasHistory) {
      els.historyList.innerHTML = `<div class="empty-state">아직 당첨 기록이 없습니다.<br><strong>추첨 시작</strong> 버튼 또는 <strong>Space</strong> 키로 추첨을 진행해 보세요.</div>`;
      return;
    }

    // Display newest first with true draw order (#1, #2, ...)
    const rows = state.winners
      .map((w, idx) => ({ ...w, order: idx + 1 }))
      .reverse();

    els.historyList.innerHTML = rows.map(rec => {
      const timeStr = formatTime(rec.timestamp);
      return `
        <div class="history-item">
          <div class="history-left">
            <span class="history-order">#${rec.order}</span>
            <div class="history-info">
              <span class="history-name">${escapeHtml(rec.name)}</span>
              <span class="history-meta">${timeStr} · ${MODE_LABELS[rec.mode] || '추첨'}</span>
            </div>
          </div>
          <button type="button" class="mini-icon-btn danger" data-action="delete-history" data-id="${rec.id}" title="기록 삭제 및 추첨 대상 복구" aria-label="${escapeAttr(rec.name)} 기록 삭제">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      `;
    }).join('');
  }

  function renderAll() {
    renderStatsAndMeta();
    renderStageMode();
    renderMembersList();
    renderHistoryList();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /* =========================================================
   * 11. DRAW ANIMATIONS (SLOT / ROULETTE / INSTANT)
   * ========================================================= */
  function animateSlotSingle(pool, winner, durationMs = 3800) {
    return new Promise(resolve => {
      const totalSteps = Math.max(38, Math.min(54, Math.round(durationMs / 75)));
      const sequence = [];

      // Build reel sequence with no consecutive duplicates when pool.length > 1
      for (let i = 0; i < totalSteps - 1; i++) {
        let pick = pool[secureRandomInt(pool.length)];
        if (pool.length > 1 && i > 0 && pick.id === sequence[i - 1].id) {
          pick = pool[(pool.findIndex(p => p.id === pick.id) + 1 + secureRandomInt(pool.length - 1)) % pool.length];
        }
        sequence.push(pick);
      }
      // Avoid duplicating the winner right before the final landing step
      if (pool.length > 1 && sequence.length > 0 && sequence[sequence.length - 1].id === winner.id) {
        const altIdx = (pool.findIndex(p => p.id === winner.id) + 1) % pool.length;
        sequence[sequence.length - 1] = pool[altIdx];
      }
      sequence.push(winner);

      // Precompute eased step timestamps (fast at start, dramatic slow-down at end)
      const timestamps = [];
      for (let k = 0; k < sequence.length; k++) {
        const p = k / (sequence.length - 1);
        timestamps.push(durationMs * Math.pow(p, 2.75));
      }

      els.slotMainName.classList.remove('is-idle', 'is-winner-pop');

      const startTime = performance.now();
      let stepIdx = 0;

      function frame(now) {
        const elapsed = now - startTime;
        let updated = false;

        while (stepIdx < sequence.length && elapsed >= timestamps[stepIdx]) {
          const current = sequence[stepIdx];
          const prev = stepIdx > 0
            ? sequence[stepIdx - 1]
            : pool[secureRandomInt(pool.length)];
          const next = stepIdx < sequence.length - 1
            ? sequence[stepIdx + 1]
            : pool[(pool.findIndex(p => p.id === current.id) + 1) % pool.length];

          els.slotPrev.textContent = pool.length > 1 ? prev.name : 'REMIX FS';
          els.slotMainName.textContent = current.name;
          els.slotNext.textContent = pool.length > 1 ? next.name : 'RANDOM PICK';

          els.slotMainName.classList.remove('is-tick');
          void els.slotMainName.offsetWidth;
          els.slotMainName.classList.add('is-tick');

          const progress = stepIdx / (sequence.length - 1);
          SoundEngine.playTick(progress);

          stepIdx++;
          updated = true;
        }

        if (stepIdx < sequence.length) {
          requestAnimationFrame(frame);
        } else {
          els.slotMainName.classList.remove('is-tick');
          els.slotMainName.classList.add('is-winner-pop');
          resolve();
        }
      }

      requestAnimationFrame(frame);
    });
  }

  function animateRouletteSingle(pool, winner, durationMs = 4200) {
    return new Promise(resolve => {
      wheelMembersSnapshot = pool.slice();
      wheelHighlightIndex = -1;
      els.rouletteWinnerOverlay.classList.remove('show');

      const count = pool.length;
      const winnerIdx = pool.findIndex(m => m.id === winner.id);
      const sliceAngle = (Math.PI * 2) / count;

      // Pointer sits at -PI/2 (12 o'clock)
      const pointerAngle = -Math.PI / 2;
      // Small uniform jitter inside middle 62% of winner slice so it never lands ambiguously on a line
      const jitter = count > 1 ? (secureRandomFloat() - 0.5) * sliceAngle * 0.62 : 0;
      const targetMod = pointerAngle - (winnerIdx + 0.5) * sliceAngle + jitter;

      const twoPi = Math.PI * 2;
      const currentMod = ((wheelAngle % twoPi) + twoPi) % twoPi;
      const desiredMod = ((targetMod % twoPi) + twoPi) % twoPi;
      let delta = desiredMod - currentMod;
      if (delta <= 0) delta += twoPi;

      const extraSpins = 6 + secureRandomInt(3); // 6~8 full spins
      const startAngle = wheelAngle;
      const totalRotation = extraSpins * twoPi + delta;

      const startTime = performance.now();
      let lastSliceUnderPointer = Math.floor((((pointerAngle - startAngle) % twoPi) + twoPi) % twoPi / sliceAngle);

      function easeOutQuart(t) {
        return 1 - Math.pow(1 - t, 4);
      }

      function frame(now) {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        const eased = easeOutQuart(t);

        wheelAngle = startAngle + totalRotation * eased;
        drawRouletteWheel(wheelMembersSnapshot, wheelAngle, -1);

        if (count > 1) {
          const rel = (((pointerAngle - wheelAngle) % twoPi) + twoPi) % twoPi;
          const currentSlice = Math.min(count - 1, Math.floor(rel / sliceAngle));
          if (currentSlice !== lastSliceUnderPointer) {
            lastSliceUnderPointer = currentSlice;
            SoundEngine.playTick(t);
            els.roulettePointer.classList.add('tick');
            clearTimeout(els.roulettePointer._t);
            els.roulettePointer._t = setTimeout(() => {
              els.roulettePointer.classList.remove('tick');
            }, 55);
          }
        }

        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          // Keep wheelAngle bounded cleanly
          wheelAngle = ((wheelAngle % twoPi) + twoPi) % twoPi;
          wheelHighlightIndex = winnerIdx;
          drawRouletteWheel(wheelMembersSnapshot, wheelAngle, winnerIdx);
          resolve();
        }
      }

      requestAnimationFrame(frame);
    });
  }

  /* =========================================================
   * 12. MAIN DRAW ORCHESTRATION
   * ========================================================= */
  async function runDraw() {
    if (isDrawing) return;

    // Close drawer if open so user watches the stage
    if (els.sideDrawer.classList.contains('open')) {
      closeDrawer();
    }

    const included = getIncludedMembers();
    if (included.length === 0) {
      showToast('추첨 대상 회원이 없습니다. 회원 관리에서 대상을 선택해 주세요.', true);
      return;
    }

    let initialPool = getRemainingPool();
    if (initialPool.length === 0) {
      showToast('모든 회원이 이미 당첨되었습니다. 추첨 기록을 초기화하거나 중복 당첨을 허용해 주세요.', true);
      return;
    }

    const requestedCount = state.settings.drawCount;
    let actualCount = requestedCount;

    if (!state.settings.allowDuplicate && requestedCount > initialPool.length) {
      actualCount = initialPool.length;
      showToast(`남은 추첨 대상이 ${initialPool.length}명이어서 ${initialPool.length}명만 추첨합니다.`);
    }

    // Lock UI
    isDrawing = true;
    els.btnDraw.disabled = true;
    els.btnDrawText.textContent = '추첨 진행 중...';
    els.arenaCard.classList.remove('is-winner');
    els.arenaCard.classList.add('is-drawing');
    els.rouletteWinnerOverlay.classList.remove('show');
    currentBatchWinners = [];
    renderBatchChips([]);

    // Initialize AudioContext cleanly inside user gesture
    SoundEngine.ensureContext();

    const mode = state.settings.mode;
    const batchId = `batch_${Date.now()}_${secureRandomInt(100000)}`;

    try {
      for (let pickIndex = 0; pickIndex < actualCount; pickIndex++) {
        const currentPool = getRemainingPool();
        if (currentPool.length === 0) break;

        // Uniform unbiased random selection
        const winner = currentPool[secureRandomInt(currentPool.length)];
        const stepLabel = actualCount > 1
          ? `추첨 중 (${pickIndex + 1} / ${actualCount})`
          : '추첨 진행 중...';

        els.arenaCard.classList.remove('is-winner');
        els.arenaCard.classList.add('is-drawing');
        setStageStatus(stepLabel, 'drawing');

        if (mode === 'slot') {
          const duration = actualCount > 1 ? 3200 : 3800;
          await animateSlotSingle(currentPool, winner, duration);
        } else if (mode === 'roulette') {
          const duration = actualCount > 1 ? 3500 : 4200;
          await animateRouletteSingle(currentPool, winner, duration);
        } else {
          // Instant mode: immediate reveal (gentle sequential beat when drawing multiple)
          if (pickIndex > 0) {
            await sleep(420);
          }
          els.instantMainName.classList.remove('is-idle', 'is-winner-pop');
          void els.instantMainName.offsetWidth;
          els.instantMainName.textContent = winner.name;
          els.instantMainName.classList.add('is-winner-pop');
        }

        // Commit winner record immediately after reveal
        const record = {
          id: `win_${Date.now()}_${pickIndex}_${secureRandomInt(100000)}`,
          batchId,
          memberId: winner.id,
          name: winner.name,
          mode,
          timestamp: Date.now()
        };
        state.winners.push(record);
        saveState();

        const orderNum = state.winners.length;
        currentBatchWinners.push({ order: orderNum, name: winner.name });

        // Update visual reveal & celebrate
        els.arenaCard.classList.remove('is-drawing');
        els.arenaCard.classList.add('is-winner');
        const winBadgeText = actualCount > 1
          ? `당첨 공개 (${pickIndex + 1} / ${actualCount}) · #${orderNum}`
          : `WINNER · #${orderNum} 당첨`;
        setStageStatus(winBadgeText, 'win');

        if (mode === 'roulette') {
          els.rouletteWinnerLabel.textContent = actualCount > 1
            ? `WINNER #${orderNum} (${pickIndex + 1}/${actualCount})`
            : `WINNER #${orderNum}`;
          els.rouletteWinnerName.textContent = winner.name;
          els.rouletteWinnerOverlay.classList.add('show');
        }

        renderBatchChips(currentBatchWinners);
        renderStatsAndMeta();
        renderMembersList();
        renderHistoryList();

        const isFinalPick = pickIndex === actualCount - 1;
        if (mode === 'instant' && !isFinalPick) {
          SoundEngine.playPopChime();
          CelebrationFX.celebrate('light');
        } else {
          SoundEngine.playWinFanfare();
          CelebrationFX.celebrate(isFinalPick ? 'full' : 'light');
        }

        // Brief pause between sequential winners when drawing multiple people
        if (!isFinalPick && mode !== 'instant') {
          await sleep(1650);
        }
      }

      if (actualCount > 1) {
        setStageStatus(`총 ${actualCount}명 추첨 완료!`, 'win');
      }
    } finally {
      isDrawing = false;
      els.btnDraw.disabled = false;
      els.btnDrawText.textContent = '추첨 시작';
      els.arenaCard.classList.remove('is-drawing');
    }
  }

  /* =========================================================
   * 13. DRAWER & TABS
   * ========================================================= */
  function openDrawer(tabName = 'settings') {
    if (isDrawing) return;
    switchTab(tabName);
    els.drawerBackdrop.classList.add('open');
    els.sideDrawer.classList.add('open');
  }

  function closeDrawer() {
    editingMemberId = null;
    els.drawerBackdrop.classList.remove('open');
    els.sideDrawer.classList.remove('open');
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-pane').forEach(pane => {
      pane.classList.toggle('active', pane.id === `pane-${tabName}`);
    });
  }

  els.btnOpenPanel.addEventListener('click', () => openDrawer('settings'));
  els.btnClosePanel.addEventListener('click', closeDrawer);
  els.drawerBackdrop.addEventListener('click', closeDrawer);

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-open-tab]').forEach(btn => {
    btn.addEventListener('click', () => openDrawer(btn.dataset.openTab));
  });

  /* =========================================================
   * 14. SETTINGS EVENT HANDLERS
   * ========================================================= */
  document.querySelectorAll('.mode-card').forEach(btn => {
    btn.addEventListener('click', () => {
      if (isDrawing) return;
      const nextMode = btn.dataset.mode;
      if (state.settings.mode === nextMode) return;
      state.settings.mode = nextMode;
      saveState();
      els.arenaCard.classList.remove('is-winner');
      els.rouletteWinnerOverlay.classList.remove('show');
      renderBatchChips([]);
      setStageStatus('READY TO PICK', 'idle');
      renderAll();
    });
  });

  function updateDrawCount(val) {
    const clamped = Math.max(1, Math.min(50, parseInt(val, 10) || 1));
    state.settings.drawCount = clamped;
    saveState();
    renderStatsAndMeta();
  }

  els.btnCountMinus.addEventListener('click', () => updateDrawCount(state.settings.drawCount - 1));
  els.btnCountPlus.addEventListener('click', () => updateDrawCount(state.settings.drawCount + 1));
  els.inputDrawCount.addEventListener('change', () => updateDrawCount(els.inputDrawCount.value));

  els.countPresets.addEventListener('click', e => {
    const chip = e.target.closest('.preset-chip');
    if (!chip) return;
    updateDrawCount(chip.dataset.count);
  });

  els.chkAllowDuplicate.addEventListener('change', () => {
    state.settings.allowDuplicate = els.chkAllowDuplicate.checked;
    saveState();
    renderAll();
    showToast(state.settings.allowDuplicate ? '중복 당첨이 허용되었습니다.' : '중복 당첨이 금지되었습니다.');
  });

  function toggleSound(enabled) {
    state.settings.soundEnabled = enabled;
    saveState();
    renderStatsAndMeta();
    if (enabled) SoundEngine.playTick(0.8);
  }

  els.chkSoundEnabled.addEventListener('change', () => toggleSound(els.chkSoundEnabled.checked));
  els.btnToggleSound.addEventListener('click', () => toggleSound(!state.settings.soundEnabled));

  /* =========================================================
   * 15. MEMBER MANAGEMENT HANDLERS
   * ========================================================= */
  function normalizeName(name) {
    return name.trim().replace(/\s+/g, ' ');
  }

  els.addMemberForm.addEventListener('submit', e => {
    e.preventDefault();
    const raw = normalizeName(els.inputNewMember.value);
    if (!raw) {
      showToast('회원 이름을 입력해 주세요.', true);
      return;
    }
    const exists = state.members.some(m => m.name.toLowerCase() === raw.toLowerCase());
    if (exists) {
      showToast(`'${raw}' 회원은 이미 등록되어 있습니다.`, true);
      return;
    }
    state.members.push({
      id: `m_${Date.now()}_${secureRandomInt(100000)}`,
      name: raw,
      included: true
    });
    els.inputNewMember.value = '';
    saveState();
    renderAll();
    showToast(`'${raw}' 회원이 추가되었습니다.`);
  });

  els.btnSelectAll.addEventListener('click', () => {
    state.members.forEach(m => { m.included = true; });
    saveState();
    renderAll();
    showToast('전체 회원을 추첨 대상으로 선택했습니다.');
  });

  els.btnDeselectAll.addEventListener('click', () => {
    state.members.forEach(m => { m.included = false; });
    saveState();
    renderAll();
    showToast('전체 회원을 추첨 대상에서 제외했습니다.');
  });

  els.btnRestoreDefault.addEventListener('click', async () => {
    const ok = await askConfirm(
      '기본 회원 명단 복구',
      '회원 명단을 리믹스FS 기본 22명으로 복구하시겠습니까? 추가·수정된 회원 목록은 기본 명단으로 되돌아갑니다.',
      '복구하기'
    );
    if (!ok) return;

    state.members = createDefaultMembers();
    // Relink existing winner records to default member IDs where names match
    const byName = new Map(state.members.map(m => [m.name, m.id]));
    state.winners.forEach(w => {
      if (byName.has(w.name)) {
        w.memberId = byName.get(w.name);
      }
    });
    editingMemberId = null;
    saveState();
    renderAll();
    showToast('기본 회원 22명 명단으로 복구되었습니다.');
  });

  els.memberList.addEventListener('change', e => {
    const target = e.target;
    if (target.dataset.action === 'toggle-include') {
      const member = state.members.find(m => m.id === target.dataset.id);
      if (!member) return;
      member.included = target.checked;
      saveState();
      renderAll();
    }
  });

  els.memberList.addEventListener('click', async e => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;

    if (action === 'start-edit') {
      editingMemberId = id;
      renderMembersList();
    } else if (action === 'cancel-edit') {
      editingMemberId = null;
      renderMembersList();
    } else if (action === 'save-edit') {
      saveMemberEdit(id);
    } else if (action === 'delete-member') {
      const member = state.members.find(m => m.id === id);
      if (!member) return;
      const ok = await askConfirm(
        '회원 삭제',
        `'${member.name}' 회원을 명단에서 삭제하시겠습니까? 불참자라면 삭제 대신 체크를 해제할 수 있습니다.`,
        '삭제'
      );
      if (!ok) return;
      state.members = state.members.filter(m => m.id !== id);
      if (editingMemberId === id) editingMemberId = null;
      saveState();
      renderAll();
      showToast(`'${member.name}' 회원이 삭제되었습니다.`);
    }
  });

  els.memberList.addEventListener('keydown', e => {
    if (!e.target.matches('.inline-edit-input')) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      saveMemberEdit(e.target.dataset.editInput);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      editingMemberId = null;
      renderMembersList();
    }
  });

  function saveMemberEdit(id) {
    const input = els.memberList.querySelector(`[data-edit-input="${id}"]`);
    if (!input) return;
    const nextName = normalizeName(input.value);
    if (!nextName) {
      showToast('회원 이름은 비워둘 수 없습니다.', true);
      return;
    }
    const duplicate = state.members.some(
      m => m.id !== id && m.name.toLowerCase() === nextName.toLowerCase()
    );
    if (duplicate) {
      showToast(`'${nextName}' 이름이 이미 존재합니다.`, true);
      return;
    }
    const member = state.members.find(m => m.id === id);
    if (!member) return;
    member.name = nextName;
    // Keep winner history names synced with member rename
    state.winners.forEach(w => {
      if (w.memberId === id) w.name = nextName;
    });
    editingMemberId = null;
    saveState();
    renderAll();
    showToast(`회원 이름이 '${nextName}'(으)로 수정되었습니다.`);
  }

  /* =========================================================
   * 16. HISTORY MANAGEMENT HANDLERS
   * ========================================================= */
  els.btnCopyHistory.addEventListener('click', async () => {
    if (state.winners.length === 0) return;
    const lines = [
      '[REMIX FS RANDOM PICK 당첨 결과]',
      ...state.winners.map((w, i) => `${i + 1}. ${w.name}`)
    ];
    const text = lines.join('\n');

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('fallback');
      }
      showToast('당첨 결과가 클립보드에 복사되었습니다.');
    } catch {
      // Fallback for file:// or non-secure context
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast('당첨 결과가 클립보드에 복사되었습니다.');
      } catch {
        showToast('복사에 실패했습니다. 브라우저 권한을 확인해 주세요.', true);
      }
      ta.remove();
    }
  });

  els.btnUndoLast.addEventListener('click', () => {
    if (state.winners.length === 0 || isDrawing) return;
    const last = state.winners[state.winners.length - 1];
    const lastBatchId = last.batchId;

    let removed;
    if (lastBatchId) {
      removed = state.winners.filter(w => w.batchId === lastBatchId);
      state.winners = state.winners.filter(w => w.batchId !== lastBatchId);
    } else {
      removed = [state.winners.pop()];
    }

    saveState();
    resetStageToIdleIfEmpty();
    renderAll();
    const label = removed.length === 1
      ? `'${removed[0].name}' 당첨이 취소되어 추첨 대상으로 복구되었습니다.`
      : `직전 추첨 ${removed.length}명이 취소되어 추첨 대상으로 복구되었습니다.`;
    showToast(label);
  });

  els.btnClearHistory.addEventListener('click', async () => {
    if (state.winners.length === 0 || isDrawing) return;
    const ok = await askConfirm(
      '추첨 기록 전체 초기화',
      `저장된 ${state.winners.length}건의 당첨 기록을 모두 초기화하시겠습니까? 회원 명단은 그대로 유지됩니다.`,
      '초기화'
    );
    if (!ok) return;

    state.winners = [];
    saveState();
    resetStageToIdle();
    renderAll();
    showToast('추첨 기록이 초기화되었습니다. 회원 명단은 유지됩니다.');
  });

  els.historyList.addEventListener('click', e => {
    const btn = e.target.closest('[data-action="delete-history"]');
    if (!btn || isDrawing) return;
    const id = btn.dataset.id;
    const rec = state.winners.find(w => w.id === id);
    if (!rec) return;

    state.winners = state.winners.filter(w => w.id !== id);
    saveState();
    resetStageToIdleIfEmpty();
    renderAll();
    showToast(`'${rec.name}' 기록을 삭제하고 추첨 대상으로 복구했습니다.`);
  });

  function resetStageToIdle() {
    currentBatchWinners = [];
    renderBatchChips([]);
    els.arenaCard.classList.remove('is-winner', 'is-drawing');
    els.rouletteWinnerOverlay.classList.remove('show');
    els.slotMainName.textContent = '추첨을 시작하세요';
    els.slotMainName.className = 'slot-main-name is-idle';
    els.slotPrev.textContent = 'REMIX FS';
    els.slotNext.textContent = 'RANDOM PICK';
    els.instantMainName.textContent = '추첨을 시작하세요';
    els.instantMainName.className = 'instant-main-name is-idle';
    setStageStatus('READY TO PICK', 'idle');
  }

  function resetStageToIdleIfEmpty() {
    if (state.winners.length === 0) {
      resetStageToIdle();
    } else {
      els.rouletteWinnerOverlay.classList.remove('show');
      renderBatchChips([]);
    }
  }

  /* =========================================================
   * 17. FULLSCREEN MODE
   * ========================================================= */
  function syncFullscreenUI(active) {
    document.body.classList.toggle('is-fullscreen', active);
    els.iconFsEnter.style.display = active ? 'none' : 'block';
    els.iconFsExit.style.display = active ? 'block' : 'none';
    els.fsLabel.textContent = active ? '전체화면 종료' : '전체화면';
    if (active) {
      closeDrawer();
    }
  }

  async function toggleFullscreen() {
    const isNativeFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    const isClassFs = document.body.classList.contains('is-fullscreen');

    if (isNativeFs) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } catch {
        syncFullscreenUI(false);
      }
      return;
    }

    if (isClassFs) {
      syncFullscreenUI(false);
      return;
    }

    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
        syncFullscreenUI(true);
      } else if (document.documentElement.webkitRequestFullscreen) {
        document.documentElement.webkitRequestFullscreen();
        syncFullscreenUI(true);
      } else {
        syncFullscreenUI(true);
      }
    } catch {
      // Fallback to presentation fullscreen layout if API blocked
      syncFullscreenUI(true);
    }
  }

  els.btnFullscreen.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', () => {
    syncFullscreenUI(Boolean(document.fullscreenElement));
  });
  document.addEventListener('webkitfullscreenchange', () => {
    syncFullscreenUI(Boolean(document.webkitFullscreenElement));
  });

  /* =========================================================
   * 18. BUTTONS & KEYBOARD SHORTCUTS (SPACEBAR TO DRAW)
   * ========================================================= */
  els.btnDraw.addEventListener('click', runDraw);

  els.btnDismissRouletteOverlay.addEventListener('click', () => {
    els.rouletteWinnerOverlay.classList.remove('show');
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (els.confirmModal.classList.contains('open')) {
        closeConfirm(false);
        return;
      }
      if (els.sideDrawer.classList.contains('open')) {
        closeDrawer();
        return;
      }
      if (document.body.classList.contains('is-fullscreen') && !document.fullscreenElement) {
        syncFullscreenUI(false);
        return;
      }
    }

    if (e.code === 'Space' || e.key === ' ') {
      const active = document.activeElement;
      const isEditable = active && (
        active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT' ||
        active.isContentEditable
      );
      if (isEditable) return;
      if (els.confirmModal.classList.contains('open')) return;
      if (els.sideDrawer.classList.contains('open')) return;

      e.preventDefault();
      if (!isDrawing) {
        runDraw();
      }
    }
  });

  /* =========================================================
   * 19. INITIALIZE APP
   * ========================================================= */
  saveState();
  renderAll();
})();
