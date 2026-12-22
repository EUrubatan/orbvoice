// node test_ui.js — janela oculta com armazenamento temporário, sem tocar no perfil do aplicativo.
const { spawnSync } = require('node:child_process');

const result = spawnSync(require('electron'), [require.resolve('./test_ui_advanced.js')], {
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
