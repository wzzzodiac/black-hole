import { createBlackHoleRenderer } from './black-hole-renderer.js?v=orbit-2';

const $ = id => document.getElementById(id);
const host = $('scene');
const mode = $('mode');
const quality = $('quality');
// Auto can use the first three levels. Manual Lite only adjusts resolution.
const levels = [
  { quality: 'lite', renderScale: 0.75 },
  { quality: 'lite', renderScale: 1 },
  { quality: 'balanced', renderScale: 1 },
  { quality: 'ultra', renderScale: 1 }
];
const ceiling = { auto: 2, lite: 1, balanced: 2, ultra: 3 };
let level = ceiling[quality.value];
const recoveryWindows = [6, 6];
const reference = { approach: 0, inclination: 81, azimuth: 0 };
const camera = { ...reference };
const cameraKeys = Object.keys(camera);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const staticView = () => mode.value !== 'cinematic' && !auto;
let renderer, observer, raf = 0, previous = 0, time = 0;
let paused = reducedMotion.matches, auto = false, phase = 0, origin;
let frames = 0, sampleStart = null, slowSamples = 0, fastSamples = 0;
let failed = false;

function syncCamera() {
  // Keep the continuous camera independent of slider rounding.
  for (const key of cameraKeys) {
    const value = Math.round(camera[key]);
    const text = value + (key === 'approach' ? '%' : '°');
    const output = $(key + 'Value');
    if (output.value !== text) output.value = text;
    const step = key === 'approach' ? Math.round(camera[key] * 10) / 10 : value;
    if ($(key).valueAsNumber !== step) $(key).value = String(step);
  }
  const stage = camera.approach < 35 ? '01 / DISTANT OBSERVER' : camera.approach < 75 ? '02 / GRAVITATIONAL CAPTURE' : '03 / HORIZON APPROACH';
  if ($('distanceReadout').textContent !== stage) $('distanceReadout').textContent = stage;
}
function syncDisk() {
  $('brightness').disabled = mode.value !== 'cinematic';
  $('brightnessValue').value = $('brightness').disabled ? 'Off' : ($('brightness').valueAsNumber / 100).toFixed(2) + '×';
}
function render() {
  if (!renderer || document.hidden) return;
  renderer.render({ time, approach: camera.approach / 100,
    brightness: Math.max(0, ($('brightness').valueAsNumber - 60) / 200),
    inclination: camera.inclination, azimuth: camera.azimuth * Math.PI / 180, mode: mode.value });
}
function showPerformance(fps) {
  const profile = levels[level].quality;
  const name = profile[0].toUpperCase() + profile.slice(1);
  const label = (quality.value === 'auto' ? 'Auto · ' : '') + name + (level === 0 ? ' 75%' : '');
  const info = renderer?.info;
  const stats = staticView() ? 'Render on input' : paused ? 'Frame held / GPU idle' :
    fps == null ? 'Measuring FPS' : `${Math.round(fps)} FPS / ${info.width} × ${info.height}`;
  $('fpsReadout').textContent = `${label} / ${stats}`;
}
function resetSamples() {
  sampleStart = null;
  frames = slowSamples = fastSamples = 0;
}
function adaptQuality(now) {
  if (sampleStart === null) { sampleStart = now; return false; }
  frames++;
  const elapsed = now - sampleStart;
  if (elapsed < 1200) return false;
  const fps = frames * 1000 / elapsed;
  sampleStart = now; frames = 0;
  showPerformance(fps);
  if (quality.value !== 'auto' && quality.value !== 'lite') return false;
  slowSamples = level > 0 && fps < (level === 2 ? 32 : 30) ? slowSamples + 1 : 0;
  fastSamples = level < ceiling[quality.value] && fps >= 55 ? fastSamples + 1 : 0;
  if (slowSamples >= 2) {
    level--;
  } else if (fastSamples && fastSamples >= recoveryWindows[level]) {
    // A failed upgrade must earn a longer run of smooth frames before retrying.
    recoveryWindows[level] = Math.min(60, recoveryWindows[level] * 4);
    level++;
  } else return false;
  return true;
}
function resize() {
  if (!renderer) return;
  resetSamples();
  renderer.resize(host.clientWidth, host.clientHeight, {
    pixelRatio: window.devicePixelRatio || 1,
    ...levels[level]
  });
  showPerformance();
  render();
}
function schedule() {
  cancelAnimationFrame(raf); raf = 0; previous = 0; resetSamples();
  if (!paused && !staticView() && !document.hidden && renderer && !renderer.info.lost) raf = requestAnimationFrame(tick);
}
function tick(now) {
  raf = 0;
  // An interrupted frame stream is not a sustained performance sample.
  if (previous && now - previous > 1000) { previous = 0; resetSamples(); }
  const dt = previous ? Math.min(0.05, (now - previous) / 1000) : 0;
  previous = now; time += dt;
  if (auto) {
    // Same 18.2 s travel time, with zero speed at both turns.
    phase += dt * Math.PI * 0.055;
    camera.approach = 50 * (1 - Math.cos(phase));
    const travel = (camera.approach - origin.approach) / 100;
    camera.azimuth = wrap(origin.azimuth + 24 * travel);
    // Cross the disk while still outside its luminous edge on the default route.
    const tiltProgress = (1 - origin.approach / 100) ** 1.55 - (1 - camera.approach / 100) ** 1.55;
    camera.inclination = clampTilt(origin.inclination + origin.tilt * tiltProgress);
    syncCamera();
  }
  if (adaptQuality(now)) resize();
  else render();
  if (!paused && !staticView() && !document.hidden && !renderer.info.lost) raf = requestAnimationFrame(tick);
}
function syncTransport() {
  $('autoButton').setAttribute('aria-pressed', String(auto));
  $('autoButton').textContent = auto ? 'Auto approach / on' : 'Auto approach ↗';
  $('pauseButton').setAttribute('aria-pressed', String(paused));
  $('pauseButton').textContent = paused ? 'Resume' : 'Pause';
  $('pauseButton').disabled = staticView();
  $('motionReadout').textContent = staticView() ? 'STILL' : paused ? 'HELD' : 'LIVE';
  showPerformance();
}
function showError(message) {
  $('sceneError').hidden = false; $('sceneError').textContent = message;
  $('statusBox').textContent = message;
}
function initialize() {
  try {
    renderer = createBlackHoleRenderer({ onStatus(status) {
      if (status === 'lost') { showError('Graphics context lost. Waiting for the browser to restore it.'); schedule(); }
      else { $('sceneError').hidden = true; $('statusBox').textContent = 'Graphics context restored'; resize(); schedule(); }
    } });
    // A fast one-finger orbit can trigger a browser fling that eats the next
    // tap. Keep pinch zoom available and leave touches outside the view alone.
    renderer.canvas.addEventListener('touchmove', event => {
      if (event.touches.length === 1 && event.cancelable) event.preventDefault();
    }, { passive: false });
    host.prepend(renderer.canvas);
    observer = new ResizeObserver(resize); observer.observe(host);
    resize(); schedule();
  } catch (error) {
    failed = true;
    showError('WebGL is unavailable. Enable hardware acceleration or try a WebGL-capable browser.');
    $('fpsReadout').textContent = 'WEBGL UNAVAILABLE';
    document.querySelectorAll('.console input, .console button, .console select, #fullscreenButton').forEach(el => { el.disabled = true; });
    host.removeAttribute('tabindex');
    host.style.touchAction = 'auto';
  }
}
const wrap = angle => ((angle % 360) + 360) % 360;
const clampTilt = angle => Math.max(0, Math.min(180, angle));
function manualCamera() {
  if (auto) { auto = false; syncTransport(); schedule(); }
  syncCamera();
  if (paused || staticView()) render();
}
for (const key of cameraKeys) {
  $(key).addEventListener('input', () => {
    camera[key] = $(key).valueAsNumber;
    manualCamera();
  });
}
$('brightness').addEventListener('input', () => { syncDisk(); if (paused) render(); });
mode.addEventListener('change', () => {
  syncDisk(); syncTransport(); schedule();
  if (paused || staticView()) render();
});
quality.addEventListener('change', () => {
  level = ceiling[quality.value];
  recoveryWindows.fill(6);
  $('statusBox').textContent = '';
  resize();
});
$('autoButton').addEventListener('click', () => {
  auto = !auto;
  if (auto) {
    origin = { ...camera, tilt: camera.inclination <= 90 ? 23 : -23 };
    phase = Math.acos(1 - camera.approach / 50);
    paused = false;
  }
  syncTransport(); schedule();
});
$('pauseButton').addEventListener('click', () => { paused = !paused; syncTransport(); schedule(); });
$('resetButton').addEventListener('click', () => {
  Object.assign(camera, reference);
  $('brightness').value = '135'; mode.value = 'cinematic';
  auto = false; time = 0; paused = reducedMotion.matches;
  syncCamera(); syncDisk(); syncTransport(); render(); schedule();
  $('statusBox').textContent = 'Reference view restored';
});

let drag;
host.addEventListener('pointerdown', event => {
  if (!renderer || !event.isPrimary || event.button !== 0 || event.target !== renderer.canvas) return;
  host.focus({ preventScroll: true });
  host.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  host.classList.add('dragging');
});
host.addEventListener('pointermove', event => {
  if (immersive) revealExit();
  if (event.pointerId !== drag?.id) return;
  const scale = 180 / Math.min(host.clientWidth, host.clientHeight);
  camera.azimuth = wrap(camera.azimuth + (drag.x - event.clientX) * scale);
  camera.inclination = clampTilt(camera.inclination + (event.clientY - drag.y) * scale);
  drag.x = event.clientX; drag.y = event.clientY;
  manualCamera();
});
host.addEventListener('lostpointercapture', event => {
  if (event.pointerId === drag?.id) { drag = null; host.classList.remove('dragging'); }
});
host.addEventListener('keydown', event => {
  if (event.key === 'Escape' && immersive) { exitView(); return; }
  if (event.target !== host || event.altKey || event.ctrlKey || event.metaKey) return;
  const step = event.shiftKey ? 10 : 2;
  switch (event.key) {
    case 'ArrowLeft': camera.azimuth = wrap(camera.azimuth - step); break;
    case 'ArrowRight': camera.azimuth = wrap(camera.azimuth + step); break;
    case 'ArrowUp': camera.inclination = clampTilt(camera.inclination - step); break;
    case 'ArrowDown': camera.inclination = clampTilt(camera.inclination + step); break;
    case ' ': event.preventDefault(); if (!event.repeat) $('pauseButton').click(); return;
    case 'f': case 'F': if (!event.repeat) immersive ? exitView() : enterView(); return;
    default: return;
  }
  event.preventDefault();
  manualCamera();
});

// Keep only the canvas and a transient exit affordance in full screen.
const exitButton = $('exitFullscreenButton');
let immersive = false, hideTimer;
function revealExit() {
  host.classList.remove('idle');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => host.classList.add('idle'), 1800);
}
function setView(active) {
  immersive = active;
  document.body.classList.toggle('immersive', active);
  exitButton.hidden = !active;
  if (active) revealExit();
  else { clearTimeout(hideTimer); host.classList.remove('idle'); }
  (active ? host : $('fullscreenButton')).focus({ preventScroll: true });
}
async function enterView() {
  if (document.fullscreenEnabled && host.requestFullscreen) {
    try { await host.requestFullscreen(); return; }
    catch { /* Use the viewport on browsers that restrict full screen. */ }
  }
  setView(true);
}
function exitView() {
  if (document.fullscreenElement === host) document.exitFullscreen().catch(() => {});
  else setView(false);
}
document.addEventListener('fullscreenchange', () => setView(document.fullscreenElement === host));
host.addEventListener('pointerdown', () => { if (immersive) revealExit(); });
$('fullscreenButton').addEventListener('click', enterView);
exitButton.addEventListener('click', exitView);
document.addEventListener('visibilitychange', () => {
  schedule();
  if (!document.hidden && (paused || staticView())) resize();
});
window.addEventListener('resize', resize);
reducedMotion.addEventListener('change', event => { if (event.matches) { paused = true; syncTransport(); schedule(); } });
window.addEventListener('pagehide', event => {
  cancelAnimationFrame(raf);
  if (!event.persisted) { observer?.disconnect(); renderer?.dispose(); }
});
window.addEventListener('pageshow', event => { if (event.persisted && !failed) { resize(); schedule(); } });
syncCamera(); syncDisk(); syncTransport(); initialize();
