// CAUSTIC — 128x128 Target Rasterizer & Fast Fold-Free SOR Poisson Optimal-Transport Solver

export const GRID_SIZE = 128;
export const SLAB_SIZE = 4.0;
export const NOMINAL_FOCAL_HEIGHT = 2.6;
export const SLAB_THICKNESS = 0.30;
export const NOMINAL_IOR = 1.52;

const N = GRID_SIZE;
const TOTAL = N * N;
const DX = SLAB_SIZE / (N - 1);
const K0 = NOMINAL_FOCAL_HEIGHT * (NOMINAL_IOR - 1.0) + SLAB_THICKNESS * (1.0 - 1.0 / NOMINAL_IOR);

/**
 * Smooth organic carrier ripple field shared between top & bottom crystal surfaces.
 * Phase-locked at 0 deg (cancels cleanly for razor-sharp caustics); internal slab parallax
 * decouples the waves off-axis, organically dissolving the image into liquid-glass caustics.
 */
export function sampleCarrierHeight(x, z) {
  return (
    0.024 * Math.sin(x * 2.8 + z * 1.5 + 0.5) +
    0.020 * Math.cos(x * 2.0 - z * 3.2 - 0.8) +
    0.015 * Math.sin(x * 4.4 - z * 2.3 + 1.9) +
    0.012 * Math.cos(x * 3.4 + z * 4.7 - 1.2)
  );
}

export function sampleCarrierGrad(x, z, out) {
  const c1 = Math.cos(x * 2.8 + z * 1.5 + 0.5);
  const s2 = Math.sin(x * 2.0 - z * 3.2 - 0.8);
  const c3 = Math.cos(x * 4.4 - z * 2.3 + 1.9);
  const s4 = Math.sin(x * 3.4 + z * 4.7 - 1.2);
  out[0] = 0.024 * 2.8 * c1 - 0.020 * 2.0 * s2 + 0.015 * 4.4 * c3 - 0.012 * 3.4 * s4;
  out[1] = 0.024 * 1.5 * c1 + 0.020 * 3.2 * s2 - 0.015 * 2.3 * c3 - 0.012 * 4.7 * s4;
}

/**
 * Exact 2-interface 3D Snell refraction for a ray entering sculpted top surface (hx, hz)
 * and exiting bottom surface (bx, bz) at y = focalHeight down to receiver plane y = 0.
 */
export function traceSnellDisplacementOut(
  hx,
  hz,
  bx,
  bz,
  ix,
  iy,
  iz,
  ior,
  focalHeight,
  thickness,
  out
) {
  const invLen1 = 1.0 / Math.sqrt(hx * hx + 1.0 + hz * hz);
  const n1x = -hx * invLen1;
  const n1y = invLen1;
  const n1z = -hz * invLen1;

  const eta1 = 1.0 / ior;
  const dot1 = -(ix * n1x + iy * n1y + iz * n1z);
  if (dot1 <= 0.001) return false;
  const k1 = 1.0 - eta1 * eta1 * (1.0 - dot1 * dot1);
  if (k1 <= 0.0) return false;
  const c1 = eta1 * dot1 - Math.sqrt(k1);
  const t1x = eta1 * ix + c1 * n1x;
  const t1y = eta1 * iy + c1 * n1y;
  const t1z = eta1 * iz + c1 * n1z;
  if (t1y >= -0.02) return false;

  const slabScale = thickness / (-t1y);
  const dx1 = t1x * slabScale;
  const dz1 = t1z * slabScale;

  const invLen2 = 1.0 / Math.sqrt(bx * bx + 1.0 + bz * bz);
  const n2x = -bx * invLen2;
  const n2y = invLen2;
  const n2z = -bz * invLen2;

  const eta2 = ior;
  const dot2 = -(t1x * n2x + t1y * n2y + t1z * n2z);
  if (dot2 <= 0.001) return false;
  const k2 = 1.0 - eta2 * eta2 * (1.0 - dot2 * dot2);
  if (k2 <= 0.0) return false;
  const c2 = eta2 * dot2 - Math.sqrt(k2);
  const t2x = eta2 * t1x + c2 * n2x;
  const t2y = eta2 * t1y + c2 * n2y;
  const t2z = eta2 * t1z + c2 * n2z;
  if (t2y >= -0.02) return false;

  const airScale = focalHeight / (-t2y);
  out[0] = dx1 + t2x * airScale;
  out[1] = dz1 + t2z * airScale;
  return true;
}

function boxBlurPass(src, dst, tmp, radius) {
  const inv = 1.0 / (2 * radius + 1);
  for (let j = 0; j < N; j++) {
    const row = j * N;
    for (let i = 0; i < N; i++) {
      let sum = 0.0;
      for (let k = -radius; k <= radius; k++) {
        const ci = i + k < 0 ? 0 : i + k >= N ? N - 1 : i + k;
        sum += src[row + ci];
      }
      tmp[row + i] = sum * inv;
    }
  }
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      let sum = 0.0;
      for (let k = -radius; k <= radius; k++) {
        const cj = j + k < 0 ? 0 : j + k >= N ? N - 1 : j + k;
        sum += tmp[cj * N + i];
      }
      dst[j * N + i] = sum * inv;
    }
  }
}

function smooth3x3(src, dst) {
  for (let j = 0; j < N; j++) {
    const jm = j > 0 ? j - 1 : 0;
    const jp = j < N - 1 ? j + 1 : N - 1;
    const r0 = jm * N;
    const r1 = j * N;
    const r2 = jp * N;
    for (let i = 0; i < N; i++) {
      const im = i > 0 ? i - 1 : 0;
      const ip = i < N - 1 ? i + 1 : N - 1;
      dst[r1 + i] =
        (src[r0 + im] + 2 * src[r0 + i] + src[r0 + ip] +
         2 * src[r1 + im] + 4 * src[r1 + i] + 2 * src[r1 + ip] +
         src[r2 + im] + 2 * src[r2 + i] + src[r2 + ip]) * 0.0625;
    }
  }
}

function sampleBilinear(arr, x, y) {
  const cx = x < 0 ? 0 : x > N - 1.001 ? N - 1.001 : x;
  const cy = y < 0 ? 0 : y > N - 1.001 ? N - 1.001 : y;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const fx = cx - x0;
  const fy = cy - y0;
  const idx = y0 * N + x0;
  const v00 = arr[idx];
  const v10 = arr[idx + 1];
  const v01 = arr[idx + N];
  const v11 = arr[idx + N + 1];
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}

export class CausticSolver {
  constructor() {
    this.size = N;
    this.targetDensity = new Float32Array(TOTAL);
    this.targetHeight = new Float32Array(TOTAL);
    this.currentHeight = new Float32Array(TOTAL);
    this.velocity = new Float32Array(TOTAL);

    this._workA = new Float32Array(TOTAL);
    this._workB = new Float32Array(TOTAL);
    this._blurTmp = new Float32Array(TOTAL);
    this._currDensity = new Float32Array(TOTAL);
    this._smoothDensity = new Float32Array(TOTAL);
    this._rhs = new Float32Array(TOTAL);
    this._delta = new Float32Array(TOTAL);
    this._landX = new Float32Array(TOTAL);
    this._landY = new Float32Array(TOTAL);
    this._dispOut = new Float64Array(2);

    this.morphProgress = 1.0;
    this.lastSolveMs = 0;

    if (typeof document !== 'undefined') {
      this._canvas = document.createElement('canvas');
      this._canvas.width = N;
      this._canvas.height = N;
      this._ctx = this._canvas.getContext('2d', { willReadFrequently: true });
    } else {
      this._canvas = null;
      this._ctx = null;
    }
  }

  /**
   * Rasterize live text reading horizontally left-to-right with crisp, wide, bold strokes.
   */
  setTextTarget(rawText) {
    if (!this._ctx) return;
    const ctx = this._ctx;
    const text = (rawText || 'LIGHT').trim().toUpperCase() || 'LIGHT';

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, N, N);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const words = text.split(/\s+/).filter(Boolean);
    let lines = [text];
    if (words.length === 2 && text.length > 6) {
      lines = [words[0], words[1]];
    } else if (words.length >= 3 && text.length > 8) {
      const mid = Math.ceil(words.length / 2);
      lines = [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
    }

    const spacedLines = lines.map((line) =>
      line.length <= 7 ? line.split('').join('\u200A') : line
    );

    const maxWidth = N * 0.82;
    const maxHeight = lines.length === 1 ? N * 0.44 : N * 0.34;
    let fontSize = Math.round(maxHeight);

    const fontStack = '"Inter", "SF Pro Display", "Helvetica Neue", Arial, sans-serif';
    while (fontSize > 10) {
      ctx.font = `900 ${fontSize}px ${fontStack}`;
      let widest = 0;
      for (const line of spacedLines) {
        const m = ctx.measureText(line);
        if (m.width > widest) widest = m.width;
      }
      if (widest <= maxWidth) break;
      fontSize -= 1;
    }

    ctx.font = `900 ${fontSize}px ${fontStack}`;

    // Single-line words get generous vertical stature (1.42x) so strokes read wide & crisp
    // on the angled perspective table without vertical pinching
    const scaleY = lines.length === 1 ? 1.42 : 1.14;
    ctx.translate(N * 0.5, N * 0.51);
    ctx.scale(1.0, scaleY);

    if (spacedLines.length === 1) {
      ctx.fillText(spacedLines[0], 0, 0);
    } else {
      const lineGap = fontSize * 1.18;
      const startY = -((spacedLines.length - 1) * lineGap) * 0.5;
      for (let l = 0; l < spacedLines.length; l++) {
        ctx.fillText(spacedLines[l], 0, startY + l * lineGap);
      }
    }
    ctx.restore();

    this._solveFromCanvas(this._canvas);
  }

  /**
   * EYE preset: high-contrast stylized almond eyelid silhouette, glowing radial iris,
   * pitch-dark pupil, and crisp corneal catchlight.
   */
  setEyeTarget() {
    const raw = this._workA;
    const half = (N - 1) * 0.5;
    const wLid = 0.80;
    const hTop = 0.46;
    const hBot = 0.41;

    for (let j = 0; j < N; j++) {
      // Gentle vertical stature compensation so iris appears circular on angled table
      const y = ((j - half) / half) * 0.90;
      for (let i = 0; i < N; i++) {
        const x = (i - half) / half;
        let val = 0.0;

        // Almond upper & lower eyelid curves
        const ax = Math.abs(x);
        if (ax <= wLid + 0.08) {
          const t = Math.min(1.0, ax / wLid);
          const arch = Math.pow(Math.max(0.0, Math.cos(t * Math.PI * 0.5)), 1.25);
          const yTop = -hTop * arch;
          const yBot = hBot * arch;

          // Tapered corner factor so inner/outer eye corners come to sleek points
          const cornerMask = Math.max(0.0, Math.min(1.0, (wLid + 0.02 - ax) / 0.08));

          // Crisp luminous upper & lower eyelid silhouette lines
          const dTop = Math.abs(y - yTop);
          const dBot = Math.abs(y - yBot);
          const topLid = Math.exp(-(dTop * dTop) / (2.0 * 0.036 * 0.036)) * 1.25;
          const botLid = Math.exp(-(dBot * dBot) / (2.0 * 0.030 * 0.030)) * 1.05;
          val = Math.max(val, Math.max(topLid, botLid) * cornerMask);

          // Delicate upper eyelid crease echo
          const yCrease = -hTop * 1.28 * Math.pow(Math.max(0.0, Math.cos(Math.min(1.0, ax / (wLid * 0.88)) * Math.PI * 0.5)), 1.35);
          const dCrease = Math.abs(y - yCrease);
          const creaseMask = Math.max(0.0, Math.min(1.0, (wLid * 0.84 - ax) / 0.14));
          val = Math.max(val, Math.exp(-(dCrease * dCrease) / (2.0 * 0.022 * 0.022)) * 0.42 * creaseMask);

          // Stylized Iris + Pupil clipped cleanly inside the almond eyelid aperture
          const insideAperture =
            Math.max(0.0, Math.min(1.0, (y - yTop + 0.02) / 0.055)) *
            Math.max(0.0, Math.min(1.0, (yBot - y + 0.02) / 0.055));

          if (insideAperture > 0.001) {
            const r = Math.sqrt(x * x + y * y);
            const theta = Math.atan2(y, x);

            // Outer iris limbal ring (r = 0.345)
            const dOuter = r - 0.345;
            const outerRing = Math.exp(-(dOuter * dOuter) / (2.0 * 0.028 * 0.028)) * 1.22;

            // Inner pupil collarette rim (r = 0.155)
            const dInner = r - 0.155;
            const innerRing = Math.exp(-(dInner * dInner) / (2.0 * 0.024 * 0.024)) * 1.12;

            // Luminous radial iris filaments between pupil & outer rim
            let fibers = 0.0;
            if (r > 0.14 && r < 0.36) {
              const band =
                Math.min(1.0, (r - 0.14) / 0.04) * Math.min(1.0, (0.36 - r) / 0.04);
              const spokes = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.cos(theta * 16.0), 2.0);
              fibers = band * spokes * 0.68;
            }

            // Crisp corneal specular catchlight at upper-right rim of pupil
            const gx = x - 0.088;
            const gy = y + 0.078;
            const catchlight = Math.exp(-(gx * gx + gy * gy) / (2.0 * 0.036 * 0.036)) * 1.38;

            // Keep central pupil deep dark obsidian except the catchlight
            const pupilMask = r < 0.135 ? Math.exp(-Math.pow((0.135 - r) / 0.025, 2.0)) : 1.0;
            const irisVal = (Math.max(outerRing, innerRing, fibers) * pupilMask + catchlight) * insideAperture;
            val = Math.max(val, irisVal);
          }
        }

        raw[j * N + i] = Math.min(1.5, Math.max(0.0, val));
      }
    }

    this.solveFromDensity(raw, 1);
  }

  /**
   * ECLIPSE preset: solar corona ring + diamond-ring flare + dark lunar disc
   */
  setEclipseTarget() {
    const raw = this._workA;
    const cx = N * 0.5;
    const cy = N * 0.5;
    const r0 = N * 0.26;

    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const dx = i - cx;
        const dy = j - cy;
        const r = Math.sqrt(dx * dx + dy * dy);
        const angle = Math.atan2(dy, dx);

        const dr = r - r0;
        let val = Math.exp(-(dr * dr) / (2.0 * 3.2 * 3.2));

        if (r > r0) {
          const outer = Math.exp(-((r - r0) / 14.0));
          const rays = 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.cos(angle * 6.0 - 0.6), 2.0);
          val += 0.34 * outer * rays;
        }

        const fx = cx + Math.cos(-0.68) * r0;
        const fy = cy + Math.sin(-0.68) * r0;
        const fdx = i - fx;
        const fdy = j - fy;
        const fr2 = fdx * fdx + fdy * fdy;
        val += 1.1 * Math.exp(-fr2 / (2.0 * 4.5 * 4.5));

        const rotX = fdx * 0.707 - fdy * 0.707;
        const rotY = fdx * 0.707 + fdy * 0.707;
        const spike1 = Math.exp(-(rotX * rotX) / 2.2 - (rotY * rotY) / 150.0);
        const spike2 = Math.exp(-(rotY * rotY) / 2.2 - (rotX * rotX) / 150.0);
        val += 0.44 * (spike1 + spike2);

        if (r < r0 - 3.5) {
          val *= Math.exp(-Math.pow((r0 - 3.5 - r) / 3.2, 2.0));
        }

        raw[j * N + i] = Math.min(1.6, Math.max(0.0, val));
      }
    }

    this.solveFromDensity(raw, 1);
  }

  /**
   * SPIRAL preset: luminous double galaxy spiral with bright core
   */
  setSpiralTarget() {
    const raw = this._workA;
    const cx = N * 0.5;
    const cy = N * 0.5;
    const maxR = N * 0.41;

    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const dx = i - cx;
        const dy = j - cy;
        const r = Math.sqrt(dx * dx + dy * dy);
        const theta = Math.atan2(dy, dx);

        let val = 0.0;
        if (r < maxR + 6.0) {
          const phase = 2.0 * theta - r * 0.34;
          const arm = Math.pow(0.5 + 0.5 * Math.cos(phase), 4.0);
          const radialEnv = Math.exp(-Math.pow(r / (maxR * 0.86), 3.2)) * Math.min(1.0, r / 6.0);
          const core = 1.15 * Math.exp(-(r * r) / (2.0 * 5.2 * 5.2));
          val = arm * radialEnv * 1.1 + core;
        }
        raw[j * N + i] = Math.min(1.4, Math.max(0.0, val));
      }
    }

    this.solveFromDensity(raw, 1);
  }

  /**
   * Freehand drawing canvas rasterizer
   */
  setCanvasTarget(sourceCanvas) {
    if (!this._ctx || !sourceCanvas) return;
    this._ctx.fillStyle = '#000000';
    this._ctx.fillRect(0, 0, N, N);
    this._ctx.drawImage(sourceCanvas, 0, 0, N, N);
    this._solveFromCanvas(this._canvas);
  }

  _solveFromCanvas(canvas) {
    const img = canvas.getContext('2d').getImageData(0, 0, N, N).data;
    const raw = this._workA;
    for (let i = 0; i < TOTAL; i++) {
      raw[i] = img[i * 4] / 255.0;
    }
    this.solveFromDensity(raw, 1);
  }

  /**
   * Compute the largest step alpha in (0, 1] such that the 2D ray-mapping Jacobian
   * J = I + K0 * Hess(h + alpha * delta) keeps its minimum eigenvalue >= minEig everywhere.
   * Guarantees rays converge cleanly *onto* every stroke without crossing past the focal plane!
   */
  _computeDiffeomorphicAlpha(h, delta, minEig = 0.24) {
    const scale = K0 / (DX * DX);
    const crossScale = K0 / (4.0 * DX * DX);
    let lo = 0.0;
    let hi = 1.0;

    const isSafe = (alpha) => {
      for (let j = 2; j < N - 2; j++) {
        const row = j * N;
        for (let i = 2; i < N - 2; i++) {
          const idx = row + i;
          const hxx =
            ((h[idx - 1] - 2.0 * h[idx] + h[idx + 1]) +
              alpha * (delta[idx - 1] - 2.0 * delta[idx] + delta[idx + 1])) *
            scale;
          const hzz =
            ((h[idx - N] - 2.0 * h[idx] + h[idx + N]) +
              alpha * (delta[idx - N] - 2.0 * delta[idx] + delta[idx + N])) *
            scale;
          const hxz =
            ((h[idx + N + 1] - h[idx + N - 1] - h[idx - N + 1] + h[idx - N - 1]) +
              alpha *
                (delta[idx + N + 1] -
                  delta[idx + N - 1] -
                  delta[idx - N + 1] +
                  delta[idx - N - 1])) *
            crossScale;

          const a = 1.0 + hxx;
          const b = 1.0 + hzz;
          const avg = 0.5 * (a + b);
          const diff = 0.5 * (a - b);
          const eigMin = avg - Math.sqrt(diff * diff + hxz * hxz);
          if (eigMin < minEig) return false;
        }
      }
      return true;
    };

    if (isSafe(1.0)) return 1.0;
    // 7 binary-search steps gives ~0.8% accuracy in <0.4ms
    for (let k = 0; k < 7; k++) {
      const mid = 0.5 * (lo + hi);
      if (isSafe(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /**
   * Fast Fold-Free SOR Poisson Optimal-Transport Heightfield Solver (180 SOR iterations total).
   * Low dark-region floor (0.05) produces dramatic high-contrast caustics on dark slate,
   * while the 2D eigenvalue Jacobian guard prevents rays from crossing past the focal plane.
   */
  solveFromDensity(rawDensity, blurRadius = 1) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const smoothed = this._workB;
    if (blurRadius > 0) {
      boxBlurPass(rawDensity, smoothed, this._blurTmp, blurRadius);
    } else {
      smoothed.set(rawDensity);
    }

    // Low dark-region floor (0.05) keeps unfocused background regions near-black on slate
    const target = this.targetDensity;
    const ambientFloor = 0.05;
    let sum = 0.0;
    for (let j = 0; j < N; j++) {
      const ny = (j / (N - 1)) * 2.0 - 1.0;
      for (let i = 0; i < N; i++) {
        const nx = (i / (N - 1)) * 2.0 - 1.0;
        const edgeX = Math.max(0.0, Math.min(1.0, (0.94 - Math.abs(nx)) / 0.12));
        const edgeY = Math.max(0.0, Math.min(1.0, (0.94 - Math.abs(ny)) / 0.12));
        const mask = edgeX * edgeY;
        const v = ambientFloor + smoothed[j * N + i] * mask;
        target[j * N + i] = v;
        sum += v;
      }
    }
    const invMean = TOTAL / sum;
    for (let i = 0; i < TOTAL; i++) {
      target[i] *= invMean;
    }

    const h = this.targetHeight;
    h.fill(0.0);

    const currDensity = this._currDensity;
    const smoothDensity = this._smoothDensity;
    const rhs = this._rhs;
    const delta = this._delta;
    const landX = this._landX;
    const landY = this._landY;
    const dispOut = this._dispOut;

    // 90 + 50 + 40 = 180 SOR iterations total
    const sorSchedule = [90, 50, 40];
    const stepDamping = [0.62, 0.48, 0.36];
    const omega = 1.90;
    const inv2Dx = 1.0 / (2.0 * DX);
    const invDx = 1.0 / DX;
    const unitScale = (DX * DX) / K0;

    for (let outer = 0; outer < sorSchedule.length; outer++) {
      currDensity.fill(0.0);

      for (let j = 0; j < N; j++) {
        const jm = j > 0 ? j - 1 : 0;
        const jp = j < N - 1 ? j + 1 : N - 1;
        const row = j * N;
        for (let i = 0; i < N; i++) {
          const im = i > 0 ? i - 1 : 0;
          const ip = i < N - 1 ? i + 1 : N - 1;

          const hx = (h[row + ip] - h[row + im]) * inv2Dx;
          const hz = (h[jp * N + i] - h[jm * N + i]) * inv2Dx;

          let gx = i;
          let gy = j;
          if (
            traceSnellDisplacementOut(
              hx,
              hz,
              0.0,
              0.0,
              0.0,
              -1.0,
              0.0,
              NOMINAL_IOR,
              NOMINAL_FOCAL_HEIGHT,
              SLAB_THICKNESS,
              dispOut
            )
          ) {
            gx = i + dispOut[0] * invDx;
            gy = j + dispOut[1] * invDx;
          }

          if (gx < 0.0) gx = 0.0;
          else if (gx > N - 1.001) gx = N - 1.001;
          if (gy < 0.0) gy = 0.0;
          else if (gy > N - 1.001) gy = N - 1.001;

          landX[row + i] = gx;
          landY[row + i] = gy;

          const x0 = gx | 0;
          const y0 = gy | 0;
          const fx = gx - x0;
          const fy = gy - y0;
          const w00 = (1.0 - fx) * (1.0 - fy);
          const w10 = fx * (1.0 - fy);
          const w01 = (1.0 - fx) * fy;
          const w11 = fx * fy;
          const dst = y0 * N + x0;
          currDensity[dst] += w00;
          currDensity[dst + 1] += w10;
          currDensity[dst + N] += w01;
          currDensity[dst + N + 1] += w11;
        }
      }

      smooth3x3(currDensity, smoothDensity);

      const damp = stepDamping[outer];
      let rhsMean = 0.0;
      for (let idx = 0; idx < TOTAL; idx++) {
        const gx = landX[idx];
        const gy = landY[idx];
        const iAt = sampleBilinear(smoothDensity, gx, gy);
        const tAt = sampleBilinear(target, gx, gy);
        // Smooth bounded log-ratio residual drives strong dark/bright separation without spikes
        const err = Math.log((iAt + 0.25) / (tAt + 0.25));
        const f = damp * unitScale * err;
        rhs[idx] = f;
        rhsMean += f;
      }
      rhsMean /= TOTAL;
      for (let idx = 0; idx < TOTAL; idx++) {
        rhs[idx] -= rhsMean;
      }

      delta.fill(0.0);
      const iters = sorSchedule[outer];
      for (let iter = 0; iter < iters; iter++) {
        for (let j = 1; j < N - 1; j++) {
          const row = j * N;
          const up = row - N;
          const dn = row + N;
          for (let i = 1; i < N - 1; i++) {
            const idx = row + i;
            const gs = 0.25 * (delta[idx - 1] + delta[idx + 1] + delta[up + i] + delta[dn + i] - rhs[idx]);
            delta[idx] += omega * (gs - delta[idx]);
          }
        }
        const lastRow = (N - 1) * N;
        const prevRow = (N - 2) * N;
        for (let i = 0; i < N; i++) {
          delta[i] = delta[N + i];
          delta[lastRow + i] = delta[prevRow + i];
        }
        for (let j = 0; j < N; j++) {
          const r = j * N;
          delta[r] = delta[r + 1];
          delta[r + N - 1] = delta[r + N - 2];
        }
      }

      // Full 2D Hessian eigenvalue guard prevents any ray from crossing past the focal plane
      const safeAlpha = this._computeDiffeomorphicAlpha(h, delta, 0.22);
      let hMean = 0.0;
      for (let idx = 0; idx < TOTAL; idx++) {
        h[idx] += delta[idx] * safeAlpha;
        hMean += h[idx];
      }
      hMean /= TOTAL;
      for (let idx = 0; idx < TOTAL; idx++) {
        h[idx] -= hMean;
      }
    }

    // Smooth outer 8-cell edge taper keeps beveled crystal rim clean without side boundary arcs
    for (let j = 0; j < N; j++) {
      const dj = Math.min(j, N - 1 - j);
      const wy = dj < 8 ? dj / 8.0 : 1.0;
      const sy = wy * wy * (3.0 - 2.0 * wy);
      const row = j * N;
      for (let i = 0; i < N; i++) {
        const di = Math.min(i, N - 1 - i);
        const wx = di < 8 ? di / 8.0 : 1.0;
        const sx = wx * wx * (3.0 - 2.0 * wx);
        h[row + i] *= sx * sy;
      }
    }

    this.morphProgress = 0.0;
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastSolveMs = t1 - t0;
  }

  snapToTarget() {
    this.currentHeight.set(this.targetHeight);
    this.velocity.fill(0.0);
    this.morphProgress = 1.0;
  }

  stepInterpolation(dt) {
    if (this.morphProgress >= 1.0) return false;

    const clampedDt = Math.min(dt, 0.04);
    const stiffness = 68.0;
    const damping = 13.6;

    const curr = this.currentHeight;
    const tgt = this.targetHeight;
    const vel = this.velocity;

    let maxErr = 0.0;
    for (let i = 0; i < TOTAL; i++) {
      const err = tgt[i] - curr[i];
      const accel = stiffness * err - damping * vel[i];
      vel[i] += accel * clampedDt;
      curr[i] += vel[i] * clampedDt;
      const absErr = Math.abs(err) + Math.abs(vel[i]) * 0.08;
      if (absErr > maxErr) maxErr = absErr;
    }

    if (maxErr < 1e-5) {
      curr.set(tgt);
      vel.fill(0.0);
      this.morphProgress = 1.0;
    } else {
      this.morphProgress = Math.min(0.999, this.morphProgress + clampedDt * 0.8);
    }
    return true;
  }
}
