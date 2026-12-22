const http = require('http');

async function runTest() {
  console.log('Testing CDP connection to port 9222...');
  try {
    const listRes = await fetch('http://127.0.0.1:9222/json');
    const tabs = await listRes.json();
    const appTab = tabs.find(t => t.url.includes('open-voice-shell') || t.title === 'Open Voice Shell');

    if (!appTab) {
      console.log('App tab not found in:', tabs.map(t => ({ title: t.title, url: t.url })));
      return;
    }

    console.log('Target app tab:', appTab.title, appTab.url);
    const wsUrl = appTab.webSocketDebuggerUrl;
    const ws = new WebSocket(wsUrl);

    let msgId = 1;
    const pending = new Map();
    function send(method, params = {}) {
      return new Promise((resolve) => {
        const id = msgId++;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
    }

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.method === 'Runtime.consoleAPICalled') {
        console.log('[BROWSER CONSOLE]', data.params.type, data.params.args.map(a => a.value || a.description).join(' '));
      } else if (data.method === 'Runtime.exceptionThrown') {
        console.error('[BROWSER EXCEPTION]', data.params.exceptionDetails);
      }
      if (data.id && pending.has(data.id)) {
        const resolve = pending.get(data.id);
        pending.delete(data.id);
        resolve(data.result);
      }
    };

    ws.onopen = async () => {
      console.log('Connected to Open Voice Shell CDP WebSocket!');
      await send('Runtime.enable');
      await send('Page.enable');

      console.log('--- Evaluating DOM elements ---');
      const evalRes = await send('Runtime.evaluate', {
        expression: `(() => {
          const results = [];
          const tabs = Array.from(document.querySelectorAll('.nav-item'));
          results.push({ name: 'navItems count', val: tabs.length, texts: tabs.map(t => t.innerText) });

          // Test clicking tab 2 (history)
          if (tabs[1]) {
            tabs[1].click();
            results.push({ name: 'tab[1] click active', val: tabs[1].classList.contains('active') });
            const sec = document.getElementById('tab-history');
            results.push({ name: 'tab-history active', val: sec ? sec.classList.contains('active') : false });
          }

          // Test clicking tab 3 (system)
          if (tabs[2]) {
            tabs[2].click();
            results.push({ name: 'tab[2] click active', val: tabs[2].classList.contains('active') });
            const sec = document.getElementById('tab-system');
            results.push({ name: 'tab-system active', val: sec ? sec.classList.contains('active') : false });
          }

          // Test adding dictionary tag
          const tagInput = document.getElementById('input-new-tag');
          const addBtn = document.getElementById('btn-submit-tag');
          if (tagInput && addBtn) {
            tagInput.value = 'TEST_TAG_123';
            addBtn.click();
            const list = document.getElementById('list-dictionary-tags');
            results.push({ name: 'tag added to list', val: list ? list.innerHTML.includes('TEST_TAG_123') : false });
          }

          // Test Groq API key save button
          const keyInput = document.getElementById('input-groq-key');
          const saveKeyBtn = document.getElementById('btn-confirm-groq-key');
          if (keyInput && saveKeyBtn) {
            keyInput.value = "orbvoice-test";
            saveKeyBtn.click();
            results.push({ name: 'saved in localStorage', val: localStorage.getItem('groq_api_key') });
          }

          return results;
        })()`,
        returnByValue: true
      });

      console.log('EVALUATION RESULTS:\n', JSON.stringify(evalRes.result.value, null, 2));
      process.exit(0);
    };
  } catch (err) {
    console.error('Error:', err);
    process.exit(1);
  }
}

runTest();
