// =========================================================
// Lighting-Archive — Hybrid Photorealistic Camera Preview Engine
// Real 3D Studio Backdrop Composite + Aperture Bokeh
// + Anatomical 3D Face/Body Normals & Directional Nose/Chin Shadows
// + Subsurface Skin Scattering + Real Eye Catchlights + Custom Cutout
// =========================================================

import {
  BACKDROP_COLORS,
  DIFFUSER_SPECS,
  SHAPER_SPECS,
  getEffectiveLightColor,
  kelvinToRGB,
} from "./presets.js?v=2.19";

// Calibrated anatomical landmarks for built-in 20s Korean studio model assets
export const MODEL_LANDMARKS = {
  front: {
    faceCenter: { x: 0.55, y: 0.105 },
    faceRx: 0.135,
    faceRy: 0.062,
    leftEye: { x: 0.494, y: 0.098 },
    rightEye: { x: 0.606, y: 0.096 },
    noseTip: { x: 0.552, y: 0.121 },
    noseTop: { x: 0.551, y: 0.094 },
    chinY: 0.165,
    neckBotY: 0.21,
    yawBias: 0,
  },
  side_r: {
    faceCenter: { x: 0.562, y: 0.1 },
    faceRx: 0.145,
    faceRy: 0.062,
    leftEye: { x: 0.502, y: 0.093 },
    rightEye: { x: 0.625, y: 0.093 },
    noseTip: { x: 0.555, y: 0.116 },
    noseTop: { x: 0.558, y: 0.089 },
    chinY: 0.16,
    neckBotY: 0.205,
    yawBias: -0.22,
  },
  suit_female: {
    faceCenter: { x: 0.502, y: 0.1 },
    faceRx: 0.155,
    faceRy: 0.062,
    leftEye: { x: 0.432, y: 0.094 },
    rightEye: { x: 0.568, y: 0.094 },
    noseTip: { x: 0.502, y: 0.118 },
    noseTop: { x: 0.502, y: 0.09 },
    chinY: 0.16,
    neckBotY: 0.205,
    yawBias: 0,
  },
  suit_male: {
    faceCenter: { x: 0.502, y: 0.105 },
    faceRx: 0.15,
    faceRy: 0.064,
    leftEye: { x: 0.438, y: 0.098 },
    rightEye: { x: 0.566, y: 0.098 },
    noseTip: { x: 0.502, y: 0.124 },
    noseTop: { x: 0.502, y: 0.094 },
    chinY: 0.168,
    neckBotY: 0.212,
    yawBias: 0,
  },
  suit_female_34: {
    faceCenter: { x: 0.485, y: 0.1 },
    faceRx: 0.155,
    faceRy: 0.062,
    leftEye: { x: 0.408, y: 0.094 },
    rightEye: { x: 0.548, y: 0.094 },
    noseTip: { x: 0.472, y: 0.118 },
    noseTop: { x: 0.476, y: 0.09 },
    chinY: 0.16,
    neckBotY: 0.205,
    yawBias: -0.22,
  },
  suit_male_34: {
    faceCenter: { x: 0.485, y: 0.105 },
    faceRx: 0.155,
    faceRy: 0.064,
    leftEye: { x: 0.412, y: 0.098 },
    rightEye: { x: 0.546, y: 0.098 },
    noseTip: { x: 0.474, y: 0.124 },
    noseTop: { x: 0.476, y: 0.094 },
    chinY: 0.168,
    neckBotY: 0.212,
    yawBias: -0.22,
  },
};

export function mirrorLandmarksX(lm) {
  if (!lm) return null;
  return {
    faceCenter: { x: 1 - lm.faceCenter.x, y: lm.faceCenter.y },
    faceRx: lm.faceRx,
    faceRy: lm.faceRy,
    leftEye: { x: 1 - lm.rightEye.x, y: lm.rightEye.y },
    rightEye: { x: 1 - lm.leftEye.x, y: lm.leftEye.y },
    noseTip: { x: 1 - lm.noseTip.x, y: lm.noseTip.y },
    noseTop: { x: 1 - lm.noseTop.x, y: lm.noseTop.y },
    chinY: lm.chinY,
    neckBotY: lm.neckBotY,
    yawBias: -(lm.yawBias || 0),
  };
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export function flipCanvasHorizontally(srcCanvas) {
  const c = document.createElement("canvas");
  c.width = srcCanvas.width;
  c.height = srcCanvas.height;
  const ctx = c.getContext("2d");
  ctx.translate(c.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(srcCanvas, 0, 0);
  return c;
}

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
    if (data[x * 4 + 3] < 200) transparentBorder++;
    if (data[((h - 1) * w + x) * 4 + 3] < 200) transparentBorder++;
  }
  for (let y = 0; y < h; y += 2) {
    totalBorder += 2;
    if (data[y * w * 4 + 3] < 200) transparentBorder++;
    if (data[(y * w + (w - 1)) * 4 + 3] < 200) transparentBorder++;
  }
  return transparentBorder / Math.max(1, totalBorder) > 0.25;
}

export function processPortraitCutout(img, { removeBg = true, tolerance = 40, maxWidth = 620 } = {}) {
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

    // Soft feather + edge defringe
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pos = y * w + x;
        const idx = pos * 4;
        if (visited[pos]) {
          data[idx + 3] = 0;
        } else {
          let bgNeighbors = 0;
          if (x > 0 && visited[pos - 1]) bgNeighbors++;
          if (x < w - 1 && visited[pos + 1]) bgNeighbors++;
          if (y > 0 && visited[pos - w]) bgNeighbors++;
          if (y < h - 1 && visited[pos + w]) bgNeighbors++;
          if (bgNeighbors > 0) {
            const d = dist(idx);
            const alphaFactor = Math.max(0.12, Math.min(1, (d - tolerance * 0.65) / (tolerance * 1.15)));
            data[idx + 3] = Math.round(data[idx + 3] * alphaFactor);
          }
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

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

  const padX = Math.round((maxX - minX) * 0.04);
  const padTop = Math.round((maxY - minY) * 0.02);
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
 * Builds an anatomical 3D Normal + Skin Mask + Rim Edge + Face Shadow field
 * so studio lights carve genuine 3D facial contours (nose bridge, cheekbones, chin/neck shadow, hair rim)
 * with creamy Subsurface Scattering (SSS) skin rolloff!
 */
export function buildPortraitRelightData(portraitCanvas, customLandmarks = null) {
  const w = portraitCanvas.width;
  const h = portraitCanvas.height;
  const src = portraitCanvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;

  const leftEdge = new Float32Array(h);
  const rightEdge = new Float32Array(h);
  let topY = h;
  let botY = 0;

  for (let y = 0; y < h; y++) {
    let lx = -1;
    let rx = -1;
    for (let x = 0; x < w; x++) {
      if (src[(y * w + x) * 4 + 3] > 32) {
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

  const smoothL = new Float32Array(h);
  const smoothR = new Float32Array(h);
  const win = Math.max(5, Math.round(h * 0.02));
  for (let y = 0; y < h; y++) {
    let sL = 0,
      sR = 0,
      cnt = 0;
    for (let dy = -win; dy <= win; dy++) {
      const yy = Math.max(0, Math.min(h - 1, y + dy));
      if (leftEdge[yy] !== -1) {
        sL += leftEdge[yy];
        sR += rightEdge[yy];
        cnt++;
      }
    }
    smoothL[y] = cnt > 0 ? sL / cnt : 0;
    smoothR[y] = cnt > 0 ? sR / cnt : w - 1;
  }

  const subjH = Math.max(1, botY - topY);
  const isHeadshot = w / Math.max(1, h) > 0.62;

  // Use calibrated landmarks for built-in models, or smart heuristic for custom uploaded portraits
  const lm =
    customLandmarks ||
    (isHeadshot
      ? {
          faceCenter: { x: 0.5, y: 0.36 },
          faceRx: 0.24,
          faceRy: 0.22,
          leftEye: null,
          rightEye: null,
          noseTip: { x: 0.5, y: 0.42 },
          noseTop: { x: 0.5, y: 0.31 },
          chinY: 0.56,
          neckBotY: 0.72,
          yawBias: 0,
        }
      : {
          faceCenter: { x: 0.5, y: 0.11 },
          faceRx: 0.14,
          faceRy: 0.065,
          leftEye: null,
          rightEye: null,
          noseTip: { x: 0.5, y: 0.125 },
          noseTop: { x: 0.5, y: 0.095 },
          chinY: 0.17,
          neckBotY: 0.215,
          yawBias: 0,
        });

  const nxArr = new Float32Array(w * h);
  const nyArr = new Float32Array(w * h);
  const nzArr = new Float32Array(w * h);
  const rimArr = new Float32Array(w * h);
  const skinArr = new Float32Array(w * h);
  const aoArr = new Float32Array(w * h);

  const rimThickness = Math.max(11, Math.round(w * 0.055));

  for (let y = 0; y < h; y++) {
    const lx = smoothL[y];
    const rx = smoothR[y];
    const span = Math.max(10, rx - lx);
    const yn = (y - topY) / subjH;
    const nyImg = y / h;

    // Gentle body vertical curvature (crown of head tilts up, shoulders catch top light)
    let bodyNy = 0;
    if (yn < 0.08) {
      bodyNy = ((0.08 - yn) / 0.08) * 0.48;
    } else if (!isHeadshot && yn >= 0.19 && yn < 0.29) {
      bodyNy = Math.sin(((yn - 0.19) / 0.1) * Math.PI) * 0.24;
    } else if (isHeadshot && yn >= 0.65 && yn < 0.85) {
      bodyNy = Math.sin(((yn - 0.65) / 0.2) * Math.PI) * 0.2;
    }

    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const idx = p * 4;
      const a = src[idx + 3];
      if (a < 8) {
        nzArr[p] = 1;
        aoArr[p] = 1;
        continue;
      }

      const nxImg = x / w;

      // 1. Base smooth body cylinder curvature
      const u = Math.max(-1, Math.min(1, ((x - lx) / span) * 2 - 1));
      let nx = Math.sign(u) * Math.pow(Math.abs(u), 1.08) * 0.68 + (lm.yawBias || 0) * 0.18;
      let ny = bodyNy;
      let ao = 1.0;

      // 2. Anatomical 3D Face Dome + Nose Ridge + Eye Sockets + Chin/Neck Undercut!
      const fdx = (nxImg - lm.faceCenter.x) / lm.faceRx;
      const fdy = (nyImg - lm.faceCenter.y) / lm.faceRy;
      const fr2 = fdx * fdx + fdy * fdy;

      if (fr2 < 1.55) {
        const faceW = Math.exp(-Math.max(0, fr2 - 0.55) * 1.85);
        // Sculpted 3D oval head normal
        const faceNx = Math.max(-0.92, Math.min(0.92, fdx * 0.86 + (lm.yawBias || 0) * 0.22));
        const faceNy = Math.max(-0.85, Math.min(0.85, -fdy * 0.58));
        nx = nx * (1 - faceW) + faceNx * faceW;
        ny = ny * (1 - faceW) + faceNy * faceW;

        // Protruding 3D Nose Bridge & Tip (creates authentic Rembrandt/Butterfly light separation!)
        const ndx = (nxImg - lm.noseTip.x) / (lm.faceRx * 0.24);
        const noseMidY = (lm.noseTop.y + lm.noseTip.y) * 0.5;
        const noseHalfH = Math.max(0.008, (lm.noseTip.y - lm.noseTop.y) * 0.68);
        const ndy = (nyImg - noseMidY) / noseHalfH;
        const nr2 = ndx * ndx + ndy * ndy;
        if (nr2 < 2.2) {
          const nw = Math.exp(-nr2 * 1.15);
          nx += ndx * nw * 0.48;
          // Lower underside of nose tip slopes downward
          if (nyImg > lm.noseTip.y - noseHalfH * 0.25) {
            ny -= nw * 0.34;
          }
        }

        // Subtle Brow / Eye Socket recession (catches soft brow shadow from top lights)
        if (lm.leftEye && lm.rightEye) {
          for (const eye of [lm.leftEye, lm.rightEye]) {
            const edx = (nxImg - eye.x) / (lm.faceRx * 0.26);
            const edy = (nyImg - eye.y) / (lm.faceRy * 0.18);
            const er2 = edx * edx + edy * edy;
            if (er2 < 1.8) {
              const ew = Math.exp(-er2 * 1.6);
              ny -= ew * 0.16;
              ao -= ew * 0.08;
            }
          }
        }

        // Cheekbone gentle fullness
        const cLeft = ((nxImg - (lm.faceCenter.x - lm.faceRx * 0.42)) / (lm.faceRx * 0.34)) ** 2 +
                      ((nyImg - (lm.faceCenter.y + lm.faceRy * 0.14)) / (lm.faceRy * 0.26)) ** 2;
        const cRight = ((nxImg - (lm.faceCenter.x + lm.faceRx * 0.42)) / (lm.faceRx * 0.34)) ** 2 +
                       ((nyImg - (lm.faceCenter.y + lm.faceRy * 0.14)) / (lm.faceRy * 0.26)) ** 2;
        if (cLeft < 1.5) ny += Math.exp(-cLeft * 1.5) * 0.12;
        if (cRight < 1.5) ny += Math.exp(-cRight * 1.5) * 0.12;
      }

      // Recessed Neck below chin (natural under-chin ambient occlusion)
      if (nyImg >= lm.chinY - 0.006 && nyImg <= lm.neckBotY) {
        const neckDx = Math.abs(nxImg - lm.faceCenter.x) / (lm.faceRx * 0.72);
        if (neckDx < 1.15) {
          const neckT = 1 - Math.min(1, (nyImg - lm.chinY) / Math.max(0.01, lm.neckBotY - lm.chinY));
          const neckW = Math.exp(-neckDx * neckDx * 1.4) * Math.max(0, neckT);
          ny -= neckW * 0.22;
          ao -= neckW * 0.22;
        }
      }

      const nz = Math.sqrt(Math.max(0.18, 1 - Math.min(0.82, nx * nx + ny * ny)));
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nxArr[p] = nx * inv;
      nyArr[p] = ny * inv;
      nzArr[p] = nz * inv;
      aoArr[p] = Math.max(0.68, ao);

      // 3. Soft Skin Chromaticity Mask (for creamy SSS shadow terminator ONLY on skin!)
      const r8 = src[idx];
      const g8 = src[idx + 1];
      const b8 = src[idx + 2];
      const isWarmSkin =
        r8 > 115 &&
        g8 > 75 &&
        b8 > 50 &&
        r8 > g8 + 8 &&
        g8 > b8 + 4 &&
        r8 - b8 < 95 &&
        r8 - b8 > 16;
      skinArr[p] = isWarmSkin ? 1.0 : 0.0;

      // 4. Silhouette Rim Edge Mask (hair & shoulders catch directional Rim Light!)
      const distL = Math.max(0, x - lx);
      const distR = Math.max(0, rx - x);
      const distTop = Math.max(0, y - topY);
      const minEdgeDist = Math.min(distL, distR, distTop * 1.35);
      const rim = Math.max(0, 1 - minEdgeDist / rimThickness);
      rimArr[p] = rim * rim;
    }
  }

  return {
    width: w,
    height: h,
    srcData: src,
    nxArr,
    nyArr,
    nzArr,
    rimArr,
    skinArr,
    aoArr,
    landmarks: lm,
    isHeadshot,
  };
}

function hexToRgb01(hex) {
  const clean = (hex || "#ffffff").replace("#", "");
  return [
    (parseInt(clean.slice(0, 2), 16) || 0) / 255,
    (parseInt(clean.slice(2, 4), 16) || 0) / 255,
    (parseInt(clean.slice(4, 6), 16) || 0) / 255,
  ];
}

/**
 * Fast separable blur on linear RGB buffer for realistic Aperture-driven 3D Backdrop Bokeh!
 */
function blurLinearRgbBuffer(srcRgb, w, h, radius) {
  if (radius < 1) return srcRgb;
  const r = Math.min(8, Math.max(1, Math.round(radius)));
  const temp = new Float32Array(w * h * 3);
  const out = new Float32Array(w * h * 3);
  const win = 2 * r + 1;

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sr = 0,
      sg = 0,
      sb = 0;
    for (let k = -r; k <= r; k++) {
      const cx = Math.max(0, Math.min(w - 1, k));
      const i = (row + cx) * 3;
      sr += srcRgb[i];
      sg += srcRgb[i + 1];
      sb += srcRgb[i + 2];
    }
    for (let x = 0; x < w; x++) {
      const oi = (row + x) * 3;
      temp[oi] = sr / win;
      temp[oi + 1] = sg / win;
      temp[oi + 2] = sb / win;

      const xOut = Math.max(0, x - r);
      const xIn = Math.min(w - 1, x + r + 1);
      const iOut = (row + xOut) * 3;
      const iIn = (row + xIn) * 3;
      sr += srcRgb[iIn] - srcRgb[iOut];
      sg += srcRgb[iIn + 1] - srcRgb[iOut + 1];
      sb += srcRgb[iIn + 2] - srcRgb[iOut + 2];
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sr = 0,
      sg = 0,
      sb = 0;
    for (let k = -r; k <= r; k++) {
      const cy = Math.max(0, Math.min(h - 1, k));
      const i = (cy * w + x) * 3;
      sr += temp[i];
      sg += temp[i + 1];
      sb += temp[i + 2];
    }
    for (let y = 0; y < h; y++) {
      const oi = (y * w + x) * 3;
      out[oi] = sr / win;
      out[oi + 1] = sg / win;
      out[oi + 2] = sb / win;

      const yOut = Math.max(0, y - r);
      const yIn = Math.min(h - 1, y + r + 1);
      const iOut = (yOut * w + x) * 3;
      const iIn = (yIn * w + x) * 3;
      sr += temp[iIn] - temp[iOut];
      sg += temp[iIn + 1] - temp[iOut + 1];
      sb += temp[iIn + 2] - temp[iOut + 2];
    }
  }
  return out;
}

/**
 * Draws physically-positioned specular catchlights inside both irises for active front studio lights!
 */
function drawEyeCatchlights(ctx, landmarks, parsedLights, transform, monochrome) {
  if (!landmarks || !landmarks.leftEye || !landmarks.rightEye) return;

  const { drawX, drawY, drawW, drawH, cx, cy, rollRad, scaleY } = transform;
  const eyes = [landmarks.leftEye, landmarks.rightEye];
  const eyeRadiusPx = Math.max(2.2, Math.min(7.5, drawW * 0.017));

  ctx.save();
  if (rollRad) {
    ctx.translate(cx, cy);
    ctx.rotate(rollRad);
    ctx.translate(-cx, -cy);
  }

  for (const pl of parsedLights) {
    if (pl.isBgLight || pl.lz < 0.08 || pl.powerNorm < 0.08) continue;

    // Position inside iris shifts toward light direction (e.g. key at upper-left -> 10:30 o'clock!)
    const ox = Math.max(-0.55, Math.min(0.55, pl.lx * 0.52)) * eyeRadiusPx;
    const oy = Math.max(-0.55, Math.min(0.55, -pl.ly * 0.52)) * eyeRadiusPx;

    const alpha = Math.min(0.82, 0.24 + pl.powerNorm * 0.42);
    const cr = monochrome ? 245 : Math.min(255, Math.round((0.55 + pl.cr * 0.45) * 255));
    const cg = monochrome ? 245 : Math.min(255, Math.round((0.55 + pl.cg * 0.45) * 255));
    const cb = monochrome ? 245 : Math.min(255, Math.round((0.55 + pl.cb * 0.45) * 255));

    const shaper = pl.l.shaper || "octabox";
    const baseSize = Math.max(0.85, eyeRadiusPx * (0.24 + pl.softness * 0.22));

    for (const eye of eyes) {
      const ex = drawX + eye.x * drawW + ox;
      const ey = drawY + eye.y * drawH * scaleY + oy;

      ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(2)})`;
      if (shaper === "stripbox") {
        ctx.fillRect(ex - baseSize * 0.42, ey - baseSize * 1.15, baseSize * 0.84, baseSize * 2.3);
      } else if (shaper === "softbox") {
        ctx.fillRect(ex - baseSize * 0.8, ey - baseSize * 0.65, baseSize * 1.6, baseSize * 1.3);
      } else if (shaper === "ring") {
        ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.85).toFixed(2)})`;
        ctx.lineWidth = Math.max(0.7, baseSize * 0.42);
        ctx.beginPath();
        ctx.arc(ex, ey, baseSize * 1.15, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(ex, ey, baseSize * 0.78, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

/**
 * Hybrid Photorealistic Studio Camera Preview Renderer!
 * Composites the real-time relit 20s Korean model (or custom uploaded photo)
 * directly onto the ACTUAL 3D Studio Backdrop rendered by Three.js!
 */
export function renderPhotorealisticPortraitPreview({
  ctx,
  width,
  height,
  relightData,
  state,
  exposureGain,
  bgPixelBuffer = null,
  useFloatRT = false,
}) {
  const imgData = ctx.createImageData(width, height);
  const out = imgData.data;

  const cam = state.camera;
  const soloId = state.soloLightId;
  const activeLights = (state.lights || []).filter(
    (l) => l.on && (!soloId || soloId === l.id)
  );

  const parsedLights = activeLights.map((l) => {
    const shaper = SHAPER_SPECS[l.shaper] || SHAPER_SPECS.octabox;
    const diff = DIFFUSER_SPECS[l.diffuser] || DIFFUSER_SPECS.double_diffuser;
    const [cr, cg, cb] = hexToRgb01(getEffectiveLightColor(l));

    const dx = l.x;
    const dy = l.y - 1.46;
    const dz = l.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const lx = dx / dist;
    const ly = dy / dist;
    const lz = dz / dist;

    // Diffuser softness controls subsurface wrap width (softbox wraps silky; hard snoot/reflector cuts crisp!)
    const softness = Math.max(0.12, Math.min(1.0, shaper.penumbra + diff.penumbraAdd));
    const wrap = 0.1 + softness * 0.44;

    const atten = 1 / (0.68 + 0.24 * dist * dist);
    const powerNorm = (l.power / 255) * shaper.efficiency * diff.intensityMul * atten;

    const isBgLight = l.role === "BG" || (l.z < -0.35 && Math.abs(l.yaw) > 135);
    const isFlag = l.role === "FLAG" || l.shaper === "black_vflat";
    const isRimCapable = !isFlag && (l.role === "RIM" || lz < 0.25);

    return {
      l,
      cr,
      cg,
      cb,
      lx,
      ly,
      lz,
      dist,
      wrap,
      powerNorm: isFlag ? 0 : powerNorm,
      softness,
      isBgLight,
      isFlag,
      isRimCapable,
    };
  });

  // Dominant key light horizontal direction for realistic directional floor & nose shadows
  let keyDirX = 0;
  let keyDirY = 0.25;
  let maxKeyPower = 0;
  for (const pl of parsedLights) {
    if (!pl.isBgLight && pl.powerNorm > maxKeyPower) {
      maxKeyPower = pl.powerNorm;
      keyDirX = pl.lx;
      keyDirY = pl.ly;
    }
  }

  // White balance relative to 5600K daylight
  const wbRef = kelvinToRGB(5600);
  const wbCam = kelvinToRGB(cam.kelvin || 5600);
  const wbR =
    Math.pow(wbRef.r / Math.max(1, wbCam.r), 0.62) *
    (cam.kelvin > 5600 ? 1 + (cam.kelvin - 5600) / 16000 : 1);
  const wbG = Math.pow(wbRef.g / Math.max(1, wbCam.g), 0.4);
  const wbB =
    Math.pow(wbRef.b / Math.max(1, wbCam.b), 0.62) *
    (cam.kelvin < 5600 ? 1 + (5600 - cam.kelvin) / 12000 : 1);

  // Prepare REAL 3D Backdrop linear buffer (with aperture-driven bokeh blur!)
  let bgLinear = null;
  if (bgPixelBuffer) {
    const normScale = useFloatRT ? 1.0 : 1 / 255;
    bgLinear = new Float32Array(width * height * 3);
    for (let y = 0; y < height; y++) {
      const srcRow = (height - 1 - y) * width * 4;
      const dstRow = y * width * 3;
      for (let x = 0; x < width; x++) {
        const si = srcRow + x * 4;
        const di = dstRow + x * 3;
        bgLinear[di] = bgPixelBuffer[si] * normScale * 1.08;
        bgLinear[di + 1] = bgPixelBuffer[si + 1] * normScale * 1.08;
        bgLinear[di + 2] = bgPixelBuffer[si + 2] * normScale * 1.08;
      }
    }
    // Realistic optical Aperture Bokeh blur on the 3D background!
    const ap = cam.aperture || 8;
    const bokehRadius = ap <= 1.6 ? 5 : ap <= 2.2 ? 4 : ap <= 3.2 ? 3 : ap <= 4.5 ? 2 : ap <= 5.8 ? 1 : 0;
    if (bokehRadius > 0) {
      bgLinear = blurLinearRgbBuffer(bgLinear, width, height, bokehRadius);
    }
  }

  // Fallback synthetic backdrop values if no 3D pixel buffer provided
  const bgHex = BACKDROP_COLORS[state.backdrop]?.hex || "#23252a";
  const [bgBaseR, bgBaseG, bgBaseB] = hexToRgb01(bgHex);
  const ambientLevel = 0.08 + (state.ambient / 100) * 0.62;

  // Camera framing: shotSize + focal + angle (high / low / dutch / side_r / side_l)
  const focal = cam.focal || 85;
  const camZ = Math.max(1.2, cam.pos?.z || 2.6);
  const shotSize = state.shotSize || "waist";
  const angleMode = cam.angle || "eye";
  const camXOffset = angleMode === "side_r" || angleMode === "side_l" ? 0 : (cam.pos?.x || 0) * 0.06;

  const srcW = relightData.width;
  const srcH = relightData.height;
  const srcAspect = srcW / Math.max(1, srcH);

  const focalFine = Math.max(0.86, Math.min(1.16, Math.pow(focal / 70, 0.2) * Math.pow(2.6 / camZ, 0.18)));

  let baseDrawH;
  let headTopMargin;
  if (relightData.isHeadshot) {
    const mult = shotSize === "bust" ? 1.05 : shotSize === "full" ? 0.78 : 0.92;
    baseDrawH = height * mult * focalFine;
    headTopMargin = height * (shotSize === "full" ? 0.14 : 0.06);
  } else {
    if (shotSize === "bust") {
      baseDrawH = height * 2.52 * focalFine;
      headTopMargin = height * 0.055;
    } else if (shotSize === "full") {
      baseDrawH = height * 0.87 * Math.min(1.06, Math.max(0.86, focalFine));
      headTopMargin = height * 0.055;
    } else {
      baseDrawH = height * 1.62 * focalFine;
      headTopMargin = height * 0.065;
    }
  }

  // Camera Angle framing adjustments!
  let angleYShift = 0;
  let rollRad = 0;
  if (angleMode === "high") {
    angleYShift = height * (shotSize === "bust" ? 0.075 : 0.055);
  } else if (angleMode === "low") {
    angleYShift = -height * (shotSize === "full" ? 0.025 : 0.04);
  } else if (angleMode === "dutch") {
    rollRad = ((cam.roll || -8) * Math.PI) / 180;
    baseDrawH *= 1.05;
  }

  const drawW = baseDrawH * srcAspect;
  const drawH = baseDrawH;
  const drawX = (width - drawW) * 0.5 - camXOffset * width;
  const drawY = headTopMargin + angleYShift;
  const feetY = drawY + drawH;

  const cosR = Math.cos(-rollRad);
  const sinR = Math.sin(-rollRad);
  const rotCx = width * 0.5;
  const rotCy = height * 0.5;

  // Neutral, physically honest ACES Filmic Tone Mapping (zero LUT tint!)
  const acesToSrgb = (v) => {
    if (v <= 0) return 0;
    const mapped = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
    const clamped = Math.max(0, Math.min(1, mapped));
    const srgb =
      clamped <= 0.0031308
        ? clamped * 12.92
        : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return Math.min(255, Math.max(0, Math.round(srgb * 255)));
  };

  const histR = new Uint32Array(64);
  const histG = new Uint32Array(64);
  const histB = new Uint32Array(64);
  const histL = new Uint32Array(64);

  const srcData = relightData.srcData;
  const nxArr = relightData.nxArr;
  const nyArr = relightData.nyArr;
  const nzArr = relightData.nzArr;
  const rimArr = relightData.rimArr;
  const skinArr = relightData.skinArr;
  const aoArr = relightData.aoArr;
  const lm = relightData.landmarks;

  const expMul = Math.min(1.85, Math.max(0.24, Math.pow(exposureGain, 0.72) * 0.88));
  const isoNoise = Math.max(0, Math.log2(Math.max(100, cam.iso || 100) / 100) * 2.1);
  let seed = 4242;
  const randNoise = () => {
    seed = (seed * 1664525 + 1013904223) | 0;
    return ((seed >>> 16) & 0xff) / 255 - 0.5;
  };

  // Precompute nose & chin directional shadow anchor in normalized portrait space
  const hasFaceGeom = Boolean(lm && lm.noseTip && lm.faceCenter);
  const noseX = hasFaceGeom ? lm.noseTip.x : 0.5;
  const noseY = hasFaceGeom ? lm.noseTip.y : 0.12;
  const faceRx = hasFaceGeom ? lm.faceRx : 0.14;
  const faceRy = hasFaceGeom ? lm.faceRy : 0.065;

  for (let y = 0; y < height; y++) {
    const yn = y / height;
    const vigY = (yn - 0.5) * 1.4;

    for (let x = 0; x < width; x++) {
      const xn = x / width;
      const vigX = (xn - 0.5) * 1.4;
      const vignette = Math.max(0.72, 1 - (vigX * vigX + vigY * vigY) * 0.15);

      // ---- 1. Sample REAL 3D Studio Backdrop (or fallback) ----
      let bR, bG, bB;
      if (bgLinear) {
        const bi = (y * width + x) * 3;
        bR = bgLinear[bi];
        bG = bgLinear[bi + 1];
        bB = bgLinear[bi + 2];
      } else {
        bR = bgBaseR * ambientLevel * 0.72;
        bG = bgBaseG * ambientLevel * 0.72;
        bB = bgBaseB * ambientLevel * 0.72;
      }

      // Soft directional shoe contact shadow in Full Shot mode (shifted opposite Key Light!)
      if (shotSize === "full" && !relightData.isHeadshot) {
        const shadowShiftX = -keyDirX * drawW * 0.18;
        const sdx = (x - (drawX + drawW * 0.5 + shadowShiftX)) / (drawW * 0.42);
        const sdy = (y - (feetY - drawH * 0.012)) / Math.max(7, height * 0.028);
        const shoeShadow = Math.exp(-(sdx * sdx + sdy * sdy) * 1.5);
        const darken = 1 - shoeShadow * 0.55;
        bR *= darken;
        bG *= darken;
        bB *= darken;
      }

      let finalR = bR;
      let finalG = bG;
      let finalB = bB;

      // ---- 2. Composite Anatomically-Relit Photorealistic Model ----
      let pxCoord = x;
      let pyCoord = y;
      if (rollRad) {
        const rx = x - rotCx;
        const ry = y - rotCy;
        pxCoord = rotCx + rx * cosR - ry * sinR;
        pyCoord = rotCy + rx * sinR + ry * cosR;
      }

      const sx = ((pxCoord - drawX) / drawW) * srcW;
      const sy = ((pyCoord - drawY) / drawH) * srcH;

      if (sx >= 0 && sx < srcW - 1 && sy >= 0 && sy < srcH - 1) {
        const x0 = sx | 0;
        const y0 = sy | 0;
        const fx = sx - x0;
        const fy = sy - y0;
        const p00 = (y0 * srcW + x0) * 4;
        const p10 = p00 + 4;
        const p01 = p00 + srcW * 4;
        const p11 = p01 + 4;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const alpha =
          (srcData[p00 + 3] * w00 +
            srcData[p10 + 3] * w10 +
            srcData[p01 + 3] * w01 +
            srcData[p11 + 3] * w11) /
          255;

        if (alpha > 0.015) {
          // Linear sRGB -> Physical Albedo
          const aR = Math.pow(
            (srcData[p00] * w00 + srcData[p10] * w10 + srcData[p01] * w01 + srcData[p11] * w11) / 255,
            2.2
          );
          const aG = Math.pow(
            (srcData[p00 + 1] * w00 + srcData[p10 + 1] * w10 + srcData[p01 + 1] * w01 + srcData[p11 + 1] * w11) / 255,
            2.2
          );
          const aB = Math.pow(
            (srcData[p00 + 2] * w00 + srcData[p10 + 2] * w10 + srcData[p01 + 2] * w01 + srcData[p11 + 2] * w11) / 255,
            2.2
          );

          const np = y0 * srcW + x0;
          const nx = nxArr[np];
          const ny = nyArr[np];
          const nz = nzArr[np];
          const rimFactor = rimArr[np];
          const isSkin = skinArr[np];
          const ao = aoArr[np];

          const uNorm = sx / srcW;
          const vNorm = sy / srcH;

          // Natural room fill (Studiolight ambient)
          let litR = ambientLevel * 0.26 * ao;
          let litG = ambientLevel * 0.25 * ao;
          let litB = ambientLevel * 0.26 * ao;

          let specR = 0,
            specG = 0,
            specB = 0;
          let negFillMul = 1.0;

          for (let i = 0; i < parsedLights.length; i++) {
            const pl = parsedLights[i];
            if (pl.isBgLight) continue;
            if (pl.isFlag) {
              // Black V-Flat / Flag absorbs ambient & side bounce on normals facing it!
              const facing = Math.max(0, nx * pl.lx + ny * pl.ly * 0.4 + nz * pl.lz * 0.5);
              const prox = Math.max(0.2, Math.min(1.0, 1.9 / Math.max(0.65, pl.dist)));
              const absorb = Math.min(0.68, (pl.l.power / 100) * 0.58 * prox);
              negFillMul *= 1 - facing * absorb;
              continue;
            }

            const ndotl = nx * pl.lx + ny * pl.ly + nz * pl.lz;

            // Directional Nose & Chin Micro-Shadow (authentic Butterfly / Rembrandt / Split feel!)
            let microShadow = 1.0;
            if (hasFaceGeom && pl.lz > 0.05) {
              // Projected nose shadow spot opposite the light direction
              const shOffX = -pl.lx * faceRx * 0.26;
              const shOffY = Math.max(0, pl.ly) * faceRy * 0.24;
              const nsdx = (uNorm - (noseX + shOffX)) / (faceRx * (0.18 + pl.softness * 0.14));
              const nsdy = (vNorm - (noseY + shOffY)) / (faceRy * (0.15 + pl.softness * 0.12));
              const nsr2 = nsdx * nsdx + nsdy * nsdy;
              if (nsr2 < 2.2) {
                const shadowStrength = (0.42 - pl.softness * 0.18) * Math.min(1, Math.abs(pl.lx) + Math.max(0, pl.ly));
                microShadow *= 1 - Math.exp(-nsr2 * 1.4) * Math.max(0.05, shadowStrength);
              }

              // Under-chin neck shadow cast by elevated lights!
              if (pl.ly > 0.12 && vNorm > lm.chinY - 0.005 && vNorm < lm.neckBotY) {
                const chinDx = (uNorm - (lm.faceCenter.x - pl.lx * faceRx * 0.18)) / (faceRx * 0.65);
                const chinDepth = (vNorm - lm.chinY) / Math.max(0.01, lm.neckBotY - lm.chinY);
                if (chinDx * chinDx < 1.3 && chinDepth > 0) {
                  const chinCast =
                    Math.exp(-chinDx * chinDx * 1.4) *
                    Math.max(0, 1 - chinDepth * 1.45) *
                    pl.ly *
                    (0.52 - pl.softness * 0.15);
                  microShadow *= 1 - Math.max(0, chinCast);
                }
              }
            }

            // Subsurface-Wrapped Diffuse shading with sculpted studio modeling
            const effWrap = isSkin > 0.5 ? pl.wrap + 0.08 : pl.wrap;
            const wrapped = Math.max(0, (ndotl + effWrap) / (1 + effWrap));
            const diffBase = Math.pow(wrapped, 1.52) * pl.powerNorm * 0.88 * microShadow * ao;

            // Warm Subsurface Scattering (SSS) terminator boost ONLY on skin!
            if (isSkin > 0.5) {
              const termBand = Math.exp(-Math.pow((ndotl + 0.06) * 3.4, 2)) * pl.powerNorm * 0.1 * microShadow;
              litR += pl.cr * (diffBase + termBand * 1.35);
              litG += pl.cg * (diffBase + termBand * 0.52);
              litB += pl.cb * (diffBase + termBand * 0.28);

              // Subtle velvet skin specular highlight (broad soft sheen on forehead/cheeks/nose)
              const hx = pl.lx;
              const hy = pl.ly;
              const hz = pl.lz + 1.0;
              const hInv = 1 / (Math.sqrt(hx * hx + hy * hy + hz * hz) || 1);
              const ndoth = Math.max(0, (nx * hx + ny * hy + nz * hz) * hInv);
              const specPow = 20 + (1 - pl.softness) * 28;
              const skinSpec = Math.pow(ndoth, specPow) * pl.powerNorm * 0.055 * microShadow;
              specR += pl.cr * skinSpec;
              specG += pl.cg * skinSpec;
              specB += pl.cb * skinSpec;
            } else {
              litR += pl.cr * diffBase;
              litG += pl.cg * diffBase;
              litB += pl.cb * diffBase;
            }

            // Directional Hair & Shoulder Rim Light Glow!
            if (pl.isRimCapable && rimFactor > 0.01) {
              const edgeDot = Math.max(0, nx * pl.lx * 1.4 + ny * pl.ly * 0.85 + 0.32);
              const rimStrength = rimFactor * edgeDot * pl.powerNorm * 0.88;
              specR += pl.cr * rimStrength;
              specG += pl.cg * rimStrength;
              specB += pl.cb * rimStrength;
            }
          }

          // Apply Black V-Flat Negative Fill absorption + Soft photographic highlight shoulder
          const softCap = (v) => v / (1 + v * 0.28);
          const nf = Math.max(0.28, negFillMul);
          const pR = aR * softCap(litR * nf) + specR * (0.28 + aR * 0.72);
          const pG = aG * softCap(litG * nf) + specG * (0.28 + aG * 0.72);
          const pB = aB * softCap(litB * nf) + specB * (0.28 + aB * 0.72);

          finalR = pR * alpha + finalR * (1 - alpha);
          finalG = pG * alpha + finalG * (1 - alpha);
          finalB = pB * alpha + finalB * (1 - alpha);
        }
      }

      // Apply Photographic Exposure, White Balance, Lens Vignette & Neutral ACES Tone Mapping
      const grain = isoNoise > 0 ? randNoise() * isoNoise : 0;
      let r = Math.min(255, Math.max(0, acesToSrgb(finalR * expMul * wbR * vignette) + grain));
      let g = Math.min(255, Math.max(0, acesToSrgb(finalG * expMul * wbG * vignette) + grain));
      let b = Math.min(255, Math.max(0, acesToSrgb(finalB * expMul * wbB * vignette) + grain));

      if (cam.monochrome) {
        const mono = 0.299 * r + 0.587 * g + 0.114 * b;
        const mNorm = mono / 255;
        const sCurve = mNorm < 0.5 ? 2 * mNorm * mNorm : 1 - Math.pow(-2 * mNorm + 2, 2) / 2;
        const bw = Math.round(mono * 0.62 + sCurve * 255 * 0.38);
        r = g = b = Math.min(255, Math.max(0, bw));
      }

      const di = (y * width + x) * 4;
      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = b;
      out[di + 3] = 255;

      if ((x & 1) === 0 && (y & 1) === 0) {
        histR[r >> 2]++;
        histG[g >> 2]++;
        histB[b >> 2]++;
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) | 0;
        histL[lum >> 2]++;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // ---- 3. Render Specular Eye Catchlights (Real Softbox/Stripbox/Ring reflections in irises!) ----
  drawEyeCatchlights(
    ctx,
    lm,
    parsedLights,
    { drawX, drawY, drawW, drawH, cx: rotCx, cy: rotCy, rollRad, scaleY: 1 },
    Boolean(cam.monochrome)
  );

  return { histR, histG, histB, histL };
}
