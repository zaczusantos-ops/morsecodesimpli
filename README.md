<div align="center">

# 🎬 Tally Live + Intercom (`morsecodesimpli`)

**Sinalização Tally Light multi-câmera e Intercom silencioso em tempo real para transmissões ao vivo & OBS Studio**  
*Real-time multi-camera Tally Light & silent studio Intercom PWA for live broadcasts & OBS Studio*

[![Live App](https://img.shields.io/badge/Live_App-GitHub_Pages-38BDF8?style=for-the-badge&logo=githubpages&logoColor=0B1020)](https://zaczusantos-ops.github.io/morsecodesimpli/)
[![Instant Demo](https://img.shields.io/badge/Instant_Demo-Local_Mode_(%3Fdemo%3D1)-F59E0B?style=for-the-badge&logo=googlechrome&logoColor=0B1020)](https://zaczusantos-ops.github.io/morsecodesimpli/?sala=demo&role=station&station=Central&demo=1)
[![OBS Dock](https://img.shields.io/badge/OBS_Studio-Custom_Browser_Dock-818CF8?style=for-the-badge&logo=obsstudio&logoColor=white)](https://zaczusantos-ops.github.io/morsecodesimpli/dock.html?sala=demo&station=OBS%20Dock&demo=1)
[![Stack](https://img.shields.io/badge/Vanilla_JS-ES_Modules_%2B_Firebase-0B1020?style=for-the-badge&logo=javascript&logoColor=38BDF8)](#architecture--arquitetura)

[🇧🇷 Português](#-português) · [🇺🇸 English](#-english)

</div>

---

## 🇧🇷 Português

> **Nota sobre o nome do repositório:** Embora o slug do repositório seja `morsecodesimpli`, este projeto evoluiu para um sistema completo de **Tally Light multi-câmera + Intercom silencioso** para equipes de transmissão ao vivo e **OBS Studio**.

### Visão Geral

O **Tally Live + Intercom** é um aplicativo web **mobile-first** (PWA, zero build — HTML5, CSS3 e ES Modules puros) projetado para coordenar operadores de câmera e a mesa de corte em tempo real sem ruído de rádio. Funciona diretamente no navegador de celulares e computadores via **Firebase Realtime Database**, em **Modo Demo Local** (`BroadcastChannel` + `localStorage`) ou acoplado diretamente ao **OBS Studio** via **Custom Browser Dock** e **OBS WebSocket v5**.

### Principais Recursos

- **Multi-câmera dinâmica:** inicia com `cam-1` (*Câmera Principal*) e `cam-2` (*Câmera de Corte*), permitindo adicionar, renomear, vincular `obsSceneName` e remover câmeras ao vivo diretamente pela Central.
- **Múltiplas Centrais com presença em tempo real:** conecte múltiplas estações (*Mesa OBS*, *Diretor*, *Monitor Auxiliar* ou `dock.html`) com detecção automática de desconexão (`onDisconnect()`).
- **Dois canais visuais distintos e simultâneos:**
  - **Âmbar (`#F59E0B`) — Pedidos de corte:** múltiplas câmeras podem solicitar corte ao mesmo tempo, exibindo alertas individuais e banner superior (*"Cortar para [Nome]"* / *"Ignorar"*).
  - **Ciano (`#06B6D4`) — Intercom silencioso:** chat instantâneo com identificação do remetente, horário, respostas rápidas de 1 toque e renderização segura via `textContent` (máx. 240 caracteres).
- **OBS Custom Browser Dock (`dock.html`):** painel compacto (280–420 px) em tema escuro nativo do OBS, com alternância **OBS Auto / Manual**, conexão direta via WebSocket local (`obs-ws-client.js`), pedidos ativos e mini-chat.
- **Override Manual seguro:** clicar manualmente em uma câmera durante **OBS Auto** pausa a sincronização automática e retorna ao modo **Manual** até o operador reativar **OBS Auto**.
- **PWA + Wake Lock:** mantém a tela dos celulares acesa durante toda a transmissão.

### Testar Instantaneamente (Modo Demo Local)

Passando `?demo=1` na URL (ou quando `firebase-config.js` usa placeholders), o app sincroniza abas locais no mesmo navegador via `BroadcastChannel` + `localStorage`:

```bash
python3 -m http.server 8000
```

Abra abas lado a lado (localmente ou na versão publicada no GitHub Pages):
1. **Central:** [`?sala=culto&role=station&station=Mesa%20OBS&demo=1`](https://zaczusantos-ops.github.io/morsecodesimpli/?sala=culto&role=station&station=Mesa%20OBS&demo=1)
2. **Câmera 2:** [`?sala=culto&role=cam&camId=cam-2&demo=1`](https://zaczusantos-ops.github.io/morsecodesimpli/?sala=culto&role=cam&camId=cam-2&demo=1)
3. **OBS Dock (~320 px):** [`dock.html?sala=culto&station=OBS%20Dock&demo=1`](https://zaczusantos-ops.github.io/morsecodesimpli/dock.html?sala=culto&station=OBS%20Dock&demo=1)

### Integração com Firebase & OBS Studio

1. **Firebase Realtime Database:** configure seu objeto `firebaseConfig` (com `databaseURL`) em [`firebase-config.js`](./firebase-config.js) e publique as regras de validação de [`database.rules.json`](./database.rules.json) no Console do Firebase.
2. **OBS Studio Custom Browser Dock:** acesse **Painéis (Docks) → Painéis de navegador personalizados...**, adicione `Tally Live` apontando para:
   ```text
   https://zaczusantos-ops.github.io/morsecodesimpli/dock.html?sala=culto-principal&station=OBS%20Dock
   ```
3. **Ponte local opcional (`bridge-obs/`):** caso o navegador/CEF do OBS bloqueie `ws://127.0.0.1:4455`, execute a ponte Node.js (`obs-websocket-js` v5 → Firebase REST HTTPS) seguindo [`bridge-obs/README.md`](./bridge-obs/README.md):
   ```bash
   cd bridge-obs
   npm install
   cp config.example.json config.json
   npm start
   ```
   *(Scripts de 1 clique disponíveis: [`bridge-obs/INICIAR_WINDOWS.bat`](./bridge-obs/INICIAR_WINDOWS.bat) e [`bridge-obs/INICIAR_LINUX.sh`](./bridge-obs/INICIAR_LINUX.sh)).*

---

## 🇺🇸 English

> **Repository naming note:** Although the repository slug is `morsecodesimpli`, this project evolved into a full **multi-camera Tally Light + silent studio Intercom** web system for live production teams and **OBS Studio**.

### Overview

**Tally Live + Intercom** is a lightweight, zero-build, mobile-first **PWA** (pure HTML5, CSS3, and ES Modules) built to coordinate camera operators and broadcast directors in real time without audio headset clutter. It runs directly in mobile and desktop browsers backed by **Firebase Realtime Database**, ships with an offline **Local Demo Mode** (`BroadcastChannel` + `localStorage`), and integrates directly with **OBS Studio** via a dedicated **Custom Browser Dock** and **OBS WebSocket v5**.

### Key Features

- **Dynamic multi-camera management:** Starts with `cam-1` and `cam-2`, letting directors add, rename, map `obsSceneName`, and remove cameras live from the Control Station.
- **Multi-station live presence:** Connect multiple control stations (*OBS Desk*, *Director*, *Aux Monitor*, or `dock.html`) with automatic disconnect cleanup via `onDisconnect()`.
- **Dual visual alert channels:**
  - **Amber (`#F59E0B`) — Cut requests:** Simultaneous cut requests from multiple cameras with per-camera indicators and a top action banner (*Cut to [Camera]* / *Dismiss*).
  - **Cyan (`#06B6D4`) — Silent intercom:** Real-time low-latency studio chat with sender tags, timestamps, one-tap quick cues, and XSS-safe `textContent` rendering (240-char limit).
- **OBS Custom Browser Dock (`dock.html`):** Ultra-compact (280–420 px) dark OBS-themed panel featuring an **OBS Auto / Manual** toggle, direct browser WebSocket client (`obs-ws-client.js`), live cut alerts, and mini-chat.
- **Safe Manual Override:** Clicking any camera manually while in **OBS Auto** pauses automated scene syncing and falls back to **Manual** until explicitly re-enabled.
- **PWA + Screen Wake Lock:** Installable on mobile devices with Wake Lock support to prevent screen dimming during broadcasts.

### Instant Tryout (Local Demo Mode)

Append `?demo=1` to synchronize multiple tabs in the same browser using `BroadcastChannel` + `localStorage` (no Firebase setup required):

```bash
python3 -m http.server 8000
```

Open side-by-side tabs (locally or directly on GitHub Pages):
1. **Control Station:** [`?sala=culto&role=station&station=Mesa%20OBS&demo=1`](https://zaczusantos-ops.github.io/morsecodesimpli/?sala=culto&role=station&station=Mesa%20OBS&demo=1)
2. **Camera Operator (`cam-2`):** [`?sala=culto&role=cam&camId=cam-2&demo=1`](https://zaczusantos-ops.github.io/morsecodesimpli/?sala=culto&role=cam&camId=cam-2&demo=1)
3. **OBS Dock (~320 px):** [`dock.html?sala=culto&station=OBS%20Dock&demo=1`](https://zaczusantos-ops.github.io/morsecodesimpli/dock.html?sala=culto&station=OBS%20Dock&demo=1)

---

## Architecture / Arquitetura

| Path | Role / Função |
| --- | --- |
| [`index.html`](./index.html), [`style.css`](./style.css), [`app.js`](./app.js) | Main PWA (Control Station & Camera Operator views + Wake Lock) |
| [`dock.html`](./dock.html), [`dock.css`](./dock.css), [`dock.js`](./dock.js) | Compact OBS Studio Custom Browser Dock UI |
| [`sync-adapter.js`](./sync-adapter.js) | Unified Firebase RTDB + Local Demo (`BroadcastChannel`/`localStorage`) layer |
| [`obs-ws-client.js`](./obs-ws-client.js) | Direct browser OBS WebSocket v5 client |
| [`firebase-config.js`](./firebase-config.js) & [`database.rules.json`](./database.rules.json) | Firebase config & schema-validated RTDB security rules |
| [`bridge-obs/`](./bridge-obs/) | Optional Node.js (`>=18`) OBS WebSocket v5 → Firebase REST HTTPS bridge |
| [`manifest.json`](./manifest.json), [`icon.svg`](./icon.svg), [`icon-maskable.svg`](./icon-maskable.svg) | PWA metadata & vector icons |

---

<div align="center">

Part of the scientific & engineering portfolio by **[@zaczusantos-ops](https://github.com/zaczusantos-ops)** · **[Portfolio Hub](https://zaczusantos-ops.github.io)**

</div>
