// =========================================================
// Lighting-Archive — Main App Controller (Studio + Archive)
// =========================================================

import {
  BACKDROP_COLORS,
  BACKDROP_STYLES,
  BUILTIN_PRESETS,
  DIFFUSER_SPECS,
  EQUIPMENT_CATALOG,
  LIGHT_MODELS,
  SHAPER_SPECS,
  SHOT_SIZES,
  SUBJECT_LABELS,
  computeAimAngles,
  kelvinToRGB,
} from "./presets.js";
import { Studio3DEngine } from "./studio3d.js";
import { TopviewController, renderTopviewDataUrl } from "./topview.js";
import {
  detectHasTransparency,
  loadImage,
  processPortraitCutout,
} from "./portrait-relight.js";

const STORAGE_KEY = "lighting_archive_user_items_v1";
const OVERRIDE_PHOTOS_KEY = "lighting_archive_photo_overrides_v1";
const CUSTOM_PORTRAIT_KEY = "lighting_archive_custom_portrait_v1";
const DEFAULT_PORTRAIT_URL = "./assets/model-korean-female.png";

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// ================= APPLICATION STATE =================
const initialPreset = deepClone(BUILTIN_PRESETS[0]);
const state = {
  title: initialPreset.title,
  media: initialPreset.media || "video",
  shotSize: initialPreset.shotSize || "waist",
  subject: initialPreset.subject,
  backdrop: initialPreset.backdrop,
  backdropStyle: initialPreset.backdropStyle || "matte",
  ambient: initialPreset.ambient,
  camera: initialPreset.camera,
  lights: initialPreset.lights,
  selectedLightId: initialPreset.lights[0]?.id || null,
  soloLightId: null,
};

let userArchiveItems = loadUserArchive();
let photoOverrides = loadPhotoOverrides();
const renderedThumbCache = new Map();
let activeFilterTag = "all";
let activeShelfFilter = "all";
let activeDetailItem = null;
let pendingCustomPhotoDataUrl = null;
let pendingPortraitImg = null;
let pendingPortraitCanvas = null;
let pendingPortraitName = "기본 모델 (20대 한국인)";

// ================= DOM REFERENCES =================
const $ = (id) => document.getElementById(id);

const els = {
  projectNameInput: $("projectNameInput"),
  archiveCountBadge: $("archiveCountBadge"),
  studioView: $("studioView"),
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
  selectSubject: $("selectSubject"),
  selectBackdrop: $("selectBackdrop"),
  selectBackdropStyle: $("selectBackdropStyle"),
  studioLoadingBadge: $("studioLoadingBadge"),

  // Camera controls
  camFps: $("camFps"),
  camAspect: $("camAspect"),
  camFocal: $("camFocal"),
  camShutter: $("camShutter"),
  camAperture: $("camAperture"),
  camIso: $("camIso"),
  camKelvin: $("camKelvin"),
  camNd: $("camNd"),
  afGuideOverlay: $("afGuideOverlay"),
  histogramCanvas: $("histogramCanvas"),
  exposureReadout: $("exposureReadout"),
  btnToggleGrid: $("btnToggleGrid"),
  btnToggleHist: $("btnToggleHist"),

  // Setlist
  setlistCamSummary: $("setlistCamSummary"),
  setlistBgSummary: $("setlistBgSummary"),
  setlistSubjSummary: $("setlistSubjSummary"),
  setlistLights: $("setlistLights"),

  // Equipment shelf
  equipmentCards: $("equipmentCards"),

  // Archive view
  archiveSearch: $("archiveSearch"),
  archiveFilters: $("archiveFilters"),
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
  detailTitle: $("detailTitle"),
  detailTags: $("detailTags"),
  detailResultImg: $("detailResultImg"),
  detailTopviewImg: $("detailTopviewImg"),
  detailExifStrip: $("detailExifStrip"),
  detailLightsTable: $("detailLightsTable"),
  detailNotes: $("detailNotes"),
  detailAttachPhotoInput: $("detailAttachPhotoInput"),
  btnDetailDelete: $("btnDetailDelete"),
  btnDetailOpenStudio: $("btnDetailOpenStudio"),

  // Portrait modal
  portraitModal: $("portraitModal"),
  portraitCutoutCanvas: $("portraitCutoutCanvas"),
  portraitDetectStatus: $("portraitDetectStatus"),
  portraitFileInput: $("portraitFileInput"),
  chkAutoRemoveBg: $("chkAutoRemoveBg"),
  rangeBgTolerance: $("rangeBgTolerance"),
  valBgTolerance: $("valBgTolerance"),
  btnResetDefaultPortrait: $("btnResetDefaultPortrait"),
  btnApplyPortrait: $("btnApplyPortrait"),

  toast: $("toast"),
};

// ================= STORAGE HELPERS =================
function loadUserArchive() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveUserArchive() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(userArchiveItems));
  } catch {
    showToast("브라우저 저장 공간이 부족해 이미지를 줄여 저장해 주세요.");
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
  try {
    localStorage.setItem(OVERRIDE_PHOTOS_KEY, JSON.stringify(photoOverrides));
  } catch {
    showToast("이미지 용량이 커서 저장에 실패했습니다.");
  }
}

function getAllArchiveItems() {
  return [...userArchiveItems, ...BUILTIN_PRESETS];
}

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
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
        resolve(c.toDataURL("image/jpeg", 0.82));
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
  onReady: () => {
    els.studioLoadingBadge.style.display = "none";
    restoreSavedCustomPortrait();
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

// ================= SYNC UI WITH STATE =================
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
  els.archiveCountBadge.textContent = String(getAllArchiveItems().length);
}

function populateLightModelDropdown() {
  const videoGroup = document.createElement("optgroup");
  videoGroup.label = "🎬 영상용 지속광 (Continuous LED)";
  const photoGroup = document.createElement("optgroup");
  photoGroup.label = "📷 사진용 스트로보 (Strobe / Flash)";

  for (const m of Object.values(LIGHT_MODELS)) {
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = `${m.brand} ${m.model} (${m.maxPower}${m.unit})`;
    if (m.media === "video") videoGroup.appendChild(opt);
    else photoGroup.appendChild(opt);
  }

  els.selectLightModel.innerHTML = "";
  els.selectLightModel.append(videoGroup, photoGroup);
}

function getModelForLight(light) {
  if (light.modelId && LIGHT_MODELS[light.modelId]) {
    return LIGHT_MODELS[light.modelId];
  }
  // Fallback for legacy saved lights without modelId
  return light.sourceType === "continuous"
    ? LIGHT_MODELS.aputure_200xs
    : LIGHT_MODELS.profoto_d2;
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
  els.lightMediaTag.textContent = model.media === "video" ? "🎬 영상 LED" : "📷 사진 스트로보";

  els.lightNameInput.value = light.name;
  els.lightRoleSelect.value = light.role;

  els.btnLightPower.classList.toggle("active", light.on);
  els.btnLightPower.textContent = light.on ? "⏻ ON" : "⏻ OFF";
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

  // Model-specific Kelvin range / fixed Daylight lock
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

  // Build rich Equipment & Diffuser Quirks / Notes Card
  const mismatchHtml =
    state.media !== model.media
      ? `<div class="spec-alert">⚠️ 현재 <strong>${state.media === "video" ? "영상(VIDEO)" : "사진(PHOTO)"}</strong> 모드인데 <strong>${model.media === "video" ? "영상용 LED" : "사진용 스트로보"}</strong>가 선택되어 있어요. ${
          state.media === "video"
            ? "영상 촬영에는 지속광 LED(Aputure·Nanlite·ARRI 등)를 권장합니다."
            : "스틸 사진에서는 순간 광량이 강한 스트로보(Profoto·Godox·Broncolor 등)가 유리합니다."
        }</div>`
      : "";

  const colorModeLabel =
    model.colorMode === "daylight"
      ? "🔒 5600K 고정"
      : model.colorMode === "bicolor"
      ? `Bi-Color (${model.kelvinMin}~${model.kelvinMax}K)`
      : model.colorMode === "rgbww"
      ? "🌈 풀컬러 RGBWW"
      : `스트로보 (${model.kelvinMin}~${model.kelvinMax}K)`;

  const stopSign = diffSpec.stopsLoss > 0 ? "+" : "";

  els.equipSpecNotes.innerHTML = `
    ${mismatchHtml}
    <div class="spec-meta-row">
      <span class="spec-chip">마운트: ${escapeHtml(model.mount)}</span>
      <span class="spec-chip">최대 ${model.maxPower}${model.unit}</span>
      <span class="spec-chip ${isFixedDaylight ? "warn" : ""}">${colorModeLabel}</span>
      <span class="spec-chip warn">디퓨저 ${stopSign}${diffSpec.stopsLoss} stop</span>
    </div>
    <div>
      <div class="spec-block-title">💡 ${escapeHtml(model.brand)} ${escapeHtml(model.model)} 특이사항</div>
      <div class="spec-block-text">${escapeHtml(model.quirks)}</div>
    </div>
    <div>
      <div class="spec-block-title">🎞️ 디퓨저 · 쉐이퍼 광학 특성</div>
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

  const { evDelta } = studio.computeExposureGain(c);
  const sign = evDelta >= 0 ? "+" : "";
  const modeNote =
    state.media === "video"
      ? `🎬 ${c.fps || 30}fps (180°)`
      : c.shutter > 250
      ? "📷 HSS 동조"
      : "📷 스트로보 동조";
  els.exposureReadout.textContent = `${modeNote} · EV ${sign}${evDelta.toFixed(1)} · ${c.focal}mm f/${c.aperture}`;
}

function renderSetlist() {
  const c = state.camera;
  els.setlistCamSummary.textContent = `${c.focal}mm · f/${c.aperture} · 1/${c.shutter}s · ISO ${c.iso}`;
  els.setlistBgSummary.textContent = `${BACKDROP_COLORS[state.backdrop]?.label || state.backdrop} · ${BACKDROP_STYLES[state.backdropStyle]?.short || "매트"}`;
  els.setlistSubjSummary.textContent =
    state.subject === "portrait"
      ? studio.portraitMeta?.name || "기본 모델 (20대 한국인)"
      : SUBJECT_LABELS[state.subject] || state.subject;

  els.setlistLights.innerHTML = "";
  for (const light of state.lights) {
    const item = document.createElement("div");
    item.className = "setlist-item";
    if (light.id === state.selectedLightId) item.classList.add("selected");
    if (!light.on) item.classList.add("off");

    const topRow = document.createElement("div");
    topRow.className = "setlist-item-top";

    const nameSpan = document.createElement("span");
    nameSpan.className = "setlist-name";
    nameSpan.textContent = `${SHAPER_SPECS[light.shaper]?.icon || "💡"} ${light.name}`;

    const roleSpan = document.createElement("span");
    roleSpan.className = "role-badge";
    roleSpan.textContent = light.role;

    topRow.append(nameSpan, roleSpan);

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
    btnSolo.addEventListener("click", (e) => {
      e.stopPropagation();
      state.soloLightId = state.soloLightId === light.id ? null : light.id;
      syncAll();
    });

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "10";
    slider.max = "500";
    slider.step = "5";
    slider.value = String(light.power);
    slider.addEventListener("click", (e) => e.stopPropagation());
    slider.addEventListener("input", (e) => {
      light.power = Number(e.target.value);
      syncAll();
    });

    const val = document.createElement("span");
    val.className = "num-val";
    val.style.minWidth = "46px";
    const m = getModelForLight(light);
    val.textContent =
      m.media === "video"
        ? `${Math.min(100, Math.round((light.power / Math.max(100, m.maxPower)) * 100))}%`
        : `${light.power}Ws`;

    ctrlRow.append(btnOn, btnSolo, slider, val);
    item.append(topRow, ctrlRow);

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
    if (activeShelfFilter === "video" || activeShelfFilter === "photo") {
      return eq.media === activeShelfFilter;
    }
    return eq.brand === activeShelfFilter;
  });

  for (const eq of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "equip-card";
    btn.innerHTML = `
      <div class="equip-icon">${eq.icon}</div>
      <div class="equip-meta">
        <div class="equip-title">${escapeHtml(eq.title)}</div>
        <div class="equip-sub">${escapeHtml(eq.sub)}</div>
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

// ================= ARCHIVE VIEW =================
function getItemResultPhoto(item) {
  if (photoOverrides[item.id]) return photoOverrides[item.id];
  if (item.customPhoto) return item.customPhoto;
  if (item.previewImg) return item.previewImg;
  if (renderedThumbCache.has(item.id)) return renderedThumbCache.get(item.id);
  // Render real 3D snapshot on the fly and cache!
  const url = studio.renderSnapshotForState(item);
  renderedThumbCache.set(item.id, url);
  return url;
}

function getItemTopviewImg(item) {
  return renderTopviewDataUrl(item, 360, 250);
}

function renderArchiveGrid() {
  const q = els.archiveSearch.value.trim().toLowerCase();
  const items = getAllArchiveItems().filter((item) => {
    const tagMatch =
      activeFilterTag === "all" || (item.tags || []).includes(activeFilterTag);
    if (!tagMatch) return false;
    if (!q) return true;
    const hay = [
      item.title,
      item.situation || "",
      item.reference || "",
      item.notes || "",
      ...(item.tags || []),
      ...(item.lights || []).map((l) => `${l.name} ${l.shaper} ${l.sourceType}`),
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  els.archiveGrid.innerHTML = "";
  if (items.length === 0) {
    els.archiveGrid.innerHTML = `<p style="color: var(--text-muted); padding: 24px;">조건에 맞는 조명 세팅이 없어요.</p>`;
    return;
  }

  for (const item of items) {
    const card = document.createElement("article");
    card.className = "archive-card";

    const resultSrc = getItemResultPhoto(item);
    const topviewSrc = getItemTopviewImg(item);
    const c = item.camera;

    const mediaKind = item.media || ((item.tags || []).includes("영상용") ? "video" : "photo");
    const mediaBadge =
      mediaKind === "video"
        ? `<span class="media-mini-pill video">🎬 영상용</span>`
        : `<span class="media-mini-pill photo">📷 사진용</span>`;

    card.innerHTML = `
      <div class="archive-card-media">
        <img src="${resultSrc}" alt="${item.title} 결과물" loading="lazy" />
        <img src="${topviewSrc}" alt="${item.title} 탑뷰 배치도" loading="lazy" />
      </div>
      <div class="archive-card-body">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
          ${item.situation ? `<div class="archive-situation">🎬 ${escapeHtml(item.situation)}</div>` : "<span></span>"}
          ${mediaBadge}
        </div>
        <div class="archive-card-title-row">
          <div class="archive-card-title">${escapeHtml(item.title)}</div>
          <span class="archive-light-count">${item.lights.length} LIGHTS</span>
        </div>
        <div class="card-tags">
          ${item.shotSize ? `<span class="tag-pill" style="color:var(--accent)">${SHOT_SIZES[item.shotSize]?.short || item.shotSize}</span>` : ""}
          ${item.backdrop ? `<span class="tag-pill">${BACKDROP_COLORS[item.backdrop]?.label || item.backdrop}</span>` : ""}
          ${(item.tags || []).map((t) => `<span class="tag-pill">${escapeHtml(t)}</span>`).join("")}
          ${item.reference ? `<span class="tag-pill ref-pill">${escapeHtml(item.reference)}</span>` : item.builtin ? `<span class="tag-pill">추천 레시피</span>` : `<span class="tag-pill" style="color:var(--accent)">내 저장</span>`}
        </div>
        <div class="archive-card-exif">
          ${c.focal}mm · f/${c.aperture} · 1/${c.shutter}s · ISO ${c.iso} · ${c.kelvin}K
        </div>
        <p class="archive-card-notes">${escapeHtml(item.notes || "메모 없음")}</p>
      </div>
    `;

    card.addEventListener("click", () => openDetailModal(item));
    els.archiveGrid.appendChild(card);
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function openDetailModal(item) {
  activeDetailItem = item;
  els.detailTitle.textContent = item.title;
  els.detailTags.innerHTML = (item.tags || [])
    .map((t) => `<span class="tag-pill">${escapeHtml(t)}</span>`)
    .join("");
  els.detailResultImg.src = getItemResultPhoto(item);
  els.detailTopviewImg.src = getItemTopviewImg(item);

  const c = item.camera;
  els.detailExifStrip.innerHTML = `
    <span class="exif-chip">비율 <strong>${c.aspect}</strong></span>
    <span class="exif-chip">화각 <strong>${c.focal}mm</strong></span>
    <span class="exif-chip">조리개 <strong>f/${c.aperture}</strong></span>
    <span class="exif-chip">셔터 <strong>1/${c.shutter}s</strong></span>
    <span class="exif-chip">감도 <strong>ISO ${c.iso}</strong></span>
    <span class="exif-chip">WB <strong>${c.kelvin}K</strong></span>
    <span class="exif-chip">필터 <strong>ND ${c.nd}</strong></span>
  `;

  els.detailLightsTable.innerHTML = item.lights
    .map((l) => {
      const m = getModelForLight(l);
      const shaper = SHAPER_SPECS[l.shaper]?.short || l.shaper;
      const diff = DIFFUSER_SPECS[l.diffuser]?.short || l.diffuser;
      return `
        <div class="detail-light-row">
          <strong>[${escapeHtml(l.role)}]</strong> ${escapeHtml(l.name)} <span class="muted">(${escapeHtml(m.brand)} ${escapeHtml(m.model)})</span><br />
          <span class="muted">${shaper} · ${diff} · ${l.power}${m.unit} · ${l.kelvin}K · 위치(${l.x}m, H ${l.y}m, Z ${l.z}m)</span>
        </div>
      `;
    })
    .join("");

  els.detailNotes.textContent = [
    item.situation ? `[추천 상황] ${item.situation}` : "",
    item.reference ? `[참고 공식] ${item.reference}` : "",
    item.notes || "작성된 촬영 메모가 없습니다.",
  ]
    .filter(Boolean)
    .join("\n\n");
  els.btnDetailDelete.style.display = item.builtin ? "none" : "inline-block";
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
  state.camera = cloned.camera;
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
  showToast(`"${item.title}" 세팅을 3D 스튜디오로 불러왔어요!`);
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
  if (!els.archiveView.hidden) renderArchiveGrid();
  showToast(`"${title}" 세팅이 아카이브에 저장되었어요!`);
}

// ================= MODE SWITCHING =================
function switchMode(mode) {
  document.querySelectorAll(".mode-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
  const isStudio = mode === "studio";
  els.studioView.hidden = !isStudio;
  els.archiveView.hidden = isStudio;

  if (isStudio) {
    requestAnimationFrame(() => {
      studio.resize();
      topview.render();
    });
  } else {
    renderArchiveGrid();
  }
}

// ================= WIRE UP ALL EVENTS =================
function bindEvents() {
  // Top mode tabs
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
        showToast("🎬 영상 촬영 모드로 전환! (지속광 LED · 30fps · f/2.8 · ND 8 적용)");
      } else {
        state.camera.fps = 0;
        state.camera.shutter = 125;
        state.camera.aperture = 8;
        state.camera.nd = 0;
        if (state.camera.aspect === "16:9" || state.camera.aspect === "2.39:1") {
          state.camera.aspect = "4:3";
        }
        activeShelfFilter = "photo";
        showToast("📷 사진 촬영 모드로 전환! (스트로보 Ws · f/8.0 · 동조속도 1/125s 적용)");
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
    showToast("조명 아카이브 JSON 파일로 내보냈어요!");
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
        }
        showToast("JSON 조명 세팅을 성공적으로 불러왔어요!");
      } catch {
        showToast("올바른 JSON 파일이 아닙니다.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  // Close modals
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $(btn.dataset.closeModal).hidden = true;
    });
  });
  [els.saveArchiveModal, els.detailModal, els.portraitModal].forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });

  // Custom Portrait Modal bindings
  $("btnChangePortrait").addEventListener("click", openPortraitModal);
  $("btnSetlistChangePortrait").addEventListener("click", openPortraitModal);

  els.portraitFileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        pendingPortraitImg = await loadImage(reader.result);
        pendingPortraitName = file.name.replace(/\.[^.]+$/, "");
        const hasAlpha = detectHasTransparency(pendingPortraitImg);
        els.chkAutoRemoveBg.checked = !hasAlpha;
        refreshPortraitModalPreview(hasAlpha);
      } catch {
        showToast("이미지를 불러오지 못했습니다. PNG 또는 JPG 파일을 선택해 주세요.");
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  });

  els.chkAutoRemoveBg.addEventListener("change", () => refreshPortraitModalPreview());
  els.rangeBgTolerance.addEventListener("input", () => {
    els.valBgTolerance.textContent = els.rangeBgTolerance.value;
    refreshPortraitModalPreview();
  });

  els.btnApplyPortrait.addEventListener("click", () => {
    if (!pendingPortraitCanvas) {
      els.portraitModal.hidden = true;
      return;
    }
    studio.setPortraitFromCanvas(pendingPortraitCanvas, pendingPortraitName);
    state.subject = "portrait";
    renderedThumbCache.clear();
    try {
      const savedDataUrl = pendingPortraitCanvas.toDataURL("image/png");
      localStorage.setItem(
        CUSTOM_PORTRAIT_KEY,
        JSON.stringify({ name: pendingPortraitName, dataUrl: savedDataUrl })
      );
    } catch {
      // Ignore quota overflow for very large PNGs; still active in session
    }
    els.portraitModal.hidden = true;
    syncAll();
    showToast(`"${pendingPortraitName}" 인물이 스튜디오에 적용되었어요!`);
  });

  els.btnResetDefaultPortrait.addEventListener("click", async () => {
    localStorage.removeItem(CUSTOM_PORTRAIT_KEY);
    pendingPortraitImg = null;
    pendingPortraitCanvas = null;
    await studio.setPortraitFromUrl(DEFAULT_PORTRAIT_URL, {
      removeBg: false,
      name: "기본 모델 (20대 한국인)",
    });
    state.subject = "portrait";
    renderedThumbCache.clear();
    els.portraitModal.hidden = true;
    syncAll();
    showToast("기본 20대 한국인 모델로 복원되었어요!");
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
    renderArchiveGrid();
    syncAll();
    showToast("아카이브 항목을 삭제했어요.");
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
    renderArchiveGrid();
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
      const targetY = state.subject === "product" ? 1.15 : 1.48;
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
      showToast(`${m.brand} ${m.model} 선택됨 — 아래 특이사항을 확인하세요!`);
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

  // Stage toolbar controls
  document.querySelectorAll("[data-camview]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll("[data-camview]")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      studio.setOrbitView(btn.dataset.camview);
    });
  });

  els.rangeAmbient.addEventListener("input", (e) => {
    state.ambient = Number(e.target.value);
    syncAll();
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

  // Shot size buttons (Bust / Waist / Full)
  document.querySelectorAll(".shot-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.shotSize = btn.dataset.shot;
      syncAll();
      showToast(`구도 변경: ${SHOT_SIZES[state.shotSize]?.label || state.shotSize}`);
    });
  });

  // Camera EXIF controls
  els.camFps.addEventListener("change", (e) => {
    const fps = Number(e.target.value);
    state.camera.fps = fps;
    if (fps === 0) {
      state.media = "photo";
      state.camera.shutter = 125;
      showToast("📷 PHOTO 모드 (스트로보 동조 1/125s)");
    } else {
      state.media = "video";
      // 180-degree shutter rule auto-suggestion
      state.camera.shutter = fps === 24 ? 50 : fps === 30 ? 60 : 125;
      showToast(`🎬 ${fps}fps 적용 — 180° 셔터 법칙으로 1/${state.camera.shutter}s 자동 맞춤`);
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

  els.btnToggleGrid.addEventListener("click", () => {
    const active = els.btnToggleGrid.classList.toggle("active");
    els.afGuideOverlay.style.display = active ? "block" : "none";
  });
  els.btnToggleHist.addEventListener("click", () => {
    const active = els.btnToggleHist.classList.toggle("active");
    els.histogramCanvas.style.display = active ? "block" : "none";
  });

  // Right Subtabs (TOPVIEW / SETLIST)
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

  // Bottom Equipment Shelf tabs
  document.querySelectorAll(".shelf-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".shelf-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeShelfFilter = btn.dataset.shelf;
      renderEquipmentShelf();
    });
  });

  // Archive Search & Filters
  els.archiveSearch.addEventListener("input", renderArchiveGrid);
  els.archiveFilters.querySelectorAll(".filter-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      els.archiveFilters
        .querySelectorAll(".filter-chip")
        .forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      activeFilterTag = chip.dataset.tag;
      renderArchiveGrid();
    });
  });

  window.addEventListener("resize", () => topview.render());
}

// ================= CUSTOM PORTRAIT MODAL HELPERS =================
function drawCanvasToPreview(srcCanvas) {
  const dst = els.portraitCutoutCanvas;
  const ctx = dst.getContext("2d");
  ctx.clearRect(0, 0, dst.width, dst.height);
  if (!srcCanvas) return;
  const scale = Math.min(dst.width / srcCanvas.width, dst.height / srcCanvas.height);
  const w = Math.round(srcCanvas.width * scale);
  const h = Math.round(srcCanvas.height * scale);
  const x = Math.round((dst.width - w) / 2);
  const y = Math.round((dst.height - h) / 2);
  ctx.drawImage(srcCanvas, x, y, w, h);
}

function openPortraitModal() {
  pendingPortraitImg = null;
  pendingPortraitCanvas = null;
  els.valBgTolerance.textContent = els.rangeBgTolerance.value;
  drawCanvasToPreview(studio.portraitCanvas);
  els.portraitDetectStatus.textContent = `현재: ${studio.portraitMeta?.name || "기본 모델 (20대 한국인)"}`;
  els.portraitModal.hidden = false;
}

function refreshPortraitModalPreview(knownAlpha = null) {
  if (!pendingPortraitImg) return;
  const removeBg = els.chkAutoRemoveBg.checked;
  const tolerance = Number(els.rangeBgTolerance.value);
  const { canvas, alreadyTransparent } = processPortraitCutout(pendingPortraitImg, {
    removeBg,
    tolerance,
    maxWidth: 640,
  });
  pendingPortraitCanvas = canvas;
  drawCanvasToPreview(canvas);
  const isAlpha = knownAlpha ?? alreadyTransparent;
  if (isAlpha) {
    els.portraitDetectStatus.textContent = `✅ 투명 PNG 누끼 감지됨 (${pendingPortraitName})`;
  } else if (removeBg) {
    els.portraitDetectStatus.textContent = `✨ 단색 배경 자동 제거 적용 중 (강도 ${tolerance})`;
  } else {
    els.portraitDetectStatus.textContent = `원본 이미지 그대로 사용 (${pendingPortraitName})`;
  }
}

async function restoreSavedCustomPortrait() {
  try {
    const raw = localStorage.getItem(CUSTOM_PORTRAIT_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved?.dataUrl) return;
    await studio.setPortraitFromUrl(saved.dataUrl, {
      removeBg: false,
      name: saved.name || "내 인물 사진",
    });
    renderedThumbCache.clear();
    syncAll();
  } catch {
    // Fallback gracefully to default Korean model
  }
}

// ================= BOOTSTRAP =================
populateLightModelDropdown();
bindEvents();
renderEquipmentShelf();
syncAll();
