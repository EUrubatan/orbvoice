const http = require('http');

async function runTest() {
  console.log('Testing CDP connection to port 9222...');
  try {
    const listRes = await fetch('http://127.0.0.1:9222/json');
    const tabs = await listRes.json();
    const appTab = tabs.find(t => t.url.includes('open-voice-shell') || t.title === 'Open Voice Shell');
    
    if (!appTab) {
      console.log('App tab not found');
      return;
    }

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
      if (data.id && pending.has(data.id)) {
        const resolve = pending.get(data.id);
        pending.delete(data.id);
        resolve(data.result);
      }
    };

    ws.onopen = async () => {
      await send('Runtime.enable');
      await send('Page.enable');

      const evalRes = await send('Runtime.evaluate', {
        expression: `(() => {
          const results = [];
          
          // 1. Test Mode switching (Code <-> Chat)
          const btnChat = document.getElementById('pill-btn-chat');
          const btnCode = document.getElementById('pill-btn-code');
          if (btnChat) {
            btnChat.click();
            results.push({ name: 'pillBtnChat clicked, mode in storage', val: localStorage.getItem('voice_mode') });
          }
          if (btnCode) {
            btnCode.click();
            results.push({ name: 'pillBtnCode clicked, mode in storage', val: localStorage.getItem('voice_mode') });
          }

          // 2. Test Mini-Pill switch button
          const btnGotoPill = document.getElementById('btn-goto-pill');
          if (btnGotoPill) {
            btnGotoPill.click();
            const dash = document.getElementById('dashboard-view');
            const pill = document.getElementById('mini-pill-view');
            results.push({ 
              name: 'switchToPill displays', 
              val: { dashDisplay: dash.style.display, pillDisplay: pill.style.display } 
            });
          }

          // 3. Test Expand button from Pill to Dashboard
          const btnExpand = document.getElementById('btn-expand-dashboard');
          if (btnExpand) {
            btnExpand.click();
            const dash = document.getElementById('dashboard-view');
            const pill = document.getElementById('mini-pill-view');
            results.push({ 
              name: 'switchToDashboard displays', 
              val: { dashDisplay: dash.style.display, pillDisplay: pill.style.display } 
            });
          }

          // 4. Test Preset hotkeys
          const presets = document.querySelectorAll('.btn-preset-hotkey');
          if (presets.length > 0) {
            presets[1].click();
            results.push({ name: 'preset[1] clicked, active hotkey', val: localStorage.getItem('active_hotkey') });
          }

          return results;
        })()`,
        returnByValue: true
      });

      console.log('ADVANCED EVALUATION RESULTS:\n', JSON.stringify(evalRes.result.value, null, 2));
      process.exit(0);
    };
  } catch (err) {
    console.error('Error:', err);
    process.exit(1);
  }
}

runTest();
