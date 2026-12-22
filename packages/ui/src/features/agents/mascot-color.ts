// Protect details close to the fur hue. Coordinates are fractions of the square artwork.
function accessory(seed: string, x: number, y: number): boolean {
  switch (seed) {
    case "pokebots:plush:dev":
      return x > 0.3 && x < 0.7 && y > 0.58 && y < 0.83;
    case "pokebots:plush:research":
      return (x - 0.68) ** 2 + (y - 0.612) ** 2 < 0.137 ** 2;
    case "pokebots:plush:builder":
      return y < 0.31;
    case "pokebots:plush:messenger":
      return Math.abs(x - 0.5) / 0.18 + Math.abs(y - 0.68) / 0.155 < 1;
    case "pokebots:plush:photographer":
      return x > 0.4 && x < 0.6 && y > 0.68 && y < 0.79;
    default:
      return false;
  }
}

function hue(r: number, g: number, b: number, range: number) {
  const peak = Math.max(r, g, b);
  return ((peak === r ? (g - b) / range : peak === g ? 2 + (b - r) / range : 4 + (r - g) / range) * 6 + 36) % 36;
}

// Find the dominant fur hue and its median brightness. Map shadows and highlights
// separately so a light dye preserves both the pile and the edge of the silhouette.
export function tintFur(data: Uint8ClampedArray, width: number, seed: string, color: string) {
  const counts = new Uint32Array(36);
  const hues = new Float32Array(data.length / 4).fill(-1);
  const light = new Uint8Array(hues.length);
  const weight = new Float32Array(hues.length);
  for (let i = 0; i < hues.length; i++) {
    const j = i * 4;
    const r = data[j] ?? 0,
      g = data[j + 1] ?? 0,
      b = data[j + 2] ?? 0;
    const peak = Math.max(r, g, b),
      range = peak - Math.min(r, g, b);
    if ((data[j + 3] ?? 0) < 30 || range < 14 || peak < 50) continue;
    const x = (i % width) / width,
      y = Math.floor(i / width) / width;
    if (accessory(seed, x, y)) continue;
    const h = hue(r, g, b, range);
    hues[i] = h;
    light[i] = 0.28 * r + 0.49 * g + 0.23 * b;
    weight[i] = Math.min(1, (range - 14) / 27, (peak - 50) / 45);
    const bin = Math.round(h) % 36;
    counts[bin] = (counts[bin] ?? 0) + 1;
  }
  const dominant = counts.indexOf(Math.max(...counts));
  const histogram = new Uint32Array(256);
  let total = 0;
  for (let i = 0; i < hues.length; i++) {
    const h = hues[i] ?? -1;
    if (h < 0) continue;
    const delta = Math.abs(h - dominant),
      distance = Math.min(delta, 36 - delta);
    weight[i] = (weight[i] ?? 0) * Math.min(1, Math.max(0, (4 - distance) / 2));
    if (distance < 2) {
      const level = light[i] ?? 0;
      histogram[level] = (histogram[level] ?? 0) + 1;
      total++;
    }
  }
  let mid = 0;
  for (let sum = 0; mid < 244; mid++) {
    sum += histogram[mid] ?? 0;
    if (sum * 2 >= total) break;
  }
  if (!mid) return;
  const target = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));
  for (let i = 0; i < weight.length; i++) {
    const w = weight[i] ?? 0;
    if (!w) continue;
    const m = light[i] ?? 0;
    for (let c = 0; c < 3; c++) {
      const t = target[c] ?? 0;
      const value = m <= mid ? t * (0.2 + (0.8 * m) / mid) : t + ((255 - t) * (m - mid)) / (255 - mid);
      const index = i * 4 + c,
        original = data[index] ?? 0;
      data[index] = original + w * (value - original);
    }
  }
}

const cache = new Map<string, Promise<string>>();
export function mascotImage(mascot: { seed: string; src: string }, color: string | null): Promise<string> {
  if (!color) return Promise.resolve(mascot.src);
  const key = mascot.seed + color;
  const cached = cache.get(key);
  if (cached) return cached;
  const image = new Image();
  image.src = mascot.src;
  const result = image
    .decode()
    .then(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      const context = canvas.getContext("2d");
      if (!context) return mascot.src;
      context.drawImage(image, 0, 0, 256, 256);
      const pixels = context.getImageData(0, 0, 256, 256);
      tintFur(pixels.data, 256, mascot.seed, color);
      context.putImageData(pixels, 0, 0);
      return canvas.toDataURL("image/webp", 0.94);
    })
    .catch(() => {
      cache.delete(key);
      return mascot.src;
    });
  if (cache.size >= 48) cache.delete(cache.keys().next().value ?? "");
  cache.set(key, result);
  return result;
}
