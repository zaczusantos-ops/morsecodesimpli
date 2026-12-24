/**
 * sync-adapter.js
 * Camada unificada de sincronização multi-câmera e multi-central:
 * - Usa Firebase Realtime Database (SDK Modular v13.5.1 via CDN) quando configurado.
 * - Usa BroadcastChannel + localStorage ("Modo Demo Local") quando `firebaseConfig`
 *   estiver vazio/placeholder ou quando `?demo=1` for informado na URL.
 */

import { firebaseConfig } from "./firebase-config.js";

const FIREBASE_SDK_VERSION = "13.5.1";
const FIREBASE_APP_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`;
const FIREBASE_DB_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-database.js`;

const MAX_MESSAGE_LENGTH = 240;
const MAX_STORED_MESSAGES = 60;
const MAX_CAM_NAME_LENGTH = 48;
const MAX_OBS_SCENE_LENGTH = 80;
const MAX_STATION_NAME_LENGTH = 40;
const DEMO_HEARTBEAT_MS = 2000;
const DEMO_PRESENCE_TTL_MS = 6000;

export function sanitizeRoomId(rawInput) {
  const cleaned = String(rawInput || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

  return cleaned.length < 2 ? "culto-principal" : cleaned;
}

export function sanitizeCamId(rawInput) {
  const cleaned = String(rawInput || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

  return cleaned.length < 2 ? "" : cleaned;
}

export function sanitizeName(rawInput, fallback = "Sem nome", maxLen = MAX_CAM_NAME_LENGTH) {
  const trimmed = String(rawInput || "").trim().slice(0, maxLen);
  return trimmed || fallback;
}

export function isDemoModeForced() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("demo") === "1";
  } catch (_) {
    return false;
  }
}

export function isFirebaseConfigured(config = firebaseConfig) {
  if (!config || typeof config !== "object") return false;
  const required = ["apiKey", "databaseURL", "projectId"];
  const placeholders = [
    "cole_sua", "seu_projeto", "your_", "replace_", "example", "placeholder", "000000000000"
  ];
  for (const key of required) {
    const val = String(config[key] || "").trim();
    if (!val) return false;
    const lower = val.toLowerCase();
    if (placeholders.some((p) => lower.includes(p))) return false;
  }
  return String(config.databaseURL).trim().startsWith("https://");
}

export function shouldUseDemoMode() {
  return isDemoModeForced() || !isFirebaseConfigured(firebaseConfig);
}

export function getDefaultCameras() {
  return {
    "cam-1": {
      id: "cam-1",
      name: "Câmera Principal",
      order: 0,
      obsSceneName: "",
      status: "live",
      requestingCut: false,
      requestAt: 0
    },
    "cam-2": {
      id: "cam-2",
      name: "Câmera de Corte",
      order: 1,
      obsSceneName: "",
      status: "standby",
      requestingCut: false,
      requestAt: 0
    }
  };
}

function getDefaultState() {
  return {
    activeCamId: "cam-1",
    syncMode: "manual",
    updatedAt: Date.now(),
    updatedBy: "Central"
  };
}

function generateId(prefix = "id") {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function normalizeCameraList(camerasMap) {
  if (!camerasMap || typeof camerasMap !== "object") return [];
  return Object.entries(camerasMap)
    .map(([key, cam]) => ({
      id: sanitizeCamId(cam?.id || key) || key,
      name: sanitizeName(cam?.name, key, MAX_CAM_NAME_LENGTH),
      order: Number.isFinite(Number(cam?.order)) ? Number(cam.order) : 99,
      obsSceneName: String(cam?.obsSceneName || "").trim().slice(0, MAX_OBS_SCENE_LENGTH),
      status: cam?.status === "live" ? "live" : "standby",
      requestingCut: cam?.requestingCut === true,
      requestAt: Number(cam?.requestAt) || 0
    }))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "pt-BR"));
}

function generateNextCamId(existingCameras) {
  let maxNum = 0;
  for (const key of Object.keys(existingCameras || {})) {
    const match = /^cam-(\d+)$/.exec(key);
    if (match) {
      maxNum = Math.max(maxNum, Number(match[1]));
    }
  }
  let candidate = `cam-${maxNum + 1}`;
  while (existingCameras && existingCameras[candidate]) {
    maxNum += 1;
    candidate = `cam-${maxNum + 1}`;
  }
  return candidate;
}

function normalizeMessage(childKey, val) {
  if (!val || typeof val.text !== "string") return null;
  const legacySender = val.sender === "corte" ? "corte" : val.sender === "transmissao" ? "transmissao" : null;
  const senderRole = val.senderRole
    ? (val.senderRole === "cam" ? "cam" : "station")
    : (legacySender === "corte" ? "cam" : "station");
  const fallbackName = senderRole === "cam"
    ? (legacySender === "corte" ? "Câmera de Corte" : "Câmera")
    : (legacySender === "transmissao" ? "Transmissão" : "Central");
  const fallbackId = senderRole === "cam"
    ? (legacySender === "corte" ? "cam-2" : "cam")
    : (legacySender === "transmissao" ? "transmissao" : "station");
  return {
    id: String(val.id || childKey),
    senderId: String(val.senderId || fallbackId).slice(0, 64),
    senderRole,
    senderName: sanitizeName(val.senderName, fallbackName, MAX_CAM_NAME_LENGTH),
    text: val.text.slice(0, MAX_MESSAGE_LENGTH),
    createdAt: Number(val.createdAt) || Date.now()
  };
}

/**
 * Leitura leve da lista de câmeras de uma sala (usada na tela inicial para o operador escolher).
 */
export async function subscribeRoomCamerasPreview(rawRoom, onCameras) {
  const room = sanitizeRoomId(rawRoom);

  if (shouldUseDemoMode()) {
    const storageKey = `tally_v2_demo_${room}`;
    const channelName = `tally_v2_chan_${room}`;
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(channelName) : null;

    const emit = () => {
      try {
        const raw = localStorage.getItem(storageKey);
        const parsed = raw ? JSON.parse(raw) : null;
        const cams = parsed?.cameras && Object.keys(parsed.cameras).length > 0
          ? parsed.cameras
          : getDefaultCameras();
        onCameras(normalizeCameraList(cams), "demo");
      } catch (_) {
        onCameras(normalizeCameraList(getDefaultCameras()), "demo");
      }
    };

    const onMsg = () => emit();
    const onStorage = (ev) => {
      if (ev.key === storageKey) emit();
    };
    channel?.addEventListener("message", onMsg);
    window.addEventListener("storage", onStorage);
    emit();

    return () => {
      channel?.removeEventListener("message", onMsg);
      channel?.close();
      window.removeEventListener("storage", onStorage);
    };
  }

  try {
    const [appMod, dbMod] = await Promise.all([
      import(FIREBASE_APP_CDN),
      import(FIREBASE_DB_CDN)
    ]);
    const app = appMod.getApps().length > 0 ? appMod.getApp() : appMod.initializeApp(firebaseConfig);
    const db = dbMod.getDatabase(app);
    const camsRef = dbMod.ref(db, `rooms/${room}/cameras`);
    const unsub = dbMod.onValue(
      camsRef,
      (snap) => {
        if (!snap.exists()) {
          onCameras(normalizeCameraList(getDefaultCameras()), "firebase");
          return;
        }
        onCameras(normalizeCameraList(snap.val()), "firebase");
      },
      () => {
        onCameras(normalizeCameraList(getDefaultCameras()), "firebase");
      }
    );
    return () => {
      try { unsub(); } catch (_) {}
    };
  } catch (_) {
    onCameras(normalizeCameraList(getDefaultCameras()), "demo");
    return () => {};
  }
}

/**
 * Cria sessão em tempo real para uma sala.
 * @param {object} opts
 * @param {string} opts.room
 * @param {'station'|'cam'} opts.role
 * @param {string} [opts.camId] - Obrigatório quando role === 'cam'
 * @param {string} [opts.displayName] - Nome da central (ex.: "Mesa OBS")
 * @param {'station'|'obs-dock'} [opts.stationKind]
 * @param {string} opts.clientId
 * @param {object} opts.callbacks
 */
export async function createRoomSession({
  room,
  role,
  camId = "cam-2",
  displayName = "Central",
  stationKind = "station",
  clientId,
  callbacks
}) {
  const safeRoom = sanitizeRoomId(room);
  const safeRole = role === "cam" ? "cam" : "station";
  const safeCamId = sanitizeCamId(camId) || "cam-2";
  const safeStationName = sanitizeName(displayName, stationKind === "obs-dock" ? "OBS Dock" : "Central", MAX_STATION_NAME_LENGTH);
  const safeKind = stationKind === "obs-dock" ? "obs-dock" : "station";

  if (!shouldUseDemoMode()) {
    try {
      return await createFirebaseSession({
        room: safeRoom,
        role: safeRole,
        camId: safeCamId,
        stationName: safeStationName,
        stationKind: safeKind,
        clientId,
        callbacks
      });
    } catch (err) {
      callbacks?.onError?.(err);
    }
  }

  return createDemoSession({
    room: safeRoom,
    role: safeRole,
    camId: safeCamId,
    stationName: safeStationName,
    stationKind: safeKind,
    clientId,
    callbacks
  });
}

/* ==========================================================================
   MODO 1: FIREBASE REALTIME DATABASE (SDK MODULAR v13.5.1 CDN)
   ========================================================================== */
async function createFirebaseSession({ room, role, camId, stationName, stationKind, clientId, callbacks }) {
  const [appMod, dbMod] = await Promise.all([
    import(FIREBASE_APP_CDN),
    import(FIREBASE_DB_CDN)
  ]);

  const { initializeApp, getApps, getApp } = appMod;
  const {
    getDatabase, ref, set, update, remove, onValue, onDisconnect,
    serverTimestamp, query, orderByChild, limitToLast
  } = dbMod;

  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  const db = getDatabase(app);

  const stateRef = ref(db, `rooms/${room}/state`);
  const camerasRef = ref(db, `rooms/${room}/cameras`);
  const stationsRef = ref(db, `rooms/${room}/stations`);
  const presenceRef = ref(db, `rooms/${room}/presence`);
  const messagesRef = ref(db, `rooms/${room}/messages`);
  const connectedRef = ref(db, ".info/connected");

  const myStationRef = ref(db, `rooms/${room}/stations/${clientId}`);
  const myCamPresenceRef = ref(db, `rooms/${room}/presence/${camId}/${clientId}`);
  const myCutFeedbackRef = ref(db, `rooms/${room}/cutFeedback/${camId}`);

  let destroyed = false;
  let selfOnline = false;
  let latestState = getDefaultState();
  let latestCameras = {};
  let serverCamerasExist = false;
  let latestStations = {};
  let latestCamPresence = {};
  let latestMessages = [];
  let seedingCamerasPromise = null;

  const unsubs = [];

  function buildFullCameraObject(id, source = {}, overrides = {}) {
    return {
      id,
      name: sanitizeName(overrides.name ?? source.name, id, MAX_CAM_NAME_LENGTH),
      order: Number.isFinite(Number(overrides.order ?? source.order)) ? Number(overrides.order ?? source.order) : 0,
      obsSceneName: String(overrides.obsSceneName ?? source.obsSceneName ?? "").trim().slice(0, MAX_OBS_SCENE_LENGTH),
      status: (overrides.status ?? source.status) === "live" ? "live" : "standby",
      requestingCut: (overrides.requestingCut ?? source.requestingCut) === true,
      requestAt: Number(overrides.requestAt ?? source.requestAt) || 0
    };
  }

  async function seedDefaultCamerasIfNeeded() {
    if (serverCamerasExist) return;
    if (seedingCamerasPromise) return seedingCamerasPromise;
    const defaults = getDefaultCameras();
    const seedUpdates = {};
    for (const [id, cam] of Object.entries(defaults)) {
      seedUpdates[`rooms/${room}/cameras/${id}`] = cam;
    }
    seedingCamerasPromise = update(ref(db), seedUpdates)
      .then(() => {
        serverCamerasExist = true;
      })
      .catch((err) => {
        callbacks?.onError?.(err);
      })
      .finally(() => {
        seedingCamerasPromise = null;
      });
    return seedingCamerasPromise;
  }

  function emitConnection() {
    if (destroyed) return;
    const stationsList = Object.values(latestStations || {})
      .filter((s) => s && s.online === true)
      .map((s) => ({
        id: String(s.id || ""),
        name: sanitizeName(s.name, "Central", MAX_STATION_NAME_LENGTH),
        kind: s.kind === "obs-dock" ? "obs-dock" : "station"
      }));

    const onlineCamMap = {};
    for (const [cid, clients] of Object.entries(latestCamPresence || {})) {
      const count = clients && typeof clients === "object" ? Object.keys(clients).length : 0;
      if (count > 0) onlineCamMap[cid] = count;
    }

    callbacks?.onConnectionChange?.({
      selfOnline,
      mode: "firebase",
      stations: stationsList,
      onlineCamMap
    });
  }

  function getMySenderName() {
    if (role === "station") return stationName;
    const cam = latestCameras?.[camId];
    return sanitizeName(cam?.name, camId, MAX_CAM_NAME_LENGTH);
  }

  // 1. Conexão e presença (onDisconnect)
  unsubs.push(onValue(connectedRef, async (snap) => {
    if (destroyed) return;
    selfOnline = snap.val() === true;
    emitConnection();

    if (selfOnline) {
      try {
        if (role === "station") {
          await onDisconnect(myStationRef).remove();
          if (!destroyed) {
            await set(myStationRef, {
              id: clientId,
              name: stationName,
              kind: stationKind,
              online: true,
              updatedAt: serverTimestamp()
            });
          }
        } else {
          await onDisconnect(myCamPresenceRef).remove();
          if (!destroyed) {
            await set(myCamPresenceRef, {
              online: true,
              name: getMySenderName(),
              updatedAt: serverTimestamp()
            });
          }
        }
      } catch (err) {
        callbacks?.onError?.(err);
      }
    }
  }));

  // 2. Lista de Centrais online
  unsubs.push(onValue(stationsRef, (snap) => {
    if (destroyed) return;
    latestStations = snap.exists() ? snap.val() : {};
    emitConnection();
  }));

  // 3. Presença por câmera
  unsubs.push(onValue(presenceRef, (snap) => {
    if (destroyed) return;
    latestCamPresence = snap.exists() ? snap.val() : {};
    emitConnection();
  }));

  // 4. Estado da sala (activeCamId + syncMode, com migração segura da v1)
  unsubs.push(onValue(stateRef, (snap) => {
    if (destroyed) return;
    if (!snap.exists()) {
      latestState = getDefaultState();
      callbacks?.onStateChange?.(latestState);
      if (role === "station") {
        set(stateRef, {
          activeCamId: "cam-1",
          syncMode: "manual",
          updatedAt: serverTimestamp(),
          updatedBy: stationName
        }).catch((err) => callbacks?.onError?.(err));
      }
      return;
    }
    const val = snap.val() || {};
    const legacyCamId = val.activeCam === "corte" ? "cam-2" : val.activeCam === "principal" ? "cam-1" : "";
    const resolvedActiveCamId = sanitizeCamId(val.activeCamId || legacyCamId) || "cam-1";
    latestState = {
      activeCamId: resolvedActiveCamId,
      syncMode: val.syncMode === "obs" ? "obs" : "manual",
      updatedAt: Number(val.updatedAt) || Date.now(),
      updatedBy: sanitizeName(val.updatedBy, "Central", 64)
    };
    callbacks?.onStateChange?.(latestState);

    // Migra estado antigo v1 (que usava activeCam sem activeCamId/syncMode)
    if (role === "station" && (!val.activeCamId || (val.syncMode !== "manual" && val.syncMode !== "obs"))) {
      set(stateRef, {
        activeCamId: resolvedActiveCamId,
        syncMode: "manual",
        updatedAt: serverTimestamp(),
        updatedBy: stationName
      }).catch((err) => callbacks?.onError?.(err));
    }
  }));

  // 5. Câmeras dinâmicas (seed por $camId para respeitar database.rules.json)
  unsubs.push(onValue(camerasRef, (snap) => {
    if (destroyed) return;
    if (!snap.exists()) {
      serverCamerasExist = false;
      const defaults = getDefaultCameras();
      // Ajusta status inicial conforme estado atual (ex.: migração v1)
      if (latestState.activeCamId && defaults[latestState.activeCamId]) {
        for (const [id, cam] of Object.entries(defaults)) {
          cam.status = id === latestState.activeCamId ? "live" : "standby";
        }
      }
      latestCameras = defaults;
      callbacks?.onCamerasChange?.(normalizeCameraList(defaults), defaults);
      if (role === "station") {
        seedDefaultCamerasIfNeeded();
      }
      return;
    }
    serverCamerasExist = true;
    const rawCams = snap.val();
    latestCameras = rawCams && typeof rawCams === "object" ? rawCams : {};
    callbacks?.onCamerasChange?.(normalizeCameraList(latestCameras), latestCameras);
  }));

  // 6. Feedback de pedido de corte (para o operador da câmera)
  if (role === "cam") {
    unsubs.push(onValue(myCutFeedbackRef, (snap) => {
      if (destroyed || !snap.exists()) return;
      const val = snap.val();
      if (val && ["dismissed", "accepted", "cancelled"].includes(val.type)) {
        callbacks?.onCutFeedback?.({
          type: val.type,
          updatedAt: Number(val.updatedAt) || Date.now()
        });
      }
    }));
  }

  // 7. Mensagens de chat
  const msgQuery = query(messagesRef, orderByChild("createdAt"), limitToLast(MAX_STORED_MESSAGES));
  unsubs.push(onValue(msgQuery, (snap) => {
    if (destroyed) return;
    const list = [];
    snap.forEach((child) => {
      const msg = normalizeMessage(child.key, child.val());
      if (msg) list.push(msg);
    });
    list.sort((a, b) => a.createdAt - b.createdAt);
    latestMessages = list;
    callbacks?.onMessagesChange?.(list);
  }));

  return {
    mode: "firebase",
    room,
    role,
    camId,
    stationName,

    async setActiveCam(targetCamId, { isManualOverride = true } = {}) {
      if (role !== "station") return;
      const safeTarget = sanitizeCamId(targetCamId);
      const camsMap = Object.keys(latestCameras || {}).length > 0 ? latestCameras : getDefaultCameras();
      if (!safeTarget || !camsMap[safeTarget]) return;

      const nextSyncMode = isManualOverride ? "manual" : latestState.syncMode;
      const prevSyncMode = latestState.syncMode;

      const updates = {
        [`rooms/${room}/state`]: {
          activeCamId: safeTarget,
          syncMode: nextSyncMode,
          updatedAt: serverTimestamp(),
          updatedBy: stationName
        }
      };

      for (const [id, cam] of Object.entries(camsMap)) {
        const isLive = id === safeTarget;
        if (!serverCamerasExist) {
          // Se o nó cameras ainda não existia no servidor (ex.: sala v1), grava o objeto completo
          updates[`rooms/${room}/cameras/${id}`] = buildFullCameraObject(id, cam, {
            status: isLive ? "live" : "standby",
            requestingCut: isLive ? false : cam.requestingCut === true,
            requestAt: isLive ? 0 : (Number(cam.requestAt) || 0)
          });
        } else {
          updates[`rooms/${room}/cameras/${id}/status`] = isLive ? "live" : "standby";
          if (isLive && cam.requestingCut) {
            updates[`rooms/${room}/cameras/${id}/requestingCut`] = false;
            updates[`rooms/${room}/cameras/${id}/requestAt`] = 0;
            updates[`rooms/${room}/cutFeedback/${id}`] = {
              type: "accepted",
              updatedAt: serverTimestamp()
            };
          }
        }
      }

      await update(ref(db), updates);
      serverCamerasExist = true;
      return { switchedToManual: isManualOverride && prevSyncMode === "obs" };
    },

    async setSyncMode(mode) {
      if (role !== "station") return;
      const nextMode = mode === "obs" ? "obs" : "manual";
      await set(stateRef, {
        activeCamId: sanitizeCamId(latestState.activeCamId) || "cam-1",
        syncMode: nextMode,
        updatedAt: serverTimestamp(),
        updatedBy: stationName
      });
    },

    async addCamera({ name, obsSceneName = "" }) {
      if (role !== "station") return null;
      const cleanName = sanitizeName(name, "", MAX_CAM_NAME_LENGTH);
      if (!cleanName) return null;

      await seedDefaultCamerasIfNeeded();
      const newId = generateNextCamId(latestCameras);
      const list = normalizeCameraList(latestCameras);
      const nextOrder = list.length > 0 ? list[list.length - 1].order + 1 : 0;

      const camObj = {
        id: newId,
        name: cleanName,
        order: Math.min(nextOrder, 999),
        obsSceneName: String(obsSceneName || "").trim().slice(0, MAX_OBS_SCENE_LENGTH),
        status: "standby",
        requestingCut: false,
        requestAt: 0
      };

      await set(ref(db, `rooms/${room}/cameras/${newId}`), camObj);
      serverCamerasExist = true;
      return camObj;
    },

    async updateCamera(targetCamId, { name, obsSceneName }) {
      if (role !== "station") return;
      const id = sanitizeCamId(targetCamId);
      const existing = latestCameras[id];
      if (!id || !existing) return;

      const updated = buildFullCameraObject(id, existing, { name, obsSceneName });
      await set(ref(db, `rooms/${room}/cameras/${id}`), updated);
      serverCamerasExist = true;
    },

    async removeCamera(targetCamId) {
      if (role !== "station") return { removed: false, reason: "forbidden" };
      const id = sanitizeCamId(targetCamId);
      const allIds = Object.keys(latestCameras || {});
      if (!id || !latestCameras[id]) return { removed: false, reason: "not_found" };
      if (allIds.length <= 1) return { removed: false, reason: "last_camera" };

      await seedDefaultCamerasIfNeeded();
      const updates = {
        [`rooms/${room}/cameras/${id}`]: null
      };

      if (latestState.activeCamId === id) {
        const fallback = normalizeCameraList(latestCameras).find((c) => c.id !== id);
        if (fallback) {
          updates[`rooms/${room}/state`] = {
            activeCamId: fallback.id,
            syncMode: latestState.syncMode,
            updatedAt: serverTimestamp(),
            updatedBy: stationName
          };
          updates[`rooms/${room}/cameras/${fallback.id}/status`] = "live";
        }
      }

      await update(ref(db), updates);
      return { removed: true };
    },

    async requestCut(targetCamId = camId) {
      const id = sanitizeCamId(targetCamId);
      const camsMap = Object.keys(latestCameras || {}).length > 0 ? latestCameras : getDefaultCameras();
      if (role !== "cam" || !id || !camsMap[id]) return;
      if (latestState.activeCamId === id) return;
      if (!serverCamerasExist) {
        const updates = {};
        for (const [cid, cam] of Object.entries(camsMap)) {
          updates[`rooms/${room}/cameras/${cid}`] = buildFullCameraObject(cid, cam, {
            requestingCut: cid === id,
            requestAt: cid === id ? Date.now() : 0
          });
        }
        await update(ref(db), updates);
        serverCamerasExist = true;
        return;
      }
      await update(ref(db), {
        [`rooms/${room}/cameras/${id}/requestingCut`]: true,
        [`rooms/${room}/cameras/${id}/requestAt`]: Date.now()
      });
    },

    async cancelCutRequest(targetCamId = camId) {
      const id = sanitizeCamId(targetCamId);
      if (role !== "cam" || !id || !latestCameras[id] || !serverCamerasExist) return;
      await update(ref(db), {
        [`rooms/${room}/cameras/${id}/requestingCut`]: false,
        [`rooms/${room}/cameras/${id}/requestAt`]: 0,
        [`rooms/${room}/cutFeedback/${id}`]: {
          type: "cancelled",
          updatedAt: serverTimestamp()
        }
      });
    },

    async dismissCutRequest(targetCamId) {
      const id = sanitizeCamId(targetCamId);
      if (role !== "station" || !id || !latestCameras[id] || !serverCamerasExist) return;
      await update(ref(db), {
        [`rooms/${room}/cameras/${id}/requestingCut`]: false,
        [`rooms/${room}/cameras/${id}/requestAt`]: 0,
        [`rooms/${room}/cutFeedback/${id}`]: {
          type: "dismissed",
          updatedAt: serverTimestamp()
        }
      });
    },

    async sendMessage(rawText) {
      const text = String(rawText || "").trim().slice(0, MAX_MESSAGE_LENGTH);
      if (!text) return;
      const msgId = generateId("msg");
      await set(ref(db, `rooms/${room}/messages/${msgId}`), {
        id: msgId,
        senderId: role === "station" ? clientId : camId,
        senderRole: role,
        senderName: getMySenderName(),
        text,
        createdAt: serverTimestamp()
      });

      if (latestMessages.length >= MAX_STORED_MESSAGES) {
        const oldest = latestMessages[0];
        if (oldest?.id) {
          remove(ref(db, `rooms/${room}/messages/${oldest.id}`)).catch(() => {});
        }
      }
    },

    async clearMessages() {
      if (role !== "station") return;
      await remove(messagesRef);
    },

    async destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const fn of unsubs) {
        try { fn(); } catch (_) {}
      }
      const presRef = role === "station" ? myStationRef : myCamPresenceRef;
      try {
        await onDisconnect(presRef).cancel();
        await remove(presRef);
      } catch (_) {}
    }
  };
}

/* ==========================================================================
   MODO 2: DEMO LOCAL (BroadcastChannel + localStorage)
   ========================================================================== */
function createDemoSession({ room, role, camId, stationName, stationKind, clientId, callbacks }) {
  const storageKey = `tally_v2_demo_${room}`;
  const presenceKey = `tally_v2_pres_${room}`;
  const channelName = `tally_v2_chan_${room}`;

  let destroyed = false;
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(channelName) : null;

  function readData() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        return {
          state: getDefaultState(),
          cameras: getDefaultCameras(),
          messages: [],
          cutFeedback: {}
        };
      }
      const parsed = JSON.parse(raw);
      const cameras = parsed?.cameras && Object.keys(parsed.cameras).length > 0
        ? parsed.cameras
        : getDefaultCameras();
      const state = parsed?.state?.activeCamId
        ? {
            activeCamId: sanitizeCamId(parsed.state.activeCamId) || Object.keys(cameras)[0],
            syncMode: parsed.state.syncMode === "obs" ? "obs" : "manual",
            updatedAt: Number(parsed.state.updatedAt) || Date.now(),
            updatedBy: sanitizeName(parsed.state.updatedBy, "Central", 64)
          }
        : getDefaultState();
      return {
        state,
        cameras,
        messages: Array.isArray(parsed?.messages) ? parsed.messages.slice(-MAX_STORED_MESSAGES) : [],
        cutFeedback: parsed?.cutFeedback && typeof parsed.cutFeedback === "object" ? parsed.cutFeedback : {}
      };
    } catch (_) {
      return {
        state: getDefaultState(),
        cameras: getDefaultCameras(),
        messages: [],
        cutFeedback: {}
      };
    }
  }

  function writeData(next, type = "sync") {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch (_) {}
    channel?.postMessage({ type, from: clientId });
    emitAll(next);
  }

  function readPresence() {
    try {
      const raw = localStorage.getItem(presenceKey);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function touchPresence(leaving = false) {
    const now = Date.now();
    const map = readPresence();
    const next = {};
    for (const [id, entry] of Object.entries(map)) {
      if (entry && now - Number(entry.ts || 0) < DEMO_PRESENCE_TTL_MS) {
        next[id] = entry;
      }
    }
    if (leaving) {
      delete next[clientId];
    } else {
      next[clientId] = {
        id: clientId,
        role,
        camId: role === "cam" ? camId : "",
        name: stationName,
        kind: stationKind,
        ts: now
      };
    }
    try {
      localStorage.setItem(presenceKey, JSON.stringify(next));
    } catch (_) {}
    return next;
  }

  function emitConnection(map = readPresence()) {
    if (destroyed) return;
    const now = Date.now();
    const stations = [];
    const onlineCamMap = {};
    for (const entry of Object.values(map)) {
      if (!entry || now - Number(entry.ts || 0) >= DEMO_PRESENCE_TTL_MS) continue;
      if (entry.role === "station") {
        stations.push({
          id: entry.id,
          name: sanitizeName(entry.name, "Central", MAX_STATION_NAME_LENGTH),
          kind: entry.kind === "obs-dock" ? "obs-dock" : "station"
        });
      } else if (entry.role === "cam" && entry.camId) {
        onlineCamMap[entry.camId] = (onlineCamMap[entry.camId] || 0) + 1;
      }
    }
    callbacks?.onConnectionChange?.({
      selfOnline: navigator.onLine !== false,
      mode: "demo",
      stations,
      onlineCamMap
    });
  }

  function emitAll(data = readData()) {
    if (destroyed) return;
    callbacks?.onStateChange?.(data.state);
    callbacks?.onCamerasChange?.(normalizeCameraList(data.cameras), data.cameras);
    callbacks?.onMessagesChange?.(
      data.messages.map((m, i) => normalizeMessage(m?.id || String(i), m)).filter(Boolean)
    );
    if (role === "cam" && data.cutFeedback?.[camId]) {
      callbacks?.onCutFeedback?.(data.cutFeedback[camId]);
    }
  }

  function getMySenderName() {
    if (role === "station") return stationName;
    const cam = readData().cameras?.[camId];
    return sanitizeName(cam?.name, camId, MAX_CAM_NAME_LENGTH);
  }

  const onMsg = (ev) => {
    if (destroyed) return;
    if (ev?.data?.type === "presence") {
      emitConnection();
      return;
    }
    emitAll();
    emitConnection();
  };

  const onStorage = (ev) => {
    if (destroyed) return;
    if (ev.key === storageKey) emitAll();
    if (ev.key === presenceKey) emitConnection();
  };

  const onLeave = () => {
    touchPresence(true);
    channel?.postMessage({ type: "presence", from: clientId });
  };

  channel?.addEventListener("message", onMsg);
  window.addEventListener("storage", onStorage);
  window.addEventListener("beforeunload", onLeave);
  window.addEventListener("pagehide", onLeave);

  // Garante seed inicial no localStorage
  if (!localStorage.getItem(storageKey)) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(readData()));
    } catch (_) {}
  }

  const initialPres = touchPresence(false);
  channel?.postMessage({ type: "presence", from: clientId });
  emitConnection(initialPres);
  emitAll();

  const heartbeat = window.setInterval(() => {
    if (destroyed) return;
    const next = touchPresence(false);
    channel?.postMessage({ type: "presence", from: clientId });
    emitConnection(next);
  }, DEMO_HEARTBEAT_MS);

  return {
    mode: "demo",
    room,
    role,
    camId,
    stationName,

    async setActiveCam(targetCamId, { isManualOverride = true } = {}) {
      if (role !== "station") return;
      const id = sanitizeCamId(targetCamId);
      const data = readData();
      if (!id || !data.cameras[id]) return;

      const prevSyncMode = data.state.syncMode;
      const nextSyncMode = isManualOverride ? "manual" : prevSyncMode;
      const now = Date.now();

      data.state = {
        activeCamId: id,
        syncMode: nextSyncMode,
        updatedAt: now,
        updatedBy: stationName
      };

      for (const [cid, cam] of Object.entries(data.cameras)) {
        const isLive = cid === id;
        cam.status = isLive ? "live" : "standby";
        if (isLive && cam.requestingCut) {
          cam.requestingCut = false;
          cam.requestAt = 0;
          data.cutFeedback[cid] = { type: "accepted", updatedAt: now };
        }
      }

      writeData(data, "state");
      return { switchedToManual: isManualOverride && prevSyncMode === "obs" };
    },

    async setSyncMode(mode) {
      if (role !== "station") return;
      const data = readData();
      data.state.syncMode = mode === "obs" ? "obs" : "manual";
      data.state.updatedAt = Date.now();
      data.state.updatedBy = stationName;
      writeData(data, "syncMode");
    },

    async addCamera({ name, obsSceneName = "" }) {
      if (role !== "station") return null;
      const cleanName = sanitizeName(name, "", MAX_CAM_NAME_LENGTH);
      if (!cleanName) return null;

      const data = readData();
      const newId = generateNextCamId(data.cameras);
      const list = normalizeCameraList(data.cameras);
      const nextOrder = list.length > 0 ? list[list.length - 1].order + 1 : 0;

      const camObj = {
        id: newId,
        name: cleanName,
        order: Math.min(nextOrder, 999),
        obsSceneName: String(obsSceneName || "").trim().slice(0, MAX_OBS_SCENE_LENGTH),
        status: "standby",
        requestingCut: false,
        requestAt: 0
      };
      data.cameras[newId] = camObj;
      writeData(data, "cameras");
      return camObj;
    },

    async updateCamera(targetCamId, { name, obsSceneName }) {
      if (role !== "station") return;
      const id = sanitizeCamId(targetCamId);
      const data = readData();
      const existing = data.cameras[id];
      if (!id || !existing) return;

      if (name !== undefined) existing.name = sanitizeName(name, existing.name, MAX_CAM_NAME_LENGTH);
      if (obsSceneName !== undefined) {
        existing.obsSceneName = String(obsSceneName || "").trim().slice(0, MAX_OBS_SCENE_LENGTH);
      }
      writeData(data, "cameras");
    },

    async removeCamera(targetCamId) {
      if (role !== "station") return { removed: false, reason: "forbidden" };
      const id = sanitizeCamId(targetCamId);
      const data = readData();
      if (!id || !data.cameras[id]) return { removed: false, reason: "not_found" };
      if (Object.keys(data.cameras).length <= 1) return { removed: false, reason: "last_camera" };

      delete data.cameras[id];
      if (data.state.activeCamId === id) {
        const fallback = normalizeCameraList(data.cameras)[0];
        if (fallback) {
          data.state.activeCamId = fallback.id;
          data.state.updatedAt = Date.now();
          data.state.updatedBy = stationName;
          data.cameras[fallback.id].status = "live";
        }
      }
      writeData(data, "cameras");
      return { removed: true };
    },

    async requestCut(targetCamId = camId) {
      const id = sanitizeCamId(targetCamId);
      const data = readData();
      if (role !== "cam" || !id || !data.cameras[id]) return;
      if (data.state.activeCamId === id) return;
      data.cameras[id].requestingCut = true;
      data.cameras[id].requestAt = Date.now();
      writeData(data, "cut");
    },

    async cancelCutRequest(targetCamId = camId) {
      const id = sanitizeCamId(targetCamId);
      const data = readData();
      if (role !== "cam" || !id || !data.cameras[id]) return;
      data.cameras[id].requestingCut = false;
      data.cameras[id].requestAt = 0;
      data.cutFeedback[id] = { type: "cancelled", updatedAt: Date.now() };
      writeData(data, "cut");
    },

    async dismissCutRequest(targetCamId) {
      const id = sanitizeCamId(targetCamId);
      const data = readData();
      if (role !== "station" || !id || !data.cameras[id]) return;
      data.cameras[id].requestingCut = false;
      data.cameras[id].requestAt = 0;
      data.cutFeedback[id] = { type: "dismissed", updatedAt: Date.now() };
      writeData(data, "cut");
    },

    async sendMessage(rawText) {
      const text = String(rawText || "").trim().slice(0, MAX_MESSAGE_LENGTH);
      if (!text) return;
      const data = readData();
      data.messages.push({
        id: generateId("msg"),
        senderId: role === "station" ? clientId : camId,
        senderRole: role,
        senderName: getMySenderName(),
        text,
        createdAt: Date.now()
      });
      if (data.messages.length > MAX_STORED_MESSAGES) {
        data.messages = data.messages.slice(-MAX_STORED_MESSAGES);
      }
      writeData(data, "chat");
    },

    async clearMessages() {
      if (role !== "station") return;
      const data = readData();
      data.messages = [];
      writeData(data, "chat_clear");
    },

    async destroy() {
      if (destroyed) return;
      destroyed = true;
      window.clearInterval(heartbeat);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("beforeunload", onLeave);
      window.removeEventListener("pagehide", onLeave);
      touchPresence(true);
      channel?.postMessage({ type: "presence", from: clientId });
      channel?.removeEventListener("message", onMsg);
      channel?.close();
    }
  };
}
