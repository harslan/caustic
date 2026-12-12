# CAUSTIC

**Pure-code, zero-asset, 60fps Three.js + WebGL2 interactive optical caustic lens forge.**

CAUSTIC solves the inverse caustic lens problem in real time inside your browser—sculpting a thick, beveled 3D crystal slab whose surface refracts light through exact 2-interface Snell's Law into focused words, symbols, or freehand drawings on a dark slate optical bench.

**[Launch Live Demo →](https://harslan.github.io/caustic/)**

---

## How It Works

- **128×128 SOR Poisson Optimal-Transport Solver ([`src/solver.js`](src/solver.js))**
  Rasterizes live typed text, procedural optical presets (`EYE`, `ECLIPSE`, `SPIRAL`), or freehand HUD sketches, then solves a 180-iteration Gauss-Seidel SOR Poisson transport loop with a 2D Hessian eigenvalue Jacobian guard so rays converge crisply onto strokes without fold-over pinching. Target switches morph smoothly via critically damped liquid-mercury spring interpolation.
- **WebGL2 Additive Photon-Splatting ([`src/caustics.js`](src/caustics.js))**
  Traces **196.6K RGB photons/frame** (`256×256×3`) through sculpted top and bottom crystal surfaces using exact 3D Snell refraction, real chromatic R/G/B refractive index offsets, and dual-surface internal parallax waves that organically dissolve focused caustics into shimmering liquid light when illuminated off-axis.
- **3D Optical Studio & Post-Processing ([`src/scene.js`](src/scene.js))**
  Suspended thick beveled crystal slab (`MeshPhysicalMaterial` with GPU top-surface displacement, polished `0.03` roughness, `0.92` clearcoat, and a smooth procedural spherical studio PMREM environment), swinging volumetric spotlight cone, optional 3D RGB `RAY BUNDLE` visualizer, and `EffectComposer` + `UnrealBloomPass`.

---

## Controls

| Control | Description |
| --- | --- |
| **Target Presets** | Switch between `TEXT` (live typed), `EYE`, `ECLIPSE`, `SPIRAL`, and `DRAW` (mini freehand brush canvas inside the HUD). |
| **Crystal Material (IOR)** | `WATER (1.33)`, `GLASS (1.52)`, `SAPPHIRE (1.77)`, `DIAMOND (2.42)` — updates slab refraction, dispersion fire, and forged relief depth. |
| **Optical Bench Sliders** | Adjust `Light Angle` (`-35°` to `+35°`), `Focal Height`, `Dispersion`, and `Relief Depth` in real time. |
| **`RAY BUNDLE`** | Toggle 3D chromatic R/G/B light rays refracting from the emitter through the crystal slab onto the slate table. |
| **`AUTO DEMO`** | Runs a 15-second cubic-bezier choreographed sequence (`EYE` off-axis → `0°` focus lock → `DIAMOND` + `RAY BUNDLE` orbit → liquid-mercury morph to `"PURE CODE"` → focal-lift dissolve). |
| **`H` Key** | Toggle HUD visibility for clean full-screen viewing or screen recording. |
| **Mouse / Trackpad** | Drag to orbit the optical bench, scroll to zoom. |

---

## Local Development

```bash
npm install
npm run dev
```

Build for production (configured with `base: './'` for static/GitHub Pages hosting):

```bash
npm run build
npm run preview
```

---

## License

[MIT](LICENSE)
