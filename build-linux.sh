#!/usr/bin/env bash
set -e
export PATH="$HOME/.cargo/bin:$PATH"
cd "$(dirname "$0")"
echo "========================================================"
echo "  Compilando Open Voice Shell para Linux (Release)"
echo "========================================================"
npm run tauri:build
if [ -f "src-tauri/target/release/orbvoice" ]; then
  cp "src-tauri/target/release/orbvoice" "./orbvoice"
  chmod +x "./orbvoice"
  echo "========================================================"
  echo "  Build concluído com sucesso!"
  echo "  Executável gerado em: ./orbvoice"
  echo "========================================================"
fi
