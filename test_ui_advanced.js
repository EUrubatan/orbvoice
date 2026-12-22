const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
app.disableHardwareAcceleration();

async function testDashboard() {
  const win = new BrowserWindow({
    show: false,
    frame: false,
    width: 900,
    height: 620,
    webPreferences: { partition: 'orbvoice-ui-tests', backgroundThrottling: false, offscreen: true },
  });
  const page = win.webContents;
  const run = expression => page.executeJavaScript(expression);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const tab = name => click(`[data-tab="${name}"]`);
  const fill = (id, value) => run(`(() => {
    const field = document.getElementById(${JSON.stringify(id)});
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  await win.loadFile(path.join(__dirname, 'src', 'index.html'));
  await run('document.fonts.ready.then(() => true)');
  for (const language of ['en', 'es', 'fr', 'de', 'zh-Hans', 'pt-BR']) {
    await run(`applyUiLanguage('${language}')`);
    assert.equal(await run('document.documentElement.lang'), language);
    assert.equal(await run("document.querySelector('[data-provider=local]').textContent"), await run("t('localAI')"));
    for (const [width, height] of [[900, 620], [820, 560]]) {
      win.setContentSize(width, height);
      for (const name of ['dictation', 'history', 'dictionary', 'preferences', 'system']) {
        await tab(name);
        const [id, overflow] = await run(`(() => {
          const section = document.querySelector('.tab-section.active');
          return [section.id, section.scrollWidth - section.clientWidth];
        })()`);
        assert.equal(id, 'tab-' + name);
        assert.equal(overflow, 0, `${id} em ${width} × ${height}`);
      }
    }
  }
  await tab('history');
  assert.equal(await run("document.getElementById('history-toolbar').hidden"), true);
  assert.equal(await run("document.getElementById('history-metrics').hidden"), true);
  await click('#list-history-cards .link');
  assert.equal(await run("document.getElementById('shortcut-guide').hidden"), false);
  assert.equal(await run("document.getElementById('record-label').textContent"), 'Configurar ditado');
  await click('#main-mic-btn');
  assert.equal(await run('document.activeElement.id'), 'input-groq-key');
  await fill('input-groq-key', 'dummy');
  await click('#btn-confirm-groq-key');
  assert.equal(await run("localStorage.getItem('groq_api_key')"), 'dummy');
  await click('[data-provider="local"]');
  assert.equal(await run("localStorage.transcription_provider"), 'local');
  assert.equal(await run("document.getElementById('groq-settings').hidden"), true);
  assert.equal(await run("document.getElementById('record-label').textContent"), 'Instalar Whisper');
  await click('[data-provider="groq"]');
  assert.equal(await run("localStorage.transcription_provider"), 'groq');
  assert.equal(await run("document.getElementById('input-groq-key').value"), 'dummy');

  await tab('dictionary');
  await fill('input-new-tag', 'OrbTeste');
  await fill('input-tag-example', 'Uso OrbTeste.');
  await click('#btn-submit-tag');
  assert.equal(await run("customDictionary.at(-1)"), 'OrbTeste');
  assert.equal(await run("document.querySelector('.tag-edit').textContent"), 'API');
  await fill('term-search', 'uso orb');
  assert.equal(await run("document.querySelector('.tag-edit span').textContent"), 'Uso OrbTeste.');
  await fill('term-search', 'orbteste');
  assert.equal(await run("document.querySelectorAll('.tag-edit').length"), 1);
  await click('.tag-edit');
  assert.equal(await run("document.getElementById('input-tag-example').value"), 'Uso OrbTeste.');
  await click('#btn-cancel-tag');
  await click('.tag-remove');
  assert.equal(await run("document.querySelectorAll('.tag-edit').length"), 0);

  await click('#list-dictionary-tags .link');
  assert.equal(await run("document.getElementById('term-search').value"), '');

  await tab('dictation');
  assert.equal(await run("document.getElementById('input-level').textContent"), '— dBFS');
  assert.equal(await run("document.getElementById('record-label').textContent"), 'Gravar');
  await click('#edit-shortcuts');
  await click('[data-key="F8"]');
  assert.equal(await run("document.getElementById('lbl-hotkey-inline').textContent"), 'F8');
  await tab('dictation');
  await click('[data-voice="chat"]');
  assert.equal(await run('localStorage.voice_mode'), 'chat');
  await click('#btn-goto-pill');
  assert.equal(await run("getComputedStyle(document.getElementById('orb-view')).display"), 'flex');
  await click('#pill-btn-code');
  await click('#btn-expand-dashboard');
  assert.equal(await run("document.querySelector('[data-voice=code]').getAttribute('aria-pressed')"), 'true');

  await run("addHistoryItem('Olá', 'Hello', 'code')");
  assert.equal(await run("document.querySelector('#recent-list .history-body').textContent"), 'Hello');
  await click('#show-history');
  await click('#btn-filter-chat');
  assert.equal(await run("document.querySelectorAll('#list-history-cards article').length"), 0);
  await click('#list-history-cards .link');
  assert.equal(await run("document.getElementById('btn-filter-all').getAttribute('aria-pressed')"), 'true');
  await fill('input-history-search', 'olá');
  assert.equal(await run("document.querySelectorAll('#list-history-cards article').length"), 1);
  const confirmWipe = async value => {
    await click('#btn-wipe-history');
    await run(`new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('O diálogo não fechou')), 3000);
      document.getElementById('wipe-dialog').addEventListener('close', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      document.querySelector('#wipe-dialog [value="${value}"]').click();
    })`);
  };
  await confirmWipe('cancel');
  assert.equal(await run('JSON.parse(localStorage.voice_history).length'), 1);
  await confirmWipe('erase');
  assert.equal(await run('JSON.parse(localStorage.voice_history).length'), 0);
  assert.equal(await run("document.getElementById('history-toolbar').hidden"), true);
  assert.equal(await run("document.getElementById('input-history-search').value"), '');
  await tab('dictation');
  assert.equal(await run("document.getElementById('recent-dictations').hidden"), true);
  console.log('Painel, dicionário, preferências, orbe e histórico verificados.');
}

app.whenReady().then(testDashboard).then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
