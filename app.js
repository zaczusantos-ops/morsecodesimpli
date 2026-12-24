/**
 * app.js
 * Tally Live + Intercom v2 (Multi-Câmera, Multi-Central e OBS Studio).
 * Renderização 100% segura via textContent (zero innerHTML).
 */

import {
  createRoomSession,
  sanitizeCamId,
  sanitizeName,
  sanitizeRoomId,
  shouldUseDemoMode,
  subscribeRoomCamerasPreview
} from "./sync-adapter.js?v=4";

const STORAGE_KEYS = {
  ROOM: "tally_last_room",
  ROLE: "tally_last_role",
  CAM_ID: "tally_last_cam_id",
  STATION_NAME: "tally_last_station_name",
  VIBRATE: "tally_vibrate_on"
};

const SESSION_KEYS = {
  CLIENT_ID: "tally_tab_client_id",
  ROOM: "tally_tab_room",
  ROLE: "tally_tab_role",
  CAM_ID: "tally_tab_cam_id",
  STATION_NAME: "tally_tab_station_name"
};

const QUICK_MESSAGES = {
  cam: ["Pronto", "Ajustando foco", "Bateria baixa", "Saindo do ponto"],
  station: ["Segura 1 min", "Abre o plano", "Fecha no pregador", "Cortando agora"]
};

const dom = {
  amberFrame: document.getElementById("amber-screen-frame"),
  overlayBackdrop: document.getElementById("overlay-backdrop"),

  setupScreen: document.getElementById("setup-screen"),
  setupDemoBadge: document.getElementById("setup-demo-badge"),
  roomInput: document.getElementById("room-input"),
  roomSlugPreview: document.getElementById("room-slug-preview"),
  btnShareSetup: document.getElementById("btn-share-setup"),
  stationNameInput: document.getElementById("station-name-input"),
  btnEnterStation: document.getElementById("btn-enter-station"),
  setupCamSelect: document.getElementById("setup-cam-select"),
  btnEnterCam: document.getElementById("btn-enter-cam"),
  btnCopyCamLink: document.getElementById("btn-copy-cam-link"),
  savedPillStation: document.getElementById("saved-pill-station"),
  savedPillCam: document.getElementById("saved-pill-cam"),
  setupToast: document.getElementById("setup-toast"),

  liveScreen: document.getElementById("live-screen"),
  activeRoleBadge: document.getElementById("active-role-badge"),
  activeRoomLabel: document.getElementById("active-room-label"),
  liveDemoBadge: document.getElementById("live-demo-badge"),
  selfConnPill: document.getElementById("self-conn-pill"),
  selfConnText: document.getElementById("self-conn-text"),
  stationsPill: document.getElementById("stations-pill"),
  stationsText: document.getElementById("stations-text"),
  wakelockPill: document.getElementById("wakelock-pill"),

  btnSyncMode: document.getElementById("btn-sync-mode"),
  syncModeLabel: document.getElementById("sync-mode-label"),
  btnManageCams: document.getElementById("btn-manage-cams"),
  btnVibrateToggle: document.getElementById("btn-vibrate-toggle"),
  vibrateLabel: document.getElementById("vibrate-label"),
  btnTestAlerts: document.getElementById("btn-test-alerts"),
  testAlertsLabel: document.getElementById("test-alerts-label"),
  btnSwitchRole: document.getElementById("btn-switch-role"),

  amberCutBanner: document.getElementById("amber-cut-banner"),
  amberRequestsList: document.getElementById("amber-requests-list"),
  liveFeedback: document.getElementById("live-feedback"),
  tallyStage: document.getElementById("tally-stage"),
  camActionWrap: document.getElementById("cam-action-wrap"),
  btnRequestCam: document.getElementById("btn-request-cam"),

  manageCamsModal: document.getElementById("manage-cams-modal"),
  btnCloseManage: document.getElementById("btn-close-manage"),
  addCamForm: document.getElementById("add-cam-form"),
  newCamName: document.getElementById("new-cam-name"),
  newCamObs: document.getElementById("new-cam-obs"),
  manageCamsList: document.getElementById("manage-cams-list"),
  btnCopyRoomLink: document.getElementById("btn-copy-room-link"),
  btnCopyDockLink: document.getElementById("btn-copy-dock-link"),

  chatDock: document.getElementById("chat-dock"),
  chatAlertRibbon: document.getElementById("chat-alert-ribbon"),
  chatAlertRibbonText: document.getElementById("chat-alert-ribbon-text"),
  btnChatToggle: document.getElementById("btn-chat-toggle"),
  chatUnreadBadge: document.getElementById("chat-unread-badge"),
  chatPreviewText: document.getElementById("chat-preview-text"),
  chatChevronLabel: document.getElementById("chat-chevron-label"),
  chatDrawer: document.getElementById("chat-drawer"),
  btnClearChat: document.getElementById("btn-clear-chat"),
  quickReplies: document.getElementById("quick-replies"),
  chatMessages: document.getElementById("chat-messages"),
  chatForm: document.getElementById("chat-form"),
  chatInput: document.getElementById("chat-input")
};

const state = {
  clientId: getOrCreateClientId(),
  session: null,
  previewUnsub: null,
  room: "culto-principal",
  role: null,
  camId: "cam-2",
  stationName: "Mesa OBS",
  activeCamId: "cam-1",
  syncMode: "manual",
  cameras: [],
  onlineStations: [],
  onlineCamMap: {},
  messages: [],
  isChatOpen: false,
  isManageOpen: false,
  unreadCount: 0,
  latestUnreadMsg: null,

  initialStateLoaded: false,
  initialMessagesLoaded: false,
  lastFeedbackAt: 0,
  seenMessageIds: new Set(),
  prevRequestingIds: new Set(),
  deleteConfirmCamId: null,
  deleteConfirmTimer: null,

  clearChatPending: false,
  clearChatTimer: null,
  feedbackTimer: null,
  setupToastTimer: null,

  vibrateEnabled: loadVibratePref(),
  wakeLock: null,
  testAlertsActive: false,
  testAlertsTimer: null
};

function getOrCreateClientId() {
  try {
    const existing = sessionStorage.getItem(SESSION_KEYS.CLIENT_ID);
    if (existing && /^[a-zA-Z0-9_-]{6,40}$/.test(existing)) return existing;
    const next = `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(SESSION_KEYS.CLIENT_ID, next);
    return next;
  } catch (_) {
    return `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }
}

function loadVibratePref() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.VIBRATE);
    return raw === null ? true : raw === "true";
  } catch (_) {
    return true;
  }
}

function triggerVibration(pattern) {
  if (!state.vibrateEnabled) return;
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try { navigator.vibrate(pattern); } catch (_) {}
  }
}

function formatTimeHHMM(ts) {
  return new Date(Number(ts) || Date.now()).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function clearElement(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/* ==========================================================================
   WAKE LOCK
   ========================================================================== */
async function requestWakeLock() {
  if (typeof navigator === "undefined" || !("wakeLock" in navigator)) {
    dom.wakelockPill.textContent = "Sem WakeLock";
    return;
  }
  if (document.visibilityState !== "visible") return;
  if (state.wakeLock && !state.wakeLock.released) {
    dom.wakelockPill.textContent = "Tela ativa";
    return;
  }
  try {
    const sentinel = await navigator.wakeLock.request("screen");
    state.wakeLock = sentinel;
    dom.wakelockPill.textContent = "Tela ativa";
    sentinel.addEventListener("release", () => {
      if (state.wakeLock === sentinel) dom.wakelockPill.textContent = "Tela livre";
    });
  } catch (_) {
    dom.wakelockPill.textContent = "Tela padrão";
  }
}

/* ==========================================================================
   LINKS DIRETOS E CLIPBOARD
   ========================================================================== */
function buildAppUrl(extraParams = {}) {
  const url = new URL("./index.html", window.location.href);
  url.search = "";
  url.hash = "";
  if (shouldUseDemoMode() && new URLSearchParams(window.location.search).get("demo") === "1") {
    url.searchParams.set("demo", "1");
  }
  for (const [k, v] of Object.entries(extraParams)) {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

function buildDockUrl() {
  const url = new URL("./dock.html", window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("sala", state.room);
  url.searchParams.set("station", state.stationName || "OBS Dock");
  if (new URLSearchParams(window.location.search).get("demo") === "1") {
    url.searchParams.set("demo", "1");
  }
  return url.toString();
}

async function copyOrShare(url, label, inSetup = false) {
  if (navigator.share && !inSetup) {
    try {
      await navigator.share({ title: label, url });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    if (inSetup) showSetupToast(`Link copiado (${label})`);
    else showFeedback(`Copiado: ${label}`, "neutral", 3000);
  } catch (_) {
    window.prompt("Copie o link:", url);
  }
}

/* ==========================================================================
   TOASTS & FEEDBACK
   ========================================================================== */
function showSetupToast(msg) {
  if (state.setupToastTimer) window.clearTimeout(state.setupToastTimer);
  dom.setupToast.textContent = msg;
  dom.setupToast.hidden = false;
  state.setupToastTimer = window.setTimeout(() => { dom.setupToast.hidden = true; }, 3500);
}

function showFeedback(msg, variant = "neutral", ms = 3600) {
  if (state.feedbackTimer) window.clearTimeout(state.feedbackTimer);
  dom.liveFeedback.textContent = msg;
  dom.liveFeedback.classList.remove("is-live-now", "is-wait");
  if (variant === "live") dom.liveFeedback.classList.add("is-live-now");
  if (variant === "wait") dom.liveFeedback.classList.add("is-wait");
  dom.liveFeedback.hidden = false;
  state.feedbackTimer = window.setTimeout(() => { dom.liveFeedback.hidden = true; }, ms);
}

/* ==========================================================================
   RENDERIZAÇÃO DA UI
   ========================================================================== */
function renderVibrateButton() {
  dom.btnVibrateToggle.setAttribute("aria-pressed", String(state.vibrateEnabled));
  dom.vibrateLabel.textContent = state.vibrateEnabled ? "Vibrar: ON" : "Mudo";
}

function renderSyncModeButton() {
  const isStation = state.role === "station";
  dom.btnSyncMode.hidden = !isStation;
  if (!isStation) return;
  const isObs = state.syncMode === "obs";
  dom.btnSyncMode.classList.toggle("is-obs-auto", isObs);
  dom.syncModeLabel.textContent = isObs ? "OBS Auto" : "Manual";
}

function renderQuickReplies() {
  clearElement(dom.quickReplies);
  const presets = QUICK_MESSAGES[state.role] || QUICK_MESSAGES.cam;
  for (const label of presets) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quick-reply-btn";
    btn.textContent = label;
    btn.addEventListener("click", () => handleSendChat(label));
    dom.quickReplies.appendChild(btn);
  }
}

function getCameraById(id) {
  return state.cameras.find((c) => c.id === id) || null;
}

function renderStationGrid() {
  const cams = state.cameras;
  dom.tallyStage.className = "tally-stage mode-station";
  if (cams.length <= 1) dom.tallyStage.classList.add("count-1");
  else if (cams.length === 2) dom.tallyStage.classList.add("count-2");
  else dom.tallyStage.classList.add("count-grid");

  clearElement(dom.tallyStage);
  const frag = document.createDocumentFragment();

  cams.forEach((cam, idx) => {
    const isLive = cam.id === state.activeCamId;
    const isReq = cam.requestingCut && !isLive;
    const onlineCount = state.onlineCamMap[cam.id] || 0;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.camId = cam.id;
    btn.setAttribute("aria-pressed", String(isLive));
    btn.className = "tally-card " + (isLive ? "is-on-air" : isReq ? "is-requesting" : "is-standby");

    const top = document.createElement("div");
    top.className = "tally-card-top";
    const code = document.createElement("span");
    code.className = "tally-cam-code";
    code.textContent = `CAM ${String(idx + 1).padStart(2, "0")}`;
    top.appendChild(code);

    const badges = document.createElement("div");
    badges.className = "tally-badges-right";
    if (isReq) {
      const reqPill = document.createElement("span");
      reqPill.className = "tally-meta-pill is-req";
      reqPill.textContent = "PEDINDO AR";
      badges.appendChild(reqPill);
    }
    if (cam.obsSceneName) {
      const obsPill = document.createElement("span");
      obsPill.className = "tally-meta-pill is-obs";
      obsPill.textContent = `OBS: ${cam.obsSceneName}`;
      badges.appendChild(obsPill);
    }
    if (onlineCount > 0) {
      const onPill = document.createElement("span");
      onPill.className = "tally-meta-pill is-online";
      onPill.textContent = onlineCount > 1 ? `${onlineCount} op.` : "Op. online";
      badges.appendChild(onPill);
    }
    top.appendChild(badges);

    const center = document.createElement("div");
    center.className = "tally-card-center";
    const title = document.createElement("span");
    title.className = "tally-cam-title";
    title.textContent = cam.name;
    const statusWord = document.createElement("span");
    statusWord.className = "tally-state-word";
    statusWord.textContent = isLive ? "NO AR" : isReq ? "PEDINDO" : "ESPERA";
    center.appendChild(title);
    center.appendChild(statusWord);

    const bottom = document.createElement("div");
    bottom.className = "tally-card-bottom";
    const dot = document.createElement("span");
    dot.className = "tally-indicator-dot";
    dot.setAttribute("aria-hidden", "true");
    const hint = document.createElement("span");
    hint.className = "tally-hint-text";
    hint.textContent = isLive
      ? "No ar agora"
      : state.syncMode === "obs"
        ? "Toque p/ cortar (pausa OBS)"
        : "Toque para cortar";
    bottom.appendChild(dot);
    bottom.appendChild(hint);

    btn.appendChild(top);
    btn.appendChild(center);
    btn.appendChild(bottom);

    btn.addEventListener("click", () => handleStationCut(cam.id));
    frag.appendChild(btn);
  });

  dom.tallyStage.appendChild(frag);
}

function renderCamOperatorView() {
  dom.tallyStage.className = "tally-stage mode-cam";
  clearElement(dom.tallyStage);

  const myCam = getCameraById(state.camId) || state.cameras[0] || {
    id: state.camId,
    name: state.camId,
    requestingCut: false
  };
  const liveCam = getCameraById(state.activeCamId);
  const isMyCamLive = myCam.id === state.activeCamId;

  // Bloco dominante da própria câmera
  const primaryWrap = document.createElement("div");
  primaryWrap.className = "cam-primary-wrap";

  const card = document.createElement("div");
  card.className = "tally-card is-readonly " + (isMyCamLive ? "is-on-air" : myCam.requestingCut ? "is-requesting" : "is-standby");

  const top = document.createElement("div");
  top.className = "tally-card-top";
  const code = document.createElement("span");
  code.className = "tally-cam-code";
  code.textContent = myCam.id.toUpperCase();
  const youPill = document.createElement("span");
  youPill.className = "tally-meta-pill";
  youPill.textContent = "SUA CÂMERA";
  top.appendChild(code);
  top.appendChild(youPill);

  const center = document.createElement("div");
  center.className = "tally-card-center";
  const title = document.createElement("span");
  title.className = "tally-cam-title";
  title.textContent = myCam.name;
  const word = document.createElement("span");
  word.className = "tally-state-word";
  word.textContent = isMyCamLive ? "NO AR" : "EM ESPERA";
  center.appendChild(title);
  center.appendChild(word);

  const bottom = document.createElement("div");
  bottom.className = "tally-card-bottom";
  const dot = document.createElement("span");
  dot.className = "tally-indicator-dot";
  const hint = document.createElement("span");
  hint.className = "tally-hint-text";
  hint.textContent = isMyCamLive
    ? "Você está transmitindo agora!"
    : myCam.requestingCut
      ? "Pedido enviado para a central"
      : "Somente leitura — toque abaixo para pedir corte";
  bottom.appendChild(dot);
  bottom.appendChild(hint);

  card.appendChild(top);
  card.appendChild(center);
  card.appendChild(bottom);
  primaryWrap.appendChild(card);

  // Strip compacto mostrando quem está NO AR e as demais câmeras
  const strip = document.createElement("div");
  strip.className = "cam-context-strip";

  const liveRow = document.createElement("div");
  liveRow.className = "cam-context-live-row";
  const ctxTitle = document.createElement("span");
  ctxTitle.className = "cam-context-title";
  ctxTitle.textContent = "No ar no momento:";
  const liveName = document.createElement("span");
  liveName.className = "cam-context-live-name";
  liveName.textContent = liveCam ? liveCam.name : "—";
  liveRow.appendChild(ctxTitle);
  liveRow.appendChild(liveName);

  const pills = document.createElement("div");
  pills.className = "cam-context-pills";
  for (const cam of state.cameras) {
    const p = document.createElement("span");
    p.className = "mini-cam-pill";
    if (cam.id === state.activeCamId) p.classList.add("is-live");
    else if (cam.requestingCut) p.classList.add("is-req");
    p.textContent = cam.id === state.activeCamId ? `NO AR: ${cam.name}` : cam.name;
    pills.appendChild(p);
  }

  strip.appendChild(liveRow);
  strip.appendChild(pills);

  dom.tallyStage.appendChild(primaryWrap);
  dom.tallyStage.appendChild(strip);

  // Atualiza botão PEDIR CÂMERA
  dom.camActionWrap.hidden = false;
  if (isMyCamLive) {
    dom.btnRequestCam.disabled = true;
    dom.btnRequestCam.className = "btn-request-cam is-live-disabled";
    dom.btnRequestCam.textContent = "VOCÊ ESTÁ NO AR";
  } else if (myCam.requestingCut) {
    dom.btnRequestCam.disabled = false;
    dom.btnRequestCam.className = "btn-request-cam is-pending";
    dom.btnRequestCam.textContent = "Pedido enviado — cancelar";
  } else {
    dom.btnRequestCam.disabled = false;
    dom.btnRequestCam.className = "btn-request-cam";
    dom.btnRequestCam.textContent = "PEDIR CÂMERA";
  }
}

function renderTally() {
  if (state.role === "station") {
    dom.camActionWrap.hidden = true;
    renderStationGrid();
  } else {
    renderCamOperatorView();
  }
}

function renderAmberRequests() {
  const isStation = state.role === "station";
  const pending = isStation
    ? state.cameras
        .filter((c) => c.requestingCut && c.id !== state.activeCamId)
        .sort((a, b) => a.requestAt - b.requestAt)
    : [];

  const showBanner = pending.length > 0 || state.testAlertsActive;
  dom.amberFrame.classList.toggle("is-active", showBanner);
  dom.amberCutBanner.hidden = !showBanner;
  if (!showBanner) return;

  clearElement(dom.amberRequestsList);

  if (pending.length === 0 && state.testAlertsActive) {
    const row = createAmberRow({
      title: "TESTE DE ALERTA (ÂMBAR)",
      meta: "Simulação local de pedido de corte",
      cutLabel: "Encerrar teste",
      onCut: stopAlertsTest,
      onIgnore: stopAlertsTest
    });
    dom.amberRequestsList.appendChild(row);
    return;
  }

  for (const cam of pending) {
    const row = createAmberRow({
      title: `${cam.name} pedindo ar`,
      meta: cam.requestAt ? `Solicitado às ${formatTimeHHMM(cam.requestAt)}` : "Aguardando corte",
      cutLabel: `Cortar para ${cam.name}`,
      onCut: () => handleStationCut(cam.id),
      onIgnore: () => state.session?.dismissCutRequest(cam.id)
    });
    dom.amberRequestsList.appendChild(row);
  }
}

function createAmberRow({ title, meta, cutLabel, onCut, onIgnore }) {
  const row = document.createElement("div");
  row.className = "amber-request-row";

  const info = document.createElement("div");
  info.className = "amber-banner-info";
  const beacon = document.createElement("span");
  beacon.className = "amber-beacon";
  beacon.setAttribute("aria-hidden", "true");
  const texts = document.createElement("div");
  texts.className = "amber-banner-texts";
  const titleEl = document.createElement("strong");
  titleEl.className = "amber-banner-title";
  titleEl.textContent = title;
  const metaEl = document.createElement("span");
  metaEl.className = "amber-banner-meta";
  metaEl.textContent = meta;
  texts.appendChild(titleEl);
  texts.appendChild(metaEl);
  info.appendChild(beacon);
  info.appendChild(texts);

  const actions = document.createElement("div");
  actions.className = "amber-banner-actions";
  const cutBtn = document.createElement("button");
  cutBtn.type = "button";
  cutBtn.className = "btn-amber-cut";
  cutBtn.textContent = cutLabel;
  cutBtn.addEventListener("click", onCut);
  const ignBtn = document.createElement("button");
  ignBtn.type = "button";
  ignBtn.className = "btn-amber-ignore";
  ignBtn.textContent = "Ignorar";
  ignBtn.addEventListener("click", onIgnore);
  actions.appendChild(cutBtn);
  actions.appendChild(ignBtn);

  row.appendChild(info);
  row.appendChild(actions);
  return row;
}

function renderChatMessages() {
  clearElement(dom.chatMessages);
  if (state.messages.length === 0) {
    const empty = document.createElement("p");
    empty.className = "chat-empty-msg";
    empty.textContent = "Sem mensagens nesta sala.";
    dom.chatMessages.appendChild(empty);
    return;
  }

  const mySenderId = state.role === "station" ? state.clientId : state.camId;
  const frag = document.createDocumentFragment();
  for (const msg of state.messages) {
    const item = document.createElement("div");
    item.className = msg.senderId === mySenderId ? "chat-msg is-mine" : "chat-msg";

    const hdr = document.createElement("div");
    hdr.className = "chat-msg-header";
    const sender = document.createElement("span");
    sender.className = "chat-msg-sender";
    sender.textContent = msg.senderName;
    const time = document.createElement("span");
    time.className = "chat-msg-time";
    time.textContent = formatTimeHHMM(msg.createdAt);
    hdr.appendChild(sender);
    hdr.appendChild(time);

    const body = document.createElement("div");
    body.className = "chat-msg-body";
    body.textContent = msg.text;

    item.appendChild(hdr);
    item.appendChild(body);
    frag.appendChild(item);
  }
  dom.chatMessages.appendChild(frag);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
}

function renderChatBar() {
  const last = state.messages[state.messages.length - 1] || null;
  dom.chatPreviewText.textContent = last ? `${last.senderName}: ${last.text}` : "Nenhuma mensagem ainda";

  const hasUnread = !state.isChatOpen && state.unreadCount > 0;
  const showAlert = hasUnread || (state.testAlertsActive && !state.isChatOpen);
  dom.chatDock.classList.toggle("is-chat-alert", showAlert);

  if (showAlert) {
    const n = hasUnread ? state.unreadCount : 1;
    dom.chatUnreadBadge.textContent = n > 99 ? "99+" : String(n);
    dom.chatUnreadBadge.hidden = false;
    dom.chatAlertRibbonText.textContent = hasUnread && state.latestUnreadMsg
      ? `${state.latestUnreadMsg.senderName}: "${state.latestUnreadMsg.text}"`
      : "Simulação local de Alerta 2 (Azul/Ciano — Nova mensagem)";
    dom.chatAlertRibbon.hidden = false;
  } else {
    dom.chatUnreadBadge.hidden = true;
    dom.chatAlertRibbon.hidden = true;
  }

  dom.chatDrawer.hidden = !state.isChatOpen;
  dom.btnChatToggle.setAttribute("aria-expanded", String(state.isChatOpen));
  dom.chatChevronLabel.textContent = state.isChatOpen ? "Fechar" : "Abrir";
  updateBackdrop();
}

function updateBackdrop() {
  dom.overlayBackdrop.hidden = !(state.isChatOpen || state.isManageOpen);
}

function setChatOpen(open) {
  state.isChatOpen = Boolean(open);
  if (state.isChatOpen) {
    state.isManageOpen = false;
    dom.manageCamsModal.hidden = true;
    state.unreadCount = 0;
    state.latestUnreadMsg = null;
    resetClearChat();
    renderChatMessages();
  }
  renderChatBar();
}

/* ==========================================================================
   MODAL: GERENCIAR CÂMERAS (EXCLUSIVO CENTRAL)
   ========================================================================== */
function setManageOpen(open) {
  if (state.role !== "station") return;
  state.isManageOpen = Boolean(open);
  if (state.isManageOpen) {
    state.isChatOpen = false;
    renderChatBar();
    renderManageCamsList();
  } else {
    state.deleteConfirmCamId = null;
  }
  dom.manageCamsModal.hidden = !state.isManageOpen;
  updateBackdrop();
}

function renderManageCamsList() {
  clearElement(dom.manageCamsList);
  const frag = document.createDocumentFragment();
  const canDelete = state.cameras.length > 1;

  for (const cam of state.cameras) {
    const row = document.createElement("div");
    row.className = "manage-cam-row";

    const inputs = document.createElement("div");
    inputs.className = "manage-cam-inputs";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "text-input";
    nameInput.maxLength = 48;
    nameInput.value = cam.name;
    nameInput.placeholder = "Nome da câmera";

    const obsInput = document.createElement("input");
    obsInput.type = "text";
    obsInput.className = "text-input";
    obsInput.maxLength = 80;
    obsInput.value = cam.obsSceneName || "";
    obsInput.placeholder = "Cena OBS (opcional)";

    inputs.appendChild(nameInput);
    inputs.appendChild(obsInput);

    const actions = document.createElement("div");
    actions.className = "manage-cam-actions";

    const meta = document.createElement("span");
    meta.className = "manage-cam-meta";
    meta.textContent = cam.id;
    actions.appendChild(meta);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "btn-secondary-inline";
    saveBtn.textContent = "Salvar";
    saveBtn.addEventListener("click", async () => {
      try {
        await state.session?.updateCamera(cam.id, {
          name: nameInput.value,
          obsSceneName: obsInput.value
        });
        showFeedback(`"${sanitizeName(nameInput.value, cam.name)}" salva!`, "neutral", 2600);
      } catch (err) {
        console.error("[Tally] Erro ao salvar câmera:", err);
        showFeedback("Erro ao salvar câmera no Firebase.", "wait", 4000);
      }
    });
    actions.appendChild(saveBtn);

    const linkBtn = document.createElement("button");
    linkBtn.type = "button";
    linkBtn.className = "btn-secondary-inline";
    linkBtn.textContent = "Link";
    linkBtn.addEventListener("click", () => {
      const url = buildAppUrl({ sala: state.room, role: "cam", camId: cam.id });
      copyOrShare(url, cam.name);
    });
    actions.appendChild(linkBtn);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-secondary-inline";
    delBtn.disabled = !canDelete;
    const isConfirming = state.deleteConfirmCamId === cam.id;
    if (isConfirming) delBtn.classList.add("btn-danger-confirm");
    delBtn.textContent = isConfirming ? "Confirmar?" : "Remover";
    delBtn.addEventListener("click", async () => {
      if (!canDelete) return;
      if (state.deleteConfirmCamId !== cam.id) {
        state.deleteConfirmCamId = cam.id;
        if (state.deleteConfirmTimer) window.clearTimeout(state.deleteConfirmTimer);
        state.deleteConfirmTimer = window.setTimeout(() => {
          state.deleteConfirmCamId = null;
          renderManageCamsList();
        }, 4000);
        renderManageCamsList();
        return;
      }
      state.deleteConfirmCamId = null;
      try {
        await state.session?.removeCamera(cam.id);
      } catch (err) {
        console.error("[Tally] Erro ao remover câmera:", err);
        showFeedback("Erro ao remover câmera no Firebase.", "wait", 4000);
      }
    });
    actions.appendChild(delBtn);

    row.appendChild(inputs);
    row.appendChild(actions);
    frag.appendChild(row);
  }

  dom.manageCamsList.appendChild(frag);
}

/* ==========================================================================
   AÇÕES
   ========================================================================== */
async function handleStationCut(targetCamId) {
  if (state.role !== "station" || !state.session) return;
  stopAlertsTest();
  try {
    const res = await state.session.setActiveCam(targetCamId, { isManualOverride: true });
    if (res?.switchedToManual) {
      showFeedback("Override manual ativado (OBS Auto pausado)", "wait", 3500);
    }
  } catch (err) {
    console.error("[Tally] Erro ao cortar câmera:", err);
    showFeedback("Erro ao cortar câmera no banco. Verifique conexão e regras.", "wait", 4500);
  }
}

async function handleSendChat(rawText) {
  const clean = String(rawText || "").trim().slice(0, 240);
  if (!clean || !state.session) return;
  try {
    await state.session.sendMessage(clean);
  } catch (err) {
    console.error("[Tally] Erro ao enviar mensagem:", err);
    showFeedback("Erro ao enviar mensagem no chat.", "wait", 4000);
  }
}

function resetClearChat() {
  state.clearChatPending = false;
  if (state.clearChatTimer) window.clearTimeout(state.clearChatTimer);
  dom.btnClearChat.classList.remove("btn-danger-confirm");
  dom.btnClearChat.textContent = "Limpar chat";
}

async function handleClearChat() {
  if (state.role !== "station" || !state.session) return;
  if (!state.clearChatPending) {
    state.clearChatPending = true;
    dom.btnClearChat.classList.add("btn-danger-confirm");
    dom.btnClearChat.textContent = "Confirmar?";
    state.clearChatTimer = window.setTimeout(resetClearChat, 4000);
    return;
  }
  resetClearChat();
  try {
    await state.session.clearMessages();
  } catch (err) {
    console.error("[Tally] Erro ao limpar chat:", err);
    showFeedback("Erro ao limpar o chat.", "wait", 4000);
  }
}

function stopAlertsTest() {
  if (!state.testAlertsActive) return;
  state.testAlertsActive = false;
  if (state.testAlertsTimer) window.clearTimeout(state.testAlertsTimer);
  dom.btnTestAlerts.classList.remove("is-testing");
  dom.testAlertsLabel.textContent = "Testar";
  renderAmberRequests();
  renderChatBar();
}

function toggleAlertsTest() {
  if (state.testAlertsActive) return stopAlertsTest();
  if (state.isChatOpen) setChatOpen(false);
  state.testAlertsActive = true;
  dom.btnTestAlerts.classList.add("is-testing");
  dom.testAlertsLabel.textContent = "Parar";
  renderAmberRequests();
  renderChatBar();
  triggerVibration([140, 80, 140]);
  state.testAlertsTimer = window.setTimeout(stopAlertsTest, 5000);
}

/* ==========================================================================
   SETUP PREVIEW E ENTRADA NA SALA
   ========================================================================== */
function populateSetupCamSelect(cams, preferredCamId) {
  const prev = preferredCamId || dom.setupCamSelect.value || "cam-2";
  clearElement(dom.setupCamSelect);
  for (const cam of cams) {
    const opt = document.createElement("option");
    opt.value = cam.id;
    opt.textContent = cam.name;
    dom.setupCamSelect.appendChild(opt);
  }
  if (cams.some((c) => c.id === prev)) dom.setupCamSelect.value = prev;
  else if (cams[1]) dom.setupCamSelect.value = cams[1].id;
  else if (cams[0]) dom.setupCamSelect.value = cams[0].id;
}

async function startSetupCameraPreview(roomCode) {
  if (state.previewUnsub) {
    state.previewUnsub();
    state.previewUnsub = null;
  }
  const preferred = localStorage.getItem(STORAGE_KEYS.CAM_ID) || "cam-2";
  state.previewUnsub = await subscribeRoomCamerasPreview(roomCode, (cams, mode) => {
    dom.setupDemoBadge.hidden = mode !== "demo";
    populateSetupCamSelect(cams, dom.setupCamSelect.value || preferred);
  });
}

async function enterLiveRoom({ room, role, camId = "cam-2", stationName = "" }) {
  const cleanRoom = sanitizeRoomId(room);
  const cleanRole = role === "cam" ? "cam" : "station";
  const cleanCamId = sanitizeCamId(camId) || "cam-2";
  const cleanStation = sanitizeName(stationName, "Mesa OBS", 40);

  if (state.previewUnsub) { state.previewUnsub(); state.previewUnsub = null; }
  stopAlertsTest();
  if (state.session) { await state.session.destroy(); state.session = null; }

  try {
    localStorage.setItem(STORAGE_KEYS.ROOM, cleanRoom);
    localStorage.setItem(STORAGE_KEYS.ROLE, cleanRole);
    if (cleanRole === "cam") localStorage.setItem(STORAGE_KEYS.CAM_ID, cleanCamId);
    else localStorage.setItem(STORAGE_KEYS.STATION_NAME, cleanStation);
    sessionStorage.setItem(SESSION_KEYS.ROOM, cleanRoom);
    sessionStorage.setItem(SESSION_KEYS.ROLE, cleanRole);
    sessionStorage.setItem(SESSION_KEYS.CAM_ID, cleanCamId);
    sessionStorage.setItem(SESSION_KEYS.STATION_NAME, cleanStation);
  } catch (_) {}

  try {
    const url = new URL(window.location.href);
    url.searchParams.set("sala", cleanRoom);
    url.searchParams.set("role", cleanRole);
    url.searchParams.delete("trocar");
    if (cleanRole === "cam") {
      url.searchParams.set("camId", cleanCamId);
      url.searchParams.delete("station");
    } else {
      url.searchParams.delete("camId");
      url.searchParams.set("station", cleanStation);
    }
    window.history.replaceState({}, "", url.toString());
  } catch (_) {}

  state.room = cleanRoom;
  state.role = cleanRole;
  state.camId = cleanCamId;
  state.stationName = cleanStation;
  state.activeCamId = "cam-1";
  state.syncMode = "manual";
  state.cameras = [];
  state.onlineStations = [];
  state.onlineCamMap = {};
  state.messages = [];
  state.isChatOpen = false;
  state.isManageOpen = false;
  state.unreadCount = 0;
  state.latestUnreadMsg = null;
  state.initialStateLoaded = false;
  state.initialMessagesLoaded = false;
  state.lastFeedbackAt = Date.now();
  state.seenMessageIds.clear();
  state.prevRequestingIds.clear();

  const isStation = cleanRole === "station";
  dom.activeRoleBadge.textContent = isStation ? cleanStation : cleanCamId.toUpperCase();
  dom.activeRoleBadge.className = "role-badge " + (isStation ? "is-mesa" : "is-corte");
  dom.activeRoomLabel.textContent = cleanRoom;
  dom.btnManageCams.hidden = !isStation;
  dom.btnClearChat.hidden = !isStation;
  dom.manageCamsModal.hidden = true;
  dom.liveFeedback.hidden = true;

  renderSyncModeButton();
  renderQuickReplies();
  renderChatMessages();
  renderChatBar();
  dom.setupScreen.hidden = true;
  dom.liveScreen.hidden = false;
  requestWakeLock();

  const mySenderId = isStation ? state.clientId : cleanCamId;

  state.session = await createRoomSession({
    room: cleanRoom,
    role: cleanRole,
    camId: cleanCamId,
    displayName: cleanStation,
    stationKind: "station",
    clientId: state.clientId,
    callbacks: {
      onConnectionChange({ selfOnline, mode, stations, onlineCamMap }) {
        dom.liveDemoBadge.hidden = mode !== "demo";
        dom.selfConnPill.className = "status-pill " + (selfOnline ? "is-online" : "is-reconnecting");
        dom.selfConnText.textContent = selfOnline ? "Online" : "Reconectando...";

        state.onlineStations = stations || [];
        state.onlineCamMap = onlineCamMap || {};

        const count = state.onlineStations.length;
        dom.stationsPill.className = "status-pill " + (count > 0 ? "is-online" : "is-offline");
        dom.stationsText.textContent = count === 1 ? "1 central" : `${count} centrais`;
        dom.stationsPill.title = count > 0
          ? `Centrais online: ${state.onlineStations.map((s) => s.name).join(", ")}`
          : "Nenhuma central online";

        renderTally();
      },

      onStateChange(next) {
        const prevActive = state.activeCamId;
        const wasLoaded = state.initialStateLoaded;
        state.activeCamId = next.activeCamId;
        state.syncMode = next.syncMode;
        state.initialStateLoaded = true;

        renderSyncModeButton();
        renderTally();
        renderAmberRequests();

        if (wasLoaded && cleanRole === "cam" && prevActive !== cleanCamId && next.activeCamId === cleanCamId) {
          showFeedback("Você está no ar!", "live", 4200);
          triggerVibration([130]);
        }
      },

      onCamerasChange(list) {
        state.cameras = list;
        if (cleanRole === "cam") {
          const mine = getCameraById(cleanCamId);
          if (mine) dom.activeRoleBadge.textContent = mine.name;
        }
        // Vibração apenas para novos pedidos de corte na Central
        if (cleanRole === "station") {
          const currentReq = new Set(list.filter((c) => c.requestingCut && c.id !== state.activeCamId).map((c) => c.id));
          let hasNew = false;
          for (const id of currentReq) {
            if (!state.prevRequestingIds.has(id)) hasNew = true;
          }
          state.prevRequestingIds = currentReq;
          if (hasNew) triggerVibration([180, 90, 180]);
        }

        renderTally();
        renderAmberRequests();
        if (state.isManageOpen) renderManageCamsList();
      },

      onCutFeedback(fb) {
        if (cleanRole !== "cam" || !fb || fb.updatedAt <= state.lastFeedbackAt) return;
        state.lastFeedbackAt = fb.updatedAt;
        if (fb.type === "dismissed") {
          showFeedback("Aguarde", "wait", 4000);
          triggerVibration([70, 60, 70]);
        }
      },

      onMessagesChange(list) {
        if (!state.initialMessagesLoaded) {
          list.forEach((m) => state.seenMessageIds.add(m.id));
          state.initialMessagesLoaded = true;
          state.messages = list;
          renderChatMessages();
          renderChatBar();
          return;
        }
        if (list.length === 0) {
          state.seenMessageIds.clear();
          state.messages = [];
          state.unreadCount = 0;
          state.latestUnreadMsg = null;
          renderChatMessages();
          renderChatBar();
          return;
        }
        let gotNew = false;
        for (const m of list) {
          if (!state.seenMessageIds.has(m.id)) {
            state.seenMessageIds.add(m.id);
            if (m.senderId !== mySenderId && !state.isChatOpen) {
              state.unreadCount += 1;
              state.latestUnreadMsg = m;
              gotNew = true;
            }
          }
        }
        state.messages = list;
        renderChatMessages();
        renderChatBar();
        if (gotNew) triggerVibration([85]);
      },

      onError() {
        showFeedback("Falha de conexão remota — verifique Firebase/regras.", "wait", 4500);
      }
    }
  });
}

async function returnToSetup() {
  stopAlertsTest();
  if (state.session) { await state.session.destroy(); state.session = null; }
  try { sessionStorage.removeItem(SESSION_KEYS.ROLE); } catch (_) {}
  dom.amberFrame.classList.remove("is-active");
  dom.manageCamsModal.hidden = true;
  dom.overlayBackdrop.hidden = true;
  dom.liveScreen.hidden = true;
  dom.setupScreen.hidden = false;
  refreshSetupHighlights();
  startSetupCameraPreview(dom.roomInput.value);
}

function refreshSetupHighlights() {
  const lastRole = localStorage.getItem(STORAGE_KEYS.ROLE);
  dom.savedPillStation.hidden = lastRole !== "station" && lastRole !== "transmissao";
  dom.savedPillCam.hidden = lastRole !== "cam" && lastRole !== "corte";
}

function bindEvents() {
  document.addEventListener("pointerdown", () => { if (!dom.liveScreen.hidden) requestWakeLock(); }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !dom.liveScreen.hidden) requestWakeLock();
  });

  let roomDebounce = null;
  dom.roomInput.addEventListener("input", () => {
    const slug = sanitizeRoomId(dom.roomInput.value);
    dom.roomSlugPreview.textContent = slug;
    window.clearTimeout(roomDebounce);
    roomDebounce = window.setTimeout(() => startSetupCameraPreview(slug), 250);
  });

  dom.btnShareSetup.addEventListener("click", () => {
    copyOrShare(buildAppUrl({ sala: sanitizeRoomId(dom.roomInput.value) }), "Sala", true);
  });

  dom.btnEnterStation.addEventListener("click", () => {
    enterLiveRoom({
      room: dom.roomInput.value,
      role: "station",
      stationName: dom.stationNameInput.value || "Mesa OBS"
    });
  });

  dom.btnEnterCam.addEventListener("click", () => {
    enterLiveRoom({
      room: dom.roomInput.value,
      role: "cam",
      camId: dom.setupCamSelect.value || "cam-2"
    });
  });

  dom.btnCopyCamLink.addEventListener("click", () => {
    const slug = sanitizeRoomId(dom.roomInput.value);
    const selectedCam = dom.setupCamSelect.value || "cam-2";
    copyOrShare(buildAppUrl({ sala: slug, role: "cam", camId: selectedCam }), selectedCam, true);
  });

  dom.btnSyncMode.addEventListener("click", async () => {
    if (!state.session || state.role !== "station") return;
    const next = state.syncMode === "obs" ? "manual" : "obs";
    try {
      await state.session.setSyncMode(next);
      showFeedback(next === "obs" ? "Sincronia automática com OBS ativada" : "Modo manual ativado (OBS pausado)", "neutral", 2800);
    } catch (err) {
      console.error("[Tally] Erro ao trocar modo OBS/Manual:", err);
      showFeedback("Erro ao trocar modo. Verifique conexão e regras do Firebase.", "wait", 4500);
    }
  });

  dom.btnManageCams.addEventListener("click", () => setManageOpen(true));
  dom.btnCloseManage.addEventListener("click", () => setManageOpen(false));

  dom.addCamForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = dom.newCamName.value.trim();
    if (!name || !state.session) return;
    try {
      await state.session.addCamera({ name, obsSceneName: dom.newCamObs.value.trim() });
      dom.newCamName.value = "";
      dom.newCamObs.value = "";
      showFeedback(`Câmera "${name}" adicionada!`, "neutral", 2600);
    } catch (err) {
      console.error("[Tally] Erro ao adicionar câmera:", err);
      showFeedback("Erro ao adicionar câmera no Firebase.", "wait", 4500);
    }
  });

  dom.btnCopyRoomLink.addEventListener("click", () => copyOrShare(buildAppUrl({ sala: state.room }), `Sala ${state.room}`));
  dom.btnCopyDockLink.addEventListener("click", () => copyOrShare(buildDockUrl(), "URL OBS Dock"));

  dom.btnVibrateToggle.addEventListener("click", () => {
    state.vibrateEnabled = !state.vibrateEnabled;
    try { localStorage.setItem(STORAGE_KEYS.VIBRATE, String(state.vibrateEnabled)); } catch (_) {}
    renderVibrateButton();
    if (state.vibrateEnabled) triggerVibration([60]);
  });

  dom.btnTestAlerts.addEventListener("click", toggleAlertsTest);
  dom.btnSwitchRole.addEventListener("click", returnToSetup);

  dom.btnRequestCam.addEventListener("click", async () => {
    if (state.role !== "cam" || !state.session || state.activeCamId === state.camId) return;
    const mine = getCameraById(state.camId);
    try {
      if (mine?.requestingCut) await state.session.cancelCutRequest(state.camId);
      else await state.session.requestCut(state.camId);
    } catch (err) {
      console.error("[Tally] Erro ao pedir/cancelar câmera:", err);
      showFeedback("Erro ao enviar pedido de corte.", "wait", 4000);
    }
  });

  dom.btnChatToggle.addEventListener("click", () => {
    if (state.testAlertsActive && !state.isChatOpen) stopAlertsTest();
    setChatOpen(!state.isChatOpen);
  });

  dom.overlayBackdrop.addEventListener("click", () => {
    setChatOpen(false);
    setManageOpen(false);
  });

  dom.btnClearChat.addEventListener("click", handleClearChat);

  dom.chatForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = dom.chatInput.value;
    if (!val.trim()) return;
    dom.chatInput.value = "";
    await handleSendChat(val);
  });
}

function normalizeRoleParam(val) {
  if (val === "station" || val === "transmissao") return "station";
  if (val === "cam" || val === "corte") return "cam";
  return null;
}

function init() {
  dom.setupDemoBadge.hidden = !shouldUseDemoMode();
  renderVibrateButton();
  bindEvents();

  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get("sala");
  const urlRole = normalizeRoleParam(params.get("role") || params.get("funcao"));
  const urlCamId = params.get("camId") || (params.get("funcao") === "corte" ? "cam-2" : null);
  const urlStation = params.get("station");
  const forceSetup = params.get("trocar") === "1";

  const savedRoom = localStorage.getItem(STORAGE_KEYS.ROOM) || "culto-principal";
  const savedRole = normalizeRoleParam(localStorage.getItem(STORAGE_KEYS.ROLE));
  const savedCam = localStorage.getItem(STORAGE_KEYS.CAM_ID) || "cam-2";
  const savedStation = localStorage.getItem(STORAGE_KEYS.STATION_NAME) || "Mesa OBS";

  const tabRole = normalizeRoleParam(sessionStorage.getItem(SESSION_KEYS.ROLE));
  const tabRoom = sessionStorage.getItem(SESSION_KEYS.ROOM);
  const tabCam = sessionStorage.getItem(SESSION_KEYS.CAM_ID);
  const tabStation = sessionStorage.getItem(SESSION_KEYS.STATION_NAME);

  const initialRoom = sanitizeRoomId(urlRoom || tabRoom || savedRoom);
  dom.roomInput.value = initialRoom;
  dom.roomSlugPreview.textContent = initialRoom;
  dom.stationNameInput.value = urlStation || tabStation || savedStation;
  refreshSetupHighlights();

  if (!forceSetup && urlRole) {
    enterLiveRoom({
      room: initialRoom,
      role: urlRole,
      camId: urlCamId || savedCam,
      stationName: urlStation || savedStation
    });
    return;
  }

  if (!forceSetup && tabRole) {
    enterLiveRoom({
      room: initialRoom,
      role: tabRole,
      camId: tabCam || savedCam,
      stationName: tabStation || savedStation
    });
    return;
  }

  const isNewUrlRoom = Boolean(urlRoom && sanitizeRoomId(urlRoom) !== sanitizeRoomId(savedRoom));
  if (!forceSetup && !isNewUrlRoom && savedRole) {
    enterLiveRoom({
      room: initialRoom,
      role: savedRole,
      camId: savedCam,
      stationName: savedStation
    });
    return;
  }

  startSetupCameraPreview(initialRoom);
}

init();
