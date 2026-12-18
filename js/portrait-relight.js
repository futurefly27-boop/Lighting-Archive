// =========================================================
// Lighting-Archive — 2.5D Portrait Relighting & Smart Cutout
// Generates anatomical normal maps from any transparent portrait
// and performs client-side solid-background removal for ID photos.
// =========================================================

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Checks whether an image already has meaningful border transparency (PNG cutout).
 */
export function detectHasTransparency(img) {
  const c = document.createElement("canvas");
  const w = Math.min(200, img.naturalWidth || img.width);
  const h = Math.round(((img.naturalHeight || img.height) * w) / (img.naturalWidth || img.width));
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  let transparentBorder = 0;
  let totalBorder = 0;
  for (let x = 0; x < w; x += 2) {
    totalBorder += 2;
    if (data[(x) * 4 + 3] < 200) transparentBorder++;
    if (data[((h - 1) * w + x) * 4 + 3] < 200) transparentBorder++;
  }
  for (let y = 0; y < h; y += 2) {
    totalBorder += 2;
    if (data[(y * w) * 4 + 3] < 200) transparentBorder++;
    if (data[(y * w + (w - 1)) * 4 + 3] < 200) transparentBorder++;
  }
  return transparentBorder / Math.max(1, totalBorder) > 0.25;
}

/**
 * Removes solid/uniform background (e.g., ID photo / studio backdrop)
 * using border-seeded BFS flood-fill + soft edge feathering + color decontamination.
 * Protects inner bright areas (like white shirts and eyes) automatically!
 */
export function processPortraitCutout(img, { removeBg = true, tolerance = 38, maxWidth = 640 } = {}) {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const scale = Math.min(1, maxWidth / srcW);
  const w = Math.max(64, Math.round(srcW * scale));
  const h = Math.max(64, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const alreadyTransparent = detectHasTransparency(img);
  if (removeBg && !alreadyTransparent) {
    // Sample top-left, top-right, and upper-side borders for background color
    const samples = [
      [3, 3],
      [w - 4, 3],
      [Math.floor(w * 0.12), 3],
      [Math.floor(w * 0.88), 3],
      [3, Math.floor(h * 0.25)],
      [w - 4, Math.floor(h * 0.25)],
    ];
    let bgR = 0,
      bgG = 0,
      bgB = 0;
    for (const [sx, sy] of samples) {
      const idx = (sy * w + sx) * 4;
      bgR += data[idx];
      bgG += data[idx + 1];
      bgB += data[idx + 2];
    }
    bgR /= samples.length;
    bgG /= samples.length;
    bgB /= samples.length;

    const dist = (idx) => {
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      return Math.sqrt(dr * dr + dg * dg + db * db);
    };

    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    const trySeed = (x, y) => {
      const pos = y * w + x;
      if (visited[pos]) return;
      if (dist(pos * 4) <= tolerance) {
        visited[pos] = 1;
        queue[tail++] = pos;
      }
    };

    for (let x = 0; x < w; x++) {
      trySeed(x, 0);
      trySeed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      trySeed(0, y);
      trySeed(w - 1, y);
    }

    while (head < tail) {
      const pos = queue[head++];
      const x = pos % w;
      const y = (pos / w) | 0;
      if (x > 0) trySeed(x - 1, y);
      if (x < w - 1) trySeed(x + 1, y);
      if (y > 0) trySeed(x, y - 1);
      if (y < h - 1) trySeed(x, y + 1);
    }

    // Build alpha buffer
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      alpha[i] = visited[i] ? 0 : data[i * 4 + 3];
    }

    // Soft 2-pass feathering & fringe decontamination on edges adjacent to removed bg
    const softMax = tolerance + 58;
    for (let pass = 0; pass < 2; pass++) {
      const nextAlpha = new Uint8Array(alpha);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const pos = y * w + x;
          if (alpha[pos] > 0) {
            const nearBg =
              alpha[pos - 1] < 90 ||
              alpha[pos + 1] < 90 ||
              alpha[pos - w] < 90 ||
              alpha[pos + w] < 90;
            if (nearBg) {
              const d = dist(pos * 4);
              if (d < softMax) {
                const a = Math.max(0, Math.min(255, ((d - tolerance * 0.78) / (softMax - tolerance * 0.78)) * 255));
                nextAlpha[pos] = Math.min(alpha[pos], a | 0);
              }
            }
          }
        }
      }
      alpha.set(nextAlpha);
    }

    // Apply alpha & color decontamination
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      const a = alpha[i];
      if (a < 14) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
      } else if (a < 245) {
        const af = a / 255;
        const denom = Math.max(af, 0.34);
        data[idx] = Math.max(0, Math.min(255, (data[idx] - bgR * (1 - af)) / denom));
        data[idx + 1] = Math.max(0, Math.min(255, (data[idx + 1] - bgG * (1 - af)) / denom));
        data[idx + 2] = Math.max(0, Math.min(255, (data[idx + 2] - bgB * (1 - af)) / denom));
        data[idx + 3] = a;
      } else {
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // Crop neatly around non-transparent subject bounding box
  const finalData = ctx.getImageData(0, 0, w, h).data;
  let minX = w,
    minY = h,
    maxX = 0,
    maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (finalData[(y * w + x) * 4 + 3] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    return { canvas, alreadyTransparent };
  }

  const padX = Math.round((maxX - minX) * 0.06);
  const padTop = Math.round((maxY - minY) * 0.04);
  const cx = Math.max(0, minX - padX);
  const cy = Math.max(0, minY - padTop);
  const cw = Math.min(w - cx, maxX - minX + padX * 2);
  const ch = Math.min(h - cy, maxY - minY + padTop + 2);

  const cropped = document.createElement("canvas");
  cropped.width = cw;
  cropped.height = ch;
  cropped.getContext("2d").drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);

  return { canvas: cropped, alreadyTransparent };
}

/**
 * Generates a smooth, anatomically-informed 2.5D Normal Map canvas from any portrait cutout.
 * Combines:
 *   1. Per-scanline horizontal silhouette span -> realistic curved cylinder normals across face & shoulders
 *      (makes Key Light create true side-to-side shadow falloff & Rim Light illuminate hair/cheek edges!)
 *   2. Vertical head/shoulder dome slope -> makes overhead Clamshell & low fill lights behave realistically
 *   3. Subtle smoothed luminance relief -> brings out nose bridge, cheekbones, collar & fabric folds!
 */
export function generatePortraitNormalMap(portraitCanvas) {
  const w = portraitCanvas.width;
  const h = portraitCanvas.height;
  const srcCtx = portraitCanvas.getContext("2d", { willReadFrequently: true });
  const src = srcCtx.getImageData(0, 0, w, h).data;

  // Build smoothed luminance map for subtle micro-relief (nose/eyes/collar)
  const blurCanvas = document.createElement("canvas");
  const bw = Math.max(64, Math.round(w / 2));
  const bh = Math.max(64, Math.round(h / 2));
  blurCanvas.width = bw;
  blurCanvas.height = bh;
  const bCtx = blurCanvas.getContext("2d", { willReadFrequently: true });
  bCtx.filter = "blur(2.5px)";
  bCtx.drawImage(portraitCanvas, 0, 0, bw, bh);
  const blurData = bCtx.getImageData(0, 0, bw, bh).data;

  const lum = new Float32Array(bw * bh);
  for (let i = 0; i < bw * bh; i++) {
    const idx = i * 4;
    lum[i] = (0.299 * blurData[idx] + 0.587 * blurData[idx + 1] + 0.114 * blurData[idx + 2]) / 255;
  }

  // Per-row horizontal silhouette bounds (leftX, rightX)
  const leftEdge = new Float32Array(h);
  const rightEdge = new Float32Array(h);
  let topY = h;
  let botY = 0;

  for (let y = 0; y < h; y++) {
    let lx = -1;
    let rx = -1;
    for (let x = 0; x < w; x++) {
      if (src[(y * w + x) * 4 + 3] > 28) {
        if (lx === -1) lx = x;
        rx = x;
      }
    }
    leftEdge[y] = lx;
    rightEdge[y] = rx;
    if (lx !== -1) {
      if (y < topY) topY = y;
      if (y > botY) botY = y;
    }
  }

  // Smooth the left/right edges vertically so silhouette discontinuities don't create banding
  const smoothL = new Float32Array(h);
  const smoothR = new Float32Array(h);
  const win = Math.max(4, Math.round(h * 0.018));
  for (let y = 0; y < h; y++) {
    let sumL = 0,
      sumR = 0,
      cnt = 0;
    for (let dy = -win; dy <= win; dy++) {
      const yy = Math.max(0, Math.min(h - 1, y + dy));
      if (leftEdge[yy] !== -1) {
        sumL += leftEdge[yy];
        sumR += rightEdge[yy];
        cnt++;
      }
    }
    smoothL[y] = cnt > 0 ? sumL / cnt : 0;
    smoothR[y] = cnt > 0 ? sumR / cnt : w - 1;
  }

  const normalCanvas = document.createElement("canvas");
  normalCanvas.width = w;
  normalCanvas.height = h;
  const nCtx = normalCanvas.getContext("2d");
  const nImg = nCtx.createImageData(w, h);
  const out = nImg.data;
  const subjH = Math.max(1, botY - topY);

  for (let y = 0; y < h; y++) {
    const lx = smoothL[y];
    const rx = smoothR[y];
    const span = Math.max(8, rx - lx);
    const yn = (y - topY) / subjH; // 0 = crown of head, 1 = bottom

    // Vertical dome slope: top of head tilts upward (+ny), below chin tilts slightly down
    let baseNy = 0;
    if (yn < 0.14) {
      baseNy = (0.14 - yn) / 0.14 * 0.52;
    } else if (yn > 0.22 && yn < 0.34) {
      // Gentle jawline/chin under-slope
      baseNy = -Math.sin(((yn - 0.22) / 0.12) * Math.PI) * 0.22;
    } else if (yn >= 0.34 && yn < 0.44) {
      // Upper shoulder slope catching overhead/rim light
      baseNy = Math.sin(((yn - 0.34) / 0.1) * Math.PI) * 0.26;
    }

    const by = Math.max(1, Math.min(bh - 2, Math.round((y / h) * (bh - 1))));

    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const a = src[idx + 3];
      if (a < 10) {
        out[idx] = 128;
        out[idx + 1] = 128;
        out[idx + 2] = 255;
        out[idx + 3] = 255;
        continue;
      }

      // Normalized horizontal coordinate u in [-1, 1] across silhouette width
      const u = Math.max(-1, Math.min(1, ((x - lx) / span) * 2 - 1));
      // Smooth elliptical normal curving strongly near hair/cheek/shoulder rim
      let nx = Math.sign(u) * Math.pow(Math.abs(u), 1.15) * 0.86;
      let ny = baseNy;

      // Subtle nose bridge bump in upper center face region
      const faceCenterY = subjH < w * 1.45 ? 0.34 : 0.16; // adapts for ID headshot vs 3/4 body!
      const dyFace = (yn - faceCenterY) / 0.08;
      const dxNose = u / 0.16;
      if (Math.abs(dyFace) < 1.2 && Math.abs(dxNose) < 1.5) {
        const noseWeight = Math.exp(-(dyFace * dyFace * 1.4 + dxNose * dxNose * 1.8));
        nx += dxNose * noseWeight * 0.34;
        ny -= dyFace * noseWeight * 0.16;
      }

      // Micro-relief from smoothed photo luminance Sobel gradient
      const bx = Math.max(1, Math.min(bw - 2, Math.round((x / w) * (bw - 1))));
      const gx = lum[by * bw + (bx + 1)] - lum[by * bw + (bx - 1)];
      const gy = lum[(by + 1) * bw + bx] - lum[(by - 1) * bw + bx];
      nx -= gx * 0.32;
      ny += gy * 0.32;

      const sq = nx * nx + ny * ny;
      const nz = Math.sqrt(Math.max(0.12, 1.0 - Math.min(0.88, sq)));
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);

      out[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  nCtx.putImageData(nImg, 0, 0);
  return normalCanvas;
}
