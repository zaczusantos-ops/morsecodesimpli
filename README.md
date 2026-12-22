# Tally Light + Intercom — Transmissão Ao Vivo

Aplicativo web **mobile-first** de **Tally Light + Intercom silencioso** desenvolvido para uso real em transmissões ao vivo de igrejas, conectando dois celulares pela internet (inclusive em redes distintas, como Wi-Fi na mesa de corte e 4G/5G no púlpito).

Construído em **HTML5, CSS3 e JavaScript moderno (ES Modules)** sem passo de build, pronto para hospedagem direta no **GitHub Pages**.

---

## Principais Recursos

- **Visual Dark OLED (`#0A0A0A`):** alto contraste sem iluminar o púlpito nem distrair a igreja.
- **Dois Blocos Verticais de Tally Light:**
  - **NO AR (`#EF4444`):** vermelho vibrante com leitura clara a metros de distância.
  - **ESPERA (`#10B981` / `#334155`):** fundo escuro discreto.
  - **Mesa (Transmissão):** troca a câmera ativa com 1 toque e limpa pedidos pendentes automaticamente ao cortar para o púlpito.
  - **Púlpito (Câmera de Corte):** visualização **somente leitura** (evita cortes acidentais ao segurar o celular).
- **Dois Alertas Luminosos Independentes (podem ocorrer ao mesmo tempo sem conflito):**
  1. **Pedido de Corte — Âmbar (`#F59E0B`):** botão **"PEDIR CÂMERA"** no púlpito faz a borda da tela inteira da Transmissão pulsar em amarelo/âmbar com banner fixo no topo (**"Cortar agora"** ou **"Ignorar"**).
  2. **Nova Mensagem no Chat — Azul/Ciano (`#06B6D4` / `#3B82F6`):** gaveta inferior compacta pisca em azul ciano com contador de não lidas e faixa de prévia, parando automaticamente ao abrir o chat.
- **Operação Silenciosa:** zero áudio por padrão (seguro perto de microfones), com pulso tátil configurável (`Vibrar: ON` / `Mudo`) e **Screen Wake Lock API** para manter a tela acesa durante o culto.
- **Modo Demo Local Automático:** funciona imediatamente via `BroadcastChannel` + `localStorage` enquanto o Firebase ainda não estiver configurado.

---

## Estrutura do Projeto

- `./index.html` — Marcação semântica, meta tags PWA e áreas seguras (`viewport-fit=cover`).
- `./style.css` — Design system Dark OLED, responsividade retrato/paisagem, alvos ≥ 48px e animações independentes dos alertas.
- `./app.js` — Controle de estado da interface, Wake Lock, vibração, chat seguro (`textContent`) e teste local de alertas.
- `./sync-adapter.js` — Camada unificada de sincronização (Firebase Realtime Database modular `v13.5.1` via CDN ou fallback automático para `BroadcastChannel` + `localStorage`).
- `./firebase-config.js` — Objeto `firebaseConfig` isolado com instruções de preenchimento.
- `./database.rules.json` — Regras de segurança do Firebase Realtime Database validadas por sala (`$sala`), valores permitidos de câmera e limite de 240 caracteres por mensagem.
- `./manifest.json`, `./icon.svg`, `./icon-maskable.svg` — Manifesto e ícones vetoriais para instalação PWA em tela cheia.

---

## 1. Como Testar em Modo Demo Local (Duas Abas Lado a Lado)

Enquanto `firebase-config.js` estiver com os placeholders originais, o aplicativo ativa automaticamente o selo **"Modo Demo Local"**.

1. Sirva a pasta com qualquer servidor estático simples (necessário para ES Modules `type="module"`):
   ```bash
   python3 -m http.server 8000
   ```
2. Abra **duas abas ou janelas lado a lado** no mesmo navegador:
   - **Aba 1 (Mesa):** acesse `http://localhost:8000/?sala=culto-principal&funcao=transmissao` (ou abra `http://localhost:8000/` e toque em **Transmissão**).
   - **Aba 2 (Púlpito):** acesse `http://localhost:8000/?sala=culto-principal&funcao=corte` (ou toque em **Trocar** no topo e escolha **Câmera de Corte**).
3. Teste os fluxos em tempo real:
   - Verifique no topo de ambas as abas o indicador **`Corte online`** / **`Transmissão online`**.
   - Na **Aba 2 (Púlpito)**, clique em **PEDIR CÂMERA** e envie uma resposta rápida no chat (ex.: **Pronto**) com o chat da Aba 1 fechado — observe os **dois alertas simultâneos** (borda/topo âmbar + barra inferior azul/ciano) na **Aba 1 (Mesa)**.
   - Na **Aba 1 (Mesa)**, clique em **Cortar agora** e veja o alerta âmbar encerrar e o aviso **"Você está no ar!"** surgir na Aba 2.

---

## 2. Como Criar o Realtime Database Gratuito no Firebase

Para conectar celulares reais em redes diferentes (ex.: Wi-Fi da igreja + 4G/5G):

1. Acesse o [Console do Firebase](https://console.firebase.google.com/) e clique em **Criar um projeto** (o plano gratuito **Spark** atende com folga).
2. No menu lateral esquerdo, abra **Criação (Build) → Realtime Database** e clique em **Criar banco de dados**:
   - Escolha a localização (ex.: `United States (us-central1)`).
   - Selecione **Iniciar no modo bloqueado** e clique em **Ativar**.
   - Copie a URL gerada do banco (formato `https://SEU-PROJETO-default-rtdb.firebaseio.com`).
3. Clique no ícone de engrenagem no topo esquerdo → **Configurações do projeto**.
4. Role até **Seus aplicativos**, clique no ícone Web **`</>`**, informe um nome (ex.: `Tally Igreja`) e clique em **Registrar app**.
5. Copie o objeto `firebaseConfig` exibido na tela e cole os valores reais dentro do arquivo [`firebase-config.js`](./firebase-config.js) (garantindo que o campo `databaseURL` contenha a URL do Realtime Database criada no passo 2).

> **Nota sobre chaves públicas Firebase:** o objeto `firebaseConfig` é público por design em aplicações client-side; a proteção real dos dados é garantida pelas regras do passo 3 abaixo (e, opcionalmente, por restrição de domínio HTTP da `apiKey` no Google Cloud Console).

---

## 3. Como Aplicar as Regras de Segurança (`database.rules.json`)

1. No Console do Firebase, abra **Realtime Database → aba Regras (Rules)**.
2. Substitua todo o conteúdo pelo código do arquivo [`database.rules.json`](./database.rules.json) deste repositório.
3. Clique em **Publicar (Publish)**.

O que essas regras garantem:
- Bloqueiam leitura e escrita na raiz do banco fora de `/rooms/$sala`.
- Exigem códigos de sala limpos (`2` a `48` caracteres `[a-z0-9_-]`).
- Aceitam apenas `activeCam` igual a `'principal'` ou `'corte'`.
- Aceitam apenas mensagens de `1` a `240` caracteres, impedindo edição/sobrescrita arbitrária de mensagens existentes e permitindo limpeza integral do nó `messages`.

---

## 4. Como Publicar no GitHub Pages e Instalar nos Celulares (PWA)

### Publicar no GitHub Pages
1. Envie todos os arquivos para a branch `main` do seu repositório no GitHub:
   ```bash
   git add .
   git commit -m "feat: app Tally Light + Intercom para transmissao ao vivo"
   git push origin main
   ```
2. No GitHub, abra o repositório → **Settings → Pages**.
3. Em **Build and deployment → Source**, selecione **Deploy from a branch**.
4. Escolha a branch **`main`** e a pasta **`/ (root)`**, depois clique em **Save**.
5. Aguarde ~1 minuto: seu aplicativo estará no ar em `https://SEU-USUARIO.github.io/NOME-DO-REPO/` (todos os caminhos já são relativos `./`, funcionando direto em subpastas).

### Instalar em Tela Cheia nos Celulares
- **Android (Chrome / Edge):** abra o link do site, toque no menu **`⋮`** (canto superior direito) e selecione **Adicionar à tela inicial** → **Instalar**.
- **iPhone (Safari):** abra o link no Safari, toque no botão **Compartilhar** (quadrado com seta para cima) e selecione **Adicionar à Tela de Início**.

Ao abrir pelo ícone criado na tela inicial, o app roda em tela cheia sem barra de endereço e lembra automaticamente a última sala e função utilizadas. Para enviar a sala pronta para o operador do púlpito, basta tocar no botão **Link** (`?sala=codigo`).