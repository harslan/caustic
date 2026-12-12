// CAUSTIC — WebGL2 Additive Photon-Splatting Pass (320x320 RGB = 307,200 refracted photons/frame)
import * as THREE from 'three';
import {
  GRID_SIZE,
  SLAB_SIZE,
  SLAB_THICKNESS,
  NOMINAL_IOR,
} from './solver.js';

export const PHOTON_GRID = 256;
export const PHOTON_COUNT = PHOTON_GRID * PHOTON_GRID * 3; // 196,608 RGB photons/frame
export const TABLE_CAUSTIC_SIZE = 9.2; // World coverage [-4.6, +4.6] on slate table

export const MATERIALS = {
  WATER: {
    id: 'WATER',
    label: 'WATER',
    ior: 1.33,
    baseDispersion: 0.020,
    attenuationColor: new THREE.Color('#c8ecff'),
    edgeColor: new THREE.Color('#7dd3fc'),
    roughness: 0.032,
    envIntensity: 0.92,
  },
  GLASS: {
    id: 'GLASS',
    label: 'GLASS',
    ior: 1.52,
    baseDispersion: 0.038,
    attenuationColor: new THREE.Color('#e6f4ff'),
    edgeColor: new THREE.Color('#c4ecff'),
    roughness: 0.03,
    envIntensity: 1.08,
  },
  SAPPHIRE: {
    id: 'SAPPHIRE',
    label: 'SAPPHIRE',
    ior: 1.77,
    baseDispersion: 0.075,
    attenuationColor: new THREE.Color('#a8cbff'),
    edgeColor: new THREE.Color('#93c5fd'),
    roughness: 0.024,
    envIntensity: 1.28,
  },
  DIAMOND: {
    id: 'DIAMOND',
    label: 'DIAMOND',
    ior: 2.42,
    baseDispersion: 0.34,
    attenuationColor: new THREE.Color('#f6f8ff'),
    edgeColor: new THREE.Color('#e0f2fe'),
    roughness: 0.018,
    envIntensity: 1.48,
  },
};

export const CARRIER_GLSL = /* glsl */ `
float carrierEdgeMask(vec2 uv) {
  vec2 d = min(uv, 1.0 - uv);
  float m = min(d.x, d.y);
  return smoothstep(0.0, 0.055, m);
}

float carrierHeight(vec2 xz) {
  return 0.024 * sin(xz.x * 2.8 + xz.y * 1.5 + 0.5)
       + 0.020 * cos(xz.x * 2.0 - xz.y * 3.2 - 0.8)
       + 0.015 * sin(xz.x * 4.4 - xz.y * 2.3 + 1.9)
       + 0.012 * cos(xz.x * 3.4 + xz.y * 4.7 - 1.2);
}

vec2 carrierGrad(vec2 xz) {
  float c1 = cos(xz.x * 2.8 + xz.y * 1.5 + 0.5);
  float s2 = sin(xz.x * 2.0 - xz.y * 3.2 - 0.8);
  float c3 = cos(xz.x * 4.4 - xz.y * 2.3 + 1.9);
  float s4 = sin(xz.x * 3.4 + xz.y * 4.7 - 1.2);
  float gx = 0.024 * 2.8 * c1 - 0.020 * 2.0 * s2 + 0.015 * 4.4 * c3 - 0.012 * 3.4 * s4;
  float gz = 0.024 * 1.5 * c1 + 0.020 * 3.2 * s2 - 0.015 * 2.3 * c3 - 0.012 * 4.7 * s4;
  return vec2(gx, gz);
}
`;

const photonVertexShader = /* glsl */ `
precision highp float;

attribute vec2 aUv;
attribute float aChannel;

uniform sampler2D uHeightGradMap;
uniform float uBaseIor;
uniform float uDispersionDelta;
uniform float uFocalHeight;
uniform float uReliefDepth;
uniform float uLightAngleRad;
uniform float uSlabSize;
uniform float uSlabThickness;
uniform float uTableHalf;
uniform float uPointSize;
uniform float uEnergyGain;

varying vec3 vColor;
varying float vValid;

${CARRIER_GLSL}

void main() {
  vec2 uv = aUv;
  vec2 slabXZ = (uv - 0.5) * uSlabSize;

  // Fetch height & precomputed analytical slope (h, hx, hz) with hardware bilinear filtering
  vec4 hg = texture2D(uHeightGradMap, uv);
  float hRaw = hg.r;
  vec2 hGradRaw = hg.gb;

  // Forged relief scale adapts sculpted lens depth to active material base IOR
  // so the green channel stays focused at nominal focal height while dispersion splits R/G/B
  float forgedScale = uReliefDepth * ((${NOMINAL_IOR.toFixed(4)} - 1.0) / max(0.14, uBaseIor - 1.0));

  // Dual-surface organic carrier wave: phase-locked at 0 deg, decoupled by internal parallax off-axis
  float mask = carrierEdgeMask(uv);
  float carrierScale = mask * forgedScale;
  vec2 cTop = carrierGrad(slabXZ) * carrierScale;
  float parallaxShiftX = sin(uLightAngleRad) * 1.18 * (0.4 + 0.6 * uReliefDepth);
  vec2 cBot = carrierGrad(slabXZ + vec2(parallaxShiftX, 0.0)) * carrierScale;

  vec2 topGrad = hGradRaw * forgedScale + cTop;
  vec2 botGrad = cBot;

  // Chromatic IOR offset per RGB photon channel (R = 0, G = 1, B = 2)
  float chOffset = aChannel - 1.0; // -1.0 (R), 0.0 (G), +1.0 (B)
  float ior = max(1.06, uBaseIor + chOffset * uDispersionDelta);

  // Incident collimated spotlight direction
  vec3 I = vec3(sin(uLightAngleRad), -cos(uLightAngleRad), 0.0);

  // Top sculpted surface outward normal
  vec3 N1 = normalize(vec3(-topGrad.x, 1.0, -topGrad.y));

  // Interface 1: Air -> Crystal (Snell's Law)
  float eta1 = 1.0 / ior;
  float dot1 = dot(-I, N1);
  float k1 = 1.0 - eta1 * eta1 * (1.0 - dot1 * dot1);

  if (dot1 <= 0.002 || k1 <= 0.0) {
    vValid = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec3 T1 = eta1 * I + (eta1 * dot1 - sqrt(k1)) * N1;
  if (T1.y >= -0.04) {
    vValid = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  // Propagate through thick crystal slab
  float localThick = max(0.05, uSlabThickness + hRaw * forgedScale);
  vec2 midXZ = slabXZ + T1.xz * (localThick / (-T1.y));

  // Interface 2: Crystal -> Air at bottom surface (Snell's Law)
  vec3 N2 = normalize(vec3(-botGrad.x, 1.0, -botGrad.y));
  float eta2 = ior;
  float dot2 = dot(-T1, N2);
  float k2 = 1.0 - eta2 * eta2 * (1.0 - dot2 * dot2);

  if (dot2 <= 0.002 || k2 <= 0.0) {
    vValid = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec3 T2 = eta2 * T1 + (eta2 * dot2 - sqrt(k2)) * N2;
  if (T2.y >= -0.04) {
    vValid = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  // Project onto dark slate receiver table at y = 0
  vec2 hitXZ = midXZ + T2.xz * (uFocalHeight / (-T2.y));

  // Map world XZ -> FBO NDC (-1..1). Note -hitXZ.y so far (-Z) maps to FBO uv.y=1
  vec2 ndc = vec2(hitXZ.x / uTableHalf, -hitXZ.y / uTableHalf);
  gl_Position = vec4(ndc, 0.0, 1.0);
  gl_PointSize = uPointSize;

  // Fresnel transmittance energy weighting
  float r0 = (ior - 1.0) / (ior + 1.0);
  r0 = r0 * r0;
  float f1 = r0 + (1.0 - r0) * pow(1.0 - clamp(dot1, 0.0, 1.0), 5.0);
  float transmittance = clamp(1.0 - f1 * 0.65, 0.35, 1.0);

  // Soft aperture rolloff near outer slab edges so caustic border looks refined
  vec2 boxD = abs(uv - 0.5) * 2.0;
  float edgeVignette = smoothstep(1.0, 0.90, max(boxD.x, boxD.y));

  // Vivid spectral RGB primaries that sum cleanly to crisp white-gold at low dispersion
  // and split into fiery crimson/emerald/electric-violet edges under high Diamond dispersion
  vec3 spectral;
  if (aChannel < 0.5) {
    spectral = vec3(1.0, 0.08, 0.01);
  } else if (aChannel < 1.5) {
    spectral = vec3(0.05, 0.98, 0.10);
  } else {
    spectral = vec3(0.05, 0.20, 1.0);
  }

  // Slight brightness boost for high-IOR jewel materials (Diamond brilliance)
  float iorBrilliance = 1.0 + 0.16 * clamp((uBaseIor - 1.33) / 1.09, 0.0, 1.0);

  vColor = spectral * (uEnergyGain * transmittance * edgeVignette * iorBrilliance);
  vValid = 1.0;
}
`;

const photonFragmentShader = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying float vValid;

void main() {
  if (vValid < 0.5) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float kernel = exp(-r2 * 4.4) * (1.0 - r2);
  gl_FragColor = vec4(vColor * kernel, 1.0);
}
`;

export class CausticRenderer {
  constructor(renderer) {
    this.renderer = renderer;

    // 128x128 RGBA16F DataTexture: R = h, G = dh/dx, B = dh/dz, A = 1.0
    this._halfData = new Uint16Array(GRID_SIZE * GRID_SIZE * 4);
    this.heightGradTexture = new THREE.DataTexture(
      this._halfData,
      GRID_SIZE,
      GRID_SIZE,
      THREE.RGBAFormat,
      THREE.HalfFloatType
    );
    this.heightGradTexture.minFilter = THREE.LinearFilter;
    this.heightGradTexture.magFilter = THREE.LinearFilter;
    this.heightGradTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.heightGradTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.heightGradTexture.flipY = false;
    this.heightGradTexture.generateMipmaps = false;

    // 768x768 HalfFloat HDR RenderTarget for silky, noise-free additive photon accumulation at 60fps
    this.causticTarget = new THREE.WebGLRenderTarget(768, 768, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    // Build 320x320 x 3 RGB photon grid geometry (307,200 points)
    const uvs = new Float32Array(PHOTON_COUNT * 2);
    const channels = new Float32Array(PHOTON_COUNT);
    const positions = new Float32Array(PHOTON_COUNT * 3); // required by Three.js Points bounding

    const invGrid = 1.0 / PHOTON_GRID;
    let ptr2 = 0;
    let ptr1 = 0;

    for (let ch = 0; ch < 3; ch++) {
      // Tiny per-channel sub-texel golden-ratio offset prevents grid Moire
      const chJitterX = ((ch * 0.381966) % 1.0 - 0.5) * 0.45 * invGrid;
      const chJitterY = ((ch * 0.618034) % 1.0 - 0.5) * 0.45 * invGrid;

      for (let j = 0; j < PHOTON_GRID; j++) {
        for (let i = 0; i < PHOTON_GRID; i++) {
          // Subtle deterministic hash jitter (sub-pixel) for silky liquid caustics
          const hash = Math.sin(i * 127.1 + j * 311.7 + ch * 74.7) * 43758.5453;
          const jx = (hash - Math.floor(hash) - 0.5) * 0.65 * invGrid;
          const hash2 = Math.sin(i * 269.5 + j * 183.3 + ch * 19.1) * 43758.5453;
          const jy = (hash2 - Math.floor(hash2) - 0.5) * 0.65 * invGrid;

          const u = Math.min(0.999, Math.max(0.001, (i + 0.5) * invGrid + jx + chJitterX));
          const v = Math.min(0.999, Math.max(0.001, (j + 0.5) * invGrid + jy + chJitterY));

          uvs[ptr2] = u;
          uvs[ptr2 + 1] = v;
          ptr2 += 2;

          channels[ptr1] = ch;
          ptr1 += 1;
        }
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aUv', new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute('aChannel', new THREE.BufferAttribute(channels, 1));

    this.uniforms = {
      uHeightGradMap: { value: this.heightGradTexture },
      uBaseIor: { value: NOMINAL_IOR },
      uDispersionDelta: { value: 0.032 },
      uFocalHeight: { value: 2.6 },
      uReliefDepth: { value: 1.0 },
      uLightAngleRad: { value: 0.0 },
      uSlabSize: { value: SLAB_SIZE },
      uSlabThickness: { value: SLAB_THICKNESS },
      uTableHalf: { value: TABLE_CAUSTIC_SIZE * 0.5 },
      uPointSize: { value: 5.5 },
      uEnergyGain: { value: 0.068 },
    };

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: photonVertexShader,
      fragmentShader: photonFragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });

    this._points = new THREE.Points(geometry, material);
    this._points.frustumCulled = false;

    this._scene = new THREE.Scene();
    this._scene.add(this._points);
    this._camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this._clearColor = new THREE.Color(0x000000);
  }

  /**
   * Pack heightfield + analytical central-difference gradients (h, dh/dx, dh/dz)
   * into the 128x128 RGBA16F DataTexture.
   */
  updateHeightfield(heightArray) {
    const N = GRID_SIZE;
    const dx = SLAB_SIZE / (N - 1);
    const inv2Dx = 1.0 / (2.0 * dx);
    const half = this._halfData;
    const toHalf = THREE.DataUtils.toHalfFloat;
    const oneHalf = toHalf(1.0);

    for (let j = 0; j < N; j++) {
      const jm = j > 0 ? j - 1 : 0;
      const jp = j < N - 1 ? j + 1 : N - 1;
      const row = j * N;
      for (let i = 0; i < N; i++) {
        const im = i > 0 ? i - 1 : 0;
        const ip = i < N - 1 ? i + 1 : N - 1;

        const h = heightArray[row + i];
        const hx = (heightArray[row + ip] - heightArray[row + im]) * inv2Dx;
        const hz = (heightArray[jp * N + i] - heightArray[jm * N + i]) * inv2Dx;

        const dst = (row + i) * 4;
        half[dst] = toHalf(h);
        half[dst + 1] = toHalf(hx);
        half[dst + 2] = toHalf(hz);
        half[dst + 3] = oneHalf;
      }
    }

    this.heightGradTexture.needsUpdate = true;
  }

  /**
   * Execute the WebGL2 additive photon-splatting pass (307,200 refracted photons)
   */
  render(params) {
    const u = this.uniforms;
    u.uBaseIor.value = params.ior;
    u.uDispersionDelta.value = params.dispersionDelta;
    u.uFocalHeight.value = params.focalHeight;
    u.uReliefDepth.value = params.reliefDepth;
    u.uLightAngleRad.value = params.lightAngleRad;

    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;

    this.renderer.setRenderTarget(this.causticTarget);
    this.renderer.setClearColor(this._clearColor, 0);
    this.renderer.autoClear = true;
    this.renderer.clear(true, false, false);
    this.renderer.render(this._scene, this._camera);

    this.renderer.setRenderTarget(prevTarget);
    this.renderer.autoClear = prevAutoClear;
  }

  dispose() {
    this.heightGradTexture.dispose();
    this.causticTarget.dispose();
    this._points.geometry.dispose();
    this._points.material.dispose();
  }
}
