import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Player, dirFromVector, FEET_NUDGE_Z } from "./player.js?v=tdLock";
import {
  loadCatalog,
  groupByCat,
  assetUrl,
  DIRS,
  OBJ_CAT_ORDER,
  OBJ_CAT_LABEL,
} from "./catalog.js?v=20251203sidegoals2";
import {
  connectLiveBridge,
  bridgePost,
} from "./liveBridge.js";
import {
  tryResolveChatIntent,
  foldCmd,
} from "./chatIntent.js?v=20251207camp";

const REF = 96;
const BUILDING_SCALE = 1.85;
const CAM_OFFSET = new THREE.Vector3(0, 620, 520);
const DIR_LABELS = {
  "north-west": "↖",
  north: "↑",
  "north-east": "↗",
  west: "←",
  south: "·",
  east: "→",
  "south-west": "↙",
  "south-east": "↘",
};

const statusEl = document.getElementById("status");
const hudEl = document.getElementById("hud");
const promptEl = document.getElementById("prompt");
const promptKeyEl = document.getElementById("prompt-key");
const promptTextEl = document.getElementById("prompt-text");
const staminaEl = document.getElementById("stamina");
const staminaFillEl = document.getElementById("stamina-fill");
const stageEl = document.getElementById("stage");
const app = document.getElementById("app");
const inspector = document.getElementById("inspector");
const viewportToggle = document.getElementById("viewport-toggle");
const bgToggle = document.getElementById("bg-toggle");
const colToggle = document.getElementById("col-toggle");
const VP_STORAGE_KEY = "skate_life_viewport";
const BG_STORAGE_KEY = "skate_life_bg";
const COL_DEBUG_KEY = "skate_life_col_debug_v2";
const UI_CHROME_KEY = "skate_life_ui_chrome_hidden_v3";
const SCENE_STORAGE_KEY = "skate_life_scene_v1";
const layoutEl = document.getElementById("layout");
const uiToggleBtn = document.getElementById("ui-toggle");
const uiRestartBtn = document.getElementById("ui-restart");
// OBS uses this same page. Menus stay hidden unless this browser chose "Menü".
let uiChromeHidden = true;
try {
  if (localStorage.getItem(UI_CHROME_KEY) === "0") uiChromeHidden = false;
} catch {
  /* ignore */
}
/**
 * Session cast only — travels between scenes while the tab is open.
 * Cleared on hard refresh / Yeniden Başla (never restored from localStorage).
 * @type {{ path: string, id?: string|null, scale?: number, dir?: string }[]}
 */
let persistentParty = [];
/** After first scene load, live cast snapshots update party on switch. */
let partySnapshotEnabled = false;
let sessionRestarting = false;

function applyUiChromeHidden(hidden) {
  uiChromeHidden = !!hidden;
  layoutEl?.classList.toggle("ui-chrome-hidden", uiChromeHidden);
  if (uiToggleBtn) {
    uiToggleBtn.setAttribute("aria-pressed", uiChromeHidden ? "true" : "false");
    uiToggleBtn.textContent = uiChromeHidden ? "Menü" : "Gizle";
    uiToggleBtn.title = uiChromeHidden
      ? "Menüleri ve WASD bilgisini göster"
      : "Menüleri ve WASD bilgisini gizle";
  }
  try {
    localStorage.setItem(UI_CHROME_KEY, uiChromeHidden ? "1" : "0");
  } catch {
    /* ignore */
  }
  // Wait for grid columns to reflow, then size canvas to #stage only
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      resize();
    });
  });
}

function toggleUiChrome() {
  applyUiChromeHidden(!uiChromeHidden);
}

uiToggleBtn?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  toggleUiChrome();
});

/** OBS’te menü yok — sadece M ile aç/kapa */
window.addEventListener("keydown", (e) => {
  if (e.code !== "KeyM" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (
    t instanceof HTMLInputElement ||
    t instanceof HTMLTextAreaElement ||
    t?.isContentEditable
  ) {
    return;
  }
  e.preventDefault();
  toggleUiChrome();
});

/** Soft restart: empty cast, street — no full page refresh. */
async function restartSession() {
  if (sessionRestarting) return;
  sessionRestarting = true;
  statusEl.textContent = "Yeniden başlıyor…";
  try {
    persistentParty = [];
    partySnapshotEnabled = false;
    tennisCastCount = 0;
    tennisPlayLinedUp = false;
    tennisMatchActive = false;
    tennisMatchOver = false;
    tennisMatchEnding = false;
    tennisMatchRoster = null;
    if (tennisMatchEndTimer) {
      clearTimeout(tennisMatchEndTimer);
      tennisMatchEndTimer = null;
    }
    if (tennisFanDanceTimer) {
      clearTimeout(tennisFanDanceTimer);
      tennisFanDanceTimer = null;
    }
    if (tennisPointResetTimer) {
      clearTimeout(tennisPointResetTimer);
      tennisPointResetTimer = null;
    }
    tennisFanDanceGen += 1;
    tennisRally.scoreA = 0;
    tennisRally.scoreB = 0;
    resetTennisRallyState();
    truthDareCrowdCount = 0;
    redLightCastCount = 0;
    truthDareActive = false;
    truthDareSnapshot = new Map();
    try {
      clearTruthDareFormationLocks();
    } catch {
      /* */
    }
    try {
      stopRedLightGame({ clearDq: true });
    } catch {
      /* */
    }
    clearNpcScriptMoves();
    if (player?.scriptMove) player.scriptMove = null;
    if (player?.mesh?.userData) {
      player.mesh.userData.tennisTeam = null;
      player.mesh.userData.formationSlot = null;
      player.mesh.userData.formationMove = false;
      player.mesh.userData.redLightDq = false;
      player.mesh.userData.redLightEliminating = false;
      player.mesh.userData.redLightFinished = false;
      player.mesh.userData.redLightFinishing = false;
      player.mesh.visible = true;
    }
    clearTennisCast();
    clearCrowdExtras();
    clearLiveUsers();
    for (const obj of [...listPartyCharacters()]) {
      clearNpcScriptMoves(obj);
      detachPlacedObject(obj);
      disposePlacedObject(obj);
    }
    if (companion) {
      detachPlacedObject(companion);
      disposePlacedObject(companion);
      companion = null;
    }
    try {
      syncTennisLiveSimUi();
      syncTruthDareCrowdUi();
      syncRedLightCastUi();
    } catch {
      /* UI helpers may not be ready */
    }
    stopStreetBgm({ resetIndex: true });
    stopCampBgm();
    if (sceneCatalog.some((s) => s.id === "street")) {
      await loadNamedScene("street");
    }
    persistentParty = [];
    statusEl.textContent = "Yeniden başladı · street · boş cast";
  } catch (err) {
    console.warn("restartSession", err);
    statusEl.textContent = "Yeniden başlatılamadı";
  } finally {
    sessionRestarting = false;
  }
}

uiRestartBtn?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  restartSession().catch((err) => console.warn(err));
});

/** @type {"fill" | "9x16"} */
let viewportMode =
  localStorage.getItem(VP_STORAGE_KEY) === "9x16" ? "9x16" : "fill";
/** @type {"grass" | "black"} */
let bgMode = localStorage.getItem(BG_STORAGE_KEY) === "black" ? "black" : "grass";
/** Show green feet collision disks (player + pet). */
/** Default off — green feet ring only if user chose "Col göster". */
let colDebugVisible = localStorage.getItem(COL_DEBUG_KEY) === "show";
/** @type {THREE.Group | null} */
let petColRing = null;
const PET_COL_RADIUS = 12;
const PET_FEET_NUDGE_Z = -10;
let scenePersistTimer = 0;
let sceneLoading = false;
/** Camp evening veil, 0–100. Other scenes ignore it. */
let campDarken = 0;
/** @type {{ id: string, x: number, z: number, radius: number, strength: number }[]} */
let campLights = [];
let selectedCampLightId = null;
/** @type {{ id: string, ox: number, oz: number } | null} */
let campLightDrag = null;
/** Bumped when a named scene file is the source of truth (AI / slot load). */
let sceneRevision = 0;
/** @type {string | null} */
let activeSceneId = null;
/** Street layout + walkZone / garage intro (street + truth-or-dare fork). */
function isStreetLikeScene(id = activeSceneId) {
  return id === "street" || id === "dogrulukmu_cesaretmi";
}
function isNightClubScene(id = activeSceneId) {
  return id === "night_club_inside";
}
function isGarageScene(id = activeSceneId) {
  return id === "garage";
}

function findGarageRoomObj() {
  return (
    pickables.find((o) => o?.userData && isMultiColObject(o.userData.path)) ||
    null
  );
}

/** Split n into k buckets as evenly as possible: 15→5,5,5 · 14→5,5,4 · 13→5,4,4 */
function splitEvenCounts(n, k) {
  const total = Math.max(0, Number(n) || 0);
  const buckets = Math.max(1, Number(k) || 1);
  const base = Math.floor(total / buckets);
  let rem = total % buckets;
  const out = [];
  for (let i = 0; i < buckets; i++) {
    out.push(base + (rem > 0 ? 1 : 0));
    if (rem > 0) rem -= 1;
  }
  return out;
}

function garageEnabledColPolys() {
  const room = findGarageRoomObj();
  if (!room) return [];
  const cols = ensureColsData(room);
  const out = [];
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    if (!c?.enabled) continue;
    const pts = colPtsToWorld(room, c);
    if (pts.length >= 3) out.push({ index: i, pts, room });
  }
  return out;
}

/** Poly centroid (average of verts) — always inside convex-ish walk areas. */
function polyCentroid(pts) {
  if (!pts?.length) return null;
  let sx = 0;
  let sz = 0;
  for (const [x, z] of pts) {
    sx += x;
    sz += z;
  }
  return { x: sx / pts.length, z: sz / pts.length };
}

/** Grid-sample walk slots inside a world poly. */
function sampleSlotsInPoly(pts, count, { gap = 30, edgePad = 16 } = {}) {
  const n = Math.max(0, Number(count) || 0);
  if (!pts?.length || n <= 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const slots = [];
  const tryPlace = (x, z, pad) => {
    if (slots.length >= n) return;
    if (!pointInPoly(x, z, pts)) return;
    if (pad > 0 && distToPolyEdge(x, z, pts) < pad) return;
    if (slots.some((s) => Math.hypot(s.x - x, s.z - z) < gap * 0.55)) return;
    slots.push({ x, z });
  };
  const runGrid = (pad, step) => {
    for (let z = minZ + pad; z <= maxZ - pad && slots.length < n; z += step) {
      const row = Math.round((z - minZ) / step);
      const xOff = (row % 2) * (step * 0.4);
      for (
        let x = minX + pad + xOff;
        x <= maxX - pad && slots.length < n;
        x += step
      ) {
        tryPlace(x, z, pad);
      }
    }
  };
  runGrid(edgePad, gap);
  if (slots.length < n) runGrid(Math.min(8, edgePad), Math.min(22, gap));
  if (slots.length < n) runGrid(0, 18);
  // Random in-bounds probes
  let guard = 0;
  while (slots.length < n && guard++ < n * 60) {
    const x = minX + Math.random() * (maxX - minX);
    const z = minZ + Math.random() * (maxZ - minZ);
    tryPlace(x, z, 0);
  }
  // Last resort: centroid
  if (slots.length < n) {
    const c = polyCentroid(pts);
    if (c && pointInPoly(c.x, c.z, pts)) slots.push(c);
  }
  return slots.slice(0, n);
}

/**
 * Garage: distribute cast across enabled col zones evenly (15→5/5/5, 14→5/5/4).
 * @returns {{ x:number, z:number, colSlot:number }[]}
 */
function garageColCrowdSlots(count) {
  const zones = garageEnabledColPolys();
  if (!zones.length) return [];
  const n = Math.max(0, Number(count) || 0);
  const counts = splitEvenCounts(n, zones.length);
  const slots = [];
  // edgePad: keep feet away from thin-band corners (bottom col ~75 deep)
  const pad = 14;
  for (let zi = 0; zi < zones.length; zi++) {
    const part = sampleSlotsInPoly(zones[zi].pts, counts[zi], {
      gap: 28,
      edgePad: pad,
    });
    for (const s of part) {
      slots.push({ x: s.x, z: s.z, colSlot: zones[zi].index });
    }
  }
  // If a zone couldn't fit its share, top up from any zone
  if (slots.length < n) {
    for (const zone of zones) {
      if (slots.length >= n) break;
      const extra = sampleSlotsInPoly(zone.pts, n - slots.length, {
        gap: 20,
        edgePad: 8,
      });
      for (const s of extra) {
        if (slots.some((t) => Math.hypot(t.x - s.x, t.z - s.z) < 14)) continue;
        slots.push({ x: s.x, z: s.z, colSlot: zone.index });
        if (slots.length >= n) break;
      }
    }
  }
  return slots.slice(0, n);
}

/** Next live join: put into the least-filled garage col zone. */
function garageLiveSpawnSlot() {
  const zones = garageEnabledColPolys();
  if (!zones.length) return null;
  const counts = zones.map(() => 0);
  for (const o of listPartyCharacters()) {
    const slot = Number(o.userData?.garageColSlot);
    const ziFromFlag = zones.findIndex((z) => z.index === slot);
    if (ziFromFlag >= 0) {
      counts[ziFromFlag] += 1;
      continue;
    }
    const fx = o.position.x;
    const fz = o.position.z + FEET_NUDGE_Z;
    for (let zi = 0; zi < zones.length; zi++) {
      if (pointInPoly(fx, fz, zones[zi].pts)) {
        counts[zi] += 1;
        break;
      }
    }
  }
  const order = counts
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c - b.c || a.i - b.i);
  for (const { i: bestZi } of order) {
    const part = sampleSlotsInPoly(zones[bestZi].pts, 1, {
      gap: 20,
      edgePad: 14,
    });
    if (part.length) {
      return { x: part[0].x, z: part[0].z, colSlot: zones[bestZi].index };
    }
    const c = polyCentroid(zones[bestZi].pts);
    if (c && pointInPoly(c.x, c.z, zones[bestZi].pts)) {
      return { x: c.x, z: c.z, colSlot: zones[bestZi].index };
    }
  }
  // Absolute fallback: first zone centroid
  const c = polyCentroid(zones[0].pts);
  if (!c) return null;
  return { x: c.x, z: c.z, colSlot: zones[0].index };
}

function actorInsideAnyGarageCol(obj) {
  if (!obj) return false;
  const fx = obj.position.x;
  const fz = obj.position.z + FEET_NUDGE_Z;
  for (const z of garageEnabledColPolys()) {
    if (pointInPoly(fx, fz, z.pts)) return true;
  }
  return false;
}

/** Mesh anchor from feet XZ (sprites sit south of feet via FEET_NUDGE_Z). */
function meshFromFeet(fx, fz) {
  return { x: fx, z: fz - FEET_NUDGE_Z };
}

/** Thin garage bands can't use full NPC radius — corners become dead zones. */
function garageColContainmentInset(radius = NPC_WALK_RADIUS) {
  return Math.min(4, Math.max(2, (radius || NPC_WALK_RADIUS) * 0.2));
}

/** Garage col that owns this actor (flag, else feet-in-poly). */
function garageColZoneFor(obj) {
  const zones = garageEnabledColPolys();
  if (!zones.length || !obj) return null;
  const flag = Number(obj.userData?.garageColSlot);
  const byFlag = zones.find((z) => z.index === flag);
  if (byFlag) return byFlag;
  const fx = obj.position.x;
  const fz = obj.position.z + FEET_NUDGE_Z;
  return zones.find((z) => pointInPoly(fx, fz, z.pts)) || null;
}

/** Pull feet into the walkable interior of their garage col (unstick corners). */
function pullFeetIntoGarageCol(obj) {
  if (!isGarageScene() || !obj) return false;
  const zone = garageColZoneFor(obj) || garageEnabledColPolys()[0];
  if (!zone?.pts?.length) return false;
  const inset = garageColContainmentInset(NPC_WALK_RADIUS) + 6;
  let fx = obj.position.x;
  let fz = obj.position.z + FEET_NUDGE_Z;
  const ok =
    pointInPoly(fx, fz, zone.pts) && distToPolyEdge(fx, fz, zone.pts) >= inset;
  if (ok) {
    obj.userData.garageColSlot = zone.index;
    return false;
  }
  const c = polyCentroid(zone.pts);
  if (!c) return false;
  // Prefer centroid; if still tight, walk a bit more toward center
  fx = c.x;
  fz = c.z;
  if (!(pointInPoly(fx, fz, zone.pts) && distToPolyEdge(fx, fz, zone.pts) >= 2)) {
    return false;
  }
  const mesh = meshFromFeet(fx, fz);
  obj.position.set(mesh.x, 0, mesh.z);
  obj.userData.spawnX = mesh.x;
  obj.userData.spawnZ = mesh.z;
  obj.userData.garageColSlot = zone.index;
  syncDepth(obj);
  return true;
}

/** Snap character into a garage walk col if standing outside. */
function ensureActorInsideGarageCol(obj) {
  if (!isGarageScene() || !obj?.userData) return false;
  // Feet may sit outside thin bands even when mesh looks "in" — always unstick
  if (actorInsideAnyGarageCol(obj)) {
    return pullFeetIntoGarageCol(obj);
  }
  const slot =
    garageLiveSpawnSlot() ||
    (() => {
      const zones = garageEnabledColPolys();
      if (!zones.length) return null;
      const c = polyCentroid(zones[0].pts);
      return c ? { x: c.x, z: c.z, colSlot: zones[0].index } : null;
    })();
  if (!slot) return false;
  const mesh = meshFromFeet(slot.x, slot.z);
  obj.position.set(mesh.x, 0, mesh.z);
  obj.userData.spawnX = mesh.x;
  obj.userData.spawnZ = mesh.z;
  obj.userData.garageColSlot = slot.colSlot;
  // Do not set formationSlot — that pins actors every frame (truth-dare seats)
  pullFeetIntoGarageCol(obj);
  syncDepth(obj);
  return true;
}
function isRedLightScene(id = activeSceneId) {
  return id === "red_light_green_light";
}
function isFootballScene(id = activeSceneId) {
  return id === "football";
}
function isTennisScene(id = activeSceneId) {
  return id === "tennis";
}
function isCampScene(id = activeSceneId) {
  return id === "camp";
}
function isTruthDareScene(id = activeSceneId) {
  return id === "dogrulukmu_cesaretmi";
}

/** Bottom pixel marquee — commands (all scenes). */
/** Character movement / pose — no scene admin. */
const HELP_TICKER_MOVE = [
  "HAREKET",
  "/ileri 3",
  "/geri 3",
  "/saga 3",
  "/sola 3",
  "/3 ileri",
  "/zipla",
  "/otur",
  "/dans",
  "/bin",
  "/dur",
].join("  ·  ");

/** Join / play — player-facing only. */
const HELP_TICKER_GAME = [
  "OYUN",
  "/katil",
  "/ayril",
  "/oyna",
].join("  ·  ");

/** Scene votes — full names, no /dc /rl /nc. */
const HELP_TICKER_SCENE = [
  "SAHNE",
  "/cadde",
  "/garage",
  "/tenis",
  "/dogrulukcesaret",
  "/kirmiziisik",
  "/gecekulubu",
  "/kamp",
].join("  ·  ");

/** Scene-specific tip marquee (top). Missing → tip row hidden. */
const HELP_TICKER_TIPS = {
  // street: no tip row — only HAREKET / OYUN / SAHNE
  tennis:
    "/likeA /likeB → koşu  ·  /hediyeA /hediyeB → sert vuruş  ·  /oyna → maç  ·  tribün: /dans /dur",
  red_light_green_light:
    "/oyna → başla  ·  /ileri 3 → kuyruk  ·  yeşilde yürür  ·  kırmızıda /dur",
  dogrulukmu_cesaretmi:
    "Cevap sohbet yaz  ·  /dans /otur /dur",
  night_club_inside:
    "/dans  ·  /katil  ·  /otur /dur",
  camp:
    "/oyna → ateşin etrafında otur  ·  en fazla 20  ·  /dur ayağa kalkar",
};

/** Same visual scroll speed for every row (px/s), duration scales with text length. */
const HELP_TICKER_PX_PER_SEC = 52;

function fillHelpTickerTexts(rowEl, text) {
  if (!rowEl) return;
  const spans = rowEl.querySelectorAll(".help-ticker-text");
  const chunk = `${text}  ·  `;
  for (const sp of spans) sp.textContent = chunk;
}

function applyHelpTickerSpeed(rowEl) {
  if (!rowEl || rowEl.classList.contains("hidden")) return;
  const track = rowEl.querySelector(".help-ticker-track");
  if (!track) return;
  const loopPx = track.scrollWidth / 2;
  if (!(loopPx > 0)) return;
  track.style.animationDuration = `${Math.max(8, loopPx / HELP_TICKER_PX_PER_SEC)}s`;
}

function syncHelpTickerSpeeds() {
  applyHelpTickerSpeed(document.getElementById("help-ticker-tip"));
  applyHelpTickerSpeed(document.getElementById("help-ticker-move"));
  applyHelpTickerSpeed(document.getElementById("help-ticker-game"));
  applyHelpTickerSpeed(document.getElementById("help-ticker-scene"));
}

function syncHelpTicker(sceneId = activeSceneId) {
  const tipRow = document.getElementById("help-ticker-tip");
  const moveRow = document.getElementById("help-ticker-move");
  const gameRow = document.getElementById("help-ticker-game");
  const sceneRow = document.getElementById("help-ticker-scene");
  if (moveRow) fillHelpTickerTexts(moveRow, HELP_TICKER_MOVE);
  if (gameRow) fillHelpTickerTexts(gameRow, HELP_TICKER_GAME);
  if (sceneRow) fillHelpTickerTexts(sceneRow, HELP_TICKER_SCENE);
  const tip = sceneId ? HELP_TICKER_TIPS[sceneId] : null;
  if (tipRow) {
    if (tip) {
      tipRow.classList.remove("hidden");
      fillHelpTickerTexts(tipRow, tip);
    } else {
      tipRow.classList.add("hidden");
    }
  }
  requestAnimationFrame(() => {
    syncHelpTickerSpeeds();
    syncInspectorClearance();
    if (camera && renderer) {
      refreshZoneEditCover();
      resize();
    }
  });
}

window.addEventListener("resize", () => {
  requestAnimationFrame(() => {
    syncHelpTickerSpeeds();
    syncInspectorClearance();
  });
});
/** After lineup: stay on seat/row — chat + /dance /jump /sit only. */
function isTruthDarePositionLocked(obj) {
  if (!truthDareActive || !isTruthDareScene()) return false;
  if (!obj?.userData) return false;
  return !!obj.userData.formationSlot && !obj.userData.formationMove;
}
/** Football / tennis — walkZone, top-layer actors, soft push. */
function isPlayfieldScene(id = activeSceneId) {
  return isFootballScene(id) || isTennisScene(id);
}
/** Scenes with shared walkZone (chars + ball bounce). Garage uses object cols only. */
function isWalkZoneScene(id = activeSceneId) {
  return (
    isStreetLikeScene(id) ||
    isRedLightScene(id) ||
    isPlayfieldScene(id) ||
    isCampScene(id)
  );
}
/** Crowd spawn buttons: street family + night club + garage + camp. */
function isCrowdScene(id = activeSceneId) {
  return (
    isStreetLikeScene(id) ||
    isNightClubScene(id) ||
    isGarageScene(id) ||
    isCampScene(id)
  );
}

/** Street + doğrulukmu: play tracks back-to-back, then loop. */
const STREET_BGM_FILES = ["pixel-peace.mp3", "faded-pixel-heart.mp3"];
const CAMP_BGM_FILE = "camp-music.mp3";
let streetBgmAudio = null;
let streetBgmIndex = 0;
let streetBgmWanted = false;
let streetBgmUnlockBound = false;
let campBgmAudio = null;
let campBgmWanted = false;
let campBgmUnlockBound = false;

function streetBgmTrackUrl(file) {
  return new URL(`./audio/${file}`, import.meta.url).href;
}

function stopStreetBgm({ resetIndex = true } = {}) {
  streetBgmWanted = false;
  if (streetBgmAudio) {
    streetBgmAudio.onended = null;
    try {
      streetBgmAudio.pause();
    } catch {
      /* */
    }
    streetBgmAudio.removeAttribute("src");
    streetBgmAudio.load();
    streetBgmAudio = null;
  }
  if (resetIndex) streetBgmIndex = 0;
}

function stopCampBgm() {
  campBgmWanted = false;
  if (!campBgmAudio) return;
  campBgmAudio.onended = null;
  try {
    campBgmAudio.pause();
  } catch {
    /* */
  }
  campBgmAudio.removeAttribute("src");
  campBgmAudio.load();
  campBgmAudio = null;
}

function ensureStreetBgmUnlock() {
  if (streetBgmUnlockBound) return;
  streetBgmUnlockBound = true;
  const resume = () => {
    if (streetBgmWanted) playStreetBgmAt(streetBgmIndex);
  };
  window.addEventListener("pointerdown", resume, { once: true, capture: true });
  window.addEventListener("keydown", resume, { once: true, capture: true });
}

function ensureCampBgmUnlock() {
  if (campBgmUnlockBound) return;
  campBgmUnlockBound = true;
  const resume = () => {
    if (campBgmWanted) playCampBgm();
  };
  window.addEventListener("pointerdown", resume, { once: true, capture: true });
  window.addEventListener("keydown", resume, { once: true, capture: true });
}

function playStreetBgmAt(index) {
  if (!streetBgmWanted || !STREET_BGM_FILES.length) return;
  const n = STREET_BGM_FILES.length;
  streetBgmIndex = ((index % n) + n) % n;
  const url = streetBgmTrackUrl(STREET_BGM_FILES[streetBgmIndex]);
  if (!streetBgmAudio) {
    streetBgmAudio = new Audio();
    streetBgmAudio.preload = "auto";
    streetBgmAudio.volume = 0.42;
  }
  streetBgmAudio.onended = () => playStreetBgmAt(streetBgmIndex + 1);
  streetBgmAudio.src = url;
  streetBgmAudio.currentTime = 0;
  const p = streetBgmAudio.play();
  if (p?.catch) {
    p.catch(() => ensureStreetBgmUnlock());
  }
}

function playCampBgm() {
  if (!campBgmWanted) return;
  if (!campBgmAudio) {
    campBgmAudio = new Audio();
    campBgmAudio.preload = "auto";
    campBgmAudio.volume = 0.42;
    campBgmAudio.loop = true;
    campBgmAudio.src = streetBgmTrackUrl(CAMP_BGM_FILE);
  }
  if (!campBgmAudio.paused) return;
  const p = campBgmAudio.play();
  if (p?.catch) {
    p.catch(() => ensureCampBgmUnlock());
  }
}

/** Street playlist stays as it was. Camp has its own loop and never shares that player. */
function syncStreetBgm() {
  if (isStreetLikeScene()) {
    stopCampBgm();
    streetBgmWanted = true;
    if (streetBgmAudio && !streetBgmAudio.paused) return;
    playStreetBgmAt(streetBgmIndex);
    return;
  }
  if (isCampScene()) {
    stopStreetBgm({ resetIndex: true });
    campBgmWanted = true;
    playCampBgm();
    return;
  }
  stopStreetBgm({ resetIndex: true });
  stopCampBgm();
}
/** @type {{ id: string, label?: string, file?: string }[]} */
let sceneCatalog = [];
const sceneCopyBtn = document.getElementById("scene-copy");
const sceneLoadBtn = document.getElementById("scene-load");
const sceneClearBtn = document.getElementById("scene-clear");
const sceneSlotsEl = document.getElementById("scene-slots");
const sceneModal = document.getElementById("scene-modal");
const sceneJsonEl = document.getElementById("scene-json");
const sceneModalCancel = document.getElementById("scene-modal-cancel");
const sceneModalApply = document.getElementById("scene-modal-apply");
const truthDareCrowdEl = document.getElementById("truth-dare-crowd");
const tennisLiveSimEl = document.getElementById("tennis-live-sim");
const tennisLiveStatsEl = document.getElementById("tennis-live-stats");
const tennisScoreboardEl = document.getElementById("tennis-scoreboard");
/** TikTok like/gift sim for tennis 2v2 — likes + gift count per team. */
const tennisLive = {
  a: { likes: 0, gifts: 0, power: 0 },
  b: { likes: 0, gifts: 0, power: 0 },
};
const TENNIS_LIKE_POWER = 1;
const TENNIS_GIFT_POWER = 12;
/** 0 | 2 | 4 — random cast size on tennis court */
let tennisCastCount = 0;
/** After /play lineup on tennis court. */
let tennisPlayLinedUp = false;
/** True from the moment /play starts until post-match reset (blocks re-/play mid-await). */
let tennisMatchActive = false;
/** Match finished (winner dance / reset pending). */
let tennisMatchOver = false;
let tennisMatchEnding = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let tennisMatchEndTimer = null;
/** Bumps when scoring fans start/stop dance so stale timeouts don't clobber. */
let tennisFanDanceGen = 0;
/** @type {ReturnType<typeof setTimeout> | null} */
let tennisFanDanceTimer = null;
/** Delay before ball teleports to serve after a point. */
/** @type {ReturnType<typeof setTimeout> | null} */
let tennisPointResetTimer = null;
/** Last court NPCs + fans for “aynı karakterler” restart. */
let tennisMatchRoster = null;
const TENNIS_WIN_SCORE = 10;
/** NPC AI retarget clock */
let tennisAiAcc = 0;
/** Gift/hard-hit aura following the tennis ball. */
let tennisGiftFx = null;
/**
 * Tennis rally rules: ball stays in court walkZone;
 * 2 bounces in one team zone OR 2 bounces while outside A∪B → point.
 */
const tennisRally = {
  zone: null, // 'a' | 'b' | null (out of team zones)
  zoneBounces: 0,
  outBounces: 0,
  lastHitTeam: null,
  wasFast: false,
  scoreA: 0,
  scoreB: 0,
  lockUntil: 0,
  /** Blocks instant back-and-forth volleys at the net */
  hitLockUntil: 0,
  /** Gift: next successful hit by this team is hard ('a'|'b'|null) */
  hardHitTeam: null,
  /** After 1st bounce: no swing until this time (ms) — lets 2nd-bounce points happen */
  postBounceHitAfter: 0,
  /** True from 2nd bounce / point until serve reset — no more swings */
  pointDead: false,
};
const redLightCastEl = document.getElementById("red-light-cast");
const TRUTH_DARE_CROWD_COUNTS = [5, 10, 15, 20, 30, 40, 50];
const RED_LIGHT_CAST_MAX = 10;
/** @type {Map<object, { x: number, z: number, dir: string, sitting: boolean, isPlayer: boolean }>} */
let truthDareSnapshot = new Map();
let truthDareActive = false;
let truthDareCrowdCount = 0;
/** Desired cast size on red_light (Main + NPCs), 1–10. */
let redLightCastCount = 0;
/** dog_3 counter game (red_light_green_light). */
const RED_LIGHT_COUNT_MIN = 2;
const RED_LIGHT_COUNT_MAX = 5;
const RED_LIGHT_COUNT_BEAT = 1.05;
const RED_LIGHT_WATCH_SEC = 3;
const RED_LIGHT_MOVE_EPS = 10;
/** @type {{
 *   active: boolean,
 *   pendingStart: boolean,
 *   phase: 'idle'|'counting'|'watching',
 *   countNum: number,
 *   phaseT: number,
 *   cornerI: number,
 *   dogKey: string|null,
 *   entranceGen: number,
 *   pendingSince: number,
 *   settleAcc: number,
 *   entranceExpect: number,
 *   entranceArrived: number,
 *   minStartAt: number,
 * }} */
const redLightGame = {
  active: false,
  pendingStart: false,
  phase: "idle",
  countNum: RED_LIGHT_COUNT_MIN,
  phaseT: 0,
  cornerI: 0,
  dogKey: null,
  entranceGen: 0,
  pendingSince: 0,
  settleAcc: 0,
  entranceExpect: 0,
  entranceArrived: 0,
  minStartAt: 0,
};
const RED_LIGHT_SETTLE_HOLD = 0.35;
const RED_LIGHT_FORCE_START = 6;
const RED_LIGHT_MIN_LINEUP_SEC = 1.25;

function randomRedLightCount() {
  const lo = RED_LIGHT_COUNT_MIN;
  const hi = RED_LIGHT_COUNT_MAX;
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}
const TRUTH_DARE_RUN_SPEED = 190;
const TRUTH_DARE_WALK_SPEED = 110;
const TRUTH_DARE_ROW_SIZE = 8;
const TRUTH_DARE_ROW_GAP_Z = 48;
const TRUTH_DARE_COL_GAP_X = 44;
const TRUTH_DARE_FRONT_Z = 200;
/** Fixed playable frame center for 9:16 (camera does not follow the player). */
const MAP_VIEW = { x: 0, z: 200 };
const BG_PRESETS = {
  grass: {
    clear: 0x1a2220,
    fogNear: 1100,
    fogFar: 2600,
    plaza: 0x3a4a3c,
  },
  black: {
    // R11 G13 B42 — deep navy (shown as Lacivert in UI)
    clear: 0x0b0d2a,
    fogNear: 1400,
    fogFar: 3200,
    plaza: 0x0b0d2a,
  },
};
const inspLabel = document.getElementById("insp-label");
const inspX = document.getElementById("insp-x");
const inspZ = document.getElementById("insp-z");
const inspScale = document.getElementById("insp-scale");
const inspScaleVal = document.getElementById("insp-scale-val");
const inspDirs = document.getElementById("insp-dirs");
const inspDance = document.getElementById("insp-dance");
const inspDelete = document.getElementById("insp-delete");
const inspCol = document.getElementById("insp-col");
const inspColOn = document.getElementById("insp-col-on");
const inspColReset = document.getElementById("insp-col-reset");
/** Free position of #inspector after first drag (px, relative to #stage parent). */
let inspPos = /** @type {{ left: number, top: number } | null} */ (null);

function inspParentSize() {
  const parent = inspector?.parentElement;
  return {
    w: parent?.clientWidth || window.innerWidth,
    h: parent?.clientHeight || window.innerHeight,
  };
}

function clampInspPos(left, top) {
  const { w: pw, h: ph } = inspParentSize();
  const panelW = inspector?.offsetWidth || 0;
  const panelH = inspector?.offsetHeight || 0;
  const pad = 8;
  return {
    left: Math.max(pad, Math.min(pw - panelW - pad, left)),
    top: Math.max(pad, Math.min(ph - panelH - pad, top)),
  };
}

/** Keep the direction pad above the help marquee (bottom row is sol aşağı). */
function syncInspectorClearance() {
  if (!inspector || inspPos) return;
  const ticker = document.getElementById("help-ticker");
  const h = ticker?.offsetHeight || 0;
  inspector.style.setProperty("--insp-bottom", `${Math.max(64, h + 10)}px`);
}

function applyInspPos(left, top) {
  if (!inspector) return;
  inspPos = clampInspPos(left, top);
  inspector.classList.add("insp-moved");
  inspector.style.setProperty("--insp-left", `${inspPos.left}px`);
  inspector.style.setProperty("--insp-top", `${inspPos.top}px`);
  inspector.style.setProperty("--insp-bottom", "auto");
  inspector.style.setProperty("--insp-transform", "none");
}

inspLabel?.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !inspector) return;
  e.preventDefault();
  e.stopPropagation();
  inspLabel.setPointerCapture(e.pointerId);
  inspector.classList.add("insp-dragging");
  const rect = inspector.getBoundingClientRect();
  const parent = inspector.parentElement?.getBoundingClientRect();
  const originLeft = rect.left - (parent?.left || 0);
  const originTop = rect.top - (parent?.top || 0);
  // Switch to top/left coords on first drag (leave centered bottom layout)
  if (!inspPos) applyInspPos(originLeft, originTop);
  const startX = e.clientX;
  const startY = e.clientY;
  const fromLeft = inspPos.left;
  const fromTop = inspPos.top;
  const onMove = (ev) => {
    applyInspPos(fromLeft + (ev.clientX - startX), fromTop + (ev.clientY - startY));
  };
  const onUp = (ev) => {
    try {
      inspLabel.releasePointerCapture(ev.pointerId);
    } catch {
      /* */
    }
    inspector.classList.remove("insp-dragging");
    inspLabel.removeEventListener("pointermove", onMove);
    inspLabel.removeEventListener("pointerup", onUp);
    inspLabel.removeEventListener("pointercancel", onUp);
  };
  inspLabel.addEventListener("pointermove", onMove);
  inspLabel.addEventListener("pointerup", onUp);
  inspLabel.addEventListener("pointercancel", onUp);
});

window.addEventListener("resize", () => {
  if (inspPos && inspector && !inspector.classList.contains("hidden")) {
    applyInspPos(inspPos.left, inspPos.top);
  }
});

/**
 * Street gather from scene JSON `player` — garage exits walk here.
 * Fixed until the scene is reloaded; does not follow Main while he moves.
 */
let streetGatherTarget = { x: -0.33, z: 188.96 };

const dragGhost = document.getElementById("drag-ghost");
/** @type {THREE.Group | null} */
let colGizmo = null;
const COL_GIZMO_COLOR = 0x5ec8ff;
const COL_HANDLE_HIT_R = 28;
const COL_MAX_PTS = 16;
/** Street walk zone can use more vertices than night_club. */
const STREET_WALK_MAX_PTS = 32;
/** @type {{ obj?: THREE.Object3D, street?: boolean, index: number, from: any } | null} */
let colCornerDrag = null;

let player = null;
let lastTs = performance.now();
/** Tennis hit windows follow this clock so a slow OBS frame cannot skip the swing. */
let gameNow = 0;
let selected = null;
/** @type {THREE.Object3D | null} */
let selectionOutline = null;
const SELECT_OUTLINE_COLOR = 0x3ddc6a;
let catalogItemById = new Map();
let placing = null; // catalog item while dragging from palette
/** @type {{ x:number, z:number } | null} */
let dragFrom = null;
/** Short tap on court during tennis /play → hit ball */
let tennisTapPtr = null;
/** @type {{ undo:()=>void, discard?:()=>void }[]} */
const undoStack = [];
const UNDO_MAX = 60;
/** @type {THREE.Object3D | null} */
let occupiedVehicle = null;
let nearbyVehicle = null;
/** @type {THREE.Object3D | null} */
let occupiedSkateboard = null;
let nearbySkateboard = null;
/** @type {THREE.Object3D | null} */
let companion = null;
const texCache = new Map(); // url -> Promise<Texture>

/** Max distance from car body edge to show E (world units). */
const VEHICLE_ENTER_PAD = 36;

const FACE_VEC = {
  south: [0, 1],
  north: [0, -1],
  east: [1, 0],
  west: [-1, 0],
  "south-east": [Math.SQRT1_2, Math.SQRT1_2],
  "north-east": [Math.SQRT1_2, -Math.SQRT1_2],
  "south-west": [-Math.SQRT1_2, Math.SQRT1_2],
  "north-west": [-Math.SQRT1_2, -Math.SQRT1_2],
};
const DRIVE_SPEED = 240;
const DRIVE_BOOST = 340;
const COMPANION_PATH = "assets/props/smallAnimals/dog/32x32/default";
/** World units behind Main — was 38/52 stop/start, spawn/target ~40–42. */
const COMPANION_FOLLOW_STOP = 24;
const COMPANION_FOLLOW_START = 36;
const COMPANION_OFFSET = 26;
const COMPANION_SPEED = 105;

const renderer = new THREE.WebGLRenderer({
  antialias: false,
  alpha: false,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(BG_PRESETS[bgMode].clear, 1);
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(
  BG_PRESETS[bgMode].clear,
  BG_PRESETS[bgMode].fogNear,
  BG_PRESETS[bgMode].fogFar,
);

let aspect = 1;
const frustum = 420;
const camera = new THREE.OrthographicCamera(
  -frustum,
  frustum,
  frustum,
  -frustum,
  0.1,
  5000,
);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 0, 120);
controls.minPolarAngle = Math.PI * 0.28;
controls.maxPolarAngle = Math.PI * 0.42;
controls.minZoom = 0.25;
controls.maxZoom = 5;
controls.mouseButtons = {
  LEFT: THREE.MOUSE.PAN,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.ROTATE,
};

function placeCamera(target = controls.target) {
  camera.position.set(
    target.x + CAM_OFFSET.x,
    target.y + CAM_OFFSET.y,
    target.z + CAM_OFFSET.z,
  );
  camera.lookAt(target);
  controls.update();
}
placeCamera();
scene.add(new THREE.AmbientLight(0xffffff, 1));

function makeGroundTexture() {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const tile = 8;
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      g.fillStyle = ((x + y) / tile) % 2 === 0 ? "#2a3830" : "#24312a";
      g.fillRect(x, y, tile, tile);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(28, 28);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const grassGroundTex = makeGroundTexture();
const grassGroundMat = new THREE.MeshBasicMaterial({ map: grassGroundTex });
const blackGroundMat = new THREE.MeshBasicMaterial({ color: 0x0b0d2a });
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(3600, 3600),
  bgMode === "black" ? blackGroundMat : grassGroundMat,
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const plaza = new THREE.Mesh(
  new THREE.PlaneGeometry(520, 220),
  new THREE.MeshBasicMaterial({ color: BG_PRESETS[bgMode].plaza }),
);
plaza.rotation.x = -Math.PI / 2;
plaza.position.set(0, 0.05, 200);
scene.add(plaza);

function applyBackgroundMode(mode) {
  bgMode = mode === "black" ? "black" : "grass";
  try {
    localStorage.setItem(BG_STORAGE_KEY, bgMode);
  } catch {
    /* */
  }
  const preset = BG_PRESETS[bgMode];
  renderer.setClearColor(preset.clear, 1);
  if (scene.fog) {
    scene.fog.color.setHex(preset.clear);
    scene.fog.near = preset.fogNear;
    scene.fog.far = preset.fogFar;
  }
  ground.material = bgMode === "black" ? blackGroundMat : grassGroundMat;
  plaza.material.color.setHex(preset.plaza);
  stageEl?.classList.toggle("bg-black", bgMode === "black");
  bgToggle?.querySelectorAll("button[data-bg]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-bg") === bgMode);
  });
}

function setCampDarken(value, { persist = true } = {}) {
  const n = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  campDarken = isCampScene() ? n : 0;
  const panel = document.getElementById("camp-darken-control");
  if (panel) panel.classList.toggle("hidden", !isCampScene());
  const range = document.getElementById("camp-darken-range");
  const label = document.getElementById("camp-darken-val");
  if (range && document.activeElement !== range) range.value = String(campDarken);
  if (label) label.textContent = String(campDarken);
  syncCampLightUi();
  if (persist && isCampScene() && !sceneLoading) schedulePersistScene();
}

function newCampLightId() {
  return `light-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
}

function normalizeCampLight(raw) {
  return {
    id: String(raw?.id || newCampLightId()),
    x: Number(raw?.x) || 0,
    z: Number.isFinite(Number(raw?.z)) ? Number(raw.z) : 200,
    radius: Math.max(40, Math.min(360, Number(raw?.radius) || 110)),
    strength: Math.max(0, Math.min(100, Math.round(Number(raw?.strength) ?? 90))),
  };
}

function selectedCampLight() {
  return campLights.find((l) => l.id === selectedCampLightId) || null;
}

function syncCampLightUi() {
  const edit = document.getElementById("camp-light-edit");
  const light = isCampScene() ? selectedCampLight() : null;
  if (edit) edit.classList.toggle("hidden", !light);
  if (!light) return;
  const radius = document.getElementById("camp-light-radius");
  const radiusVal = document.getElementById("camp-light-radius-val");
  const strength = document.getElementById("camp-light-strength");
  const strengthVal = document.getElementById("camp-light-strength-val");
  if (radius && document.activeElement !== radius) radius.value = String(light.radius);
  if (radiusVal) radiusVal.textContent = String(Math.round(light.radius));
  if (strength && document.activeElement !== strength) strength.value = String(light.strength);
  if (strengthVal) strengthVal.textContent = String(light.strength);
}

function addCampLight() {
  if (!isCampScene()) return;
  selectObject(null);
  const light = normalizeCampLight({ x: 0, z: 210, radius: 110, strength: 90 });
  campLights.push(light);
  selectedCampLightId = light.id;
  syncCampLightUi();
  if (!sceneLoading) schedulePersistScene();
  statusEl.textContent = "Işık eklendi · aydınlık dairenin kenarından sürükle";
}

function deleteSelectedCampLight() {
  const light = selectedCampLight();
  if (!light) return;
  campLights = campLights.filter((l) => l.id !== light.id);
  selectedCampLightId = null;
  syncCampLightUi();
  schedulePersistScene();
  statusEl.textContent = "Işık silindi";
}

const _lightProj = new THREE.Vector3();

function campLightScreen(light, width, height) {
  _lightProj.set(light.x, 0, light.z).project(camera);
  const cx = (_lightProj.x * 0.5 + 0.5) * width;
  const cy = (-_lightProj.y * 0.5 + 0.5) * height;
  _lightProj.set(light.x + light.radius, 0, light.z).project(camera);
  const ex = (_lightProj.x * 0.5 + 0.5) * width;
  const ey = (-_lightProj.y * 0.5 + 0.5) * height;
  return { x: cx, y: cy, r: Math.max(12, Math.hypot(ex - cx, ey - cy)) };
}

function campEditorOpen() {
  return !document.getElementById("layout")?.classList.contains("ui-chrome-hidden");
}

function campLightAtClient(clientX, clientY) {
  if (!isCampScene() || !campEditorOpen() || !campLights.length || !renderer) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  let best = null;
  let bestBand = Infinity;
  for (const light of campLights) {
    const s = campLightScreen(light, rect.width, rect.height);
    const band = Math.abs(Math.hypot(x - s.x, y - s.y) - s.r);
    if (band <= 18 && band < bestBand) {
      best = light;
      bestBand = band;
    }
  }
  return best;
}

function drawCampDarken() {
  const veil = document.getElementById("camp-darken");
  if (!(veil instanceof HTMLCanvasElement)) return;
  const show = isCampScene() && campDarken > 0;
  veil.classList.toggle("hidden", !show);
  if (!show) return;
  const appEl = document.getElementById("app");
  const w = Math.max(1, veil.clientWidth || appEl?.clientWidth || 1);
  const h = Math.max(1, veil.clientHeight || appEl?.clientHeight || 1);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pw = Math.floor(w * dpr);
  const ph = Math.floor(h * dpr);
  if (veil.width !== pw || veil.height !== ph) {
    veil.width = pw;
    veil.height = ph;
  }
  const ctx = veil.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (campDarken > 0) {
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#070b18";
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "destination-out";
    for (const light of campLights) {
      const s = campLightScreen(light, w, h);
      const a = light.strength / 100;
      const g = ctx.createRadialGradient(s.x, s.y, s.r * 0.12, s.x, s.y, s.r);
      g.addColorStop(0, `rgba(0,0,0,${a})`);
      g.addColorStop(0.5, `rgba(0,0,0,${(a * 0.42).toFixed(3)})`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  veil.style.opacity = String((campDarken / 100) * 0.72);
}

const loader = new THREE.TextureLoader();
const pickables = [];
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const hitPoint = new THREE.Vector3();
let dragging = null;
let dragOffset = new THREE.Vector3();

function syncCameraRig(target = null) {
  if (target) controls.target.set(target.x, 0, target.z);
  camera.position.set(
    controls.target.x + CAM_OFFSET.x,
    controls.target.y + CAM_OFFSET.y,
    controls.target.z + CAM_OFFSET.z,
  );
  camera.lookAt(controls.target);
  controls.update();
}

function setCameraFollowEnabled(on) {
  controls.enablePan = on;
  controls.enableRotate = on;
  controls.enableZoom = on;
  controls.enableDamping = on;
}

function applyViewportMode(mode) {
  viewportMode = mode === "9x16" ? "9x16" : "fill";
  try {
    localStorage.setItem(VP_STORAGE_KEY, viewportMode);
  } catch {
    /* */
  }
  stageEl?.classList.toggle("vp-9x16", viewportMode === "9x16");
  viewportToggle?.querySelectorAll("button[data-vp]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-vp") === viewportMode);
  });
  if (viewportMode === "9x16") {
    // Whole map framed once; player walks inside the fixed 9:16 view (incl. corners).
    setCameraFollowEnabled(false);
    syncCameraRig(MAP_VIEW);
  } else {
    setCameraFollowEnabled(true);
    const p = occupiedVehicle?.position || player?.mesh?.position;
    if (p) syncCameraRig({ x: p.x, z: p.z });
  }
  resize();
}

let zoneEditCover = 0;

function resize() {
  // Soft keyboard / iOS focus-zoom must not reflow the WebGL stage
  if (chatKeyboardOpen) return;
  // Always measure #stage (center column) — never lockedShell, or Menü açılınca
  // canvas full-width kalıp oyun sağa kaymış gibi görünür
  const sw = stageEl?.clientWidth || window.innerWidth;
  const sh = stageEl?.clientHeight || window.innerHeight;
  let w;
  let h;
  if (viewportMode === "9x16") {
    const target = 9 / 16;
    if (sw / Math.max(sh, 1) > target) {
      h = sh;
      w = Math.round(h * target);
    } else {
      w = sw;
      h = Math.round(w / target);
    }
    app.style.width = `${w}px`;
    app.style.height = `${h}px`;
    app.style.left = `${Math.round((sw - w) / 2)}px`;
    app.style.top = `${Math.round((sh - h) / 2)}px`;
    app.style.right = "auto";
    app.style.bottom = "auto";
  } else {
    app.style.width = "";
    app.style.height = "";
    app.style.left = "";
    app.style.top = "";
    app.style.right = "";
    app.style.bottom = "";
    w = app.clientWidth || sw;
    h = app.clientHeight || sh;
  }
  // Walk-zone handles sit on the south edge. Lift the view above the help ticker
  // so the bottom corners can be grabbed.
  const cover = zoneEditCover;
  const viewH = Math.max(64, h - cover);
  aspect = w / viewH;
  camera.left = -frustum * aspect;
  camera.right = frustum * aspect;
  camera.top = frustum;
  camera.bottom = -frustum;
  camera.updateProjectionMatrix();
  renderer.setSize(w, viewH, false);
  renderer.domElement.style.position = "absolute";
  renderer.domElement.style.top = "0";
  renderer.domElement.style.left = "0";
  renderer.domElement.style.width = `${w}px`;
  renderer.domElement.style.height = `${viewH}px`;
  const veil = document.getElementById("camp-darken");
  if (veil) {
    veil.style.bottom = cover ? `${cover}px` : "";
    veil.style.height = cover ? "auto" : "";
  }
}

/** Lift the view above the help marquee while a walk/team zone is being edited. */
function refreshZoneEditCover() {
  let cover = 0;
  if (streetWalkEditOpen || tennisZoneEditTeam) {
    const h = document.getElementById("help-ticker")?.offsetHeight || 0;
    if (h) cover = h + 28;
  }
  zoneEditCover = cover;
}

/** Mobile soft keyboard / iOS focus-zoom — freeze shell px while typing. */
let chatKeyboardOpen = false;
let lockedShell = { w: 0, h: 0 };
/** Snapshot taken on chat focus — restore exactly on blur (ignore mid-keyboard sizes). */
let shellBeforeKeyboard = null;

function applyAppShellSize(w, h) {
  lockedShell = { w: Math.round(w), h: Math.round(h) };
  const root = document.documentElement;
  root.style.setProperty("--app-width", `${lockedShell.w}px`);
  root.style.setProperty("--app-height", `${lockedShell.h}px`);
  // Only pin height against keyboard; width stays 100% so Menü grid can reflow
  if (layoutEl) {
    layoutEl.style.width = "";
    layoutEl.style.height = `${lockedShell.h}px`;
  }
}

function measureAppShell() {
  // Prefer layout viewport; avoid visualViewport (shrinks with keyboard / zoom)
  const w =
    window.screen?.width && window.outerWidth
      ? Math.min(window.innerWidth, document.documentElement.clientWidth || window.innerWidth)
      : document.documentElement.clientWidth || window.innerWidth;
  const h = Math.max(
    window.innerHeight || 0,
    document.documentElement.clientHeight || 0,
  );
  return { w: Math.round(w), h: Math.round(h) };
}

function lockAppShell({ force = false } = {}) {
  if (chatKeyboardOpen && !force) return;
  if (chatKeyboardOpen && force && shellBeforeKeyboard) {
    applyAppShellSize(shellBeforeKeyboard.w, shellBeforeKeyboard.h);
    return;
  }
  const { w, h } = measureAppShell();
  // Same-ish width + height drop ≈ keyboard — keep previous shell
  if (
    !force &&
    lockedShell.h > 0 &&
    Math.abs(w - lockedShell.w) < 60 &&
    h < lockedShell.h * 0.9
  ) {
    return;
  }
  // Width jitter from URL bar / keyboard — keep width stable unless rotate
  if (
    !force &&
    lockedShell.w > 0 &&
    Math.abs(w - lockedShell.w) < 60 &&
    Math.abs(h - lockedShell.h) < 120
  ) {
    return;
  }
  if (
    force ||
    lockedShell.h === 0 ||
    Math.abs(w - lockedShell.w) >= 60 ||
    h >= lockedShell.h
  ) {
    applyAppShellSize(
      Math.abs(w - lockedShell.w) < 60 && lockedShell.w ? lockedShell.w : w,
      Math.abs(w - lockedShell.w) >= 60 ? h : Math.max(h, lockedShell.h || h),
    );
  }
}

function onShellViewportChange() {
  if (chatKeyboardOpen) return;
  lockAppShell({ force: false });
  resize();
}

window.addEventListener("resize", onShellViewportChange);
window.addEventListener("orientationchange", () => {
  chatKeyboardOpen = false;
  shellBeforeKeyboard = null;
  setTimeout(() => {
    lockAppShell({ force: true });
    resize();
  }, 300);
});
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", onShellViewportChange);
  window.visualViewport.addEventListener("scroll", () => {
    // iOS sometimes pans the visual viewport while keyboard is up — pin scroll
    if (!chatKeyboardOpen || !window.visualViewport) return;
    const vv = window.visualViewport;
    if (vv.offsetTop || vv.offsetLeft) {
      window.scrollTo(0, 0);
    }
  });
}
lockAppShell({ force: true });
applyUiChromeHidden(uiChromeHidden);
viewportToggle?.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-vp]");
  if (!btn) return;
  applyViewportMode(btn.getAttribute("data-vp"));
});
bgToggle?.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-bg]");
  if (!btn) return;
  applyBackgroundMode(btn.getAttribute("data-bg"));
});
document.getElementById("camp-darken-range")?.addEventListener("input", (e) => {
  if (!isCampScene()) return;
  setCampDarken(e.target.value);
});
document.getElementById("camp-light-add")?.addEventListener("click", () => {
  addCampLight();
});
document.getElementById("camp-light-radius")?.addEventListener("input", (e) => {
  const light = selectedCampLight();
  if (!light) return;
  light.radius = Math.max(40, Math.min(360, Number(e.target.value) || 110));
  const label = document.getElementById("camp-light-radius-val");
  if (label) label.textContent = String(Math.round(light.radius));
  schedulePersistScene();
});
document.getElementById("camp-light-strength")?.addEventListener("input", (e) => {
  const light = selectedCampLight();
  if (!light) return;
  light.strength = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
  const label = document.getElementById("camp-light-strength-val");
  if (label) label.textContent = String(light.strength);
  schedulePersistScene();
});
document.getElementById("camp-light-delete")?.addEventListener("click", () => {
  deleteSelectedCampLight();
});
colToggle?.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-col]");
  if (!btn) return;
  applyColDebugVisible(btn.getAttribute("data-col") !== "hide");
});
applyBackgroundMode(bgMode);
applyViewportMode(viewportMode);

function makeColRing(radius, x, z, nudgeZ = 0) {
  const ring = new THREE.Group();
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, 0.2, z + nudgeZ);
  const fill = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 40),
    new THREE.MeshBasicMaterial({
      color: 0x3ddc6a,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }),
  );
  const rim = new THREE.Mesh(
    new THREE.RingGeometry(Math.max(1, radius - 1.2), radius + 0.4, 40),
    new THREE.MeshBasicMaterial({
      color: 0x9ef0a8,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
  );
  fill.renderOrder = 99990;
  rim.renderOrder = 99991;
  ring.add(fill, rim);
  ring.userData.skipPick = true;
  return ring;
}

function disposePetColRing() {
  if (!petColRing) return;
  petColRing.parent?.remove(petColRing);
  petColRing.traverse((n) => {
    n.geometry?.dispose?.();
    if (Array.isArray(n.material)) n.material.forEach((m) => m.dispose?.());
    else n.material?.dispose?.();
  });
  petColRing = null;
}

function syncPetColRing() {
  if (!companion || !companion.visible) {
    if (petColRing) petColRing.visible = false;
    return;
  }
  if (!petColRing) {
    petColRing = makeColRing(
      PET_COL_RADIUS,
      companion.position.x,
      companion.position.z,
      PET_FEET_NUDGE_Z,
    );
    scene.add(petColRing);
  }
  petColRing.position.x = companion.position.x;
  petColRing.position.z = companion.position.z + PET_FEET_NUDGE_Z;
  petColRing.position.y = 0.2;
  petColRing.visible = colDebugVisible;
}

function applyColDebugVisible(show) {
  colDebugVisible = !!show;
  try {
    localStorage.setItem(COL_DEBUG_KEY, colDebugVisible ? "show" : "hide");
  } catch {
    /* */
  }
  player?.setColRingEnabled(colDebugVisible);
  if (petColRing) petColRing.visible = colDebugVisible && !!companion?.visible;
  else if (colDebugVisible && companion) syncPetColRing();
  colToggle?.querySelectorAll("button[data-col]").forEach((btn) => {
    const want = btn.getAttribute("data-col") === "show";
    btn.classList.toggle("active", want === colDebugVisible);
  });
}
applyColDebugVisible(colDebugVisible);

function tightTrimTexture(tex, thr = 1) {
  const img = tex.image;
  const src = document.createElement("canvas");
  src.width = img.width;
  src.height = img.height;
  const sg = src.getContext("2d", { willReadFrequently: true });
  sg.drawImage(img, 0, 0);
  const { data, width: w, height: h } = sg.getImageData(0, 0, src.width, src.height);
  let minx = w;
  let miny = h;
  let maxx = -1;
  let maxy = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > thr) {
        if (x < minx) minx = x;
        if (y < miny) miny = y;
        if (x > maxx) maxx = x;
        if (y > maxy) maxy = y;
      }
    }
  }
  if (maxx < 0) return tex;
  minx = Math.max(0, minx - 1);
  miny = Math.max(0, miny - 1);
  maxx = Math.min(w - 1, maxx + 1);
  maxy = Math.min(h - 1, maxy + 1);
  const tw = maxx - minx + 1;
  const th = maxy - miny + 1;
  if (tw === w && th === h && minx === 0 && miny === 0) {
    tex.userData = { alpha: sg.getImageData(0, 0, w, h) };
    return tex;
  }
  const out = document.createElement("canvas");
  out.width = tw;
  out.height = th;
  const og = out.getContext("2d", { willReadFrequently: true });
  og.drawImage(src, minx, miny, tw, th, 0, 0, tw, th);
  const trimmed = new THREE.CanvasTexture(out);
  trimmed.magFilter = THREE.NearestFilter;
  trimmed.minFilter = THREE.NearestFilter;
  trimmed.generateMipmaps = false;
  trimmed.colorSpace = THREE.SRGBColorSpace;
  trimmed.userData = { alpha: og.getImageData(0, 0, tw, th) };
  tex.dispose();
  return trimmed;
}

/** Characters/animals keep native frame canvas (like Main). Tight-trim
 *  per pose changes w×h every frame → sprite looks like it pulses. */
function shouldTightTrimUrl(url) {
  const s = String(url || "");
  if (/\/characters\//i.test(s)) return false;
  if (/\/animals\//i.test(s)) return false;
  if (/footballpitch/i.test(s)) return false;
  return true;
}

function attachAlphaUserData(tex) {
  try {
    const img = tex.image;
    if (!img) return tex;
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    tex.userData = { alpha: g.getImageData(0, 0, c.width, c.height) };
  } catch {
    /* */
  }
  return tex;
}

function pixelTexture(url, opts = {}) {
  const trim = opts.trim != null ? !!opts.trim : shouldTightTrimUrl(url);
  const key = trim ? url : `${url}#notrim`;
  if (texCache.has(key)) return texCache.get(key);
  const p = new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        if (!trim) {
          resolve(attachAlphaUserData(tex));
          return;
        }
        try {
          resolve(tightTrimTexture(tex));
        } catch {
          resolve(tex);
        }
      },
      undefined,
      reject,
    );
  });
  // A blip during a burst of loads must not stick — next try loads again.
  p.catch(() => {
    if (texCache.get(key) === p) texCache.delete(key);
  });
  texCache.set(key, p);
  return p;
}

async function loadAnyTexture(urls) {
  for (const url of urls) {
    try {
      return { tex: await pixelTexture(url), url };
    } catch {
      /* next */
    }
  }
  throw new Error("no texture");
}

/** Higher = preferred when several sprites overlap under the cursor. */
function pickPriority(obj) {
  const d = obj?.userData || {};
  const p = d.path || "";
  let score = obj.renderOrder || 0;
  // Characters / animals / balls always beat courts & cutaway rooms
  if (d.kind === "character" || isAnimalPath(p) || d.companion) score += 1_000_000;
  if (d.ball || isBallPath(p)) score += 900_000;
  if (isVehiclePath(p) || d.vehicle || isSkateboardPath(p)) score += 850_000;
  // Buildings / props above ground tiles (grass always ray-hits under feet)
  if (d.layer === "ground" || d.tileable) score -= 800_000;
  if (/\/buildings\//i.test(p)) score += 100_000;
  if (isInteriorPath(p) || /night_club_inside/i.test(p)) score -= 1_000_000;
  return score;
}

/**
 * Pets are ~32px — court/ground sprites eat mesh raycasts under the cursor.
 * Prefer editable actors whose feet sit near the ground hit.
 */
function pickActorNearGround(gx, gz) {
  let best = null;
  let bestD = Infinity;
  for (const obj of pickables) {
    const d = obj?.userData;
    if (!d?.editable || d.occupied) continue;
    const animal = isAnimalPath(d.path) || !!d.companion;
    const ball = !!d.ball || isBallPath(d.path);
    const char = d.kind === "character";
    if (!animal && !ball && !char) continue;
    const radius = animal ? 52 : ball ? 40 : 44;
    const dist = Math.hypot(gx - obj.position.x, gz - obj.position.z);
    if (dist <= radius && dist < bestD) {
      bestD = dist;
      best = obj;
    }
  }
  return best;
}

function opaqueHits(hits, alphaThr = 8) {
  const out = [];
  for (const hit of hits) {
    const ud = hit.object?.userData;
    // Flat / tileable roads: pick by mesh so drag-move works reliably
    if (ud?.layer === "ground" || ud?.tileable) {
      out.push(hit);
      continue;
    }
    if (!hit.uv) {
      // Sprites sometimes lack UV — still allow pets/chars/balls
      if (isForegroundActor(hit.object) || ud?.ball) out.push(hit);
      continue;
    }
    const map = hit.object.material?.map;
    const data = map?.userData?.alpha;
    if (!data) {
      if (isForegroundActor(hit.object) || ud?.ball) out.push(hit);
      continue;
    }
    const x = Math.min(data.width - 1, Math.max(0, Math.floor(hit.uv.x * data.width)));
    const y = Math.min(
      data.height - 1,
      Math.max(0, Math.floor((1 - hit.uv.y) * data.height)),
    );
    if (data.data[(y * data.width + x) * 4 + 3] > alphaThr) out.push(hit);
  }
  // Match what you see: topmost / character wins over night_club black plate
  out.sort((a, b) => pickPriority(b.object) - pickPriority(a.object));
  return out;
}

/** Cutaway room visual footprint — actors here must draw above the room art. */
function interiorCoverOrder(px, pz) {
  let best = 0;
  for (const room of pickables) {
    const d = room.userData;
    if (!d || !isInteriorPath(d.path)) continue;
    const w = (d.w || 64) * (d.scale || 1);
    const h = (d.h || 64) * (d.scale || 1);
    const bx = room.position.x;
    const bz = room.position.z;
    // Wide zone: full sprite width + most of the cutaway height (incl. north of foot)
    const hw = w * 0.55;
    const zSouth = bz + h * 0.12;
    const zNorth = bz - h * 0.85;
    if (Math.abs(px - bx) > hw || pz > zSouth || pz < zNorth) continue;
    const roomBias = /night_club_inside/i.test(d.path)
      ? -4500
      : isGarageScene() && /parking_garage|huge_empty_parking/i.test(d.path)
        ? -80000
        : -3500;
    const roomOrder = Math.round(bz * 10 + roomBias);
    best = Math.max(best, roomOrder + 200);
  }
  return best;
}

/** Player, pets, placed characters, animals — never under night_club_inside. */
function isForegroundActor(obj) {
  const d = obj?.userData;
  if (!d) return false;
  if (d.controllable || d.companion) return true;
  if (d.kind === "character") return true;
  if (isAnimalPath(d.path)) return true;
  return false;
}

/** red_light / football / tennis: chars / pets / balls draw above courts & buildings. */
function isPlayfieldTopLayer(obj) {
  if (!(isRedLightScene() || isPlayfieldScene()) || !obj?.userData) return false;
  if (isForegroundActor(obj)) return true;
  if (obj.userData.ball || isBallPath(obj.userData.path)) return true;
  return false;
}

/** Garage: chars / pets / vehicles always paint above the parking interior. */
function isGarageTopLayer(obj) {
  if (!isGarageScene() || !obj?.userData) return false;
  if (isForegroundActor(obj)) return true;
  if (isVehicleObj(obj) || isSkateboardObj(obj)) return true;
  return false;
}

/** @deprecated alias — prefer isPlayfieldTopLayer */
function isRedLightTopLayer(obj) {
  return isPlayfieldTopLayer(obj);
}

function syncDepth(obj) {
  const p = obj.userData?.path || "";
  let layerBias = 0;
  if (obj.userData?.layer === "ground") layerBias = -10000;
  // Cutaway rooms stay behind characters / pets / props in the scene
  else if (/night_club_inside/i.test(p)) layerBias = -4500;
  // Garage parking plate always furthest back
  else if (isGarageScene() && isInteriorPath(p)) layerBias = -80000;
  else if (isInteriorPath(p)) layerBias = -3500;
  // Buildings / courts stay visually behind actors on playfields
  else if (
    (isPlayfieldScene() || isRedLightScene()) &&
    /\/buildings\//i.test(p)
  ) {
    layerBias = -2000;
  }

  let order = Math.round(obj.position.z * 10 + layerBias);
  if (isForegroundActor(obj) || (isGarageScene() && isGarageTopLayer(obj))) {
    const cover = interiorCoverOrder(obj.position.x, obj.position.z);
    if (cover) order = Math.max(order, cover);
  }
  // red_light / football: characters + pets + balls above court/props
  if (isPlayfieldTopLayer(obj)) order += 200000;
  // garage: cast + vehicles + pets above parking interior
  if (isGarageTopLayer(obj)) order += 200000;
  // vault/jump: draw player in front of props/cars (sprites ignore depthTest paint order)
  if (
    obj.userData?.controllable &&
    player &&
    (player.busy === "vault" || player.busy === "jump" || player.skating)
  ) {
    order += 90000;
  }
  obj.renderOrder = order;
}

const GARAGE_CHAR_SCALE = 0.75;
const GARAGE_VEHICLE_SCALE = 0.7;

function isGarageDisplayScale(s) {
  return Math.abs(Number(s) - GARAGE_CHAR_SCALE) < 1e-6;
}

/** Non-garage size for traveling cast — never persist the garage 0.75 shrink. */
function partyHomeScaleOf(d) {
  const hs = d?.homeScale != null ? Number(d.homeScale) : NaN;
  if (Number.isFinite(hs) && hs > 0 && !isGarageDisplayScale(hs)) return hs;
  const s = d?.scale != null ? Number(d.scale) : NaN;
  if (Number.isFinite(s) && s > 0 && !isGarageDisplayScale(s)) return s;
  return 1;
}

/** Force garage display size on live/admin/cast (idle/walk keep userData.scale). */
function applyGarageCharacterScale(obj) {
  if (!isGarageScene() || !obj?.userData) return false;
  if (obj.userData.kind !== "character") return false;
  // Never bake 0.75 into homeScale — other scenes must restore to 1 (or true home)
  obj.userData.homeScale = partyHomeScaleOf(obj.userData);
  if (isGarageDisplayScale(obj.userData.scale)) {
    applyScale(obj);
    return false;
  }
  obj.userData.scale = GARAGE_CHAR_SCALE;
  applyScale(obj);
  return true;
}

/** Leaving garage: restore traveling cast to their non-garage size. */
function restoreCharacterHomeScale(obj) {
  if (!obj?.userData || obj.userData.kind !== "character") return false;
  const home = partyHomeScaleOf(obj.userData);
  obj.userData.homeScale = home;
  if (Math.abs(Number(obj.userData.scale) - home) < 1e-6) {
    applyScale(obj);
    return false;
  }
  obj.userData.scale = home;
  applyScale(obj);
  return true;
}

function defaultScale(item) {
  if (item.kind === "object" && item.path.includes("/buildings/")) return BUILDING_SCALE;
  // tuned vs 96px character; E-ride / parked board same scale
  if (isSkateboardPath(item.path)) return 0.7;
  // Garage scene only — smaller cast + vehicles in the parking interior
  if (isGarageScene() && item.kind === "character") return GARAGE_CHAR_SCALE;
  if (isGarageScene() && isVehiclePath(item.path)) return GARAGE_VEHICLE_SCALE;
  // roads / tileable paths — user prefers large default
  if (/\/props\/ground\//i.test(item.path || "")) return 1;
  if (isRoadTileItem(item) || /\/props\/road\//i.test(item.path || "")) return 3;
  if (/americanschoolbus|schoolBus/i.test(item.path || "")) return 1.7;
  if (/\/ambulance\//i.test(item.path || "")) return 1.7;
  if (/boat|ferry/i.test(item.path || "")) return 1.5;
  if (/outdoorPark\/bench|outdoorpark\/bench/i.test(item.path || "")) return 0.8;
  if (/outdoorPark\/table|outdoorpark\/table/i.test(item.path || "")) return 1;
  if (/outdoorPark\/tree|outdoorpark\/tree/i.test(item.path || "")) return 1;
  if (/night_club_inside/i.test(item.path || "")) return 2.8;
  return 1;
}

/** Animals + characters are billboards. Only true floor decals stay flat on ground.
 *  Buildings/vehicles are also billboards: their art is already high-top-down;
 *  laying them flat foreshortens depth and looks horizontally stretched. */
function isAnimalPath(path) {
  return /smallAnimals|smallanimals/i.test(path || "");
}

function usesGroundPlane(item) {
  if (item.kind !== "object") return false;
  const p = item.path || "";
  return /\/props\/road\//i.test(p) || /\/props\/ground\//i.test(p);
}

function isRoadTileItem(item) {
  // Catalog flag OR any flat ground/road path (Shift+ok çoğaltma)
  if (item?.tileable) return true;
  return usesGroundPlane(item);
}

function isTileableObj(obj) {
  const d = obj?.userData;
  if (!d) return false;
  if (d.tileable || d.layer === "ground") return true;
  return /\/props\/(ground|road)\//i.test(d.path || "");
}

/** Snap tileable roads so segments meet edge-to-edge. */
function snapRoadPos(x, z, tileSize = 64) {
  const s = tileSize || 64;
  return {
    x: Math.round(x / s) * s,
    z: Math.round(z / s) * s,
  };
}

function isBallPath(path) {
  return /\/props\/balls\//i.test(path || "");
}

function isVehiclePath(path) {
  return /\/vehicles\//i.test(path || "");
}

function isVehicleObj(obj) {
  return !!(obj?.userData?.vehicle || isVehiclePath(obj?.userData?.path));
}

function isSkateboardPath(path) {
  return /\/skateboard\//i.test(path || "");
}

function isSkateboardObj(obj) {
  return !!(obj?.userData?.skateboard || isSkateboardPath(obj?.userData?.path));
}

function nearestSkateboard(px, pz) {
  let best = null;
  let bestD = Infinity;
  for (const obj of pickables) {
    if (!isSkateboardObj(obj)) continue;
    if (obj === occupiedSkateboard || obj.userData?.rider) continue;
    if (!obj.visible) continue;
    const d = distToFootprint(px, pz, footprintOf(obj));
    if (d < bestD) {
      bestD = d;
      best = obj;
    }
  }
  return best && bestD <= VEHICLE_ENTER_PAD + 24 ? best : null;
}

/** SpriteMaterial.rotation sign so board nose (travel dir) tips “up” on screen. */
const OLLIE_TIP_ROT = {
  east: 0.38,
  west: -0.38,
  south: -0.22,
  north: 0.22,
  "south-east": 0.28,
  "south-west": -0.28,
  "north-east": 0.28,
  "north-west": -0.28,
};

/** Keep board under rider feet (Main or cast — other players). */
function syncSkateboardUnderRider(rider) {
  const board = findSkateRiddenBy(rider);
  if (!board || !rider) return;
  const isMain = rider === player?.mesh;
  if (isMain && !player.skating) return;
  if (!isMain && !rider.userData?.skating) return;
  board.visible = true;
  const dir = (isMain ? player.facing : rider.userData.dir) || board.userData.dir || "";
  const face = FACE_VEC[dir] || FACE_VEC.south;
  const u = isMain ? player.ollieU || 0 : rider.userData.ollieU || 0;
  const lift = Math.sin(Math.PI * u);
  const nose = lift * 5;
  board.position.x = rider.position.x + face[0] * nose;
  board.position.z = rider.position.z + face[1] * nose;
  board.position.y = (rider.position.y || 0) + 0.05 + lift * 3;
  if (dir && board.userData.dir !== dir) applyFacing(board, dir);
  if (board.isSprite) {
    const horiz = dir === "east" || dir === "west";
    board.center.set(0.5, horiz ? -0.07 : -0.02);
  }
  if (board.material) {
    board.material.rotation = lift * (OLLIE_TIP_ROT[dir] || 0);
  }
  syncDepth(board);
  board.renderOrder = (rider.renderOrder || 0) - 20;
}

function syncSkateboardUnderPlayer() {
  if (player?.mesh) syncSkateboardUnderRider(player.mesh);
}

function enterSkateboard(board, rider = player?.mesh) {
  if (!board || !rider || board.userData?.rider) return false;
  const isMain = rider === player?.mesh;
  if (isMain) {
    if (!player || player.skating || player.driving) return false;
    occupiedSkateboard = board;
    nearbySkateboard = null;
    if (board.userData.dir) player.facing = board.userData.dir;
    player.startSkating();
  } else {
    if (rider.userData?.skating || rider.userData?.driving) return false;
    clearNpcScriptMoves(rider);
    rider.userData.skating = true;
    rider.userData.sitting = false;
    rider.userData.dancing = false;
    if (board.userData.dir) {
      rider.userData.dir = board.userData.dir;
      applyFacing(rider, board.userData.dir);
    }
  }
  board.userData.rider = rider;
  board.userData._solidBeforeSkate = !!board.userData.solid;
  board.userData.solid = false;
  board.visible = true;
  rider.position.x = board.position.x;
  rider.position.z = board.position.z;
  rider.position.y = 0;
  if (isMain) player.syncRing(board.position.x, board.position.z);
  syncSkateboardUnderRider(rider);
  if (selected === board) selectObject(null);
  hidePrompt();
  statusEl.textContent = isMain ? "Kaykaydasın" : "Karakter kaykaya bindi";
  return true;
}

function exitSkateboard(rider = player?.mesh) {
  if (!rider) return false;
  const board = findSkateRiddenBy(rider);
  if (!board) return false;
  const isMain = rider === player?.mesh;
  const facing = isMain ? player.facing : rider.userData.dir || "south";
  const face = FACE_VEC[facing] || FACE_VEC.south;
  const side = [-face[1], face[0]];
  board.position.x = rider.position.x;
  board.position.z = rider.position.z;
  board.position.y = 0;
  if (facing) applyFacing(board, facing);
  if (board.isSprite) board.center.set(0.5, 0);
  if (board.material) board.material.rotation = 0;
  board.userData.solid = false;
  board.userData.rider = null;
  board.visible = true;
  syncDepth(board);

  if (isMain) {
    occupiedSkateboard = null;
    player.stopSkating();
  } else {
    rider.userData.skating = false;
    rider.userData.ollieU = 0;
  }

  const pr = isMain ? player.radius || 22 : NPC_WALK_RADIUS;
  const tryOffsets = [
    [side[0] * (pr + 14), side[1] * (pr + 14)],
    [-side[0] * (pr + 14), -side[1] * (pr + 14)],
    [face[0] * (pr + 16), face[1] * (pr + 16)],
    [-face[0] * (pr + 16), -face[1] * (pr + 16)],
  ];
  for (const [ox, oz] of tryOffsets) {
    const nx = board.position.x + ox;
    const nz = board.position.z + oz;
    const clear = isMain
      ? !playerFeetCollidesAtMesh(nx, nz, pr)
      : !actorBlocked(rider, nx, nz + FEET_NUDGE_Z, pr);
    if (clear) {
      rider.position.x = nx;
      rider.position.z = nz;
      if (isMain) {
        player.syncRing(nx, nz);
        if (player.syncDepth) player.syncDepth(player.mesh);
      } else syncDepth(rider);
      break;
    }
  }

  hidePrompt();
  statusEl.textContent = "Hazır";
  return true;
}

function nearestVehicle(px, pz) {
  let best = null;
  let bestD = Infinity;
  for (const obj of pickables) {
    if (!isVehicleObj(obj)) continue;
    if (obj.userData?.traffic) continue;
    if (obj === occupiedVehicle || obj.userData?.driver) continue;
    // distance to car body edge (0 = touching / inside footprint)
    const d = distToFootprint(px, pz, footprintOf(obj));
    if (d < bestD) {
      bestD = d;
      best = obj;
    }
  }
  return best && bestD <= VEHICLE_ENTER_PAD ? best : null;
}

const _promptWorld = new THREE.Vector3();
const _promptNdc = new THREE.Vector3();
const _promptFeetNdc = new THREE.Vector3();
const _camUp = new THREE.Vector3();
/** Label CSS size tracks on-screen sprite height (ref ≈ desktop 9:16). */
const WORLD_LABEL_REF_PX = 118;

function hidePrompt() {
  if (promptEl) promptEl.classList.add("hidden");
}

function hideStaminaBar() {
  if (staminaEl) staminaEl.classList.add("hidden");
}

/** Foot-run stamina bar above player (hidden on skate / vehicle / full+idle). */
function updateStaminaBar() {
  if (!staminaEl || !staminaFillEl || !player?.mesh) {
    hideStaminaBar();
    return;
  }
  if (player.skating || player.driving || occupiedVehicle) {
    hideStaminaBar();
    return;
  }
  const max = player.staminaMax || 100;
  const ratio = Math.max(0, Math.min(1, (player.stamina ?? max) / max));
  const show = player.sprinting || ratio < 0.999;
  if (!show) {
    hideStaminaBar();
    return;
  }
  staminaFillEl.style.width = `${ratio * 100}%`;
  // color: yellow → red as empty
  if (ratio > 0.45) staminaFillEl.style.background = "linear-gradient(90deg, #e0a040, #e8d060)";
  else staminaFillEl.style.background = "linear-gradient(90deg, #c04040, #e07050)";

  camera.updateMatrixWorld(true);
  // Sprite is billboarded: head ≈ feet + camera-up * spriteHeight (not world Y mid-body)
  const h = player.mesh.scale?.y || 96;
  const cy = player.mesh.center?.y ?? 0;
  _camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  _promptWorld.copy(player.mesh.position).addScaledVector(_camUp, h * (1 - cy) + 10);
  _promptNdc.copy(_promptWorld).project(camera);
  if (Math.abs(_promptNdc.x) > 1.35 || Math.abs(_promptNdc.y) > 1.35) {
    hideStaminaBar();
    return;
  }
  const canvasRect = renderer.domElement.getBoundingClientRect();
  const sx = ((_promptNdc.x + 1) / 2) * canvasRect.width + canvasRect.left;
  const sy = ((-_promptNdc.y + 1) / 2) * canvasRect.height + canvasRect.top - 10;
  staminaEl.style.left = `${sx}px`;
  staminaEl.style.top = `${sy}px`;
  staminaEl.classList.remove("hidden");
}

/**
 * Screen-space E label above the vehicle sprite.
 * position:fixed + z-index 9999 — never under the WebGL canvas.
 */
function showPromptAbove(obj, text, key = "/E") {
  if (!obj || !promptEl) {
    hidePrompt();
    return;
  }
  if (promptKeyEl) promptKeyEl.textContent = key;
  if (promptTextEl) promptTextEl.textContent = text;
  camera.updateMatrixWorld(true);
  const h = (obj.userData?.h || 48) * (obj.userData?.scale || 1);
  // project a point near the top of the billboard (not feet) so label sits above the car
  _promptWorld.set(obj.position.x, Math.max(24, h * 0.92), obj.position.z);
  _promptNdc.copy(_promptWorld).project(camera);
  const canvasRect = renderer.domElement.getBoundingClientRect();
  let sx = ((_promptNdc.x + 1) / 2) * canvasRect.width + canvasRect.left;
  let sy = ((-_promptNdc.y + 1) / 2) * canvasRect.height + canvasRect.top - 12;
  // keep fully on screen so it can't vanish above/below the viewport
  sx = Math.min(Math.max(sx, canvasRect.left + 28), canvasRect.right - 28);
  sy = Math.min(Math.max(sy, canvasRect.top + 48), canvasRect.bottom - 48);
  promptEl.style.left = `${sx}px`;
  promptEl.style.top = `${sy}px`;
  promptEl.classList.remove("hidden");
}

const worldLabelsRoot = document.getElementById("world-labels");
const chatInput = document.getElementById("chat-input");
const chatSendBtn = document.getElementById("chat-send");
const PLAYER_CHAT_NAME = "Admin";
const BUBBLE_DURATION_MS = 4500;
/** @type {Map<string, { root: HTMLElement, nameEl: HTMLElement, bubbleEl: HTMLElement, hideAt: number, obj: THREE.Object3D | null }>} */
const worldLabelMap = new Map();

const WORLD_NAME_MAX = 6;

function shortCharacterName(label, path) {
  let name = "";
  if (label) {
    const head = String(label).split("·")[0].trim();
    if (head) name = head;
  }
  if (!name) {
    const m = String(path || "").match(/assets\/characters\/([^/]+)/i);
    name = m ? m[1] : "NPC";
  }
  if (name.length > WORLD_NAME_MAX) return `${name.slice(0, WORLD_NAME_MAX)}…`;
  return name;
}

function labelKeyFor(obj) {
  if (!obj) return null;
  if (player?.mesh && obj === player.mesh) return "player";
  return obj.uuid || obj.userData?.catalogKey || null;
}

function isGirlCharacterPath(path) {
  return /\/characters\/girl_/i.test(String(path || ""));
}

function applyWorldLabelGender(nameEl, path) {
  if (!nameEl) return;
  nameEl.classList.toggle("girl", isGirlCharacterPath(path));
}

function ensureWorldLabel(key, displayName, path = null) {
  let entry = worldLabelMap.get(key);
  if (entry) {
    if (entry.nameEl.textContent !== displayName) {
      entry.nameEl.textContent = displayName;
    }
    if (path != null) applyWorldLabelGender(entry.nameEl, path);
    return entry;
  }
  const root = document.createElement("div");
  root.className = "world-label hidden";
  root.dataset.key = key;
  const nameEl = document.createElement("div");
  nameEl.className = "world-label-name";
  nameEl.textContent = displayName;
  applyWorldLabelGender(nameEl, path);
  const bubbleEl = document.createElement("div");
  bubbleEl.className = "world-label-bubble hidden";
  // order: bubble above name
  root.append(bubbleEl, nameEl);
  worldLabelsRoot?.appendChild(root);
  entry = { root, nameEl, bubbleEl, hideAt: 0, obj: null };
  worldLabelMap.set(key, entry);
  return entry;
}

function removeWorldLabel(key) {
  const entry = worldLabelMap.get(key);
  if (!entry) return;
  entry.root.remove();
  worldLabelMap.delete(key);
}

function projectHeadScreen(obj) {
  if (!obj || !renderer?.domElement) return null;
  camera.updateMatrixWorld(true);
  // Sprite top in world units (center.y=0 → full scale.y above feet)
  const h = obj.scale?.y || (obj.userData?.h || 96) * (obj.userData?.scale || 1) || 96;
  const cy = obj.center?.y ?? 0;
  const isChar =
    (player?.mesh && obj === player.mesh) || obj.userData?.kind === "character";
  // Untrimmed 96×96 frames keep empty pad above the head — sit just above
  // the visible crown, with a little air (not canvas-top float, not glued on).
  const headFrac = isChar ? 0.87 : 1;
  const pad = isChar ? 2 : 2;
  _camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  // CSS translate(-50%, -100%) sits the name on this anchor
  _promptWorld
    .copy(obj.position)
    .addScaledVector(_camUp, h * (1 - cy) * headFrac + pad);
  _promptNdc.copy(_promptWorld).project(camera);
  if (Math.abs(_promptNdc.x) > 1.4 || Math.abs(_promptNdc.y) > 1.4) return null;
  const canvasRect = renderer.domElement.getBoundingClientRect();
  const sx = ((_promptNdc.x + 1) / 2) * canvasRect.width + canvasRect.left;
  const sy = ((-_promptNdc.y + 1) / 2) * canvasRect.height + canvasRect.top + 2;
  // Feet → head screen height so labels shrink with the viewport/sprites
  _promptFeetNdc.copy(obj.position).project(camera);
  const feetSy =
    ((-_promptFeetNdc.y + 1) / 2) * canvasRect.height + canvasRect.top;
  const spritePx = Math.max(8, Math.abs(feetSy - sy));
  // Label/bubble size tracks on-screen sprite height — but garage char shrink
  // (0.75) must NOT shrink UI; measure as if the sprite were still full size.
  let measurePx = spritePx;
  if (isGarageScene() && isChar) {
    const cs = Number(obj.userData?.scale);
    if (Number.isFinite(cs) && cs > 0 && cs < 1) measurePx = spritePx / cs;
  }
  const scale = Math.min(1.2, Math.max(0.52, measurePx / WORLD_LABEL_REF_PX));
  return { sx, sy, scale };
}

function speakAs(
  obj,
  text,
  {
    danger = false,
    success = false,
    react = false,
    holdMs = BUBBLE_DURATION_MS,
  } = {},
) {
  const msg = String(text || "").trim();
  if (!msg || !obj) return;
  const key = labelKeyFor(obj);
  if (!key) return;
  const name =
    key === "player"
      ? PLAYER_CHAT_NAME
      : shortCharacterName(obj.userData?.label, obj.userData?.path);
  const entry = ensureWorldLabel(key, name, obj.userData?.path);
  entry.obj = obj;
  entry.bubbleEl.textContent = msg;
  entry.bubbleEl.classList.toggle("bubble-danger", !!danger);
  entry.bubbleEl.classList.toggle("bubble-success", !!success && !danger);
  entry.bubbleEl.classList.toggle("bubble-react", !!react);
  entry.bubbleEl.classList.toggle("bubble-react-like", !!react && !success);
  entry.bubbleEl.classList.toggle("bubble-react-gift", !!react && !!success);
  entry.bubbleEl.classList.remove("hidden");
  entry.hideAt = performance.now() + (Number(holdMs) > 0 ? holdMs : BUBBLE_DURATION_MS);
  entry.root.classList.remove("hidden");
}

function chatSpeaker() {
  if (selected?.userData?.kind === "character" && selected.visible !== false) {
    return selected;
  }
  return player?.mesh || null;
}

/** 1 chat "birim" ≈ half a ground tile — /R3 feels like a clear step. */
const CHAT_MOVE_UNIT = 48;
/** Speech bubble / chat message max length (commands ignored). */
const CHAT_MSG_MAX = 48;
/** @type {{ obj: THREE.Object3D, dx: number, dz: number, left: number, speed: number, wait?: number }[]} */
let npcScriptMoves = [];

const CHAT_DIR_ALIASES = {
  n: "north",
  s: "south",
  e: "east",
  w: "west",
  r: "east", // right
  l: "west", // left
  ne: "north-east",
  "n-e": "north-east",
  nw: "north-west",
  "n-w": "north-west",
  se: "south-east",
  "s-e": "south-east",
  sw: "south-west",
  "s-w": "south-west",
  north: "north",
  south: "south",
  east: "east",
  west: "west",
  "north-east": "north-east",
  "north-west": "north-west",
  "south-east": "south-east",
  "south-west": "south-west",
};

function parseChatDirToken(tok) {
  const key = String(tok || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
  return CHAT_DIR_ALIASES[key] || null;
}

function clearNpcScriptMoves(obj = null) {
  if (!obj) {
    npcScriptMoves = [];
    return;
  }
  npcScriptMoves = npcScriptMoves.filter((sm) => sm.obj !== obj);
}

function enqueueNpcWalk(obj, dx, dz, dist, speed = 110, wait = 0, opts = {}) {
  if (!obj || !(dist > 0)) return;
  clearNpcScriptMoves(obj);
  // Free from formation pin so /N20 etc. can actually move
  if (obj.userData) obj.userData.formationSlot = null;
  if (isGarageScene()) pullFeetIntoGarageCol(obj);
  const len = Math.hypot(dx, dz) || 1;
  npcScriptMoves.push({
    obj,
    dx: dx / len,
    dz: dz / len,
    left: dist,
    speed,
    wait: Math.max(0, wait),
    stuck: 0,
    gait: opts.gait || "walk",
    onDone: typeof opts.onDone === "function" ? opts.onDone : null,
  });
}

function finishNpcWalk(obj, sm = null) {
  if (!obj?.userData) {
    try {
      sm?.onDone?.();
    } catch {
      /* */
    }
    return;
  }
  if (obj.userData.driving) {
    try {
      sm?.onDone?.();
    } catch {
      /* */
    }
    return; // stay hidden in vehicle
  }
  if (obj.userData.skating) {
    syncSkateboardUnderRider(obj);
    try {
      sm?.onDone?.();
    } catch {
      /* */
    }
    return;
  }
  const dir = obj.userData.dir || "south";
  if (!sm?.onDone) {
    attachIdle(obj, obj.userData.path, dir, { allowSouthFallback: true }).catch(
      () => {},
    );
  }
  try {
    sm?.onDone?.();
  } catch {
    /* */
  }
}

const NPC_WALK_RADIUS = 18;

/** Axis-separate slide (same idea as Player.tryMove) — don't freeze on corners. */
function npcTryStep(obj, dx, dz, radius = NPC_WALK_RADIUS) {
  if (!obj) return 0;
  // Driving cast: move the vehicle instead of the hidden body
  if (obj.userData?.driving) {
    const veh = findVehicleDrivenBy(obj);
    if (!veh) return 0;
    return npcTryStepVehicle(veh, dx, dz, radius);
  }
  const x0 = obj.position.x;
  const z0 = obj.position.z;
  const nx = x0 + dx;
  const nz = z0 + dz;
  const blockedAt = (x, z) => actorBlocked(obj, x, z, radius);
  if (dx && !blockedAt(nx, z0 + FEET_NUDGE_Z)) {
    obj.position.x = nx;
  }
  if (dz && !blockedAt(obj.position.x, nz + FEET_NUDGE_Z)) {
    obj.position.z = nz;
  }
  // Corner trap (thin garage cols): axis slides stay on an edge — try diagonal
  if (
    obj.position.x === x0 &&
    obj.position.z === z0 &&
    dx &&
    dz &&
    !blockedAt(nx, nz + FEET_NUDGE_Z)
  ) {
    obj.position.x = nx;
    obj.position.z = nz;
  }
  const moved = Math.hypot(obj.position.x - x0, obj.position.z - z0);
  // Frame delta for ball kick impulse (cast = other players)
  obj.userData._moveDx = obj.position.x - x0;
  obj.userData._moveDz = obj.position.z - z0;
  if (moved > 0) {
    syncDepth(obj);
    if (obj.userData.skating) syncSkateboardUnderRider(obj);
  }
  return moved;
}

/**
 * Driven vehicle / mounted movers: always hit solid props (buildings, cars)
 * even when street walk-zone mode would otherwise skip them for on-foot cast,
 * and stay inside walk/col zones.
 */
function vehicleMoveBlocked(veh, fromX, fromZ, px, pz, radius) {
  const r = Math.max(0, radius || NPC_WALK_RADIUS);
  // physics:true → do not bypass building/prop solids on street
  if (solidBlockedExcept(px, pz, r, veh, { physics: true })) return true;
  const rider =
    veh.userData?.driver ||
    (veh === occupiedVehicle ? player?.mesh : null) ||
    veh;
  if (containmentBlocksFor(fromX, fromZ, px, pz, r, rider)) return true;
  if (viewBoundsBlock(px, pz, r)) return true;
  return false;
}

function npcTryStepVehicle(veh, dx, dz, radius = NPC_WALK_RADIUS) {
  const x0 = veh.position.x;
  const z0 = veh.position.z;
  const nx = x0 + dx;
  const nz = z0 + dz;
  const blocked = (x, z) => vehicleMoveBlocked(veh, x0, z0, x, z, radius);
  if (dx && !blocked(nx, z0)) veh.position.x = nx;
  if (dz && !blocked(veh.position.x, nz)) veh.position.z = nz;
  // Corner escape — axis slides alone can trap on garage col edges
  if (
    veh.position.x === x0 &&
    veh.position.z === z0 &&
    dx &&
    dz &&
    !blocked(nx, nz)
  ) {
    veh.position.x = nx;
    veh.position.z = nz;
  }
  if (veh.position.x !== x0 || veh.position.z !== z0) syncDepth(veh);
  return Math.hypot(veh.position.x - x0, veh.position.z - z0);
}

function findVehicleDrivenBy(rider) {
  if (!rider) return null;
  if (rider === player?.mesh) return occupiedVehicle;
  return pickables.find((o) => o.userData?.driver === rider) || null;
}

function findSkateRiddenBy(rider) {
  if (!rider) return null;
  if (rider === player?.mesh) return occupiedSkateboard;
  return pickables.find((o) => o.userData?.rider === rider) || null;
}

/** Push spawn out of solids (garage lip / trees) before scripted walk. */
function findClearSpawn(x, z, preferDx = -1, preferDz = 0, radius = NPC_WALK_RADIUS) {
  if (!solidBlocked(x, z + FEET_NUDGE_Z, radius)) return { x, z };
  const len = Math.hypot(preferDx, preferDz) || 1;
  const ux = preferDx / len;
  const uz = preferDz / len;
  const ring = [
    [ux, uz],
    [-ux, -uz],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [Math.SQRT1_2, Math.SQRT1_2],
    [-Math.SQRT1_2, Math.SQRT1_2],
    [Math.SQRT1_2, -Math.SQRT1_2],
    [-Math.SQRT1_2, -Math.SQRT1_2],
  ];
  for (let d = 16; d <= 260; d += 14) {
    for (const [rx, rz] of ring) {
      const nx = x + rx * d;
      const nz = z + rz * d;
      if (!solidBlocked(nx, nz + FEET_NUDGE_Z, radius)) return { x: nx, z: nz };
    }
  }
  return { x, z };
}

function tickNpcScriptMove(dt) {
  for (let i = npcScriptMoves.length - 1; i >= 0; i--) {
    const sm = npcScriptMoves[i];
    if (!sm?.obj?.parent || sm.obj.visible === false) {
      npcScriptMoves.splice(i, 1);
      continue;
    }
    if ((sm.wait || 0) > 0) {
      sm.wait -= dt;
      continue;
    }
    const step = Math.min(sm.left, sm.speed * dt);
    const moved = npcTryStep(sm.obj, sm.dx * step, sm.dz * step);
    // Like Main scriptMove: keep burning distance while sliding past blockers
    sm.left -= Math.max(moved, step * 0.25);
    if (moved < 0.04) sm.stuck = (sm.stuck || 0) + dt;
    else sm.stuck = 0;
    // Night club crowd enter: wait longer before snap-finish
    const stuckLimit =
      isNightClubScene() &&
      sm.obj?.userData?.crowdExtra &&
      sm.obj?.userData?.formationMove
        ? 3.2
        : 1.4;
    if (sm.left <= 0.5 || (sm.stuck || 0) > stuckLimit) {
      finishNpcWalk(sm.obj, sm);
      npcScriptMoves.splice(i, 1);
    }
  }
}

/** Swap …/states/<x>/… → …/states/<state>/… */
function characterStatePath(path, state) {
  const p = String(path || "");
  if (!/\/states\//i.test(p)) return null;
  return p.replace(/\/states\/[^/]+/i, `/states/${state}`);
}

async function listCharacterStateFolders(path) {
  const m = String(path || "").match(/^(.*\/states)\/([^/]+)/i);
  if (!m) return [];
  try {
    const res = await fetch(assetUrl(`${m[1]}/`));
    if (!res.ok) return [];
    const html = await res.text();
    const names = [];
    for (const hit of html.matchAll(/href="([^"?#]+)\/"/gi)) {
      let name = decodeURIComponent(hit[1]);
      name = name.replace(/\/$/, "").split("/").pop();
      if (!name || name === ".." || name === ".") continue;
      names.push(name);
    }
    return [...new Set(names)];
  } catch {
    return [];
  }
}

/** Pick sit/stand folder — sit_chair, sit_onground, outfit_sit_*, etc. */
function pickCharacterStateFolder(folders, current, wantSit) {
  const list = folders || [];
  if (!list.length) return wantSit ? "sit" : "stand";
  const cur = String(current || "");
  const isSitName = (n) => /sit/i.test(n);
  const isStandName = (n) => /stand/i.test(n) && !/sit/i.test(n);
  const ranked = list
    .filter((n) => (wantSit ? isSitName(n) : isStandName(n)))
    .map((n) => {
      let score = 0;
      const curKey = cur.replace(/_?(stand|sit).*$/i, "").toLowerCase();
      const nKey = n.replace(/_?(stand|sit).*$/i, "").toLowerCase();
      if (curKey && nKey && (nKey.startsWith(curKey) || curKey.startsWith(nKey))) {
        score += 50;
      }
      if (wantSit && /^sit$/i.test(n)) score += 10;
      if (!wantSit && /^stand$/i.test(n)) score += 10;
      return { n, score };
    })
    .sort((a, b) => b.score - a.score);
  if (ranked.length) return ranked[0].n;
  return wantSit ? "sit" : "stand";
}

async function resolveCharacterStatePath(path, wantSit) {
  const m = String(path || "").match(/^(.*\/states)\/([^/]+)/i);
  if (!m) return null;
  const folders = await listCharacterStateFolders(path);
  const folder = pickCharacterStateFolder(folders, m[2], wantSit);
  return `${m[1]}/${folder}`;
}

async function setCharacterSitPose(obj, sitting) {
  if (!obj?.userData || obj.userData.kind !== "character") return false;
  const token = nextCharacterAnimToken(obj);
  const nextPath =
    (await resolveCharacterStatePath(obj.userData.path, !!sitting)) ||
    characterStatePath(obj.userData.path, sitting ? "sit" : "stand");
  if (!isCharacterAnimToken(obj, token)) return false;
  if (!nextPath) {
    statusEl.textContent = "Bu karakterde sit/stand yok";
    return false;
  }
  const dir = obj.userData.dir || "south";
  const dirs = obj.userData.dirs?.length ? obj.userData.dirs : DIRS;
  const rotTextures = await loadRotationTextures(nextPath, dirs);
  if (!isCharacterAnimToken(obj, token)) return false;
  if (!Object.keys(rotTextures).length) {
    statusEl.textContent = sitting ? "Sit animasyonu yok" : "Stand bulunamadı";
    return false;
  }
  obj.userData.path = nextPath;
  obj.userData.rotTextures = rotTextures;
  obj.userData.idleSlug = null;
  obj.userData.dancing = false;
  obj.userData.animName = null;
  obj.userData.anim = null;
  obj.userData.sitting = !!sitting;
  const faceTex = rotTextures[dir] || rotTextures.south || Object.values(rotTextures)[0];
  if (faceTex) setMap(obj, faceTex);
  await attachIdle(obj, nextPath, dir, { allowSouthFallback: true });
  if (!sceneLoading) schedulePersistScene();
  statusEl.textContent = sitting ? "Oturuyor" : "Ayağa kalktı";
  return true;
}

/** HUD Like A/B and Hediye A/B, as chat. Null if this is not a team cheer. */
function teamCheerKind(raw) {
  const packed = String(raw || "")
    .toLowerCase()
    .replace(/^\//, "")
    .replace(/\s+/g, "");
  if (packed === "likea" || packed === "begenia") return "like-a";
  if (packed === "likeb" || packed === "begenib") return "like-b";
  if (packed === "hediyea" || packed === "gifta") return "gift-a";
  if (packed === "hediyeb" || packed === "giftb") return "gift-b";
  return null;
}

async function handleChatCommand(raw, speakerOverride = null) {
  const text = String(raw || "").trim();
  // Case-insensitive: /Dance /R3 /jump …
  const lower = text.toLowerCase();
  const cheer = teamCheerKind(lower);
  if (cheer) {
    simulateTennisLive(cheer);
    return;
  }
  // Crowd add does not need a signed-in speaker (admin chat / local box).
  const addCrowd = lower.match(/^\/add(\d+)char$/);
  if (addCrowd) {
    const n = Number(addCrowd[1]);
    if (!TRUTH_DARE_CROWD_COUNTS.includes(n)) {
      statusEl.textContent = `Kalabalık: ${TRUTH_DARE_CROWD_COUNTS.join(" / ")} · örn /add50char`;
      return;
    }
    if (!isCrowdScene()) {
      statusEl.textContent = "/addNchar · street / night club / garage / camp / doğrulukmu";
      return;
    }
    await setTruthDareCrowdCount(n);
    return;
  }
  const who = speakerOverride || chatSpeaker();
  if (!who) {
    statusEl.textContent = "Komut için karakter yok";
    return;
  }
  const isPlayer = !!(player?.mesh && who === player.mesh);
  const name =
    isPlayer
      ? PLAYER_CHAT_NAME
      : shortCharacterName(who.userData?.label, who.userData?.path);

  if (
    isRedLightDq(who) ||
    who.userData?.redLightEliminating ||
    (redLightGame.active &&
      (isRedLightFinished(who) || isRedLightFinishing(who)))
  ) {
    statusEl.textContent =
      isRedLightFinished(who) || isRedLightFinishing(who)
        ? `${name} üstte — oyun bitene kadar komut yok`
        : `${name} diskalifiye — oyun bitene kadar komut yok`;
    return;
  }

  const tdLocked = isTruthDarePositionLocked(who);
  if (tdLocked) {
    // Allow chat + /dance /jump /sit /stop — no walk / mount / relocate
    if (
      lower === "/e" ||
      /^\/(n|s|e|w|r|l|ne|nw|se|sw|n-e|n-w|s-e|s-w)\s*\d/i.test(lower)
    ) {
      statusEl.textContent =
        "doğrulukmu — yerinde kal · yazı /dance /jump /sit /stop";
      return;
    }
  }

  if (lower === "/play") {
    if (isRedLightScene()) {
      if (redLightGame.active || redLightGame.pendingStart) {
        statusEl.textContent = "Red light zaten başlıyor / oynanıyor";
        return;
      }
      await startRedLightPlay();
      return;
    }
    if (isFootballScene()) {
      if (footballMatch.active) {
        statusEl.textContent = `Maç sürüyor · ${footballMatch.scoreA}-${footballMatch.scoreB} · ilk ${FB_WIN}`;
        return;
      }
      await startFootballPlay();
      return;
    }
    if (isTennisScene()) {
      if (tennisMatchActive || tennisPlayLinedUp || tennisMatchEnding) {
        statusEl.textContent =
          tennisMatchEnding || tennisMatchOver
            ? "Maç bitiyor · dans sonrası /play"
            : `Oyun sürüyor · ${tennisRally.scoreA}-${tennisRally.scoreB} · ilk ${TENNIS_WIN_SCORE} · bitmeden /play yok`;
        return;
      }
      await startTennisPlay();
      return;
    }
    if (isCampScene()) {
      await startCampPlay();
      return;
    }
    statusEl.textContent = "/play · red light, tenis, futbol veya camp sahnesinde";
    return;
  }

  // Tennis match: court cast — no chat commands; fans + Main — only /dance /stop
  if (
    isTennisScene() &&
    (tennisMatchActive || tennisPlayLinedUp || tennisMatchEnding) &&
    lower.startsWith("/")
  ) {
    const isMain = !!(player?.mesh && who === player.mesh);
    const isFan = !!who.userData?.tennisFan || isMain;
    const isCourt =
      !isMain &&
      (!!who.userData?.tennisTeam ||
        (!!who.userData?.tennisCast && !who.userData?.tennisFan));
    if (isCourt) {
      statusEl.textContent = `${name}: maçtayken komut yok`;
      return;
    }
    if (isFan && lower !== "/dance" && lower !== "/stop") {
      statusEl.textContent = `${name}: tribün · sadece /dance /stop`;
      return;
    }
  }

  if (lower === "/dance") {
    if (isRedLightScene()) {
      statusEl.textContent = "Red light — sadece yürüme";
      return;
    }
    if (isPlayer) {
      if (player.driving) {
        statusEl.textContent = "Araçtayken dans yok";
        return;
      }
      player.startDance();
      statusEl.textContent = `${name}: dance`;
      return;
    }
    await setCharacterDancing(who, true);
    return;
  }

  if (lower === "/jump") {
    if (isRedLightScene()) {
      statusEl.textContent = "Red light — sadece yürüme";
      return;
    }
    if (isPlayer) {
      if (player.driving) {
        statusEl.textContent = "Araçtayken zıplama yok";
        return;
      }
      if (!player.startJump()) {
        statusEl.textContent = "Şu an zıplanamaz";
        return;
      }
      statusEl.textContent = `${name}: jump`;
      return;
    }
    if (who.userData?.driving) {
      statusEl.textContent = "Araçtayken zıplama yok";
      return;
    }
    const ok = await attachJump(who, who.userData.path, who.userData.dir || "south");
    statusEl.textContent = ok ? `${name}: jump` : "Bu karakterde jump yok";
    return;
  }

  if (lower === "/sit") {
    if (isPlayer) {
      if (player.driving || player.skating) {
        statusEl.textContent = "Şu an oturulamaz";
        return;
      }
      if (!player.startSit()) {
        statusEl.textContent = "Şu an oturulamaz";
        return;
      }
      statusEl.textContent = `${name}: sit`;
      return;
    }
    clearNpcScriptMoves(who);
    await setCharacterSitPose(who, true);
    return;
  }

  // /e — mount nearby skate/vehicle (Main or selected cast)
  if (lower === "/e") {
    if (isPlayer) {
      if (player.skating || occupiedVehicle) {
        statusEl.textContent = "Zaten bindin — inmek için /stop";
        return;
      }
      if (nearbySkateboard) {
        enterSkateboard(nearbySkateboard, player.mesh);
        statusEl.textContent = `${name}: kaykaya bindi`;
        return;
      }
      if (nearbyVehicle) {
        enterVehicle(nearbyVehicle, player.mesh);
        statusEl.textContent = `${name}: araca bindi`;
        return;
      }
      statusEl.textContent = "Bin yok — önce E/Bin çıkan kaykaya veya araca yaklaş";
      return;
    }
    if (who.userData?.skating || who.userData?.driving) {
      statusEl.textContent = "Zaten bindi — inmek için /stop";
      return;
    }
    const board = nearestSkateboard(who.position.x, who.position.z);
    const veh = nearestVehicle(who.position.x, who.position.z);
    if (board) {
      enterSkateboard(board, who);
      statusEl.textContent = `${name}: kaykaya bindi`;
      return;
    }
    if (veh) {
      enterVehicle(veh, who);
      statusEl.textContent = `${name}: araca bindi`;
      return;
    }
    statusEl.textContent = "Bin yok — karakteri kaykaya/araca yaklaştır";
    return;
  }

  if (lower === "/stop") {
    if (isRedLightScene() && redLightGame.active) {
      clearRedLightQueuedMove(who);
    }
    releaseCampFireSeat(who);
    if (tdLocked) {
      // Cancel dance/sit/jump in place — keep formation slot
      if (isPlayer) {
        if (player.busy === "dance") player.stopDance?.();
        else if (player.sitting) {
          player.sitting = false;
          player.anim = "idle";
          player.frame = 0;
          player.accum = 0;
          player.applyFrame?.();
        } else if (player.busy === "jump") {
          player.busy = null;
          player.anim = "idle";
          player.frame = 0;
          player.accum = 0;
          player.applyFrame?.();
        }
        statusEl.textContent = `${name}: stop`;
        return;
      }
      clearNpcScriptMoves(who);
      if (who.userData?.busy === "jump") finishNpcJump(who);
      if (who.userData?.dancing || who.userData?.animName === "dance") {
        await setCharacterDancing(who, false);
      } else if (
        who.userData?.sitting ||
        /\/states\/sit/i.test(who.userData?.path || "")
      ) {
        await setCharacterSitPose(who, false);
      } else {
        statusEl.textContent = `${name}: stop`;
      }
      return;
    }
    if (isPlayer) {
      // /stop = in (vehicle/skate) when mounted; else cancel dance/sit/walk
      if (player.skating && occupiedSkateboard) {
        exitSkateboard(player.mesh);
        statusEl.textContent = `${name}: kaykaydan indi`;
        return;
      }
      if (occupiedVehicle) {
        exitVehicle(player.mesh);
        statusEl.textContent = `${name}: araçtan indi`;
        return;
      }
      player.stopActions();
      statusEl.textContent = `${name}: stop`;
      return;
    }
    if (who.userData?.skating && findSkateRiddenBy(who)) {
      exitSkateboard(who);
      statusEl.textContent = `${name}: kaykaydan indi`;
      return;
    }
    if (who.userData?.driving && findVehicleDrivenBy(who)) {
      exitVehicle(who);
      statusEl.textContent = `${name}: araçtan indi`;
      return;
    }
    clearNpcScriptMoves(who);
    if (who.userData?.busy === "jump") finishNpcJump(who);
    if (who.userData?.dancing || who.userData?.animName === "dance") {
      await setCharacterDancing(who, false);
    }
    if (who.userData?.sitting || /\/states\/sit/i.test(who.userData?.path || "")) {
      await setCharacterSitPose(who, false);
    } else {
      statusEl.textContent = `${name}: stop`;
    }
    return;
  }

  // /R3  /NE2  /w 10 — other scenes: distance units; red_light: seconds walking
  const m = lower.match(
    /^\/(n|s|e|w|r|l|ne|nw|se|sw|n-e|n-w|s-e|s-w)\s*(\d+(?:\.\d+)?)\s*$/i,
  );
    if (m) {
    releaseCampFireSeat(who);
    if (tdLocked) {
      statusEl.textContent =
        "doğrulukmu — yerinde kal · yazı /dance /jump /sit /stop";
      return;
    }
    const dirName = parseChatDirToken(m[1]);
    const birim = Number(m[2]);
    if (!dirName || !Number.isFinite(birim) || birim <= 0) {
      statusEl.textContent = isRedLightScene()
        ? "Komut: /N3 = 3 sn yürü · /stop"
        : "Komut: /play /R3 /N2 · /dance /jump /sit /stop";
      return;
    }
    const vec = FACE_VEC[dirName];
    if (!vec) {
      statusEl.textContent = "Bilinmeyen yön";
      return;
    }
    const rl = isRedLightScene();
    // red_light: Main full walk; NPCs keep quarter pace
    const walkSpd =
      TRUTH_DARE_WALK_SPEED * (rl && !isPlayer ? 0.25 : 1);
    // red_light: number = seconds → distance = speed × time
    const dist = rl ? walkSpd * birim : birim * CHAT_MOVE_UNIT;
    const [dx, dz] = vec;
    const moveLabel = rl
      ? `${name}: ${dirName} ${birim}s`
      : `${name}: ${dirName} × ${birim}`;

    // Red light match: queue until dog turns away (counting / green)
    if (rl && redLightGame.active) {
      if (
        isRedLightDq(who) ||
        isRedLightFinished(who) ||
        isRedLightFinishing(who) ||
        who.userData?.redLightEliminating
      ) {
        statusEl.textContent = `${name}: diskalifiye — komut yok`;
        return;
      }
      if (!isRedLightCastActor(who)) {
        statusEl.textContent = `${name}: cast’te değil`;
        return;
      }
      if (isPlayer && player.driving) {
        statusEl.textContent = "Araçtayken yürüme komutu yok";
        return;
      }
      if (!isPlayer && who.userData?.driving) {
        statusEl.textContent = "Red light — sadece yürüme";
        return;
      }
      const ok = queueRedLightMove(who, {
        dirName,
        seconds: birim,
        dx,
        dz,
        dist,
        speed: walkSpd,
      });
      if (!ok) {
        statusEl.textContent = `${name}: komut alınamadı`;
        return;
      }
      speakAs(who, `kuyruk ${birim}s`, { holdMs: 2200 });
      statusEl.textContent = `${name}: kuyruk · ${dirName} ${birim}s (yeşil bekleniyor)`;
      return;
    }

    if (isPlayer) {
      if (player.driving) {
        statusEl.textContent = "Araçtayken yürüme komutu yok";
        return;
      }
      player.startScriptMove(dx, dz, dist, walkSpd, { anim: "walk" });
      statusEl.textContent = moveLabel;
      return;
    }
    who.userData.dir = dirName;
    if (who.userData.driving) {
      if (rl) {
        statusEl.textContent = "Red light — sadece yürüme";
        return;
      }
      const veh = findVehicleDrivenBy(who);
      if (veh) applyFacing(veh, dirName);
      enqueueNpcWalk(who, dx, dz, dist, 180);
      statusEl.textContent = `${name}: sürüş ${dirName} × ${birim}`;
      return;
    }
    applyFacing(who, dirName);
    if (who.userData.sitting || /\/states\/sit/i.test(who.userData.path || "")) {
      await setCharacterSitPose(who, false);
    }
    who.userData.dancing = false;
    if (!who.userData.skating) {
      await attachWalk(who, who.userData.path, dirName, { allowSouthFallback: true });
    }
    enqueueNpcWalk(
      who,
      dx,
      dz,
      dist,
      who.userData.skating && !rl ? 200 : walkSpd,
    );
    statusEl.textContent = moveLabel;
    return;
  }

  statusEl.textContent =
    "Komut: /oyna /dans /saga 3 /zipla /dur /katil /dc (küfür yasak)";
}

function dismissChatKeyboard() {
  if (!chatInput) return;
  chatInput.blur();
  chatKeyboardOpen = false;
  if (shellBeforeKeyboard) {
    applyAppShellSize(shellBeforeKeyboard.w, shellBeforeKeyboard.h);
  } else {
    lockAppShell({ force: true });
  }
  shellBeforeKeyboard = null;
  requestAnimationFrame(() => resize());
}

/**
 * Apply resolved chat intent for Main or a live character.
 * @returns {boolean} true if handled (incl. banned)
 */
function applyResolvedChatIntent(intent, who, user = null) {
  if (!intent) return false;
  if (intent.kind === "banned") {
    statusEl.textContent = "Küfür yasak";
    return true;
  }
  if (intent.kind === "signin") {
    if (user) {
      liveSignIn(user).catch((err) => {
        console.warn(err);
        statusEl.textContent = err.message || String(err);
      });
    } else {
      statusEl.textContent = "Katıl · YouTube chat’ten yaz (live)";
    }
    return true;
  }
  if (intent.kind === "signout") {
    if (user) {
      liveSignOut(user).catch((err) => {
        console.warn(err);
        statusEl.textContent = err.message || String(err);
      });
    } else {
      statusEl.textContent = "Çıkış · live karakter için";
    }
    return true;
  }
  if (intent.kind === "vote") {
    if (user) {
      registerSceneVote(user, intent.sceneId, intent.cmd).catch((err) => {
        console.warn(err);
        statusEl.textContent = err?.message || String(err);
      });
    } else {
      statusEl.textContent = "Sahne oyu · live /signin sonrası";
    }
    return true;
  }
  if (intent.kind === "slash" && intent.cmd) {
    handleChatCommand(intent.cmd, who).catch((err) => {
      console.warn(err);
      statusEl.textContent = err.message || String(err);
    });
    return true;
  }
  return false;
}

function sendChatMessage() {
  if (!chatInput) return;
  const text = chatInput.value.trim();
  if (!text) return;
  const who = chatSpeaker();
  if (!who) return;

  const intent = tryResolveChatIntent(text);
  if (intent) {
    chatInput.value = "";
    applyResolvedChatIntent(intent, who, null);
    if (window.matchMedia?.("(pointer: coarse)")?.matches) dismissChatKeyboard();
    return;
  }

  const msg = text.slice(0, CHAT_MSG_MAX);
  speakAs(who, msg);
  chatInput.value = "";
  statusEl.textContent =
    who === player?.mesh
      ? `${PLAYER_CHAT_NAME}: ${msg}`
      : `${shortCharacterName(who.userData?.label, who.userData?.path)}: ${msg}`;
  if (window.matchMedia?.("(pointer: coarse)")?.matches) dismissChatKeyboard();
}

/** @type {Map<string, THREE.Object3D>} channelId / live user id → character mesh */
const liveUsers = new Map();
const LIVE_YT_VIDEO_KEY = "skate_life_yt_video_id";
const LIVE_PARTY_CAP = 40;

/** Live chat scene votes — >50% of signed-in chars → switch. */
const SCENE_VOTE_CMDS = {
  "/tennis": "tennis",
  "/dc": "dogrulukmu_cesaretmi",
  "/nc": "night_club_inside",
  "/rl": "red_light_green_light",
  "/cadde": "street",
  "/street": "street",
  "/garage": "garage",
  "/otopark": "garage",
  "/camp": "camp",
  "/kamp": "camp",
};
/** Live admins: scene vote alone switches (no >50% needed). Handle without @. */
const LIVE_ADMIN_NAMES = new Set(["burakcanbasc"]);
/** @type {Map<string, string>} liveUserId → sceneId */
const sceneVotes = new Map();
let sceneVoteSwitching = false;

function normalizeLiveHandle(name) {
  // Fold TR letters + strip @/spaces so "Burak Can Basc" / "@BurakCanBasc" match
  return foldCmd(String(name || ""))
    .replace(/^@+/, "")
    .replace(/\s+/g, "");
}

function isLiveAdminUser(user) {
  const handle = normalizeLiveHandle(user?.name || user?.handle || "");
  return !!(handle && LIVE_ADMIN_NAMES.has(handle));
}

function liveCharacterCount() {
  let n = 0;
  for (const obj of liveUsers.values()) {
    if (obj?.parent) n += 1;
  }
  return n;
}

function clearSceneVotesForUser(userId) {
  const id = String(userId || "");
  if (id) sceneVotes.delete(id);
}

function countVotesForScene(sceneId) {
  let n = 0;
  for (const [uid, sid] of sceneVotes) {
    if (sid !== sceneId) continue;
    if (!liveUsers.get(uid)?.parent) continue;
    n += 1;
  }
  return n;
}

/**
 * @param {{ id: string, name: string }} user
 * @param {string} sceneId
 * @param {string} cmd
 */
async function registerSceneVote(user, sceneId, cmd) {
  const uid = String(user?.id || "").trim();
  const who = liveUsers.get(uid);
  const adminForce = isLiveAdminUser(user);
  // Admin can force scene without /katil; others must be signed in
  if (!who?.parent && !adminForce) {
    statusEl.textContent = "Sahne oyu · önce /signin";
    return;
  }
  if (sceneVoteSwitching) {
    statusEl.textContent = "Sahne değişiyor…";
    return;
  }
  if (activeSceneId === sceneId) {
    if (who?.parent) speakAs(who, cmd);
    statusEl.textContent = `Zaten ${sceneId}`;
    return;
  }

  if (who?.parent) {
    sceneVotes.set(uid, sceneId);
    speakAs(who, cmd);
  }

  const total = liveCharacterCount();
  const forScene = countVotesForScene(sceneId);
  const need = Math.floor(total / 2) + 1;
  statusEl.textContent = adminForce
    ? `Admin ${cmd} · sahne açılıyor…`
    : `Oy ${cmd} · ${forScene}/${total} (>%50 → ${need})`;

  if (adminForce || (total > 0 && forScene > total * 0.5)) {
    sceneVoteSwitching = true;
    sceneVotes.clear();
    statusEl.textContent = adminForce
      ? `Admin · ${cmd} · sahne açılıyor…`
      : `Oy kazandı ${cmd} · sahne açılıyor…`;
    try {
      await loadNamedScene(sceneId);
      statusEl.textContent = adminForce
        ? `Sahne · ${sceneId} (admin)`
        : `Sahne · ${sceneId} (oy)`;
    } catch (err) {
      console.warn(err);
      statusEl.textContent = err?.message || String(err);
    } finally {
      sceneVoteSwitching = false;
    }
  }
}

function findLiveUserIdForMesh(obj) {
  if (!obj) return null;
  for (const [id, mesh] of liveUsers) {
    if (mesh === obj) return id;
  }
  return null;
}

function unlinkLiveUserMesh(obj) {
  const id = findLiveUserIdForMesh(obj);
  if (id) {
    liveUsers.delete(id);
    clearSceneVotesForUser(id);
  }
}

function clearLiveUsers() {
  const objs = [...liveUsers.values()];
  liveUsers.clear();
  sceneVotes.clear();
  for (const obj of objs) {
    const key = labelKeyFor(obj);
    if (key) removeWorldLabel(key);
    clearNpcScriptMoves(obj);
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
}

function liveSpawnAnchor() {
  if (player?.mesh) {
    return {
      x: player.mesh.position.x + (Math.random() - 0.5) * 40,
      z: player.mesh.position.z + 28 + Math.random() * 24,
    };
  }
  if (streetGatherTarget) {
    return {
      x: streetGatherTarget.x + (Math.random() - 0.5) * 40,
      z: streetGatherTarget.z + (Math.random() - 0.5) * 40,
    };
  }
  return { x: (Math.random() - 0.5) * 60, z: 180 + Math.random() * 40 };
}

/**
 * @param {{ id: string, name: string }} user
 */
async function liveSignIn(user) {
  const id = String(user?.id || "").trim();
  const name = String(user?.name || "viewer").trim() || "viewer";
  if (!id) return;

  const existing = liveUsers.get(id);
  if (existing && existing.parent) {
    if (isGarageScene()) {
      ensureActorInsideGarageCol(existing);
      applyGarageCharacterScale(existing);
    }
    speakAs(existing, "zaten burdayım");
    statusEl.textContent = `${name} zaten içerde`;
    return;
  }
  if (existing) liveUsers.delete(id);

  if (liveUsers.size >= LIVE_PARTY_CAP) {
    statusEl.textContent = `Live dolu (max ${LIVE_PARTY_CAP})`;
    return;
  }

  const catalog = crowdCharacterCatalog();
  if (!catalog.length) {
    statusEl.textContent = "Live için boy/girl karakter yok";
    return;
  }
  const item = catalog[Math.floor(Math.random() * catalog.length)];
  const garageSlot = isGarageScene() ? garageLiveSpawnSlot() : null;
  const pos = garageSlot
    ? meshFromFeet(garageSlot.x, garageSlot.z)
    : liveSpawnAnchor();
  const obj = await spawnItem(item, pos.x, pos.z, {
    dir: "south",
    exactPos: true,
    recordUndo: false,
    select: false,
    editable: false,
  });
  if (!obj) return;
  obj.userData.partyMember = true;
  obj.userData.editable = false;
  obj.userData.liveUserId = id;
  obj.userData.liveUserName = name;
  obj.userData.label = name;
  if (garageSlot?.colSlot != null) {
    obj.userData.garageColSlot = garageSlot.colSlot;
  }
  if (isGarageScene()) {
    ensureActorInsideGarageCol(obj);
    applyGarageCharacterScale(obj);
  }
  liveUsers.set(id, obj);
  if (selected === obj) selectObject(null);
  try {
    snapshotPartyFromWorld();
  } catch {
    /* */
  }
  const greetings = [
    "Selamlar",
    "Merhabalar",
    "Ben Geldim",
    "Hey!",
    "Selam",
    "Geldik",
  ];
  speakAs(obj, greetings[Math.floor(Math.random() * greetings.length)]);
  const admin = isLiveAdminUser(user);
  if (admin) obj.userData.liveAdmin = true;
  statusEl.textContent = admin
    ? `${name} oyuna girdi (admin)`
    : `${name} oyuna girdi (/signin)`;
}

/**
 * @param {{ id: string, name: string }} user
 */
async function liveSignOut(user) {
  const id = String(user?.id || "").trim();
  const name = String(user?.name || "viewer").trim() || "viewer";
  const obj = liveUsers.get(id);
  if (!obj) {
    statusEl.textContent = `${name} zaten dışarıda`;
    return;
  }
  liveUsers.delete(id);
  clearSceneVotesForUser(id);
  const key = labelKeyFor(obj);
  if (key) removeWorldLabel(key);
  clearNpcScriptMoves(obj);
  detachPlacedObject(obj);
  disposePlacedObject(obj);
  try {
    snapshotPartyFromWorld();
  } catch {
    /* */
  }
  statusEl.textContent = `${name} çıktı (/signout)`;
}

/**
 * @param {import("./liveBridge.js").LiveEvent} ev
 */
function handleLiveEvent(ev) {
  if (!ev || ev.type === "status") {
    if (ev?.text) {
      const st = document.getElementById("live-bridge-status");
      if (st && /youtube connected/i.test(ev.text)) {
        st.textContent = "yt ok";
        st.classList.add("on");
      } else if (st && /youtube disconnected|poll error/i.test(ev.text)) {
        st.textContent = /error/i.test(ev.text) ? "yt err" : "ws";
      }
    }
    return;
  }

  const user = ev.user || { id: "anon", name: "anon" };
  const text = String(ev.text || "").trim();

  if (ev.type === "gift" || ev.type === "like") {
    if (
      (isTennisScene() &&
        tennisPlayLinedUp &&
        !tennisMatchOver &&
        !tennisMatchEnding) ||
      (isFootballScene() && footballMatch.active)
    ) {
      const team =
        ev.team === "a" || ev.team === "b"
          ? ev.team
          : Math.random() < 0.5
            ? "a"
            : "b";
      const kind = ev.type === "gift" ? `gift-${team}` : `like-${team}`;
      if (isFootballScene()) simulateFootballLive(kind);
      else simulateTennisLive(kind);
    }
    return;
  }

  if (ev.type !== "comment" || !text) return;

  const intent = tryResolveChatIntent(text);
  if (intent?.kind === "banned") {
    statusEl.textContent = "Küfür yasak";
    return;
  }
  const cheer = teamCheerKind(intent?.cmd || text);
  if (cheer && intent?.kind === "slash") {
    simulateTennisLive(cheer);
    return;
  }
  if (intent?.kind === "signin" || intent?.kind === "signout") {
    applyResolvedChatIntent(intent, null, user);
    return;
  }

  const who = liveUsers.get(String(user.id || ""));
  if (!who || !who.parent) {
    // Admin scene votes work without /katil; other cmds still need a character
    if (intent?.kind === "vote" && isLiveAdminUser(user)) {
      applyResolvedChatIntent(intent, null, user);
      return;
    }
    // Admin can drop 10/20/30 from YouTube without /katil
    if (
      intent?.kind === "slash" &&
      isLiveAdminUser(user) &&
      /^\/add\d+char$/i.test(intent.cmd || "")
    ) {
      applyResolvedChatIntent(intent, player?.mesh || null, user);
      return;
    }
    if (intent?.kind === "vote" || intent?.kind === "slash") {
      statusEl.textContent = "Önce /katil veya /signin";
    }
    return;
  }

  if (intent) {
    applyResolvedChatIntent(intent, who, user);
    return;
  }

  const msg = text.slice(0, CHAT_MSG_MAX);
  speakAs(who, msg);
  statusEl.textContent = `${shortCharacterName(who.userData?.label, who.userData?.path)}: ${msg}`;
}

function setLiveBridgeStatusUi(connected, detail) {
  const st = document.getElementById("live-bridge-status");
  if (!st) return;
  st.textContent = connected ? detail || "bağlı" : detail || "kopuk";
  st.classList.toggle("on", !!connected);
}

function initLiveBridgeUi() {
  const videoInput = document.getElementById("live-yt-video");
  const connectBtn = document.getElementById("live-yt-connect");
  const disconnectBtn = document.getElementById("live-yt-disconnect");
  try {
    const saved = localStorage.getItem(LIVE_YT_VIDEO_KEY);
    if (saved && videoInput) videoInput.value = saved;
  } catch {
    /* */
  }

  connectBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    const videoId = String(videoInput?.value || "").trim();
    if (!videoId) {
      statusEl.textContent = "YouTube video id / URL yaz";
      return;
    }
    try {
      localStorage.setItem(LIVE_YT_VIDEO_KEY, videoId);
    } catch {
      /* */
    }
    statusEl.textContent = "YouTube bağlanıyor…";
    bridgePost("/youtube/connect", { videoId })
      .then((data) => {
        statusEl.textContent = `YouTube chat bağlı${data?.videoId ? ` · ${data.videoId}` : ""}`;
        setLiveBridgeStatusUi(true, "yt ok");
      })
      .catch((err) => {
        console.warn(err);
        statusEl.textContent = err.message || String(err);
      });
  });

  disconnectBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    bridgePost("/youtube/disconnect", {})
      .then(() => {
        statusEl.textContent = "YouTube kesildi";
        setLiveBridgeStatusUi(true, "ws");
      })
      .catch((err) => {
        statusEl.textContent = err.message || String(err);
      });
  });

  connectLiveBridge({
    onEvent: handleLiveEvent,
    onStatus: setLiveBridgeStatusUi,
  });
}

/** Match sprite depth: higher world Z = closer to camera / more “in front”. */
function worldLabelStackOrder(obj) {
  const z = obj?.position?.z ?? 0;
  // Keep within a safe CSS z-index range; bubble slightly above that name
  return Math.max(1, Math.round(z * 10) + 1000);
}

function placeWorldLabel(entry, obj, scr) {
  entry.root.classList.remove("hidden");
  entry.root.style.left = `${scr.sx}px`;
  entry.root.style.top = `${scr.sy}px`;
  const s = Number.isFinite(scr.scale) ? scr.scale : 1;
  entry.root.style.transform = `translate(-50%, -100%) scale(${s})`;
  const base = worldLabelStackOrder(obj);
  const talking = entry.hideAt && performance.now() < entry.hideAt;
  entry.root.style.zIndex = String(talking ? base + 1 : base);
}

function syncWorldLabels() {
  if (!worldLabelsRoot) return;
  const now = performance.now();
  const live = new Set();

  if (player?.mesh && player.mesh.visible !== false && !player.driving) {
    const key = "player";
    live.add(key);
    const entry = ensureWorldLabel(key, PLAYER_CHAT_NAME);
    entry.obj = player.mesh;
    const scr = projectHeadScreen(player.mesh);
    if (!scr) {
      entry.root.classList.add("hidden");
    } else {
      placeWorldLabel(entry, player.mesh, scr);
    }
    if (entry.hideAt && now >= entry.hideAt) {
      entry.bubbleEl.classList.add("hidden");
      entry.bubbleEl.textContent = "";
      entry.hideAt = 0;
    }
  }

  for (const obj of pickables) {
    if (obj.userData?.kind !== "character") continue;
    if (obj.visible === false) continue;
    const key = labelKeyFor(obj);
    if (!key) continue;
    live.add(key);
    const name = shortCharacterName(obj.userData?.label, obj.userData?.path);
    const entry = ensureWorldLabel(key, name, obj.userData?.path);
    entry.obj = obj;
    const scr = projectHeadScreen(obj);
    if (!scr) {
      entry.root.classList.add("hidden");
    } else {
      placeWorldLabel(entry, obj, scr);
    }
    if (entry.hideAt && now >= entry.hideAt) {
      entry.bubbleEl.classList.add("hidden");
      entry.bubbleEl.textContent = "";
      entry.hideAt = 0;
    }
  }

  // dog_3 bubble: /play hint, Yerlerinize, or countdown
  if (isRedLightScene()) {
    const dog = findRedLightCounterDog();
    if (dog) {
      const key = labelKeyFor(dog);
      if (key) {
        live.add(key);
        redLightGame.dogKey = key;
        const entry = ensureWorldLabel(key, " ", dog.userData?.path);
        entry.root.classList.add("rl-dog-label");
        entry.nameEl.textContent = "";
        entry.nameEl.classList.add("hidden");
        entry.bubbleEl.classList.add("rl-countdown");
        entry.obj = dog;
        const scr = projectHeadScreen(dog);
        if (!scr) {
          entry.root.classList.add("hidden");
        } else {
          // Don't shrink with tiny 32px dog sprite — keep ~20px readable
          placeWorldLabel(entry, dog, { ...scr, scale: 1 });
        }
        // Sticky /play while waiting — don't let hideAt clear it
        const waitingPlay =
          !redLightGame.active && !redLightGame.pendingStart;
        if (waitingPlay) {
          if (
            entry.bubbleEl.classList.contains("hidden") ||
            entry.bubbleEl.textContent !== "/play"
          ) {
            entry.bubbleEl.textContent = "/play";
            entry.bubbleEl.classList.remove("rl-countdown-em");
            entry.bubbleEl.classList.remove("hidden");
          }
          entry.hideAt = now + 60000;
        } else if (entry.hideAt && now >= entry.hideAt) {
          entry.bubbleEl.classList.add("hidden");
          entry.bubbleEl.textContent = "";
          entry.hideAt = 0;
        }
      }
    }
  }

  for (const key of [...worldLabelMap.keys()]) {
    if (!live.has(key)) removeWorldLabel(key);
  }
  syncTennisScoreboard();
}

document.getElementById("chat-cmds")?.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-cmd]");
  if (!btn || !chatInput) return;
  const cmd = btn.getAttribute("data-cmd");
  if (!cmd) return;
  e.preventDefault();
  chatInput.value = cmd;
  sendChatMessage();
});

chatSendBtn?.addEventListener("click", () => sendChatMessage());
chatInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    e.stopPropagation();
    sendChatMessage();
  } else if (e.key === "Escape") {
    e.preventDefault();
    dismissChatKeyboard();
  }
});
chatInput?.addEventListener("focus", () => {
  player?.keys?.clear?.();
  // Freeze current shell BEFORE keyboard / iOS zoom mutates viewport
  lockAppShell({ force: true });
  shellBeforeKeyboard = { w: lockedShell.w, h: lockedShell.h };
  chatKeyboardOpen = true;
});
chatInput?.addEventListener("blur", () => {
  // Wait for keyboard close / zoom-out, then restore pre-focus shell exactly
  setTimeout(() => {
    if (document.activeElement === chatInput) return;
    chatKeyboardOpen = false;
    if (shellBeforeKeyboard) {
      applyAppShellSize(shellBeforeKeyboard.w, shellBeforeKeyboard.h);
    } else {
      lockAppShell({ force: true });
    }
    shellBeforeKeyboard = null;
    resize();
  }, 280);
});

function enterVehicle(veh, rider = player?.mesh) {
  if (!veh || !rider || veh.userData?.driver || veh === occupiedVehicle) return false;
  const isMain = rider === player?.mesh;
  if (isMain) {
    if (!player || player.driving || player.skating) return false;
    occupiedVehicle = veh;
    nearbyVehicle = null;
    player.driving = true;
    player.setVisible(false);
    if (companion) companion.visible = false;
  } else {
    if (rider.userData?.driving || rider.userData?.skating) return false;
    clearNpcScriptMoves(rider);
    rider.userData.driving = true;
    rider.userData.skating = false;
    rider.userData.dancing = false;
    rider.userData.sitting = false;
    rider.visible = false;
  }
  veh.userData.driver = rider;
  veh.userData._solidBeforeDrive = !!veh.userData.solid;
  veh.userData.solid = false;
  veh.userData.occupied = true;
  if (selected === veh) selectObject(null);
  hidePrompt();
  statusEl.textContent = isMain ? "Araçtasın" : "Karakter araca bindi";
  return true;
}

function exitVehicle(rider = player?.mesh) {
  if (!rider) return false;
  const veh = findVehicleDrivenBy(rider);
  if (!veh) return false;
  const isMain = rider === player?.mesh;

  // Place outside the vehicle footprint — old fixed 48px landed inside big car AABBs.
  const box = footprintOf(veh);
  const pr = isMain ? player.radius || 22 : NPC_WALK_RADIUS;
  const clearance = Math.max(box.hw, box.hd) + pr + 28;
  const face = veh.userData.dir || "south";
  const sideFirst = {
    east: [0, 1],
    west: [0, -1],
    north: [1, 0],
    south: [-1, 0],
    "north-east": [Math.SQRT1_2, Math.SQRT1_2],
    "north-west": [-Math.SQRT1_2, Math.SQRT1_2],
    "south-east": [Math.SQRT1_2, -Math.SQRT1_2],
    "south-west": [-Math.SQRT1_2, -Math.SQRT1_2],
  }[face] || [1, 0];
  const tryDirs = [
    sideFirst,
    [-sideFirst[0], -sideFirst[1]],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [Math.SQRT1_2, Math.SQRT1_2],
    [-Math.SQRT1_2, Math.SQRT1_2],
    [Math.SQRT1_2, -Math.SQRT1_2],
    [-Math.SQRT1_2, -Math.SQRT1_2],
  ];

  let spot = null;
  for (const [dx, dz] of tryDirs) {
    for (const mul of [1, 1.35, 1.75, 2.3, 3]) {
      const x = veh.position.x + dx * clearance * mul;
      const z = veh.position.z + dz * clearance * mul;
      if (circleHitsAabb(x, z, pr, box)) continue;
      const blocked = isMain
        ? playerFeetCollidesAtMesh(x, z, pr)
        : actorBlocked(rider, x, z + FEET_NUDGE_Z, pr);
      if (blocked) continue;
      spot = { x, z };
      break;
    }
    if (spot) break;
  }
  if (!spot) {
    spot = {
      x: veh.position.x + clearance * 3,
      z: veh.position.z + clearance * 3,
    };
  }

  rider.position.set(spot.x, 0, spot.z);
  if (isMain) {
    player.syncRing(spot.x, spot.z);
    player.driving = false;
    player.setVisible(true);
    if (companion) {
      companion.visible = true;
      companion.position.set(spot.x - 28, 0, spot.z - 28);
      syncDepth(companion);
    }
    occupiedVehicle = null;
    if (player.syncDepth) player.syncDepth(player.mesh);
  } else {
    rider.userData.driving = false;
    rider.visible = true;
    syncDepth(rider);
  }
  veh.userData.solid = veh.userData._solidBeforeDrive !== false;
  veh.userData.occupied = false;
  veh.userData.driver = null;
  hidePrompt();
  statusEl.textContent = "Hazır";
  return true;
}

function driveVehicle(dt) {
  const veh = occupiedVehicle;
  if (!veh || !player) return;
  const { dx, dz } = player.inputVector();
  const moving = dx !== 0 || dz !== 0;
  const boost = player.keys.has("ShiftLeft") || player.keys.has("ShiftRight");
  const speed = boost ? DRIVE_BOOST : DRIVE_SPEED;
  if (moving) {
    const facing = dirFromVector(dx, dz);
    if (facing && facing !== veh.userData.dir) {
      applyFacing(veh, facing);
    }
    const x0 = veh.position.x;
    const z0 = veh.position.z;
    const nx = x0 + dx * speed * dt;
    const nz = z0 + dz * speed * dt;
    // vehicle footprint radius for driving collision
    const box = footprintOf(veh);
    const r = Math.max(box.hw, box.hd) * 0.55;
    const blocked = (x, z) => vehicleMoveBlocked(veh, x0, z0, x, z, r);
    if (dx && !blocked(nx, z0)) veh.position.x = nx;
    if (dz && !blocked(veh.position.x, nz)) veh.position.z = nz;
    if (
      veh.position.x === x0 &&
      veh.position.z === z0 &&
      dx &&
      dz &&
      !blocked(nx, nz)
    ) {
      veh.position.x = nx;
      veh.position.z = nz;
    }
    player.vx = veh.position.x - x0;
    player.vz = veh.position.z - z0;
  } else {
    player.vx = 0;
    player.vz = 0;
  }
  // keep hidden player transform on vehicle for camera follow
  player.mesh.position.x = veh.position.x;
  player.mesh.position.z = veh.position.z;
  syncDepth(veh);
}

function isInteriorPath(path) {
  return /\/interiors\//i.test(path || "");
}

/** Object-tied walkable polygon (night_club / stadium / tennis / garage). Street uses sceneWalkZone. */
function hasEditableCollision(path) {
  // Do NOT match all /interiors/ — only known walk-in rooms + garage
  return /night_club_inside|footballstadium|tenniscourt|parking_garage|huge_empty_parking/i.test(
    path || "",
  );
}

/** Only garage parking asset gets 3 independent walk polys — other scenes stay 1-col. */
function isMultiColObject(path) {
  return /parking_garage|huge_empty_parking/i.test(path || "");
}

/** Garage / multi-zone interiors: up to 3 separate walkable polys on one object. */
const COL_SLOT_COUNT = 3;

function defaultColData() {
  return {
    enabled: false,
    // Default rectangle in sprite fractions (relative to object foot)
    pts: [
      { fx: -0.42, fz: -0.45 },
      { fx: 0.42, fz: -0.45 },
      { fx: 0.42, fz: 0.12 },
      { fx: -0.42, fz: 0.12 },
    ],
  };
}

function cloneColData(src) {
  const base = src && typeof src === "object" ? src : defaultColData();
  const pts = Array.isArray(base.pts)
    ? base.pts
        .filter((p) => p && Number.isFinite(Number(p.fx)) && Number.isFinite(Number(p.fz)))
        .map((p) => ({ fx: Number(p.fx), fz: Number(p.fz) }))
    : [];
  return {
    enabled: !!base.enabled,
    pts: pts.length >= 3 ? pts : defaultColData().pts.map((p) => ({ ...p })),
  };
}

/** Ensure cols[0..2] exist; `col` always aliases the active slot for editors. */
function ensureColsData(obj) {
  const d = obj?.userData;
  if (!d) return [defaultColData(), defaultColData(), defaultColData()];
  if (!Array.isArray(d.cols) || d.cols.length < COL_SLOT_COUNT) {
    const legacy = d.col ? cloneColData(d.col) : null;
    const prev = Array.isArray(d.cols) ? [...d.cols] : [];
    d.cols = [];
    for (let i = 0; i < COL_SLOT_COUNT; i++) {
      d.cols[i] = cloneColData(prev[i] || (i === 0 ? legacy : null));
    }
  } else {
    for (let i = 0; i < COL_SLOT_COUNT; i++) {
      if (
        !d.cols[i] ||
        !Array.isArray(d.cols[i].pts) ||
        d.cols[i].pts.length < 3
      ) {
        d.cols[i] = cloneColData(d.cols[i]);
      }
    }
  }
  let idx = Number(d.colActiveIndex);
  if (!Number.isFinite(idx) || idx < 0 || idx >= COL_SLOT_COUNT) idx = 0;
  d.colActiveIndex = idx;
  d.col = d.cols[idx];
  return d.cols;
}

function setActiveColSlot(obj, slotIndex) {
  if (!obj?.userData || !isMultiColObject(obj.userData.path)) return;
  const cols = ensureColsData(obj);
  const idx = Math.max(0, Math.min(COL_SLOT_COUNT - 1, Number(slotIndex) || 0));
  obj.userData.colActiveIndex = idx;
  obj.userData.col = cols[idx];
}

/** Street scene: one shared walkable polygon (world XZ). Balls/skate ignore it. */
/** @type {{ enabled: boolean, pts: [number, number][] }} */
let sceneWalkZone = {
  enabled: false,
  pts: [],
};

const _walkRay = new THREE.Raycaster();
const _walkNdc = new THREE.Vector2();
const _walkHit = new THREE.Vector3();

/** Ground XZ under a canvas UV (0..1). */
function groundAtCanvasUv(u, v) {
  if (!renderer?.domElement) return null;
  _walkNdc.set(u * 2 - 1, -(v * 2 - 1));
  _walkRay.setFromCamera(_walkNdc, camera);
  return _walkRay.ray.intersectPlane(groundPlane, _walkHit)
    ? [_walkHit.x, _walkHit.z]
    : null;
}

/** Rectangle inset inside the current camera view (handles stay clickable). */
function streetWalkPtsFromView(inset = 0.12) {
  const a = inset;
  const b = 1 - inset;
  const corners = [
    groundAtCanvasUv(a, a),
    groundAtCanvasUv(b, a),
    groundAtCanvasUv(b, b),
    groundAtCanvasUv(a, b),
  ];
  if (corners.every(Boolean)) return corners;
  // Fallback around player / gather if unproject fails
  const cx = player?.mesh?.position.x ?? streetGatherTarget.x ?? 0;
  const cz = player?.mesh?.position.z ?? streetGatherTarget.z ?? 88;
  const hw = 160;
  const hd = 140;
  return [
    [cx - hw, cz - hd],
    [cx + hw, cz - hd],
    [cx + hw, cz + hd],
    [cx - hw, cz + hd],
  ];
}

function defaultStreetWalkPts() {
  return streetWalkPtsFromView(0.14);
}

function fitStreetWalkToView() {
  sceneWalkZone.pts = streetWalkPtsFromView(0.14);
  updateStreetWalkGizmo();
  schedulePersistScene();
  statusEl.textContent = "Street alan görünüme sığdırıldı — köşeleri sürükle";
}

function ensureStreetWalkZone() {
  if (!Array.isArray(sceneWalkZone.pts) || sceneWalkZone.pts.length < 3) {
    sceneWalkZone.pts = defaultStreetWalkPts();
  }
  return sceneWalkZone;
}

function streetWalkActive() {
  return isWalkZoneScene() && !!ensureStreetWalkZone().enabled;
}

function defaultTennisTeamZonePts(team) {
  // A = üst (low Z) faces south; B = alt (high Z) faces north
  if (team === "b") {
    return [
      [-192.91, 42.63],
      [198.3, 38.96],
      [234.31, 377.11],
      [-229.26, 378.75],
    ];
  }
  return [
    [-171.49, -274.2],
    [168.21, -271.4],
    [200.89, 34.71],
    [-194.86, 29.3],
  ];
}

function ensureTennisTeamZone(team) {
  const t = team === "b" ? "b" : "a";
  if (!tennisTeamZones[t]) tennisTeamZones[t] = { enabled: true, pts: [] };
  const z = tennisTeamZones[t];
  if (!Array.isArray(z.pts) || z.pts.length < 3) {
    z.pts = defaultTennisTeamZonePts(t).map((p) => [...p]);
  }
  if (z.enabled == null) z.enabled = true;
  return z;
}

function parseZonePts(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => {
      if (Array.isArray(p) && p.length >= 2) return [Number(p[0]), Number(p[1])];
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.z))) {
        return [Number(p.x), Number(p.z)];
      }
      return null;
    })
    .filter(Boolean);
}

function applyTennisTeamZones(data) {
  tennisTeamZones = {
    a: { enabled: true, pts: defaultTennisTeamZonePts("a") },
    b: { enabled: true, pts: defaultTennisTeamZonePts("b") },
  };
  if (!data || typeof data !== "object") return;
  for (const t of ["a", "b"]) {
    const src = data[t];
    if (!src || typeof src !== "object") continue;
    const pts = parseZonePts(src.pts);
    tennisTeamZones[t] = {
      enabled: src.enabled !== false,
      pts: pts.length >= 3 ? pts : defaultTennisTeamZonePts(t),
    };
  }
}

function serializeTennisTeamZones() {
  if (!isTennisScene()) return undefined;
  const out = {};
  for (const t of ["a", "b"]) {
    const z = ensureTennisTeamZone(t);
    out[t] = {
      enabled: !!z.enabled,
      pts: z.pts.map(([x, zz]) => [roundSceneNum(x), roundSceneNum(zz)]),
    };
  }
  return out;
}

/** During tennis /play — return this actor's A/B poly, else null (use court walkZone). */
function tennisPlayTeamPts(obj) {
  if (!isTennisScene() || !tennisPlayLinedUp || !obj) return null;
  const team =
    obj === player?.mesh
      ? player.mesh.userData?.tennisTeam
      : obj.userData?.tennisTeam;
  if (team !== "a" && team !== "b") return null;
  const z = ensureTennisTeamZone(team);
  if (!z.enabled || !z.pts?.length) return null;
  return z.pts;
}

function editablePolyZone() {
  if (tennisZoneEditTeam) return ensureTennisTeamZone(tennisZoneEditTeam);
  return ensureStreetWalkZone();
}

/** Checkbox: show edit gizmo only — does not turn collision on/off. */
let streetWalkEditOpen = false;
/** Night club walk poly outline show/hide (collision stays as col.enabled). */
let nightClubColVisible = false;
/**
 * Tennis play-only team polys (A/B). Outside /play the court walkZone applies.
 * @type {{ a: { enabled: boolean, pts: number[][] }, b: { enabled: boolean, pts: number[][] } }}
 */
let tennisTeamZones = {
  a: { enabled: true, pts: [] },
  b: { enabled: true, pts: [] },
};
/** Which team zone gizmo is open for edit: 'a' | 'b' | null */
let tennisZoneEditTeam = null;

/** True if most zone corners project off the canvas (can't grab handles). */
function streetWalkHandlesOffscreen() {
  const z = ensureStreetWalkZone();
  if (!z.pts?.length || !renderer?.domElement) return false;
  camera.updateMatrixWorld(true);
  let off = 0;
  const _p = new THREE.Vector3();
  for (const [x, zz] of z.pts) {
    _p.set(x, 0, zz).project(camera);
    if (Math.abs(_p.x) > 0.98 || Math.abs(_p.y) > 0.98) off += 1;
  }
  return off >= Math.ceil(z.pts.length * 0.5);
}

function ensureColData(obj) {
  const d = obj?.userData;
  if (!d) return defaultColData();
  if (isMultiColObject(d.path)) {
    ensureColsData(obj);
  } else if (!d.col) {
    d.col = defaultColData();
  }
  const col = d.col;
  if (!Array.isArray(col.pts) || col.pts.length < 3) {
    col.pts = defaultColData().pts.map((p) => ({ ...p }));
  }
  return col;
}

function insertColPtOnEdge(obj, edgeIndex, wx, wz) {
  const col = ensureColData(obj);
  if (col.pts.length >= COL_MAX_PTS) return -1;
  const { w, h } = colSpriteSize(obj);
  if (!w || !h) return -1;
  const pt = {
    fx: (wx - obj.position.x) / w,
    fz: (wz - obj.position.z) / h,
  };
  col.pts.splice(edgeIndex + 1, 0, pt);
  return edgeIndex + 1;
}

function removeColPt(obj, index) {
  const col = ensureColData(obj);
  if (col.pts.length <= 3) return false;
  if (index < 0 || index >= col.pts.length) return false;
  col.pts.splice(index, 1);
  return true;
}

function syncColSolid(obj) {
  if (!obj?.userData || !hasEditableCollision(obj.userData.path)) return;
  ensureColData(obj);
  obj.userData.solid = false;
}

function colSpriteSize(obj) {
  const d = obj.userData || {};
  return {
    w: (d.w || 32) * (d.scale || 1),
    h: (d.h || 32) * (d.scale || 1),
  };
}

/** 4 world XZ corners from stored fraction points. */
function colPtsToWorld(obj, col) {
  const { w, h } = colSpriteSize(obj);
  if (!w || !h || !col?.pts?.length) return [];
  return col.pts.map((p) => [
    obj.position.x + (Number(p.fx) || 0) * w,
    obj.position.z + (Number(p.fz) || 0) * h,
  ]);
}

function worldQuadToColPts(obj, quad) {
  const { w, h } = colSpriteSize(obj);
  if (!w || !h || !quad?.length) return defaultColData().pts.map((p) => ({ ...p }));
  return quad.map(([x, z]) => ({
    fx: (x - obj.position.x) / w,
    fz: (z - obj.position.z) / h,
  }));
}

function getColWorldPts(obj) {
  return colPtsToWorld(obj, ensureColData(obj));
}

/** 3 separate walk polys stacked in the current camera view (editable corners). */
function placeColsInView(obj) {
  if (!obj || !isMultiColObject(obj.userData?.path)) return false;
  const cols = ensureColsData(obj);
  // Stack higher on screen so none sit under the ticker / near the bottom edge
  const bands = [
    [0.18, 0.36, 0.82, 0.46], // Col 1 — blue
    [0.18, 0.24, 0.82, 0.34], // Col 2 — orange
    [0.18, 0.12, 0.82, 0.22], // Col 3 — purple
  ];
  let ok = 0;
  for (let i = 0; i < COL_SLOT_COUNT; i++) {
    const [u0, v0, u1, v1] = bands[i];
    const a = groundAtCanvasUv(u0, v0);
    const b = groundAtCanvasUv(u1, v0);
    const c = groundAtCanvasUv(u1, v1);
    const d = groundAtCanvasUv(u0, v1);
    if (!a || !b || !c || !d) continue;
    cols[i].enabled = true;
    cols[i].pts = worldQuadToColPts(obj, [a, b, c, d]);
    ok += 1;
  }
  if (!ok) return false;
  obj.userData.colsPlacedInView = true;
  setActiveColSlot(obj, Number(obj.userData.colActiveIndex) || 0);
  return true;
}

function setColWorldPt(obj, index, wx, wz) {
  const col = ensureColData(obj);
  const { w, h } = colSpriteSize(obj);
  if (!w || !h) return;
  col.pts[index] = {
    fx: (wx - obj.position.x) / w,
    fz: (wz - obj.position.z) / h,
  };
}

/** Freeze walk polys in world XZ while the sprite scale/size changes. */
function snapshotColsWorld(obj) {
  if (isMultiColObject(obj?.userData?.path)) {
    return ensureColsData(obj).map((c) =>
      colPtsToWorld(obj, c).map(([x, z]) => [x, z]),
    );
  }
  const col = ensureColData(obj);
  return [colPtsToWorld(obj, col).map(([x, z]) => [x, z])];
}

function applyColsWorld(obj, snaps) {
  if (!obj || !snaps) return;
  if (isMultiColObject(obj.userData?.path)) {
    const cols = ensureColsData(obj);
    for (let i = 0; i < COL_SLOT_COUNT; i++) {
      const quad = snaps[i];
      if (!quad?.length) continue;
      cols[i].pts = worldQuadToColPts(obj, quad);
    }
    setActiveColSlot(obj, Number(obj.userData.colActiveIndex) || 0);
    return;
  }
  const quad = snaps[0];
  if (quad?.length) {
    ensureColData(obj).pts = worldQuadToColPts(obj, quad);
  }
}

function cloneColsData(obj) {
  if (isMultiColObject(obj?.userData?.path)) {
    return ensureColsData(obj).map((c) => cloneColData(c));
  }
  return [cloneColData(ensureColData(obj))];
}

function restoreColsData(obj, cols) {
  if (!obj?.userData || !Array.isArray(cols)) return;
  if (isMultiColObject(obj.userData.path)) {
    obj.userData.cols = cols.map((c) => cloneColData(c));
    setActiveColSlot(obj, Number(obj.userData.colActiveIndex) || 0);
    return;
  }
  obj.userData.col = cloneColData(cols[0]);
}

function resetColPts(obj) {
  const col = ensureColData(obj);
  col.pts = defaultColData().pts.map((p) => ({ ...p }));
}

function colFootprint(obj, colOverride = null) {
  if (!hasEditableCollision(obj?.userData?.path)) return null;
  const cols = ensureColsData(obj);
  const col = colOverride || obj.userData.col;
  if (!col) return null;
  const prev = obj.userData.col;
  obj.userData.col = col;
  const pts = getColWorldPts(obj);
  obj.userData.col = prev;
  return { kind: "poly", pts };
}

function listEnabledColFootprints(obj) {
  if (!hasEditableCollision(obj?.userData?.path)) return [];
  if (!isMultiColObject(obj.userData.path)) {
    const col = ensureColData(obj);
    if (!col.enabled) return [];
    const box = colFootprint(obj, col);
    return box ? [box] : [];
  }
  const cols = ensureColsData(obj);
  const out = [];
  for (const c of cols) {
    if (!c?.enabled) continue;
    const box = colFootprint(obj, c);
    if (box) out.push(box);
  }
  return out;
}

function pointInPoly(px, pz, pts) {
  // ray cast
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    const hit =
      zi > pz !== zj > pz &&
      px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function distToSegment(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const ab2 = abx * abx + abz * abz || 1e-12;
  let t = (apx * abx + apz * abz) / ab2;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + abx * t;
  const qz = az + abz * t;
  return Math.hypot(px - qx, pz - qz);
}

function distToPolyEdge(px, pz, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    best = Math.min(best, distToSegment(px, pz, ax, az, bx, bz));
  }
  return best;
}

function pointInCol(px, pz, box, inset = 0) {
  if (!box?.pts?.length) return false;
  if (!pointInPoly(px, pz, box.pts)) return false;
  if (inset <= 0) return true;
  return distToPolyEdge(px, pz, box.pts) >= inset;
}

/**
 * Walkable-zone: destination must stay inside (street / red_light / tennis).
 * Tennis /play: each actor uses their A/B team poly when set.
 * Balls are clamped in physics; night_club uses object col polys.
 */
/** Feet stay this far inside walk/team edges — tennis needs more; red light lineup needs less. */
function walkZoneEdgeInset(radius = NPC_WALK_RADIUS) {
  const r = radius || NPC_WALK_RADIUS;
  // Dense ALT lineup — old tight inset or 10-wide row gets pried apart
  if (isRedLightScene()) return Math.max(4, r * 0.35);
  // Tennis courts: keep characters off collision corners
  if (isTennisScene()) return Math.max(18, r * 0.95 + 6);
  return Math.max(8, r * 0.5);
}

function containmentBlocksFor(fromX, fromZ, px, pz, radius, forObj = null) {
  const r = Math.max(0, radius || 0);
  // Sideline fans stand outside A/B (+ walkZone) — don't shove them in
  if (forObj?.userData?.tennisFan) return false;
  const teamPts = tennisPlayTeamPts(forObj);
  const edgePad = walkZoneEdgeInset(r || NPC_WALK_RADIUS);
  if (teamPts?.length) {
    if (!pointInPoly(px, pz, teamPts)) return true;
    if (r > 0 && distToPolyEdge(px, pz, teamPts) < edgePad) return true;
  } else if (streetWalkActive()) {
    const pts = ensureStreetWalkZone().pts;
    if (pts?.length) {
      // Always require feet to remain inside — no leaving the play area
      if (!pointInPoly(px, pz, pts)) return true;
      if (r > 0 && distToPolyEdge(px, pz, pts) < edgePad) return true;
    }
  }
  for (const obj of pickables) {
    if (!hasEditableCollision(obj.userData?.path)) continue;
    for (const box of listEnabledColFootprints(obj)) {
      if (!pointInCol(fromX, fromZ, box, 0)) continue;
      // Garage floor bands are thin — full radius inset traps feet in corners
      const colInset = isGarageScene() ? garageColContainmentInset(r) : r;
      if (!pointInCol(px, pz, box, colInset)) return true;
    }
  }
  return false;
}

/** Pull a world XZ point back inside the active walk zone (or actor team zone). */
function projectIntoWalkZone(x, z, radius = 0, forObj = null) {
  const teamPts = tennisPlayTeamPts(forObj);
  const pts = teamPts?.length
    ? teamPts
    : streetWalkActive()
      ? ensureStreetWalkZone().pts
      : null;
  if (!pts?.length) return { x, z };
  const inset = walkZoneEdgeInset(radius || NPC_WALK_RADIUS);
  if (pointInPoly(x, z, pts) && distToPolyEdge(x, z, pts) >= inset) {
    return { x, z };
  }
  const hit = closestPolyEdgeHit(x, z, pts);
  if (!hit) return { x, z };
  // hit.nx is outward → step inward (extra pad keeps feet off corners)
  return { x: hit.qx - hit.nx * inset, z: hit.qz - hit.nz * inset };
}

function containmentBlocks(px, pz, radius) {
  if (!player?.mesh) return false;
  const cx = player.mesh.position.x;
  const cz = player.mesh.position.z + FEET_NUDGE_Z;
  return containmentBlocksFor(cx, cz, px, pz, radius, player.mesh);
}

/** Same blockers Main uses — solids, rooms, 9:16 frame, other cast. */
function actorBlocked(obj, px, pz, radius) {
  const r = radius || NPC_WALK_RADIUS;
  const fromX = obj.position.x;
  const fromZ = obj.position.z + FEET_NUDGE_Z;
  const formation = !!obj?.userData?.formationMove;
  const elimRun = !!obj?.userData?.redLightEliminating;
  // Entrance / DQ corner run: ignore walk-zone / frame / cast so they don't jam
  if (
    elimRun ||
    (formation &&
      ((isNightClubScene() && obj.userData?.crowdExtra) || isRedLightScene()))
  ) {
    return solidBlocked(px, pz, r);
  }
  // Truth-dare / street formation: still skip other cast so rows don't stall
  // red_light: soft-push only (no hard character block)
  return (
    solidBlocked(px, pz, r) ||
    containmentBlocksFor(fromX, fromZ, px, pz, r, obj) ||
    viewBoundsBlock(px, pz, r) ||
    (!formation &&
      !charsCanPushEachOther() &&
      characterBlocked(px, pz, Math.max(r * 0.7, CHAR_SEP_MIN * 0.85), obj))
  );
}

const _viewClampA = new THREE.Vector3();
const _viewClampB = new THREE.Vector3();

/**
 * 9:16 uses a fixed camera — block walking past the visible frame
 * (feet + approx head so the sprite doesn't clip off-screen).
 */
function viewBoundsBlock(px, pz, radius = 22) {
  if (viewportMode !== "9x16") return false;
  camera.updateMatrixWorld(true);
  const edge = 0.92;
  const pad = Math.max(8, radius * 0.35);
  // Sample a few points around the feet + head height along camera-up
  _camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  const samples = [
    [px, pz],
    [px + pad, pz],
    [px - pad, pz],
    [px, pz + pad],
    [px, pz - pad],
  ];
  for (const [sx, sz] of samples) {
    _viewClampA.set(sx, 0, sz).project(camera);
    if (Math.abs(_viewClampA.x) > edge || Math.abs(_viewClampA.y) > edge) {
      return true;
    }
    _viewClampB.set(sx, 0, sz).addScaledVector(_camUp, 78).project(camera);
    if (Math.abs(_viewClampB.x) > edge || Math.abs(_viewClampB.y) > edge) {
      return true;
    }
  }
  return false;
}

/** Soft personal space at feet — stops cast stacking on the same pixel. */
const CHAR_SEP_MIN = 34;
const CHAR_SEP_PUSH = 78;
/** red_light / football / tennis: no hard char-block — movers shove via soft-sep. */
function charsCanPushEachOther(id = activeSceneId) {
  return isRedLightScene(id) || isPlayfieldScene(id);
}

function isSeparableCharacter(obj) {
  if (!obj?.visible || obj.visible === false) return false;
  // DQ corner sprint — ghost through other cast (no soft-sep bump)
  if (obj.userData?.redLightEliminating) return false;
  // Night club crowd only — dense enter/pack; street / doğrulukmu keep soft-sep
  if (obj.userData?.crowdExtra && isNightClubScene()) return false;
  if (obj === player?.mesh) return !occupiedVehicle;
  return obj.userData?.kind === "character" && obj.userData?.editable !== false;
}

function listSeparableCharacters() {
  const out = [];
  if (player?.mesh && isSeparableCharacter(player.mesh)) out.push(player.mesh);
  for (const obj of pickables) {
    if (obj === player?.mesh) continue;
    if (isSeparableCharacter(obj)) out.push(obj);
  }
  return out;
}

/** Another cast member's feet too close to (px,pz)? */
function characterBlocked(px, pz, radius, exceptObj = null) {
  const need = radius > 0 ? radius : CHAR_SEP_MIN;
  for (const obj of listSeparableCharacters()) {
    if (obj === exceptObj) continue;
    if (dragging && obj === dragging) continue;
    // Night club crowd only — don't block peers at the gate
    if (obj.userData?.crowdExtra && isNightClubScene()) continue;
    const ox = obj.position.x;
    const oz = obj.position.z + FEET_NUDGE_Z;
    const dx = px - ox;
    const dz = pz - oz;
    if (dx * dx + dz * dz < need * need) return true;
  }
  return false;
}

function trySepMove(obj, dx, dz) {
  if (!obj || (!dx && !dz)) return;
  const x0 = obj.position.x;
  const z0 = obj.position.z;
  const nx = x0 + dx;
  const nz = z0 + dz;
  const r = obj === player?.mesh ? player.radius || 22 : NPC_WALK_RADIUS;
  const feet = (x, z) => ({ x, z: z + FEET_NUDGE_Z });
  const blocked = (x, z) =>
    solidBlocked(x, z, r) ||
    containmentBlocksFor(feet(x0, z0).x, feet(x0, z0).z, x, z, r, obj);
  if (dx && !blocked(nx, z0 + FEET_NUDGE_Z)) obj.position.x = nx;
  if (dz && !blocked(obj.position.x, nz + FEET_NUDGE_Z)) {
    obj.position.z = nz;
  }
  if (obj.position.x !== x0 || obj.position.z !== z0) {
    syncDepth(obj);
    if (obj === player?.mesh) player.syncRing?.();
  }
}

function actorMoveSpeed(obj) {
  if (obj === player?.mesh) {
    return Math.hypot(player?.vx || 0, player?.vz || 0);
  }
  return Math.hypot(obj.userData?._moveDx || 0, obj.userData?._moveDz || 0);
}

/** Gentle push-apart so sprites don't fully overlap. */
function tickCharacterSeparation(dt) {
  // Pin lineup/seat slots so soft-sep can't shove someone forward (not garage)
  for (const o of listSeparableCharacters()) {
    if (isGarageScene()) break;
    const slot = o.userData?.formationSlot;
    if (!slot || o.userData?.formationMove) continue;
    if (Math.hypot(o.position.x - slot.x, o.position.z - slot.z) > 0.5) {
      o.position.x = slot.x;
      o.position.z = slot.z;
      syncDepth(o);
      if (o === player?.mesh) player.syncRing?.(slot.x, slot.z);
    }
  }
  if (isCampScene()) {
    for (const o of pickables) {
      if (!o.userData?.campFireSeat || o.userData?.formationMove) continue;
      const slot = o.userData.formationSlot;
      if (!slot) continue;
      if (Math.hypot(o.position.x - slot.x, o.position.z - slot.z) > 0.5) {
        o.position.x = slot.x;
        o.position.z = slot.z;
        syncDepth(o);
      }
    }
  }
  const pushMode = charsCanPushEachOther();
  // Red light: keep dense lineup — tennis push (44) was spreading the ALT row
  const sepMin = isRedLightScene()
    ? 28
    : pushMode
      ? 44
      : CHAR_SEP_MIN;
  const sepPush = isRedLightScene()
    ? CHAR_SEP_PUSH
    : pushMode
      ? CHAR_SEP_PUSH * 2.2
      : CHAR_SEP_PUSH;
  const actors = listSeparableCharacters().filter((o) => {
    if (o === dragging) return false;
    if (o.userData?.formationSlot || o.userData?.formationMove) return false;
    // Lineup / waiting on marks — don't pry the ALT row open (tennis sep was)
    if (
      isRedLightScene() &&
      !redLightGame.active &&
      Number.isFinite(o.userData?.redLightLaneX)
    ) {
      return false;
    }
    return true;
  });
  for (let i = 0; i < actors.length; i++) {
    for (let j = i + 1; j < actors.length; j++) {
      const a = actors[i];
      const b = actors[j];
      const ax = a.position.x;
      const az = a.position.z + FEET_NUDGE_Z;
      const bx = b.position.x;
      const bz = b.position.z + FEET_NUDGE_Z;
      let dx = bx - ax;
      let dz = bz - az;
      let dist = Math.hypot(dx, dz);
      if (dist >= sepMin) continue;
      if (dist < 0.05) {
        const ang = (i * 1.7 + j * 2.3) % (Math.PI * 2);
        dx = Math.cos(ang);
        dz = Math.sin(ang);
        dist = 0.05;
      }
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = sepMin - dist;
      const push = Math.min(overlap * (pushMode ? 0.85 : 0.6), sepPush * dt);
      const aPlayer = a === player?.mesh;
      const bPlayer = b === player?.mesh;
      let pushA = push;
      let pushB = push;
      if (pushMode) {
        // Mover shoves the other more; both can still give way
        const aSp = actorMoveSpeed(a);
        const bSp = actorMoveSpeed(b);
        if (aSp > 0.4 && aSp >= bSp * 0.8) {
          pushA = push * 0.25;
          pushB = push * 1.15;
        } else if (bSp > 0.4 && bSp >= aSp * 0.8) {
          pushB = push * 0.25;
          pushA = push * 1.15;
        }
      } else if (aPlayer && !bPlayer) {
        // Prefer sliding NPCs; nudge Main only lightly
        pushA = push * 0.2;
        pushB = push * 0.95;
      } else if (bPlayer && !aPlayer) {
        pushB = push * 0.2;
        pushA = push * 0.95;
      }
      trySepMove(a, -nx * pushA, -nz * pushA);
      trySepMove(b, nx * pushB, nz * pushB);
    }
  }
}

/** px/pz = feet world position (mesh.z + FEET_NUDGE_Z). */
function playerCollides(px, pz, radius) {
  const forming = !!player?.mesh?.userData?.formationMove;
  const elimRun = !!player?.mesh?.userData?.redLightEliminating;
  const skipChar = forming || elimRun || charsCanPushEachOther();
  // Red light entrance / DQ run: don't freeze Main on walk-zone edge or cast
  if ((forming || elimRun) && isRedLightScene()) {
    return solidBlocked(px, pz, radius);
  }
  // Skate/vehicle riders must not clip buildings that on-foot walk-zone mode skips
  const mounted = !!(player?.skating || occupiedVehicle);
  return (
    solidBlocked(px, pz, radius, mounted ? { physics: true } : {}) ||
    containmentBlocks(px, pz, radius) ||
    viewBoundsBlock(px, pz, radius) ||
    (!skipChar &&
      characterBlocked(
        px,
        pz,
        Math.max(radius * 0.7, CHAR_SEP_MIN * 0.85),
        player?.mesh,
      ))
  );
}

function playerFeetCollidesAtMesh(mx, mz, radius) {
  return playerCollides(mx, mz + FEET_NUDGE_Z, radius);
}

/** Buildings / vehicles / props block; interiors are walk-in rooms; roads/animals/balls/boards don't. */
function isSolidItem(item) {
  if (!item || item.kind === "character") return false;
  const p = item.path || "";
  if (usesGroundPlane(item) || /\/props\/road\//i.test(p)) return false;
  if (isInteriorPath(p)) return false; // cutaway rooms — walk onto the floor
  if (isAnimalPath(p)) return false;
  if (isBallPath(p)) return false;
  if (isSkateboardPath(p)) return false; // walk/stand on board — never trap on dismount
  return item.kind === "object";
}

/** Small cars only — no boats, buses, ambulance, ferry. */
function isVaultableCarPath(path) {
  const p = path || "";
  if (!/\/vehicles\//i.test(p)) return false;
  if (/boat|ferry|bus|ambulance|amblance|school/i.test(p)) return false;
  // car / car_2… / jeep / pickup / police
  return /\/vehicles\/(car|jeep|pickup|police)/i.test(p);
}

/** Low props + vaultable cars (bench/bank, table, park bits). */
function isVaultablePath(path) {
  const p = path || "";
  if (isVaultableCarPath(p)) return true;
  if (/\/buildings\//i.test(p) || /\/vehicles\//i.test(p) || isInteriorPath(p)) {
    return false;
  }
  if (/\/props\/road|\/props\/ground|\/balls\/|smallAnimals/i.test(p)) return false;
  // Trees block; don't vault over canopy — only low park props
  if (/\/tree\//i.test(p)) return false;
  if (/outdoorpark|outdoorPark|\/bench|\/table/i.test(p)) return true;
  return (
    /\/props\//i.test(p) &&
    /bench|table|fence|bin|trash|crate|barrier|bollard|planter|pot|stump|rock|log|light/i.test(p)
  );
}

function isVaultableObj(obj) {
  const d = obj?.userData;
  if (!d?.solid || d.ball || d.occupied) return false;
  // occupied vehicle / driving target: no vault
  if (d.vaultable) return true;
  return isVaultablePath(d.path);
}

function solidBlockedExcept(px, pz, radius, except, { physics = false } = {}) {
  if (!physics && streetWalkActive()) return false;
  for (const obj of pickables) {
    if (obj === except) continue;
    if (!obj.userData?.solid) continue;
    if (obj.userData.skateboard || isSkateboardPath(obj.userData.path)) continue;
    if (circleHitsAabb(px, pz, radius, footprintOf(obj))) return true;
  }
  return false;
}

/** Vaultable obstacle ahead of player → landing on the far side. */
function findVaultForPlayer() {
  if (!player?.mesh || player.driving) return null;
  const face = FACE_VEC[player.facing] || FACE_VEC.south;
  const fx = face[0];
  const fz = face[1];
  const px = player.mesh.position.x;
  const pz = player.mesh.position.z + FEET_NUDGE_Z;
  const pr = player.radius || 22;
  let best = null;
  let bestScore = Infinity;
  for (const obj of pickables) {
    if (!isVaultableObj(obj)) continue;
    const box = footprintOf(obj);
    const d = distToFootprint(px, pz, box);
    if (d > 48) continue;
    const ox = box.x - px;
    const oz = box.z - pz;
    const forward = ox * fx + oz * fz;
    if (forward < -8) continue; // mostly behind
    const side = Math.abs(ox * -fz + oz * fx);
    const extent = Math.max(box.hw || 0, box.hd || 0) + 8;
    if (side > extent + 28) continue; // too far beside
    const score = d + Math.max(0, -forward) * 0.5 + side * 0.15;
    if (score < bestScore) {
      bestScore = score;
      best = obj;
    }
  }
  if (!best) return null;
  const box = footprintOf(best);
  const clear = Math.max(box.hw || 20, box.hd || 20) + pr + 18;
  const landX = box.x + fx * clear;
  const landZ = box.z + fz * clear;
  if (solidBlockedExcept(landX, landZ + FEET_NUDGE_Z, pr, best)) {
    // try a bit further
    const landX2 = box.x + fx * clear * 1.35;
    const landZ2 = box.z + fz * clear * 1.35;
    if (solidBlockedExcept(landX2, landZ2 + FEET_NUDGE_Z, pr, best)) return null;
    return { landX: landX2, landZ: landZ2, ignore: best };
  }
  return { landX, landZ, ignore: best };
}

/** Opaque pixel bbox of a texture image (cached). Image y=0 is top. */
const alphaBoundsCache = new WeakMap();

function getAlphaBounds(image) {
  if (!image?.width) return null;
  if (alphaBoundsCache.has(image)) return alphaBoundsCache.get(image);
  const w = image.width;
  const h = image.height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  const step = w * h > 20000 ? 2 : 1;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      if (data[(y * w + x) * 4 + 3] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const bounds =
    maxX < 0
      ? { minX: 0, minY: 0, maxX: w - 1, maxY: h - 1, w, h }
      : { minX, minY, maxX, maxY, w, h };
  alphaBoundsCache.set(image, bounds);
  return bounds;
}

/** Scan all 8 (or available) rotation textures → per-dir opaque bounds. */
function buildAlphaBoundsByDir(rotTextures) {
  const out = {};
  if (!rotTextures) return out;
  for (const dir of DIRS) {
    const tex = rotTextures[dir];
    if (!tex?.image) continue;
    try {
      out[dir] = getAlphaBounds(tex.image);
    } catch {
      /* skip */
    }
  }
  // also keep any non-compass keys (e.g. unknown)
  for (const [dir, tex] of Object.entries(rotTextures)) {
    if (out[dir] || !tex?.image) continue;
    try {
      out[dir] = getAlphaBounds(tex.image);
    } catch {
      /* skip */
    }
  }
  return out;
}

/**
 * Per-dir OBB: long axis follows facing — including diagonals (NE/NW/SE/SW),
 * not just axis-aligned X/Z boxes. Size comes from that dir's opaque sprite.
 */
function vehicleFootprintFromBounds(obj, b, dir) {
  const sc = obj.userData.scale || 1;
  const face = FACE_VEC[dir] || FACE_VEC.south;
  const fx = face[0];
  const fz = face[1];
  const ax = Math.abs(fx);
  const az = Math.abs(fz);
  const ow = Math.max(8, (b.maxX - b.minX + 1) * sc);
  const oh = Math.max(8, (b.maxY - b.minY + 1) * sc);
  const GROUND_K = 0.55;
  // NS → image height is length; EW → image width; çapraz → ikisinin karışımı
  const den = ax + az || 1;
  const along = (az * oh * GROUND_K + ax * ow * 0.88) / den;
  const side = (az * ow * 0.88 + ax * oh * GROUND_K) / den;
  const halfLen = Math.max(12, along * 0.48);
  const halfWid = Math.max(10, side * 0.46);
  // mild rear bias (feet ≈ front); stronger for N/S where body rises in sprite
  const rearShift = along * (0.1 + 0.16 * az);
  return {
    kind: "obb",
    x: obj.position.x - fx * rearShift,
    z: obj.position.z - fz * rearShift,
    fx,
    fz,
    px: -fz,
    pz: fx,
    halfLen,
    halfWid,
    hw: halfWid,
    hd: halfLen,
  };
}

function footprintOf(obj) {
  const d = obj.userData || {};
  const w = (d.w || 32) * (d.scale || 1);
  const h = (d.h || 32) * (d.scale || 1);
  const p = d.path || "";
  if (/\/vehicles\//i.test(p) || d.vehicle) {
    const dir = d.dir || "south";
    const b = d.alphaBoundsByDir?.[dir] || d.alphaBounds;
    if (b && b.w > 0 && b.h > 0) {
      return vehicleFootprintFromBounds(obj, b, dir);
    }
    const face = FACE_VEC[dir] || FACE_VEC.south;
    const halfLen = w * 0.32;
    const halfWid = w * 0.24;
    const rearShift = w * 0.12;
    return {
      kind: "obb",
      x: obj.position.x - face[0] * rearShift,
      z: obj.position.z - face[1] * rearShift,
      fx: face[0],
      fz: face[1],
      px: -face[1],
      pz: face[0],
      halfLen,
      halfWid,
      hw: halfWid,
      hd: halfLen,
    };
  }
  let hw;
  let hd;
  let cx = obj.position.x;
  let cz = obj.position.z;
  if (/\/buildings\//i.test(p)) {
    // Sprite foot is at the south (bottom) of the art — centered AABB stuck out too far in front.
    hw = w * 0.3;
    hd = w * 0.15;
    cz -= hd * 0.65; // shift north so less collision hangs under the facade
  } else if (/\/tree\//i.test(p) || /outdoorPark\/tree/i.test(p)) {
    // Tall billboard: collide only with the trunk near the feet, not the canopy
    hw = Math.max(11, w * 0.11);
    hd = Math.max(10, w * 0.09);
  } else if (isInteriorPath(p)) {
    // unused for collision (interiors are non-solid); kept for selection/overlap helpers
    hw = w * 0.42;
    hd = h * 0.36;
  } else {
    hw = w * 0.28;
    hd = Math.max(w * 0.2, h * 0.18);
  }
  return { kind: "aabb", x: cx, z: cz, hw, hd };
}

function circleHitsAabb(px, pz, radius, box) {
  if (box.kind === "poly" && box.pts?.length) {
    if (pointInPoly(px, pz, box.pts)) return true;
    return distToPolyEdge(px, pz, box.pts) < radius;
  }
  if (box.kind === "obb") {
    const dx = px - box.x;
    const dz = pz - box.z;
    const localF = dx * box.fx + dz * box.fz;
    const localS = dx * box.px + dz * box.pz;
    const cx = Math.max(-box.halfLen, Math.min(localF, box.halfLen));
    const cz = Math.max(-box.halfWid, Math.min(localS, box.halfWid));
    const ex = localF - cx;
    const ez = localS - cz;
    return ex * ex + ez * ez < radius * radius;
  }
  const cx = Math.max(box.x - box.hw, Math.min(px, box.x + box.hw));
  const cz = Math.max(box.z - box.hd, Math.min(pz, box.z + box.hd));
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz < radius * radius;
}

/** Distance from point to footprint surface (0 if inside). */
function distToFootprint(px, pz, box) {
  if (box.kind === "poly" && box.pts?.length) {
    if (pointInPoly(px, pz, box.pts)) return 0;
    return distToPolyEdge(px, pz, box.pts);
  }
  if (box.kind === "obb") {
    const dx = px - box.x;
    const dz = pz - box.z;
    const localF = dx * box.fx + dz * box.fz;
    const localS = dx * box.px + dz * box.pz;
    const ox = Math.max(Math.abs(localF) - box.halfLen, 0);
    const oz = Math.max(Math.abs(localS) - box.halfWid, 0);
    return Math.hypot(ox, oz);
  }
  const ox = Math.max(Math.abs(px - box.x) - box.hw, 0);
  const oz = Math.max(Math.abs(pz - box.z) - box.hd, 0);
  return Math.hypot(ox, oz);
}

/**
 * Prop/building solids. On street with walk-zone on: characters ignore these
 * (only the zone matters). Balls/skate keep physics via { physics: true }.
 */
function solidBlocked(px, pz, radius, { physics = false } = {}) {
  if (!physics && streetWalkActive()) return false;
  for (const obj of pickables) {
    if (!obj.userData?.solid) continue;
    // Skateboards never solid-block characters
    if (obj.userData.skateboard || isSkateboardPath(obj.userData.path)) continue;
    if (circleHitsAabb(px, pz, radius, footprintOf(obj))) return true;
  }
  return false;
}

function wantsIdle(item) {
  return (
    item.kind === "character" ||
    isAnimalPath(item.path) ||
    isInteriorPath(item.path) ||
    /camp_fire/i.test(item.path || "")
  );
}

const IDLE_NAME_CANDIDATES = [
  "idle",
  "sit",
  "dog_idle",
  "dog_standing_idle",
  "cute_cat_idle",
  "cute_fat_dog_idle",
  "bird_standing_idle",
  "standing_idle",
  "breathing-idle",
];

/** Static server directory listing of animations/ (Python http.server). */
async function listAnimSlugs(path) {
  try {
    const res = await fetch(assetUrl(`${path}/animations/`));
    if (!res.ok) return [];
    const html = await res.text();
    const slugs = [];
    for (const m of html.matchAll(/href="([^"?#]+)\/"/gi)) {
      let name = decodeURIComponent(m[1]);
      name = name.replace(/\/$/, "").split("/").pop();
      if (!name || name === ".." || name === ".") continue;
      slugs.push(name);
    }
    return [...new Set(slugs)];
  } catch {
    return [];
  }
}

async function resolveIdleSlug(path) {
  try {
    const meta = await fetch(assetUrl(`${path}/meta.json`)).then((r) => r.json());
    const anims = meta.animations || [];
    // Prefer idle-like, then sit loops, else whatever this state has (chair poses etc.)
    const hit =
      anims.find((a) => /idle/i.test(a)) ||
      anims.find((a) => /sit/i.test(a)) ||
      anims[0];
    if (hit) return hit;
  } catch {
    /* no meta */
  }
  for (const name of IDLE_NAME_CANDIDATES) {
    const url = assetUrl(`${path}/animations/${name}/south/frame_000.png`);
    if (await imageExists(url)) return name;
    if (await imageExists(assetUrl(`${path}/animations/${name}/unknown/frame_000.png`))) {
      return name;
    }
  }
  // Interiors / custom loops: pick first folder under animations/
  const listed = await listAnimSlugs(path);
  if (listed.length) {
    const prefer =
      listed.find((a) => /idle|disco|rotate|sit/i.test(a)) || listed[0];
    return prefer;
  }
  return null;
}

async function loadAnimFrames(path, slug, dir) {
  const frames = [];
  for (let i = 0; i < 48; i++) {
    const url = assetUrl(
      `${path}/animations/${slug}/${dir}/frame_${String(i).padStart(3, "0")}.png`,
    );
    try {
      frames.push(await pixelTexture(url));
    } catch {
      break;
    }
  }
  return frames;
}

/** Bump so in-flight attachRun/Walk/Idle can't overwrite a newer pose. */
function nextCharacterAnimToken(obj) {
  if (!obj?.userData) return 0;
  obj.userData._animSeq = (obj.userData._animSeq || 0) + 1;
  return obj.userData._animSeq;
}

function isCharacterAnimToken(obj, token) {
  return !!obj?.userData && obj.userData._animSeq === token;
}

/** Stop gait immediately; async idle/sit must still be started by caller. */
function stopCharacterGait(obj) {
  if (!obj?.userData) return;
  nextCharacterAnimToken(obj);
  const name = obj.userData.animName;
  if (name === "run" || name === "walk") {
    obj.userData.animName = null;
    obj.userData.anim = null;
  }
}

async function attachIdle(obj, path, dir, { allowSouthFallback = true } = {}) {
  const token = nextCharacterAnimToken(obj);
  const slug = obj.userData.idleSlug || (await resolveIdleSlug(path));
  if (!isCharacterAnimToken(obj, token)) return false;
  if (!slug) return false;
  obj.userData.idleSlug = slug;
  let frames = await loadAnimFrames(path, slug, dir);
  // Don't silently keep playing south idle for other facings when that dir has no clip —
  // caller can show the static rotation instead.
  if (!frames.length && allowSouthFallback && dir !== "south") {
    frames = await loadAnimFrames(path, slug, "south");
  }
  if (!frames.length) {
    frames = await loadAnimFrames(path, slug, "unknown");
  }
  if (!isCharacterAnimToken(obj, token)) return false;
  if (!frames.length) return false;
  obj.userData.animName = "idle";
  obj.userData.anim = {
    frames,
    frame: 0,
    accum: 0,
    fps: 3.5,
    dir,
  };
  setMap(obj, frames[0]);
  return true;
}

async function resolveDanceSlug(path) {
  let candidates = [];
  try {
    const meta = await fetch(assetUrl(`${path}/meta.json`)).then((r) => r.json());
    candidates = meta.animations || [];
  } catch {
    /* no meta */
  }
  if (!candidates.length) {
    candidates = await listAnimSlugs(path);
  }
  // Prefer exact "dance", then custom-dancing / any *danc* slug
  return (
    candidates.find((a) => /^dance$/i.test(a)) ||
    candidates.find((a) => /custom[-_]?danc/i.test(a)) ||
    candidates.find((a) => /danc/i.test(a)) ||
    null
  );
}

async function ensureDanceAvailable(obj) {
  if (!obj?.userData || obj.userData.kind !== "character") return false;
  // Re-probe if previously cached as missing (old resolver missed custom-dancing)
  if (obj.userData.danceSlug) return true;
  const slug = await resolveDanceSlug(obj.userData.path);
  obj.userData.danceSlug = slug;
  return !!slug;
}

async function attachDance(obj, path, dir, { allowSouthFallback = true } = {}) {
  const token = nextCharacterAnimToken(obj);
  const slug =
    obj.userData.danceSlug ||
    (await resolveDanceSlug(path)) ||
    null;
  if (!isCharacterAnimToken(obj, token)) return false;
  if (!slug) return false;
  obj.userData.danceSlug = slug;
  let frames = await loadAnimFrames(path, slug, dir);
  if (!frames.length && allowSouthFallback && dir !== "south") {
    frames = await loadAnimFrames(path, slug, "south");
  }
  if (!frames.length) {
    frames = await loadAnimFrames(path, slug, "unknown");
  }
  if (!isCharacterAnimToken(obj, token)) return false;
  if (!frames.length) return false;
  obj.userData.animName = "dance";
  obj.userData.dancing = true;
  obj.userData.anim = {
    frames,
    frame: 0,
    accum: 0,
    fps: 10,
    dir,
  };
  setMap(obj, frames[0]);
  return true;
}

async function setCharacterDancing(obj, on) {
  if (!obj?.userData || obj.userData.kind !== "character") return false;
  const dir = obj.userData.dir || "south";
  if (on) {
    const ok = await attachDance(obj, obj.userData.path, dir);
    if (!ok) {
      obj.userData.dancing = false;
      statusEl.textContent = "Bu karakterde dance yok";
      return false;
    }
    if (!sceneLoading) schedulePersistScene();
    statusEl.textContent = "Dans açık";
    return true;
  }
  obj.userData.dancing = false;
  await attachIdle(obj, obj.userData.path, dir, { allowSouthFallback: false });
  if (!sceneLoading) schedulePersistScene();
  statusEl.textContent = "Dans kapalı";
  return true;
}

async function resolveWalkSlug(path) {
  const listed = await listAnimSlugs(path);
  const hit =
    listed.find((a) => /^walk$/i.test(a)) ||
    listed.find((a) => /walk/i.test(a) && !/idle/i.test(a));
  if (hit) return hit;
  try {
    const meta = await fetch(assetUrl(`${path}/meta.json`)).then((r) => r.json());
    const anims = meta.animations || [];
    return (
      anims.find((a) => /^walk$/i.test(a)) ||
      anims.find((a) => /walk/i.test(a) && !/idle/i.test(a)) ||
      null
    );
  } catch {
    return null;
  }
}

/** Character walk loop (same pipeline as idle/dance). */
async function attachWalk(obj, path, dir, { allowSouthFallback = true } = {}) {
  const token = nextCharacterAnimToken(obj);
  const slug =
    obj.userData.walkSlug || (await resolveWalkSlug(path)) || "walk";
  if (!isCharacterAnimToken(obj, token)) return false;
  obj.userData.walkSlug = slug;
  let frames = await loadAnimFrames(path, slug, dir);
  if (!frames.length && allowSouthFallback && dir !== "south") {
    frames = await loadAnimFrames(path, slug, "south");
  }
  if (!frames.length) {
    frames = await loadAnimFrames(path, slug, "unknown");
  }
  if (!isCharacterAnimToken(obj, token)) return false;
  if (!frames.length) return false;
  obj.userData.dancing = false;
  obj.userData.animName = "walk";
  obj.userData.anim = {
    frames,
    frame: 0,
    accum: 0,
    fps: isRedLightScene() ? 3.25 : 13,
    dir,
  };
  setMap(obj, frames[0]);
  return true;
}

async function resolveRunSlug(path) {
  const listed = await listAnimSlugs(path);
  const hit =
    listed.find((a) => /^run$/i.test(a)) ||
    listed.find((a) => /run/i.test(a) && !/idle/i.test(a));
  if (hit) return hit;
  try {
    const meta = await fetch(assetUrl(`${path}/meta.json`)).then((r) => r.json());
    const anims = meta.animations || [];
    return (
      anims.find((a) => /^run$/i.test(a)) ||
      anims.find((a) => /run/i.test(a)) ||
      null
    );
  } catch {
    return null;
  }
}

/** Character run loop — used when casting into truth-dare circle. */
async function attachRun(obj, path, dir, { allowSouthFallback = true } = {}) {
  // red_light: only used for cast entrance (scriptActorTo run:true)
  const token = nextCharacterAnimToken(obj);
  const slug = (await resolveRunSlug(path)) || "run";
  if (!isCharacterAnimToken(obj, token)) return false;
  let frames = await loadAnimFrames(path, slug, dir);
  if (!frames.length && allowSouthFallback && dir !== "south") {
    frames = await loadAnimFrames(path, slug, "south");
  }
  if (!frames.length) {
    frames = await loadAnimFrames(path, slug, "unknown");
  }
  if (!isCharacterAnimToken(obj, token)) return false;
  // Fallback to walk if this character has no run clip
  if (!frames.length) {
    return attachWalk(obj, path, dir, { allowSouthFallback });
  }
  obj.userData.dancing = false;
  obj.userData.animName = "run";
  obj.userData.anim = {
    frames,
    frame: 0,
    accum: 0,
    fps: 12,
    dir,
  };
  setMap(obj, frames[0]);
  return true;
}

async function resolveJumpSlug(path) {
  const listed = await listAnimSlugs(path);
  const hit =
    listed.find((a) => /^jump$/i.test(a)) ||
    listed.find((a) => /jump|two-footed-jump/i.test(a));
  if (hit) return hit;
  try {
    const meta = await fetch(assetUrl(`${path}/meta.json`)).then((r) => r.json());
    const anims = meta.animations || [];
    return (
      anims.find((a) => /^jump$/i.test(a)) ||
      anims.find((a) => /jump/i.test(a)) ||
      null
    );
  } catch {
    return null;
  }
}

/** One-shot jump for cast (other players) — same idea as Main startJump. */
async function attachJump(obj, path, dir, { allowSouthFallback = true } = {}) {
  if (isRedLightScene()) return false;
  if (!obj?.userData || obj.userData.kind !== "character") return false;
  if (obj.userData.driving || obj.userData.busy === "jump") return false;
  const token = nextCharacterAnimToken(obj);
  const slug = (await resolveJumpSlug(path)) || "jump";
  if (!isCharacterAnimToken(obj, token)) return false;
  let frames = await loadAnimFrames(path, slug, dir);
  if (!frames.length && allowSouthFallback && dir !== "south") {
    frames = await loadAnimFrames(path, slug, "south");
  }
  if (!frames.length) {
    frames = await loadAnimFrames(path, slug, "unknown");
  }
  if (!isCharacterAnimToken(obj, token)) return false;
  if (!frames.length) return false;
  clearNpcScriptMoves(obj);
  obj.userData.dancing = false;
  obj.userData.sitting = false;
  obj.userData.busy = "jump";
  obj.userData.ollieU = 0;
  obj.userData.animName = "jump";
  obj.userData.anim = {
    frames,
    frame: 0,
    accum: 0,
    fps: 14,
    dir,
    once: true,
  };
  setMap(obj, frames[0]);
  return true;
}

function finishNpcJump(obj) {
  if (!obj?.userData) return;
  obj.userData.busy = null;
  obj.userData.ollieU = 0;
  obj.position.y = 0;
  const dir = obj.userData.dir || "south";
  if (obj.userData.skating) {
    // stay on board — back to idle-ish walk frames if any; else idle
    attachIdle(obj, obj.userData.path, dir, { allowSouthFallback: true }).catch(
      () => {},
    );
    syncSkateboardUnderRider(obj);
  } else {
    attachIdle(obj, obj.userData.path, dir, { allowSouthFallback: true }).catch(
      () => {},
    );
  }
}

/** Load idle+walk clips for all dirs (companion pet). */
async function attachPetClips(obj, path) {
  const idleSlug = (await resolveIdleSlug(path)) || "dog_idle";
  const walkSlug = (await resolveWalkSlug(path)) || "walk";
  const dirs = obj.userData.dirs?.length ? obj.userData.dirs : DIRS;
  const clips = { idle: {}, walk: {} };
  await Promise.all(
    dirs.map(async (dir) => {
      clips.idle[dir] = await loadAnimFrames(path, idleSlug, dir);
      clips.walk[dir] = await loadAnimFrames(path, walkSlug, dir);
      if (!clips.idle[dir].length) {
        clips.idle[dir] = await loadAnimFrames(path, idleSlug, "south");
      }
      if (!clips.walk[dir].length) {
        clips.walk[dir] = clips.idle[dir];
      }
      }),
    );
  obj.userData.idleSlug = idleSlug;
  obj.userData.walkSlug = walkSlug;
  obj.userData.clips = clips;
  obj.userData.animName = "idle";
  const dir = obj.userData.dir || "south";
  const frames = clips.idle[dir] || clips.idle.south || [];
  if (!frames.length) return false;
  obj.userData.anim = { frames, frame: 0, accum: 0, fps: 3.5, dir };
  setMap(obj, frames[0]);
  return true;
}

function setPetClip(obj, animName, dir) {
  const clips = obj.userData.clips;
  if (!clips) return;
  const bucket = clips[animName] || clips.idle;
  let frames = bucket?.[dir] || bucket?.south || clips.idle?.south;
  if (!frames?.length) return;
  const same =
    obj.userData.animName === animName &&
    obj.userData.anim?.dir === dir &&
    obj.userData.anim?.frames === frames;
  if (same) return;
  obj.userData.animName = animName;
  obj.userData.dir = dir;
  obj.userData.anim = {
    frames,
    frame: 0,
    accum: 0,
    fps: animName === "walk" ? 9 : 3.5,
    dir,
  };
  setMap(obj, frames[0]);
}

async function spawnCompanion() {
  if (!player?.mesh) return;
  if (companion) {
    // toggle off
    scene.remove(companion);
    const i = pickables.indexOf(companion);
    if (i >= 0) pickables.splice(i, 1);
    if (selected === companion) selectObject(null);
    companion = null;
    disposePetColRing();
    statusEl.textContent = "Pet gitti";
    return;
  }
  const facing = player.facing || "south";
  const behind = {
    south: [0, -1],
    north: [0, 1],
    east: [-1, 0],
    west: [1, 0],
    "south-east": [-Math.SQRT1_2, -Math.SQRT1_2],
    "south-west": [Math.SQRT1_2, -Math.SQRT1_2],
    "north-east": [-Math.SQRT1_2, Math.SQRT1_2],
    "north-west": [Math.SQRT1_2, Math.SQRT1_2],
  }[facing] || [0, -1];
  const x = player.mesh.position.x + behind[0] * COMPANION_OFFSET;
  const z = player.mesh.position.z + behind[1] * COMPANION_OFFSET;
  statusEl.textContent = "Pet geliyor…";
  const item = {
    kind: "object",
    id: "companion-dog",
    label: "pet dog",
    path: COMPANION_PATH,
    thumbs: [
      assetUrl(`${COMPANION_PATH}/south.png`),
      assetUrl(`${COMPANION_PATH}/rotations/south.png`),
    ],
  };
  const obj = await spawnItem(item, x, z);
  obj.userData.companion = true;
  obj.userData.solid = false;
  await attachPetClips(obj, COMPANION_PATH);
  companion = obj;
  syncPetColRing();
  statusEl.textContent = "Pet yanında";
}

function tickCompanions(dt) {
  // Only P-key companion follows — catalog animals stay where placed
  if (!companion || !player?.mesh) return;
  if (!pickables.includes(companion)) {
    companion = null;
    return;
  }
  // Hide with player while driving — don't keep walking beside the car
  if (occupiedVehicle) {
    companion.visible = false;
    if (petColRing) petColRing.visible = false;
    return;
  }
  if (!companion.visible) companion.visible = true;
  // Editor drag wins — don't yank the pet back while placing it
  if (dragging === companion) {
    syncPetColRing();
    return;
  }
  const follow = player.mesh;
  const px = follow.position.x;
  const pz = follow.position.z;
  const face = player.facing || "south";
  const behind = {
    south: [0, -1],
    north: [0, 1],
    east: [-1, 0],
    west: [1, 0],
    "south-east": [-Math.SQRT1_2, -Math.SQRT1_2],
    "south-west": [Math.SQRT1_2, -Math.SQRT1_2],
    "north-east": [-Math.SQRT1_2, Math.SQRT1_2],
    "north-west": [Math.SQRT1_2, Math.SQRT1_2],
  }[face] || [0, -1];
  const tx = px + behind[0] * COMPANION_OFFSET;
  const tz = pz + behind[1] * COMPANION_OFFSET;
  const dx = tx - companion.position.x;
  const dz = tz - companion.position.z;
  const dist = Math.hypot(dx, dz);
  if (dist > COMPANION_FOLLOW_START) {
    const nx = dx / dist;
    const nz = dz / dist;
    const step = Math.min(dist - COMPANION_FOLLOW_STOP, COMPANION_SPEED * dt);
    companionTryStep(nx * step, nz * step);
    const facing = dirFromVector(nx, nz) || companion.userData.dir || "south";
    setPetClip(companion, "walk", facing);
  } else if (dist > COMPANION_FOLLOW_STOP) {
    const nx = dx / dist;
    const nz = dz / dist;
    companionTryStep(nx * COMPANION_SPEED * 0.45 * dt, nz * COMPANION_SPEED * 0.45 * dt);
    const facing = dirFromVector(nx, nz) || companion.userData.dir || "south";
    setPetClip(companion, "walk", facing);
  } else {
    setPetClip(companion, "idle", companion.userData.dir || face);
  }
  const clamped = projectIntoWalkZone(
    companion.position.x,
    companion.position.z,
    PET_COL_RADIUS,
  );
  companion.position.x = clamped.x;
  companion.position.z = clamped.z;
  syncDepth(companion);
  syncPetColRing();
}

/** Pet follows with the same blockers as characters (solids + walk/col). */
function companionTryStep(dx, dz) {
  if (!companion) return 0;
  const x0 = companion.position.x;
  const z0 = companion.position.z;
  const nx = x0 + dx;
  const nz = z0 + dz;
  const r = PET_COL_RADIUS;
  const blocked = (x, z) => {
    const feetZ = z + PET_FEET_NUDGE_Z;
    return (
      solidBlocked(x, feetZ, r, { physics: true }) ||
      containmentBlocksFor(x0, z0 + PET_FEET_NUDGE_Z, x, feetZ, r, companion) ||
      viewBoundsBlock(x, feetZ, r)
    );
  };
  if (dx && !blocked(nx, z0)) companion.position.x = nx;
  if (dz && !blocked(companion.position.x, nz)) companion.position.z = nz;
  if (
    companion.position.x === x0 &&
    companion.position.z === z0 &&
    dx &&
    dz &&
    !blocked(nx, nz)
  ) {
    companion.position.x = nx;
    companion.position.z = nz;
  }
  return Math.hypot(companion.position.x - x0, companion.position.z - z0);
}

function rotationUrl(path, dir) {
  return assetUrl(`${path.replace(/\/$/, "")}/rotations/${dir}.png`);
}

/** rotations/dir.png or flat dir.png (skateboard 68x68/base layout). */
function rotationUrlCandidates(path, dir) {
  const base = path.replace(/\/$/, "");
  return [
    assetUrl(`${base}/rotations/${dir}.png`),
    assetUrl(`${base}/${dir}.png`),
  ];
}

function imageExists(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

async function firstExistingUrl(urls) {
  for (const url of urls) {
    if (await imageExists(url)) return url;
  }
  return null;
}

async function probeDirs(path) {
  const available = [];
  await Promise.all(
    DIRS.map(async (dir) => {
      if (await firstExistingUrl(rotationUrlCandidates(path, dir))) available.push(dir);
    }),
  );
  if (!available.length) {
    for (const name of ["unknown", "south"]) {
      if (await firstExistingUrl(rotationUrlCandidates(path, name))) {
        available.push(name);
        break;
      }
    }
  }
  if (!available.length && (await imageExists(assetUrl(`${path}/south.png`)))) {
    available.push("south");
  }
  // keep compass order
  const order = [...DIRS, "unknown"];
  return order.filter((d) => available.includes(d));
}

/** Prefetch all 8 (or available) rotation textures so facing is instant. */
async function loadRotationTextures(path, dirs) {
  const map = {};
  await Promise.all(
    dirs.map(async (dir) => {
      try {
        const url = await firstExistingUrl(rotationUrlCandidates(path, dir));
        if (url) map[dir] = await pixelTexture(url);
      } catch {
        /* missing dir — filled later if the object is selected */
      }
    }),
  );
  if (!map.south) {
    try {
      map.south = (await loadAnyTexture(rotationUrlCandidates(path, "south"))).tex;
    } catch {
      /* */
    }
  }
  return map;
}

function applyFacing(obj, dir) {
  const d = obj.userData;
  if (!dir) return false;
  const cached = d.rotTextures?.[dir];
  if (cached) {
    d.dir = dir;
    // Stale walk/idle frames would overwrite this on the next tickAnims
    if (d.anim && d.anim.dir !== dir) {
      d.anim = null;
      d.animName = null;
    }
    setMap(obj, cached);
    return true;
  }
  if (d.dirs?.includes(dir)) {
    // Do not set d.dir before setDirection — it early-returns when equal
    setDirection(obj, dir, { recordUndo: false });
    return true;
  }
  return false;
}

function applyScale(obj) {
  const d = obj.userData;
  const displayW = d.w * d.scale;
  const displayH = d.h * d.scale;
  if (d.layer === "ground") {
    // PlaneGeometry(1,1) unit quad → scale to pixel size
    obj.scale.set(displayW, displayH, 1);
  } else {
    obj.scale.set(displayW, displayH, 1);
  }
}

function setMap(obj, tex) {
  obj.material.map = tex;
  obj.material.needsUpdate = true;
  const d = obj.userData;
  // Lock character/pet display size (Main uses fixed baseScale) so anim
  // frame swaps never resize the sprite.
  const lockSize =
    d.kind === "character" || d.companion || isAnimalPath(d.path || "");
  if (lockSize) {
    if (!d.baseW || !d.baseH) {
      d.baseW = tex.image.width;
      d.baseH = tex.image.height;
    }
    d.w = d.baseW;
    d.h = d.baseH;
  } else {
    d.w = tex.image.width;
    d.h = tex.image.height;
  }
  // Garage idle/walk frame swaps must keep scene scale (admin/live included)
  if (isGarageScene() && d.kind === "character") {
    d.scale = GARAGE_CHAR_SCALE;
  }
  if (obj.userData.vehicle || isVehiclePath(obj.userData.path)) {
    try {
      const dir = obj.userData.dir || "south";
      const byDir = obj.userData.alphaBoundsByDir || {};
      // prefer precomputed for this exact dir (all 8); refresh if missing
      const b = byDir[dir] || getAlphaBounds(tex.image);
      byDir[dir] = b;
      obj.userData.alphaBoundsByDir = byDir;
      obj.userData.alphaBounds = b;
    } catch (err) {
      console.warn("alphaBounds", err);
    }
  }
  applyScale(obj);
}

async function setDirection(obj, dir, { recordUndo = true } = {}) {
  const d = obj.userData;
  if (!d.dirs?.includes(dir) && !d.rotTextures?.[dir]) return;
  const prevDir = d.dir;
  const visualOk =
    d.anim?.dir === dir ||
    (!d.anim && d.rotTextures?.[dir] && obj.material?.map === d.rotTextures[dir]);
  if (prevDir === dir && visualOk) return;
  if (recordUndo && obj.userData?.editable) {
    pushUndo({
      undo() {
        setDirection(obj, prevDir, { recordUndo: false });
      },
    });
  }
  d.dir = dir;
  // Characters / pets: reload facing clip (keep dance if toggled on).
  if ((d.idleSlug || d.anim || d.kind === "character") && !d.vehicle && !d.ball) {
    if (d.kind === "character" && d.dancing) {
      const danced = await attachDance(obj, d.path, dir, { allowSouthFallback: false });
      if (danced) {
        schedulePersistScene();
        refreshInspector();
        return;
      }
      d.dancing = false;
    }
    const ok = await attachIdle(obj, d.path, dir, { allowSouthFallback: false });
    if (ok) {
      schedulePersistScene();
      refreshInspector();
      return;
    }
  }
  if (d.rotTextures?.[dir]) {
    d.anim = null; // stop south idle from overwriting the facing sprite
    setMap(obj, d.rotTextures[dir]);
    schedulePersistScene();
    refreshInspector();
    return;
  }
  if (dir === "south" && d.fallbackSouth) {
    try {
      const { tex } = await loadAnyTexture(rotationUrlCandidates(d.path, "south"));
      d.rotTextures = d.rotTextures || {};
      d.rotTextures.south = tex;
      setMap(obj, tex);
      refreshInspector();
      return;
    } catch {
      /* fall through */
    }
  }
  try {
    const url = await firstExistingUrl(rotationUrlCandidates(d.path, dir));
    if (!url) throw new Error("no rotation url");
    const tex = await pixelTexture(url);
    d.rotTextures = d.rotTextures || {};
    d.rotTextures[dir] = tex;
    if (!d.dirs.includes(dir)) d.dirs.push(dir);
    setMap(obj, tex);
    refreshInspector();
  } catch (err) {
    console.warn("dir failed", dir, err);
  }
}

async function spawnItem(item, x, z, opts = {}) {
  const { tex } = await loadAnyTexture(item.thumbs);
  let dirs = await probeDirs(item.path);
  // Vehicles/buildings/skateboard: always try full 8-dir atlas
  const wantFull =
    isVehiclePath(item.path) ||
    /\/buildings\//i.test(item.path || "") ||
    /\/skateboard\//i.test(item.path || "");
  const rotTextures = await loadRotationTextures(
    item.path,
    wantFull ? DIRS : dirs.length ? dirs : DIRS,
  );
  const fromTex = DIRS.filter((d) => rotTextures[d]);
  if (fromTex.length) dirs = fromTex;
  else if (rotTextures.unknown) dirs = ["unknown"];
  const scale = opts.scale != null ? Number(opts.scale) : defaultScale(item);
  const w = tex.image.width;
  const h = tex.image.height;
  const tileable = isRoadTileItem(item);
  const baseTile = item.tileSize || w || 64;
  const tileSize = baseTile * scale;
  // exactPos / free drop: no grid snap (Shift+ok extend uses exactPos)
  const dir =
    (opts.dir && dirs.includes(opts.dir) && opts.dir) ||
    (dirs.includes("south") ? "south" : dirs[0] || "south");
  const userData = {
    kind: item.kind,
    catalogId: item.id,
    catalogKey: `${item.id}:${item.path}`,
    label: item.label,
    path: item.path,
      w,
      h,
      scale,
    dir,
    dirs,
    rotTextures,
    fallbackSouth: true,
    editable: opts.editable !== false,
    solid: isSolidItem(item),
    ball: isBallPath(item.path),
    vehicle: isVehiclePath(item.path),
    skateboard: isSkateboardPath(item.path),
    vaultable: isVaultablePath(item.path),
    tileable,
    baseTile,
    tileSize,
    traffic: !!opts.traffic,
  };
  if (opts.traffic) {
    userData.editable = false;
    userData.solid = true;
  }
  if (hasEditableCollision(item.path)) {
    if (isMultiColObject(item.path)) {
      userData.cols = [
        defaultColData(),
        defaultColData(),
        defaultColData(),
      ];
      userData.colActiveIndex = 0;
      userData.col = userData.cols[0];
    } else {
      userData.col = defaultColData();
    }
    userData.solid = false;
  }
  if (userData.vehicle) {
    // all 8 facings (DIRS) scanned up front — collision switches with dir
    userData.alphaBoundsByDir = buildAlphaBoundsByDir(rotTextures);
    userData.alphaBounds = userData.alphaBoundsByDir[dir] || null;
    const n = Object.keys(userData.alphaBoundsByDir).length;
    if (n < 8) {
      console.warn(`vehicle ${item.path}: alpha bounds for ${n}/8 dirs`, Object.keys(userData.alphaBoundsByDir));
    }
  }
  if (userData.ball) {
    const br = Math.max(10, ((w * scale) / 2) * 0.55);
    userData.physics = { vx: 0, vz: 0, r: br };
  }

  let obj;
  if (usesGroundPlane(item)) {
    // Flat on ground — isometric building art must NOT stand up as billboards
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.05,
      depthWrite: false,
      side: THREE.DoubleSide, // reliable pick/drag under ortho camera
    });
    obj = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    obj.rotation.x = -Math.PI / 2;
    obj.position.set(x, 0.08, z);
    obj.scale.set(w * scale, h * scale, 1);
    userData.layer = "ground";
    userData.tileable = true;
  } else {
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.05,
    depthWrite: false,
  });
    if (/\/buildings\//i.test(item.path || "")) patchBuildingSeeThrough(mat);
    obj = new THREE.Sprite(mat);
    obj.center.set(0.5, 0);
    obj.scale.set(w * scale, h * scale, 1);
    obj.position.set(x, 0, z);
    userData.layer = "sprite";
  }

  obj.userData = userData;
  if (item.kind === "character") {
    // Keep intended gather/home — not mid-entrance garage coords
    obj.userData.spawnX = x;
    obj.userData.spawnZ = z;
    // Garage display scale is scene-local; homeScale is what other scenes restore
    if (!isGarageScene()) {
      obj.userData.homeScale = isGarageDisplayScale(scale) ? 1 : scale;
    } else if (
      obj.userData.homeScale == null ||
      isGarageDisplayScale(obj.userData.homeScale)
    ) {
      obj.userData.homeScale = 1;
    }
    // User-placed cast travels across scenes (not JSON props / traffic / loading)
    if (
      !sceneLoading &&
      !opts.traffic &&
      opts.editable !== false &&
      opts.partyMember !== false
    ) {
      obj.userData.partyMember = true;
    }
  }

  // Street cast: appear at post office first (never flash at click / screen center)
  const streetEntrance =
    isStreetLikeScene() &&
    item.kind === "character" &&
    !sceneLoading &&
    !opts.traffic &&
    opts.playEntrance !== false &&
    !!findScenePostOffice();
  if (streetEntrance) {
    const exit = postOfficeGarageExit(findScenePostOffice());
    obj.position.set(exit.x, 0, exit.z);
  }

  // Prefer cached rotation for initial facing
  if (rotTextures[dir]) setMap(obj, rotTextures[dir]);
  syncDepth(obj);
  scene.add(obj);
  pickables.push(obj);

  if (wantsIdle(item)) {
    statusEl.textContent = "Idle yükleniyor…";
    await attachIdle(obj, item.path, dir);
    statusEl.textContent = "Hazır";
  }

  // Street: walk from garage → scene JSON player spot (not live Main)
  if (streetEntrance) {
    const home = streetGatherTarget;
    const ang = Math.random() * Math.PI * 2;
    const rad = 18 + Math.random() * 16;
    const slot = {
      x: home.x + Math.cos(ang) * rad,
      z: home.z + Math.sin(ang) * rad,
    };
    beginPostOfficeEntrance(obj, slot, { stagger: 0.15 });
    statusEl.textContent = "Postane garajından ortaya geliyor…";
  }

  // Red light: reject 11th+ character before select/undo
  if (
    isRedLightScene() &&
    item.kind === "character" &&
    !sceneLoading &&
    !opts.traffic &&
    opts.redLightLineup !== false &&
    countRedLightCast() > RED_LIGHT_CAST_MAX
  ) {
    detachPlacedObject(obj);
    disposePlacedObject(obj);
    statusEl.textContent = `Max ${RED_LIGHT_CAST_MAX} karakter`;
    return null;
  }

  if (opts.select !== false) selectObject(obj);
  if (opts.recordUndo !== false && !opts.traffic) pushSpawnUndo(obj);

  // Red light: re-line cast at south edge facing north
  if (
    isRedLightScene() &&
    item.kind === "character" &&
    !sceneLoading &&
    !opts.traffic &&
    opts.redLightLineup !== false
  ) {
    await setRedLightCastCount(countRedLightCast());
  } else if (!sceneLoading && !opts.traffic && opts.editable !== false) {
    schedulePersistScene();
  }
  if (
    obj?.userData?.partyMember &&
    partySnapshotEnabled &&
    !sceneLoading &&
    !opts.traffic
  ) {
    snapshotPartyFromWorld();
  }
  return obj;
}

function roundSceneNum(n, digits = 2) {
  const p = 10 ** digits;
  return Math.round(Number(n) * p) / p;
}

/** Snapshot one walkable polygon slot. */
function serializeOneCol(col) {
  if (!col) return null;
  return {
    enabled: !!col.enabled,
    pts: (col.pts || []).map((p) => ({
      fx: roundSceneNum(p.fx, 4),
      fz: roundSceneNum(p.fz, 4),
    })),
  };
}

/** Snapshot night_club / garage walkable polygon(s). */
function serializeCol(obj) {
  if (!hasEditableCollision(obj?.userData?.path)) return null;
  return serializeOneCol(ensureColData(obj));
}

function serializeCols(obj) {
  if (!isMultiColObject(obj?.userData?.path)) return null;
  const cols = ensureColsData(obj);
  return cols.map((c) => serializeOneCol(c));
}

function applySerializedCol(obj, colData) {
  if (!obj || !colData || !hasEditableCollision(obj.userData?.path)) return;
  if (isMultiColObject(obj.userData.path)) {
    applySerializedCols(obj, [colData]);
    return;
  }
  obj.userData.col = cloneColData(colData);
  syncColSolid(obj);
}

function applySerializedCols(obj, colsData) {
  if (!obj || !isMultiColObject(obj.userData?.path)) return;
  const list = Array.isArray(colsData) ? colsData : [];
  obj.userData.cols = [];
  for (let i = 0; i < COL_SLOT_COUNT; i++) {
    obj.userData.cols[i] = cloneColData(list[i] || (i === 0 ? list[0] : null));
  }
  obj.userData.colActiveIndex = 0;
  obj.userData.col = obj.userData.cols[0];
  // Saved garage cols — don't auto "Ekrana al" overwrite
  obj.userData.colsPlacedInView = true;
  syncColSolid(obj);
}

function serializeWalkZone() {
  if (!isWalkZoneScene()) return undefined;
  const z = ensureStreetWalkZone();
  return {
    enabled: !!z.enabled,
    pts: z.pts.map(([x, zz]) => [roundSceneNum(x), roundSceneNum(zz)]),
  };
}

function applyWalkZone(data) {
  if (!data || typeof data !== "object") {
    sceneWalkZone = { enabled: false, pts: defaultStreetWalkPts() };
    return;
  }
  const pts = Array.isArray(data.pts)
    ? data.pts
        .map((p) => {
          if (Array.isArray(p) && p.length >= 2) return [Number(p[0]), Number(p[1])];
          if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.z))) {
            return [Number(p.x), Number(p.z)];
          }
          return null;
        })
        .filter(Boolean)
    : [];
  sceneWalkZone = {
    enabled: !!data.enabled,
    pts: pts.length >= 3 ? pts : defaultStreetWalkPts(),
  };
}

function serializeScene() {
  const objects = [];
  for (const obj of pickables) {
  const d = obj.userData;
    // Party cast is stored separately and travels between scenes
    if (!d?.editable || d.companion || d.crowdExtra || d.partyMember || d.tennisCast)
      continue;
    const entry = {
      kind: d.kind || "object",
      id: d.catalogId || null,
      path: d.path,
      // Prefer home/spawn so mid-entrance garage coords aren't saved
      x: roundSceneNum(
        d.spawnX != null ? d.spawnX : obj.position.x,
      ),
      z: roundSceneNum(
        d.spawnZ != null ? d.spawnZ : obj.position.z,
      ),
      scale: roundSceneNum(d.scale ?? 1),
      dir: d.dir || "south",
    };
    if (d.dancing) entry.dancing = true;
    // Garage: up to 3 cols; other rooms: single col
    const cols = serializeCols(obj);
    if (cols) {
      entry.cols = cols;
      entry.col = cols[0];
    } else {
      const col = serializeCol(obj);
      if (col) entry.col = col;
    }
    objects.push(entry);
  }
  const out = {
    version: 1,
    revision: sceneRevision || 0,
    sceneId: activeSceneId || undefined,
    label:
      sceneCatalog.find((s) => s.id === activeSceneId)?.label || undefined,
    viewport: viewportMode,
    bg: bgMode,
    ...(isCampScene()
      ? {
          darken: campDarken,
          lights: campLights.map((l) => ({
            id: l.id,
            x: roundSceneNum(l.x),
            z: roundSceneNum(l.z),
            radius: roundSceneNum(l.radius),
            strength: l.strength,
          })),
        }
      : {}),
    player: player?.mesh
      ? {
          x: roundSceneNum(player.mesh.position.x),
          z: roundSceneNum(player.mesh.position.z),
          facing: player.facing || "south",
        }
      : { x: 0, z: 200, facing: "south" },
    objects,
  };
  const wz = serializeWalkZone();
  if (wz) out.walkZone = wz;
  const teamZones = serializeTennisTeamZones();
  if (teamZones) out.teamZones = teamZones;
  // Street traffic lane Z — sarı east (sol→sağ) / mavi west (sağ→sol)
  if (isStreetLikeScene()) {
    out.trafficLanes = {
      east: roundSceneNum(getTrafficLaneZ("east")),
      west: roundSceneNum(getTrafficLaneZ("west")),
    };
  }
  return out;
}

function applyTrafficLanesFromScene(data) {
  const lanes = data?.trafficLanes;
  if (!lanes || typeof lanes !== "object") return false;
  let applied = false;
  if (Number.isFinite(Number(lanes.east))) {
    trafficLanes.east = Number(lanes.east);
    applied = true;
  }
  if (Number.isFinite(Number(lanes.west))) {
    trafficLanes.west = Number(lanes.west);
    applied = true;
  }
  if (applied) {
    try {
      localStorage.setItem(
        TRAFFIC_LANE_KEY,
        JSON.stringify({
          east: getTrafficLaneZ("east"),
          west: getTrafficLaneZ("west"),
        }),
      );
    } catch {
      /* */
    }
  }
  return applied;
}

function persistScene() {
  try {
    localStorage.setItem(SCENE_STORAGE_KEY, JSON.stringify(serializeScene()));
  } catch (err) {
    console.warn("persistScene", err);
  }
}

function schedulePersistScene() {
  if (sceneLoading) return;
  clearTimeout(scenePersistTimer);
  scenePersistTimer = setTimeout(() => persistScene(), 400);
}

function findCatalogItem(entry) {
  if (!entry) return null;
  const path = entry.path;
  if (entry.id && path) {
    const byKey = catalogItemById.get(`${entry.id}:${path}`);
    if (byKey) return byKey;
  }
  if (path) {
    for (const it of catalogItemById.values()) {
      if (it.path === path) return it;
    }
  }
  return null;
}

function clearEditableSceneObjects() {
  selectObject(null);
  // Clear pets too so scene swaps don't leave the previous dog behind
  const doomed = pickables.filter((o) => o.userData?.editable);
  for (const obj of doomed) {
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
  companion = null;
  disposePetColRing();
  undoStack.length = 0;
}

function listPartyCharacters() {
  return pickables.filter((o) => {
    if (o.userData?.kind !== "character") return false;
    if (o.userData?.companion) return false;
    // Street cast, crowd (10/20/50), tennis NPCs — all travel between scenes
    return !!(
      o.userData?.partyMember ||
      o.userData?.tennisCast ||
      o.userData?.crowdExtra ||
      o.userData?.tennisFan
    );
  });
}

/** Remove every traveling cast member (no leftovers to stack on restore). */
function clearAllPartyCharacters() {
  const doomed = [...listPartyCharacters()];
  for (const obj of doomed) {
    clearNpcScriptMoves(obj);
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
  return doomed.length;
}

function snapshotPartyFromWorld() {
  // Keep live /katil actors marked as traveling cast (never disposable crowd)
  for (const [lid, obj] of liveUsers) {
    if (!obj?.userData || !obj.parent) continue;
    obj.userData.liveUserId = lid;
    obj.userData.partyMember = true;
    obj.userData.crowdExtra = false;
    obj.userData.editable = false;
    if (obj.userData.liveUserName) obj.userData.label = obj.userData.liveUserName;
  }
  const list = [];
  const seen = new Set();
  const garageSnap = isGarageScene();
  for (const o of listPartyCharacters()) {
    if (seen.has(o)) continue;
    seen.add(o);
    const d = o.userData || {};
    const liveId = d.liveUserId || null;
    // Outside garage, current scale is home. Inside garage, never save 0.75.
    if (!garageSnap) d.homeScale = partyHomeScaleOf({ scale: d.scale ?? 1 });
    const homeScale = partyHomeScaleOf(d);
    d.homeScale = homeScale;
    list.push({
      path: d.path,
      id: d.catalogId || null,
      scale: homeScale,
      dir: d.dir || "south",
      liveUserId: liveId,
      liveUserName: d.liveUserName || null,
      // Live players are not crowd NPCs
      crowdExtra: !liveId && !!d.crowdExtra,
    });
  }
  // Also keep liveUsers that somehow lost party flags
  for (const [lid, obj] of liveUsers) {
    if (!obj?.parent || seen.has(obj)) continue;
    seen.add(obj);
    const d = obj.userData || {};
    if (!garageSnap) d.homeScale = partyHomeScaleOf({ scale: d.scale ?? 1 });
    const homeScale = partyHomeScaleOf(d);
    d.homeScale = homeScale;
    list.push({
      path: d.path,
      id: d.catalogId || null,
      scale: homeScale,
      dir: d.dir || "south",
      liveUserId: lid,
      liveUserName: d.liveUserName || null,
      crowdExtra: false,
    });
  }
  persistentParty = list;
}

async function restorePartyIntoScene() {
  if (!persistentParty.length) return 0;
  // Wipe any survivors so restore never stacks (e.g. 50 → 75)
  clearAllPartyCharacters();
  liveUsers.clear();
  const home = streetGatherTarget || player?.mesh?.position || { x: 0, z: 200 };
  const club = isNightClubScene();
  const street = isStreetLikeScene();
  const garageScene = isGarageScene();
  const clubSlots = club ? nightClubCrowdSlots(persistentParty.length) : [];
  const garageSlots = garageScene
    ? garageColCrowdSlots(persistentParty.length)
    : [];
  const gate = club ? nightClubEntranceGate() : null;
  const post = street ? findScenePostOffice() : null;
  const garage = post ? postOfficeGarageExit(post) : null;
  const dirs = ["south", "south-east", "south-west", "east", "west"];
  let placed = 0;
  for (let i = 0; i < persistentParty.length; i++) {
    const entry = persistentParty[i];
    const item = findCatalogItem(entry);
    if (!item) continue;
    const dir =
      club || garageScene ? dirs[i % dirs.length] : entry.dir || "south";
    const slot = garageScene
      ? garageSlots[i] || null
      : club
        ? clubSlots[i] || null
        : null;
    const ang = (i / Math.max(persistentParty.length, 1)) * Math.PI * 2;
    const rad = 22 + (i % 3) * 10;
    const gather = slot
      ? { x: slot.x, z: slot.z }
      : {
          x: home.x + Math.cos(ang) * rad,
          z: home.z + Math.sin(ang) * rad,
        };
    let spawnX;
    let spawnZ;
    if (club && gate) {
      // Queue at sol-alt entrance, then run onto floor
      const lane = i % 8;
      const wave = Math.floor(i / 8);
      spawnX = gate.x + 6 + lane * 12 + wave * 3 + (Math.random() - 0.5) * 4;
      spawnZ = gate.z - 4 - (Math.random() - 0.5) * 5;
    } else if (street && garage) {
      // Start at post office — startStreetPostOfficeEntrances walks them in
      const lane = i % 8;
      const wave = Math.floor(i / 8);
      spawnX = garage.x + (lane - 3.5) * 10;
      spawnZ = garage.z + wave * 8;
    } else if (slot) {
      spawnX = slot.x;
      spawnZ = slot.z;
    } else {
      spawnX = gather.x;
      spawnZ = gather.z;
    }
    try {
      const homeScale = partyHomeScaleOf({
        scale: entry.scale,
        homeScale: entry.scale,
      });
      const obj = await spawnItem(item, gather.x, gather.z, {
        dir,
        scale: garageScene ? GARAGE_CHAR_SCALE : homeScale,
        exactPos: true,
        recordUndo: false,
        select: false,
        playEntrance: false,
        partyMember: false,
      });
      // Override spawnItem position — gather is home; visual start is gate/garage
      // Garage slots are feet XZ — convert to mesh so FEET_NUDGE_Z stays inside the band
      if (garageScene && slot) {
        const mesh = meshFromFeet(slot.x, slot.z);
        const home = meshFromFeet(gather.x, gather.z);
        obj.position.set(mesh.x, 0, mesh.z);
        obj.userData.spawnX = home.x;
        obj.userData.spawnZ = home.z;
      } else {
        obj.position.set(spawnX, 0, spawnZ);
        obj.userData.spawnX = gather.x;
        obj.userData.spawnZ = gather.z;
      }
      obj.userData.homeScale = homeScale;
      if (!garageScene) restoreCharacterHomeScale(obj);
      obj.userData.partyMember = true;
      obj.userData.editable = true;
      obj.userData.redLightBench = false;
      obj.userData.redLightDq = false;
      obj.userData.redLightEliminating = false;
      obj.userData.redLightFinished = false;
      obj.userData.redLightFinishing = false;
      obj.visible = true;
      if (slot?.colSlot != null) {
        obj.userData.garageColSlot = slot.colSlot;
      }
      if (entry.liveUserId) {
        const lid = String(entry.liveUserId);
        const lname = String(entry.liveUserName || entry.liveUserId);
        obj.userData.liveUserId = lid;
        obj.userData.liveUserName = lname;
        obj.userData.label = lname;
        obj.userData.editable = false;
        obj.userData.crowdExtra = false;
        liveUsers.set(lid, obj);
      } else {
        obj.userData.crowdExtra = entry.crowdExtra !== false;
      }
      syncDepth(obj);
      if ((club || garageScene) && slot) {
        obj.userData.formationMove = true;
        const dest = garageScene
          ? meshFromFeet(slot.x, slot.z)
          : { x: slot.x, z: slot.z };
        scriptActorTo(obj, dest.x, dest.z, {
          run: true,
          faceDir: dir,
          idleOnArrive: !garageScene,
          wait: i * 0.12,
          onDone: () => {
            obj.userData.formationMove = false;
            if (garageScene) {
              // Clear pin — garage cols are walk zones, not locked seats
              obj.userData.formationSlot = null;
              pullFeetIntoGarageCol(obj);
              attachIdle(obj, obj.userData.path, dir, {
                allowSouthFallback: true,
              }).catch(() => {});
              return;
            }
            attachDance(obj, obj.userData.path, dir, {
              allowSouthFallback: true,
            })
              .then((ok) => {
                if (ok) return;
                return attachIdle(obj, obj.userData.path, dir, {
                  allowSouthFallback: true,
                });
              })
              .catch(() => {});
          },
        });
      }
      placed += 1;
    } catch (err) {
      console.warn("party restore", err);
    }
  }
  return placed;
}

/** NPC traffic on street road — car_2→car_5→pickup, L↔R off-screen. */
const TRAFFIC_PATHS = [
  "assets/vehicles/car_2/168x168/day",
  "assets/vehicles/car_3/168x168/day",
  "assets/vehicles/car_4/168x168/day",
  "assets/vehicles/car_5/168x168/day",
  "assets/vehicles/pickup/168x168/day",
];
const TRAFFIC_SPAWN_X = 420;
const TRAFFIC_DESPAWN_X = 450;
const TRAFFIC_SPEED = 175;
const TRAFFIC_LANE_KEY = "skate_life_traffic_lanes_v1";
let trafficEnabled = false;
let trafficQueueIdx = 0;
let trafficSpawnTimer = 0;
let trafficSpawning = false;
/** east = sol→sağ, west = sağ→sol — ayrı Z çizgileri */
/** @type {{ east: number | null, west: number | null }} */
let trafficLanes = { east: null, west: null };
/** @type {THREE.Group | null} */
let trafficLaneGizmo = null;
/** @type {"east" | "west" | null} */
let trafficLaneDragDir = null;

function findStreetRoad() {
  return (
    pickables.find((o) => /\/props\/road\//i.test(o.userData?.path || "")) || null
  );
}

function defaultTrafficLanes() {
  const road = findStreetRoad();
  const base = road ? road.position.z : 568;
  return { east: base - 22, west: base + 22 };
}

function loadTrafficLaneZ() {
  try {
    const raw = localStorage.getItem(TRAFFIC_LANE_KEY);
    if (!raw) {
      // migrate old single-lane key if present
      const old = localStorage.getItem("skate_life_traffic_lane_z");
      if (old != null && Number.isFinite(Number(old))) {
        const z = Number(old);
        trafficLanes = { east: z - 18, west: z + 18 };
      }
      return;
    }
    const data = JSON.parse(raw);
    if (data && typeof data === "object") {
      if (Number.isFinite(Number(data.east))) trafficLanes.east = Number(data.east);
      if (Number.isFinite(Number(data.west))) trafficLanes.west = Number(data.west);
    }
  } catch {
    /* */
  }
}

function saveTrafficLaneZ() {
  try {
    localStorage.setItem(
      TRAFFIC_LANE_KEY,
      JSON.stringify({
        east: getTrafficLaneZ("east"),
        west: getTrafficLaneZ("west"),
      }),
    );
  } catch {
    /* */
  }
}

function getTrafficLaneZ(dir) {
  const d = dir === "west" ? "west" : "east";
  const v = trafficLanes[d];
  if (v != null && Number.isFinite(v)) return v;
  const defs = defaultTrafficLanes();
  return defs[d];
}

function disposeTrafficLaneGizmo() {
  if (!trafficLaneGizmo) return;
  trafficLaneGizmo.traverse((n) => {
    n.geometry?.dispose?.();
    if (n.material) {
      if (Array.isArray(n.material)) n.material.forEach((m) => m.dispose?.());
      else n.material.dispose?.();
    }
  });
  trafficLaneGizmo.parent?.remove(trafficLaneGizmo);
  trafficLaneGizmo = null;
}

function addTrafficLaneVisual(g, dir, z, color, handleColor) {
  const matLine = new THREE.LineBasicMaterial({
    color,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const pts = [
    new THREE.Vector3(-TRAFFIC_SPAWN_X, 6, z),
    new THREE.Vector3(TRAFFIC_SPAWN_X, 6, z),
  ];
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    matLine,
  );
  line.frustumCulled = false;
  line.renderOrder = 100001;
  g.add(line);

  const strip = new THREE.Mesh(
    new THREE.BoxGeometry(TRAFFIC_SPAWN_X * 2, 2, 24),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.2,
      depthTest: false,
      depthWrite: false,
    }),
  );
  strip.position.set(0, 3, z);
  strip.userData.trafficLaneHit = true;
  strip.userData.trafficLaneDir = dir;
  strip.frustumCulled = false;
  strip.renderOrder = 100000;
  g.add(strip);

  for (const x of [-TRAFFIC_SPAWN_X, 0, TRAFFIC_SPAWN_X]) {
    const handle = new THREE.Mesh(
      new THREE.SphereGeometry(15, 14, 14),
      new THREE.MeshBasicMaterial({
        color: handleColor,
        depthTest: false,
        depthWrite: false,
      }),
    );
    handle.position.set(x, 10, z);
    handle.userData.trafficLaneHit = true;
    handle.userData.trafficLaneDir = dir;
    handle.frustumCulled = false;
    handle.renderOrder = 100002;
    g.add(handle);
  }
}

function updateTrafficLaneGizmo() {
  // Şerit konumları street.json / localStorage’da — çizgiler yayında görünmesin
  disposeTrafficLaneGizmo();
}

function setTrafficLaneZ(dir, z) {
  const d = dir === "west" ? "west" : "east";
  trafficLanes[d] = z;
  for (const obj of pickables) {
    if (!obj.userData?.traffic) continue;
    if (obj.userData.trafficDir !== d) continue;
    obj.position.z = z;
    syncDepth(obj);
  }
  updateTrafficLaneGizmo();
  saveTrafficLaneZ();
  if (!sceneLoading) schedulePersistScene();
}

function clearTraffic() {
  const doomed = pickables.filter((o) => o.userData?.traffic);
  for (const obj of doomed) {
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
  trafficSpawning = false;
  trafficSpawnTimer = 0.6;
  trafficLaneDragDir = null;
}

function syncTrafficForScene() {
  if (isStreetLikeScene()) {
    trafficEnabled = true;
    trafficSpawnTimer = 0.4;
    const defs = defaultTrafficLanes();
    if (trafficLanes.east == null) trafficLanes.east = defs.east;
    if (trafficLanes.west == null) trafficLanes.west = defs.west;
    disposeTrafficLaneGizmo();
  } else {
    trafficEnabled = false;
    clearTraffic();
    disposeTrafficLaneGizmo();
  }
}

async function spawnNextTrafficCar() {
  const path = TRAFFIC_PATHS[trafficQueueIdx % TRAFFIC_PATHS.length];
  trafficQueueIdx += 1;
  const item = findCatalogItem({ path });
  if (!item) {
    console.warn("traffic: katalogda yok", path);
    return;
  }
  const goEast = Math.random() < 0.5;
  const dir = goEast ? "east" : "west";
  const laneZ = getTrafficLaneZ(dir);
  const x0 = goEast ? -TRAFFIC_SPAWN_X : TRAFFIC_SPAWN_X;
  const vx = goEast ? TRAFFIC_SPEED : -TRAFFIC_SPEED;
  const obj = await spawnItem(item, x0, laneZ, {
    dir,
    scale: 1,
    exactPos: true,
    recordUndo: false,
    select: false,
    editable: false,
    traffic: true,
  });
  if (!obj) return;
  obj.userData.traffic = true;
  obj.userData.trafficDir = dir;
  obj.userData.trafficVx = vx;
  obj.userData.editable = false;
  syncDepth(obj);
}

function campBoatSpeed() {
  return 46 + Math.random() * 40;
}

function campBoatWait() {
  return 0.8 + Math.random() * 6.4;
}

function isCampBoatObj(obj) {
  return /boat/i.test(obj?.userData?.path || "");
}

function campBoatGoesWest(obj) {
  const dir = obj?.userData?.dir || "";
  if (/west/.test(dir)) return true;
  if (/east/.test(dir)) return false;
  return obj?.userData?.campBoatDir === "west";
}

function campBoatEdge(obj) {
  const halfView = Math.abs(camera?.right) || 236;
  const halfSprite = ((obj?.userData?.w || 168) * (obj?.userData?.scale || 1)) * 0.5;
  return halfView + halfSprite + 28;
}

function syncCampBoatLane(obj) {
  if (!isCampBoatObj(obj)) return;
  obj.userData.campBoat = true;
  obj.userData.campBoatDir = campBoatGoesWest(obj) ? "west" : "east";
  obj.userData.campBoatLaneZ = obj.position.z;
  if (obj.userData.spawnX == null) obj.userData.spawnX = obj.position.x;
  obj.userData.spawnZ = obj.position.z;
}

/** Camp: the two placed boats loop across the water. East from the left edge, west from the right. */
function tickCampBoats(dt) {
  if (!isCampScene()) return;
  for (const obj of pickables) {
    if (!isCampBoatObj(obj)) continue;
    if (obj === occupiedVehicle || obj.userData?.driver) continue;
    if (obj.userData.campBoatLaneZ == null) syncCampBoatLane(obj);
    if (dragging === obj) {
      syncCampBoatLane(obj);
      obj.userData.campBoatHold = 0;
      continue;
    }
    const west = campBoatGoesWest(obj);
    obj.userData.campBoatDir = west ? "west" : "east";
    const edge = campBoatEdge(obj);
    obj.position.z = obj.userData.campBoatLaneZ;
    if (obj.userData.campBoatHold > 0) {
      obj.userData.campBoatHold -= dt;
      obj.position.x = west ? edge : -edge;
      syncDepth(obj);
      continue;
    }
    if (!obj.userData.campBoatSpeed) obj.userData.campBoatSpeed = campBoatSpeed();
    obj.position.x += (west ? -obj.userData.campBoatSpeed : obj.userData.campBoatSpeed) * dt;
    const exited = (!west && obj.position.x > edge) || (west && obj.position.x < -edge);
    if (exited) {
      obj.position.x = west ? edge : -edge;
      obj.userData.campBoatHold = campBoatWait();
      obj.userData.campBoatSpeed = campBoatSpeed();
    }
    syncDepth(obj);
  }
}

function tickTraffic(dt) {
  if (!trafficEnabled) return;

  for (const obj of [...pickables]) {
    if (!obj.userData?.traffic) continue;
    const vx = obj.userData.trafficVx || 0;
    obj.position.x += vx * dt;
    syncDepth(obj);
    if (obj.position.x > TRAFFIC_DESPAWN_X || obj.position.x < -TRAFFIC_DESPAWN_X) {
      detachPlacedObject(obj);
      disposePlacedObject(obj);
    }
  }

  if (trafficSpawning) return;
  if (pickables.some((o) => o.userData?.traffic)) return;
  trafficSpawnTimer -= dt;
  if (trafficSpawnTimer > 0) return;
  trafficSpawning = true;
  spawnNextTrafficCar()
    .catch((err) => console.warn("traffic spawn", err))
    .finally(() => {
      trafficSpawning = false;
      trafficSpawnTimer = 1.4 + Math.random() * 2.2;
    });
}

/** postoffice_day — stand just outside the garage / front facade. */
function findScenePostOffice() {
  return pickables.find((o) => /\/postoffice\//i.test(o.userData?.path || ""));
}

function postOfficeGarageExit(post) {
  const w = (post.userData?.w || 256) * (post.userData?.scale || 1);
  const dir = post.userData?.dir || "west";
  const face = FACE_VEC[dir] || FACE_VEC.west;
  // Past collision AABB (scale 1.85 buildings need more than w*0.4)
  const box = footprintOf(post);
  const edge =
    box.kind === "aabb"
      ? Math.abs(face[0]) * box.hw + Math.abs(face[1]) * box.hd
      : w * 0.35;
  const dist = Math.max(160, edge + NPC_WALK_RADIUS + 48, w * 0.55);
  return {
    x: post.position.x + face[0] * dist,
    z: post.position.z + face[1] * dist,
    facing: dir,
  };
}

/** Send Main/NPC out of post office garage toward gather (orta) — walk anim for NPCs. */
function beginPostOfficeEntrance(obj, dest, { stagger = 0, isPlayer = false } = {}) {
  const post = findScenePostOffice();
  if (!post || !obj) return false;
  const exit = postOfficeGarageExit(post);
  const jx = stagger ? (Math.random() - 0.5) * 28 : 0;
  const jz = stagger ? (Math.random() - 0.5) * 28 : 0;
  const tx = Number(dest?.x);
  const tz = Number(dest?.z);
  const destX = Number.isFinite(tx) ? tx : streetGatherTarget.x;
  const destZ = Number.isFinite(tz) ? tz : streetGatherTarget.z;
  // Nudge out of garage / solids before walking (was freezing on first blocked step)
  const preferDx = destX - (exit.x + jx);
  const preferDz = destZ - (exit.z + jz);
  const faceFallback = FACE_VEC[exit.facing] || FACE_VEC.west;
  const clear = findClearSpawn(
    exit.x + jx,
    exit.z + jz,
    preferDx || faceFallback[0],
    preferDz || faceFallback[1],
    isPlayer ? player?.radius || 22 : NPC_WALK_RADIUS,
  );
  const sx = clear.x;
  const sz = clear.z;
  const dx = destX - sx;
  const dz = destZ - sz;
  const dist = Math.hypot(dx, dz);
  const walkDir = dirFromVector(dx, dz) || exit.facing || "west";

  if (isPlayer) {
    if (occupiedVehicle) exitVehicle();
    if (player?.skating && occupiedSkateboard) exitSkateboard();
    player.stopActions?.();
    player.mesh.position.set(sx, 0, sz);
    player.mesh.visible = true;
    player.facing = walkDir;
    player.syncRing?.(sx, sz);
    if (player.syncDepth) player.syncDepth(player.mesh);
    if (dist > 16) player.startScriptMove(dx, dz, dist);
    return true;
  }

  // Reveal only at garage — never mid-plaza from a previous spawn slot
  obj.position.set(sx, 0, sz);
  obj.visible = true;
  obj.userData.dir = walkDir;
  applyFacing(obj, walkDir);
  syncDepth(obj);
  clearNpcScriptMoves(obj);
  if (dist > 16) {
    // Walk clip (not idle) while moving — like Main
    attachWalk(obj, obj.userData.path, walkDir, { allowSouthFallback: true }).catch(
      () => {},
    );
    enqueueNpcWalk(obj, dx, dz, dist, 110, stagger, {
      onDone: () => {
        stopCharacterGait(obj);
        attachIdle(obj, obj.userData.path, obj.userData.dir || walkDir, {
          allowSouthFallback: true,
        }).catch(() => {});
      },
    });
  } else {
    attachIdle(obj, obj.userData.path, walkDir, { allowSouthFallback: true }).catch(
      () => {},
    );
  }
  return true;
}

/** Street play: Main + cast exit garage → JSON player home (fixed gather). */
function startStreetPostOfficeEntrances(gather) {
  const post = findScenePostOffice();
  if (!post) return false;
  // Only refresh gather when scene load passes JSON player; never from live Main
  if (gather && Number.isFinite(gather.x) && Number.isFinite(gather.z)) {
    streetGatherTarget = { x: gather.x, z: gather.z };
  }
  const dest = { x: streetGatherTarget.x, z: streetGatherTarget.z };
  clearNpcScriptMoves();
  let n = 0;
  if (player?.mesh) {
    if (beginPostOfficeEntrance(player.mesh, dest, { isPlayer: true })) n += 1;
  }
  const chars = pickables.filter(
    (o) => o.userData?.kind === "character" && o.userData?.editable !== false,
  );
  chars.forEach((obj, i) => {
    // Fan gather spots so the cast doesn't land on one pixel
    const ang = (i / Math.max(chars.length, 1)) * Math.PI * 2;
    const rad = 22 + (i % 3) * 10;
    const slot = {
      x: dest.x + Math.cos(ang) * rad,
      z: dest.z + Math.sin(ang) * rad,
    };
    if (beginPostOfficeEntrance(obj, slot, { stagger: 0.25 + i * 0.45 })) n += 1;
  });
  if (n > 0) statusEl.textContent = "Postane garajından ortaya geliyor…";
  return n > 0;
}

async function loadScene(data, { persist = true, carryParty = true } = {}) {
  if (!data || Number(data.version) !== 1) {
    throw new Error("Geçersiz sahne JSON (version: 1 bekleniyor)");
  }
  sceneLoading = true;
  statusEl.textContent = "Sahne yükleniyor…";
  try {
    // Full reload wipes live actors — drop truth-dare session state
    truthDareActive = false;
    truthDareSnapshot = new Map();
    campPlayToken += 1;
    if (player?.mesh?.userData) player.mesh.userData.campFireSeat = false;
    try {
      clearTruthDareFormationLocks();
    } catch {
      /* helpers may not be ready on first boot */
    }
    // Remember cast before wipe — they travel to the next scene
    if (carryParty && partySnapshotEnabled) snapshotPartyFromWorld();
    clearTraffic();
    // Full party wipe (tennisCast / crowdExtra / fans) — avoid 50→75 stack on restore
    clearAllPartyCharacters();
    clearCrowdExtras();
    if (data.revision != null) sceneRevision = Number(data.revision) || 0;
    if (data.sceneId) activeSceneId = String(data.sceneId);
    else activeSceneId = null;
    highlightSceneSlot(activeSceneId);
    if (data.bg === "black" || data.bg === "grass") applyBackgroundMode(data.bg);
    campLights =
      isCampScene() && Array.isArray(data.lights)
        ? data.lights.map((l) => normalizeCampLight(l))
        : [];
    selectedCampLightId = null;
    campLightDrag = null;
    setCampDarken(isCampScene() ? data.darken : 0, { persist: false });
    if (data.viewport === "9x16" || data.viewport === "fill") {
      applyViewportMode(data.viewport);
    }
    clearEditableSceneObjects();
    applyWalkZone(isWalkZoneScene() ? data.walkZone : null);
    if (isTennisScene()) applyTennisTeamZones(data.teamZones);
    else applyTennisTeamZones(null);
    tennisZoneEditTeam = null;
    syncStreetWalkUi();
    if (player?.mesh && data.player) {
      player.mesh.position.x = Number(data.player.x) || 0;
      player.mesh.position.z = Number(data.player.z) || 200;
      if (data.player.facing) player.facing = data.player.facing;
      player.syncRing?.();
      if (player.syncDepth) player.syncDepth(player.mesh);
      if (viewportMode !== "9x16") syncCameraRig(player.mesh.position);
      else syncCameraRig(MAP_VIEW);
    }
    const entries = Array.isArray(data.objects) ? data.objects : [];
    let placed = 0;
    let missing = 0;
    for (const entry of entries) {
      // Party cast is restored separately — skip character entries baked into JSON
      if (entry?.partyMember) continue;
      const item = findCatalogItem(entry);
      if (!item) {
        missing += 1;
        console.warn("sahne: katalogda yok", entry.path);
        continue;
      }
      const obj = await spawnItem(item, Number(entry.x) || 0, Number(entry.z) || 0, {
        scale: entry.scale != null ? Number(entry.scale) : undefined,
        dir: entry.dir,
        exactPos: true,
        recordUndo: false,
        select: false,
        playEntrance: false,
      });
      if (entry.sceneOverlay) obj.userData.sceneOverlay = entry.sceneOverlay;
      if (Array.isArray(entry.cols) && entry.cols.length) {
        applySerializedCols(obj, entry.cols);
      } else if (entry.col) {
        applySerializedCol(obj, entry.col);
      }
      if (entry.dancing && obj.userData.kind === "character") {
        await setCharacterDancing(obj, true);
      }
      placed += 1;
    }
    selectObject(null);
    // Scene JSON trafficLanes wins over stale localStorage defaults
    applyTrafficLanesFromScene(data);
    let partyN = 0;
    if (carryParty) partyN = await restorePartyIntoScene();
    if (persist) persistScene();
    syncTrafficForScene();
    // Street: Main + cast → JSON player home; later spawns use same fixed point
    if (isStreetLikeScene()) {
      const dest = data.player
        ? {
            x: Number(data.player.x) || -0.33,
            z: Number(data.player.z) || 188.96,
          }
        : { x: -0.33, z: 188.96 };
      streetGatherTarget = { x: dest.x, z: dest.z };
      if (!startStreetPostOfficeEntrances(dest)) {
        statusEl.textContent =
          missing > 0
            ? `Sahne: ${placed} obje (${missing} eksik asset)`
            : `Sahne yüklendi · ${placed} obje`;
      }
    } else {
      statusEl.textContent =
        missing > 0
          ? `Sahne: ${placed} obje (${missing} eksik asset)`
          : `Sahne yüklendi · ${placed} obje`;
    }
    if (partyN > 0) {
      statusEl.textContent = `${statusEl.textContent || "Hazır"} · parti ${partyN}`;
    }
    if (isFootballScene()) selectFootballPitch();
    if (isGarageScene()) {
      for (const o of listPartyCharacters()) {
        ensureActorInsideGarageCol(o);
        applyGarageCharacterScale(o);
        o.userData.formationSlot = null;
        o.userData.formationMove = false;
      }
      if (player?.mesh) {
        ensureActorInsideGarageCol(player.mesh);
        player.mesh.userData.formationSlot = null;
        player.mesh.userData.formationMove = false;
      }
      if (partyN > 0) {
        const zones = garageEnabledColPolys().length || 3;
        const parts = splitEvenCounts(partyN, zones).join("/");
        statusEl.textContent = `Garage · parti ${partyN} → ${parts} (3 col)`;
      }
    }
    if (isRedLightScene()) {
      redLightCastCount = Math.min(
        RED_LIGHT_CAST_MAX,
        Math.max(0, countRedLightCast()),
      );
      syncRedLightCastUi();
      stopRedLightGame({ clearDq: true });
      showRedLightPlayPrompt();
      const ready = countRedLightCast();
      statusEl.textContent =
        ready > 0
          ? `Red light · ${ready} kişi hazır · /play ile başla (max ${RED_LIGHT_CAST_MAX})`
          : `Red light · /play ile başla (Main)`;
    } else {
      stopRedLightGame({ clearDq: true });
    }
    if (isTennisScene()) {
      tennisCastCount = 0;
      tennisPlayLinedUp = false;
      tennisMatchActive = false;
      tennisMatchOver = false;
      tennisMatchEnding = false;
      tennisMatchRoster = null;
      if (tennisMatchEndTimer) {
        clearTimeout(tennisMatchEndTimer);
        tennisMatchEndTimer = null;
      }
      resetTennisRallyState();
      clearTennisFans();
      syncTennisLiveSimUi();
      ensureTennisFootballBall().catch(() => {});
      const ready = listPartyCharacters().length + (player?.mesh ? 1 : 0);
      statusEl.textContent =
        ready > 1
          ? `Tenis · ${ready} kişi hazır · /play ile 1v1 veya 2v2`
          : `Tenis · /play ile başla`;
    }
  } finally {
    sceneLoading = false;
    partySnapshotEnabled = true;
    syncStreetBgm();
    syncHelpTicker(activeSceneId);
  }
}

async function copySceneJson() {
  const json = JSON.stringify(serializeScene(), null, 2);
  persistScene();
  try {
    await navigator.clipboard.writeText(json);
    statusEl.textContent = "Sahne JSON panoya kopyalandı";
  } catch {
    if (sceneJsonEl && sceneModal) {
      sceneJsonEl.value = json;
      sceneModal.classList.remove("hidden");
      sceneJsonEl.focus();
      sceneJsonEl.select();
      statusEl.textContent = "Panoya yazılamadı — JSON kutudan kopyala";
      return;
    }
    statusEl.textContent = "JSON kopyalanamadı";
  }
}

function openSceneLoadModal() {
  if (!sceneModal || !sceneJsonEl) return;
  sceneJsonEl.value = "";
  sceneModal.classList.remove("hidden");
  sceneJsonEl.focus();
}

function closeSceneModal() {
  sceneModal?.classList.add("hidden");
}

async function applySceneFromModal() {
  const raw = sceneJsonEl?.value?.trim();
  if (!raw) {
    statusEl.textContent = "JSON boş";
    return;
  }
  try {
    const data = JSON.parse(raw);
    closeSceneModal();
    await loadScene(data);
  } catch (err) {
    console.warn(err);
    statusEl.textContent = "JSON okunamadı: " + (err.message || err);
  }
}

async function clearSavedScene() {
  if (!confirm("Yerleştirilmiş objeler silinsin mi? (localStorage da temizlenir)")) return;
  sceneLoading = true;
  try {
    clearTraffic();
    trafficEnabled = false;
    disposeTrafficLaneGizmo();
    activeSceneId = null;
    highlightSceneSlot(null);
    applyWalkZone(null);
    syncStreetWalkUi();
    clearEditableSceneObjects();
    try {
      localStorage.removeItem(SCENE_STORAGE_KEY);
    } catch {
      /* */
    }
    statusEl.textContent = "Sahne temizlendi";
  } finally {
    sceneLoading = false;
  }
}

sceneCopyBtn?.addEventListener("click", () => {
  copySceneJson();
});
sceneLoadBtn?.addEventListener("click", () => openSceneLoadModal());
sceneClearBtn?.addEventListener("click", () => {
  clearSavedScene();
});

truthDareCrowdEl?.addEventListener("click", (e) => {
  const btn = e.target?.closest?.("button[data-crowd]");
  if (!btn || btn.classList.contains("hidden")) return;
  const n = Number(btn.getAttribute("data-crowd"));
  if (!TRUTH_DARE_CROWD_COUNTS.includes(n)) return;
  if (!isCrowdScene()) return;
  setTruthDareCrowdCount(n).catch((err) => {
    console.warn(err);
    statusEl.textContent = err.message || String(err);
  });
});
redLightCastEl?.addEventListener("click", (e) => {
  const btn = e.target?.closest?.("button[data-rlcast]");
  if (!btn) return;
  const n = Number(btn.getAttribute("data-rlcast"));
  if (!Number.isFinite(n) || n < 1 || n > RED_LIGHT_CAST_MAX) return;
  if (!isRedLightScene()) return;
  setRedLightCastCount(n).catch((err) => {
    console.warn(err);
    statusEl.textContent = err.message || String(err);
  });
});
sceneModalCancel?.addEventListener("click", () => closeSceneModal());
sceneModalApply?.addEventListener("click", () => {
  applySceneFromModal();
});
sceneModal?.addEventListener("click", (e) => {
  if (e.target === sceneModal) closeSceneModal();
});
window.addEventListener("beforeunload", () => {
  if (!sceneLoading) persistScene();
});

function highlightSceneSlot(sceneId) {
  sceneSlotsEl?.querySelectorAll(".scene-slot").forEach((slot) => {
    const on = slot.getAttribute("data-scene") === sceneId;
    slot.classList.toggle("active", on);
    slot.querySelectorAll("button[data-scene]").forEach((btn) => {
      btn.classList.toggle("active", on);
    });
  });
}

async function fetchSceneCatalog() {
  try {
    const res = await fetch(new URL("./scenes/index.json", import.meta.url).href, {
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.scenes) ? data.scenes : [];
  } catch {
    return [];
  }
}

function renderSceneSlots() {
  if (!sceneSlotsEl) return;
  sceneSlotsEl.innerHTML = "";
  if (!sceneCatalog.length) {
    sceneSlotsEl.classList.add("hidden");
    return;
  }
  sceneSlotsEl.classList.remove("hidden");
  for (const s of sceneCatalog) {
    const slot = document.createElement("div");
    slot.className = "scene-slot";
    slot.dataset.scene = s.id;
    if (s.id === activeSceneId) slot.classList.add("active");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = s.label || s.id;
    btn.dataset.scene = s.id;
    btn.title = `${s.label || s.id} — sahneyi yükle`;
    if (s.id === activeSceneId) btn.classList.add("active");
    btn.addEventListener("click", () => {
      loadNamedScene(s.id).catch((err) => {
        console.warn(err);
        statusEl.textContent = err.message || String(err);
      });
    });

    slot.appendChild(btn);
    sceneSlotsEl.appendChild(slot);
  }
}

async function fetchSceneFile(file) {
  const res = await fetch(new URL(`./scenes/${file}`, import.meta.url).href, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Sahne bulunamadı: ${file}`);
  const data = await res.json();
  if (!data || Number(data.version) !== 1) {
    throw new Error(`Geçersiz sahne dosyası: ${file}`);
  }
  return data;
}

/**
 * Overlay scenes (e.g. dogrulukmu_cesaretmi) reuse street.json and only
 * append their extra objects — no separate full street copy.
 */
async function resolveSceneData(sceneId, overlay) {
  const baseId = overlay?.base || null;
  if (!baseId) return overlay;
  const baseMeta = sceneCatalog.find((s) => s.id === baseId);
  const baseFile = baseMeta?.file || `${baseId}.json`;
  const base = await fetchSceneFile(baseFile);
  const extra = Array.isArray(overlay.objects) ? overlay.objects : [];
  return {
    ...base,
    ...Object.fromEntries(
      Object.entries(overlay).filter(
        ([k]) => k !== "objects" && k !== "base" && overlay[k] != null,
      ),
    ),
    base: baseId,
    objects: [
      ...(base.objects || []),
      ...extra.map((o) => ({ ...o, sceneOverlay: sceneId })),
    ],
    walkZone: overlay.walkZone || base.walkZone,
    player: overlay.player || base.player,
  };
}

function clearSceneOverlayObjects(overlayId) {
  const doomed = pickables.filter((o) => o.userData?.sceneOverlay === overlayId);
  for (const obj of doomed) {
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
  return doomed.length;
}

function truthDareActorPool() {
  const pool = [];
  if (player?.mesh) pool.push(player.mesh);
  for (const o of pickables) {
    if (o.userData?.kind !== "character") continue;
    if (o.userData?.editable === false) continue;
    if (o.userData?.companion) continue;
    if (o === player?.mesh) continue;
    pool.push(o);
  }
  return pool;
}

function syncTruthDareCrowdUi() {
  const panel = truthDareCrowdEl;
  if (!panel) return;
  // Street / night club / garage: boy/girl kalabalık
  const show = isCrowdScene();
  const club = isNightClubScene();
  const garage = isGarageScene();
  panel.classList.toggle("hidden", !show);
  panel.title = club
    ? "Night club dans alanına boy/girl kalabalık"
    : garage
      ? "Garage col zonlarına boy/girl kalabalık"
      : "Street’te sayı seç → doğrulukmu_cesaretmi’ye geç";
  panel.querySelectorAll("button[data-crowd]").forEach((btn) => {
    const n = Number(btn.getAttribute("data-crowd"));
    btn.classList.remove("hidden");
    btn.classList.toggle("active", show && n === truthDareCrowdCount);
  });
  syncRedLightCastUi();
}

function syncRedLightCastUi() {
  const panel = redLightCastEl;
  if (!panel) return;
  const show = isRedLightScene();
  panel.classList.toggle("hidden", !show);
  panel.querySelectorAll("button[data-rlcast]").forEach((btn) => {
    const n = Number(btn.getAttribute("data-rlcast"));
    btn.classList.toggle("active", show && n === redLightCastCount);
  });
  syncTennisLiveSimUi();
}

function formatTennisLiveStats() {
  const { a, b } = tennisLive;
  const score =
    tennisPlayLinedUp || tennisRally.scoreA || tennisRally.scoreB
      ? ` · skor ${tennisRally.scoreA}-${tennisRally.scoreB} (ilk ${TENNIS_WIN_SCORE})`
      : "";
  return `A ${a.likes}·${a.gifts} (${a.power}) · B ${b.likes}·${b.gifts} (${b.power})${score}`;
}

function resetTennisRallyState() {
  tennisRally.zone = null;
  tennisRally.zoneBounces = 0;
  tennisRally.outBounces = 0;
  tennisRally.lastHitTeam = null;
  tennisRally.wasFast = false;
  tennisRally.lockUntil = 0;
  tennisRally.hitLockUntil = 0;
  tennisRally.hardHitTeam = null;
  tennisRally.postBounceHitAfter = 0;
  tennisRally.pointDead = false;
}

function ballTennisTeamAt(x, z) {
  for (const t of ["a", "b"]) {
    const zone = ensureTennisTeamZone(t);
    if (!zone.enabled || !zone.pts?.length) continue;
    if (pointInPoly(x, z, zone.pts)) return t;
  }
  return null;
}

/** Scoring team's sideline fans (+ Main if supporting) dance 2s. */
function celebrateTennisPointFans(scorer) {
  if (scorer !== "a" && scorer !== "b") return;
  const gen = ++tennisFanDanceGen;
  if (tennisFanDanceTimer) {
    clearTimeout(tennisFanDanceTimer);
    tennisFanDanceTimer = null;
  }
  const face = scorer === "a" ? "south" : "north";
  const danced = [];
  for (const o of pickables) {
    if (o === player?.mesh) continue;
    if (o.userData?.kind !== "character") continue;
    if (!o.userData?.tennisFan) continue;
    if (o.userData?.tennisSupportTeam !== scorer) continue;
    if (o.visible === false) continue;
    clearNpcScriptMoves(o);
    stopCharacterGait(o);
    o.userData.anim = null;
    o.userData.animName = null;
    danced.push(o);
    attachDance(o, o.userData.path, face, { allowSouthFallback: true }).catch(
      () => {},
    );
  }
  const mainSupports =
    !!player?.mesh?.userData?.tennisFan &&
    player.mesh.userData.tennisSupportTeam === scorer;
  if (mainSupports) {
    player.facing = face;
    player.stopActions?.();
    player.startDance?.();
    player.applyFrame?.();
  }
  tennisFanDanceTimer = setTimeout(() => {
    tennisFanDanceTimer = null;
    if (gen !== tennisFanDanceGen) return;
    for (const o of danced) {
      if (!o?.userData?.tennisFan) continue;
      o.userData.dancing = false;
      const dir = o.userData.dir || face;
      attachIdle(o, o.userData.path, dir, { allowSouthFallback: true }).catch(
        () => {},
      );
    }
    if (mainSupports && player?.busy === "dance") {
      player.stopDance?.();
      player.facing = face;
      player.applyFrame?.();
    }
  }, 2000);
}

function awardTennisPoint(scorer, reason) {
  if (scorer !== "a" && scorer !== "b") return;
  if (tennisMatchOver || tennisMatchEnding) return;
  if (gameNow < tennisRally.lockUntil) return;
  if (scorer === "a") tennisRally.scoreA += 1;
  else tennisRally.scoreB += 1;
  tennisRally.lockUntil = gameNow + 1600;
  tennisRally.pointDead = true;
  tennisRally.zoneBounces = 2; // keep illegal for hits until serve reset
  tennisRally.outBounces = 0;
  tennisRally.zone = scorer;
  tennisRally.wasFast = false;
  tennisRally.lastHitTeam = null;
  freezeTennisBallForPoint();
  statusEl.textContent = `Sayı ${scorer.toUpperCase()}! ${tennisRally.scoreA}-${tennisRally.scoreB} · ${reason}`;
  syncTennisLiveSimUi();
  celebrateTennisPointFans(scorer);
  if (
    tennisRally.scoreA >= TENNIS_WIN_SCORE ||
    tennisRally.scoreB >= TENNIS_WIN_SCORE
  ) {
    if (tennisPointResetTimer) {
      clearTimeout(tennisPointResetTimer);
      tennisPointResetTimer = null;
    }
    const winner = tennisRally.scoreA >= TENNIS_WIN_SCORE ? "a" : "b";
    endTennisMatch(winner).catch((err) => console.warn(err));
    return;
  }
  // Hold ball at death spot, then serve — no instant teleport
  if (tennisPointResetTimer) {
    clearTimeout(tennisPointResetTimer);
    tennisPointResetTimer = null;
  }
  tennisPointResetTimer = setTimeout(() => {
    tennisPointResetTimer = null;
    resetTennisAfterPoint(scorer).catch((err) => console.warn(err));
  }, 1100);
}

/** After a point: snap court cast to first lineup spots; serve from random scorer. */
async function resetTennisAfterPoint(scorer) {
  if (!tennisPlayLinedUp || tennisMatchOver || tennisMatchEnding) return;
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  if (player) player.forceRun = false;

  const jobs = [];
  for (const { obj, team } of listTennisCourtActors()) {
    const home = obj.userData?.tennisHome;
    if (!home) continue;
    if (obj === player?.mesh) continue;
    clearNpcScriptMoves(obj);
    stopCharacterGait(obj);
    obj.position.set(home.x, 0, home.z);
    obj.userData.formationSlot = null;
    obj.userData.tennisRunUntil = 0;
    obj.userData.tennisHardHitPending = false;
    obj.userData.dancing = false;
    const dir = home.dir || (team === "b" ? "north" : "south");
    obj.userData.dir = dir;
    obj.userData.anim = null;
    obj.userData.animName = null;
    jobs.push(
      attachIdle(obj, obj.userData.path, dir, { allowSouthFallback: true }).catch(
        () => applyFacing(obj, dir),
      ),
    );
    syncDepth(obj);
  }
  await Promise.all(jobs);
  parkMainAsTennisSpectator();

  const servers = listTennisCourtActors(scorer);
  const pick =
    servers.length > 0
      ? servers[Math.floor(Math.random() * servers.length)]
      : null;
  const ball = findTennisBall();
  if (ball && pick) {
    placeTennisBallAtServer(ball, scorer);
  } else if (ball) {
    placeTennisBallServeInA(ball);
  }
  tennisRally.zone = scorer;
  tennisRally.zoneBounces = 0;
  tennisRally.outBounces = 0;
  tennisRally.lastHitTeam = null;
  tennisRally.pointDead = false;
  tennisRally.postBounceHitAfter = 0;
  tennisAiAcc = 1;
  statusEl.textContent = `Servis ${scorer.toUpperCase()} · ${tennisRally.scoreA}-${tennisRally.scoreB} · ilk ${TENNIS_WIN_SCORE}`;
}

/** Hit resets bounce chain — scorer side remembered for outs. */
function noteTennisBallHit(team) {
  if (!tennisPlayLinedUp) return;
  if (team === "a" || team === "b") tennisRally.lastHitTeam = team;
  tennisRally.zoneBounces = 0;
  tennisRally.outBounces = 0;
  tennisRally.postBounceHitAfter = 0;
  tennisRally.wasFast = true;
  tennisRally.hitLockUntil = gameNow + 580;
}

const TENNIS_GRAVITY = 720;
const TENNIS_BOUNCE_REST = 0.52;
/** Max feet→ball distance — volley / before 1st bounce (half of 38). */
const TENNIS_HIT_REACH = 19;
/** After 1st bounce — slightly looser so returns aren't rare. */
const TENNIS_HIT_REACH_AFTER_BOUNCE = 18;
/** Max ball Y for volley (before 1st bounce). */
const TENNIS_HIT_MAX_Y = 28;
/** After 1st bounce must wait this long before a swing is allowed. */
const TENNIS_BOUNCE_HIT_DELAY_MS = 250;

function tennisHitReachNow() {
  return (tennisRally.zoneBounces || 0) >= 1
    ? TENNIS_HIT_REACH_AFTER_BOUNCE
    : TENNIS_HIT_REACH;
}

/** Hit window height: volley 28; after 1st bounce ~21; else none. */
function tennisHitMaxYNow() {
  const b = tennisRally.zoneBounces || 0;
  if (b <= 0) return TENNIS_HIT_MAX_Y;
  if (b === 1) return TENNIS_HIT_MAX_Y * 0.75;
  return 0;
}

/**
 * When a return is legal by height/bounce phase.
 * - Before 1st bounce: volley if Y low enough.
 * - After 1st bounce: delay + descending + half height — not at ground (2nd bounce).
 * - After 2nd bounce / pointDead: never.
 */
function tennisBallInHitWindow(ball, phy) {
  if (tennisRally.pointDead) return false;
  if (gameNow < (tennisRally.lockUntil || 0)) return false;
  const b = tennisRally.zoneBounces || 0;
  if (b >= 2) return false;
  // 2nd bounce hop already started
  if ((phy?.tennisHopStage || 0) >= 2) return false;
  if (b === 1 && gameNow < (tennisRally.postBounceHitAfter || 0)) {
    return false;
  }
  const y = ball?.position?.y || 0;
  const maxY = tennisHitMaxYNow();
  if (y >= maxY) return false;
  if (b === 0) return true;
  // Too late — about to count as 2nd bounce; don't scoop off the dirt
  if (y < 3) return false;
  const vy = phy?.vy ?? 0;
  return vy <= 0;
}

function freezeTennisBallForPoint(ball = findTennisBall()) {
  if (!ball) return;
  ball.position.y = 0;
  const phy = ball.userData?.physics;
  if (!phy) return;
  phy.vx = 0;
  phy.vz = 0;
  phy.vy = 0;
  phy.tennisArc = null;
  phy.tennisHopStage = 0;
  phy.tennisHopPeak = 0;
}

/** Random XZ inside a team poly (rejection in AABB). */
function randomPointInTeamZone(team) {
  const z = ensureTennisTeamZone(team);
  const pts = z.pts;
  if (!pts?.length) return { x: 0, z: team === "a" ? -120 : 220 };
  const b = tennisZoneBounds(team);
  const pad = 28;
  const minX = b.minX + pad;
  const maxX = b.maxX - pad;
  const minZ = b.minZ + pad;
  const maxZ = b.maxZ - pad;
  for (let i = 0; i < 48; i++) {
    const x = minX + Math.random() * Math.max(8, maxX - minX);
    const zz = minZ + Math.random() * Math.max(8, maxZ - minZ);
    if (pointInPoly(x, zz, pts)) return { x, z: zz };
  }
  let sx = 0;
  let sz = 0;
  for (const [x, zz] of pts) {
    sx += x;
    sz += zz;
  }
  return { x: sx / pts.length, z: sz / pts.length };
}

/**
 * Tennis rules while /play:
 * - Ball arcs in air; 2 ground bounces in one team zone without a hit → point.
 * - Outside A∪B: 2 wall/edge bounces → point (error by last hitter).
 */
function tickTennisBallRules(ball, phy, wallBounced, groundHit = false) {
  if (!isTennisScene() || !tennisPlayLinedUp) return;
  if (!ball?.userData?.tennisBall || !phy) return;
  if (gameNow < tennisRally.lockUntil) return;

  const x = ball.position.x;
  const z = ball.position.z;
  const team = ballTennisTeamAt(x, z);

  if (team !== tennisRally.zone) {
    tennisRally.zone = team;
    if (team) tennisRally.outBounces = 0;
  }

  if (groundHit && team) {
    tennisRally.zoneBounces += 1;
    tennisRally.outBounces = 0;
    if (tennisRally.zoneBounces === 1) {
      tennisRally.postBounceHitAfter = gameNow + TENNIS_BOUNCE_HIT_DELAY_MS;
    }
    statusEl.textContent = `Sekme ${tennisRally.zoneBounces}/2 · takım ${team.toUpperCase()}`;
    if (tennisRally.zoneBounces >= 2) {
      const scorer = team === "a" ? "b" : "a";
      awardTennisPoint(scorer, `2 sekme · ${team.toUpperCase()} sahası`);
    }
  } else if (!team && wallBounced) {
    tennisRally.outBounces += 1;
    tennisRally.zoneBounces = 0;
    statusEl.textContent = `Dışarı sekme ${tennisRally.outBounces}/2`;
    if (tennisRally.outBounces >= 2) {
      const scorer =
        tennisRally.lastHitTeam === "a"
          ? "b"
          : tennisRally.lastHitTeam === "b"
            ? "a"
            : "a";
      awardTennisPoint(scorer, "2 dışarı sekme");
    }
  }
}

function formatTennisScoreboardText() {
  // Y = yukarı (takım A), A = aşağı (takım B)
  const y = tennisRally.scoreA || 0;
  const a = tennisRally.scoreB || 0;
  return (
    `<span class="tn-score-side">Y</span>` +
    `<span class="tn-score-num">${y}</span>` +
    `<span class="tn-score-sep">-</span>` +
    `<span class="tn-score-num">${a}</span>` +
    `<span class="tn-score-side">A</span>` +
    `<span class="tn-score-meta">ILK ${TENNIS_WIN_SCORE}</span>`
  );
}

/** World XZ just south of B fan front row. */
function tennisScoreboardWorldPos() {
  const b = tennisZoneBounds("b");
  const band = tennisFanRowBand();
  return {
    x: band.cx,
    z: b.maxZ + 175 + 130,
  };
}

function projectWorldPointScreen(x, y, z) {
  if (!renderer?.domElement) return null;
  camera.updateMatrixWorld(true);
  _promptWorld.set(x, y, z);
  _promptNdc.copy(_promptWorld).project(camera);
  if (Math.abs(_promptNdc.x) > 1.45 || Math.abs(_promptNdc.y) > 1.45) return null;
  const canvasRect = renderer.domElement.getBoundingClientRect();
  const sx = ((_promptNdc.x + 1) / 2) * canvasRect.width + canvasRect.left;
  const sy = ((-_promptNdc.y + 1) / 2) * canvasRect.height + canvasRect.top;
  return { sx, sy };
}

function syncTennisScoreboard() {
  const el = tennisScoreboardEl;
  if (!el) return;
  const show =
    isTennisScene() &&
    (tennisPlayLinedUp || tennisMatchActive || tennisMatchEnding);
  el.classList.toggle("hidden", !show);
  if (!show) return;
  el.innerHTML = formatTennisScoreboardText();
  const pos = tennisScoreboardWorldPos();
  const scr = projectWorldPointScreen(pos.x, 8, pos.z);
  if (!scr) {
    el.classList.add("hidden");
    return;
  }
  el.style.left = `${scr.sx}px`;
  el.style.top = `${scr.sy}px`;
}

function syncTennisLiveSimUi() {
  const panel = tennisLiveSimEl;
  if (!panel) return;
  const show = isTennisScene() || isFootballScene();
  panel.classList.toggle("hidden", !show);
  panel.querySelectorAll("button[data-tncast]").forEach((btn) => {
    const n = Number(btn.getAttribute("data-tncast"));
    btn.classList.toggle("active", show && n === tennisCastCount);
  });
  if (tennisLiveStatsEl) tennisLiveStatsEl.textContent = formatTennisLiveStats();
  syncTennisScoreboard();
}

function resetTennisLiveSim() {
  tennisLive.a = { likes: 0, gifts: 0, power: 0 };
  tennisLive.b = { likes: 0, gifts: 0, power: 0 };
}

function simulateTennisLive(kind) {
  if (isFootballScene()) {
    simulateFootballLive(kind);
    return;
  }
  if (!isTennisScene()) {
    statusEl.textContent = "Like/hediye sim — tennis sahnesinde dene";
    return;
  }
  if (kind === "reset") {
    resetTennisLiveSim();
    syncTennisLiveSimUi();
    statusEl.textContent = "Tenis live sim sıfırlandı";
    return;
  }
  if (!tennisPlayLinedUp || tennisMatchOver || tennisMatchEnding) {
    statusEl.textContent = "Like/hediye · önce /play ile maç başlat";
    return;
  }
  const team = kind.endsWith("-a") ? "a" : kind.endsWith("-b") ? "b" : null;
  if (!team) return;
  const side = tennisLive[team];
  const label = team === "a" ? "A" : "B";
  if (kind.startsWith("like-")) {
    side.likes += 1;
    side.power += TENNIS_LIKE_POWER;
    triggerTennisTeamLike(team);
    statusEl.textContent = `Like → Takım ${label} koşuyor · güç ${side.power}`;
  } else if (kind.startsWith("gift-")) {
    side.gifts += 1;
    side.power += TENNIS_GIFT_POWER;
    triggerTennisTeamGift(team);
    statusEl.textContent = `Hediye → Takım ${label} sert vuruş · güç ${side.power}`;
  }
  syncTennisLiveSimUi();
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Court mid in walk zone — south side = A, north side = B. */
function tennisCastSlots(count) {
  const n = count === 2 ? 2 : 4;
  // A = üst → idle/south (aşağı); B = alt → idle/north (yukarı)
  // B spawn biraz daha geride (yüksek Z) — nete yapışmasın
  if (n === 2) {
    return [
      { x: -40, z: -100, dir: "south", team: "a" },
      { x: 40, z: 280, dir: "north", team: "b" },
    ];
  }
  return [
    { x: -90, z: -120, dir: "south", team: "a" },
    { x: 90, z: -120, dir: "south", team: "a" },
    { x: -90, z: 300, dir: "north", team: "b" },
    { x: 90, z: 300, dir: "north", team: "b" },
  ];
}

function clearTennisCast() {
  const doomed = pickables.filter((o) => o.userData?.tennisCast);
  for (const obj of doomed) {
    clearNpcScriptMoves(obj);
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
  return doomed.length;
}

function findFootballBallItem() {
  for (const it of catalogItemById.values()) {
    if (/\/balls\/football\//i.test(it.path || "")) return it;
  }
  return null;
}

/** Feet world XZ for tennis hit/serve distance (matches tennisTapHitBall). */
function tennisActorFeet(obj) {
  if (!obj) return { x: 0, z: 0 };
  if (player?.mesh && obj === player.mesh) {
    return {
      x: player.mesh.position.x,
      z: player.mesh.position.z + FEET_NUDGE_Z,
    };
  }
  return { x: obj.position.x, z: obj.position.z + FEET_NUDGE_Z };
}

function tennisDistFeetToBall(obj, ball) {
  const f = tennisActorFeet(obj);
  return Math.hypot(ball.position.x - f.x, ball.position.z - f.z);
}

/** Place ball just in front of server feet — inside hit reach. */
function placeTennisBallAtServer(ball, team = "a") {
  if (!ball) return;
  const servers = listTennisCourtActors(team);
  const pick =
    servers.length > 0
      ? servers[Math.floor(Math.random() * servers.length)]
      : null;
  // From feet toward net; keep << TENNIS_HIT_REACH (mesh±offset used to miss)
  const towardNet = team === "a" ? 8 : -8;
  if (pick) {
    const feet = tennisActorFeet(pick.obj);
    ball.position.x = feet.x;
    ball.position.z = feet.z + towardNet;
  } else {
    const pt = randomPointInTeamZone(team);
    ball.position.x = pt.x;
    ball.position.z = pt.z;
  }
  ball.position.y = 0;
  if (ball.userData?.physics) {
    ball.userData.physics.vx = 0;
    ball.userData.physics.vz = 0;
    ball.userData.physics.vy = 0;
    ball.userData.physics.tennisArc = null;
    ball.userData.physics.tennisHopStage = 0;
  }
  syncDepth(ball);
}

/** Serve always starts with team A so A players can open. */
function placeTennisBallServeInA(ball) {
  placeTennisBallAtServer(ball, "a");
}

async function ensureTennisFootballBall() {
  if (!isTennisScene()) return null;
  const existing = findTennisBall();
  if (existing) {
    existing.userData.tennisBall = true;
    existing.userData.ball = true;
    return existing;
  }
  const item = findFootballBallItem();
  if (!item) {
    statusEl.textContent = "Futbol topu katalogda yok";
    return null;
  }
  // Net line ~ between A/B zones
  const obj = await spawnItem(item, 0, 36, {
    dir: "south",
    exactPos: true,
    recordUndo: false,
    select: false,
    playEntrance: false,
  });
  if (obj) {
    obj.userData.tennisBall = true;
    obj.userData.editable = true;
  }
  return obj;
}

function clearTennisBenchHide() {
  clearTennisFans();
}

function clearTennisFans() {
  for (const o of pickables) {
    if (o.userData?.kind !== "character") continue;
    if (!o.userData?.tennisBench && !o.userData?.tennisFan) continue;
    o.visible = true;
    o.userData.tennisBench = false;
    o.userData.tennisFan = false;
    o.userData.tennisSupportTeam = null;
    o.userData.formationSlot = null;
  }
}

function tennisZoneBounds(team) {
  const z = ensureTennisTeamZone(team);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, zz] of z.pts || []) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, zz);
    maxZ = Math.max(maxZ, zz);
  }
  if (!Number.isFinite(minX)) {
    return { minX: -180, maxX: 180, minZ: -200, maxZ: 300 };
  }
  return { minX, maxX, minZ, maxZ };
}

/** Sideline fans — visible characters outside A/B team polys (not hidden). */
async function placeTennisFans(fans) {
  const aFans = [];
  const bFans = [];
  for (let i = 0; i < fans.length; i++) {
    if (i % 2 === 0) aFans.push(fans[i]);
    else bFans.push(fans[i]);
  }
  await placeTennisFanRow(aFans, "a");
  await placeTennisFanRow(bFans, "b");
}

/** Like truth-dare rows: pack fans in short rows; shared L/R band for A and B. */
const TENNIS_FAN_ROW_SIZE = 8;
const TENNIS_FAN_COL_GAP_X = 40;
const TENNIS_FAN_ROW_GAP_Z = 28;
/** Equal inset from court leftmost/rightmost for both A and B fan rows. */
const TENNIS_FAN_SIDE_PAD = 48;

/** Shared horizontal band so A/B spectators use the same left/right padding. */
function tennisFanRowBand() {
  const a = tennisZoneBounds("a");
  const b = tennisZoneBounds("b");
  const rawMin = Math.min(a.minX, b.minX);
  const rawMax = Math.max(a.maxX, b.maxX);
  const minX = rawMin + TENNIS_FAN_SIDE_PAD;
  const maxX = rawMax - TENNIS_FAN_SIDE_PAD;
  return {
    minX,
    maxX,
    cx: (minX + maxX) / 2,
    width: Math.max(40, maxX - minX),
  };
}

async function placeTennisFanRow(list, team) {
  if (!list.length) return;
  const b = tennisZoneBounds(team);
  const band = tennisFanRowBand();
  const face = team === "a" ? "south" : "north";
  // A = above (low Z); B = below (high Z). Back rows step further from court.
  // Screen-down nudge: A nearer court edge, B further south.
  // B further south (higher Z) so sideline sits lower on screen
  const baseZ = team === "a" ? b.minZ + 32 : b.maxZ + 175;
  const zDir = team === "a" ? -1 : 1;
  const rowCount = Math.ceil(list.length / TENNIS_FAN_ROW_SIZE);
  for (let row = 0; row < rowCount; row++) {
    const start = row * TENNIS_FAN_ROW_SIZE;
    const n = Math.min(TENNIS_FAN_ROW_SIZE, list.length - start);
    const rowZ = baseZ + zDir * row * TENNIS_FAN_ROW_GAP_Z;
    // Spread across the same L/R band (pad 48) so A/B never look unevenly wide/narrow
    const step = n <= 1 ? 0 : band.width / (n - 1);
    for (let i = 0; i < n; i++) {
      const o = list[start + i];
      const x = n === 1 ? band.cx : band.minX + i * step;
      clearNpcScriptMoves(o);
      stopCharacterGait(o);
      o.visible = true;
      o.userData.tennisBench = false;
      o.userData.tennisFan = true;
      o.userData.tennisSupportTeam = team;
      o.userData.tennisCast = false;
      o.userData.tennisTeam = null;
      o.userData.dancing = false;
      o.position.set(x, 0, rowZ);
      o.userData.formationSlot = { x, z: rowZ };
      o.userData.formationMove = false;
      o.userData.anim = null;
      o.userData.animName = null;
      if (o.userData.dir === face) o.userData.dir = "";
      try {
        await setDirection(o, face, { recordUndo: false });
      } catch {
        /* */
      }
      o.userData.dir = face;
      if (o.userData.anim?.dir !== face) {
        await attachIdle(o, o.userData.path, face, {
          allowSouthFallback: true,
        }).catch(() => {});
      }
      syncDepth(o);
    }
  }
}

function listTennisCourtActors(team = null) {
  const out = [];
  // Main is never a court player — spectator only
  for (const o of pickables) {
    if (o === player?.mesh) continue;
    if (o.userData?.kind !== "character") continue;
    if (!o.userData?.tennisCast || o.userData?.tennisFan) continue;
    const t = o.userData.tennisTeam;
    if (t !== "a" && t !== "b") continue;
    if (team && t !== team) continue;
    out.push({ obj: o, isPlayer: false, team: t });
  }
  return out;
}

function isTennisMainSpectator() {
  return (
    isTennisScene() &&
    (tennisMatchActive || tennisPlayLinedUp || tennisMatchEnding)
  );
}

/** Sideline fans (and Main) supporting a team. */
function listTennisFans(team = null) {
  const out = [];
  for (const o of pickables) {
    if (o === player?.mesh) continue;
    if (o.userData?.kind !== "character") continue;
    if (!o.userData?.tennisFan) continue;
    if (o.visible === false) continue;
    if (team && o.userData.tennisSupportTeam !== team) continue;
    out.push(o);
  }
  if (
    player?.mesh?.userData?.tennisFan &&
    player.mesh.visible !== false &&
    (!team || player.mesh.userData.tennisSupportTeam === team)
  ) {
    out.push(player.mesh);
  }
  return out;
}

/** A few supporting fans show like ❤ / gift 🎁 bubbles. */
function showTennisFanReactBubbles(team, kind) {
  if (team !== "a" && team !== "b") return;
  const fans = shuffleInPlace([...listTennisFans(team)]);
  if (!fans.length) return;
  const isGift = kind === "gift";
  const n = Math.min(fans.length, isGift ? 5 : 8);
  const icon = isGift ? "🎁" : "❤️";
  for (let i = 0; i < n; i++) {
    speakAs(fans[i], icon, {
      react: true,
      success: isGift,
      holdMs: isGift ? 2200 : 1600,
    });
  }
}

function triggerTennisTeamLike(team) {
  const until = gameNow + 2800;
  showTennisFanReactBubbles(team, "like");
  for (const { obj, isPlayer } of listTennisCourtActors(team)) {
    if (isPlayer) {
      obj.userData.tennisRunUntil = until;
      if (player) player.forceRun = true;
    } else {
      obj.userData.tennisRunUntil = until;
      obj.userData.formationSlot = null;
    }
  }
  tennisAiAcc = 1; // retarget ASAP
}

function triggerTennisTeamGift(team) {
  if (team !== "a" && team !== "b") return;
  showTennisFanReactBubbles(team, "gift");
  const actors = listTennisCourtActors(team);
  if (!actors.length) return;
  // Team-wide: whoever on this side hits next gets the hard shot (not only closest-at-gift)
  tennisRally.hardHitTeam = team;
  const until = gameNow + 2200;
  for (const a of actors) {
    a.obj.userData.tennisHardHitPending = true;
    a.obj.userData.tennisRunUntil = until;
    a.obj.userData.formationSlot = null;
  }
  tennisAiAcc = 1;
  // If someone is already in range to return, fire hard immediately
  const ball = findTennisBall();
  if (!ball) return;
  const now = gameNow;
  let best = null;
  let bestD = Infinity;
  for (const a of actors) {
    if (a.isPlayer || a.obj.visible === false) continue;
    const d = tennisDistFeetToBall(a.obj, ball);
    if (d < bestD) {
      bestD = d;
      best = a;
    }
  }
  if (
    best &&
    bestD < tennisHitReachNow() &&
    tennisBallInHitWindow(ball, ball.userData?.physics) &&
    now >= (tennisRally.hitLockUntil || 0)
  ) {
    tennisTapHitBall(best.obj, { hard: true });
  }
}

async function endTennisMatch(winner) {
  if (tennisMatchEnding) return;
  tennisMatchEnding = true;
  tennisMatchOver = true;
  clearTennisGiftHitFx();
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  if (player) player.forceRun = false;
  const ball = findTennisBall();
  if (ball?.userData?.physics) {
    ball.userData.physics.vx = 0;
    ball.userData.physics.vz = 0;
    ball.userData.physics.vy = 0;
    ball.userData.physics.tennisArc = null;
    ball.position.y = 0;
  }
  statusEl.textContent = `Takım ${String(winner).toUpperCase()} kazandı! · dans…`;
  syncTennisLiveSimUi();
  // Cancel short point-fan dance — match dance lasts full winner duration
  if (tennisFanDanceTimer) {
    clearTimeout(tennisFanDanceTimer);
    tennisFanDanceTimer = null;
  }
  tennisFanDanceGen += 1;
  const danceMs = 5000;
  const face = winner === "a" ? "south" : "north";
  const loser = winner === "a" ? "b" : "a";
  // Stop ALL court walk/run first — losers were stuck mid-chase in walk anim
  clearNpcScriptMoves();
  for (const { obj, team } of listTennisCourtActors()) {
    clearNpcScriptMoves(obj);
    stopCharacterGait(obj);
    obj.userData.formationSlot = null;
    obj.userData.tennisRunUntil = 0;
    obj.userData.formationMove = false;
    const home = obj.userData?.tennisHome;
    const idleDir =
      home?.dir || (team === "b" ? "north" : "south");
    if (home) {
      obj.position.set(home.x, 0, home.z);
      syncDepth(obj);
    }
    obj.userData.dir = idleDir;
    obj.userData.anim = null;
    obj.userData.animName = null;
    if (team === loser) {
      try {
        await attachIdle(obj, obj.userData.path, idleDir, {
          allowSouthFallback: true,
        });
      } catch {
        applyFacing(obj, idleDir);
      }
    }
  }
  const winners = listTennisCourtActors(winner);
  for (const { obj, isPlayer } of winners) {
    if (isPlayer) {
      player.facing = "south";
      player.stopActions?.();
      player.startDance?.();
      player.applyFrame?.();
    } else {
      clearNpcScriptMoves(obj);
      stopCharacterGait(obj);
      obj.userData.formationSlot = null;
      obj.userData.dir = "south";
      obj.userData.anim = null;
      obj.userData.animName = null;
      try {
        await attachDance(obj, obj.userData.path, "south", {
          allowSouthFallback: true,
        });
      } catch {
        applyFacing(obj, "south");
      }
    }
  }
  // Winning team's spectators dance same duration as court players
  for (const o of pickables) {
    if (o === player?.mesh) continue;
    if (o.userData?.kind !== "character") continue;
    if (!o.userData?.tennisFan) continue;
    if (o.userData?.tennisSupportTeam !== winner) continue;
    if (o.visible === false) continue;
    clearNpcScriptMoves(o);
    stopCharacterGait(o);
    o.userData.anim = null;
    o.userData.animName = null;
    try {
      await attachDance(o, o.userData.path, face, {
        allowSouthFallback: true,
      });
    } catch {
      /* */
    }
  }
  if (
    player?.mesh?.userData?.tennisFan &&
    player.mesh.userData.tennisSupportTeam === winner
  ) {
    player.facing = face;
    player.stopActions?.();
    player.startDance?.();
    player.applyFrame?.();
  }
  if (tennisMatchEndTimer) clearTimeout(tennisMatchEndTimer);
  tennisMatchEndTimer = setTimeout(() => {
    tennisMatchEndTimer = null;
    resetTennisAfterMatch().catch((err) => console.warn(err));
  }, danceMs);
}

function clearTennisMatchLocks() {
  if (tennisMatchEndTimer) {
    clearTimeout(tennisMatchEndTimer);
    tennisMatchEndTimer = null;
  }
  if (tennisFanDanceTimer) {
    clearTimeout(tennisFanDanceTimer);
    tennisFanDanceTimer = null;
  }
  if (tennisPointResetTimer) {
    clearTimeout(tennisPointResetTimer);
    tennisPointResetTimer = null;
  }
  tennisFanDanceGen += 1;
  tennisMatchActive = false;
  tennisPlayLinedUp = false;
  tennisMatchOver = false;
  tennisMatchEnding = false;
  clearTennisGiftHitFx();
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  if (player) player.forceRun = false;
}

/** Force rematch from left menu — same roster or reshuffle. */
async function restartTennisMatch(mode) {
  if (!isTennisScene()) return;
  const keepRoster = mode === "same";
  if (keepRoster && !tennisMatchRoster?.selected?.length && !player?.mesh) {
    statusEl.textContent = "Önce /play ile bir maç başlat";
    return;
  }
  clearTennisMatchLocks();
  await startTennisPlay({ force: true, keepRoster });
}

async function resetTennisAfterMatch() {
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  if (player) {
    player.forceRun = false;
    player.stopActions?.();
  }
  tennisPlayLinedUp = false;
  tennisMatchActive = false;
  tennisMatchOver = false;
  tennisMatchEnding = false;
  tennisCastCount = 0;
  tennisRally.scoreA = 0;
  tennisRally.scoreB = 0;
  resetTennisRallyState();
  resetTennisLiveSim();

  const walk = ensureStreetWalkZone().pts;
  let minX = -120;
  let maxX = 120;
  let minZ = -80;
  let maxZ = 200;
  if (walk?.length) {
    minX = Infinity;
    maxX = -Infinity;
    minZ = Infinity;
    maxZ = -Infinity;
    for (const [x, zz] of walk) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, zz);
      maxZ = Math.max(maxZ, zz);
    }
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  if (player?.mesh) {
    player.mesh.userData.tennisTeam = null;
    player.mesh.userData.tennisFan = false;
    player.mesh.userData.tennisSupportTeam = null;
    player.mesh.userData.tennisHome = null;
    player.mesh.userData.formationSlot = null;
    player.mesh.userData.tennisRunUntil = 0;
    player.mesh.userData.tennisHardHitNext = false;
    player.mesh.visible = true;
    player.facing = "south";
    player.mesh.position.set(cx, 0, cz);
    player.syncRing?.(cx, cz);
    player.applyFrame?.();
  }

  const party = listPartyCharacters();
  let i = 0;
  for (const o of party) {
    clearNpcScriptMoves(o);
    stopCharacterGait(o);
    o.visible = true;
    o.userData.tennisCast = false;
    o.userData.tennisFan = false;
    o.userData.tennisBench = false;
    o.userData.tennisTeam = null;
    o.userData.tennisSupportTeam = null;
    o.userData.formationSlot = null;
    o.userData.formationMove = false;
    o.userData.dancing = false;
    o.userData.tennisRunUntil = 0;
    o.userData.tennisHardHitPending = false;
    const ang = (i / Math.max(party.length, 1)) * Math.PI * 2;
    const rad = 40 + (i % 4) * 18;
    const x = cx + Math.cos(ang) * rad;
    const z = cz + Math.sin(ang) * rad;
    const c = projectIntoWalkZone(x, z, NPC_WALK_RADIUS, null);
    o.position.set(c.x, 0, c.z);
    o.userData.dir = "south";
    applyFacing(o, "south");
    attachIdle(o, o.userData.path, "south", { allowSouthFallback: true }).catch(
      () => {},
    );
    syncDepth(o);
    i += 1;
  }
  await ensureTennisFootballBall();
  if (partySnapshotEnabled) snapshotPartyFromWorld();
  syncTennisLiveSimUi();
  statusEl.textContent = "Maç bitti · herkes sahada · /play ile yeni maç";
}

/**
 * Who may chase the ball.
 * After a hit: defending team waits until the ball leaves the hitter's zone
 * (no early run while it's still in the hitter's collision).
 */
function tennisDefendTeam(ball, _phy) {
  const at = ballTennisTeamAt(ball.position.x, ball.position.z);
  const hitter = tennisRally.lastHitTeam;
  if (hitter === "a" || hitter === "b") {
    // Still inside hitter court → nobody chases yet
    if (at === hitter) return null;
    // Left hitter collision → other team may move
    if (at === "a" || at === "b") return at;
    return hitter === "a" ? "b" : "a";
  }
  // Serve / no hit yet — only the side the ball is in
  if (at === "a" || at === "b") return at;
  return null;
}

/** Stop walk/run in place and idle (or walk home if far). */
function tennisParkActor(obj, team) {
  if (!obj || obj.visible === false) return;
  const home = obj.userData?.tennisHome;
  const faceDir =
    home?.dir || (team === "b" ? "north" : "south");
  clearNpcScriptMoves(obj);
  stopCharacterGait(obj);
  if (home) {
    const hd = Math.hypot(obj.position.x - home.x, obj.position.z - home.z);
    if (hd >= 28) {
      scriptActorTo(obj, home.x, home.z, {
        run: false,
        faceDir,
        idleOnArrive: true,
      });
      return;
    }
  }
  const gait = obj.userData?.animName;
  if (gait === "walk" || gait === "run" || !obj.userData?.anim) {
    obj.userData.dir = faceDir;
    attachIdle(obj, obj.userData.path, faceDir, {
      allowSouthFallback: true,
    }).catch(() => applyFacing(obj, faceDir));
  }
}

/**
 * Where to run for a return.
 * - In arc: 1st landing.
 * - After 1st bounce: stay under the ball (when Y becomes hittable) — NOT the
 *   2nd-bounce land, or they run ahead and never connect.
 */
function tennisBallChasePos(ball, phy, team = null) {
  let x = ball.position.x;
  let z = ball.position.z;
  const arc = phy?.tennisArc;
  const bounces = tennisRally.zoneBounces || 0;
  const y = Math.max(0, ball.position.y || 0);
  const vx = phy?.vx || 0;
  const vz = phy?.vz || 0;
  const vy = phy?.vy || 0;
  const g = TENNIS_GRAVITY;

  if (arc && arc.T > 0.05) {
    x = arc.x1;
    z = arc.z1;
  } else if (bounces >= 1) {
    // Track under-ball until swing height — short lead only
    const hitY = TENNIS_HIT_MAX_Y;
    let t = 0.1;
    if (y > hitY) {
      // y + vy*t - 0.5*g*t^2 = hitY
      const a = 0.5 * g;
      const b = -vy;
      const c = hitY - y;
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const s = Math.sqrt(disc);
        const cands = [(-b - s) / (2 * a), (-b + s) / (2 * a)].filter(
          (tt) => tt > 0.04,
        );
        if (cands.length) t = Math.min(1.2, Math.min(...cands));
      }
    }
    x = ball.position.x + vx * t;
    z = ball.position.z + vz * t;
  } else {
    // Still before 1st bounce — aim at ground contact
    let tLand = 0.18;
    if (y > 1) {
      const disc = vy * vy + 2 * g * y;
      if (disc > 0) {
        const t = (vy + Math.sqrt(disc)) / g;
        if (t > 0.05) tLand = Math.min(2.8, t);
      }
    } else if (vy > 40) {
      tLand = Math.min(2.2, (2 * vy) / g);
    }
    x = ball.position.x + vx * tLand;
    z = ball.position.z + vz * tLand;
  }
  // Keep chase target inside defending team court
  if (team === "a" || team === "b") {
    const pts = ensureTennisTeamZone(team)?.pts;
    if (pts?.length) {
      const inset = walkZoneEdgeInset(NPC_WALK_RADIUS);
      if (!pointInPoly(x, z, pts) || distToPolyEdge(x, z, pts) < inset) {
        const hit = closestPolyEdgeHit(x, z, pts);
        if (hit) {
          x = hit.qx - hit.nx * inset;
          z = hit.qz - hit.nz * inset;
        }
      }
    }
  }
  return { x, z };
}

function tickTennisNpcAi(dt) {
  if (!isTennisScene() || !tennisPlayLinedUp) return;
  if (tennisMatchOver || tennisMatchEnding) return;
  if (gameNow < tennisRally.lockUntil) return;
  if (player) {
    const until = player.mesh?.userData?.tennisRunUntil || 0;
    player.forceRun = gameNow < until;
  }
  const ball = findTennisBall();
  if (!ball?.userData?.physics) return;
  const phy = ball.userData.physics;
  const ballTeam = tennisDefendTeam(ball, phy);
  const now = gameNow;

  // Hit check every frame — post-bounce swing window is short
  if (ballTeam === "a" || ballTeam === "b") {
    const hitMates = listTennisCourtActors(ballTeam).filter(
      (a) => !a.isPlayer && a.obj.visible !== false,
    );
    for (const { obj, team } of hitMates) {
      const dist = tennisDistFeetToBall(obj, ball);
      const at = ballTennisTeamAt(ball.position.x, ball.position.z);
      const canReturn =
        at === team &&
        tennisRally.lastHitTeam !== team &&
        now >= (tennisRally.hitLockUntil || 0) &&
        dist < tennisHitReachNow() &&
        tennisBallInHitWindow(ball, phy);
      if (!canReturn) continue;
      const hard =
        !!obj.userData.tennisHardHitPending ||
        tennisRally.hardHitTeam === team;
      if (tennisTapHitBall(obj, { hard })) {
        obj.userData.tennisHardHitPending = false;
        return;
      }
    }
  }

  tennisAiAcc += dt;
  if (tennisAiAcc < 0.22) return;
  tennisAiAcc = 0;

  // Ball still in hitter's zone — hold / go home, no opponent rush
  if (ballTeam !== "a" && ballTeam !== "b") {
    for (const { obj, team } of listTennisCourtActors()) {
      tennisParkActor(obj, team);
    }
    return;
  }
  const mates = listTennisCourtActors(ballTeam).filter(
    (a) => !a.isPlayer && a.obj.visible !== false,
  );
  // Other team (not chasing) — stop walk-in-place, return home / idle
  for (const { obj, team } of listTennisCourtActors()) {
    if (team === ballTeam) continue;
    tennisParkActor(obj, team);
  }
  if (!mates.length) return;

  const chase = tennisBallChasePos(ball, phy, ballTeam);
  let chaser = mates[0];
  let bestD = Infinity;
  for (const a of mates) {
    const d = Math.hypot(
      chase.x - a.obj.position.x,
      chase.z - a.obj.position.z,
    );
    if (d < bestD) {
      bestD = d;
      chaser = a;
    }
  }

  for (const { obj, team } of mates) {
    const run = now < (obj.userData.tennisRunUntil || 0);
    const faceDir = team === "b" ? "north" : "south";
    obj.userData.formationSlot = null;

    if (obj === chaser.obj) {
      const ax = obj.position.x;
      const az = obj.position.z;
      const toLand = Math.hypot(chase.x - ax, chase.z - az);
      // Arrived under ball — idle while waiting to swing (don't moonwalk)
      if (toLand < 28) {
        clearNpcScriptMoves(obj);
        stopCharacterGait(obj);
        const gait = obj.userData?.animName;
        if (gait === "walk" || gait === "run" || !obj.userData?.anim) {
          attachIdle(obj, obj.userData.path, faceDir, {
            allowSouthFallback: true,
          }).catch(() => applyFacing(obj, faceDir));
        }
        continue;
      }
      const moving = npcScriptMoves.some((sm) => sm.obj === obj);
      if (moving && !run && toLand < 40) continue;
      scriptActorTo(obj, chase.x, chase.z, {
        run,
        faceDir,
        idleOnArrive: false,
        snap: false,
      });
      continue;
    }

    // Teammate not chasing — home + idle
    tennisParkActor(obj, team);
  }
}

async function lineupTennisActors(slots, actors) {
  const n = Math.min(slots.length, actors.length);
  const jobs = [];
  for (let i = 0; i < n; i++) {
    const { obj, isPlayer } = actors[i];
    const slot = slots[i];
    // A = üst → south; B = alt → north (yukarı / fileye bak)
    const idleDir = slot.dir || (slot.team === "b" ? "north" : "south");
    // Main must never take a court slot
    if (isPlayer || obj === player?.mesh) {
      continue;
    }
    jobs.push(
      (async () => {
        clearNpcScriptMoves(obj);
        stopCharacterGait(obj);
        obj.position.set(slot.x, 0, slot.z);
        obj.visible = true;
        obj.userData.tennisCast = true;
        obj.userData.tennisBench = false;
        obj.userData.tennisTeam = slot.team;
        obj.userData.tennisHome = {
          x: slot.x,
          z: slot.z,
          dir: idleDir,
          team: slot.team,
        };
        obj.userData.formationSlot = { x: slot.x, z: slot.z };
        obj.userData.formationMove = false;
        obj.userData.dancing = false;
        // Kill stale west/south idle so tickAnims can't keep side-facing sprites
        obj.userData.anim = null;
        obj.userData.animName = null;
        // Force setDirection past early-return when dir string already matches
        if (obj.userData.dir === idleDir) obj.userData.dir = "";
        const hadDirs =
          obj.userData.dirs?.includes(idleDir) ||
          !!obj.userData.rotTextures?.[idleDir];
        if (hadDirs) {
          await setDirection(obj, idleDir, { recordUndo: false });
        }
        obj.userData.dir = idleDir;
        if (obj.userData.anim?.dir !== idleDir) {
          const ok = await attachIdle(obj, obj.userData.path, idleDir, {
            allowSouthFallback: false,
          });
          if (!ok) {
            applyFacing(obj, idleDir);
          }
        }
        obj.userData.dir = idleDir;
        syncDepth(obj);
      })(),
    );
  }
  await Promise.all(jobs);
}

function findTennisBall() {
  return (
    pickables.find((o) => o.userData?.tennisBall) ||
    pickables.find(
      (o) =>
        o.userData?.ball && /\/balls\/football\//i.test(o.userData?.path || ""),
    ) ||
    null
  );
}

/** Tap / click during tennis /play — kick football toward facing or toward ball. */
function tennisTapHitBall(who, { hard = false } = {}) {
  if (!isTennisScene() || !tennisPlayLinedUp || !who) return false;
  if (tennisMatchOver || tennisMatchEnding) return false;
  if (who.visible === false) return false;
  // Main is spectator only — never hits
  if (player?.mesh && who === player.mesh) return false;
  if (who.userData?.tennisFan) return false;
  if (gameNow < (tennisRally.hitLockUntil || 0)) return false;
  const ball = findTennisBall();
  if (!ball?.userData?.physics) {
    statusEl.textContent = "Tenis topu yok";
    return false;
  }
  const isP = !!(player?.mesh && who === player.mesh);
  const dist = tennisDistFeetToBall(who, ball);
  if (dist >= tennisHitReachNow()) {
    if (!isP) return false;
    statusEl.textContent = "Topa yaklaş · dokun / tıkla";
    return false;
  }
  if (!tennisBallInHitWindow(ball, ball.userData.physics)) return false;
  const team = isP
    ? player.mesh.userData?.tennisTeam
    : who.userData?.tennisTeam;
  // Don't re-hit our own ball (stops net ping-pong)
  if (team && tennisRally.lastHitTeam === team) return false;
  const ballAt = ballTennisTeamAt(ball.position.x, ball.position.z);
  if (team && ballAt && ballAt !== team) return false;
  const wantHard =
    hard ||
    !!(isP && who.userData?.tennisHardHitNext) ||
    !!(who.userData?.tennisHardHitPending) ||
    (team && tennisRally.hardHitTeam === team);
  // Consume gift only when this hit actually fires
  if (isP && who.userData) who.userData.tennisHardHitNext = false;
  if (who.userData) who.userData.tennisHardHitPending = false;
  if (wantHard && team && tennisRally.hardHitTeam === team) {
    tennisRally.hardHitTeam = null;
    for (const a of listTennisCourtActors(team)) {
      if (a.obj?.userData) a.obj.userData.tennisHardHitPending = false;
    }
  }
  const opp = team === "a" ? "b" : team === "b" ? "a" : null;
  const target = opp
    ? randomPointInTeamZone(opp)
    : {
        x: ball.position.x + (FACE_VEC.south?.[0] || 0) * 180,
        z: ball.position.z + 180,
      };

  const phy = ball.userData.physics;
  if (phy.vy == null) phy.vy = 0;
  const tdx = target.x - ball.position.x;
  const tdz = target.z - ball.position.z;
  // Horizontal speed only; peak is air height (independent of travel time)
  const speedMul = wantHard ? 0.5 * 1.5 : 0.5; // normal −50%; gift +50% vs normal
  const flight = 0.88 / speedMul;
  const peak = wantHard ? 100 : 80;
  phy.vx = tdx / flight;
  phy.vz = tdz / flight;
  phy.vy = 0;
  phy.tennisHopPeak = 0;
  phy.tennisHopStage = 0;
  phy.tennisArc = {
    t: 0,
    T: flight,
    x0: ball.position.x,
    z0: ball.position.z,
    x1: target.x,
    z1: target.z,
    peak,
  };
  ball.position.y = 1;

  const facing = isP
    ? player.facing
    : who.userData?.dir || (team === "b" ? "north" : "south");
  if (isP) player.startJump?.();
  else {
    attachJump(who, who.userData.path, facing).catch(() => {});
  }
  noteTennisBallHit(team || null);
  if (wantHard) spawnTennisGiftHitFx(ball);
  statusEl.textContent = wantHard
    ? `Sert vuruş → ${opp ? opp.toUpperCase() : "?"}`
    : `Vuruş → ${opp ? opp.toUpperCase() : "?"}`;
  return true;
}

function clearTennisGiftHitFx() {
  if (!tennisGiftFx) return;
  const g = tennisGiftFx.group;
  g.parent?.remove(g);
  g.traverse((n) => {
    n.geometry?.dispose?.();
    if (Array.isArray(n.material)) n.material.forEach((m) => m.dispose?.());
    else n.material?.dispose?.();
  });
  tennisGiftFx = null;
}

/** Expanding gold rings around the ball for gift / sert vuruş. */
function spawnTennisGiftHitFx(ball) {
  if (!ball || !scene) return;
  clearTennisGiftHitFx();
  const group = new THREE.Group();
  group.userData.skipPick = true;
  const mkMat = (color, opacity) =>
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  const core = new THREE.Mesh(
    new THREE.CircleGeometry(14, 28),
    mkMat(0xffe566, 0.55),
  );
  const rim = new THREE.Mesh(
    new THREE.RingGeometry(16, 26, 40),
    mkMat(0xffc84a, 0.95),
  );
  const rim2 = new THREE.Mesh(
    new THREE.RingGeometry(28, 36, 40),
    mkMat(0xff7a2e, 0.75),
  );
  for (const m of [core, rim, rim2]) {
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 99996;
  }
  group.add(core, rim, rim2);
  scene.add(group);
  tennisGiftFx = {
    group,
    core,
    rim,
    rim2,
    ball,
    age: 0,
    life: 1.4,
  };
}

function tickTennisGiftHitFx(dt) {
  if (!tennisGiftFx) return;
  const fx = tennisGiftFx;
  fx.age += dt;
  const u = Math.min(1, fx.age / fx.life);
  const ball = fx.ball;
  if (u >= 1 || !ball?.parent) {
    clearTennisGiftHitFx();
    return;
  }
  const y = (ball.position.y || 0) * 0.35 + 1.2;
  fx.group.position.set(ball.position.x, y, ball.position.z);
  const pulse = 1 + u * 2.4;
  fx.core.scale.setScalar(0.85 + u * 0.6);
  fx.rim.scale.setScalar(pulse);
  fx.rim2.scale.setScalar(pulse * 1.12);
  const fade = 1 - u;
  if (fx.core.material) fx.core.material.opacity = 0.55 * fade;
  if (fx.rim.material) fx.rim.material.opacity = 0.95 * fade;
  if (fx.rim2.material) fx.rim2.material.opacity = 0.75 * fade * fade;
}

/** Main is not a court player — sit with A/B fans as spectator. */
function parkMainAsTennisSpectator() {
  if (!player?.mesh) return;
  player.stopActions?.();
  player.forceRun = false;
  if (player.scriptMove) player.scriptMove = null;
  player.keys?.clear?.();
  const team =
    player.mesh.userData?.tennisSupportTeam === "a" ||
    player.mesh.userData?.tennisSupportTeam === "b"
      ? player.mesh.userData.tennisSupportTeam
      : Math.random() < 0.5
        ? "a"
        : "b";
  const b = tennisZoneBounds(team);
  const band = tennisFanRowBand();
  const z = team === "a" ? b.minZ + 32 : b.maxZ + 175;
  const x = band.cx;
  player.mesh.userData.tennisTeam = null;
  player.mesh.userData.tennisCast = false;
  player.mesh.userData.tennisFan = true;
  player.mesh.userData.tennisSupportTeam = team;
  player.mesh.userData.tennisHome = null;
  player.mesh.userData.tennisHardHitNext = false;
  player.mesh.userData.tennisRunUntil = 0;
  player.mesh.position.set(x, 0, z);
  player.facing = team === "a" ? "south" : "north";
  player.mesh.userData.formationSlot = { x, z };
  player.mesh.userData.formationMove = false;
  player.mesh.visible = true;
  player.syncRing?.(x, z);
  player.applyFrame?.();
  if (player.syncDepth) player.syncDepth(player.mesh);
}

/**
 * /play on tennis: always 2v2 (4). Party/live chars first; spawn NPCs to fill.
 * Main is spectator (not on court). Rest → A/B sideline fans.
 * @param {{ force?: boolean, keepRoster?: boolean }} [opts]
 */
async function startTennisPlay(opts = {}) {
  const force = !!opts.force;
  const keepRoster = !!opts.keepRoster;
  if (!isTennisScene()) return;
  if (!force && (tennisMatchActive || tennisPlayLinedUp || tennisMatchEnding)) {
    statusEl.textContent =
      tennisMatchEnding || tennisMatchOver
        ? "Maç bitiyor · dans sonrası /play"
        : `Oyun sürüyor · ${tennisRally.scoreA}-${tennisRally.scoreB} · ilk ${TENNIS_WIN_SCORE} · bitmeden /play yok`;
    return;
  }
  // Lock immediately so a second /play during await can't reshuffle cast
  tennisMatchActive = true;
  tennisMatchOver = false;
  tennisMatchEnding = false;
  if (tennisPointResetTimer) {
    clearTimeout(tennisPointResetTimer);
    tennisPointResetTimer = null;
  }
  try {
    clearNpcScriptMoves();
    if (player?.scriptMove) player.scriptMove = null;
    if (player) player.forceRun = false;
    clearTennisFans();

    const stillInWorld = (o) => !!o && pickables.includes(o);
    let selected = [];
    let fans = [];
    let n = 2;

    if (keepRoster && tennisMatchRoster) {
      selected = (tennisMatchRoster.selected || []).filter(
        (o) => stillInWorld(o) && o !== player?.mesh,
      );
      fans = (tennisMatchRoster.fans || []).filter(
        (o) => stillInWorld(o) && o !== player?.mesh,
      );
      n = tennisMatchRoster.n === 4 ? 4 : 2;
      selected = selected.slice(0, n);
      for (const o of selected) {
        o.visible = true;
        o.userData.tennisBench = false;
        o.userData.tennisFan = false;
        o.userData.tennisCast = true;
        o.userData.dancing = false;
      }
      for (const o of fans) {
        clearNpcScriptMoves(o);
        o.userData.tennisCast = false;
        o.userData.dancing = false;
      }
      // Fill if roster shrank
      const catalog = shuffleInPlace([...crowdCharacterCatalog()]);
      while (selected.length < n && catalog.length) {
        const item = catalog[selected.length % catalog.length];
        try {
          const obj = await spawnItem(item, 0, 220, {
            dir: "south",
            exactPos: true,
            recordUndo: false,
            select: false,
            playEntrance: false,
            editable: false,
            partyMember: false,
          });
          if (!obj) break;
          obj.userData.tennisCast = true;
          obj.userData.partyMember = true;
          obj.userData.editable = false;
          selected.push(obj);
        } catch (err) {
          console.warn("tennis play spawn", err);
          break;
        }
      }
    } else {
      const pool = listPartyCharacters().filter(
        (o) => o.visible !== false && o !== player?.mesh,
      );
      // Always 2v2 — fill missing slots with random NPCs
      n = 4;
      const shuffled = shuffleInPlace([...pool]);
      selected = shuffled.slice(0, Math.min(n, shuffled.length));
      const selectedSet = new Set(selected);
      for (const o of pool) {
        if (selectedSet.has(o)) {
          o.visible = true;
          o.userData.tennisBench = false;
          o.userData.tennisFan = false;
          o.userData.tennisCast = true;
          continue;
        }
        clearNpcScriptMoves(o);
        o.userData.tennisCast = false;
        fans.push(o);
      }

      const catalog = shuffleInPlace([...crowdCharacterCatalog()]);
      let catIdx = 0;
      while (selected.length < n && catalog.length) {
        const item = catalog[catIdx % catalog.length];
        catIdx += 1;
        try {
          const obj = await spawnItem(item, 0, 220, {
            dir: "south",
            exactPos: true,
            recordUndo: false,
            select: false,
            playEntrance: false,
            editable: false,
            partyMember: false,
          });
          if (!obj) break;
          obj.userData.tennisCast = true;
          obj.userData.partyMember = true;
          obj.userData.editable = false;
          selected.push(obj);
        } catch (err) {
          console.warn("tennis play spawn", err);
          break;
        }
      }
      tennisMatchRoster = {
        n: 4,
        selected: [...selected],
        fans: [...fans],
      };
    }

    // Court = always 2v2 when possible (no Main)
    const slots = tennisCastSlots(selected.length >= 4 ? 4 : 2);
    n = slots.length;
    const actors = selected
      .slice(0, n)
      .map((obj) => ({ obj, isPlayer: false }));
    await lineupTennisActors(slots, actors);
    for (const { obj } of actors) {
      if (obj?.userData) obj.userData.formationSlot = null;
    }
    await placeTennisFans(fans);
    parkMainAsTennisSpectator();

    const ball = await ensureTennisFootballBall();
    placeTennisBallServeInA(ball);
    tennisCastCount = actors.length;
    tennisPlayLinedUp = true;
    tennisRally.scoreA = 0;
    tennisRally.scoreB = 0;
    resetTennisRallyState();
    tennisRally.zone = "a";
    resetTennisLiveSim();
    tennisAiAcc = 1;
    if (partySnapshotEnabled) snapshotPartyFromWorld();
    syncTennisLiveSimUi();
    const how = keepRoster ? "aynı kadro" : "yeni kadro";
    statusEl.textContent =
      n === 2
        ? `1v1 · ${how} · ${actors.length} oyuncu${fans.length ? ` · ${fans.length} tribün` : ""} · ilk ${TENNIS_WIN_SCORE}`
        : `2v2 · ${how} · ${actors.length} oyuncu${fans.length ? ` · ${fans.length} tribün` : ""} · ilk ${TENNIS_WIN_SCORE}`;
  } catch (err) {
    tennisMatchActive = false;
    tennisPlayLinedUp = false;
    console.warn("startTennisPlay", err);
    statusEl.textContent = err?.message || String(err);
  }
}

async function setTennisCastCount(count) {
  const n = count === 2 || count === 4 ? count : 0;
  if (!isTennisScene()) return;
  if ((tennisMatchActive || tennisPlayLinedUp || tennisMatchEnding) && n) {
    statusEl.textContent =
      tennisMatchEnding || tennisMatchOver
        ? "Maç bitiyor · dans sonrası"
        : `Oyun sürüyor · ${tennisRally.scoreA}-${tennisRally.scoreB} · bitmeden cast yok`;
    return;
  }
  // UI 2/4 buttons → same lineup rules as /play (fans on sideline, don't wipe party)
  if (!n) {
    if (tennisMatchActive || tennisPlayLinedUp || tennisMatchEnding) {
      statusEl.textContent = "Oyun sürüyor · cast iptal yok";
      return;
    }
    clearNpcScriptMoves();
    if (player?.scriptMove) player.scriptMove = null;
    if (player) player.forceRun = false;
    clearTennisFans();
    for (const obj of pickables.filter((o) => o.userData?.tennisCast)) {
      obj.userData.tennisCast = false;
      obj.userData.tennisTeam = null;
    }
    tennisCastCount = 0;
    tennisPlayLinedUp = false;
    tennisMatchActive = false;
    tennisMatchOver = false;
    tennisMatchEnding = false;
    if (player?.mesh?.userData) {
      player.mesh.userData.tennisTeam = null;
      player.mesh.userData.formationSlot = null;
    }
    syncTennisLiveSimUi();
    await ensureTennisFootballBall();
    statusEl.textContent = "Tenis cast yok · futbol topu hazır · /play";
    return;
  }
  // Force size via /play-style select with fixed n (random NPCs only — no Main)
  tennisMatchActive = true;
  tennisMatchOver = false;
  tennisMatchEnding = false;
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  if (player) player.forceRun = false;
  clearTennisFans();
  const pool = listPartyCharacters().filter((o) => o !== player?.mesh);
  const shuffled = shuffleInPlace([...pool]);
  const selected = shuffled.slice(0, Math.min(n, shuffled.length));
  const selectedSet = new Set(selected);
  const fans = [];
  for (const o of shuffled) {
    if (selectedSet.has(o)) {
      o.visible = true;
      o.userData.tennisBench = false;
      o.userData.tennisFan = false;
      o.userData.tennisCast = true;
    } else {
      clearNpcScriptMoves(o);
      o.userData.tennisCast = false;
      fans.push(o);
    }
  }
  const catalog = shuffleInPlace([...crowdCharacterCatalog()]);
  while (selected.length < n && catalog.length) {
    const item = catalog[selected.length % catalog.length];
    try {
      const obj = await spawnItem(item, 0, 220, {
        dir: "south",
        exactPos: true,
        recordUndo: false,
        select: false,
        playEntrance: false,
        editable: false,
        partyMember: false,
      });
      if (!obj) break;
      obj.userData.tennisCast = true;
      obj.userData.partyMember = true;
      obj.userData.editable = false;
      selected.push(obj);
    } catch (err) {
      console.warn("tennis cast spawn", err);
      break;
    }
  }
  const slots = tennisCastSlots(n);
  const actors = selected.slice(0, n).map((obj) => ({ obj, isPlayer: false }));
  await lineupTennisActors(slots, actors);
  for (const { obj } of actors) {
    if (obj?.userData) obj.userData.formationSlot = null;
  }
  await placeTennisFans(fans);
  parkMainAsTennisSpectator();
  const ball = await ensureTennisFootballBall();
  placeTennisBallServeInA(ball);
  tennisCastCount = actors.length;
  tennisPlayLinedUp = true;
  tennisRally.scoreA = 0;
  tennisRally.scoreB = 0;
  resetTennisRallyState();
  tennisRally.zone = "a";
  resetTennisLiveSim();
  tennisAiAcc = 1;
  tennisMatchRoster = { n, selected: [...selected], fans: [...fans] };
  if (partySnapshotEnabled) snapshotPartyFromWorld();
  syncTennisLiveSimUi();
  statusEl.textContent =
    n === 2
      ? `1v1 · ${actors.length} oyuncu${fans.length ? ` · ${fans.length} tribün` : ""} · ilk ${TENNIS_WIN_SCORE}`
      : `2v2 · ${actors.length} oyuncu${fans.length ? ` · ${fans.length} tribün` : ""} · ilk ${TENNIS_WIN_SCORE}`;
}

tennisLiveSimEl?.addEventListener("click", (e) => {
  const restartBtn = e.target?.closest?.("button[data-tnrestart]");
  if (restartBtn) {
    const mode = restartBtn.getAttribute("data-tnrestart") || "new";
    restartTennisMatch(mode).catch((err) => {
      console.warn(err);
      statusEl.textContent = err.message || String(err);
    });
    return;
  }
  const castBtn = e.target?.closest?.("button[data-tncast]");
  if (castBtn) {
    const n = Number(castBtn.getAttribute("data-tncast"));
    setTennisCastCount(n).catch((err) => {
      console.warn(err);
      statusEl.textContent = err.message || String(err);
    });
    return;
  }
  const btn = e.target?.closest?.("button[data-tnsim]");
  if (!btn) return;
  simulateTennisLive(btn.getAttribute("data-tnsim") || "");
});

/** All red-light cast candidates (includes benched/hidden). Excludes Main. */
function listRedLightNpcPool() {
  return pickables.filter((o) => {
    if (o.userData?.kind !== "character") return false;
    if (o === player?.mesh || o.userData?.companion) return false;
    return !!(
      o.userData?.partyMember ||
      o.userData?.tennisCast ||
      o.userData?.crowdExtra ||
      o.userData?.editable !== false
    );
  });
}

/** Active lineup NPCs only (not benched/hidden). */
function listRedLightNpcs() {
  return listRedLightNpcPool().filter(
    (o) => !o.userData?.redLightBench && o.visible !== false,
  );
}

function countRedLightCast() {
  const npcs = listRedLightNpcPool().length;
  return (player?.mesh ? 1 : 0) + npcs;
}

function clearRedLightBenchHide() {
  for (const o of listRedLightNpcPool()) {
    o.visible = true;
    if (o.userData) o.userData.redLightBench = false;
  }
}

/**
 * /play: Main + random up to 9 NPCs line up; everyone else stays in party but hidden.
 */
async function startRedLightPlay() {
  if (!isRedLightScene()) return;
  clearRedLightBenchHide();
  const pool = listRedLightNpcPool();
  const needNpcs = Math.max(0, RED_LIGHT_CAST_MAX - (player?.mesh ? 1 : 0));
  const shuffled = shuffleInPlace([...pool]);
  const selected = shuffled.slice(0, Math.min(needNpcs, shuffled.length));
  const selectedSet = new Set(selected);
  let hidden = 0;
  for (const o of pool) {
    if (selectedSet.has(o)) {
      o.visible = true;
      o.userData.redLightBench = false;
      continue;
    }
    clearNpcScriptMoves(o);
    o.visible = false;
    o.userData.redLightBench = true;
    hidden += 1;
  }
  const n = (player?.mesh ? 1 : 0) + selected.length;
  statusEl.textContent =
    hidden > 0
      ? `Red light — ${n} random oyuncu · ${hidden} gizlendi`
      : `Red light — ${n} oyuncu…`;
  await setRedLightCastCount(n, { spawnMissing: false, hideExtras: false });
}

/**
 * Start line at visual ALT of walk zone.
 * X span matches ÜST edge width (narrower end) so walking north (−Z)
 * doesn't hit the slanted side walls of the trapezoid.
 */
function redLightLineupSlots(count) {
  const n = Math.max(1, Math.min(RED_LIGHT_CAST_MAX, Number(count) || 1));
  if (!streetWalkActive()) {
    const gap = 44;
    const slots = [];
    for (let i = 0; i < n; i++) {
      slots.push({
        x: (i - (n - 1) / 2) * gap,
        z: 320,
        dir: "north",
      });
    }
    return slots;
  }
  const pts = ensureStreetWalkZone().pts;
  if (!pts?.length) return [];

  let ustI = 0;
  let altI = 0;
  let ustMid = Infinity;
  let altMid = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const midZ = (a[1] + b[1]) / 2;
    if (midZ < ustMid) {
      ustMid = midZ;
      ustI = i;
    }
    if (midZ > altMid) {
      altMid = midZ;
      altI = i;
    }
  }
  const ustA = pts[ustI];
  const ustB = pts[(ustI + 1) % pts.length];
  const altA = pts[altI];
  const altB = pts[(altI + 1) % pts.length];

  // Same horizontal width as ÜST collision corners
  let xL = Math.min(ustA[0], ustB[0]);
  let xR = Math.max(ustA[0], ustB[0]);
  // Tiny pad = feet radius so sides don't graze while walking up
  const sidePad = Math.max(18, (NPC_WALK_RADIUS || 22) * 0.85);
  xL += sidePad;
  xR -= sidePad;
  if (xR - xL < 40) {
    const mid = (Math.min(ustA[0], ustB[0]) + Math.max(ustA[0], ustB[0])) / 2;
    xL = mid - 20;
    xR = mid + 20;
  }

  const inset = 14;
  const zLine = (altA[1] + altB[1]) / 2 - inset;

  const slots = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    slots.push({
      x: xL + t * (xR - xL),
      z: zLine,
      dir: "north",
    });
  }
  return slots;
}

/** Sağ-üst (screen top-right): max X among low-Z corners of walk zone. */
function redLightEntranceGate() {
  if (!streetWalkActive()) return { x: 160, z: -260 };
  const pts = ensureStreetWalkZone().pts;
  if (!pts?.length) return { x: 160, z: -260 };
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [, z] of pts) {
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const zBand = minZ + (maxZ - minZ) * 0.35; // üst half
  let best = null;
  let bestX = -Infinity;
  for (const [x, z] of pts) {
    if (z > zBand) continue;
    if (x > bestX) {
      bestX = x;
      best = { x, z };
    }
  }
  if (!best) {
    // fallback: max X + min Z corner score
    best = pts.reduce(
      (a, p) => (p[0] - p[1] > a[0] - a[1] ? p : a),
      pts[0],
    );
    best = { x: best[0], z: best[1] };
  }
  // Slightly inside poly so containment doesn't block the first step
  return { x: best.x - 28, z: best.z + 28 };
}

/** Past the entrance (sağ-üst) — DQ exits the match here. */
function redLightExitGate() {
  const gate = redLightEntranceGate();
  return { x: gate.x + 64, z: gate.z - 64 };
}

/**
 * Set cast size 1–10: enter from sağ-üst, run to ALT lineup facing north.
 * hideExtras: surplus NPCs are hidden (kept in party), not deleted.
 * spawnMissing: fill shortfall with random catalog NPCs (cast buttons).
 */
async function setRedLightCastCount(
  count,
  { hideExtras = true, spawnMissing = true } = {},
) {
  if (!isRedLightScene()) return;
  const n = Math.max(1, Math.min(RED_LIGHT_CAST_MAX, Number(count) || 1));
  statusEl.textContent = `${n} oyuncu giriyor…`;
  const slots = redLightLineupSlots(n);
  if (!slots.length) {
    statusEl.textContent = "Walk zone yok — oyuncu dizilemedi";
    return;
  }
  const gate = redLightEntranceGate();

  // Stop any mid-run formation / clear pins so they can walk after
  redLightGame.entranceGen += 1;
  const entranceGen = redLightGame.entranceGen;
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  clearRedLightEntranceFlags();
  clearRedLightDqFlags();
  if (player?.mesh?.userData) {
    player.mesh.userData.formationSlot = null;
    player.mesh.userData.formationMove = false;
    player.mesh.visible = true;
  }

  const needNpcs = n - (player?.mesh ? 1 : 0);
  const pool = listRedLightNpcPool();

  if (hideExtras) {
    // Random who plays; rest stay in party but hidden
    for (const o of pool) {
      o.visible = true;
      if (o.userData) o.userData.redLightBench = false;
    }
    const shuffled = shuffleInPlace([...pool]);
    const keep = shuffled.slice(0, Math.min(needNpcs, shuffled.length));
    const keepSet = new Set(keep);
    for (const o of shuffled) {
      if (keepSet.has(o)) continue;
      clearNpcScriptMoves(o);
      o.visible = false;
      o.userData.redLightBench = true;
    }
  }

  for (const o of listRedLightNpcs()) {
    if (o.userData) {
      o.userData.formationSlot = null;
      o.userData.formationMove = false;
    }
  }

  // Arm immediately so "Yerlerinize" shows while NPCs spawn (first Ctrl+R cast)
  redLightGame.entranceExpect = n;
  redLightGame.entranceArrived = 0;
  armRedLightGameAfterEntrance();

  const npcs = listRedLightNpcs();

  // Spawn missing NPCs at the gate (cast size buttons) — not on /play
  if (spawnMissing) {
    const catalog = crowdCharacterCatalog();
    if (!catalog.length && needNpcs > npcs.length) {
      statusEl.textContent = "Katalogda boy/girl karakter yok";
    }
    while (npcs.length < needNpcs && catalog.length) {
      if (entranceGen !== redLightGame.entranceGen) return;
      const item = catalog[npcs.length % catalog.length];
      const i = npcs.length;
      const sx = gate.x - (i % 5) * 14;
      const sz = gate.z + Math.floor(i / 5) * 12;
      try {
        const obj = await spawnItem(item, sx, sz, {
          dir: "south",
          exactPos: true,
          recordUndo: false,
          select: false,
          playEntrance: false,
          redLightLineup: false,
        });
        if (obj) {
          obj.userData.partyMember = true;
          obj.userData.redLightBench = false;
          npcs.push(obj);
        }
      } catch (err) {
        console.warn("red light cast spawn", err);
        break;
      }
    }
  }
  if (entranceGen !== redLightGame.entranceGen) return;

  // Line up order: Main in the middle of the row when possible
  const actors = [];
  if (player?.mesh) actors.push({ obj: player.mesh, isPlayer: true });
  for (const obj of listRedLightNpcs()) {
    actors.push({ obj, isPlayer: false });
  }
  if (actors.length > 1 && actors[0].isPlayer) {
    const mid = Math.floor(actors.length / 2);
    const main = actors.shift();
    actors.splice(mid, 0, main);
  }

  const goCount = Math.min(actors.length, slots.length);
  redLightGame.entranceExpect = goCount;
  redLightGame.entranceArrived = 0;

  // Place everyone at gate + set lanes BEFORE scripts (avoids false "on line")
  for (let i = 0; i < goCount; i++) {
    const { obj, isPlayer } = actors[i];
    const slot = slots[i];
    const lane = i % 5;
    const wave = Math.floor(i / 5);
    const sx = gate.x - lane * 14 - wave * 4;
    const sz = gate.z + wave * 12 + (Math.random() - 0.5) * 4;
    obj.userData.redLightLaneX = slot.x;
    obj.userData.redLightLaneZ = slot.z;
    obj.visible = true;
    if (isPlayer) {
      player.mesh.position.set(sx, 0, sz);
      player.mesh.userData.spawnX = slot.x;
      player.mesh.userData.spawnZ = slot.z;
      player.facing = "south";
      player.syncRing?.(sx, sz);
      if (player.syncDepth) player.syncDepth(player.mesh);
    } else {
      obj.position.set(sx, 0, sz);
      obj.userData.dir = "south";
      obj.userData.spawnX = slot.x;
      obj.userData.spawnZ = slot.z;
      applyFacing(obj, "south");
      syncDepth(obj);
    }
  }

  // Refresh Yerlerinize after spawn (dog definitely in scene by now)
  showRedLightLineupPrompt();

  for (let i = 0; i < goCount; i++) {
    const { obj } = actors[i];
    const slot = slots[i];
    scriptActorTo(obj, slot.x, slot.z, {
      run: true,
      faceDir: slot.dir || "north",
      idleOnArrive: true,
      wait: i * 0.12,
      moveGen: entranceGen,
      onDone: () => noteRedLightEntranceArrive(entranceGen),
    });
  }

  redLightCastCount = goCount;
  syncRedLightCastUi();
  persistScene();
  statusEl.textContent = `${goCount} oyuncu — yerlerinize!`;
}

function findRedLightCounterDog() {
  return (
    pickables.find(
      (o) =>
        /dog_3/i.test(o.userData?.path || "") ||
        /dog_3/i.test(String(o.userData?.id || "")),
    ) || null
  );
}

function listRedLightPlayers() {
  const out = [];
  if (player?.mesh) out.push(player.mesh);
  for (const o of listRedLightNpcs()) out.push(o);
  return out;
}

function isRedLightDq(obj) {
  return !!obj?.userData?.redLightDq;
}

function clearRedLightDqFlags() {
  for (const o of listRedLightPlayers()) {
    if (!o?.userData) continue;
    o.userData.redLightDq = false;
    o.userData.redLightEliminating = false;
    o.userData.redLightFinished = false;
    o.userData.redLightFinishing = false;
    if (o.userData.formationSlot && isRedLightScene()) {
      o.userData.formationSlot = null;
    }
  }
  if (player?.mesh) {
    player.mesh.visible = true;
    player.mesh.userData.redLightDq = false;
    player.mesh.userData.redLightEliminating = false;
    player.mesh.userData.redLightFinished = false;
    player.mesh.userData.redLightFinishing = false;
  }
}

function clearRedLightQueuedMove(obj) {
  if (obj?.userData) obj.userData.redLightQueuedMove = null;
}

function clearAllRedLightMoveQueues() {
  for (const o of listRedLightPlayers()) clearRedLightQueuedMove(o);
}

function isRedLightCastActor(obj) {
  if (!obj) return false;
  return listRedLightPlayers().includes(obj);
}

/**
 * Store walk for next green (counting). Last command wins.
 * @returns {boolean} true if queued
 */
function queueRedLightMove(obj, payload) {
  if (!obj?.userData) return false;
  if (!redLightGame.active) return false;
  if (!isRedLightCastActor(obj)) return false;
  if (
    isRedLightDq(obj) ||
    isRedLightFinished(obj) ||
    isRedLightFinishing(obj) ||
    obj.userData.redLightEliminating
  ) {
    return false;
  }
  obj.userData.redLightQueuedMove = payload;
  return true;
}

/** Apply all queued walks when dog turns away and starts counting. */
function flushRedLightMoveQueues() {
  if (!redLightGame.active) return;
  for (const obj of listRedLightPlayers()) {
    if (
      isRedLightDq(obj) ||
      isRedLightFinished(obj) ||
      isRedLightFinishing(obj) ||
      obj.userData?.redLightEliminating
    ) {
      clearRedLightQueuedMove(obj);
      continue;
    }
    const q = obj.userData?.redLightQueuedMove;
    if (!q) continue;
    clearRedLightQueuedMove(obj);
    const { dirName, dx, dz, dist, speed } = q;
    const isP = !!(player?.mesh && obj === player.mesh);
    if (isP) {
      if (player.driving) continue;
      player.startScriptMove(dx, dz, dist, speed, { anim: "walk" });
      continue;
    }
    applyFacing(obj, dirName || "north");
    obj.userData.dancing = false;
    if (!obj.userData.skating) {
      attachWalk(obj, obj.userData.path, dirName || "north", {
        allowSouthFallback: true,
      }).catch(() => {});
    }
    enqueueNpcWalk(obj, dx, dz, dist, speed);
  }
}

function isRedLightFinished(obj) {
  return !!obj?.userData?.redLightFinished;
}

function isRedLightFinishing(obj) {
  return !!obj?.userData?.redLightFinishing;
}

function listRedLightAlive() {
  return listRedLightPlayers().filter(
    (o) => !isRedLightDq(o) && !o.userData?.redLightEliminating,
  );
}

function stopRedLightGame({ clearDq = true } = {}) {
  redLightGame.active = false;
  redLightGame.pendingStart = false;
  redLightGame.phase = "idle";
  redLightGame.countNum = RED_LIGHT_COUNT_MIN;
  redLightGame.phaseT = 0;
  redLightGame.settleAcc = 0;
  redLightGame.pendingSince = 0;
  redLightGame.entranceExpect = 0;
  redLightGame.entranceArrived = 0;
  clearAllRedLightMoveQueues();
  if (redLightGame.dogKey) {
    const entry = worldLabelMap.get(redLightGame.dogKey);
    if (entry) {
      entry.bubbleEl.classList.add("hidden");
      entry.bubbleEl.textContent = "";
      entry.hideAt = 0;
    }
  }
  redLightGame.dogKey = null;
  if (clearDq) {
    clearRedLightDqFlags();
    // Bring back benched / DQ live players for next round or scene travel
    clearRedLightBenchHide();
    if (player?.mesh) player.mesh.visible = true;
  }
}

function clearRedLightEntranceFlags() {
  for (const o of listRedLightPlayers()) {
    if (!o?.userData) continue;
    o.userData.formationMove = false;
  }
  if (player?.scriptMove && !player.scriptMove._rlElim) {
    player.scriptMove = null;
  }
}

function redLightCastStillEntering() {
  const cast = new Set(listRedLightPlayers());
  if (player?.scriptMove && !player.scriptMove._rlElim) return true;
  for (const sm of npcScriptMoves) {
    if (sm?.obj && cast.has(sm.obj)) return true;
  }
  // formationMove without a live script = stale flag (was blocking countdown)
  for (const o of cast) {
    if (!o.userData?.formationMove) continue;
    const live =
      o === player?.mesh
        ? !!player?.scriptMove
        : npcScriptMoves.some((sm) => sm.obj === o);
    if (live) return true;
    o.userData.formationMove = false;
  }
  return false;
}

/** How many cast members are close enough to their alt lane. */
function redLightCastNearLaneCount() {
  const actors = listRedLightPlayers().filter((o) => !isRedLightDq(o));
  let ok = 0;
  for (const o of actors) {
    const tx = o.userData?.redLightLaneX ?? o.userData?.spawnX;
    const tz = o.userData?.redLightLaneZ ?? o.userData?.spawnZ;
    if (!Number.isFinite(tx) || !Number.isFinite(tz)) continue;
    if (Math.hypot(o.position.x - tx, o.position.z - tz) <= 72) ok += 1;
  }
  return { ok, total: actors.length };
}

function redLightCastReadyOnLine() {
  const { ok, total } = redLightCastNearLaneCount();
  const need = Math.max(1, redLightGame.entranceExpect || total);
  return total >= need && ok >= need;
}

/** Snap one cast member onto their alt lane and stop any entrance run. */
function settleRedLightActorOnLane(o) {
  if (!o?.userData) return;
  const tx = o.userData.redLightLaneX;
  const tz = o.userData.redLightLaneZ;
  if (!Number.isFinite(tx) || !Number.isFinite(tz)) return;
  const isPlayer = o === player?.mesh;
  clearNpcScriptMoves(o);
  if (isPlayer) {
    player.scriptMove = null;
    player.keys?.clear();
    player.mesh.position.set(tx, 0, tz);
    player.syncRing?.(tx, tz);
    if (player.syncDepth) player.syncDepth(player.mesh);
    player.facing = "north";
    player.anim = "idle";
    player.applyFrame?.();
  } else {
    o.position.set(tx, 0, tz);
    o.userData.dir = "north";
    applyFacing(o, "north");
    syncDepth(o);
    attachIdle(o, o.userData.path, "north", { allowSouthFallback: true }).catch(
      () => {},
    );
  }
  o.userData.formationMove = false;
  o.userData.formationSlot = { x: tx, z: tz };
}

/** Keep cast on lineup slots while waiting for countdown (soft-sep won't shove them). */
function pinRedLightCastToLanes() {
  for (const o of listRedLightPlayers()) {
    if (!o?.userData) continue;
    if (o.userData.redLightDq || o.userData.redLightEliminating) continue;
    const tx = o.userData.redLightLaneX;
    const tz = o.userData.redLightLaneZ;
    if (!Number.isFinite(tx) || !Number.isFinite(tz)) continue;
    const dist = Math.hypot(o.position.x - tx, o.position.z - tz);
    // Arrived: stop running south past the slot — settle & idle facing north
    if (dist <= 72) {
      const stillRunning =
        !!o.userData.formationMove ||
        (o === player?.mesh && !!player?.scriptMove) ||
        npcScriptMoves.some((sm) => sm.obj === o);
      if (stillRunning || dist > 10) settleRedLightActorOnLane(o);
      else {
        o.userData.formationMove = false;
        o.userData.formationSlot = { x: tx, z: tz };
      }
    }
  }
}

function noteRedLightEntranceArrive(gen) {
  if (gen != null && gen !== redLightGame.entranceGen) return;
  if (!redLightGame.pendingStart) return;
  redLightGame.entranceArrived += 1;
  if (
    redLightGame.entranceExpect > 0 &&
    redLightGame.entranceArrived >= redLightGame.entranceExpect
  ) {
    flushRedLightEntranceAndStart();
  }
}

function flushRedLightEntranceAndStart() {
  if (!redLightGame.pendingStart || redLightGame.active) return;
  // Invalidate delayed entrance setTimeouts / finishFace (same gen was restarting runs)
  redLightGame.entranceGen += 1;
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  for (const o of listRedLightPlayers()) {
    settleRedLightActorOnLane(o);
  }
  redLightGame.entranceArrived = Math.max(
    redLightGame.entranceArrived,
    redLightGame.entranceExpect,
  );
  startRedLightGame();
}

function showRedLightLineupPrompt() {
  faceRedLightDog("south").catch(() => {});
  redLightDogBubble("Yerlerinize", 20000);
}

/** Until /play — dog shows the command so players know what to type. */
function showRedLightPlayPrompt() {
  if (!isRedLightScene()) return;
  if (redLightGame.active || redLightGame.pendingStart) return;
  clearRedLightBenchHide();
  faceRedLightDog("south").catch(() => {});
  redLightDogBubble("/play", 60000);
}

function armRedLightGameAfterEntrance() {
  if (!isRedLightScene()) return;
  // Don't wipe entranceExpect / arrived — caller sets those before arming
  redLightGame.active = false;
  redLightGame.phase = "idle";
  redLightGame.pendingStart = true;
  redLightGame.pendingSince = performance.now() / 1000;
  redLightGame.minStartAt =
    redLightGame.pendingSince + RED_LIGHT_MIN_LINEUP_SEC;
  redLightGame.settleAcc = 0;
  showRedLightLineupPrompt();
  statusEl.textContent = "Red light — yerlerinize!";
}

function startRedLightGame() {
  if (!isRedLightScene()) return;
  if (redLightGame.active) return;
  const dog = findRedLightCounterDog();
  if (!dog) {
    // Don't kill pendingStart — dog may still be loading; tick will retry
    statusEl.textContent = "Red light — sayan köpek bekleniyor…";
    showRedLightLineupPrompt();
    return;
  }
  // Drop stale entrance flags / lineup pins so countdown play can move
  redLightGame.entranceGen += 1; // cancel any late entrance callbacks
  clearRedLightEntranceFlags();
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  clearRedLightDqFlags();
  clearAllRedLightMoveQueues();
  // Snap to lanes, face north, then free pins so they can walk on green light
  for (const o of listRedLightPlayers()) {
    settleRedLightActorOnLane(o);
    if (o.userData) o.userData.formationSlot = null;
  }
  redLightGame.active = true;
  redLightGame.pendingStart = false;
  redLightGame.settleAcc = 0;
  redLightGame.entranceExpect = 0;
  redLightGame.entranceArrived = 0;
  redLightGame.cornerI = 0;
  redLightGame.dogKey = labelKeyFor(dog);
  // Turn away + start countdown immediately (don't await anim load — that blocked 1st cast)
  faceRedLightDog("north").catch(() => {});
  beginRedLightCountPhase();
  statusEl.textContent = "Red light — köpek sayıyor (yeşil ışık)";
}

/** Force dog_3 facing — clear anim so tickAnims won't overwrite the sprite. */
async function faceRedLightDog(dir) {
  const dog = findRedLightCounterDog();
  if (!dog?.userData) return false;
  dog.userData.anim = null;
  dog.userData.animName = null;
  dog.userData.dir = dir;

  if (!dog.userData.rotTextures?.[dir]) {
    const dirs = dog.userData.dirs?.length ? dog.userData.dirs : DIRS;
    try {
      const map = await loadRotationTextures(dog.userData.path, dirs);
      dog.userData.rotTextures = {
        ...(dog.userData.rotTextures || {}),
        ...map,
      };
      const keys = Object.keys(dog.userData.rotTextures);
      if (keys.length) dog.userData.dirs = keys;
    } catch {
      /* */
    }
  }

  const tex = dog.userData.rotTextures?.[dir];
  if (tex) {
    setMap(dog, tex);
  } else {
    try {
      await setDirection(dog, dir, { recordUndo: false });
    } catch {
      /* */
    }
  }

  // Don't await idle — first-load attachIdle was delaying/blocking countdown
  attachIdle(dog, dog.userData.path, dir, { allowSouthFallback: true }).catch(
    () => {},
  );
  return true;
}

function beginRedLightCountPhase() {
  faceRedLightDog("north").catch(() => {});
  redLightGame.phase = "counting";
  // Random 2–5 so players can't memorize the turn timing
  redLightGame.countNum = randomRedLightCount();
  redLightGame.phaseT = 0;
  // Stream-delay fair: everyone who queued starts walking together on green
  flushRedLightMoveQueues();
  redLightDogBubble(
    String(redLightGame.countNum),
    RED_LIGHT_COUNT_BEAT * 1000 + 200,
  );
}

function beginRedLightWatchPhase() {
  faceRedLightDog("south").catch(() => {});
  redLightGame.phase = "watching";
  redLightGame.phaseT = 0;
  redLightDogBubble("!", RED_LIGHT_WATCH_SEC * 1000);
  statusEl.textContent = "Red light — köpek baktı! (3 sn)";
  catchRedLightMovers();
}

function redLightDogBubble(text, holdMs = 1200) {
  const dog = findRedLightCounterDog();
  if (!dog) return;
  const key = labelKeyFor(dog);
  if (!key) return;
  redLightGame.dogKey = key;
  const entry = ensureWorldLabel(key, " ", dog.userData?.path);
  entry.root.classList.add("rl-dog-label");
  entry.nameEl.textContent = "";
  entry.nameEl.classList.add("hidden");
  entry.obj = dog;
  const msg = String(text);
  // Countdown digits + "!" are 25% larger than /play · Yerlerinize text
  const emph = /^(\d+|!)$/.test(msg.trim());
  entry.bubbleEl.classList.add("rl-countdown");
  entry.bubbleEl.classList.toggle("rl-countdown-em", emph);
  entry.bubbleEl.textContent = msg;
  entry.bubbleEl.classList.remove("hidden");
  entry.hideAt = performance.now() + holdMs;
  entry.root.classList.remove("hidden");
}

/** ALT edge corners of walkZone — DQ holding spots. */
function redLightDqCorner() {
  if (!streetWalkActive()) {
    const side = redLightGame.cornerI % 2 === 0 ? -1 : 1;
    redLightGame.cornerI += 1;
    return { x: side * 200, z: 360 };
  }
  const pts = ensureStreetWalkZone().pts;
  let altI = 0;
  let altMid = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const midZ = (a[1] + b[1]) / 2;
    if (midZ > altMid) {
      altMid = midZ;
      altI = i;
    }
  }
  const a = pts[altI];
  const b = pts[(altI + 1) % pts.length];
  const inset = 22;
  const ends = [
    {
      x: a[0] + (b[0] - a[0]) * 0.06,
      z: a[1] + (b[1] - a[1]) * 0.06 - inset,
    },
    {
      x: a[0] + (b[0] - a[0]) * 0.94,
      z: a[1] + (b[1] - a[1]) * 0.94 - inset,
    },
  ];
  const c = ends[redLightGame.cornerI % 2];
  redLightGame.cornerI += 1;
  return c;
}

function isRedLightActorMoving(obj) {
  if (
    !obj ||
    isRedLightDq(obj) ||
    isRedLightFinished(obj) ||
    isRedLightFinishing(obj)
  ) {
    return false;
  }
  // DQ run-out / entrance lineup don't count as "caught walking"
  if (obj.userData?.redLightEliminating) return false;
  if (obj.userData?.formationMove && !redLightGame.active) return false;
  if (player?.mesh && obj === player.mesh) {
    if (player.scriptMove && !player.scriptMove._rlElim) return true;
    if (player.keys?.size) {
      const { dx, dz } = player.inputVector?.() || { dx: 0, dz: 0 };
      if (dx || dz) return true;
    }
    if (Math.hypot(player.vx || 0, player.vz || 0) > RED_LIGHT_MOVE_EPS) return true;
    return false;
  }
  if (obj.userData?.formationMove) return true;
  for (const sm of npcScriptMoves) {
    if (sm.obj !== obj) continue;
    if ((sm.wait || 0) > 0) continue;
    if (sm.left > 1) return true;
  }
  if (Math.hypot(obj.userData?._moveDx || 0, obj.userData?._moveDz || 0) > RED_LIGHT_MOVE_EPS) {
    return true;
  }
  return false;
}

function catchRedLightMovers() {
  if (!redLightGame.active || redLightGame.phase !== "watching") return;
  for (const obj of listRedLightPlayers()) {
    if (
      isRedLightDq(obj) ||
      isRedLightFinished(obj) ||
      isRedLightFinishing(obj)
    ) {
      continue;
    }
    if (isRedLightActorMoving(obj)) disqualifyRedLightActor(obj);
  }
}

function exitRedLightActorFromMatch(obj) {
  const isPlayer = !!(player?.mesh && obj === player.mesh);
  const key = labelKeyFor(obj);
  if (key) removeWorldLabel(key);
  if (isPlayer) {
    player.keys?.clear();
    player.scriptMove = null;
    player.stopActions?.();
    if (player.mesh) {
      player.mesh.visible = false;
      player.mesh.userData.redLightEliminating = false;
      player.mesh.userData.redLightDq = true;
      player.mesh.userData.formationSlot = null;
    }
  } else if (obj?.userData?.liveUserId) {
    // Keep signed-in players in the traveling party — only leave the match
    clearNpcScriptMoves(obj);
    obj.visible = false;
    obj.userData.redLightBench = true;
    obj.userData.redLightEliminating = false;
    obj.userData.redLightDq = true;
    obj.userData.formationSlot = null;
    obj.userData.partyMember = true;
    obj.userData.crowdExtra = false;
    if (partySnapshotEnabled) snapshotPartyFromWorld();
  } else {
    clearNpcScriptMoves(obj);
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
  checkRedLightGameOver();
}

function disqualifyRedLightActor(obj) {
  if (
    !obj?.userData ||
    obj.userData.redLightDq ||
    obj.userData.redLightFinished ||
    obj.userData.redLightFinishing
  ) {
    return;
  }
  obj.userData.redLightDq = true;
  obj.userData.redLightEliminating = true;
  obj.userData.formationSlot = null;
  clearRedLightQueuedMove(obj);

  const isPlayer = !!(player?.mesh && obj === player.mesh);
  if (isPlayer) {
    player.keys?.clear();
    player.scriptMove = null;
    player.stopActions?.();
  } else {
    clearNpcScriptMoves(obj);
  }

  const exit = redLightExitGate();
  const faceDir =
    dirFromVector(exit.x - obj.position.x, exit.z - obj.position.z) ||
    "north-east";
  const name = isPlayer
    ? PLAYER_CHAT_NAME
    : shortCharacterName(obj.userData?.label, obj.userData?.path);
  statusEl.textContent = `${name} diskalifiye — girişten çıkıyor`;
  speakAs(obj, "Yakalandın", { danger: true, holdMs: 3500 });

  scriptActorTo(obj, exit.x, exit.z, {
    run: true,
    faceDir,
    idleOnArrive: false,
    snap: true,
    onDone: () => exitRedLightActorFromMatch(obj),
  });
  if (isPlayer && player.scriptMove) player.scriptMove._rlElim = true;
}

/** Üst (north / low-Z) walkZone edge — finish line. */
function redLightFinishEdge() {
  if (!streetWalkActive()) {
    return { z: -280, x0: -160, x1: 160 };
  }
  const pts = ensureStreetWalkZone().pts;
  let ustI = 0;
  let ustMid = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const midZ = (a[1] + b[1]) / 2;
    if (midZ < ustMid) {
      ustMid = midZ;
      ustI = i;
    }
  }
  const a = pts[ustI];
  const b = pts[(ustI + 1) % pts.length];
  return {
    z: (a[1] + b[1]) / 2,
    x0: Math.min(a[0], b[0]),
    x1: Math.max(a[0], b[0]),
    ax: a[0],
    az: a[1],
    bx: b[0],
    bz: b[1],
  };
}

function redLightTouchesFinish(obj) {
  if (!obj) return false;
  // Feet = same point walkZone containment uses (mesh sits south of feet)
  const x = obj.position.x;
  const z = obj.position.z + FEET_NUDGE_Z;
  const r =
    obj === player?.mesh ? player?.radius || 22 : NPC_WALK_RADIUS || 18;

  if (!streetWalkActive()) {
    return z <= -250;
  }
  const pts = ensureStreetWalkZone().pts;
  if (!pts?.length) return false;
  const edge = redLightFinishEdge();
  // Northern band only (don't trigger on alt / side walls)
  const band = Math.max(56, r * 2.8);
  if (z > edge.z + band) return false;
  if (x < edge.x0 - 28 || x > edge.x1 + 28) return false;
  // Pressed against walkZone rim (containment stops at ~r*0.35)
  const d = distToPolyEdge(x, z, pts);
  return d <= r * 0.55 + 12;
}

function faceRedLightActorSouth(obj, { settle = true } = {}) {
  const isPlayer = !!(player?.mesh && obj === player.mesh);
  if (isPlayer) {
    player.facing = "south";
    player.keys?.clear();
    if (settle) {
      player.scriptMove = null;
      player.anim = "idle";
      player.applyFrame?.();
    } else if (player.facing !== "south") {
      player.applyFrame?.();
    }
  } else {
    if (settle) clearNpcScriptMoves(obj);
    if (obj.userData.dir !== "south") {
      obj.userData.dir = "south";
      applyFacing(obj, "south");
      if (settle) {
        attachIdle(obj, obj.userData.path, "south", {
          allowSouthFallback: true,
        }).catch(() => {});
      }
    }
  }
}

/** Hold pose on üst edge, same X as alt lineup lane. */
function redLightFinishHoldPos(obj) {
  const laneX = Number.isFinite(obj.userData?.redLightLaneX)
    ? obj.userData.redLightLaneX
    : Number.isFinite(obj.userData?.spawnX)
      ? obj.userData.spawnX
      : obj.position.x;
  const r =
    obj === player?.mesh ? player?.radius || 22 : NPC_WALK_RADIUS || 18;
  const edge = redLightFinishEdge();
  // Slightly inside üst edge so lateral run along the line isn't jammed
  const feetZ = edge.z + Math.max(20, r * 1.05);
  const clamped = projectIntoWalkZone(laneX, feetZ, r);
  return { x: clamped.x, z: clamped.z - FEET_NUDGE_Z };
}

/** Lane hold done — face south + pin (Vardın already shown on first touch). */
function settleRedLightFinished(obj, hold) {
  if (!obj?.userData || obj.userData.redLightDq) return;
  const isPlayer = !!(player?.mesh && obj === player.mesh);
  const pos = hold || redLightFinishHoldPos(obj);

  obj.userData.redLightFinishing = false;
  obj.userData.redLightFinished = true;
  obj.userData.formationMove = false;

  if (isPlayer) {
    player.keys?.clear();
    player.scriptMove = null;
    player.mesh.position.set(pos.x, 0, pos.z);
    player.syncRing?.(pos.x, pos.z);
    if (player.syncDepth) player.syncDepth(player.mesh);
  } else {
    clearNpcScriptMoves(obj);
    obj.position.set(pos.x, 0, pos.z);
    syncDepth(obj);
  }

  faceRedLightActorSouth(obj, { settle: true });
  if (!isPlayer) {
    obj.userData.dir = "south";
    applyFacing(obj, "south");
    attachIdle(obj, obj.userData.path, "south", {
      allowSouthFallback: true,
    }).catch(() => {});
  }

  obj.userData.formationSlot = { x: pos.x, z: pos.z };

  const name = isPlayer
    ? PLAYER_CHAT_NAME
    : shortCharacterName(obj.userData?.label, obj.userData?.path);
  const alive = listRedLightAlive();
  const done = alive.filter((o) => isRedLightFinished(o)).length;
  statusEl.textContent = `${name} üstte — ${done}/${alive.length} (aşağı bakıyor, kilitli)`;
  checkRedLightGameOver();
}

/** Reached üst collision — Vardın immediately, then run to lane X. */
function markRedLightFinished(obj) {
  if (
    !obj?.userData ||
    obj.userData.redLightFinished ||
    obj.userData.redLightFinishing ||
    obj.userData.redLightDq
  ) {
    return;
  }
  const isPlayer = !!(player?.mesh && obj === player.mesh);
  const hold = redLightFinishHoldPos(obj);
  const dist = Math.hypot(obj.position.x - hold.x, obj.position.z - hold.z);

  // Count as arrived + bubble the moment they touch üst collision
  obj.userData.redLightFinished = true;
  speakAs(obj, "Vardın", { success: true, holdMs: 4000 });

  const name = isPlayer
    ? PLAYER_CHAT_NAME
    : shortCharacterName(obj.userData?.label, obj.userData?.path);
  const alive = listRedLightAlive();
  const done = alive.filter((o) => isRedLightFinished(o)).length;
  statusEl.textContent = `${name} üstte — ${done}/${alive.length}`;

  // Already on lane — settle in place
  if (dist <= 16) {
    settleRedLightFinished(obj, hold);
    return;
  }

  obj.userData.redLightFinishing = true;
  obj.userData.formationSlot = null;

  if (isPlayer) {
    player.keys?.clear();
    player.scriptMove = null;
    player.stopActions?.();
  } else {
    clearNpcScriptMoves(obj);
  }

  scriptActorTo(obj, hold.x, hold.z, {
    run: true,
    faceDir: "south",
    idleOnArrive: true,
    onDone: () => settleRedLightFinished(obj, hold),
  });
  if (isPlayer && player.scriptMove) player.scriptMove._rlFinish = true;
  checkRedLightGameOver();
}

function checkRedLightWinners() {
  if (!redLightGame.active) return;

  for (const obj of listRedLightAlive()) {
    if (isRedLightFinished(obj) || isRedLightFinishing(obj)) continue;
    if (redLightTouchesFinish(obj)) markRedLightFinished(obj);
  }

  const alive = listRedLightAlive();
  if (!alive.length) return;

  if (alive.every((o) => isRedLightFinished(o))) {
    statusEl.textContent = "Tüm oyuncular üst collision'a değdi — kazandınız!";
    endRedLightGame({ won: true });
  }
}

function checkRedLightGameOver() {
  if (!redLightGame.active) return;
  const alive = listRedLightAlive();
  if (!alive.length) {
    statusEl.textContent = "Herkes diskalifiye — oyun bitti";
    endRedLightGame({ won: false });
    return;
  }
  if (alive.every((o) => isRedLightFinished(o))) {
    statusEl.textContent = "Tüm oyuncular üst collision'a değdi — kazandınız!";
    endRedLightGame({ won: true });
  }
}

function endRedLightGame({ won = false } = {}) {
  faceRedLightDog("south").catch(() => {});
  stopRedLightGame({ clearDq: true });
  redLightDogBubble(won ? "✓" : "OK", 1600);
  // After brief result, /play returns via tick / next prompt
  setTimeout(() => {
    if (isRedLightScene() && !redLightGame.active && !redLightGame.pendingStart) {
      showRedLightPlayPrompt();
    }
  }, 1700);
}

function tickRedLightGame(dt) {
  if (!isRedLightScene()) {
    if (redLightGame.active || redLightGame.pendingStart) stopRedLightGame();
    return;
  }

  if (redLightGame.pendingStart) {
    pinRedLightCastToLanes();
    // Keep "Yerlerinize" visible while they line up
    const dog = findRedLightCounterDog();
    if (dog) {
      const key = labelKeyFor(dog);
      const entry = key ? worldLabelMap.get(key) : null;
      if (!entry || entry.bubbleEl.classList.contains("hidden")) {
        showRedLightLineupPrompt();
      } else {
        entry.hideAt = performance.now() + 5000;
        entry.bubbleEl.textContent = "Yerlerinize";
        entry.bubbleEl.classList.add("rl-countdown");
        entry.bubbleEl.classList.remove("hidden");
      }
    }
    const now = performance.now() / 1000;
    const waited =
      redLightGame.pendingSince > 0 ? now - redLightGame.pendingSince : 0;
    const canStart = now >= (redLightGame.minStartAt || 0);
    const onLine = redLightCastReadyOnLine();
    if (canStart && onLine) redLightGame.settleAcc += dt;
    else if (!onLine) redLightGame.settleAcc = 0;

    // Min lineup time so Yerlerinize is visible; then start when on line / timeout
    if (
      canStart &&
      (redLightGame.settleAcc >= RED_LIGHT_SETTLE_HOLD ||
        waited >= RED_LIGHT_FORCE_START)
    ) {
      flushRedLightEntranceAndStart();
    }
    return;
  }

  if (!redLightGame.active) {
    // Idle on scene — keep /play on the dog until someone starts
    const dog = findRedLightCounterDog();
    if (dog) {
      const key = labelKeyFor(dog);
      const entry = key ? worldLabelMap.get(key) : null;
      if (
        !entry ||
        entry.bubbleEl.classList.contains("hidden") ||
        entry.bubbleEl.textContent !== "/play"
      ) {
        showRedLightPlayPrompt();
      } else {
        entry.hideAt = performance.now() + 60000;
        entry.bubbleEl.textContent = "/play";
        entry.bubbleEl.classList.add("rl-countdown");
        entry.bubbleEl.classList.remove("rl-countdown-em");
        entry.bubbleEl.classList.remove("hidden");
      }
    }
    return;
  }

  checkRedLightWinners();
  if (!redLightGame.active) return;

  if (redLightGame.phase === "counting") {
    redLightGame.phaseT += dt;
    if (redLightGame.phaseT >= RED_LIGHT_COUNT_BEAT) {
      redLightGame.phaseT = 0;
      redLightGame.countNum -= 1;
      if (redLightGame.countNum >= 1) {
        redLightDogBubble(
          String(redLightGame.countNum),
          RED_LIGHT_COUNT_BEAT * 1000 + 200,
        );
      } else {
        beginRedLightWatchPhase();
      }
    }
    return;
  }

  if (redLightGame.phase === "watching") {
    catchRedLightMovers();
    redLightGame.phaseT += dt;
    if (redLightGame.phaseT >= RED_LIGHT_WATCH_SEC) {
      if (!redLightGame.active) return;
      beginRedLightCountPhase();
      statusEl.textContent = "Red light — köpek sayıyor (yeşil ışık)";
    }
  }
}

function nightClubRoomObj() {
  return pickables.find((o) =>
    /night_club_inside/i.test(o.userData?.path || ""),
  );
}

/** World-space walk poly for night_club_inside (null if missing). */
function nightClubWalkPts() {
  const room = nightClubRoomObj();
  if (!room) return null;
  const box = colFootprint(room);
  return box?.pts?.length >= 3 ? box.pts : null;
}

/**
 * Pack crowd inside night club walk poly:
 * — few → tight center band
 * — more → expand evenly toward both alt + üst (and sides)
 * — at 50 → fill full depth, centered (no empty strip at alt)
 */
function nightClubCrowdSlots(count) {
  const n = Math.max(0, Math.min(50, Number(count) || 0));
  const pts = nightClubWalkPts();
  if (!pts || n <= 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const width = maxX - minX;
  const sidePad = Math.max(48, width * 0.22);
  const edgePad = 4;
  const gapX = 34;
  const gapZ = 22;

  const ustZAtX = (x) => {
    for (let z = minZ; z <= maxZ; z += 1) {
      if (pointInPoly(x, z, pts)) return z;
    }
    return null;
  };
  const altZAtX = (x) => {
    for (let z = maxZ; z >= minZ; z -= 1) {
      if (pointInPoly(x, z, pts)) return z;
    }
    return null;
  };

  const allColumns = [];
  for (let x = minX + sidePad; x <= maxX - sidePad; x += gapX) {
    const ustZ = ustZAtX(x);
    const altZ = altZAtX(x);
    if (ustZ == null || altZ == null) continue;
    if (altZ - ustZ < gapZ * 2) continue;
    allColumns.push({ x, ustZ, altZ });
  }
  if (!allColumns.length) return [];

  const t = Math.min(1, n / 50);
  const maxCols = allColumns.length;
  const useCols = Math.max(
    1,
    Math.min(maxCols, Math.ceil(2 + t * (maxCols - 2))),
  );
  const midCol = (maxCols - 1) / 2;
  const columns = allColumns
    .map((c, i) => ({ ...c, i }))
    .sort((a, b) => Math.abs(a.i - midCol) - Math.abs(b.i - midCol))
    .slice(0, useCols)
    .sort((a, b) => a.x - b.x);

  // Full floor depth: reach true alt + üst edges (not the shy min-alt)
  const bandAlt = Math.max(...columns.map((c) => c.altZ)) - edgePad;
  const bandUst = Math.min(...columns.map((c) => c.ustZ)) + edgePad;
  const fullSpan = Math.max(gapZ, bandAlt - bandUst);
  const geoMid = (bandAlt + bandUst) / 2;
  // Home sits lower (toward alt) so small crowds aren't too yüksek
  const homeMid = geoMid + (bandAlt - geoMid) * 0.45;
  const usedSpan = fullSpan * t;
  // Expand more toward alt than üst (≈70/30), then clamp to floor
  let zHi = homeMid + usedSpan * 0.7;
  let zLo = homeMid - usedSpan * 0.3;
  if (zHi > bandAlt) {
    zLo -= zHi - bandAlt;
    zHi = bandAlt;
  }
  if (zLo < bandUst) {
    zHi += bandUst - zLo;
    zLo = bandUst;
  }
  zHi = Math.min(bandAlt, zHi);
  zLo = Math.max(bandUst, zLo);
  const span = Math.max(0, zHi - zLo);
  const cols = columns.length;
  const needRows = Math.max(1, Math.ceil(n / Math.max(1, cols)));
  const rowsBySpan = Math.max(1, Math.round(span / gapZ) + 1);
  const rows = Math.max(needRows, rowsBySpan);
  const zStep = rows <= 1 ? 0 : span / (rows - 1);
  const ringMid = (zHi + zLo) / 2;

  const slots = [];
  const tryPlace = (x, z) => {
    if (slots.length >= n) return;
    if (z < zLo - 1 || z > zHi + 1) return;
    if (!pointInPoly(x, z, pts)) return;
    if (slots.some((s) => Math.hypot(s.x - x, s.z - z) < 14)) return;
    slots.push({ x, z });
  };

  for (let row = 0; row < rows && slots.length < n; row++) {
    const xOff = (row % 2) * (gapX * 0.4);
    const z = zHi - row * zStep;
    const order = columns
      .map((c, i) => ({ c, i }))
      .sort(
        (a, b) =>
          Math.abs(a.i - (cols - 1) / 2) - Math.abs(b.i - (cols - 1) / 2),
      );
    for (const { c: col } of order) {
      tryPlace(col.x + xOff, z);
    }
  }

  // Top up: prefer alt side first, then üst
  for (let ring = 0; slots.length < n && ring < rows + 4; ring++) {
    for (const sign of [1, -1]) {
      const z = ringMid + sign * ring * (gapZ * 0.5);
      const xOff = (ring % 2) * (gapX * 0.4);
      for (const col of columns) {
        tryPlace(col.x + xOff, z);
      }
    }
  }
  return slots.slice(0, n);
}

/**
 * Sol-alt giriş: collision içinde, bbox sol-alt köşesine (minX, maxZ)
 * en yakın nokta — biraz içeride kalsın.
 */
function nightClubEntranceGate() {
  const pts = nightClubWalkPts();
  if (!pts?.length) return { x: -160, z: 250 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const cornerX = minX;
  const cornerZ = maxZ;
  let best = null;
  let bestD = Infinity;
  // Dense scan near sol-alt; prefer points deep in the corner
  for (let x = minX; x <= minX + 120; x += 3) {
    for (let z = maxZ; z >= maxZ - 100; z -= 3) {
      if (!pointInPoly(x, z, pts)) continue;
      // Must stay clearly inside (not on the wire)
      if (distToPolyEdge(x, z, pts) < 6) continue;
      const d = Math.hypot(x - cornerX, z - cornerZ);
      if (d < bestD) {
        bestD = d;
        best = { x, z };
      }
    }
  }
  if (best) return best;
  // Last resort: any in-poly near corner
  for (let x = minX; x <= minX + 140; x += 4) {
    for (let z = maxZ; z >= maxZ - 120; z -= 4) {
      if (!pointInPoly(x, z, pts)) continue;
      return { x, z };
    }
  }
  return { x: (minX + maxX) / 2, z: maxZ - 20 };
}

/** Boy/girl stand catalog entries for crowd spawn (skip sit-only). */
function crowdCharacterCatalog() {
  const byFolder = new Map();
  for (const it of catalogItemById.values()) {
    if (it.kind !== "character") continue;
    const p = it.path || "";
    if (!/\/characters\/(boy_|girl_)/i.test(p)) continue;
    if (!/\/states\//i.test(p)) continue;
    if (/sit/i.test(p) && !/stand/i.test(p)) continue;
    if (!/stand/i.test(p)) continue;
    const folder = (p.match(/\/characters\/([^/]+)/i) || [])[1];
    if (!folder) continue;
    if (!byFolder.has(folder)) byFolder.set(folder, it);
  }
  return [...byFolder.values()];
}

function clearCrowdExtras() {
  const doomed = pickables.filter(
    (o) => o.userData?.crowdExtra && !o.userData?.liveUserId,
  );
  for (const obj of doomed) {
    clearNpcScriptMoves(obj);
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
  return doomed.length;
}

async function spawnCrowdExtras(count) {
  const catalog = crowdCharacterCatalog();
  if (!catalog.length) {
    statusEl.textContent = "Kalabalık için boy/girl karakter yok";
    return 0;
  }
  const club = isNightClubScene();
  const garageScene = isGarageScene();
  const n = Math.max(0, Math.min(50, Number(count) || 0));
  const dirs = ["south", "south-east", "south-west", "east", "west"];
  let placed = 0;

  if (garageScene) {
    const slots = garageColCrowdSlots(n);
    if (!slots.length) {
      statusEl.textContent = "Garage col yok — kalabalık eklenemedi";
      return 0;
    }
    for (let i = 0; i < slots.length; i++) {
      const item = catalog[i % catalog.length];
      const slot = slots[i];
      const dir = dirs[i % dirs.length];
      const mesh = meshFromFeet(slot.x, slot.z);
      try {
        const obj = await spawnItem(item, mesh.x, mesh.z, {
          dir,
          exactPos: true,
          recordUndo: false,
          select: false,
          playEntrance: false,
        });
        obj.userData.crowdExtra = true;
        obj.userData.partyMember = true;
        obj.userData.garageColSlot = slot.colSlot;
        obj.userData.spawnX = mesh.x;
        obj.userData.spawnZ = mesh.z;
        obj.userData.formationSlot = null;
        obj.userData.formationMove = false;
        pullFeetIntoGarageCol(obj);
        placed += 1;
      } catch (err) {
        console.warn("garage crowd spawn", err);
      }
    }
    return placed;
  }

  if (club) {
    const slots = nightClubCrowdSlots(n);
    if (!slots.length) {
      statusEl.textContent = "Night club walk zone yok — kalabalık eklenemedi";
      return 0;
    }
    const gate = nightClubEntranceGate();
    for (let i = 0; i < slots.length; i++) {
      const item = catalog[i % catalog.length];
      const slot = slots[i];
      const dir = dirs[i % dirs.length];
      // Queue along alt edge (sağa), not upward — avoid stacking into the floor
      const lane = i % 8;
      const wave = Math.floor(i / 8);
      const sx = gate.x + 6 + lane * 12 + wave * 3 + (Math.random() - 0.5) * 4;
      const sz = gate.z - 4 - (Math.random() - 0.5) * 5;
      try {
        const obj = await spawnItem(item, sx, sz, {
          dir,
          exactPos: true,
          recordUndo: false,
          select: false,
          playEntrance: false,
        });
        obj.userData.crowdExtra = true;
        obj.userData.partyMember = true; // travels with street → night club / other scenes
        obj.userData.formationMove = true; // before first frame soft-sep / blockers
        // Enter from sol alt, run to floor slot, then dance
        scriptActorTo(obj, slot.x, slot.z, {
          run: true,
          faceDir: dir,
          idleOnArrive: false,
          wait: i * 0.14,
          onDone: () => {
            attachDance(obj, obj.userData.path, dir, {
              allowSouthFallback: true,
            })
              .then((ok) => {
                if (ok) return;
                return attachIdle(obj, obj.userData.path, dir, {
                  allowSouthFallback: true,
                });
              })
              .catch(() => {});
          },
        });
        placed += 1;
      } catch (err) {
        console.warn("crowd spawn", err);
      }
    }
    return placed;
  }

  if (isCampScene()) {
    const cols = 5;
    const gapX = 36;
    const gapZ = 28;
    for (let i = 0; i < n; i++) {
      const item = catalog[i % catalog.length];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = (col - (cols - 1) / 2) * gapX;
      const z = 90 + row * gapZ;
      const dir = dirs[i % dirs.length];
      try {
        const obj = await spawnItem(item, x, z, {
          dir,
          exactPos: true,
          recordUndo: false,
          select: false,
          playEntrance: false,
        });
        obj.userData.crowdExtra = true;
        obj.userData.partyMember = true;
        obj.userData.spawnX = x;
        obj.userData.spawnZ = z;
        obj.userData.formationSlot = null;
        obj.userData.formationMove = false;
        placed += 1;
      } catch (err) {
        console.warn("camp crowd spawn", err);
      }
    }
    return placed;
  }

  const home = streetGatherTarget || { x: 0, z: 180 };
  const cols = 10;
  const gapX = 42;
  const gapZ = 46;
  const post = findScenePostOffice();
  const garage = post ? postOfficeGarageExit(post) : null;
  for (let i = 0; i < n; i++) {
    const item = catalog[i % catalog.length];
    const col = i % cols;
    const row = Math.floor(i / cols);
    // Final gather slot (where they walk to)
    const x = home.x + (col - (cols - 1) / 2) * gapX + (row % 2) * 12;
    const z = home.z - 40 - row * gapZ;
    const dir = dirs[i % dirs.length];
    // Spawn AT garage so idle-load never flashes them across the plaza
    const lane = i % 8;
    const wave = Math.floor(i / 8);
    const sx = garage ? garage.x + (lane - 3.5) * 10 : x;
    const sz = garage ? garage.z + wave * 8 : z;
    try {
      const obj = await spawnItem(item, sx, sz, {
        dir,
        exactPos: true,
        recordUndo: false,
        select: false,
        playEntrance: false,
      });
      obj.userData.crowdExtra = true;
      obj.userData.partyMember = true;
      obj.userData.spawnX = x;
      obj.userData.spawnZ = z;
      if (garage) {
        // Hide during idle decode — beginPostOfficeEntrance reveals at garage
        obj.visible = false;
        obj.position.set(sx, 0, sz);
        syncDepth(obj);
        beginPostOfficeEntrance(obj, { x, z }, { stagger: 0.12 + i * 0.1 });
      }
      placed += 1;
    } catch (err) {
      console.warn("crowd spawn", err);
    }
  }
  if (post && placed > 0) {
    statusEl.textContent = `Kalabalık: ${placed} · postane garajından…`;
  }
  return placed;
}

async function setTruthDareCrowdCount(count) {
  const n = Number(count) || 0;
  if (!TRUTH_DARE_CROWD_COUNTS.includes(n)) return;
  if (!isCrowdScene()) return;
  statusEl.textContent = `${n} karakter hazırlanıyor…`;
  // Stop current formation mid-run
  clearNpcScriptMoves();
  if (player?.scriptMove) player.scriptMove = null;
  clearTruthDareFormationLocks();
  truthDareActive = false;
  truthDareSnapshot = new Map();
  // Replace NPC cast/crowd only — keep live /katil players (+ Main)
  for (const obj of [...listPartyCharacters()]) {
    if (player?.mesh && obj === player.mesh) continue;
    if (obj.userData?.liveUserId) continue;
    clearNpcScriptMoves(obj);
    detachPlacedObject(obj);
    disposePlacedObject(obj);
  }
  clearCrowdExtras();
  const placed = await spawnCrowdExtras(n);
  truthDareCrowdCount = n;
  if (partySnapshotEnabled) snapshotPartyFromWorld();
  syncTruthDareCrowdUi();
  if (activeSceneId === "dogrulukmu_cesaretmi") {
    await startTruthDareFormation();
    statusEl.textContent = `Kalabalık: ${placed} karakter · dizilim`;
  } else if (isNightClubScene()) {
    statusEl.textContent = `Kalabalık: ${placed} · night club`;
  } else if (isGarageScene()) {
    const zones = garageEnabledColPolys().length || 3;
    const parts = splitEvenCounts(placed, zones).join("/");
    statusEl.textContent = `Kalabalık: ${placed} · garage ${parts}`;
  } else if (isCampScene()) {
    statusEl.textContent = `Kalabalık: ${placed} · camp`;
  } else {
    statusEl.textContent = `Kalabalık: ${placed} — sahneler arası geliyor`;
  }
  persistScene();
}

/** v1: random 4 — swap later for fair pick. */
function pickTruthDareFour(pool) {
  const list = pool.slice();
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.slice(0, Math.min(4, list.length));
}

function truthDareBenchObjects() {
  const overlay = pickables.filter(
    (o) =>
      o.userData?.sceneOverlay === "dogrulukmu_cesaretmi" &&
      /outdoorPark\/bench|outdoorpark\/bench/i.test(o.userData?.path || ""),
  );
  if (overlay.length >= 2) {
    return overlay.sort((a, b) => a.position.x - b.position.x);
  }
  // Fallback: any two center benches near the truth-dare spots
  return pickables
    .filter((o) => /outdoorPark\/bench|outdoorpark\/bench/i.test(o.userData?.path || ""))
    .filter((o) => Math.abs(o.position.z + 104) < 40)
    .sort((a, b) => a.position.x - b.position.x)
    .slice(0, 2);
}

function truthDareSeatSlots(benches) {
  const seats = [];
  // Side-by-side on each bench, slightly in front of the sprite feet
  const seatOff = 18;
  const sitInFront = 6;
  for (const b of benches.slice(0, 2)) {
    const dir = b.userData?.dir || "south";
    const face = FACE_VEC[dir] || FACE_VEC.south;
    // Perpendicular along bench (east-west if facing south)
    const sx = -face[1];
    const sz = face[0];
    seats.push({
      x: b.position.x + sx * seatOff,
      z: b.position.z + sz * seatOff + face[1] * sitInFront,
      dir,
      sit: true,
    });
    seats.push({
      x: b.position.x - sx * seatOff,
      z: b.position.z - sz * seatOff + face[1] * sitInFront,
      dir,
      sit: true,
    });
  }
  return seats;
}

/** Rows of 10 under/in front of the banks — front row first, then back rows. */
function truthDareRowSlots(cx, cz, count) {
  if (count <= 0) return [];
  const slots = [];
  const rowCount = Math.ceil(count / TRUTH_DARE_ROW_SIZE);
  for (let row = 0; row < rowCount; row++) {
    const start = row * TRUTH_DARE_ROW_SIZE;
    const n = Math.min(TRUTH_DARE_ROW_SIZE, count - start);
    const rowZ = cz + TRUTH_DARE_FRONT_Z + row * TRUTH_DARE_ROW_GAP_Z;
    const width = (n - 1) * TRUTH_DARE_COL_GAP_X;
    const x0 = cx - width / 2;
    for (let i = 0; i < n; i++) {
      slots.push({
        x: x0 + i * TRUTH_DARE_COL_GAP_X,
        z: rowZ,
        dir: "north",
        sit: false,
        run: true,
      });
    }
  }
  return slots;
}

function snapshotTruthDareActors(actors) {
  truthDareSnapshot = new Map();
  for (const obj of actors) {
    const isPlayer = !!(player?.mesh && obj === player.mesh);
    truthDareSnapshot.set(obj, {
      x: obj.position.x,
      z: obj.position.z,
      dir: isPlayer ? player.facing || "south" : obj.userData?.dir || "south",
      sitting: isPlayer
        ? !!player.sitting
        : !!(
            obj.userData?.sitting || /\/states\/sit/i.test(obj.userData?.path || "")
          ),
      isPlayer,
    });
  }
}

function scriptActorTo(
  obj,
  tx,
  tz,
  {
    run = false,
    onDone = null,
    faceDir = null,
    snap = true,
    idleOnArrive = true,
    wait = 0,
    moveGen = null,
  } = {},
) {
  const isPlayer = !!(player?.mesh && obj === player.mesh);
  const dx = tx - obj.position.x;
  const dz = tz - obj.position.z;
  const dist = Math.hypot(dx, dz);
  const walkDir = dirFromVector(dx, dz) || faceDir || "south";
  const gen = moveGen;

  obj.userData.formationMove = true;
  obj.userData.formationSlot = null;

  const snapToTarget = () => {
    if (!snap) return;
    if (isPlayer) {
      player.mesh.position.set(tx, 0, tz);
      player.syncRing?.(tx, tz);
      if (player.syncDepth) player.syncDepth(player.mesh);
    } else {
      obj.position.set(tx, 0, tz);
      syncDepth(obj);
    }
  };

  const finishFace = () => {
    if (gen != null && gen !== redLightGame.entranceGen) return;
    snapToTarget();
    obj.userData.formationMove = false;
    // Kill late attachRun/Walk so arrival idle/sit isn't overwritten (stuck run)
    if (!isPlayer) stopCharacterGait(obj);
    // Truth-dare seats pin; red_light: pin on lineup while countdown pending
    if (
      isRedLightScene() &&
      redLightGame.pendingStart &&
      !obj.userData?.redLightDq
    ) {
      obj.userData.formationSlot = { x: tx, z: tz };
    } else if (
      isRedLightScene() &&
      !obj.userData?.redLightDq &&
      !obj.userData?.redLightFinished &&
      !obj.userData?.redLightFinishing
    ) {
      obj.userData.formationSlot = null;
    } else {
      obj.userData.formationSlot = { x: tx, z: tz };
    }
    if (faceDir) {
      if (isPlayer) {
        player.facing = faceDir;
        player.applyFrame?.();
      } else {
        obj.userData.dir = faceDir;
        applyFacing(obj, faceDir);
      }
    }
    if (!isPlayer && idleOnArrive) {
      attachIdle(obj, obj.userData.path, faceDir || walkDir, {
        allowSouthFallback: true,
      }).catch(() => {});
    }
    onDone?.();
  };

  if (dist <= 12) {
    finishFace();
    return;
  }

  const rl = isRedLightScene();
  // red_light: run only on cast entrance (full); walk at quarter speed
  const wantRun = !!run;
  const moveSpd = wantRun
    ? TRUTH_DARE_RUN_SPEED
    : TRUTH_DARE_WALK_SPEED * (rl ? 0.25 : 1);

  if (isPlayer) {
    if (occupiedVehicle) exitVehicle();
    if (player.skating && occupiedSkateboard) exitSkateboard();
    player.stopActions?.();
    const startMain = () => {
      if (gen != null && gen !== redLightGame.entranceGen) return;
      player.startScriptMove(dx, dz, dist, moveSpd, {
        anim: wantRun ? "run" : "walk",
        forceRun: wantRun && rl,
        onDone: finishFace,
      });
    };
    if (wait > 0) setTimeout(startMain, wait * 1000);
    else startMain();
    return;
  }

  if (obj.userData?.driving) exitVehicle(obj);
  if (obj.userData?.skating) exitSkateboard(obj);

  clearNpcScriptMoves(obj);
  obj.userData.dir = walkDir;
  applyFacing(obj, walkDir);
  const gaitAttach = wantRun
    ? attachRun(obj, obj.userData.path, walkDir, { allowSouthFallback: true })
    : attachWalk(obj, obj.userData.path, walkDir, { allowSouthFallback: true });
  gaitAttach.catch(() => {});
  enqueueNpcWalk(obj, dx, dz, dist, moveSpd, wait, {
    gait: wantRun ? "run" : "walk",
    onDone: finishFace,
  });
}

const CAMP_PLAY_MAX = 20;
let campPlayToken = 0;

function releaseCampFireSeat(obj) {
  if (!obj?.userData?.campFireSeat) return;
  obj.userData.campFireSeat = false;
  obj.userData.formationSlot = null;
}

function findCampFire() {
  return (
    pickables.find((o) => /camp_fire/i.test(o.userData?.path || "")) || null
  );
}

/** Admin, then /katil, then anyone already in the scene. Cap 20. */
function campJoinedActors() {
  const out = [];
  const seen = new Set();
  const add = (obj) => {
    if (!obj || seen.has(obj) || out.length >= CAMP_PLAY_MAX) return;
    if (obj.visible === false) return;
    if (obj.userData?.companion) return;
    if (isAnimalPath(obj.userData?.path)) return;
    if (obj !== player?.mesh && obj.userData?.kind !== "character") return;
    seen.add(obj);
    out.push(obj);
  };
  if (player?.mesh) add(player.mesh);
  for (const obj of pickables) {
    if (obj.userData?.liveUserId) add(obj);
  }
  for (const obj of pickables) {
    if (obj.userData?.partyMember || obj.userData?.crowdExtra) add(obj);
  }
  return out;
}

function campFireCircleSlots(count, fire) {
  const n = Math.max(1, Math.min(CAMP_PLAY_MAX, count));
  const cx = fire.position.x;
  const cz = fire.position.z;
  const minRadius = 96;
  const minGap = 46;
  const radius = Math.min(188, Math.max(minRadius, (n * minGap) / (2 * Math.PI)));
  const slots = [];
  for (let i = 0; i < n; i++) {
    const a = Math.PI / 2 + (i / n) * Math.PI * 2;
    const x = cx + Math.cos(a) * radius;
    const z = cz + Math.sin(a) * radius;
    slots.push({
      x,
      z,
      dir: dirFromVector(cx - x, cz - z) || "north",
    });
  }
  return slots;
}

async function startCampPlay() {
  if (!isCampScene()) return;
  const fire = findCampFire();
  if (!fire) {
    statusEl.textContent = "Kamp ateşi sahnede yok";
    return;
  }
  const joined = campJoinedActors();
  if (!joined.length) {
    statusEl.textContent = "Kamp · oturacak kimse yok";
    return;
  }
  const token = ++campPlayToken;
  const slots = campFireCircleSlots(joined.length, fire);
  for (const obj of pickables) {
    if (obj.userData?.campFireSeat && !joined.includes(obj)) releaseCampFireSeat(obj);
  }
  if (player?.mesh?.userData?.campFireSeat && !joined.includes(player.mesh)) {
    releaseCampFireSeat(player.mesh);
  }
  for (const obj of joined) {
    const sitting =
      (player?.mesh === obj && player.sitting) ||
      obj.userData?.sitting ||
      /\/states\/sit/i.test(obj.userData?.path || "");
    if (!sitting) continue;
    if (player?.mesh === obj) {
      player.sitting = false;
      player.anim = "idle";
      player.frame = 0;
      player.accum = 0;
      player.applyFrame?.();
    } else {
      await setCharacterSitPose(obj, false);
    }
    if (token !== campPlayToken) return;
  }
  statusEl.textContent = `Kamp · ${joined.length} kişi ateşe oturuyor…`;
  let arrived = 0;
  joined.forEach((obj, i) => {
    const slot = slots[i];
    if (!obj.userData) obj.userData = {};
    obj.userData.campFireSeat = true;
    scriptActorTo(obj, slot.x, slot.z, {
      run: false,
      faceDir: slot.dir,
      snap: true,
      idleOnArrive: false,
      wait: i * 0.06,
      onDone: () => {
        if (token !== campPlayToken) return;
        seatActorAfterArrive(obj, slot)
          .catch(() => {})
          .then(() => {
            if (token !== campPlayToken) return;
            obj.userData.campFireSeat = true;
            arrived += 1;
            if (arrived === joined.length) {
              statusEl.textContent = `Kamp · ${joined.length} kişi ateşin etrafında`;
            }
          });
      },
    });
  });
}

async function seatActorAfterArrive(obj, slot) {
  const isPlayer = !!(player?.mesh && obj === player.mesh);
  if (obj.userData) {
    obj.userData.formationMove = false;
    obj.userData.formationSlot = { x: slot.x, z: slot.z };
  }
  if (isPlayer) {
    player.facing = slot.dir || "south";
    player.mesh.position.set(slot.x, 0, slot.z);
    player.syncRing?.(slot.x, slot.z);
    player.startSit?.();
    return;
  }
  obj.position.set(slot.x, 0, slot.z);
  obj.userData.dir = slot.dir || "south";
  applyFacing(obj, obj.userData.dir);
  syncDepth(obj);
  await setCharacterSitPose(obj, true);
}

async function startTruthDareFormation() {
  const pool = truthDareActorPool();
  if (!pool.length) {
    statusEl.textContent = "doğrulukmu_cesaretmi — oyuncu yok";
    return false;
  }
  const benches = truthDareBenchObjects();
  if (benches.length < 2) {
    statusEl.textContent = "doğrulukmu_cesaretmi — 2 bank gerekli";
    return false;
  }

  // End any prior round without restoring (fresh start)
  truthDareActive = false;
  truthDareSnapshot = new Map();
  snapshotTruthDareActors(pool);

  const four = pickTruthDareFour(pool);
  const seatedSet = new Set(four);
  const rest = pool.filter((o) => !seatedSet.has(o));
  const seats = truthDareSeatSlots(benches);
  const cx = (benches[0].position.x + benches[1].position.x) / 2;
  const cz = (benches[0].position.z + benches[1].position.z) / 2;
  const rows = truthDareRowSlots(cx, cz, rest.length);

  if (pool.length < 4) {
    statusEl.textContent = `doğrulukmu — ${pool.length} oyuncu (4 ideal), diziliyor…`;
  } else {
    statusEl.textContent =
      "doğrulukmu_cesaretmi — 4 oturur, diğerleri bank altında 8’er sıra";
  }

  truthDareActive = true;

  four.forEach((obj, i) => {
    const slot = seats[i];
    if (!slot) return;
    // Run to the bank, then sit (no idle flash before sit pose)
    scriptActorTo(obj, slot.x, slot.z, {
      run: true,
      faceDir: slot.dir,
      snap: true,
      idleOnArrive: false,
      wait: i * 0.12,
      onDone: () => {
        seatActorAfterArrive(obj, slot).catch((err) => {
          console.warn("truth-dare sit", err);
        });
      },
    });
  });

  rest.forEach((obj, i) => {
    const slot = rows[i];
    if (!slot) return;
    scriptActorTo(obj, slot.x, slot.z, {
      run: true,
      faceDir: slot.dir,
      onDone: () => {
        const isPlayer = !!(player?.mesh && obj === player.mesh);
        if (isPlayer) {
          player.facing = slot.dir;
          player.applyFrame?.();
        } else {
          attachIdle(obj, obj.userData.path, slot.dir, {
            allowSouthFallback: true,
          }).catch(() => {});
        }
      },
    });
  });

  return true;
}

function clearTruthDareFormationLocks() {
  const actors = truthDareActorPool();
  for (const o of actors) {
    if (!o?.userData) continue;
    o.userData.formationMove = false;
    o.userData.formationSlot = null;
  }
}

async function endTruthDareFormation() {
  if (!truthDareActive && truthDareSnapshot.size === 0) return;
  const entries = [...truthDareSnapshot.entries()];
  truthDareActive = false;
  clearTruthDareFormationLocks();

  for (const [obj, snap] of entries) {
    if (!obj?.parent && !(player?.mesh && obj === player.mesh)) continue;
    const isPlayer = !!(player?.mesh && obj === player.mesh);

    // Stand first if sitting
    if (isPlayer) {
      if (player.sitting) player.stopActions?.();
    } else if (
      obj.userData?.sitting ||
      /\/states\/sit/i.test(obj.userData?.path || "")
    ) {
      await setCharacterSitPose(obj, false);
    }

    scriptActorTo(obj, snap.x, snap.z, {
      run: true,
      faceDir: snap.dir,
      onDone: () => {
        // Home again — release formation pin
        if (obj.userData) {
          obj.userData.formationMove = false;
          obj.userData.formationSlot = null;
        }
        if (isPlayer) {
          player.facing = snap.dir || "south";
          if (snap.sitting) player.startSit?.();
          else player.applyFrame?.();
        } else {
          obj.userData.dir = snap.dir || "south";
          applyFacing(obj, obj.userData.dir);
          if (snap.sitting) {
            setCharacterSitPose(obj, true).catch(() => {});
          } else {
            attachIdle(obj, obj.userData.path, obj.userData.dir, {
              allowSouthFallback: true,
            }).catch(() => {});
          }
        }
      },
    });
  }

  truthDareSnapshot = new Map();
  statusEl.textContent = "doğrulukmu bitti — eski konumlara dönülüyor";
}

/** Street ↔ dogrulukmu: only add/remove banks — keep Main, cast, balls in place. */
async function softSwitchStreetVariant(sceneId) {
  const meta = sceneCatalog.find((s) => s.id === sceneId);

  if (sceneId === "street" && (truthDareActive || truthDareSnapshot.size)) {
    await endTruthDareFormation();
  }

  clearSceneOverlayObjects("dogrulukmu_cesaretmi");

  if (sceneId === "dogrulukmu_cesaretmi") {
    const file = meta?.file || `${sceneId}.json`;
    const raw = await fetchSceneFile(file);
    const extras = Array.isArray(raw.objects) ? raw.objects : [];
    for (const entry of extras) {
      const item = findCatalogItem(entry);
      if (!item) {
        console.warn("overlay: katalogda yok", entry.path);
        continue;
      }
      const obj = await spawnItem(item, Number(entry.x) || 0, Number(entry.z) || 0, {
        scale: entry.scale != null ? Number(entry.scale) : undefined,
        dir: entry.dir,
        exactPos: true,
        recordUndo: false,
        select: false,
        playEntrance: false,
      });
      obj.userData.sceneOverlay = "dogrulukmu_cesaretmi";
    }
    activeSceneId = sceneId;
    sceneRevision = Math.max((sceneRevision || 0) + 1, Number(meta?.revision) || 0);
    highlightSceneSlot(sceneId);
    syncStreetWalkUi();
    syncTrafficForScene();
    syncTruthDareCrowdUi();
    syncStreetBgm();
    syncHelpTicker(sceneId);
    await startTruthDareFormation();
    persistScene();
    return;
  }

  activeSceneId = sceneId;
  sceneRevision = Math.max((sceneRevision || 0) + 1, Number(meta?.revision) || 0);
  highlightSceneSlot(sceneId);
  syncStreetWalkUi();
  syncTrafficForScene();
  syncTruthDareCrowdUi();
  syncStreetBgm();
  syncHelpTicker(sceneId);
  persistScene();
  statusEl.textContent = "street — overlay kalktı (konumlar geri)";
}

async function loadNamedScene(sceneId) {
  const meta = sceneCatalog.find((s) => s.id === sceneId);
  // Same street world: don't rebuild / re-run garage intro / reset balls
  if (
    isStreetLikeScene(activeSceneId) &&
    (sceneId === "street" || sceneId === "dogrulukmu_cesaretmi")
  ) {
    if (activeSceneId === sceneId) {
      highlightSceneSlot(sceneId);
      syncHelpTicker(sceneId);
      statusEl.textContent = `${meta?.label || sceneId} zaten açık`;
      return;
    }
    statusEl.textContent = `${meta?.label || sceneId}…`;
    await softSwitchStreetVariant(sceneId);
    return;
  }

  const file = meta?.file || `${sceneId}.json`;
  statusEl.textContent = `${meta?.label || sceneId} yükleniyor…`;
  const raw = await fetchSceneFile(file);
  const data = await resolveSceneData(sceneId, raw);
  // Button click always wins over older localStorage revision
  data.sceneId = sceneId;
  data.label = meta?.label || data.label || sceneId;
  data.revision = Math.max(Number(data.revision) || 0, (sceneRevision || 0) + 1);
  activeSceneId = sceneId;
  await loadScene(data, { persist: true });
  highlightSceneSlot(sceneId);
  syncTruthDareCrowdUi();
  syncHelpTicker(sceneId);
  if (sceneId === "dogrulukmu_cesaretmi") {
    await startTruthDareFormation();
  }
}

function disposeSelectionOutline() {
  if (!selectionOutline) return;
  selectionOutline.parent?.remove(selectionOutline);
  selectionOutline.traverse((n) => {
    n.geometry?.dispose?.();
    if (Array.isArray(n.material)) n.material.forEach((m) => m.dispose?.());
    else n.material?.dispose?.();
  });
  selectionOutline = null;
}

/** Green border around the selected sprite / ground tile (local unit quad). */
function attachSelectionOutline(obj) {
  disposeSelectionOutline();
  if (!obj) return;

  const isGround = obj.userData?.layer === "ground";
  // Sprite center=(0.5,0) → bottom-anchored; ground PlaneGeometry → centered
  const corners = isGround
    ? [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ]
    : [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 1],
        [-0.5, 1],
      ];
  const z = isGround ? 0.02 : 0.01;
  const positions = [];
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = corners[i];
    const [x1, y1] = corners[(i + 1) % 4];
    positions.push(x0, y0, z, x1, y1, z);
  }

  // Corner ticks (~18% of each edge) so the box reads clearly on busy sprites
  const tick = 0.18;
  for (const [x, y] of corners) {
    const sx = x < 0 ? 1 : -1;
    const sy = y < (isGround ? 0 : 0.5) ? 1 : -1;
    positions.push(x, y, z, x + sx * tick, y, z);
    positions.push(x, y, z, x, y + sy * tick, z);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: SELECT_OUTLINE_COLOR,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.95,
  });
  selectionOutline = new THREE.LineSegments(geo, mat);
  selectionOutline.renderOrder = 100000;
  selectionOutline.frustumCulled = false;
  selectionOutline.userData.skipPick = true;
  obj.add(selectionOutline);
}

function disposeColGizmo() {
  if (!colGizmo) return;
  colGizmo.traverse((n) => {
    n.geometry?.dispose?.();
    if (Array.isArray(n.material)) n.material.forEach((m) => m.dispose?.());
    else n.material?.dispose?.();
  });
  colGizmo.parent?.remove(colGizmo);
  colGizmo = null;
}

function buildPolyGizmo(
  corners,
  enabled,
  { street = false, tennisTeam = null, color = null } = {},
) {
  disposeColGizmo();
  const n = corners.length;
  if (n < 3) return;
  const y = 0.14;
  const opacity = enabled ? 0.95 : 0.45;
  // Street handles bigger so they stay easy to grab in 9:16
  const handleR = street ? 16 : 10;
  const rimInner = street ? 13 : 8;
  const rimOuter = street ? 18 : 11;
  const midR = street ? 12 : 6;
  const hitR = street ? COL_HANDLE_HIT_R * 1.65 : COL_HANDLE_HIT_R;
  const maxPts = street ? STREET_WALK_MAX_PTS : COL_MAX_PTS;
  const lineColor =
    color != null
      ? color
      : tennisTeam === "a"
        ? 0x5ecf8a
        : tennisTeam === "b"
          ? 0x6aa8ff
          : COL_GIZMO_COLOR;

  colGizmo = new THREE.Group();
  colGizmo.userData.skipPick = true;
  colGizmo.userData.colGizmo = true;
  colGizmo.userData.streetWalk = !!street;
  colGizmo.userData.tennisTeam = tennisTeam || null;
  colGizmo.userData.handleHitR = hitR;
  colGizmo.userData.maxPts = maxPts;

  const positions = [];
  for (let i = 0; i < n; i++) {
    const [x0, z0] = corners[i];
    const [x1, z1] = corners[(i + 1) % n];
    positions.push(x0, y, z0, x1, y, z1);
  }
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const line = new THREE.LineSegments(
    lineGeo,
    new THREE.LineBasicMaterial({
      color: lineColor,
      depthTest: false,
      transparent: true,
      opacity,
    }),
  );
  line.renderOrder = 100001;
  line.frustumCulled = false;
  line.userData.skipPick = true;
  colGizmo.add(line);

  const handleMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    depthTest: false,
    transparent: true,
    opacity: enabled ? 1 : 0.55,
  });
  const handleGeo = new THREE.CircleGeometry(handleR, 20);
  for (let i = 0; i < n; i++) {
    const [cx, cz] = corners[i];
    const handle = new THREE.Mesh(handleGeo, handleMat.clone());
    handle.rotation.x = -Math.PI / 2;
    handle.position.set(cx, y + 0.02, cz);
    handle.renderOrder = 100002;
    handle.frustumCulled = false;
    handle.userData.skipPick = true;
    handle.userData.colCorner = i;
    const rim = new THREE.Mesh(
      new THREE.RingGeometry(rimInner, rimOuter, 20),
      new THREE.MeshBasicMaterial({
        color: lineColor,
        depthTest: false,
        transparent: true,
        opacity: enabled ? 1 : 0.5,
      }),
    );
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(cx, y + 0.03, cz);
    rim.renderOrder = 100003;
    rim.frustumCulled = false;
    rim.userData.skipPick = true;
    rim.userData.colCorner = i;
    colGizmo.add(handle, rim);
  }

  // Edge midpoints — click/drag to insert a new vertex (street: brighter + larger)
  if (n < maxPts) {
    const midMat = new THREE.MeshBasicMaterial({
      color: street ? 0xffe08a : COL_GIZMO_COLOR,
      depthTest: false,
      transparent: true,
      opacity: enabled ? (street ? 1 : 0.85) : 0.4,
    });
    const midGeo = new THREE.CircleGeometry(midR, 16);
    for (let i = 0; i < n; i++) {
      const [ax, az] = corners[i];
      const [bx, bz] = corners[(i + 1) % n];
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const mid = new THREE.Mesh(midGeo, midMat.clone());
      mid.rotation.x = -Math.PI / 2;
      mid.position.set(mx, y + 0.025, mz);
      mid.renderOrder = 100004;
      mid.frustumCulled = false;
      mid.userData.skipPick = true;
      mid.userData.colEdge = i;
      colGizmo.add(mid);
      if (street) {
        const midRim = new THREE.Mesh(
          new THREE.RingGeometry(midR + 1, midR + 4, 16),
          new THREE.MeshBasicMaterial({
            color: 0xffc857,
            depthTest: false,
            transparent: true,
            opacity: enabled ? 0.95 : 0.35,
          }),
        );
        midRim.rotation.x = -Math.PI / 2;
        midRim.position.set(mx, y + 0.03, mz);
        midRim.renderOrder = 100005;
        midRim.frustumCulled = false;
        midRim.userData.skipPick = true;
        midRim.userData.colEdge = i;
        colGizmo.add(midRim);
      }
    }
  }

  scene.add(colGizmo);
}

/** Night club room used for walk-col gizmo / edits. */
function nightClubColTarget() {
  if (selected && hasEditableCollision(selected.userData?.path)) return selected;
  return nightClubRoomObj();
}

const COL_SLOT_COLORS = [0x5ec8ff, 0xffb86b, 0xb48cff];

/** Outline + vertex handles for night_club / garage object col(s). */
function updateColGizmo(obj) {
  if (!obj || !hasEditableCollision(obj.userData?.path)) {
    if (isWalkZoneScene()) updateStreetWalkGizmo();
    else if (isNightClubScene()) updateNightClubColGizmo();
    else disposeColGizmo();
    return;
  }
  if (isNightClubScene() && !nightClubColVisible) {
    disposeColGizmo();
    return;
  }
  // Other scenes: classic single walk poly (unchanged)
  if (!isMultiColObject(obj.userData.path)) {
    const col = ensureColData(obj);
    buildPolyGizmo(getColWorldPts(obj), !!col.enabled, { street: false });
    if (colGizmo) {
      colGizmo.userData.nightClub = true;
      colGizmo.userData.nightClubObj = obj;
    }
    return;
  }
  const cols = ensureColsData(obj);
  // Garage interiors: default fx/fz land off-screen — pull into camera once
  if (!obj.userData.colsPlacedInView) {
    placeColsInView(obj);
  }
  const active = Number(obj.userData.colActiveIndex) || 0;
  disposeColGizmo();
  colGizmo = new THREE.Group();
  colGizmo.userData.skipPick = true;
  colGizmo.userData.colGizmo = true;
  colGizmo.userData.streetWalk = true; // big hit radii
  colGizmo.userData.handleHitR = COL_HANDLE_HIT_R * 1.65;
  colGizmo.userData.maxPts = COL_MAX_PTS;
  colGizmo.userData.nightClub = true;
  colGizmo.userData.nightClubObj = obj;
  for (let i = 0; i < COL_SLOT_COUNT; i++) {
    addColSlotGizmo(obj, i, cols[i], i === active);
  }
  scene.add(colGizmo);
}

/** One colored poly + corner/edge handles for a col slot. */
function addColSlotGizmo(obj, slotIndex, col, isActive) {
  if (!colGizmo || !col?.pts?.length) return;
  const corners = colPtsToWorld(obj, col);
  if (corners.length < 3) return;
  const color = COL_SLOT_COLORS[slotIndex] || COL_GIZMO_COLOR;
  const enabled = !!col.enabled;
  const y = isActive ? 0.14 : 0.12;
  const lineOpacity = isActive ? (enabled ? 0.95 : 0.45) : enabled ? 0.65 : 0.3;
  const positions = [];
  for (let k = 0; k < corners.length; k++) {
    const [x0, z0] = corners[k];
    const [x1, z1] = corners[(k + 1) % corners.length];
    positions.push(x0, y, z0, x1, y, z1);
  }
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const line = new THREE.LineSegments(
    lineGeo,
    new THREE.LineBasicMaterial({
      color,
      depthTest: false,
      transparent: true,
      opacity: lineOpacity,
    }),
  );
  line.renderOrder = 100001;
  line.frustumCulled = false;
  line.userData.skipPick = true;
  colGizmo.add(line);

  const handleR = isActive ? 16 : 12;
  const rimInner = isActive ? 13 : 9;
  const rimOuter = isActive ? 18 : 13;
  const midR = isActive ? 12 : 8;
  const handleOpacity = isActive ? 1 : 0.85;
  for (let i = 0; i < corners.length; i++) {
    const [cx, cz] = corners[i];
    const handle = new THREE.Mesh(
      new THREE.CircleGeometry(handleR, 20),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        depthTest: false,
        transparent: true,
        opacity: handleOpacity,
      }),
    );
    handle.rotation.x = -Math.PI / 2;
    handle.position.set(cx, y + 0.02, cz);
    handle.renderOrder = 100002;
    handle.frustumCulled = false;
    handle.userData.skipPick = true;
    handle.userData.colCorner = i;
    handle.userData.colSlot = slotIndex;
    const rim = new THREE.Mesh(
      new THREE.RingGeometry(rimInner, rimOuter, 20),
      new THREE.MeshBasicMaterial({
        color,
        depthTest: false,
        transparent: true,
        opacity: handleOpacity,
      }),
    );
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(cx, y + 0.03, cz);
    rim.renderOrder = 100003;
    rim.frustumCulled = false;
    rim.userData.skipPick = true;
    rim.userData.colCorner = i;
    rim.userData.colSlot = slotIndex;
    colGizmo.add(handle, rim);
  }
  if (corners.length < COL_MAX_PTS) {
    for (let i = 0; i < corners.length; i++) {
      const [ax, az] = corners[i];
      const [bx, bz] = corners[(i + 1) % corners.length];
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const mid = new THREE.Mesh(
        new THREE.CircleGeometry(midR, 16),
        new THREE.MeshBasicMaterial({
          color,
          depthTest: false,
          transparent: true,
          opacity: isActive ? 0.9 : 0.55,
        }),
      );
      mid.rotation.x = -Math.PI / 2;
      mid.position.set(mx, y + 0.025, mz);
      mid.renderOrder = 100004;
      mid.frustumCulled = false;
      mid.userData.skipPick = true;
      mid.userData.colEdge = i;
      mid.userData.colSlot = slotIndex;
      colGizmo.add(mid);
    }
  }
}

/** Show/hide night club walk poly (does not toggle col.enabled). */
function updateNightClubColGizmo() {
  if (!isNightClubScene() || !nightClubColVisible) {
    if (colGizmo?.userData?.nightClub) disposeColGizmo();
    return;
  }
  const room = nightClubColTarget();
  if (!room) {
    if (colGizmo?.userData?.nightClub) disposeColGizmo();
    return;
  }
  const col = ensureColData(room);
  buildPolyGizmo(getColWorldPts(room), !!col.enabled, { street: false });
  if (colGizmo) {
    colGizmo.userData.nightClub = true;
    colGizmo.userData.nightClubObj = room;
  }
}

function syncNightClubColUi() {
  const panel = document.getElementById("night-club-col");
  if (panel) panel.classList.toggle("hidden", !isNightClubScene());
  panel?.querySelectorAll("button[data-nccol]").forEach((btn) => {
    const show = btn.getAttribute("data-nccol") === "show";
    btn.classList.toggle("active", isNightClubScene() && show === nightClubColVisible);
  });
  if (isNightClubScene()) updateNightClubColGizmo();
  else if (colGizmo?.userData?.nightClub) disposeColGizmo();
}

function updateStreetWalkGizmo() {
  if (!isWalkZoneScene()) {
    if (colGizmo?.userData?.streetWalk && !colGizmo?.userData?.tennisTeam) {
      disposeColGizmo();
    }
    return;
  }
  // Tennis A/B gizmo owns the poly editor while open
  if (tennisZoneEditTeam) return;
  // Prefer night_club-style object gizmo if that object is selected
  if (selected && hasEditableCollision(selected.userData?.path)) return;
  const z = ensureStreetWalkZone();
  // Gizmo only while editing — collision stays on via walkZone.enabled
  if (!streetWalkEditOpen) {
    if (colGizmo?.userData?.streetWalk && !colGizmo?.userData?.tennisTeam) {
      disposeColGizmo();
    }
    return;
  }
  buildPolyGizmo(
    z.pts.map(([x, zz]) => [x, zz]),
    true,
    { street: true },
  );
}

function updateTennisTeamZoneGizmo() {
  if (!isTennisScene() || !tennisZoneEditTeam) {
    if (colGizmo?.userData?.tennisTeam) disposeColGizmo();
    return;
  }
  if (selected && hasEditableCollision(selected.userData?.path)) return;
  const z = ensureTennisTeamZone(tennisZoneEditTeam);
  buildPolyGizmo(z.pts.map(([x, zz]) => [x, zz]), true, {
    street: true,
    tennisTeam: tennisZoneEditTeam,
  });
}

function syncTennisTeamZoneUi() {
  const panel = document.getElementById("tennis-team-zones");
  if (panel) panel.classList.toggle("hidden", !isTennisScene());
  const aOn = document.getElementById("tennis-zone-a-on");
  const bOn = document.getElementById("tennis-zone-b-on");
  if (aOn) aOn.checked = tennisZoneEditTeam === "a";
  if (bOn) bOn.checked = tennisZoneEditTeam === "b";
  if (isTennisScene() && tennisZoneEditTeam) updateTennisTeamZoneGizmo();
  else if (colGizmo?.userData?.tennisTeam) disposeColGizmo();
}

function findFootballPitch() {
  return (
    pickables.find((o) => /footballpitch/i.test(o.userData?.path || "")) || null
  );
}

function selectFootballPitch() {
  const pitch = findFootballPitch();
  if (!pitch) {
    statusEl.textContent = "Futbol sahası sahnede yok";
    return null;
  }
  selectObject(pitch);
  statusEl.textContent = "Saha seçili · sürükle, X/Z yaz, boyut kaydır";
  return pitch;
}

function syncFootballPitchUi() {
  const panel = document.getElementById("football-pitch-edit");
  if (panel) panel.classList.toggle("hidden", !isFootballScene());
}

function syncStreetWalkUi() {
  const panel = document.getElementById("street-walk");
  if (panel) panel.classList.toggle("hidden", !isWalkZoneScene());
  const on = document.getElementById("street-walk-on");
  if (on) on.checked = !!streetWalkEditOpen;
  if (isWalkZoneScene() && !tennisZoneEditTeam) updateStreetWalkGizmo();
  else if (colGizmo?.userData?.streetWalk && !colGizmo?.userData?.tennisTeam) {
    disposeColGizmo();
  }
  syncTennisTeamZoneUi();
  syncTruthDareCrowdUi();
  syncRedLightCastUi();
  syncNightClubColUi();
  syncFootballPitchUi();
  setCampDarken(isCampScene() ? campDarken : 0, { persist: false });
}

function polyHandleHitR() {
  return colGizmo?.userData?.handleHitR || COL_HANDLE_HIT_R;
}

function hitPolyCorner(wx, wz, pts) {
  let best = -1;
  let bestD = polyHandleHitR();
  for (let i = 0; i < pts.length; i++) {
    const d = Math.hypot(wx - pts[i][0], wz - pts[i][1]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function hitPolyEdgeMid(wx, wz, pts) {
  const maxPts = colGizmo?.userData?.maxPts || COL_MAX_PTS;
  if (pts.length >= maxPts) return -1;
  let best = -1;
  let bestD = polyHandleHitR() * 0.9;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;
    const d = Math.hypot(wx - mx, wz - mz);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/**
 * Hit any point along an edge (not only the midpoint) — returns
 * { edge, x, z } so street edges are easy to split on the right/long sides.
 */
function hitPolyEdgeAnywhere(wx, wz, pts) {
  const maxPts = colGizmo?.userData?.maxPts || COL_MAX_PTS;
  if (pts.length >= maxPts) return null;
  const maxD = polyHandleHitR() * 1.15;
  let best = null;
  let bestD = maxD;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    const abx = bx - ax;
    const abz = bz - az;
    const ab2 = abx * abx + abz * abz || 1e-12;
    let t = ((wx - ax) * abx + (wz - az) * abz) / ab2;
    t = Math.max(0.08, Math.min(0.92, t)); // keep away from corners
    const qx = ax + abx * t;
    const qz = az + abz * t;
    const d = Math.hypot(wx - qx, wz - qz);
    if (d < bestD) {
      bestD = d;
      best = { edge: i, x: qx, z: qz };
    }
  }
  return best;
}

function hitColCorner(wx, wz, obj) {
  if (!obj || !hasEditableCollision(obj.userData?.path)) return -1;
  return hitPolyCorner(wx, wz, getColWorldPts(obj));
}

/** Closest corner across all 3 col slots → { slot, index } or null. */
function hitAnyColCorner(wx, wz, obj) {
  if (!obj || !hasEditableCollision(obj.userData?.path)) return null;
  if (!isMultiColObject(obj.userData.path)) {
    const i = hitColCorner(wx, wz, obj);
    return i >= 0 ? { slot: 0, index: i } : null;
  }
  const cols = ensureColsData(obj);
  let best = null;
  let bestD = polyHandleHitR();
  for (let s = 0; s < COL_SLOT_COUNT; s++) {
    const corners = colPtsToWorld(obj, cols[s]);
    for (let i = 0; i < corners.length; i++) {
      const d = Math.hypot(wx - corners[i][0], wz - corners[i][1]);
      if (d < bestD) {
        bestD = d;
        best = { slot: s, index: i };
      }
    }
  }
  return best;
}

/** Edge index whose midpoint is near (wx,wz), or -1. */
function hitColEdgeMid(wx, wz, obj) {
  if (!obj || !hasEditableCollision(obj.userData?.path)) return -1;
  return hitPolyEdgeMid(wx, wz, getColWorldPts(obj));
}

function hitAnyColEdgeMid(wx, wz, obj) {
  if (!obj || !hasEditableCollision(obj.userData?.path)) return null;
  if (!isMultiColObject(obj.userData.path)) {
    const i = hitColEdgeMid(wx, wz, obj);
    return i >= 0 ? { slot: 0, index: i } : null;
  }
  const cols = ensureColsData(obj);
  const maxPts = colGizmo?.userData?.maxPts || COL_MAX_PTS;
  let best = null;
  let bestD = polyHandleHitR() * 0.9;
  for (let s = 0; s < COL_SLOT_COUNT; s++) {
    const corners = colPtsToWorld(obj, cols[s]);
    if (corners.length >= maxPts) continue;
    for (let i = 0; i < corners.length; i++) {
      const [ax, az] = corners[i];
      const [bx, bz] = corners[(i + 1) % corners.length];
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const d = Math.hypot(wx - mx, wz - mz);
      if (d < bestD) {
        bestD = d;
        best = { slot: s, index: i };
      }
    }
  }
  return best;
}

function selectObject(obj) {
  if (!obj || selectedCampLightId) {
    selectedCampLightId = null;
    syncCampLightUi();
  }
  selected = obj;
  colCornerDrag = null;
  attachSelectionOutline(obj);
  if (!obj) {
    inspector.classList.add("hidden");
    if (isWalkZoneScene()) updateStreetWalkGizmo();
    else if (isNightClubScene()) updateNightClubColGizmo();
    else disposeColGizmo();
    return;
  }
  inspector.classList.remove("hidden");
  refreshInspector();
}

function pushUndo(entry) {
  undoStack.push(entry);
  while (undoStack.length > UNDO_MAX) {
    const old = undoStack.shift();
    try {
      old.discard?.();
    } catch {
      /* */
    }
  }
}

function disposePlacedObject(obj) {
  if (!obj) return;
  obj.material?.map?.dispose?.();
  obj.material?.dispose?.();
  obj.geometry?.dispose?.();
}

function detachPlacedObject(obj) {
  if (!obj) return;
  const wasParty = !!(obj.userData?.partyMember || obj.userData?.tennisCast);
  if (selected === obj) selectObject(null);
  if (companion === obj) {
    companion = null;
    disposePetColRing();
  }
  unlinkLiveUserMesh(obj);
  scene.remove(obj);
  const i = pickables.indexOf(obj);
  if (i >= 0) pickables.splice(i, 1);
  if (wasParty && partySnapshotEnabled && !sceneLoading) {
    snapshotPartyFromWorld();
  }
}

function attachPlacedObject(obj) {
  if (!obj) return;
  if (!obj.parent) scene.add(obj);
  if (!pickables.includes(obj)) pickables.push(obj);
  syncDepth(obj);
}

function undoLast() {
  const entry = undoStack.pop();
  if (!entry) {
    statusEl.textContent = "Geri alınacak bir şey yok";
    return;
  }
  try {
    entry.undo();
    statusEl.textContent = "Geri alındı";
  } catch (err) {
    console.warn("undo", err);
    statusEl.textContent = "Geri alma başarısız";
  }
}

function pushSpawnUndo(obj) {
  if (!obj) return;
  pushUndo({
    undo() {
      detachPlacedObject(obj);
      disposePlacedObject(obj);
    },
  });
}

function pushMoveUndo(obj, fromX, fromZ, toX, toZ) {
  if (!obj) return;
  if (fromX === toX && fromZ === toZ) return;
  pushUndo({
    undo() {
      obj.position.x = fromX;
      obj.position.z = fromZ;
      syncDepth(obj);
      if (selected === obj) refreshInspector();
      else selectObject(obj);
      schedulePersistScene();
    },
  });
  schedulePersistScene();
}

function pushDeleteUndo(obj) {
  if (!obj) return;
  pushUndo({
    undo() {
      attachPlacedObject(obj);
      selectObject(obj);
      schedulePersistScene();
    },
    discard() {
      disposePlacedObject(obj);
    },
  });
  schedulePersistScene();
}

/** Directions dropped by a load burst — fill them when the object is selected. */
function backfillRotationDirs(obj) {
  const d = obj?.userData;
  if (!d?.path || d._dirProbe) return;
  if ((d.dirs?.length || 0) >= DIRS.length) return;
  d._dirProbe = true;
  probeDirs(d.path)
    .then(async (found) => {
      const have = new Set(d.dirs || []);
      const extra = found.filter((dir) => !have.has(dir));
      if (!extra.length) return;
      const tex = await loadRotationTextures(d.path, extra);
      d.rotTextures = { ...(d.rotTextures || {}), ...tex };
      const got = extra.filter((dir) => d.rotTextures[dir]);
      if (!got.length) return;
      d.dirs = [...DIRS, "unknown"].filter(
        (dir) => have.has(dir) || d.rotTextures[dir],
      );
      if (selected === obj) refreshInspector();
    })
    .catch(() => {});
}

function refreshInspector() {
  if (!selected) return;
  backfillRotationDirs(selected);
  const d = selected.userData;
  inspLabel.textContent = d.label || d.id || "item";
  inspX.value = Math.round(selected.position.x);
  inspZ.value = Math.round(selected.position.z);
  const pitch = /footballpitch/i.test(d.path || "");
  inspScale.min = pitch ? "0.4" : "0.25";
  inspScale.max = pitch ? "8" : "4";
  inspScale.value = d.scale;
  inspScaleVal.textContent = Number(d.scale).toFixed(2);

  const colEditable = hasEditableCollision(d.path);
  if (inspCol) inspCol.classList.toggle("hidden", !colEditable);
  const multiCol = colEditable && isMultiColObject(d.path);
  const slotsEl = document.getElementById("insp-col-slots");
  const inviewBtn = document.getElementById("insp-col-inview");
  if (slotsEl) slotsEl.classList.toggle("hidden", !multiCol);
  if (inviewBtn) inviewBtn.classList.toggle("hidden", !multiCol);
  if (colEditable) {
    if (multiCol) ensureColsData(selected);
    const col = ensureColData(selected);
    if (inspColOn) inspColOn.checked = !!col.enabled;
    if (multiCol) syncInspColSlotButtons(selected);
    updateColGizmo(selected);
  } else if (isWalkZoneScene()) {
    updateStreetWalkGizmo();
  } else if (isNightClubScene()) {
    updateNightClubColGizmo();
  } else {
    disposeColGizmo();
  }

  inspDirs.innerHTML = "";
  inspDirs.style.gridTemplateAreas = `
    "nw n ne"
    "w  c e"
    "sw s se"
  `;
  const areaMap = {
    "north-west": "nw",
    north: "n",
    "north-east": "ne",
    west: "w",
    east: "e",
    "south-west": "sw",
    south: "s",
    "south-east": "se",
  };
  for (const dir of DIRS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = DIR_LABELS[dir] || dir[0];
    btn.title = dir;
    btn.style.gridArea = areaMap[dir];
    const can =
      d.dirs.includes(dir) || (dir === "south" && d.dirs.includes("unknown"));
    btn.disabled = !can;
    if (d.dir === dir || (d.dir === "unknown" && dir === "south")) {
      btn.classList.add("active");
    }
    if (can) {
      btn.addEventListener("click", () => {
        const target = d.dirs.includes(dir) ? dir : "unknown";
        setDirection(selected, target);
      });
    }
    inspDirs.appendChild(btn);
  }
  const mid = document.createElement("button");
  mid.type = "button";
  mid.textContent = "◎";
  mid.disabled = true;
  mid.style.gridArea = "c";
  mid.title = d.dir;
  inspDirs.appendChild(mid);

  if (inspDance) {
    const isChar = d.kind === "character";
    inspDance.classList.toggle("hidden", !isChar);
    if (isChar) {
      inspDance.classList.toggle("active", !!d.dancing);
      inspDance.textContent = d.dancing ? "Dans: Açık" : "Dans: Kapalı";
      inspDance.disabled = true;
      inspDance.title = "Dance kontrol ediliyor…";
      const sel = selected;
      ensureDanceAvailable(sel).then((ok) => {
        if (selected !== sel) return;
        inspDance.disabled = !ok;
        inspDance.title = ok
          ? "Dans animasyonunu aç / kapat"
          : "Bu karakterde dance animasyonu yok";
        if (!ok) {
          inspDance.classList.remove("active");
          inspDance.textContent = "Dans: Yok";
        }
      });
    }
  }
}

inspDance?.addEventListener("click", async () => {
  if (!selected || selected.userData?.kind !== "character") return;
  if (inspDance.disabled) return;
  const next = !selected.userData.dancing;
  inspDance.disabled = true;
  await setCharacterDancing(selected, next);
  refreshInspector();
});

inspX.addEventListener("change", () => {
  if (!selected) return;
  if (isTruthDarePositionLocked(selected)) {
    inspX.value = Math.round(selected.position.x);
    statusEl.textContent = "doğrulukmu — yerinde · konum kilitli";
    return;
  }
  const fromX = selected.position.x;
  const toX = Number(inspX.value) || 0;
  selected.position.x = toX;
  if (selected.userData?.kind === "character") {
    selected.userData.spawnX = toX;
    clearNpcScriptMoves(selected);
  }
  syncDepth(selected);
  if (hasEditableCollision(selected.userData?.path)) updateColGizmo(selected);
  pushMoveUndo(selected, fromX, selected.position.z, toX, selected.position.z);
});
inspZ.addEventListener("change", () => {
  if (!selected) return;
  if (isTruthDarePositionLocked(selected)) {
    inspZ.value = Math.round(selected.position.z);
    statusEl.textContent = "doğrulukmu — yerinde · konum kilitli";
    return;
  }
  const fromZ = selected.position.z;
  const toZ = Number(inspZ.value) || 0;
  selected.position.z = toZ;
  if (isCampBoatObj(selected)) syncCampBoatLane(selected);
  if (selected.userData?.kind === "character") {
    selected.userData.spawnZ = toZ;
    clearNpcScriptMoves(selected);
  }
  syncDepth(selected);
  if (hasEditableCollision(selected.userData?.path)) updateColGizmo(selected);
  pushMoveUndo(selected, selected.position.x, fromZ, selected.position.x, toZ);
});
// pushMoveUndo already schedules persist
let scaleBefore = null;
let scaleColsBefore = null;
inspScale.addEventListener("pointerdown", () => {
  if (!selected) return;
  scaleBefore = selected.userData.scale;
  scaleColsBefore = hasEditableCollision(selected.userData?.path)
    ? cloneColsData(selected)
    : null;
});
inspScale.addEventListener("input", () => {
  if (!selected) return;
  const worldCols = hasEditableCollision(selected.userData?.path)
    ? snapshotColsWorld(selected)
    : null;
  selected.userData.scale = Number(inspScale.value);
  inspScaleVal.textContent = selected.userData.scale.toFixed(2);
  if (selected.userData.tileable) {
    const base = selected.userData.baseTile || selected.userData.w || 64;
    selected.userData.tileSize = base * selected.userData.scale;
  }
  applyScale(selected);
  if (worldCols) applyColsWorld(selected, worldCols);
  if (hasEditableCollision(selected.userData?.path)) updateColGizmo(selected);
});
inspScale.addEventListener("change", () => {
  if (!selected || scaleBefore == null) return;
  const obj = selected;
  const from = scaleBefore;
  const colsFrom = scaleColsBefore;
  const to = obj.userData.scale;
  scaleBefore = null;
  scaleColsBefore = null;
  if (from === to) return;
  pushUndo({
    undo() {
      obj.userData.scale = from;
      if (obj.userData.tileable) {
        const base = obj.userData.baseTile || obj.userData.w || 64;
        obj.userData.tileSize = base * from;
      }
      applyScale(obj);
      if (colsFrom) restoreColsData(obj, colsFrom);
      if (selected === obj) refreshInspector();
      else selectObject(obj);
      schedulePersistScene();
    },
  });
  schedulePersistScene();
});

function applyColInspector() {
  if (!selected || !hasEditableCollision(selected.userData?.path)) return;
  const col = ensureColData(selected);
  col.enabled = !!inspColOn?.checked;
  syncColSolid(selected);
  updateColGizmo(selected);
  schedulePersistScene();
  statusEl.textContent = col.enabled
    ? "İç alan açık — köşe sürükle · kenar ortası ekler · Alt+tık siler"
    : "İç alan kapalı";
}

function syncInspColSlotButtons(obj) {
  const wrap = document.getElementById("insp-col-slots");
  if (!wrap) return;
  const idx = Number(obj?.userData?.colActiveIndex) || 0;
  wrap.querySelectorAll("button[data-col-slot]").forEach((btn) => {
    const i = Number(btn.getAttribute("data-col-slot"));
    btn.classList.toggle("active", i === idx);
    const on = !!obj?.userData?.cols?.[i]?.enabled;
    btn.classList.toggle("col-on", on);
  });
}

document.getElementById("insp-col-slots")?.addEventListener("click", (e) => {
  const btn = e.target?.closest?.("button[data-col-slot]");
  if (!btn || !selected || !hasEditableCollision(selected.userData?.path)) return;
  setActiveColSlot(selected, Number(btn.getAttribute("data-col-slot")));
  refreshInspector();
  statusEl.textContent = `Collision ${
    (Number(selected.userData.colActiveIndex) || 0) + 1
  } / 3`;
});

inspColOn?.addEventListener("change", applyColInspector);
document.getElementById("insp-col-inview")?.addEventListener("click", () => {
  if (!selected || !hasEditableCollision(selected.userData?.path)) return;
  selected.userData.colsPlacedInView = false;
  if (!placeColsInView(selected)) {
    statusEl.textContent = "Ekrana alınamadı — kamerayı kontrol et";
    return;
  }
  refreshInspector();
  schedulePersistScene();
  statusEl.textContent = "Col 1/2/3 ekranda · aktif slotun köşelerini sürükle";
});
inspColReset?.addEventListener("click", () => {
  if (!selected || !hasEditableCollision(selected.userData?.path)) return;
  resetColPts(selected);
  updateColGizmo(selected);
  schedulePersistScene();
  statusEl.textContent = `Col ${
    (Number(selected.userData.colActiveIndex) || 0) + 1
  } sıfırlandı`;
});

document.getElementById("night-club-col")?.addEventListener("click", (e) => {
  const btn = e.target?.closest?.("button[data-nccol]");
  if (!btn || !isNightClubScene()) return;
  nightClubColVisible = btn.getAttribute("data-nccol") === "show";
  syncNightClubColUi();
  statusEl.textContent = nightClubColVisible
    ? "Club col görünür — köşe sürükle · collision aynı"
    : "Club col gizli — collision çalışmaya devam eder";
});

document.getElementById("football-pitch-edit-btn")?.addEventListener("click", () => {
  if (!isFootballScene()) return;
  selectFootballPitch();
});

document.getElementById("street-walk-on")?.addEventListener("change", (e) => {
  if (!isWalkZoneScene()) return;
  streetWalkEditOpen = !!e.target.checked;
  if (streetWalkEditOpen) {
    tennisZoneEditTeam = null;
    syncTennisTeamZoneUi();
  }
  const zone = ensureStreetWalkZone();
  // Editing does not toggle collision — keep walkZone.enabled as saved
  if (!zone.enabled && zone.pts.length >= 3) zone.enabled = true;
  if (streetWalkEditOpen && streetWalkHandlesOffscreen()) {
    // Don't destroy saved shape — only nudge if somehow empty
    if (zone.pts.length < 3) zone.pts = streetWalkPtsFromView(0.14);
  }
  updateStreetWalkGizmo();
  refreshZoneEditCover();
  resize();
  statusEl.textContent = streetWalkEditOpen
    ? "Alan düzenleme açık — köşe/sarı nokta sürükle · top+karakter collision aktif"
    : "Alan gizlendi — collision çalışmaya devam eder";
});

document.getElementById("street-walk-fit")?.addEventListener("click", () => {
  if (!isWalkZoneScene()) return;
  tennisZoneEditTeam = null;
  syncTennisTeamZoneUi();
  streetWalkEditOpen = true;
  const on = document.getElementById("street-walk-on");
  if (on) on.checked = true;
  ensureStreetWalkZone().enabled = true;
  refreshZoneEditCover();
  resize();
  fitStreetWalkToView();
});

document.getElementById("street-walk-reset")?.addEventListener("click", () => {
  if (!isWalkZoneScene()) return;
  tennisZoneEditTeam = null;
  syncTennisTeamZoneUi();
  streetWalkEditOpen = true;
  const on = document.getElementById("street-walk-on");
  if (on) on.checked = true;
  ensureStreetWalkZone().enabled = true;
  refreshZoneEditCover();
  resize();
  fitStreetWalkToView();
  statusEl.textContent = "Street alan görünüme sıfırlandı";
});

function setTennisZoneEditTeam(team) {
  if (!isTennisScene()) return;
  const next = team === "a" || team === "b" ? team : null;
  // Toggle off if same team clicked again via checkbox unchecked
  tennisZoneEditTeam = next;
  if (tennisZoneEditTeam) {
    streetWalkEditOpen = false;
    const sw = document.getElementById("street-walk-on");
    if (sw) sw.checked = false;
    if (colGizmo?.userData?.streetWalk && !colGizmo?.userData?.tennisTeam) {
      disposeColGizmo();
    }
  }
  syncTennisTeamZoneUi();
  if (tennisZoneEditTeam) updateTennisTeamZoneGizmo();
  else if (streetWalkEditOpen) updateStreetWalkGizmo();
  refreshZoneEditCover();
  resize();
  statusEl.textContent = tennisZoneEditTeam
    ? `Takım ${tennisZoneEditTeam.toUpperCase()} play col — köşe sürükle · sadece /play’de aktif`
    : "Play col gizli — court walkZone geçerli (/play dışı)";
}

document.getElementById("tennis-zone-a-on")?.addEventListener("change", (e) => {
  setTennisZoneEditTeam(e.target.checked ? "a" : null);
});
document.getElementById("tennis-zone-b-on")?.addEventListener("change", (e) => {
  setTennisZoneEditTeam(e.target.checked ? "b" : null);
});

document.getElementById("tennis-zone-fit")?.addEventListener("click", () => {
  if (!isTennisScene()) return;
  const team = tennisZoneEditTeam || "a";
  tennisZoneEditTeam = team;
  streetWalkEditOpen = false;
  const sw = document.getElementById("street-walk-on");
  if (sw) sw.checked = false;
  const z = ensureTennisTeamZone(team);
  z.enabled = true;
  z.pts = streetWalkPtsFromView(0.18).map((p) => [...p]);
  // Split view: A = lower half, B = upper half of fitted rect
  const xs = z.pts.map((p) => p[0]);
  const zs = z.pts.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const midZ = (minZ + maxZ) * 0.5;
  if (team === "a") {
    z.pts = [
      [minX, minZ],
      [maxX, minZ],
      [maxX, midZ],
      [minX, midZ],
    ];
  } else {
    z.pts = [
      [minX, midZ],
      [maxX, midZ],
      [maxX, maxZ],
      [minX, maxZ],
    ];
  }
  syncTennisTeamZoneUi();
  updateTennisTeamZoneGizmo();
  schedulePersistScene();
  statusEl.textContent = `Takım ${team.toUpperCase()} play alanı görünüme sığdırıldı`;
});

document.getElementById("tennis-zone-reset")?.addEventListener("click", () => {
  if (!isTennisScene()) return;
  const team = tennisZoneEditTeam || "a";
  tennisZoneEditTeam = team;
  const z = ensureTennisTeamZone(team);
  z.enabled = true;
  z.pts = defaultTennisTeamZonePts(team).map((p) => [...p]);
  syncTennisTeamZoneUi();
  updateTennisTeamZoneGizmo();
  schedulePersistScene();
  statusEl.textContent = `Takım ${team.toUpperCase()} play alanı sıfırlandı`;
});

/** Shift+arrows: append a same-scale road tile on that edge of the selection. */
async function extendSelectedRoad(dx, dz) {
  const src = selected;
  if (!isTileableObj(src) || !src.userData.editable) return false;
  const d = src.userData;
  const stepX = (d.w || 64) * (d.scale || 1);
  const stepZ = (d.h || 64) * (d.scale || 1);
  const x = src.position.x + dx * stepX;
  const z = src.position.z + dz * stepZ;
  const item =
    catalogItemById.get(d.catalogKey) ||
    catalogItemById.get(`${d.catalogId}:${d.path}`) ||
    [...catalogItemById.values()].find((it) => it.path === d.path);
  if (!item) {
    statusEl.textContent = "Yol kataloğu bulunamadı";
    return false;
  }
  statusEl.textContent = "Yol ekleniyor…";
  try {
    await spawnItem(item, x, z, { scale: d.scale, dir: d.dir, exactPos: true });
    statusEl.textContent = "Yol eklendi";
  } catch (err) {
    console.warn(err);
    statusEl.textContent = "Yol eklenemedi";
    return false;
  }
  return true;
}
inspDelete.addEventListener("click", () => {
  if (!selected || !selected.userData.editable) return;
  if (selected === occupiedVehicle) return;
  const obj = selected;
  detachPlacedObject(obj);
  pushDeleteUndo(obj);
  statusEl.textContent = "Silindi (Ctrl+Z geri alır)";
});

function setPointerFromEvent(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
}

function groundHit() {
  raycaster.setFromCamera(pointer, camera);
  return raycaster.ray.intersectPlane(groundPlane, hitPoint) ? hitPoint.clone() : null;
}

function onPointerDown(event) {
  tennisTapPtr = {
    x: event.clientX,
    y: event.clientY,
    t: performance.now(),
    id: event.pointerId,
  };
  if (event.button !== 0) return;
  if (occupiedVehicle) return;
  // If a palette ghost is active but user grabbed a placed object, move that — don't spawn
  setPointerFromEvent(event);

  // Traffic lane lines (street) — yellow east / cyan west
  if (trafficEnabled && trafficLaneGizmo) {
  raycaster.setFromCamera(pointer, camera);
    raycaster.camera = camera;
    const laneHits = raycaster.intersectObject(trafficLaneGizmo, true);
    const hit = laneHits.find((h) => h.object?.userData?.trafficLaneHit);
    if (hit) {
      if (placing) endPaletteDrag();
      trafficLaneDragDir =
        hit.object.userData.trafficLaneDir === "west" ? "west" : "east";
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
      statusEl.textContent =
        trafficLaneDragDir === "east"
          ? "Sol→sağ şerit (sarı) — sürükle"
          : "Sağ→sol şerit (mavi) — sürükle";
      return;
    }
  }

  // Collision polygon handles (night_club object OR street walk zone)
  const gp0 = groundHit();
  const nightColObj =
    nightClubColVisible && colGizmo?.userData?.nightClub
      ? colGizmo.userData.nightClubObj || nightClubColTarget()
      : selected && hasEditableCollision(selected.userData?.path)
        ? selected
        : null;
  if (gp0 && nightColObj && hasEditableCollision(nightColObj.userData?.path)) {
    const hit = hitAnyColCorner(gp0.x, gp0.z, nightColObj);
    if (hit) {
      if (placing) endPaletteDrag();
      setActiveColSlot(nightColObj, hit.slot);
      syncInspColSlotButtons(nightColObj);
      if (inspColOn) inspColOn.checked = !!ensureColData(nightColObj).enabled;
      if (event.altKey) {
        const from = ensureColData(nightColObj).pts.map((p) => ({ fx: p.fx, fz: p.fz }));
        if (removeColPt(nightColObj, hit.index)) {
          pushUndo({
            undo() {
              setActiveColSlot(nightColObj, hit.slot);
              ensureColData(nightColObj).pts = from.map((p) => ({ ...p }));
              updateColGizmo(nightColObj);
            },
          });
          updateColGizmo(nightColObj);
          statusEl.textContent = `Col ${hit.slot + 1} köşe silindi (Alt+tık)`;
        } else {
          statusEl.textContent = "En az 3 köşe gerekli";
        }
        return;
      }
      const col = ensureColData(nightColObj);
      colCornerDrag = {
        obj: nightColObj,
        slot: hit.slot,
        index: hit.index,
        from: col.pts.map((p) => ({ fx: p.fx, fz: p.fz })),
      };
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
      updateColGizmo(nightColObj);
      statusEl.textContent = `Col ${hit.slot + 1} köşe ${hit.index + 1} — sürükle`;
      return;
    }
    const edgeHit = hitAnyColEdgeMid(gp0.x, gp0.z, nightColObj);
    if (edgeHit) {
      if (placing) endPaletteDrag();
      setActiveColSlot(nightColObj, edgeHit.slot);
      syncInspColSlotButtons(nightColObj);
      const from = ensureColData(nightColObj).pts.map((p) => ({ fx: p.fx, fz: p.fz }));
      const newIndex = insertColPtOnEdge(nightColObj, edgeHit.index, gp0.x, gp0.z);
      if (newIndex < 0) {
        statusEl.textContent = `En fazla ${COL_MAX_PTS} köşe`;
        return;
      }
      colCornerDrag = {
        obj: nightColObj,
        slot: edgeHit.slot,
        index: newIndex,
        from,
      };
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
      updateColGizmo(nightColObj);
      statusEl.textContent = `Col ${edgeHit.slot + 1} kenara nokta — sürükle`;
      return;
    }
  } else if (gp0 && isWalkZoneScene() && colGizmo?.userData?.streetWalk) {
    const team = colGizmo.userData.tennisTeam || null;
    const zone = team ? ensureTennisTeamZone(team) : ensureStreetWalkZone();
    const refreshGizmo = () => {
      if (team) updateTennisTeamZoneGizmo();
      else updateStreetWalkGizmo();
    };
    const corner = hitPolyCorner(gp0.x, gp0.z, zone.pts);
    if (corner >= 0) {
      if (placing) endPaletteDrag();
      if (event.altKey) {
        if (zone.pts.length <= 3) {
          statusEl.textContent = "En az 3 köşe gerekli";
          return;
        }
        const from = zone.pts.map((p) => [...p]);
        zone.pts.splice(corner, 1);
        pushUndo({
          undo() {
            if (team) ensureTennisTeamZone(team).pts = from.map((p) => [...p]);
            else sceneWalkZone.pts = from.map((p) => [...p]);
            refreshGizmo();
          },
        });
        refreshGizmo();
        schedulePersistScene();
        statusEl.textContent = team
          ? `Takım ${team.toUpperCase()} köşe silindi (Alt+tık)`
          : "Köşe silindi (Alt+tık)";
        return;
      }
      colCornerDrag = {
        street: true,
        tennisTeam: team,
        index: corner,
        from: zone.pts.map((p) => [...p]),
      };
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
      statusEl.textContent = team
        ? `Takım ${team.toUpperCase()} köşe ${corner + 1} — sürükle`
        : `Street alan köşe ${corner + 1} — sürükle`;
      return;
    }
    // Prefer midpoint dots, else click anywhere on the edge line
    let edge = hitPolyEdgeMid(gp0.x, gp0.z, zone.pts);
    let insertAt = edge >= 0 ? [gp0.x, gp0.z] : null;
    if (edge < 0) {
      const along = hitPolyEdgeAnywhere(gp0.x, gp0.z, zone.pts);
      if (along) {
        edge = along.edge;
        insertAt = [along.x, along.z];
      }
    }
    if (edge >= 0 && insertAt) {
      if (placing) endPaletteDrag();
      if (zone.pts.length >= STREET_WALK_MAX_PTS) {
        statusEl.textContent = `En fazla ${STREET_WALK_MAX_PTS} köşe`;
        return;
      }
      const from = zone.pts.map((p) => [...p]);
      zone.pts.splice(edge + 1, 0, insertAt);
      colCornerDrag = {
        street: true,
        tennisTeam: team,
        index: edge + 1,
        from,
      };
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
      refreshGizmo();
      schedulePersistScene();
      statusEl.textContent = team
        ? `Takım ${team.toUpperCase()} — kenara nokta eklendi`
        : "Street alan — kenara nokta eklendi (sarı nokta / kenar çizgisi)";
      return;
    }
  }

  if (isCampScene() && !placing) {
    const light = campLightAtClient(event.clientX, event.clientY);
    if (light) {
      const gp = groundHit();
      selectObject(null);
      selectedCampLightId = light.id;
      syncCampLightUi();
      campLightDrag = {
        id: light.id,
        ox: gp ? light.x - gp.x : 0,
        oz: gp ? light.z - gp.z : 0,
      };
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
      statusEl.textContent = "Işık · kenarından sürükle";
      return;
    }
  }

  const gpPick = groundHit();
  const nearActor = gpPick ? pickActorNearGround(gpPick.x, gpPick.z) : null;

  raycaster.setFromCamera(pointer, camera);
  raycaster.camera = camera;
  const hits = opaqueHits(raycaster.intersectObjects(pickables, false));
  // Pets/chars/balls near feet beat court/ground under the same click
  const obj = nearActor || hits[0]?.object || null;
  if (!obj) {
    if (placing) return; // keep palette-drag → canvas drop flow
    selectObject(null);
    return;
  }
  if (!obj.userData.editable || obj.userData.occupied) {
    if (placing) return;
    selectObject(null);
    return;
  }
  // Entrance / scripted run — clicking used to cancel the walk and leave them stuck
  const entering =
    !!obj.userData?.formationMove ||
    (obj === player?.mesh && !!player?.scriptMove);
  if (entering) {
    if (placing) endPaletteDrag();
    selectObject(obj);
    statusEl.textContent = "Koşu bitince sürükleyebilirsin";
    return;
  }
  // Truth-dare settled — select ok, drag/move no
  if (isTruthDarePositionLocked(obj)) {
    if (placing) endPaletteDrag();
    selectObject(obj);
    statusEl.textContent = "doğrulukmu — yerinde · sürükleme yok";
    return;
  }
  // Finish / DQ lock — stay put (lane run uses formationMove, blocked above)
  if (
    redLightGame.active &&
    (obj.userData?.redLightFinished ||
      obj.userData?.redLightFinishing ||
      obj.userData?.redLightDq)
  ) {
    if (placing) endPaletteDrag();
    selectObject(obj);
    statusEl.textContent = obj.userData.redLightDq
      ? "Diskalifiye — hareket yok"
      : "Üstte — hareket yok";
    return;
  }
  // Moving an existing piece cancels pending palette place
  if (placing) endPaletteDrag();
  dragging = obj;
  dragFrom = { x: obj.position.x, z: obj.position.z };
  selectObject(obj);
  controls.enabled = false;
  const gp = gpPick || groundHit();
  if (gp) dragOffset.set(obj.position.x - gp.x, 0, obj.position.z - gp.z);
  else dragOffset.set(0, 0, 0);
  renderer.domElement.setPointerCapture(event.pointerId);
}

function onPointerMove(event) {
  if (campLightDrag) {
    setPointerFromEvent(event);
    const gp = groundHit();
    const light = campLights.find((l) => l.id === campLightDrag.id);
    if (gp && light) {
      light.x = gp.x + campLightDrag.ox;
      light.z = gp.z + campLightDrag.oz;
    }
    return;
  }
  if (placing) {
    dragGhost.style.left = `${event.clientX}px`;
    dragGhost.style.top = `${event.clientY}px`;
    return;
  }
  if (trafficLaneDragDir) {
    setPointerFromEvent(event);
    const gp = groundHit();
    if (!gp) return;
    setTrafficLaneZ(trafficLaneDragDir, gp.z);
    const label = trafficLaneDragDir === "east" ? "sol→sağ" : "sağ→sol";
    statusEl.textContent = `${label} şerit Z: ${Math.round(gp.z)}`;
    return;
  }
  if (colCornerDrag) {
    setPointerFromEvent(event);
    const gp = groundHit();
    if (!gp) return;
    if (colCornerDrag.street) {
      const team = colCornerDrag.tennisTeam || null;
      const zone = team ? ensureTennisTeamZone(team) : ensureStreetWalkZone();
      zone.pts[colCornerDrag.index] = [gp.x, gp.z];
      if (team) updateTennisTeamZoneGizmo();
      else updateStreetWalkGizmo();
      return;
    }
    if (colCornerDrag.slot != null) {
      setActiveColSlot(colCornerDrag.obj, colCornerDrag.slot);
    }
    setColWorldPt(colCornerDrag.obj, colCornerDrag.index, gp.x, gp.z);
    updateColGizmo(colCornerDrag.obj);
    return;
  }
  if (!dragging) return;
  setPointerFromEvent(event);
  const gp = groundHit();
  if (!gp) return;
  // Free placement (like buildings). Hold Shift to snap roads to tile grid.
  let nx = gp.x + dragOffset.x;
  let nz = gp.z + dragOffset.z;
  if (isTileableObj(dragging) && event.shiftKey) {
    const stepX = (dragging.userData.w || 64) * (dragging.userData.scale || 1);
    const stepZ = (dragging.userData.h || 64) * (dragging.userData.scale || 1);
    nx = Math.round(nx / stepX) * stepX;
    nz = Math.round(nz / stepZ) * stepZ;
  }
  dragging.position.x = nx;
  dragging.position.z = nz;
  syncDepth(dragging);
  if (selected === dragging) {
    inspX.value = Math.round(dragging.position.x);
    inspZ.value = Math.round(dragging.position.z);
    if (hasEditableCollision(dragging.userData?.path)) updateColGizmo(dragging);
  }
}

async function onPointerUp(event) {
  const tap = tennisTapPtr;
  tennisTapPtr = null;
  const dragStart = dragFrom ? { x: dragFrom.x, z: dragFrom.z } : null;
  const dragObj = dragging;

  const finishTennisTap = () => {
    if (!tap || event.pointerId !== tap.id) return;
    if (!isTennisScene() || !tennisPlayLinedUp || !player?.mesh) return;
    if (tennisZoneEditTeam || streetWalkEditOpen) return;
    const dt = performance.now() - tap.t;
    const dist = Math.hypot(event.clientX - tap.x, event.clientY - tap.y);
    const moved =
      dragObj &&
      dragStart &&
      Math.hypot(dragObj.position.x - dragStart.x, dragObj.position.z - dragStart.z) >
        12;
    if (dt < 450 && dist < 36 && !moved) {
      tennisTapHitBall(player.mesh);
    }
  };

  try {
  if (campLightDrag) {
    campLightDrag = null;
    if (viewportMode !== "9x16") controls.enabled = true;
    schedulePersistScene();
    statusEl.textContent = "Işık yeri kaydedildi";
    try {
      renderer.domElement.releasePointerCapture(event.pointerId);
    } catch {
      /* */
    }
    return;
  }
  if (trafficLaneDragDir) {
    const dir = trafficLaneDragDir;
    trafficLaneDragDir = null;
    saveTrafficLaneZ();
    if (viewportMode !== "9x16") controls.enabled = true;
    const e = getTrafficLaneZ("east");
    const w = getTrafficLaneZ("west");
    statusEl.textContent =
      `Şerit kaydedildi · "trafficLanes": { "east": ${e.toFixed(2)}, "west": ${w.toFixed(2)} }`;
    try {
      renderer.domElement.releasePointerCapture(event.pointerId);
    } catch {
      /* */
    }
    return;
  }
  if (colCornerDrag) {
    if (colCornerDrag.street) {
      const team = colCornerDrag.tennisTeam || null;
      const zone = team ? ensureTennisTeamZone(team) : ensureStreetWalkZone();
      const from = colCornerDrag.from;
      const to = zone.pts.map((p) => [...p]);
      const changed =
        from.length !== to.length ||
        from.some((p, i) => p[0] !== to[i]?.[0] || p[1] !== to[i]?.[1]);
      if (changed) {
        pushUndo({
          undo() {
            if (team) ensureTennisTeamZone(team).pts = from.map((p) => [...p]);
            else sceneWalkZone.pts = from.map((p) => [...p]);
            if (team) updateTennisTeamZoneGizmo();
            else updateStreetWalkGizmo();
            schedulePersistScene();
          },
        });
        schedulePersistScene();
      }
      colCornerDrag = null;
      if (viewportMode !== "9x16") controls.enabled = true;
      statusEl.textContent = team
        ? `Takım ${team.toUpperCase()} play alanı güncellendi`
        : "Street yürüyüş alanı güncellendi";
      try {
        renderer.domElement.releasePointerCapture(event.pointerId);
      } catch {
        /* */
      }
      return;
    }
    const { obj, from } = colCornerDrag;
    const to = ensureColData(obj).pts.map((p) => ({ fx: p.fx, fz: p.fz }));
    const changed =
      from.length !== to.length ||
      from.some((p, i) => p.fx !== to[i]?.fx || p.fz !== to[i]?.fz);
    if (changed) {
      pushUndo({
        undo() {
          ensureColData(obj).pts = from.map((p) => ({ ...p }));
          if (selected === obj) updateColGizmo(obj);
          schedulePersistScene();
        },
      });
      schedulePersistScene();
    }
    colCornerDrag = null;
    if (viewportMode !== "9x16") controls.enabled = true;
    statusEl.textContent = "İç alan güncellendi";
    try {
      renderer.domElement.releasePointerCapture(event.pointerId);
    } catch {
      /* */
    }
    return;
  }
  // Finish move first — never spawn a copy when relocating a placed object
  if (dragging) {
    // Optional snap only if Shift held on release (default: free like buildings)
    if (isTileableObj(dragging) && event.shiftKey) {
      const stepX = (dragging.userData.w || 64) * (dragging.userData.scale || 1);
      const stepZ = (dragging.userData.h || 64) * (dragging.userData.scale || 1);
      dragging.position.x = Math.round(dragging.position.x / stepX) * stepX;
      dragging.position.z = Math.round(dragging.position.z / stepZ) * stepZ;
      syncDepth(dragging);
    }
    // Update character home when relocated by hand (never cancel an active entrance)
    if (dragging.userData?.kind === "character") {
      if (dragging.userData.formationMove) {
        // Resume to saved lineup slot if drag somehow started mid-run
        const tx = dragging.userData.spawnX;
        const tz = dragging.userData.spawnZ;
        if (Number.isFinite(tx) && Number.isFinite(tz)) {
          scriptActorTo(dragging, tx, tz, {
            run: true, // resume cast entrance
            faceDir: "north",
            idleOnArrive: true,
          });
        }
      } else {
        dragging.userData.spawnX = dragging.position.x;
        dragging.userData.spawnZ = dragging.position.z;
        clearNpcScriptMoves(dragging);
      }
    }
    if (selected === dragging) {
      inspX.value = Math.round(dragging.position.x);
      inspZ.value = Math.round(dragging.position.z);
    }
    if (isCampBoatObj(dragging)) {
      syncCampBoatLane(dragging);
      const way = dragging.userData.campBoatDir === "west" ? "sağ→sol" : "sol→sağ";
      statusEl.textContent = `Tekne şeridi · ${way} · z ${Math.round(dragging.position.z)}`;
    }
    if (dragFrom) {
      pushMoveUndo(
        dragging,
        dragFrom.x,
        dragFrom.z,
        dragging.position.x,
        dragging.position.z,
      );
    }
    dragFrom = null;
  dragging = null;
  controls.enabled = true;
  try {
    renderer.domElement.releasePointerCapture(event.pointerId);
  } catch {
      /* */
    }
    return;
  }

  if (placing) {
    setPointerFromEvent(event);
    const gp = groundHit();
    const item = placing;
    endPaletteDrag();
    if (gp) {
      statusEl.textContent = "Yerleştiriliyor…";
      try {
        await spawnItem(item, gp.x, gp.z);
        statusEl.textContent = "Hazır";
      } catch (err) {
        console.warn(err);
        statusEl.textContent = "Yüklenemedi";
      }
    }
  }
  } finally {
    finishTennisTap();
  }
}

renderer.domElement.addEventListener("pointerdown", onPointerDown);
renderer.domElement.addEventListener("pointermove", onPointerMove);
renderer.domElement.addEventListener("pointerup", onPointerUp);
renderer.domElement.addEventListener("pointercancel", onPointerUp);

window.addEventListener("keydown", (e) => {
  if (e.target.matches?.("input, textarea")) return;

  // Ctrl/Cmd+Z — undo editor actions (place / move / delete / rotate / scale)
  if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z") && !e.shiftKey) {
    e.preventDefault();
    undoLast();
    return;
  }

  // P: spawn / dismiss companion pet
  if ((e.key === "p" || e.key === "P") && !e.repeat) {
    e.preventDefault();
    spawnCompanion();
    return;
  }

  // Esc: clear selection / cancel palette placement
  if (e.key === "Escape") {
    e.preventDefault();
    if (placing) endPaletteDrag();
    if (dragging) {
      dragging = null;
      dragFrom = null;
    }
    if (selected) selectObject(null);
    return;
  }

  // E: skateboard / vehicle enter-exit (priority over rotate)
  if ((e.key === "e" || e.key === "E") && !e.repeat) {
    if (isTruthDarePositionLocked(player?.mesh)) {
      e.preventDefault();
      statusEl.textContent =
        "doğrulukmu — yerinde kal · yazı /dance /jump /sit /stop";
      return;
    }
    if (player?.skating && occupiedSkateboard) {
      e.preventDefault();
      exitSkateboard();
      return;
    }
    if (occupiedVehicle) {
      e.preventDefault();
      exitVehicle();
      return;
    }
    if (nearbySkateboard) {
      e.preventDefault();
      enterSkateboard(nearbySkateboard);
      return;
    }
    if (nearbyVehicle) {
      e.preventDefault();
      enterVehicle(nearbyVehicle);
      return;
    }
  }

  if ((e.key === "Delete" || e.key === "Backspace") && selectedCampLight()) {
    e.preventDefault();
    deleteSelectedCampLight();
    return;
  }

  if (!selected || !selected.userData.editable) return;
  if (occupiedVehicle || player?.skating) return;

  // Shift+←/→/↑/↓: extend tileable road/ground from selected edge (keeps Boyut + yön)
  if (e.shiftKey && isTileableObj(selected) && !e.repeat) {
    let dx = 0;
    let dz = 0;
    if (e.key === "ArrowRight") dx = 1;
    else if (e.key === "ArrowLeft") dx = -1;
    else if (e.key === "ArrowUp") dz = -1;
    else if (e.key === "ArrowDown") dz = 1;
    if (dx || dz) {
      e.preventDefault();
      extendSelectedRoad(dx, dz);
      return;
    }
  }

  // clockwise compass so Q/E steps N→NE→E→… (not jumping to odd diagonals)
  const TURN_DIRS = [
    "north",
    "north-east",
    "east",
    "south-east",
    "south",
    "south-west",
    "west",
    "north-west",
  ];
  const available = selected.userData.dirs?.length ? selected.userData.dirs : DIRS;
  const dirs = TURN_DIRS.filter((d) => available.includes(d));
  if (!dirs.length) return;
  let idx = dirs.indexOf(selected.userData.dir);
  if (idx < 0) idx = 0;
  if (e.key === "q" || e.key === "Q") {
    idx = (idx - 1 + dirs.length) % dirs.length;
    setDirection(selected, dirs[idx]);
  } else if (
    (e.key === "e" || e.key === "E") &&
    !nearbyVehicle &&
    !nearbySkateboard
  ) {
    // rotate selection only when not in ride enter range
    idx = (idx + 1) % dirs.length;
    setDirection(selected, dirs[idx]);
  } else if (e.key === "Delete" || e.key === "Backspace") {
    inspDelete.click();
  }
});

function endPaletteDrag() {
  placing = null;
  dragGhost.classList.add("hidden");
  dragGhost.style.backgroundImage = "";
}

function startPaletteDrag(item, event) {
  placing = item;
  dragGhost.classList.remove("hidden");
  dragGhost.style.backgroundImage = `url("${item.thumbs[0]}")`;
  dragGhost.style.left = `${event.clientX}px`;
  dragGhost.style.top = `${event.clientY}px`;
  controls.enabled = false;
}

function bindThumbFallback(img, urls) {
  let i = 0;
  img.src = urls[0];
  img.onerror = () => {
    i += 1;
    if (i < urls.length) img.src = urls[i];
    else img.onerror = null;
  };
}

function renderPalette(root, groups, filterText) {
  root.innerHTML = "";
  const q = (filterText || "").trim().toLowerCase();
  for (const g of groups) {
    const items = q
      ? g.items.filter((it) => it.label.toLowerCase().includes(q) || g.key.includes(q))
      : g.items;
    if (!items.length) continue;
    const cat = document.createElement("div");
    cat.className = "cat";
    const head = document.createElement("button");
    head.type = "button";
    head.className = "cat-head";
    head.innerHTML = `<span>${g.label}</span><span>${items.length}</span>`;
    head.addEventListener("click", () => cat.classList.toggle("collapsed"));
    const grid = document.createElement("div");
    grid.className = "cat-grid";
    for (const item of items) {
      catalogItemById.set(item.id + ":" + item.path, item);
      const tile = document.createElement("div");
      tile.className = "tile";
      tile.draggable = true;
      tile.title = item.label;
      const img = document.createElement("img");
      img.alt = "";
      bindThumbFallback(img, item.thumbs);
      const span = document.createElement("span");
      span.textContent = item.label;
      tile.append(img, span);
      tile.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/plain", JSON.stringify({ id: item.id, path: item.path }));
        e.dataTransfer.effectAllowed = "copy";
        startPaletteDrag(item, e);
      });
      tile.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        // click-drag without HTML5 drag for canvas drop reliability
        e.preventDefault();
        startPaletteDrag(item, e);
        const move = (ev) => onPointerMove(ev);
        const up = async (ev) => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          controls.enabled = true;
          // if released over canvas
          const rect = renderer.domElement.getBoundingClientRect();
          const over =
            ev.clientX >= rect.left &&
            ev.clientX <= rect.right &&
            ev.clientY >= rect.top &&
            ev.clientY <= rect.bottom;
          if (over && placing) await onPointerUp(ev);
          else endPaletteDrag();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      });
      grid.appendChild(tile);
    }
    cat.append(head, grid);
    root.appendChild(cat);
  }
}

async function boot() {
  statusEl.textContent = "Katalog…";
  const catalog = await loadCatalog();
  renderPalette(
    document.getElementById("obj-cats"),
    groupByCat(catalog.objects, OBJ_CAT_ORDER, OBJ_CAT_LABEL),
    "",
  );
  renderPalette(
    document.getElementById("char-cats"),
    groupByCat(catalog.characters, null, null),
    "",
  );
  document.getElementById("obj-filter").addEventListener("input", (e) => {
    renderPalette(
      document.getElementById("obj-cats"),
      groupByCat(catalog.objects, OBJ_CAT_ORDER, OBJ_CAT_LABEL),
      e.target.value,
    );
  });
  document.getElementById("char-filter").addEventListener("input", (e) => {
    renderPalette(
      document.getElementById("char-cats"),
      groupByCat(catalog.characters, null, null),
      e.target.value,
    );
  });

  statusEl.textContent = "Oyuncu…";
  player = await new Player(scene, {
    x: 0,
    z: 200,
    syncDepth,
    collides: playerCollides,
    findVault: findVaultForPlayer,
    radius: 22,
    walkOnly: () => isRedLightScene(),
    moveScale: () => 1,
    inputLocked: () =>
      !!(
        isTennisMainSpectator() ||
        player?.mesh?.userData?.redLightDq ||
        player?.mesh?.userData?.redLightEliminating ||
        (redLightGame.active &&
          (player?.mesh?.userData?.redLightFinished ||
            player?.mesh?.userData?.redLightFinishing))
      ),
    positionLocked: () =>
      !!(
        isTennisMainSpectator() ||
        isTruthDarePositionLocked(player?.mesh) ||
        (player?.mesh?.userData?.campFireSeat &&
          player?.mesh?.userData?.formationSlot &&
          !player?.mesh?.userData?.formationMove)
      ),
  }).load();
  applyColDebugVisible(colDebugVisible);
  // player not in pickables editor list
  if (viewportMode === "9x16") {
    setCameraFollowEnabled(false);
    syncCameraRig(MAP_VIEW);
  } else {
    controls.target.set(player.mesh.position.x, 0, player.mesh.position.z);
    placeCamera(controls.target);
  }

  loadTrafficLaneZ();
  // Fresh session: no cast from a previous play (hard refresh / reopen)
  persistentParty = [];
  partySnapshotEnabled = false;
  try {
    localStorage.removeItem("skate_life_party_v1");
  } catch {
    /* */
  }

  // Always boot on street — empty cast until user adds characters this session
  try {
    sceneCatalog = await fetchSceneCatalog();
    renderSceneSlots();
    const hasStreet = sceneCatalog.some((s) => s.id === "street");
    if (hasStreet) {
      await loadNamedScene("street");
    } else {
      let localData = null;
      try {
        const raw = localStorage.getItem(SCENE_STORAGE_KEY);
        if (raw) localData = JSON.parse(raw);
      } catch {
        /* */
      }
      if (
        localData?.version === 1 &&
        Array.isArray(localData.objects) &&
        localData.objects.length
      ) {
        await loadScene(localData, { persist: false });
      }
    }
      } catch (err) {
    console.warn("scene restore", err);
  }

  initLiveBridgeUi();
  syncHelpTicker(activeSceneId);
  statusEl.textContent = "Hazır";
}

boot().catch((err) => {
  console.error(err);
  statusEl.textContent = "Hata: " + err.message;
});

function tickAnims(dt) {
  for (const obj of pickables) {
    const anim = obj.userData?.anim;
    if (!anim?.frames?.length) continue;
    anim.accum += dt;
    const step = 1 / (anim.fps || 3.5);
    let ended = false;
    while (anim.accum >= step) {
      anim.accum -= step;
      if (anim.once) {
        if (anim.frame < anim.frames.length - 1) anim.frame += 1;
        else {
          ended = true;
          break;
        }
      } else {
        anim.frame = (anim.frame + 1) % anim.frames.length;
      }
    }
    if (obj.userData.busy === "jump" && anim.once) {
      const u =
        anim.frames.length > 1 ? anim.frame / (anim.frames.length - 1) : 1;
      obj.userData.ollieU = u;
      const hop = obj.userData.skating ? 26 : 16;
      obj.position.y = Math.sin(Math.PI * u) * hop;
      if (obj.userData.skating) syncSkateboardUnderRider(obj);
    }
    const tex = anim.frames[anim.frame];
    if (obj.material.map !== tex) {
      obj.material.map = tex;
      obj.material.needsUpdate = true;
    }
    if (ended && obj.userData.busy === "jump") finishNpcJump(obj);
  }
}

const BALL_FRICTION = 2.8;
const BALL_BOUNCE = 0.55;
const BALL_KICK = 9.5;
const BALL_MAX_SPEED = 420;

function resolveBallVsSolid(ball, phy) {
  for (const obj of pickables) {
    if (!obj.userData?.solid) continue;
    const box = footprintOf(obj);
    if (!circleHitsAabb(ball.position.x, ball.position.z, phy.r, box)) continue;
    // push out of AABB + bounce velocity on dominant axis
    const dx = ball.position.x - box.x;
    const dz = ball.position.z - box.z;
    const px = box.hw + phy.r - Math.abs(dx);
    const pz = box.hd + phy.r - Math.abs(dz);
    if (px < pz) {
      ball.position.x += Math.sign(dx || 1) * px;
      phy.vx *= -BALL_BOUNCE;
    } else {
      ball.position.z += Math.sign(dz || 1) * pz;
      phy.vz *= -BALL_BOUNCE;
    }
  }
}

/** Closest boundary point + outward normal for a polygon. */
function closestPolyEdgeHit(px, pz, pts) {
  let bestD = Infinity;
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    const abx = bx - ax;
    const abz = bz - az;
    const ab2 = abx * abx + abz * abz || 1e-12;
    let t = ((px - ax) * abx + (pz - az) * abz) / ab2;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + abx * t;
    const qz = az + abz * t;
    const d = Math.hypot(px - qx, pz - qz);
    if (d >= bestD) continue;
    bestD = d;
    let nx = -(bz - az);
    let nz = bx - ax;
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;
    // Ensure outward: a step along normal from edge mid should leave the poly
    const mx = (ax + bx) * 0.5 + nx * 3;
    const mz = (az + bz) * 0.5 + nz * 3;
    if (pointInPoly(mx, mz, pts)) {
      nx = -nx;
      nz = -nz;
    }
    best = { qx, qz, nx, nz, d: bestD };
  }
  return best;
}

/** Keep balls inside walkZone — bounce off the boundary (street + red_light + tennis court). */
function resolveBallVsWalkZone(ball, phy) {
  if (!streetWalkActive()) return false;
  const pts = ensureStreetWalkZone().pts;
  if (!pts?.length) return false;
  const r = Math.max(6, phy.r || 10);
  const x = ball.position.x;
  const z = ball.position.z;
  const hit = closestPolyEdgeHit(x, z, pts);
  if (!hit) return false;
  let bounced = false;
  const inside = pointInPoly(x, z, pts);
  if (!inside || hit.d < r) {
    const inset = r + 1;
    ball.position.x = hit.qx - hit.nx * inset;
    ball.position.z = hit.qz - hit.nz * inset;
    // Reflect outward velocity component
    const vn = phy.vx * hit.nx + phy.vz * hit.nz;
    if (vn > 0) {
      phy.vx -= (1 + BALL_BOUNCE) * vn * hit.nx;
      phy.vz -= (1 + BALL_BOUNCE) * vn * hit.nz;
      bounced = true;
    }
  }
  return bounced;
}

/** Walk zone holds characters, loose skateboards, and the following pet. Catalog animals stay where placed. */
function clampActorsIntoWalkZone() {
  if (!streetWalkActive() && !(isTennisScene() && tennisPlayLinedUp)) return;
  // Main sits on A/B sideline as spectator — never yank into court walkZone
  const mainIsTennisFan =
    !!player?.mesh?.userData?.tennisFan || isTennisMainSpectator();
  if (
    player?.mesh &&
    player.mesh.visible !== false &&
    !occupiedVehicle &&
    dragging !== player.mesh &&
    !mainIsTennisFan
  ) {
    const r = player.radius || 22;
    const c = projectIntoWalkZone(
      player.mesh.position.x,
      player.mesh.position.z,
      r,
      player.mesh,
    );
    if (c.x !== player.mesh.position.x || c.z !== player.mesh.position.z) {
      player.mesh.position.x = c.x;
      player.mesh.position.z = c.z;
      player.syncRing?.(c.x, c.z);
      if (player.syncDepth) player.syncDepth(player.mesh);
    }
  }
  // Driven vehicle stays inside walk/col zone (same rule as on-foot)
  if (occupiedVehicle && dragging !== occupiedVehicle) {
    const veh = occupiedVehicle;
    const box = footprintOf(veh);
    const r = Math.max(box.hw, box.hd) * 0.55;
    const c = projectIntoWalkZone(veh.position.x, veh.position.z, r, player?.mesh);
    if (c.x !== veh.position.x || c.z !== veh.position.z) {
      veh.position.x = c.x;
      veh.position.z = c.z;
      if (player?.mesh) {
        player.mesh.position.x = c.x;
        player.mesh.position.z = c.z;
      }
      syncDepth(veh);
    }
  }
  for (const obj of pickables) {
    if (obj === player?.mesh) continue;
    if (obj.visible === false) continue;
    if (dragging === obj) continue; // free editor move
    const isChar = obj.userData?.kind === "character";
    const isCompanion = !!obj.userData?.companion;
    const isBoard =
      isSkateboardObj(obj) && !obj.userData?.rider && obj !== occupiedSkateboard;
    const isDriven =
      isVehicleObj(obj) &&
      (!!obj.userData?.driver || obj === occupiedVehicle);
    if (!isChar && !isCompanion && !isDriven && !isBoard) continue;
    if (obj.userData?.formationMove) continue;
    if (obj.userData?.tennisFan) continue; // sideline outside court
    if (obj === occupiedVehicle) continue; // handled above
    const r = isCompanion
      ? PET_COL_RADIUS
      : isBoard
        ? 16
        : isDriven
          ? Math.max(footprintOf(obj).hw, footprintOf(obj).hd) * 0.55
          : NPC_WALK_RADIUS;
    const c = projectIntoWalkZone(obj.position.x, obj.position.z, r, obj);
    if (c.x !== obj.position.x || c.z !== obj.position.z) {
      obj.position.x = c.x;
      obj.position.z = c.z;
      syncDepth(obj);
      if (obj === companion) syncPetColRing();
    }
  }
}

/** Kick balls from Main + cast (other players) — same feet collision. */
function kickBallsFromActors() {
  const actors = [];
  if (player?.mesh && !player.driving && player.mesh.visible !== false) {
    actors.push({
      x: player.mesh.position.x,
      z: player.mesh.position.z + FEET_NUDGE_Z,
      r: player.radius || 22,
      vx: player.vx || 0,
      vz: player.vz || 0,
      team: player.mesh.userData?.tennisTeam || null,
    });
  }
  for (const obj of pickables) {
    if (obj.userData?.kind !== "character") continue;
    if (obj.visible === false || obj.userData?.driving) continue;
    const dx = obj.userData._moveDx || 0;
    const dz = obj.userData._moveDz || 0;
    // Approximate velocity from last script step (units/frame → /sec ~ *60)
    actors.push({
      x: obj.position.x,
      z: obj.position.z + FEET_NUDGE_Z,
      r: NPC_WALK_RADIUS,
      vx: dx * 60,
      vz: dz * 60,
      team: obj.userData?.tennisTeam || null,
    });
    obj.userData._moveDx = 0;
    obj.userData._moveDz = 0;
  }
  for (const a of actors) {
    for (const ball of pickables) {
      const phy = ball.userData?.physics;
      if (!ball.userData?.ball || !phy) continue;
      // Tennis rally uses aimed aerial hits — no foot-shove
      if (
        ball.userData?.tennisBall &&
        isTennisScene() &&
        (tennisPlayLinedUp || tennisMatchEnding)
      ) {
        continue;
      }
      const dx = ball.position.x - a.x;
      const dz = ball.position.z - a.z;
      const dist = Math.hypot(dx, dz) || 0.0001;
      const minDist = a.r + phy.r;
      if (dist >= minDist) continue;
      const push = (minDist - dist) / dist;
      ball.position.x += dx * push;
      ball.position.z += dz * push;
      const nx = dx / dist;
      const nz = dz / dist;
      const move = Math.hypot(a.vx, a.vz);
      const impulse = BALL_KICK * (0.35 + move * 18);
      phy.vx += nx * impulse + a.vx * 28;
      phy.vz += nz * impulse + a.vz * 28;
    }
  }
}

function tickBallPhysics(dt) {
  kickBallsFromActors();
  const damp = Math.exp(-BALL_FRICTION * dt);
  for (const ball of pickables) {
    const phy = ball.userData?.physics;
    if (!ball.userData?.ball || !phy) continue;
    if (ball.userData.footballBall && isFootballScene()) continue;
    const tennisAir =
      !!ball.userData?.tennisBall &&
      isTennisScene() &&
      (tennisPlayLinedUp || tennisMatchEnding);
    if (phy.vy == null) phy.vy = 0;

    // Point scored — keep ball frozen where it died until serve reset
    if (tennisAir && tennisRally.pointDead) {
      phy.vx = 0;
      phy.vz = 0;
      phy.vy = 0;
      phy.tennisArc = null;
      ball.position.y = 0;
      syncDepth(ball);
      continue;
    }

    let sp = Math.hypot(phy.vx, phy.vz);
    if (sp > BALL_MAX_SPEED) {
      phy.vx = (phy.vx / sp) * BALL_MAX_SPEED;
      phy.vz = (phy.vz / sp) * BALL_MAX_SPEED;
      sp = BALL_MAX_SPEED;
    }

    let groundHit = false;
    if (tennisAir && phy.tennisArc) {
      // Scripted lob: slow/fast travel time independent of peak height
      const arc = phy.tennisArc;
      arc.t += dt;
      const u = Math.min(1, arc.t / Math.max(0.05, arc.T));
      ball.position.x = arc.x0 + (arc.x1 - arc.x0) * u;
      ball.position.z = arc.z0 + (arc.z1 - arc.z0) * u;
      ball.position.y = 4 * arc.peak * u * (1 - u);
      phy.vx = (arc.x1 - arc.x0) / arc.T;
      phy.vz = (arc.z1 - arc.z0) / arc.T;
      if (u >= 1) {
        phy.tennisArc = null;
        ball.position.x = arc.x1;
        ball.position.z = arc.z1;
        ball.position.y = 0;
        groundHit = true;
        // 1st bounce ≈ flight peak (80); 2nd bounce = half (40)
        const hop1 = Math.max(40, arc.peak || 80);
        phy.tennisHopPeak = hop1;
        phy.tennisHopStage = 1;
        phy.vy = Math.sqrt(2 * TENNIS_GRAVITY * hop1);
        phy.vx *= 0.45;
        phy.vz *= 0.45;
      }
    } else if (tennisAir) {
      ball.position.x += phy.vx * dt;
      ball.position.z += phy.vz * dt;
      phy.vy -= TENNIS_GRAVITY * dt;
      ball.position.y = (ball.position.y || 0) + phy.vy * dt;
      if (ball.position.y <= 0) {
        ball.position.y = 0;
        if (phy.vy < -18) {
          groundHit = true;
          phy.vx *= 0.82;
          phy.vz *= 0.82;
          if (phy.tennisHopStage === 1) {
            // 2nd bounce = half of 1st hop height (clearly visible)
            const hop2 = (phy.tennisHopPeak || 24) * 0.5;
            phy.vy = Math.sqrt(2 * TENNIS_GRAVITY * hop2);
            phy.tennisHopStage = 2;
          } else {
            phy.vy = -phy.vy * TENNIS_BOUNCE_REST;
            phy.tennisHopStage = 0;
            if (Math.abs(phy.vy) < 28) phy.vy = 0;
          }
        } else {
          phy.vy = 0;
          phy.vx *= damp;
          phy.vz *= damp;
        }
      }
    } else {
      ball.position.x += phy.vx * dt;
      ball.position.z += phy.vz * dt;
      ball.position.y = 0;
      phy.vy = 0;
      phy.vx *= damp;
      phy.vz *= damp;
    }

    if (Math.abs(phy.vx) < 1 && Math.abs(phy.vz) < 1 && (ball.position.y || 0) < 1) {
      phy.vx = 0;
      phy.vz = 0;
    }
    resolveBallVsSolid(ball, phy);
    const wallBounced = !!resolveBallVsWalkZone(ball, phy);
    if (ball.userData?.tennisBall) {
      tickTennisBallRules(ball, phy, wallBounced, groundHit);
    }
    // ball ↔ ball
    for (const other of pickables) {
      if (other === ball || !other.userData?.ball) continue;
      const op = other.userData.physics;
      if (!op) continue;
      const dx = ball.position.x - other.position.x;
      const dz = ball.position.z - other.position.z;
      const dist = Math.hypot(dx, dz) || 0.0001;
      const min = phy.r + op.r;
      if (dist >= min) continue;
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = (min - dist) * 0.5;
      ball.position.x += nx * overlap;
      ball.position.z += nz * overlap;
      other.position.x -= nx * overlap;
      other.position.z -= nz * overlap;
      const dvx = phy.vx - op.vx;
      const dvz = phy.vz - op.vz;
      const impact = dvx * nx + dvz * nz;
      if (impact > 0) continue;
      const j = impact * 0.9;
      phy.vx -= j * nx;
      phy.vz -= j * nz;
      op.vx += j * nx;
      op.vz += j * nz;
      syncDepth(other);
    }
    // light spin: cycle facing with speed (fire-and-forget)
    if (sp > 40 && ball.userData.dirs?.length > 1 && !ball.userData._spinBusy) {
      ball.userData._spinAcc = (ball.userData._spinAcc || 0) + sp * dt * 0.015;
      if (ball.userData._spinAcc >= 1) {
        ball.userData._spinAcc = 0;
        const dirs = ball.userData.dirs;
        let i = dirs.indexOf(ball.userData.dir);
        if (i < 0) i = 0;
        const next = dirs[(i + 1) % dirs.length];
        if (next !== ball.userData.dir) {
          ball.userData._spinBusy = true;
          setDirection(ball, next).finally(() => {
            ball.userData._spinBusy = false;
          });
        }
      }
    }
    syncDepth(ball);
  }
}

function updateVehiclePrompt() {
  if (!player?.mesh) return;
  if (occupiedVehicle) {
    nearbyVehicle = null;
    nearbySkateboard = null;
    showPromptAbove(occupiedVehicle, "in", "/Stop");
    if (statusEl && !statusEl.dataset.busy) statusEl.textContent = "E veya /stop · İn";
    return;
  }
  if (player.skating && occupiedSkateboard) {
    nearbyVehicle = null;
    nearbySkateboard = null;
    showPromptAbove(occupiedSkateboard, "in", "/Stop");
    if (statusEl && !statusEl.dataset.busy) statusEl.textContent = "E veya /stop · İn";
    return;
  }
  const p = player.mesh.position;
  nearbySkateboard = nearestSkateboard(p.x, p.z);
  nearbyVehicle = nearestVehicle(p.x, p.z);
  // prefer skateboard if both in range
  if (nearbySkateboard) {
    showPromptAbove(nearbySkateboard, "bin", "/E");
    if (statusEl && !statusEl.dataset.busy) statusEl.textContent = "E veya /e · Kaykaya bin";
  } else if (nearbyVehicle) {
    showPromptAbove(nearbyVehicle, "bin", "/E");
    if (statusEl && !statusEl.dataset.busy) statusEl.textContent = "E veya /e · Bin";
  } else {
    hidePrompt();
    if (
      statusEl &&
      !statusEl.dataset.busy &&
      (statusEl.textContent.startsWith("E ·") || statusEl.textContent.startsWith("E veya"))
    ) {
      statusEl.textContent = "Hazır";
    }
  }
}

/** Soft circular see-through around the player on building sprites (not the whole building). */
const BUILDING_CUT_RADIUS_PX = 118;
const BUILDING_CUT_OPACITY = 0.1;
const _cutScreen = new THREE.Vector3();

function patchBuildingSeeThrough(mat) {
  if (!mat || mat.userData.seeThroughPatched) return;
  mat.userData.seeThroughPatched = true;
  mat.transparent = true;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPlayerScreen = { value: new THREE.Vector2(-9999, -9999) };
    shader.uniforms.uCutRadius = { value: BUILDING_CUT_RADIUS_PX };
    shader.uniforms.uCutEnabled = { value: 0 };
    shader.uniforms.uCutOpacity = { value: BUILDING_CUT_OPACITY };
    mat.userData.seeThrough = shader.uniforms;

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "void main() {",
        `uniform vec2 uPlayerScreen;
uniform float uCutRadius;
uniform float uCutEnabled;
uniform float uCutOpacity;
void main() {`,
      )
      .replace(
        "#include <alphatest_fragment>",
        `if (uCutEnabled > 0.5) {
	float cutD = distance(gl_FragCoord.xy, uPlayerScreen);
	float cutM = smoothstep(uCutRadius * 0.42, uCutRadius, cutD);
	diffuseColor.a *= mix(uCutOpacity, 1.0, cutM);
}
#include <alphatest_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => "buildingSeeThrough";
  mat.needsUpdate = true;
}

function isFlatCourtBuilding(path) {
  return /basketballcourt|tenniscourt|footballfield|footballstadium|soccer|playground/i.test(
    path || "",
  );
}

function tickBuildingOcclusion() {
  if (!player?.mesh) return;
  // red_light / football / tennis: actors on top of court — no facade cutout halo
  if (isRedLightScene() || isPlayfieldScene()) {
    for (const obj of pickables) {
      const u = obj.material?.userData?.seeThrough;
      if (u) u.uCutEnabled.value = 0;
    }
    return;
  }
  const focus = occupiedVehicle || player.mesh;
  const px = focus.position.x;
  const pz = focus.position.z;

  // Circle centered near character torso in screen space
  _cutScreen.copy(focus.position);
  const focusH = focus.scale?.y || player.mesh.scale?.y || 96;
  _cutScreen.y += focusH * 0.42;
  _cutScreen.project(camera);
  const bufW = renderer.domElement.width;
  const bufH = renderer.domElement.height;
  const sx = (_cutScreen.x * 0.5 + 0.5) * bufW;
  const sy = (_cutScreen.y * 0.5 + 0.5) * bufH;
  const radius = BUILDING_CUT_RADIUS_PX * renderer.getPixelRatio();

  for (const obj of pickables) {
    const d = obj.userData;
    if (!d || d.layer === "ground") continue;
    if (!/\/buildings\//i.test(d.path || "")) continue;
    // Courts are floor art, not facades — skip see-through hole
    if (isFlatCourtBuilding(d.path)) {
      const uOff = obj.material?.userData?.seeThrough;
      if (uOff) uOff.uCutEnabled.value = 0;
      continue;
    }
    const mat = obj.material;
    if (!mat) continue;
    if (!mat.userData.seeThroughPatched) patchBuildingSeeThrough(mat);
    const u = mat.userData.seeThrough;
    if (!u) continue;

    // Keep material fully opaque; only the circular hole opens when behind the facade
    mat.opacity = 1;

    const w = (d.w || 64) * (d.scale || 1);
    const h = (d.h || 64) * (d.scale || 1);
    const bx = obj.position.x;
    const bz = obj.position.z;
    const behind =
      Math.abs(px - bx) < w * 0.45 && pz < bz - 4 && pz > bz - h * 0.6;

    u.uCutEnabled.value = behind ? 1 : 0;
    u.uPlayerScreen.value.set(sx, sy);
    u.uCutRadius.value = radius;
    u.uCutOpacity.value = BUILDING_CUT_OPACITY;
    mat.alphaTest = behind ? 0.02 : 0.05;
    d._occluding = behind;
  }
}

const FB_WIN = 3;
const FB_FORM_A = [
  { role: "gk", fx: 0.1, fy: 0.5 },
  { role: "def", fx: 0.24, fy: 0.22 },
  { role: "def", fx: 0.24, fy: 0.5 },
  { role: "def", fx: 0.24, fy: 0.78 },
  { role: "mid", fx: 0.4, fy: 0.28 },
  { role: "mid", fx: 0.4, fy: 0.5 },
  { role: "mid", fx: 0.4, fy: 0.72 },
  { role: "fwd", fx: 0.56, fy: 0.38 },
  { role: "fwd", fx: 0.56, fy: 0.62 },
];
const footballMatch = {
  active: false,
  scoreA: 0,
  scoreB: 0,
  hardTeam: null,
  runUntil: { a: 0, b: 0 },
  kickAt: new WeakMap(),
};

function footballPitchObj() {
  return (
    pickables.find((o) => /footballpitch/i.test(o.userData?.path || "")) || null
  );
}

/** Sprite pixels face the camera; screen-up is not world Z. */
function footballSpriteZScale() {
  return Math.hypot(CAM_OFFSET.y, CAM_OFFSET.z) / CAM_OFFSET.y;
}

function footballPitchRect() {
  const obj = footballPitchObj();
  if (!obj) return null;
  const d = obj.userData || {};
  const w = (d.w || 256) * (d.scale || 1);
  const h = (d.h || 256) * (d.scale || 1);
  const zScale = footballSpriteZScale();
  const xLeft = obj.position.x - w / 2;
  // Image bottom sits on the sprite anchor; image top is further north.
  const zOfFy = (fy) => obj.position.z - (1 - fy) * h * zScale;
  // Texture is wide and short. Goals are the left and right ends.
  const imgW = d.w || 256;
  const imgH = d.h || 96;
  const minX = xLeft + (8 / imgW) * w;
  const maxX = xLeft + (247 / imgW) * w;
  const minZ = zOfFy(6 / imgH);
  const maxZ = zOfFy(89 / imgH);
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    mouth0: zOfFy(30 / imgH),
    mouth1: zOfFy(65 / imgH),
    obj,
  };
}

function footballWorld(fx, fy) {
  const r = footballPitchRect();
  if (!r) return { x: 0, z: 200 };
  return {
    x: r.minX + fx * (r.maxX - r.minX),
    z: r.minZ + fy * (r.maxZ - r.minZ),
  };
}

function clampFootball(x, z, pad = 12) {
  const r = footballPitchRect();
  if (!r) return { x, z };
  return {
    x: Math.min(r.maxX - pad, Math.max(r.minX + pad, x)),
    z: Math.min(r.maxZ - pad, Math.max(r.minZ + pad, z)),
  };
}

function findFootballBall() {
  return pickables.find((o) => o.userData?.footballBall) || null;
}

function footballRoster() {
  const list = [];
  if (player?.mesh) list.push(player.mesh);
  for (const o of listPartyCharacters()) {
    if (o !== player?.mesh) list.push(o);
  }
  for (const o of pickables) {
    if (o.userData?.kind !== "character") continue;
    if (o.userData?.companion) continue;
    if (!list.includes(o)) list.push(o);
  }
  return list;
}

function assignFootballSlot(obj, team, slot) {
  const p = footballWorld(slot.fx, slot.fy);
  const face = team === "a" ? "east" : "west";
  obj.position.set(p.x, 0, p.z);
  obj.visible = true;
  obj.userData.footballTeam = team;
  obj.userData.footballRole = slot.role;
  obj.userData.footballFx = slot.fx;
  obj.userData.footballFy = slot.fy;
  obj.userData.footballFan = false;
  obj.userData.formationSlot = null;
  obj.userData.formationMove = false;
  obj.userData.dir = face;
  applyFacing(obj, face);
  if (obj === player?.mesh) {
    player.facing = face;
    player.syncRing?.(p.x, p.z);
  }
  syncDepth(obj);
}

function placeFootballFans(fans) {
  const r = footballPitchRect();
  if (!r) return;
  const cols = 8;
  const span = r.maxX - r.minX;
  fans.forEach((obj, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    obj.position.set(
      r.minX + ((col + 0.5) * span) / cols,
      0,
      r.maxZ + 52 + row * 34,
    );
    obj.visible = true;
    obj.userData.footballFan = true;
    obj.userData.footballTeam = i % 2 === 0 ? "a" : "b";
    obj.userData.footballRole = null;
    obj.userData.formationSlot = null;
    obj.userData.formationMove = false;
    obj.userData.dir = "north";
    applyFacing(obj, "north");
    syncDepth(obj);
  });
}

async function ensureFootballBall() {
  let ball = findFootballBall();
  if (!ball) {
    const item = findFootballBallItem();
    const c = footballWorld(0.5, 0.5);
    if (!item) return null;
    ball = await spawnItem(item, c.x, c.z, {
      dir: "south",
      exactPos: true,
      recordUndo: false,
      select: false,
      playEntrance: false,
    });
  }
  if (!ball) return null;
  const c = footballWorld(0.5, 0.5);
  ball.position.set(c.x, 0, c.z);
  ball.userData.footballBall = true;
  ball.userData.ball = true;
  ball.userData.physics = { vx: 0, vz: 0, vy: 0, r: 10 };
  syncDepth(ball);
  return ball;
}

async function startFootballPlay() {
  if (!isFootballScene()) return;
  if (!footballPitchRect()) {
    statusEl.textContent = "Futbol sahası sahnede yok";
    return;
  }
  const catalog = crowdCharacterCatalog();
  const roster = footballRoster();
  let guard = 0;
  while (roster.length < 26 && catalog.length && guard++ < 30) {
    const item = catalog[roster.length % catalog.length];
    const spot = footballWorld(0.5, 0.5);
    const obj = await spawnItem(item, spot.x, spot.z, {
      dir: "east",
      exactPos: true,
      recordUndo: false,
      select: false,
      playEntrance: false,
    });
    if (!obj) break;
    obj.userData.partyMember = true;
    obj.userData.crowdExtra = true;
    roster.push(obj);
  }
  const players = roster.slice(0, 18);
  const fans = roster.slice(18);
  players.forEach((obj, i) => {
    const team = i < 9 ? "a" : "b";
    const slotA = FB_FORM_A[i % 9];
    const slot =
      team === "a"
        ? slotA
        : { role: slotA.role, fx: 1 - slotA.fx, fy: slotA.fy };
    assignFootballSlot(obj, team, slot);
  });
  placeFootballFans(fans);
  await ensureFootballBall();
  footballMatch.active = true;
  footballMatch.scoreA = 0;
  footballMatch.scoreB = 0;
  footballMatch.hardTeam = null;
  footballMatch.runUntil.a = 0;
  footballMatch.runUntil.b = 0;
  syncTennisLiveSimUi();
  statusEl.textContent = `Futbol · 9-9 · ${players.length} oyuncu · ${fans.length} izleyici · /play`;
}

function footballScore(team) {
  if (team === "a") footballMatch.scoreA += 1;
  else footballMatch.scoreB += 1;
  const ball = findFootballBall();
  if (ball) {
    const c = footballWorld(0.5, 0.5);
    ball.position.set(c.x, 0, c.z);
    ball.userData.physics.vx = 0;
    ball.userData.physics.vz = 0;
  }
  const done =
    footballMatch.scoreA >= FB_WIN || footballMatch.scoreB >= FB_WIN;
  if (done) {
    footballMatch.active = false;
    const winner = footballMatch.scoreA > footballMatch.scoreB ? "A" : "B";
    statusEl.textContent = `Gol · ${footballMatch.scoreA}-${footballMatch.scoreB} · ${winner} kazandı`;
    return;
  }
  statusEl.textContent = `Gol · ${footballMatch.scoreA}-${footballMatch.scoreB}`;
}

function footballFanBubbles(team, gift) {
  let n = 0;
  for (const o of pickables) {
    if (!o.userData?.footballFan || o.userData.footballTeam !== team) continue;
    speakAs(o, gift ? "🎁" : "❤", {
      react: true,
      success: !!gift,
      holdMs: 1600,
    });
    if (++n >= 4) break;
  }
}

function simulateFootballLive(kind) {
  if (!isFootballScene()) return;
  if (kind === "reset") {
    footballMatch.runUntil.a = 0;
    footballMatch.runUntil.b = 0;
    footballMatch.hardTeam = null;
    statusEl.textContent = "Futbol like/hediye sıfır";
    return;
  }
  if (!footballMatch.active) {
    statusEl.textContent = "Like/hediye · önce /play";
    return;
  }
  const team = kind.endsWith("-a") ? "a" : kind.endsWith("-b") ? "b" : null;
  if (!team) return;
  const label = team.toUpperCase();
  if (kind.startsWith("like-")) {
    footballMatch.runUntil[team] = performance.now() + 2800;
    footballFanBubbles(team, false);
    statusEl.textContent = `Like → Takım ${label} hızlandı`;
  } else if (kind.startsWith("gift-")) {
    footballMatch.hardTeam = team;
    footballMatch.runUntil[team] = performance.now() + 2200;
    footballFanBubbles(team, true);
    statusEl.textContent = `Hediye → Takım ${label} sert vuruş`;
  }
}

function tickFootballMatch(dt) {
  if (!isFootballScene()) return;
  const rect = footballPitchRect();
  if (!rect) return;
  const actors = footballRoster().filter((o) => !o.userData?.footballFan);
  if (!footballMatch.active) {
    for (const o of actors) {
      const c = clampFootball(o.position.x, o.position.z, 14);
      o.position.x = c.x;
      o.position.z = c.z;
    }
    return;
  }
  const ball = findFootballBall();
  if (!ball?.userData?.physics) return;
  const phy = ball.userData.physics;
  const inMouth = ball.position.z > rect.mouth0 && ball.position.z < rect.mouth1;
  if (inMouth && ball.position.x <= rect.minX + 8) {
    footballScore("b");
    return;
  }
  if (inMouth && ball.position.x >= rect.maxX - 8) {
    footballScore("a");
    return;
  }
  phy.vx *= Math.exp(-1.6 * dt);
  phy.vz *= Math.exp(-1.6 * dt);
  ball.position.x += phy.vx * dt;
  ball.position.z += phy.vz * dt;
  const beforeX = ball.position.x;
  const beforeZ = ball.position.z;
  const bc = clampFootball(beforeX, beforeZ, 8);
  if (bc.x !== beforeX) phy.vx *= -0.35;
  if (bc.z !== beforeZ) phy.vz *= -0.35;
  ball.position.x = bc.x;
  ball.position.z = bc.z;
  syncDepth(ball);

  const now = performance.now();
  for (const team of ["a", "b"]) {
    const side = actors.filter((o) => o.userData?.footballTeam === team);
    if (!side.length) continue;
    let chaser = null;
    let best = Infinity;
    for (const o of side) {
      if (o.userData.footballRole === "gk") continue;
      const d = Math.hypot(o.position.x - ball.position.x, o.position.z - ball.position.z);
      if (d < best) {
        best = d;
        chaser = o;
      }
    }
    if (!chaser) chaser = side[0];
    const fast = now < (footballMatch.runUntil[team] || 0);
    const speed = fast ? 170 : 80;
    for (const o of side) {
      let tx;
      let tz;
      if (o === chaser) {
        tx = ball.position.x;
        tz = ball.position.z;
        const dist = Math.hypot(o.position.x - tx, o.position.z - tz);
        if (dist < 28) {
          const last = footballMatch.kickAt.get(o) || 0;
          if (now - last > 450) {
            footballMatch.kickAt.set(o, now);
            const hard = footballMatch.hardTeam === team;
            if (hard) footballMatch.hardTeam = null;
            const goal = footballWorld(team === "a" ? 0.98 : 0.02, 0.5);
            let dx = goal.x - ball.position.x;
            let dz = goal.z - ball.position.z;
            const len = Math.hypot(dx, dz) || 1;
            const sp = hard ? 340 : 160;
            phy.vx = (dx / len) * sp;
            phy.vz = (dz / len) * sp;
          }
        }
      } else if (o.userData.footballRole === "gk") {
        tx = footballWorld(team === "a" ? 0.1 : 0.9, 0.5).x;
        tz = Math.min(rect.mouth1 - 6, Math.max(rect.mouth0 + 6, ball.position.z));
      } else {
        tx = footballWorld(o.userData.footballFx ?? 0.5, o.userData.footballFy ?? 0.5).x;
        tz = footballWorld(o.userData.footballFx ?? 0.5, o.userData.footballFy ?? 0.5).z;
      }
      const dx = tx - o.position.x;
      const dz = tz - o.position.z;
      const dist = Math.hypot(dx, dz) || 1;
      const step = Math.min(dist, speed * dt);
      const c = clampFootball(
        o.position.x + (dx / dist) * step,
        o.position.z + (dz / dist) * step,
        12,
      );
      o.position.x = c.x;
      o.position.z = c.z;
      const face = dirFromVector(dx, dz);
      if (face && face !== o.userData.dir) {
        o.userData.dir = face;
        applyFacing(o, face);
      }
      if (o === player?.mesh) player.syncRing?.(c.x, c.z);
      syncDepth(o);
    }
  }
}

function tick(now) {
  // OBS browser frames are often late. Step in small slices so the ball
  // and the swing window stay on the same clock instead of skipping the hit.
  const raw = Math.min(0.5, Math.max(0, (now - lastTs) / 1000));
  lastTs = now;
  const step = 1 / 30;
  let left = raw > 0 ? raw : step;
  let slices = 0;
  let dt = step;
  while (left > 0.0001 && slices < 15) {
    dt = Math.min(step, left);
    left -= dt;
    slices += 1;
    gameNow += dt * 1000;
    stepSimulation(dt);
  }
  presentFrame();
}

let lastDriven = 0;
function drive(now) {
  if (now - lastDriven < 12) return;
  lastDriven = now;
  tick(now);
}
function onRaf(now) {
  requestAnimationFrame(onRaf);
  drive(now);
}
requestAnimationFrame(onRaf);
// OBS's browser source often stops animation frames, so the court players
// freeze and never swing. This keeps them walking and hitting.
setInterval(() => drive(performance.now()), 40);

function stepSimulation(dt) {
  tickAnims(dt);
  tickNpcScriptMove(dt);
  tickTennisGiftHitFx(dt);
  tickRedLightGame(dt);
  tickCharacterSeparation(dt);
  tickTraffic(dt);
  tickCampBoats(dt);
  // Keep characters / pets / balls above rooms/courts after moves
  for (const obj of pickables) {
    if (isForegroundActor(obj) || isPlayfieldTopLayer(obj)) syncDepth(obj);
  }
  if (player) {
    if (occupiedVehicle) driveVehicle(dt);
    else player.update(dt);
    if (player.skating) syncSkateboardUnderPlayer();
    tickCompanions(dt);
    // Ball bounce/score before AI so 2nd bounce can't be scooped after the fact
    tickBallPhysics(dt);
    tickTennisNpcAi(dt);
    tickFootballMatch(dt);
    clampActorsIntoWalkZone();
    tickBuildingOcclusion();
    if (!dragging && !placing) {
      const fbBall = footballMatch.active ? findFootballBall() : null;
      if (fbBall) {
        const p = fbBall.position;
        const t = 1 - Math.pow(0.0008, dt);
        controls.target.x += (p.x - controls.target.x) * t;
        controls.target.z += (p.z - controls.target.z) * t;
        camera.position.x = controls.target.x + CAM_OFFSET.x;
        camera.position.y = controls.target.y + CAM_OFFSET.y;
        camera.position.z = controls.target.z + CAM_OFFSET.z;
      } else if (viewportMode === "9x16") {
        // Keep the map frame fixed — do not center on the character
        syncCameraRig(MAP_VIEW);
      } else {
        const p = occupiedVehicle ? occupiedVehicle.position : player.mesh.position;
      const t = 1 - Math.pow(0.0008, dt);
      controls.target.x += (p.x - controls.target.x) * t;
      controls.target.z += (p.z - controls.target.z) * t;
      camera.position.x = controls.target.x + CAM_OFFSET.x;
      camera.position.y = controls.target.y + CAM_OFFSET.y;
      camera.position.z = controls.target.z + CAM_OFFSET.z;
    }
  }
  }
}

function presentFrame() {
  if (viewportMode !== "9x16") controls.update();
  updateVehiclePrompt();
  updateStaminaBar();
  syncWorldLabels();
  drawCampDarken();
  renderer.render(scene, camera);
}
