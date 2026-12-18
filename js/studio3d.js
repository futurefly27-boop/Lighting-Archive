// =========================================================
// Lighting-Archive — Three.js 3D Studio Engine + Live Camera Preview
// =========================================================

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  BACKDROP_COLORS,
  DIFFUSER_SPECS,
  SHAPER_SPECS,
  getEffectiveLightColor,
  kelvinToRGB,
} from "./presets.js";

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
    this.scene.background = new THREE.Color("#131519");

    // Orbit (Stage) Camera
    this.orbitCamera = new THREE.PerspectiveCamera(42, 16 / 10, 0.1, 45);
    this.orbitCamera.position.set(3.5, 2.55, 4.4);

    // Studio Capture Camera (the red camera inside the scene)
    this.studioCamera = new THREE.PerspectiveCamera(28, 4 / 3, 0.1, 30);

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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    // Offscreen render target for Live Camera Preview & RGB Histogram
    this.rtWidth = 360;
    this.rtHeight = 270;
    this.renderTarget = new THREE.WebGLRenderTarget(this.rtWidth, this.rtHeight, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    this.pixelBuffer = new Uint8Array(this.rtWidth * this.rtHeight * 4);
    this.previewImageData = this.previewCtx.createImageData(this.rtWidth, this.rtHeight);

    // Controls
    this.controls = new OrbitControls(this.orbitCamera, stageCanvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 1.35, 0);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.minDistance = 1.4;
    this.controls.maxDistance = 12;

    // Scene Groups
    this.ambientLight = new THREE.HemisphereLight(0xdce3f2, 0x262930, 0.35);
    this.scene.add(this.ambientLight);

    this.roomGroup = new THREE.Group();
    this.scene.add(this.roomGroup);

    this.subjectGroup = new THREE.Group();
    this.scene.add(this.subjectGroup);

    this.lightsGroup = new THREE.Group();
    this.scene.add(this.lightsGroup);

    this.helperGroup = new THREE.Group(); // hidden during studioCamera render
    this.scene.add(this.helperGroup);

    this.lightObjects = new Map();
    this.selectedLightId = null;
    this.currentState = null;
    this.previewDirty = true;
    this.lastPreviewTime = 0;

    // Raycaster for clicking lights inside 3D viewport
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };

    this._buildStudioRoom();
    this._buildCameraRigMesh();
    this._setupEvents();
    this.resize();
    this._animate();

    if (this.onReady) this.onReady();
  }

  _buildStudioRoom() {
    // Studio Concrete Floor
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x2a2d33,
      roughness: 0.88,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.roomGroup.add(floor);

    // Subtle meter grid (hidden in camera preview)
    const grid = new THREE.GridHelper(10, 10, 0x3b404c, 0x252931);
    grid.position.y = 0.004;
    this.helperGroup.add(grid);

    // Studio Side & Back Walls (for realism when orbiting)
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x32363e,
      roughness: 0.95,
    });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(12, 5), wallMat);
    backWall.position.set(0, 2.5, -3.4);
    backWall.receiveShadow = true;
    this.roomGroup.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(10, 5), wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-5.2, 2.5, 1.2);
    leftWall.receiveShadow = true;
    this.roomGroup.add(leftWall);

    // Seamless Cyclorama Backdrop Paper Sweep (curved floor-to-wall)
    this.backdropMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(BACKDROP_COLORS.charcoal.hex),
      roughness: 0.92,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    const sweepGroup = new THREE.Group();
    const width = 4.0;

    // Back vertical paper
    const backPaper = new THREE.Mesh(new THREE.PlaneGeometry(width, 3.2), this.backdropMat);
    backPaper.position.set(0, 2.2, -2.15);
    backPaper.receiveShadow = true;
    sweepGroup.add(backPaper);

    // Curved bottom cove
    const curveGeo = new THREE.CylinderGeometry(
      0.65,
      0.65,
      width,
      20,
      1,
      true,
      Math.PI * 1.5,
      Math.PI * 0.5
    );
    curveGeo.rotateZ(Math.PI / 2);
    const curveMesh = new THREE.Mesh(curveGeo, this.backdropMat);
    curveMesh.position.set(0, 0.65, -1.5);
    curveMesh.receiveShadow = true;
    sweepGroup.add(curveMesh);

    // Floor sweep paper extending under subject
    const floorPaper = new THREE.Mesh(new THREE.PlaneGeometry(width, 3.3), this.backdropMat);
    floorPaper.rotation.x = -Math.PI / 2;
    floorPaper.position.set(0, 0.012, 0.15);
    floorPaper.receiveShadow = true;
    sweepGroup.add(floorPaper);

    // Backdrop crossbar stand (adds studio authenticity!)
    const standMat = new THREE.MeshStandardMaterial({
      color: 0x16181c,
      roughness: 0.5,
      metalness: 0.6,
    });
    const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 4.3, 12), standMat);
    crossbar.rotation.z = Math.PI / 2;
    crossbar.position.set(0, 3.78, -2.15);
    sweepGroup.add(crossbar);

    [-2.1, 2.1].forEach((x) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 3.8, 10), standMat);
      pole.position.set(x, 1.9, -2.15);
      sweepGroup.add(pole);
    });

    this.roomGroup.add(sweepGroup);
  }

  _buildCameraRigMesh() {
    this.cameraRig = new THREE.Group();

    const redMat = new THREE.MeshStandardMaterial({
      color: 0xd93838,
      roughness: 0.38,
      metalness: 0.25,
    });
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x1b1e23,
      roughness: 0.45,
      metalness: 0.65,
    });

    // Camera Body
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.15), redMat);
    this.cameraRig.add(body);

    // Viewfinder hump
    const hump = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.1), redMat);
    hump.position.set(0, 0.1, 0);
    this.cameraRig.add(hump);

    // Lens barrel pointing along -Z
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.16, 18), darkMetal);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0, -0.13);
    this.cameraRig.add(lens);

    // Tripod stand (separate so it stays vertical)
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

  _buildSubject(type) {
    while (this.subjectGroup.children.length > 0) {
      this.subjectGroup.remove(this.subjectGroup.children[0]);
    }

    if (type === "portrait") {
      this._buildPortraitModel();
    } else if (type === "product") {
      this._buildProductSubject();
    } else {
      this._buildSphereSubject();
    }
  }

  _buildPortraitModel() {
    const group = new THREE.Group();

    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xd9b096,
      roughness: 0.72,
      metalness: 0.01,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: 0x1e1b19,
      roughness: 0.68,
      metalness: 0.06,
    });
    const denimMat = new THREE.MeshStandardMaterial({
      color: 0x3b5878,
      roughness: 0.88,
      metalness: 0.02,
    });
    const shirtMat = new THREE.MeshStandardMaterial({
      color: 0xd8dce3,
      roughness: 0.9,
    });
    const pantsMat = new THREE.MeshStandardMaterial({
      color: 0x263447,
      roughness: 0.88,
    });
    const bootMat = new THREE.MeshStandardMaterial({
      color: 0x854e28,
      roughness: 0.65,
    });
    const eyeWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xededed,
      roughness: 0.25,
    });
    const irisMat = new THREE.MeshStandardMaterial({
      color: 0x241d18,
      roughness: 0.1,
      metalness: 0.12,
    });
    const lipMat = new THREE.MeshStandardMaterial({
      color: 0xb6756b,
      roughness: 0.55,
    });

    // Head Group (smooth sculptural portrait mannequin head)
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.53, 0);

    // Smooth tapered head profile using LatheGeometry for seamless lighting gradients
    const headProfile = [
      new THREE.Vector2(0.001, -0.118),
      new THREE.Vector2(0.032, -0.112),
      new THREE.Vector2(0.062, -0.088),
      new THREE.Vector2(0.082, -0.048),
      new THREE.Vector2(0.092, -0.005),
      new THREE.Vector2(0.096, 0.038),
      new THREE.Vector2(0.092, 0.082),
      new THREE.Vector2(0.072, 0.116),
      new THREE.Vector2(0.038, 0.132),
      new THREE.Vector2(0.001, 0.136),
    ];
    const headGeo = new THREE.LatheGeometry(headProfile, 40);
    const headMesh = new THREE.Mesh(headGeo, skinMat);
    headMesh.scale.set(0.95, 1.0, 1.05);
    headMesh.castShadow = true;
    headMesh.receiveShadow = true;
    headGroup.add(headMesh);

    // Smooth Nose Bridge (casts crisp Rembrandt / Loop shadow)
    const nose = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.036, 8, 14), skinMat);
    nose.position.set(0, -0.004, 0.096);
    nose.rotation.x = -0.22;
    nose.castShadow = true;
    nose.receiveShadow = true;
    headGroup.add(nose);

    const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.015, 14, 12), skinMat);
    noseTip.position.set(0, -0.022, 0.104);
    noseTip.scale.set(1.05, 0.85, 0.9);
    noseTip.castShadow = true;
    noseTip.receiveShadow = true;
    headGroup.add(noseTip);

    // Subtle Eyes (catch specular catchlights cleanly)
    [-0.032, 0.032].forEach((x) => {
      const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.013, 16, 12), eyeWhiteMat);
      sclera.position.set(x, 0.018, 0.089);
      sclera.scale.set(1.15, 0.68, 0.55);
      headGroup.add(sclera);

      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0078, 14, 10), irisMat);
      iris.position.set(x, 0.018, 0.096);
      headGroup.add(iris);
    });

    // Subtle Lips
    const lips = new THREE.Mesh(new THREE.SphereGeometry(0.022, 16, 12), lipMat);
    lips.position.set(0, -0.06, 0.082);
    lips.scale.set(1.25, 0.36, 0.45);
    lips.receiveShadow = true;
    headGroup.add(lips);

    // Ears
    [-0.092, 0.092].forEach((x) => {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 14, 10), skinMat);
      ear.position.set(x, 0.0, -0.005);
      ear.scale.set(0.42, 1.15, 0.72);
      ear.castShadow = true;
      headGroup.add(ear);
    });

    // Sculpted Hair (smooth dome + soft shoulder waves for hair/rim lighting)
    const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.108, 32, 24), hairMat);
    hairCap.position.set(0, 0.035, -0.014);
    hairCap.scale.set(0.98, 1.05, 1.06);
    hairCap.castShadow = true;
    hairCap.receiveShadow = true;
    headGroup.add(hairCap);

    [-0.088, 0.088].forEach((x) => {
      const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.14, 10, 14), hairMat);
      lock.position.set(x, -0.065, -0.018);
      lock.rotation.z = x > 0 ? -0.06 : 0.06;
      lock.castShadow = true;
      lock.receiveShadow = true;
      headGroup.add(lock);
    });

    const backHair = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.13, 12, 18), hairMat);
    backHair.position.set(0, -0.055, -0.056);
    backHair.scale.set(1.12, 1.0, 0.72);
    backHair.castShadow = true;
    backHair.receiveShadow = true;
    headGroup.add(backHair);

    group.add(headGroup);

    // Neck
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.054, 0.14, 24), skinMat);
    neck.position.set(0, 1.375, -0.005);
    neck.castShadow = true;
    neck.receiveShadow = true;
    group.add(neck);

    // Smooth Torso + Rounded Shoulders (no floating boxy lapels)
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.135, 0.45, 32), denimMat);
    torso.position.set(0, 1.11, -0.005);
    torso.scale.set(1.25, 1.0, 0.68);
    torso.castShadow = true;
    torso.receiveShadow = true;
    group.add(torso);

    const upperChest = new THREE.Mesh(new THREE.SphereGeometry(0.17, 28, 20), denimMat);
    upperChest.position.set(0, 1.29, -0.005);
    upperChest.scale.set(1.28, 0.42, 0.68);
    upperChest.castShadow = true;
    upperChest.receiveShadow = true;
    group.add(upperChest);

    const innerShirt = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.072, 0.08, 22), shirtMat);
    innerShirt.position.set(0, 1.33, 0.025);
    innerShirt.receiveShadow = true;
    group.add(innerShirt);

    // Shoulders & Arms
    [-0.215, 0.215].forEach((x) => {
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.066, 18, 14), denimMat);
      shoulder.position.set(x, 1.275, -0.005);
      shoulder.castShadow = true;
      shoulder.receiveShadow = true;
      group.add(shoulder);

      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.44, 10, 16), denimMat);
      arm.position.set(x * 1.12, 1.0, 0);
      arm.rotation.z = x > 0 ? -0.08 : 0.08;
      arm.castShadow = true;
      arm.receiveShadow = true;
      group.add(arm);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 12), skinMat);
      hand.position.set(x * 1.23, 0.73, 0.01);
      hand.scale.set(0.8, 1.2, 0.7);
      hand.castShadow = true;
      group.add(hand);
    });

    // Hips & Legs & Boots
    const hips = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.155, 0.18, 20), pantsMat);
    hips.position.set(0, 0.82, 0);
    hips.scale.set(1.15, 1, 0.7);
    hips.castShadow = true;
    hips.receiveShadow = true;
    group.add(hips);

    [-0.088, 0.088].forEach((x) => {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.046, 0.56, 16), pantsMat);
      leg.position.set(x, 0.48, 0);
      leg.castShadow = true;
      leg.receiveShadow = true;
      group.add(leg);

      const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.24, 14), bootMat);
      boot.position.set(x, 0.12, 0.012);
      boot.castShadow = true;
      boot.receiveShadow = true;
      group.add(boot);
    });

    this.subjectGroup.add(group);
  }

  _buildProductSubject() {
    const group = new THREE.Group();

    // Pedestal / Table
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0xd8dce3,
      roughness: 0.75,
      metalness: 0.05,
    });
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.48, 0.92, 36), plinthMat);
    plinth.position.set(0, 0.46, 0);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);

    // Hero Ceramic Bottle
    const bottleMat = new THREE.MeshStandardMaterial({
      color: 0x26323d,
      roughness: 0.28,
      metalness: 0.18,
    });
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.115, 0.34, 32), bottleMat);
    bottle.position.set(-0.04, 1.09, 0.02);
    bottle.castShadow = true;
    bottle.receiveShadow = true;
    group.add(bottle);

    // Gold Metallic Cap
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd9b15f,
      roughness: 0.2,
      metalness: 0.85,
    });
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 24), goldMat);
    cap.position.set(-0.04, 1.305, 0.02);
    cap.castShadow = true;
    group.add(cap);

    // Satin Accent Sphere
    const orbMat = new THREE.MeshStandardMaterial({
      color: 0xe9dfd5,
      roughness: 0.18,
      metalness: 0.12,
    });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 28, 24), orbMat);
    orb.position.set(0.18, 1.03, 0.08);
    orb.castShadow = true;
    orb.receiveShadow = true;
    group.add(orb);

    // Matte Geometric Cube
    const cubeMat = new THREE.MeshStandardMaterial({
      color: 0xb68b6c,
      roughness: 0.75,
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

    const pedMat = new THREE.MeshStandardMaterial({ color: 0x383d46, roughness: 0.8 });
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.9, 28), pedMat);
    ped.position.set(0, 0.45, 0);
    ped.receiveShadow = true;
    ped.castShadow = true;
    group.add(ped);

    // Main Matte 18% Neutral-Warm Test Sphere
    const matteSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 40, 32),
      new THREE.MeshStandardMaterial({ color: 0xcfd3da, roughness: 0.72, metalness: 0.02 })
    );
    matteSphere.position.set(0, 1.28, 0);
    matteSphere.castShadow = true;
    matteSphere.receiveShadow = true;
    group.add(matteSphere);

    // Glossy Specular Calibration Sphere
    const glossSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 28, 22),
      new THREE.MeshStandardMaterial({ color: 0xeef2f7, roughness: 0.08, metalness: 0.85 })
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
      color: 0x191b20,
      roughness: 0.55,
      metalness: 0.55,
    });
    const highlightMat = new THREE.MeshBasicMaterial({
      color: 0xe8b931,
      transparent: true,
      opacity: 0.85,
    });

    // Vertical Stand Pole (scaled dynamically to height)
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 1, 10), standMat);
    pole.userData.lightId = lightData.id;
    root.add(pole);

    // Tripod Base
    const baseGroup = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.55, 8), standMat);
      leg.position.set(Math.sin(ang) * 0.19, 0.18, Math.cos(ang) * 0.19);
      leg.rotation.z = -Math.sin(ang) * 0.85;
      leg.rotation.x = Math.cos(ang) * 0.85;
      leg.userData.lightId = lightData.id;
      baseGroup.add(leg);
    }
    root.add(baseGroup);

    // Selection Ring at floor
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.34, 28), highlightMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    ring.visible = false;
    root.add(ring);

    // Head Group (placed at y = light.y, rotated by yaw & pitch)
    const headGroup = new THREE.Group();
    headGroup.userData.lightId = lightData.id;
    root.add(headGroup);

    // Real Three.js SpotLight
    const spot = new THREE.SpotLight(0xffffff, 10, 18, 0.8, 0.75, 1.5);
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
      color: 0x1e2127,
      roughness: 0.65,
      metalness: 0.3,
    });
    const emitColor = new THREE.Color(getEffectiveLightColor(lightData));
    const faceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: emitColor,
      emissiveIntensity: lightData.on ? 1.4 : 0.05,
      roughness: 0.4,
    });
    obj.faceMat = faceMat;
    obj.shellMat = shellMat;

    // Lamp body behind shaper
    const lampBody = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.22, 14), shellMat);
    lampBody.rotation.x = Math.PI / 2;
    lampBody.position.z = -0.14;
    lampBody.userData.lightId = lightData.id;
    obj.headGroup.add(lampBody);

    const shaper = lightData.shaper;
    if (shaper === "octabox" || shaper === "parabolic") {
      const radius = shaper === "parabolic" ? 0.44 : 0.36;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, 0.28, 8, 1, true), shellMat);
      cone.rotation.x = -Math.PI / 2;
      cone.position.z = 0.04;
      cone.userData.lightId = lightData.id;
      obj.headGroup.add(cone);

      const face = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.96, 8), faceMat);
      face.position.z = 0.18;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    } else if (shaper === "softbox") {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.24), shellMat);
      box.position.z = 0.06;
      box.userData.lightId = lightData.id;
      obj.headGroup.add(box);

      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.39, 0.53), faceMat);
      face.position.z = 0.185;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    } else if (shaper === "ring") {
      const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.035, 12, 28), faceMat);
      ringMesh.position.z = 0.05;
      ringMesh.userData.lightId = lightData.id;
      obj.headGroup.add(ringMesh);
    } else if (shaper === "gobo") {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.3, 16), shellMat);
      tube.rotation.x = Math.PI / 2;
      tube.position.z = 0.08;
      tube.userData.lightId = lightData.id;
      obj.headGroup.add(tube);

      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.065, 16), faceMat);
      lens.position.z = 0.235;
      lens.userData.lightId = lightData.id;
      obj.headGroup.add(lens);
    } else if (shaper === "bare") {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 12), faceMat);
      bulb.position.z = 0.04;
      bulb.userData.lightId = lightData.id;
      obj.headGroup.add(bulb);
    } else {
      // Reflector S
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.075, 0.18, 16, 1, true), shellMat);
      dish.rotation.x = Math.PI / 2;
      dish.position.z = 0.04;
      dish.userData.lightId = lightData.id;
      obj.headGroup.add(dish);

      const face = new THREE.Mesh(new THREE.CircleGeometry(0.142, 16), faceMat);
      face.position.z = 0.132;
      face.userData.lightId = lightData.id;
      obj.headGroup.add(face);
    }
  }

  syncState(state) {
    this.currentState = state;
    this.selectedLightId = state.selectedLightId;

    // 1. Subject
    if (this._lastSubject !== state.subject) {
      this._lastSubject = state.subject;
      this._buildSubject(state.subject);
    }

    // 2. Backdrop
    const bgHex = BACKDROP_COLORS[state.backdrop]?.hex || BACKDROP_COLORS.charcoal.hex;
    this.backdropMat.color.set(bgHex);

    // 3. Ambient Studiolight
    this.ambientLight.intensity = 0.05 + (state.ambient / 100) * 1.45;

    // 4. Camera Rig & Studio Camera FOV
    const cam = state.camera;
    const targetY = state.subject === "product" ? 1.15 : 1.48;
    const camPos = cam.pos || { x: 0, y: 1.52, z: 2.85 };
    this.studioCamera.position.set(camPos.x, camPos.y, camPos.z);
    this.studioCamera.lookAt(0, targetY, 0);

    // Full-frame 35mm sensor vertical FOV from focal length
    const [aw, ah] = (cam.aspect || "4:3").split(":").map(Number);
    const aspect = aw / ah;
    const sensorH = aspect >= 1.6 ? 20.25 : 24;
    const vFov = (2 * Math.atan(sensorH / (2 * (cam.focal || 85))) * 180) / Math.PI;
    this.studioCamera.fov = vFov;
    this.studioCamera.aspect = aspect;
    this.studioCamera.updateProjectionMatrix();

    // Update visible red 3D Camera mesh
    this.cameraRig.position.copy(this.studioCamera.position);
    this.cameraRig.lookAt(0, targetY, 0);
    // Flip 180 because our lens points along -Z and lookAt aligns +Z
    this.cameraRig.rotateY(Math.PI);
    this.cameraStand.position.set(camPos.x, 0, camPos.z);
    this.cameraStand.scale.y = Math.max(0.4, (camPos.y - 0.08) / 1.45);

    // 5. Lights (remove deleted, add/update active)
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

      // Position stand on floor at (x, 0, z), head at height y
      obj.root.position.set(lightData.x, 0, lightData.z);
      obj.pole.scale.y = Math.max(0.25, lightData.y);
      obj.pole.position.y = lightData.y / 2;

      obj.headGroup.position.set(0, lightData.y, 0);
      const yawRad = (lightData.yaw * Math.PI) / 180;
      const pitchRad = (lightData.pitch * Math.PI) / 180;

      // Forward direction from yaw & pitch
      const dir = new THREE.Vector3(
        Math.sin(yawRad) * Math.cos(pitchRad),
        Math.sin(pitchRad),
        Math.cos(yawRad) * Math.cos(pitchRad)
      ).normalize();

      const headWorld = new THREE.Vector3(lightData.x, lightData.y, lightData.z);
      const aimWorld = headWorld.clone().add(dir.clone().multiplyScalar(3));
      obj.headGroup.lookAt(aimWorld);

      // Update SpotLight properties
      const isLit = lightData.on && (!soloId || soloId === lightData.id);
      const shaperSpec = SHAPER_SPECS[lightData.shaper] || SHAPER_SPECS.octabox;
      const diffSpec = DIFFUSER_SPECS[lightData.diffuser] || DIFFUSER_SPECS.double_diffuser;

      const colorHex = getEffectiveLightColor(lightData);
      obj.spot.color.set(colorHex);
      obj.spot.position.copy(headWorld);
      obj.spotTarget.position.copy(aimWorld);
      obj.spotTarget.updateMatrixWorld();

      const angle = Math.max(0.18, Math.min(1.42, shaperSpec.angle * diffSpec.angleMul));
      const penumbra = Math.max(0.05, Math.min(1.0, shaperSpec.penumbra + diffSpec.penumbraAdd));
      obj.spot.angle = angle;
      obj.spot.penumbra = penumbra;
      obj.spot.intensity = isLit
        ? (lightData.power / 100) * 11.2 * shaperSpec.efficiency * diffSpec.intensityMul
        : 0;

      // Update fixture emissive glow & yellow selection ring
      const isSelected = lightData.id === state.selectedLightId;
      obj.ring.visible = isSelected;
      if (obj.faceMat) {
        obj.faceMat.emissive.set(colorHex);
        obj.faceMat.emissiveIntensity = isLit ? 0.5 + (lightData.power / 500) * 1.4 : 0.04;
      }
      if (obj.shellMat) {
        obj.shellMat.emissive.set(isSelected ? 0x5c490d : 0x000000);
      }
    }

    this.previewDirty = true;
  }

  setOrbitView(preset) {
    if (preset === "front") {
      this.orbitCamera.position.set(0, 1.85, 5.2);
      this.controls.target.set(0, 1.35, 0);
    } else if (preset === "side") {
      this.orbitCamera.position.set(5.4, 1.85, 0.3);
      this.controls.target.set(0, 1.35, 0);
    } else if (preset === "top") {
      this.orbitCamera.position.set(0, 7.6, 0.4);
      this.controls.target.set(0, 0.4, 0);
    } else {
      this.orbitCamera.position.set(3.5, 2.55, 4.4);
      this.controls.target.set(0, 1.35, 0);
    }
    this.controls.update();
  }

  computeExposureGain(camera) {
    // Baseline: f/8.0, 1/125s, ISO 100, ND 0 => EV 0.0 => gain 1.0
    const apStops = Math.log2((8.0 * 8.0) / (camera.aperture * camera.aperture));
    const shStops = Math.log2(125 / camera.shutter);
    const isoStops = Math.log2(camera.iso / 100);
    const ndStops = camera.nd > 0 ? -Math.log2(camera.nd) : 0;
    const evDelta = apStops + shStops + isoStops + ndStops;
    // Clamp gracefully so extreme settings stay informative
    const clampedEv = Math.max(-3.5, Math.min(3.5, evDelta));
    return {
      evDelta,
      gain: Math.pow(2, clampedEv * 0.62),
    };
  }

  renderCameraPreview(force = false) {
    if (!this.currentState) return;
    const now = performance.now();
    if (!force && now - this.lastPreviewTime < 42) return;
    this.lastPreviewTime = now;
    this.previewDirty = false;

    const cam = this.currentState.camera;
    const [aw, ah] = (cam.aspect || "4:3").split(":").map(Number);
    const targetAspect = aw / ah;

    // Fit preview canvas dimensions to aspect ratio cleanly
    let w = 360;
    let h = Math.round(w / targetAspect);
    if (h > 270) {
      h = 270;
      w = Math.round(h * targetAspect);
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

    // Hide helpers & red camera mesh while capturing studioCamera
    this.helperGroup.visible = false;
    this.lightsGroup.visible = false;

    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(this.scene, this.studioCamera);
    this.renderer.readRenderTargetPixels(this.renderTarget, 0, 0, w, h, this.pixelBuffer);
    this.renderer.setRenderTarget(null);

    this.helperGroup.visible = true;
    this.lightsGroup.visible = true;

    // Apply Exposure & White Balance relative to 5600K daylight
    const { gain } = this.computeExposureGain(cam);
    const wbRef = kelvinToRGB(5600);
    const wbCam = kelvinToRGB(cam.kelvin || 5600);
    // Higher camera WB Kelvin warms the photo (boosts R, reduces B)
    const wbR = Math.pow(wbRef.r / Math.max(1, wbCam.r), 0.7) * (cam.kelvin > 5600 ? 1 + (cam.kelvin - 5600) / 14000 : 1);
    const wbG = Math.pow(wbRef.g / Math.max(1, wbCam.g), 0.45);
    const wbB = Math.pow(wbRef.b / Math.max(1, wbCam.b), 0.7) * (cam.kelvin < 5600 ? 1 + (5600 - cam.kelvin) / 10000 : 1);

    const out = this.previewImageData.data;
    const histR = new Uint32Array(64);
    const histG = new Uint32Array(64);
    const histB = new Uint32Array(64);
    const histL = new Uint32Array(64);

    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * w * 4;
      const dstRow = y * w * 4;
      for (let x = 0; x < w; x++) {
        const si = srcRow + x * 4;
        const di = dstRow + x * 4;

        let r = this.pixelBuffer[si] * gain * wbR;
        let g = this.pixelBuffer[si + 1] * gain * wbG;
        let b = this.pixelBuffer[si + 2] * gain * wbB;

        // Filmic soft highlight rolloff (prevents harsh flat neon/skin clipping)
        const softClip = (v) => {
          if (v <= 0) return 0;
          if (v <= 190) return v;
          return 190 + (65 * (v - 190)) / (v - 190 + 95);
        };
        r = softClip(r);
        g = softClip(g);
        b = softClip(b);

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

    // Subtle dark gradient backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "rgba(10, 12, 16, 0.05)");
    bg.addColorStop(1, "rgba(10, 12, 16, 0.72)");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Ignore pure black clip bin 0 when computing scale so midtones stay readable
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
    return this.previewCanvas.toDataURL("image/jpeg", 0.86);
  }

  renderSnapshotForState(tempState) {
    const prev = this.currentState;
    this.syncState({ ...tempState, selectedLightId: null, soloLightId: null });
    this.renderCameraPreview(true);
    const dataUrl = this.previewCanvas.toDataURL("image/jpeg", 0.82);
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
      if (dist > 5) return; // was orbiting, not clicking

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
