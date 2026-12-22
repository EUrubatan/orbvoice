// OrbVoice — motor da interface (Tauri v2)
// Atenção: nunca declare `const isTauri` no escopo global. O runtime do Tauri v2
// injeta `window.isTauri` como propriedade não-configurável, e a colisão vira um
// SyntaxError de parse que impede o arquivo inteiro de executar.

const IS_TAURI_ENV = typeof window.__TAURI_INTERNALS__ !== 'undefined' || typeof window.__TAURI__ !== 'undefined';

const tauriInvoke = async (cmd, args = {}) => {
  if (window.__TAURI__?.core?.invoke) return window.__TAURI__.core.invoke(cmd, args);
  if (window.__TAURI_INTERNALS__?.invoke) return window.__TAURI_INTERNALS__.invoke(cmd, args);
  console.warn(`[Tauri IPC ausente] '${cmd}' ignorado.`);
  return null;
};

const VOICE_MODES = Object.freeze({ CODE: 'code', CHAT: 'chat' });
const HOTKEY_MODES = Object.freeze({ TOGGLE: 'toggle', PTT: 'ptt' });

// Geometria das janelas. O orbe reserva 8px de folga em cada lado para a sombra
// projetar dentro dos limites da janela transparente.
const ORB_PAD = 8;
const ORB_COLLAPSED = { width: 48 + ORB_PAD * 2, height: 48 + ORB_PAD * 2 };
const ORB_EXPANDED = { width: 300 + ORB_PAD * 2, height: 48 + ORB_PAD * 2 };
const DASHBOARD = { width: 900, height: 620 };

const DEFAULT_WORDS = [
  'Claude', 'Codex', 'Groq', 'MCP', 'Supabase', 'pnpm', 'TypeScript', 'React', 'Rust', 'Tauri',
  'workspace', 'worktree', 'OrbVoice', 'FastAPI', 'Next.js',
  // Git
  'branch', 'commit', 'merge', 'rebase', 'checkout', 'stash', 'cherry-pick', 'squash',
  'pull request', 'HEAD', 'submodule', 'gitignore', 'upstream',
  // Dev geral
  'Docker', 'Kubernetes', 'npm', 'yarn', 'webpack', 'Vite', 'GraphQL', 'JSON', 'YAML',
  'localhost', 'endpoint', 'middleware', 'backend', 'frontend', 'refactor', 'deploy', 'API',
];

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
let currentMode = VOICE_MODES.CODE;
let groqApiKey = '';
let hotkey = 'Alt+V';
let hotkeyMode = HOTKEY_MODES.TOGGLE;
let customDictionary = [...DEFAULT_WORDS];
let historyLog = [];
let stats = { words: 0, sessions: 0, lastWpm: 0 };
let startInOrb = true;
let savedOrbX = null;
let savedOrbY = null;
let uiLanguage = 'pt-BR';
let preferredLanguage = null;

const MIN_RECORDING_SEC = 0.6;
const MIN_RMS_THRESHOLD = 0.01;
const AUDIO_BUFFER_FRAMES = 1024;
const RECORDING_TAIL_MS = 180;

let historySearchQuery = '';
let historyFilterMode = 'all';
let lastTranscribedText = '';

let isRecording = false;
// startRecording leva várias chamadas assíncronas (janela alvo, permissão do
// microfone) até isRecording virar true. recordingStarting fecha a porta para
// uma segunda gravação nesse intervalo, e stopAfterStart guarda um pedido de
// parar (soltar a tecla, segundo clique, Esc) que chegou cedo demais.
let recordingStarting = false;
let recordingStopping = false;
let stopAfterStart = false;
let isCancelled = false;
let isCapturingShortcut = false;
let isOrbMode = false;
let isOrbExpanded = false;
let orbCollapseTimer = null;
let orbBoundsChain = Promise.resolve();

let audioStream = null;
let audioContext = null;
let scriptProcessor = null;
let sourceNode = null;
let analyser = null;
let animationId = null;
let pcmDataChunks = [];

let isTestingVu = false;
let vuAudioCtx = null;
let vuStream = null;

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

const navItems = document.querySelectorAll('.nav-item');
const tabSections = document.querySelectorAll('.tab-section');

const winMinBtn = $('win-min-btn');
const winCloseBtn = $('win-close-btn');
const btnGotoPill = $('btn-goto-pill');
const btnExpandDashboard = $('btn-expand-dashboard');

const mainMicBtn = $('main-mic-btn');
const mainVisualizer = $('main-visualizer');
const badgeActiveMode = $('badge-active-mode');
const captureFoot = $('capture-foot');
const feedbackIcon = $('feedback-icon');
const lblLiveFeedback = $('lbl-live-feedback');
const lblSidebarHotkey = $('lbl-sidebar-hotkey');

const orbEl = $('orb');
const orbView = $('orb-view');
const pillMicBtn = $('pill-mic-btn');
const orbAuraCanvas = $('orb-aura-canvas');
const pillVisualizer = $('pill-visualizer-canvas');
const pillStatusLabel = $('pill-status-label');
const btnPillStatus = $('btn-pill-status');
const pillBtnCode = $('pill-btn-code');
const pillBtnChat = $('pill-btn-chat');
const btnOrbCopy = $('btn-orb-copy');

const selectDefaultMode = $('select-default-mode');
const selectDictationLanguage = $('select-dictation-language');
const selectUiLanguage = $('select-ui-language');
const checkStartInOrb = $('check-start-in-orb');
const selectHotkeyMode = $('select-hotkey-mode');
const inputHotkey = $('input-hotkey');
const btnRecordShortcut = $('btn-record-shortcut');
const btnSaveShortcutSettings = $('btn-save-shortcut-settings');
const hotkeyInstructionLbl = $('hotkey-instruction-lbl');

const selectMicDevice = $('select-mic-device');
const barVuMeter = $('bar-vu-meter');
const btnVuTest = $('btn-vu-test');
const btnReloadMics = $('btn-reload-mics');

const inputNewTag = $('input-new-tag');
const btnSubmitTag = $('btn-submit-tag');
const listDictionaryTags = $('list-dictionary-tags');
const badgeDictCount = $('badge-dict-count');

const inputHistorySearch = $('input-history-search');
const btnFilterAll = $('btn-filter-all');
const btnFilterCode = $('btn-filter-code');
const btnFilterChat = $('btn-filter-chat');
const listHistoryCards = $('list-history-cards');
const btnWipeHistory = $('btn-wipe-history');

const inputGroqKey = $('input-groq-key');
const btnConfirmGroqKey = $('btn-confirm-groq-key');
const selectChatTranscriptionModel = $('select-chat-transcription-model');
const selectCodeTranscriptionModel = $('select-code-transcription-model');
const selectCodeModel = $('select-code-model');
const btnTestGroqAudio = $('btn-test-groq-audio');
const groqTestResult = $('groq-test-result');
const groqTestIcon = $('groq-test-icon');
const groqTestText = $('groq-test-text');
const badgeDiagGroq = $('badge-diag-groq');
const badgeDiagHotkey = $('badge-diag-hotkey');
const badgeDiagMic = $('badge-diag-mic');

const mainVisualizerCtx = mainVisualizer ? mainVisualizer.getContext('2d') : null;
const pillVisualizerCtx = pillVisualizer ? pillVisualizer.getContext('2d') : null;

// ---------------------------------------------------------------------------
// Persistência — config.json é a fonte de verdade; localStorage é só cache.
// O app nasceu no Electron gravando config.json, então ler esse arquivo é o que
// preserva a chave de quem já usava a versão anterior.
// ---------------------------------------------------------------------------
function safeParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function loadSelectPreference(select, value) {
  if (Array.from(select.options).some((option) => option.value === value)) {
    select.value = value;
  }
}

async function loadSettings() {
  const cache = {
    groq_api_key: localStorage.getItem('groq_api_key') || '',
    transcription_model: localStorage.getItem('transcription_model'),
    code_transcription_model: localStorage.getItem('code_transcription_model'),
    code_model: localStorage.getItem('code_model'),
    dictation_language: localStorage.getItem('dictation_language'),
    voice_mode: localStorage.getItem('voice_mode') || '',
    active_hotkey: localStorage.getItem('active_hotkey') || '',
    hotkey_mode: localStorage.getItem('hotkey_mode') || '',
    start_in_orb: localStorage.getItem('start_in_orb'),
    orb_x: localStorage.getItem('orb_x'),
    orb_y: localStorage.getItem('orb_y'),
    custom_dictionary: safeParse(localStorage.getItem('custom_dictionary'), null),
    ui_language: localStorage.getItem('ui_language'),
  };

  let disk = {};
  if (IS_TAURI_ENV) {
    try {
      disk = (await tauriInvoke('load_config')) || {};
    } catch (err) {
      console.warn('Não foi possível ler config.json:', err);
    }
  }

  const installerLanguage = IS_TAURI_ENV && !I18n.supported(disk.ui_language) && !I18n.supported(cache.ui_language)
    ? await tauriInvoke('installer_language').catch(() => null)
    : null;
  preferredLanguage = [disk.ui_language, cache.ui_language, installerLanguage].find(I18n.supported) ?? null;
  uiLanguage = preferredLanguage ?? I18n.systemLocale(navigator.languages || [navigator.language]);

  // Disco vence o cache: é o que sobrevive a uma limpeza do webview.
  groqApiKey = String(disk.groq_api_key || cache.groq_api_key || '').trim();
  loadSelectPreference(selectChatTranscriptionModel, disk.transcription_model ?? cache.transcription_model);
  loadSelectPreference(selectCodeTranscriptionModel,
    disk.code_transcription_model ?? cache.code_transcription_model ?? selectChatTranscriptionModel.value);
  loadSelectPreference(selectCodeModel, disk.code_model ?? cache.code_model);
  loadSelectPreference(selectDictationLanguage, disk.dictation_language ?? cache.dictation_language);
  currentMode = disk.voice_mode || cache.voice_mode || VOICE_MODES.CODE;
  hotkey = disk.active_hotkey || cache.active_hotkey || 'Alt+V';
  hotkeyMode = disk.hotkey_mode || cache.hotkey_mode || HOTKEY_MODES.TOGGLE;
  startInOrb = disk.start_in_orb !== undefined
    ? Boolean(disk.start_in_orb)
    : cache.start_in_orb !== null
    ? cache.start_in_orb === 'true'
    : true; // Padrão: inicia direto no modo orbe

  const rawX = disk.orb_x ?? cache.orb_x;
  const rawY = disk.orb_y ?? cache.orb_y;
  // (0, 0) nunca é um lugar que o usuário escolheu arrastando — é o valor que
  // outer_position() devolve quando o compositor não expõe a posição real da
  // janela (ex.: Wayland nativo sem XWayland). Tratar como "sem âncora salva"
  // evita prender o orbe ali para sempre por causa de uma leitura que falhou.
  const isZeroSentinel = Number(rawX) === 0 && Number(rawY) === 0;
  if (rawX !== undefined && rawY !== undefined && rawX !== null && rawY !== null && !isNaN(Number(rawX)) && !isNaN(Number(rawY)) && !isZeroSentinel) {
    savedOrbX = Math.round(Number(rawX));
    savedOrbY = Math.round(Number(rawY));
    if (IS_TAURI_ENV) {
      // Precisa terminar antes de init() chamar switchToOrbMode(), senão o
      // primeiro set_orb_bounds pode chegar no Rust antes da âncora estar
      // gravada e a janela nasce na posição padrão em vez da salva.
      await tauriInvoke('set_orb_anchor_coords', { x: savedOrbX, y: savedOrbY }).catch(() => {});
    }
  }

  const dict = Array.isArray(disk.custom_dictionary) ? disk.custom_dictionary : cache.custom_dictionary;
  customDictionary = Array.isArray(dict) && dict.length ? dict : [...DEFAULT_WORDS];

  historyLog = safeParse(localStorage.getItem('voice_history'), []) || [];
  stats = safeParse(localStorage.getItem('voice_stats'), null) || { words: 0, sessions: 0, lastWpm: 0 };

  syncLocalCache();
}

function syncLocalCache() {
  if (preferredLanguage) localStorage.setItem('ui_language', preferredLanguage);
  localStorage.setItem('groq_api_key', groqApiKey);
  localStorage.setItem('transcription_model', selectChatTranscriptionModel.value);
  localStorage.setItem('code_transcription_model', selectCodeTranscriptionModel.value);
  localStorage.setItem('code_model', selectCodeModel.value);
  localStorage.setItem('dictation_language', selectDictationLanguage.value);
  localStorage.setItem('voice_mode', currentMode);
  localStorage.setItem('active_hotkey', hotkey);
  localStorage.setItem('hotkey_mode', hotkeyMode);
  localStorage.setItem('start_in_orb', String(startInOrb));
  if (savedOrbX !== null && savedOrbY !== null) {
    localStorage.setItem('orb_x', String(savedOrbX));
    localStorage.setItem('orb_y', String(savedOrbY));
  }
  localStorage.setItem('custom_dictionary', JSON.stringify(customDictionary));
}

let persistTimer = null;
let pendingConfigWrite = Promise.resolve();
function writeSettings() {
  const cfg = {
    groq_api_key: groqApiKey,
    transcription_model: selectChatTranscriptionModel.value,
    code_transcription_model: selectCodeTranscriptionModel.value,
    code_model: selectCodeModel.value,
    dictation_language: selectDictationLanguage.value,
    voice_mode: currentMode,
    custom_dictionary: [...customDictionary],
    active_hotkey: hotkey,
    hotkey_mode: hotkeyMode,
    start_in_orb: startInOrb,
  };
  if (preferredLanguage) cfg.ui_language = preferredLanguage;
  if (savedOrbX !== null && savedOrbY !== null) {
    cfg.orb_x = savedOrbX;
    cfg.orb_y = savedOrbY;
  }
  pendingConfigWrite = pendingConfigWrite.catch(() => {})
    .then(() => tauriInvoke('save_config', { config: cfg }));
  return pendingConfigWrite;
}

function persistSettings() {
  syncLocalCache();
  if (!IS_TAURI_ENV) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    writeSettings().catch((err) => console.warn('Falha ao gravar config.json:', err));
  }, 250);
}

function applyUiLanguage(language) {
  uiLanguage = language;
  I18n.apply(language);
  selectUiLanguage.value = language;
  if (isCapturingShortcut) inputHotkey.value = I18n.translate('pressKeys');
  updateStatsDisplay();
  renderHistoryList();
  if (IS_TAURI_ENV) {
    tauriInvoke('set_tray_labels', {
      open: I18n.translate('openDashboard'),
      orb: I18n.translate('orbMode'),
      quit: I18n.translate('quit'),
    }).catch((err) => console.warn('Falha ao traduzir a bandeja:', err));
  }
}

async function saveUiLanguage(language) {
  preferredLanguage = language;
  if (language !== uiLanguage) applyUiLanguage(language);
  syncLocalCache();
  if (IS_TAURI_ENV) {
    clearTimeout(persistTimer);
    await writeSettings();
  }
}

function setupLanguagePicker() {
  const dialog = $('language-dialog');
  const form = $('language-form');
  const firstLanguage = $('select-first-language');
  const dialogStatus = $('language-dialog-status');
  const saveStatus = $('language-save-status');
  const continueButton = form.querySelector('button[type="submit"]');

  I18n.populateLanguages(selectUiLanguage);
  I18n.populateLanguages(firstLanguage);
  applyUiLanguage(uiLanguage);
  selectUiLanguage.addEventListener('change', async () => {
    const language = selectUiLanguage.value;
    saveStatus.removeAttribute('data-i18n');
    saveStatus.textContent = '';
    try {
      await saveUiLanguage(language);
    } catch (err) {
      console.warn('Falha ao salvar o idioma:', err);
      if (preferredLanguage === language) I18n.text(saveStatus, 'languageSaveFailed');
    }
  });

  if (preferredLanguage) return;
  firstLanguage.value = uiLanguage;
  firstLanguage.addEventListener('change', () => applyUiLanguage(firstLanguage.value));
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    continueButton.disabled = true;
    firstLanguage.disabled = true;
    try {
      await saveUiLanguage(firstLanguage.value);
      dialog.close();
      if (startInOrb) switchToOrbMode();
      if (IS_TAURI_ENV) applyNewHotkey(hotkey);
    } catch (err) {
      console.warn('Falha ao salvar o idioma:', err);
      I18n.text(dialogStatus, 'languageSaveFailed');
    } finally {
      continueButton.disabled = false;
      firstLanguage.disabled = false;
    }
  });
  dialog.showModal();
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------
const STATUS_ICON = {
  idle: 'i-info',
  info: 'i-info',
  ok: 'i-check',
  error: 'i-alert',
  warn: 'i-alert',
  rec: 'i-mic',
};

function setStatusIcon(svgEl, status) {
  const use = svgEl && svgEl.firstElementChild;
  if (use) use.setAttribute('href', `#${STATUS_ICON[status] || 'i-info'}`);
}

function setFeedback(key, status = 'info', values) {
  if (!lblLiveFeedback) return;
  I18n.text(lblLiveFeedback, key, values);
  if (captureFoot) captureFoot.dataset.status = status;
  setStatusIcon(feedbackIcon, status);
}

function setHotkeyHint() {
  if (!lblLiveFeedback || isRecording) return;
  const kbd = document.createElement('kbd');
  kbd.id = 'lbl-hotkey-inline';
  kbd.textContent = hotkey;
  I18n.text(lblLiveFeedback, 'hotkeyHint', { hotkey: kbd });
  if (captureFoot) captureFoot.dataset.status = 'idle';
  setStatusIcon(feedbackIcon, 'idle');
}

// ---------------------------------------------------------------------------
// Navegação e janelas
// ---------------------------------------------------------------------------
function switchTab(tabId) {
  navItems.forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  tabSections.forEach((s) => s.classList.toggle('active', s.id === `tab-${tabId}`));
}

// Manda uma linha para o stderr do processo (`[page] ...`). O console do
// WebKit não aparece em lugar nenhum no build de release, então este é o único
// jeito de o comportamento do orbe deixar rastro em log.
function pageLog(msg) {
  if (IS_TAURI_ENV) tauriInvoke('debug_log', { msg }).catch(() => {});
}

// Instante do último pedido de redimensionar a janela do orbe. O GDK sintetiza
// um leave/enter falso logo depois de cada mudança de geometria; só um
// `mouseleave` perto desse instante é suspeito.
let orbResizeAt = 0;

function queueOrbBounds(size, expanded) {
  orbResizeAt = performance.now();
  if (!IS_TAURI_ENV) return;
  orbBoundsChain = orbBoundsChain
    .then(() => tauriInvoke('set_orb_bounds', { width: size.width, height: size.height, expanded, dpr: window.devicePixelRatio || 1 }))
    .catch((err) => console.warn('set_orb_bounds falhou:', err));
}

// A janela do SO precisa ser sempre a maior das duas durante a animação, senão
// ela corta a cápsula. Ao abrir, a janela cresce primeiro; ao fechar, ela só
// encolhe depois que a cápsula terminou de recolher.
const ORB_ANIM_MS = 340;

function expandOrb() {
  clearTimeout(orbCollapseTimer);
  if (isOrbExpanded) return;
  isOrbExpanded = true;
  queueOrbBounds(ORB_EXPANDED, true);
  if (orbEl) orbEl.classList.add('expanded');
}

function collapseOrb(delay = 120, force = false) {
  clearTimeout(orbCollapseTimer);
  orbCollapseTimer = setTimeout(() => {
    if (!isOrbMode || (isRecording && !force)) {
      pageLog(`collapse abortado: orbMode=${isOrbMode} recording=${isRecording}`);
      return;
    }
    isOrbExpanded = false;
    stopOrbIdleCollapse();
    if (orbEl) orbEl.classList.remove('expanded');
    orbCollapseTimer = setTimeout(() => {
      if (!isOrbMode || (isRecording && !force)) return;
      queueOrbBounds(ORB_COLLAPSED, false);
    }, 200);
  }, delay);
}

// Histerese do hover: ver o comentário onde os ouvintes são registrados.
const ORB_HOVER_GRACE_MS = 180;
const ORB_RESIZE_SETTLE_MS = 700;
let orbPointerInside = false;
let orbHoverTimer = null;

// Rede de segurança do recolhimento. Todo o resto depende de o Wayland entregar
// um `mouseleave` ou um `blur` que às vezes simplesmente não chega, e aí a
// cápsula fica aberta para sempre. Este relógio não depende de evento nenhum:
// enquanto o ponteiro se mexe sobre o orbe ele é rearmado, e quando para de ser
// rearmado a cápsula recolhe sozinha.
const ORB_IDLE_COLLAPSE_MS = 1500;
// Limite duro: se nem o `:hover` do CSS estiver confiável, recolhe assim mesmo.
const ORB_IDLE_HARD_MS = 6000;
let orbIdleTimer = null;
let orbLastPointerAt = 0;

function stopOrbIdleCollapse() {
  clearInterval(orbIdleTimer);
  orbIdleTimer = null;
}

function armOrbIdleCollapse() {
  stopOrbIdleCollapse();
  orbLastPointerAt = performance.now();
  orbIdleTimer = setInterval(() => {
    if (!isOrbMode || !isOrbExpanded || isRecording) return;
    const idle = performance.now() - orbLastPointerAt;
    if (idle < ORB_IDLE_COLLAPSE_MS) return;
    const hovering = orbEl && orbEl.matches(':hover');
    const focused = orbView && orbView.contains(document.activeElement) && document.hasFocus();
    if ((hovering || focused) && idle < ORB_IDLE_HARD_MS) return;
    pageLog(`recolhe por inatividade: ${Math.round(idle)}ms hover=${hovering} foco=${focused}`);
    stopOrbIdleCollapse();
    orbPointerInside = false;
    collapseOrb(0);
  }, 250);
}

function orbPointerEnter() {
  orbPointerInside = true;
  orbLastPointerAt = performance.now();
  clearTimeout(orbHoverTimer);
  if (isOrbMode) {
    expandOrb();
    if (!orbIdleTimer) armOrbIdleCollapse();
  }
}

function scheduleOrbHoverCollapse() {
  clearTimeout(orbHoverTimer);
  orbHoverTimer = setTimeout(() => {
    if (!isOrbMode || orbPointerInside) return;
    if (orbView && orbView.contains(document.activeElement) && document.hasFocus()) return;
    collapseOrb(0);
  }, ORB_HOVER_GRACE_MS);
}

// Clicar em outra janela. O ponteiro está fora do orbe por definição, mas no
// Wayland o `mouseleave` correspondente nem sempre chega: sem zerar
// `orbPointerInside` à mão, o guarda de `scheduleOrbHoverCollapse` abortava e a
// cápsula ficava aberta para sempre depois de um clique fora.
function orbFocusLost() {
  orbPointerInside = false;
  clearTimeout(orbHoverTimer);
  pageLog(`blur: orbMode=${isOrbMode} expandido=${isOrbExpanded} recording=${isRecording}`);
  if (!isOrbMode) return;
  // Perder o foco logo depois de um redimensionamento pode ser efeito do
  // próprio resize, não um clique fora; só nesse caso vale o período de graça.
  if (performance.now() - orbResizeAt < ORB_RESIZE_SETTLE_MS) scheduleOrbHoverCollapse();
  else collapseOrb(0);
}

function switchToOrbMode() {
  if ($('language-dialog').open) return;
  isOrbMode = true;
  isOrbExpanded = false;
  clearTimeout(orbCollapseTimer);
  document.body.classList.add('orb-mode');
  if (orbEl) orbEl.classList.remove('expanded');
  queueOrbBounds(ORB_COLLAPSED, false);
  updateOrbStatus();
  resizeCanvases();
  startOrbParticles();
}

function switchToDashboardMode(targetTab = null) {
  isOrbMode = false;
  isOrbExpanded = false;
  clearTimeout(orbCollapseTimer);
  clearTimeout(orbHoverTimer);
  orbPointerInside = false;
  document.body.classList.remove('orb-mode');
  if (targetTab) switchTab(targetTab);
  if (IS_TAURI_ENV) {
    orbBoundsChain = orbBoundsChain
      .then(() => tauriInvoke('resize_window', { width: DASHBOARD.width, height: DASHBOARD.height, alwaysOnTop: false, dpr: window.devicePixelRatio || 1 }))
      .catch((err) => console.warn('resize_window falhou:', err));
  }
  resizeCanvases();
  stopOrbParticles();
}

// O orbe recolhido tem 48px e o botão do microfone ocupa quase tudo, então não
// sobra borda para um `data-tauri-drag-region`. Em vez disso, qualquer ponto do
// orbe arrasta a janela — mas só depois que o ponteiro andar além do limiar.
// Abaixo dele o gesto continua sendo um clique comum.
const DRAG_THRESHOLD_PX = 4;
let orbDragArmed = false;
let orbDragMoved = false;
let orbDragOrigin = { x: 0, y: 0 };
// Fora do Windows, mouseup/blur salvam a posição apenas depois de um arrasto.
let orbDragPendingSave = false;
const IS_WINDOWS = /Windows/i.test(navigator.userAgent);

async function startWindowDrag() {
  try {
    const api = window.__TAURI__ && window.__TAURI__.window;
    if (api && typeof api.getCurrentWindow === 'function') {
      await api.getCurrentWindow().startDragging();
      return;
    }
    await tauriInvoke('plugin:window|start_dragging', { label: 'main' });
  } catch (err) {
    console.warn('startDragging falhou:', err);
  }
}

function finishOrbDrag() {
  orbDragArmed = false;
  if (orbEl) orbEl.classList.remove('dragging');
  // Só zera depois que o evento de clique deste gesto já tiver passado.
  setTimeout(() => { orbDragMoved = false; }, 0);
}

function rememberOrbPosition(pos) {
  if (!pos || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) return;
  savedOrbX = pos[0];
  savedOrbY = pos[1];
  persistSettings();
}

async function endOrbDrag() {
  if (IS_WINDOWS && orbDragMoved) return;
  finishOrbDrag();
  if (!orbDragPendingSave) return;
  orbDragPendingSave = false;
  if (IS_TAURI_ENV && isOrbMode) {
    try {
      rememberOrbPosition(await tauriInvoke('save_orb_position'));
    } catch (err) {
      console.warn('save_orb_position falhou:', err);
    }
  }
}

function setupOrbDragging() {
  if (!orbEl) return;

  orbEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !isOrbMode || (IS_WINDOWS && orbDragMoved)) return;
    // A cápsula expandida é só botão colado em botão (status, code/chat,
    // copiar, engrenagem) — sem espaço em branco. Armar o arrasto neles faz
    // qualquer tremor do mouse acima do limiar engolir o clique antes de
    // chegar no botão. Só o microfone precisa continuar arrastável: no orbe
    // recolhido ele ocupa quase toda a janela e é o único ponto de agarrar.
    const interactive = e.target.closest('button, [role="button"]');
    if (interactive && interactive !== pillMicBtn) return;
    orbDragArmed = true;
    orbDragMoved = false;
    orbDragOrigin = { x: e.screenX, y: e.screenY };
  });

  window.addEventListener('mousemove', (e) => {
    if (!orbDragArmed || orbDragMoved) return;
    const dist = Math.hypot(e.screenX - orbDragOrigin.x, e.screenY - orbDragOrigin.y);
    if (dist < DRAG_THRESHOLD_PX) return;
    orbDragMoved = true;
    orbDragArmed = false;
    orbEl.classList.add('dragging');
    if (IS_WINDOWS && IS_TAURI_ENV) {
      // Expansão e recolhimento usam a mesma fila e esperam pela nova âncora.
      orbBoundsChain = orbBoundsChain
        .then(() => tauriInvoke('drag_orb_windows'))
        .then(rememberOrbPosition)
        .catch((err) => console.warn('Arrasto do orbe falhou:', err))
        .finally(finishOrbDrag);
      return;
    }
    orbDragPendingSave = true;
    startWindowDrag().finally(() => {
      orbEl.classList.remove('dragging');
    });
  });

  window.addEventListener('mouseup', endOrbDrag);
  window.addEventListener('blur', endOrbDrag);

  // Um arrasto não deve disparar o controle sob o cursor.
  orbEl.addEventListener('click', (e) => {
    if (orbDragMoved) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
}

function updateOrbStatus(messageKey = null) {
  if (!pillStatusLabel) return;
  if (messageKey) {
    I18n.text(pillStatusLabel, messageKey);
    pillStatusLabel.dataset.status = 'info';
    return;
  }
  if (!groqApiKey) {
    I18n.text(pillStatusLabel, 'missingKey');
    pillStatusLabel.dataset.status = 'warn';
    return;
  }
  if (isRecording) {
    I18n.text(pillStatusLabel, 'recording');
    pillStatusLabel.dataset.status = 'rec';
    return;
  }
  pillStatusLabel.removeAttribute('data-i18n');
  pillStatusLabel.textContent = hotkey;
  pillStatusLabel.dataset.status = 'info';
}

// ---------------------------------------------------------------------------
// Modo de voz
// ---------------------------------------------------------------------------
function setMode(mode) {
  currentMode = mode === VOICE_MODES.CHAT ? VOICE_MODES.CHAT : VOICE_MODES.CODE;
  persistSettings();
  updateModeBadges();
}

function transcriptionModelForMode(mode) {
  return mode === VOICE_MODES.CODE ? selectCodeTranscriptionModel.value : selectChatTranscriptionModel.value;
}

function updateModeBadges() {
  const isCode = currentMode === VOICE_MODES.CODE;
  document.body.dataset.mode = currentMode;
  if (badgeActiveMode) {
    badgeActiveMode.textContent = isCode ? 'Code' : 'Chat';
    badgeActiveMode.className = `badge ${isCode ? 'badge-code' : 'badge-chat'}`;
  }
  if (pillBtnCode) pillBtnCode.classList.toggle('active', isCode);
  if (pillBtnChat) pillBtnChat.classList.toggle('active', !isCode);
  if (selectDefaultMode) selectDefaultMode.value = currentMode;
}

// ---------------------------------------------------------------------------
// Gravação
// ---------------------------------------------------------------------------
function setupMicTriggers(btn) {
  if (!btn) return;
  // getUserMedia dentro de startRecording() é assíncrono: um clique rápido
  // pode soltar o botão antes de isRecording virar true. requestStop guarda
  // esse soltar em stopAfterStart, e a gravação para assim que abrir. held
  // garante que só o botão que começou a gravação possa pará-la.
  let held = false;

  btn.addEventListener('click', () => {
    if (hotkeyMode === HOTKEY_MODES.TOGGLE) toggleRecording();
  });
  btn.addEventListener('mousedown', () => {
    if (hotkeyMode !== HOTKEY_MODES.PTT || isRecording || recordingStarting) return;
    held = true;
    startRecording();
  });
  const stopPtt = () => {
    if (!held) return;
    held = false;
    if (hotkeyMode === HOTKEY_MODES.PTT) requestStop();
  };
  btn.addEventListener('mouseup', stopPtt);
  btn.addEventListener('mouseleave', stopPtt);
}

async function toggleRecording() {
  if (!groqApiKey) {
    switchToDashboardMode('system');
    setFeedback('configureKey', 'warn');
    if (inputGroqKey) inputGroqKey.focus();
    return;
  }
  if (isRecording || recordingStarting) await requestStop();
  else await startRecording();
}

/// Para a gravação, ou, se ela ainda está começando, agenda a parada para
/// assim que o microfone abrir.
async function requestStop() {
  if (isRecording) await stopRecording();
  else if (recordingStarting) stopAfterStart = true;
}

function requestCancel() {
  if (!isRecording && !recordingStarting) return;
  isCancelled = true;
  requestStop();
}

/// Fecha microfone, contexto de áudio e nós. Serve tanto para o fim normal
/// quanto para uma gravação que falhou no meio do caminho.
async function teardownAudio() {
  try {
    if (scriptProcessor) scriptProcessor.disconnect();
    if (sourceNode) sourceNode.disconnect();
    if (audioStream) audioStream.getTracks().forEach((t) => t.stop());
    if (audioContext && audioContext.state !== 'closed') await audioContext.close();
  } catch (err) {
    console.warn('Falha ao encerrar o pipeline de áudio:', err);
  }
  scriptProcessor = null;
  sourceNode = null;
  audioStream = null;
  audioContext = null;
  analyser = null;
}

async function startRecording() {
  if (isRecording || recordingStarting || recordingStopping) return;
  recordingStarting = true;
  stopAfterStart = false;
  let cancelHotkeyOn = false;
  try {
    isCancelled = false;
    pcmDataChunks = [];

    if (IS_TAURI_ENV) {
      // Guarda a janela alvo antes de qualquer coisa mudar o foco do Windows,
      // para que o texto volte a ser colado nela ao final da gravação.
      await tauriInvoke('capture_target_window');
      tauriInvoke('set_recording_cancel_hotkey', { active: true }).catch(() => {});
      cancelHotkeyOn = true;
    }

    const deviceId = selectMicDevice ? selectMicDevice.value : 'default';
    audioStream = await navigator.mediaDevices.getUserMedia({
      audio: deviceId !== 'default' ? { deviceId: { exact: deviceId } } : true,
      video: false,
    });

    audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    sourceNode = audioContext.createMediaStreamSource(audioStream);

    analyser = audioContext.createAnalyser();
    analyser.fftSize = 64;
    sourceNode.connect(analyser);

    scriptProcessor = audioContext.createScriptProcessor(AUDIO_BUFFER_FRAMES, 1, 1);
    scriptProcessor.onaudioprocess = (e) => {
      if (!isRecording) return;
      pcmDataChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    };
    sourceNode.connect(scriptProcessor);
    // Mute gain node para evitar feedback acústico com as caixas de som
    const muteNode = audioContext.createGain();
    muteNode.gain.value = 0;
    scriptProcessor.connect(muteNode);
    muteNode.connect(audioContext.destination);

    isRecording = true;
    updateRecordingUI(true);
    startVisualizers();
    setFeedback('recordNow', 'rec');
  } catch (err) {
    console.error('Erro ao acessar o microfone:', err);
    setFeedback('micAccessError', 'error');
    if (badgeDiagMic) {
      I18n.text(badgeDiagMic, 'micBlocked');
      badgeDiagMic.className = 'badge badge-warning';
    }
    isRecording = false;
    updateRecordingUI(false);
    // Sem isto o Esc ficava preso como atalho global (engolido em todos os
    // outros apps) e um microfone já aberto continuava com o indicador aceso.
    await teardownAudio();
    if (cancelHotkeyOn) {
      tauriInvoke('set_recording_cancel_hotkey', { active: false }).catch(() => {});
    }
  } finally {
    recordingStarting = false;
  }

  if (isRecording && stopAfterStart) {
    stopAfterStart = false;
    await stopRecording();
  }
  stopAfterStart = false;
}

async function stopRecording() {
  if (!isRecording || recordingStopping) return;
  recordingStopping = true;
  // O WebKit pode entregar o fim da fala depois do clique, em um callback de áudio pendente.
  if (!isCancelled) await new Promise((resolve) => setTimeout(resolve, RECORDING_TAIL_MS));

  const sampleRate = audioContext.sampleRate;
  isRecording = false;
  updateRecordingUI(false);
  stopVisualizers();

  await teardownAudio();
  const chunks = pcmDataChunks;
  pcmDataChunks = [];
  recordingStopping = false;

  if (IS_TAURI_ENV) {
    tauriInvoke('set_recording_cancel_hotkey', { active: false }).catch(() => {});
  }

  if (isOrbMode) collapseOrb(300);

  if (isCancelled) {
    setFeedback('recordingCanceled', 'info');
    updateOrbStatus();
    return;
  }
  if (chunks.length === 0) {
    setFeedback('noAudio', 'warn');
    updateOrbStatus();
    return;
  }

  // Sem fala real (silêncio/ruído), o Whisper aluciona texto em vez de
  // admitir que não ouviu nada — inclusive repetindo termos do prompt de
  // vocabulário. Descartar aqui evita mandar esse áudio pra API.
  const sampleCount = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const durationSec = sampleCount / sampleRate;
  if (durationSec < MIN_RECORDING_SEC || computeRms(chunks) < MIN_RMS_THRESHOLD) {
    setFeedback('shortAudio', 'warn');
    updateOrbStatus();
    return;
  }

  await processAudio(encodePcmToWav(chunks, sampleRate), durationSec);
}

function computeRms(chunks) {
  let sumSquares = 0;
  let count = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      sumSquares += chunk[i] * chunk[i];
      count++;
    }
  }
  return count ? Math.sqrt(sumSquares / count) : 0;
}

function updateRecordingUI(recording) {
  if (mainMicBtn) {
    mainMicBtn.classList.toggle('recording', recording);
    I18n.attribute(mainMicBtn, 'aria-label', recording ? 'stopRecording' : 'startRecording');
  }
  if (pillMicBtn) {
    pillMicBtn.classList.toggle('recording', recording);
    I18n.attribute(pillMicBtn, 'aria-label', recording ? 'stopRecording' : 'record');
  }
  setOrbAuraState(recording ? 'speaking' : 'idle');
  updateOrbStatus();
}

// ---------------------------------------------------------------------------
// Processamento
// ---------------------------------------------------------------------------
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function groqErrorMessage(error) {
  if (!error?.key || !Object.hasOwn(UI_MESSAGES['pt-BR'], error.key)) {
    console.warn('Falha inesperada ao usar a Groq:', error);
    return I18n.message('groqUnexpected');
  }
  const reason = I18n.message(error.key, { seconds: error.seconds });
  return error.status ? I18n.message('httpError', { reason, status: error.status }) : reason;
}

async function processAudio(audioWavBlob, durationSec) {
  setFeedback('transcribingWithGroq', 'info');
  updateOrbStatus('transcribing');
  setOrbAuraState('thinking');

  if (!IS_TAURI_ENV) {
    setOrbAuraState('idle');
    setFeedback('transcriptionInApp', 'error');
    return;
  }

  try {
    const request = {
      api_key: groqApiKey,
      mode: currentMode,
      dictionary: customDictionary,
      transcription_model: transcriptionModelForMode(currentMode),
      dictation_language: selectDictationLanguage.value,
      code_model: selectCodeModel.value,
    };
    const base64Data = await blobToBase64(audioWavBlob);
    const result = await tauriInvoke('process_audio_groq', {
      request: { ...request, audio_base64: base64Data },
    });

    setOrbAuraState('idle');
    if (!result || !result.final_output) {
      setFeedback('noSpeech', 'warn');
      updateOrbStatus();
      if (isOrbMode) collapseOrb(100);
      return;
    }

    // A transcrição já foi paga e deu certo: guarda antes de tentar colar,
    // para uma falha na colagem não jogar o texto fora junto.
    lastTranscribedText = result.final_output;
    addHistoryItem(result.raw, result.final_output, result.mode);
    updateWordMetrics(result.final_output, Math.max(1, durationSec));

    const codeWarning = result.refinement_error
      ? I18n.message('codeFailed', { reason: groqErrorMessage(result.refinement_error) })
      : null;
    try {
      await tauriInvoke('insert_text_flow', { text: result.final_output });
    } catch (pasteErr) {
      console.warn('Falha ao colar texto:', pasteErr);
      if (codeWarning) {
        setFeedback('codeAndPasteFailed', 'warn', { code: codeWarning, paste: I18n.message('pasteFailed') });
      } else {
        setFeedback('pasteFailed', 'warn');
      }
      updateOrbStatus('pasteFailedShort');
      setTimeout(() => {
        updateOrbStatus();
        if (isOrbMode) collapseOrb(100);
      }, 2000);
      return;
    }

    if (codeWarning) {
      setFeedback('originalInserted', 'warn', { reason: codeWarning });
      updateOrbStatus('noTranslation');
    } else {
      const preview = result.final_output.length > 52 ? `${result.final_output.slice(0, 52)}…` : result.final_output;
      setFeedback('insertedPreview', 'ok', { preview });
      updateOrbStatus('inserted');
    }
    setTimeout(() => {
      updateOrbStatus();
      if (isOrbMode) collapseOrb(100);
    }, 1500);
  } catch (err) {
    setOrbAuraState('idle');
    setFeedback('transcriptionFailed', 'error', { reason: groqErrorMessage(err) });
    updateOrbStatus('failed');
    setTimeout(() => {
      updateOrbStatus();
      if (isOrbMode) collapseOrb(100);
    }, 2000);
  }
}

function encodePcmToWav(chunks, sampleRate) {
  let length = 0;
  for (const c of chunks) length += c.length;
  const merged = new Float32Array(length);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const buffer = new ArrayBuffer(44 + merged.length * 2);
  const view = new DataView(buffer);
  const writeString = (pos, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + merged.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, merged.length * 2, true);

  offset = 44;
  for (let i = 0; i < merged.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, merged[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}

// ---------------------------------------------------------------------------
// Visualizadores
// ---------------------------------------------------------------------------
function resizeCanvas(canvas) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
}

function resizeCanvases() {
  requestAnimationFrame(() => {
    resizeCanvas(mainVisualizer);
    resizeCanvas(pillVisualizer);
    if (!isRecording) drawRestingWave();
  });
}

// Em repouso o visualizador mostra uma linha viva de barras baixas em vez de um
// retângulo preto vazio, que lê como painel quebrado.
function drawRestingWave() {
  const paint = (canvas, ctx, barCount) => {
    if (!canvas || !ctx || canvas.width === 0) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const dpr = window.devicePixelRatio || 1;
    const gap = 2 * dpr;
    const barWidth = Math.max(1.5 * dpr, (width - (barCount - 1) * gap) / barCount);
    const radius = Math.min(barWidth / 2, 2 * dpr);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.11)';
    for (let i = 0; i < barCount; i++) {
      const barHeight = 2 * dpr;
      ctx.beginPath();
      ctx.roundRect(i * (barWidth + gap), (height - barHeight) / 2, barWidth, barHeight, radius);
      ctx.fill();
    }
  };
  paint(mainVisualizer, mainVisualizerCtx, 26);
  paint(pillVisualizer, pillVisualizerCtx, 9);
}

function startVisualizers() {
  if (!analyser) return;
  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLength);

  const draw = () => {
    if (!isRecording) return;
    animationId = requestAnimationFrame(draw);
    analyser.getByteFrequencyData(dataArray);

    let sum = 0;
    for (let i = 0; i < bufferLength; i++) sum += dataArray[i];
    const level = Math.min(1, sum / bufferLength / 80);

    if (barVuMeter && !isTestingVu) barVuMeter.style.transform = `scaleX(${level})`;
    // A aura usa o pico das faixas, não a média: com 32 faixas a média da voz
    // fica em 0,1–0,2 e o anel não mexia. O pico da fala passa de 150.
    if (orbAura) {
      let peak = 0;
      for (let i = 0; i < bufferLength; i++) if (dataArray[i] > peak) peak = dataArray[i];
      orbAura.setVolume(Math.min(1, Math.max(0, (peak - 60) / 140)));
    }

    renderWave(mainVisualizer, mainVisualizerCtx, dataArray, bufferLength, 26);
    renderWave(pillVisualizer, pillVisualizerCtx, dataArray, bufferLength, 9);
  };
  draw();
}

function stopVisualizers() {
  if (animationId) cancelAnimationFrame(animationId);
  animationId = null;
  if (barVuMeter && !isTestingVu) barVuMeter.style.transform = 'scaleX(0)';
  drawRestingWave();
}

// ---------------------------------------------------------------------------
// O anel do orbe reage ao volume enquanto grava e pulsa durante a transcrição.
// ---------------------------------------------------------------------------
let orbAura = null;

function ensureOrbAura() {
  if (orbAura || !orbAuraCanvas || typeof window.createOrbAura !== 'function') return orbAura;
  orbAura = window.createOrbAura(orbAuraCanvas);
  if (orbAura) orbAura.setState('idle');
  return orbAura;
}

function setOrbAuraState(state) {
  const aura = ensureOrbAura();
  if (aura && aura.state !== state) aura.setState(state);
}

function startOrbParticles() {
  const aura = ensureOrbAura();
  if (aura) aura.start();
}

function stopOrbParticles() {
  if (orbAura) orbAura.stop();
}

function clearCanvas(canvas, ctx) {
  if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function renderWave(canvas, ctx, dataArray, bufferLength, barCount) {
  if (!canvas || !ctx || canvas.width === 0) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);

  const dpr = window.devicePixelRatio || 1;
  const gap = 2 * dpr;
  const barWidth = Math.max(1.5 * dpr, (width - (barCount - 1) * gap) / barCount);
  const isCode = currentMode === VOICE_MODES.CODE;

  const gradient = ctx.createLinearGradient(0, height, 0, 0);
  gradient.addColorStop(0, isCode ? '#f59e0b' : '#6366f1');
  gradient.addColorStop(1, isCode ? '#fde68a' : '#a5b4fc');
  ctx.fillStyle = gradient;

  const radius = Math.min(barWidth / 2, 2 * dpr);
  for (let i = 0; i < barCount; i++) {
    const value = dataArray[Math.floor((i / barCount) * (bufferLength / 2))] || 0;
    const barHeight = Math.max(2 * dpr, Math.min(1, value / 180) * (height - 4 * dpr));
    const x = i * (barWidth + gap);
    const y = (height - barHeight) / 2;
    ctx.beginPath();
    ctx.roundRect(x, y, barWidth, barHeight, radius);
    ctx.fill();
  }
}

// ---------------------------------------------------------------------------
// Histórico e métricas
// ---------------------------------------------------------------------------
function addHistoryItem(rawText, finalOutput, mode) {
  const now = new Date();
  historyLog.unshift({
    id: now.getTime(),
    time: now.toLocaleTimeString(uiLanguage, { hour: '2-digit', minute: '2-digit' }),
    rawText,
    finalOutput,
    mode,
  });
  if (historyLog.length > 50) historyLog.pop();
  localStorage.setItem('voice_history', JSON.stringify(historyLog));
  renderHistoryList();
}

function makeIcon(id, extraClass = 'icon icon-sm') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', extraClass);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

function renderEmpty(container, title, hint, iconId) {
  const wrap = document.createElement('div');
  wrap.className = 'empty';
  const t = document.createElement('div');
  t.className = 'empty-title';
  t.textContent = title;
  const h = document.createElement('div');
  h.className = 'empty-hint';
  h.textContent = hint;
  wrap.append(makeIcon(iconId, 'icon'), t, h);
  container.replaceChildren(wrap);
}

function renderHistoryList() {
  if (!listHistoryCards) return;

  if (historyLog.length === 0) {
    renderEmpty(listHistoryCards, I18n.translate('noHistory'), I18n.translate('noHistoryHint', { hotkey }), 'i-inbox');
    return;
  }

  const filtered = historyLog.filter((item) => {
    const matchesMode = historyFilterMode === 'all' || item.mode === historyFilterMode;
    const matchesQuery =
      !historySearchQuery ||
      (item.finalOutput || '').toLowerCase().includes(historySearchQuery) ||
      (item.rawText || '').toLowerCase().includes(historySearchQuery);
    return matchesMode && matchesQuery;
  });

  if (filtered.length === 0) {
    renderEmpty(listHistoryCards, I18n.translate('noResults'), I18n.translate('noResultsHint'), 'i-search');
    return;
  }

  const rows = filtered.map((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const time = document.createElement('span');
    time.textContent = Number.isFinite(item.id)
      ? new Date(item.id).toLocaleTimeString(uiLanguage, { hour: '2-digit', minute: '2-digit' })
      : item.time;
    const badge = document.createElement('span');
    badge.className = `badge ${item.mode === 'code' ? 'badge-code' : 'badge-chat'}`;
    badge.textContent = item.mode === 'code' ? 'Code' : 'Chat';
    meta.append(time, badge);

    const body = document.createElement('div');
    body.className = 'history-body';
    body.textContent = item.finalOutput;

    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const reinsert = document.createElement('button');
    reinsert.className = 'btn btn-secondary btn-sm';
    reinsert.append(makeIcon('i-clipboard'), I18n.translate('reinsert'));
    reinsert.addEventListener('click', () => reinsertText(item.finalOutput));

    const copyBtn = document.createElement('button');
    copyBtn.className = 'btn btn-secondary btn-sm';
    const copyLabel = document.createElement('span');
    I18n.text(copyLabel, 'copy');
    copyBtn.append(makeIcon('i-copy'), copyLabel);
    copyBtn.addEventListener('click', () => copyToClipboard(item.finalOutput, 'copiedHistory', copyBtn));

    actions.append(reinsert, copyBtn);

    row.append(meta, body, actions);
    return row;
  });

  listHistoryCards.replaceChildren(...rows);
}

async function reinsertText(text) {
  try {
    if (IS_TAURI_ENV) await tauriInvoke('insert_text_flow', { text });
    else await navigator.clipboard.writeText(text);
    setFeedback('reinserted', 'ok');
  } catch (err) {
    console.warn('Falha ao inserir texto do histórico:', err);
    setFeedback('reinsertError', 'error');
  }
}

/// Troca o ícone (e texto, se houver) do botão por um "check" por um instante,
/// como feedback de que o clique realmente copiou algo.
/// O estado original fica guardado do primeiro clique até o fim do flash: um
/// segundo clique dentro do 1,4s só renova o prazo, sem gravar o "check" como
/// se fosse o ícone de verdade.
const copiedFlashState = new WeakMap();

function flashCopied(btn) {
  if (!btn) return;
  let st = copiedFlashState.get(btn);
  if (st) {
    clearTimeout(st.timer);
  } else {
    const use = btn.querySelector('use');
    st = {
      use,
      href: use ? use.getAttribute('href') : null,
      label: btn.querySelector('span[data-i18n="copy"]'),
    };
    copiedFlashState.set(btn, st);
  }

  if (st.use) st.use.setAttribute('href', '#i-check');
  I18n.text(st.label, 'copiedShort');
  btn.classList.add('copied-flash');

  st.timer = setTimeout(() => {
    if (st.use && st.href) st.use.setAttribute('href', st.href);
    I18n.text(st.label, 'copy');
    btn.classList.remove('copied-flash');
    copiedFlashState.delete(btn);
  }, 1400);
}

/// Copia texto só para a área de transferência, sem tentar colar sozinho —
/// funciona mesmo quando o auto-colar falhou por a janela errada estar em foco.
async function copyToClipboard(text, okMessage = 'copied', btn = null) {
  if (!text) {
    setFeedback('nothingToCopy', 'warn');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    setFeedback(okMessage, 'ok');
    flashCopied(btn);
  } catch (err) {
    console.warn('Falha ao copiar texto:', err);
    setFeedback('copyFailed', 'error');
  }
}

function updateWordMetrics(text, recordingDurationSec = 3) {
  const count = /\p{Script=Han}/u.test(text) && typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('zh', { granularity: 'word' }).segment(text))
      .filter((word) => word.isWordLike).length
    : text.split(/\s+/).filter(Boolean).length;
  stats.words = (stats.words || 0) + count;
  stats.sessions = (stats.sessions || 0) + 1;
  const rawWpm = recordingDurationSec > 0 ? Math.round(count / (recordingDurationSec / 60)) : 140;
  stats.lastWpm = Math.min(260, Math.max(75, rawWpm));
  localStorage.setItem('voice_stats', JSON.stringify(stats));
  updateStatsDisplay();
}

function updateStatsDisplay() {
  const formatter = new Intl.NumberFormat(uiLanguage);
  const set = (el, v) => { if (el) el.textContent = formatter.format(v); };
  set($('cnt-words'), stats.words || 0);
  set($('cnt-sessions'), stats.sessions || 0);
  set($('cnt-wpm'), stats.lastWpm || 0);
}

// ---------------------------------------------------------------------------
// Dicionário
// ---------------------------------------------------------------------------
function renderDictionaryTags() {
  if (!listDictionaryTags) return;

  if (badgeDictCount) {
    const count = customDictionary.length;
    I18n.text(badgeDictCount, count === 1 ? 'termCountOne' : 'termCount', { count });
  }

  const tags = customDictionary.map((word, idx) => {
    const tag = document.createElement('span');
    tag.className = 'word-tag';
    const label = document.createElement('span');
    label.textContent = word;

    const remove = document.createElement('button');
    remove.className = 'tag-remove';
    I18n.attribute(remove, 'aria-label', 'removeTerm', { word });
    remove.append(makeIcon('i-x', 'icon'));
    remove.addEventListener('click', () => {
      customDictionary.splice(idx, 1);
      persistSettings();
      renderDictionaryTags();
    });

    tag.append(label, remove);
    return tag;
  });

  listDictionaryTags.replaceChildren(...tags);
}

function handleAddTag() {
  if (!inputNewTag) return;
  const val = inputNewTag.value.trim();
  if (!val) return;
  if (customDictionary.some((w) => w.toLowerCase() === val.toLowerCase())) {
    setFeedback('existingTerm', 'warn', { word: val });
    inputNewTag.value = '';
    return;
  }
  customDictionary.push(val);
  persistSettings();
  renderDictionaryTags();
  inputNewTag.value = '';
}

// ---------------------------------------------------------------------------
// Microfones
// ---------------------------------------------------------------------------
async function loadAudioInputDevices() {
  if (!selectMicDevice) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    const previous = selectMicDevice.value || localStorage.getItem('mic_device') || 'default';

    const options = [];
    const def = document.createElement('option');
    def.value = 'default';
    I18n.text(def, 'defaultMic');
    options.push(def);

    inputs.forEach((dev, idx) => {
      if (!dev.deviceId || dev.deviceId === 'default') return;
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      if (dev.label) opt.textContent = dev.label;
      else I18n.text(opt, 'numberedMic', { number: idx + 1 });
      options.push(opt);
    });

    selectMicDevice.replaceChildren(...options);
    if (options.some((o) => o.value === previous)) selectMicDevice.value = previous;

    if (badgeDiagMic) {
      const named = inputs.some((d) => d.label);
      const count = inputs.length;
      const available = count === 1 ? 'micsAvailableOne' : 'micsAvailable';
      I18n.text(badgeDiagMic, count === 0 ? 'noMics' : named ? available : 'micPermissionPending', { count });
      badgeDiagMic.className = `badge ${inputs.length && named ? 'badge-success' : 'badge-warning'}`;
    }
  } catch (err) {
    console.error('Erro ao listar microfones:', err);
  }
}

async function toggleVuTest() {
  isTestingVu = !isTestingVu;

  if (!isTestingVu) {
    I18n.text(btnVuTest, 'test');
    if (barVuMeter) barVuMeter.style.transform = 'scaleX(0)';
    if (vuStream) vuStream.getTracks().forEach((t) => t.stop());
    if (vuAudioCtx && vuAudioCtx.state !== 'closed') await vuAudioCtx.close();
    vuStream = null;
    vuAudioCtx = null;
    return;
  }

  I18n.text(btnVuTest, 'stop');
  try {
    const deviceId = selectMicDevice ? selectMicDevice.value : 'default';
    vuStream = await navigator.mediaDevices.getUserMedia({
      audio: deviceId !== 'default' ? { deviceId: { exact: deviceId } } : true,
    });
    vuAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = vuAudioCtx.createMediaStreamSource(vuStream);
    const node = vuAudioCtx.createAnalyser();
    node.fftSize = 32;
    src.connect(node);
    const data = new Uint8Array(node.frequencyBinCount);

    // Os rótulos dos dispositivos só ganham nome depois da permissão.
    loadAudioInputDevices();

    const tick = () => {
      if (!isTestingVu) return;
      node.getByteFrequencyData(data);
      let sum = 0;
      for (const v of data) sum += v;
      if (barVuMeter) barVuMeter.style.transform = `scaleX(${Math.min(1, sum / data.length / 128)})`;
      requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    console.warn('Falha no teste de VU:', err);
    isTestingVu = false;
    I18n.text(btnVuTest, 'test');
    setFeedback('micTestFailed', 'error');
  }
}

// ---------------------------------------------------------------------------
// Atalhos
// ---------------------------------------------------------------------------
function startShortcutCapture() {
  if (!inputHotkey) return;
  isCapturingShortcut = true;
  inputHotkey.value = I18n.translate('pressKeys');
  inputHotkey.classList.add('listening');
  I18n.text(hotkeyInstructionLbl, 'listeningForShortcut');
}

function endShortcutCapture() {
  isCapturingShortcut = false;
  if (!inputHotkey) return;
  inputHotkey.classList.remove('listening');
  inputHotkey.value = hotkey;
}

function handleGlobalKeyDown(e) {
  if (isCapturingShortcut) {
    e.preventDefault();
    if (e.key === 'Escape') {
      endShortcutCapture();
      I18n.text(hotkeyInstructionLbl, 'shortcutCaptureCanceled');
      return;
    }
    const keys = [];
    if (e.ctrlKey) keys.push('Ctrl');
    if (e.altKey) keys.push('Alt');
    if (e.shiftKey) keys.push('Shift');
    if (e.metaKey) keys.push('Super');

    const keyName = e.key.toUpperCase();
    if (!['CONTROL', 'ALT', 'SHIFT', 'META'].includes(keyName)) {
      keys.push(keyName === ' ' ? 'Space' : keyName);
      endShortcutCapture();
      applyNewHotkey(keys.join('+'));
    }
    return;
  }

  if (e.key === 'Escape') requestCancel();
}

function applyNewHotkey(newKey) {
  hotkey = newKey;
  if (inputHotkey) inputHotkey.value = hotkey;
  if (lblSidebarHotkey) lblSidebarHotkey.textContent = hotkey;
  if (badgeDiagHotkey) badgeDiagHotkey.textContent = hotkey;
  document.querySelectorAll('.btn-preset-hotkey').forEach((b) => b.classList.toggle('active', b.dataset.key === hotkey));
  persistSettings();

  if (IS_TAURI_ENV) {
    tauriInvoke('register_global_hotkey', { hotkey: newKey, description: I18n.translate('recordingShortcut') })
      .then((ok) => {
        if (hotkey !== newKey || isCapturingShortcut) return;
        I18n.text(hotkeyInstructionLbl, ok ? 'shortcutRegistered' : 'shortcutRegistrationFailed', { hotkey });
      })
      .catch(() => {});
  }

  setHotkeyHint();
  updateOrbStatus();
}

// ---------------------------------------------------------------------------
// Diagnóstico
// ---------------------------------------------------------------------------
function validateGroqConnection() {
  if (!badgeDiagGroq) return;
  if (!groqApiKey) {
    I18n.text(badgeDiagGroq, 'notConfigured');
    badgeDiagGroq.className = 'badge badge-warning';
    return;
  }
  I18n.text(badgeDiagGroq, 'configured');
  badgeDiagGroq.className = 'badge badge-success';
}

function setTestResult(status, key, values) {
  if (!groqTestResult) return;
  groqTestResult.classList.add('visible');
  groqTestResult.dataset.status = status;
  I18n.text(groqTestText, key, values);
  const icon = { pending: 'i-refresh', ok: 'i-check', error: 'i-alert' }[status] || 'i-info';
  const use = groqTestIcon && groqTestIcon.firstElementChild;
  if (use) use.setAttribute('href', `#${icon}`);
}

async function runGroqLatencyTest() {
  if (!groqApiKey) {
    setTestResult('error', 'keyBeforeTest');
    return;
  }
  if (!IS_TAURI_ENV) {
    setTestResult('error', 'testInApp');
    return;
  }

  btnTestGroqAudio.disabled = true;
  setTestResult('pending', 'sendingTestAudio');

  const mode = currentMode === VOICE_MODES.CODE ? 'Code' : 'Chat';
  const transcriptionModel = transcriptionModelForMode(currentMode);
  try {
    const res = await tauriInvoke('test_groq_latency', {
      apiKey: groqApiKey,
      transcriptionModel,
      dictationLanguage: selectDictationLanguage.value,
    });
    setTestResult('ok', 'latencyResult', { mode, model: transcriptionModel, ms: res.latency_ms });
    I18n.text(badgeDiagGroq, 'latencyBadge', { ms: res.latency_ms });
    badgeDiagGroq.className = 'badge badge-success';
  } catch (err) {
    const error = groqErrorMessage(err);
    setTestResult('error', error.key, error.values);
    I18n.text(badgeDiagGroq, 'connectionError');
    badgeDiagGroq.className = 'badge badge-warning';
  } finally {
    btnTestGroqAudio.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Inicialização
// ---------------------------------------------------------------------------
async function init() {
  await loadSettings();

  if (lblSidebarHotkey) lblSidebarHotkey.textContent = hotkey;
  if (badgeDiagHotkey) badgeDiagHotkey.textContent = hotkey;
  if (inputHotkey) inputHotkey.value = hotkey;
  if (selectHotkeyMode) selectHotkeyMode.value = hotkeyMode;
  if (inputGroqKey) inputGroqKey.value = groqApiKey;
  document.querySelectorAll('.btn-preset-hotkey').forEach((b) => b.classList.toggle('active', b.dataset.key === hotkey));

  updateModeBadges();
  renderDictionaryTags();
  setHotkeyHint();
  validateGroqConnection();
  updateOrbStatus();
  setupLanguagePicker();
  if (startInOrb && preferredLanguage) {
    switchToOrbMode();
  } else {
    switchToDashboardMode();
  }

  // --- Navegação ---
  navItems.forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

  // --- Janela ---
  if (winMinBtn) winMinBtn.addEventListener('click', () => tauriInvoke('minimize_window'));
  if (winCloseBtn) winCloseBtn.addEventListener('click', () => tauriInvoke('hide_to_tray'));
  if (btnGotoPill) btnGotoPill.addEventListener('click', () => switchToOrbMode());
  if (btnExpandDashboard) btnExpandDashboard.addEventListener('click', () => switchToDashboardMode(groqApiKey ? 'dictation' : 'system'));
  if (btnOrbCopy) btnOrbCopy.addEventListener('click', () => copyToClipboard(lastTranscribedText, undefined, btnOrbCopy));

  const openPanel = () => switchToDashboardMode(groqApiKey ? 'dictation' : 'system');
  if (btnPillStatus) {
    btnPillStatus.addEventListener('click', openPanel);
    btnPillStatus.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPanel();
      }
    });
  }

  // --- Orbe: arrasto e acompanhamento da janela do SO ---
  setupOrbDragging();
  // Cada expandir/recolher redimensiona a janela do SO, e o GDK sintetiza um
  // par leave/enter de ponteiro a cada mudança de geometria (no Wayland o
  // "enter" de volta pode demorar mais que o compositor leva para assentar o
  // tamanho). Recolher direto no `mouseleave` fazia a cápsula fechar no meio
  // do caminho até o botão e reabrir em seguida — um laço de abre/fecha.
  // Regra: só recolhe se, passado o período de graça, nenhum movimento do
  // ponteiro dentro da janela foi visto desde o último leave.
  if (orbView) {
    orbView.addEventListener('mouseenter', orbPointerEnter);
    orbView.addEventListener('mousemove', orbPointerEnter);
    orbView.addEventListener('mouseleave', (e) => {
      orbPointerInside = false;
      // Saída real recolhe na hora. Só espera o período de graça quando o
      // leave chega logo após um redimensionamento e o ponteiro ainda está
      // dentro do viewport — a assinatura do leave sintético do GDK.
      const inside = e.clientX >= 0 && e.clientY >= 0
        && e.clientX < window.innerWidth && e.clientY < window.innerHeight;
      const recentResize = performance.now() - orbResizeAt < ORB_RESIZE_SETTLE_MS;
      pageLog(`mouseleave inside=${inside} recentResize=${recentResize} expandido=${isOrbExpanded}`);
      if (inside && recentResize) scheduleOrbHoverCollapse();
      else if (isOrbMode) { clearTimeout(orbHoverTimer); collapseOrb(0); }
    });
    orbView.addEventListener('focusin', () => { if (isOrbMode) expandOrb(); });
    orbView.addEventListener('focusout', scheduleOrbHoverCollapse);
  }
  document.addEventListener('mouseleave', () => {
    orbPointerInside = false;
    scheduleOrbHoverCollapse();
  });
  window.addEventListener('blur', orbFocusLost);

  // --- Gravação ---
  setupMicTriggers(mainMicBtn);
  setupMicTriggers(pillMicBtn);
  if (pillBtnCode) pillBtnCode.addEventListener('click', () => setMode(VOICE_MODES.CODE));
  if (pillBtnChat) pillBtnChat.addEventListener('click', () => setMode(VOICE_MODES.CHAT));

  // --- Atalhos ---
  if (btnRecordShortcut) btnRecordShortcut.addEventListener('click', startShortcutCapture);
  if (inputHotkey) {
    inputHotkey.addEventListener('click', startShortcutCapture);
    inputHotkey.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        startShortcutCapture();
      }
    });
  }
  window.addEventListener('keydown', handleGlobalKeyDown);
  document.querySelectorAll('.btn-preset-hotkey').forEach((btn) => {
    btn.addEventListener('click', () => applyNewHotkey(btn.dataset.key));
  });

  if (btnSaveShortcutSettings) {
    btnSaveShortcutSettings.addEventListener('click', () => {
      hotkeyMode = selectHotkeyMode.value;
      persistSettings();
      setFeedback(
        hotkeyMode === HOTKEY_MODES.PTT
          ? 'holdApplied'
          : 'toggleApplied',
        'ok'
      );
    });
  }

  if (selectDefaultMode) {
    selectDefaultMode.addEventListener('change', () => {
      setMode(selectDefaultMode.value);
      setFeedback(
        currentMode === VOICE_MODES.CODE
          ? 'codeApplied'
          : 'chatApplied',
        'ok'
      );
    });
  }

  selectDictationLanguage.addEventListener('change', persistSettings);

  if (checkStartInOrb) {
    checkStartInOrb.checked = startInOrb;
    checkStartInOrb.addEventListener('change', () => {
      startInOrb = checkStartInOrb.checked;
      persistSettings();
      setFeedback(
        startInOrb
          ? 'startInOrbApplied'
          : 'startInDashboardApplied',
        'ok'
      );
    });
  }

  // --- Microfone ---
  if (btnVuTest) btnVuTest.addEventListener('click', toggleVuTest);
  if (btnReloadMics) {
    btnReloadMics.addEventListener('click', async () => {
      await loadAudioInputDevices();
      setFeedback('micListRefreshed', 'ok');
    });
  }
  if (selectMicDevice) {
    selectMicDevice.addEventListener('change', () => localStorage.setItem('mic_device', selectMicDevice.value));
  }

  // --- Dicionário ---
  if (btnSubmitTag) btnSubmitTag.addEventListener('click', handleAddTag);
  if (inputNewTag) inputNewTag.addEventListener('keydown', (e) => { if (e.key === 'Enter') handleAddTag(); });

  // --- Histórico ---
  if (inputHistorySearch) {
    inputHistorySearch.addEventListener('input', (e) => {
      historySearchQuery = e.target.value.toLowerCase().trim();
      renderHistoryList();
    });
  }
  const bindFilter = (btn, mode) => {
    if (!btn) return;
    btn.addEventListener('click', () => {
      historyFilterMode = mode;
      [btnFilterAll, btnFilterCode, btnFilterChat].forEach((b) => { if (b) b.classList.toggle('active', b === btn); });
      renderHistoryList();
    });
  };
  bindFilter(btnFilterAll, 'all');
  bindFilter(btnFilterCode, 'code');
  bindFilter(btnFilterChat, 'chat');
  if (btnWipeHistory) {
    const wipeIcon = btnWipeHistory.querySelector('use');
    const wipeDefaultHref = wipeIcon ? wipeIcon.getAttribute('href') : null;
    let wipeConfirmTimeout = null;
    const resetWipeConfirm = () => {
      if (wipeConfirmTimeout) { clearTimeout(wipeConfirmTimeout); wipeConfirmTimeout = null; }
      btnWipeHistory.classList.remove('confirm-danger');
      I18n.attribute(btnWipeHistory, 'title', 'clearHistory');
      I18n.attribute(btnWipeHistory, 'aria-label', 'clearHistory');
      if (wipeIcon && wipeDefaultHref) wipeIcon.setAttribute('href', wipeDefaultHref);
    };
    btnWipeHistory.addEventListener('click', () => {
      if (historyLog.length === 0) return;
      if (!wipeConfirmTimeout) {
        btnWipeHistory.classList.add('confirm-danger');
        I18n.attribute(btnWipeHistory, 'title', 'confirmClearHistory');
        I18n.attribute(btnWipeHistory, 'aria-label', 'confirmClearHistory');
        if (wipeIcon) wipeIcon.setAttribute('href', '#i-alert');
        wipeConfirmTimeout = setTimeout(resetWipeConfirm, 2500);
        return;
      }
      resetWipeConfirm();
      historyLog = [];
      localStorage.setItem('voice_history', JSON.stringify(historyLog));
      renderHistoryList();
      setFeedback('historyCleared', 'ok');
    });
  }

  // --- Groq ---
  selectChatTranscriptionModel.addEventListener('change', persistSettings);
  selectCodeTranscriptionModel.addEventListener('change', persistSettings);
  selectCodeModel.addEventListener('change', persistSettings);
  if (btnConfirmGroqKey) {
    btnConfirmGroqKey.addEventListener('click', () => {
      groqApiKey = inputGroqKey.value.trim();
      persistSettings();
      validateGroqConnection();
      updateOrbStatus();
      setFeedback(groqApiKey ? 'keySaved' : 'keyRemoved', groqApiKey ? 'ok' : 'warn');
    });
  }
  if (btnTestGroqAudio) btnTestGroqAudio.addEventListener('click', runGroqLatencyTest);

  // --- Eventos nativos ---
  if (IS_TAURI_ENV && window.__TAURI__ && window.__TAURI__.event) {
    // Atalho global: em modo alternar, o "down" liga/desliga; em modo
    // segurar-e-soltar, "down" começa e "up" termina — sem precisar clicar
    // em lugar nenhum, então o foco nunca sai de onde você está digitando.
    // Enquanto a combinação fica fisicamente pressionada, o Windows reenvia
    // o evento de "down" repetidamente (repetição de tecla do teclado) — sem
    // filtrar isso, cada reenvio disparava outro toggleRecording(), ligando
    // e desligando em cascata (parecia trocar sozinho entre os dois modos).
    // physicallyDown rastreia se a tecla já está pressionada e ignora os
    // reenvios até chegar o "up" de verdade.
    let physicallyDown = false;
    let lastHotkeyToggleTime = 0;
    window.__TAURI__.event.listen('hotkey-down', async () => {
      const now = Date.now();
      if (hotkeyMode === HOTKEY_MODES.PTT) {
        if (physicallyDown) return;
        physicallyDown = true;
        await startRecording();
      } else {
        if (now - lastHotkeyToggleTime < 350) return;
        lastHotkeyToggleTime = now;
        await toggleRecording();
      }
    });
    // Vindo da tecla personalizada do GNOME (sem evento de soltar a tecla):
    // vale como toggle em qualquer modo, inclusive PTT.
    window.__TAURI__.event.listen('hotkey-toggle', async () => {
      const now = Date.now();
      if (now - lastHotkeyToggleTime < 350) return;
      lastHotkeyToggleTime = now;
      await toggleRecording();
    });
    window.__TAURI__.event.listen('hotkey-up', () => {
      physicallyDown = false;
      // requestStop também cobre o soltar que chega enquanto o microfone
      // ainda está abrindo — antes ele se perdia e a gravação ficava ligada.
      if (hotkeyMode === HOTKEY_MODES.PTT) requestStop();
    });
    window.__TAURI__.event.listen('cancel-recording', requestCancel);
    window.__TAURI__.event.listen('tray-action', (e) => {
      if (e.payload === 'orb') switchToOrbMode();
      else switchToDashboardMode();
    });
    if (preferredLanguage) applyNewHotkey(hotkey);
  }

  window.addEventListener('resize', resizeCanvases);
  resizeCanvases();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    init().catch((e) => console.error('[OrbVoice] init falhou:', e));
  });
} else {
  init().catch((e) => console.error('[OrbVoice] init falhou:', e));
}

