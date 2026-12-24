/**
 * dock.js — Painel embutível ultra-compacto para OBS Studio (Custom Browser Dock).
 * Inclui conexão direta opcional ao OBS WebSocket v5 local (sem Node.js / sem terminal).
 * Uso direto via URL: ./dock.html?sala=culto-principal&station=OBS%20Dock
 */

import {
  createRoomSession,
  sanitizeName,
  sanitizeRoomId
} from "./sync-adapter.js?v=5";
import { createObsWsClient } from "./obs-ws-client.js?v=5";

const QUICK_REPLIES = ["Segura 1 min", "Abre plano", "Fecha", "Cortando"];
const OBS_STORAGE_KEY = "tally_obs_ws_cfg";

const dom = {
  connDot: document.getElementById("dock-conn-dot"),
  roomLabel: document.getElementById("dock-room-label"),
  connText: document.getElementById("dock-conn-text"),
  syncToggle: document.getElementById("dock-sync-toggle"),

  obsBtn: document.getElementById("dock-obs-btn"),
  obsDot: document.getElementById("dock-obs-dot"),
  obsPanel: document.getElementById("dock-obs-panel"),
  obsPort: document.getElementById("dock-obs-port"),
  obsPass: document.getElementById("dock-obs-pass"),
  obsAuto: document.getElementById("dock-obs-auto"),
  obsConnect: document.getElementById("dock-obs-connect"),
  obsDisconnect: document.getElementById("dock-obs-disconnect"),
  obsStatus: document.getElementById("dock-obs-status"),

  requestsBar: document.getElementById("dock-requests-bar"),
  camsGrid: document.getElementById("dock-cams-grid"),
  feedback: document.getElementById("dock-feedback"),
  chat: document.getElementById("dock-chat"),
  chatToggle: document.getElementById("dock-chat-toggle"),
  unreadBadge: document.getElementById("dock-unread-badge"),
  chatPreview: document.getElementById("dock-chat-preview"),
  chatChevron: document.getElementById("dock-chat-chevron"),
  chatBody: document.getElementById("dock-chat-body"),
  quickReplies: document.getElementById("dock-quick-replies"),
  messages: document.getElementById("dock-messages"),
  chatForm: document.getElementById("dock-chat-form"),
  chatInput: document.getElementById("dock-chat-input")
};

function getClientId() {
  const key = "tally_dock_client_id";
  try {
    const cur = sessionStorage.getItem(key);
    if (cur && /^[a-zA-Z0-9_-]{6,40}$/.test(cur)) return cur;
    const next = `dk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(key, next);
    return next;
  } catch (_) {
    return `dk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }
}

function loadObsConfig() {
  try {
    const raw = localStorage.getItem(OBS_STORAGE_KEY);
    if (!raw) return { port: 4455, password: "", autoConnect: true, configured: false };
    const parsed = JSON.parse(raw);
    return {
      port: Math.min(65535, Math.max(1, Number(parsed?.port) || 4455)),
      password: String(parsed?.password || ""),
      autoConnect: parsed?.autoConnect !== false,
      configured: true
    };
  } catch (_) {
    return { port: 4455, password: "", autoConnect: true, configured: false };
  }
}

function saveObsConfig(cfg) {
  try {
    localStorage.setItem(OBS_STORAGE_KEY, JSON.stringify({
      port: Math.min(65535, Math.max(1, Number(cfg.port) || 4455)),
      password: String(cfg.password || ""),
      autoConnect: Boolean(cfg.autoConnect)
    }));
  } catch (_) {}
}

const dockState = {
  clientId: getClientId(),
  room: "culto-principal",
  stationName: "OBS Dock",
  session: null,
  obsClient: null,
  obsConnected: false,
  obsCurrentScene: "",
  isObsPanelOpen: false,
  activeCamId: "cam-1",
  syncMode: "manual",
  cameras: [],
  onlineCamMap: {},
  messages: [],
  isChatOpen: true,
  unreadCount: 0,
  initialMessagesLoaded: false,
  seenMsgIds: new Set(),
  feedbackTimer: null
};

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function fmtTime(ts) {
  return new Date(Number(ts) || Date.now()).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function showFeedback(text) {
  if (dockState.feedbackTimer) window.clearTimeout(dockState.feedbackTimer);
  dom.feedback.textContent = text;
  dom.feedback.hidden = false;
  dockState.feedbackTimer = window.setTimeout(() => { dom.feedback.hidden = true; }, 3200);
}

function renderSyncButton() {
  const isObs = dockState.syncMode === "obs";
  dom.syncToggle.classList.toggle("is-obs-auto", isObs);
  dom.syncToggle.textContent = isObs ? "OBS Auto" : "Manual";
}

function renderObsUi(status, message) {
  dom.obsDot.className = "obs-dot";
  dom.obsStatus.className = "dock-obs-status";
  if (status === "connected") {
    dockState.obsConnected = true;
    dom.obsDot.classList.add("is-connected");
    dom.obsStatus.classList.add("is-connected");
    dom.obsConnect.hidden = true;
    dom.obsDisconnect.hidden = false;
  } else if (status === "connecting" || status === "reconnecting") {
    dockState.obsConnected = false;
    dom.obsDot.classList.add("is-connecting");
    dom.obsConnect.hidden = true;
    dom.obsDisconnect.hidden = false;
  } else if (status === "error") {
    dockState.obsConnected = false;
    dom.obsDot.classList.add("is-error");
    dom.obsStatus.classList.add("is-error");
    dom.obsConnect.hidden = false;
    dom.obsDisconnect.hidden = true;
  } else {
    dockState.obsConnected = false;
    dom.obsConnect.hidden = false;
    dom.obsDisconnect.hidden = true;
  }
  const sceneSuffix = dockState.obsConnected && dockState.obsCurrentScene
    ? ` • Cena: "${dockState.obsCurrentScene}"`
    : "";
  dom.obsStatus.textContent = `${message}${sceneSuffix}`;
}

function resolveCamForObsScene(sceneName) {
  const clean = String(sceneName || "").trim();
  if (!clean) return null;
  const exact = dockState.cameras.find((c) => (c.obsSceneName || "").trim() === clean);
  if (exact) return exact;
  const lower = clean.toLowerCase();
  return dockState.cameras.find((c) => (c.obsSceneName || "").trim().toLowerCase() === lower) || null;
}

async function applyObsScene(sceneName) {
  dockState.obsCurrentScene = sceneName;
  if (dockState.obsConnected) {
    dom.obsStatus.textContent = `Conectado ao OBS • Cena: "${sceneName}"`;
  }
  if (!dockState.session || dockState.syncMode !== "obs") return;

  const target = resolveCamForObsScene(sceneName);
  if (!target || target.id === dockState.activeCamId) return;

  try {
    await dockState.session.setActiveCam(target.id, { isManualOverride: false });
    showFeedback(`OBS → ${target.name}`);
  } catch (err) {
    console.error("[OBS Dock] Erro ao sincronizar cena:", err);
  }
}

function renderRequests() {
  const pending = dockState.cameras
    .filter((c) => c.requestingCut && c.id !== dockState.activeCamId)
    .sort((a, b) => a.requestAt - b.requestAt);

  dom.requestsBar.hidden = pending.length === 0;
  if (pending.length === 0) return;

  clearEl(dom.requestsBar);
  for (const cam of pending) {
    const row = document.createElement("div");
    row.className = "dock-req-row";

    const label = document.createElement("span");
    label.className = "dock-req-label";
    label.textContent = `${cam.name} pedindo ar`;

    const cutBtn = document.createElement("button");
    cutBtn.type = "button";
    cutBtn.className = "dock-req-cut";
    cutBtn.textContent = "Cortar";
    cutBtn.addEventListener("click", () => handleCut(cam.id));

    const ignBtn = document.createElement("button");
    ignBtn.type = "button";
    ignBtn.className = "dock-req-ign";
    ignBtn.textContent = "✕";
    ignBtn.title = "Ignorar pedido";
    ignBtn.addEventListener("click", async () => {
      try { await dockState.session?.dismissCutRequest(cam.id); } catch (_) { showFeedback("Erro ao ignorar"); }
    });

    row.appendChild(label);
    row.appendChild(cutBtn);
    row.appendChild(ignBtn);
    dom.requestsBar.appendChild(row);
  }
}

function renderCams() {
  clearEl(dom.camsGrid);
  const frag = document.createDocumentFragment();
  for (const cam of dockState.cameras) {
    const isLive = cam.id === dockState.activeCamId;
    const isReq = cam.requestingCut && !isLive;
    const isOnline = (dockState.onlineCamMap[cam.id] || 0) > 0;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dock-cam-btn" + (isLive ? " is-live" : isReq ? " is-req" : "");

    const top = document.createElement("div");
    top.className = "dock-cam-top";
    const name = document.createElement("span");
    name.className = "dock-cam-name";
    name.textContent = cam.name;
    const dot = document.createElement("span");
    dot.className = "dock-cam-dot" + (isOnline ? " is-online" : "");
    dot.title = isOnline ? "Operador online" : "Sem operador online";
    top.appendChild(name);
    top.appendChild(dot);

    const bot = document.createElement("div");
    bot.className = "dock-cam-bottom";
    const st = document.createElement("span");
    st.className = "dock-cam-state";
    st.textContent = isLive ? "NO AR" : isReq ? "PEDINDO" : "ESPERA";
    bot.appendChild(st);
    if (cam.obsSceneName) {
      const obs = document.createElement("span");
      obs.className = "dock-cam-obs";
      obs.textContent = cam.obsSceneName;
      obs.title = `Cena OBS: ${cam.obsSceneName}`;
      bot.appendChild(obs);
    }

    btn.appendChild(top);
    btn.appendChild(bot);
    btn.addEventListener("click", () => handleCut(cam.id));
    frag.appendChild(btn);
  }
  dom.camsGrid.appendChild(frag);
}

function renderChat() {
  const last = dockState.messages[dockState.messages.length - 1];
  dom.chatPreview.textContent = last ? `${last.senderName}: ${last.text}` : "Sem mensagens";

  const showAlert = !dockState.isChatOpen && dockState.unreadCount > 0;
  dom.chat.classList.toggle("is-alert", showAlert);
  dom.unreadBadge.hidden = !showAlert;
  dom.unreadBadge.textContent = dockState.unreadCount > 99 ? "99+" : String(dockState.unreadCount);

  dom.chatBody.hidden = !dockState.isChatOpen;
  dom.chatToggle.setAttribute("aria-expanded", String(dockState.isChatOpen));
  dom.chatChevron.textContent = dockState.isChatOpen ? "−" : "+";

  clearEl(dom.messages);
  if (dockState.messages.length === 0) {
    const empty = document.createElement("p");
    empty.className = "dock-empty";
    empty.textContent = "Nenhuma mensagem.";
    dom.messages.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const m of dockState.messages) {
    const item = document.createElement("div");
    item.className = "dock-msg" + (m.senderId === dockState.clientId ? " is-mine" : "");

    const head = document.createElement("div");
    head.className = "dock-msg-head";
    const s = document.createElement("span");
    s.textContent = m.senderName;
    const t = document.createElement("span");
    t.className = "dock-msg-time";
    t.textContent = fmtTime(m.createdAt);
    head.appendChild(s);
    head.appendChild(t);

    const body = document.createElement("div");
    body.textContent = m.text;

    item.appendChild(head);
    item.appendChild(body);
    frag.appendChild(item);
  }
  dom.messages.appendChild(frag);
  dom.messages.scrollTop = dom.messages.scrollHeight;
}

async function handleCut(camId) {
  if (!dockState.session) return;
  try {
    const res = await dockState.session.setActiveCam(camId, { isManualOverride: true });
    if (res?.switchedToManual) {
      showFeedback("Modo Manual ativado (OBS pausado)");
    }
  } catch (err) {
    console.error("[OBS Dock] Erro ao cortar câmera:", err);
    showFeedback("Erro ao cortar câmera no banco");
  }
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  const savedRoom = localStorage.getItem("tally_last_room") || "culto-principal";
  dockState.room = sanitizeRoomId(params.get("sala") || savedRoom);
  dockState.stationName = sanitizeName(params.get("station"), "OBS Dock", 40);

  dom.roomLabel.textContent = dockState.room;
  dom.roomLabel.title = `${dockState.stationName} • ${dockState.room}`;

  // Configura painel OBS WebSocket direto (zero terminal)
  const obsCfg = loadObsConfig();
  dom.obsPort.value = String(obsCfg.port);
  dom.obsPass.value = obsCfg.password;
  dom.obsAuto.checked = obsCfg.autoConnect;

  dockState.obsClient = createObsWsClient({
    onStatus({ status, message }) {
      renderObsUi(status, message);
    },
    onSceneChange(sceneName) {
      applyObsScene(sceneName);
    }
  });

  dom.obsBtn.addEventListener("click", () => {
    dockState.isObsPanelOpen = !dockState.isObsPanelOpen;
    dom.obsPanel.hidden = !dockState.isObsPanelOpen;
    dom.obsBtn.setAttribute("aria-expanded", String(dockState.isObsPanelOpen));
  });

  dom.obsConnect.addEventListener("click", () => {
    const cfg = {
      port: Number(dom.obsPort.value) || 4455,
      password: dom.obsPass.value,
      autoConnect: dom.obsAuto.checked
    };
    saveObsConfig(cfg);
    dockState.obsClient.connect({ host: "127.0.0.1", port: cfg.port, password: cfg.password });
  });

  dom.obsDisconnect.addEventListener("click", () => {
    saveObsConfig({
      port: Number(dom.obsPort.value) || 4455,
      password: dom.obsPass.value,
      autoConnect: false
    });
    dom.obsAuto.checked = false;
    dockState.obsClient.disconnect();
  });

  dom.obsAuto.addEventListener("change", () => {
    saveObsConfig({
      port: Number(dom.obsPort.value) || 4455,
      password: dom.obsPass.value,
      autoConnect: dom.obsAuto.checked
    });
  });

  for (const label of QUICK_REPLIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dock-quick-btn";
    btn.textContent = label;
    btn.addEventListener("click", async () => {
      try { await dockState.session?.sendMessage(label); } catch (_) { showFeedback("Erro ao enviar"); }
    });
    dom.quickReplies.appendChild(btn);
  }

  dom.syncToggle.addEventListener("click", async () => {
    if (!dockState.session) return;
    const next = dockState.syncMode === "obs" ? "manual" : "obs";
    try {
      await dockState.session.setSyncMode(next);
      showFeedback(next === "obs" ? "OBS Auto ativado" : "Manual ativado");
      if (next === "obs" && dockState.obsConnected && dockState.obsCurrentScene) {
        applyObsScene(dockState.obsCurrentScene);
      }
    } catch (err) {
      console.error("[OBS Dock] Erro ao alternar modo:", err);
      showFeedback("Erro ao alternar modo");
    }
  });

  dom.chatToggle.addEventListener("click", () => {
    dockState.isChatOpen = !dockState.isChatOpen;
    if (dockState.isChatOpen) dockState.unreadCount = 0;
    renderChat();
  });

  dom.chatForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = dom.chatInput.value.trim();
    if (!val || !dockState.session) return;
    dom.chatInput.value = "";
    try { await dockState.session.sendMessage(val); } catch (_) { showFeedback("Erro ao enviar"); }
  });

  dockState.session = await createRoomSession({
    room: dockState.room,
    role: "station",
    displayName: dockState.stationName,
    stationKind: "obs-dock",
    clientId: dockState.clientId,
    callbacks: {
      onConnectionChange({ selfOnline, mode, onlineCamMap }) {
        dockState.onlineCamMap = onlineCamMap || {};
        dom.connDot.className = "conn-dot " + (selfOnline ? "is-online" : "is-reconnecting");
        if (!selfOnline) dom.connText.textContent = "Reconectando...";
        else dom.connText.textContent = mode === "demo" ? "Demo" : dockState.syncMode === "obs" ? "OBS Sync" : "Online";
        renderCams();
      },
      onStateChange(st) {
        dockState.activeCamId = st.activeCamId;
        dockState.syncMode = st.syncMode;
        renderSyncButton();
        if (dom.connDot.classList.contains("is-online") && dom.connText.textContent !== "Demo") {
          dom.connText.textContent = st.syncMode === "obs" ? "OBS Sync" : "Online";
        }
        renderCams();
        renderRequests();
      },
      onCamerasChange(list) {
        dockState.cameras = list;
        renderCams();
        renderRequests();
      },
      onMessagesChange(list) {
        if (!dockState.initialMessagesLoaded) {
          list.forEach((m) => dockState.seenMsgIds.add(m.id));
          dockState.initialMessagesLoaded = true;
        } else if (list.length === 0) {
          dockState.seenMsgIds.clear();
          dockState.unreadCount = 0;
        } else {
          for (const m of list) {
            if (!dockState.seenMsgIds.has(m.id)) {
              dockState.seenMsgIds.add(m.id);
              if (m.senderId !== dockState.clientId && !dockState.isChatOpen) {
                dockState.unreadCount += 1;
              }
            }
          }
        }
        dockState.messages = list;
        renderChat();
      },
      onError(err) {
        console.error("[OBS Dock] Erro Firebase:", err);
        showFeedback("Erro de conexão/regras no Firebase");
      }
    }
  });

  if (obsCfg.configured && obsCfg.autoConnect) {
    dockState.obsClient.connect({
      host: "127.0.0.1",
      port: obsCfg.port,
      password: obsCfg.password
    });
  }
}

init();
