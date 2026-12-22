// The accessories below overlap the fur's hue. Coordinates are fractions of the square artwork.
const props: Record<string, readonly [number, number, number, number]> = {
  dev: [0.3, 0.58, 0.7, 0.83],
  research: [0.51, 0.49, 0.94, 0.94],
  analyst: [0.32, 0.56, 0.68, 0.82],
  photographer: [0.35, 0.59, 0.65, 0.82],
  builder: [0.27, 0.04, 0.73, 0.34],
  wizard: [0.27, 0, 0.73, 0.34],
  messenger: [0.32, 0.54, 0.68, 0.84],
  data: [0.32, 0.55, 0.68, 0.84],
  planner: [0.33, 0.55, 0.67, 0.85],
  gamer: [0.31, 0.57, 0.69, 0.8],
  traveler: [0.3, 0.57, 0.7, 0.84],
  finance: [0.36, 0.53, 0.64, 0.8],
};

function hue(r: number, g: number, b: number, range: number) {
  const peak = Math.max(r, g, b);
  return ((peak === r ? (g - b) / range : peak === g ? 2 + (b - r) / range : 4 + (r - g) / range) * 6 + 36) % 36;
}

// Find the dominant fur hue and its median brightness. Map shadows and highlights
// separately so a light dye preserves both the pile and the edge of the silhouette.
export function tintFur(data: Uint8ClampedArray, width: number, seed: string, color: string) {
  const box = props[seed.split(":")[2] ?? ""];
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
    if (box && x > box[0] && y > box[1] && x < box[2] && y < box[3]) continue;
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
