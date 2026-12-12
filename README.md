# Black Hole // Gravitational Lensing Lab

A browser black-hole lab with two independent renderers.

## Version 1 — Cinematic

Open `v1.html` or choose V1 from the launcher. The Three.js / WebGL 2 lab renders
a procedural sky and a luminous disk along curved rays. A small lookup table
is built locally during startup. No external images or services are required.

- Drag or focus the view and use the arrow keys to orbit. Hold Shift for larger steps.
- Try **Auto approach** from Reset to cross the disk plane. Drag or use a camera slider to take over.
- **Lens only** isolates the distorted star field. **Grid** shows the paths across a segmented disk and sky.
- Press F for full screen and Space to pause or resume animation. Static views redraw on input.
- **Auto** starts in Balanced and adapts to sustained changes in frame rate. **Lite** uses a single drawing pass and may lower its resolution. **Balanced** and **Ultra** retain full shading at different resolution limits.
- Adjust disk emission independently. Reduced motion starts paused.

## Version 2 — WebGPU geodesic beta

V2 is a separate clean-room **WebGPU + WGSL compute** experiment. Its architecture is inspired by the public [`kavan010/black_hole`](https://github.com/kavan010/black_hole) project: launch one light ray per output pixel, integrate the trajectory on the GPU, test event-horizon capture, test equatorial accretion-disk crossings, and shade escaped rays as background light.

The upstream project is a native C++17 / OpenGL 4.3 application using GLFW/GLEW and a GLSL compute shader. That code cannot run directly on GitHub Pages/WebGPU. The V2 implementation therefore rewrites the approach independently for the browser in JavaScript + WGSL. No upstream source code is copied into this repository.

### V2 beta pipeline

```text
browser camera
    ↓
WebGPU compute dispatch
    ↓
one invocation per output pixel
    ↓
RK4 curved-light-path integration
    ├─ event horizon → black
    ├─ equatorial disk crossing → emitted disk color
    └─ escape → procedural star background
    ↓
storage texture
    ↓
fullscreen WebGPU presentation pass
```

The beta uses dimensionless units with `r_s = 1` and a Schwarzschild-inspired null-ray bending equation. It is intentionally lower resolution and lower step count than an offline scientific renderer so it can remain interactive in a browser. It is not a research-grade GR solver.

### V2 controls

- **Approach** — exponentially moves the camera toward the event-horizon neighborhood.
- **Camera elevation** — changes the actual camera geometry; the disk itself is not manually deformed.
- **Disk emission** — scales disk radiance.
- **Geodesic budget** — increases/decreases integration steps per ray.
- **Drag viewport** — orbit camera around the black hole.
- **Mouse wheel** — adjust approach.
- **Auto approach** — continuously traverses the full approach range using reduced interactive resolution/steps.
- **Refine frame** — forces a higher-step render; stopping auto approach also refines automatically.

V2 requires a browser/device with WebGPU support. If WebGPU is unavailable, V1 remains usable.

## Files

```text
index.html     version selector
v1.html        V1 observation console
main-v12.js    V1 lab controller
black-hole-renderer.js V1 lens, disk and compositing passes
light-paths.js V1 numerical lookup table
sky.js         V1 procedural sky GLSL
v1.css         V1 controls and immersive view
v2.html        V2 beta page
v2.js          WebGPU/WGSL geodesic renderer
style.css      shared UI styling
```

## Status

- **V1:** orbital camera and lensing update, local preview.
- **V2:** beta 0.2 — geodesic rendering plus adaptive continuous motion; visual/physics refinement can continue from here.

## Visual review and local preview

Run `python -m http.server 8000 --bind 127.0.0.1` from this repository, then open
[the lab](http://127.0.0.1:8000/v1.html) or [the previous V1 comparison](http://127.0.0.1:8000/docs/review.html).
No build, package install or external services are required. Do not use `file://` for ES modules.

See the [renderer contract](docs/renderer-contract.md) for the current model and limitations.
The [October visual review](docs/visual-review.md) documents the previous renderer at `42fd046`.
