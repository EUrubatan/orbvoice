// node --test tests/dictation.test.js — sem microfone, serviços externos ou clipboard real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const source = readFileSync(require.resolve('../src/app.js'), 'utf8');

function page(invoke, timers = {}) {
  const status = { dataset: {} };
  const context = vm.createContext({
    window: { __TAURI_INTERNALS__: { invoke } },
    Node: class {}, navigator: { userAgent: 'Linux', language: 'pt-BR' },
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById: id => id === 'pill-status-label' ? status : id.startsWith('select-') ? { options: [{value:'pt'}], value: 'auto' } : null,
      querySelectorAll: () => [],
    },
    getComputedStyle: () => ({ getPropertyValue: name => ({ '--orb-size': '48px', '--orb-pad': '8px', '--orb-width': '396px' })[name] }),
    localStorage: { setItem() {} },
    setTimeout() {}, clearTimeout() {}, performance, console, Blob, ...timers,
    FileReader: class {
      readAsDataURL(data) {
        this.result = 'data:audio/wav;base64,' + data;
        this.onloadend();
      }
    },
  });
  for (const file of ['locales', 'i18n']) {
    vm.runInContext(readFileSync(require.resolve(`../src/${file}.js`), 'utf8'), context);
  }
  vm.runInContext(source, context);
  return { status, run: code => vm.runInContext(code, context) };
}

test('o ditado usa os termos e exemplos do perfil no fim da gravação', async () => {
  const cache = new Map([['dictionary_examples', '{"Órbita":"Outro perfil usa Órbita."}']]);
  const localStorage = { getItem: k => cache.get(k) ?? null, setItem: (k, v) => cache.set(k, v) };
  let profile = { custom_dictionary: ['Órbita'] };
  let request;
  const { run } = page(async (cmd, args) => {
    if (cmd === 'load_config') return profile;
    if (cmd === 'save_config') profile = args.config;
    if (cmd === 'process_audio_groq') request = args.request;
  }, { localStorage, setTimeout(fn, ms) { if (ms === 250) fn(); } });
  await run('loadSettings()');
  assert.equal(run('dictionaryExamples.size'), 0);
  run("dictionaryExamples.set('Órbita', 'Usei o Órbita.'); persistSettings()");
  await run('pendingConfigWrite');
  assert.equal(profile.dictionary_examples['Órbita'], 'Usei o Órbita.');
  await run('loadSettings()');
  const job = run("processAudio('a')");
  run('customDictionary = []; dictionaryExamples.clear(); persistSettings()');
  await job;
  await run('pendingConfigWrite');
  assert.deepEqual([...request.dictionary], ['Órbita']);
  assert.equal(request.dictionary_examples['Órbita'], 'Usei o Órbita.');
  await run('loadSettings()');
  assert.equal(run('customDictionary.length'), 0);
  assert.equal(cache.get('dictionary_examples'), '{}');
});

test('entrega na ordem de gravação, com modo e janela de cada ditado', async () => {
  let finishFirst;
  const firstReply = new Promise(resolve => { finishFirst = resolve; });
  const sent = [];
  const { run } = page(async (cmd, args) => {
    if (cmd === 'process_audio_groq') {
      if (args.request.mode === 'code') return firstReply;
      return { final_output: 'dois', mode: 'chat' };
    }
    if (cmd === 'insert_text_flow') sent.push([args.text, args.targetWindow]);
  });
  const first = run("recordingTarget = 10; processAudio('a')");
  const second = run("currentMode = 'chat'; recordingTarget = 20; processAudio('b')");
  await new Promise(setImmediate);
  assert.deepEqual(sent, []);
  finishFirst({ final_output: 'um', mode: 'code' });
  await Promise.all([first, second]);
  assert.deepEqual(sent, [['um', 10], ['dois', 20]]);
  assert.equal(run('lastTranscribedText'), 'dois');
  assert.equal(run('historyLog.map(item => item.mode).join()'), 'chat,code');
  assert.equal(run('pendingJobs'), 0);
});

test('falhas não bloqueiam o ditado seguinte e o texto continua recuperável', async () => {
  const { run, status } = page(async (cmd, args) => {
    if (cmd === 'process_audio_groq') {
      if (args.request.audio_base64 === 'a') throw Error('offline');
      return { final_output: args.request.audio_base64 };
    }
    if (args.text === 'b') throw Error('sem portal');
    return 'copied';
  });
  await run("processAudio('a')");
  assert.equal(status.textContent, 'Falhou');
  await run("processAudio('b')");
  assert.equal(status.textContent, 'Não colou');
  assert.equal(run('historyLog[0].finalOutput'), 'b');
  await run("processAudio('c')");
  assert.equal(status.textContent, 'Copiado');
});

test('o WAV conserva os blocos de áudio em PCM de 16 bits', async () => {
  const { run } = page();
  const wav = run('encodePcmToWav([[-1, 0], [1, 2]], 16000)');
  const buf = Buffer.from(await wav.arrayBuffer());
  assert.equal(buf.readUInt32LE(24), 16000);
  assert.equal(buf.readUInt32LE(40), 8);
  assert.deepEqual([44, 46, 48, 50].map(offset => buf.readInt16LE(offset)), [-32768, 0, 32767, 32767]);
});

test('o orbe recolhe durante a gravação e ignora reentrada sintética e bordas', async () => {
  const sizes = [];
  const timers = new Map();
  const { run } = page((cmd, args) => {
    if (cmd === 'set_orb_bounds') sizes.push(args.width);
  }, {
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(id) { timers.delete(id); },
  });
  const fire = delay => {
    assert.deepEqual([...timers.values()], [delay]);
    const [fn] = timers.keys();
    timers.delete(fn);
    fn();
  };
  run('isRecording = isOrbMode = true');
  const move = pos => run(`orbPointerMove({ clientX: ${pos}, clientY: 32, screenX: ${pos}, screenY: 500 })`);
  move(3);
  assert.equal(run('isOrbExpanded'), false);
  move(32);
  assert.equal(run('isOrbExpanded'), true);
  fire(1500);
  fire(160);
  move(32);
  assert.equal(run('isOrbExpanded'), false);
  move(33);
  run('orbPointerLeave()');
  fire(160);
  fire(160);
  move(34);
  run('orbFocusLost()');
  fire(0);
  fire(160);
  await run('orbBoundsChain');
  assert.equal(run('isRecording'), true);
  assert.equal(run('isOrbExpanded'), false);
  assert.deepEqual(sizes, [412, 64, 412, 64, 412, 64]);
});

test('a aura reage à primeira sílaba, cresce com o volume e volta nas pausas', () => {
  const { run } = page();
  const level = run('voiceLevel');
  const quiet = level(0.012, 0, 32);
  const loud = level(0.09, quiet, 100);
  assert.ok(quiet > 0.2 && loud > 0.85 && loud <= 1);
  assert.equal(level(0.002, 0, 250), 0);
  assert.ok(level(0, loud, 600) < 0.01);
  assert.ok(Math.abs(level(0.09, 0, 32) - level(0.09, level(0.09, 0, 16), 16)) < 1e-6);
});

test('a velocidade usa a duração real sem valores mínimos, máximos ou estimados', () => {
  const { run } = page();
  for (const rate of [60, 120, 300]) {
    run(`updateWordMetrics('palavra '.repeat(${rate}), 60)`);
    assert.equal(run('stats.lastWpm'), rate);
  }
  for (const duration of ['0', '-1', 'undefined', 'NaN', 'Infinity']) {
    run(`updateWordMetrics('sem duração', ${duration})`);
    assert.equal(run('stats.lastWpm'), null);
  }
});

test('o modo Code mede a fala antes da tradução e conserva os totais anteriores', async () => {
  const cache = new Map([['voice_stats', JSON.stringify({ sessions: 3, words: 10, lastWpm: 75 })]]);
  const localStorage = { getItem: k => cache.get(k) ?? null, setItem: (k, v) => cache.set(k, v) };
  const { run } = page(async cmd => {
    if (cmd === 'process_audio_groq') return {
      raw: 'abra o projeto', final_output: 'Open the current project in the editor.', mode: 'code',
    };
  }, { localStorage });
  await run('loadSettings()');
  assert.equal(run('stats.lastWpm'), null);
  await run("processAudio('a', 4)");
  await run('loadSettings()');
  assert.equal(run('stats.lastWpm'), 45);
  assert.equal(run('stats.sessions'), 4);
  assert.equal(run('stats.words'), 17);
});

test('o perfil local dispensa chave e preserva o motor escolhido ao terminar a gravação', async () => {
  let cfg = { dictation_language: 'pt', transcription_provider: 'local', local_model: 'tiny', voice_mode: 'chat' };
  const calls = [];
  const { run } = page(async (cmd, args) => {
    if (cmd === 'load_config') return cfg;
    if (cmd === 'save_config') cfg = args.config;
    if (args?.request) {
      calls.push([cmd, args.request]);
      return { raw: 'Olá', final_output: 'Olá', mode: 'chat' };
    }
  }, { localStorage: { getItem: () => null, setItem() {} }, setTimeout(fn, ms) { if (ms === 250) fn(); } });
  await run('loadSettings()');
  assert.equal(run('canDictate()'), false);
  run("localModels = [{id:'tiny', installed:true}]");
  assert.equal(run('canDictate()'), true);
  run("groqApiKey = 'guardada'; persistSettings()");
  await run('pendingConfigWrite');
  assert.equal(cfg.transcription_provider, 'local');
  assert.equal(cfg.local_model, 'tiny');
  const job = run("processAudio('audio')");
  run("provider = 'groq'");
  await job;
  assert.equal(calls.length, 1);
  const [cmd, request] = calls[0];
  assert.equal(cmd, 'local_whisper');
  assert.equal(request.model, 'tiny');
  assert.equal(request.dictation_language, 'pt');
  assert.equal(request.action, 'transcribe');
  assert.equal(request.mode, 'chat');
  assert.equal('api_key' in request, false);
  assert.equal(run('lastTranscribedText'), 'Olá');
});

test('falha local no Code nunca encaminha áudio ou texto para a Groq', async () => {
  const calls = [];
  const { run, status } = page(async (cmd, args) => {
    calls.push(cmd);
    if (cmd === 'local_whisper') throw Error('modelo indisponível');
  });
  run("provider = 'local'; groqApiKey = 'guardada'");
  assert.equal(run('canDictate()'), false);
  await run("processAudio('audio')");
  assert.deepEqual(calls, ['local_whisper']);
  assert.equal(status.textContent, 'Falhou');
  assert.equal(run('pendingJobs'), 0);
});

test('gravar com o painel escondido traz o orbe sem perder a janela de destino', async () => {
  for (const [hidden, expected] of [
    [true, ['capture_target_window', 'is_window_hidden', 'set_orb_bounds']],
    [false, ['capture_target_window', 'is_window_hidden']],
  ]) {
    const calls = [];
    const { run } = page(async cmd => {
      if (['capture_target_window', 'is_window_hidden', 'set_orb_bounds'].includes(cmd)) calls.push(cmd);
      if (cmd === 'capture_target_window') return 42;
      if (cmd === 'is_window_hidden') return hidden;
    }, { requestAnimationFrame() {} });
    run("document.body = { classList: { add() {}, remove() {} } }; groqApiKey = 'teste'; openMicrophone = async () => { throw Error('sem microfone'); }; console.error = () => {}");
    await run('startRecording()');
    await new Promise(setImmediate);
    await run('orbBoundsChain');
    assert.deepEqual(calls, expected);
    assert.equal(run('isOrbMode'), hidden);
    assert.equal(run('recordingTarget'), 42);
  }
});
