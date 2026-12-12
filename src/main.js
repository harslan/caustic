// CAUSTIC — Main Application Controller & Studio HUD Wiring
import * as THREE from 'three';
import { CausticSolver, NOMINAL_FOCAL_HEIGHT } from './solver.js';
import { CausticRenderer, MATERIALS } from './caustics.js';
import { OpticalStudioScene } from './scene.js';
import { AutoDemoDirector } from './demo.js';

const viewport = document.getElementById('viewport');

// WebGL2 Renderer
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  alpha: false,
});
viewport.appendChild(renderer.domElement);

// Core Optical Subsystems
const solver = new CausticSolver();
const causticRenderer = new CausticRenderer(renderer);
const studio = new OpticalStudioScene(viewport, causticRenderer);

// Interactive Optical State
const state = {
  preset: 'TEXT',
  word: 'LIGHT',
  materialId: 'GLASS',
  lightAngleDeg: 0.0,
  focalHeight: NOMINAL_FOCAL_HEIGHT,
  dispersion: 1.0,
  reliefDepth: 1.0,
  showRays: false,
};

function getOpticalParams() {
  const mat = MATERIALS[state.materialId] || MATERIALS.GLASS;
  return {
    ior: mat.ior,
    dispersionDelta: mat.baseDispersion * state.dispersion,
    focalHeight: state.focalHeight,
    reliefDepth: state.reliefDepth,
    lightAngleRad: (state.lightAngleDeg * Math.PI) / 180.0,
    showRays: state.showRays,
  };
}

// DOM References
const presetBtns = document.querySelectorAll('#preset-buttons .pill-btn');
const materialBtns = document.querySelectorAll('#material-buttons .mat-btn');
const textInputWrap = document.getElementById('text-input-wrap');
const targetWordInput = document.getElementById('target-word');
const drawWrap = document.getElementById('draw-wrap');
const drawCanvas = document.getElementById('draw-canvas');
const btnDrawClear = document.getElementById('btn-draw-clear');

const sliderAngle = document.getElementById('slider-angle');
const sliderHeight = document.getElementById('slider-height');
const sliderDispersion = document.getElementById('slider-dispersion');
const sliderRelief = document.getElementById('slider-relief');

const valAngle = document.getElementById('val-angle');
const valHeight = document.getElementById('val-height');
const valDispersion = document.getElementById('val-dispersion');
const valRelief = document.getElementById('val-relief');

const btnRays = document.getElementById('btn-rays');
const btnDemo = document.getElementById('btn-demo');
const btnDemoText = document.getElementById('btn-demo-text');
const demoStatus = document.getElementById('demo-status');
const demoPhaseLabel = document.getElementById('demo-phase-label');
const demoClock = document.getElementById('demo-clock');
const demoBarFill = document.getElementById('demo-bar-fill');

const statFps = document.getElementById('stat-fps');
const statSolve = document.getElementById('stat-solve');

// Freehand Draw Mini-Canvas inside HUD
const drawCtx = drawCanvas.getContext('2d');
let isDrawing = false;
let lastDrawX = 0;
let lastDrawY = 0;
let hasDrawn = false;
let drawSolveTimer = null;

function initDrawCanvas(withStarter = true) {
  drawCtx.fillStyle = '#000000';
  drawCtx.fillRect(0, 0, drawCanvas.width, drawCanvas.height);
  if (withStarter) {
    // Elegant luminous starter infinity curve so DRAW mode works immediately
    drawCtx.strokeStyle = '#ffffff';
    drawCtx.lineWidth = 8.5;
    drawCtx.lineCap = 'round';
    drawCtx.lineJoin = 'round';
    drawCtx.beginPath();
    for (let i = 0; i <= 120; i++) {
      const a = (i / 120) * Math.PI * 2;
      const denom = 1 + Math.sin(a) * Math.sin(a);
      const x = 64 + (44 * Math.cos(a)) / denom;
      const y = 64 + (44 * Math.sin(a) * Math.cos(a)) / denom;
      if (i === 0) drawCtx.moveTo(x, y);
      else drawCtx.lineTo(x, y);
    }
    drawCtx.stroke();
    hasDrawn = true;
  }
}

function getCanvasCoords(e) {
  const rect = drawCanvas.getBoundingClientRect();
  return [
    ((e.clientX - rect.left) / rect.width) * drawCanvas.width,
    ((e.clientY - rect.top) / rect.height) * drawCanvas.height,
  ];
}

function scheduleDrawSolve() {
  if (drawSolveTimer) clearTimeout(drawSolveTimer);
  drawSolveTimer = setTimeout(() => {
    solver.setCanvasTarget(drawCanvas);
    updateSolveTelemetry();
  }, 55);
}

drawCanvas.addEventListener('pointerdown', (e) => {
  demo.stop();
  drawCanvas.setPointerCapture(e.pointerId);
  isDrawing = true;
  const [x, y] = getCanvasCoords(e);
  lastDrawX = x;
  lastDrawY = y;
  drawCtx.fillStyle = '#ffffff';
  drawCtx.beginPath();
  drawCtx.arc(x, y, 4.5, 0, Math.PI * 2);
  drawCtx.fill();
  hasDrawn = true;
  scheduleDrawSolve();
});

drawCanvas.addEventListener('pointermove', (e) => {
  if (!isDrawing) return;
  const [x, y] = getCanvasCoords(e);
  drawCtx.strokeStyle = '#ffffff';
  drawCtx.lineWidth = 9;
  drawCtx.lineCap = 'round';
  drawCtx.lineJoin = 'round';
  drawCtx.beginPath();
  drawCtx.moveTo(lastDrawX, lastDrawY);
  drawCtx.lineTo(x, y);
  drawCtx.stroke();
  lastDrawX = x;
  lastDrawY = y;
  scheduleDrawSolve();
});

const endDraw = () => {
  if (!isDrawing) return;
  isDrawing = false;
  if (drawSolveTimer) clearTimeout(drawSolveTimer);
  solver.setCanvasTarget(drawCanvas);
  updateSolveTelemetry();
};
drawCanvas.addEventListener('pointerup', endDraw);
drawCanvas.addEventListener('pointercancel', endDraw);

btnDrawClear.addEventListener('click', () => {
  demo.stop();
  initDrawCanvas(false);
  hasDrawn = false;
  solver.setCanvasTarget(drawCanvas);
  updateSolveTelemetry();
});

initDrawCanvas(true);

function updateSolveTelemetry() {
  statSolve.textContent = `180 SOR · ${solver.lastSolveMs.toFixed(0)}MS`;
}

function syncUI() {
  presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.preset === state.preset));
  materialBtns.forEach((b) => b.classList.toggle('active', b.dataset.mat === state.materialId));

  textInputWrap.classList.toggle('hidden', state.preset !== 'TEXT');
  drawWrap.classList.toggle('hidden', state.preset !== 'DRAW');

  sliderAngle.value = state.lightAngleDeg.toFixed(1);
  valAngle.textContent = `${state.lightAngleDeg.toFixed(1)}°`;

  sliderHeight.value = state.focalHeight.toFixed(2);
  valHeight.textContent = state.focalHeight.toFixed(2);

  sliderDispersion.value = state.dispersion.toFixed(2);
  valDispersion.textContent = state.dispersion.toFixed(2);

  sliderRelief.value = state.reliefDepth.toFixed(2);
  valRelief.textContent = state.reliefDepth.toFixed(2);

  btnRays.classList.toggle('active', state.showRays);
}

function setPreset(preset, snap = false) {
  state.preset = preset;
  if (preset === 'TEXT') {
    solver.setTextTarget(state.word);
  } else if (preset === 'EYE') {
    solver.setEyeTarget();
  } else if (preset === 'ECLIPSE') {
    solver.setEclipseTarget();
  } else if (preset === 'SPIRAL') {
    solver.setSpiralTarget();
  } else if (preset === 'DRAW') {
    if (!hasDrawn) initDrawCanvas(true);
    solver.setCanvasTarget(drawCanvas);
  }
  if (snap) {
    solver.snapToTarget();
    causticRenderer.updateHeightfield(solver.currentHeight);
  }
  updateSolveTelemetry();
  syncUI();
}

function setMaterial(matId) {
  if (!MATERIALS[matId]) return;
  state.materialId = matId;
  studio.applyMaterialPreset(MATERIALS[matId]);
  syncUI();
}

function setRayBundle(enabled) {
  state.showRays = Boolean(enabled);
  syncUI();
}

// Auto Demo Director (16s choreography)
const demo = new AutoDemoDirector({
  onStart() {
    btnDemo.classList.add('active');
    btnDemoText.textContent = 'STOP DEMO';
    demoStatus.classList.remove('hidden');
  },
  onStop() {
    btnDemo.classList.remove('active');
    btnDemoText.textContent = 'AUTO DEMO';
    demoStatus.classList.add('hidden');
  },
  setPreset(preset, snap = false) {
    setPreset(preset, snap);
  },
  setPresetText(word) {
    state.preset = 'TEXT';
    state.word = word;
    targetWordInput.value = word;
    solver.setTextTarget(word);
    updateSolveTelemetry();
    syncUI();
  },
  setMaterial(matId) {
    setMaterial(matId);
  },
  setRayBundle(enabled) {
    setRayBundle(enabled);
  },
  setParams(p) {
    if (p.lightAngleDeg !== undefined) state.lightAngleDeg = p.lightAngleDeg;
    if (p.focalHeight !== undefined) state.focalHeight = p.focalHeight;
    if (p.dispersion !== undefined) state.dispersion = p.dispersion;
    if (p.reliefDepth !== undefined) state.reliefDepth = p.reliefDepth;
    syncUI();
  },
  setCamera(x, y, z, tx, ty, tz) {
    studio.camera.position.set(x, y, z);
    studio.controls.target.set(tx, ty, tz);
  },
  onProgress(t, total, label) {
    demoPhaseLabel.textContent = label;
    demoClock.textContent = `${t.toFixed(1)}s / ${total.toFixed(1)}s`;
    demoBarFill.style.width = `${Math.min(100, (t / total) * 100)}%`;
  },
});

// HUD Event Wiring
presetBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    demo.stop();
    setPreset(btn.dataset.preset);
  });
});

materialBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    demo.stop();
    setMaterial(btn.dataset.mat);
  });
});

let textDebounce = null;
targetWordInput.addEventListener('input', (e) => {
  demo.stop();
  state.word = e.target.value;
  if (state.preset !== 'TEXT') state.preset = 'TEXT';
  if (textDebounce) clearTimeout(textDebounce);
  textDebounce = setTimeout(() => {
    solver.setTextTarget(state.word);
    updateSolveTelemetry();
  }, 60);
});

sliderAngle.addEventListener('input', (e) => {
  demo.stop();
  state.lightAngleDeg = parseFloat(e.target.value);
  syncUI();
});

sliderHeight.addEventListener('input', (e) => {
  demo.stop();
  state.focalHeight = parseFloat(e.target.value);
  syncUI();
});

sliderDispersion.addEventListener('input', (e) => {
  demo.stop();
  state.dispersion = parseFloat(e.target.value);
  syncUI();
});

sliderRelief.addEventListener('input', (e) => {
  demo.stop();
  state.reliefDepth = parseFloat(e.target.value);
  syncUI();
});

btnRays.addEventListener('click', () => {
  demo.stop();
  setRayBundle(!state.showRays);
});

btnDemo.addEventListener('click', () => {
  demo.toggle();
});

// Stop Auto Demo cleanly if user manually grabs the 3D viewport to orbit
studio.controls.addEventListener('start', () => {
  if (demo.active) demo.stop();
});

// Press H to toggle HUD visibility for clean screen recording
window.addEventListener('keydown', (e) => {
  if (
    document.activeElement &&
    (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')
  ) {
    return;
  }
  if (e.key === 'h' || e.key === 'H') {
    document.body.classList.toggle('hud-hidden');
  }
});

// Responsive resize
window.addEventListener('resize', () => {
  studio.resize(viewport.clientWidth, viewport.clientHeight);
});

// Initialize default target "LIGHT" immediately on frame 0
solver.setTextTarget(state.word);
solver.snapToTarget();
causticRenderer.updateHeightfield(solver.currentHeight);
studio.applyMaterialPreset(MATERIALS[state.materialId]);
updateSolveTelemetry();
syncUI();

// Deterministic frame-step mode when ?record=1 is used for lossless 60fps capture
const isRecordMode = new URLSearchParams(window.location.search).has('record');
if (isRecordMode) {
  demoBarFill.style.transition = 'none';
}

// 60fps Main Animation Loop
let lastTime = performance.now();
let elapsed = 0;
let fpsFrames = 0;
let fpsAccum = 0;
let currentFps = 60;

function renderStep(dt) {
  elapsed += dt;

  // Advance Auto Demo if active
  if (demo.active && dt > 0) {
    demo.update(dt);
  }

  // Step liquid-mercury heightfield interpolation & upload texture when morphing
  const changed = solver.stepInterpolation(dt);
  if (changed) {
    causticRenderer.updateHeightfield(solver.currentHeight);
  }

  const params = getOpticalParams();

  // Pass 1: WebGL2 Additive Photon-Splatting -> HDR FBO
  causticRenderer.render(params);

  // Pass 2: 3D Optical Studio Scene + Crystal Slab + Bloom Post-Processing
  studio.update(params, solver.currentHeight, elapsed);
  studio.render();
}

// Expose clean debug & deterministic capture hook
window.__CAUSTIC__ = {
  state,
  setPreset,
  setMaterial,
  setRayBundle,
  demo,
  getFps: () => currentFps,
  renderFrame: (dt) => {
    statFps.textContent = '60 FPS';
    renderStep(dt);
  },
};

function animate(now) {
  requestAnimationFrame(animate);

  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  // FPS telemetry
  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.4) {
    currentFps = Math.round(fpsFrames / fpsAccum);
    statFps.textContent = `${currentFps} FPS`;
    fpsFrames = 0;
    fpsAccum = 0;
  }

  renderStep(dt);
}

if (!isRecordMode) {
  requestAnimationFrame(animate);
} else {
  statFps.textContent = '60 FPS';
  renderStep(0);
}
