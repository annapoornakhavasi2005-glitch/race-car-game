(() => {
  "use strict";

  // DOM Elements
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const startScreen = document.getElementById("startScreen");
  const gameOverScreen = document.getElementById("gameOverScreen");
  const startBtn = document.getElementById("startBtn");
  const restartBtn = document.getElementById("restartBtn");
  const soundToggleBtn = document.getElementById("soundToggleBtn");

  const scoreValueEl = document.getElementById("scoreValue");
  const speedValueEl = document.getElementById("speedValue");
  const bestScoreValueEl = document.getElementById("bestScoreValue");

  const finalScoreValueEl = document.getElementById("finalScoreValue");
  const topSpeedValueEl = document.getElementById("topSpeedValue");
  const finalBestValueEl = document.getElementById("finalBestValue");
  const newRecordBanner = document.getElementById("newRecordBanner");

  const leftTouchBtn = document.getElementById("leftTouchBtn");
  const rightTouchBtn = document.getElementById("rightTouchBtn");

  // Storage key
  const BEST_SCORE_KEY = "turbo_road_best_score_v1";

  // Sound Synthesizer (Web Audio API — zero external assets required)
  class SoundFX {
    constructor() {
      this.ctx = null;
      this.enabled = true;
    }

    init() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume();
      }
    }

    playTone(freq, duration, type = "sine", volume = 0.1, slideTo = null) {
      if (!this.enabled || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + duration);
      }
      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration);
    }

    playStart() {
      this.init();
      this.playTone(320, 0.12, "triangle", 0.12, 520);
      setTimeout(() => this.playTone(540, 0.18, "triangle", 0.12, 780), 90);
    }

    playOvertake() {
      this.playTone(620, 0.08, "sine", 0.05, 840);
    }

    playCrash() {
      if (!this.enabled || !this.ctx) return;
      const now = this.ctx.currentTime;
      // Noise burst for impact
      const bufferSize = this.ctx.sampleRate * 0.45;
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.3));
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(900, now);
      filter.frequency.exponentialRampToValueAtTime(120, now + 0.45);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      noise.start(now);

      this.playTone(140, 0.35, "sawtooth", 0.15, 42);
    }
  }

  const sfx = new SoundFX();

  // Game State
  const state = {
    mode: "menu", // "menu" | "playing" | "gameover"
    width: 480,
    height: 760,
    dpr: 1,

    roadX: 0,
    roadWidth: 0,
    laneWidth: 0,
    laneCount: 3,

    baseSpeed: 310, // px/sec
    speed: 310,
    maxSpeed: 880,
    topDisplayKmh: 120,

    score: 0,
    bestScore: Number(localStorage.getItem(BEST_SCORE_KEY)) || 0,
    distance: 0,

    roadOffset: 0,
    spawnTimer: 0,
    shakeTime: 0,
    shakeMagnitude: 0,

    input: {
      left: false,
      right: false
    },

    player: {
      x: 0,
      y: 0,
      width: 48,
      height: 92,
      vx: 0,
      tilt: 0
    },

    enemies: [],
    scenery: [],
    particles: [],
    speedLines: []
  };

  bestScoreValueEl.textContent = state.bestScore;

  // Enemy vehicle templates
  const ENEMY_TYPES = [
    {
      name: "sedan",
      wScale: 0.96,
      hScale: 0.95,
      speedFactor: 0.56,
      colors: [
        { body: "#3b82f6", dark: "#1d4ed8", accent: "#93c5fd" },
        { body: "#10b981", dark: "#047857", accent: "#6ee7b7" },
        { body: "#a855f7", dark: "#7e22ce", accent: "#d8b4fe" },
        { body: "#eab308", dark: "#a16207", accent: "#fef08a" }
      ]
    },
    {
      name: "sport",
      wScale: 0.98,
      hScale: 0.98,
      speedFactor: 0.68,
      colors: [
        { body: "#f43f5e", dark: "#be123c", accent: "#fda4af" },
        { body: "#06b6d4", dark: "#0e7490", accent: "#67e8f9" }
      ]
    },
    {
      name: "suv",
      wScale: 1.06,
      hScale: 1.16,
      speedFactor: 0.48,
      colors: [
        { body: "#64748b", dark: "#334155", accent: "#cbd5e1" },
        { body: "#d97706", dark: "#92400e", accent: "#fcd34d" }
      ]
    }
  ];

  // Resize & Crisp DPR Canvas Scaling
  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = Math.max(280, rect.width);
    state.height = Math.max(360, rect.height);

    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    // Road dimensions (leave scenic grass shoulders on both sides)
    const roadRatio = state.width < 380 ? 0.74 : 0.68;
    state.roadWidth = state.width * roadRatio;
    state.roadX = (state.width - state.roadWidth) / 2;
    state.laneWidth = state.roadWidth / state.laneCount;

    // Responsive car sizing
    state.player.width = Math.min(54, Math.max(36, state.laneWidth * 0.56));
    state.player.height = state.player.width * 1.92;
    state.player.y = state.height - state.player.height - Math.max(22, state.height * 0.045);

    if (state.mode === "menu") {
      state.player.x = state.roadX + state.roadWidth / 2 - state.player.width / 2;
    } else {
      clampPlayerToRoad();
    }

    if (state.scenery.length === 0) {
      initScenery();
    }
  }

  function clampPlayerToRoad() {
    const margin = 8;
    const minX = state.roadX + margin;
    const maxX = state.roadX + state.roadWidth - state.player.width - margin;
    if (state.player.x < minX) {
      state.player.x = minX;
      state.player.vx = 0;
    }
    if (state.player.x > maxX) {
      state.player.x = maxX;
      state.player.vx = 0;
    }
  }

  function initScenery() {
    state.scenery = [];
    const count = 14;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? "left" : "right";
      const y = (state.height / count) * i * 1.1;
      state.scenery.push(createSceneryItem(side, y));
    }

    state.speedLines = [];
    for (let i = 0; i < 16; i++) {
      state.speedLines.push({
        x: Math.random() * state.width,
        y: Math.random() * state.height,
        len: 24 + Math.random() * 45,
        alpha: 0.08 + Math.random() * 0.14
      });
    }
  }

  function createSceneryItem(side, y = -60) {
    const shoulderWidth = state.roadX;
    const treeRadius = Math.max(10, Math.min(24, shoulderWidth * 0.28));
    const offset = Math.max(12, shoulderWidth * (0.22 + Math.random() * 0.48));
    const x = side === "left" ? shoulderWidth - offset : state.roadX + state.roadWidth + offset;
    const kind = Math.random() < 0.72 ? "tree" : "lamp";
    return {
      side,
      x,
      y,
      kind,
      radius: treeRadius * (0.8 + Math.random() * 0.45),
      shade: Math.random() < 0.5 ? "#15803d" : "#166534"
    };
  }

  // Start / Restart Game
  function startGame() {
    sfx.playStart();
    state.mode = "playing";
    state.speed = state.baseSpeed;
    state.topDisplayKmh = 120;
    state.score = 0;
    state.distance = 0;
    state.spawnTimer = 0.65;
    state.shakeTime = 0;
    state.enemies = [];
    state.particles = [];
    state.input.left = false;
    state.input.right = false;

    state.player.x = state.roadX + state.roadWidth / 2 - state.player.width / 2;
    state.player.vx = 0;
    state.player.tilt = 0;

    startScreen.classList.remove("active");
    gameOverScreen.classList.remove("active");
    newRecordBanner.classList.add("hidden");

    updateHUD();
  }

  function triggerGameOver() {
    state.mode = "gameover";
    state.shakeTime = 0.42;
    state.shakeMagnitude = 11;
    sfx.playCrash();

    // Spawn crash explosion sparks
    const cx = state.player.x + state.player.width / 2;
    const cy = state.player.y + state.player.height * 0.35;
    for (let i = 0; i < 42; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * 290;
      const palette = ["#f97316", "#facc15", "#ef4444", "#ffffff", "#94a3b8"];
      state.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2.5 + Math.random() * 5,
        life: 0.45 + Math.random() * 0.55,
        maxLife: 1,
        color: palette[Math.floor(Math.random() * palette.length)]
      });
    }

    const finalScore = Math.floor(state.score);
    let isNewRecord = false;
    if (finalScore > state.bestScore) {
      state.bestScore = finalScore;
      localStorage.setItem(BEST_SCORE_KEY, String(state.bestScore));
      isNewRecord = true;
    }

    bestScoreValueEl.textContent = state.bestScore;
    finalScoreValueEl.textContent = finalScore;
    topSpeedValueEl.textContent = `${state.topDisplayKmh} km/h`;
    finalBestValueEl.textContent = state.bestScore;

    if (isNewRecord && finalScore > 0) {
      newRecordBanner.classList.remove("hidden");
    } else {
      newRecordBanner.classList.add("hidden");
    }

    setTimeout(() => {
      if (state.mode === "gameover") {
        gameOverScreen.classList.add("active");
      }
    }, 480);
  }

  // Spawn Enemy Cars fairly (never blocking all 3 lanes simultaneously)
  function spawnEnemyWave() {
    const laneIndices = [0, 1, 2];
    // Shuffle lanes
    for (let i = laneIndices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [laneIndices[i], laneIndices[j]] = [laneIndices[j], laneIndices[i]];
    }

    // Higher speed unlocks occasional 2-car waves, always leaving at least 1 lane free
    const twoCarChance = Math.min(0.55, 0.18 + (state.speed - state.baseSpeed) / 900);
    const spawnCount = Math.random() < twoCarChance ? 2 : 1;

    for (let i = 0; i < spawnCount; i++) {
      const lane = laneIndices[i];
      const template = ENEMY_TYPES[Math.floor(Math.random() * ENEMY_TYPES.length)];
      const colorSet = template.colors[Math.floor(Math.random() * template.colors.length)];

      const w = state.player.width * template.wScale;
      const h = state.player.height * template.hScale;
      const laneCenter = state.roadX + lane * state.laneWidth + state.laneWidth / 2;
      const x = laneCenter - w / 2;
      const y = -h - 20 - i * 38;

      // Avoid overlapping an existing enemy near the spawn zone
      const overlaps = state.enemies.some(
        (e) => e.lane === lane && e.y < h * 1.4
      );
      if (overlaps) continue;

      state.enemies.push({
        lane,
        x,
        y,
        width: w,
        height: h,
        type: template.name,
        colors: colorSet,
        speedFactor: template.speedFactor,
        passed: false
      });
    }
  }

  // Update Loop
  function update(dt) {
    // Update particles even on gameover
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
      p.life -= dt;
      if (p.life <= 0) {
        state.particles.splice(i, 1);
      }
    }

    if (state.shakeTime > 0) {
      state.shakeTime = Math.max(0, state.shakeTime - dt);
    }

    // Gently scroll background in menu mode for visual polish
    if (state.mode === "menu") {
      state.roadOffset = (state.roadOffset + 180 * dt) % 80;
      updateScenery(180, dt);
      return;
    }

    if (state.mode !== "playing") return;

    // Gradually increase game speed
    state.speed = Math.min(state.maxSpeed, state.speed + 14.5 * dt);
    const currentKmh = Math.round(120 + ((state.speed - state.baseSpeed) / (state.maxSpeed - state.baseSpeed)) * 200);
    if (currentKmh > state.topDisplayKmh) {
      state.topDisplayKmh = currentKmh;
    }

    // Score increases with distance + speed bonus
    state.distance += state.speed * dt;
    state.score += (state.speed / 28) * dt;

    // Scroll road markings & scenery
    state.roadOffset = (state.roadOffset + state.speed * dt) % 80;
    updateScenery(state.speed, dt);
    updateSpeedLines(dt);

    // Player horizontal steering physics
    const steerAccel = Math.max(1950, state.roadWidth * 6.8);
    const maxSteerSpeed = Math.max(330, state.roadWidth * 1.15);

    if (state.input.left && !state.input.right) {
      state.player.vx -= steerAccel * dt;
    } else if (state.input.right && !state.input.left) {
      state.player.vx += steerAccel * dt;
    } else {
      // Smooth damping
      state.player.vx *= Math.pow(0.0004, dt);
      if (Math.abs(state.player.vx) < 8) state.player.vx = 0;
    }

    state.player.vx = Math.max(-maxSteerSpeed, Math.min(maxSteerSpeed, state.player.vx));
    state.player.x += state.player.vx * dt;
    clampPlayerToRoad();

    // Subtle body tilt during steering
    const targetTilt = (state.player.vx / maxSteerSpeed) * 0.11;
    state.player.tilt += (targetTilt - state.player.tilt) * Math.min(1, dt * 14);

    // Exhaust flame particles at high speed
    if (Math.random() < 0.55) {
      const px = state.player.x + state.player.width * (Math.random() < 0.5 ? 0.3 : 0.7);
      const py = state.player.y + state.player.height - 2;
      state.particles.push({
        x: px,
        y: py,
        vx: (Math.random() - 0.5) * 18,
        vy: state.speed * 0.35 + Math.random() * 40,
        size: 2 + Math.random() * 2.5,
        life: 0.18 + Math.random() * 0.12,
        maxLife: 0.3,
        color: Math.random() < 0.5 ? "#38bdf8" : "#f97316"
      });
    }

    // Enemy spawning
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnEnemyWave();
      const speedRatio = (state.speed - state.baseSpeed) / (state.maxSpeed - state.baseSpeed);
      const minInterval = 0.44;
      const maxInterval = 1.05 - speedRatio * 0.45;
      state.spawnTimer = minInterval + Math.random() * Math.max(0.18, maxInterval - minInterval);
    }

    // Move enemies & check collisions
    for (let i = state.enemies.length - 1; i >= 0; i--) {
      const enemy = state.enemies[i];
      // Enemy cars move toward the player down the road
      const relativeSpeed = state.speed * (1 - enemy.speedFactor * 0.42);
      enemy.y += relativeSpeed * dt;

      // Overtake bonus
      if (!enemy.passed && enemy.y > state.player.y + state.player.height) {
        enemy.passed = true;
        state.score += 15;
        sfx.playOvertake();
      }

      // Collision detection (forgiving hitbox inset for fair arcade feel)
      if (checkCollision(state.player, enemy)) {
        triggerGameOver();
        return;
      }

      if (enemy.y > state.height + 60) {
        state.enemies.splice(i, 1);
      }
    }

    updateHUD(currentKmh);
  }

  function updateScenery(scrollSpeed, dt) {
    for (let i = 0; i < state.scenery.length; i++) {
      const item = state.scenery[i];
      item.y += scrollSpeed * dt;
      if (item.y > state.height + 50) {
        const refreshed = createSceneryItem(item.side, -40 - Math.random() * 40);
        state.scenery[i] = refreshed;
      }
    }
  }

  function updateSpeedLines(dt) {
    const intensity = (state.speed - state.baseSpeed) / (state.maxSpeed - state.baseSpeed);
    for (const line of state.speedLines) {
      line.y += (state.speed * 1.35) * dt;
      if (line.y > state.height + 60) {
        line.y = -line.len - Math.random() * 80;
        line.x = Math.random() * state.width;
        line.alpha = (0.05 + intensity * 0.18) * Math.random();
      }
    }
  }

  function checkCollision(player, enemy) {
    const pPadX = player.width * 0.16;
    const pPadY = player.height * 0.1;
    const ePadX = enemy.width * 0.14;
    const ePadY = enemy.height * 0.1;

    return (
      player.x + pPadX < enemy.x + enemy.width - ePadX &&
      player.x + player.width - pPadX > enemy.x + ePadX &&
      player.y + pPadY < enemy.y + enemy.height - ePadY &&
      player.y + player.height - pPadY > enemy.y + ePadY
    );
  }

  function updateHUD(kmh = 120) {
    scoreValueEl.textContent = Math.floor(state.score);
    speedValueEl.innerHTML = `${kmh} <small>km/h</small>`;
  }

  // Rendering Functions (HD Canvas Art)
  function render() {
    ctx.save();

    // Screen shake on crash
    if (state.shakeTime > 0) {
      const mag = state.shakeMagnitude * (state.shakeTime / 0.42);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    drawEnvironment();
    drawRoad();
    drawScenery();

    // Draw enemy cars
    for (const enemy of state.enemies) {
      drawCar(
        enemy.x,
        enemy.y,
        enemy.width,
        enemy.height,
        enemy.colors,
        0,
        true,
        enemy.type
      );
    }

    // Draw player racing car
    drawCar(
      state.player.x,
      state.player.y,
      state.player.width,
      state.player.height,
      { body: "#f97316", dark: "#9a3412", accent: "#fed7aa" },
      state.player.tilt,
      false,
      "player"
    );

    drawParticles();
    drawSpeedLines();

    ctx.restore();
  }

  function drawEnvironment() {
    // Lush night/dusk roadside grass gradient
    const grassGrad = ctx.createLinearGradient(0, 0, state.width, 0);
    grassGrad.addColorStop(0, "#0b2e1b");
    grassGrad.addColorStop(0.18, "#14532d");
    grassGrad.addColorStop(0.5, "#0f172a");
    grassGrad.addColorStop(0.82, "#14532d");
    grassGrad.addColorStop(1, "#0b2e1b");
    ctx.fillStyle = grassGrad;
    ctx.fillRect(0, 0, state.width, state.height);

    // Subtle animated grass mowing bands
    ctx.fillStyle = "rgba(34, 197, 94, 0.05)";
    const bandH = 40;
    for (let y = (state.roadOffset % 80) - 80; y < state.height; y += 80) {
      ctx.fillRect(0, y, state.roadX, bandH);
      ctx.fillRect(state.roadX + state.roadWidth, y, state.width - (state.roadX + state.roadWidth), bandH);
    }
  }

  function drawRoad() {
    const rx = state.roadX;
    const rw = state.roadWidth;

    // Outer curb / rumble strips (red & white racing curbs)
    const curbWidth = 9;
    const stripeLen = 40;
    for (let y = (state.roadOffset % (stripeLen * 2)) - stripeLen * 2; y < state.height; y += stripeLen) {
      const isRed = Math.floor((y - state.roadOffset) / stripeLen) % 2 === 0;
      ctx.fillStyle = isRed ? "#dc2626" : "#f8fafc";
      ctx.fillRect(rx - curbWidth, y, curbWidth, stripeLen + 1);
      ctx.fillRect(rx + rw, y, curbWidth, stripeLen + 1);
    }

    // Guardrail shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.fillRect(rx - curbWidth - 5, 0, 5, state.height);
    ctx.fillRect(rx + rw + curbWidth, 0, 5, state.height);

    // Asphalt surface with realistic depth gradient
    const asphaltGrad = ctx.createLinearGradient(rx, 0, rx + rw, 0);
    asphaltGrad.addColorStop(0, "#1e293b");
    asphaltGrad.addColorStop(0.15, "#283347");
    asphaltGrad.addColorStop(0.5, "#334155");
    asphaltGrad.addColorStop(0.85, "#283347");
    asphaltGrad.addColorStop(1, "#1e293b");
    ctx.fillStyle = asphaltGrad;
    ctx.fillRect(rx, 0, rw, state.height);

    // Subtle tire wear tracks in each of the 3 lanes
    ctx.fillStyle = "rgba(15, 23, 42, 0.24)";
    for (let lane = 0; lane < state.laneCount; lane++) {
      const lx = rx + lane * state.laneWidth;
      ctx.fillRect(lx + state.laneWidth * 0.24, 0, state.laneWidth * 0.14, state.height);
      ctx.fillRect(lx + state.laneWidth * 0.62, 0, state.laneWidth * 0.14, state.height);
    }

    // Solid glowing edge shoulder lines
    ctx.fillStyle = "rgba(250, 204, 21, 0.85)";
    ctx.fillRect(rx + 4, 0, 3, state.height);
    ctx.fillRect(rx + rw - 7, 0, 3, state.height);

    // Dashed lane dividers for 3 lanes
    ctx.fillStyle = "rgba(248, 250, 252, 0.85)";
    const dashLen = 42;
    const gap = 38;
    const step = dashLen + gap;
    for (let lane = 1; lane < state.laneCount; lane++) {
      const lineX = rx + lane * state.laneWidth - 2;
      for (let y = (state.roadOffset % step) - step; y < state.height; y += step) {
        roundRect(ctx, lineX, y, 4, dashLen, 2);
        ctx.fill();
      }
    }
  }

  function drawScenery() {
    for (const item of state.scenery) {
      if (item.kind === "tree") {
        // Tree shadow
        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.beginPath();
        ctx.ellipse(item.x + 5, item.y + 7, item.radius * 0.95, item.radius * 0.75, 0, 0, Math.PI * 2);
        ctx.fill();

        // Outer foliage
        ctx.fillStyle = item.shade;
        ctx.beginPath();
        ctx.arc(item.x, item.y, item.radius, 0, Math.PI * 2);
        ctx.fill();

        // Highlight foliage layer
        ctx.fillStyle = "#22c55e";
        ctx.beginPath();
        ctx.arc(item.x - item.radius * 0.22, item.y - item.radius * 0.22, item.radius * 0.62, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Highway lamp post & warm light pool
        const lightGrad = ctx.createRadialGradient(item.x, item.y, 2, item.x, item.y, 34);
        lightGrad.addColorStop(0, "rgba(253, 224, 71, 0.42)");
        lightGrad.addColorStop(1, "rgba(253, 224, 71, 0)");
        ctx.fillStyle = lightGrad;
        ctx.beginPath();
        ctx.arc(item.x, item.y, 34, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#94a3b8";
        ctx.beginPath();
        ctx.arc(item.x, item.y, 4.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#fef08a";
        ctx.beginPath();
        ctx.arc(item.x, item.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawCar(x, y, w, h, colors, tilt, isEnemy, type) {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(tilt);

    const hw = w / 2;
    const hh = h / 2;

    // Ground drop shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
    roundRect(ctx, -hw + 3, -hh + 6, w, h, w * 0.24);
    ctx.fill();

    // Headlight beams
    if (!isEnemy) {
      // Player headlights shining upward
      const beamGrad = ctx.createLinearGradient(0, -hh, 0, -hh - h * 1.45);
      beamGrad.addColorStop(0, "rgba(254, 249, 195, 0.36)");
      beamGrad.addColorStop(1, "rgba(254, 249, 195, 0)");
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(-hw * 0.72, -hh + 4);
      ctx.lineTo(-hw * 1.45, -hh - h * 1.4);
      ctx.lineTo(hw * 1.45, -hh - h * 1.4);
      ctx.lineTo(hw * 0.72, -hh + 4);
      ctx.closePath();
      ctx.fill();
    } else {
      // Enemy headlights shining downward toward player
      const beamGrad = ctx.createLinearGradient(0, hh, 0, hh + h * 0.85);
      beamGrad.addColorStop(0, "rgba(254, 240, 138, 0.24)");
      beamGrad.addColorStop(1, "rgba(254, 240, 138, 0)");
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(-hw * 0.65, hh - 3);
      ctx.lineTo(-hw * 1.15, hh + h * 0.85);
      ctx.lineTo(hw * 1.15, hh + h * 0.85);
      ctx.lineTo(hw * 0.65, hh - 3);
      ctx.closePath();
      ctx.fill();
    }

    // Wheels
    ctx.fillStyle = "#090d16";
    const wheelW = w * 0.14;
    const wheelH = h * 0.21;
    roundRect(ctx, -hw - wheelW * 0.35, -hh + h * 0.14, wheelW, wheelH, 3);
    ctx.fill();
    roundRect(ctx, hw - wheelW * 0.65, -hh + h * 0.14, wheelW, wheelH, 3);
    ctx.fill();
    roundRect(ctx, -hw - wheelW * 0.35, hh - h * 0.34, wheelW, wheelH, 3);
    ctx.fill();
    roundRect(ctx, hw - wheelW * 0.65, hh - h * 0.34, wheelW, wheelH, 3);
    ctx.fill();

    // Car body shell with metallic gradient
    const bodyGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    bodyGrad.addColorStop(0, colors.accent);
    bodyGrad.addColorStop(0.28, colors.body);
    bodyGrad.addColorStop(1, colors.dark);
    ctx.fillStyle = bodyGrad;
    roundRect(ctx, -hw, -hh, w, h, w * 0.24);
    ctx.fill();

    // Crisp body outline
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Racing stripes on player or sport car
    if (type === "player" || type === "sport") {
      ctx.fillStyle = type === "player" ? "rgba(255, 255, 255, 0.9)" : "rgba(15, 23, 42, 0.55)";
      const stripeW = w * 0.08;
      ctx.fillRect(-stripeW * 1.4, -hh + 3, stripeW, h - 6);
      ctx.fillRect(stripeW * 0.4, -hh + 3, stripeW, h - 6);
    }

    // Cabin / Windshield + Roof
    const cabinW = w * 0.72;
    const cabinH = type === "suv" ? h * 0.56 : h * 0.44;
    const cabinY = isEnemy ? -hh + h * 0.18 : -hh + h * 0.28;

    ctx.fillStyle = "#0f172a";
    roundRect(ctx, -cabinW / 2, cabinY, cabinW, cabinH, w * 0.14);
    ctx.fill();

    // Windshield reflection
    const glassGrad = ctx.createLinearGradient(-cabinW / 2, cabinY, cabinW / 2, cabinY + cabinH);
    glassGrad.addColorStop(0, "rgba(125, 211, 252, 0.55)");
    glassGrad.addColorStop(0.5, "rgba(30, 41, 59, 0.85)");
    glassGrad.addColorStop(1, "rgba(56, 189, 248, 0.35)");
    ctx.fillStyle = glassGrad;
    roundRect(ctx, -cabinW / 2 + 2, cabinY + 2, cabinW - 4, cabinH - 4, w * 0.11);
    ctx.fill();

    // Roof panel
    ctx.fillStyle = colors.body;
    const roofH = cabinH * 0.48;
    const roofY = cabinY + (isEnemy ? cabinH * 0.15 : cabinH * 0.35);
    roundRect(ctx, -cabinW * 0.42, roofY, cabinW * 0.84, roofH, w * 0.08);
    ctx.fill();

    // Rear spoiler for player car
    if (!isEnemy) {
      ctx.fillStyle = "#1e293b";
      roundRect(ctx, -hw * 0.92, hh - h * 0.12, w * 0.92, h * 0.07, 3);
      ctx.fill();
    }

    // Headlights & Taillights
    const lightW = w * 0.2;
    const lightH = h * 0.045;
    if (!isEnemy) {
      // Front headlights (top)
      ctx.fillStyle = "#fef9c3";
      roundRect(ctx, -hw * 0.75, -hh + 2, lightW, lightH, 2);
      ctx.fill();
      roundRect(ctx, hw * 0.75 - lightW, -hh + 2, lightW, lightH, 2);
      ctx.fill();

      // Glowing red taillights (bottom)
      ctx.fillStyle = "#ef4444";
      ctx.shadowColor = "#ef4444";
      ctx.shadowBlur = 10;
      roundRect(ctx, -hw * 0.76, hh - lightH - 2, lightW, lightH, 2);
      ctx.fill();
      roundRect(ctx, hw * 0.76 - lightW, hh - lightH - 2, lightW, lightH, 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    } else {
      // Enemy oncoming headlights (bottom)
      ctx.fillStyle = "#fef08a";
      ctx.shadowColor = "#fde047";
      ctx.shadowBlur = 8;
      roundRect(ctx, -hw * 0.74, hh - lightH - 2, lightW, lightH, 2);
      ctx.fill();
      roundRect(ctx, hw * 0.74 - lightW, hh - lightH - 2, lightW, lightH, 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Enemy taillights (top)
      ctx.fillStyle = "#dc2626";
      roundRect(ctx, -hw * 0.74, -hh + 2, lightW, lightH, 2);
      ctx.fill();
      roundRect(ctx, hw * 0.74 - lightW, -hh + 2, lightW, lightH, 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawParticles() {
    for (const p of state.particles) {
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawSpeedLines() {
    if (state.mode !== "playing") return;
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1.5;
    for (const line of state.speedLines) {
      if (line.alpha <= 0.01) continue;
      ctx.globalAlpha = line.alpha;
      ctx.beginPath();
      ctx.moveTo(line.x, line.y);
      ctx.lineTo(line.x, line.y + line.len);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function roundRect(context, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    context.beginPath();
    context.moveTo(x + r, y);
    context.arcTo(x + width, y, x + width, y + height, r);
    context.arcTo(x + width, y + height, x, y + height, r);
    context.arcTo(x, y + height, x, y, r);
    context.arcTo(x, y, x + width, y, r);
    context.closePath();
  }

  // Main Animation Loop
  let lastTime = performance.now();
  function gameLoop(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    update(dt);
    render();

    requestAnimationFrame(gameLoop);
  }

  // Keyboard Controls
  window.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
      state.input.left = true;
    }
    if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
      state.input.right = true;
    }
    if ((e.key === "Enter" || e.key === " ") && state.mode !== "playing") {
      e.preventDefault();
      startGame();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
      state.input.left = false;
    }
    if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
      state.input.right = false;
    }
  });

  // Touch & Pointer Button Controls
  function bindTouchButton(btn, direction) {
    const activate = (e) => {
      e.preventDefault();
      state.input[direction] = true;
      btn.classList.add("pressed");
    };
    const deactivate = (e) => {
      e.preventDefault();
      state.input[direction] = false;
      btn.classList.remove("pressed");
    };

    btn.addEventListener("pointerdown", activate);
    btn.addEventListener("pointerup", deactivate);
    btn.addEventListener("pointerleave", deactivate);
    btn.addEventListener("pointercancel", deactivate);
  }

  bindTouchButton(leftTouchBtn, "left");
  bindTouchButton(rightTouchBtn, "right");

  // Direct Canvas Touch / Swipe / Tap Left-or-Right Support
  let activePointerId = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (state.mode !== "playing") return;
    activePointerId = e.pointerId;
    const rect = canvas.getBoundingClientRect();
    const tapX = e.clientX - rect.left;
    state.input.left = tapX < rect.width / 2;
    state.input.right = tapX >= rect.width / 2;
  });

  canvas.addEventListener("pointermove", (e) => {
    if (state.mode !== "playing" || e.pointerId !== activePointerId) return;
    const rect = canvas.getBoundingClientRect();
    const tapX = e.clientX - rect.left;
    state.input.left = tapX < rect.width / 2;
    state.input.right = tapX >= rect.width / 2;
  });

  const clearCanvasPointer = (e) => {
    if (e.pointerId === activePointerId) {
      activePointerId = null;
      state.input.left = false;
      state.input.right = false;
    }
  };
  canvas.addEventListener("pointerup", clearCanvasPointer);
  canvas.addEventListener("pointercancel", clearCanvasPointer);

  // UI Buttons
  startBtn.addEventListener("click", startGame);
  restartBtn.addEventListener("click", startGame);

  soundToggleBtn.addEventListener("click", () => {
    sfx.enabled = !sfx.enabled;
    soundToggleBtn.textContent = sfx.enabled ? "🔊" : "🔇";
    if (sfx.enabled) sfx.init();
  });

  window.addEventListener("resize", resizeCanvas);

  // Initialize
  resizeCanvas();
  requestAnimationFrame(gameLoop);
})();