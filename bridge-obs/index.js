/**
 * bridge-obs/index.js
 * Ponte local leve: OBS Studio (WebSocket v5) -> Firebase Realtime Database (REST HTTPS).
 * Atualiza a câmera ativa SOMENTE quando a sala está com syncMode === "obs" (Auto).
 * Se a Central ativar "Manual" ou clicar manualmente em uma câmera, a ponte respeita e ignora.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { fileURLToPath } from "node:url";
import { OBSWebSocket } from "obs-websocket-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, "config.json");
const SCENES_MAP_PATH = path.join(__dirname, "scenes.map.json");
const DEFAULT_DB_URL = "https://tally-igreja-default-rtdb.firebaseio.com";

function loadJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    if (fallback !== null) return fallback;
    throw err;
  }
}

function sanitizeRoomId(raw) {
  const cleaned = String(raw || "")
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

async function runSetupWizard() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log("\n=== Configuracao rapida — Tally Live OBS Bridge ===");
    const passAns = await rl.question("Senha do WebSocket do OBS (Enter se sem senha): ");
    const portAns = (await rl.question("Porta do WebSocket [4455]: ")).trim() || "4455";
    const roomAns = (await rl.question("Codigo da sala [culto-principal]: ")).trim() || "culto-principal";
    const dbAns = (await rl.question(`URL do Firebase [${DEFAULT_DB_URL}]: `)).trim() || DEFAULT_DB_URL;

    const generated = {
      obs: {
        url: `ws://127.0.0.1:${Number(portAns) || 4455}`,
        password: passAns.trim()
      },
      firebase: {
        databaseURL: dbAns.replace(/\/+$/, ""),
        room: sanitizeRoomId(roomAns),
        authToken: ""
      },
      fallbackCamId: "",
      updatedBy: "OBS Bridge",
      reconnectDelayMs: 4000
    };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(generated, null, 2) + "\n", "utf8");
    console.log(`\nSalvo em ${CONFIG_PATH}!\n`);
    return generated;
  } finally {
    rl.close();
  }
}

const config = fs.existsSync(CONFIG_PATH) ? loadJson(CONFIG_PATH) : await runSetupWizard();
const scenesMap = loadJson(SCENES_MAP_PATH, {});

const obsUrl = String(config?.obs?.url || "ws://127.0.0.1:4455").trim();
const obsPassword = String(config?.obs?.password || "");
const dbUrl = String(config?.firebase?.databaseURL || "").trim().replace(/\/+$/, "");
const room = sanitizeRoomId(config?.firebase?.room || "culto-principal");
const authToken = String(config?.firebase?.authToken || "").trim();
const fallbackCamId = String(config?.fallbackCamId || "").trim();
const updatedBy = String(config?.updatedBy || "OBS Bridge").trim().slice(0, 64) || "OBS Bridge";
const reconnectDelayMs = Math.max(1500, Number(config?.reconnectDelayMs) || 4000);

if (!dbUrl.startsWith("https://")) {
  console.error("firebase.databaseURL inválida em config.json (precisa começar com https://).");
  process.exit(1);
}

function buildDbEndpoint(subPath) {
  const query = authToken ? `?auth=${encodeURIComponent(authToken)}` : "";
  return `${dbUrl}/rooms/${room}${subPath}.json${query}`;
}

async function fbGet(subPath) {
  const res = await fetch(buildDbEndpoint(subPath), { method: "GET" });
  if (!res.ok) throw new Error(`HTTP ${res.status} ao ler ${subPath}`);
  return res.json();
}

async function fbPatch(subPath, body) {
  const res = await fetch(buildDbEndpoint(subPath), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ao atualizar ${subPath}: ${txt}`);
  }
  return res.json();
}

function resolveTargetCamId(sceneName, camerasMap) {
  // 1. Mapeamento explícito em scenes.map.json
  const mapped = scenesMap[sceneName];
  if (mapped && camerasMap[mapped]) return mapped;

  // 2. Campo obsSceneName configurado na câmera dentro do app web
  for (const [id, cam] of Object.entries(camerasMap)) {
    if (cam && typeof cam.obsSceneName === "string" && cam.obsSceneName.trim() === sceneName) {
      return id;
    }
  }

  // 3. Fallback opcional
  if (fallbackCamId && camerasMap[fallbackCamId]) return fallbackCamId;

  return null;
}

async function syncSceneToFirebase(sceneName) {
  if (!sceneName) return;

  try {
    const [stateData, camerasData] = await Promise.all([
      fbGet("/state"),
      fbGet("/cameras")
    ]);

    const camerasMap = camerasData && typeof camerasData === "object" ? camerasData : null;
    if (!camerasMap || Object.keys(camerasMap).length === 0) {
      console.log(`[OBS] Sala "${room}" ainda sem câmeras cadastradas. Abra a Central uma vez.`);
      return;
    }

    const syncMode = stateData?.syncMode === "obs" ? "obs" : "manual";
    if (syncMode !== "obs") {
      console.log(`[OBS] Cena "${sceneName}" ignorada (sala "${room}" em modo Manual).`);
      return;
    }

    const targetCamId = resolveTargetCamId(sceneName, camerasMap);
    if (!targetCamId) {
      console.log(`[OBS] Cena "${sceneName}" sem câmera mapeada.`);
      return;
    }

    if (stateData?.activeCamId === targetCamId) {
      return;
    }

    const now = Date.now();
    const patchBody = {
      state: {
        activeCamId: targetCamId,
        syncMode: "obs",
        updatedAt: now,
        updatedBy
      }
    };

    for (const [id, cam] of Object.entries(camerasMap)) {
      const isLive = id === targetCamId;
      patchBody[`cameras/${id}/status`] = isLive ? "live" : "standby";
      if (isLive && cam?.requestingCut) {
        patchBody[`cameras/${id}/requestingCut`] = false;
        patchBody[`cameras/${id}/requestAt`] = 0;
        patchBody[`cutFeedback/${id}`] = {
          type: "accepted",
          updatedAt: now
        };
      }
    }

    // PATCH multi-caminho na sala (Firebase valida cada nó pelas regras de database.rules.json)
    await fbPatch("", patchBody);
    console.log(`[OBS] OK -> Cena "${sceneName}" ativou "${targetCamId}" na sala "${room}".`);
  } catch (err) {
    console.error(`[OBS] Erro ao sincronizar cena "${sceneName}":`, err.message);
  }
}

const obs = new OBSWebSocket();
let reconnectTimer = null;
let connecting = false;

function scheduleReconnect() {
  if (reconnectTimer) return;
  console.log(`[OBS] Reconectando em ${reconnectDelayMs / 1000}s...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectObs();
  }, reconnectDelayMs);
}

obs.on("ConnectionClosed", () => {
  console.warn("[OBS] Conexão encerrada.");
  scheduleReconnect();
});

obs.on("CurrentProgramSceneChanged", (event) => {
  const sceneName = event?.sceneName || "";
  console.log(`[OBS] Troca de cena detectada: "${sceneName}"`);
  syncSceneToFirebase(sceneName);
});

async function connectObs() {
  if (connecting) return;
  connecting = true;
  try {
    console.log(`[OBS] Conectando em ${obsUrl} (sala: ${room})...`);
    await obs.connect(obsUrl, obsPassword || undefined);
    console.log("[OBS] Conectado com sucesso!");
    const current = await obs.call("GetCurrentProgramScene");
    if (current?.currentProgramSceneName) {
      await syncSceneToFirebase(current.currentProgramSceneName);
    }
  } catch (err) {
    console.error("[OBS] Falha na conexão:", err.message);
    scheduleReconnect();
  } finally {
    connecting = false;
  }
}

process.on("SIGINT", async () => {
  console.log("\n[OBS] Encerrando ponte...");
  if (reconnectTimer) clearTimeout(reconnectTimer);
  try { await obs.disconnect(); } catch (_) {}
  process.exit(0);
});

connectObs();
