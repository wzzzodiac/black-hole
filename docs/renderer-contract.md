# V1 renderer contract

`black-hole-renderer.js` is the source of truth. Keep `light-paths.js` and `sky.js` beside it. V2, its WGSL kernel and vendor files are independent and unchanged.

```js
import { createBlackHoleRenderer } from './black-hole-renderer.js';
const view = createBlackHoleRenderer({ canvas, onStatus });
view.resize(widthCSS, heightCSS, { pixelRatio: devicePixelRatio, quality: 'balanced' });
view.render({ time: 12, approach: 0.5, brightness: 0.375, inclination: 81,
              azimuth: 0, mode: 'cinematic',
              dive: 0, exposure: 1 });
view.dispose();
```

The optional canvas is caller-owned. `onStatus` receives `lost` / `restored`; restore requires a new render. Creation throws if WebGL cannot initialize. The lab displays an explanatory fallback; No Hope keeps its original Canvas 2D renderer.

| Parameter | Units / range | Default |
| --- | --- | --- |
| `time` | Absolute simulation seconds, finite, nonnegative | 0 |
| `approach` | Normalized approach, 0–1 | 0 |
| `brightness` | Linear emission, 0–2 | 0.375 |
| `inclination` | Degrees, 0–180 with 90 edge-on | 81 |
| `azimuth` | Radians, wrapped per turn | 0 |
| `mode` | `cinematic`, `lens` or `grid` | `cinematic` |
| `dive` | Additional approach depth, 0–6 | 0 |
| `exposure` | Pre-tone-map multiplier, 0–1.5 | 1 |

The lab preserves its old brightness mapping: `(sliderValue - 60) / 200`, so the visible 0.60× endpoint means zero disk emission. This legacy relative scale is not a photometric measurement. Invalid numeric inputs use defaults; out-of-range finite inputs are clamped.

`resize` accepts CSS dimensions. Quality bounds the requested device pixel ratio **and** total drawing-buffer area:

| Quality | Maximum DPR | Maximum pixels |
| --- | ---: | ---: |
| Lite | 0.90 | 600,000 |
| Balanced | 1.25 | 1,400,000 |
| Ultra | 2 | 3,000,000 |

Use `lite`, `balanced` or `ultra` in `resize`. The legacy values `low` and `high` map to Lite and Ultra. The effective profile is available in `view.info.quality`. Only Lite accepts a `renderScale` from 0.75 to 1, applied to each dimension after the caps. Pixel counts are approximate because the dimensions round to whole pixels.

The lab's Auto setting starts in Balanced. It samples 1.2-second windows during animation. Two consecutive windows below 32 FPS select Lite. Two more below 30 FPS reduce Lite to 75% per axis. Manual Lite only adjusts between the two Lite resolutions. Recovery requires six consecutive windows at 55 FPS or more, then 24 and 60 for later retries of the same step. A manual selection resets the counters. Pauses, hidden tabs and resizes invalidate partial samples.

The GPU module does not query controls, attach to a host, observe layout, schedule frames, read the clock or change visibility. The caller owns all of those. `render` returns false after disposal or during context loss. `info` exposes revision, buffer dimensions, submitted frame count, context-loss and disposal state. `dispose` is idempotent and releases geometry, material, renderer and context.

The lab keeps a simulation clock, stops on pause/hidden tabs, honors reduced motion initially, and resumes safely after a persisted page restore. No Hope renders on the game's existing draw call and derives time from `state.elapsed`; it does not start a second animation loop. Its adapter reduces quality after sustained slow frame intervals, caps exposure at 0.76 and uses `dive: 3`.

## V1 orbital renderer

The camera moves radially with a fixed 40° vertical field of view. The default automatic path changes both inclination and azimuth. Manual camera input stops the path. A small grazing-angle floor regularizes the exactly edge-on view.

At creation, `light-paths.js` integrates the Schwarzschild null orbit equation in the ray plane, with Schwarzschild radius set to one. A 1536 × 512 RGBA8 texture stores inverse radius and escape angle. Impact samples cluster around the critical value. The fragment shader accounts for the finite observer distance, maps the escaped direction to the procedural sky and samples at most three equatorial crossings. The disk uses two staggered shear cycles, an artistic velocity-dependent color and brightness and a filtered rim. Balanced and Ultra use a second pass with mip levels of a highlight mask for glow.

Lite keeps the same ray table, camera and two primary disk crossings. It reuses the noise texture for fine dust and samples one star layer and three noise bands per shear phase. Local spill and tone mapping run in the same pass, avoiding the offscreen color buffer and bloom pass. Lens only and Grid remain available.

This is a cinematic approximation. Important limits include the finite angular table, thin disk, no spin or light travel delay, stylized emission and finite resolution near the critical curve. The close approach stays outside the horizon. For background reading see [Bruneton on real-time rendering](https://arxiv.org/abs/2010.08735) and [NASA's accretion disk visualization](https://svs.gsfc.nasa.gov/14619/).

## No Hope

Space Ship retains its independent static copy of the previous V1. This revision changes the module dependencies, projection and exposure response. Updating the game would require a separate integration review. There is no cross-repository runtime dependency.
