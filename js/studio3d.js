// =========================================================
// Lighting-Archive — True 3D Photorealistic Studio Simulator
// Real 3D GLB Human Models + Physical Shadows + HDR Preview
// =========================================================

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  BACKDROP_COLORS,
  DIFFUSER_SPECS,
  SHAPER_SPECS,
  getEffectiveLightColor,
  kelvinToRGB,
} from "./presets.js?v=2.19";
import {
  MODEL_LANDMARKS,
  buildPortraitRelightData,
  flipCanvasHorizontally,
  loadImage,
  mirrorLandmarksX,
  processPortraitCutout,
  renderPhotorealisticPortraitPreview,
} from "./portrait-relight.js?v=2.19";

const MODEL_PATHS = {
  michelle: "./assets/models/Michelle.glb",
  lee_head: "./assets/models/LeePerrySmith/LeePerrySmith.glb",
  lee_col: "./assets/models/LeePerrySmith/Map-COL.jpg",
  lee_norm: "./assets/models/LeePerrySmith/Infinite-Level_02_Tangent_SmoothUV.jpg",
  lee_spec: "./assets/models/LeePerrySmith/Map-SPEC.jpg",
  photo_front: "./assets/model-korean-female.png",
  photo_side_r: "./assets/model-korean-female-34.png",
  photo_suit_female: "./assets/model-korean-suit-female.png",
  photo_suit_female_34: "./assets/model-korean-suit-female-34.png",
  photo_suit_male: "./assets/model-korean-suit-male.png",
  photo_suit_male_34: "./assets/model-korean-suit-male-34.png",
};

export class Studio3DEngine {
  constructor({
    stageCanvas,
    previewCanvas,
    histogramCanvas,
    onSelectLight,
    onMoveLight,
    onMoveLightEnd,
    onReady,
  }) {
    this.stageCanvas = stageCanvas;
    this.previewCanvas = previewCanvas;
    this.previewCtx = previewCanvas.getContext("2d", { willReadFrequently: true });
    this.histogramCanvas = histogramCanvas;
    this.histCtx = histogramCanvas.getContext("2d");
    this.onSelectLight = onSelectLight;
    this.onMoveLight = onMoveLight;
    this.onMoveLightEnd = onMoveLightEnd;
    this.onReady = onReady;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#25282f");
    this.scene.fog = new THREE.Fog("#25282f", 11, 24);

    // Orbit (Stage) Camera — positioned cleanly on left-front 3/4 so right-side key lights don't block the model!
    this.orbitCamera = new THREE.PerspectiveCamera(40, 16 / 10, 0.1, 45);
    this.orbitCamera.position.set(-2.95, 2.15, 4.45);

    // Real 3D Studio Capture Camera (the red camera inside the scene!)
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
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    // Metallic/Gloss Studio Room IBL Reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.42;
    pmrem.dispose();

    // True HDR Float RenderTarget when WebGL2 supports EXT_color_buffer_float
    this.useFloatRT =
      this.renderer.capabilities.isWebGL2 &&
      Boolean(this.renderer.extensions.get("EXT_color_buffer_float"));

    this.rtWidth = 420;
    this.rtHeight = 315;
    this._createRenderTarget(this.rtWidth, this.rtHeight);

    // OrbitControls
    this.controls = new OrbitControls(this.orbitCamera, stageCanvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 1.18, -0.05);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.minDistance = 1.1;
    this.controls.maxDistance = 11;

    // 1. Real Photographic Ambient Studio Fill (Studiolight slider)
    this.ambientLight = new THREE.HemisphereLight(0xeef2fa, 0x262930, 0.22);
    this.scene.add(this.ambientLight);

    // 2. Editor Loft Worklight (visible ONLY in 3D Stage, OFF during Studio Camera Preview!)
    this.editorLightGroup = new THREE.Group();
    const editorHemi = new THREE.HemisphereLight(0xf6f7fb, 0x5c616c, 1.32);
    const editorDir = new THREE.DirectionalLight(0xfffdf8, 0.58);
    editorDir.position.set(-2.6, 4.6, 3.8);
    const editorFill = new THREE.DirectionalLight(0xdce6f5, 0.28);
    editorFill.position.set(3.2, 2.4, 2.5);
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

    // 3D Model Cache & Loaders
    this.gltfLoader = new GLTFLoader();
    this.texLoader = new THREE.TextureLoader();
    this.loadedModels = {
      portrait: null,      // Michelle.glb (full-body rigged 3D woman)
      portrait_head: null, // LeePerrySmith.glb (3D laser-scanned portrait head)
      custom_glb: null,    // User-uploaded .glb
    };
    this.modelMeta = { name: "3D 전신 여성 (Michelle)" };

    // Hybrid Photorealistic Camera Preview Models (Casual, Suit Female, Suit Male + 3/4 angles + User Custom Cutout)
    this.photoModels = {
      front: null,
      side_r: null,
      side_l: null,
      suit_female: null,
      suit_female_r: null,
      suit_female_l: null,
      suit_male: null,
      suit_male_r: null,
      suit_male_l: null,
      custom: null,
      customName: null,
    };

    // Backdrop geometry & textures
    this._backdropTexCache = new Map();
    this._lastBackdropStyle = null;
    this.sweepGeo = null;
    this.floorTubesGroup = null;
    this.floorTubeLights = [];

    // Raycaster for selecting lights in 3D viewport
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };

    this._buildPhotorealStudioLoft();
    this._buildCameraRigMesh();
    this._setupEvents();
    this.resize();
    this._animate();

    // Preload 3D human models + photorealistic Korean studio models so all 36 recipe thumbnails render immediately!
    Promise.all([
      this._ensureModelLoaded("portrait"),
      this._ensureModelLoaded("portrait_head"),
      this._preloadPhotoModels(),
    ]).finally(() => {
      this._lastSubject = null;
      if (this.currentState) this.syncState(this.currentState);
      if (this.onReady) this.onReady();
    });
  }

  _createRenderTarget(w, h) {
    if (this.renderTarget) this.renderTarget.dispose();
    this.rtWidth = w;
    this.rtHeight = h;
    this.renderTarget = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: this.useFloatRT ? THREE.FloatType : THREE.UnsignedByteType,
    });
    this.pixelBuffer = this.useFloatRT
      ? new Float32Array(w * h * 4)
      : new Uint8Array(w * h * 4);
    this.previewCanvas.width = w;
    this.previewCanvas.height = h;
    this.previewImageData = this.previewCtx.createImageData(w, h);
  }

  // ================= 3D HUMAN GLB LOADERS =================
  async _ensureModelLoaded(key) {
    if (this.loadedModels[key]) return this.loadedModels[key];

    if (key === "portrait") {
      try {
        const gltf = await this.gltfLoader.loadAsync(MODEL_PATHS.michelle);
        const root = this._prepareFullBodyModel(gltf.scene, 1.68);
        this.loadedModels.portrait = root;
        return root;
      } catch (err) {
        console.error("Failed to load Michelle.glb:", err);
        return null;
      }
    }

    if (key === "portrait_head") {
      try {
        const [gltf, colTex, normTex, specTex] = await Promise.all([
          this.gltfLoader.loadAsync(MODEL_PATHS.lee_head),
          this.texLoader.loadAsync(MODEL_PATHS.lee_col),
          this.texLoader.loadAsync(MODEL_PATHS.lee_norm),
          this.texLoader.loadAsync(MODEL_PATHS.lee_spec),
        ]);
        colTex.colorSpace = THREE.SRGBColorSpace;
        const headGroup = this._prepareScannedHeadModel(gltf.scene, colTex, normTex, specTex);
        this.loadedModels.portrait_head = headGroup;
        return headGroup;
      } catch (err) {
        console.error("Failed to load LeePerrySmith.glb:", err);
        return null;
      }
    }

    return null;
  }

  // ================= HYBRID PHOTOREALISTIC MODEL LOADERS =================
  async _preloadPhotoModels() {
    try {
      const [frontImg, sideImg, suitFImg, suitF34Img, suitMImg, suitM34Img] = await Promise.all([
        loadImage(MODEL_PATHS.photo_front),
        loadImage(MODEL_PATHS.photo_side_r),
        loadImage(MODEL_PATHS.photo_suit_female),
        loadImage(MODEL_PATHS.photo_suit_female_34),
        loadImage(MODEL_PATHS.photo_suit_male),
        loadImage(MODEL_PATHS.photo_suit_male_34),
      ]);

      const frontCut = processPortraitCutout(frontImg, { removeBg: false, maxWidth: 520 });
      this.photoModels.front = buildPortraitRelightData(frontCut.canvas, MODEL_LANDMARKS.front);

      const sideRCut = processPortraitCutout(sideImg, { removeBg: false, maxWidth: 520 });
      this.photoModels.side_r = buildPortraitRelightData(sideRCut.canvas, MODEL_LANDMARKS.side_r);
      this.photoModels.side_l = buildPortraitRelightData(
        flipCanvasHorizontally(sideRCut.canvas),
        mirrorLandmarksX(MODEL_LANDMARKS.side_r)
      );

      const suitFCut = processPortraitCutout(suitFImg, { removeBg: false, maxWidth: 520 });
      this.photoModels.suit_female = buildPortraitRelightData(
        suitFCut.canvas,
        MODEL_LANDMARKS.suit_female
      );
      const suitF34Cut = processPortraitCutout(suitF34Img, { removeBg: false, maxWidth: 520 });
      this.photoModels.suit_female_r = buildPortraitRelightData(
        suitF34Cut.canvas,
        MODEL_LANDMARKS.suit_female_34
      );
      this.photoModels.suit_female_l = buildPortraitRelightData(
        flipCanvasHorizontally(suitF34Cut.canvas),
        mirrorLandmarksX(MODEL_LANDMARKS.suit_female_34)
      );

      const suitMCut = processPortraitCutout(suitMImg, { removeBg: false, maxWidth: 520 });
      this.photoModels.suit_male = buildPortraitRelightData(
        suitMCut.canvas,
        MODEL_LANDMARKS.suit_male
      );
      const suitM34Cut = processPortraitCutout(suitM34Img, { removeBg: false, maxWidth: 520 });
      this.photoModels.suit_male_r = buildPortraitRelightData(
        suitM34Cut.canvas,
        MODEL_LANDMARKS.suit_male_34
      );
      this.photoModels.suit_male_l = buildPortraitRelightData(
        flipCanvasHorizontally(suitM34Cut.canvas),
        mirrorLandmarksX(MODEL_LANDMARKS.suit_male_34)
      );

      this.previewDirty = true;
    } catch (err) {
      console.warn("Photorealistic preview model preload failed:", err);
    }
  }

  _getActivePhotoRelightData(angleMode = "eye", photoModelId = "casual_female") {
    if (this.photoModels.custom) return this.photoModels.custom;
    if (photoModelId === "suit_female") {
      if (angleMode === "side_r" && this.photoModels.suit_female_r) return this.photoModels.suit_female_r;
      if (angleMode === "side_l" && this.photoModels.suit_female_l) return this.photoModels.suit_female_l;
      if (this.photoModels.suit_female) return this.photoModels.suit_female;
    }
    if (photoModelId === "suit_male") {
      if (angleMode === "side_r" && this.photoModels.suit_male_r) return this.photoModels.suit_male_r;
      if (angleMode === "side_l" && this.photoModels.suit_male_l) return this.photoModels.suit_male_l;
      if (this.photoModels.suit_male) return this.photoModels.suit_male;
    }
    if (angleMode === "side_r" && this.photoModels.side_r) return this.photoModels.side_r;
    if (angleMode === "side_l" && this.photoModels.side_l) return this.photoModels.side_l;
    return this.photoModels.front;
  }

  async setCustomPhotoModel(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImage(url);
      const { canvas, alreadyTransparent } = processPortraitCutout(img, {
        removeBg: true,
        tolerance: 42,
        maxWidth: 560,
      });
      this.photoModels.custom = buildPortraitRelightData(canvas, null);
      this.photoModels.customName = file.name.replace(/\.[^.]+$/, "");
      this.previewDirty = true;
      this.renderCameraPreview(true);
      return { name: this.photoModels.customName, alreadyTransparent };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  clearCustomPhotoModel() {
    this.photoModels.custom = null;
    this.photoModels.customName = null;
    this.previewDirty = true;
    this.renderCameraPreview(true);
  }

  /**
   * Normalizes any rigged full-body Mixamo/GLB character to realistic human height (1.68m),
   * grounds feet cleanly on the cyclorama sweep (y = 0.015), and relaxes T-pose arms into
   * a natural standing studio portrait posture!
   */
  _prepareFullBodyModel(sceneObj, targetHeight = 1.68) {
    const wrapper = new THREE.Group();

    // Relax Mixamo T-Pose arms cleanly downward into a natural standing studio pose using world-space Z axis!
    sceneObj.updateMatrixWorld(true);
    const rotateBoneWorldAxis = (bone, worldAxis, radians) => {
      if (!bone || !bone.parent) return;
      bone.updateWorldMatrix(true, false);
      const parentQ = new THREE.Quaternion();
      bone.parent.getWorldQuaternion(parentQ);
      const localAxis = worldAxis.clone().applyQuaternion(parentQ.invert()).normalize();
      const q = new THREE.Quaternion().setFromAxisAngle(localAxis, radians);
      bone.quaternion.premultiply(q);
      bone.updateWorldMatrix(true, true);
    };

    const bones = {};
    sceneObj.traverse((node) => {
      if (node.isBone) {
        const lower = node.name.toLowerCase();
        if (lower.includes("leftarm") && !lower.includes("fore")) bones.leftArm = node;
        else if (lower.includes("rightarm") && !lower.includes("fore")) bones.rightArm = node;
        else if (lower.includes("leftforearm")) bones.leftForeArm = node;
        else if (lower.includes("rightforearm")) bones.rightForeArm = node;
        else if (lower.endsWith("head")) bones.head = node;
        else if (lower.endsWith("spine1")) bones.spine1 = node;
      }
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          mats.forEach((m) => {
            if ("roughness" in m) m.roughness = Math.max(0.76, m.roughness ?? 0.85);
            if ("metalness" in m) m.metalness = Math.min(0.05, m.metalness ?? 0.01);
            if ("envMapIntensity" in m) m.envMapIntensity = 0.25;
            m.needsUpdate = true;
          });
        }
      }
    });

    const worldZ = new THREE.Vector3(0, 0, 1);
    const worldX = new THREE.Vector3(1, 0, 0);
    const worldY = new THREE.Vector3(0, 1, 0);
    // Lower both arms naturally alongside her hips (~72° down from T-pose)
    if (bones.leftArm) rotateBoneWorldAxis(bones.leftArm, worldZ, -1.26);
    if (bones.rightArm) rotateBoneWorldAxis(bones.rightArm, worldZ, 1.26);
    // Gentle relaxed elbow softness
    if (bones.leftForeArm) rotateBoneWorldAxis(bones.leftForeArm, worldX, -0.18);
    if (bones.rightForeArm) rotateBoneWorldAxis(bones.rightForeArm, worldX, -0.18);
    // Subtle lifelike 3/4 shoulder & head posture
    if (bones.spine1) rotateBoneWorldAxis(bones.spine1, worldY, 0.12);
    if (bones.head) rotateBoneWorldAxis(bones.head, worldY, -0.09);

    sceneObj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(sceneObj);
    const size = box.getSize(new THREE.Vector3());
    const scale = size.y > 0.001 ? targetHeight / size.y : 1;
    sceneObj.scale.setScalar(scale);

    sceneObj.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(sceneObj);
    const center = scaledBox.getCenter(new THREE.Vector3());
    sceneObj.position.set(-center.x, 0.015 - scaledBox.min.y, -center.z);

    wrapper.add(sceneObj);
    return wrapper;
  }

  /**
   * Builds the high-resolution 3D laser-scanned portrait head (Lee Perry-Smith)
   * with full color/normal/specular PBR skin shading mounted on a studio portrait plinth!
   */
  _prepareScannedHeadModel(sceneObj, colTex, normTex, specTex) {
    const group = new THREE.Group();

    // True photorealistic skin shading: ZERO plastic clearcoat, warm velvet subsurface sheen!
    const skinMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xc5a899),
      map: colTex,
      normalMap: normTex,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: specTex,
      roughness: 0.9,
      metalness: 0.0,
      clearcoat: 0.0,
      sheen: 0.55,
      sheenRoughness: 0.82,
      sheenColor: new THREE.Color(0xe08d72), // warm subsurface terminator scatter
      envMapIntensity: 0.25,
    });

    sceneObj.traverse((node) => {
      if (node.isMesh) {
        node.material = skinMat;
        node.castShadow = true;
        node.receiveShadow = true;
      }
    });

    sceneObj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(sceneObj);
    const size = box.getSize(new THREE.Vector3());
    const targetHeadH = 0.42; // realistic head + neck + upper shoulders bust height
    const scale = size.y > 0.001 ? targetHeadH / size.y : 1;
    sceneObj.scale.setScalar(scale);

    sceneObj.updateMatrixWorld(true);
    const sBox = new THREE.Box3().setFromObject(sceneObj);
    const c = sBox.getCenter(new THREE.Vector3());
    // Position face center right at studio eye height y = 1.50m
    sceneObj.position.set(-c.x, 1.48 - c.y, -c.z);
    group.add(sceneObj);

    // Sleek matte studio bust column plinth down to floor
    const plinthH = Math.max(0.5, 1.48 - c.y + sBox.min.y - 0.015);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x20232a,
      roughness: 0.72,
      metalness: 0.18,
    });
    const neckMount = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.14, 0.12, 28),
      plinthMat
    );
    neckMount.position.set(0, plinthH - 0.04, -0.02);
    neckMount.castShadow = true;
    neckMount.receiveShadow = true;
    group.add(neckMount);

    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.19, plinthH, 28),
      plinthMat
    );
    column.position.set(0, 0.015 + plinthH / 2, -0.02);
    column.castShadow = true;
    column.receiveShadow = true;
    group.add(column);

    return group;
  }

  /**
   * Loads any user-provided .glb file (Ready Player Me, Mixamo, VRoid, Blender) directly into the studio!
   */
  async loadCustomGlbFromArrayBuffer(buffer, name = "내 3D 모델") {
    const gltf = await this.gltfLoader.parseAsync(buffer, "");
    const root = this._prepareFullBodyModel(gltf.scene, 1.68);
    this.loadedModels.custom_glb = root;
    this.modelMeta = { name };
    this._lastSubject = null;
    if (this.currentState) {
      this.currentState.subject = "custom_glb";
      this.syncState(this.currentState);
    }
    this.previewDirty = true;
    return this.modelMeta;
  }

  // ================= 3D STUDIO LOFT ARCHITECTURE =================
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
    // Concrete Loft Floor
    const floorTex = this._makeConcreteTexture("#6c717a", 15, true);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.64,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.roomGroup.add(floor);

    const grid = new THREE.GridHelper(10, 10, 0x5c6270, 0x4b505c);
    grid.position.y = 0.005;
    grid.material.opacity = 0.22;
    grid.material.transparent = true;
    this.helperGroup.add(grid);

    // Loft Walls + Ceiling
    const wallTex = this._makeConcreteTexture("#7d828b", 11, false);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.92,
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
      new THREE.MeshStandardMaterial({ color: 0x353941, roughness: 0.94 })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 4.35, 1.5);
    this.roomGroup.add(ceiling);

    // Acoustic Panels on side walls
    const acousticMat = new THREE.MeshStandardMaterial({ color: 0x292d35, roughness: 0.96 });
    for (let i = 0; i < 4; i++) {
      const panelL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.45, 0.85), acousticMat);
      panelL.position.set(-4.56, 2.0, -1.6 + i * 1.15);
      panelL.receiveShadow = true;
      this.roomGroup.add(panelL);

      const panelR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.45, 0.85), acousticMat);
      panelR.position.set(4.56, 2.0, -1.6 + i * 1.15);
      panelR.receiveShadow = true;
      this.roomGroup.add(panelR);
    }

    // Overhead Aluminum Lighting Truss Grid
    const trussMat = new THREE.MeshStandardMaterial({
      color: 0x1e2127,
      roughness: 0.32,
      metalness: 0.85,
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

    // Studio Props (Apple Box + V-Flat)
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xb68d62, roughness: 0.78 });
    const appleBox = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.3), woodMat);
    appleBox.position.set(3.4, 0.11, -2.35);
    appleBox.rotation.y = -0.32;
    appleBox.castShadow = true;
    appleBox.receiveShadow = true;
    this.roomGroup.add(appleBox);

    const vFlatBlack = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.9 });
    const vFlatWhite = new THREE.MeshStandardMaterial({ color: 0xe6e9ef, roughness: 0.85 });
    const vFlat = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.15, 0.95), [
      vFlatBlack, vFlatWhite, vFlatBlack, vFlatBlack, vFlatBlack, vFlatBlack,
    ]);
    vFlat.position.set(3.9, 1.075, -1.85);
    vFlat.rotation.y = -0.4;
    vFlat.castShadow = true;
    this.roomGroup.add(vFlat);

    // Seamless Cyclorama Sweep (high segment count so "curtain" mode deforms into real 3D cloth folds!)
    this.backdropMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(BACKDROP_COLORS.charcoal.hex),
      roughness: 0.92,
      metalness: 0.01,
      side: THREE.DoubleSide,
    });

    const sweepGroup = new THREE.Group();
    const width = 3.8;
    this.sweepGeo = new THREE.PlaneGeometry(width, 6.2, 48, 48);
    this._applySweepGeometry(false);

    const sweepMesh = new THREE.Mesh(this.sweepGeo, this.backdropMat);
    sweepMesh.receiveShadow = true;
    sweepGroup.add(sweepMesh);

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xa6aebc,
      roughness: 0.22,
      metalness: 0.9,
    });
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x16181c,
      roughness: 0.4,
      metalness: 0.75,
    });

    const paperRoll = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.052, width + 0.06, 20),
      this.backdropMat
    );
    paperRoll.rotation.z = Math.PI / 2;
    paperRoll.position.set(0, 3.55, -1.9);
    sweepGroup.add(paperRoll);

    const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 4.25, 12), chromeMat);
    crossbar.rotation.z = Math.PI / 2;
    crossbar.position.set(0, 3.55, -1.9);
    sweepGroup.add(crossbar);

    [-2.06, 2.06].forEach((x) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 3.6, 12), darkMetal);
      pole.position.set(x, 1.8, -1.9);
      sweepGroup.add(pole);
    });

    // Real 3D Floor RGB Tube Bars + Physical PointLights (for "curtain" style!)
    this.floorTubesGroup = new THREE.Group();
    this.floorTubeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color("#a855f7"),
      emissiveIntensity: 2.6,
      roughness: 0.2,
    });
    const tubeGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.15, 14);
    const tubePositions = [
      { x: -1.18, z: -1.35, ry: 0.24 },
      { x: 1.18, z: -1.35, ry: -0.24 },
    ];
    tubePositions.forEach((tp) => {
      const tube = new THREE.Mesh(tubeGeo, this.floorTubeMat);
      tube.rotation.z = Math.PI / 2;
      tube.rotation.y = tp.ry;
      tube.position.set(tp.x, 0.04, tp.z);
      this.floorTubesGroup.add(tube);

      // Physical floor uplight that washes the real 3D curtain folds!
      const pt = new THREE.PointLight(0xa855f7, 2.8, 4.5, 1.7);
      pt.position.set(tp.x, 0.22, tp.z - 0.15);
      this.floorTubesGroup.add(pt);
      this.floorTubeLights.push(pt);
    });
    this.floorTubesGroup.visible = false;
    sweepGroup.add(this.floorTubesGroup);

    this.roomGroup.add(sweepGroup);
  }

  /**
   * Deforms the cyclorama sweep cleanly between smooth seamless paper and real 3D draped curtain folds!
   */
  _applySweepGeometry(isCurtain) {
    const sPos = this.sweepGeo.attributes.position;
    const coveRadius = 0.65;
    const floorLen = 2.4;
    const coveArc = (Math.PI / 2) * coveRadius;

    for (let i = 0; i < sPos.count; i++) {
      // Plane UV gives original x in [-1.9..+1.9] and s in [0..6.2]
      const u = this.sweepGeo.attributes.uv.getX(i);
      const v = this.sweepGeo.attributes.uv.getY(i);
      const wx = (u - 0.5) * 3.8;
      const s = v * 6.2;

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

      if (isCurtain && wy > 0.12) {
        // Real physical 3D curtain drape waves along vertical backdrop!
        const blend = Math.min(1, (wy - 0.12) / 0.55);
        const fold =
          Math.sin(wx * 6.8 + wy * 0.25) * 0.055 +
          Math.sin(wx * 12.5 - 0.7) * 0.022;
        wz += fold * blend;
      }

      sPos.setXYZ(i, wx, wy, wz);
    }
    sPos.needsUpdate = true;
    this.sweepGeo.computeVertexNormals();
  }

  _getBackdropStyleTexture(style) {
    if (style === "matte" || style === "gradient" || style === "curtain") return null;
    if (this._backdropTexCache.has(style)) return this._backdropTexCache.get(style);

    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext("2d");

    // Subtle fine-woven calm studio linen/canvas texture (organic, NOT blobby!)
    ctx.fillStyle = "#ebebeb";
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 45; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = 45 + Math.random() * 110;
      const g = ctx.createRadialGradient(x, y, 6, x, y, r);
      const shade = Math.random() > 0.5 ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.075)";
      g.addColorStop(0, shade);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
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

  // ================= SUBJECT SWITCHING =================
  _buildSubject(type) {
    while (this.subjectGroup.children.length > 0) {
      this.subjectGroup.remove(this.subjectGroup.children[0]);
    }

    if (type === "portrait" || type === "portrait_head" || type === "custom_glb") {
      const cached = this.loadedModels[type];
      if (cached) {
        this.subjectGroup.add(cached);
        this.previewDirty = true;
      } else if (type !== "custom_glb") {
        // Trigger async load and rebuild once loaded
        this._ensureModelLoaded(type).then((model) => {
          if (model && this.currentState?.subject === type) {
            this._buildSubject(type);
            this.previewDirty = true;
          }
        });
      }
    } else if (type === "product") {
      this._buildProductSubject();
    } else {
      this._buildSphereSubject();
    }
  }

  _buildProductSubject() {
    const group = new THREE.Group();
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.48, 0.92, 36),
      new THREE.MeshStandardMaterial({ color: 0xd8dce3, roughness: 0.65, metalness: 0.05 })
    );
    plinth.position.set(0, 0.46, 0);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);

    const bottle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.115, 0.34, 32),
      new THREE.MeshStandardMaterial({ color: 0x26323d, roughness: 0.22, metalness: 0.25 })
    );
    bottle.position.set(-0.04, 1.09, 0.02);
    bottle.castShadow = true;
    bottle.receiveShadow = true;
    group.add(bottle);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 0.09, 24),
      new THREE.MeshStandardMaterial({ color: 0xd9b15f, roughness: 0.18, metalness: 0.9 })
    );
    cap.position.set(-0.04, 1.305, 0.02);
    cap.castShadow = true;
    group.add(cap);

    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 28, 24),
      new THREE.MeshStandardMaterial({ color: 0xe9dfd5, roughness: 0.16, metalness: 0.14 })
    );
    orb.position.set(0.18, 1.03, 0.08);
    orb.castShadow = true;
    orb.receiveShadow = true;
    group.add(orb);

    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.16, 0.16),
      new THREE.MeshStandardMaterial({ color: 0xb68b6c, roughness: 0.72 })
    );
    cube.position.set(-0.22, 1.0, -0.06);
    cube.rotation.y = 0.4;
    cube.castShadow = true;
    cube.receiveShadow = true;
    group.add(cube);

    this.subjectGroup.add(group);
  }

  _buildSphereSubject() {
    const group = new THREE.Group();
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.36, 0.9, 28),
      new THREE.MeshStandardMaterial({ color: 0x383d46, roughness: 0.75 })
    );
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

  // ================= 3D LIGHT FIXTURES =================
  _createLightFixture(lightData) {
    const root = new THREE.Group();
    root.userData.lightId = lightData.id;

    const standMat = new THREE.MeshStandardMaterial({
      color: 0x16181d,
      roughness: 0.36,
      metalness: 0.8,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xb4bcc8,
      roughness: 0.22,
      metalness: 0.92,
    });
    const highlightMat = new THREE.MeshBasicMaterial({
      color: 0xe8b931,
      transparent: true,
      opacity: 0.92,
    });

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.022, 1, 12), standMat);
    pole.userData.lightId = lightData.id;
    root.add(pole);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.06, 12), chromeMat);
    collar.position.y = 0.78;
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

    // Clean sleek floor selection ring (no ugly brown/yellow paint on the softbox!)
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.34, 36), highlightMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.022;
    ring.visible = false;
    root.add(ring);

    const headGroup = new THREE.Group();
    headGroup.userData.lightId = lightData.id;
    root.add(headGroup);

    // Crisp 2048x2048 soft studio shadows for true nose/chin/Rembrandt triangles!
    const spot = new THREE.SpotLight(0xffffff, 10, 18, 0.8, 0.75, 1.6);
    spot.castShadow = true;
    spot.shadow.mapSize.width = 2048;
    spot.shadow.mapSize.height = 2048;
    spot.shadow.bias = -0.0003;
    spot.shadow.normalBias = 0.012;
    spot.shadow.camera.near = 0.35;
    spot.shadow.camera.far = 11;

    const spotTarget = new THREE.Object3D();
    this.scene.add(spotTarget);
    spot.target = spotTarget;
    this.scene.add(spot);

    // Soft volumetric haze cone (visible when Haze mode is enabled!)
    const hazeGeo = new THREE.ConeGeometry(1.15, 3.4, 24, 1, true);
    hazeGeo.translate(0, -1.7, 0);
    hazeGeo.rotateX(-Math.PI / 2);
    const hazeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.045,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const hazeCone = new THREE.Mesh(hazeGeo, hazeMat);
    hazeCone.position.z = 0.16;
    hazeCone.visible = false;
    headGroup.add(hazeCone);

    this.lightsGroup.add(root);

    const obj = {
      root,
      pole,
      ring,
      headGroup,
      spot,
      spotTarget,
      hazeCone,
      hazeMat,
      currentShaper: null,
    };
    this.lightObjects.set(lightData.id, obj);
    this._rebuildShaperMesh(obj, lightData);
    return obj;
  }

  _rebuildShaperMesh(obj, lightData) {
    // Keep volumetric haze cone child intact when rebuilding shaper mesh
    const keepHaze = obj.hazeCone;
    while (obj.headGroup.children.length > 0) {
      obj.headGroup.remove(obj.headGroup.children[0]);
    }
    if (keepHaze) obj.headGroup.add(keepHaze);
    obj.currentShaper = lightData.shaper;

    // Realistic matte studio black fabric shell (NEVER painted yellow!)
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0x15171c,
      roughness: 0.68,
      metalness: 0.22,
    });
    const silverRimMat = new THREE.MeshStandardMaterial({
      color: 0xcbd2dc,
      roughness: 0.26,
      metalness: 0.88,
    });
    const emitColor = new THREE.Color(getEffectiveLightColor(lightData));
    const faceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: emitColor,
      emissiveIntensity: lightData.on ? 1.3 : 0.04,
      roughness: 0.38,
    });
    obj.faceMat = faceMat;
    obj.shellMat = shellMat;

    const lampBody = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 0.24, 16), shellMat);
    lampBody.rotation.x = Math.PI / 2;
    lampBody.position.z = -0.15;
    lampBody.userData.lightId = lightData.id;
    obj.headGroup.add(lampBody);

    const mountRing = new THREE.Mesh(new THREE.TorusGeometry(0.074, 0.012, 8, 18), silverRimMat);
    mountRing.position.z = -0.04;
    obj.headGroup.add(mountRing);

    const shaper = lightData.shaper;
    if (shaper === "bounce_panel" || shaper === "black_vflat") {
      // Remove lamp body/mount ring for studio helper boards (Reflector / Black V-Flat)
      obj.headGroup.remove(lampBody);
      obj.headGroup.remove(mountRing);
      const isBlack = shaper === "black_vflat";
      const bw = isBlack ? 0.92 : 0.78;
      const bh = isBlack ? 1.55 : 1.08;
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(bw + 0.04, bh + 0.04, 0.035),
        shellMat
      );
      frame.userData.lightId = lightData.id;
      obj.headGroup.add(frame);

      const panelMat = isBlack
        ? new THREE.MeshStandardMaterial({ color: 0x0b0c10, roughness: 0.96, metalness: 0.02 })
        : new THREE.MeshStandardMaterial({
            color: 0xf4f6fa,
            emissive: emitColor,
            emissiveIntensity: lightData.on ? 0.35 : 0.02,
            roughness: 0.32,
            metalness: 0.25,
          });
      obj.faceMat = isBlack ? null : panelMat;
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), panelMat);
      panel.position.z = 0.02;
      panel.userData.lightId = lightData.id;
      obj.headGroup.add(panel);
    } else if (shaper === "octabox" || shaper === "parabolic") {
      const radius = shaper === "parabolic" ? 0.44 : 0.38;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, 0.3, 8, 1, true), shellMat);
      cone.rotation.x = -Math.PI / 2;
      cone.position.z = 0.05;
      cone.userData.lightId = lightData.id;
      obj.headGroup.add(cone);

      const face = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.96, 8), faceMat);
      face.position.z = 0.2;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    } else if (shaper === "softbox") {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.58, 0.24), shellMat);
      box.position.z = 0.06;
      box.userData.lightId = lightData.id;
      obj.headGroup.add(box);

      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.54), faceMat);
      face.position.z = 0.185;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    } else if (shaper === "ring") {
      const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.035, 12, 28), faceMat);
      ringMesh.position.z = 0.05;
      ringMesh.userData.lightId = lightData.id;
      obj.headGroup.add(ringMesh);
    } else if (shaper === "gobo") {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.082, 0.3, 16), shellMat);
      tube.rotation.x = Math.PI / 2;
      tube.position.z = 0.07;
      tube.userData.lightId = lightData.id;
      obj.headGroup.add(tube);

      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.062, 16), faceMat);
      lens.position.z = 0.225;
      lens.userData.lightId = lightData.id;
      obj.headGroup.add(lens);
    } else if (shaper === "bare") {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.068, 14, 12), faceMat);
      bulb.position.z = 0.04;
      bulb.userData.lightId = lightData.id;
      obj.headGroup.add(bulb);
    } else {
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.072, 0.19, 18, 1, true), shellMat);
      dish.rotation.x = Math.PI / 2;
      dish.position.z = 0.04;
      dish.userData.lightId = lightData.id;
      obj.headGroup.add(dish);

      const face = new THREE.Mesh(new THREE.CircleGeometry(0.142, 18), faceMat);
      face.position.z = 0.138;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    }
  }

  // ================= SYNC STATE =================
  syncState(state) {
    this.currentState = state;
    this.selectedLightId = state.selectedLightId;

    if (this._lastSubject !== state.subject) {
      this._lastSubject = state.subject;
      this._buildSubject(state.subject);
    }

    // Backdrop Color & Real 3D Curtain / Canvas Texture
    const bgHex = BACKDROP_COLORS[state.backdrop]?.hex || BACKDROP_COLORS.charcoal.hex;
    this.backdropMat.color.set(bgHex);

    const bgStyle = state.backdropStyle || "matte";
    if (this._lastBackdropStyle !== bgStyle) {
      this._lastBackdropStyle = bgStyle;
      this._applySweepGeometry(bgStyle === "curtain");
      this.backdropMat.map = this._getBackdropStyleTexture(bgStyle);
      this.backdropMat.needsUpdate = true;
    }

    if (this.floorTubesGroup) {
      const showTubes = bgStyle === "curtain";
      this.floorTubesGroup.visible = showTubes;
      if (showTubes) {
        const bgLight = (state.lights || []).find((l) => l.on && l.role === "BG");
        const tubeHex = bgLight ? getEffectiveLightColor(bgLight) : "#a855f7";
        this.floorTubeMat.emissive.set(tubeHex);
        this.floorTubeLights.forEach((pt) => pt.color.set(tubeHex));
      }
    }

    // Real photographic room fill (Studiolight slider)
    this.ambientLight.intensity = 0.04 + (state.ambient / 100) * 0.95;

    // Real 3D Studio Camera Framing driven by Shot Size (bust / waist / full) + Camera Angle + Focal Length!
    const cam = state.camera;
    const shotSize = state.shotSize || "waist";
    const angleMode = cam.angle || "eye";
    const camPos = cam.pos || { x: 0, y: 1.48, z: 2.6 };

    let targetY = 1.44;
    let baseCamY = 1.48;
    let effectiveZ = camPos.z;
    let effectiveX = camPos.x;
    let focalEffective = cam.focal || 85;

    if (state.subject === "product") {
      targetY = 1.12;
      baseCamY = 1.24;
    } else if (state.subject === "sphere") {
      targetY = 1.24;
      baseCamY = 1.28;
    } else if (state.subject === "portrait_head") {
      targetY = 1.48;
      baseCamY = 1.5;
      effectiveZ = shotSize === "bust" ? Math.min(camPos.z, 1.85) : Math.max(1.9, camPos.z * 0.82);
    } else {
      // Full-body 3D character (height 1.68m, head ~1.52m)
      if (shotSize === "bust") {
        targetY = 1.46;
        baseCamY = 1.5;
        effectiveZ = Math.max(1.25, Math.min(2.15, camPos.z * 0.65));
        focalEffective = Math.max(focalEffective, 75);
      } else if (shotSize === "full") {
        targetY = 0.88;
        baseCamY = 1.12;
        effectiveZ = Math.max(2.9, camPos.z * 1.08);
        focalEffective = Math.min(focalEffective, 50);
      } else {
        targetY = 1.28;
        baseCamY = 1.38;
        effectiveZ = Math.max(1.8, Math.min(2.75, camPos.z * 0.85));
      }
    }

    // Apply true 3D Camera Angle offsets (High / Low / Side 3/4 / Dutch Tilt)!
    let camY = baseCamY;
    let rollDeg = cam.roll || 0;
    if (angleMode === "high") {
      camY = baseCamY + (state.subject === "product" ? 0.62 : shotSize === "full" ? 0.85 : 0.48);
    } else if (angleMode === "low") {
      camY = Math.max(0.42, baseCamY - (shotSize === "full" ? 0.56 : 0.42));
    } else if (angleMode === "side_r" && Math.abs(effectiveX) < 0.35) {
      effectiveX = effectiveZ * 0.52;
      effectiveZ = effectiveZ * 0.86;
    } else if (angleMode === "side_l" && Math.abs(effectiveX) < 0.35) {
      effectiveX = -effectiveZ * 0.52;
      effectiveZ = effectiveZ * 0.86;
    } else if (angleMode === "dutch") {
      camY = Math.max(0.55, baseCamY - 0.22);
      if (!rollDeg) rollDeg = -8;
    }

    this.studioCamera.position.set(effectiveX, camY, effectiveZ);
    this.studioCamera.up.set(0, 1, 0);
    this.studioCamera.lookAt(0, targetY, 0);
    if (rollDeg) {
      this.studioCamera.rotateZ((rollDeg * Math.PI) / 180);
    }

    const [aw, ah] = (cam.aspect || "4:3").split(":").map(Number);
    const aspect = aw / ah;
    const sensorH = aspect >= 2.0 ? 15.1 : aspect >= 1.6 ? 20.25 : aspect < 0.8 ? 36 : 24;
    const vFov = (2 * Math.atan(sensorH / (2 * focalEffective)) * 180) / Math.PI;
    this.studioCamera.fov = vFov;
    this.studioCamera.aspect = aspect;
    this.studioCamera.updateProjectionMatrix();

    // Update visible red 3D Studio Camera mesh to match real height, angle & tilt!
    this.cameraRig.position.copy(this.studioCamera.position);
    this.cameraRig.up.set(0, 1, 0);
    this.cameraRig.lookAt(0, targetY, 0);
    this.cameraRig.rotateY(Math.PI);
    if (rollDeg) {
      this.cameraRig.rotateZ((-rollDeg * Math.PI) / 180);
    }
    this.cameraStand.position.set(effectiveX, 0, effectiveZ);
    this.cameraStand.scale.y = Math.max(0.28, (camY - 0.08) / 1.45);

    // Sync Lights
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

      const isFlag = lightData.role === "FLAG" || lightData.shaper === "black_vflat";
      const isLit = !isFlag && lightData.on && (!soloId || soloId === lightData.id);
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
      // Calibrated physically for HDR ACES Filmic studio camera rendering!
      obj.spot.intensity = isLit
        ? (lightData.power / 100) * 9.8 * shaperSpec.efficiency * diffSpec.intensityMul
        : 0;

      const isSelected = lightData.id === state.selectedLightId;
      obj.ring.visible = isSelected;
      if (obj.faceMat) {
        obj.faceMat.emissive.set(colorHex);
        obj.faceMat.emissiveIntensity = isLit ? 0.65 + (lightData.power / 500) * 1.4 : 0.04;
      }
      if (obj.hazeCone && obj.hazeMat) {
        const hazeOn = Boolean(state.haze) && isLit;
        obj.hazeCone.visible = hazeOn;
        if (hazeOn) {
          obj.hazeMat.color.set(colorHex);
          obj.hazeMat.opacity = Math.min(0.085, 0.02 + (lightData.power / 500) * 0.055);
          const coneScale = Math.tan(angle) * 0.85;
          obj.hazeCone.scale.set(coneScale, coneScale, 1.0);
        }
      }
    }

    this.previewDirty = true;
  }

  setOrbitView(preset) {
    if (preset === "front") {
      this.orbitCamera.position.set(0, 1.65, 4.7);
      this.controls.target.set(0, 1.18, 0);
    } else if (preset === "side") {
      this.orbitCamera.position.set(-4.8, 1.68, 0.35);
      this.controls.target.set(0, 1.18, 0);
    } else if (preset === "top") {
      this.orbitCamera.position.set(0, 7.0, 0.4);
      this.controls.target.set(0, 0.3, 0);
    } else {
      this.orbitCamera.position.set(-2.95, 2.15, 4.45);
      this.controls.target.set(0, 1.18, -0.05);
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
      gain: Math.pow(2, clampedEv * 0.48),
    };
  }

  // ================= TRUE 3D HDR CAMERA PREVIEW + HISTOGRAM =================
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
      this._createRenderTarget(w, h);
    }

    // Pure Photographic Studio Capture: turn OFF editor worklight, helpers & light stands!
    this.editorLightGroup.visible = false;
    this.helperGroup.visible = false;
    this.lightsGroup.visible = false;

    const previewMode = this.currentState.previewMode || "photo";
    const isHumanSubject =
      this.currentState.subject === "portrait" || this.currentState.subject === "portrait_head";
    const relightData =
      previewMode === "photo" && isHumanSubject
        ? this._getActivePhotoRelightData(cam.angle || "eye", this.currentState.photoModel || "casual_female")
        : null;

    const prevEnv = this.scene.environmentIntensity;
    // Keep subtle physical bounce reflection scaled to Studiolight ambient
    this.scene.environmentIntensity = 0.04 + (this.currentState.ambient / 100) * 0.22;

    // In Hybrid Photo Preview mode, hide 3D mannequin ONLY during offscreen camera capture
    // so pixelBuffer captures the REAL 3D studio backdrop (paper/curtain/RGB tubes/Haze/lights)!
    if (relightData) {
      this.subjectGroup.visible = false;
    }

    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(this.scene, this.studioCamera);
    this.renderer.readRenderTargetPixels(this.renderTarget, 0, 0, w, h, this.pixelBuffer);
    this.renderer.setRenderTarget(null);

    if (relightData) {
      this.subjectGroup.visible = true;
    }
    this.scene.environmentIntensity = prevEnv;
    this.editorLightGroup.visible = true;
    this.helperGroup.visible = true;
    this.lightsGroup.visible = true;

    const { gain } = this.computeExposureGain(cam);
    const proMist = Boolean(cam.proMist);

    let histR, histG, histB, histL;

    if (relightData) {
      const hist = renderPhotorealisticPortraitPreview({
        ctx: this.previewCtx,
        width: w,
        height: h,
        relightData,
        state: this.currentState,
        exposureGain: gain,
        bgPixelBuffer: this.pixelBuffer,
        useFloatRT: this.useFloatRT,
      });
      histR = hist.histR;
      histG = hist.histG;
      histB = hist.histB;
      histL = hist.histL;
    } else {
      const wbRef = kelvinToRGB(5600);
      const wbCam = kelvinToRGB(cam.kelvin || 5600);
      const wbR =
        Math.pow(wbRef.r / Math.max(1, wbCam.r), 0.62) *
        (cam.kelvin > 5600 ? 1 + (cam.kelvin - 5600) / 16000 : 1);
      const wbG = Math.pow(wbRef.g / Math.max(1, wbCam.g), 0.4);
      const wbB =
        Math.pow(wbRef.b / Math.max(1, wbCam.b), 0.62) *
        (cam.kelvin < 5600 ? 1 + (5600 - cam.kelvin) / 12000 : 1);

      const out = this.previewImageData.data;
      histR = new Uint32Array(64);
      histG = new Uint32Array(64);
      histB = new Uint32Array(64);
      histL = new Uint32Array(64);

      // Neutral, physically honest ACES Tone Mapping (accurate Kelvin/Gel color with zero LUT bias!)
      const normScale = this.useFloatRT ? 1.0 : 1 / 255;
      const baseExp = 1.06 * gain;

      // Subtle ISO-linked sensor noise
      const isoNoise = Math.max(0, Math.log2(Math.max(100, cam.iso || 100) / 100) * 2.2);

      const acesToSrgb01 = (v) => {
        if (v <= 0) return 0;
        const mapped = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
        const clamped = Math.max(0, Math.min(1, mapped));
        return clamped <= 0.0031308
          ? clamped * 12.92
          : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
      };

      let seed = 1337;
      const randNoise = () => {
        seed = (seed * 1664525 + 1013904223) | 0;
        return ((seed >>> 16) & 0xff) / 255 - 0.5;
      };

      for (let y = 0; y < h; y++) {
        const srcRow = (h - 1 - y) * w * 4;
        const dstRow = y * w * 4;
        const yn = (y / h - 0.5) * 1.4;
        for (let x = 0; x < w; x++) {
          const si = srcRow + x * 4;
          const di = dstRow + x * 4;
          const xn = (x / w - 0.5) * 1.4;
          const vig = Math.max(0.76, 1 - (xn * xn + yn * yn) * 0.14);

          const lr = this.pixelBuffer[si] * normScale * baseExp * wbR * vig;
          const lg = this.pixelBuffer[si + 1] * normScale * baseExp * wbG * vig;
          const lb = this.pixelBuffer[si + 2] * normScale * baseExp * wbB * vig;

          const r01 = acesToSrgb01(lr);
          const g01 = acesToSrgb01(lg);
          const b01 = acesToSrgb01(lb);

          const grain = isoNoise > 0 ? randNoise() * isoNoise : 0;
          let r = Math.min(255, Math.max(0, Math.round(r01 * 255 + grain)));
          let g = Math.min(255, Math.max(0, Math.round(g01 * 255 + grain)));
          let b = Math.min(255, Math.max(0, Math.round(b01 * 255 + grain)));

          if (cam.monochrome) {
            const mono = 0.299 * r + 0.587 * g + 0.114 * b;
            const mNorm = mono / 255;
            const sCurve = mNorm < 0.5 ? 2 * mNorm * mNorm : 1 - Math.pow(-2 * mNorm + 2, 2) / 2;
            const bw = Math.round(mono * 0.62 + sCurve * 255 * 0.38);
            r = g = b = Math.min(255, Math.max(0, bw));
          }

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
    }

    // Real Optical Black Pro-Mist 1/4 Highlight Halation Bloom!
    if (proMist) {
      if (!this._bloomCanvas) {
        this._bloomCanvas = document.createElement("canvas");
      }
      const bw = Math.round(w / 2);
      const bh = Math.round(h / 2);
      if (this._bloomCanvas.width !== bw || this._bloomCanvas.height !== bh) {
        this._bloomCanvas.width = bw;
        this._bloomCanvas.height = bh;
      }
      const bCtx = this._bloomCanvas.getContext("2d");
      bCtx.clearRect(0, 0, bw, bh);
      bCtx.filter = "blur(9px) brightness(1.05) contrast(1.25)";
      bCtx.drawImage(this.previewCanvas, 0, 0, bw, bh);

      this.previewCtx.save();
      this.previewCtx.globalCompositeOperation = "screen";
      this.previewCtx.globalAlpha = 0.22;
      this.previewCtx.drawImage(this._bloomCanvas, 0, 0, w, h);
      this.previewCtx.restore();
    }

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

    this._dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._dragHitPoint = new THREE.Vector3();
    this._dragOffset = new THREE.Vector3();
    this._draggingLightId = null;
    this._didDragMove = false;

    const updatePointer = (e) => {
      const rect = this.stageCanvas.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickLightId = (e) => {
      updatePointer(e);
      this.raycaster.setFromCamera(this.pointer, this.orbitCamera);
      const hits = this.raycaster.intersectObjects(this.lightsGroup.children, true);
      if (hits.length === 0) return null;
      let obj = hits[0].object;
      while (obj && !obj.userData.lightId) obj = obj.parent;
      return obj?.userData?.lightId || null;
    };

    this.stageCanvas.addEventListener("pointerdown", (e) => {
      this._pointerDownPos = { x: e.clientX, y: e.clientY };
      if (e.button !== 0) return;

      const lightId = pickLightId(e);
      if (!lightId) return;

      const lightData = this.currentState?.lights?.find((l) => l.id === lightId);
      if (!lightData) return;

      this._draggingLightId = lightId;
      this._didDragMove = false;
      this._dragStartY = e.clientY;
      this._dragInitialLightY = lightData.y;
      this.controls.enabled = false;
      this.stageCanvas.style.cursor = e.shiftKey ? "ns-resize" : "grabbing";
      this.stageCanvas.setPointerCapture?.(e.pointerId);

      // Compute floor-plane grab offset so light never jumps on initial click
      if (this.raycaster.ray.intersectPlane(this._dragPlane, this._dragHitPoint)) {
        this._dragOffset.set(
          lightData.x - this._dragHitPoint.x,
          0,
          lightData.z - this._dragHitPoint.z
        );
      } else {
        this._dragOffset.set(0, 0, 0);
      }

      if (this.onSelectLight) {
        this.onSelectLight(lightId);
      }
    });

    this.stageCanvas.addEventListener("pointermove", (e) => {
      if (this._draggingLightId) {
        const curLight = this.currentState?.lights?.find((l) => l.id === this._draggingLightId);
        if (!curLight) return;

        // Shift + Drag adjusts Stand Height (Y) smoothly!
        if (e.shiftKey) {
          this.stageCanvas.style.cursor = "ns-resize";
          const dyPx = this._dragStartY - e.clientY;
          const newY = Math.max(0.4, Math.min(3.4, this._dragInitialLightY + dyPx * 0.008));
          this._didDragMove = true;
          if (this.onMoveLight) {
            this.onMoveLight(
              this._draggingLightId,
              curLight.x,
              curLight.z,
              Number(newY.toFixed(2))
            );
          }
          return;
        }

        this.stageCanvas.style.cursor = "grabbing";
        updatePointer(e);
        this.raycaster.setFromCamera(this.pointer, this.orbitCamera);
        if (this.raycaster.ray.intersectPlane(this._dragPlane, this._dragHitPoint)) {
          const nx = Math.max(-3.8, Math.min(3.8, this._dragHitPoint.x + this._dragOffset.x));
          const nz = Math.max(-3.5, Math.min(3.8, this._dragHitPoint.z + this._dragOffset.z));
          this._didDragMove = true;
          if (this.onMoveLight) {
            this.onMoveLight(
              this._draggingLightId,
              Number(nx.toFixed(2)),
              Number(nz.toFixed(2)),
              curLight.y
            );
          }
        }
        return;
      }

      // Hover cursor affordance over 3D lights
      const hovered = pickLightId(e);
      this.stageCanvas.style.cursor = hovered ? "grab" : "";
    });

    const endDrag = (e) => {
      if (!this._draggingLightId) return;
      const moved = this._didDragMove;
      this._draggingLightId = null;
      this._didDragMove = false;
      this.controls.enabled = true;
      this.stageCanvas.style.cursor = "";
      try {
        this.stageCanvas.releasePointerCapture?.(e.pointerId);
      } catch (_) {}
      if (moved && this.onMoveLightEnd) {
        this.onMoveLightEnd();
      }
    };

    this.stageCanvas.addEventListener("pointerup", endDrag);
    this.stageCanvas.addEventListener("pointercancel", endDrag);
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
