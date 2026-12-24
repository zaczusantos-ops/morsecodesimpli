# Tally Live + Intercom (Multi-Câmera & OBS Studio)

Aplicativo web **mobile-first** leve (HTML5, CSS3 e ES Modules puros, sem build) de **Tally Light + Intercom silencioso**, pronto para **GitHub Pages**, **Firebase Realtime Database**, **OBS Custom Browser Dock** e sincronia automática com o **OBS Studio** via ponte local.

## O que há de novo nesta versão
- **Multi-câmera dinâmica:** comece com `cam-1` (**Câmera Principal**) e `cam-2` (**Câmera de Corte**) e adicione/renomeie/remova câmeras ao vivo pelo botão **Câmeras** na Central (com confirmação em 2 cliques e vínculo opcional com `obsSceneName`).
- **Múltiplas Centrais:** entre como `"Mesa OBS"`, `"Diretor"`, `"Monitor Auxiliar"` ou **`dock.html`**, com presença em tempo real via `onDisconnect()`.
- **Alertas distintos e simultâneos:**
  - **Âmbar (`#F59E0B`):** pedidos de corte simultâneos de várias câmeras no próprio bloco + banner no topo (**"Cortar para [Nome]"** / **"Ignorar"**).
  - **Azul/Ciano (`#06B6D4`):** chat silencioso com remetente real (`Câmera 3 - Coral`, `Mesa OBS`), horário, botões de 1 toque e renderização 100% segura via `textContent` (máx. 240 chars).
- **OBS Custom Browser Dock (`./dock.html`):** painel ultra-compacto (280–420px) com tema escuro do OBS, toggle **OBS Auto / Manual**, pedidos ativos e mini-chat.
- **Override Manual:** clicar manualmente em uma câmera durante **OBS Auto** pausa o OBS e volta para **Manual** até o operador reativar **OBS Auto**.

---

## Arquivos principais
- `./index.html`, `./style.css`, `./app.js` — App principal (Central e Operador de Câmera) + Wake Lock + PWA.
- `./dock.html`, `./dock.css`, `./dock.js` — Painel compacto para **Custom Browser Dock** do OBS Studio.
- `./sync-adapter.js` — Camada unificada Firebase RTDB (`v13.5.1` CDN) + **Modo Demo Local** (`BroadcastChannel` + `localStorage`).
- `./firebase-config.js` — Configuração do Firebase (`tally-igreja` já preenchida neste repo).
- `./database.rules.json` — Regras de segurança validadas para `cameras`, `stations`, `presence`, `messages`, `state` (`activeCamId`, `syncMode`) e `cutFeedback`.
- `./bridge-obs/` — Ponte local Node.js opcional (OBS WebSocket v5 → Firebase REST HTTPS).

---

## 1. Testar no Modo Demo Local (múltiplas câmeras + `dock.html`)
Se `firebase-config.js` estiver com placeholders **ou** se você passar **`?demo=1`** na URL, o app roda em **Modo Demo Local** (`BroadcastChannel` + `localStorage`):

```bash
python3 -m http.server 8000
```

Abra abas lado a lado no mesmo navegador:
1. **Central:** `http://localhost:8000/?sala=culto&role=station&station=Mesa%20OBS&demo=1`
2. **Câmera 2:** `http://localhost:8000/?sala=culto&role=cam&camId=cam-2&demo=1`
3. **OBS Dock (janela estreita ~320px):** `http://localhost:8000/dock.html?sala=culto&station=OBS%20Dock&demo=1`

Na Central, abra **Câmeras** para adicionar uma 3ª câmera, copiar links diretos (`?sala=culto&role=cam&camId=cam-3`) ou copiar a URL do OBS Dock.

---

## 2. Configurar o Firebase e aplicar o novo `database.rules.json`
1. No [Console do Firebase](https://console.firebase.google.com/), garanta que o **Realtime Database** está criado (plano Spark gratuito).
2. Se for usar seu próprio projeto, cole o objeto `firebaseConfig` (incluindo `databaseURL`) em [`firebase-config.js`](./firebase-config.js).
3. **Obrigatório após esta atualização:** abra **Realtime Database → Regras (Rules)**, substitua tudo pelo conteúdo de [`database.rules.json`](./database.rules.json) e clique em **Publicar (Publish)**.

---

## 3. Adicionar `dock.html` no OBS Studio (Custom Browser Dock)
1. No OBS Studio, acesse **Painéis (Docks) → Painéis de navegador personalizados... (Custom Browser Docks...)**.
2. **Nome do painel:** `Tally Live`
3. **URL:**
   ```
   https://zaczusantos-ops.github.io/morsecodesimpli/dock.html?sala=culto-principal&station=OBS%20Dock
   ```
4. Clique em **Aplicar** e encaixe o painel na lateral do OBS.

*(Para uso ao vivo sem `?demo=1`, basta remover o parâmetro — a URL acima já conecta direto ao Firebase sem tela de login.)*

---

## 4. Rodar a ponte local `bridge-obs/` (opcional)
Para que trocas de cena no OBS acendam automaticamente o Tally vermelho nos celulares quando a sala estiver em **OBS Auto**, siga as instruções em [`bridge-obs/README.md`](./bridge-obs/README.md):

```bash
cd bridge-obs
npm install
cp config.example.json config.json
npm start
```

---

## Publicação no GitHub Pages
Todos os caminhos usam `./` relativo. Envie para `main` e o GitHub Pages publica automaticamente:
```bash
git add .
git commit -m "feat: multi-camera, multi-central, OBS dock e bridge-obs"
git push origin main
```