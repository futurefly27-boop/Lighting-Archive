// =========================================================
// Lighting-Archive — Three.js Photorealistic Loft Studio Engine
// + Real-time Subsurface Portrait Camera Preview & Histogram
// =========================================================

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  BACKDROP_COLORS,
  DIFFUSER_SPECS,
  SHAPER_SPECS,
  getEffectiveLightColor,
  kelvinToRGB,
} from "./presets.js";
import {
  buildPortraitRelightData,
  loadImage,
  processPortraitCutout,
  renderPhotorealisticPortraitPreview,
} from "./portrait-relight.js";

const DEFAULT_PORTRAIT_URL = "./assets/model-korean-female.png";

export class Studio3DEngine {
  constructor({
    stageCanvas,
    previewCanvas,
    histogramCanvas,
    onSelectLight,
    onReady,
  }) {
    this.stageCanvas = stageCanvas;
    this.previewCanvas = previewCanvas;
    this.previewCtx = previewCanvas.getContext("2d", { willReadFrequently: true });
    this.histogramCanvas = histogramCanvas;
    this.histCtx = histogramCanvas.getContext("2d");
    this.onSelectLight = onSelectLight;
    this.onReady = onReady;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#2a2d34");
    this.scene.fog = new THREE.Fog("#2a2d34", 10, 22);

    // Orbit (Stage) Camera — wide set.a.light 3D studio overview
    this.orbitCamera = new THREE.PerspectiveCamera(42, 16 / 10, 0.1, 45);
    this.orbitCamera.position.set(3.65, 2.25, 4.95);

    // Studio Capture Camera (used for product/sphere 3D rendering)
    this.studioCamera = new THREE.PerspectiveCamera(26, 4 / 3, 0.1, 30);

    // Main WebGLRenderer
    this.renderer = new THREE.WebGLRenderer({
      canvas: stageCanvas,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    // PMREM Studio Room Environment Map (gives realistic metallic sheen on stands, lenses & floor!)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    pmrem.dispose();

    // Offscreen render target for Product / Sphere 3D preview
    this.rtWidth = 420;
    this.rtHeight = 315;
    this.renderTarget = new THREE.WebGLRenderTarget(this.rtWidth, this.rtHeight, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    this.pixelBuffer = new Uint8Array(this.rtWidth * this.rtHeight * 4);
    this.previewCanvas.width = this.rtWidth;
    this.previewCanvas.height = this.rtHeight;
    this.previewImageData = this.previewCtx.createImageData(this.rtWidth, this.rtHeight);

    // OrbitControls
    this.controls = new OrbitControls(this.orbitCamera, stageCanvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 1.22, -0.1);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 11;

    // 1. Real Studio Ambient Light
    this.ambientLight = new THREE.HemisphereLight(0xe4e9f5, 0x262930, 0.25);
    this.scene.add(this.ambientLight);

    // 2. Editor Loft Worklight (always keeps the 3D studio room bright, warm & realistic like set.a.light 3D!)
    this.editorLightGroup = new THREE.Group();
    const editorHemi = new THREE.HemisphereLight(0xf6f7fa, 0x626670, 1.4);
    const editorDir = new THREE.DirectionalLight(0xfffcf5, 0.62);
    editorDir.position.set(2.8, 4.8, 3.6);
    const editorFill = new THREE.DirectionalLight(0xdce6f5, 0.28);
    editorFill.position.set(-3.2, 2.5, 2.5);
    this.editorLightGroup.add(editorHemi, editorDir, editorFill);
    this.scene.add(this.editorLightGroup);

    this.roomGroup = new THREE.Group();
    this.scene.add(this.roomGroup);

    this.subjectGroup = new THREE.Group();
    this.scene.add(this.subjectGroup);

    this.lightsGroup = new THREE.Group();
    this.scene.add(this.lightsGroup);

    this.helperGroup = new THREE.Group();
    this.scene.add(this.helperGroup);

    this.lightObjects = new Map();
    this.selectedLightId = null;
    this.currentState = null;
    this.previewDirty = true;
    this.lastPreviewTime = 0;
    this._backdropTexCache = new Map();
    this._lastBackdropStyle = null;
    this.floorTubesGroup = null;

    // Portrait Asset & Relight Data
    this.portraitCanvas = null;
    this.portraitRelightData = null;
    this.portraitMeta = { isHeadshot: false, name: "기본 모델 (20대 한국인)" };
    this.portraitMesh = null;

    // Raycaster for clicking lights inside 3D viewport
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };

    this._buildPhotorealStudioLoft();
    this._buildCameraRigMesh();
    this._setupEvents();
    this.resize();
    this._animate();

    // Load default pretty 20s Korean editorial model
    this.setPortraitFromUrl(DEFAULT_PORTRAIT_URL, {
      removeBg: false,
      name: "기본 모델 (20대 한국인)",
    }).finally(() => {
      if (this.onReady) this.onReady();
    });
  }

  _makeConcreteTexture(baseColor, noiseAmp, tiles = false) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext("2d");
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, 512, 512);

    const img = ctx.getImageData(0, 0, 512, 512);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * noiseAmp;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    }
    ctx.putImageData(img, 0, 0);

    // Architectural concrete cloud mottling
    for (let i = 0; i < 42; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = 28 + Math.random() * 88;
      const g = ctx.createRadialGradient(x, y, 4, x, y, r);
      const dark = Math.random() > 0.5 ? "rgba(0,0,0,0.045)" : "rgba(255,255,255,0.038)";
      g.addColorStop(0, dark);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    if (tiles) {
      // Subtle poured-concrete expansion joints
      ctx.strokeStyle = "rgba(0,0,0,0.12)";
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, 510, 510);
      ctx.beginPath();
      ctx.moveTo(256, 0);
      ctx.lineTo(256, 512);
      ctx.moveTo(0, 256);
      ctx.lineTo(512, 256);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 5);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildPhotorealStudioLoft() {
    // 1. Polished Studio Concrete Floor (subtle reflection like a real rental studio!)
    const floorTex = this._makeConcreteTexture("#70757e", 16, true);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.62,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.roomGroup.add(floor);

    // Subtle meter grid (editor helper only)
    const grid = new THREE.GridHelper(10, 10, 0x5c6270, 0x4b505c);
    grid.position.y = 0.005;
    grid.material.opacity = 0.25;
    grid.material.transparent = true;
    this.helperGroup.add(grid);

    // 2. Architectural Loft Walls + Baseboard Trim + Ceiling
    const wallTex = this._makeConcreteTexture("#848992", 12, false);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.9,
      metalness: 0.02,
    });

    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.4), wallMat);
    backWall.position.set(0, 2.2, -3.2);
    backWall.receiveShadow = true;
    this.roomGroup.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(10, 4.4), wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-4.6, 2.2, 1.5);
    leftWall.receiveShadow = true;
    this.roomGroup.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(10, 4.4), wallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(4.6, 2.2, 1.5);
    rightWall.receiveShadow = true;
    this.roomGroup.add(rightWall);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 10),
      new THREE.MeshStandardMaterial({ color: 0x3b3f47, roughness: 0.92 })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 4.35, 1.5);
    this.roomGroup.add(ceiling);

    // Dark industrial baseboard skirting
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.7 });
    const leftTrim = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 10), trimMat);
    leftTrim.position.set(-4.58, 0.06, 1.5);
    const backTrim = new THREE.Mesh(new THREE.BoxGeometry(10, 0.12, 0.05), trimMat);
    backTrim.position.set(0, 0.06, -3.18);
    this.roomGroup.add(leftTrim, backTrim);

    // 3. Acoustic Sound-Absorbing Studio Wall Panels (adds instant real-studio authenticity!)
    const acousticMat = new THREE.MeshStandardMaterial({
      color: 0x2b2f37,
      roughness: 0.95,
    });
    for (let i = 0; i < 4; i++) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.45, 0.85), acousticMat);
      panel.position.set(-4.56, 2.0, -1.6 + i * 1.15);
      panel.castShadow = true;
      panel.receiveShadow = true;
      this.roomGroup.add(panel);
    }

    // 4. Overhead Studio Aluminum Truss Grid & Ceiling Soft Lights
    const trussMat = new THREE.MeshStandardMaterial({
      color: 0x22252b,
      roughness: 0.35,
      metalness: 0.82,
    });
    [-2.0, 0, 2.0].forEach((z) => {
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 8.8, 10), trussMat);
      beam.rotation.z = Math.PI / 2;
      beam.position.set(0, 3.92, z);
      this.roomGroup.add(beam);
    });
    [-2.6, 2.6].forEach((x) => {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 6.4, 10), trussMat);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(x, 3.92, 0);
      this.roomGroup.add(rail);
    });

    // 5. Realistic Background Studio Props (Wooden Apple Box + V-Flat Reflector Board)
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0xb68d62,
      roughness: 0.76,
    });
    const appleBox = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.3), woodMat);
    appleBox.position.set(-3.45, 0.11, -2.35);
    appleBox.rotation.y = 0.28;
    appleBox.castShadow = true;
    appleBox.receiveShadow = true;
    this.roomGroup.add(appleBox);

    const vFlatBlack = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.9 });
    const vFlatWhite = new THREE.MeshStandardMaterial({ color: 0xe9ecf0, roughness: 0.85 });
    const vFlat1 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.15, 0.95), [
      vFlatWhite, vFlatBlack, vFlatBlack, vFlatBlack, vFlatBlack, vFlatBlack,
    ]);
    vFlat1.position.set(-3.95, 1.075, -1.95);
    vFlat1.rotation.y = 0.38;
    vFlat1.castShadow = true;
    this.roomGroup.add(vFlat1);

    // 6. Single Seamless Cyclorama Paper Sweep
    this.backdropMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(BACKDROP_COLORS.charcoal.hex),
      roughness: 0.93,
      metalness: 0.01,
      side: THREE.DoubleSide,
    });

    const sweepGroup = new THREE.Group();
    const width = 3.6;
    const sweepGeo = new THREE.PlaneGeometry(width, 6.2, 4, 48);
    const sPos = sweepGeo.attributes.position;
    const coveRadius = 0.65;
    const floorLen = 2.4;
    const coveArc = (Math.PI / 2) * coveRadius;

    for (let i = 0; i < sPos.count; i++) {
      const s = sPos.getY(i) + 3.1;
      let wy, wz;
      if (s <= floorLen) {
        wy = 0.015;
        wz = 1.15 - s;
      } else if (s <= floorLen + coveArc) {
        const theta = (s - floorLen) / coveRadius;
        wy = 0.015 + coveRadius * (1 - Math.cos(theta));
        wz = -1.25 - coveRadius * Math.sin(theta);
      } else {
        const up = s - floorLen - coveArc;
        wy = 0.015 + coveRadius + up;
        wz = -1.25 - coveRadius;
      }
      sPos.setY(i, wy);
      sPos.setZ(i, wz);
    }
    sweepGeo.computeVertexNormals();
    const sweepMesh = new THREE.Mesh(sweepGeo, this.backdropMat);
    sweepMesh.receiveShadow = true;
    sweepGroup.add(sweepMesh);

    // Backdrop roll core + metallic heavy stands
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0x9fa6b2,
      roughness: 0.25,
      metalness: 0.88,
    });
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x16181c,
      roughness: 0.42,
      metalness: 0.7,
    });

    const paperRoll = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.052, width + 0.06, 20),
      this.backdropMat
    );
    paperRoll.rotation.z = Math.PI / 2;
    paperRoll.position.set(0, 3.55, -1.9);
    sweepGroup.add(paperRoll);

    const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 4.05, 12), chromeMat);
    crossbar.rotation.z = Math.PI / 2;
    crossbar.position.set(0, 3.55, -1.9);
    sweepGroup.add(crossbar);

    [-1.96, 1.96].forEach((x) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 3.6, 12), darkMetal);
      pole.position.set(x, 1.8, -1.9);
      sweepGroup.add(pole);
    });

    // Optional floor RGB tube props (shown when "curtain" style is selected!)
    this.floorTubesGroup = new THREE.Group();
    this.floorTubeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color("#a855f7"),
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    const tubeGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.15, 14);
    const tubeL = new THREE.Mesh(tubeGeo, this.floorTubeMat);
    tubeL.rotation.z = Math.PI / 2;
    tubeL.rotation.y = 0.25;
    tubeL.position.set(-1.15, 0.04, -1.35);

    const tubeR = new THREE.Mesh(tubeGeo, this.floorTubeMat);
    tubeR.rotation.z = Math.PI / 2;
    tubeR.rotation.y = -0.25;
    tubeR.position.set(1.15, 0.04, -1.35);

    this.floorTubesGroup.add(tubeL, tubeR);
    this.floorTubesGroup.visible = false;
    sweepGroup.add(this.floorTubesGroup);

    this.roomGroup.add(sweepGroup);
  }

  _getBackdropStyleTexture(style) {
    if (style === "matte" || style === "gradient") return null;
    if (this._backdropTexCache.has(style)) return this._backdropTexCache.get(style);

    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext("2d");

    if (style === "canvas") {
      // Calm hand-painted linen/canvas studio texture
      ctx.fillStyle = "#e6e6e6";
      ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 65; i++) {
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        const r = 35 + Math.random() * 95;
        const g = ctx.createRadialGradient(x, y, 4, x, y, r);
        const shade = Math.random() > 0.5 ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.11)";
        g.addColorStop(0, shade);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
    } else if (style === "curtain") {
      // Soft draped studio curtain vertical folds
      for (let x = 0; x < 512; x++) {
        const v =
          185 +
          Math.sin((x / 512) * Math.PI * 18) * 42 +
          Math.sin((x / 512) * Math.PI * 9 + 1.2) * 22;
        const b = Math.max(85, Math.min(245, Math.round(v)));
        ctx.fillStyle = `rgb(${b},${b},${b})`;
        ctx.fillRect(x, 0, 1, 512);
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    this._backdropTexCache.set(style, tex);
    return tex;
  }

  _buildCameraRigMesh() {
    this.cameraRig = new THREE.Group();

    const redMat = new THREE.MeshStandardMaterial({
      color: 0xdc3232,
      roughness: 0.3,
      metalness: 0.28,
    });
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x191b20,
      roughness: 0.35,
      metalness: 0.78,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x111a28,
      roughness: 0.05,
      metalness: 0.95,
    });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.14), redMat);
    this.cameraRig.add(body);

    const hump = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.1), redMat);
    hump.position.set(0, 0.1, 0);
    this.cameraRig.add(hump);

    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.17, 22), darkMetal);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0, -0.13);
    this.cameraRig.add(lens);

    const frontGlass = new THREE.Mesh(new THREE.CircleGeometry(0.044, 20), glassMat);
    frontGlass.rotation.y = Math.PI;
    frontGlass.position.set(0, 0, -0.216);
    this.cameraRig.add(frontGlass);

    this.cameraStand = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 1.45, 10), darkMetal);
    pole.position.y = 0.725;
    this.cameraStand.add(pole);

    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.68, 8), darkMetal);
      leg.position.set(Math.sin(ang) * 0.22, 0.28, Math.cos(ang) * 0.22);
      leg.rotation.z = -Math.sin(ang) * 0.62;
      leg.rotation.x = Math.cos(ang) * 0.62;
      this.cameraStand.add(leg);
    }

    this.helperGroup.add(this.cameraRig);
    this.helperGroup.add(this.cameraStand);
  }

  async setPortraitFromUrl(src, { removeBg = false, tolerance = 38, name = "사용자 인물" } = {}) {
    const img = await loadImage(src);
    const { canvas } = processPortraitCutout(img, { removeBg, tolerance, maxWidth: 680 });
    return this.setPortraitFromCanvas(canvas, name);
  }

  setPortraitFromCanvas(canvas, name = "사용자 인물") {
    this.portraitCanvas = canvas;
    this.portraitRelightData = buildPortraitRelightData(canvas);
    this.portraitMeta = {
      isHeadshot: this.portraitRelightData.isHeadshot,
      name,
      aspect: canvas.width / Math.max(1, canvas.height),
    };

    if (this._lastSubject === "portrait" || !this._lastSubject) {
      this._buildSubject("portrait");
    }
    this.previewDirty = true;
    return this.portraitMeta;
  }

  _buildSubject(type) {
    while (this.subjectGroup.children.length > 0) {
      this.subjectGroup.remove(this.subjectGroup.children[0]);
    }
    this.portraitMesh = null;

    if (type === "portrait") {
      this._buildStagePortraitSubject();
    } else if (type === "product") {
      this._buildProductSubject();
    } else {
      this._buildSphereSubject();
    }
  }

  _buildStagePortraitSubject() {
    if (!this.portraitCanvas || !this.portraitRelightData) {
      const placeholder = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.18, 0.9, 8, 16),
        new THREE.MeshStandardMaterial({ color: 0x4b515c, roughness: 0.8 })
      );
      placeholder.position.set(0, 1.1, 0);
      this.subjectGroup.add(placeholder);
      return;
    }

    const cw = this.portraitCanvas.width;
    const ch = this.portraitCanvas.height;
    const aspect = cw / Math.max(1, ch);
    const isHeadshot = aspect > 0.62;

    let planeH, planeW, centerY;
    if (isHeadshot) {
      planeH = 0.74;
      planeW = planeH * aspect;
      centerY = 1.44;
    } else {
      planeH = 1.66;
      planeW = planeH * aspect;
      centerY = 0.85;
    }

    const geo = new THREE.PlaneGeometry(planeW, planeH, 28, 36);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const nx = x / (planeW * 0.5);
      const zBulge = Math.max(0, 1 - nx * nx * 0.85) * 0.11;
      pos.setZ(i, zBulge);
    }
    geo.computeVertexNormals();

    const albedoTex = new THREE.CanvasTexture(this.portraitCanvas);
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.anisotropy = 4;
    albedoTex.needsUpdate = true;

    const normalTex = new THREE.CanvasTexture(this.portraitRelightData.normalCanvas);
    normalTex.needsUpdate = true;

    // Gentle natural material in 3D Stage (never blown-out or horror-shaded!)
    const mat = new THREE.MeshStandardMaterial({
      map: albedoTex,
      normalMap: normalTex,
      normalScale: new THREE.Vector2(0.55, 0.45),
      transparent: true,
      alphaTest: 0.18,
      roughness: 0.84,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, centerY, -0.04);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: albedoTex,
      alphaTest: 0.35,
    });

    this.portraitMesh = mesh;
    this.subjectGroup.add(mesh);

    // Subtle soft studio contact shadow under feet
    const contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.35, 28),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(0, 0.018, 0);
    this.subjectGroup.add(contactShadow);
  }

  _buildProductSubject() {
    const group = new THREE.Group();

    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0xd8dce3,
      roughness: 0.65,
      metalness: 0.05,
    });
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.48, 0.92, 36), plinthMat);
    plinth.position.set(0, 0.46, 0);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);

    const bottleMat = new THREE.MeshStandardMaterial({
      color: 0x26323d,
      roughness: 0.22,
      metalness: 0.25,
    });
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.115, 0.34, 32), bottleMat);
    bottle.position.set(-0.04, 1.09, 0.02);
    bottle.castShadow = true;
    bottle.receiveShadow = true;
    group.add(bottle);

    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd9b15f,
      roughness: 0.18,
      metalness: 0.9,
    });
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 24), goldMat);
    cap.position.set(-0.04, 1.305, 0.02);
    cap.castShadow = true;
    group.add(cap);

    const orbMat = new THREE.MeshStandardMaterial({
      color: 0xe9dfd5,
      roughness: 0.16,
      metalness: 0.14,
    });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 28, 24), orbMat);
    orb.position.set(0.18, 1.03, 0.08);
    orb.castShadow = true;
    orb.receiveShadow = true;
    group.add(orb);

    const cubeMat = new THREE.MeshStandardMaterial({
      color: 0xb68b6c,
      roughness: 0.72,
    });
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), cubeMat);
    cube.position.set(-0.22, 1.0, -0.06);
    cube.rotation.y = 0.4;
    cube.castShadow = true;
    cube.receiveShadow = true;
    group.add(cube);

    this.subjectGroup.add(group);
  }

  _buildSphereSubject() {
    const group = new THREE.Group();

    const pedMat = new THREE.MeshStandardMaterial({ color: 0x383d46, roughness: 0.75 });
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.9, 28), pedMat);
    ped.position.set(0, 0.45, 0);
    ped.receiveShadow = true;
    ped.castShadow = true;
    group.add(ped);

    const matteSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 40, 32),
      new THREE.MeshStandardMaterial({ color: 0xcfd3da, roughness: 0.72, metalness: 0.02 })
    );
    matteSphere.position.set(0, 1.28, 0);
    matteSphere.castShadow = true;
    matteSphere.receiveShadow = true;
    group.add(matteSphere);

    const glossSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 28, 22),
      new THREE.MeshStandardMaterial({ color: 0xeef2f7, roughness: 0.08, metalness: 0.88 })
    );
    glossSphere.position.set(0.28, 1.0, 0.14);
    glossSphere.castShadow = true;
    group.add(glossSphere);

    this.subjectGroup.add(group);
  }

  _createLightFixture(lightData) {
    const root = new THREE.Group();
    root.userData.lightId = lightData.id;

    const standMat = new THREE.MeshStandardMaterial({
      color: 0x181a1f,
      roughness: 0.38,
      metalness: 0.78,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xb0b8c4,
      roughness: 0.22,
      metalness: 0.9,
    });
    const highlightMat = new THREE.MeshBasicMaterial({
      color: 0xe8b931,
      transparent: true,
      opacity: 0.9,
    });

    // Heavy C-Stand pole + chrome upper riser
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.022, 1, 12), standMat);
    pole.userData.lightId = lightData.id;
    root.add(pole);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.06, 12), chromeMat);
    collar.position.y = 0.75;
    root.add(collar);

    const baseGroup = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.56, 8), standMat);
      leg.position.set(Math.sin(ang) * 0.2, 0.18, Math.cos(ang) * 0.2);
      leg.rotation.z = -Math.sin(ang) * 0.85;
      leg.rotation.x = Math.cos(ang) * 0.85;
      leg.userData.lightId = lightData.id;
      baseGroup.add(leg);
    }
    root.add(baseGroup);

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.35, 32), highlightMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.022;
    ring.visible = false;
    root.add(ring);

    const headGroup = new THREE.Group();
    headGroup.userData.lightId = lightData.id;
    root.add(headGroup);

    const spot = new THREE.SpotLight(0xffffff, 8, 18, 0.8, 0.8, 1.5);
    spot.castShadow = true;
    spot.shadow.mapSize.width = 1024;
    spot.shadow.mapSize.height = 1024;
    spot.shadow.bias = -0.0005;
    spot.shadow.camera.near = 0.3;
    spot.shadow.camera.far = 12;

    const spotTarget = new THREE.Object3D();
    this.scene.add(spotTarget);
    spot.target = spotTarget;
    this.scene.add(spot);

    this.lightsGroup.add(root);

    const obj = {
      root,
      pole,
      ring,
      headGroup,
      spot,
      spotTarget,
      currentShaper: null,
    };
    this.lightObjects.set(lightData.id, obj);
    this._rebuildShaperMesh(obj, lightData);
    return obj;
  }

  _rebuildShaperMesh(obj, lightData) {
    while (obj.headGroup.children.length > 0) {
      obj.headGroup.remove(obj.headGroup.children[0]);
    }
    obj.currentShaper = lightData.shaper;

    const shellMat = new THREE.MeshStandardMaterial({
      color: 0x16181d,
      roughness: 0.58,
      metalness: 0.32,
    });
    const silverRimMat = new THREE.MeshStandardMaterial({
      color: 0xc8cfd9,
      roughness: 0.28,
      metalness: 0.85,
    });
    const emitColor = new THREE.Color(getEffectiveLightColor(lightData));
    const faceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: emitColor,
      emissiveIntensity: lightData.on ? 1.2 : 0.04,
      roughness: 0.35,
    });
    obj.faceMat = faceMat;
    obj.shellMat = shellMat;

    // Pro COB / Strobe Lamp Head Housing
    const lampBody = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 0.24, 16), shellMat);
    lampBody.rotation.x = Math.PI / 2;
    lampBody.position.z = -0.15;
    lampBody.userData.lightId = lightData.id;
    obj.headGroup.add(lampBody);

    const mountRing = new THREE.Mesh(new THREE.TorusGeometry(0.074, 0.012, 8, 18), silverRimMat);
    mountRing.position.z = -0.04;
    obj.headGroup.add(mountRing);

    const shaper = lightData.shaper;
    if (shaper === "octabox" || shaper === "parabolic") {
      const radius = shaper === "parabolic" ? 0.5 : 0.44;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, 0.34, 8, 1, true), shellMat);
      cone.rotation.x = -Math.PI / 2;
      cone.position.z = 0.06;
      cone.userData.lightId = lightData.id;
      obj.headGroup.add(cone);

      const face = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.96, 8), faceMat);
      face.position.z = 0.23;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    } else if (shaper === "softbox") {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.26), shellMat);
      box.position.z = 0.07;
      box.userData.lightId = lightData.id;
      obj.headGroup.add(box);

      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.58), faceMat);
      face.position.z = 0.205;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    } else if (shaper === "ring") {
      const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.036, 12, 28), faceMat);
      ringMesh.position.z = 0.05;
      ringMesh.userData.lightId = lightData.id;
      obj.headGroup.add(ringMesh);
    } else if (shaper === "gobo") {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.32, 16), shellMat);
      tube.rotation.x = Math.PI / 2;
      tube.position.z = 0.08;
      tube.userData.lightId = lightData.id;
      obj.headGroup.add(tube);

      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.065, 16), faceMat);
      lens.position.z = 0.245;
      lens.userData.lightId = lightData.id;
      obj.headGroup.add(lens);
    } else if (shaper === "bare") {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 12), faceMat);
      bulb.position.z = 0.04;
      bulb.userData.lightId = lightData.id;
      obj.headGroup.add(bulb);
    } else {
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.075, 0.2, 18, 1, true), shellMat);
      dish.rotation.x = Math.PI / 2;
      dish.position.z = 0.05;
      dish.userData.lightId = lightData.id;
      obj.headGroup.add(dish);

      const face = new THREE.Mesh(new THREE.CircleGeometry(0.15, 18), faceMat);
      face.position.z = 0.152;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    }
  }

  getSubjectFocusY(subjectType) {
    if (subjectType === "product") return 1.15;
    if (subjectType === "sphere") return 1.24;
    return this.portraitMeta.isHeadshot ? 1.47 : 1.44;
  }

  syncState(state) {
    this.currentState = state;
    this.selectedLightId = state.selectedLightId;

    if (this._lastSubject !== state.subject) {
      this._lastSubject = state.subject;
      this._buildSubject(state.subject);
    }

    const bgHex = BACKDROP_COLORS[state.backdrop]?.hex || BACKDROP_COLORS.charcoal.hex;
    this.backdropMat.color.set(bgHex);

    const bgStyle = state.backdropStyle || "matte";
    if (this._lastBackdropStyle !== bgStyle) {
      this._lastBackdropStyle = bgStyle;
      this.backdropMat.map = this._getBackdropStyleTexture(bgStyle);
      this.backdropMat.needsUpdate = true;
    }
    if (this.floorTubesGroup) {
      this.floorTubesGroup.visible = bgStyle === "curtain";
      if (bgStyle === "curtain") {
        const bgLight = (state.lights || []).find((l) => l.on && l.role === "BG");
        const tubeHex = bgLight ? getEffectiveLightColor(bgLight) : "#a855f7";
        this.floorTubeMat.emissive.set(tubeHex);
      }
    }

    this.ambientLight.intensity = 0.05 + (state.ambient / 100) * 1.15;

    const cam = state.camera;
    const targetY = this.getSubjectFocusY(state.subject);
    const camPos = cam.pos || { x: 0, y: 1.48, z: 2.6 };
    this.studioCamera.position.set(camPos.x, targetY + 0.02, camPos.z);
    this.studioCamera.lookAt(0, targetY, 0);

    const [aw, ah] = (cam.aspect || "4:3").split(":").map(Number);
    const aspect = aw / ah;
    const sensorH = aspect >= 2.0 ? 15.1 : aspect >= 1.6 ? 20.25 : aspect < 0.8 ? 36 : 24;
    const vFov = (2 * Math.atan(sensorH / (2 * (cam.focal || 85))) * 180) / Math.PI;
    this.studioCamera.fov = vFov;
    this.studioCamera.aspect = aspect;
    this.studioCamera.updateProjectionMatrix();

    this.cameraRig.position.copy(this.studioCamera.position);
    this.cameraRig.lookAt(0, targetY, 0);
    this.cameraRig.rotateY(Math.PI);
    this.cameraStand.position.set(camPos.x, 0, camPos.z);
    this.cameraStand.scale.y = Math.max(0.4, (this.studioCamera.position.y - 0.08) / 1.45);

    const activeIds = new Set(state.lights.map((l) => l.id));
    for (const [id, obj] of this.lightObjects.entries()) {
      if (!activeIds.has(id)) {
        this.lightsGroup.remove(obj.root);
        this.scene.remove(obj.spot);
        this.scene.remove(obj.spotTarget);
        this.lightObjects.delete(id);
      }
    }

    const soloId = state.soloLightId;

    for (const lightData of state.lights) {
      let obj = this.lightObjects.get(lightData.id);
      if (!obj) {
        obj = this._createLightFixture(lightData);
      } else if (obj.currentShaper !== lightData.shaper) {
        this._rebuildShaperMesh(obj, lightData);
      }

      obj.root.position.set(lightData.x, 0, lightData.z);
      obj.pole.scale.y = Math.max(0.25, lightData.y);
      obj.pole.position.y = lightData.y / 2;

      obj.headGroup.position.set(0, lightData.y, 0);
      const yawRad = (lightData.yaw * Math.PI) / 180;
      const pitchRad = (lightData.pitch * Math.PI) / 180;

      const dir = new THREE.Vector3(
        Math.sin(yawRad) * Math.cos(pitchRad),
        Math.sin(pitchRad),
        Math.cos(yawRad) * Math.cos(pitchRad)
      ).normalize();

      const headWorld = new THREE.Vector3(lightData.x, lightData.y, lightData.z);
      const aimWorld = headWorld.clone().add(dir.clone().multiplyScalar(3));
      obj.headGroup.lookAt(aimWorld);

      const isLit = lightData.on && (!soloId || soloId === lightData.id);
      const shaperSpec = SHAPER_SPECS[lightData.shaper] || SHAPER_SPECS.octabox;
      const diffSpec = DIFFUSER_SPECS[lightData.diffuser] || DIFFUSER_SPECS.double_diffuser;

      const colorHex = getEffectiveLightColor(lightData);
      obj.spot.color.set(colorHex);
      obj.spot.position.copy(headWorld);
      obj.spotTarget.position.copy(aimWorld);
      obj.spotTarget.updateMatrixWorld();

      const angle = Math.max(0.18, Math.min(1.42, shaperSpec.angle * diffSpec.angleMul));
      const penumbra = Math.max(0.12, Math.min(1.0, shaperSpec.penumbra + diffSpec.penumbraAdd));
      obj.spot.angle = angle;
      obj.spot.penumbra = penumbra;
      // Gentle physical intensity in 3D Stage so portrait & sweep never clip harshly
      obj.spot.intensity = isLit
        ? (lightData.power / 100) * 6.8 * shaperSpec.efficiency * diffSpec.intensityMul
        : 0;

      const isSelected = lightData.id === state.selectedLightId;
      obj.ring.visible = isSelected;
      if (obj.faceMat) {
        obj.faceMat.emissive.set(colorHex);
        obj.faceMat.emissiveIntensity = isLit ? 0.55 + (lightData.power / 500) * 1.25 : 0.04;
      }
      if (obj.shellMat) {
        obj.shellMat.emissive.set(isSelected ? 0x6b5410 : 0x000000);
      }
    }

    this.previewDirty = true;
  }

  setOrbitView(preset) {
    if (preset === "front") {
      this.orbitCamera.position.set(0, 1.68, 4.9);
      this.controls.target.set(0, 1.22, 0);
    } else if (preset === "side") {
      this.orbitCamera.position.set(5.0, 1.72, 0.3);
      this.controls.target.set(0, 1.22, 0);
    } else if (preset === "top") {
      this.orbitCamera.position.set(0, 7.2, 0.4);
      this.controls.target.set(0, 0.3, 0);
    } else {
      this.orbitCamera.position.set(3.65, 2.25, 4.95);
      this.controls.target.set(0, 1.22, -0.1);
    }
    this.controls.update();
  }

  computeExposureGain(camera) {
    const apStops = Math.log2((8.0 * 8.0) / (camera.aperture * camera.aperture));
    const shStops = Math.log2(125 / camera.shutter);
    const isoStops = Math.log2(camera.iso / 100);
    const ndStops = camera.nd > 0 ? -Math.log2(camera.nd) : 0;
    const evDelta = apStops + shStops + isoStops + ndStops;
    const clampedEv = Math.max(-3.0, Math.min(3.0, evDelta));
    return {
      evDelta,
      gain: Math.pow(2, clampedEv * 0.42),
    };
  }

  renderCameraPreview(force = false) {
    if (!this.currentState) return;
    const now = performance.now();
    if (!force && now - this.lastPreviewTime < 40) return;
    this.lastPreviewTime = now;
    this.previewDirty = false;

    const cam = this.currentState.camera;
    const [aw, ah] = (cam.aspect || "4:3").split(":").map(Number);
    const targetAspect = aw / ah;

    let w = 420;
    let h = Math.round(w / targetAspect);
    if (h > 315) {
      h = 315;
      w = Math.max(140, Math.round(h * targetAspect));
    }
    if (h < 150) {
      h = 150;
      w = Math.min(420, Math.round(h * targetAspect));
    }

    if (w !== this.rtWidth || h !== this.rtHeight) {
      this.rtWidth = w;
      this.rtHeight = h;
      this.renderTarget.setSize(w, h);
      this.pixelBuffer = new Uint8Array(w * h * 4);
      this.previewCanvas.width = w;
      this.previewCanvas.height = h;
      this.previewImageData = this.previewCtx.createImageData(w, h);
    }

    const { gain } = this.computeExposureGain(cam);

    // ---- PORTRAIT MODE: Use Dedicated Photorealistic Subsurface Relight Engine! ----
    if (this.currentState.subject === "portrait" && this.portraitRelightData) {
      const { histR, histG, histB, histL } = renderPhotorealisticPortraitPreview({
        ctx: this.previewCtx,
        width: w,
        height: h,
        relightData: this.portraitRelightData,
        state: this.currentState,
        exposureGain: gain,
      });
      this._drawHistogram(histR, histG, histB, histL);
      return;
    }

    // ---- PRODUCT / SPHERE MODE: Pure 3D WebGL Studio Camera Render ----
    this.editorLightGroup.visible = false;
    this.helperGroup.visible = false;
    this.lightsGroup.visible = false;

    const prevEnv = this.scene.environmentIntensity;
    this.scene.environmentIntensity = 0.12 + (this.currentState.ambient / 100) * 0.25;

    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(this.scene, this.studioCamera);
    this.renderer.readRenderTargetPixels(this.renderTarget, 0, 0, w, h, this.pixelBuffer);
    this.renderer.setRenderTarget(null);

    this.scene.environmentIntensity = prevEnv;
    this.editorLightGroup.visible = true;
    this.helperGroup.visible = true;
    this.lightsGroup.visible = true;

    const wbRef = kelvinToRGB(5600);
    const wbCam = kelvinToRGB(cam.kelvin || 5600);
    const wbR =
      Math.pow(wbRef.r / Math.max(1, wbCam.r), 0.65) *
      (cam.kelvin > 5600 ? 1 + (cam.kelvin - 5600) / 14000 : 1);
    const wbG = Math.pow(wbRef.g / Math.max(1, wbCam.g), 0.42);
    const wbB =
      Math.pow(wbRef.b / Math.max(1, wbCam.b), 0.65) *
      (cam.kelvin < 5600 ? 1 + (5600 - cam.kelvin) / 10000 : 1);

    const out = this.previewImageData.data;
    const histR = new Uint32Array(64);
    const histG = new Uint32Array(64);
    const histB = new Uint32Array(64);
    const histL = new Uint32Array(64);

    const filmic = (v) => {
      if (v <= 0) return 0;
      const x = v / 255;
      const mapped = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
      return Math.min(255, Math.max(0, Math.pow(Math.max(0, mapped), 1 / 2.15) * 255));
    };

    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * w * 4;
      const dstRow = y * w * 4;
      for (let x = 0; x < w; x++) {
        const si = srcRow + x * 4;
        const di = dstRow + x * 4;

        const r = filmic(this.pixelBuffer[si] * gain * wbR * 1.45);
        const g = filmic(this.pixelBuffer[si + 1] * gain * wbG * 1.45);
        const b = filmic(this.pixelBuffer[si + 2] * gain * wbB * 1.45);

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

    this.previewCtx.putImageData(this.previewImageData, 0, 0);
    this._drawHistogram(histR, histG, histB, histL);
  }

  _drawHistogram(histR, histG, histB, histL) {
    const ctx = this.histCtx;
    const w = this.histogramCanvas.width;
    const h = this.histogramCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "rgba(10, 12, 16, 0.04)");
    bg.addColorStop(1, "rgba(10, 12, 16, 0.72)");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    let maxVal = 1;
    for (let i = 2; i < 62; i++) {
      maxVal = Math.max(maxVal, histR[i], histG[i], histB[i], histL[i]);
    }

    const drawChannel = (bins, color) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < 64; i++) {
        const x = (i / 63) * w;
        const norm = Math.min(1, bins[i] / (maxVal * 1.15));
        const y = h - norm * (h - 6);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };

    ctx.globalCompositeOperation = "lighter";
    drawChannel(histR, "rgba(235, 75, 75, 0.42)");
    drawChannel(histG, "rgba(75, 220, 110, 0.42)");
    drawChannel(histB, "rgba(75, 145, 250, 0.45)");
    ctx.globalCompositeOperation = "source-over";
    drawChannel(histL, "rgba(235, 238, 245, 0.25)");
  }

  capturePreviewDataUrl() {
    this.renderCameraPreview(true);
    return this.previewCanvas.toDataURL("image/jpeg", 0.9);
  }

  renderSnapshotForState(tempState) {
    const prev = this.currentState;
    this.syncState({ ...tempState, selectedLightId: null, soloLightId: null });
    this.renderCameraPreview(true);
    const dataUrl = this.previewCanvas.toDataURL("image/jpeg", 0.86);
    if (prev) {
      this.syncState(prev);
      this.renderCameraPreview(true);
    }
    return dataUrl;
  }

  _setupEvents() {
    window.addEventListener("resize", () => this.resize());

    this.stageCanvas.addEventListener("pointerdown", (e) => {
      this._pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    this.stageCanvas.addEventListener("pointerup", (e) => {
      const dist = Math.hypot(
        e.clientX - this._pointerDownPos.x,
        e.clientY - this._pointerDownPos.y
      );
      if (dist > 5) return;

      const rect = this.stageCanvas.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      this.raycaster.setFromCamera(this.pointer, this.orbitCamera);
      const hits = this.raycaster.intersectObjects(this.lightsGroup.children, true);
      if (hits.length > 0) {
        let obj = hits[0].object;
        while (obj && !obj.userData.lightId) obj = obj.parent;
        if (obj?.userData?.lightId && this.onSelectLight) {
          this.onSelectLight(obj.userData.lightId);
        }
      }
    });
  }

  resize() {
    const parent = this.stageCanvas.parentElement;
    if (!parent) return;
    const w = Math.max(200, parent.clientWidth);
    const h = Math.max(200, parent.clientHeight);
    this.orbitCamera.aspect = w / h;
    this.orbitCamera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    this.controls.update();
    if (this.previewDirty) {
      this.renderCameraPreview(false);
    }
    this.renderer.render(this.scene, this.orbitCamera);
  }
}
