// CAUSTIC — 3D Optical Studio Scene, Beveled Crystal Slab, Volumetric Spotlight, Ray Bundle & Bloom
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  GRID_SIZE,
  SLAB_SIZE,
  SLAB_THICKNESS,
  NOMINAL_IOR,
  sampleCarrierHeight,
  sampleCarrierGrad,
} from './solver.js';
import {
  CARRIER_GLSL,
  MATERIALS,
  TABLE_CAUSTIC_SIZE,
} from './caustics.js';

/**
 * Smooth Procedural Studio Gradient PMREM Environment Map (zero harsh rectangular planes)
 */
function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(20, 32, 24);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float up = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);

        // Smooth dark studio gradient (deep obsidian base -> soft slate-blue zenith)
        vec3 nadir = vec3(0.015, 0.022, 0.038);
        vec3 horizon = vec3(0.08, 0.12, 0.20);
        vec3 zenith = vec3(0.18, 0.24, 0.34);

        vec3 col = mix(nadir, horizon, smoothstep(0.15, 0.52, up));
        col = mix(col, zenith, smoothstep(0.52, 0.95, up));

        // Sleek, smooth directional studio sheen lobes (capped gently below bloom threshold)
        // Gives liquid-crystal specular glides across sculpted ripples with zero blocky planes
        float keyLobe = pow(max(0.0, dot(d, normalize(vec3(0.18, 0.88, -0.44)))), 10.0);
        float horizonBand = exp(-pow((d.y - 0.16) * 4.2, 2.0));
        float leftCyan = pow(max(0.0, dot(d, normalize(vec3(-0.82, 0.34, 0.45)))), 7.0);
        float rightIce = pow(max(0.0, dot(d, normalize(vec3(0.84, 0.36, -0.40)))), 8.0);
        float backRim = pow(max(0.0, dot(d, normalize(vec3(-0.1, 0.45, -0.89)))), 9.0);

        col += vec3(0.56, 0.64, 0.74) * keyLobe;
        col += vec3(0.14, 0.24, 0.34) * horizonBand;
        col += vec3(0.24, 0.56, 0.78) * leftCyan;
        col += vec3(0.54, 0.64, 0.76) * rightIce;
        col += vec3(0.36, 0.52, 0.68) * backRim;

        // Soft ceiling cap guarantees env reflections gleam sleekly without clipping bloom
        col = min(col, vec3(0.76));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  const envRT = pmrem.fromScene(envScene, 0.05);
  domeGeo.dispose();
  domeMat.dispose();
  pmrem.dispose();
  return envRT.texture;
}

/**
 * Procedural thick, beveled 3D crystal glass slab geometry.
 * Top surface is a 128x128 grid seamlessly stitched into 45-deg chamfered bevel collars,
 * thick polished sidewalls, and flat bottom face.
 */
function buildBeveledSlabGeometry(size = SLAB_SIZE, thickness = SLAB_THICKNESS, bevel = 0.065, segs = 127) {
  const half = size * 0.5;
  const inner = half - bevel;
  const topY = thickness * 0.5;
  const botY = -thickness * 0.5;
  const bevelTopY = topY - bevel;
  const bevelBotY = botY + bevel;

  const positions = [];
  const normals = [];
  const uvs = [];
  const isTopAttr = [];
  const slabUvs = [];
  const indices = [];

  const pushVert = (x, y, z, nx, ny, nz, u, v, isTop, su, sv) => {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    isTopAttr.push(isTop);
    slabUvs.push(su, sv);
    return idx;
  };

  // 1. Subdivided Top Surface (segs+1 x segs+1)
  const gridN = segs + 1;
  for (let j = 0; j < gridN; j++) {
    const v = j / segs;
    const z = -inner + v * (inner * 2);
    for (let i = 0; i < gridN; i++) {
      const u = i / segs;
      const x = -inner + u * (inner * 2);
      pushVert(x, topY, z, 0, 1, 0, u, v, 1.0, u, v);
    }
  }
  for (let j = 0; j < segs; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * gridN + i;
      const b = a + 1;
      const c = a + gridN;
      const d = c + 1;
      // Counter-clockwise when viewed from +Y (outward normal = +Y)
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Helper to add a flat quad with explicit outward normal (p0, p1, p2, p3 CCW from outside)
  const addQuad = (p0, p1, p2, p3, nx, ny, nz) => {
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const i0 = pushVert(p0[0], p0[1], p0[2], nx, ny, nz, 0, 0, 0.0, 0.5, 0.5);
    const i1 = pushVert(p1[0], p1[1], p1[2], nx, ny, nz, 1, 0, 0.0, 0.5, 0.5);
    const i2 = pushVert(p2[0], p2[1], p2[2], nx, ny, nz, 1, 1, 0.0, 0.5, 0.5);
    const i3 = pushVert(p3[0], p3[1], p3[2], nx, ny, nz, 0, 1, 0.0, 0.5, 0.5);
    indices.push(i0, i1, i2);
    indices.push(i0, i2, i3);
  };

  // Perimeter corner coordinates
  // Top inner corners (y = topY)
  const tiFL = [-inner, topY, +inner];
  const tiFR = [+inner, topY, +inner];
  const tiBR = [+inner, topY, -inner];
  const tiBL = [-inner, topY, -inner];

  // Top outer bevel corners (y = bevelTopY)
  const toFL = [-half, bevelTopY, +half];
  const toFR = [+half, bevelTopY, +half];
  const toBR = [+half, bevelTopY, -half];
  const toBL = [-half, bevelTopY, -half];

  // Bottom outer bevel corners (y = bevelBotY)
  const boFL = [-half, bevelBotY, +half];
  const boFR = [+half, bevelBotY, +half];
  const boBR = [+half, bevelBotY, -half];
  const boBL = [-half, bevelBotY, -half];

  // Bottom inner corners (y = botY)
  const biFL = [-inner, botY, +inner];
  const biFR = [+inner, botY, +inner];
  const biBR = [+inner, botY, -inner];
  const biBL = [-inner, botY, -inner];

  // 2. Top 45-degree beveled chamfer strips
  const s45 = Math.SQRT1_2;
  addQuad(toFL, toFR, tiFR, tiFL, 0, s45, s45);   // Front (+Z)
  addQuad(toFR, toBR, tiBR, tiFR, s45, s45, 0);   // Right (+X)
  addQuad(toBR, toBL, tiBL, tiBR, 0, s45, -s45);  // Back (-Z)
  addQuad(toBL, toFL, tiFL, tiBL, -s45, s45, 0);  // Left (-X)

  // 3. Thick polished vertical sidewalls
  addQuad(boFL, boFR, toFR, toFL, 0, 0, 1);   // Front (+Z)
  addQuad(boFR, boBR, toBR, toFR, 1, 0, 0);   // Right (+X)
  addQuad(boBR, boBL, toBL, toBR, 0, 0, -1);  // Back (-Z)
  addQuad(boBL, boFL, toFL, toBL, -1, 0, 0);  // Left (-X)

  // 4. Bottom 45-degree beveled chamfer strips
  addQuad(biFL, biFR, boFR, boFL, 0, -s45, s45);   // Front
  addQuad(biFR, biBR, boBR, boFR, s45, -s45, 0);   // Right
  addQuad(biBR, biBL, boBL, boBR, 0, -s45, -s45);  // Back
  addQuad(biBL, biFL, boFL, boBL, -s45, -s45, 0);  // Left

  // 5. Bottom cap (outward normal = -Y)
  addQuad(biBL, biBR, biFR, biFL, 0, -1, 0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aIsTop', new THREE.Float32BufferAttribute(isTopAttr, 1));
  geo.setAttribute('aSlabUv', new THREE.Float32BufferAttribute(slabUvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Crisp precision-bevel edge highlight wireframe around the crystal slab
 */
function buildBevelEdgeLines(size = SLAB_SIZE, thickness = SLAB_THICKNESS, bevel = 0.065) {
  const half = size * 0.5 + 0.002;
  const inner = half - bevel;
  const topY = thickness * 0.5 + 0.002;
  const botY = -thickness * 0.5 - 0.002;
  const bevelTopY = topY - bevel;
  const bevelBotY = botY + bevel;

  const pts = [];
  const loop = (r, y) => {
    const c = [
      [-r, y, -r],
      [r, y, -r],
      [r, y, r],
      [-r, y, r],
    ];
    for (let i = 0; i < 4; i++) {
      pts.push(...c[i], ...c[(i + 1) % 4]);
    }
  };
  loop(inner, topY);
  loop(half, bevelTopY);
  loop(half, bevelBotY);
  loop(inner, botY);

  // Corner chamfer connectors
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pts.push(sx * inner, topY, sz * inner, sx * half, bevelTopY, sz * half);
      pts.push(sx * half, bevelTopY, sz * half, sx * half, bevelBotY, sz * half);
      pts.push(sx * half, bevelBotY, sz * half, sx * inner, botY, sz * inner);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xcceeff,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  return new THREE.LineSegments(geo, mat);
}

/**
 * Dark Slate Receiver Table Shader (#05070b) with procedural micro-grain,
 * faint optical-bench reticle, subtle slab shadow, and HDR caustic projection.
 */
function createSlateTableMesh(causticTexture) {
  const tableGeo = new THREE.PlaneGeometry(34, 34, 1, 1);
  tableGeo.rotateX(-Math.PI / 2);

  const uniforms = {
    uCausticMap: { value: causticTexture },
    uCausticSize: { value: TABLE_CAUSTIC_SIZE },
    uSlabSize: { value: SLAB_SIZE },
    uLightAngleRad: { value: 0.0 },
    uFocalHeight: { value: 2.6 },
    uTime: { value: 0.0 },
  };

  const vertexShader = /* glsl */ `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    precision highp float;

    uniform sampler2D uCausticMap;
    uniform float uCausticSize;
    uniform float uSlabSize;
    uniform float uLightAngleRad;
    uniform float uFocalHeight;

    varying vec3 vWorldPos;

    float hash21(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    float valueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    void main() {
      vec2 xz = vWorldPos.xz;
      float r = length(xz);

      // Deep dark slate base (#05070b)
      vec3 slateBase = vec3(0.0196, 0.0275, 0.0431);

      // Subtle procedural slate mineral micro-grain
      float grain = valueNoise(xz * 18.0) * 0.55 + valueNoise(xz * 52.0) * 0.45;
      slateBase *= (0.86 + 0.28 * grain);

      // Soft overhead lab spotlight pool on the slate table
      vec2 lightCenter = vec2(tan(uLightAngleRad) * uFocalHeight, 0.0);
      float poolDist = length(xz - lightCenter);
      float lightPool = exp(-poolDist * poolDist * 0.042) * 0.032;
      vec3 color = slateBase + vec3(0.70, 0.82, 1.0) * lightPool;

      // Delicate optical-bench measurement grid & center crosshairs
      float benchFade = exp(-r * r * 0.016);
      vec2 g1 = abs(fract(xz * 1.0 - 0.5) - 0.5) / max(0.0001, fwidth(xz.x));
      float minorGrid = 1.0 - min(min(g1.x, g1.y), 1.0);
      vec2 g2 = abs(fract(xz * 0.25 - 0.5) - 0.5) / max(0.0001, fwidth(xz.x) * 0.25);
      float majorGrid = 1.0 - min(min(g2.x, g2.y), 1.0);

      // Center optical-axis ticks
      float axisX = (1.0 - smoothstep(0.0, 0.014, abs(xz.y))) * smoothstep(2.6, 2.2, abs(xz.x));
      float axisZ = (1.0 - smoothstep(0.0, 0.014, abs(xz.x))) * smoothstep(2.6, 2.2, abs(xz.y));
      float reticle = max(axisX, axisZ) * 0.035;

      vec3 gridTint = vec3(0.32, 0.52, 0.78);
      color += gridTint * (minorGrid * 0.014 + majorGrid * 0.028 + reticle) * benchFade;

      // Soft diffused ambient shadow directly under the suspended slab (no hard square border)
      vec2 shadowPos = xz - lightCenter;
      float sRad = length(shadowPos);
      float shadowMask = 1.0 - 0.24 * exp(-sRad * sRad * 0.16);
      color *= shadowMask;

      // Sample HDR caustic texture over [-uCausticSize/2, +uCausticSize/2]
      // Note: uv.y = 0.5 - xz.y / uCausticSize matches FBO NDC (-hitZ / tableHalf)
      vec2 cUv = vec2(xz.x / uCausticSize + 0.5, 0.5 - xz.y / uCausticSize);
      if (cUv.x > 0.002 && cUv.x < 0.998 && cUv.y > 0.002 && cUv.y < 0.998) {
        vec3 caustic = texture2D(uCausticMap, cUv).rgb;

        // Smooth edge feathering of FBO boundary
        vec2 ef = min(cUv, 1.0 - cUv);
        float borderFade = smoothstep(0.0, 0.04, min(ef.x, ef.y));
        caustic *= borderFade;

        // Clean black-level optical response: unfocused background drops cleanly to 0.0
        // on #05070b slate (eliminating any gray square), while focused caustics & RGB edges pop
        float lum = dot(caustic, vec3(0.2126, 0.7152, 0.0722));
        float maxC = max(caustic.r, max(caustic.g, caustic.b));
        float energy = mix(lum, maxC, 0.45);
        float floorSuppress = smoothstep(0.42, 0.92, energy);
        vec3 shaped = caustic * (floorSuppress * 2.35);

        // Soft highlight compression keeps crisp letter edges & fiery RGB fringes unclipped
        vec3 hdrCaustic = shaped / (1.0 + shaped * 0.22) * 1.55;

        // Subtle micro-grain shimmer on illuminated slate
        hdrCaustic *= (0.96 + 0.08 * grain);

        color += hdrCaustic;
      }

      // Outer studio horizon fade into #05070b
      float farFade = smoothstep(16.5, 7.0, r);
      color = mix(vec3(0.0196, 0.0275, 0.0431), color, farFade);

      gl_FragColor = vec4(color, 1.0);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    depthWrite: true,
    transparent: false,
  });

  const mesh = new THREE.Mesh(tableGeo, mat);
  mesh.position.y = 0;
  return { mesh, uniforms };
}

/**
 * Soft Volumetric Spotlight Cone + Precision Optical Emitter Fixture
 */
function createSpotlightAssembly() {
  const group = new THREE.Group();

  // Minimal dark anodized emitter housing
  const bodyGeo = new THREE.CylinderGeometry(0.26, 0.34, 0.44, 32);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x0e131d,
    metalness: 0.85,
    roughness: 0.28,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = 0.22;
  group.add(body);

  // Subtle metallic heat-sink cooling collar
  const collarGeo = new THREE.TorusGeometry(0.30, 0.022, 12, 32);
  collarGeo.rotateX(Math.PI / 2);
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x263245,
    metalness: 0.9,
    roughness: 0.22,
  });
  const collar = new THREE.Mesh(collarGeo, collarMat);
  collar.position.y = 0.12;
  group.add(collar);

  // Glowing collimator lens aperture disc
  const lensGeo = new THREE.CircleGeometry(0.28, 32);
  lensGeo.rotateX(Math.PI / 2);
  const lensMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.2, 2.45, 2.8),
  });
  const lens = new THREE.Mesh(lensGeo, lensMat);
  lens.position.y = -0.005;
  group.add(lens);

  // Volumetric Spotlight Cone extending along -Y from emitter to crystal slab
  const coneLength = 3.15;
  const outerConeGeo = new THREE.CylinderGeometry(0.28, 2.55, coneLength, 48, 1, true);
  outerConeGeo.translate(0, -coneLength * 0.5, 0);

  const innerConeGeo = new THREE.CylinderGeometry(0.18, 1.65, coneLength, 40, 1, true);
  innerConeGeo.translate(0, -coneLength * 0.5, 0);

  const coneUniforms = {
    uColor: { value: new THREE.Color('#a8d4ff') },
    uIntensity: { value: 0.32 },
  };

  const coneVert = /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

  const coneFrag = /* glsl */ `
      precision highp float;
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      void main() {
        // vUv.y = 1 near emitter apex, 0 near slab base
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(normalize(vNormalW), viewDir));
        float fresnelSoft = pow(ndv, 1.45);

        // Smooth atmospheric gradient from bright emitter down onto crystal slab
        float topSoft = smoothstep(1.0, 0.94, vUv.y);
        float bottomFade = smoothstep(0.0, 0.22, vUv.y);
        float axial = bottomFade * topSoft * (0.32 + 0.68 * pow(vUv.y, 1.1));
        float alpha = fresnelSoft * axial * uIntensity;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `;

  const coneMat = new THREE.ShaderMaterial({
    uniforms: coneUniforms,
    vertexShader: coneVert,
    fragmentShader: coneFrag,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const innerConeMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#e2f2ff') },
      uIntensity: { value: 0.22 },
    },
    vertexShader: coneVert,
    fragmentShader: coneFrag,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const coneMesh = new THREE.Mesh(outerConeGeo, coneMat);
  const innerConeMesh = new THREE.Mesh(innerConeGeo, innerConeMat);
  group.add(coneMesh);
  group.add(innerConeMesh);

  return { group, coneMesh, coneUniforms, coneLength };
}

/**
 * Dynamic 3D RGB Ray Bundle Visualizer (11x11 x 3 chromatic rays = 363 3D refracted rays)
 */
class RayBundleVisualizer {
  constructor() {
    this.grid = 11;
    this.raysPerChannel = this.grid * this.grid;
    this.totalRays = this.raysPerChannel * 3;
    // Each ray has 3 segments (6 vertices): Lamp -> TopFace, TopFace -> BottomFace, BottomFace -> Table
    this.vertexCount = this.totalRays * 6;

    this.positions = new Float32Array(this.vertexCount * 3);
    this.colors = new Float32Array(this.vertexCount * 3);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.lines = new THREE.LineSegments(geo, mat);
    this.lines.frustumCulled = false;
    this.lines.visible = false;

    this._gTop = new Float64Array(2);
    this._gBot = new Float64Array(2);
  }

  update(heightArray, params, lampPos) {
    if (!this.lines.visible) return;

    const N = GRID_SIZE;
    const dx = SLAB_SIZE / (N - 1);
    const inv2Dx = 1.0 / (2.0 * dx);
    const forgedScale = params.reliefDepth * ((NOMINAL_IOR - 1.0) / Math.max(0.14, params.ior - 1.0));
    const rad = params.lightAngleRad;
    const ix = Math.sin(rad);
    const iy = -Math.cos(rad);
    const iz = 0.0;
    const parallaxX = Math.sin(rad) * 1.18 * (0.4 + 0.6 * params.reliefDepth);
    const focalH = params.focalHeight;
    const slabTopBaseY = focalH + SLAB_THICKNESS;

    const pos = this.positions;
    const col = this.colors;
    const gTop = this._gTop;
    const gBot = this._gBot;

    const channelColors = [
      [1.0, 0.24, 0.14], // R
      [0.24, 1.0, 0.42], // G
      [0.22, 0.56, 1.0], // B
    ];

    let ptr = 0;

    for (let ch = 0; ch < 3; ch++) {
      const chOffset = ch - 1;
      const ior = Math.max(1.06, params.ior + chOffset * params.dispersionDelta);
      const [cr, cg, cb] = channelColors[ch];

      for (let gj = 0; gj < this.grid; gj++) {
        const v = 0.12 + (gj / (this.grid - 1)) * 0.76;
        const wz = (v - 0.5) * SLAB_SIZE;
        const jy = Math.min(N - 2, Math.max(1, Math.round(v * (N - 1))));

        for (let gi = 0; gi < this.grid; gi++) {
          const u = 0.12 + (gi / (this.grid - 1)) * 0.76;
          const wx = (u - 0.5) * SLAB_SIZE;
          const ixGrid = Math.min(N - 2, Math.max(1, Math.round(u * (N - 1))));

          const idx = jy * N + ixGrid;
          const hRaw = heightArray[idx];
          const hxRaw = (heightArray[idx + 1] - heightArray[idx - 1]) * inv2Dx;
          const hzRaw = (heightArray[idx + N] - heightArray[idx - N]) * inv2Dx;

          const edgeD = Math.min(Math.min(u, 1 - u), Math.min(v, 1 - v));
          const mask = Math.min(1.0, Math.max(0.0, edgeD / 0.055));
          const carrierScale = mask * forgedScale;

          sampleCarrierGrad(wx, wz, gTop);
          sampleCarrierGrad(wx + parallaxX, wz, gBot);

          const topGx = hxRaw * forgedScale + gTop[0] * carrierScale;
          const topGz = hzRaw * forgedScale + gTop[1] * carrierScale;
          const botGx = gBot[0] * carrierScale;
          const botGz = gBot[1] * carrierScale;

          const topY = slabTopBaseY + (hRaw + sampleCarrierHeight(wx, wz) * mask) * forgedScale;

          // Trace top refraction
          const invL1 = 1.0 / Math.sqrt(topGx * topGx + 1.0 + topGz * topGz);
          const n1x = -topGx * invL1;
          const n1y = invL1;
          const n1z = -topGz * invL1;

          const eta1 = 1.0 / ior;
          const dot1 = -(ix * n1x + iy * n1y + iz * n1z);
          const k1 = 1.0 - eta1 * eta1 * (1.0 - dot1 * dot1);

          let midX = wx;
          let midZ = wz;
          let hitX = wx;
          let hitZ = wz;
          let valid = false;

          if (dot1 > 0.002 && k1 > 0.0) {
            const c1 = eta1 * dot1 - Math.sqrt(k1);
            const t1x = eta1 * ix + c1 * n1x;
            const t1y = eta1 * iy + c1 * n1y;
            const t1z = eta1 * iz + c1 * n1z;

            if (t1y < -0.04) {
              const localThick = Math.max(0.05, SLAB_THICKNESS + hRaw * forgedScale);
              const s1 = localThick / -t1y;
              midX = wx + t1x * s1;
              midZ = wz + t1z * s1;

              const invL2 = 1.0 / Math.sqrt(botGx * botGx + 1.0 + botGz * botGz);
              const n2x = -botGx * invL2;
              const n2y = invL2;
              const n2z = -botGz * invL2;

              const eta2 = ior;
              const dot2 = -(t1x * n2x + t1y * n2y + t1z * n2z);
              const k2 = 1.0 - eta2 * eta2 * (1.0 - dot2 * dot2);

              if (dot2 > 0.002 && k2 > 0.0) {
                const c2 = eta2 * dot2 - Math.sqrt(k2);
                const t2x = eta2 * t1x + c2 * n2x;
                const t2y = eta2 * t1y + c2 * n2y;
                const t2z = eta2 * t1z + c2 * n2z;
                if (t2y < -0.04) {
                  const s2 = focalH / -t2y;
                  hitX = midX + t2x * s2;
                  hitZ = midZ + t2z * s2;
                  valid = true;
                }
              }
            }
          }

          // Incident start point (parallel beam origin above slab along -I, clipped to lamp height)
          const beamDist = 2.6;
          const startX = wx - ix * beamDist;
          const startY = topY - iy * beamDist;
          const startZ = wz - iz * beamDist;

          const alpha = valid ? 1.0 : 0.0;
          // Segment 1: Incoming beam (soft cool-white)
          const incFade = 0.22 * alpha;
          pos[ptr] = startX; pos[ptr + 1] = startY; pos[ptr + 2] = startZ;
          col[ptr] = 0.65 * incFade; col[ptr + 1] = 0.80 * incFade; col[ptr + 2] = 1.0 * incFade;
          ptr += 3;

          pos[ptr] = wx; pos[ptr + 1] = topY; pos[ptr + 2] = wz;
          col[ptr] = 0.72 * incFade; col[ptr + 1] = 0.85 * incFade; col[ptr + 2] = 1.0 * incFade;
          ptr += 3;

          // Segment 2: Inside crystal slab (brighter chromatic split begins)
          const inFade = 0.65 * alpha;
          pos[ptr] = wx; pos[ptr + 1] = topY; pos[ptr + 2] = wz;
          col[ptr] = cr * inFade; col[ptr + 1] = cg * inFade; col[ptr + 2] = cb * inFade;
          ptr += 3;

          pos[ptr] = midX; pos[ptr + 1] = focalH; pos[ptr + 2] = midZ;
          col[ptr] = cr * inFade; col[ptr + 1] = cg * inFade; col[ptr + 2] = cb * inFade;
          ptr += 3;

          // Segment 3: Refracted ray down to slate table caustic
          const outTop = 0.52 * alpha;
          const outBot = 0.95 * alpha;
          pos[ptr] = midX; pos[ptr + 1] = focalH; pos[ptr + 2] = midZ;
          col[ptr] = cr * outTop; col[ptr + 1] = cg * outTop; col[ptr + 2] = cb * outTop;
          ptr += 3;

          pos[ptr] = hitX; pos[ptr + 1] = 0.015; pos[ptr + 2] = hitZ;
          col[ptr] = cr * outBot; col[ptr + 1] = cg * outBot; col[ptr + 2] = cb * outBot;
          ptr += 3;
        }
      }
    }

    this.lines.geometry.attributes.position.needsUpdate = true;
    this.lines.geometry.attributes.color.needsUpdate = true;
  }

  dispose() {
    this.lines.geometry.dispose();
    this.lines.material.dispose();
  }
}

export class OpticalStudioScene {
  constructor(container, causticRenderer) {
    this.container = container;
    this.causticRenderer = causticRenderer;

    // Renderer (WebGL2 — tuned for rock-solid 60fps across retina & desktop displays)
    this.renderer = causticRenderer.renderer;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.transmissionResolutionScale = 0.5;

    // Scene & Studio Environment
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#05070b');
    this.scene.fog = new THREE.FogExp2('#05070b', 0.025);

    const envTex = createStudioEnvironment(this.renderer);
    this.scene.environment = envTex;

    // Camera — balanced studio perspective framing emitter cone, crystal slab & caustic table
    this.camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / container.clientHeight,
      0.1,
      80
    );
    this.camera.position.set(0.25, 5.2, 8.75);

    // OrbitControls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 1.48, 0.05);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 16.0;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minPolarAngle = 0.12;
    this.controls.update();

    // Sleek studio lighting with cyan/white rim grazing the beveled edges (no bloom clipping)
    const keyLight = new THREE.DirectionalLight(0xe4f1ff, 0.72);
    keyLight.position.set(2.2, 8.8, 2.8);
    this.scene.add(keyLight);

    const cyanRim = new THREE.DirectionalLight(0x67d8ff, 1.05);
    cyanRim.position.set(-5.8, 2.8, 4.2);
    this.scene.add(cyanRim);

    const whiteBevelRim = new THREE.DirectionalLight(0xeef7ff, 0.88);
    whiteBevelRim.position.set(5.6, 2.6, -4.4);
    this.scene.add(whiteBevelRim);

    const ambient = new THREE.AmbientLight(0x162236, 0.62);
    this.scene.add(ambient);

    // 1. Dark Slate Receiver Table (#05070b)
    const tableObj = createSlateTableMesh(causticRenderer.causticTarget.texture);
    this.tableMesh = tableObj.mesh;
    this.tableUniforms = tableObj.uniforms;
    this.scene.add(this.tableMesh);

    // 2. Thick Beveled 3D Crystal Glass Slab
    this.slabGroup = new THREE.Group();
    const slabGeo = buildBeveledSlabGeometry(SLAB_SIZE, SLAB_THICKNESS, 0.065, 95);

    this.slabShaderUniforms = {
      uHeightGradMap: { value: causticRenderer.heightGradTexture },
      uForgedScale: { value: 1.0 },
      uSlabSize: { value: SLAB_SIZE },
    };

    this.slabMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#f4faff'),
      transmission: 0.97,
      opacity: 1.0,
      transparent: false,
      ior: NOMINAL_IOR,
      thickness: 0.52,
      roughness: 0.03,
      metalness: 0.0,
      clearcoat: 0.92,
      clearcoatRoughness: 0.03,
      reflectivity: 0.95,
      specularIntensity: 0.95,
      specularColor: new THREE.Color('#e0f4ff'),
      attenuationColor: MATERIALS.GLASS.attenuationColor.clone(),
      attenuationDistance: 3.0,
      envMapIntensity: 1.08,
    });

    this.slabMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uHeightGradMap = this.slabShaderUniforms.uHeightGradMap;
      shader.uniforms.uForgedScale = this.slabShaderUniforms.uForgedScale;
      shader.uniforms.uSlabSize = this.slabShaderUniforms.uSlabSize;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        attribute float aIsTop;
        attribute vec2 aSlabUv;
        uniform sampler2D uHeightGradMap;
        uniform float uForgedScale;
        uniform float uSlabSize;
        ${CARRIER_GLSL}
        `
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        #include <beginnormal_vertex>
        if (aIsTop > 0.5) {
          vec4 hgS = texture2D(uHeightGradMap, aSlabUv);
          vec2 slabXZ = (aSlabUv - 0.5) * uSlabSize;
          float cMask = carrierEdgeMask(aSlabUv);
          vec2 cGrad = carrierGrad(slabXZ) * cMask;
          // Refined crystal surface relief normal perturbation
          float visScale = uForgedScale * 0.78;
          vec2 totGrad = (hgS.gb + cGrad) * visScale;
          objectNormal = normalize(vec3(-totGrad.x, 1.0, -totGrad.y));
        }
        `
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        if (aIsTop > 0.5) {
          vec4 hgPos = texture2D(uHeightGradMap, aSlabUv);
          vec2 slabXZPos = (aSlabUv - 0.5) * uSlabSize;
          float cMaskPos = carrierEdgeMask(aSlabUv);
          float dispY = (hgPos.r + carrierHeight(slabXZPos) * cMaskPos) * uForgedScale;
          transformed.y += dispY;
        }
        `
      );
    };

    this.slabMesh = new THREE.Mesh(slabGeo, this.slabMaterial);
    this.slabGroup.add(this.slabMesh);

    this.slabEdgeLines = buildBevelEdgeLines(SLAB_SIZE, SLAB_THICKNESS, 0.065);
    this.slabGroup.add(this.slabEdgeLines);

    this.scene.add(this.slabGroup);

    // 3. Soft Volumetric Spotlight Cone + Emitter
    this.spotlight = createSpotlightAssembly();
    this.scene.add(this.spotlight.group);

    // 4. Optional 3D Ray Bundle Visualizer
    this.rayBundle = new RayBundleVisualizer();
    this.scene.add(this.rayBundle.lines);

    // 5. Post-Processing: EffectComposer + UnrealBloomPass + OutputPass
    const rt = new THREE.WebGLRenderTarget(
      container.clientWidth,
      container.clientHeight,
      {
        type: THREE.HalfFloatType,
      }
    );
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(container.clientWidth, container.clientHeight),
      0.32, // subtle optical glow so only focused caustics bloom cleanly
      0.44,
      0.82
    );
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
  }

  applyMaterialPreset(matPreset) {
    this.slabMaterial.ior = matPreset.ior;
    this.slabMaterial.roughness = matPreset.roughness;
    this.slabMaterial.envMapIntensity = matPreset.envIntensity;
    this.slabMaterial.attenuationColor.copy(matPreset.attenuationColor);
    this.slabEdgeLines.material.color.copy(matPreset.edgeColor);
    this.slabEdgeLines.material.opacity = matPreset.id === 'DIAMOND' ? 0.46 : 0.34;
  }

  update(params, heightArray, elapsed) {
    // Position suspended crystal slab so its bottom face sits cleanly at y = focalHeight
    const slabCenterY = params.focalHeight + SLAB_THICKNESS * 0.5;
    this.slabGroup.position.y = slabCenterY;

    // Update GPU slab displacement scale to match forged material relief
    const forgedScale = params.reliefDepth * ((NOMINAL_IOR - 1.0) / Math.max(0.14, params.ior - 1.0));
    this.slabShaderUniforms.uForgedScale.value = forgedScale;

    // Position swinging overhead emitter + volumetric light cone
    const angle = params.lightAngleRad;
    const armRadius = this.spotlight.coneLength;
    const slabTopY = params.focalHeight + SLAB_THICKNESS;
    const lampX = -Math.sin(angle) * armRadius;
    const lampY = slabTopY + Math.cos(angle) * armRadius;
    this.spotlight.group.position.set(lampX, lampY, 0);
    // Point cone straight along incident beam direction (sin(angle), -cos(angle), 0)
    this.spotlight.group.rotation.z = angle;

    // Subtle table shader uniform updates
    this.tableUniforms.uLightAngleRad.value = angle;
    this.tableUniforms.uFocalHeight.value = params.focalHeight;
    this.tableUniforms.uTime.value = elapsed;

    // Update 3D Ray Bundle if enabled
    this.rayBundle.lines.visible = params.showRays;
    if (params.showRays) {
      this.rayBundle.update(heightArray, params, this.spotlight.group.position);
    }

    this.controls.update();
  }

  render() {
    this.composer.render();
  }

  resize(width, height) {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  }
}
