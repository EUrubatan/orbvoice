const { app, BrowserWindow, globalShortcut, ipcMain, clipboard, Tray, Menu, Notification, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let currentRegisteredHotkey = 'Alt+V';
let hidePillTimeout = null;

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.ico');

  mainWindow = new BrowserWindow({
    title: 'Open Voice Shell',
    icon: iconPath,
    width: 360,
    height: 60,
    minWidth: 320,
    minHeight: 50,
    center: true,
    show: false, // Inicia silencioso na bandeja
    frame: false, // Sem bordas no modo Mini Pill
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.loadFile('index.html');
  mainWindow.setMenuBarVisibility(false);

  // Posiciona a pílula no canto inferior central da tela
  positionPillAtBottom();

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
    const pillWidth = 360;
    const pillHeight = 60;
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
      label: '🎙️ Gravar / Ditar (Atalho Ativo)',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('toggle-recording-hotkey');
        }
      },
    },
    {
      label: '⚙️ Abrir Painel Completo de Configurações',
      click: () => {
        if (mainWindow) {
          mainWindow.webContents.send('expand-to-dashboard-request');
        }
      },
    },
    { type: 'separator' },
    {
      label: '❌ Sair do Open Voice Shell',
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
      positionPillAtBottom();
      mainWindow.show();
    }
  });
}

function updateTrayTooltip() {
  if (tray) {
    tray.setToolTip(`Open Voice Shell — [${currentRegisteredHotkey}] para ditar`);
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

// IPC - Notificação de Gravação Ativa
ipcMain.on('show-recording-pill', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (hidePillTimeout) clearTimeout(hidePillTimeout);
    positionPillAtBottom();
    mainWindow.showInactive();
  }
});

// IPC - Gravação Finalizada
ipcMain.on('hide-recording-pill-delayed', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (hidePillTimeout) clearTimeout(hidePillTimeout);
    hidePillTimeout = setTimeout(() => {
      mainWindow.webContents.send('check-if-mini-and-hide');
    }, 900);
  }
});

// IPC - Registrar Atalho Customizado
ipcMain.on('register-custom-hotkey', (event, newHotkey) => {
  const success = registerHotkey(newHotkey);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('custom-hotkey-result', { success, hotkey: newHotkey });
  }
});

// IPC - Inserir Texto
ipcMain.on('insert-text-flow', (event, text) => {
  insertTextDirectly(text);
});

// IPC - Redimensionar Janela (Dashboard 860x560 vs Mini Pill 360x60)
ipcMain.on('resize-window', (event, { width, height, isDashboard }) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (isDashboard) {
      mainWindow.setResizable(true);
      mainWindow.setSize(width, height);
      mainWindow.setAlwaysOnTop(false);
      mainWindow.center();
      mainWindow.show();
      mainWindow.focus();
    } else {
      mainWindow.setResizable(false);
      mainWindow.setSize(width, height);
      mainWindow.setAlwaysOnTop(true);
      positionPillAtBottom();
    }
  }
});

// IPC - Fechar / Minimizar
ipcMain.on('window-minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
});

ipcMain.on('window-close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
});
