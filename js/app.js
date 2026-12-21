// =========================================================
// Lighting-Archive — Main Controller (Studio · Recipe Book · My Archive)
// =========================================================

import {
  BACKDROP_COLORS,
  BACKDROP_STYLES,
  BUILTIN_PRESETS,
  CAMERA_ANGLES,
  DIFFUSER_SPECS,
  EQUIPMENT_CATALOG,
  LIGHT_MODELS,
  SHAPER_SPECS,
  SHOT_SIZES,
  SUBJECT_LABELS,
  computeAimAngles,
  computeLiveContrastRatio,
  getEffectiveLightColor,
  kelvinToRGB,
} from "./presets.js?v=2.19";
import { Studio3DEngine } from "./studio3d.js?v=2.19";
import {
  TopviewController,
  downloadLightingSheetPng,
  renderTopviewDataUrl,
} from "./topview.js?v=2.19";

const STORAGE_KEY = "lighting_archive_user_items_v1";
const OVERRIDE_PHOTOS_KEY = "lighting_archive_photo_overrides_v1";

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// ================= APPLICATION STATE =================
const initialPreset = deepClone(BUILTIN_PRESETS[0]);
const state = {
  title: initialPreset.title,
  media: initialPreset.media || "photo",
  shotSize: initialPreset.shotSize || "bust",
  subject: initialPreset.subject,
  previewMode: "photo",
  photoModel: "casual_female",
  backdrop: initialPreset.backdrop,
  backdropStyle: initialPreset.backdropStyle || "matte",
  ambient: initialPreset.ambient,
  haze: false,
  camera: {
    angle: "eye",
    roll: 0,
    monochrome: false,
    proMist: false,
    ...initialPreset.camera,
  },
  lights: initialPreset.lights,
  selectedLightId: initialPreset.lights[0]?.id || null,
  soloLightId: null,
};

let userArchiveItems = loadUserArchive();
let photoOverrides = loadPhotoOverrides();
const renderedThumbCache = new Map();
let activeCollection = "all";
let activeRecipeTag = "all";
let activeShelfFilter = "all";
let activeDetailItem = null;
let pendingCustomPhotoDataUrl = null;

// ================= DOM REFERENCES =================
const $ = (id) => document.getElementById(id);

const els = {
  projectNameInput: $("projectNameInput"),
  recipeCountBadge: $("recipeCountBadge"),
  myArchiveCountBadge: $("myArchiveCountBadge"),
  studioView: $("studioView"),
  recipesView: $("recipesView"),
  archiveView: $("archiveView"),

  // Inspector
  inspectorHeaderTitle: $("inspectorHeaderTitle"),
  inspectorRoleBadge: $("inspectorRoleBadge"),
  inspectorEmpty: $("inspectorEmpty"),
  inspectorBody: $("inspectorBody"),
  inspectorShaperPreview: $("inspectorShaperPreview"),
  lightNameInput: $("lightNameInput"),
  lightRoleSelect: $("lightRoleSelect"),
  btnLightPower: $("btnLightPower"),
  btnLightSolo: $("btnLightSolo"),
  btnLightDup: $("btnLightDup"),
  btnLightDelete: $("btnLightDelete"),
  btnAimSubject: $("btnAimSubject"),

  rangePosX: $("rangePosX"),
  valPosX: $("valPosX"),
  rangePosZ: $("rangePosZ"),
  valPosZ: $("valPosZ"),
  rangePosY: $("rangePosY"),
  valPosY: $("valPosY"),
  rangePitch: $("rangePitch"),
  valPitch: $("valPitch"),
  rangeYaw: $("rangeYaw"),
  valYaw: $("valYaw"),

  selectLightModel: $("selectLightModel"),
  lightMediaTag: $("lightMediaTag"),
  selectShaper: $("selectShaper"),
  selectDiffuser: $("selectDiffuser"),
  rangePower: $("rangePower"),
  valPower: $("valPower"),
  rangeKelvin: $("rangeKelvin"),
  valKelvin: $("valKelvin"),
  kelvinSwatch: $("kelvinSwatch"),
  kelvinLockHint: $("kelvinLockHint"),
  selectGel: $("selectGel"),
  equipSpecNotes: $("equipSpecNotes"),

  // Stage toolbar
  rangeAmbient: $("rangeAmbient"),
  valAmbient: $("valAmbient"),
  btnToggleHaze: $("btnToggleHaze"),
  selectSubject: $("selectSubject"),
  selectBackdrop: $("selectBackdrop"),
  selectBackdropStyle: $("selectBackdropStyle"),
  studioLoadingBadge: $("studioLoadingBadge"),
  customGlbInput: $("customGlbInput"),

  // Camera controls
  camFps: $("camFps"),
  camAspect: $("camAspect"),
  camFocal: $("camFocal"),
  camShutter: $("camShutter"),
  camAperture: $("camAperture"),
  camIso: $("camIso"),
  camKelvin: $("camKelvin"),
  camNd: $("camNd"),
  camAngle: $("camAngle"),
  afGuideOverlay: $("afGuideOverlay"),
  histogramCanvas: $("histogramCanvas"),
  exposureReadout: $("exposureReadout"),
  btnToggleMist: $("btnToggleMist"),
  btnToggleBw: $("btnToggleBw"),
  btnToggleGrid: $("btnToggleGrid"),
  btnToggleHist: $("btnToggleHist"),
  btnToggleAb: $("btnToggleAb"),
  abCompareOverlay: $("abCompareOverlay"),
  abSnapshotImg: $("abSnapshotImg"),
  abDivider: $("abDivider"),
  btnShareUrl: $("btnShareUrl"),
  btnUndo: $("btnUndo"),
  btnRedo: $("btnRedo"),
  btnPreviewPhoto: $("btnPreviewPhoto"),
  btnPreview3d: $("btnPreview3d"),
  selectPhotoModel: $("selectPhotoModel"),
  btnUploadPhotoModel: $("btnUploadPhotoModel"),
  btnResetPhotoModel: $("btnResetPhotoModel"),
  customPhotoModelInput: $("customPhotoModelInput"),

  // Setlist
  setlistCamSummary: $("setlistCamSummary"),
  setlistBgSwatch: $("setlistBgSwatch"),
  setlistBgSummary: $("setlistBgSummary"),
  setlistSubjSummary: $("setlistSubjSummary"),
  setlistLightsCount: $("setlistLightsCount"),
  btnSetlistQuickReset: $("btnSetlistQuickReset"),
  setlistLights: $("setlistLights"),

  // Equipment shelf
  equipmentCards: $("equipmentCards"),

  // Recipes view
  collectionTabs: $("collectionTabs"),
  recipeSearch: $("recipeSearch"),
  recipeFilters: $("recipeFilters"),
  recipesGrid: $("recipesGrid"),

  // My Archive view
  archiveSearch: $("archiveSearch"),
  archiveGrid: $("archiveGrid"),

  // Save modal
  saveArchiveModal: $("saveArchiveModal"),
  savePreviewImg: $("savePreviewImg"),
  saveTopviewImg: $("saveTopviewImg"),
  saveTitleInput: $("saveTitleInput"),
  saveTagCheckboxes: $("saveTagCheckboxes"),
  saveNotesInput: $("saveNotesInput"),
  saveCustomPhotoInput: $("saveCustomPhotoInput"),
  btnConfirmSaveArchive: $("btnConfirmSaveArchive"),

  // Detail modal
  detailModal: $("detailModal"),
  detailSituation: $("detailSituation"),
  detailTitle: $("detailTitle"),
  detailTags: $("detailTags"),
  detailResultImg: $("detailResultImg"),
  detailTopviewImg: $("detailTopviewImg"),
  detailExifStrip: $("detailExifStrip"),
  detailLightsTable: $("detailLightsTable"),
  detailNotes: $("detailNotes"),
  detailBudgetTip: $("detailBudgetTip"),
  detailAttachPhotoInput: $("detailAttachPhotoInput"),
  btnDetailDelete: $("btnDetailDelete"),
  btnDetailSheetPng: $("btnDetailSheetPng"),
  btnDetailOpenStudio: $("btnDetailOpenStudio"),

  toast: $("toast"),
};

// ================= STORAGE HELPERS (IndexedDB + localStorage fallback) =================
const IDB_NAME = "lighting_archive_idb_v1";
const IDB_STORE = "kv";

function openArchiveDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return resolve(null);
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    const db = await openArchiveDb();
    if (!db) return null;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(key, val) {
  try {
    const db = await openArchiveDb();
    if (!db) return false;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

function loadUserArchive() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveUserArchive() {
  // Primary: IndexedDB (hundreds of MB capacity for DSLR photos!)
  idbSet(STORAGE_KEY, userArchiveItems);
  // Secondary sync mirror to localStorage when within quota
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(userArchiveItems));
  } catch {
    // IndexedDB still persisted it safely!
  }
}

function loadPhotoOverrides() {
  try {
    const raw = localStorage.getItem(OVERRIDE_PHOTOS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function savePhotoOverrides() {
  idbSet(OVERRIDE_PHOTOS_KEY, photoOverrides);
  try {
    localStorage.setItem(OVERRIDE_PHOTOS_KEY, JSON.stringify(photoOverrides));
  } catch {
    // IndexedDB still persisted it safely!
  }
}

// Hydrate larger archive/photo records from IndexedDB on boot
(async function hydrateFromIdb() {
  const [idbItems, idbPhotos] = await Promise.all([
    idbGet(STORAGE_KEY),
    idbGet(OVERRIDE_PHOTOS_KEY),
  ]);
  let changed = false;
  if (Array.isArray(idbItems) && idbItems.length >= userArchiveItems.length) {
    userArchiveItems = idbItems;
    changed = true;
  }
  if (idbPhotos && typeof idbPhotos === "object" && Object.keys(idbPhotos).length >= Object.keys(photoOverrides).length) {
    photoOverrides = idbPhotos;
    changed = true;
  }
  if (changed) {
    els.myArchiveCountBadge.textContent = String(userArchiveItems.length);
    if (!els.archiveView.hidden) renderMyArchiveGrid();
  }
})();

// ================= UNDO / REDO HISTORY =================
const MAX_HISTORY = 40;
let undoStack = [];
let redoStack = [];
let _lastHistoryJson = "";
let _isRestoringHistory = false;
let _historyTimer = null;

function captureSnapshotJson() {
  return JSON.stringify({
    title: state.title,
    media: state.media,
    shotSize: state.shotSize,
    subject: state.subject,
    previewMode: state.previewMode,
    photoModel: state.photoModel,
    backdrop: state.backdrop,
    backdropStyle: state.backdropStyle,
    ambient: state.ambient,
    haze: state.haze,
    camera: state.camera,
    lights: state.lights,
    selectedLightId: state.selectedLightId,
    soloLightId: state.soloLightId,
  });
}

function updateHistoryButtons() {
  if (els.btnUndo) els.btnUndo.disabled = undoStack.length <= 1;
  if (els.btnRedo) els.btnRedo.disabled = redoStack.length === 0;
}

function commitHistoryNow() {
  if (_isRestoringHistory) return;
  const snap = captureSnapshotJson();
  if (snap === _lastHistoryJson) return;
  _lastHistoryJson = snap;
  undoStack.push(snap);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
  updateHistoryButtons();
}

function scheduleHistoryCommit() {
  if (_isRestoringHistory) return;
  clearTimeout(_historyTimer);
  _historyTimer = setTimeout(commitHistoryNow, 260);
}

function applyHistorySnapshot(snapJson) {
  const snap = JSON.parse(snapJson);
  _isRestoringHistory = true;
  Object.assign(state, snap);
  _lastHistoryJson = snapJson;
  syncAll();
  _isRestoringHistory = false;
  updateHistoryButtons();
}

function performUndo() {
  clearTimeout(_historyTimer);
  commitHistoryNow();
  if (undoStack.length <= 1) return;
  const current = undoStack.pop();
  redoStack.push(current);
  applyHistorySnapshot(undoStack[undoStack.length - 1]);
  showToast("실행 취소 (Ctrl+Z)");
}

function performRedo() {
  clearTimeout(_historyTimer);
  if (redoStack.length === 0) return;
  const next = redoStack.pop();
  undoStack.push(next);
  applyHistorySnapshot(next);
  showToast("다시 실행 (Ctrl+Y)");
}

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function compressImageFile(file, maxW = 720) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const scale = Math.min(1, maxW / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/jpeg", 0.84));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ================= ENGINE INITIALIZATION =================
const studio = new Studio3DEngine({
  stageCanvas: $("studio3dCanvas"),
  previewCanvas: $("cameraPreviewCanvas"),
  histogramCanvas: $("histogramCanvas"),
  onSelectLight: (id) => {
    state.selectedLightId = id;
    syncAll();
  },
  onMoveLight: (id, x, z, y) => {
    const light = state.lights.find((l) => l.id === id);
    if (!light) return;
    light.x = x;
    light.z = z;
    if (typeof y === "number") {
      light.y = y;
    }
    if (light.role !== "BG") {
      const targetY = state.subject === "product" ? 1.15 : 1.46;
      const aim = computeAimAngles(light.x, light.y, light.z, { x: 0, y: targetY, z: 0 });
      light.yaw = aim.yaw;
      light.pitch = aim.pitch;
    }
    studio.syncState(state);
    topview.render();
    renderInspector();
    renderCameraControls();
    renderSetlist();
  },
  onMoveLightEnd: () => {
    commitHistoryNow();
  },
  onReady: () => {
    els.studioLoadingBadge.style.display = "none";
  },
});

const topview = new TopviewController($("topviewCanvas"), {
  getState: () => state,
  onSelectLight: (id) => {
    state.selectedLightId = id;
    syncAll();
  },
  onMoveLight: (id, x, z, yaw, pitch) => {
    const light = state.lights.find((l) => l.id === id);
    if (!light) return;
    light.x = x;
    light.z = z;
    light.yaw = yaw;
    light.pitch = pitch;
    syncAll();
  },
  onMoveCamera: (x, z) => {
    state.camera.pos.x = x;
    state.camera.pos.z = z;
    syncAll();
  },
});

// ================= MODEL & STATE SYNC =================
function populateLightModelDropdown() {
  const videoGroup = document.createElement("optgroup");
  videoGroup.label = "VIDEO · 지속광 (Continuous LED)";
  const photoGroup = document.createElement("optgroup");
  photoGroup.label = "PHOTO · 스트로보 (Strobe / Flash)";
  const helperGroup = document.createElement("optgroup");
  helperGroup.label = "HELPER · 반사판 / 블랙 V-플랫";

  for (const m of Object.values(LIGHT_MODELS)) {
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent =
      m.media === "helper"
        ? `${m.model}`
        : `${m.brand} ${m.model} (${m.maxPower}${m.unit})`;
    if (m.media === "video") videoGroup.appendChild(opt);
    else if (m.media === "helper") helperGroup.appendChild(opt);
    else photoGroup.appendChild(opt);
  }

  els.selectLightModel.innerHTML = "";
  els.selectLightModel.append(videoGroup, photoGroup, helperGroup);
}

function getModelForLight(light) {
  if (light.modelId && LIGHT_MODELS[light.modelId]) {
    return LIGHT_MODELS[light.modelId];
  }
  return light.sourceType === "continuous"
    ? LIGHT_MODELS.aputure_200xs
    : LIGHT_MODELS.profoto_d2;
}

function getSelectedLight() {
  return state.lights.find((l) => l.id === state.selectedLightId) || null;
}

function syncAll() {
  studio.syncState(state);
  topview.render();
  renderInspector();
  renderStageToolbar();
  renderCameraControls();
  renderSetlist();
  els.recipeCountBadge.textContent = String(BUILTIN_PRESETS.length);
  els.myArchiveCountBadge.textContent = String(userArchiveItems.length);
  scheduleHistoryCommit();
}

function renderInspector() {
  const light = getSelectedLight();
  if (!light) {
    els.inspectorHeaderTitle.textContent = "선택된 조명 없음";
    els.inspectorRoleBadge.textContent = "-";
    els.inspectorEmpty.hidden = false;
    els.inspectorBody.hidden = true;
    return;
  }

  els.inspectorEmpty.hidden = true;
  els.inspectorBody.hidden = false;

  const model = getModelForLight(light);
  const shaperSpec = SHAPER_SPECS[light.shaper] || SHAPER_SPECS.octabox;
  const diffSpec = DIFFUSER_SPECS[light.diffuser] || DIFFUSER_SPECS.double_diffuser;

  els.inspectorHeaderTitle.textContent = `${model.brand} ${model.model}`;
  els.inspectorRoleBadge.textContent = light.role;
  els.inspectorShaperPreview.textContent = shaperSpec.icon;

  els.lightMediaTag.className = `media-mini-pill ${model.media}`;
  els.lightMediaTag.textContent = model.media === "video" ? "VIDEO LED" : "PHOTO STROBE";

  els.lightNameInput.value = light.name;
  els.lightRoleSelect.value = light.role;

  els.btnLightPower.classList.toggle("active", light.on);
  els.btnLightPower.textContent = light.on ? "ON" : "OFF";
  els.btnLightSolo.classList.toggle("active", state.soloLightId === light.id);

  els.rangePosX.value = light.x;
  els.valPosX.textContent = `${light.x.toFixed(2)} m`;
  els.rangePosZ.value = light.z;
  els.valPosZ.textContent = `${light.z.toFixed(2)} m`;
  els.rangePosY.value = light.y;
  els.valPosY.textContent = `${light.y.toFixed(2)} m`;
  els.rangePitch.value = light.pitch;
  els.valPitch.textContent = `${light.pitch}°`;
  els.rangeYaw.value = light.yaw;
  els.valYaw.textContent = `${light.yaw}°`;

  els.selectLightModel.value = model.id;
  els.selectShaper.value = light.shaper;
  els.selectDiffuser.value = light.diffuser;

  els.rangePower.max = String(Math.max(500, model.maxPower));
  els.rangePower.value = light.power;
  if (model.media === "video") {
    const pct = Math.min(100, Math.round((light.power / Math.max(100, model.maxPower)) * 100));
    els.valPower.textContent = `${pct}% (${light.power}W)`;
  } else {
    els.valPower.textContent = `${light.power} Ws`;
  }

  const isFixedDaylight = model.colorMode === "daylight";
  els.rangeKelvin.min = String(Math.min(2700, model.kelvinMin));
  els.rangeKelvin.max = String(Math.max(8000, model.kelvinMax));
  els.rangeKelvin.disabled = isFixedDaylight;
  els.kelvinLockHint.hidden = !isFixedDaylight;

  const displayKelvin = isFixedDaylight ? model.defaultKelvin : light.kelvin;
  els.rangeKelvin.value = displayKelvin;
  els.valKelvin.textContent = `${displayKelvin}K`;
  els.kelvinSwatch.style.background = kelvinToRGB(displayKelvin).hex;
  els.selectGel.value = light.gel || "none";

  const mismatchHtml =
    state.media !== model.media
      ? `<div class="spec-alert">현재 <strong>${state.media === "video" ? "VIDEO" : "PHOTO"}</strong> 모드인데 <strong>${model.media === "video" ? "영상 LED" : "사진 스트로보"}</strong>가 선택되어 있습니다. ${
          state.media === "video"
            ? "영상 촬영에는 지속광 LED(Aputure·Nanlite·ARRI)를 권장합니다."
            : "스틸 사진에는 순간 광량이 강한 스트로보(Profoto·Godox·Broncolor)가 유리합니다."
        }</div>`
      : "";

  const colorModeLabel =
    model.colorMode === "daylight"
      ? "5600K 고정"
      : model.colorMode === "bicolor"
      ? `Bi-Color ${model.kelvinMin}~${model.kelvinMax}K`
      : model.colorMode === "rgbww"
      ? "RGBWW 풀컬러"
      : `Strobe ${model.kelvinMin}~${model.kelvinMax}K`;

  const stopSign = diffSpec.stopsLoss > 0 ? "+" : "";

  els.equipSpecNotes.innerHTML = `
    ${mismatchHtml}
    <div class="spec-meta-row">
      <span class="spec-chip">${escapeHtml(model.mount)}</span>
      <span class="spec-chip">${model.maxPower}${model.unit}</span>
      <span class="spec-chip ${isFixedDaylight ? "warn" : ""}">${colorModeLabel}</span>
      <span class="spec-chip warn">디퓨저 ${stopSign}${diffSpec.stopsLoss} stop</span>
    </div>
    <div>
      <div class="spec-block-title">${escapeHtml(model.brand)} ${escapeHtml(model.model)} 특이사항</div>
      <div class="spec-block-text">${escapeHtml(model.quirks)}</div>
    </div>
    <div>
      <div class="spec-block-title">디퓨저 · 쉐이퍼 광학 특성</div>
      <div class="spec-block-text">${escapeHtml(diffSpec.quirk)} ${escapeHtml(shaperSpec.note)}</div>
    </div>
  `;
}

function renderStageToolbar() {
  els.projectNameInput.value = state.title;
  els.rangeAmbient.value = state.ambient;
  els.valAmbient.textContent = `${state.ambient}%`;
  els.selectSubject.value = state.subject;
  els.selectBackdrop.value = state.backdrop;
  els.selectBackdropStyle.value = state.backdropStyle || "matte";

  document.querySelectorAll(".media-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.media === state.media);
  });
  document.querySelectorAll(".shot-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.shot === (state.shotSize || "waist"));
  });
  els.btnToggleBw.classList.toggle("active", Boolean(state.camera.monochrome));
  els.btnToggleMist.classList.toggle("active", Boolean(state.camera.proMist));
  els.btnToggleHaze.classList.toggle("active", Boolean(state.haze));

  const isPhotoMode = (state.previewMode || "photo") === "photo";
  els.btnPreviewPhoto.classList.toggle("active", isPhotoMode);
  els.btnPreview3d.classList.toggle("active", !isPhotoMode);
  if (els.selectPhotoModel) {
    els.selectPhotoModel.value = state.photoModel || "casual_female";
    els.selectPhotoModel.disabled = !isPhotoMode;
  }
  const hasCustomPhoto = Boolean(studio.photoModels?.custom);
  els.btnResetPhotoModel.hidden = !hasCustomPhoto;
  els.btnUploadPhotoModel.textContent = hasCustomPhoto ? "변경" : "+ 내 사진";
}

function renderCameraControls() {
  const c = state.camera;
  els.camFps.value = String(state.media === "photo" ? 0 : c.fps || 30);
  els.camAspect.value = c.aspect;
  els.camFocal.value = String(c.focal);
  els.camShutter.value = String(c.shutter);
  els.camAperture.value = String(c.aperture);
  els.camIso.value = String(c.iso);
  els.camKelvin.value = String(c.kelvin);
  els.camNd.value = String(c.nd);
  els.camAngle.value = c.angle || "eye";

  const { evDelta } = studio.computeExposureGain(c);
  const sign = evDelta >= 0 ? "+" : "";
  const liveContrast = computeLiveContrastRatio(state);
  els.exposureReadout.textContent = `EV ${sign}${evDelta.toFixed(1)} · 대비 ${liveContrast.ratioStr} (${liveContrast.mood})${c.monochrome ? " · B&W" : ""}`;
}

function formatLightPowerLabel(light, model) {
  if (model.media === "video") {
    const pct = Math.min(100, Math.round((light.power / Math.max(10, model.maxPower)) * 100));
    return `${pct}%`;
  }
  return `${Math.round(light.power)}Ws`;
}

function renderSetlist() {
  const c = state.camera;
  const mediaLabel = state.media === "video" ? `${c.fps || 30}fps` : "PHOTO";
  const angleShort = CAMERA_ANGLES[c.angle || "eye"]?.short || "정면";
  els.setlistCamSummary.textContent = `${mediaLabel} · ${c.focal}mm · f/${c.aperture} · 1/${c.shutter}s · ISO ${c.iso} · ${angleShort}`;

  const bgSpec = BACKDROP_COLORS[state.backdrop];
  if (els.setlistBgSwatch) {
    els.setlistBgSwatch.style.background = bgSpec?.hex || "#23252a";
  }
  els.setlistBgSummary.textContent = `${bgSpec?.label || state.backdrop} · ${BACKDROP_STYLES[state.backdropStyle]?.short || "매트"} · 환경광 ${state.ambient}%`;

  const PHOTO_MODEL_NAMES = {
    casual_female: "실사 · 캐주얼 여성",
    suit_female: "실사 · 정장 여성",
    suit_male: "실사 · 정장 남성",
  };
  const isPhotoMode =
    (state.previewMode || "photo") === "photo" &&
    (state.subject === "portrait" || state.subject === "portrait_head");
  if (isPhotoMode) {
    els.setlistSubjSummary.textContent = studio.photoModels?.customName
      ? `실사 · ${studio.photoModels.customName}`
      : PHOTO_MODEL_NAMES[state.photoModel || "casual_female"] || "실사 · 캐주얼 여성";
  } else {
    els.setlistSubjSummary.textContent =
      state.subject === "custom_glb"
        ? studio.modelMeta?.name || "내 3D 모델 (.glb)"
        : SUBJECT_LABELS[state.subject] || state.subject;
  }

  const activeCount = state.lights.filter(
    (l) => l.on && (!state.soloLightId || state.soloLightId === l.id)
  ).length;
  const liveRatio = computeLiveContrastRatio(state);
  els.setlistLightsCount.textContent = `조명 ${state.lights.length}등 (점등 ${activeCount}) · 대비 ${liveRatio.ratioStr}`;

  const hasOffLights = state.lights.some((l) => !l.on);
  if (state.soloLightId) {
    els.btnSetlistQuickReset.textContent = "솔로 해제";
    els.btnSetlistQuickReset.hidden = false;
  } else if (hasOffLights) {
    els.btnSetlistQuickReset.textContent = "모두 켜기";
    els.btnSetlistQuickReset.hidden = false;
  } else {
    els.btnSetlistQuickReset.hidden = true;
  }

  els.setlistLights.innerHTML = "";
  for (const light of state.lights) {
    const m = getModelForLight(light);
    const shaperShort = SHAPER_SPECS[light.shaper]?.short || light.shaper;
    const dist = Math.hypot(light.x, light.z).toFixed(1);
    const deg = Math.round(Math.abs((Math.atan2(light.x, light.z) * 180) / Math.PI));
    const isMutedBySolo = Boolean(state.soloLightId && state.soloLightId !== light.id);

    const item = document.createElement("div");
    item.className = "setlist-item";
    if (light.id === state.selectedLightId) item.classList.add("selected");
    if (!light.on) item.classList.add("off");
    if (isMutedBySolo) item.classList.add("muted-by-solo");

    const topRow = document.createElement("div");
    topRow.className = "setlist-item-top";

    const swatch = document.createElement("span");
    swatch.className = "setlist-swatch";
    swatch.style.background = getEffectiveLightColor(light);
    swatch.title = light.gel && light.gel !== "none" ? `젤: ${light.gel}` : `${light.kelvin}K`;

    const roleSpan = document.createElement("span");
    roleSpan.className = "setlist-role-pill";
    roleSpan.textContent = light.role;

    const nameSpan = document.createElement("span");
    nameSpan.className = "setlist-name";
    nameSpan.textContent = light.name;

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "setlist-del-btn";
    delBtn.title = "조명 삭제";
    delBtn.textContent = "×";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.lights = state.lights.filter((l) => l.id !== light.id);
      if (state.soloLightId === light.id) state.soloLightId = null;
      if (state.selectedLightId === light.id) {
        state.selectedLightId = state.lights[0]?.id || null;
      }
      syncAll();
      showToast("조명을 삭제했어요.");
    });

    topRow.append(swatch, roleSpan, nameSpan, delBtn);

    const metaRow = document.createElement("div");
    metaRow.className = "setlist-item-meta";
    const gelText = light.gel && light.gel !== "none" ? ` · ${light.gel}` : "";
    metaRow.textContent = `${shaperShort} · ${light.kelvin}K${gelText} · ${dist}m · ${deg}° · H ${light.y.toFixed(1)}m`;

    const ctrlRow = document.createElement("div");
    ctrlRow.className = "setlist-item-controls";

    const btnOn = document.createElement("button");
    btnOn.type = "button";
    btnOn.className = `setlist-mini-btn ${light.on ? "active" : ""}`;
    btnOn.textContent = light.on ? "ON" : "OFF";
    btnOn.addEventListener("click", (e) => {
      e.stopPropagation();
      light.on = !light.on;
      syncAll();
    });

    const btnSolo = document.createElement("button");
    btnSolo.type = "button";
    btnSolo.className = `setlist-mini-btn ${state.soloLightId === light.id ? "active" : ""}`;
    btnSolo.textContent = "S";
    btnSolo.title = "이 조명만 단독 켜기 (Solo)";
    btnSolo.addEventListener("click", (e) => {
      e.stopPropagation();
      state.soloLightId = state.soloLightId === light.id ? null : light.id;
      syncAll();
    });

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = m.media === "video" ? "5" : "10";
    slider.max = String(m.maxPower);
    slider.step = m.maxPower <= 100 ? "1" : "5";
    slider.value = String(Math.min(m.maxPower, light.power));
    slider.addEventListener("click", (e) => e.stopPropagation());

    const val = document.createElement("span");
    val.className = "num-val";
    val.style.minWidth = "44px";
    val.textContent = formatLightPowerLabel(light, m);

    // Update smoothly WITHOUT destroying/rebuilding SETLIST DOM mid-drag!
    slider.addEventListener("input", (e) => {
      light.power = Number(e.target.value);
      val.textContent = formatLightPowerLabel(light, m);
      studio.syncState(state);
      topview.render();
      if (state.selectedLightId === light.id) {
        renderInspector();
      }
    });

    ctrlRow.append(btnOn, btnSolo, slider, val);
    item.append(topRow, metaRow, ctrlRow);

    item.addEventListener("click", () => {
      state.selectedLightId = light.id;
      syncAll();
    });

    els.setlistLights.appendChild(item);
  }
}

function renderEquipmentShelf() {
  els.equipmentCards.innerHTML = "";
  const items = EQUIPMENT_CATALOG.filter((eq) => {
    if (activeShelfFilter === "all") return true;
    if (activeShelfFilter === "video" || activeShelfFilter === "photo" || activeShelfFilter === "helper") {
      return eq.media === activeShelfFilter;
    }
    return eq.brand === activeShelfFilter;
  });

  for (const eq of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "equip-card";
    const cleanSub = eq.sub.replace("🎬 영상", "VIDEO").replace("📷 사진", "PHOTO");
    btn.innerHTML = `
      <div class="equip-icon">${SHAPER_SPECS[eq.shaper]?.icon || "⬢"}</div>
      <div class="equip-meta">
        <div class="equip-title">${escapeHtml(eq.title)}</div>
        <div class="equip-sub">${escapeHtml(cleanSub)}</div>
      </div>
    `;
    btn.addEventListener("click", () => addLightFromTemplate(eq));
    els.equipmentCards.appendChild(btn);
  }
}

function addLightFromTemplate(eq) {
  const count = state.lights.length;
  const angles = [0.7, -0.7, 2.3, -2.3, 1.4, -1.4];
  const ang = angles[count % angles.length];
  const radius = 1.95;
  const x = Math.round(Math.sin(ang) * radius * 20) / 20;
  const z = Math.round(Math.cos(ang) * radius * 20) / 20;
  const y = 2.05;
  const targetY = state.subject === "product" ? 1.15 : 1.46;
  const aim = computeAimAngles(x, y, z, { x: 0, y: targetY, z: 0 });

  const newLight = {
    id: `light_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    modelId: eq.modelId,
    name: `${eq.title}`,
    role: eq.role,
    sourceType: eq.sourceType,
    shaper: eq.shaper,
    diffuser: eq.diffuser,
    x,
    y,
    z,
    yaw: aim.yaw,
    pitch: aim.pitch,
    power: eq.power,
    kelvin: eq.kelvin,
    gel: eq.gel,
    on: true,
  };

  state.lights.push(newLight);
  state.selectedLightId = newLight.id;
  syncAll();
  showToast(`"${eq.title}" 조명이 스튜디오에 추가되었어요!`);
}

// ================= RECIPE BOOK & MY ARCHIVE RENDERING =================
function getItemResultPhoto(item) {
  if (photoOverrides[item.id]) return photoOverrides[item.id];
  if (item.customPhoto) return item.customPhoto;
  if (item.previewImg) return item.previewImg;
  const modelKey = studio.photoModels?.customName || state.photoModel || "casual_female";
  const cacheKey = `${item.id}_${state.previewMode || "photo"}_${modelKey}`;
  if (renderedThumbCache.has(cacheKey)) return renderedThumbCache.get(cacheKey);
  const url = studio.renderSnapshotForState({
    ...item,
    previewMode: state.previewMode || "photo",
    photoModel: state.photoModel || "casual_female",
  });
  renderedThumbCache.set(cacheKey, url);
  return url;
}

function getItemTopviewImg(item) {
  return renderTopviewDataUrl(item, 360, 250);
}

function getShortSummary(notes = "") {
  const clean = (notes || "").replace(/\s+/g, " ").trim();
  if (!clean) return "커스텀 조명 세팅";
  // Pick first clean sentence or clause without awkward exclamation noise
  const first = clean.split(/(?<=[.!?])\s+/)[0] || clean;
  return first.length > 68 ? `${first.slice(0, 66).trim()}…` : first;
}

function buildCardElement(item) {
  const card = document.createElement("article");
  card.className = "archive-card";

  const resultSrc = getItemResultPhoto(item);
  const topviewSrc = getItemTopviewImg(item);
  const c = item.camera;
  const mediaKind = item.media || ((item.tags || []).includes("영상용") ? "video" : "photo");
  const mediaLabel = mediaKind === "video" ? "VIDEO" : "PHOTO";
  const shotLabel = item.shotSize ? SHOT_SIZES[item.shotSize]?.short || item.shotSize : "";
  const angleLabel = c.angle && c.angle !== "eye" ? CAMERA_ANGLES[c.angle]?.short || "" : "";
  const bgLabel = item.backdrop ? BACKDROP_COLORS[item.backdrop]?.label || item.backdrop : "";
  const specParts = [
    shotLabel,
    angleLabel,
    bgLabel,
    `${c.focal}mm f/${c.aperture}`,
    c.monochrome ? "B&W" : "",
  ].filter(Boolean);

  card.innerHTML = `
    <div class="archive-card-media">
      <img src="${resultSrc}" alt="${escapeHtml(item.title)} 결과물" loading="lazy" />
      <img src="${topviewSrc}" alt="${escapeHtml(item.title)} 탑뷰 배치도" loading="lazy" />
      <span class="card-media-badge ${mediaKind}">${mediaLabel} · ${item.lights.length}L</span>
    </div>
    <div class="archive-card-body">
      <div class="archive-card-title-row">
        <div class="archive-card-title">${escapeHtml(item.title)}</div>
        ${item.contrastRatio ? `<span class="card-ratio-text">${escapeHtml(item.contrastRatio)}</span>` : ""}
      </div>
      <div class="archive-card-specs">${escapeHtml(specParts.join(" · "))}</div>
      <p class="archive-card-notes">${escapeHtml(getShortSummary(item.notes))}</p>
    </div>
  `;

  card.addEventListener("click", () => openDetailModal(item));
  return card;
}

function renderRecipesGrid() {
  const q = els.recipeSearch.value.trim().toLowerCase();
  const items = BUILTIN_PRESETS.filter((item) => {
    if (activeCollection !== "all" && item.collection !== activeCollection) return false;
    if (activeRecipeTag !== "all" && !(item.tags || []).includes(activeRecipeTag)) return false;
    if (!q) return true;
    const hay = [
      item.title,
      item.situation || "",
      item.reference || "",
      item.notes || "",
      item.budgetTip || "",
      ...(item.tags || []),
      ...(item.lights || []).map((l) => `${l.name} ${l.shaper}`),
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  els.recipesGrid.innerHTML = "";
  if (items.length === 0) {
    els.recipesGrid.innerHTML = `<div class="empty-archive-box"><p>검색 조건에 맞는 레시피가 없어요.</p></div>`;
    return;
  }

  for (const item of items) {
    els.recipesGrid.appendChild(buildCardElement(item));
  }
}

function renderMyArchiveGrid() {
  const q = els.archiveSearch.value.trim().toLowerCase();
  const items = userArchiveItems.filter((item) => {
    if (!q) return true;
    const hay = [item.title, item.notes || "", ...(item.tags || [])].join(" ").toLowerCase();
    return hay.includes(q);
  });

  els.archiveGrid.innerHTML = "";
  if (items.length === 0) {
    els.archiveGrid.innerHTML = `
      <div class="empty-archive-box">
        <p style="font-size:15px;color:var(--text-main);font-weight:700;">아직 저장된 나만의 조명 세팅이 없어요</p>
        <p style="max-width:440px;">STUDIO에서 조명을 배치하거나 레시피 도감의 세팅을 나만의 스타일로 수정한 뒤, 상단 <strong>+ 저장</strong> 버튼을 눌러 보관해 보세요!</p>
        <button id="btnEmptyGoRecipes" class="btn btn-accent" type="button">레시피 도감 둘러보기 →</button>
      </div>
    `;
    const btn = $("btnEmptyGoRecipes");
    if (btn) btn.addEventListener("click", () => switchMode("recipes"));
    return;
  }

  for (const item of items) {
    els.archiveGrid.appendChild(buildCardElement(item));
  }
}

// ================= DETAIL MODAL =================
function openDetailModal(item) {
  activeDetailItem = item;
  const c = item.camera;
  const mediaKind = item.media || ((item.tags || []).includes("영상용") ? "video" : "photo");
  els.detailSituation.textContent = item.situation || "CUSTOM STUDIO SETUP";
  els.detailTitle.textContent = item.title;
  els.detailTags.innerHTML = [
    mediaKind === "video"
      ? `<span class="media-mini-pill video">VIDEO</span>`
      : `<span class="media-mini-pill photo">PHOTO</span>`,
    item.contrastRatio ? `<span class="tag-pill ratio-pill">대비 ${escapeHtml(item.contrastRatio)}</span>` : "",
    item.shotSize ? `<span class="tag-pill">${SHOT_SIZES[item.shotSize]?.short || item.shotSize}</span>` : "",
    `<span class="tag-pill">${item.lights.length}등 세팅</span>`,
    c.monochrome ? `<span class="tag-pill">B&amp;W</span>` : "",
    c.proMist ? `<span class="tag-pill">Pro-Mist</span>` : "",
  ]
    .filter(Boolean)
    .join("");

  els.detailResultImg.src = getItemResultPhoto(item);
  els.detailTopviewImg.src = getItemTopviewImg(item);

  const bgColorName = BACKDROP_COLORS[item.backdrop]?.label || item.backdrop || "기본";
  const bgStyleName = BACKDROP_STYLES[item.backdropStyle || "matte"]?.short || "매트";
  els.detailExifStrip.innerHTML = `
    <div class="exif-cell">
      <span class="exif-k">렌즈 · 앵글</span>
      <span class="exif-v">${c.focal}mm · ${CAMERA_ANGLES[c.angle || "eye"]?.short || "정면"}</span>
    </div>
    <div class="exif-cell">
      <span class="exif-k">노출 세팅</span>
      <span class="exif-v">f/${c.aperture} · 1/${c.shutter}s · ISO ${c.iso}</span>
    </div>
    <div class="exif-cell">
      <span class="exif-k">색온도 · 비율</span>
      <span class="exif-v">${c.kelvin}K · ${c.aspect}${c.nd ? ` · ND${c.nd}` : ""}</span>
    </div>
    <div class="exif-cell">
      <span class="exif-k">배경</span>
      <span class="exif-v">${escapeHtml(bgColorName)} (${escapeHtml(bgStyleName)})</span>
    </div>
  `;

  els.detailLightsTable.innerHTML = item.lights
    .map((l) => {
      const m = getModelForLight(l);
      const shaper = SHAPER_SPECS[l.shaper]?.short || l.shaper;
      const diff = DIFFUSER_SPECS[l.diffuser]?.short || l.diffuser;
      const dist = Math.hypot(l.x, l.z).toFixed(1);
      const deg = Math.round(Math.abs((Math.atan2(l.x, l.z) * 180) / Math.PI));
      return `
        <div class="detail-light-row">
          <div class="detail-light-head">
            <span class="detail-role-tag">${escapeHtml(l.role)}</span>
            <span class="detail-light-name">${escapeHtml(m.brand)} ${escapeHtml(m.model)}</span>
            <span class="detail-light-power">${l.power}${m.unit} · ${l.kelvin}K</span>
          </div>
          <div class="detail-light-meta">${shaper} · ${diff} · 거리 ${dist}m · ${deg}° · 높이 ${l.y}m</div>
        </div>
      `;
    })
    .join("");

  // Format notes cleanly into readable bullet points + optional reference line
  const rawSentences = (item.notes || "작성된 촬영 메모가 없습니다.")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const bulletsHtml = rawSentences
    .map((s) => `<li>${escapeHtml(s)}</li>`)
    .join("");
  const refHtml = item.reference
    ? `<div class="detail-ref-line"><span class="detail-ref-k">참고</span> ${escapeHtml(item.reference)}</div>`
    : "";
  els.detailNotes.innerHTML = `<ul class="detail-notes-list">${bulletsHtml}</ul>${refHtml}`;

  if (item.budgetTip) {
    els.detailBudgetTip.textContent = item.budgetTip;
    els.detailBudgetTip.hidden = false;
  } else {
    els.detailBudgetTip.hidden = true;
  }

  els.btnDetailDelete.style.display = item.builtin ? "none" : "inline-flex";
  els.detailModal.hidden = false;
}

function loadItemIntoStudio(item) {
  const cloned = deepClone(item);
  state.title = cloned.title;
  state.media = cloned.media || ((cloned.tags || []).includes("영상용") ? "video" : "photo");
  state.shotSize = cloned.shotSize || "waist";
  state.subject = cloned.subject || "portrait";
  state.backdrop = cloned.backdrop || "charcoal";
  state.backdropStyle = cloned.backdropStyle || "matte";
  state.ambient = cloned.ambient ?? 15;
  state.camera = {
    angle: "eye",
    roll: 0,
    monochrome: false,
    proMist: false,
    ...cloned.camera,
  };
  state.lights = cloned.lights;
  state.selectedLightId = cloned.lights[0]?.id || null;
  state.soloLightId = null;

  activeShelfFilter = state.media;
  document.querySelectorAll(".shelf-tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.shelf === activeShelfFilter);
  });
  renderEquipmentShelf();

  switchMode("studio");
  syncAll();
  showToast(`"${item.title}" 레시피를 3D 스튜디오로 불러왔어요!`);
}

// ================= SAVE MODAL =================
function openSaveModal() {
  pendingCustomPhotoDataUrl = null;
  els.saveCustomPhotoInput.value = "";
  els.saveTitleInput.value = state.title || "나의 조명 세팅";
  els.saveNotesInput.value = "";
  els.savePreviewImg.src = studio.capturePreviewDataUrl();
  els.saveTopviewImg.src = renderTopviewDataUrl(state, 360, 250);
  els.saveArchiveModal.hidden = false;
}

function confirmSaveArchive() {
  const title = els.saveTitleInput.value.trim() || "이름 없는 조명 세팅";
  const tags = Array.from(
    els.saveTagCheckboxes.querySelectorAll("input:checked")
  ).map((el) => el.value);
  const notes = els.saveNotesInput.value.trim();

  const mediaTag = state.media === "video" ? "영상용" : "사진용";
  const shotTag = state.shotSize === "full" ? ["풀샷/전신"] : [];
  const mergedTags = Array.from(new Set([mediaTag, ...shotTag, ...(tags.length ? tags : ["인물"])]));

  const newItem = {
    id: `user_${Date.now()}`,
    builtin: false,
    media: state.media,
    shotSize: state.shotSize,
    backdropStyle: state.backdropStyle,
    title,
    tags: mergedTags,
    notes,
    subject: state.subject,
    backdrop: state.backdrop,
    ambient: state.ambient,
    camera: deepClone(state.camera),
    lights: deepClone(state.lights),
    previewImg: pendingCustomPhotoDataUrl || studio.capturePreviewDataUrl(),
    createdAt: new Date().toISOString(),
  };

  userArchiveItems.unshift(newItem);
  saveUserArchive();
  state.title = title;
  syncAll();
  els.saveArchiveModal.hidden = true;
  if (!els.archiveView.hidden) renderMyArchiveGrid();
  showToast(`"${title}" 세팅이 내 아카이브에 저장되었어요!`);
}

// ================= MODE SWITCHING =================
function switchMode(mode) {
  document.querySelectorAll(".mode-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
  els.studioView.hidden = mode !== "studio";
  els.recipesView.hidden = mode !== "recipes";
  els.archiveView.hidden = mode !== "archive";

  if (mode === "studio") {
    requestAnimationFrame(() => {
      studio.resize();
      topview.render();
    });
  } else if (mode === "recipes") {
    renderRecipesGrid();
  } else {
    renderMyArchiveGrid();
  }
}

// ================= EVENT BINDINGS =================
function bindEvents() {
  document.querySelectorAll(".mode-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchMode(btn.dataset.mode));
  });

  // Photo / Video media mode switcher
  document.querySelectorAll(".media-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextMedia = btn.dataset.media;
      if (state.media === nextMedia) return;
      state.media = nextMedia;
      if (nextMedia === "video") {
        state.camera.fps = state.camera.fps || 30;
        state.camera.shutter = state.camera.fps === 60 ? 125 : state.camera.fps === 24 ? 50 : 60;
        state.camera.aperture = 2.8;
        state.camera.nd = 8;
        if (state.camera.aspect === "4:3" || state.camera.aspect === "3:2") {
          state.camera.aspect = "16:9";
        }
        activeShelfFilter = "video";
        showToast("VIDEO 모드 전환 (지속광 LED · 30fps · f/2.8 · ND 8)");
      } else {
        state.camera.fps = 0;
        state.camera.shutter = 125;
        state.camera.aperture = 8;
        state.camera.nd = 0;
        if (state.camera.aspect === "16:9" || state.camera.aspect === "2.39:1") {
          state.camera.aspect = "4:3";
        }
        activeShelfFilter = "photo";
        showToast("PHOTO 모드 전환 (스트로보 Ws · f/8.0 · 1/125s)");
      }
      document.querySelectorAll(".shelf-tab").forEach((t) => {
        t.classList.toggle("active", t.dataset.shelf === activeShelfFilter);
      });
      renderEquipmentShelf();
      syncAll();
    });
  });

  els.projectNameInput.addEventListener("input", (e) => {
    state.title = e.target.value;
  });

  // 1-Click Shareable URL Link
  els.btnShareUrl.addEventListener("click", async () => {
    try {
      const payload = {
        t: state.title,
        m: state.media,
        ss: state.shotSize,
        sb: state.subject,
        pm: state.previewMode,
        ph: state.photoModel,
        bg: state.backdrop,
        bs: state.backdropStyle,
        am: state.ambient,
        hz: state.haze ? 1 : 0,
        c: state.camera,
        l: state.lights,
      };
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      let bin = "";
      for (const b of bytes) bin += String.fromCharCode(b);
      const encoded = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const shareUrl = `${window.location.origin}${window.location.pathname}#s=${encoded}`;
      window.history.replaceState(null, "", `#s=${encoded}`);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        showToast("공유 링크가 클립보드에 복사되었어요! 팀원에게 바로 보내세요.");
      } else {
        showToast("주소창에 공유 링크가 생성되었어요! 주소를 복사해 공유하세요.");
      }
    } catch (err) {
      console.error(err);
      showToast("공유 링크 생성에 실패했어요.");
    }
  });

  // Preview A/B Split Compare Slider
  let abSplitPct = 50;
  const setAbSplit = (pct) => {
    abSplitPct = Math.max(4, Math.min(96, pct));
    els.abDivider.style.left = `${abSplitPct}%`;
    els.abSnapshotImg.style.clipPath = `inset(0 ${100 - abSplitPct}% 0 0)`;
  };
  els.btnToggleAb.addEventListener("click", () => {
    const active = els.btnToggleAb.classList.toggle("active");
    if (active) {
      els.abSnapshotImg.src = studio.capturePreviewDataUrl();
      setAbSplit(50);
      els.abCompareOverlay.hidden = false;
      showToast("A/B 비교 시작 — 조명을 바꾼 뒤 가운데 선을 좌우로 드래그해 비교하세요!");
    } else {
      els.abCompareOverlay.hidden = true;
    }
  });
  let abDragging = false;
  const updateAbFromPointer = (e) => {
    const rect = els.abCompareOverlay.getBoundingClientRect();
    const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setAbSplit(pct);
  };
  els.abCompareOverlay.addEventListener("pointerdown", (e) => {
    abDragging = true;
    els.abCompareOverlay.setPointerCapture?.(e.pointerId);
    updateAbFromPointer(e);
  });
  els.abCompareOverlay.addEventListener("pointermove", (e) => {
    if (abDragging) updateAbFromPointer(e);
  });
  els.abCompareOverlay.addEventListener("pointerup", () => (abDragging = false));
  els.abCompareOverlay.addEventListener("pointercancel", () => (abDragging = false));

  // Mobile / Tablet On-Set Panel Switcher
  document.querySelectorAll(".mob-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mob-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const ws = document.querySelector(".studio-workspace");
      if (ws) ws.dataset.mobpanel = btn.dataset.mobpanel;
      requestAnimationFrame(() => {
        studio.resize();
        topview.render();
      });
    });
  });

  // Lighting Plot PNG Sheet Download (Topbar & Detail Modal)
  $("btnDownloadSheet").addEventListener("click", async () => {
    const previewUrl = studio.capturePreviewDataUrl();
    const modelLabel =
      state.subject === "custom_glb"
        ? studio.modelMeta?.name || "Custom 3D Model"
        : SUBJECT_LABELS[state.subject] || state.subject;
    await downloadLightingSheetPng(state, previewUrl, modelLabel);
    showToast("현장용 조명 배치도 시트(PNG)가 다운로드되었어요!");
  });

  els.btnDetailSheetPng.addEventListener("click", async () => {
    if (!activeDetailItem) return;
    const previewUrl = getItemResultPhoto(activeDetailItem);
    const modelLabel = SUBJECT_LABELS[activeDetailItem.subject] || "3D Studio Model";
    await downloadLightingSheetPng(activeDetailItem, previewUrl, modelLabel);
    showToast(`"${activeDetailItem.title}" 조명 시트(PNG)가 저장되었어요!`);
  });

  // Save / Export / Import
  $("btnSaveArchive").addEventListener("click", openSaveModal);
  $("btnArchiveSaveInline").addEventListener("click", openSaveModal);
  els.btnConfirmSaveArchive.addEventListener("click", confirmSaveArchive);

  els.saveCustomPhotoInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    pendingCustomPhotoDataUrl = await compressImageFile(file);
    els.savePreviewImg.src = pendingCustomPhotoDataUrl;
    showToast("실제 촬영 사진이 첨부되었어요!");
  });

  $("btnExportJson").addEventListener("click", () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      currentStudio: state,
      userArchive: userArchiveItems,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `lighting-archive-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("내 조명 아카이브 JSON 파일로 백업했어요!");
  });

  $("btnImportJson").addEventListener("click", () => $("importJsonFile").click());
  $("importJsonFile").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (Array.isArray(data.userArchive)) {
          userArchiveItems = [...data.userArchive, ...userArchiveItems];
          saveUserArchive();
        }
        if (data.currentStudio?.lights) {
          loadItemIntoStudio(data.currentStudio);
        } else {
          syncAll();
          renderMyArchiveGrid();
        }
        showToast("JSON 조명 세팅을 성공적으로 불러왔어요!");
      } catch {
        showToast("올바른 JSON 파일이 아닙니다.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  // Modals close
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $(btn.dataset.closeModal).hidden = true;
    });
  });
  [els.saveArchiveModal, els.detailModal].forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });

  // Custom 3D GLB model upload
  $("btnUploadGlb").addEventListener("click", () => els.customGlbInput.click());
  $("btnSetlistUploadGlb").addEventListener("click", () => els.customGlbInput.click());
  els.customGlbInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      showToast("3D 모델(.glb) 불러오는 중...");
      const buffer = await file.arrayBuffer();
      const name = file.name.replace(/\.[^.]+$/, "");
      await studio.loadCustomGlbFromArrayBuffer(buffer, name);
      if (!els.selectSubject.querySelector('option[value="custom_glb"]')) {
        const opt = document.createElement("option");
        opt.value = "custom_glb";
        opt.textContent = `내 3D 모델 (${name})`;
        els.selectSubject.appendChild(opt);
      } else {
        els.selectSubject.querySelector('option[value="custom_glb"]').textContent = `내 3D 모델 (${name})`;
      }
      state.subject = "custom_glb";
      renderedThumbCache.clear();
      syncAll();
      showToast(`"${name}" 3D 모델이 스튜디오에 배치되었어요!`);
    } catch {
      showToast("3D 모델(.glb) 파싱에 실패했습니다.");
    }
    e.target.value = "";
  });

  // Detail modal buttons
  els.btnDetailOpenStudio.addEventListener("click", () => {
    if (!activeDetailItem) return;
    els.detailModal.hidden = true;
    loadItemIntoStudio(activeDetailItem);
  });

  els.btnDetailDelete.addEventListener("click", () => {
    if (!activeDetailItem || activeDetailItem.builtin) return;
    userArchiveItems = userArchiveItems.filter((i) => i.id !== activeDetailItem.id);
    saveUserArchive();
    els.detailModal.hidden = true;
    renderMyArchiveGrid();
    syncAll();
    showToast("내 아카이브 항목을 삭제했어요.");
  });

  els.detailAttachPhotoInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeDetailItem) return;
    const dataUrl = await compressImageFile(file);
    if (activeDetailItem.builtin) {
      photoOverrides[activeDetailItem.id] = dataUrl;
      savePhotoOverrides();
    } else {
      activeDetailItem.previewImg = dataUrl;
      saveUserArchive();
    }
    els.detailResultImg.src = dataUrl;
    if (!els.recipesView.hidden) renderRecipesGrid();
    if (!els.archiveView.hidden) renderMyArchiveGrid();
    showToast("실제 촬영 사진으로 교체되었어요!");
    e.target.value = "";
  });

  // Inspector bindings
  const updateSelected = (fn) => {
    const light = getSelectedLight();
    if (!light) return;
    fn(light);
    syncAll();
  };

  els.lightNameInput.addEventListener("input", (e) =>
    updateSelected((l) => (l.name = e.target.value))
  );
  els.lightRoleSelect.addEventListener("change", (e) =>
    updateSelected((l) => (l.role = e.target.value))
  );
  els.btnLightPower.addEventListener("click", () =>
    updateSelected((l) => (l.on = !l.on))
  );
  els.btnLightSolo.addEventListener("click", () => {
    const light = getSelectedLight();
    if (!light) return;
    state.soloLightId = state.soloLightId === light.id ? null : light.id;
    syncAll();
  });
  els.btnLightDup.addEventListener("click", () => {
    const light = getSelectedLight();
    if (!light) return;
    const copy = deepClone(light);
    copy.id = `light_${Date.now()}`;
    copy.name = `${light.name} (복사)`;
    copy.x = Math.min(3.8, Number((light.x + 0.55).toFixed(2)));
    state.lights.push(copy);
    state.selectedLightId = copy.id;
    syncAll();
    showToast("조명을 복제했어요.");
  });
  els.btnLightDelete.addEventListener("click", () => {
    const light = getSelectedLight();
    if (!light) return;
    state.lights = state.lights.filter((l) => l.id !== light.id);
    if (state.soloLightId === light.id) state.soloLightId = null;
    state.selectedLightId = state.lights[0]?.id || null;
    syncAll();
    showToast("조명을 삭제했어요.");
  });
  els.btnAimSubject.addEventListener("click", () =>
    updateSelected((l) => {
      const targetY = state.subject === "product" ? 1.15 : 1.46;
      const aim = computeAimAngles(l.x, l.y, l.z, { x: 0, y: targetY, z: 0 });
      l.yaw = aim.yaw;
      l.pitch = aim.pitch;
    })
  );

  els.rangePosX.addEventListener("input", (e) =>
    updateSelected((l) => (l.x = Number(e.target.value)))
  );
  els.rangePosZ.addEventListener("input", (e) =>
    updateSelected((l) => (l.z = Number(e.target.value)))
  );
  els.rangePosY.addEventListener("input", (e) =>
    updateSelected((l) => (l.y = Number(e.target.value)))
  );
  els.rangePitch.addEventListener("input", (e) =>
    updateSelected((l) => (l.pitch = Number(e.target.value)))
  );
  els.rangeYaw.addEventListener("input", (e) =>
    updateSelected((l) => (l.yaw = Number(e.target.value)))
  );

  els.selectLightModel.addEventListener("change", (e) =>
    updateSelected((l) => {
      const m = LIGHT_MODELS[e.target.value];
      if (!m) return;
      l.modelId = m.id;
      l.sourceType = m.sourceType;
      l.name = `${m.brand} ${m.model} (${l.role})`;
      l.power = Math.min(m.maxPower, l.power);
      if (m.colorMode === "daylight") {
        l.kelvin = m.defaultKelvin;
      } else {
        l.kelvin = Math.max(m.kelvinMin, Math.min(m.kelvinMax, l.kelvin));
      }
      showToast(`${m.brand} ${m.model} 적용됨`);
    })
  );
  els.selectShaper.addEventListener("change", (e) =>
    updateSelected((l) => (l.shaper = e.target.value))
  );
  els.selectDiffuser.addEventListener("change", (e) =>
    updateSelected((l) => (l.diffuser = e.target.value))
  );
  els.rangePower.addEventListener("input", (e) =>
    updateSelected((l) => (l.power = Number(e.target.value)))
  );
  els.rangeKelvin.addEventListener("input", (e) =>
    updateSelected((l) => (l.kelvin = Number(e.target.value)))
  );
  els.selectGel.addEventListener("change", (e) =>
    updateSelected((l) => (l.gel = e.target.value))
  );

  // Stage toolbar
  document.querySelectorAll("[data-camview]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-camview]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      studio.setOrbitView(btn.dataset.camview);
    });
  });

  els.rangeAmbient.addEventListener("input", (e) => {
    state.ambient = Number(e.target.value);
    syncAll();
  });
  els.btnToggleHaze.addEventListener("click", () => {
    state.haze = !state.haze;
    syncAll();
    showToast(state.haze ? "스튜디오 헤이즈(빛줄기) 켜짐" : "스튜디오 헤이즈 꺼짐");
  });
  els.selectSubject.addEventListener("change", (e) => {
    state.subject = e.target.value;
    syncAll();
  });
  els.selectBackdrop.addEventListener("change", (e) => {
    state.backdrop = e.target.value;
    syncAll();
  });
  els.selectBackdropStyle.addEventListener("change", (e) => {
    state.backdropStyle = e.target.value;
    syncAll();
  });

  // Shot size buttons
  document.querySelectorAll(".shot-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.shotSize = btn.dataset.shot;
      syncAll();
    });
  });

  // Camera EXIF
  els.camFps.addEventListener("change", (e) => {
    const fps = Number(e.target.value);
    state.camera.fps = fps;
    if (fps === 0) {
      state.media = "photo";
      state.camera.shutter = 125;
    } else {
      state.media = "video";
      state.camera.shutter = fps === 24 ? 50 : fps === 30 ? 60 : 125;
      showToast(`${fps}fps 적용 — 180° 셔터 1/${state.camera.shutter}s 자동 맞춤`);
    }
    syncAll();
  });
  els.camAspect.addEventListener("change", (e) => {
    state.camera.aspect = e.target.value;
    syncAll();
  });
  els.camFocal.addEventListener("change", (e) => {
    state.camera.focal = Number(e.target.value);
    syncAll();
  });
  els.camShutter.addEventListener("change", (e) => {
    state.camera.shutter = Number(e.target.value);
    syncAll();
  });
  els.camAperture.addEventListener("change", (e) => {
    state.camera.aperture = Number(e.target.value);
    syncAll();
  });
  els.camIso.addEventListener("change", (e) => {
    state.camera.iso = Number(e.target.value);
    syncAll();
  });
  els.camKelvin.addEventListener("change", (e) => {
    state.camera.kelvin = Number(e.target.value);
    syncAll();
  });
  els.camNd.addEventListener("change", (e) => {
    state.camera.nd = Number(e.target.value);
    syncAll();
  });
  els.camAngle.addEventListener("change", (e) => {
    const angle = e.target.value;
    state.camera.angle = angle;
    state.camera.roll = angle === "dutch" ? -8 : 0;
    const z = Math.max(1.8, state.camera.pos?.z || 2.5);
    if (angle === "side_r") {
      state.camera.pos.x = Number((z * 0.48).toFixed(2));
    } else if (angle === "side_l") {
      state.camera.pos.x = Number((-z * 0.48).toFixed(2));
    } else {
      state.camera.pos.x = 0;
    }
    syncAll();
    showToast(`카메라 앵글 변경: ${CAMERA_ANGLES[angle]?.label || angle}`);
  });

  els.btnToggleMist.addEventListener("click", () => {
    state.camera.proMist = !state.camera.proMist;
    syncAll();
    showToast(state.camera.proMist ? "Black Pro-Mist 1/4 필터 켜짐" : "Pro-Mist 필터 꺼짐");
  });
  els.btnPreviewPhoto.addEventListener("click", () => {
    state.previewMode = "photo";
    syncAll();
    showToast("실사 프리뷰 모드 — 3D 스튜디오 조명·배경 + 실사 모델 합성");
  });
  els.btnPreview3d.addEventListener("click", () => {
    state.previewMode = "3d";
    syncAll();
    showToast("3D 렌더 모드 — 가상 3D 모델 그대로 카메라 렌더");
  });
  els.selectPhotoModel.addEventListener("change", (e) => {
    state.photoModel = e.target.value;
    state.previewMode = "photo";
    if (studio.photoModels?.custom) {
      studio.clearCustomPhotoModel();
    }
    renderedThumbCache.clear();
    syncAll();
    const label = e.target.options[e.target.selectedIndex]?.textContent || state.photoModel;
    showToast(`실사 모델 변경: ${label}`);
  });
  els.btnUndo.addEventListener("click", performUndo);
  els.btnRedo.addEventListener("click", performRedo);

  // Studio Keyboard Shortcuts (Ctrl+Z, Ctrl+Y, Space, S, Delete)
  window.addEventListener("keydown", (e) => {
    const tag = (e.target?.tagName || "").toLowerCase();
    const isTyping = tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === "z" && !isTyping) {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === "y" && !isTyping) {
      e.preventDefault();
      performRedo();
      return;
    }
    if (isTyping || els.studioView.hidden) return;

    const sel = getSelectedLight();
    if (!sel) return;

    if (e.code === "Space") {
      e.preventDefault();
      sel.on = !sel.on;
      syncAll();
      showToast(`${sel.name} ${sel.on ? "켜짐" : "꺼짐"}`);
    } else if (e.key.toLowerCase() === "s" && !mod) {
      e.preventDefault();
      state.soloLightId = state.soloLightId === sel.id ? null : sel.id;
      syncAll();
      showToast(state.soloLightId ? `${sel.name} 단독 솔로` : "솔로 해제");
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      state.lights = state.lights.filter((l) => l.id !== sel.id);
      if (state.soloLightId === sel.id) state.soloLightId = null;
      state.selectedLightId = state.lights[0]?.id || null;
      syncAll();
      showToast("선택한 조명을 삭제했어요. (Ctrl+Z로 되돌리기)");
    }
  });
  els.customPhotoModelInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { name, alreadyTransparent } = await studio.setCustomPhotoModel(file);
      state.previewMode = "photo";
      if (state.subject !== "portrait" && state.subject !== "portrait_head") {
        state.subject = "portrait";
      }
      renderedThumbCache.clear();
      syncAll();
      showToast(
        alreadyTransparent
          ? `"${name}" 누끼 사진 적용 완료! 모든 조명 세팅에 바로 대입돼요.`
          : `"${name}" 배경 자동 제거 완료! 이제 내 사진으로 조명을 확인하세요.`
      );
    } catch (err) {
      console.error(err);
      showToast("사진을 불러오지 못했어요. PNG/JPG 인물 사진을 선택해 주세요.");
    } finally {
      e.target.value = "";
    }
  });
  els.btnResetPhotoModel.addEventListener("click", () => {
    studio.clearCustomPhotoModel();
    renderedThumbCache.clear();
    syncAll();
    showToast("기본 20대 한국인 스튜디오 모델로 돌아왔어요.");
  });
  els.btnToggleBw.addEventListener("click", () => {
    state.camera.monochrome = !state.camera.monochrome;
    syncAll();
  });
  els.btnToggleGrid.addEventListener("click", () => {
    const active = els.btnToggleGrid.classList.toggle("active");
    els.afGuideOverlay.style.display = active ? "block" : "none";
  });
  els.btnToggleHist.addEventListener("click", () => {
    const active = els.btnToggleHist.classList.toggle("active");
    els.histogramCanvas.style.display = active ? "block" : "none";
  });

  // Right Subtabs
  document.querySelectorAll(".sub-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".sub-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.dataset.subtab;
      $("topviewTab").classList.toggle("active", target === "topview");
      $("setlistTab").classList.toggle("active", target === "setlist");
      if (target === "topview") requestAnimationFrame(() => topview.render());
    });
  });

  els.btnSetlistQuickReset.addEventListener("click", () => {
    if (state.soloLightId) {
      state.soloLightId = null;
      syncAll();
      showToast("솔로 모드를 해제했어요.");
    } else {
      state.lights.forEach((l) => (l.on = true));
      syncAll();
      showToast("모든 조명을 켰어요.");
    }
  });

  // Bottom Shelf Tabs
  document.querySelectorAll(".shelf-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".shelf-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeShelfFilter = btn.dataset.shelf;
      renderEquipmentShelf();
    });
  });

  // Recipe Book Collections & Filters
  els.collectionTabs.querySelectorAll(".coll-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      els.collectionTabs.querySelectorAll(".coll-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeCollection = btn.dataset.collection;
      renderRecipesGrid();
    });
  });
  els.recipeFilters.querySelectorAll(".filter-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      els.recipeFilters.querySelectorAll(".filter-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      activeRecipeTag = chip.dataset.tag;
      renderRecipesGrid();
    });
  });
  els.recipeSearch.addEventListener("input", renderRecipesGrid);
  els.archiveSearch.addEventListener("input", renderMyArchiveGrid);

  window.addEventListener("resize", () => topview.render());
}

function tryLoadSharedStateFromHash() {
  const hash = window.location.hash || "";
  if (!hash.startsWith("#s=")) return false;
  try {
    let b64 = hash.slice(3).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const p = JSON.parse(new TextDecoder().decode(bytes));
    if (p && Array.isArray(p.l) && p.c) {
      state.title = p.t || "공유된 조명 세팅";
      state.media = p.m || "photo";
      state.shotSize = p.ss || "waist";
      state.subject = p.sb || "portrait";
      state.previewMode = p.pm || "photo";
      state.photoModel = p.ph || "casual_female";
      state.backdrop = p.bg || "charcoal";
      state.backdropStyle = p.bs || "matte";
      state.ambient = p.am ?? 14;
      state.haze = Boolean(p.hz);
      state.camera = { angle: "eye", roll: 0, monochrome: false, proMist: false, ...p.c };
      state.lights = p.l;
      state.selectedLightId = p.l[0]?.id || null;
      state.soloLightId = null;
      return true;
    }
  } catch (err) {
    console.warn("Invalid share hash:", err);
  }
  return false;
}

// ================= BOOTSTRAP =================
const loadedShared = tryLoadSharedStateFromHash();
populateLightModelDropdown();
bindEvents();
renderEquipmentShelf();
syncAll();
commitHistoryNow();
if (loadedShared) {
  showToast(`공유된 조명 세팅 "${state.title}"을(를) 불러왔어요!`);
}
