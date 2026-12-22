#!/usr/bin/env bash
set -e
export PATH="$HOME/.cargo/bin:$PATH"
cd "$(dirname "$0")"
echo "========================================================"
echo "  Iniciando Open Voice Shell em Modo Dev (Linux)"
echo "========================================================"
npm run tauri:dev
