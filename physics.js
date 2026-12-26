'use strict';

(function (global) {
  const WORLD = Object.freeze({
    W: 400,
    H: 540,
    BALL_R: 6.5,
    GOAL_R: 16.5,
    GOAL_WELL_R: 50,
    GOAL_WELL_MU: 950000,
    DT: 1 / 240,
    MAX_TIME: 9.0,
    OOB_MARGIN: 84,
    MIN_DRAG: 14,
    MAX_DRAG: 132,
    MIN_SPEED: 165,
    MAX_SPEED: 500,
    PREVIEW_TIME: 1.55,
    PREVIEW_STEP: 8,
    MAX_GHOST_STROKES: 99,
    PLANET_PALETTES: [
      { id: 'slate', base: '#607f99', hi: '#a3c1d9', shade: '#243547', ring: 'rgba(130, 172, 206, 0.22)' },
      { id: 'terra', base: '#a67058', hi: '#d9a48a', shade: '#3f261e', ring: 'rgba(208, 146, 118, 0.20)' },
      { id: 'ochre', base: '#a89668', hi: '#dbcb9e', shade: '#3d3623', ring: 'rgba(212, 192, 138, 0.20)' },
      { id: 'basalt', base: '#6f788a', hi: '#abb4c4', shade: '#282d38', ring: 'rgba(155, 166, 188, 0.19)' }
    ]
  });

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashSeed(input) {
    const str = String(input);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 0x9E3779B9;
  }

  function getDailyDateKey(date) {
    const d = date instanceof Date ? date : new Date();
    const y = String(d.getUTCFullYear()).padStart(4, '0');
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return y + m + day;
  }

  function formatDailyDate(dateKey) {
    const s = String(dateKey);
    if (!/^\d{8}$/.test(s)) return s;
    return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
  }

  function speedFromDrag(dist) {
    if (dist < WORLD.MIN_DRAG) return 0;
    const clamped = Math.min(WORLD.MAX_DRAG, Math.max(WORLD.MIN_DRAG, dist));
    const ratio = (clamped - WORLD.MIN_DRAG) / (WORLD.MAX_DRAG - WORLD.MIN_DRAG);
    return WORLD.MIN_SPEED + ratio * (WORLD.MAX_SPEED - WORLD.MIN_SPEED);
  }

  function dragFromSpeed(speed) {
    if (speed <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (speed - WORLD.MIN_SPEED) / (WORLD.MAX_SPEED - WORLD.MIN_SPEED)));
    return WORLD.MIN_DRAG + ratio * (WORLD.MAX_DRAG - WORLD.MIN_DRAG);
  }

  function computeAccel(x, y, planets, goal) {
    let ax = 0;
    let ay = 0;
    let maxProx = 0;

    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      const dx = p.x - x;
      const dy = p.y - y;
      const d2 = dx * dx + dy * dy;
      const d = Math.sqrt(d2);
      const safeD = Math.max(d, p.r * 0.6);
      const invD3 = 1 / (safeD * safeD * safeD);
      ax += p.mu * dx * invD3;
      ay += p.mu * dy * invD3;

      const halo = p.r * 3.1;
      if (d < halo) {
        const prox = Math.max(0, 1 - (d - p.r) / (halo - p.r));
        if (prox > maxProx) maxProx = prox;
      }
    }

    if (goal) {
      const gdx = goal.x - x;
      const gdy = goal.y - y;
      const gd2 = gdx * gdx + gdy * gdy;
      if (gd2 < WORLD.GOAL_WELL_R * WORLD.GOAL_WELL_R && gd2 > 1) {
        const gd = Math.sqrt(gd2);
        const falloff = 1 - gd / WORLD.GOAL_WELL_R;
        const mag = (WORLD.GOAL_WELL_MU * falloff) / Math.max(gd2, 400);
        ax += (gdx / gd) * mag;
        ay += (gdy / gd) * mag;
      }
    }

    return { ax, ay, maxProx };
  }

  function simulateStep(state, planets, goal, dt) {
    const halfDt = dt * 0.5;
    const vxHalf = state.vx + state.ax * halfDt;
    const vyHalf = state.vy + state.ay * halfDt;
    const nx = state.x + vxHalf * dt;
    const ny = state.y + vyHalf * dt;
    const next = computeAccel(nx, ny, planets, goal);
    state.x = nx;
    state.y = ny;
    state.vx = vxHalf + next.ax * halfDt;
    state.vy = vyHalf + next.ay * halfDt;
    state.ax = next.ax;
    state.ay = next.ay;
    state.prox = next.maxProx;
    state.t += dt;
  }

  function checkTerminal(state, planets, goal) {
    const gdx = state.x - goal.x;
    const gdy = state.y - goal.y;
    if (gdx * gdx + gdy * gdy <= (WORLD.GOAL_R + WORLD.BALL_R * 0.35) * (WORLD.GOAL_R + WORLD.BALL_R * 0.35)) {
      return { status: 'sink', planetIndex: -1 };
    }
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      const dx = state.x - p.x;
      const dy = state.y - p.y;
      const hitR = p.r + WORLD.BALL_R;
      if (dx * dx + dy * dy <= hitR * hitR) {
        return { status: 'crash', planetIndex: i };
      }
    }
    if (
      state.x < -WORLD.OOB_MARGIN ||
      state.x > WORLD.W + WORLD.OOB_MARGIN ||
      state.y < -WORLD.OOB_MARGIN ||
      state.y > WORLD.H + WORLD.OOB_MARGIN
    ) {
      return { status: 'oob', planetIndex: -1 };
    }
    if (state.t >= WORLD.MAX_TIME) {
      return { status: 'timeout', planetIndex: -1 };
    }
    return null;
  }

  function simulateTrajectory(level, angle, speed, opts) {
    const options = opts || {};
    const dt = options.dt || WORLD.DT;
    const maxTime = options.maxTime || WORLD.MAX_TIME;
    const sampleEvery = options.sampleEvery || 3;
    const recordPoints = options.recordPoints !== false;

    const initAcc = computeAccel(level.tee.x, level.tee.y, level.planets, level.goal);
    const state = {
      x: level.tee.x,
      y: level.tee.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      ax: initAcc.ax,
      ay: initAcc.ay,
      prox: initAcc.maxProx,
      t: 0
    };

    const points = recordPoints ? [{ x: state.x, y: state.y, t: 0, prox: state.prox }] : null;
    const maxSteps = Math.round(maxTime / dt);
    let minGoalDist = Math.hypot(state.x - level.goal.x, state.y - level.goal.y);
    let maxDeflection = 0;
    let peakProx = 0;
    let planetHits = -1;
    let status = 'timeout';

    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);

    for (let step = 1; step <= maxSteps; step++) {
      simulateStep(state, level.planets, level.goal, dt);

      const gd = Math.hypot(state.x - level.goal.x, state.y - level.goal.y);
      if (gd < minGoalDist) minGoalDist = gd;
      if (state.prox > peakProx) peakProx = state.prox;

      // Measure perpendicular curve away from initial straight ray
      const rx = state.x - level.tee.x;
      const ry = state.y - level.tee.y;
      const proj = rx * dirX + ry * dirY;
      if (proj > 0) {
        const perp = Math.abs(-rx * dirY + ry * dirX);
        if (perp > maxDeflection) maxDeflection = perp;
      }

      const term = checkTerminal(state, level.planets, level.goal);
      if (recordPoints && (step % sampleEvery === 0 || term)) {
        points.push({ x: state.x, y: state.y, t: state.t, prox: state.prox });
      }
      if (term) {
        status = term.status;
        planetHits = term.planetIndex;
        break;
      }
    }

    return {
      status,
      time: state.t,
      planetIndex: planetHits,
      minGoalDist,
      maxDeflection,
      peakProx,
      endX: state.x,
      endY: state.y,
      points
    };
  }

  function predictAimPoints(level, angle, speed) {
    const out = [];
    if (!speed || speed < WORLD.MIN_SPEED * 0.5) return out;
    const res = simulateTrajectory(level, angle, speed, {
      maxTime: WORLD.PREVIEW_TIME,
      sampleEvery: WORLD.PREVIEW_STEP,
      recordPoints: true
    });
    return {
      points: res.points,
      status: res.status
    };
  }

  function segDist(px, py, ax, ay, bx, by) {
    const abx = bx - ax;
    const aby = by - ay;
    const len2 = abx * abx + aby * aby;
    if (len2 === 0) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / len2));
    return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
  }

  function findSolvableShot(level, requireBend) {
    // Sweep upper hemisphere angles (plus side wrap angles) & speeds deterministically.
    const baseAngle = Math.atan2(level.goal.y - level.tee.y, level.goal.x - level.tee.x);
    const speeds = [245, 295, 345, 395, 445, 485];
    const coarseSteps = 44;
    let best = null;

    for (let si = 0; si < speeds.length; si++) {
      const speed = speeds[si];
      for (let ai = 0; ai < coarseSteps; ai++) {
        const offset = ((ai / (coarseSteps - 1)) - 0.5) * 2.45;
        const angle = baseAngle + offset;
        const res = simulateTrajectory(level, angle, speed, {
          dt: 1 / 120,
          maxTime: 5.5,
          recordPoints: false
        });
        if (res.status === 'sink' && (!requireBend || res.maxDeflection >= 28)) {
          // Verify against exact full-precision integrator
          const verified = simulateTrajectory(level, angle, speed, {
            dt: WORLD.DT,
            maxTime: 6.5,
            recordPoints: false
          });
          if (verified.status === 'sink' && (!requireBend || verified.maxDeflection >= 28)) {
            return { angle, speed, deflection: verified.maxDeflection, time: verified.time };
          }
        }
        if (res.status !== 'crash' && (!best || res.minGoalDist < best.minGoalDist)) {
          best = { angle, speed, minGoalDist: res.minGoalDist };
        }
      }
    }

    // Local refinement around the closest miss
    if (best && best.minGoalDist < 78) {
      for (let dSpeed = -35; dSpeed <= 35; dSpeed += 17.5) {
        const speed = Math.max(WORLD.MIN_SPEED, Math.min(WORLD.MAX_SPEED, best.speed + dSpeed));
        for (let da = -0.18; da <= 0.18; da += 0.025) {
          const angle = best.angle + da;
          const verified = simulateTrajectory(level, angle, speed, {
            dt: WORLD.DT,
            maxTime: 6.5,
            recordPoints: false
          });
          if (verified.status === 'sink' && (!requireBend || verified.maxDeflection >= 24)) {
            return { angle, speed, deflection: verified.maxDeflection, time: verified.time };
          }
        }
      }
    }

    return null;
  }

  function buildFallbackHole(planetCount, id, holeIndex, isDaily, seedNum) {
    const presets = [
      {
        tee: { x: 120, y: 462 },
        goal: { x: 282, y: 92 },
        planets: [
          { x: 222, y: 312, r: 29, mu: 4200000, palette: 0, rings: true },
          { x: 132, y: 185, r: 24, mu: 2850000, palette: 1, rings: false }
        ],
        par: 2
      },
      {
        tee: { x: 278, y: 464 },
        goal: { x: 112, y: 94 },
        planets: [
          { x: 186, y: 326, r: 28, mu: 3800000, palette: 2, rings: true },
          { x: 284, y: 215, r: 23, mu: 2600000, palette: 0, rings: false },
          { x: 116, y: 212, r: 21, mu: 2200000, palette: 1, rings: false }
        ],
        par: 3
      },
      {
        tee: { x: 196, y: 468 },
        goal: { x: 204, y: 88 },
        planets: [
          { x: 198, y: 300, r: 30, mu: 4600000, palette: 1, rings: true },
          { x: 100, y: 200, r: 22, mu: 2400000, palette: 3, rings: false },
          { x: 302, y: 212, r: 23, mu: 2600000, palette: 0, rings: false },
          { x: 246, y: 142, r: 17, mu: 1500000, palette: 2, rings: false }
        ],
        par: 3
      }
    ];
    const p = presets[Math.max(0, Math.min(presets.length - 1, planetCount - 2))];
    const level = {
      id,
      holeIndex,
      isDaily,
      seed: seedNum >>> 0,
      tee: { ...p.tee },
      goal: { ...p.goal },
      planets: p.planets.map(pl => ({ ...pl })),
      par: p.par
    };
    level.verifiedShot = findSolvableShot(level, false);
    return level;
  }

  function generateHole(seedInput, holeIndex, isDaily) {
    const seedNum = (typeof seedInput === 'number' ? seedInput : hashSeed(seedInput)) >>> 0;
    const rng = mulberry32(seedNum ^ Math.imul(holeIndex + 1, 0x9E3779B1));
    const planetCount = isDaily
      ? [2, 3, Math.min(4, 3 + (seedNum % 2))][holeIndex % 3]
      : 2 + (Math.floor(rng() * 3)); // 2, 3, or 4 planets
    const par = planetCount <= 2 ? 2 : 3;
    const requireBend = planetCount >= 2;
    const id = (isDaily ? 'd' : 'p') + '-' + seedNum.toString(36) + '-' + holeIndex;

    const MAX_ATTEMPTS = 56;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const tee = {
        x: Math.round(78 + rng() * (WORLD.W - 156)),
        y: Math.round(434 + rng() * 44)
      };
      const goal = {
        x: Math.round(78 + rng() * (WORLD.W - 156)),
        y: Math.round(74 + rng() * 52)
      };

      // Avoid degenerate vertical line alignment only on hole 0 unless blocked nicely
      const planets = [];
      let failed = false;
      const paletteOffset = Math.floor(rng() * WORLD.PLANET_PALETTES.length);

      for (let i = 0; i < planetCount; i++) {
        let placed = false;
        for (let tries = 0; tries < 45; tries++) {
          const r = Math.round(18 + rng() * 14);
          const x = Math.round(r + 30 + rng() * (WORLD.W - (r + 30) * 2));
          const y = Math.round(150 + rng() * 235);
          if (Math.hypot(x - tee.x, y - tee.y) < r + 76) continue;
          if (Math.hypot(x - goal.x, y - goal.y) < r + 72) continue;

          // Keep a clean sightline clearance slightly relaxed so slingshots stay fun,
          // and keep planets well-separated from each other.
          let overlap = false;
          for (let j = 0; j < planets.length; j++) {
            const other = planets[j];
            if (Math.hypot(x - other.x, y - other.y) < r + other.r + 56) {
              overlap = true;
              break;
            }
          }
          if (overlap) continue;

          const density = 3900 + rng() * 2100;
          planets.push({
            x,
            y,
            r,
            mu: Math.round(density * r * r),
            palette: (paletteOffset + i) % WORLD.PLANET_PALETTES.length,
            rings: i === 0 && r >= 24 && rng() > 0.35
          });
          placed = true;
          break;
        }
        if (!placed) {
          failed = true;
          break;
        }
      }
      if (failed) continue;

      // Ensure at least one planet sits reasonably close to the tee-goal corridor so gravity matters
      let corridorCount = 0;
      for (let i = 0; i < planets.length; i++) {
        const d = segDist(planets[i].x, planets[i].y, tee.x, tee.y, goal.x, goal.y);
        if (d < planets[i].r + 115) corridorCount++;
      }
      if (corridorCount === 0) continue;

      // Guarantee direct line is NOT trivially empty if 3+ planets, or accept strong deflection
      const level = {
        id,
        holeIndex,
        isDaily: Boolean(isDaily),
        seed: seedNum,
        tee,
        goal,
        planets,
        par
      };

      const shot = findSolvableShot(level, requireBend);
      if (shot) {
        level.verifiedShot = shot;
        return level;
      }
    }

    return buildFallbackHole(planetCount, id, holeIndex, Boolean(isDaily), seedNum);
  }

  function generateDailyCourse(dateKey) {
    const key = dateKey || getDailyDateKey();
    const baseSeed = hashSeed('orbit-golf-daily:' + key);
    return [0, 1, 2].map(idx => generateHole(baseSeed, idx, true));
  }

  function generatePracticeHole(seedNum) {
    const clean = (Number(seedNum) >>> 0) || 1;
    return generateHole(clean, 0, false);
  }

  function encodeChallenge(data) {
    if (!data || !Number.isFinite(data.angle) || !Number.isFinite(data.speed)) return '';
    const mode = data.isDaily ? 'd' : 'p';
    const seedStr = data.isDaily
      ? String(data.dateKey || getDailyDateKey())
      : (Number(data.seed) >>> 0).toString(36);
    const hole = Math.max(0, Math.min(2, Math.floor(data.holeIndex || 0)));
    const strokes = Math.max(1, Math.min(WORLD.MAX_GHOST_STROKES, Math.floor(data.strokes || 1)));
    const normAngle = ((data.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const aInt = Math.round(normAngle * 10000);
    const sInt = Math.round(Math.max(WORLD.MIN_SPEED, Math.min(WORLD.MAX_SPEED, data.speed)) * 100);
    return 'g=1.' + mode + '.' + seedStr + '.' + hole + '.' + strokes.toString(36) + '.' + aInt.toString(36) + '.' + sInt.toString(36);
  }

  function decodeChallenge(hash) {
    if (typeof hash !== 'string') return null;
    const raw = hash.startsWith('#') ? hash.slice(1) : hash;
    const match = raw.match(/(?:^|&)g=1\.([dp])\.([a-z0-9]{1,12})\.([0-2])\.([a-z0-9]{1,3})\.([a-z0-9]{1,6})\.([a-z0-9]{1,6})(?:&|$)/i);
    if (!match) return null;

    const mode = match[1].toLowerCase();
    const isDaily = mode === 'd';
    const seedRaw = match[2].toLowerCase();
    if (isDaily && !/^\d{8}$/.test(seedRaw)) return null;

    const holeIndex = Number(match[3]);
    const strokes = parseInt(match[4], 36);
    const aInt = parseInt(match[5], 36);
    const sInt = parseInt(match[6], 36);
    if (!Number.isInteger(strokes) || strokes < 1 || strokes > WORLD.MAX_GHOST_STROKES) return null;
    if (!Number.isFinite(aInt) || aInt < 0 || aInt > 63000) return null;
    if (!Number.isFinite(sInt)) return null;

    const angle = aInt / 10000;
    const speed = sInt / 100;
    if (speed < WORLD.MIN_SPEED - 5 || speed > WORLD.MAX_SPEED + 5) return null;

    if (isDaily) {
      return {
        isDaily: true,
        dateKey: seedRaw,
        seed: hashSeed('orbit-golf-daily:' + seedRaw),
        holeIndex,
        strokes,
        angle,
        speed: Math.max(WORLD.MIN_SPEED, Math.min(WORLD.MAX_SPEED, speed))
      };
    }

    const seed = parseInt(seedRaw, 36) >>> 0;
    if (!seed) return null;
    return {
      isDaily: false,
      dateKey: null,
      seed,
      holeIndex: 0,
      strokes,
      angle,
      speed: Math.max(WORLD.MIN_SPEED, Math.min(WORLD.MAX_SPEED, speed))
    };
  }

  function encodeHoleSeed(data) {
    if (!data) return '';
    const mode = data.isDaily ? 'd' : 'p';
    if (data.isDaily) {
      const dateStr = String(data.dateKey || getDailyDateKey());
      if (!/^\d{8}$/.test(dateStr)) return '';
      const hole = Math.max(0, Math.min(2, Math.floor(data.holeIndex || 0)));
      return 's=1.d.' + dateStr + '.' + hole;
    }
    const seed = (Number(data.seed) >>> 0);
    if (!seed) return '';
    return 's=1.p.' + seed.toString(36);
  }

  function decodeHoleSeed(hash) {
    if (typeof hash !== 'string') return null;
    const raw = hash.startsWith('#') ? hash.slice(1) : hash;
    const dailyMatch = raw.match(/(?:^|&)s=1\.d\.(\d{8})\.([0-2])(?:&|$)/i);
    if (dailyMatch) {
      const dateKey = dailyMatch[1];
      return {
        isDaily: true,
        dateKey,
        seed: hashSeed('orbit-golf-daily:' + dateKey),
        holeIndex: Number(dailyMatch[2])
      };
    }
    const pracMatch = raw.match(/(?:^|&)s=1\.p\.([a-z0-9]{1,12})(?:&|$)/i);
    if (pracMatch) {
      const seed = parseInt(pracMatch[1].toLowerCase(), 36) >>> 0;
      if (!seed) return null;
      return {
        isDaily: false,
        dateKey: null,
        seed,
        holeIndex: 0
      };
    }
    return null;
  }

  const api = {
    WORLD,
    mulberry32,
    hashSeed,
    getDailyDateKey,
    formatDailyDate,
    speedFromDrag,
    dragFromSpeed,
    computeAccel,
    simulateStep,
    checkTerminal,
    simulateTrajectory,
    predictAimPoints,
    findSolvableShot,
    generateHole,
    generateDailyCourse,
    generatePracticeHole,
    encodeChallenge,
    decodeChallenge,
    encodeHoleSeed,
    decodeHoleSeed
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.OrbitPhysics = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
