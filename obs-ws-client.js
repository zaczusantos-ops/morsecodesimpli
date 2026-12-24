/**
 * obs-ws-client.js
 * Cliente minimalista OBS WebSocket v5 para rodar direto dentro do
 * Custom Browser Dock do OBS Studio (zero Node.js / zero terminal).
 *
 * Usa apenas APIs nativas do navegador: WebSocket + crypto.subtle (SHA-256).
 */

const EVENT_SUBSCRIPTION_SCENES = 1 << 2; // 4

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function sha256Base64(text) {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToBase64(new Uint8Array(digest));
}

export async function computeObsAuth(password, salt, challenge) {
  const secret = await sha256Base64(`${password}${salt}`);
  return sha256Base64(`${secret}${challenge}`);
}

/**
 * Cria controlador de conexão OBS WebSocket v5 com reconexão automática.
 */
export function createObsWsClient({ onStatus, onSceneChange }) {
  let ws = null;
  let manualClose = false;
  let reconnectTimer = null;
  let currentCfg = { host: "127.0.0.1", port: 4455, password: "" };
  let reqSeq = 0;

  function emit(status, message = "") {
    onStatus?.({ status, message });
  }

  function clearReconnect() {
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function scheduleReconnect() {
    if (manualClose) return;
    clearReconnect();
    reconnectTimer = window.setTimeout(() => {
      openSocket();
    }, 3500);
  }

  function safeClose() {
    clearReconnect();
    if (ws) {
      const old = ws;
      ws = null;
      try { old.close(); } catch (_) {}
    }
  }

  function openSocket() {
    safeClose();
    manualClose = false;

    const host = String(currentCfg.host || "127.0.0.1").trim() || "127.0.0.1";
    const port = Math.min(65535, Math.max(1, Number(currentCfg.port) || 4455));
    const url = `ws://${host}:${port}`;

    emit("connecting", `Conectando em ${url}...`);

    try {
      ws = new WebSocket(url);
    } catch (err) {
      emit("error", "Navegador bloqueou ws:// local. Use bridge-obs/INICIAR.");
      return;
    }

    const activeWs = ws;
    let identified = false;

    activeWs.addEventListener("message", async (ev) => {
      if (ws !== activeWs) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }

      // op 0: Hello
      if (msg.op === 0) {
        const authInfo = msg.d?.authentication;
        const identifyData = {
          rpcVersion: 1,
          eventSubscriptions: EVENT_SUBSCRIPTION_SCENES
        };

        if (authInfo && authInfo.salt && authInfo.challenge) {
          if (!currentCfg.password) {
            manualClose = true;
            activeWs.close();
            emit("error", "OBS exige senha do WebSocket.");
            return;
          }
          try {
            identifyData.authentication = await computeObsAuth(
              currentCfg.password,
              authInfo.salt,
              authInfo.challenge
            );
          } catch (_) {
            manualClose = true;
            activeWs.close();
            emit("error", "Falha ao calcular autenticação SHA-256.");
            return;
          }
        }

        if (ws === activeWs && activeWs.readyState === WebSocket.OPEN) {
          activeWs.send(JSON.stringify({ op: 1, d: identifyData }));
        }
        return;
      }

      // op 2: Identified
      if (msg.op === 2) {
        identified = true;
        emit("connected", "Conectado ao OBS");
        reqSeq += 1;
        activeWs.send(JSON.stringify({
          op: 6,
          d: {
            requestType: "GetCurrentProgramScene",
            requestId: `scene_${reqSeq}`
          }
        }));
        return;
      }

      // op 7: RequestResponse (cena inicial ao conectar)
      if (msg.op === 7 && msg.d?.requestType === "GetCurrentProgramScene" && msg.d?.requestStatus?.result) {
        const sceneName = msg.d?.responseData?.currentProgramSceneName || "";
        if (sceneName) onSceneChange?.(sceneName);
        return;
      }

      // op 5: Event
      if (msg.op === 5 && msg.d?.eventType === "CurrentProgramSceneChanged") {
        const sceneName = msg.d?.eventData?.sceneName || "";
        if (sceneName) onSceneChange?.(sceneName);
      }
    });

    activeWs.addEventListener("close", (ev) => {
      if (ws !== activeWs) return;
      ws = null;
      if (manualClose) {
        emit("disconnected", "Desconectado");
        return;
      }
      if (ev.code === 4009) {
        manualClose = true;
        emit("error", "Senha do WebSocket do OBS incorreta.");
        return;
      }
      if (!identified && ev.code === 1006) {
        emit("error", "Não conectou (ative o WebSocket no OBS ou verifique porta).");
      } else {
        emit("reconnecting", "OBS offline — reconectando...");
      }
      scheduleReconnect();
    });

    activeWs.addEventListener("error", () => {
      if (ws !== activeWs) return;
      // Evento close seguinte traz o código e agenda reconexão
    });
  }

  return {
    connect({ host = "127.0.0.1", port = 4455, password = "" } = {}) {
      currentCfg = { host, port, password };
      openSocket();
    },
    disconnect() {
      manualClose = true;
      safeClose();
      emit("disconnected", "Desconectado");
    }
  };
}
