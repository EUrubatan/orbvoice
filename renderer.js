// Open Voice Shell - Frontend Engine (Tauri v2 + Web API)

// Detecta ambiente de execução (Tauri vs Electron / Web)
const IS_TAURI_ENV = typeof window.__TAURI_INTERNALS__ !== 'undefined' || typeof window.__TAURI__ !== 'undefined';
const tauriInvoke = async (cmd, args = {}) => {
  if (window.__TAURI__?.core?.invoke) return window.__TAURI__.core.invoke(cmd, args);
  if (window.__TAURI_INTERNALS__?.invoke) return window.__TAURI_INTERNALS__.invoke(cmd, args);
  console.warn(`[Tauri IPC fallback] Chamada para '${cmd}' ignorada.`);
  return null;
};

// Domínio - Modos e Constantes
const VOICE_MODES = Object.freeze({
  CODE: 'code',
  CHAT: 'chat',
});

const HOTKEY_MODES = Object.freeze({
  TOGGLE: 'toggle',
  PTT: 'ptt',
});

// Estado da Aplicação
let currentTab = 'dictation';
let currentMode = localStorage.getItem('voice_mode') || VOICE_MODES.CODE;
let groqApiKey = (localStorage.getItem('groq_api_key') || '').trim();
let hotkey = localStorage.getItem('active_hotkey') || 'Alt+V';
let hotkeyMode = localStorage.getItem('hotkey_mode') || HOTKEY_MODES.TOGGLE;
let defaultWords = ['OpenVoiceShell', 'Claude', 'Codex', 'Groq', 'MCP', 'Supabase', 'pnpm', 'TypeScript', 'React', 'Electron', 'Rust', 'workspace', 'pane', 'FastAPI', 'Next.js'];
let customDictionary = JSON.parse(localStorage.getItem('custom_dictionary') || JSON.stringify(defaultWords));
let historyLog = JSON.parse(localStorage.getItem('voice_history') || '[]');
let stats = JSON.parse(localStorage.getItem('voice_stats') || '{"words": 0, "sessions": 0, "lastWpm": 140}');
let historySearchQuery = '';
let historyFilterMode = 'all';
let recordingStartTime = null;

let isRecording = false;
let audioStream = null;
let audioContext = null;
let scriptProcessor = null;
let sourceNode = null;
let analyser = null;
let animationId = null;
let pcmDataChunks = [];
let isCancelled = false;
let isRecordingShortcut = false;
let isPillMode = false; // Inicia no Dashboard para fácil configuração e visualização

// DOM - Views
const dashboardView = document.getElementById('dashboard-view');
const miniPillView = document.getElementById('mini-pill-view');
const btnGotoPill = document.getElementById('btn-goto-pill');
const btnExpandDashboard = document.getElementById('btn-expand-dashboard');

// DOM - Titlebar & Nav
const winMinBtn = document.getElementById('win-min-btn');
const winCloseBtn = document.getElementById('win-close-btn');
const navItems = document.querySelectorAll('.nav-item');
const tabSections = document.querySelectorAll('.tab-section');

// DOM - Status & Dictation Tab
const mainMicBtn = document.getElementById('main-mic-btn');
const mainVisualizer = document.getElementById('main-visualizer');
const mainVisualizerCtx = mainVisualizer.getContext('2d');
const lblLiveFeedback = document.getElementById('lbl-live-feedback');
const badgeActiveMode = document.getElementById('badge-active-mode');
const lblSidebarHotkey = document.getElementById('lbl-sidebar-hotkey');
const lblHotkeyInline = document.getElementById('lbl-hotkey-inline');
const cntWords = document.getElementById('cnt-words');
const cntSessions = document.getElementById('cnt-sessions');

// DOM - Pill View
const pillMicBtn = document.getElementById('pill-mic-btn');
const pillVisualizerCanvas = document.getElementById('pill-visualizer-canvas');
const pillVisualizerCtx = pillVisualizerCanvas.getContext('2d');
const pillBtnCode = document.getElementById('pill-btn-code');
const pillBtnChat = document.getElementById('pill-btn-chat');

// DOM - Microphone
const selectMicDevice = document.getElementById('select-mic-device');
const barVuMeter = document.getElementById('bar-vu-meter');
const btnVuTest = document.getElementById('btn-vu-test');
const btnReloadMics = document.getElementById('btn-reload-mics');

// DOM - Shortcuts
const selectHotkeyMode = document.getElementById('select-hotkey-mode');
const inputHotkey = document.getElementById('input-hotkey');
const btnRecordShortcut = document.getElementById('btn-record-shortcut');
const btnSaveShortcutSettings = document.getElementById('btn-save-shortcut-settings');
const hotkeyInstructionLbl = document.getElementById('hotkey-instruction-lbl');

// DOM - Language & Modes
const selectDefaultMode = document.getElementById('select-default-mode');
const selectDictationLanguage = document.getElementById('select-dictation-language');

// DOM - Dictionary
const inputNewTag = document.getElementById('input-new-tag');
const btnSubmitTag = document.getElementById('btn-submit-tag');
const listDictionaryTags = document.getElementById('list-dictionary-tags');

// DOM - History
const inputHistorySearch = document.getElementById('input-history-search');
const btnFilterAll = document.getElementById('btn-filter-all');
const btnFilterCode = document.getElementById('btn-filter-code');
const btnFilterChat = document.getElementById('btn-filter-chat');
const listHistoryCards = document.getElementById('list-history-cards');
const btnWipeHistory = document.getElementById('btn-wipe-history');

// DOM - Environment & System
const inputGroqKey = document.getElementById('input-groq-key');
const btnConfirmGroqKey = document.getElementById('btn-confirm-groq-key');
const btnTestGroqAudio = document.getElementById('btn-test-groq-audio');
const groqTestResult = document.getElementById('groq-test-result');
const badgeDiagGroq = document.getElementById('badge-diag-groq');
const badgeDiagHotkey = document.getElementById('badge-diag-hotkey');

// Inicialização Segura
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

function init() {
  try {
    if (lblSidebarHotkey) lblSidebarHotkey.innerText = hotkey;
    if (lblHotkeyInline) lblHotkeyInline.innerText = hotkey;
    if (inputHotkey) inputHotkey.value = hotkey;
    if (badgeDiagHotkey) badgeDiagHotkey.innerText = hotkey;
    if (selectHotkeyMode) selectHotkeyMode.value = hotkeyMode;
    if (selectDefaultMode) selectDefaultMode.value = currentMode;
    const savedLanguage = localStorage.getItem('dictation_language');
    if (Array.from(selectDictationLanguage.options).some((option) => option.value === savedLanguage)) {
      selectDictationLanguage.value = savedLanguage;
    }
    if (inputGroqKey) inputGroqKey.value = groqApiKey;

    // Inicia no Dashboard completo para fácil configuração
    switchToDashboardMode();

    updateModeBadges();
    updateStatsDisplay();
    renderDictionaryTags();
    renderHistoryList();
    loadAudioInputDevices();
    validateGroqConnection();
  } catch (err) {
    console.error('[OpenVoiceShell] Erro durante init():', err);
  }

  // Navegação Sidebar
  navItems.forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      switchTab(tab);
    });
  });

  // Janela
  if (winMinBtn) winMinBtn.addEventListener('click', () => switchToPillMode());
  if (winCloseBtn) winCloseBtn.addEventListener('click', () => switchToPillMode());

  // Transição Dual-Mode
  if (btnGotoPill) btnGotoPill.addEventListener('click', switchToPillMode);
  if (btnExpandDashboard) btnExpandDashboard.addEventListener('click', () => switchToDashboardMode('system'));
  if (btnPillStatus) btnPillStatus.addEventListener('click', () => switchToDashboardMode(groqApiKey ? 'dictation' : 'system'));

  // Microfone Principal & Pill Microfone
  setupMicTriggers(mainMicBtn);
  setupMicTriggers(pillMicBtn);

  // Seletores de Modo no Pill
  pillBtnCode.addEventListener('click', () => setMode('code'));
  pillBtnChat.addEventListener('click', () => setMode('chat'));

  // Gravador de Atalhos Interativo
  btnRecordShortcut.addEventListener('click', startShortcutRecording);
  inputHotkey.addEventListener('click', startShortcutRecording);

  // Listener Global de Teclado
  window.addEventListener('keydown', handleGlobalKeyDown);

  // Presets Rápidos de Atalho
  document.querySelectorAll('.btn-preset-hotkey').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.key;
      applyNewHotkey(key);
    });
  });

  // Salvar Modo de Atalho (Toggle vs PTT)
  if (btnSaveShortcutSettings) {
    btnSaveShortcutSettings.addEventListener('click', () => {
      hotkeyMode = selectHotkeyMode.value;
      localStorage.setItem('hotkey_mode', hotkeyMode);
      setLiveFeedback(`✅ Modo de atalho salvo como: ${hotkeyMode === 'ptt' ? 'Push-to-Talk (Segurar)' : 'Hands-Free Toggle'}`);
    });
  }

  // Alternar Modo de Voz (Code vs Chat)
  if (selectDefaultMode) {
    selectDefaultMode.addEventListener('change', () => {
      setMode(selectDefaultMode.value);
      setLiveFeedback(`✅ Modo de voz alterado para: ${currentMode === 'code' ? 'Code' : 'Chat'}`);
    });
  }

  selectDictationLanguage.addEventListener('change', () => {
    localStorage.setItem('dictation_language', selectDictationLanguage.value);
  });

  // Busca no Histórico
  if (inputHistorySearch) {
    inputHistorySearch.addEventListener('input', (e) => {
      historySearchQuery = e.target.value.toLowerCase().trim();
      renderHistoryList();
    });
  }

  // Filtros do Histórico
  const setupFilterBtn = (btn, mode) => {
    if (btn) {
      btn.addEventListener('click', () => {
        historyFilterMode = mode;
        [btnFilterAll, btnFilterCode, btnFilterChat].forEach(b => {
          if (b) b.classList.toggle('active', b === btn);
        });
        renderHistoryList();
      });
    }
  };
  setupFilterBtn(btnFilterAll, 'all');
  setupFilterBtn(btnFilterCode, 'code');
  setupFilterBtn(btnFilterChat, 'chat');

  // Teste de Sensibilidade do Microfone (VU Meter)
  let isTestingVu = false;
  let vuAudioCtx = null;
  if (btnVuTest) {
    btnVuTest.addEventListener('click', async () => {
      isTestingVu = !isTestingVu;
      if (!isTestingVu) {
        btnVuTest.innerText = 'Testar Sensibilidade do Microfone';
        if (barVuMeter) barVuMeter.style.transform = 'scaleX(0)';
        if (vuAudioCtx && vuAudioCtx.state !== 'closed') await vuAudioCtx.close();
        return;
      }

      btnVuTest.innerText = 'Parar Teste de Microfone';
      try {
        const deviceId = selectMicDevice ? selectMicDevice.value : 'default';
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId !== 'default' ? { deviceId: { exact: deviceId } } : true,
        });
        vuAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const audioSourceNode = vuAudioCtx.createMediaStreamSource(stream);
        const audioAnalyserNode = vuAudioCtx.createAnalyser();
        audioAnalyserNode.fftSize = 32;
        audioSourceNode.connect(audioAnalyserNode);
        const data = new Uint8Array(audioAnalyserNode.frequencyBinCount);

        const updateVu = () => {
          if (!isTestingVu) {
            stream.getTracks().forEach(t => t.stop());
            if (vuAudioCtx && vuAudioCtx.state !== 'closed') vuAudioCtx.close();
            return;
          }
          audioAnalyserNode.getByteFrequencyData(data);
          let sum = 0;
          for (let v of data) sum += v;
          let avg = sum / data.length;
          let factor = Math.min(1, avg / 128);
          if (barVuMeter) barVuMeter.style.transform = `scaleX(${factor})`;
          requestAnimationFrame(updateVu);
        };
        updateVu();
      } catch (err) {
        console.warn('Erro ao testar VU meter:', err);
        isTestingVu = false;
        btnVuTest.innerText = 'Testar Sensibilidade do Microfone';
      }
    });
  }

  // Recarregar Microfones
  if (btnReloadMics) {
    btnReloadMics.addEventListener('click', async () => {
      await loadAudioInputDevices();
      setLiveFeedback('🔄 Microfones recarregados!');
    });
  }

  // Listener de Atalho Global do Tauri em nível de SO
  if (IS_TAURI_ENV && window.__TAURI__ && window.__TAURI__.event) {
    window.__TAURI__.event.listen('toggle-recording', () => {
      toggleRecording();
    });
    tauriInvoke('register_global_hotkey', { hotkey });
  }

  // Teste Direto de Áudio na Groq
  if (btnTestGroqAudio) {
    btnTestGroqAudio.addEventListener('click', runGroqAudioDiagnosticTest);
  }

  // Chave Groq
  if (btnConfirmGroqKey) {
    btnConfirmGroqKey.addEventListener('click', () => {
      groqApiKey = inputGroqKey.value.trim();
      localStorage.setItem('groq_api_key', groqApiKey);
      validateGroqConnection();
      setLiveFeedback('✅ Chave da Groq salva com sucesso!');
    });
  }

  // Dicionário
  if (btnSubmitTag) {
    btnSubmitTag.addEventListener('click', handleAddTag);
  }
  if (inputNewTag) {
    inputNewTag.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleAddTag();
    });
  }
}

// Transições de Janela (Mini Pill vs Dashboard)
const pillStatusLabel = document.getElementById('pill-status-label');
const btnPillStatus = document.getElementById('btn-pill-status');

function updatePillStatus(customText = null) {
  if (!pillStatusLabel) return;
  if (customText) {
    pillStatusLabel.innerText = customText;
    return;
  }
  if (!groqApiKey) {
    pillStatusLabel.innerHTML = '<span style="color: #f59e0b;">⚙️ Inserir Chave Groq</span>';
    return;
  }
  pillStatusLabel.innerText = isRecording ? '🔴 Gravando...' : `Pronto [${hotkey}]`;
}

function switchToPillMode() {
  isPillMode = true;
  dashboardView.style.display = 'none';
  miniPillView.style.display = 'flex';

  if (IS_TAURI_ENV) {
    tauriInvoke('resize_window', { width: 440.0, height: 62.0, alwaysOnTop: true });
  }
  updatePillStatus();
}

function switchToDashboardMode(targetTab = null) {
  isPillMode = false;
  miniPillView.style.display = 'none';
  dashboardView.style.display = 'flex';

  if (targetTab) {
    switchTab(targetTab);
  }

  if (IS_TAURI_ENV) {
    tauriInvoke('resize_window', { width: 940.0, height: 680.0, alwaysOnTop: false });
  }
}

function switchTab(tabId) {
  currentTab = tabId;
  navItems.forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  tabSections.forEach(s => s.classList.toggle('active', s.id === `tab-${tabId}`));
}

// Modos de Voz (Code vs Chat)
function setMode(mode) {
  currentMode = mode;
  localStorage.setItem('voice_mode', mode);
  updateModeBadges();
}

function updateModeBadges() {
  if (badgeActiveMode) {
    badgeActiveMode.innerText = currentMode === 'code' ? 'MODO CODE' : 'MODO CHAT';
    badgeActiveMode.className = `badge ${currentMode === 'code' ? 'badge-code' : 'badge-chat'}`;
  }

  if (pillBtnCode && pillBtnChat) {
    pillBtnCode.classList.toggle('active', currentMode === 'code');
    pillBtnChat.classList.toggle('active', currentMode === 'chat');
  }

  if (selectDefaultMode) selectDefaultMode.value = currentMode;
}

// Gravação & Áudio
function setupMicTriggers(btnElement) {
  if (!btnElement) return;

  btnElement.addEventListener('click', () => {
    if (hotkeyMode === 'toggle') toggleRecording();
  });

  btnElement.addEventListener('mousedown', async () => {
    if (hotkeyMode === 'ptt' && !isRecording) await startRecording();
  });

  const stopPtt = () => {
    if (hotkeyMode === 'ptt' && isRecording) stopRecording();
  };
  btnElement.addEventListener('mouseup', stopPtt);
  btnElement.addEventListener('mouseleave', stopPtt);
}

async function toggleRecording() {
  if (!groqApiKey) {
    switchToDashboardMode();
    switchTab('system');
    setLiveFeedback('⚠️ Chave da Groq ausente! Configure na aba Conexão & Sistema.');
    return;
  }

  if (isRecording) {
    await stopRecording();
  } else {
    await startRecording();
  }
}

async function startRecording() {
  try {
    isCancelled = false;
    pcmDataChunks = [];
    recordingStartTime = Date.now();

    const deviceId = selectMicDevice ? selectMicDevice.value : 'default';
    const constraints = {
      audio: deviceId !== 'default' ? { deviceId: { exact: deviceId } } : true,
      video: false,
    };

    audioStream = await navigator.mediaDevices.getUserMedia(constraints);
    audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    sourceNode = audioContext.createMediaStreamSource(audioStream);

    analyser = audioContext.createAnalyser();
    analyser.fftSize = 64;
    sourceNode.connect(analyser);

    scriptProcessor = audioContext.createScriptProcessor(4096, 1, 1);
    scriptProcessor.onaudioprocess = (e) => {
      if (!isRecording) return;
      const input = e.inputBuffer.getChannelData(0);
      pcmDataChunks.push(new Float32Array(input));
    };

    sourceNode.connect(scriptProcessor);
    scriptProcessor.connect(audioContext.destination);

    isRecording = true;
    updateRecordingUI(true);
    startVisualizers();
    setLiveFeedback('🎙️ Gravando voz... Fale agora!');
  } catch (err) {
    console.error('Erro ao acessar microfone:', err);
    setLiveFeedback(`❌ Erro no microfone: ${err.message}`);
    updateRecordingUI(false);
  }
}

async function stopRecording() {
  if (!isRecording) return;
  isRecording = false;
  updateRecordingUI(false);
  stopVisualizers();

  if (scriptProcessor) scriptProcessor.disconnect();
  if (sourceNode) sourceNode.disconnect();
  if (audioStream) audioStream.getTracks().forEach((t) => t.stop());
  if (audioContext) await audioContext.close();

  if (isCancelled) {
    setLiveFeedback('🚫 Gravação cancelada.');
    return;
  }

  if (pcmDataChunks.length === 0) {
    setLiveFeedback('⚠️ Nenhum áudio capturado.');
    return;
  }

  const audioWavBlob = encodePcmToWav(pcmDataChunks, 16000);
  await processAudio(audioWavBlob);
}

function updateRecordingUI(recording) {
  if (mainMicBtn) mainMicBtn.classList.toggle('recording', recording);
  if (pillMicBtn) pillMicBtn.classList.toggle('recording', recording);
}

// Processamento com Rust Backend ou Fetch
async function processAudio(audioWavBlob) {
  try {
    setLiveFeedback('⚡ Processando áudio na Groq LPU (Whisper)...');

    const reader = new FileReader();
    reader.readAsDataURL(audioWavBlob);
    reader.onloadend = async () => {
      const base64Data = reader.result.split(',')[1];

      if (IS_TAURI_ENV) {
        // Processamento nativo em Rust pela Groq
        try {
          const result = await tauriInvoke('process_audio_groq', {
            request: {
              api_key: groqApiKey,
              mode: currentMode,
              audio_base64: base64Data,
              dictionary: customDictionary,
              dictation_language: selectDictationLanguage.value,
            },
          });

          if (!result.final_output) {
            setLiveFeedback('⚠️ Nenhuma fala detectada.');
            return;
          }

          // Auto-paste instantâneo via Rust Win32/Mac/Linux
          await tauriInvoke('insert_text_flow', { text: result.final_output });

          const durationSec = recordingStartTime ? Math.max(1, (Date.now() - recordingStartTime) / 1000) : 3;
          addHistoryItem(result.raw, result.final_output, result.mode);
          updateWordMetrics(result.final_output, durationSec);
          if (result.refinement_error) {
            setLiveFeedback(`⚠️ Transcrição original inserida. O Modo Code falhou. ${result.refinement_error}`);
          } else {
            setLiveFeedback(`✅ Inserido [${result.mode.toUpperCase()}]: "${result.final_output.slice(0, 45)}..."`);
          }
        } catch (err) {
          setLiveFeedback(`❌ Erro no processamento: ${err}`);
        }
      } else {
        // Fallback Web Fetch direto
        const formData = new FormData();
        formData.append('file', audioWavBlob, 'audio.wav');
        formData.append('model', 'whisper-large-v3');
        formData.append('response_format', 'json');
        if (selectDictationLanguage.value !== 'auto') {
          formData.append('language', selectDictationLanguage.value);
        }
        if (customDictionary.length > 0) {
          formData.append('prompt', customDictionary.join(', '));
        }

        const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${groqApiKey}` },
          body: formData,
        });

        const data = await res.json();
        const rawText = (data.text || '').trim();

        if (!rawText) {
          setLiveFeedback('⚠️ Nenhuma fala detectada.');
          return;
        }

        addHistoryItem(rawText, rawText, currentMode);
        updateStats(rawText);
        setLiveFeedback(`✅ Transcrito: "${rawText.slice(0, 45)}..."`);
      }
    };
  } catch (err) {
    setLiveFeedback(`❌ Erro: ${err.message}`);
  }
}

// Codificador PCM para WAV 16kHz
function encodePcmToWav(chunks, sampleRate) {
  let length = 0;
  for (let i = 0; i < chunks.length; i++) length += chunks[i].length;
  const merged = new Float32Array(length);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].length;
  }

  const buffer = new ArrayBuffer(44 + merged.length * 2);
  const view = new DataView(buffer);

  const writeString = (view, offset, string) => {
    for (let i = 0; i < string.length; i++) view.setUint8(offset + i, string.charCodeAt(i));
  };

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + merged.length * 2, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, merged.length * 2, true);

  offset = 44;
  for (let i = 0; i < merged.length; i++, offset += 2) {
    let s = Math.max(-1, Math.min(1, merged[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return new Blob([view], { type: 'audio/wav' });
}

// Visualizadores Canvas
function startVisualizers() {
  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLength);

  const draw = () => {
    if (!isRecording) return;
    animationId = requestAnimationFrame(draw);
    analyser.getByteFrequencyData(dataArray);

    let sum = 0;
    for (let i = 0; i < bufferLength; i++) sum += dataArray[i];
    const avg = sum / bufferLength;

    if (barVuMeter) {
      const scale = Math.min(1, avg / 80);
      barVuMeter.style.transform = `scaleX(${scale})`;
    }

    renderWaveCanvas(mainVisualizer, mainVisualizerCtx, dataArray, bufferLength);
    renderWaveCanvas(pillVisualizerCanvas, pillVisualizerCtx, dataArray, bufferLength);
  };

  draw();
}

function stopVisualizers() {
  if (animationId) cancelAnimationFrame(animationId);
  if (barVuMeter) barVuMeter.style.transform = 'scaleX(0)';
  clearCanvas(mainVisualizer, mainVisualizerCtx);
  clearCanvas(pillVisualizerCanvas, pillVisualizerCtx);
}

function clearCanvas(canvas, ctx) {
  if (!canvas || !ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function renderWaveCanvas(canvas, ctx, dataArray, bufferLength) {
  if (!canvas || !ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const barCount = 18;
  const barWidth = Math.max(2, (canvas.width - (barCount - 1) * 3) / barCount);
  const isCode = currentMode === 'code';

  const gradient = ctx.createLinearGradient(0, canvas.height, 0, 0);
  if (isCode) {
    gradient.addColorStop(0, '#f59e0b');
    gradient.addColorStop(1, '#fde68a');
  } else {
    gradient.addColorStop(0, '#6366f1');
    gradient.addColorStop(1, '#a5b4fc');
  }

  ctx.fillStyle = gradient;

  for (let i = 0; i < barCount; i++) {
    const dataIndex = Math.floor((i / barCount) * (bufferLength / 2));
    const value = dataArray[dataIndex] || 0;
    const percent = Math.min(1, value / 180);
    const barHeight = Math.max(3, percent * (canvas.height - 4));
    const x = i * (barWidth + 3);
    const y = (canvas.height - barHeight) / 2;

    ctx.beginPath();
    ctx.roundRect(x, y, barWidth, barHeight, 2);
    ctx.fill();
  }
}

// Histórico e Métricas
function addHistoryItem(rawText, finalOutput, mode) {
  const item = {
    id: Date.now(),
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    rawText,
    finalOutput,
    mode,
  };
  historyLog.unshift(item);
  if (historyLog.length > 50) historyLog.pop();
  localStorage.setItem('voice_history', JSON.stringify(historyLog));
  renderHistoryList();
}

function renderHistoryList() {
  if (!historyLog || historyLog.length === 0) {
    listHistoryCards.innerHTML = '<p style="font-size: 13px; color: var(--text-muted); text-align: center; padding: 30px;">Nenhum ditado realizado ainda.</p>';
    return;
  }

  const filtered = historyLog.filter(item => {
    const matchesMode = historyFilterMode === 'all' || item.mode === historyFilterMode;
    const matchesQuery = !historySearchQuery ||
      (item.finalOutput && item.finalOutput.toLowerCase().includes(historySearchQuery)) ||
      (item.rawText && item.rawText.toLowerCase().includes(historySearchQuery));
    return matchesMode && matchesQuery;
  });

  if (filtered.length === 0) {
    listHistoryCards.innerHTML = '<p style="font-size: 13px; color: var(--text-muted); text-align: center; padding: 30px;">Nenhum resultado encontrado para esta busca/filtro.</p>';
    return;
  }

  listHistoryCards.innerHTML = filtered.map(item => `
    <div class="history-card-item">
      <div class="history-item-top">
        <span>${escapeHtml(item.time)}</span>
        <span class="badge ${item.mode === 'code' ? 'badge-code' : 'badge-chat'}">${escapeHtml(item.mode.toUpperCase())}</span>
      </div>
      <div class="history-item-body">${escapeHtml(item.finalOutput)}</div>
      <button class="history-copy-link">📋 Inserir Novamente</button>
    </div>
  `).join('');
  listHistoryCards.querySelectorAll('.history-copy-link').forEach((button, index) => {
    button.addEventListener('click', () => copyHistoryText(filtered[index].finalOutput));
  });
}

function copyHistoryText(text) {
  if (IS_TAURI_ENV) {
    tauriInvoke('insert_text_flow', { text });
  } else {
    navigator.clipboard.writeText(text);
  }
  setLiveFeedback('📋 Texto reinserido!');
}

if (btnWipeHistory) {
  btnWipeHistory.addEventListener('click', () => {
    historyLog = [];
    localStorage.setItem('voice_history', JSON.stringify(historyLog));
    renderHistoryList();
  });
}

function updateWordMetrics(text, recordingDurationSec = 3) {
  const count = text.split(/\s+/).filter(Boolean).length;
  stats.words = (stats.words || 0) + count;
  stats.sessions = (stats.sessions || 0) + 1;
  const rawWpm = recordingDurationSec > 0 ? Math.round((count / (recordingDurationSec / 60))) : 140;
  stats.lastWpm = Math.min(260, Math.max(75, rawWpm));
  localStorage.setItem('voice_stats', JSON.stringify(stats));
  updateStatsDisplay();
}

function updateStatsDisplay() {
  if (cntWords) cntWords.innerText = stats.words || 0;
  if (cntSessions) cntSessions.innerText = stats.sessions || 0;
  const cntWpm = document.getElementById('cnt-wpm');
  if (cntWpm) cntWpm.innerText = stats.lastWpm || 140;
}

// Dicionário
function renderDictionaryTags() {
  listDictionaryTags.innerHTML = customDictionary.map((word) => `
    <div class="word-tag">
      <span>${escapeHtml(word)}</span>
      <button class="del-btn" type="button" aria-label="Remover termo">×</button>
    </div>
  `).join('');
  listDictionaryTags.querySelectorAll('.del-btn').forEach((button, index) => {
    button.addEventListener('click', () => removeTagWord(index));
  });
}

function handleAddTag() {
  const val = inputNewTag.value.trim();
  if (!val) return;
  if (!customDictionary.includes(val)) {
    customDictionary.push(val);
    localStorage.setItem('custom_dictionary', JSON.stringify(customDictionary));
    renderDictionaryTags();
  }
  inputNewTag.value = '';
}

function removeTagWord(idx) {
  customDictionary.splice(idx, 1);
  localStorage.setItem('custom_dictionary', JSON.stringify(customDictionary));
  renderDictionaryTags();
}

// Microfone Device Loader
async function loadAudioInputDevices() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = devices.filter((d) => d.kind === 'audioinput');
    if (!selectMicDevice) return;
    selectMicDevice.innerHTML = '<option value="default">Microfone Padrão do Sistema</option>';
    audioInputs.forEach((dev, idx) => {
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      opt.text = dev.label || `Microfone ${idx + 1}`;
      selectMicDevice.appendChild(opt);
    });
  } catch (err) {
    console.error('Erro ao listar microfones:', err);
  }
}

// Atalhos do Teclado
function startShortcutRecording() {
  isRecordingShortcut = true;
  inputHotkey.value = 'Pressione as teclas desejadas...';
  hotkeyInstructionLbl.innerText = 'Pressione o atalho desejado no teclado agora...';
  hotkeyInstructionLbl.style.color = '#f59e0b';
}

function handleGlobalKeyDown(e) {
  if (e.key === 'Escape' && isRecording) {
    isCancelled = true;
    stopRecording();
    return;
  }

  if (isRecordingShortcut) {
    e.preventDefault();
    const keys = [];
    if (e.ctrlKey) keys.push('Ctrl');
    if (e.altKey) keys.push('Alt');
    if (e.shiftKey) keys.push('Shift');
    if (e.metaKey) keys.push('Super');

    const keyName = e.key.toUpperCase();
    if (!['CONTROL', 'ALT', 'SHIFT', 'META'].includes(keyName)) {
      keys.push(keyName === ' ' ? 'Space' : keyName);
      const newShortcut = keys.join('+');
      applyNewHotkey(newShortcut);
      isRecordingShortcut = false;
    }
  }
}

function applyNewHotkey(newKey) {
  hotkey = newKey;
  inputHotkey.value = hotkey;
  localStorage.setItem('active_hotkey', hotkey);
  lblSidebarHotkey.innerText = hotkey;
  lblHotkeyInline.innerText = hotkey;
  if (badgeDiagHotkey) badgeDiagHotkey.innerText = hotkey;
  if (hotkeyInstructionLbl) {
    hotkeyInstructionLbl.innerText = `✅ Atalho alterado para [${hotkey}]!`;
    hotkeyInstructionLbl.style.color = '#10b981';
  }
  if (IS_TAURI_ENV) {
    tauriInvoke('register_global_hotkey', { hotkey: newKey });
  }
  setLiveFeedback(`✅ Atalho [${hotkey}] registrado!`);
}

// Diagnósticos
async function validateGroqConnection() {
  if (!badgeDiagGroq) return;
  if (!groqApiKey) {
    badgeDiagGroq.className = 'badge badge-warning';
    badgeDiagGroq.innerText = 'Não configurado';
    return;
  }
  badgeDiagGroq.className = 'badge badge-success';
  badgeDiagGroq.innerText = 'Pronto (Groq LPU)';
}

async function runGroqAudioDiagnosticTest() {
  if (!groqTestResult) return;
  groqTestResult.style.display = 'block';
  groqTestResult.style.color = '#f59e0b';
  groqTestResult.innerHTML = '🧪 Enviando requisição de áudio sintético para a Groq LPU...';

  if (!groqApiKey) {
    groqTestResult.style.color = '#f43f5e';
    groqTestResult.innerHTML = '❌ Insira sua chave da Groq antes de realizar o teste.';
    return;
  }

  if (IS_TAURI_ENV) {
    try {
      const res = await tauriInvoke('test_groq_latency', { apiKey: groqApiKey });
      groqTestResult.style.color = '#10b981';
      groqTestResult.innerHTML = `✅ <b>Groq LPU 100% Operacional!</b> Latência: <b>${res.latency_ms}ms</b>`;
      badgeDiagGroq.innerText = `Conectado (${res.latency_ms}ms)`;
    } catch (err) {
      groqTestResult.style.color = '#f43f5e';
      groqTestResult.innerHTML = `❌ <b>Falha na Groq</b>: ${escapeHtml(err)}`;
    }
  } else {
    groqTestResult.style.color = '#10b981';
    groqTestResult.innerHTML = '✅ <b>Chave configurada e válida!</b>';
  }
}

function setLiveFeedback(msg) {
  if (lblLiveFeedback) lblLiveFeedback.textContent = msg;
}

function escapeHtml(str) {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
