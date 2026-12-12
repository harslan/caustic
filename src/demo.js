// CAUSTIC — 15-Second Choreographed Launch Video Auto Demo (Cubic-Bezier Easing)

export const DEMO_DURATION = 15.0;

/**
 * Exact cubic-bezier(x1, y1, x2, y2) timing function (CSS/cinema-grade easing)
 */
function cubicBezier(x1, y1, x2, y2, x) {
  const clamped = Math.max(0, Math.min(1, x));
  if (clamped === 0 || clamped === 1) return clamped;

  const sampleX = (t) => ((3 * x1 - 3 * x2 + 1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
  const sampleY = (t) => ((3 * y1 - 3 * y2 + 1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;
  const sampleDX = (t) => (3 * (3 * x1 - 3 * x2 + 1) * t + 2 * (3 * x2 - 6 * x1)) * t + 3 * x1;

  // Newton-Raphson with binary-search fallback
  let t = clamped;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(t) - clamped;
    if (Math.abs(err) < 1e-5) break;
    const d = sampleDX(t);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
  }
  if (t < 0 || t > 1 || Math.abs(sampleX(t) - clamped) > 1e-4) {
    let lo = 0;
    let hi = 1;
    t = clamped;
    for (let i = 0; i < 12; i++) {
      const mid = 0.5 * (lo + hi);
      if (sampleX(mid) < clamped) lo = mid;
      else hi = mid;
      t = mid;
    }
  }
  return sampleY(t);
}

const easeInOutCubic = (x) => cubicBezier(0.65, 0.0, 0.35, 1.0, x);
const easeOutQuintic = (x) => cubicBezier(0.22, 1.0, 0.36, 1.0, x);
const easeInOutSine = (x) => cubicBezier(0.37, 0.0, 0.63, 1.0, x);
const easeSnapFocus = (x) => cubicBezier(0.58, 0.0, 0.18, 1.0, x);

function norm(a, b, x) {
  return Math.max(0, Math.min(1, (x - a) / (b - a)));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export class AutoDemoDirector {
  constructor(callbacks) {
    this.cb = callbacks;
    this.active = false;
    this.time = 0.0;
    this._stageFlags = {
      initEye: false,
      diamondRays: false,
      pureCode: false,
    };
  }

  start() {
    this.active = true;
    this.time = 0.0;
    this._resetFlags();
    this.cb.onStart();
    // Apply t=0 immediately so frame 0 opens cleanly on off-axis EYE
    this.update(0.0);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.cb.onStop();
  }

  toggle() {
    if (this.active) this.stop();
    else this.start();
  }

  _resetFlags() {
    this._stageFlags.initEye = false;
    this._stageFlags.diamondRays = false;
    this._stageFlags.pureCode = false;
  }

  update(dt) {
    if (!this.active) return;

    this.time += dt;
    if (this.time >= DEMO_DURATION) {
      this.time = this.time % DEMO_DURATION;
      this._resetFlags();
    }

    const t = this.time;
    let phaseLabel = '';

    // 0.0-3.0s: Start on EYE with Light Angle at 26° (chaotic shimmering liquid caustics)
    // and camera slightly closer/lower with subtle cinematic drift
    if (t < 3.0) {
      phaseLabel = '01 · OFF-AXIS LIQUID CAUSTICS';
      if (!this._stageFlags.initEye) {
        this._stageFlags.initEye = true;
        this.cb.setPreset('EYE', true); // snap cleanly for immediate opening shot
        this.cb.setMaterial('GLASS');
        this.cb.setRayBundle(false);
      }
      const p = norm(0.0, 3.0, t);
      const e = easeInOutSine(p);
      // Keep light right around 26° with subtle shimmer drift
      const angleDeg = lerp(26.0, 24.8, e);
      this.cb.setParams({
        lightAngleDeg: angleDeg,
        focalHeight: 2.6,
        dispersion: 0.9,
        reliefDepth: 1.0,
      });

      const azimuth = lerp(-0.28, -0.10, e);
      const radius = lerp(7.45, 7.25, e);
      const camY = lerp(4.15, 4.45, e);
      this.cb.setCamera(
        Math.sin(azimuth) * radius,
        camY,
        Math.cos(azimuth) * radius,
        0,
        1.22,
        0.08
      );
    }
    // 3.0-6.0s: Smoothly sweep Light Angle 26° -> 0° so chaotic light snaps into razor-sharp glowing EYE
    else if (t < 6.0) {
      phaseLabel = '02 · OPTICAL FOCUS LOCK → EYE';
      const sweepE = easeSnapFocus(norm(3.0, 5.05, t));
      const holdE = easeInOutCubic(norm(3.0, 6.0, t));
      const angleDeg = lerp(24.8, 0.0, sweepE);

      this.cb.setParams({
        lightAngleDeg: angleDeg,
        focalHeight: 2.6,
        dispersion: lerp(0.9, 1.0, holdE),
        reliefDepth: 1.0,
      });

      const azimuth = lerp(-0.10, 0.0, holdE);
      const radius = lerp(7.25, 7.55, holdE);
      const camY = lerp(4.45, 5.05, holdE);
      this.cb.setCamera(
        Math.sin(azimuth) * radius,
        camY,
        Math.cos(azimuth) * radius,
        0,
        lerp(1.22, 1.32, holdE),
        0.08
      );
    }
    // 6.0-9.5s: Switch to DIAMOND (2.42), ramp Dispersion up for vivid RGB fringes,
    // toggle RAY BUNDLE ON while camera orbits ~25° to show 3D bending light beams
    else if (t < 9.5) {
      phaseLabel = '03 · DIAMOND (2.42) + 3D RAY BUNDLE';
      if (!this._stageFlags.diamondRays) {
        this._stageFlags.diamondRays = true;
        this.cb.setMaterial('DIAMOND');
        this.cb.setRayBundle(true);
      }
      const p = norm(6.0, 9.5, t);
      const orbitE = easeInOutCubic(p);
      const dispE = easeOutQuintic(norm(6.0, 7.8, t));

      this.cb.setParams({
        lightAngleDeg: 0.0,
        focalHeight: 2.6,
        dispersion: lerp(1.05, 2.15, dispE),
        reliefDepth: 1.0,
      });

      // ~25° smooth cinematic orbit (0 -> 0.44 rad ≈ 25.2°)
      const azimuth = lerp(0.0, 0.44, orbitE);
      const radius = lerp(7.55, 7.35, orbitE);
      const camY = lerp(5.05, 4.65, orbitE);
      this.cb.setCamera(
        Math.sin(azimuth) * radius,
        camY,
        Math.cos(azimuth) * radius,
        0,
        lerp(1.32, 1.38, orbitE),
        0.06
      );
    }
    // 9.5-12.5s: Turn RAY BUNDLE OFF and morph the glass live into TEXT ("PURE CODE")
    else if (t < 12.5) {
      phaseLabel = '04 · LIQUID MORPH → PURE CODE';
      if (!this._stageFlags.pureCode) {
        this._stageFlags.pureCode = true;
        this.cb.setRayBundle(false);
        this.cb.setPresetText('PURE CODE');
      }
      const p = norm(9.5, 12.5, t);
      const e = easeInOutCubic(p);

      this.cb.setParams({
        lightAngleDeg: 0.0,
        focalHeight: 2.6,
        dispersion: lerp(2.15, 1.45, e),
        reliefDepth: 1.0,
      });

      const azimuth = lerp(0.44, 0.04, e);
      const radius = lerp(7.35, 7.85, e);
      const camY = lerp(4.65, 5.2, e);
      this.cb.setCamera(
        Math.sin(azimuth) * radius,
        camY,
        Math.cos(azimuth) * radius,
        0,
        lerp(1.38, 1.32, e),
        0.08
      );
    }
    // 12.5-15.0s: Smoothly raise Focal Height off-focus so "PURE CODE" dissolves back into liquid light
    else {
      phaseLabel = '05 · DEFOCUS → LIQUID LIGHT';
      const p = norm(12.5, 15.0, t);
      const e = easeInOutCubic(p);

      this.cb.setParams({
        lightAngleDeg: lerp(0.0, -9.5, easeInOutSine(p)),
        focalHeight: lerp(2.6, 4.12, e),
        dispersion: lerp(1.45, 2.05, e),
        reliefDepth: lerp(1.0, 1.34, e),
      });

      const azimuth = lerp(0.04, -0.24, e);
      const radius = lerp(7.85, 8.2, e);
      const camY = lerp(5.2, 4.6, e);
      this.cb.setCamera(
        Math.sin(azimuth) * radius,
        camY,
        Math.cos(azimuth) * radius,
        0,
        lerp(1.32, 1.52, e),
        0.05
      );
    }

    this.cb.onProgress(t, DEMO_DURATION, phaseLabel);
  }
}
