'use strict';

// Keep global `count` in sync with active in-progress strokes so site.js guards reloads.
let count = 0;

(() => {
  const P = window.OrbitPhysics;
  const W = P.WORLD;
  const el = id => document.getElementById(id);

  const LANG_KEY = 'orbit-golf.language';
  const MUTE_KEY = 'orbit-golf.muted';
  const DAILY_KEY = 'orbit-golf.daily';
  const PRACTICE_KEY = 'orbit-golf.practiceSeed';

  const language = el('language');
  const helpDialog = el('helpDialog');
  const canvas = el('field');
  const ctx = canvas.getContext('2d');
  const resultCard = el('resultCard');
  const ghostBanner = el('ghostBanner');
  const arenaHint = el('arenaHint');
  const toastEl = el('toast');

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function safeSet(key, val) {
    try { localStorage.setItem(key, val); } catch {}
  }
  function safeRemove(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  if (!choice) choice = matchLanguage(safeGet(LANG_KEY));

  function currentLang() {
    return choice || detectLanguage(navigator.languages, navigator.language);
  }
  function t(key) {
    const code = currentLang();
    return messages[code]?.[key] ?? messages.en[key] ?? key;
  }

  el('version').textContent = RELEASE + ' · Beta';
  language.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) {
    language.add(new Option(text.name, code));
  }

  const audio = window.OrbitAudio.createAudioEngine(safeGet(MUTE_KEY) === '1');
  const reducedMotion = Boolean(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  // Game state
  let mode = 'daily'; // 'daily' | 'practice'
  let dateKey = P.getDailyDateKey();
  let dailyLevels = P.generateDailyCourse(dateKey);
  let dailyIndex = 0;
  let dailyStrokes = [null, null, null];
  let dailyBestShots = [null, null, null];

  let practiceSeed = Number(safeGet(PRACTICE_KEY));
  if (!Number.isInteger(practiceSeed) || practiceSeed < 1) practiceSeed = 104729;
  let practiceNumber = 1;
  let practiceLevel = P.generatePracticeHole(practiceSeed);

  let currentLevel = dailyLevels[0];
  let strokes = 0;
  let holeCleared = false;
  let dailyCompleted = false;
  let phase = 'idle'; // 'idle' | 'aiming' | 'flying' | 'sunk' | 'crashed'
  let lastShot = null; // { angle, speed, strokes }
  let winningShot = null; // { angle, speed, strokes }
  let prevTrail = null;
  let activeTrail = [];
  let ball = null;
  let accumulator = 0;
  let lastFrameMs = 0;
  let animTime = 0;
  let crashEffect = null;
  let sinkEffect = null;
  let particles = [];
  let hasAimedOnce = false;

  // Ghost challenge state
  let ghostData = null; // decoded challenge object
  let ghostSim = null;  // precomputed trajectory result
  let ghostClock = 0;
  let ghostLooping = false;

  // Aim state
  let aimPointerId = null;
  let aimStartX = 0;
  let aimStartY = 0;
  let aimAngle = -Math.PI / 2;
  let aimSpeed = 0;
  let aimPower01 = 0;
  let aimPreview = [];

  // Canvas viewport transform
  let viewW = 400;
  let viewH = 540;
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;
  let stars = [];

  function buildStars(seed) {
    const rng = P.mulberry32(seed);
    stars = [];
    for (let i = 0; i < 82; i++) {
      stars.push({
        x: rng(),
        y: rng(),
        r: 0.6 + rng() * 1.4,
        alpha: 0.14 + rng() * 0.44,
        phase: rng() * Math.PI * 2,
        speed: 0.5 + rng() * 1.1
      });
    }
  }
  buildStars(20261225);

  function sanitizeShot(s) {
    if (!s || typeof s !== 'object') return null;
    if (!Number.isFinite(s.angle) || !Number.isFinite(s.speed)) return null;
    const st = Number.isInteger(s.strokes) && s.strokes >= 1 ? s.strokes : 1;
    return { angle: s.angle, speed: s.speed, strokes: st };
  }

  function loadDailyRecord(targetDateKey) {
    const key = targetDateKey || dateKey;
    try {
      const raw = safeGet(DAILY_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.dateKey === key && Array.isArray(parsed.strokes) && parsed.strokes.length === 3) {
        const cleanStrokes = parsed.strokes.map(v => (Number.isInteger(v) && v >= 1 ? v : null));
        const cleanShots = Array.isArray(parsed.bestShots) && parsed.bestShots.length === 3
          ? parsed.bestShots.map(sanitizeShot)
          : [null, null, null];
        const bestTotal = Number.isInteger(parsed.bestTotal) && parsed.bestTotal >= 3 ? parsed.bestTotal : null;
        return { dateKey: key, strokes: cleanStrokes, bestShots: cleanShots, bestTotal };
      }
    } catch {}
    return null;
  }

  function saveDailyProgress(completedTotal) {
    const prev = loadDailyRecord(dateKey);
    let bestTotal = prev ? prev.bestTotal : null;
    if (Number.isInteger(completedTotal) && completedTotal >= 3) {
      bestTotal = bestTotal === null ? completedTotal : Math.min(bestTotal, completedTotal);
    }
    safeSet(DAILY_KEY, JSON.stringify({
      dateKey,
      strokes: dailyStrokes.slice(),
      bestShots: dailyBestShots.map(sanitizeShot),
      bestTotal
    }));
  }

  function hideToast() {
    clearTimeout(showToast._timer);
    toastEl.classList.remove('is-open', 'has-action');
    try {
      if (toastEl.matches(':popover-open')) toastEl.hidePopover();
    } catch {}
  }

  function showToast(text, opts) {
    const options = opts || {};
    toastEl.replaceChildren();
    const msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = text;
    toastEl.appendChild(msg);

    if (options.actionLabel && typeof options.onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo';
      btn.textContent = options.actionLabel;
      btn.onclick = () => {
        hideToast();
        options.onAction();
      };
      toastEl.appendChild(btn);
      toastEl.classList.add('has-action');
    } else {
      toastEl.classList.remove('has-action');
    }

    try {
      if (toastEl.matches(':popover-open')) toastEl.hidePopover();
      toastEl.showPopover();
    } catch {
      toastEl.classList.add('is-open');
    }
    clearTimeout(showToast._timer);
    const ms = options.duration || (options.onAction ? 4500 : 1900);
    showToast._timer = setTimeout(hideToast, ms);
  }

  function updateMuteUI() {
    const muted = audio.isMuted();
    const btn = el('mute');
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.setAttribute('aria-label', t(muted ? 'unmute' : 'mute'));
    const icon = el('muteIcon');
    icon.querySelectorAll('.wave').forEach(node => {
      if (muted) node.setAttribute('hidden', '');
      else node.removeAttribute('hidden');
    });
    const slash = icon.querySelector('.slash');
    if (muted) slash.removeAttribute('hidden');
    else slash.setAttribute('hidden', '');
  }

  function translate() {
    const code = currentLang();
    const dict = messages[code];
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    language.options[0].textContent = dict.auto;
    language.value = choice || 'auto';
    el('help').setAttribute('aria-label', dict.help);
    el('close').setAttribute('aria-label', dict.close);
    el('ghostDismiss').setAttribute('aria-label', dict.ghostDismiss);
    language.setAttribute('aria-label', dict.language);
    for (const node of document.querySelectorAll('[data-text]')) {
      const k = node.dataset.text;
      if (dict[k]) node.textContent = dict[k];
    }
    updateMuteUI();
    updateHUD();
    updateGhostBanner();
    if (!resultCard.hidden) renderResultCard();
  }

  function syncCount() {
    count = (holeCleared || dailyCompleted) ? 0 : strokes;
  }

  function updateHUD() {
    el('modeDaily').setAttribute('aria-pressed', mode === 'daily' ? 'true' : 'false');
    el('modePractice').setAttribute('aria-pressed', mode === 'practice' ? 'true' : 'false');

    const progressEl = el('holeProgress');
    progressEl.replaceChildren();
    const lbl = document.createElement('span');
    lbl.className = 'stat-label';
    lbl.textContent = t('holeLabel');
    const num = document.createTextNode(mode === 'daily' ? (' ' + (dailyIndex + 1) + '/3') : (' #' + practiceNumber));
    progressEl.append(lbl, num);

    el('strokesNum').textContent = String(strokes);
    el('parNum').textContent = String(currentLevel.par);

    const nextBlocked = mode === 'daily' && !Number.isInteger(dailyStrokes[dailyIndex]);
    el('nextHole').setAttribute('aria-disabled', nextBlocked ? 'true' : 'false');

    if (phase === 'aiming' && aimSpeed < W.MIN_SPEED) {
      arenaHint.textContent = t('cancelAimHint');
      arenaHint.classList.remove('is-hidden');
    } else if (phase === 'flying') {
      arenaHint.textContent = t('recallHint');
      arenaHint.classList.remove('is-hidden');
    } else if (!hasAimedOnce && !holeCleared && !dailyCompleted) {
      arenaHint.textContent = t('aimHint');
      arenaHint.classList.remove('is-hidden');
    } else {
      arenaHint.classList.add('is-hidden');
    }
  }

  function updateGhostBanner() {
    if (!ghostData) {
      ghostBanner.hidden = true;
      return;
    }
    ghostBanner.hidden = false;
    el('ghostLabel').textContent = t('ghostChallenge') + ' · ' + ghostData.strokes + ' ' + t('shotUnit');
  }

  function clearChallengeHash() {
    if (location.protocol !== 'file:' && /(?:^|[#&])[gs]=1\./i.test(location.hash)) {
      try { history.replaceState(null, '', location.pathname + location.search); } catch {}
    }
  }

  function resetBallToTee(clearPrevTrail) {
    audio.stopAim();
    audio.stopProximity();
    const acc = P.computeAccel(currentLevel.tee.x, currentLevel.tee.y, currentLevel.planets, currentLevel.goal);
    ball = {
      x: currentLevel.tee.x,
      y: currentLevel.tee.y,
      vx: 0,
      vy: 0,
      ax: acc.ax,
      ay: acc.ay,
      prox: 0,
      t: 0
    };
    activeTrail = [];
    accumulator = 0;
    if (clearPrevTrail) prevTrail = null;
    if (phase !== 'sunk') {
      phase = 'idle';
      if (ghostData && ghostSim) ghostLooping = true;
    }
    aimPointerId = null;
    aimPreview = [];
    aimSpeed = 0;
    aimPower01 = 0;
    updateHUD();
  }

  function startHole(level, opts) {
    const keepGhost = Boolean(opts && opts.keepGhost);
    const keepHash = Boolean(opts && opts.keepHash);
    currentLevel = level;
    strokes = 0;
    holeCleared = false;
    dailyCompleted = false;
    lastShot = null;
    winningShot = null;
    prevTrail = null;
    crashEffect = null;
    sinkEffect = null;
    particles = [];
    resultCard.hidden = true;
    phase = 'idle';

    if (!keepGhost) {
      ghostData = null;
      ghostSim = null;
      ghostLooping = false;
      if (!keepHash) clearChallengeHash();
      updateGhostBanner();
    } else if (ghostData) {
      prepareGhostReplay();
    }
    syncCount();
    resetBallToTee(true);
  }

  function prepareGhostReplay() {
    if (!ghostData) {
      ghostSim = null;
      ghostLooping = false;
      return;
    }
    ghostSim = P.simulateTrajectory(currentLevel, ghostData.angle, ghostData.speed, {
      sampleEvery: 2,
      recordPoints: true
    });
    ghostClock = 0;
    ghostLooping = true;
  }

  function restoreDailyState() {
    mode = 'daily';
    dateKey = P.getDailyDateKey();
    dailyLevels = P.generateDailyCourse(dateKey);
    const rec = loadDailyRecord(dateKey);
    if (rec) {
      dailyStrokes = rec.strokes.slice();
      dailyBestShots = rec.bestShots.slice();
    } else {
      dailyStrokes = [null, null, null];
      dailyBestShots = [null, null, null];
    }

    const firstOpen = dailyStrokes.findIndex(v => !Number.isInteger(v));
    if (firstOpen === -1) {
      dailyIndex = 2;
      startHole(dailyLevels[2], { keepGhost: false });
      strokes = dailyStrokes[2];
      winningShot = dailyBestShots[2];
      holeCleared = true;
      dailyCompleted = true;
      phase = 'sunk';
      syncCount();
      renderResultCard();
      updateHUD();
    } else {
      dailyIndex = firstOpen;
      startHole(dailyLevels[dailyIndex], { keepGhost: false });
    }
  }

  function switchMode(nextMode) {
    if (mode === nextMode && !ghostData) return;
    if (nextMode === 'daily') {
      restoreDailyState();
    } else {
      mode = 'practice';
      practiceLevel = P.generatePracticeHole(practiceSeed);
      startHole(practiceLevel, { keepGhost: false });
    }
  }

  function retryHole() {
    const keepGhost = Boolean(ghostData && isGhostForCurrentHole());
    const shouldOfferUndo = strokes > 0 && !holeCleared && !dailyCompleted;
    const snapshot = shouldOfferUndo
      ? {
          levelId: currentLevel.id,
          strokes,
          lastShot: lastShot ? { ...lastShot } : null,
          prevTrail: prevTrail ? prevTrail.slice() : null
        }
      : null;

    startHole(currentLevel, { keepGhost });

    if (snapshot) {
      showToast(t('resetDone'), {
        actionLabel: t('undo'),
        onAction: () => {
          if (currentLevel.id !== snapshot.levelId || holeCleared) return;
          strokes = snapshot.strokes;
          lastShot = snapshot.lastShot;
          prevTrail = snapshot.prevTrail;
          syncCount();
          updateHUD();
        }
      });
    }
  }

  function nextHole() {
    if (mode === 'daily') {
      if (!Number.isInteger(dailyStrokes[dailyIndex])) {
        showToast(t('finishHoleFirst'));
        return;
      }
      if (dailyIndex < 2) {
        dailyIndex += 1;
        startHole(dailyLevels[dailyIndex], { keepGhost: false });
      } else {
        // Starting a fresh daily run: keep bestTotal and offer Undo (R099)
        const prevSnapshot = {
          dailyIndex,
          dailyStrokes: dailyStrokes.slice(),
          dailyBestShots: dailyBestShots.slice(),
          dailyCompleted,
          holeCleared,
          strokes,
          winningShot: winningShot ? { ...winningShot } : null
        };
        dailyIndex = 0;
        dailyStrokes = [null, null, null];
        dailyBestShots = [null, null, null];
        saveDailyProgress(null);
        startHole(dailyLevels[0], { keepGhost: false });
        showToast(t('dailyResetDone'), {
          actionLabel: t('undo'),
          onAction: () => {
            if (mode !== 'daily') return;
            dailyIndex = prevSnapshot.dailyIndex;
            dailyStrokes = prevSnapshot.dailyStrokes.slice();
            dailyBestShots = prevSnapshot.dailyBestShots.slice();
            saveDailyProgress(
              dailyStrokes.every(Number.isInteger)
                ? dailyStrokes.reduce((a, b) => a + b, 0)
                : null
            );
            startHole(dailyLevels[dailyIndex], { keepGhost: false });
            strokes = prevSnapshot.strokes;
            winningShot = prevSnapshot.winningShot;
            holeCleared = prevSnapshot.holeCleared;
            dailyCompleted = prevSnapshot.dailyCompleted;
            if (holeCleared) {
              phase = 'sunk';
              renderResultCard();
            }
            syncCount();
            updateHUD();
          }
        });
      }
    } else {
      practiceSeed = ((Math.imul(practiceSeed, 1664525) + 1013904223) >>> 0) || 1;
      practiceNumber += 1;
      safeSet(PRACTICE_KEY, String(practiceSeed));
      practiceLevel = P.generatePracticeHole(practiceSeed);
      startHole(practiceLevel, { keepGhost: false });
    }
  }

  function isGhostForCurrentHole() {
    if (!ghostData) return false;
    if (ghostData.isDaily) {
      return mode === 'daily' && ghostData.dateKey === dateKey && ghostData.holeIndex === dailyIndex;
    }
    return mode === 'practice' && ghostData.seed === practiceSeed;
  }

  function buildGhostHash(shot, opts) {
    if (!shot || !Number.isFinite(shot.angle) || !Number.isFinite(shot.speed)) return '';
    const isDaily = opts && typeof opts.isDaily === 'boolean' ? opts.isDaily : mode === 'daily';
    const holeIdx = opts && Number.isInteger(opts.holeIndex) ? opts.holeIndex : (isDaily ? dailyIndex : 0);
    return P.encodeChallenge({
      isDaily,
      dateKey: isDaily ? dateKey : null,
      seed: isDaily ? 0 : practiceSeed,
      holeIndex: holeIdx,
      strokes: Math.max(1, shot.strokes || 1),
      angle: shot.angle,
      speed: shot.speed
    });
  }

  function buildHoleSeedHash(opts) {
    const isDaily = opts && typeof opts.isDaily === 'boolean' ? opts.isDaily : mode === 'daily';
    const holeIdx = opts && Number.isInteger(opts.holeIndex) ? opts.holeIndex : (isDaily ? dailyIndex : 0);
    return P.encodeHoleSeed({
      isDaily,
      dateKey: isDaily ? dateKey : null,
      seed: isDaily ? 0 : practiceSeed,
      holeIndex: holeIdx
    });
  }

  function pickBestDailyShotIndex() {
    let bestIdx = -1;
    let bestStrokes = Infinity;
    for (let i = 0; i < 3; i++) {
      const s = dailyBestShots[i];
      if (s && Number.isFinite(s.angle) && Number.isFinite(s.speed)) {
        const st = Number.isInteger(s.strokes) ? s.strokes : (dailyStrokes[i] || 99);
        if (st < bestStrokes) {
          bestStrokes = st;
          bestIdx = i;
        }
      }
    }
    return bestIdx;
  }

  function formatShareUrl(encodedHash) {
    if (location.protocol !== 'file:') {
      const base = location.origin + location.pathname;
      return encodedHash ? (base + '#' + encodedHash) : base;
    }
    return encodedHash ? ('#' + encodedHash) : '';
  }

  function buildDailyReportText(shareUrl) {
    const total = dailyStrokes.reduce((acc, v) => acc + (v || 0), 0);
    const totalPar = dailyLevels.reduce((acc, l) => acc + l.par, 0);
    const diff = total - totalPar;
    const diffLabel = diff === 0 ? 'E' : (diff > 0 ? '+' + diff : String(diff));
    const holesLine = dailyStrokes
      .map((st, i) => 'H' + (i + 1) + ' ' + (st ?? '-') + (st === 1 ? '★' : ''))
      .join(' · ');
    const lines = [
      'Orbit Golf · ' + P.formatDailyDate(dateKey),
      holesLine + ' — ' + total + ' (' + diffLabel + ')'
    ];
    if (shareUrl) lines.push(shareUrl);
    return lines.join('\n');
  }

  async function writeClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  async function copyShareLink(preferDailyReport) {
    audio.unlock();
    let payload = '';
    let toastKey = 'copied';
    let encodedHash = '';

    if (preferDailyReport && mode === 'daily' && dailyCompleted) {
      const bestIdx = pickBestDailyShotIndex();
      encodedHash = bestIdx >= 0
        ? buildGhostHash(dailyBestShots[bestIdx], { isDaily: true, holeIndex: bestIdx })
        : buildHoleSeedHash({ isDaily: true, holeIndex: 0 });
      const url = formatShareUrl(encodedHash);
      payload = buildDailyReportText(url);
      toastKey = 'copiedDaily';
    } else if (winningShot) {
      // Only attach #g=... ghost trajectory after actually sinking the hole (never leak verifiedShot or crashed shots).
      encodedHash = buildGhostHash(winningShot);
      payload = formatShareUrl(encodedHash);
      toastKey = 'copied';
    } else {
      // Before sinking: share pure hole seed (#s=...) with zero spoilers.
      encodedHash = buildHoleSeedHash();
      payload = formatShareUrl(encodedHash);
      toastKey = 'copiedHole';
    }

    if (!payload) return;
    if (location.protocol !== 'file:' && encodedHash) {
      try { history.replaceState(null, '', '#' + encodedHash); } catch {}
    }
    const ok = await writeClipboard(payload);
    showToast(ok ? t(toastKey) : t('copyFailed'));
  }

  function applyHashChallenge() {
    const decoded = P.decodeChallenge(location.hash);
    if (decoded) {
      ghostData = decoded;
      if (decoded.isDaily) {
        mode = 'daily';
        dateKey = decoded.dateKey;
        dailyLevels = P.generateDailyCourse(dateKey);
        const rec = loadDailyRecord(dateKey);
        dailyStrokes = rec ? rec.strokes.slice() : [null, null, null];
        dailyBestShots = rec ? rec.bestShots.slice() : [null, null, null];
        dailyIndex = decoded.holeIndex;
        startHole(dailyLevels[dailyIndex], { keepGhost: true, keepHash: true });
      } else {
        mode = 'practice';
        practiceSeed = decoded.seed;
        practiceNumber = 1;
        practiceLevel = P.generatePracticeHole(practiceSeed);
        startHole(practiceLevel, { keepGhost: true, keepHash: true });
      }
      updateGhostBanner();
      return true;
    }

    const seedOnly = P.decodeHoleSeed(location.hash);
    if (seedOnly) {
      ghostData = null;
      ghostSim = null;
      ghostLooping = false;
      if (seedOnly.isDaily) {
        mode = 'daily';
        dateKey = seedOnly.dateKey;
        dailyLevels = P.generateDailyCourse(dateKey);
        const rec = loadDailyRecord(dateKey);
        dailyStrokes = rec ? rec.strokes.slice() : [null, null, null];
        dailyBestShots = rec ? rec.bestShots.slice() : [null, null, null];
        dailyIndex = seedOnly.holeIndex;
        startHole(dailyLevels[dailyIndex], { keepGhost: false, keepHash: true });
      } else {
        mode = 'practice';
        practiceSeed = seedOnly.seed;
        practiceNumber = 1;
        practiceLevel = P.generatePracticeHole(practiceSeed);
        startHole(practiceLevel, { keepGhost: false, keepHash: true });
      }
      updateGhostBanner();
      return true;
    }

    return false;
  }

  function spawnBurst(x, y, color, countNum, speedBase) {
    if (reducedMotion) return;
    for (let i = 0; i < countNum; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = speedBase * (0.45 + Math.random() * 0.9);
      particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.45 + Math.random() * 0.35,
        age: 0,
        r: 1.4 + Math.random() * 2.2,
        color
      });
    }
  }

  function renderResultCard() {
    const ghostNote = el('resultGhost');
    const scorecard = el('scorecard');
    const nextBtn = el('resultNext');
    const shareBtn = el('resultShare');

    if (dailyCompleted) {
      const total = dailyStrokes.reduce((acc, v) => acc + (v || 0), 0);
      const totalPar = dailyLevels.reduce((acc, l) => acc + l.par, 0);
      const rec = loadDailyRecord(dateKey);
      el('resultKicker').textContent = P.formatDailyDate(dateKey);
      el('resultTitle').textContent = t('dailyDoneTitle');
      const diff = total - totalPar;
      const diffLabel = diff === 0 ? 'E' : (diff > 0 ? '+' + diff : String(diff));
      const bestVal = rec && Number.isInteger(rec.bestTotal) ? rec.bestTotal : total;
      el('resultSub').textContent = t('totalStrokes') + ' ' + total + ' (' + diffLabel + ') · ' +
        t('bestDaily') + ' ' + bestVal;
      ghostNote.hidden = true;
      scorecard.hidden = false;
      scorecard.replaceChildren();
      dailyLevels.forEach((lvl, i) => {
        const cell = document.createElement('div');
        cell.className = 'score-cell' + (dailyStrokes[i] === 1 ? ' is-ace' : '');
        const label = document.createElement('small');
        label.textContent = t('holeLabel') + ' ' + (i + 1) + ' · P' + lvl.par;
        const val = document.createElement('strong');
        val.textContent = String(dailyStrokes[i] ?? '—');
        cell.append(label, val);
        scorecard.appendChild(cell);
      });
      shareBtn.textContent = t('shareDailyReport');
      nextBtn.textContent = t('playPractice');
    } else {
      const isAce = strokes === 1;
      el('resultKicker').textContent = mode === 'daily'
        ? t('dailyBadge') + ' ' + (dailyIndex + 1) + '/3 · ' + t('parLabel') + ' ' + currentLevel.par
        : t('practiceBadge') + ' #' + practiceNumber + ' · ' + t('parLabel') + ' ' + currentLevel.par;
      el('resultTitle').textContent = isAce ? t('holeInOne') : t('sunkTitle');
      el('resultSub').textContent = strokes + ' ' + t('shotUnit');
      scorecard.hidden = true;

      if (ghostData && isGhostForCurrentHole()) {
        ghostNote.hidden = false;
        if (strokes < ghostData.strokes) {
          ghostNote.textContent = t('ghostBeat') + ' (-' + (ghostData.strokes - strokes) + ')';
        } else if (strokes === ghostData.strokes) {
          ghostNote.textContent = t('ghostTie');
        } else {
          ghostNote.textContent = t('ghostLose');
        }
      } else {
        ghostNote.hidden = true;
      }
      shareBtn.textContent = t('shareDaily');
      nextBtn.textContent = t('nextHole');
    }
    resultCard.hidden = false;
  }

  function handleSink() {
    phase = 'sunk';
    holeCleared = true;
    audio.stopProximity();
    const isAce = strokes === 1;
    audio.playSink(isAce);
    sinkEffect = { x: currentLevel.goal.x, y: currentLevel.goal.y, age: 0 };
    spawnBurst(currentLevel.goal.x, currentLevel.goal.y, '#e4c57a', 24, 95);
    winningShot = { angle: lastShot.angle, speed: lastShot.speed, strokes };

    if (mode === 'daily') {
      dailyStrokes[dailyIndex] = strokes;
      dailyBestShots[dailyIndex] = winningShot;
      if (dailyStrokes.every(v => Number.isInteger(v))) {
        dailyCompleted = true;
        saveDailyProgress(dailyStrokes.reduce((a, b) => a + b, 0));
      } else {
        saveDailyProgress(null);
      }
    }
    syncCount();
    renderResultCard();
    updateHUD();
  }

  function handleMiss(status, planetIndex) {
    prevTrail = activeTrail.length > 2 ? activeTrail.slice() : prevTrail;
    if (status === 'crash') {
      audio.playCrash();
      const hitP = currentLevel.planets[planetIndex];
      crashEffect = {
        x: ball.x,
        y: ball.y,
        px: hitP ? hitP.x : ball.x,
        py: hitP ? hitP.y : ball.y,
        age: 0
      };
      spawnBurst(ball.x, ball.y, '#d9a48a', 14, 72);
      showToast(t('crashHint'));
    } else if (status === 'oob') {
      audio.playRecall();
      showToast(t('oobHint'));
    } else {
      audio.playRecall();
      showToast(t('timeoutHint'));
    }
    resetBallToTee(false);
  }

  function launchBall(angle, speed) {
    hasAimedOnce = true;
    strokes += 1;
    lastShot = { angle, speed, strokes };
    syncCount();
    const initAcc = P.computeAccel(currentLevel.tee.x, currentLevel.tee.y, currentLevel.planets, currentLevel.goal);
    ball = {
      x: currentLevel.tee.x,
      y: currentLevel.tee.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      ax: initAcc.ax,
      ay: initAcc.ay,
      prox: initAcc.maxProx,
      t: 0
    };
    activeTrail = [{ x: ball.x, y: ball.y }];
    accumulator = 0;
    phase = 'flying';
    if (ghostData) {
      ghostClock = 0;
      ghostLooping = false;
    }
    spawnBurst(ball.x, ball.y, '#f4f1ea', 9, 55);
    audio.playLaunch(Math.min(1, (speed - W.MIN_SPEED) / (W.MAX_SPEED - W.MIN_SPEED)));
    updateHUD();
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    viewW = rect.width;
    viewH = rect.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padX = 14;
    const padY = 14;
    scale = Math.min((viewW - padX * 2) / W.W, (viewH - padY * 2) / W.H);
    offsetX = (viewW - W.W * scale) * 0.5;
    offsetY = (viewH - W.H * scale) * 0.5;
  }

  function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - offsetX) / scale,
      y: (clientY - rect.top - offsetY) / scale
    };
  }

  // Pointer controls (one-thumb slingshot from anywhere on arena)
  canvas.addEventListener('pointerdown', e => {
    audio.unlock();
    if (helpDialog.open || !resultCard.hidden) return;
    if (phase === 'flying') {
      // Tap to recall early without frustration
      prevTrail = activeTrail.length > 2 ? activeTrail.slice() : prevTrail;
      audio.playRecall();
      resetBallToTee(false);
      return;
    }
    if (phase !== 'idle') return;
    aimPointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    const p = screenToWorld(e.clientX, e.clientY);
    aimStartX = p.x;
    aimStartY = p.y;
    aimSpeed = 0;
    aimPower01 = 0;
    aimPreview = [];
    phase = 'aiming';
    updateHUD();
  });

  canvas.addEventListener('pointermove', e => {
    if (phase !== 'aiming' || e.pointerId !== aimPointerId) return;
    const p = screenToWorld(e.clientX, e.clientY);
    const dx = aimStartX - p.x;
    const dy = aimStartY - p.y;
    const dist = Math.hypot(dx, dy);
    const wasCancel = aimSpeed < W.MIN_SPEED;
    if (dist < W.MIN_DRAG) {
      aimSpeed = 0;
      aimPower01 = 0;
      aimPreview = [];
      audio.updateAim(0);
      if (!wasCancel) updateHUD();
      return;
    }
    aimAngle = Math.atan2(dy, dx);
    aimSpeed = P.speedFromDrag(dist);
    aimPower01 = (aimSpeed - W.MIN_SPEED) / (W.MAX_SPEED - W.MIN_SPEED);
    aimPreview = P.predictAimPoints(currentLevel, aimAngle, aimSpeed).points;
    audio.updateAim(aimPower01);
    if (wasCancel) updateHUD();
  });

  function cancelAim() {
    if (phase !== 'aiming') return;
    audio.stopAim();
    aimPointerId = null;
    aimSpeed = 0;
    aimPower01 = 0;
    aimPreview = [];
    phase = 'idle';
    updateHUD();
  }

  canvas.addEventListener('pointerup', e => {
    if (phase !== 'aiming' || e.pointerId !== aimPointerId) return;
    const canFire = aimSpeed >= W.MIN_SPEED;
    const fireAngle = aimAngle;
    const fireSpeed = aimSpeed;
    cancelAim();
    if (canFire) launchBall(fireAngle, fireSpeed);
  });

  canvas.addEventListener('pointercancel', cancelAim);

  // Wire buttons
  language.onchange = () => {
    choice = matchLanguage(language.value);
    if (choice) safeSet(LANG_KEY, choice);
    else safeRemove(LANG_KEY);
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };
  window.addEventListener('languagechange', () => { if (!choice) translate(); });

  el('help').onclick = () => {
    audio.unlock();
    helpDialog.showModal();
  };
  el('mute').onclick = () => {
    const next = !audio.isMuted();
    audio.setMuted(next);
    safeSet(MUTE_KEY, next ? '1' : '0');
    if (!next) audio.unlock();
    updateMuteUI();
  };
  el('modeDaily').onclick = () => { audio.unlock(); switchMode('daily'); };
  el('modePractice').onclick = () => { audio.unlock(); switchMode('practice'); };
  el('resetHole').onclick = () => { audio.unlock(); retryHole(); };
  el('nextHole').onclick = () => { audio.unlock(); nextHole(); };
  el('share').onclick = () => copyShareLink(dailyCompleted);
  el('resultShare').onclick = () => copyShareLink(dailyCompleted);
  el('resultReplay').onclick = () => { audio.unlock(); retryHole(); };
  el('resultNext').onclick = () => {
    audio.unlock();
    if (dailyCompleted) switchMode('practice');
    else nextHole();
  };
  el('ghostReplay').onclick = () => {
    audio.unlock();
    if (ghostData) {
      ghostClock = 0;
      ghostLooping = true;
    }
  };
  el('ghostDismiss').onclick = () => {
    ghostData = null;
    ghostSim = null;
    ghostLooping = false;
    if (location.protocol !== 'file:' && location.hash.includes('g=')) {
      history.replaceState(null, '', location.pathname + location.search);
    }
    updateGhostBanner();
  };

  window.addEventListener('keydown', e => {
    if (helpDialog.open) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      if (phase === 'aiming') cancelAim();
      else if (phase === 'flying') {
        prevTrail = activeTrail.length > 2 ? activeTrail.slice() : prevTrail;
        audio.playRecall();
        resetBallToTee(false);
      }
    } else if (k === 'r') {
      retryHole();
    } else if (k === 'n') {
      nextHole();
    } else if (k === 'm') {
      el('mute').click();
    }
  });

  window.addEventListener('hashchange', () => {
    applyHashChallenge();
  });

  window.addEventListener('resize', resizeCanvas);

  // Rendering helpers
  function drawBackground() {
    const grad = ctx.createRadialGradient(viewW * 0.5, viewH * 0.25, 10, viewW * 0.5, viewH * 0.5, Math.max(viewW, viewH) * 0.8);
    grad.addColorStop(0, '#121b2d');
    grad.addColorStop(0.6, '#0b111e');
    grad.addColorStop(1, '#070b14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, viewW, viewH);

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const twinkle = reducedMotion ? 1 : (0.76 + 0.24 * Math.sin(animTime * s.speed + s.phase));
      ctx.fillStyle = 'rgba(235, 231, 220, ' + (s.alpha * twinkle).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(s.x * viewW, s.y * viewH, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawArenaFrame() {
    ctx.save();
    ctx.strokeStyle = 'rgba(218, 224, 238, 0.11)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.roundRect(6, 6, W.W - 12, W.H - 12, 16);
    ctx.stroke();
    ctx.restore();
  }

  function drawPlanets() {
    const gx = currentLevel.goal.x;
    const gy = currentLevel.goal.y;

    for (let i = 0; i < currentLevel.planets.length; i++) {
      const p = currentLevel.planets[i];
      const pal = W.PLANET_PALETTES[p.palette % W.PLANET_PALETTES.length];

      // Concentric gravity well contour rings
      const rings = [p.r * 1.9, p.r * 2.85];
      for (let ri = 0; ri < rings.length; ri++) {
        ctx.save();
        ctx.strokeStyle = pal.ring;
        ctx.globalAlpha = ri === 0 ? 0.65 : 0.34;
        ctx.lineWidth = ri === 0 ? 1.1 : 0.85;
        ctx.setLineDash(ri === 0 ? [3, 5] : [2, 8]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, rings[ri], 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Soft gravitational halo wash
      const halo = ctx.createRadialGradient(p.x, p.y, p.r * 0.9, p.x, p.y, p.r * 2.6);
      halo.addColorStop(0, pal.ring);
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Optional faint tilted planetary ring behind
      if (p.rings) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(-0.34);
        ctx.strokeStyle = 'rgba(218, 224, 238, 0.24)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.r * 1.56, p.r * 0.4, 0, Math.PI, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Planet body lit gently toward the wormhole
      const lx = gx - p.x;
      const ly = gy - p.y;
      const ll = Math.hypot(lx, ly) || 1;
      const litX = p.x + (lx / ll) * p.r * 0.45;
      const litY = p.y + (ly / ll) * p.r * 0.45;
      const body = ctx.createRadialGradient(litX, litY, p.r * 0.12, p.x, p.y, p.r);
      body.addColorStop(0, pal.hi);
      body.addColorStop(0.55, pal.base);
      body.addColorStop(1, pal.shade);
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // Optional ring front arc
      if (p.rings) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(-0.34);
        ctx.strokeStyle = 'rgba(225, 229, 240, 0.32)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.r * 1.56, p.r * 0.4, 0, 0, Math.PI);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  function drawGoal() {
    const g = currentLevel.goal;
    const pulse = reducedMotion ? 1 : (0.94 + 0.06 * Math.sin(animTime * 2.4));

    // Soft capture well field
    const glow = ctx.createRadialGradient(g.x, g.y, W.GOAL_R * 0.3, g.x, g.y, W.GOAL_WELL_R * pulse);
    glow.addColorStop(0, 'rgba(232, 200, 126, 0.38)');
    glow.addColorStop(0.45, 'rgba(232, 200, 126, 0.14)');
    glow.addColorStop(1, 'rgba(232, 200, 126, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(g.x, g.y, W.GOAL_WELL_R * pulse, 0, Math.PI * 2);
    ctx.fill();

    // Inner dark horizon & crisp golden rim
    ctx.fillStyle = '#070a12';
    ctx.beginPath();
    ctx.arc(g.x, g.y, W.GOAL_R - 1.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#e8c87e';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(g.x, g.y, W.GOAL_R, 0, Math.PI * 2);
    ctx.stroke();

    // Rotating subtle outer orbital ticks
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(reducedMotion ? 0 : animTime * 0.55);
    ctx.strokeStyle = 'rgba(232, 200, 126, 0.48)';
    ctx.lineWidth = 1.25;
    for (let i = 0; i < 3; i++) {
      const a0 = i * (Math.PI * 2 / 3);
      ctx.beginPath();
      ctx.arc(0, 0, W.GOAL_R + 7, a0, a0 + 0.65);
      ctx.stroke();
    }
    ctx.restore();

    if (sinkEffect) {
      const k = Math.min(1, sinkEffect.age / 0.7);
      ctx.strokeStyle = 'rgba(232, 200, 126, ' + (1 - k).toFixed(3) + ')';
      ctx.lineWidth = 2.5 * (1 - k) + 0.5;
      ctx.beginPath();
      ctx.arc(g.x, g.y, W.GOAL_R + k * 46, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawTee() {
    const tee = currentLevel.tee;
    ctx.save();
    ctx.strokeStyle = 'rgba(244, 241, 234, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(tee.x, tee.y, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(244, 241, 234, 0.4)';
    ctx.beginPath();
    ctx.arc(tee.x, tee.y, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawRibbon(pts, strokeStyle, width, dash) {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
    ctx.restore();
  }

  function drawGhost() {
    if (!ghostSim || !ghostSim.points || ghostSim.points.length < 2) return;
    const pts = ghostSim.points;
    drawRibbon(pts, 'rgba(110, 200, 196, 0.28)', 1.7, [4, 5]);

    const totalT = Math.max(0.25, ghostSim.time || 1);
    const tNow = ghostLooping ? (ghostClock % (totalT + 1.0)) : Math.min(ghostClock, totalT);
    if (tNow > totalT) return;

    // Interpolate ghost position at tNow
    let gx = pts[0].x;
    let gy = pts[0].y;
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].t >= tNow) {
        const a = pts[i - 1];
        const b = pts[i];
        const span = Math.max(1e-5, b.t - a.t);
        const f = (tNow - a.t) / span;
        gx = a.x + (b.x - a.x) * f;
        gy = a.y + (b.y - a.y) * f;
        break;
      }
      gx = pts[i].x;
      gy = pts[i].y;
    }

    ctx.save();
    ctx.fillStyle = 'rgba(110, 200, 196, 0.24)';
    ctx.beginPath();
    ctx.arc(gx, gy, W.BALL_R + 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(130, 224, 218, 0.85)';
    ctx.beginPath();
    ctx.arc(gx, gy, W.BALL_R - 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawAim() {
    if (phase !== 'aiming') return;

    // Visual cancel-origin ring at finger touch start (MIN_DRAG radius)
    const inCancelZone = aimSpeed < W.MIN_SPEED;
    ctx.save();
    ctx.strokeStyle = inCancelZone ? 'rgba(235, 231, 222, 0.36)' : 'rgba(235, 231, 222, 0.16)';
    ctx.lineWidth = inCancelZone ? 1.3 : 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(aimStartX, aimStartY, W.MIN_DRAG, 0, Math.PI * 2);
    ctx.stroke();
    if (inCancelZone) {
      ctx.fillStyle = 'rgba(235, 231, 222, 0.34)';
      ctx.beginPath();
      ctx.arc(aimStartX, aimStartY, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    if (inCancelZone) return;
    const tee = currentLevel.tee;
    const dragDist = P.dragFromSpeed(aimSpeed);
    const pullX = tee.x - Math.cos(aimAngle) * dragDist * 0.65;
    const pullY = tee.y - Math.sin(aimAngle) * dragDist * 0.65;

    // Slingshot pull line behind tee
    ctx.save();
    ctx.strokeStyle = 'rgba(235, 231, 222, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tee.x, tee.y);
    ctx.lineTo(pullX, pullY);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(228, 197, 122, ' + (0.35 + 0.55 * aimPower01).toFixed(3) + ')';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(pullX, pullY, 5 + aimPower01 * 2.5, 0, Math.PI * 2);
    ctx.stroke();

    // Radial power ring around tee
    ctx.strokeStyle = 'rgba(228, 197, 122, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(tee.x, tee.y, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * aimPower01);
    ctx.stroke();
    ctx.restore();

    // Dashed curved gravity trajectory prediction with fade
    for (let i = 1; i < aimPreview.length; i++) {
      const pt = aimPreview[i];
      const frac = i / aimPreview.length;
      const alpha = (1 - frac * 0.85) * 0.82;
      const radius = Math.max(1.1, 2.7 - frac * 1.45);
      ctx.fillStyle = 'rgba(244, 241, 234, ' + alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawBallAndTrails() {
    if (prevTrail) {
      drawRibbon(prevTrail, 'rgba(235, 231, 222, 0.14)', 1.3, [3, 6]);
    }
    if (activeTrail.length >= 2) {
      drawRibbon(activeTrail, 'rgba(244, 241, 234, 0.52)', 2.1, null);
    }

    if (crashEffect) {
      const k = Math.min(1, crashEffect.age / 0.5);
      ctx.save();
      ctx.strokeStyle = 'rgba(217, 164, 138, ' + (1 - k).toFixed(3) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(crashEffect.x, crashEffect.y, 6 + k * 26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (phase === 'sunk' || !ball) return;

    // Proximity halo when skimming planet gravity well
    if (phase === 'flying' && ball.prox > 0.12) {
      ctx.save();
      ctx.fillStyle = 'rgba(228, 197, 122, ' + (ball.prox * 0.24).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, W.BALL_R + 6 + ball.prox * 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const bGlow = ctx.createRadialGradient(ball.x, ball.y, 1, ball.x, ball.y, W.BALL_R + 5);
    bGlow.addColorStop(0, 'rgba(255, 252, 245, 0.95)');
    bGlow.addColorStop(0.55, 'rgba(244, 241, 234, 0.26)');
    bGlow.addColorStop(1, 'rgba(244, 241, 234, 0)');
    ctx.fillStyle = bGlow;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, W.BALL_R + 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f6f3ec';
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, W.BALL_R, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawParticles() {
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      const a = Math.max(0, 1 - pt.age / pt.life);
      ctx.globalAlpha = a;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r * a + 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function tick(nowMs) {
    if (!lastFrameMs) lastFrameMs = nowMs;
    const rawDt = Math.min(0.05, Math.max(0, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    animTime += rawDt;

    if (ghostData && (ghostLooping || phase === 'flying')) {
      ghostClock += rawDt;
    }

    if (phase === 'flying' && ball) {
      accumulator += rawDt;
      let steps = 0;
      let peakProx = 0;
      while (accumulator >= W.DT && steps < 18) {
        P.simulateStep(ball, currentLevel.planets, currentLevel.goal, W.DT);
        if (ball.prox > peakProx) peakProx = ball.prox;
        accumulator -= W.DT;
        steps++;
        if (steps % 2 === 0) {
          activeTrail.push({ x: ball.x, y: ball.y });
          if (activeTrail.length > 340) activeTrail.shift();
        }
        const term = P.checkTerminal(ball, currentLevel.planets, currentLevel.goal);
        if (term) {
          activeTrail.push({ x: ball.x, y: ball.y });
          if (term.status === 'sink') handleSink();
          else handleMiss(term.status, term.planetIndex);
          break;
        }
      }
      if (phase === 'flying') {
        audio.updateGravityProx(Math.max(peakProx, ball.prox));
      }
    }

    if (crashEffect) {
      crashEffect.age += rawDt;
      if (crashEffect.age >= 0.5) crashEffect = null;
    }
    if (sinkEffect) {
      sinkEffect.age += rawDt;
      if (sinkEffect.age >= 0.8) sinkEffect = null;
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.age += rawDt;
      pt.x += pt.vx * rawDt;
      pt.y += pt.vy * rawDt;
      pt.vx *= 0.96;
      pt.vy *= 0.96;
      if (pt.age >= pt.life) particles.splice(i, 1);
    }

    // Render frame
    drawBackground();
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    drawArenaFrame();
    drawPlanets();
    drawGoal();
    drawTee();
    drawGhost();
    drawBallAndTrails();
    drawAim();
    drawParticles();
    ctx.restore();

    requestAnimationFrame(tick);
  }

  // Boot
  translate();
  if (!applyHashChallenge()) {
    restoreDailyState();
  }
  resizeCanvas();
  requestAnimationFrame(tick);
})();

;(() => {
  const b = typeof document !== 'undefined' && document.getElementById('helpShareApp');
  if (!b || b.dataset.boundShareApp) return;
  b.dataset.boundShareApp = '1';
  b.addEventListener('click', async () => {
    const u = (location.protocol === 'http:' || location.protocol === 'https:') ? (location.origin + location.pathname) : location.href;
    const title = document.title || '';
    try {
      if (navigator.share) { await navigator.share({ title, url: u }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(u); } catch { window.prompt('URL', u); }
  });
})();
