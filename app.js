/**
 * app.js
 * Lógica principal do Tally Light + Intercom:
 * - Fluxo de identificação/sala com persistência em localStorage e link ?sala=codigo
 * - Painel Tally Light OLED (Transmissão clicável vs. Câmera de Corte somente leitura)
 * - Alerta Luminoso 1 (ÂMBAR #F59E0B): Pedido de Corte (tela inteira + banner de topo)
 * - Alerta Luminoso 2 (AZUL/CIANO #06B6D4): Nova mensagem no Chat (barra inferior + contador)
 * - Screen Wake Lock API com reativação automática em visibilitychange
 * - Renderização 100% segura com textContent (zero innerHTML)
 */

import {
  createRoomSession,
  isFirebaseConfigured,
  sanitizeRoomId
} from "./sync-adapter.js";

const STORAGE_KEYS = {
  ROOM: "tally_last_room",
  ROLE: "tally_last_role",
  VIBRATE: "tally_vibrate_on"
};

const SESSION_KEYS = {
  CLIENT_ID: "tally_tab_client_id",
  ACTIVE_ROOM: "tally_tab_room",
  ACTIVE_ROLE: "tally_tab_role"
};

const QUICK_MESSAGES = {
  corte: [
    "Pronto",
    "Ajustando foco",
    "Bateria baixa",
    "Saindo do ponto"
  ],
  transmissao: [
    "Segura 1 min",
    "Abre o plano",
    "Fecha no pregador",
    "Cortando agora"
  ]
};

const ROLE_LABELS = {
  transmissao: "Transmissão",
  corte: "Corte"
};

/* Elementos do DOM */
const dom = {
  amberFrame: document.getElementById("amber-screen-frame"),

  setupScreen: document.getElementById("setup-screen"),
  setupDemoBadge: document.getElementById("setup-demo-badge"),
  roomInput: document.getElementById("room-input"),
  roomSlugPreview: document.getElementById("room-slug-preview"),
  btnShareSetup: document.getElementById("btn-share-setup"),
  btnRoleTransmissao: document.getElementById("btn-role-transmissao"),
  btnRoleCorte: document.getElementById("btn-role-corte"),
  savedPillTransmissao: document.getElementById("saved-pill-transmissao"),
  savedPillCorte: document.getElementById("saved-pill-corte"),
  setupToast: document.getElementById("setup-toast"),

  liveScreen: document.getElementById("live-screen"),
  activeRoleBadge: document.getElementById("active-role-badge"),
  activeRoomLabel: document.getElementById("active-room-label"),
  liveDemoBadge: document.getElementById("live-demo-badge"),
  selfConnPill: document.getElementById("self-conn-pill"),
  selfConnText: document.getElementById("self-conn-text"),
  peerConnPill: document.getElementById("peer-conn-pill"),
  peerConnText: document.getElementById("peer-conn-text"),
  wakelockPill: document.getElementById("wakelock-pill"),

  btnVibrateToggle: document.getElementById("btn-vibrate-toggle"),
  vibrateLabel: document.getElementById("vibrate-label"),
  btnTestAlerts: document.getElementById("btn-test-alerts"),
  testAlertsLabel: document.getElementById("test-alerts-label"),
  btnShareLive: document.getElementById("btn-share-live"),
  btnSwitchRole: document.getElementById("btn-switch-role"),

  amberCutBanner: document.getElementById("amber-cut-banner"),
  amberBannerMeta: document.getElementById("amber-banner-meta"),
  btnCutNow: document.getElementById("btn-cut-now"),
  btnIgnoreCut: document.getElementById("btn-ignore-cut"),

  liveFeedback: document.getElementById("live-feedback"),

  tallyPrincipal: document.getElementById("tally-principal"),
  tallyCorte: document.getElementById("tally-corte"),
  youBadgePrincipal: document.getElementById("you-badge-principal"),
  youBadgeCorte: document.getElementById("you-badge-corte"),
  statusPrincipal: document.getElementById("status-principal"),
  statusCorte: document.getElementById("status-corte"),
  hintPrincipal: document.getElementById("hint-principal"),
  hintCorte: document.getElementById("hint-corte"),

  corteActionWrap: document.getElementById("corte-action-wrap"),
  btnRequestCam: document.getElementById("btn-request-cam"),

  chatBackdrop: document.getElementById("chat-backdrop"),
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

/* Estado em memória da aba atual */
const appState = {
  clientId: getOrCreateTabClientId(),
  session: null,
  room: "culto-principal",
  role: null,
  activeCam: "principal",
  cutRequest: {
    status: "idle",
    requestedAt: 0,
    updatedAt: 0,
    actor: "corte"
  },
  messages: [],
  isChatOpen: false,
  unreadCount: 0,
  latestUnreadMsg: null,

  initialStateLoaded: false,
  initialCutLoaded: false,
  initialMessagesLoaded: false,
  seenMessageIds: new Set(),

  vibrateEnabled: loadVibratePreference(),
  wakeLockSentinel: null,

  clearChatConfirmPending: false,
  clearChatTimer: null,

  feedbackTimer: null,
  setupToastTimer: null,

  testAlertsActive: false,
  testAlertsTimer: null
};

function getOrCreateTabClientId() {
  try {
    const existing = sessionStorage.getItem(SESSION_KEYS.CLIENT_ID);
    if (existing && /^[a-zA-Z0-9_-]{6,40}$/.test(existing)) {
      return existing;
    }
    const created = `cl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(SESSION_KEYS.CLIENT_ID, created);
    return created;
  } catch (_) {
    return `cl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }
}

function loadVibratePreference() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.VIBRATE);
    return raw === null ? true : raw === "true";
  } catch (_) {
    return true;
  }
}

function saveVibratePreference(enabled) {
  appState.vibrateEnabled = Boolean(enabled);
  try {
    localStorage.setItem(STORAGE_KEYS.VIBRATE, String(appState.vibrateEnabled));
  } catch (_) {}
  renderVibrateButton();
}

function triggerVibration(pattern) {
  if (!appState.vibrateEnabled) return;
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(pattern);
    } catch (_) {}
  }
}

function formatTimeHHMM(timestampMs) {
  const date = new Date(Number(timestampMs) || Date.now());
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

/* ==========================================================================
   SCREEN WAKE LOCK API (Manter tela acesa durante o culto)
   ========================================================================== */
async function requestScreenWakeLock() {
  if (typeof navigator === "undefined" || !("wakeLock" in navigator)) {
    dom.wakelockPill.textContent = "Sem WakeLock";
    dom.wakelockPill.classList.remove("is-active");
    return;
  }

  if (document.visibilityState !== "visible") return;
  if (appState.wakeLockSentinel && !appState.wakeLockSentinel.released) {
    dom.wakelockPill.textContent = "Tela ativa";
    dom.wakelockPill.classList.add("is-active");
    return;
  }

  try {
    const sentinel = await navigator.wakeLock.request("screen");
    appState.wakeLockSentinel = sentinel;
    dom.wakelockPill.textContent = "Tela ativa";
    dom.wakelockPill.classList.add("is-active");

    sentinel.addEventListener("release", () => {
      if (appState.wakeLockSentinel === sentinel) {
        dom.wakelockPill.textContent = "Tela livre";
        dom.wakelockPill.classList.remove("is-active");
      }
    });
  } catch (_) {
    dom.wakelockPill.textContent = "Tela padrão";
    dom.wakelockPill.classList.remove("is-active");
  }
}

/* ==========================================================================
   COMPARTILHAMENTO DE LINK DA SALA (?sala=codigo)
   ========================================================================== */
function buildRoomShareUrl(roomCode) {
  const slug = sanitizeRoomId(roomCode);
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("sala", slug);
  return url.toString();
}

async function shareRoomLink(roomCode, context = "live") {
  const slug = sanitizeRoomId(roomCode);
  const shareUrl = buildRoomShareUrl(slug);

  if (navigator.share) {
    try {
      await navigator.share({
        title: `Tally Live — Sala ${slug}`,
        text: `Entre na sala "${slug}" do Tally Light + Intercom:`,
        url: shareUrl
      });
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }

  try {
    await navigator.clipboard.writeText(shareUrl);
    if (context === "setup") {
      showSetupToast(`Link copiado: ?sala=${slug}`);
    } else {
      showLiveFeedback(`Link da sala "${slug}" copiado!`, "neutral", 3000);
    }
  } catch (_) {
    window.prompt("Copie o link da sala para compartilhar:", shareUrl);
  }
}

/* ==========================================================================
   FEEDBACKS TEMPORÁRIOS E TOASTS
   ========================================================================== */
function showSetupToast(message) {
  if (appState.setupToastTimer) {
    window.clearTimeout(appState.setupToastTimer);
  }
  dom.setupToast.textContent = message;
  dom.setupToast.hidden = false;
  appState.setupToastTimer = window.setTimeout(() => {
    dom.setupToast.hidden = true;
  }, 3500);
}

function showLiveFeedback(message, variant = "neutral", durationMs = 3800) {
  if (appState.feedbackTimer) {
    window.clearTimeout(appState.feedbackTimer);
  }
  dom.liveFeedback.textContent = message;
  dom.liveFeedback.classList.remove("is-live-now", "is-wait");
  if (variant === "live") {
    dom.liveFeedback.classList.add("is-live-now");
  } else if (variant === "wait") {
    dom.liveFeedback.classList.add("is-wait");
  }
  dom.liveFeedback.hidden = false;

  appState.feedbackTimer = window.setTimeout(() => {
    dom.liveFeedback.hidden = true;
  }, durationMs);
}

/* ==========================================================================
   RENDERIZAÇÃO DA UI (100% textContent — ZERO innerHTML)
   ========================================================================== */
function renderVibrateButton() {
  const on = appState.vibrateEnabled;
  dom.btnVibrateToggle.setAttribute("aria-pressed", String(on));
  dom.vibrateLabel.textContent = on ? "Vibrar: ON" : "Mudo";
}

function renderQuickReplies(role) {
  while (dom.quickReplies.firstChild) {
    dom.quickReplies.removeChild(dom.quickReplies.firstChild);
  }

  const presets = QUICK_MESSAGES[role] || [];
  for (const label of presets) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quick-reply-btn";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      handleSendChatMessage(label);
    });
    dom.quickReplies.appendChild(btn);
  }
}

function renderTallyCards() {
  const isPrincipalLive = appState.activeCam === "principal";
  const isCorteLive = appState.activeCam === "corte";
  const isMesa = appState.role === "transmissao";

  // Câmera Principal
  dom.tallyPrincipal.classList.toggle("is-on-air", isPrincipalLive);
  dom.tallyPrincipal.classList.toggle("is-standby", !isPrincipalLive);
  dom.tallyPrincipal.classList.toggle("is-readonly", !isMesa);
  dom.tallyPrincipal.setAttribute("aria-pressed", String(isPrincipalLive));
  dom.tallyPrincipal.setAttribute("aria-disabled", String(!isMesa));
  dom.statusPrincipal.textContent = isPrincipalLive ? "NO AR" : "ESPERA";
  dom.youBadgePrincipal.hidden = !isMesa;

  if (isMesa) {
    dom.hintPrincipal.textContent = isPrincipalLive
      ? "Câmera ativa na transmissão"
      : "Toque para cortar para Principal";
  } else {
    dom.hintPrincipal.textContent = isPrincipalLive
      ? "Mesa no ar (somente leitura)"
      : "Em espera (somente leitura)";
  }

  // Câmera de Corte
  dom.tallyCorte.classList.toggle("is-on-air", isCorteLive);
  dom.tallyCorte.classList.toggle("is-standby", !isCorteLive);
  dom.tallyCorte.classList.toggle("is-readonly", !isMesa);
  dom.tallyCorte.setAttribute("aria-pressed", String(isCorteLive));
  dom.tallyCorte.setAttribute("aria-disabled", String(!isMesa));
  dom.statusCorte.textContent = isCorteLive ? "NO AR" : "ESPERA";
  dom.youBadgeCorte.hidden = isMesa;

  if (isMesa) {
    dom.hintCorte.textContent = isCorteLive
      ? "Púlpito ativo na transmissão"
      : "Toque para cortar para Púlpito";
  } else {
    dom.hintCorte.textContent = isCorteLive
      ? "VOCÊ ESTÁ NO AR!"
      : "Aguardando corte da mesa";
  }
}

function renderCorteActionAndAmberAlert() {
  const isMesa = appState.role === "transmissao";
  const isCorteLive = appState.activeCam === "corte";
  const isCutPending = appState.cutRequest.status === "pending" && !isCorteLive;

  // Botão exclusivo da Câmera de Corte (Púlpito)
  dom.corteActionWrap.hidden = isMesa;
  if (!isMesa) {
    if (isCorteLive) {
      dom.btnRequestCam.disabled = true;
      dom.btnRequestCam.classList.remove("is-pending");
      dom.btnRequestCam.classList.add("is-live-disabled");
      dom.btnRequestCam.textContent = "VOCÊ ESTÁ NO AR";
    } else if (isCutPending) {
      dom.btnRequestCam.disabled = false;
      dom.btnRequestCam.classList.remove("is-live-disabled");
      dom.btnRequestCam.classList.add("is-pending");
      dom.btnRequestCam.textContent = "Pedido enviado — cancelar";
    } else {
      dom.btnRequestCam.disabled = false;
      dom.btnRequestCam.classList.remove("is-pending", "is-live-disabled");
      dom.btnRequestCam.textContent = "PEDIR CÂMERA";
    }
  }

  // Alerta Luminoso 1 (ÂMBAR #F59E0B) na tela da Transmissão (ou durante Teste de Alertas)
  const showAmberAlert = (isMesa && isCutPending) || appState.testAlertsActive;
  dom.amberFrame.classList.toggle("is-active", showAmberAlert);
  dom.amberCutBanner.hidden = !showAmberAlert;

  if (showAmberAlert) {
    if (appState.testAlertsActive && !(isMesa && isCutPending)) {
      dom.amberBannerMeta.textContent = "Simulação local de Alerta 1 (Âmbar)";
    } else {
      const reqTime = appState.cutRequest.requestedAt || appState.cutRequest.updatedAt;
      dom.amberBannerMeta.textContent = reqTime
        ? `Pedido recebido às ${formatTimeHHMM(reqTime)}`
        : "Sinal recebido do púlpito";
    }
  }
}

function renderChatMessagesList() {
  while (dom.chatMessages.firstChild) {
    dom.chatMessages.removeChild(dom.chatMessages.firstChild);
  }

  if (appState.messages.length === 0) {
    const empty = document.createElement("p");
    empty.className = "chat-empty-msg";
    empty.textContent = "Sem mensagens nesta sala. Use uma mensagem rápida acima ou digite abaixo.";
    dom.chatMessages.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const msg of appState.messages) {
    const isMine = msg.sender === appState.role;

    const item = document.createElement("div");
    item.className = isMine ? "chat-msg is-mine" : "chat-msg";

    const header = document.createElement("div");
    header.className = "chat-msg-header";

    const senderEl = document.createElement("span");
    senderEl.className = "chat-msg-sender";
    senderEl.textContent = ROLE_LABELS[msg.sender] || "Equipe";

    const timeEl = document.createElement("span");
    timeEl.className = "chat-msg-time";
    timeEl.textContent = formatTimeHHMM(msg.createdAt);

    header.appendChild(senderEl);
    header.appendChild(timeEl);

    const bodyEl = document.createElement("div");
    bodyEl.className = "chat-msg-body";
    bodyEl.textContent = msg.text;

    item.appendChild(header);
    item.appendChild(bodyEl);
    fragment.appendChild(item);
  }

  dom.chatMessages.appendChild(fragment);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
}

function renderChatBarAndCyanAlert() {
  const lastMsg = appState.messages[appState.messages.length - 1] || null;

  if (lastMsg) {
    const senderName = ROLE_LABELS[lastMsg.sender] || "Equipe";
    dom.chatPreviewText.textContent = `${senderName}: ${lastMsg.text}`;
  } else {
    dom.chatPreviewText.textContent = "Nenhuma mensagem ainda";
  }

  const hasRealUnread = !appState.isChatOpen && appState.unreadCount > 0;
  const showCyanAlert = hasRealUnread || (appState.testAlertsActive && !appState.isChatOpen);

  dom.chatDock.classList.toggle("is-chat-alert", showCyanAlert);

  if (showCyanAlert) {
    const badgeCount = hasRealUnread ? appState.unreadCount : 1;
    dom.chatUnreadBadge.textContent = badgeCount > 99 ? "99+" : String(badgeCount);
    dom.chatUnreadBadge.hidden = false;

    if (hasRealUnread && appState.latestUnreadMsg) {
      const senderName = ROLE_LABELS[appState.latestUnreadMsg.sender] || "Equipe";
      dom.chatAlertRibbonText.textContent = `Nova mensagem de ${senderName}: "${appState.latestUnreadMsg.text}"`;
    } else {
      dom.chatAlertRibbonText.textContent = "Simulação local de Alerta 2 (Azul/Ciano — Nova mensagem)";
    }
    dom.chatAlertRibbon.hidden = false;
  } else {
    dom.chatUnreadBadge.hidden = true;
    dom.chatAlertRibbon.hidden = true;
  }

  dom.chatDrawer.hidden = !appState.isChatOpen;
  dom.chatBackdrop.hidden = !appState.isChatOpen;
  dom.btnChatToggle.setAttribute("aria-expanded", String(appState.isChatOpen));
  dom.chatChevronLabel.textContent = appState.isChatOpen ? "Fechar" : "Abrir";
}

function setChatOpen(open) {
  appState.isChatOpen = Boolean(open);
  if (appState.isChatOpen) {
    appState.unreadCount = 0;
    appState.latestUnreadMsg = null;
    resetClearChatConfirm();
    renderChatMessagesList();
  }
  renderChatBarAndCyanAlert();
}

/* ==========================================================================
   TESTE LOCAL DOS DOIS ALERTAS SIMULTÂNEOS (ÂMBAR + AZUL/CIANO)
   ========================================================================== */
function stopAlertsTest() {
  if (!appState.testAlertsActive) return;
  appState.testAlertsActive = false;
  if (appState.testAlertsTimer) {
    window.clearTimeout(appState.testAlertsTimer);
    appState.testAlertsTimer = null;
  }
  dom.btnTestAlerts.classList.remove("is-testing");
  dom.testAlertsLabel.textContent = "Testar";
  renderCorteActionAndAmberAlert();
  renderChatBarAndCyanAlert();
}

function toggleAlertsTest() {
  if (appState.testAlertsActive) {
    stopAlertsTest();
    return;
  }

  // Fecha a gaveta para exibir claramente o pulso Azul/Ciano na barra inferior junto à borda Âmbar
  if (appState.isChatOpen) {
    appState.isChatOpen = false;
  }

  appState.testAlertsActive = true;
  dom.btnTestAlerts.classList.add("is-testing");
  dom.testAlertsLabel.textContent = "Parar";

  renderCorteActionAndAmberAlert();
  renderChatBarAndCyanAlert();
  triggerVibration([140, 80, 140]);

  appState.testAlertsTimer = window.setTimeout(() => {
    stopAlertsTest();
  }, 5000);
}

/* ==========================================================================
   CONFIRMAÇÃO EM DOIS CLIQUES PARA "LIMPAR CHAT" (APENAS TRANSMISSÃO)
   ========================================================================== */
function resetClearChatConfirm() {
  appState.clearChatConfirmPending = false;
  if (appState.clearChatTimer) {
    window.clearTimeout(appState.clearChatTimer);
    appState.clearChatTimer = null;
  }
  dom.btnClearChat.classList.remove("is-confirming");
  dom.btnClearChat.textContent = "Limpar chat";
}

async function handleClearChatClick() {
  if (appState.role !== "transmissao" || !appState.session) return;

  if (!appState.clearChatConfirmPending) {
    appState.clearChatConfirmPending = true;
    dom.btnClearChat.classList.add("is-confirming");
    dom.btnClearChat.textContent = "Confirmar limpar?";
    appState.clearChatTimer = window.setTimeout(() => {
      resetClearChatConfirm();
    }, 4000);
    return;
  }

  resetClearChatConfirm();
  await appState.session.clearMessages();
}

/* ==========================================================================
   ENTRADA E TROCA DE SALA / FUNÇÃO
   ========================================================================== */
async function enterLiveRoom(rawRoom, chosenRole) {
  const cleanRoom = sanitizeRoomId(rawRoom);
  const cleanRole = chosenRole === "corte" ? "corte" : "transmissao";

  stopAlertsTest();
  if (appState.session) {
    await appState.session.destroy();
    appState.session = null;
  }

  // Salva última escolha no localStorage (para próximos cultos) e no sessionStorage (isolamento por aba)
  try {
    localStorage.setItem(STORAGE_KEYS.ROOM, cleanRoom);
    localStorage.setItem(STORAGE_KEYS.ROLE, cleanRole);
  } catch (_) {}
  try {
    sessionStorage.setItem(SESSION_KEYS.ACTIVE_ROOM, cleanRoom);
    sessionStorage.setItem(SESSION_KEYS.ACTIVE_ROLE, cleanRole);
  } catch (_) {}

  // Atualiza URL com ?sala=codigo sem recarregar a página
  try {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("sala", cleanRoom);
    nextUrl.searchParams.delete("trocar");
    window.history.replaceState({}, "", nextUrl.toString());
  } catch (_) {}

  // Reseta estado transitório da sala
  appState.room = cleanRoom;
  appState.role = cleanRole;
  appState.activeCam = "principal";
  appState.cutRequest = { status: "idle", requestedAt: 0, updatedAt: 0, actor: "corte" };
  appState.messages = [];
  appState.isChatOpen = false;
  appState.unreadCount = 0;
  appState.latestUnreadMsg = null;
  appState.initialStateLoaded = false;
  appState.initialCutLoaded = false;
  appState.initialMessagesLoaded = false;
  appState.seenMessageIds.clear();

  // Configura cabeçalho e controles por função
  const isMesa = cleanRole === "transmissao";
  dom.activeRoleBadge.textContent = isMesa ? "TRANSMISSÃO" : "CORTE • PÚLPITO";
  dom.activeRoleBadge.classList.toggle("is-mesa", isMesa);
  dom.activeRoleBadge.classList.toggle("is-corte", !isMesa);
  dom.activeRoomLabel.textContent = cleanRoom;
  dom.btnClearChat.hidden = !isMesa;
  dom.liveFeedback.hidden = true;

  renderQuickReplies(cleanRole);
  renderTallyCards();
  renderCorteActionAndAmberAlert();
  renderChatMessagesList();
  renderChatBarAndCyanAlert();

  dom.setupScreen.hidden = true;
  dom.liveScreen.hidden = false;

  requestScreenWakeLock();

  // Inicia sessão em tempo real (Firebase ou Modo Demo Local)
  const session = await createRoomSession({
    room: cleanRoom,
    role: cleanRole,
    clientId: appState.clientId,
    callbacks: {
      onConnectionChange({ selfOnline, peerOnline, mode }) {
        dom.liveDemoBadge.hidden = mode !== "demo";
        dom.setupDemoBadge.hidden = mode !== "demo";

        dom.selfConnPill.classList.toggle("is-online", selfOnline);
        dom.selfConnPill.classList.toggle("is-reconnecting", !selfOnline);
        dom.selfConnText.textContent = selfOnline ? "Online" : "Reconectando...";

        const peerName = cleanRole === "transmissao" ? "Corte" : "Transmissão";
        dom.peerConnPill.classList.toggle("is-online", peerOnline);
        dom.peerConnPill.classList.toggle("is-offline", !peerOnline);
        dom.peerConnText.textContent = peerOnline ? `${peerName} online` : `${peerName} offline`;
      },

      onStateChange(nextState) {
        const prevCam = appState.activeCam;
        const wasLoaded = appState.initialStateLoaded;

        appState.activeCam = nextState.activeCam;
        appState.initialStateLoaded = true;

        renderTallyCards();
        renderCorteActionAndAmberAlert();

        // Feedback imediato para o operador do púlpito ao entrar no ar
        if (wasLoaded && cleanRole === "corte" && prevCam !== "corte" && nextState.activeCam === "corte") {
          showLiveFeedback("Você está no ar!", "live", 4200);
          triggerVibration([130]);
        }
      },

      onCutRequestChange(nextCut) {
        const prevStatus = appState.cutRequest.status;
        const prevUpdatedAt = appState.cutRequest.updatedAt;
        const wasLoaded = appState.initialCutLoaded;

        appState.cutRequest = nextCut;
        appState.initialCutLoaded = true;

        renderCorteActionAndAmberAlert();

        const isNewEvent = nextCut.updatedAt !== prevUpdatedAt || nextCut.status !== prevStatus;

        // Na Transmissão: vibra ao chegar pedido pendente
        if (
          cleanRole === "transmissao" &&
          nextCut.status === "pending" &&
          appState.activeCam !== "corte" &&
          (!wasLoaded || isNewEvent)
        ) {
          triggerVibration([180, 90, 180]);
        }

        // No Púlpito: mostra aviso breve "Aguarde" se a Transmissão dispensar o pedido
        if (
          wasLoaded &&
          cleanRole === "corte" &&
          nextCut.status === "dismissed" &&
          isNewEvent
        ) {
          showLiveFeedback("Aguarde", "wait", 4000);
          triggerVibration([70, 60, 70]);
        }
      },

      onMessagesChange(nextMessages) {
        if (!appState.initialMessagesLoaded) {
          for (const m of nextMessages) {
            appState.seenMessageIds.add(m.id);
          }
          appState.initialMessagesLoaded = true;
          appState.messages = nextMessages;
          renderChatMessagesList();
          renderChatBarAndCyanAlert();
          return;
        }

        // Se o chat foi limpo pela Transmissão
        if (nextMessages.length === 0) {
          appState.seenMessageIds.clear();
          appState.messages = [];
          appState.unreadCount = 0;
          appState.latestUnreadMsg = null;
          renderChatMessagesList();
          renderChatBarAndCyanAlert();
          return;
        }

        let gotNewFromPeer = false;
        for (const m of nextMessages) {
          if (!appState.seenMessageIds.has(m.id)) {
            appState.seenMessageIds.add(m.id);
            if (m.sender !== cleanRole && !appState.isChatOpen) {
              appState.unreadCount += 1;
              appState.latestUnreadMsg = m;
              gotNewFromPeer = true;
            }
          }
        }

        appState.messages = nextMessages;
        renderChatMessagesList();
        renderChatBarAndCyanAlert();

        if (gotNewFromPeer) {
          // Pulso único curto diferente do alerta de corte
          triggerVibration([85]);
        }
      },

      onError() {
        showLiveFeedback("Aviso: falha na conexão remota, verifique a configuração.", "wait", 4500);
      }
    }
  });

  appState.session = session;
}

async function returnToSetupScreen() {
  stopAlertsTest();
  if (appState.session) {
    await appState.session.destroy();
    appState.session = null;
  }
  try {
    sessionStorage.removeItem(SESSION_KEYS.ACTIVE_ROLE);
  } catch (_) {}

  dom.amberFrame.classList.remove("is-active");
  dom.liveScreen.hidden = true;
  dom.setupScreen.hidden = false;
  refreshSetupSavedHighlights();
}

function refreshSetupSavedHighlights() {
  let savedRole = null;
  try {
    savedRole = localStorage.getItem(STORAGE_KEYS.ROLE);
  } catch (_) {}

  const isLastMesa = savedRole === "transmissao";
  const isLastCorte = savedRole === "corte";

  dom.savedPillTransmissao.hidden = !isLastMesa;
  dom.savedPillCorte.hidden = !isLastCorte;
  dom.btnRoleTransmissao.classList.toggle("is-last-used", isLastMesa);
  dom.btnRoleCorte.classList.toggle("is-last-used", isLastCorte);
}

/* ==========================================================================
   HANDLERS DE INTERAÇÃO
   ========================================================================== */
async function handleSendChatMessage(text) {
  const clean = String(text || "").trim().slice(0, 240);
  if (!clean || !appState.session) return;
  await appState.session.sendMessage(clean);
}

function bindEvents() {
  // Requisita Wake Lock no primeiro toque e ao voltar para a aba/app
  document.addEventListener(
    "pointerdown",
    () => {
      if (!dom.liveScreen.hidden) {
        requestScreenWakeLock();
      }
    },
    { passive: true }
  );

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !dom.liveScreen.hidden) {
      requestScreenWakeLock();
    }
  });

  // Tela inicial: atualização ao vivo do slug da sala
  dom.roomInput.addEventListener("input", () => {
    dom.roomSlugPreview.textContent = sanitizeRoomId(dom.roomInput.value);
  });

  dom.btnShareSetup.addEventListener("click", () => {
    shareRoomLink(dom.roomInput.value, "setup");
  });

  dom.btnRoleTransmissao.addEventListener("click", () => {
    enterLiveRoom(dom.roomInput.value, "transmissao");
  });

  dom.btnRoleCorte.addEventListener("click", () => {
    enterLiveRoom(dom.roomInput.value, "corte");
  });

  // Cabeçalho da tela principal
  dom.btnVibrateToggle.addEventListener("click", () => {
    const next = !appState.vibrateEnabled;
    saveVibratePreference(next);
    if (next) {
      triggerVibration([60]);
    }
  });

  dom.btnTestAlerts.addEventListener("click", () => {
    toggleAlertsTest();
  });

  dom.btnShareLive.addEventListener("click", () => {
    shareRoomLink(appState.room, "live");
  });

  dom.btnSwitchRole.addEventListener("click", () => {
    returnToSetupScreen();
  });

  // Quadrados Tally Light (somente clicáveis pela Transmissão)
  dom.tallyPrincipal.addEventListener("click", () => {
    if (appState.role !== "transmissao" || !appState.session) return;
    appState.session.setActiveCam("principal");
  });

  dom.tallyCorte.addEventListener("click", () => {
    if (appState.role !== "transmissao" || !appState.session) return;
    stopAlertsTest();
    appState.session.setActiveCam("corte");
  });

  // Banner Âmbar no topo da Transmissão
  dom.btnCutNow.addEventListener("click", () => {
    if (appState.testAlertsActive && !(appState.role === "transmissao" && appState.cutRequest.status === "pending")) {
      stopAlertsTest();
      return;
    }
    stopAlertsTest();
    if (appState.role === "transmissao" && appState.session) {
      appState.session.setActiveCam("corte");
    }
  });

  dom.btnIgnoreCut.addEventListener("click", () => {
    if (appState.testAlertsActive && !(appState.role === "transmissao" && appState.cutRequest.status === "pending")) {
      stopAlertsTest();
      return;
    }
    stopAlertsTest();
    if (appState.role === "transmissao" && appState.session) {
      appState.session.dismissCutRequest();
    }
  });

  // Botão Pedir Câmera / Cancelar (exclusivo Câmera de Corte)
  dom.btnRequestCam.addEventListener("click", () => {
    if (appState.role !== "corte" || !appState.session) return;
    if (appState.activeCam === "corte") return;

    if (appState.cutRequest.status === "pending") {
      appState.session.cancelCutRequest();
    } else {
      appState.session.requestCut();
    }
  });

  // Gaveta de Chat
  dom.btnChatToggle.addEventListener("click", () => {
    if (appState.testAlertsActive && !appState.isChatOpen) {
      stopAlertsTest();
    }
    setChatOpen(!appState.isChatOpen);
  });

  dom.chatBackdrop.addEventListener("click", () => {
    setChatOpen(false);
  });

  dom.btnClearChat.addEventListener("click", () => {
    handleClearChatClick();
  });

  dom.chatForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const value = dom.chatInput.value;
    if (!value.trim()) return;
    dom.chatInput.value = "";
    await handleSendChatMessage(value);
  });
}

/* ==========================================================================
   BOOT INICIAL
   ========================================================================== */
function init() {
  const demoMode = !isFirebaseConfigured();
  dom.setupDemoBadge.hidden = !demoMode;
  dom.liveDemoBadge.hidden = !demoMode;

  renderVibrateButton();
  bindEvents();

  const params = new URLSearchParams(window.location.search);
  const urlRoomParam = params.get("sala");
  const urlRoleParam = params.get("funcao");
  const forceSetup = params.get("trocar") === "1";

  let savedRoom = "culto-principal";
  let savedRole = null;
  try {
    savedRoom = localStorage.getItem(STORAGE_KEYS.ROOM) || "culto-principal";
    savedRole = localStorage.getItem(STORAGE_KEYS.ROLE);
  } catch (_) {}

  let tabRoom = null;
  let tabRole = null;
  try {
    tabRoom = sessionStorage.getItem(SESSION_KEYS.ACTIVE_ROOM);
    tabRole = sessionStorage.getItem(SESSION_KEYS.ACTIVE_ROLE);
  } catch (_) {}

  const initialRoom = sanitizeRoomId(urlRoomParam || tabRoom || savedRoom);
  dom.roomInput.value = initialRoom;
  dom.roomSlugPreview.textContent = initialRoom;
  refreshSetupSavedHighlights();

  // 1. Atalho explícito via URL (?sala=...&funcao=transmissao|corte)
  if (!forceSetup && (urlRoleParam === "transmissao" || urlRoleParam === "corte")) {
    enterLiveRoom(initialRoom, urlRoleParam);
    return;
  }

  // 2. Recarregamento de uma aba já aberta mantém a função própria daquela aba
  if (!forceSetup && (tabRole === "transmissao" || tabRole === "corte")) {
    enterLiveRoom(initialRoom, tabRole);
    return;
  }

  // 3. Entrada rápida nos próximos cultos via localStorage (exceto se abrir link de sala nova diferente)
  const isDifferentUrlRoom = Boolean(urlRoomParam && sanitizeRoomId(urlRoomParam) !== sanitizeRoomId(savedRoom));
  if (
    !forceSetup &&
    !isDifferentUrlRoom &&
    (savedRole === "transmissao" || savedRole === "corte")
  ) {
    enterLiveRoom(initialRoom, savedRole);
  }
}

init();
