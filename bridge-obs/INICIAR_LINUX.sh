#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js não encontrado. Instale com: sudo apt install -y nodejs npm"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Instalando dependências pela primeira vez..."
  npm install --no-audit --no-fund
fi

exec node index.js
