// =========================================================
// Lighting-Archive — Photorealistic Portrait Relighting Engine
// Subsurface-Wrapped Skin Shading + Silhouette Hair Rim Glow
// + Real Aperture Bokeh Backdrop + Smart Client-Side Cutout
// =========================================================

import {
  BACKDROP_COLORS,
  DIFFUSER_SPECS,
  SHAPER_SPECS,
  getEffectiveLightColor,
  kelvinToRGB,
} from "./presets.js";

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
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

export function processPortraitCutout(img, { removeBg = true, tolerance = 38, maxWidth = 680 } = {}) {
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

    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      alpha[i] = visited[i] ? 0 : data[i * 4 + 3];
    }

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
                const a = Math.max(
                  0,
                  Math.min(255, ((d - tolerance * 0.78) / (softMax - tolerance * 0.78)) * 255)
                );
                nextAlpha[pos] = Math.min(alpha[pos], a | 0);
              }
            }
          }
        }
      }
      alpha.set(nextAlpha);
    }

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

  const padX = Math.round((maxX - minX) * 0.05);
  const padTop = Math.round((maxY - minY) * 0.03);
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
 * Generates a velvet-smooth anatomical normal map (NO noisy luminance bumps around eyes!)
 * AND precomputes a fast RelightField (normals + rim edge mask) for photorealistic preview rendering.
 */
export function buildPortraitRelightData(portraitCanvas) {
  const w = portraitCanvas.width;
  const h = portraitCanvas.height;
  const src = portraitCanvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;

  // Per-row horizontal bounds of the opaque silhouette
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

  // Smooth edges vertically for buttery-smooth shading gradients
  const smoothL = new Float32Array(h);
  const smoothR = new Float32Array(h);
  const win = Math.max(6, Math.round(h * 0.025));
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

  const normalCanvas = document.createElement("canvas");
  normalCanvas.width = w;
  normalCanvas.height = h;
  const nCtx = normalCanvas.getContext("2d");
  const nImg = nCtx.createImageData(w, h);
  const out = nImg.data;
  const subjH = Math.max(1, botY - topY);

  // Float buffers for ultra-fast photorealistic preview relighting
  const nxArr = new Float32Array(w * h);
  const nyArr = new Float32Array(w * h);
  const nzArr = new Float32Array(w * h);
  const rimArr = new Float32Array(w * h);

  const rimThickness = Math.max(12, Math.round(w * 0.055));

  for (let y = 0; y < h; y++) {
    const lx = smoothL[y];
    const rx = smoothR[y];
    const span = Math.max(10, rx - lx);
    const yn = (y - topY) / subjH;

    // Gentle vertical curvature (top of hair tilts upward, shoulders catch top light)
    let ny = 0;
    if (yn < 0.14) {
      ny = ((0.14 - yn) / 0.14) * 0.42;
    } else if (yn >= 0.28 && yn < 0.4) {
      ny = Math.sin(((yn - 0.28) / 0.12) * Math.PI) * 0.18;
    }

    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const idx = p * 4;
      const a = src[idx + 3];
      if (a < 8) {
        out[idx] = 128;
        out[idx + 1] = 128;
        out[idx + 2] = 255;
        out[idx + 3] = 255;
        nzArr[p] = 1;
        continue;
      }

      // Smooth elliptical face/body curvature (NO dark Sobel artifacts around eyes!)
      const u = Math.max(-1, Math.min(1, ((x - lx) / span) * 2 - 1));
      const nx = Math.sign(u) * Math.pow(Math.abs(u), 1.1) * 0.72;
      const nz = Math.sqrt(Math.max(0.24, 1 - Math.min(0.76, nx * nx + ny * ny)));
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);

      const fnx = nx * inv;
      const fny = ny * inv;
      const fnz = nz * inv;

      nxArr[p] = fnx;
      nyArr[p] = fny;
      nzArr[p] = fnz;

      // Soft rim mask near outer silhouette edges (hair/cheeks/shoulders)
      const distL = Math.max(0, x - lx);
      const distR = Math.max(0, rx - x);
      const distTop = Math.max(0, y - topY);
      const minEdgeDist = Math.min(distL, distR, distTop * 1.4);
      const rim = Math.max(0, 1 - minEdgeDist / rimThickness);
      rimArr[p] = rim * rim;

      out[idx] = Math.round((fnx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((fny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((fnz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  nCtx.putImageData(nImg, 0, 0);

  return {
    width: w,
    height: h,
    srcData: src,
    nxArr,
    nyArr,
    nzArr,
    rimArr,
    normalCanvas,
    isHeadshot: w / Math.max(1, h) > 0.62,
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
 * Photorealistic Studio Camera Preview Renderer for Portrait Subject!
 * Renders:
 *  1. Studio cyclorama backdrop with real Aperture-dependent bokeh gradient & BG light pools
 *  2. Crisp, natural portrait with Subsurface-Wrapped multi-light relighting
 *  3. Directional Hair & Shoulder Rim Light glow in each light's exact Kelvin/Gel color
 *  4. Filmic ACES highlight shoulder (protects skin texture — NEVER chalk-white/scary!)
 *  5. Accurate photographic EV (f-stop, shutter, ISO, ND) & White Balance (K)
 *  6. Returns pixel buffers for the real-time RGB Histogram!
 */
export function renderPhotorealisticPortraitPreview({
  ctx,
  width,
  height,
  relightData,
  state,
  exposureGain,
}) {
  const imgData = ctx.createImageData(width, height);
  const out = imgData.data;

  const cam = state.camera;
  const soloId = state.soloLightId;
  const activeLights = (state.lights || []).filter(
    (l) => l.on && (!soloId || soloId === l.id)
  );

  // Precompute light vectors & optical intensities
  const parsedLights = activeLights.map((l) => {
    const shaper = SHAPER_SPECS[l.shaper] || SHAPER_SPECS.octabox;
    const diff = DIFFUSER_SPECS[l.diffuser] || DIFFUSER_SPECS.double_diffuser;
    const [cr, cg, cb] = hexToRgb01(getEffectiveLightColor(l));

    // Vector from subject face (0, 1.45, 0) toward light position (x, y, z)
    // Note: in portrait view, camera looks toward -Z, so +X in world is RIGHT on screen!
    const dx = l.x;
    const dy = l.y - 1.46;
    const dz = l.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const lx = dx / dist;
    const ly = dy / dist;
    const lz = dz / dist;

    // Diffuser softness controls subsurface wrap width (softbox wraps smoothly; hard light cuts sharper)
    const softness = Math.max(0.15, Math.min(1.0, shaper.penumbra + diff.penumbraAdd));
    const wrap = 0.24 + softness * 0.56; // 0.32 (hard) .. 0.80 (booklight/double diffuser)

    // Physical inverse-square falloff softened for studio modifiers
    const atten = 1 / (0.65 + 0.22 * dist * dist);
    const powerNorm = (l.power / 200) * shaper.efficiency * diff.intensityMul * atten;

    const isBgLight = l.role === "BG" || (l.z < -0.3 && Math.abs(l.yaw) > 135);
    const isRimCapable = l.role === "RIM" || lz < 0.22;

    return {
      l,
      cr,
      cg,
      cb,
      lx,
      ly,
      lz,
      wrap,
      powerNorm,
      softness,
      isBgLight,
      isRimCapable,
    };
  });

  // Backdrop base color + ambient room fill
  const bgHex = BACKDROP_COLORS[state.backdrop]?.hex || "#23252a";
  const [bgBaseR, bgBaseG, bgBaseB] = hexToRgb01(bgHex);
  const ambientLevel = 0.08 + (state.ambient / 100) * 0.62;

  // Aperture bokeh softness: wide f/1.4..f/2.8 makes backdrop pools creamier & smoother
  const bokehSpread = 0.55 + Math.max(0, (8 - (cam.aperture || 8)) / 8) * 0.45;

  // White balance multipliers relative to 5600K daylight
  const wbRef = kelvinToRGB(5600);
  const wbCam = kelvinToRGB(cam.kelvin || 5600);
  const wbR =
    Math.pow(wbRef.r / Math.max(1, wbCam.r), 0.62) *
    (cam.kelvin > 5600 ? 1 + (cam.kelvin - 5600) / 16000 : 1);
  const wbG = Math.pow(wbRef.g / Math.max(1, wbCam.g), 0.4);
  const wbB =
    Math.pow(wbRef.b / Math.max(1, wbCam.b), 0.62) *
    (cam.kelvin < 5600 ? 1 + (5600 - cam.kelvin) / 12000 : 1);

  // Camera framing transform: shotSize (bust / waist / full) + focal length + camera distance!
  const focal = cam.focal || 85;
  const camZ = Math.max(1.2, cam.pos?.z || 2.6);
  const camXOffset = (cam.pos?.x || 0) * 0.08;
  const shotSize = state.shotSize || "waist";

  const srcW = relightData.width;
  const srcH = relightData.height;
  const srcAspect = srcW / Math.max(1, srcH);

  // Subtle fine-zoom response to focal length & camera distance around the selected shot size
  const focalFine = Math.max(0.84, Math.min(1.18, Math.pow(focal / 65, 0.22) * Math.pow(2.6 / camZ, 0.2)));

  let baseDrawH;
  let headTopMargin;
  if (relightData.isHeadshot) {
    const mult = shotSize === "bust" ? 1.06 : shotSize === "full" ? 0.78 : 0.92;
    baseDrawH = height * mult * focalFine;
    headTopMargin = height * (shotSize === "full" ? 0.14 : 0.06);
  } else {
    // Full-body model (head-to-toe):
    // bust  -> chest & face close-up
    // waist -> classic interview / YouTube waist-up
    // full  -> complete head-to-shoes lookbook / stage full shot!
    if (shotSize === "bust") {
      baseDrawH = height * 2.48 * focalFine;
      headTopMargin = height * 0.06;
    } else if (shotSize === "full") {
      baseDrawH = height * 0.87 * Math.min(1.06, Math.max(0.86, focalFine));
      headTopMargin = height * 0.055;
    } else {
      // waist
      baseDrawH = height * 1.62 * focalFine;
      headTopMargin = height * 0.065;
    }
  }

  const drawW = baseDrawH * srcAspect;
  const drawH = baseDrawH;
  const drawX = (width - drawW) * 0.5 - camXOffset * width;
  const drawY = headTopMargin;
  const feetY = drawY + drawH;

  const backdropStyle = state.backdropStyle || "matte";
  // Pick floor tube uplight color for curtain style from any BG light or default studio violet
  const bgTubeLights = parsedLights.filter((pl) => pl.isBgLight);
  const tubeColor =
    bgTubeLights.length > 0
      ? [bgTubeLights[0].cr, bgTubeLights[0].cg, bgTubeLights[0].cb]
      : [0.58, 0.26, 0.92];

  // Filmic ACES-like shoulder curve (preserves creamy skin tones, NEVER chalk-white!)
  const filmic = (v) => {
    if (v <= 0) return 0;
    const x = v * 0.95;
    const mapped = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
    return Math.min(255, Math.max(0, Math.pow(Math.max(0, mapped), 1 / 2.15) * 255));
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

  // Subtle camera-level exposure scaling calibrated so EV 0.0 hits natural midtones
  const expMul = Math.min(2.3, Math.max(0.22, exposureGain * 0.92));

  for (let y = 0; y < height; y++) {
    const yn = y / height; // 0..1 top to bottom
    const vigY = (yn - 0.48) * 1.45;

    for (let x = 0; x < width; x++) {
      const xn = x / width;
      const vigX = (xn - 0.5) * 1.45;
      const vignette = Math.max(0.52, 1 - (vigX * vigX + vigY * vigY) * 0.24);

      // ---- 1. Render Studio Cyclorama Backdrop (Color + Calm Texture / Gradient / Curtain Tube Wash) ----
      let texMod = 1.0;
      if (backdropStyle === "canvas") {
        // Calm hand-painted linen/canvas studio mottle (smooth multi-frequency organic waves)
        const c1 = Math.sin(xn * 9.5 + yn * 5.2) * Math.cos(yn * 7.8 - xn * 4.1);
        const c2 = Math.sin(xn * 21.0 - yn * 16.5) * 0.45;
        const c3 = Math.cos((xn + yn) * 34.0) * 0.2;
        texMod = 0.92 + (c1 * 0.075 + c2 * 0.045 + c3 * 0.02);
      } else if (backdropStyle === "curtain") {
        // Realistic dark draped studio curtain vertical folds
        const fold =
          Math.sin(xn * 34.0 + Math.sin(yn * 4.0) * 0.35) * 0.5 +
          Math.sin(xn * 17.5 + 1.1) * 0.3 +
          Math.cos(xn * 55.0) * 0.15;
        texMod = 0.78 + fold * 0.24;
      }

      let bR = bgBaseR * ambientLevel * 0.76 * texMod;
      let bG = bgBaseG * ambientLevel * 0.76 * texMod;
      let bB = bgBaseB * ambientLevel * 0.76 * texMod;

      // Soft natural studio backlight halo when "gradient" style is active
      if (backdropStyle === "gradient") {
        const gdx = (xn - 0.5) * (width / height);
        const gdy = yn - 0.44;
        const halo = Math.exp(-(gdx * gdx + gdy * gdy) / (0.48 * bokehSpread));
        const haloAmt = 0.38 * halo;
        bR += (bgBaseR * 0.85 + 0.14) * haloAmt;
        bG += (bgBaseG * 0.85 + 0.14) * haloAmt;
        bB += (bgBaseB * 0.85 + 0.14) * haloAmt;
      }

      // Floor-upward RGB tube wash along draped curtain folds (inspired by real studio photo!)
      if (backdropStyle === "curtain") {
        const upGlow = Math.pow(Math.max(0, yn - 0.18) / 0.82, 1.95);
        const sideBoost = 0.55 + Math.pow(Math.abs(xn - 0.5) * 1.9, 1.4) * 0.85;
        const foldCatch = 0.72 + (texMod - 0.78) * 1.45;
        const tubeAmt = upGlow * sideBoost * foldCatch * 0.52;
        bR += tubeColor[0] * tubeAmt;
        bG += tubeColor[1] * tubeAmt;
        bB += tubeColor[2] * tubeAmt;
      }

      for (let i = 0; i < parsedLights.length; i++) {
        const pl = parsedLights[i];
        const poolX = 0.5 + pl.l.x * (pl.isBgLight ? 0.24 : -0.14);
        const poolY = Math.max(0.15, Math.min(0.92, 0.76 - (pl.l.y - 0.6) * 0.26));
        const dxp = (xn - poolX) * (width / height);
        const dyp = yn - poolY;
        const radius = (pl.isBgLight ? 0.68 : 0.82) * bokehSpread * (0.72 + pl.softness * 0.55);
        const falloff = Math.exp(-(dxp * dxp + dyp * dyp) / (radius * radius));

        const gridCut = pl.l.diffuser === "grid_30" && !pl.isBgLight ? 0.2 : 1.0;
        const bgWeight = (pl.isBgLight ? 0.85 : 0.32) * pl.powerNorm * falloff * gridCut;

        bR += (bgBaseR * pl.cr * bgWeight + pl.cr * bgWeight * 0.18) * texMod;
        bG += (bgBaseG * pl.cg * bgWeight + pl.cg * bgWeight * 0.18) * texMod;
        bB += (bgBaseB * pl.cb * bgWeight + pl.cb * bgWeight * 0.18) * texMod;
      }

      // Soft studio floor horizon & shoe contact shadow in Full Shot mode!
      if (shotSize === "full" && !relightData.isHeadshot) {
        const floorLineY = feetY / height - 0.06;
        if (yn > floorLineY) {
          const floorT = Math.min(1, (yn - floorLineY) / 0.12);
          bR *= 1 - floorT * 0.12;
          bG *= 1 - floorT * 0.12;
          bB *= 1 - floorT * 0.12;
        }
        const sdx = (x - (drawX + drawW * 0.5)) / (drawW * 0.44);
        const sdy = (y - (feetY - drawH * 0.015)) / Math.max(8, height * 0.032);
        const shoeShadow = Math.exp(-(sdx * sdx + sdy * sdy) * 1.4);
        const shadowDarken = 1 - shoeShadow * 0.52;
        bR *= shadowDarken;
        bG *= shadowDarken;
        bB *= shadowDarken;
      }

      let finalR = bR * vignette;
      let finalG = bG * vignette;
      let finalB = bB * vignette;

      // ---- 2. Composite Relit Photorealistic Portrait ----
      const sx = ((x - drawX) / drawW) * srcW;
      const sy = ((y - drawY) / drawH) * srcH;

      if (sx >= 0 && sx < srcW - 1 && sy >= 0 && sy < srcH - 1) {
        // Bilinear sample portrait RGB + Alpha for razor-smooth DSLR sharpness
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
          // Convert portrait sRGB albedo to linear light space for physical relighting!
          const aR = Math.pow(
            (srcData[p00] * w00 + srcData[p10] * w10 + srcData[p01] * w01 + srcData[p11] * w11) / 255,
            2.15
          );
          const aG = Math.pow(
            (srcData[p00 + 1] * w00 + srcData[p10 + 1] * w10 + srcData[p01 + 1] * w01 + srcData[p11 + 1] * w11) / 255,
            2.15
          );
          const aB = Math.pow(
            (srcData[p00 + 2] * w00 + srcData[p10 + 2] * w10 + srcData[p01 + 2] * w01 + srcData[p11 + 2] * w11) / 255,
            2.15
          );

          const np = y0 * srcW + x0;
          const nx = nxArr[np];
          const ny = nyArr[np];
          const nz = nzArr[np];
          const rimFactor = rimArr[np];

          // Gentle studio room fill so shadow side keeps lifelike warmth (never pitch-black horror!)
          let litR = ambientLevel * 0.42;
          let litG = ambientLevel * 0.41;
          let litB = ambientLevel * 0.42;

          // Accumulate directional Subsurface-Wrapped Diffuse + Rim Edge Glow
          let specR = 0,
            specG = 0,
            specB = 0;

          for (let i = 0; i < parsedLights.length; i++) {
            const pl = parsedLights[i];
            if (pl.isBgLight) continue;

            const ndotl = nx * pl.lx + ny * pl.ly + nz * pl.lz;
            // Subsurface wrap lighting: smooth skin rolloff past terminator!
            const wrapped = Math.max(0, (ndotl + pl.wrap) / (1 + pl.wrap));
            const diffContrib = Math.pow(wrapped, 1.28) * pl.powerNorm * 0.88;

            litR += pl.cr * diffContrib;
            litG += pl.cg * diffContrib;
            litB += pl.cb * diffContrib;

            // Natural hair & shoulder silhouette Rim Light glow!
            if (pl.isRimCapable && rimFactor > 0.01) {
              // Edge normal points more strongly sideways so backlights wrap around the rim
              const edgeDot = Math.max(0, nx * pl.lx * 1.35 + ny * pl.ly * 0.8 + 0.35);
              const rimStrength = rimFactor * edgeDot * pl.powerNorm * 0.85;
              specR += pl.cr * rimStrength;
              specG += pl.cg * rimStrength;
              specB += pl.cb * rimStrength;
            }
          }

          const pR = aR * litR + specR * (0.28 + aR * 0.72);
          const pG = aG * litG + specG * (0.28 + aG * 0.72);
          const pB = aB * litB + specB * (0.28 + aB * 0.72);

          finalR = pR * alpha + finalR * (1 - alpha);
          finalG = pG * alpha + finalG * (1 - alpha);
          finalB = pB * alpha + finalB * (1 - alpha);
        }
      }

      // Apply Photographic Exposure, White Balance & Filmic ACES Tone Mapping
      const rOut = filmic(finalR * expMul * wbR);
      const gOut = filmic(finalG * expMul * wbG);
      const bOut = filmic(finalB * expMul * wbB);

      const di = (y * width + x) * 4;
      out[di] = rOut;
      out[di + 1] = gOut;
      out[di + 2] = bOut;
      out[di + 3] = 255;

      if ((x & 1) === 0 && (y & 1) === 0) {
        histR[rOut >> 2]++;
        histG[gOut >> 2]++;
        histB[bOut >> 2]++;
        const lum = (0.299 * rOut + 0.587 * gOut + 0.114 * bOut) | 0;
        histL[lum >> 2]++;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return { histR, histG, histB, histL };
}
