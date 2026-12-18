// =========================================================
// Lighting-Archive — Interactive 2D Top-View Lighting Diagram
// =========================================================

import {
  BACKDROP_COLORS,
  SHAPER_SPECS,
  computeAimAngles,
  getEffectiveLightColor,
} from "./presets.js";

const WORLD_X_RANGE = 4.4; // -4.4m .. +4.4m
const WORLD_Z_MIN = -2.8;  // backdrop side
const WORLD_Z_MAX = 4.9;   // camera side (extra margin for CAM label)

function worldToCanvas(wx, wz, w, h) {
  const pad = 20;
  const usableW = w - pad * 2;
  const usableH = h - pad * 2;
  const scale = Math.min(usableW / (WORLD_X_RANGE * 2), usableH / (WORLD_Z_MAX - WORLD_Z_MIN));
  const cx = w / 2;
  const originY = pad + (-WORLD_Z_MIN) * scale;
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
  const originY = pad + (-WORLD_Z_MIN) * scale;
  return {
    x: Math.max(-4.0, Math.min(4.0, (px - cx) / scale)),
    z: Math.max(-2.4, Math.min(4.1, (py - originY) / scale)),
  };
}

export function drawTopviewDiagram(ctx, width, height, state, options = {}) {
  const { interactive = true } = options;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#131519";
  ctx.fillRect(0, 0, width, height);

  const origin = worldToCanvas(0, 0, width, height);
  const scale = origin.scale;

  // 1. Meter Grid
  ctx.strokeStyle = "#20242c";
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

  // Center axes
  ctx.strokeStyle = "#2d323e";
  ctx.beginPath();
  ctx.moveTo(origin.x, 12);
  ctx.lineTo(origin.x, height - 12);
  ctx.moveTo(12, origin.y);
  ctx.lineTo(width - 12, origin.y);
  ctx.stroke();

  // 2. Backdrop Sweep Line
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

  ctx.fillStyle = "#778091";
  ctx.font = "10px monospace";
  ctx.textAlign = "center";
  ctx.fillText("BACKDROP", origin.x, bgL.y - 7);

  // 3. Light Beam Cones (drawn underneath icons)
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

  // 4. Camera FOV Cone + Red Camera Icon
  const camPos = state.camera?.pos || { x: 0, y: 1.52, z: 2.85 };
  const cp = worldToCanvas(camPos.x, camPos.z, width, height);
  const camToSubjAng = Math.atan2(origin.y - cp.y, origin.x - cp.x);
  const focal = state.camera?.focal || 85;
  const hFov = Math.atan(36 / (2 * focal));
  const fovLen = Math.hypot(origin.x - cp.x, origin.y - cp.y) * 1.1;

  ctx.fillStyle = "rgba(224, 70, 70, 0.10)";
  ctx.strokeStyle = "rgba(224, 70, 70, 0.45)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cp.x, cp.y);
  ctx.arc(cp.x, cp.y, fovLen, camToSubjAng - hFov, camToSubjAng + hFov);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Camera Marker
  ctx.save();
  ctx.translate(cp.x, cp.y);
  ctx.rotate(camToSubjAng + Math.PI / 2);
  ctx.fillStyle = "#e04646";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-9, -6, 18, 13, 3);
  ctx.fill();
  ctx.stroke();
  // Lens stub
  ctx.fillStyle = "#16181c";
  ctx.fillRect(-4, -10, 8, 5);
  ctx.restore();

  ctx.fillStyle = "#ff8585";
  ctx.font = "bold 9.5px monospace";
  ctx.textAlign = "center";
  ctx.fillText(`CAM ${focal}mm`, cp.x, cp.y + 18);

  // 5. Subject Marker at (0, 0)
  ctx.save();
  ctx.translate(origin.x, origin.y);
  // Shoulders oval + head circle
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
  // Nose indicator facing +Z (downward toward camera)
  ctx.beginPath();
  ctx.moveTo(-2.5, 8.5);
  ctx.lineTo(0, 12);
  ctx.lineTo(2.5, 8.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 6. Lights Markers
  for (const light of state.lights || []) {
    const p = worldToCanvas(light.x, light.z, width, height);
    const isSelected = interactive && light.id === state.selectedLightId;
    const isLit = light.on && (!soloId || soloId === light.id);
    const colorHex = getEffectiveLightColor(light);
    const yawRad = ((light.yaw || 0) * Math.PI) / 180;
    const rot = Math.atan2(Math.cos(yawRad), Math.sin(yawRad));

    ctx.save();
    ctx.translate(p.x, p.y);

    // Selection halo
    if (isSelected) {
      ctx.strokeStyle = "#e8b931";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.rotate(rot);

    // Shaper silhouette
    ctx.fillStyle = isLit ? colorHex : "#3b404a";
    ctx.strokeStyle = isSelected ? "#e8b931" : "#ffffff";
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

    // Direction arrow tick
    ctx.strokeStyle = isSelected ? "#e8b931" : "rgba(255,255,255,0.75)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(14, 0);
    ctx.stroke();
    ctx.restore();

    // Label
    ctx.fillStyle = isSelected ? "#f5c946" : "#cdd4e0";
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
  drawTopviewDiagram(ctx, width, height, setupState, { interactive: false });
  return canvas.toDataURL("image/png");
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

    this.dragging = null; // { type: 'light' | 'camera', id?: string }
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
    drawTopviewDiagram(this.ctx, w, h, this.getState(), { interactive: true });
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

      // Hit-test lights first
      for (const light of state.lights) {
        const p = worldToCanvas(light.x, light.z, w, h);
        if (Math.hypot(x - p.x, y - p.y) <= 19) {
          this.dragging = { type: "light", id: light.id };
          this.canvas.setPointerCapture(e.pointerId);
          if (this.onSelectLight) this.onSelectLight(light.id);
          return;
        }
      }

      // Hit-test camera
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
        const targetY = state.subject === "product" ? 1.15 : 1.48;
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
