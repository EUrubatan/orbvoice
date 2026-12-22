// Preload do Electron. O painel compartilhado usa o mesmo formato de resposta
// do motor Rust para distribuir os resultados na ordem em que foram ditados.
const { contextBridge, ipcRenderer } = require('electron');

async function groq(path, apiKey, body) {
  const headers = { Authorization: `Bearer ${apiKey}` };
  if (typeof body === 'string') headers['Content-Type'] = 'application/json';
  const response = await fetch(`https://api.groq.com/openai/v1/${path}`, {
    method: 'POST', headers, body, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Groq HTTP ${response.status}`);
  return response.json();
}

async function transcribe(request) {
  const { api_key, mode, dictionary, dictionary_examples, audio_base64 } = request;
  const bytes = Uint8Array.from(atob(audio_base64), ch => ch.charCodeAt(0));
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', request.transcription_model || 'whisper-large-v3');
  if (request.dictation_language && request.dictation_language !== 'auto') form.append('language', request.dictation_language);
  const prompt = dictionary.map(word => dictionary_examples?.[word] || word).join(', ');
  if (prompt) form.append('prompt', prompt);
  const start = performance.now();
  const data = await groq('audio/transcriptions', api_key, form);
  const raw = data.text?.trim() || '';
  const result = { raw, mode, final_output: raw, whisper_ms: Math.round(performance.now() - start) };
  if (raw && mode === 'code') {
    const refineStart = performance.now();
    try {
      const reply = await groq('chat/completions', api_key, JSON.stringify({
        model: request.code_model || 'openai/gpt-oss-120b',
        messages: [
          { role: 'system', content: `Translate the dictation into a concise technical prompt in English. Return only the prompt. Preserve identifiers and these spellings: ${dictionary.join(', ')}` },
          { role: 'user', content: raw },
        ],
        temperature: 0.2, max_completion_tokens: 4096,
      }));
      result.final_output = reply.choices[0].message.content.trim() || raw;
    } catch {
      result.refine_failed = true;
    }
    result.refine_ms = Math.round(performance.now() - refineStart);
  }
  return result;
}

contextBridge.exposeInMainWorld('orbDesktop', {
  async invoke(command, args) {
    switch (command) {
      case 'set_orb_bounds':
      case 'resize_window':
        ipcRenderer.send('resize-window', {
          width: args.width, height: args.height, isDashboard: command === 'resize_window',
        });
        break;
      case 'minimize_window': ipcRenderer.send('window-minimize'); break;
      case 'hide_to_tray': ipcRenderer.send('window-close'); break;
      case 'register_global_hotkey': return ipcRenderer.invoke('register-custom-hotkey', args.hotkey);
      case 'process_audio_groq': return transcribe(args.request);
      case 'local_whisper': return ipcRenderer.invoke('local-whisper', args.request);
      case 'insert_text_flow': return ipcRenderer.invoke('insert-text-flow', args.text);
      case 'copy_text': return ipcRenderer.invoke('copy-text', args.text);
      case 'test_groq_latency': {
        const result = await transcribe({ api_key: args.apiKey, transcription_model: args.transcriptionModel, dictation_language: args.dictationLanguage, audio_base64: args.audio, dictionary: [], mode: 'chat' });
        return { latency_ms: result.whisper_ms };
      }
      default: throw new Error(`Comando desconhecido: ${command}`);
    }
  },
  onToggle: fn => ipcRenderer.on('toggle-recording-hotkey', () => fn()),
  onModelProgress: fn => ipcRenderer.on('model-progress', (_, percent) => fn(percent)),
  onExpand: fn => ipcRenderer.on('expand-to-dashboard-request', () => fn()),
  moveOrb: (dx, dy) => ipcRenderer.send('move-orb', dx, dy),
});
