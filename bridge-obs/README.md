# Ponte Local OBS WebSocket → Firebase (`bridge-obs`)

Conecta o **OBS Studio (v28+)** rodando no PC da transmissão ao **Firebase Realtime Database**, evitando o bloqueio de navegadores HTTPS (GitHub Pages) contra `ws://localhost`.

Usa apenas `obs-websocket-js` (v5) e a API **REST HTTPS nativa** (`fetch` do Node.js 18+), sem precisar instalar o SDK completo do Firebase no PC.

## 1. Ativar o WebSocket no OBS Studio
1. No OBS Studio, abra **Ferramentas → Configurações do servidor WebSocket**.
2. Marque **Ativar servidor WebSocket**.
3. Anote a **Porta do servidor** (padrão `4455`) e clique em **Mostrar informações de conexão** para copiar a **Senha do servidor**.

## 2. Instalar e configurar a ponte
No terminal, dentro da pasta `bridge-obs/`:

```bash
npm install
cp config.example.json config.json
```
*(No Windows PowerShell: `copy config.example.json config.json`)*

Edite `config.json`:
- `obs.url`: mantenha `ws://127.0.0.1:4455` se rodar no mesmo PC do OBS.
- `obs.password`: cole a senha do WebSocket do OBS (deixe `""` se autenticação estiver desativada).
- `firebase.databaseURL`: URL do seu Realtime Database (ex.: `https://tally-igreja-default-rtdb.firebaseio.com`).
- `firebase.room`: código da sala (ex.: `culto-principal`).
- `fallbackCamId`: opcional — câmera usada se uma cena não tiver mapeamento.

## 3. Mapear cenas para câmeras
Você tem duas formas (a ponte combina ambas):
1. **Direto no app web (recomendado):** na Central, clique em **Câmeras** e preencha o campo **Cena OBS** com o nome exato da cena.
2. **Ou via `scenes.map.json`:** edite `"NomeExatoDaCenaNoOBS": "cam-1"` (tem prioridade sobre o campo do app).

## 4. Executar
```bash
npm start
```

> **Controle de conflito (Override Manual):** a ponte só atualiza a câmera ativa no Firebase quando a sala está em modo **OBS Auto** (`syncMode === "obs"`). Se a Central clicar em uma câmera manualmente ou alternar para **Manual**, o app pausa a sincronia automática do OBS até alguém clicar em **OBS Auto** novamente.

A ponte reconecta automaticamente caso o OBS seja reiniciado. Pressione `Ctrl+C` para encerrar.
