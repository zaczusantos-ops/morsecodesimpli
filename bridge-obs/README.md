> **Mais rápido (sem instalar nada / sem terminal):** antes de usar esta ponte, experimente o botão **`OBS`** dentro do próprio `dock.html` no OBS Studio — ele tenta conectar direto em `ws://127.0.0.1:4455` e salva a senha apenas localmente. Use `bridge-obs/` apenas se o navegador/CEF bloquear `ws://` local.

## Jeito rápido (1 clique + assistente interativo)
- **Windows:** dê dois cliques em **`INICIAR_WINDOWS.bat`** (verifica Node.js, instala dependências uma vez e pergunta a senha/sala se `config.json` ainda não existir).
- **Linux:** rode `./INICIAR_LINUX.sh`.

## Passo a passo manual
1. No OBS Studio: **Ferramentas → Configurações do servidor WebSocket → Ativar servidor WebSocket** (porta padrão `4455`) e copie a senha.
2. Em `bridge-obs/`, execute `npm install` e `npm start` (o assistente cria `config.json` automaticamente; `databaseURL` e sala `culto-principal` já vêm sugeridos).
3. Mapeie cada cena preenchendo **Cena OBS** em **Câmeras** no app web (ou edite `scenes.map.json`).
4. Clique em **`Manual`** na Central ou no Dock para mudar para **`OBS Auto`**.

> **Controle de conflito (Override Manual):** a ponte só atualiza a câmera ativa no Firebase quando a sala está em modo **OBS Auto** (`syncMode === "obs"`). Se a Central clicar em uma câmera manualmente ou alternar para **Manual**, a sincronia automática pausa até alguém reativar **OBS Auto**.

A ponte reconecta automaticamente caso o OBS seja reiniciado. Pressione `Ctrl+C` para encerrar.
