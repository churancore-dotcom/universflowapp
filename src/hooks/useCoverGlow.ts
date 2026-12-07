import { useEffect, useState } from "react";

export type CoverGlow = { primary: string; secondary: string };
const FALLBACK: CoverGlow = { primary: "255,45,85", secondary: "120,20,60" };
const cache = new Map<string, CoverGlow>();

/** Samples two dominant, saturated colours from cover art on-device (tiny canvas, no network beyond the image). */
export function useCoverGlow(url?: string | null): CoverGlow {
  const [glow, setGlow] = useState<CoverGlow>(() => (url && cache.get(url)) || FALLBACK);
  useEffect(() => {
    if (!url || typeof window === "undefined") { setGlow(FALLBACK); return; }
    const hit = cache.get(url);
    if (hit) { setGlow(hit); return; }
    let alive = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 24;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 24, 24);
        const d = ctx.getImageData(0, 0, 24, 24).data;
        const buckets = new Map<number, { n: number; r: number; g: number; b: number; s: number }>();
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          if (max < 40 || max - min < 25) continue; // skip near-black / grey
          const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
          const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0, s: 0 };
          e.n++; e.r += r; e.g += g; e.b += b; e.s += (max - min) / max;
          buckets.set(key, e);
        }
        const ranked = [...buckets.values()].sort((a, b) => b.n * (b.s / b.n) - a.n * (a.s / a.n));
        const toRgb = (e: { n: number; r: number; g: number; b: number }) =>
          `${Math.round(e.r / e.n)},${Math.round(e.g / e.n)},${Math.round(e.b / e.n)}`;
        const result = ranked[0]
          ? { primary: toRgb(ranked[0]), secondary: toRgb(ranked[1] ?? ranked[0]) }
          : FALLBACK;
        if (cache.size > 200) cache.clear();
        cache.set(url, result);
        if (alive) setGlow(result);
      } catch { if (alive) setGlow(FALLBACK); } // tainted canvas (no CORS)
    };
    img.onerror = () => { if (alive) setGlow(FALLBACK); };
    // Separate URL so a cached non-CORS copy from <img> tags cannot taint the canvas.
    img.src = url.startsWith("blob:") || url.startsWith("data:") ? url : url + (url.includes("?") ? "&" : "?") + "uf_glow=1";
    return () => { alive = false; };
  }, [url]);
  return glow;
}
