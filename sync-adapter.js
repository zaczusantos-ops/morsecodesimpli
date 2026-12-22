/**
 * sync-adapter.js
 * Camada unificada de sincronização em tempo real:
 * - Usa Firebase Realtime Database (SDK Modular oficial v13.5.1 via CDN) quando configurado.
 * - Usa automaticamente BroadcastChannel + localStorage ("Modo Demo Local") quando
 *   `firebaseConfig` estiver vazio ou com valores de exemplo/placeholder.
 */

import { firebaseConfig } from "./firebase-config.js";

const FIREBASE_SDK_VERSION = "13.5.1";
const FIREBASE_APP_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`;
const FIREBASE_DB_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-database.js`;

const MAX_MESSAGE_LENGTH = 240;
const MAX_STORED_MESSAGES = 50;
const DEMO_HEARTBEAT_MS = 2000;
const DEMO_PRESENCE_TTL_MS = 5500;

/**
 * Normaliza o código da sala para um slug seguro compatível com URLs e
 * com a regex `/^[a-z0-9_-]{2,48}$/` de `database.rules.json`.
 */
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

  if (cleaned.length < 2) {
    return "culto-principal";
  }
  return cleaned;
}

/**
 * Verifica se o objeto `firebaseConfig` possui credenciais reais configuradas.
 */
export function isFirebaseConfigured(config = firebaseConfig) {
  if (!config || typeof config !== "object") return false;

  const requiredFields = ["apiKey", "databaseURL", "projectId"];
  const placeholderPatterns = [
    "cole_sua",
    "seu_projeto",
    "your_",
    "replace_",
    "example",
    "placeholder",
    "000000000000"
  ];

  for (const key of requiredFields) {
    const val = String(config[key] || "").trim();
    if (!val) return false;
    const lower = val.toLowerCase();
    if (placeholderPatterns.some((pat) => lower.includes(pat))) {
      return false;
    }
  }

  const dbUrl = String(config.databaseURL).trim();
  if (!dbUrl.startsWith("https://")) return false;

  return true;
}

function generateId(prefix = "m") {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function getDefaultState() {
  return {
    activeCam: "principal",
    updatedAt: Date.now(),
    updatedBy: "transmissao"
  };
}

function getDefaultCutRequest() {
  return {
    status: "idle",
    requestedAt: 0,
    updatedAt: Date.now(),
    actor: "corte"
  };
}

/**
 * Cria uma sessão sincronizada para uma sala e função ('transmissao' | 'corte').
 */
export async function createRoomSession({ room, role, clientId, callbacks }) {
  const safeRoom = sanitizeRoomId(room);
  const safeRole = role === "corte" ? "corte" : "transmissao";
  const peerRole = safeRole === "transmissao" ? "corte" : "transmissao";

  if (isFirebaseConfigured(firebaseConfig)) {
    try {
      return await createFirebaseSession({
        room: safeRoom,
        role: safeRole,
        peerRole,
        clientId,
        callbacks
      });
    } catch (err) {
      if (callbacks?.onError) {
        callbacks.onError(err);
      }
      // Se falhar a importação/conexão inicial por config inválida, cai com segurança para Demo Local
      return createDemoSession({
        room: safeRoom,
        role: safeRole,
        peerRole,
        clientId,
        callbacks
      });
    }
  }

  return createDemoSession({
    room: safeRoom,
    role: safeRole,
    peerRole,
    clientId,
    callbacks
  });
}

/* ==========================================================================
   IMPLEMENTAÇÃO 1: FIREBASE REALTIME DATABASE (SDK MODULAR CDN)
   ========================================================================== */
async function createFirebaseSession({ room, role, peerRole, clientId, callbacks }) {
  const [appMod, dbMod] = await Promise.all([
    import(FIREBASE_APP_CDN),
    import(FIREBASE_DB_CDN)
  ]);

  const { initializeApp, getApps, getApp } = appMod;
  const {
    getDatabase,
    ref,
    set,
    update,
    remove,
    onValue,
    onDisconnect,
    serverTimestamp,
    query,
    orderByChild,
    limitToLast
  } = dbMod;

  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  const db = getDatabase(app);

  const stateRef = ref(db, `rooms/${room}/state`);
  const cutRef = ref(db, `rooms/${room}/cutRequest`);
  const messagesRef = ref(db, `rooms/${room}/messages`);
  const myPresenceRef = ref(db, `rooms/${room}/presence/${role}/${clientId}`);
  const peerPresenceRef = ref(db, `rooms/${room}/presence/${peerRole}`);
  const connectedRef = ref(db, ".info/connected");

  let destroyed = false;
  let selfOnline = false;
  let peerOnline = false;
  let latestCutRequest = getDefaultCutRequest();
  let latestMessages = [];

  const unsubscribers = [];

  function emitConnection() {
    if (destroyed) return;
    callbacks?.onConnectionChange?.({
      selfOnline,
      peerOnline,
      mode: "firebase"
    });
  }

  // 1. Conexão local + onDisconnect() para presença confiável
  const unsubConn = onValue(connectedRef, async (snap) => {
    if (destroyed) return;
    selfOnline = snap.val() === true;
    emitConnection();

    if (selfOnline) {
      try {
        await onDisconnect(myPresenceRef).remove();
        if (!destroyed) {
          await set(myPresenceRef, {
            online: true,
            updatedAt: serverTimestamp()
          });
        }
      } catch (err) {
        callbacks?.onError?.(err);
      }
    }
  });
  unsubscribers.push(unsubConn);

  // 2. Presença da outra ponta
  const unsubPeer = onValue(peerPresenceRef, (snap) => {
    if (destroyed) return;
    const val = snap.val();
    peerOnline = Boolean(val && typeof val === "object" && Object.keys(val).length > 0);
    emitConnection();
  });
  unsubscribers.push(unsubPeer);

  // 3. Estado das câmeras (Tally Light)
  const unsubState = onValue(stateRef, (snap) => {
    if (destroyed) return;
    if (!snap.exists()) {
      const initial = getDefaultState();
      callbacks?.onStateChange?.(initial);
      if (role === "transmissao") {
        set(stateRef, {
          activeCam: "principal",
          updatedAt: serverTimestamp(),
          updatedBy: "transmissao"
        }).catch(() => {});
      }
      return;
    }
    const data = snap.val();
    callbacks?.onStateChange?.({
      activeCam: data.activeCam === "corte" ? "corte" : "principal",
      updatedAt: Number(data.updatedAt) || Date.now(),
      updatedBy: data.updatedBy === "corte" ? "corte" : "transmissao"
    });
  });
  unsubscribers.push(unsubState);

  // 4. Pedido de corte
  const unsubCut = onValue(cutRef, (snap) => {
    if (destroyed) return;
    if (!snap.exists()) {
      latestCutRequest = getDefaultCutRequest();
      callbacks?.onCutRequestChange?.(latestCutRequest);
      return;
    }
    const data = snap.val();
    latestCutRequest = {
      status: ["idle", "pending", "accepted", "dismissed", "cancelled"].includes(data.status)
        ? data.status
        : "idle",
      requestedAt: Number(data.requestedAt) || 0,
      updatedAt: Number(data.updatedAt) || Date.now(),
      actor: data.actor === "transmissao" ? "transmissao" : "corte"
    };
    callbacks?.onCutRequestChange?.(latestCutRequest);
  });
  unsubscribers.push(unsubCut);

  // 5. Mensagens de chat (ordenadas e limitadas)
  const messagesQuery = query(messagesRef, orderByChild("createdAt"), limitToLast(MAX_STORED_MESSAGES));
  const unsubMessages = onValue(messagesQuery, (snap) => {
    if (destroyed) return;
    const list = [];
    snap.forEach((childSnap) => {
      const val = childSnap.val();
      if (val && typeof val.text === "string") {
        list.push({
          id: String(val.id || childSnap.key),
          sender: val.sender === "corte" ? "corte" : "transmissao",
          text: val.text.slice(0, MAX_MESSAGE_LENGTH),
          createdAt: Number(val.createdAt) || Date.now()
        });
      }
    });
    list.sort((a, b) => a.createdAt - b.createdAt);
    latestMessages = list;
    callbacks?.onMessagesChange?.(list);
  });
  unsubscribers.push(unsubMessages);

  return {
    mode: "firebase",
    room,
    role,

    async setActiveCam(targetCam) {
      if (role !== "transmissao") return;
      const cam = targetCam === "corte" ? "corte" : "principal";
      const multiUpdates = {
        [`rooms/${room}/state`]: {
          activeCam: cam,
          updatedAt: serverTimestamp(),
          updatedBy: "transmissao"
        }
      };

      // Ao cortar para a Câmera de Corte, limpa automaticamente qualquer pedido pendente
      if (cam === "corte" && latestCutRequest.status === "pending") {
        multiUpdates[`rooms/${room}/cutRequest`] = {
          status: "accepted",
          requestedAt: latestCutRequest.requestedAt || Date.now(),
          updatedAt: serverTimestamp(),
          actor: "transmissao"
        };
      }

      await update(ref(db), multiUpdates);
    },

    async requestCut() {
      if (role !== "corte") return;
      await set(cutRef, {
        status: "pending",
        requestedAt: Date.now(),
        updatedAt: serverTimestamp(),
        actor: "corte"
      });
    },

    async cancelCutRequest() {
      if (role !== "corte") return;
      await set(cutRef, {
        status: "cancelled",
        requestedAt: latestCutRequest.requestedAt || 0,
        updatedAt: serverTimestamp(),
        actor: "corte"
      });
    },

    async dismissCutRequest() {
      if (role !== "transmissao") return;
      await set(cutRef, {
        status: "dismissed",
        requestedAt: latestCutRequest.requestedAt || 0,
        updatedAt: serverTimestamp(),
        actor: "transmissao"
      });
    },

    async sendMessage(rawText) {
      const text = String(rawText || "").trim().slice(0, MAX_MESSAGE_LENGTH);
      if (!text) return;

      const msgId = generateId("msg");
      const msgNodeRef = ref(db, `rooms/${room}/messages/${msgId}`);
      await set(msgNodeRef, {
        id: msgId,
        sender: role,
        text,
        createdAt: serverTimestamp()
      });

      // Mantém o histórico enxuto caso ultrapasse o limite
      if (latestMessages.length >= MAX_STORED_MESSAGES) {
        const oldest = latestMessages[0];
        if (oldest?.id) {
          remove(ref(db, `rooms/${room}/messages/${oldest.id}`)).catch(() => {});
        }
      }
    },

    async clearMessages() {
      if (role !== "transmissao") return;
      await remove(messagesRef);
    },

    async destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const unsub of unsubscribers) {
        try {
          unsub();
        } catch (_) {}
      }
      try {
        await onDisconnect(myPresenceRef).cancel();
        await remove(myPresenceRef);
      } catch (_) {}
    }
  };
}

/* ==========================================================================
   IMPLEMENTAÇÃO 2: MODO DEMO LOCAL (BroadcastChannel + localStorage)
   ========================================================================== */
function createDemoSession({ room, role, peerRole, clientId, callbacks }) {
  const storageKey = `tally_demo_data_${room}`;
  const presenceKey = `tally_demo_presence_${room}`;
  const channelName = `tally_demo_channel_${room}`;

  let destroyed = false;
  const channel = typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel(channelName)
    : null;

  function readRoomData() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        return {
          state: getDefaultState(),
          cutRequest: getDefaultCutRequest(),
          messages: []
        };
      }
      const parsed = JSON.parse(raw);
      return {
        state: parsed?.state?.activeCam ? parsed.state : getDefaultState(),
        cutRequest: parsed?.cutRequest?.status ? parsed.cutRequest : getDefaultCutRequest(),
        messages: Array.isArray(parsed?.messages) ? parsed.messages.slice(-MAX_STORED_MESSAGES) : []
      };
    } catch (_) {
      return {
        state: getDefaultState(),
        cutRequest: getDefaultCutRequest(),
        messages: []
      };
    }
  }

  function writeRoomData(nextData, eventType = "sync") {
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextData));
    } catch (_) {}
    channel?.postMessage({ type: eventType, senderClient: clientId });
    emitAllState(nextData);
  }

  function emitAllState(data = readRoomData()) {
    if (destroyed) return;
    callbacks?.onStateChange?.(data.state);
    callbacks?.onCutRequestChange?.(data.cutRequest);
    callbacks?.onMessagesChange?.(data.messages);
  }

  function readPresenceMap() {
    try {
      const raw = localStorage.getItem(presenceKey);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function touchPresence(isLeaving = false) {
    const now = Date.now();
    const map = readPresenceMap();
    const nextMap = {};

    for (const [id, info] of Object.entries(map)) {
      if (info && now - Number(info.ts || 0) < DEMO_PRESENCE_TTL_MS) {
        nextMap[id] = info;
      }
    }

    if (isLeaving) {
      delete nextMap[clientId];
    } else {
      nextMap[clientId] = { role, ts: now };
    }

    try {
      localStorage.setItem(presenceKey, JSON.stringify(nextMap));
    } catch (_) {}

    return nextMap;
  }

  function evaluatePresence(map = readPresenceMap()) {
    if (destroyed) return;
    const now = Date.now();
    const peerOnline = Object.values(map).some(
      (entry) => entry && entry.role === peerRole && now - Number(entry.ts || 0) < DEMO_PRESENCE_TTL_MS
    );
    callbacks?.onConnectionChange?.({
      selfOnline: navigator.onLine !== false,
      peerOnline,
      mode: "demo"
    });
  }

  function handleChannelMessage(event) {
    if (destroyed) return;
    const msgType = event?.data?.type;
    if (msgType === "presence") {
      evaluatePresence();
      return;
    }
    emitAllState();
    evaluatePresence();
  }

  function handleStorageEvent(event) {
    if (destroyed) return;
    if (event.key === storageKey) {
      emitAllState();
    } else if (event.key === presenceKey) {
      evaluatePresence();
    }
  }

  function handleUnload() {
    touchPresence(true);
    channel?.postMessage({ type: "presence", senderClient: clientId });
  }

  if (channel) {
    channel.addEventListener("message", handleChannelMessage);
  }
  window.addEventListener("storage", handleStorageEvent);
  window.addEventListener("beforeunload", handleUnload);
  window.addEventListener("pagehide", handleUnload);

  // Inicialização imediata
  const initialPresence = touchPresence(false);
  channel?.postMessage({ type: "presence", senderClient: clientId });
  evaluatePresence(initialPresence);
  emitAllState();

  const heartbeatTimer = window.setInterval(() => {
    if (destroyed) return;
    const updated = touchPresence(false);
    channel?.postMessage({ type: "presence", senderClient: clientId });
    evaluatePresence(updated);
  }, DEMO_HEARTBEAT_MS);

  return {
    mode: "demo",
    room,
    role,

    async setActiveCam(targetCam) {
      if (role !== "transmissao") return;
      const cam = targetCam === "corte" ? "corte" : "principal";
      const now = Date.now();
      const data = readRoomData();

      data.state = {
        activeCam: cam,
        updatedAt: now,
        updatedBy: "transmissao"
      };

      if (cam === "corte" && data.cutRequest.status === "pending") {
        data.cutRequest = {
          status: "accepted",
          requestedAt: data.cutRequest.requestedAt || now,
          updatedAt: now,
          actor: "transmissao"
        };
      }

      writeRoomData(data, "state");
    },

    async requestCut() {
      if (role !== "corte") return;
      const now = Date.now();
      const data = readRoomData();
      data.cutRequest = {
        status: "pending",
        requestedAt: now,
        updatedAt: now,
        actor: "corte"
      };
      writeRoomData(data, "cut");
    },

    async cancelCutRequest() {
      if (role !== "corte") return;
      const now = Date.now();
      const data = readRoomData();
      data.cutRequest = {
        status: "cancelled",
        requestedAt: data.cutRequest.requestedAt || 0,
        updatedAt: now,
        actor: "corte"
      };
      writeRoomData(data, "cut");
    },

    async dismissCutRequest() {
      if (role !== "transmissao") return;
      const now = Date.now();
      const data = readRoomData();
      data.cutRequest = {
        status: "dismissed",
        requestedAt: data.cutRequest.requestedAt || 0,
        updatedAt: now,
        actor: "transmissao"
      };
      writeRoomData(data, "cut");
    },

    async sendMessage(rawText) {
      const text = String(rawText || "").trim().slice(0, MAX_MESSAGE_LENGTH);
      if (!text) return;

      const now = Date.now();
      const data = readRoomData();
      data.messages.push({
        id: generateId("msg"),
        sender: role,
        text,
        createdAt: now
      });
      if (data.messages.length > MAX_STORED_MESSAGES) {
        data.messages = data.messages.slice(-MAX_STORED_MESSAGES);
      }
      writeRoomData(data, "chat");
    },

    async clearMessages() {
      if (role !== "transmissao") return;
      const data = readRoomData();
      data.messages = [];
      writeRoomData(data, "chat_clear");
    },

    async destroy() {
      if (destroyed) return;
      destroyed = true;
      window.clearInterval(heartbeatTimer);
      window.removeEventListener("storage", handleStorageEvent);
      window.removeEventListener("beforeunload", handleUnload);
      window.removeEventListener("pagehide", handleUnload);
      touchPresence(true);
      if (channel) {
        channel.postMessage({ type: "presence", senderClient: clientId });
        channel.removeEventListener("message", handleChannelMessage);
        channel.close();
      }
    }
  };
}
