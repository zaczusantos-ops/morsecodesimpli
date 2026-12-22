/**
 * Configuração do Firebase Realtime Database
 * ==========================================
 * ENQUANTO ESTES VALORES ESTIVEREM COM OS PLACEHOLDERS ABAIXO (OU VAZIOS),
 * O APLICATIVO FUNCIONA AUTOMATICAMENTE EM "MODO DEMO LOCAL"
 * (usando BroadcastChannel + localStorage para testar em duas abas lado a lado).
 *
 * COMO CONFIGURAR PARA USO REAL PELA INTERNET (Wi-Fi + 4G/5G):
 * 1. Acesse https://console.firebase.google.com/ e crie um projeto gratuito (Spark).
 * 2. No menu lateral: "Criação" (Build) -> "Realtime Database" -> "Criar banco de dados".
 *    - Escolha a região (ex.: United States / us-central1) e inicie em modo bloqueado;
 *      depois cole o conteúdo de `database.rules.json` na aba "Regras" e clique em "Publicar".
 *    - Copie a URL do banco (ex.: "https://seu-projeto-default-rtdb.firebaseio.com").
 * 3. Vá na engrenagem no topo esquerdo -> "Configurações do projeto" -> role até "Seus aplicativos".
 * 4. Clique no ícone Web `</>`, dê um apelido (ex.: "Tally Igreja") e clique em "Registrar app".
 * 5. Copie os campos do objeto `firebaseConfig` exibido pelo Firebase e cole abaixo
 *    (certifique-se de que `databaseURL` esteja preenchido com a URL do Passo 2).
 */
export const firebaseConfig = {
  apiKey: "AIzaSyA0UH7TmWnqKxGYCO2FpGRBaOFpvz2tsKA",
  authDomain: "tally-igreja.firebaseapp.com",
  databaseURL: "https://tally-igreja-default-rtdb.firebaseio.com",
  projectId: "tally-igreja",
  storageBucket: "tally-igreja.firebasestorage.app",
  messagingSenderId: "758126410058",
  appId: "1:758126410058:web:6edf6bbffe977e7c72e9b3"
};
