import * as THREE from './vendor/three.module.js';
import { buildPaths, columns, rows, critical, span } from './light-paths.js';
import { skyGLSL } from './sky.js?v=orbit-2';

export const RENDERER_REVISION = 'v1-orbit-2';
const vertexShader = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const toneMapping = /* glsl */`
  uniform float uExposure;
  vec4 displayColor(vec3 col) {
    col *= 1. - .32*smoothstep(.45,1.4,length(vUv*2.-1.));
    col = 1.-exp(-col*uExposure);
    return vec4(pow(col,vec3(.454545)),1.);
  }
`;
const fragmentShader = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform float uTime, uApproach, uBrightness, uInclination, uDive, uAzimuth;
  uniform int uMode;
  uniform vec2 uResolution;
  uniform sampler2D uPaths, uNoise;
  const float PI_ = 3.14159265359;
  const float BC = ${critical};
  ${skyGLSL}
#ifdef LITE
  ${toneMapping}
#endif

  float unpack16(vec2 c) { return dot(c, vec2(256.0,1.0)) / 257.0; }
  vec4 path(float x, float phi) {
    return textureLod(uPaths, vec2(x, (phi * ${(rows - 1)/span} + 0.5) / ${rows}.0), 0.0);
  }
  // Integrate only the small arc between infinity and the observer.
  // Three-point Gauss-Legendre on u in [0,1/distance].
  float observerAngle(float d, float b) {
    vec3 u = vec3(0.1127016654, 0.5, 0.8872983346) / d;
    vec3 f = inversesqrt(max(vec3(0.0001), 1.0 - b*b*u*u*(1.0-u)));
    return (b / d) * dot(f, vec3(5.,8.,5.)) / 18.;
  }
  float lineAA(float n, float w) {
    float edge = abs(fract(n + 0.5) - 0.5);
    return (1.0-smoothstep(0.0, max(0.005, w*1.35), edge)) * (1.-smoothstep(.16,.62,w));
  }
  vec3 gridSky(vec3 s) {
    vec2 g = vec2(atan(s.z,s.x)*12./PI_,asin(clamp(s.y,-1.,1.))*12./PI_);
    vec2 w = fwidth(g);
    vec3 tint = mix(vec3(.28,.50,.92), vec3(.24,.83,.80), smoothstep(-.02,.02,s.y));
    return tint*(.008 + .29*max(lineAA(g.x,w.x),lineAA(g.y,w.y)));
  }
  // Smooth random lattice. Coordinates expressed in texels; lod controls
  // radial detail without taking derivatives across the azimuth seam.
  float cloud(vec2 p, float footprint) {
    vec2 f = fract(p);
    vec2 st = floor(p)+f*f*(3.-2.*f);
    return textureLod(uNoise,(st+.5)/256.,log2(max(1., footprint))).r;
  }
  float current(float lr, float angle, float speed, float phase, float w) {
    float cycle = fract(uTime / 10. + phase);
    // Reset each sheared field only while its contribution is zero.
    float turn = angle - .115*uTime - (speed-.115)*(cycle-.5)*10.;
    vec2 dir = vec2(cos(turn),sin(turn));
    float base = lr + 7.7*phase;
    float swell = cloud(dir*2.7 + base*vec2(4.,2.),w*5.);
    float fold = cloud(dir*4. + vec2(base*14.+swell*2.,base*2.),w*14.);
    float stream = base + .023*swell + .014*fold;
    float ribbons = cloud(dir*5.2 + vec2(stream*51.,base*7.),w*51.);
#ifdef LITE
    // Keep both shear phases continuous, but fold the two finest bands into the mean.
    float mass = .26*swell + .30*fold + .27*ribbons + .085;
#else
    float silk = cloud(dir*9. + vec2(stream*134.+ribbons*2.,base*23.),w*134.);
    float fine = cloud(dir*16. + vec2(stream*317.+silk*2.,base*37.),w*317.);
    float mass = .26*swell + .30*fold + .27*ribbons + .115*silk + .055*fine;
#endif
    float blend = sin(PI_*cycle);
    return blend*blend*mass;
  }
  // Each image queries the same material at the ray's actual plane crossing.
  vec4 plasma(float invR, vec3 hit, float speedLOS, float w, float order) {
    if (invR < .085 || invR > .385) return vec4(0.);
    float r = 1./invR;
    float angle = atan(hit.z,hit.x);
    float lr = log(r / 3.);
    float mask = smoothstep(2.72,3.16,r) * (1.-smoothstep(7.5,11.4,r));
    if (uMode == 2) {
      float sectors = angle*12./PI_;
      float line = max(lineAA(r*1.5,w*r*1.5),lineAA(sectors, .025 + w*1.6));
      vec3 sector = .42+.36*cos(3.*angle+vec3(0.,2.1,4.2));
      return vec4(mix(sector,vec3(1.),line)*(.78+.22*cos(r*9.42478)),mask);
    }
    float speed = .37*pow(3./r,1.5);
    float mass = current(lr,angle,speed,0.,w) + current(lr,angle,speed,.5,w);
    float heat = exp(-1.63*max(0.,lr));
    float boost = speedLOS * sqrt(3./r);
    float temp = clamp(heat*.86 + .58*(mass-.42) + .13*boost,0.,1.);
    vec3 flame = mix(vec3(1.,.092,.015),vec3(1.,.45,.105),smoothstep(.08,.62,temp));
    flame = mix(flame,vec3(1.,.89,.63),smoothstep(.56,1.,temp));
    float density = exp2(5.2*(mass-.5));
    float emission = uBrightness * 6.8 * pow(heat,1.97) * density * exp(1.56*boost);
    float opacity = mask * smoothstep(.08,.515,mass+.17*heat) * smoothstep(0.,.05,uBrightness);
    return vec4(flame * emission * order, opacity);
  }
  void main() {
    vec2 screen = 2.*vUv-1.;
    float aspect = uResolution.x/uResolution.y;
    screen.x *= aspect;
    vec2 q = mat2(.981627,-.190809,.190809,.981627)*screen;
    float len = max(1e-6,length(q));
    float farD = max(21.8, 33.5 / aspect);
    float nearD = max(3.2, 5.85 - uDive*.42);
    float d = exp(mix(log(farD),log(nearD),uApproach));
    float incl = radians(uInclination);
    float ci = cos(incl);
    // A very small grazing angle avoids the degenerate coplanar ray.
    float grazing = max(.002, 2.8/uResolution.y);
    ci = abs(ci)<grazing ? (ci>0.000001 ? grazing : -grazing) : ci;
    float si = sqrt(max(0.,1.-ci*ci));
    vec3 radial = vec3(sin(uAzimuth),0.,cos(uAzimuth));
    vec3 eye = radial*si + vec3(0.,ci,0.);
    vec3 right = vec3(radial.z,0.,-radial.x);
    vec3 tangent = (right*q.x + cross(eye,right)*q.y)/len;
    float slope = len*.363970234;
    float b = d*slope*inversesqrt((1.+slope*slope)*(1.-1./d));
    float rel = b / BC;
    float x = .5+.5*(rel<1. ? -sqrt(max(0.,1.-rel)) : sqrt(max(0.,log(rel)/4.8)));
    float start = observerAngle(d,b);
    float end = unpack16(path(x,0.).ba)*${span}.0 - start;
    vec3 dir = eye*cos(end) + tangent*sin(end);
    float db = max(fwidth(b),.0001);
    float escaped = smoothstep(BC-.5*db,BC+.5*db,b);
    vec3 bg = uMode == 2 ? gridSky(dir) : sky(dir);
    vec3 col = bg*escaped;
    if (uMode != 1) {
      float first = atan(abs(ci), -sign(ci)*tangent.y);
      vec3 hit = eye*cos(first)+tangent*sin(first);
      float los = dot(cross(eye,tangent),vec3(0.,1.,0.));
      float u0 = unpack16(path(x,start+first).rg);
      float u1 = unpack16(path(x,start+first+PI_).rg);
#ifndef LITE
      float u2 = unpack16(path(x,start+first+2.*PI_).rg);
      vec4 back = plasma(u2,hit,los,fwidth(u2)/max(.08,u2),.62);
      // Resolve the high-order image into a smooth line when it is narrower
      // than a pixel. Only the near crossing can obscure the photon rim.
      float resolved = 1.-smoothstep(.004,.024,db);
      col = mix(col,back.rgb,back.a*resolved);
#endif
      vec4 arc = plasma(u1,-hit,los,fwidth(u1)/max(.08,u1),.85);
      vec4 front = plasma(u0,hit,los,fwidth(u0)/max(.08,u0),1.);
      col = mix(col,arc.rgb,arc.a*(1.-smoothstep(.085,.29,fwidth(u1))));
      float rimWidth = max(.0045,length(vec2(dFdx(b),dFdy(b)))*.83);
      float ring = exp(-pow(abs(b-BC)/rimWidth,2.))*.010/rimWidth;
      if(uMode == 0) col += vec3(1.,.66,.31)*ring*uBrightness*3.1*(1.+.45*los);
      col = mix(col,front.rgb,front.a);
    }
#ifdef LITE
    // Local light spill instead of a mipmapped HDR buffer and second pass.
    if (uMode == 0) {
      float halo = exp(-abs(rel-1.)*20.);
      col += vec3(.085,.034,.011) * (halo*uBrightness + smoothstep(.3,2.,col.r));
    }
    gl_FragColor = displayColor(col);
#else
    // Logarithmic encoding retains dark nebulae and HDR headroom on RGBA8.
    float peak = max(col.r,max(col.g,col.b));
    gl_FragColor = vec4(log2(1.+12.*sqrt(clamp(col,0.,16.)))/log2(49.),smoothstep(.64,5.,peak));
#endif
  }
`;

const finishShader = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uScene;
  uniform vec2 uResolution;
  ${toneMapping}
  uniform int uMode;
  float glare(float level) {
    vec2 p = exp2(level)*.62/uResolution;
    return .25*(textureLod(uScene,vUv+p,level).a + textureLod(uScene,vUv-p,level).a
         + textureLod(uScene,vUv+vec2(p.x,-p.y),level).a + textureLod(uScene,vUv+vec2(-p.x,p.y),level).a);
  }
  void main() {
    vec3 rgb = textureLod(uScene,vUv,0.).rgb;
    rgb = (exp2(rgb*log2(49.))-1.)/12.;
    vec3 col = rgb*rgb;
    if (uMode == 0) {
      float level = max(1.,log2(uResolution.y/120.));
      float bloom = .32*glare(level) + .28*glare(level+1.6) + .24*glare(level+3.) + .16*glare(level+4.);
      float spill = .09 + .91*smoothstep(0.,.004,max(col.r,col.b));
      col += vec3(.48,.202,.063)*bloom*spill;
    }
    gl_FragColor = displayColor(col);
  }
`;

const finite = (value, fallback, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const budgets = { lite: [0.9, 600000], balanced: [1.25, 1400000], ultra: [2, 3000000] };

export function createBlackHoleRenderer({ canvas, onStatus = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const paths = new THREE.DataTexture(buildPaths(), columns, rows, THREE.RGBAFormat);
  paths.magFilter = paths.minFilter = THREE.LinearFilter;
  paths.needsUpdate = true;
  const samples = new Uint8Array(256 * 256);
  let seed = 19312;
  for (let i=0; i<samples.length; ++i) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    samples[i] = seed >>> 24;
  }
  const noise = new THREE.DataTexture(samples, 256, 256, THREE.RedFormat);
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.needsUpdate = true;
  const target = new THREE.WebGLRenderTarget(1,1,{
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter
  });
  const uniforms = {
    uPaths: { value: paths }, uNoise: { value: noise }, uScene: { value: target.texture },
    uAzimuth: { value: 0 }, uMode: { value: 0 },
    uTime: { value: 0 }, uApproach: { value: 0 }, uBrightness: { value: 0.375 },
    uInclination: { value: 81 }, uDive: { value: 0 }, uExposure: { value: 1 },
    uResolution: { value: new THREE.Vector2(1, 1) }
  };
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geometry = new THREE.PlaneGeometry(2, 2);
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false });
  const lite = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, defines: { LITE: 1 }, depthTest: false, depthWrite: false });
  let profile = 'balanced';
  const finish = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader: finishShader, depthTest: false, depthWrite: false });
  const quad = new THREE.Mesh(geometry, material);
  scene.add(quad);
  let disposed = false, lost = false, frames = 0;
  const element = renderer.domElement;
  function contextLost(event) { event.preventDefault(); lost = true; onStatus('lost'); }
  function contextRestored() { lost = false; onStatus('restored'); }
  element.addEventListener('webglcontextlost', contextLost);
  element.addEventListener('webglcontextrestored', contextRestored);
  return {
    canvas: element,
    resize(width, height, { quality = 'balanced', pixelRatio = 1, renderScale = 1 } = {}) {
      if (disposed) return;
      width = finite(width, 1, 1, 16384); height = finite(height, 1, 1, 16384);
      profile = quality === 'low' || quality === 'lite' ? 'lite'
              : quality === 'high' || quality === 'ultra' ? 'ultra' : 'balanced';
      const [cap, pixels] = budgets[profile];
      const factor = profile === 'lite' ? finite(renderScale, 1, 0.75, 1) : 1;
      const scale = factor * Math.min(finite(pixelRatio, 1, 0.25, 4), cap, Math.sqrt(pixels / (width * height)));
      const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
      if (element.width !== w || element.height !== h) renderer.setSize(w, h, false);
      // Release the previous offscreen allocation when switching to Lite.
      if (profile === 'lite') target.setSize(1, 1);
      else target.setSize(w, h);
      uniforms.uResolution.value.set(w, h);
    },
    render({ time = 0, approach = 0, brightness = 0.375, inclination = 81, azimuth = 0, mode = 'cinematic', dive = 0, exposure = 1 } = {}) {
      if (disposed || lost) return false;
      uniforms.uTime.value = finite(time, 0, 0, 1e8);
      uniforms.uApproach.value = finite(approach, 0, 0, 1);
      uniforms.uBrightness.value = finite(brightness, 0.375, 0, 2);
      uniforms.uInclination.value = finite(inclination, 81, 0, 180);
      uniforms.uAzimuth.value = Number.isFinite(azimuth) ? azimuth % (2 * Math.PI) : 0;
      uniforms.uMode.value = mode === 'grid' ? 2 : mode === 'lens' ? 1 : 0;
      uniforms.uDive.value = finite(dive, 0, 0, 6);
      uniforms.uExposure.value = finite(exposure, 1, 0, 1.5);
      if (profile === 'lite') {
        quad.material = lite;
      } else {
        quad.material = material;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        quad.material = finish;
      }
      renderer.render(scene, camera);
      frames++;
      return true;
    },
    get info() { return { revision: RENDERER_REVISION, quality: profile, width: element.width, height: element.height, frames, lost, disposed }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      element.removeEventListener('webglcontextlost', contextLost);
      element.removeEventListener('webglcontextrestored', contextRestored);
      paths.dispose(); noise.dispose(); target.dispose(); lite.dispose(); finish.dispose();
      geometry.dispose(); material.dispose(); renderer.dispose(); renderer.forceContextLoss();
    }
  };
}
