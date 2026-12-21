// =========================================================
// Lighting-Archive — Pro 2D Top-View Lighting Plot & Call Sheet PNG Export
// =========================================================

import {
  BACKDROP_COLORS,
  BACKDROP_STYLES,
  DIFFUSER_SPECS,
  LIGHT_MODELS,
  SHAPER_SPECS,
  SHOT_SIZES,
  computeAimAngles,
  getEffectiveLightColor,
} from "./presets.js?v=2.18";

const WORLD_X_RANGE = 4.4;
const WORLD_Z_MIN = -2.8;
const WORLD_Z_MAX = 4.9;

function worldToCanvas(wx, wz, w, h) {
  const pad = 20;
  const usableW = w - pad * 2;
  const usableH = h - pad * 2;
  const scale = Math.min(usableW / (WORLD_X_RANGE * 2), usableH / (WORLD_Z_MAX - WORLD_Z_MIN));
  const cx = w / 2;
  const originY = pad + -WORLD_Z_MIN * scale;
  return {
    x: cx + wx * scale,
    y: originY + wz * scale,
    scale,
  };
}

function canvasToWorld(px, py, w, h) {
  const pad = 20;
  const usableW = w - pad * 2;
  const usableH = h - pad * 2;
  const scale = Math.min(usableW / (WORLD_X_RANGE * 2), usableH / (WORLD_Z_MAX - WORLD_Z_MIN));
  const cx = w / 2;
  const originY = pad + -WORLD_Z_MIN * scale;
  return {
    x: Math.max(-4.0, Math.min(4.0, (px - cx) / scale)),
    z: Math.max(-2.4, Math.min(4.1, (py - originY) / scale)),
  };
}

export function drawTopviewDiagram(ctx, width, height, state, options = {}) {
  const { interactive = true, showGuides = true } = options;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#101217";
  ctx.fillRect(0, 0, width, height);

  const origin = worldToCanvas(0, 0, width, height);
  const scale = origin.scale;

  // 1. Subtle Meter Grid
  ctx.strokeStyle = "rgba(255, 255, 255, 0.04)";
  ctx.lineWidth = 1;
  for (let gx = -4; gx <= 4; gx++) {
    const p1 = worldToCanvas(gx, WORLD_Z_MIN, width, height);
    const p2 = worldToCanvas(gx, WORLD_Z_MAX, width, height);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }
  for (let gz = -2; gz <= 4; gz++) {
    const p1 = worldToCanvas(-4, gz, width, height);
    const p2 = worldToCanvas(4, gz, width, height);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  // 2. Pro Polar Guides: 1m / 2m / 3m Concentric Circles + 45° / 90° / 135° Angle Rays!
  if (showGuides) {
    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
    ctx.lineWidth = 1;
    for (const meters of [1, 2, 3]) {
      const r = meters * scale;
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "rgba(154, 163, 178, 0.55)";
      ctx.font = "9px monospace";
      ctx.textAlign = "left";
      ctx.fillText(`${meters}m`, origin.x + r + 3, origin.y - 3);
    }

    // Radial angle lines (45°, 90°, 135° left & right from camera axis +Z)
    const rayLen = 3.1 * scale;
    const anglesDeg = [-135, -90, -45, 45, 90, 135];
    ctx.strokeStyle = "rgba(234, 179, 8, 0.11)";
    for (const deg of anglesDeg) {
      const rad = (deg * Math.PI) / 180;
      const ex = origin.x + Math.sin(rad) * rayLen;
      const ey = origin.y + Math.cos(rad) * rayLen;
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      const lx = origin.x + Math.sin(rad) * (rayLen + 11);
      const ly = origin.y + Math.cos(rad) * (rayLen + 11);
      ctx.fillStyle = "rgba(234, 179, 8, 0.38)";
      ctx.font = "8.5px monospace";
      ctx.textAlign = "center";
      ctx.fillText(`${Math.abs(deg)}°`, lx, ly + 3);
    }
    ctx.restore();
  }

  // Center axes
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.beginPath();
  ctx.moveTo(origin.x, 12);
  ctx.lineTo(origin.x, height - 12);
  ctx.moveTo(12, origin.y);
  ctx.lineTo(width - 12, origin.y);
  ctx.stroke();

  // 3. Backdrop Sweep Line
  const bgL = worldToCanvas(-2.0, -2.15, width, height);
  const bgR = worldToCanvas(2.0, -2.15, width, height);
  const bgHex = BACKDROP_COLORS[state.backdrop]?.hex || "#2c2f36";
  ctx.strokeStyle = bgHex === "#23252a" ? "#6c7382" : bgHex;
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(bgL.x, bgL.y);
  ctx.lineTo(bgR.x, bgR.y);
  ctx.stroke();

  ctx.fillStyle = "#7d8799";
  ctx.font = "9.5px monospace";
  ctx.textAlign = "center";
  ctx.fillText(
    `BACKDROP · ${(BACKDROP_COLORS[state.backdrop]?.label || "").toUpperCase()}`,
    origin.x,
    bgL.y - 7
  );

  // 4. Light Beam Cones
  const soloId = state.soloLightId;
  for (const light of state.lights || []) {
    const isLit = light.on && (!soloId || soloId === light.id);
    if (!isLit) continue;

    const p = worldToCanvas(light.x, light.z, width, height);
    const colorHex = getEffectiveLightColor(light);
    const yawRad = ((light.yaw || 0) * Math.PI) / 180;
    const dirX = Math.sin(yawRad);
    const dirZ = Math.cos(yawRad);
    const baseAngle = Math.atan2(dirZ, dirX);
    const spec = SHAPER_SPECS[light.shaper] || SHAPER_SPECS.octabox;
    const spread = Math.min(0.62, spec.angle * 0.55);
    const beamLen = (1.5 + (light.power / 500) * 1.9) * scale;

    const grad = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, beamLen);
    grad.addColorStop(0, hexToRgba(colorHex, 0.34));
    grad.addColorStop(1, hexToRgba(colorHex, 0.0));

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.arc(p.x, p.y, beamLen, baseAngle - spread, baseAngle + spread);
    ctx.closePath();
    ctx.fill();
  }

  // 5. Camera FOV Cone + Red Camera Icon
  const camPos = state.camera?.pos || { x: 0, y: 1.48, z: 2.65 };
  const cp = worldToCanvas(camPos.x, camPos.z, width, height);
  const camToSubjAng = Math.atan2(origin.y - cp.y, origin.x - cp.x);
  const focal = state.camera?.focal || 85;
  const hFov = Math.atan(36 / (2 * focal));
  const fovLen = Math.hypot(origin.x - cp.x, origin.y - cp.y) * 1.1;

  ctx.fillStyle = "rgba(224, 70, 70, 0.09)";
  ctx.strokeStyle = "rgba(224, 70, 70, 0.42)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cp.x, cp.y);
  ctx.arc(cp.x, cp.y, fovLen, camToSubjAng - hFov, camToSubjAng + hFov);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.translate(cp.x, cp.y);
  ctx.rotate(camToSubjAng + Math.PI / 2);
  ctx.fillStyle = "#e04646";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(-9, -6, 18, 13, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#16181c";
  ctx.fillRect(-4, -10, 8, 5);
  ctx.restore();

  const angleMap = {
    eye: "EYE",
    side_r: "3/4 R",
    side_l: "3/4 L",
    high: "HIGH",
    low: "LOW",
    dutch: "DUTCH",
  };
  const angleBadge = angleMap[state.camera?.angle || "eye"] || "EYE";
  ctx.fillStyle = "#ff8f8f";
  ctx.font = "bold 9px monospace";
  ctx.textAlign = "center";
  ctx.fillText(`CAM ${focal}mm · ${angleBadge}`, cp.x, cp.y + 18);

  // 6. Selected Light Live Distance & Angle Telemetry Line
  const selectedLight = interactive
    ? (state.lights || []).find((l) => l.id === state.selectedLightId)
    : null;
  if (selectedLight) {
    const sp = worldToCanvas(selectedLight.x, selectedLight.z, width, height);
    const distM = Math.hypot(selectedLight.x, selectedLight.z);
    const angleDeg = Math.round(Math.abs((Math.atan2(selectedLight.x, selectedLight.z) * 180) / Math.PI));

    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "rgba(234, 179, 8, 0.65)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(origin.x, origin.y);
    ctx.lineTo(sp.x, sp.y);
    ctx.stroke();
    ctx.restore();

    const mx = (origin.x + sp.x) * 0.5;
    const my = (origin.y + sp.y) * 0.5 + 14;
    const label = `${distM.toFixed(1)}m · ${angleDeg}°`;
    ctx.font = "bold 9.5px monospace";
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = "rgba(16, 18, 23, 0.88)";
    ctx.strokeStyle = "rgba(234, 179, 8, 0.65)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(mx - tw / 2, my - 9, tw, 16, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#facc15";
    ctx.textAlign = "center";
    ctx.fillText(label, mx, my + 2.5);
  }

  // 7. Subject Marker at (0, 0)
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.fillStyle = "#3b5878";
  ctx.strokeStyle = "#9ab4d0";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(0, 0, 15, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#e8c8b0";
  ctx.beginPath();
  ctx.arc(0, 2, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-2.5, 8.5);
  ctx.lineTo(0, 12);
  ctx.lineTo(2.5, 8.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 8. Lights Markers
  for (const light of state.lights || []) {
    const p = worldToCanvas(light.x, light.z, width, height);
    const isSelected = interactive && light.id === state.selectedLightId;
    const isLit = light.on && (!soloId || soloId === light.id);
    const colorHex = getEffectiveLightColor(light);
    const yawRad = ((light.yaw || 0) * Math.PI) / 180;
    const rot = Math.atan2(Math.cos(yawRad), Math.sin(yawRad));

    ctx.save();
    ctx.translate(p.x, p.y);

    if (isSelected) {
      ctx.strokeStyle = "#eab308";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.rotate(rot);

    ctx.fillStyle = isLit ? colorHex : "#3b404a";
    ctx.strokeStyle = isSelected ? "#eab308" : "#ffffff";
    ctx.lineWidth = isSelected ? 2 : 1.2;

    if (light.shaper === "softbox") {
      ctx.beginPath();
      ctx.rect(-5, -11, 10, 22);
      ctx.fill();
      ctx.stroke();
    } else if (light.shaper === "octabox" || light.shaper === "parabolic") {
      ctx.beginPath();
      ctx.moveTo(-7, -10);
      ctx.lineTo(6, -12);
      ctx.lineTo(6, 12);
      ctx.lineTo(-7, 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.strokeStyle = isSelected ? "#eab308" : "rgba(255,255,255,0.75)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(14, 0);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = isSelected ? "#facc15" : "#cdd4e0";
    ctx.font = "bold 9.5px monospace";
    ctx.textAlign = "center";
    ctx.fillText(light.role || "LIGHT", p.x, p.y - 16);
  }
}

export function renderTopviewDataUrl(setupState, width = 380, height = 270) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  drawTopviewDiagram(ctx, width, height, setupState, { interactive: false, showGuides: true });
  return canvas.toDataURL("image/png");
}

/**
 * Exports a studio-grade 1280x880 Lighting Call Sheet / Plot PNG
 * ready to share on mobile or print for on-set crew!
 */
export async function downloadLightingSheetPng(setupState, previewDataUrl, modelLabel = "3D Studio Model") {
  const W = 1280;
  const H = 880;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  // Background
  ctx.fillStyle = "#0e1015";
  ctx.fillRect(0, 0, W, H);

  // Top Header Strip
  ctx.fillStyle = "#161920";
  ctx.fillRect(0, 0, W, 74);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.moveTo(0, 74);
  ctx.lineTo(W, 74);
  ctx.stroke();

  // Brand + Title
  ctx.fillStyle = "#eab308";
  ctx.beginPath();
  ctx.arc(34, 37, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#9aa3b2";
  ctx.font = "bold 13px monospace";
  ctx.textAlign = "left";
  ctx.fillText("LIGHTING-ARCHIVE · ON-SET LIGHTING PLOT", 50, 29);

  ctx.fillStyle = "#f1f5f9";
  ctx.font = "bold 22px 'Pretendard', 'Segoe UI', sans-serif";
  ctx.fillText(setupState.title || "Untitled Lighting Setup", 50, 56);

  // Right Header Pills (Media / Shot Size / Date)
  const mediaLabel = setupState.media === "video" ? "VIDEO" : "PHOTO";
  const shotLabel = SHOT_SIZES[setupState.shotSize]?.short || "웨이스트샷";
  const dateStr = new Date().toISOString().slice(0, 10);
  ctx.textAlign = "right";
  ctx.fillStyle = "#eab308";
  ctx.font = "bold 13px monospace";
  ctx.fillText(`${mediaLabel}  ·  ${shotLabel}  ·  ${dateStr}`, W - 36, 44);

  // Two Main Visual Panels: Camera Preview (Left) & 2D Topview Plot (Right)
  const boxY = 96;
  const boxH = 385;
  const boxW = 590;

  // Left Box: Camera Preview
  ctx.fillStyle = "#14171e";
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(36, boxY, boxW, boxH, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#9aa3b2";
  ctx.font = "bold 12px monospace";
  ctx.textAlign = "left";
  ctx.fillText("CAMERA RESULT PREVIEW", 52, boxY + 24);

  if (previewDataUrl) {
    await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const maxW = boxW - 24;
        const maxH = boxH - 46;
        const sc = Math.min(maxW / img.width, maxH / img.height);
        const dw = img.width * sc;
        const dh = img.height * sc;
        ctx.drawImage(img, 36 + (boxW - dw) / 2, boxY + 34 + (maxH - dh) / 2, dw, dh);
        resolve();
      };
      img.onerror = resolve;
      img.src = previewDataUrl;
    });
  }

  // Right Box: High-Res 2D Topview Diagram
  const rightX = 36 + boxW + 28;
  ctx.fillStyle = "#14171e";
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  ctx.beginPath();
  ctx.roundRect(rightX, boxY, boxW, boxH, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#9aa3b2";
  ctx.font = "bold 12px monospace";
  ctx.textAlign = "left";
  ctx.fillText("TOP-VIEW LIGHTING DIAGRAM (1m / 2m / 3m · 45° / 90° / 135°)", rightX + 16, boxY + 24);

  const tvCanvas = document.createElement("canvas");
  tvCanvas.width = boxW - 24;
  tvCanvas.height = boxH - 46;
  drawTopviewDiagram(tvCanvas.getContext("2d"), tvCanvas.width, tvCanvas.height, setupState, {
    interactive: false,
    showGuides: true,
  });
  ctx.drawImage(tvCanvas, rightX + 12, boxY + 34);

  // Middle Camera EXIF & Scene Strip
  const exifY = boxY + boxH + 18;
  ctx.fillStyle = "#161922";
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.roundRect(36, exifY, W - 72, 48, 8);
  ctx.fill();
  ctx.stroke();

  const c = setupState.camera;
  const bgName = BACKDROP_COLORS[setupState.backdrop]?.label || setupState.backdrop;
  const bgStyleName = BACKDROP_STYLES[setupState.backdropStyle]?.short || "매트";
  const exifLine = [
    `CAMERA: ${c.aspect}`,
    `${c.focal}mm`,
    `f/${c.aperture}`,
    `1/${c.shutter}s${c.fps ? ` (${c.fps}fps)` : ""}`,
    `ISO ${c.iso}`,
    `WB ${c.kelvin}K`,
    `ND ${c.nd}`,
    c.monochrome ? "B&W" : "",
    `|  BG: ${bgName} (${bgStyleName})`,
    `|  MODEL: ${modelLabel}`,
  ]
    .filter(Boolean)
    .join("   ");

  ctx.fillStyle = "#e2e8f0";
  ctx.font = "bold 12.5px monospace";
  ctx.textAlign = "left";
  ctx.fillText(exifLine, 54, exifY + 29);

  // Bottom Equipment Setlist Table
  const tblY = exifY + 66;
  const tblH = H - tblY - 26;
  ctx.fillStyle = "#14171e";
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.roundRect(36, tblY, W - 72, tblH, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#eab308";
  ctx.font = "bold 12px monospace";
  ctx.fillText("LIGHTING EQUIPMENT & PLACEMENT SHEET", 54, tblY + 26);

  const headers = ["ROLE", "BRAND / MODEL", "SHAPER & DIFFUSER", "OUTPUT / COLOR", "POSITION (DIST · ANGLE · HEIGHT)"];
  const cols = [54, 136, 445, 735, 935];
  ctx.fillStyle = "#7d8799";
  ctx.font = "bold 11px monospace";
  headers.forEach((h, i) => ctx.fillText(h, cols[i], tblY + 50));

  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.moveTo(50, tblY + 58);
  ctx.lineTo(W - 50, tblY + 58);
  ctx.stroke();

  const lights = (setupState.lights || []).slice(0, 6);
  lights.forEach((l, idx) => {
    const ry = tblY + 84 + idx * 34;
    const model =
      (l.modelId && LIGHT_MODELS[l.modelId]) ||
      (l.sourceType === "continuous" ? LIGHT_MODELS.aputure_200xs : LIGHT_MODELS.profoto_d2);
    const shaper = SHAPER_SPECS[l.shaper]?.short || l.shaper;
    const diff = DIFFUSER_SPECS[l.diffuser]?.short || l.diffuser;
    const dist = Math.hypot(l.x, l.z).toFixed(1);
    const deg = Math.round(Math.abs((Math.atan2(l.x, l.z) * 180) / Math.PI));

    ctx.fillStyle = l.on ? "#facc15" : "#64748b";
    ctx.font = "bold 12px monospace";
    ctx.fillText(l.role + (l.on ? "" : " (OFF)"), cols[0], ry);

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "12.5px 'Pretendard', 'Segoe UI', sans-serif";
    ctx.fillText(`${model.brand} ${model.model}`, cols[1], ry);

    ctx.fillStyle = "#cbd5e1";
    ctx.fillText(`${shaper} · ${diff}`, cols[2], ry);

    ctx.fillStyle = "#e2e8f0";
    ctx.font = "12px monospace";
    const gelText = l.gel && l.gel !== "none" ? ` + ${l.gel.toUpperCase()}` : "";
    ctx.fillText(`${l.power}${model.unit} · ${l.kelvin}K${gelText}`, cols[3], ry);

    ctx.fillStyle = "#94a3b8";
    ctx.fillText(`${dist}m · ${deg}° · H ${l.y.toFixed(1)}m (${l.x}, ${l.z})`, cols[4], ry);
  });

  // Trigger download
  const safeName = (setupState.title || "lighting-plot")
    .replace(/[^\w가-힣-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = `lighting-plot-${safeName || "studio"}.png`;
  a.click();
}

function hexToRgba(hex, alpha) {
  const clean = (hex || "#ffffff").replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) || 255;
  const g = parseInt(clean.slice(2, 4), 16) || 255;
  const b = parseInt(clean.slice(4, 6), 16) || 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class TopviewController {
  constructor(canvas, { getState, onSelectLight, onMoveLight, onMoveCamera }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.getState = getState;
    this.onSelectLight = onSelectLight;
    this.onMoveLight = onMoveLight;
    this.onMoveCamera = onMoveCamera;

    this.dragging = null;
    this._bindEvents();
  }

  render() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(260, Math.round(rect.width || 360));
    const h = Math.max(190, Math.round(rect.height || 250));

    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }

    this.ctx.save();
    this.ctx.scale(dpr, dpr);
    drawTopviewDiagram(this.ctx, w, h, this.getState(), { interactive: true, showGuides: true });
    this.ctx.restore();
  }

  _getPointerPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      w: rect.width,
      h: rect.height,
    };
  }

  _bindEvents() {
    this.canvas.addEventListener("pointerdown", (e) => {
      const { x, y, w, h } = this._getPointerPos(e);
      const state = this.getState();

      for (const light of state.lights) {
        const p = worldToCanvas(light.x, light.z, w, h);
        if (Math.hypot(x - p.x, y - p.y) <= 19) {
          this.dragging = { type: "light", id: light.id };
          this.canvas.setPointerCapture(e.pointerId);
          if (this.onSelectLight) this.onSelectLight(light.id);
          return;
        }
      }

      const camPos = state.camera?.pos || { x: 0, y: 1.52, z: 2.85 };
      const cp = worldToCanvas(camPos.x, camPos.z, w, h);
      if (Math.hypot(x - cp.x, y - cp.y) <= 19) {
        this.dragging = { type: "camera" };
        this.canvas.setPointerCapture(e.pointerId);
      }
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const { x, y, w, h } = this._getPointerPos(e);
      const world = canvasToWorld(x, y, w, h);
      const state = this.getState();

      if (this.dragging.type === "light") {
        const light = state.lights.find((l) => l.id === this.dragging.id);
        if (!light) return;
        const nx = Math.round(world.x * 20) / 20;
        const nz = Math.round(world.z * 20) / 20;
        const targetY = state.subject === "product" ? 1.15 : 1.46;
        const aim =
          light.role === "BG"
            ? { yaw: light.yaw, pitch: light.pitch }
            : computeAimAngles(nx, light.y, nz, { x: 0, y: targetY, z: 0 });
        if (this.onMoveLight) this.onMoveLight(light.id, nx, nz, aim.yaw, aim.pitch);
      } else if (this.dragging.type === "camera") {
        const nx = Math.round(world.x * 20) / 20;
        const nz = Math.max(0.85, Math.round(world.z * 20) / 20);
        if (this.onMoveCamera) this.onMoveCamera(nx, nz);
      }
    });

    const endDrag = () => {
      this.dragging = null;
    };
    this.canvas.addEventListener("pointerup", endDrag);
    this.canvas.addEventListener("pointercancel", endDrag);
  }
}
