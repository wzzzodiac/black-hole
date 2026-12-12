// Linear radiance on the celestial sphere. Call before masking the shadow so
// neighbouring fragments supply valid ray differentials through the lens.
export const skyGLSL = /* glsl */`
  vec4 skyHash(uvec4 v) {
    v ^= v >> 16u;
    v *= 0x7feb352du;
    v ^= v >> 15u;
    v *= 0x846ca68bu;
    v ^= v >> 16u;
    return vec4(v >> 8u) * (1.0 / 16777216.0);
  }

  // Sample the direction in 3D, so dust has no pole or longitude seam.
  float skyNoise(vec3 p) {
    uvec3 i = uvec3(ivec3(floor(p))) * uvec3(1619u, 31337u, 6971u);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    uvec4 h = (i.x + i.y + i.z) + uvec4(0u, 1619u, 31337u, 32956u);
    vec4 n = mix(skyHash(h), skyHash(h + 6971u), f.z);
    vec2 rows = mix(n.xz, n.yw, f.x);
    return mix(rows.x, rows.y, f.y) - 0.5;
  }

  // Filter a Gaussian star with the projected pixel ellipse. Broadening it
  // reduces peak radiance, keeping unresolved stars from flashing during motion.
  vec3 skyStars(vec2 p, vec2 dx, vec2 dy, float scale, float density, uint seed) {
    uvec2 cell = uvec2(ivec2(floor(p)));
    uint key = cell.x * 1597334677u + cell.y * 3812015801u + seed;
    vec4 h = skyHash(key + uvec4(0u, 101u, 307u, 877u));
    if (h.w >= density) return vec3(0.0);
    vec2 f = fract(p) - 0.5;
    vec2 r = (f - (h.xy - 0.5) * 0.69) / scale;
    float bright = pow(h.z, 8.0);
    float sigma = mix(0.00018, 0.00052, bright);
    float s2 = sigma * sigma;
#ifdef LITE
    // Use the wider pixel axis for a conservative circular footprint.
    float invVariance = 1.0 / (s2 + 0.26 * max(dot(dx,dx), dot(dy,dy)));
    float power = (0.20 + 4.3 * bright * bright) * s2 * invVariance;
    float profile = exp(-0.5 * dot(r,r) * invVariance);
    float visibility = 1.0 - smoothstep(0.78 * density, density, h.w);
#else
    vec2 a = 0.51 * dx;
    vec2 b = 0.51 * dy;
    float area = a.x * b.y - a.y * b.x;
    float det = s2 * (s2 + dot(a,a) + dot(b,b)) + area * area;
    vec2 perp = vec2(-r.y, r.x);
    vec2 proj = vec2(dot(perp,a), dot(perp,b));
    float d2 = (s2 * dot(r,r) + dot(proj,proj)) / det;
    float visibility = 1.0 - smoothstep(0.78 * density, density, h.w);
    float power = (0.20 + 4.3 * bright * bright) * s2 * inversesqrt(det);
    float profile = exp(-0.5 * d2) + 0.024 * bright * exp(-0.058 * d2);
#endif
    float edge = 1.0 - smoothstep(0.40, 0.50, max(abs(f.x), abs(f.y)));
    vec3 tint = mix(vec3(0.55,0.75,1.0), vec3(1.0,0.78,0.56), h.x * h.x);
    return tint * (power * profile * edge * visibility);
  }

  // Two overlapping stereographic charts cover the entire sky without a
  // singularity. Their local scale affects point density, not angular size.
  vec3 skyChart(vec3 d, vec3 dx, vec3 dy, float crowd, uint seed) {
    float k = 2.0 / (1.0 + d.z);
    vec2 p = d.xy * k;
    vec2 x = dx.xy - 0.5 * p * dx.z;
    vec2 y = dy.xy - 0.5 * p * dy.z;
    float count = crowd / (k * k);
#ifdef LITE
    // Keep the primary star positions and fill more of its existing cells.
    vec3 stars = skyStars(p * 73.0, x, y, k * 73.0, count * 0.32, seed);
#else
    vec3 stars = skyStars(p * 73.0, x, y, k * 73.0, count * 0.205, seed);
    stars += skyStars(p * 143.0, x, y, k * 143.0, count * 0.27, seed + 311u) * 0.36;
#endif
    return stars;
  }

  vec3 sky(vec3 dir) {
    vec3 dx = dFdx(dir), dy = dFdy(dir);
    float pixel = max(length(dx), length(dy));
    float lat = dot(dir, normalize(vec3(-0.52, 0.84, -0.04)));
    float core = smoothstep(0.40, 1.0, dot(dir, normalize(vec3(-0.40,-0.36,-0.84))));
    vec3 col = vec3(0.00045, 0.00075, 0.00142);
    float crowd = 0.72;
    if (abs(lat) < 0.50) {
      float a = skyNoise(dir * 5.2);
      float b = skyNoise(dir * 13.7 + 7.1);
      float c = skyNoise(dir * 32.3 + a * 1.8);
#ifdef LITE
      // Reuse the disk's mipmapped noise for the fine dust. Two different
      // projections avoid stretching both layers at the same sky direction.
      vec2 uv = dir.xy + dir.z * vec2(.37, -.55);
      float e = textureLod(uNoise, uv * .36 + b * .014, log2(max(1., pixel*100.))).r - .5;
      float g = textureLod(uNoise, (dir.yz - dir.x * vec2(.72,.45)) * .88 + c * .022,
                           log2(max(1., pixel*240.))).r - .5;
#else
      float e = skyNoise(dir * 78.9 + b * 3.1) * (1.0 - smoothstep(0.005,0.02,pixel));
      float g = skyNoise(dir * 195.4 + c * 3.4) * (1.0 - smoothstep(0.002,0.009,pixel));
#endif
      float z = lat + a * 0.105 + b * 0.062 + c * 0.024;
      float lane = exp(-z * z * 130.0);
      float haze = exp(-lat * lat * 25.0);
      float ridge = z + 0.12 * c + 0.042 * e + 0.017 * g;
      float dust = exp(-ridge * ridge * 740.0) * smoothstep(-0.30,0.18,b + e + g * 0.6);
      float knots = smoothstep(-0.35,0.46,0.65 * a + b + c + e * 0.78 + g * 0.56);
      knots *= 0.85 + 0.75 * g + 0.45 * e;
      float glow = (0.006 * haze + 0.14 * lane * knots) * (0.33 + 0.67 * core);
      vec3 tint = mix(vec3(0.37,0.60,1.0), vec3(1.0,0.81,0.62),
                      core * smoothstep(-0.14,0.39,a - b + 0.4 * c));
      col += tint * glow * (1.0 - 0.95 * dust);
      crowd += (1.35 * lane + 0.55 * haze) * (1.0 - dust);
    }

    float blend = smoothstep(-0.24, 0.24, dir.z);
    if (blend < 1.0) col += (1.0 - blend) * skyChart(-dir,-dx,-dy,crowd,197u);
    if (blend > 0.0) col += blend * skyChart(dir,dx,dy,crowd,571u);
    return col;
  }
`;
