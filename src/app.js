// OrbVoice — motor da interface (Tauri v2)
// Atenção: nunca declare `const isTauri` no escopo global. O runtime do Tauri v2
// injeta `window.isTauri` como propriedade não-configurável, e a colisão vira um
// SyntaxError de parse que impede o arquivo inteiro de executar.

const IS_TAURI_ENV = typeof window.__TAURI_INTERNALS__ !== 'undefined' || typeof window.__TAURI__ !== 'undefined';

const electron = window.orbDesktop;
const hasDesktop = IS_TAURI_ENV || Boolean(electron);
// O WebKitGTK pode abrir o portal de câmera até para enumerar apenas as entradas de áudio.
const listMicsOnRequest = IS_TAURI_ENV && /Linux/i.test(navigator.userAgent);
const desktopInvoke = async (cmd, args = {}) => {
  if (electron) return electron.invoke(cmd, args);
  if (window.__TAURI__?.core?.invoke) return window.__TAURI__.core.invoke(cmd, args);
  if (window.__TAURI_INTERNALS__?.invoke) return window.__TAURI_INTERNALS__.invoke(cmd, args);
  console.warn(`[Tauri IPC ausente] '${cmd}' ignorado.`);
  return null;
};

const VOICE_MODES = Object.freeze({ CODE: 'code', CHAT: 'chat' });
const HOTKEY_MODES = Object.freeze({ TOGGLE: 'toggle', PTT: 'ptt' });

// A janela nativa inclui a folga para a aura em volta do botão.
const orbStyle = getComputedStyle(document.documentElement);
const ORB_PAD = parseInt(orbStyle.getPropertyValue('--orb-pad'), 10);
const ORB_SIZE = parseInt(orbStyle.getPropertyValue('--orb-size'), 10);
const ORB_WIDTH = parseInt(orbStyle.getPropertyValue('--orb-width'), 10);
const ORB_SIDE = ORB_SIZE + ORB_PAD * 2;
const ORB_COLLAPSED = { width: ORB_SIDE, height: ORB_SIDE };
const ORB_EXPANDED = { width: ORB_WIDTH + ORB_PAD * 2, height: ORB_SIDE };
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
let preferredLanguage = null;
let uiLanguage = 'pt-BR';
const t = I18n.translate;
let provider = 'groq';
let localModel = 'base';
let localModels = [];
let modelAction = '';
let hotkey = 'Alt+V';
let hotkeyMode = HOTKEY_MODES.TOGGLE;
let customDictionary = [...DEFAULT_WORDS];
let dictionaryExamples = new Map();
let editingTerm = null;
let historyLog = [];
let stats = { words: 0, sessions: 0, lastWpm: null };
let startInOrb = true;
let savedOrbX = null;
let savedOrbY = null;

const MIN_RECORDING_SEC = 0.6;
const MIN_RMS_THRESHOLD = 0.01;

let historySearchQuery = '';
let historyFilterMode = 'all';
let recordingTarget = null;
let deliveryQueue = Promise.resolve();
let pendingJobs = 0;
let statusTimer = null;
let gnomeToggle = false;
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
const voiceButtons = document.querySelectorAll('[data-voice]');
const recordingTime = $('recording-time');
const inputLevel = $('input-level');
const liveWave = $('live-wave')?.getContext('2d');
const recentList = $('recent-list');
const captureFoot = $('capture-foot');
const feedbackIcon = $('feedback-icon');
const lblLiveFeedback = $('lbl-live-feedback');
const hotkeyInline = $('lbl-hotkey-inline');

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

const checkStartInOrb = $('check-start-in-orb');
const selectHotkeyMode = $('select-hotkey-mode');
const inputHotkey = $('input-hotkey');
const btnRecordShortcut = $('btn-record-shortcut');
const hotkeyInstructionLbl = $('hotkey-instruction-lbl');

const selectMicDevice = $('select-mic-device');
const barVuMeter = $('bar-vu-meter');
const btnVuTest = $('btn-vu-test');
const btnReloadMics = $('btn-reload-mics');

const termSearch = $('term-search');
const inputNewTag = $('input-new-tag');
const inputTagExample = $('input-tag-example');
const dictionaryForm = $('dictionary-form');
const tagAction = $('tag-action');
const btnCancelTag = $('btn-cancel-tag');
const listDictionaryTags = $('list-dictionary-tags');
const badgeDictCount = $('badge-dict-count');

const inputHistorySearch = $('input-history-search');
const btnFilterAll = $('btn-filter-all');
const btnFilterCode = $('btn-filter-code');
const btnFilterChat = $('btn-filter-chat');
const listHistoryCards = $('list-history-cards');
const btnWipeHistory = $('btn-wipe-history');

const providerButtons = document.querySelectorAll('[data-provider]');
const localSelect = $('local-model');
const selectUiLanguage = $('select-ui-language');
const selectDictationLanguage = $('select-dictation-language');
const selectChatTranscriptionModel = $('select-chat-transcription-model');
const selectCodeTranscriptionModel = $('select-code-transcription-model');
const selectCodeModel = $('select-code-model');
const inputGroqKey = $('input-groq-key');
const keyForm = $('key-form');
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
    ui_language: localStorage.getItem('ui_language'),
    voice_mode: localStorage.getItem('voice_mode') || '',
    active_hotkey: localStorage.getItem('active_hotkey') || '',
    hotkey_mode: localStorage.getItem('hotkey_mode') || '',
    start_in_orb: localStorage.getItem('start_in_orb'),
    orb_x: localStorage.getItem('orb_x'),
    orb_y: localStorage.getItem('orb_y'),
    custom_dictionary: safeParse(localStorage.getItem('custom_dictionary'), null),
    dictionary_examples: safeParse(localStorage.getItem('dictionary_examples'), null),
  };

  let disk = {};
  if (IS_TAURI_ENV) {
    try {
      disk = (await desktopInvoke('load_config')) || {};
    } catch (err) {
      console.warn('Não foi possível ler config.json:', err);
    }
  }

  const installerLanguage = IS_TAURI_ENV && !I18n.supported(disk.ui_language) && !I18n.supported(cache.ui_language)
    ? await desktopInvoke('installer_language').catch(() => null)
    : null;
  preferredLanguage = [disk.ui_language, cache.ui_language, installerLanguage].find(I18n.supported) ?? null;
  uiLanguage = preferredLanguage ?? I18n.systemLocale(navigator.languages || [navigator.language]);

  // Disco vence o cache: é o que sobrevive a uma limpeza do webview.
  groqApiKey = String(disk.groq_api_key || cache.groq_api_key || '').trim();
  provider = (disk.transcription_provider ?? localStorage.getItem('transcription_provider')) === 'local' ? 'local' : 'groq';
  localModel = disk.local_model || localStorage.getItem('local_model') || 'base';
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
    : IS_TAURI_ENV; // O Electron abre o painel na primeira execução.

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
      await desktopInvoke('set_orb_anchor_coords', { x: savedOrbX, y: savedOrbY }).catch(() => {});
    }
  }

  // Os exemplos pertencem ao mesmo perfil que os termos, inclusive se a lista estiver vazia.
  const profile = Array.isArray(disk.custom_dictionary) ? disk : cache;
  customDictionary = Array.isArray(profile.custom_dictionary)
    ? profile.custom_dictionary.filter(word => typeof word === 'string' && word.trim())
    : [...DEFAULT_WORDS];
  dictionaryExamples = new Map();
  for (const word of customDictionary) {
    const example = profile.dictionary_examples?.[word];
    if (typeof example === 'string' && example.includes(word)) dictionaryExamples.set(word, example);
  }

  historyLog = safeParse(localStorage.getItem('voice_history'), []) || [];
  const savedStats = safeParse(localStorage.getItem('voice_stats'), null);
  // A velocidade antiga era limitada e usava o texto traduzido. Só os totais são recuperáveis.
  stats = {
    words: savedStats?.words || 0,
    sessions: savedStats?.sessions || 0,
    lastWpm: savedStats?.version === 2 ? savedStats.lastWpm : null,
  };

  syncLocalCache();
}

function syncLocalCache() {
  localStorage.setItem('groq_api_key', groqApiKey);
  localStorage.setItem('transcription_provider', provider);
  localStorage.setItem('local_model', localModel);
  localStorage.setItem('transcription_model', selectChatTranscriptionModel.value);
  localStorage.setItem('code_transcription_model', selectCodeTranscriptionModel.value);
  localStorage.setItem('code_model', selectCodeModel.value);
  localStorage.setItem('dictation_language', selectDictationLanguage.value);
  if (preferredLanguage) localStorage.setItem('ui_language', preferredLanguage);
  localStorage.setItem('voice_mode', currentMode);
  localStorage.setItem('active_hotkey', hotkey);
  localStorage.setItem('hotkey_mode', hotkeyMode);
  localStorage.setItem('start_in_orb', String(startInOrb));
  if (savedOrbX !== null && savedOrbY !== null) {
    localStorage.setItem('orb_x', String(savedOrbX));
    localStorage.setItem('orb_y', String(savedOrbY));
  }
  localStorage.setItem('custom_dictionary', JSON.stringify(customDictionary));
  localStorage.setItem('dictionary_examples', JSON.stringify(Object.fromEntries(dictionaryExamples)));
}

let persistTimer = null;
let pendingConfigWrite = Promise.resolve();
function writeSettings() {
  const cfg = {
    groq_api_key: groqApiKey,
    transcription_provider: provider,
    local_model: localModel,
    dictionary_examples: Object.fromEntries(dictionaryExamples),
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
    .then(() => desktopInvoke('save_config', { config: cfg }));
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
  renderProvider();
  updateShortcutHint();
  updateMonitor();
  renderRecents();
  renderDictionaryTags();
  tagAction.textContent = t(editingTerm ? 'save' : 'add');
  btnVuTest.textContent = t(isTestingVu ? 'stop' : 'test');
  if (!selectMicDevice.value || selectMicDevice.value === 'default') $('selected-mic').textContent = t('defaultMic');
  badgeDiagMic.textContent = $('selected-mic').textContent;
  if (!$('dictation-times').hasAttribute('data-i18n')) $('dictation-times').textContent = t('noTiming');
  $('badge-diag-paste').textContent = t(electron && !/Windows/i.test(navigator.userAgent) ? 'clipboard' : 'native');
  if (isCapturingShortcut) inputHotkey.value = t('pressKeys');
  else hotkeyInstructionLbl.textContent = t('shortcutHint');
  updateStatsDisplay();
  renderHistoryList();
  if (IS_TAURI_ENV) {
    desktopInvoke('set_tray_labels', {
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

  if (preferredLanguage || !IS_TAURI_ENV) return;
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

let feedbackTimer;
function setFeedback(message, status = 'info') {
  if (!lblLiveFeedback || isOrbMode) return;
  clearTimeout(feedbackTimer);
  captureFoot.hidden = false;
  captureFoot.dataset.status = status;
  setStatusIcon(feedbackIcon, status);
  lblLiveFeedback.textContent = message;
  feedbackTimer = setTimeout(() => {
    captureFoot.hidden = true;
  }, status === 'error' || status === 'warn' ? 6000 : 2600);
}

function updateShortcutHint() {
  const hold = hotkeyMode === HOTKEY_MODES.PTT;
  if (hotkeyInline) hotkeyInline.textContent = hotkey;
  if ($('shortcut-keys')) {
    $('shortcut-keys').textContent = hotkey;
    $('shortcut-instruction').textContent = hold && !gnomeToggle && !electron
      ? t('holdHint')
      : t('toggleHint');
  }
  updateRecordButton();
  if ($('hotkey-mode-hint')) {
    $('hotkey-mode-hint').textContent = !hold
      ? t('toggleApplied')
      : gnomeToggle || electron
        ? t('gnomeHint')
        : t('holdApplied');
  }
}

// ---------------------------------------------------------------------------
// Navegação e janelas
// ---------------------------------------------------------------------------
function switchTab(tabId) {
  if (captureFoot) captureFoot.hidden = true;
  if (isTestingVu && tabId !== 'preferences') stopVuTest();
  if (isCapturingShortcut) endShortcutCapture();
  if (tabId === 'history') renderHistoryList();
  navItems.forEach((button) => {
    const active = button.dataset.tab === tabId;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  tabSections.forEach((s) => s.classList.toggle('active', s.id === `tab-${tabId}`));
  if (tabId === 'dictation') {
    renderRecents();
    resizeCanvases();
  }
}

// Manda uma linha para o stderr do processo (`[page] ...`). O console do
// WebKit não aparece em lugar nenhum no build de release, então este é o único
// jeito de o comportamento do orbe deixar rastro em log.
function pageLog(msg) {
  if (IS_TAURI_ENV) desktopInvoke('debug_log', { msg }).catch(() => {});
}

function queueOrbBounds(size, expanded) {
  if (!hasDesktop) return;
  orbBoundsChain = orbBoundsChain
    .then(() => desktopInvoke('set_orb_bounds', { width: size.width, height: size.height, expanded, dpr: window.devicePixelRatio || 1 }))
    .catch((err) => console.warn('set_orb_bounds falhou:', err));
}

// Os controles são independentes da gravação. O anel continua reagindo
// à voz com a cápsula fechada, mesmo quando não chega um evento de saída.
const ORB_IDLE_MS = 1500;
const ORB_LEAVE_MS = 160;
let orbLastPointer = null;

function expandOrb() {
  if (!isOrbMode) return;
  clearTimeout(orbCollapseTimer);
  if (!isOrbExpanded) {
    isOrbExpanded = true;
    queueOrbBounds(ORB_EXPANDED, true);
    revealOrbControls();
  }
  collapseOrb(ORB_IDLE_MS);
}

function revealOrbControls() {
  // O compositor pode levar mais de um quadro para aumentar o viewport.
  if (isOrbMode && isOrbExpanded && window.innerWidth >= ORB_EXPANDED.width - 2) {
    orbEl?.classList.add('expanded');
  }
}

function collapseOrb(delay = 0) {
  if (!hasDesktop || !isOrbMode || !isOrbExpanded) return;
  clearTimeout(orbCollapseTimer);
  orbCollapseTimer = setTimeout(() => {
    isOrbExpanded = false;
    orbEl?.classList.remove('expanded');
    // Aguarda o recorte CSS de 150 ms antes de reduzir a janela nativa.
    orbCollapseTimer = setTimeout(() => {
      if (isOrbMode && !isOrbExpanded) queueOrbBounds(ORB_COLLAPSED, false);
    }, 160);
  }, delay);
}

function orbPointerMove(e) {
  if (!isOrbMode || orbDragMoved || e.buttons) return;
  // O GTK pode emitir enter/move na mesma posição ao mudar a geometria.
  // Esses eventos não devem reabrir o orbe sob o mouse parado.
  if (orbLastPointer && orbLastPointer.x === e.screenX && orbLastPointer.y === e.screenY) {
    if (isOrbExpanded && e.type === 'mouseenter') collapseOrb(ORB_IDLE_MS);
    return;
  }
  orbLastPointer = { x: e.screenX, y: e.screenY };
  // A margem transparente é só para a aura, não para acionar o hover.
  const center = ORB_SIDE / 2;
  if (!isOrbExpanded && Math.hypot(e.clientX - center, e.clientY - center) > ORB_SIZE / 2) return;
  expandOrb();
}

function orbPointerLeave() {
  // Pequena tolerância ao par leave/enter gerado pelo GTK na expansão.
  collapseOrb(ORB_LEAVE_MS);
}

function orbFocusLost() {
  collapseOrb();
}

function switchToOrbMode() {
  if (isTestingVu) stopVuTest();
  if (isCapturingShortcut) endShortcutCapture();
  if (captureFoot) captureFoot.hidden = true;
  orbLastPointer = null;
  isOrbMode = true;
  isOrbExpanded = false;
  clearTimeout(orbCollapseTimer);
  document.body.classList.add('orb-mode');
  if (orbEl) orbEl.classList.remove('expanded');
  queueOrbBounds(ORB_COLLAPSED, false);
  if (!hasDesktop) {
    orbView.classList.add('preview');
    isOrbExpanded = true;
    orbEl.classList.add('expanded');
  }
  updateOrbStatus();
  resizeCanvases();
  startOrbAura();
}

// Fechar ou minimizar o painel não deixa nada na tela. O atalho continua
// gravando, então o orbe volta para mostrar que o microfone está aberto.
async function showOrbIfHidden() {
  if (isOrbMode) return;
  const hidden = await desktopInvoke('is_window_hidden').catch(() => false);
  if (hidden && !isOrbMode) switchToOrbMode();
}

function switchToDashboardMode(targetTab = null) {
  if (isOrbMode && !listMicsOnRequest) loadAudioInputDevices(true);
  isOrbMode = false;
  orbLastPointer = null;
  isOrbExpanded = false;
  clearTimeout(orbCollapseTimer);
  document.body.classList.remove('orb-mode');
  if (targetTab) switchTab(targetTab);
  else if ($('tab-history')?.classList.contains('active')) renderHistoryList();
  else renderRecents();
  if (hasDesktop) {
    orbBoundsChain = orbBoundsChain
      .then(() => desktopInvoke('resize_window', { width: DASHBOARD.width, height: DASHBOARD.height, alwaysOnTop: false, dpr: window.devicePixelRatio || 1 }))
      .catch((err) => console.warn('resize_window falhou:', err));
  }
  resizeCanvases();
  stopOrbAura();
}

// O orbe recolhido tem 48px e o botão do microfone ocupa quase tudo, então não
// sobra borda para um `data-tauri-drag-region`. Em vez disso, qualquer ponto do
// orbe arrasta a janela — mas só depois que o ponteiro andar além do limiar.
// Abaixo dele o gesto continua sendo um clique comum.
const DRAG_THRESHOLD_PX = 4;
let orbDragArmed = false;
let orbDragMoved = false;
let orbDragOrigin = { x: 0, y: 0 };
// Um arrasto de verdade começou e a posição final ainda não foi gravada. No
// Windows o startDragging só resolve ao soltar; no Linux ele volta na hora e
// quem marca o fim é o mouseup/blur. Sem esta marca, qualquer clique (até no
// painel grande) gravava a posição da janela como âncora do orbe.
let orbDragPendingSave = false;
// Só no Windows o startDragging espera o usuário soltar (laço modal do DWM).
const DRAG_RESOLVES_ON_DROP = /Windows/i.test(navigator.userAgent);

async function startWindowDrag() {
  try {
    const api = window.__TAURI__ && window.__TAURI__.window;
    if (api && typeof api.getCurrentWindow === 'function') {
      await api.getCurrentWindow().startDragging();
      return;
    }
    await desktopInvoke('plugin:window|start_dragging', { label: 'main' });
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
  if (IS_TAURI_ENV && DRAG_RESOLVES_ON_DROP && orbDragMoved) return;
  finishOrbDrag();
  if (!orbDragPendingSave) return;
  orbDragPendingSave = false;
  if (IS_TAURI_ENV && isOrbMode) {
    try {
      rememberOrbPosition(await desktopInvoke('save_orb_position'));
    } catch (err) {
      console.warn('save_orb_position falhou:', err);
    }
  }
}

function setupOrbDragging() {
  if (!orbEl) return;

  orbEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !isOrbMode || (DRAG_RESOLVES_ON_DROP && orbDragMoved)) return;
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
    if (electron && orbDragMoved && e.buttons === 1) {
      electron.moveOrb(e.screenX - orbDragOrigin.x, e.screenY - orbDragOrigin.y);
      orbDragOrigin = { x: e.screenX, y: e.screenY };
      return;
    }
    if (!orbDragArmed || orbDragMoved) return;
    const dist = Math.hypot(e.screenX - orbDragOrigin.x, e.screenY - orbDragOrigin.y);
    if (dist < DRAG_THRESHOLD_PX) return;
    orbDragMoved = true;
    orbDragArmed = false;
    orbEl.classList.add('dragging');
    if (electron) {
      orbDragOrigin = { x: e.screenX, y: e.screenY };
      return;
    }
    if (DRAG_RESOLVES_ON_DROP && IS_TAURI_ENV) {
      // Expansão e recolhimento usam a mesma fila e esperam pela nova âncora.
      orbBoundsChain = orbBoundsChain
        .then(() => desktopInvoke('drag_orb_windows'))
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

function updateOrbStatus(customText = null) {
  if (!pillStatusLabel) return;
  if (customText) {
    pillStatusLabel.textContent = customText;
    pillStatusLabel.dataset.status = 'info';
    return;
  }
  if (!canDictate()) {
    pillStatusLabel.textContent = provider === 'local' ? t('install') : t('setup');
    pillStatusLabel.dataset.status = 'warn';
    return;
  }
  if (isRecording) {
    pillStatusLabel.textContent = t('recording');
    pillStatusLabel.dataset.status = 'rec';
    return;
  }
  pillStatusLabel.textContent = pendingJobs ? t('transcribing') : hotkey;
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
  voiceButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.voice === currentMode)));
  if ($('mode-description')) {
    $('mode-description').textContent = isCode
      ? provider === 'local' ? t('localCode')
        : t('codeHint')
      : t('chatHint');
  }
  if (pillBtnCode) pillBtnCode.classList.toggle('active', isCode);
  if (pillBtnChat) pillBtnChat.classList.toggle('active', !isCode);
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
    if (!canDictate() && !isRecording) {
      focusSetup();
    } else if (hotkeyMode === HOTKEY_MODES.TOGGLE) toggleRecording();
  });
  btn.addEventListener('mousedown', () => {
    if (!canDictate()) return;
    if (hotkeyMode !== HOTKEY_MODES.PTT || isRecording || recordingStarting) return;
    held = true;
    startRecording();
  });
  const stopPtt = () => {
    if (!held) return;
    held = false;
    if (hotkeyMode === HOTKEY_MODES.PTT) requestStop();
  };
  btn.addEventListener('keydown', (e) => {
    if (!canDictate()) return;
    if (hotkeyMode !== HOTKEY_MODES.PTT || ![' ', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    if (e.repeat || isRecording || recordingStarting) return;
    held = true;
    startRecording();
  });
  btn.addEventListener('keyup', (e) => {
    if ([' ', 'Enter'].includes(e.key)) stopPtt();
  });
  btn.addEventListener('blur', stopPtt);
  btn.addEventListener('mouseup', stopPtt);
  btn.addEventListener('mouseleave', stopPtt);
}

async function toggleRecording() {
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
function teardownAudio() {
  try {
    if (scriptProcessor) {
      scriptProcessor.onaudioprocess = null;
      scriptProcessor.disconnect();
    }
    if (sourceNode) sourceNode.disconnect();
    if (audioStream) audioStream.getTracks().forEach((t) => t.stop());
    if (audioContext && audioContext.state !== 'closed') audioContext.close().catch(console.warn);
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
  if (!canDictate()) {
    focusSetup();
    setFeedback(provider === 'local' ? t('install') : t('chooseProvider'), 'warn');
    return;
  }
  if (isTestingVu) stopVuTest();
  if (captureFoot) captureFoot.hidden = true;
  recordingStarting = true;
  updateProviderControls();
  stopAfterStart = false;
  let cancelHotkeyOn = false;
  try {
    isCancelled = false;
    pcmDataChunks = [];
    clearTimeout(statusTimer);
    recordingTarget = null;

    if (IS_TAURI_ENV) {
      // Guarda a janela alvo antes de qualquer coisa mudar o foco do Windows,
      // para que o texto volte a ser colado nela ao final da gravação.
      recordingTarget = await desktopInvoke('capture_target_window');
      // Sem await: a janela não pode atrasar a abertura do microfone.
      showOrbIfHidden();
      desktopInvoke('set_recording_cancel_hotkey', { active: true }).catch(() => {});
      cancelHotkeyOn = true;
    }

    audioStream = await openMicrophone();

    audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    if (audioContext.state !== 'running') audioContext.resume().catch(console.warn);
    sourceNode = audioContext.createMediaStreamSource(audioStream);

    analyser = audioContext.createAnalyser();
    // 32 ms em 16 kHz. O RMS controla o raio e a FFT separa as barras da voz.
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.35;
    analyser.minDecibels = -85;
    analyser.maxDecibels = -18;
    sourceNode.connect(analyser);

    scriptProcessor = audioContext.createScriptProcessor(1024, 1, 1);
    scriptProcessor.onaudioprocess = (e) => {
      if (!isRecording) return;
      pcmDataChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    };
    // Mantém o analisador no caminho ativo do áudio também no WebKit.
    analyser.connect(scriptProcessor);
    // Mute gain node para evitar feedback acústico com as caixas de som
    const muteNode = audioContext.createGain();
    muteNode.gain.value = 0;
    scriptProcessor.connect(muteNode);
    muteNode.connect(audioContext.destination);

    isRecording = true;
    updateRecordingUI(true);
    startVisualizers();
    if (!listMicsOnRequest) loadAudioInputDevices();
  } catch (err) {
    console.error('Erro ao acessar o microfone:', err);
    setFeedback(t('micAccessError'), 'error');
    if (badgeDiagMic) {
      badgeDiagMic.textContent = t('micBlocked');
      badgeDiagMic.className = 'badge badge-warning';
    }
    isRecording = false;
    updateRecordingUI(false);
    // Sem isto o Esc ficava preso como atalho global (engolido em todos os
    // outros apps) e um microfone já aberto continuava com o indicador aceso.
    teardownAudio();
    if (cancelHotkeyOn) {
      desktopInvoke('set_recording_cancel_hotkey', { active: false }).catch(() => {});
    }
  } finally {
    recordingStarting = false;
    updateProviderControls();
  }

  if (isRecording && stopAfterStart) {
    stopAfterStart = false;
    return stopRecording();
  }
  stopAfterStart = false;
}

async function stopRecording() {
  if (!isRecording || recordingStopping) return;
  const stoppedAt = performance.now();
  recordingStopping = true;
  // O WebKit ainda pode entregar o último bloco do microfone após o clique.
  if (!isCancelled) await new Promise(resolve => setTimeout(resolve, 180));
  recordingStopping = false;
  const sampleRate = audioContext.sampleRate;
  isRecording = false;
  updateRecordingUI(false);
  stopVisualizers();

  teardownAudio();

  if (IS_TAURI_ENV) {
    desktopInvoke('set_recording_cancel_hotkey', { active: false }).catch(() => {});
  }

  if (isOrbMode) collapseOrb(300);
  const chunks = pcmDataChunks;
  pcmDataChunks = [];

  if (isCancelled) {
    setFeedback(t('recordingCanceled'), 'info');
    updateOrbStatus();
    return;
  }
  if (chunks.length === 0) {
    setFeedback(t('noAudio'), 'warn');
    updateOrbStatus();
    return;
  }

  // Sem fala real (silêncio/ruído), o Whisper aluciona texto em vez de
  // admitir que não ouviu nada — inclusive repetindo termos do prompt de
  // vocabulário. Descartar aqui evita mandar esse áudio pra API.
  const sampleCount = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const durationSec = sampleCount / sampleRate;
  if (durationSec < MIN_RECORDING_SEC || computeRms(chunks) < MIN_RMS_THRESHOLD) {
    setFeedback(t('shortAudio'), 'warn');
    updateOrbStatus();
    return;
  }

  const wav = encodePcmToWav(chunks, sampleRate);
  await processAudio(wav, durationSec, stoppedAt);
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

let recordingStartedAt = 0;
function updateMonitor() {
  if (!$('recording-status')) return;
  $('recording-status').textContent = isRecording ? t('recording') : pendingJobs ? t('transcribing') : t('idle');
}

function updateRecordButton() {
  if (!mainMicBtn) return;
  const hold = hotkeyMode === HOTKEY_MODES.PTT;
  const setup = !canDictate() && !isRecording;
  const action = setup ? (provider === 'local' ? t('install') : t('setup')) : isRecording ? t('stopRecording') : t('startRecording');
  mainMicBtn.classList.toggle('recording', isRecording);
  mainMicBtn.querySelector('use').setAttribute('href', setup ? '#i-key' : isRecording ? '#i-stop' : '#i-mic');
  mainMicBtn.setAttribute('aria-label', action);
  mainMicBtn.title = setup ? t('chooseEngine') : `${action} · ${hotkey} · Esc`;
  hotkeyInline.hidden = setup;
  if (setup) $('record-label').textContent = action;
  else if (isRecording) $('record-label').textContent = hold ? t('release') : t('stop');
  else $('record-label').textContent = hold ? t('hold') : t('record');
}

function updateRecordingUI(recording) {
  updateProviderControls();
  updateMonitor();
  if ($('stop-from-titlebar')) $('stop-from-titlebar').hidden = !recording;
  if (recording) recordingStartedAt = performance.now();
  if (selectHotkeyMode) selectHotkeyMode.disabled = recording;
  if (btnReloadMics) btnReloadMics.disabled = recording;
  if (selectMicDevice) selectMicDevice.disabled = recording;
  if (btnVuTest) btnVuTest.disabled = recording;
  updateRecordButton();
  if (!recording && recordingTime) recordingTime.textContent = '00:00';
  if (pillMicBtn) {
    pillMicBtn.classList.toggle('recording', recording);
    pillMicBtn.setAttribute('aria-label', recording ? t('stopRecording') : t('record'));
  }
  setOrbAuraState(recording ? 'speaking' : pendingJobs ? 'thinking' : 'idle');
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

// As chamadas de rede podem se sobrepor. Só histórico, colagem e retorno
// visual precisam aguardar a entrega anterior, inclusive quando ela falha.
function groqErrorMessage(error) {
  if (!error?.key || !Object.hasOwn(UI_MESSAGES['pt-BR'], error.key)) {
    console.warn('Falha inesperada ao usar a Groq:', error);
    return I18n.message('groqUnexpected');
  }
  const reason = I18n.message(error.key, { seconds: error.seconds });
  return error.status ? I18n.message('httpError', { reason, status: error.status }) : reason;
}

function processAudio(audioWavBlob, durationSec = 0, stoppedAt = performance.now()) {
  if (!hasDesktop) {
    setFeedback(t('transcriptionInApp'), 'error');
    return;
  }
  clearTimeout(statusTimer);
  pendingJobs++;
  updateMonitor();
  updateOrbStatus(t('transcribing'));
  setOrbAuraState('thinking');
  const targetWindow = recordingTarget;
  const request = {
    dictation_language: selectDictationLanguage.value,
    ...(provider === 'local' ? { action: 'transcribe', model: localModel } : {
      api_key: groqApiKey, transcription_model: transcriptionModelForMode(currentMode), code_model: selectCodeModel.value,
    }),
    mode: currentMode, dictionary: [...customDictionary],
    dictionary_examples: Object.fromEntries(dictionaryExamples),
  };
  const response = blobToBase64(audioWavBlob)
    .then(audio_base64 => request.action === 'transcribe'
      ? invokeLocal({ ...request, audio_base64 })
      : desktopInvoke('process_audio_groq', { request: { ...request, audio_base64 } }))
    .then(result => ({ result, readyAt: performance.now() }), error => ({ error }));

  deliveryQueue = deliveryQueue.then(async () => {
    const reply = await response;
    if ('error' in reply) throw reply.error;
    const { result, readyAt } = reply;
    if (!result?.final_output) {
      return [t('noSpeech'), 'warn', t('noSpeech')];
    }
    const dequeuedAt = performance.now();
    const text = result.final_output;
    lastTranscribedText = text;
    try {
      const mode = result.mode || request.mode;
      addHistoryItem(result.raw, text, mode);
      const spokenText = result.raw ?? (mode === VOICE_MODES.CHAT ? text : '');
      updateWordMetrics(text, durationSec, spokenText);
    } catch (err) {
      console.warn('Falha ao salvar histórico ou métricas', err);
    }
    const start = performance.now();
    try {
      const outcome = await desktopInvoke('insert_text_flow', { text, targetWindow });
      if (outcome === 'copied') return [t('copied'), 'info', t('copiedShort')];
      if (result.refinement_error || result.refine_failed) {
        const reason = groqErrorMessage(result.refinement_error);
        return [t('originalInserted', { reason }), 'warn', t('noTranslation')];
      }
      return [t('inserted'), 'ok', t('inserted')];
    } catch (err) {
      return [t('pasteFailed'), 'warn', t('pasteFailedShort')];
    } finally {
      const end = performance.now();
      const diag = $('dictation-times');
      if (diag) {
        I18n.text($('dictation-times'), 'timing', {
          whisper: result.whisper_ms, refine: result.refine_ms ?? 0,
          queue: Math.round(dequeuedAt - readyAt), paste: Math.round(end - start), total: Math.round(end - stoppedAt),
        });
      }
    }
  }).catch(err => {
    const reason = request.action === 'transcribe' ? t('modelError') : groqErrorMessage(err);
    return [t('transcriptionFailed', { reason }), 'error', t('failed')];
  })
    .then(([message, status, label]) => {
      pendingJobs--;
      updateMonitor();
      if (pendingJobs || isRecording || recordingStarting) return;
      setOrbAuraState('idle');
      setFeedback(message, status);
      updateOrbStatus(label);
      statusTimer = setTimeout(() => {
        updateOrbStatus();
        if (isOrbMode) collapseOrb(100);
      }, status === 'ok' ? 1500 : 2000);
    });
  return deliveryQueue;
}

function encodePcmToWav(chunks, sampleRate) {
  let length = 0;
  for (const c of chunks) length += c.length;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const writeString = (pos, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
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
  view.setUint32(40, length * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++, offset += 2) {
      const sample = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    }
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

// A onda conserva as últimas amostras da gravação. Em repouso o canvas fica vazio.
function appendWaveSample(level) {
  if (!liveWave) return;
  const { canvas } = liveWave;
  const step = 7;
  liveWave.globalCompositeOperation = 'copy';
  liveWave.drawImage(canvas, -step, 0);
  liveWave.globalCompositeOperation = 'source-over';
  liveWave.clearRect(canvas.width - step, 0, step, canvas.height);
  const height = Math.round(level * canvas.height);
  liveWave.fillStyle = '#ff958f';
  liveWave.fillRect(canvas.width - step, (canvas.height - height) / 2, 4, height);
}

// Escala digital de −60 a 0 dBFS. Sem captura, nenhum segmento acende.
function drawMonitor(rms = null) {
  const ctx = mainVisualizerCtx;
  if (!ctx || !mainVisualizer.width) return;
  const db = rms > 0 ? 20 * Math.log10(rms) : -Infinity;
  const label = rms === null ? '— dBFS' : db < -60 ? '< −60 dBFS' : Math.round(db) + ' dBFS';
  if (inputLevel.textContent !== label) inputLevel.textContent = label;
  const { width, height } = mainVisualizer;
  const lit = Math.max(0, Math.min(60, Math.round(60 + db)));
  const gap = Math.ceil(2 * (window.devicePixelRatio || 1));
  ctx.clearRect(0, 0, width, height);
  for (let i = 0; i < 60; i++) {
    const x = Math.round(i * (width + gap) / 60);
    const next = Math.round((i + 1) * (width + gap) / 60);
    ctx.fillStyle = i >= lit ? '#393e42' : i >= 57 ? '#ff958f' : i >= 48 ? '#eac18b' : '#a2e6cb';
    ctx.fillRect(x, 0, Math.max(1, next - x - gap), height);
  }
}

function drawRestingWave() {
  if (liveWave) liveWave.clearRect(0, 0, liveWave.canvas.width, liveWave.canvas.height);
  drawMonitor();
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
  paint(pillVisualizer, pillVisualizerCtx, 9);
}

// Resposta rápida às sílabas e retorno gradual nas pausas, independente
// da frequência de atualização da tela. Não muda o ganho da gravação.
function voiceLevel(rms, previous, dtMs) {
  const signal = Math.max(0, rms - 0.004);
  const target = Math.min(1, 1.2 * signal / (signal + 0.016));
  const tau = target > previous ? 28 : 110;
  return previous + (target - previous) * (1 - Math.exp(-dtMs / tau));
}

function startVisualizers() {
  if (!analyser) return;
  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLength);

  const samples = new Float32Array(analyser.fftSize);
  let lastSampleAt = 0;
  let lastFrame = performance.now();
  let level = 0;
  const draw = (now) => {
    if (!isRecording) return;
    animationId = requestAnimationFrame(draw);
    if (isOrbMode && isOrbExpanded) analyser.getByteFrequencyData(dataArray);
    analyser.getFloatTimeDomainData(samples);
    let sumSquares = 0;
    for (let i = 0; i < samples.length; i++) sumSquares += samples[i] * samples[i];
    const rms = Math.sqrt(sumSquares / samples.length);
    if (barVuMeter && !isTestingVu && !isOrbMode) {
      barVuMeter.style.transform = `scaleX(${Math.min(1, rms * 10)})`;
    }
    level = voiceLevel(rms, level, Math.max(0, now - lastFrame));
    lastFrame = now;
    if (isOrbMode && orbAura) orbAura.setVolume(level);

    if (isOrbMode && isOrbExpanded) renderWave(pillVisualizer, pillVisualizerCtx, dataArray, bufferLength, 9);
    if (!isOrbMode && $('tab-dictation')?.classList.contains('active')) {
      if (now - lastSampleAt < 32) return;
      lastSampleAt = now;
      drawMonitor(rms);
      appendWaveSample(level);
      const seconds = Math.floor((now - recordingStartedAt) / 1000);
      const display = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
      if (recordingTime.textContent !== display) recordingTime.textContent = display;
    }
  };
  draw(performance.now());
}

function stopVisualizers() {
  if (animationId) cancelAnimationFrame(animationId);
  animationId = null;
  if (barVuMeter && !isTestingVu) barVuMeter.style.transform = 'scaleX(0)';
  drawRestingWave();
}

// ---------------------------------------------------------------------------
// Aura original do LiveKit com escala, brilho e ondulação guiados pela voz.
// ---------------------------------------------------------------------------
let orbAura = null;

function ensureOrbAura() {
  if (orbAura || !orbAuraCanvas || typeof window.createOrbAura !== 'function') return orbAura;
  orbAura = window.createOrbAura(orbAuraCanvas, {
    color: '#00ff55',
    colorShift: 2,
    themeMode: 'dark',
    scaleMul: 0.8,
  });
  if (orbAura) orbAura.setState('idle');
  return orbAura;
}

// 'idle' | 'thinking' | 'speaking'
function setOrbAuraState(state) {
  const aura = ensureOrbAura();
  if (aura && aura.state !== state) aura.setState(state);
}

function startOrbAura() {
  const aura = ensureOrbAura();
  if (aura) aura.start();
}

function stopOrbAura() {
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
    const start = Math.floor(i * bufferLength / (2 * barCount));
    const end = Math.floor((i + 1) * bufferLength / (2 * barCount));
    let value = 0;
    for (let j = start; j < end; j++) value = Math.max(value, dataArray[j]);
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
  historyLog.unshift({
    id: Date.now(),
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    rawText,
    finalOutput,
    mode,
  });
  if (historyLog.length > 50) historyLog.pop();
  localStorage.setItem('voice_history', JSON.stringify(historyLog));
  if (!isOrbMode && $('tab-history')?.classList.contains('active')) renderHistoryList();
  if (!isOrbMode && $('tab-dictation')?.classList.contains('active')) renderRecents();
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

function renderNotice(container, message, action, onClick) {
  const row = document.createElement(container.tagName === 'UL' ? 'li' : 'div');
  row.className = 'notice';
  const label = document.createElement('span');
  label.textContent = message;
  const button = document.createElement('button');
  button.className = 'link';
  button.textContent = action;
  button.addEventListener('click', onClick);
  row.append(label, button);
  container.replaceChildren(row);
}

function renderRecents() {
  if (!recentList) return;
  $('shortcut-guide').hidden = historyLog.length > 0;
  $('recent-dictations').hidden = !historyLog.length;
  recentList.replaceChildren(...historyLog.slice(0, 3).map((item) => historyRow(item, true)));
}

function resetHistoryFilters() {
  historySearchQuery = '';
  inputHistorySearch.value = '';
  historyFilterMode = 'all';
  for (const button of [btnFilterAll, btnFilterCode, btnFilterChat]) {
    button.setAttribute('aria-pressed', String(button === btnFilterAll));
  }
}

function renderHistoryList() {
  if (!listHistoryCards) return;
  btnWipeHistory.hidden = !historyLog.length;
  $('history-toolbar').hidden = !historyLog.length;
  if (!historyLog.length) {
    renderNotice(listHistoryCards, stats.sessions ? t('historyCleared') : t('noHistory'),
      t('goDictate'), () => switchTab('dictation'));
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
    renderNotice(listHistoryCards, t('noResults'), t('resetFilter'), () => {
      resetHistoryFilters();
      renderHistoryList();
      inputHistorySearch.focus();
    });
    return;
  }

  listHistoryCards.replaceChildren(...filtered.map((item) => historyRow(item)));
}

function historyRow(item, compact = false) {
  const row = document.createElement('article');
  row.className = 'history-item';
  const meta = document.createElement('div');
  meta.className = 'history-meta';
  const time = document.createElement('time');
  const date = new Date(item.id);
  const validDate = Number.isFinite(date.getTime());
  const today = validDate && date.toDateString() === new Date().toDateString();
  const shortDate = validDate && date.toLocaleDateString(uiLanguage, { day: '2-digit', month: '2-digit' });
  time.textContent = today || !validDate ? item.time : compact ? shortDate : `${shortDate} · ${item.time}`;
  if (validDate) time.title = date.toLocaleString(uiLanguage);
  const badge = document.createElement('span');
  const mode = item.mode === 'code' ? 'code' : 'chat';
  badge.className = `badge badge-${mode}`;
  badge.title = mode === 'code' ? 'Code' : 'Chat';
  badge.append(makeIcon(`i-${mode}`), badge.title);
  meta.append(badge, time);
  const body = document.createElement('div');
  body.className = 'history-body';
  body.textContent = item.finalOutput;
  const actions = document.createElement('div');
  actions.className = 'history-actions';
  function addAction(label, icon, action) {
    const button = document.createElement('button');
    button.className = 'btn';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.append(makeIcon(icon));
    button.addEventListener('click', () => action(button));
    actions.append(button);
  }
  if (!compact) addAction(t('reinsert'), 'i-clipboard', () => reinsertText(item.finalOutput));
  addAction(t('copy'), 'i-copy', (button) => copyToClipboard(item.finalOutput, t('copiedHistory'), button));
  row.append(meta, body, actions);
  return row;
}

async function reinsertText(text) {
  try {
    const outcome = hasDesktop ? await desktopInvoke('insert_text_flow', { text }) : 'copied';
    if (!hasDesktop) await navigator.clipboard.writeText(text);
    setFeedback(outcome === 'copied' ? t('copied') : t('reinserted'), 'ok');
  } catch (err) {
    setFeedback(t('reinsertError'), 'error');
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
    // Só um texto visível conta como rótulo: o espaço em branco do HTML antes
    // do <svg> não é rótulo, e escrever "Copiado" nele estourava o botão
    // redondo do orbe.
    const label = [...btn.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    st = {
      use,
      href: use ? use.getAttribute('href') : null,
      label: label || null,
      text: label ? label.textContent : null,
    };
    copiedFlashState.set(btn, st);
  }

  if (st.use) st.use.setAttribute('href', '#i-check');
  if (st.label) st.label.textContent = st.text.replace(st.text.trim(), t('copiedShort'));
  btn.classList.add('copied-flash');

  st.timer = setTimeout(() => {
    if (st.use && st.href) st.use.setAttribute('href', st.href);
    if (st.label) st.label.textContent = st.text;
    btn.classList.remove('copied-flash');
    copiedFlashState.delete(btn);
  }, 1400);
}

/// Copia texto só para a área de transferência, sem tentar colar sozinho —
/// funciona mesmo quando o auto-colar falhou por a janela errada estar em foco.
async function copyToClipboard(text, okMessage = t('copied'), btn = null) {
  if (!text) {
    setFeedback(t('nothingToCopy'), 'warn');
    return;
  }
  try {
    if (hasDesktop) await desktopInvoke('copy_text', { text });
    else await navigator.clipboard.writeText(text);
    setFeedback(okMessage, 'ok');
    flashCopied(btn);
  } catch (err) {
    setFeedback(t('copyFailed'), 'error');
  }
}

function wordCount(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

function updateWordMetrics(output, durationSec, spokenText = output) {
  const spokenWords = wordCount(spokenText);
  stats.words += wordCount(output);
  stats.sessions++;
  stats.lastWpm = spokenWords && Number.isFinite(durationSec) && durationSec > 0
    ? Math.round(spokenWords * 60 / durationSec)
    : null;
  localStorage.setItem('voice_stats', JSON.stringify({ version: 2, ...stats }));
  updateStatsDisplay();
}

function updateStatsDisplay() {
  const set = (el, v) => { if (el) el.textContent = v; };
  set($('cnt-words'), stats.words || 0);
  set($('cnt-sessions'), stats.sessions || 0);
  set($('cnt-wpm'), stats.lastWpm ?? '—');
  if ($('history-metrics')) $('history-metrics').hidden = !stats.sessions;
}

// ---------------------------------------------------------------------------
// Dicionário
// ---------------------------------------------------------------------------
function renderDictionaryTags() {
  if (!listDictionaryTags) return;

  const query = termSearch.value.trim().toLowerCase();
  // A prioridade para a Groq segue a ordem de cadastro. Só a visualização é alfabética.
  const words = customDictionary.filter(word => word.toLowerCase().includes(query)
    || dictionaryExamples.get(word)?.toLowerCase().includes(query));
  words.sort(new Intl.Collator(uiLanguage, { sensitivity: 'base', numeric: true }).compare);
  const total = customDictionary.length;
  $('dictionary-tools').hidden = !total;
  const count = total === 1 ? '1 termo' : `${total} termos`;
  badgeDictCount.textContent = query ? `${words.length} / ${count}` : count;

  if (!total) {
    termSearch.value = '';
    listDictionaryTags.replaceChildren();
    return;
  }
  if (!words.length) {
    renderNotice(listDictionaryTags, t('noResults'), t('resetFilter'), () => {
      termSearch.value = '';
      renderDictionaryTags();
      termSearch.focus();
    });
    return;
  }

  const rows = words.map(word => {
    const row = document.createElement('li');
    row.className = 'term';
    const label = document.createElement('button');
    label.className = 'tag-edit';
    label.textContent = word;
    label.title = dictionaryExamples.get(word) || t('edit');
    label.setAttribute('aria-label', t('editTerm', { word }));
    if (dictionaryExamples.has(word)) {
      const example = document.createElement('span');
      example.textContent = dictionaryExamples.get(word);
      label.append(example);
    }
    label.addEventListener('click', () => {
      resetDictionaryForm();
      editingTerm = word;
      inputNewTag.value = word;
      inputTagExample.value = dictionaryExamples.get(word) || '';
      tagAction.textContent = t('save');
      btnCancelTag.hidden = false;
      inputTagExample.focus();
    });

    const remove = document.createElement('button');
    remove.className = 'tag-remove';
    remove.title = t('removeTerm', { word });
    remove.setAttribute('aria-label', remove.title);
    remove.append(makeIcon('i-x', 'icon'));
    remove.addEventListener('click', () => {
      customDictionary.splice(customDictionary.indexOf(word), 1);
      dictionaryExamples.delete(word);
      if (editingTerm === word) resetDictionaryForm();
      persistSettings();
      renderDictionaryTags();
      if (!customDictionary.length) inputNewTag.focus();
    });

    row.append(label, remove);
    return row;
  });
  listDictionaryTags.replaceChildren(...rows);
}

function resetDictionaryForm() {
  dictionaryForm.reset();
  editingTerm = null;
  tagAction.textContent = t('add');
  btnCancelTag.hidden = true;
  inputNewTag.setCustomValidity('');
  inputTagExample.setCustomValidity('');
}

function saveDictionaryTerm(event) {
  event.preventDefault();
  const val = inputNewTag.value.trim();
  const example = inputTagExample.value.trim();
  if (!val) inputNewTag.setCustomValidity(t('newTerm'));
  if (customDictionary.some(w => w !== editingTerm && w.toLowerCase() === val.toLowerCase())) {
    inputNewTag.setCustomValidity(t('existingTerm', { word: val }));
  }
  if (example && !example.includes(val)) {
    inputTagExample.setCustomValidity(t('includeTerm', { word: val }));
  }
  if (!dictionaryForm.reportValidity()) return;
  if (editingTerm !== null) {
    customDictionary = customDictionary.filter(word => word !== editingTerm);
    dictionaryExamples.delete(editingTerm);
  }
  termSearch.value = '';
  customDictionary.push(val);
  if (example) dictionaryExamples.set(val, example);
  persistSettings();
  renderDictionaryTags();
  resetDictionaryForm();
  inputNewTag.focus();
}

// ---------------------------------------------------------------------------
// Microfones
// ---------------------------------------------------------------------------
async function openMicrophone() {
  const id = selectMicDevice.value;
  if (id === 'default') return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id } }, video: false });
  } catch (error) {
    if (!['NotFoundError', 'OverconstrainedError'].includes(error.name)) throw error;
    selectMicDevice.value = 'default';
    rememberMicrophone();
    setFeedback(t('defaultMic'), 'warn');
    return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  }
}

function rememberMicrophone() {
  const label = selectMicDevice.selectedOptions[0].textContent;
  $('selected-mic').textContent = label;
  localStorage.setItem('mic_device', selectMicDevice.value);
  localStorage.setItem('mic_label', label);
}

function initMicrophones() {
  const saved = localStorage.getItem('mic_device');
  if (listMicsOnRequest) {
    if (saved && saved !== 'default') {
      const label = localStorage.getItem('mic_label') || t('micDevice');
      selectMicDevice.add(new Option(label, saved, true, true));
      $('selected-mic').textContent = label;
    }
    const list = new Option('', 'refresh');
    I18n.text(list, 'listMics');
    selectMicDevice.add(list);
    badgeDiagMic.textContent = $('selected-mic').textContent;
  } else if (!isOrbMode || saved) {
    loadAudioInputDevices(true);
  }
  selectMicDevice.addEventListener('change', async () => {
    if (selectMicDevice.value !== 'refresh') {
      rememberMicrophone();
      if (listMicsOnRequest) badgeDiagMic.textContent = $('selected-mic').textContent;
      return;
    }
    selectMicDevice.value = localStorage.getItem('mic_device') || 'default';
    if (await loadAudioInputDevices()) setFeedback(t('micListRefreshed'), 'ok');
  });
  btnVuTest.addEventListener('click', toggleVuTest);
  btnReloadMics.addEventListener('click', async () => {
    if (isTestingVu) stopVuTest();
    if (await loadAudioInputDevices()) setFeedback(t('micListRefreshed'), 'ok');
  });
}

async function loadAudioInputDevices(initial = false) {
  if (!selectMicDevice) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    const previous = (initial && localStorage.getItem('mic_device')) || selectMicDevice.value || 'default';

    const options = [];
    const def = document.createElement('option');
    def.value = 'default';
    I18n.text(def, 'defaultMic');
    options.push(def);

    inputs.forEach((dev, idx) => {
      if (!dev.deviceId || dev.deviceId === 'default') return;
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      opt.textContent = dev.label || t('numberedMic', { number: idx + 1 });
      options.push(opt);
    });

    if (listMicsOnRequest) options.push(new Option('Atualizar microfones…', 'refresh'));
    selectMicDevice.replaceChildren(...options);
    if (options.some((o) => o.value === previous)) selectMicDevice.value = previous;
    rememberMicrophone();

    if (badgeDiagMic) {
      const named = inputs.some((d) => d.label);
      badgeDiagMic.textContent = inputs.length === 0 ? t('noMics') : named ? t(inputs.length === 1 ? 'micsAvailableOne' : 'micsAvailable', { count: inputs.length }) : t('micPermissionPending');
      badgeDiagMic.className = `badge ${inputs.length && named ? 'badge-success' : 'badge-warning'}`;
    }
    return true;
  } catch (err) {
    if (badgeDiagMic) badgeDiagMic.textContent = t('connectionError');
    setFeedback(t('micAccessError'), 'error');
    console.warn('Erro ao listar microfones:', err);
  }
}

let vuSession = 0;
function stopVuTest() {
  vuSession++;
  isTestingVu = false;
  btnVuTest.textContent = t('test');
  barVuMeter.style.transform = 'scaleX(0)';
  vuStream?.getTracks().forEach((track) => track.stop());
  if (vuAudioCtx && vuAudioCtx.state !== 'closed') vuAudioCtx.close().catch(console.warn);
  vuStream = null;
  vuAudioCtx = null;
}

async function toggleVuTest() {
  if (isTestingVu) return stopVuTest();
  const session = ++vuSession;
  isTestingVu = true;
  btnVuTest.textContent = t('stop');
  try {
    const stream = await openMicrophone();
    if (session !== vuSession) return stream.getTracks().forEach(track => track.stop());
    vuStream = stream;
    vuAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = vuAudioCtx.createMediaStreamSource(vuStream);
    const node = vuAudioCtx.createAnalyser();
    node.fftSize = 32;
    src.connect(node);
    const data = new Uint8Array(node.frequencyBinCount);

    // Os rótulos dos dispositivos só ganham nome depois da permissão.
    if (!listMicsOnRequest) loadAudioInputDevices();

    const tick = () => {
      if (session !== vuSession) return;
      node.getByteFrequencyData(data);
      let sum = 0;
      for (const v of data) sum += v;
      if (barVuMeter) barVuMeter.style.transform = `scaleX(${Math.min(1, sum / data.length / 128)})`;
      requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    console.warn('Falha no teste de VU:', err);
    if (session !== vuSession) return;
    stopVuTest();
    setFeedback(t('micTestFailed'), 'error');
  }
}

// ---------------------------------------------------------------------------
// Atalhos
// ---------------------------------------------------------------------------
function startShortcutCapture() {
  if (!inputHotkey) return;
  isCapturingShortcut = true;
  inputHotkey.value = t('pressKeys');
  inputHotkey.classList.add('listening');
  if (hotkeyInstructionLbl) hotkeyInstructionLbl.textContent = t('listeningForShortcut');
}

function endShortcutCapture() {
  isCapturingShortcut = false;
  if (hotkeyInstructionLbl) hotkeyInstructionLbl.textContent = t('shortcutHint');
  if (!inputHotkey) return;
  inputHotkey.classList.remove('listening');
  inputHotkey.value = hotkey;
}

function handleGlobalKeyDown(e) {
  if (isCapturingShortcut) {
    e.preventDefault();
    if (e.key === 'Escape') {
      endShortcutCapture();
      if (hotkeyInstructionLbl) hotkeyInstructionLbl.textContent = t('shortcutCaptureCanceled');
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

  if (e.key === 'Escape' && !$('language-dialog')?.open && !$('wipe-dialog')?.open && !$('remove-model-dialog')?.open) {
    if (captureFoot) captureFoot.hidden = true;
    requestCancel();
  }
}

function applyNewHotkey(newKey) {
  hotkey = newKey;
  if (inputHotkey) inputHotkey.value = hotkey;
  if (badgeDiagHotkey) badgeDiagHotkey.textContent = hotkey;
  document.querySelectorAll('.btn-preset-hotkey').forEach((b) => b.classList.toggle('active', b.dataset.key === hotkey));
  persistSettings();

  if (hasDesktop) {
    desktopInvoke('register_global_hotkey', { hotkey: newKey, description: t('recordingShortcut') })
      .then((backend) => {
        if (newKey !== hotkey) return;
        gnomeToggle = backend === 'gnome-toggle';
        updateShortcutHint();
        const ok = backend && backend !== 'failed';
        if (!hotkeyInstructionLbl) return;
        hotkeyInstructionLbl.textContent = ok
          ? t('shortcutRegistered', { hotkey })
          : t('shortcutRegistrationFailed', { hotkey });
      })
      .catch(() => {});
  }

  updateShortcutHint();
  updateOrbStatus();
}

// ---------------------------------------------------------------------------
// Conexão e instalação dos modelos locais
// ---------------------------------------------------------------------------
function selectedModel() {
  return localModels.find(model => model.id === localModel);
}

function canDictate() {
  return provider === 'local' ? Boolean(selectedModel()?.installed) && !modelAction : Boolean(groqApiKey);
}

function focusSetup() {
  if (isOrbMode) switchToDashboardMode('system');
  else switchTab('system');
  (provider === 'local' ? localSelect : inputGroqKey)?.focus();
}

// Evita manter dois modelos simultaneamente na memória em ditados sucessivos.
let localQueue = Promise.resolve();
function invokeLocal(request) {
  const job = localQueue.then(() => desktopInvoke('local_whisper', { request }));
  localQueue = job.catch(() => {});
  return job;
}

function updateProviderControls() {
  const busy = isRecording || recordingStarting || Boolean(modelAction);
  providerButtons.forEach(button => { button.disabled = busy; });
  if (!localSelect) return;
  localSelect.disabled = busy || !localModels.length;
  for (const id of ['remove-model', 'import-model', 'download-model', 'use-model']) {
    $(id).disabled = localSelect.disabled;
  }
}

function renderProvider() {
  const local = provider === 'local';
  providerButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.provider === provider)));
  $('local-settings').hidden = !local;
  $('groq-settings').hidden = local;
  const model = selectedModel();
  const installed = Boolean(model?.installed);
  const names = { tiny: 'Tiny', base: 'Base', small: 'Small' };
  const hints = { tiny: t('lighter'), base: t('balanced'), small: t('precise') };
  localSelect.replaceChildren(...localModels.map(m => {
    const label = names[m.id] + ' · ' + Math.round(m.size / 1e6) + ' MB · ' + hints[m.id];
    return new Option(label + (m.installed ? ' ✓' : ''), m.id);
  }));
  localSelect.value = localModel;
  $('download-model').hidden = $('import-model').hidden = installed;
  $('remove-model').hidden = $('use-model').hidden = !installed;
  $('model-file').textContent = model ? (installed ? model.file : 'Hugging Face · ' + model.file) : '';
  $('local-badge').className = installed ? 'badge badge-success' : 'badge';
  $('local-badge').textContent = modelAction ? t('checking') : installed ? t('active') : t('notInstalled');
  $('diag-models').textContent = local
    ? installed ? 'Whisper ' + names[localModel] + ' · Local' : t('noModel')
    : 'Whisper · GPT-OSS';
  updateProviderControls();
  updateModeBadges();
  validateGroqConnection();
  updateOrbStatus();
}

function showModelStatus(text, status = 'info') {
  $('local-result').textContent = text;
  $('local-result').dataset.status = status;
}

function modelProgress(percent) {
  if (modelAction !== 'download' && modelAction !== 'import') return;
  $('model-progress').value = percent;
  showModelStatus((modelAction === 'import' ? t('import') : t('download')) + ' · ' + percent + '%');
}

async function manageModel(action) {
  if (modelAction || isRecording || recordingStarting) return;
  modelAction = action;
  const progress = $('model-progress');
  progress.hidden = !['download', 'import'].includes(action);
  progress.value = 0;
  showModelStatus({ list: t('checking'), download: t('download'),
    import: t('pickFile'), remove: t('removing') }[action]);
  renderProvider();
  try {
    if (!hasDesktop) throw new Error(t('transcriptionInApp'));
    const models = await invokeLocal({ action, model: localModel });
    if (models) {
      localModels = models;
      if (!selectedModel()) localModel = 'base';
    }
    if (!models || action === 'list') showModelStatus('');
    else if (action === 'remove') showModelStatus(t('removed'));
    else showModelStatus(t('modelReady'), 'ok');
  } catch (err) {
    if (action === 'list') localModels = [];
    const message = uiLanguage === 'pt-BR' ? String(err) : t(action === 'download' ? 'downloadError' : 'modelError');
    showModelStatus(message, 'error');
  } finally {
    modelAction = '';
    progress.hidden = true;
    renderProvider();
  }
}

function initProvider() {
  electron?.onModelProgress(modelProgress);
  window.__TAURI__?.event?.listen('model-progress', event => modelProgress(event.payload));
  providerButtons.forEach(button => button.addEventListener('click', () => {
    provider = button.dataset.provider;
    persistSettings();
    if (provider === 'local') manageModel('list');
    else renderProvider();
  }));
  localSelect.addEventListener('change', () => {
    localModel = localSelect.value;
    persistSettings();
    showModelStatus('');
    renderProvider();
  });
  $('download-model').addEventListener('click', () => manageModel('download'));
  $('use-model').addEventListener('click', () => switchTab('dictation'));
  $('import-model').addEventListener('click', () => manageModel('import'));
  const confirm = $('remove-model-dialog');
  $('remove-model').addEventListener('click', () => {
    confirm.returnValue = '';
    confirm.showModal();
  });
  confirm.addEventListener('close', () => {
    if (confirm.returnValue === 'remove') manageModel('remove');
  });
  if (provider === 'local') manageModel('list');
  else renderProvider();
}

// ---------------------------------------------------------------------------
// Diagnóstico
// ---------------------------------------------------------------------------
function updateConnectionLabel(state) {
  const link = $('connection-shortcut');
  if (!link) return;
  if (provider === 'local') state = canDictate() ? 'local' : 'install';
  link.hidden = state === 'missing';
  link.dataset.state = state;
  $('connection-label').textContent = {
    local: t('localWhisper'), install: t('install'), missing: t('setup'), saved: t('groqSaved'), ok: t('groqOk'), error: t('groqFailure'),
  }[state];
}

function validateGroqConnection() {
  updateRecordButton();
  updateConnectionLabel(groqApiKey ? 'saved' : 'missing');
  if (!badgeDiagGroq) return;
  if (!groqApiKey) {
    badgeDiagGroq.textContent = t('notConfigured');
    badgeDiagGroq.className = 'badge badge-warning';
    return;
  }
  badgeDiagGroq.textContent = t('configured');
  badgeDiagGroq.className = 'badge';
}

function setTestResult(status, text) {
  if (!groqTestResult) return;
  groqTestResult.classList.add('visible');
  groqTestResult.dataset.status = status;
  groqTestText.textContent = text;
  const icon = { pending: 'i-refresh', ok: 'i-check', error: 'i-alert' }[status] || 'i-info';
  const use = groqTestIcon && groqTestIcon.firstElementChild;
  if (use) use.setAttribute('href', `#${icon}`);
}

async function runGroqLatencyTest() {
  if (!groqApiKey) {
    setTestResult('error', t('keyBeforeTest'));
    return;
  }
  if (!hasDesktop) {
    setTestResult('error', t('testInApp'));
    return;
  }

  btnTestGroqAudio.disabled = true;
  setTestResult('pending', t('sendingTestAudio'));

  const args = { apiKey: groqApiKey, transcriptionModel: transcriptionModelForMode(currentMode), dictationLanguage: selectDictationLanguage.value };
  try {
    if (electron) {
      const tone = Float32Array.from({ length: 8000 }, (_, i) => Math.sin(2 * Math.PI * 440 * i / 16000) * 0.1);
      args.audio = await blobToBase64(encodePcmToWav([tone], 16000));
    }
    const res = await desktopInvoke('test_groq_latency', args);
    if (args.apiKey !== groqApiKey) return;
    setTestResult('ok', t('latencyResult', {mode: currentMode, model: args.transcriptionModel, ms: res.latency_ms}));
    updateConnectionLabel('ok');
    badgeDiagGroq.textContent = `${res.latency_ms} ms`;
    badgeDiagGroq.className = 'badge badge-success';
  } catch (err) {
    if (args.apiKey !== groqApiKey) return;
    setTestResult('error', t('transcriptionFailed', {reason: groqErrorMessage(err)}));
    updateConnectionLabel('error');
    badgeDiagGroq.textContent = t('connectionError');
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

  if (badgeDiagHotkey) badgeDiagHotkey.textContent = hotkey;
  if (inputHotkey) inputHotkey.value = hotkey;
  if (selectHotkeyMode) selectHotkeyMode.value = hotkeyMode;
  if (inputGroqKey) inputGroqKey.value = groqApiKey;
  document.querySelectorAll('.btn-preset-hotkey').forEach((b) => b.classList.toggle('active', b.dataset.key === hotkey));

  setupLanguagePicker();
  for (const select of [selectDictationLanguage, selectChatTranscriptionModel, selectCodeTranscriptionModel, selectCodeModel]) {
    select.addEventListener('change', persistSettings);
  }
  initProvider();
  updateStatsDisplay();
  renderDictionaryTags();
  updateShortcutHint();
  if (electron) {
    electron.onToggle(toggleRecording);
    electron.onExpand(() => switchToDashboardMode());
    applyNewHotkey(hotkey);
  }
  if (hasDesktop && startInOrb && (preferredLanguage || electron)) {
    switchToOrbMode();
  } else {
    switchToDashboardMode();
  }

  // --- Navegação ---
  navItems.forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

  $('edit-shortcuts').addEventListener('click', () => switchTab('preferences'));
  $('show-history').addEventListener('click', () => switchTab('history'));
  $('connection-shortcut').addEventListener('click', () => switchTab('system'));
  // --- Janela ---
  if (winMinBtn) winMinBtn.addEventListener('click', () => desktopInvoke('minimize_window'));
  if (winCloseBtn) winCloseBtn.addEventListener('click', () => desktopInvoke('hide_to_tray'));
  if (btnGotoPill) btnGotoPill.addEventListener('click', () => switchToOrbMode());
  if (btnExpandDashboard) btnExpandDashboard.addEventListener('click', () => switchToDashboardMode(canDictate() ? 'dictation' : 'system'));
  if (btnOrbCopy) btnOrbCopy.addEventListener('click', () => copyToClipboard(lastTranscribedText, undefined, btnOrbCopy));

  const openPanel = () => switchToDashboardMode(canDictate() ? 'dictation' : 'system');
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
  if (orbView) {
    orbView.addEventListener('mouseenter', orbPointerMove);
    orbView.addEventListener('mousemove', orbPointerMove);
    orbView.addEventListener('mouseleave', orbPointerLeave);
    orbView.addEventListener('focusin', expandOrb);
    orbView.addEventListener('focusout', orbPointerLeave);
  }
  document.addEventListener('mouseleave', orbPointerLeave);
  window.addEventListener('blur', orbFocusLost);

  // --- Gravação ---
  $('stop-from-titlebar').addEventListener('click', requestStop);
  setupMicTriggers(mainMicBtn);
  setupMicTriggers(pillMicBtn);
  if (pillBtnCode) pillBtnCode.addEventListener('click', () => setMode(VOICE_MODES.CODE));
  if (pillBtnChat) pillBtnChat.addEventListener('click', () => setMode(VOICE_MODES.CHAT));

  // --- Atalhos ---
  if (btnRecordShortcut) btnRecordShortcut.addEventListener('click', startShortcutCapture);
  if (inputHotkey) {
    inputHotkey.addEventListener('click', startShortcutCapture);
    inputHotkey.addEventListener('keydown', (e) => {
      if (!isCapturingShortcut && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        e.stopPropagation();
        startShortcutCapture();
      }
    });
  }
  window.addEventListener('keydown', handleGlobalKeyDown);
  document.querySelectorAll('.btn-preset-hotkey').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isCapturingShortcut) endShortcutCapture();
      applyNewHotkey(btn.dataset.key);
    });
  });

  selectHotkeyMode.addEventListener('change', () => {
    hotkeyMode = selectHotkeyMode.value;
    persistSettings();
    updateShortcutHint();
  });
  voiceButtons.forEach(button => button.addEventListener('click', () => setMode(button.dataset.voice)));

  if (checkStartInOrb) {
    checkStartInOrb.checked = startInOrb;
    checkStartInOrb.addEventListener('change', () => {
      startInOrb = checkStartInOrb.checked;
      persistSettings();
      setFeedback(
        startInOrb
          ? t('startInOrbApplied')
          : t('startInDashboardApplied'),
        'ok'
      );
    });
  }

  // --- Microfone ---
  initMicrophones();

  // --- Dicionário ---
  termSearch.addEventListener('input', renderDictionaryTags);
  dictionaryForm?.addEventListener('submit', saveDictionaryTerm);
  dictionaryForm?.addEventListener('input', () => {
    inputNewTag.setCustomValidity('');
    inputTagExample.setCustomValidity('');
  });
  btnCancelTag?.addEventListener('click', resetDictionaryForm);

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
      [btnFilterAll, btnFilterCode, btnFilterChat].forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      renderHistoryList();
    });
  };
  bindFilter(btnFilterAll, 'all');
  bindFilter(btnFilterCode, 'code');
  bindFilter(btnFilterChat, 'chat');
  const wipeDialog = $('wipe-dialog');
  btnWipeHistory.addEventListener('click', () => {
    wipeDialog.returnValue = '';
    wipeDialog.showModal();
  });
  wipeDialog.addEventListener('close', () => {
    if (wipeDialog.returnValue !== 'erase') return;
    historyLog = [];
    localStorage.setItem('voice_history', '[]');
    resetHistoryFilters();
    renderHistoryList();
    renderRecents();
    setFeedback(t('historyCleared'), 'ok');
  });

  // --- Groq ---
  keyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    groqApiKey = inputGroqKey.value.trim();
    persistSettings();
    groqTestResult.classList.remove('visible');
    validateGroqConnection();
    updateOrbStatus();
    renderRecents();
    setFeedback(groqApiKey ? t('keySaved') : t('keyRemoved'), groqApiKey ? 'ok' : 'warn');
  });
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

  window.addEventListener('resize', revealOrbControls);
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

