// Schwarzschild null orbits in the ray plane, in units of Schwarzschild radius.
// One axis samples impact parameter b, clustered around the capture boundary.
// The other samples angle from incoming infinity. RG stores 1/r, BA the angle
// at outgoing infinity. Split normalized 16-bit values retain linear filtering
// even on devices without float texture filtering.
export const critical = Math.sqrt(27 / 4);
export const columns = 1536, rows = 512, span = 12;
const h = span / (rows - 1);
const acceleration = u => u * (1.5 * u - 1);

export function buildPaths() {
  const data = new Uint8Array(columns * rows * 4);
  const orbit = new Float64Array(rows);
  for (let x = 0; x < columns; x++) {
    const s = 2 * (x + 0.5) / columns - 1;
    const b = critical * (s < 0 ? 1 - s * s : Math.exp(4.8 * s * s));
    let u = 0, v = 1 / b, escape = span;
    orbit[0] = 0;
    for (let j = 1; j < rows; j++) {
      // RK4 for u'' + u = 3u²/2. Stop when captured or back at infinity.
      const k1 = acceleration(u);
      const k2 = acceleration(u + v * h / 2);
      const k3 = acceleration(u + v * h / 2 + k1 * h * h / 4);
      const k4 = acceleration(u + v * h + k2 * h * h / 2);
      const next = u + h * v + h * h * (k1 + k2 + k3) / 6;
      v += h * (k1 + 2 * k2 + 2 * k3 + k4) / 6;
      if (next <= 0 || next >= 1) {
        if (next <= 0) escape = (j - 1 + u / (u - next)) * h;
        orbit.fill(next <= 0 ? 0 : 1, j);
        break;
      }
      orbit[j] = u = next;
    }
    const a = Math.round(escape / span * 65535);
    for (let j = 0; j < rows; j++) {
      const i = 4 * (j * columns + x);
      const r = Math.round(orbit[j] * 65535);
      data[i] = r >> 8; data[i + 1] = r & 255;
      data[i + 2] = a >> 8; data[i + 3] = a & 255;
    }
  }
  return data;
}
