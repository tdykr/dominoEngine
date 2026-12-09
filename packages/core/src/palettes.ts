import type { Palette } from "../../shared-types/src/project";

export function seedHash(seed: number, value: string) {
  let hash = (seed ^ 2166136261) >>> 0;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

function hsl(hue: number, saturation: number, lightness: number) {
  const a = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return "#" + channel(0) + channel(8) + channel(4);
}

function gradient(a: string, b: string, t: number) {
  return "#" + [1, 3, 5].map(index => {
    const first = Number.parseInt(a.slice(index, index + 2), 16);
    const last = Number.parseInt(b.slice(index, index + 2), 16);
    return Math.round(first + (last - first) * t).toString(16).padStart(2, "0");
  }).join("");
}

export function paletteColor(palette: Palette, index: number, count: number, seed: number, x = 0, z = 0, track = 0, trackCount = 1) {
  const colors = palette.colors;
  if (palette.pattern === "race") return ["#ea404c", "#3479ef"][track % 2];
  if (palette.assignment === "track") { index = track; count = trackCount; }
  if (palette.assignment === "world") { index = ((Math.round((x + z * 0.37) * 20) % 50) + 50) % 50; count = 50; }
  if (palette.assignment === "index") { index %= 24; count = 24; }
  const t = count > 1 ? index / (count - 1) : 0;
  switch (palette.pattern) {
    case "single": return colors[0];
    case "rainbow": return hsl(8 + t * 325, 0.84, 0.62);
    case "neon": return hsl(285 + t * 330, 1, 0.58);
    case "pastel": return hsl(8 + t * 325, 0.62, 0.78);
    case "warm": return hsl(338 + t * 80, 0.82, 0.6);
    case "cool": return hsl(159 + t * 126, 0.74, 0.6);
    case "alternating": return colors[index % colors.length];
    case "seeded": return colors[seedHash(seed, String(index)) % colors.length];
    case "gradient": {
      const position = t * (colors.length - 1);
      const from = Math.floor(position);
      return gradient(colors[from], colors[from + 1] ?? colors[from], position - from);
    }
  }
}
