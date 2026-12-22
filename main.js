const { app, BrowserWindow, globalShortcut, ipcMain, clipboard, Tray, Menu, screen, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { exec, spawn } = require('child_process');
const { createInterface } = require('node:readline');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let currentRegisteredHotkey = 'Alt+V';
let isOrb = false;

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.ico');

  mainWindow = new BrowserWindow({
    title: 'OrbVoice',
    icon: iconPath,
    width: 900,
    height: 620,
    center: true,
    show: false, // Inicia silencioso na bandeja
    frame: false, // Sem bordas no modo Mini Pill
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'renderer.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
  mainWindow.setMenuBarVisibility(false);

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
    return false;
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function positionPillAtBottom() {
  if (!mainWindow) return;
  try {
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width: screenWidth, height: screenHeight } = primaryDisplay.workAreaSize;
    const [pillWidth, pillHeight] = mainWindow.getSize();
    mainWindow.setPosition(
      Math.round(screenWidth / 2 - pillWidth / 2),
      screenHeight - pillHeight - 40
    );
  } catch (e) {}
}

function registerHotkey(keyStr) {
  try {
    globalShortcut.unregisterAll();

    let accelerator = keyStr.trim();
    if (/^(Ctrl|Control)$/i.test(accelerator)) {
      accelerator = 'CommandOrControl+Space';
    } else {
      accelerator = accelerator
        .replace(/Ctrl/i, 'CommandOrControl')
        .replace(/Win|Super/i, 'Super');
    }

    const ok = globalShortcut.register(accelerator, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('toggle-recording-hotkey');
      }
    });

    if (!ok) {
      globalShortcut.register('CommandOrControl+Space', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('toggle-recording-hotkey');
        }
      });
      return false;
    }

    currentRegisteredHotkey = keyStr;
    updateTrayTooltip();
    return true;
  } catch (err) {
    console.error('Erro ao registrar atalho global:', err);
    return false;
  }
}

function createTray() {
  const iconPath = path.join(__dirname, 'icon.png');
  tray = new Tray(iconPath);
  updateTrayTooltip();

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Gravar',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('toggle-recording-hotkey');
        }
      },
    },
    {
      label: 'Abrir painel',
      click: () => {
        if (mainWindow) {
          mainWindow.webContents.send('expand-to-dashboard-request');
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Sair do OrbVoice',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);

  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      mainWindow.show();
    }
  });
}

function updateTrayTooltip() {
  if (tray) {
    tray.setToolTip(`OrbVoice — [${currentRegisteredHotkey}] para ditar`);
  }
}

// Inserção Direta no Aplicativo Ativo com Restauração Segura do Clipboard
function insertTextDirectly(text) {
  if (!text) return;

  const previousClipboard = clipboard.readText();
  clipboard.writeText(text);

  const scriptPath = path.join(__dirname, 'autopaste.ps1');
  const cmd = `powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${scriptPath}"`;

  exec(cmd, { windowsHide: true }, (err) => {
    if (err) {
      const vbsCmd = `powershell -WindowStyle Hidden -Command "$w = New-Object -ComObject WScript.Shell; Start-Sleep -Milliseconds 60; $w.SendKeys('^v')"`;
      exec(vbsCmd, { windowsHide: true }, () => {
        restoreClipboardSafely(previousClipboard, text);
      });
    } else {
      restoreClipboardSafely(previousClipboard, text);
    }
  });
}

function restoreClipboardSafely(previousText, pastedText) {
  if (previousText && previousText !== pastedText) {
    setTimeout(() => {
      clipboard.writeText(previousText);
    }, 150);
  }
}

app.whenReady().then(() => {
  try {
    const cfgPath = path.join(__dirname, 'config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg.active_hotkey) currentRegisteredHotkey = cfg.active_hotkey;
    }
  } catch (e) {}

  createWindow();
  createTray();
  registerHotkey(currentRegisteredHotkey);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else if (mainWindow) {
      mainWindow.show();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

ipcMain.handle('register-custom-hotkey', (_event, key) => registerHotkey(key) ? 'toggle' : 'failed');
ipcMain.handle('copy-text', (_event, text) => clipboard.writeText(text));
ipcMain.handle('local-whisper', async (event, request) => {
  const name = process.platform === 'win32' ? 'orb-whisper.exe' : 'orb-whisper';
  const bin = app.isPackaged ? path.join(process.resourcesPath, name)
    : path.join(__dirname, 'src-tauri', 'target', 'release', name);
  const args = [path.join(app.getPath('userData'), 'models')];
  if (request.action === 'import') {
    const picker = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'], filters: [{ name: 'Whisper GGML', extensions: ['bin'] }],
    });
    if (picker.canceled) return null;
    args.push(picker.filePaths[0]);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child.on('error', () => reject(new Error(app.isPackaged
      ? 'Motor local ausente. Reinstale o OrbVoice.'
      : 'Compile o motor local com npm run build:local.')));
    child.stdin.on('error', reject);
    child.stdin.end(JSON.stringify(request));
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      try {
        const reply = JSON.parse(line);
        if (reply.error) reject(new Error(reply.error));
        else if ('data' in reply) resolve(reply.data);
        else if (!event.sender.isDestroyed()) event.sender.send('model-progress', reply.percent);
      } catch (error) {
        reject(error);
      }
    });
    child.on('close', () => reject(new Error('O Whisper encerrou sem responder.')));
  });
});
ipcMain.handle('insert-text-flow', (_event, text) => {
  if (process.platform === 'win32') {
    insertTextDirectly(text);
    return 'sent';
  }
  clipboard.writeText(text);
  return 'copied';
});

ipcMain.on('move-orb', (_event, dx, dy) => {
  if (!isOrb || !mainWindow) return;
  const [x, y] = mainWindow.getPosition();
  mainWindow.setPosition(x + dx, y + dy);
});

ipcMain.on('resize-window', (_event, { width, height, isDashboard }) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setResizable(true);
  mainWindow.setMinimumSize(isDashboard ? 820 : 64, isDashboard ? 560 : 64);
  mainWindow.setSize(width, height);
  mainWindow.setResizable(isDashboard);
  mainWindow.setSkipTaskbar(!isDashboard);
  mainWindow.setAlwaysOnTop(!isDashboard);
  if (isDashboard) {
    mainWindow.center();
    mainWindow.show();
    mainWindow.focus();
  } else if (!isOrb) {
    positionPillAtBottom();
    mainWindow.showInactive();
  }
  isOrb = !isDashboard;
});

// IPC - Fechar / Minimizar
ipcMain.on('window-minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
});

ipcMain.on('window-close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
});
