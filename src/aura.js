// Aura do orbe — porte para WebGL puro do AgentAudioVisualizerAura do
// LiveKit (packages/shadcn/components/agents-ui/agent-audio-visualizer-aura.tsx
// e hooks/agents-ui/use-agent-audio-visualizer-aura.ts). O shader é o original;
// o que mudou foi tirar React/motion e trocar por um loop de rAF com
// interpolação própria.
//
// O WebGL renderiza num canvas fora da árvore do DOM e cada quadro é lido com
// readPixels e escrito num canvas 2D que está na tela. Um canvas WebGL direto
// no DOM pintava um retângulo preto atrás do orbe na janela transparente do
// Windows; o Canvas2D nunca teve esse problema. E drawImage(canvasWebGL) no
// WebKitGTK devolvia sempre o primeiro quadro (a aura ficava congelada), por
// isso a cópia é pixel a pixel.
//
// Shader:
//   Originally developed for Unicorn Studio — https://unicorn.studio
//   Licensed under the Polyform Non-Resale License 1.0.0
//   https://polyformproject.org/licenses/non-resale/1.0.0/
//   © 2026 UNCRN LLC

(function () {
  const VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAGMENT = `
precision highp float;
uniform vec2 iResolution;
uniform float iTime;
uniform float uSpeed, uBlur, uScale, uShape, uFrequency, uAmplitude, uBloom, uMix;
uniform float uSpacing, uColorShift, uVariance, uSmoothing, uMode;
uniform vec3 uColor;

const float TAU = 6.283185;

vec2 randFibo(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.xx + p.yx) * p.xy);
}

vec3 Tonemap(vec3 x) {
  x *= 4.0;
  return x / (1.0 + x);
}

float luma(vec3 color) {
  return dot(color, vec3(0.299, 0.587, 0.114));
}

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float sdCircle(vec2 st, float r) {
  return length(st) - r;
}

float sdLine(vec2 p, float r) {
  float halfLen = r * 2.0;
  vec2 a = vec2(-halfLen, 0.0);
  vec2 b = vec2(halfLen, 0.0);
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

float getSdf(vec2 st) {
  if (uShape == 1.0) return sdCircle(st, uScale);
  else if (uShape == 2.0) return sdLine(st, uScale);
  return sdCircle(st, uScale);
}

vec2 turb(vec2 pos, float t, float it) {
  mat2 rotation = mat2(0.6, -0.25, 0.25, 0.9);
  mat2 layerRotation = mat2(0.6, -0.8, 0.8, 0.6);

  float frequency = mix(2.0, 15.0, uFrequency);
  float amplitude = uAmplitude;
  float frequencyGrowth = 1.4;
  float animTime = t * 0.1 * uSpeed;

  for (int i = 0; i < 4; i++) {
    vec2 rotatedPos = pos * rotation;
    vec2 wave = sin(frequency * rotatedPos + float(i) * animTime + it);
    pos += (amplitude / frequency) * rotation[0] * wave;
    rotation *= layerRotation;
    amplitude *= mix(1.0, max(wave.x, wave.y), uVariance);
    frequency *= frequencyGrowth;
  }
  return pos;
}

const float ITERATIONS = 36.0;

void main() {
  vec2 fragCoord = gl_FragCoord.xy;
  vec2 uv = fragCoord / iResolution.xy;

  vec3 pp = vec3(0.0);
  vec3 bloom = vec3(0.0);
  float t = iTime * 0.5;
  vec2 pos = uv - 0.5;

  vec2 prevPos = turb(pos, t, 0.0 - 1.0 / ITERATIONS);
  float spacing = mix(1.0, TAU, uSpacing);

  for (float i = 1.0; i < ITERATIONS + 1.0; i++) {
    float iter = i / ITERATIONS;
    vec2 st = turb(pos, t, iter * spacing);
    float d = abs(getSdf(st));
    float pd = distance(st, prevPos);
    prevPos = st;
    float dynamicBlur = exp2(pd * 2.0 * 1.4426950408889634) - 1.0;
    float ds = smoothstep(0.0, uBlur * 0.05 + max(dynamicBlur * uSmoothing, 0.001), d);

    vec3 color = uColor;
    if (uColorShift > 0.01) {
      vec3 hsv = rgb2hsv(color);
      hsv.x = fract(hsv.x + (1.0 - iter) * uColorShift * 0.3);
      color = hsv2rgb(hsv);
    }

    float invd = 1.0 / max(d + dynamicBlur, 0.001);
    pp += (ds - 1.0) * color;
    bloom += clamp(invd, 0.0, 250.0) * color;
  }

  pp *= 1.0 / ITERATIONS;

  vec3 color;
  if (uMode < 0.5) {
    bloom = bloom / (bloom + 2e4);
    color = (-pp + bloom * 3.0 * uBloom) * 1.2;
    color += (randFibo(fragCoord).x - 0.5) / 255.0;
    color = Tonemap(color);
    float alpha = luma(color) * uMix;
    gl_FragColor = vec4(color * uMix, alpha);
  } else {
    color = -pp;
    color += (randFibo(fragCoord).x - 0.5) / 255.0;
    float brightness = length(color);
    vec3 direction = brightness > 0.0 ? color / brightness : color;
    float factor = 2.0;
    float mappedBrightness = (brightness * factor) / (1.0 + brightness * factor);
    color = direction * mappedBrightness;
    float gray = dot(color, vec3(0.2, 0.5, 0.1));
    color = mix(vec3(gray), color, 3.0);
    color = clamp(color, 0.0, 1.0);
    float alpha = mappedBrightness * clamp(uMix, 1.0, 2.0);
    gl_FragColor = vec4(color, alpha);
  }
}
`;

  const UNIFORMS = [
    'iResolution', 'iTime', 'uSpeed', 'uBlur', 'uScale', 'uShape', 'uFrequency',
    'uAmplitude', 'uBloom', 'uMix', 'uSpacing', 'uColorShift', 'uVariance',
    'uSmoothing', 'uMode', 'uColor',
  ];

  // Alvos por estado. idle é o que a demo dos docs do LiveKit mostra (o
  // componente com state="speaking" e sem faixa de áudio): anel 0,3, amplitude
  // 0,75, frequência 1,25, velocidade 70. speaking é o mesmo anel, e o volume
  // do microfone faz ele crescer e brilhar por cima (ver step()).
  // brightness com dois valores = pulso espelhado de 350ms entre eles.
  const STATES = {
    idle:      { speed: 70, scale: 0.3, amplitude: 0.75, frequency: 1.25, brightness: [1.5] },
    listening: { speed: 20, scale: 0.3, amplitude: 1.0,  frequency: 0.7,  brightness: [1.5, 2.0] },
    thinking:  { speed: 30, scale: 0.3, amplitude: 0.5,  frequency: 1.0,  brightness: [0.5, 2.5] },
    speaking:  { speed: 70, scale: 0.3, amplitude: 0.75, frequency: 1.25, brightness: [1.5] },
  };
  const TRANSITION_MS = 500;
  const PULSE_MS = 350;

  function hexToRgb(hex) {
    const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex || '');
    if (!m) return [0x1f / 255, 0xd5 / 255, 0xf9 / 255];
    return [m[1], m[2], m[3]].map((c) => parseInt(c, 16) / 255);
  }

  function easeOut(x) { return 1 - Math.pow(1 - x, 3); }

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(`Shader da aura não compilou: ${log}`);
    }
    return sh;
  }

  // Mesmo sem WebGL o único botão do modo recolhido precisa estar visível.
  // Redesenha apenas quando muda o estado, o volume ou a escala.
  function createRing(canvas, ctx, color) {
    let state = 'idle';
    let volume = 0;
    let active = false;
    function paint() {
      if (!active) return;
      const size = Math.round(64 * (window.devicePixelRatio || 1));
      if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
      ctx.setTransform(size / 64, 0, 0, size / 64, 0, 0);
      ctx.clearRect(0, 0, 64, 64);
      ctx.beginPath();
      ctx.arc(32, 32, state === 'speaking' ? 20 + volume * 5 : 20, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = state === 'thinking' ? '#fbbf24' : color;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 5;
      ctx.stroke();
    }
    window.addEventListener('resize', paint);
    return {
      start() { active = true; paint(); },
      stop() { active = false; },
      get state() { return state; },
      setState(next) { state = next; paint(); },
      setVolume(next) { volume = next; if (state === 'speaking') paint(); },
    };
  }

  /**
   * Cria a aura ligada a um canvas 2D que já está na tela.
   * opts: { color: '#rrggbb', colorShift: number, themeMode: 'dark'|'light',
   *         scaleMul: number } — scaleMul amplia o anel; num canvas de 64px o
   * tamanho original do LiveKit (raio 0,2 da altura) some atrás do ícone.
   */
  function createOrbAura(targetCanvas, opts = {}) {
    if (!targetCanvas) return null;
    const ctx2d = targetCanvas.getContext('2d');
    const offscreen = document.createElement('canvas');
    const gl = offscreen.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
    if (!ctx2d) return null;
    const fallback = () => createRing(targetCanvas, ctx2d, opts.color || '#00ff55');
    if (!gl) return fallback();

    let program;
    try {
      const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
      program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(`Programa da aura não linkou: ${gl.getProgramInfoLog(program)}`);
      }
    } catch (err) {
      console.error(err);
      return fallback();
    }
    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const loc = {};
    for (const name of UNIFORMS) loc[name] = gl.getUniformLocation(program, name);

    let color = hexToRgb(opts.color);
    let colorShift = opts.colorShift ?? 0.05;
    let mode = opts.themeMode === 'light' ? 1 : 0;
    const scaleMul = opts.scaleMul ?? 1;

    // Parâmetros animados: cada um tem valor atual, origem, alvo e instante
    // em que a transição começou.
    const anim = {};
    for (const key of ['scale', 'amplitude', 'frequency', 'brightness']) {
      const v = STATES.idle[key];
      const value = Array.isArray(v) ? v[0] : v;
      anim[key] = { value, from: value, to: value, start: 0 };
    }
    let speed = STATES.idle.speed;
    let pulse = null; // [min, max] ou null
    let stateName = 'idle';
    let volume = 0;
    let raf = null;
    let lastNow = 0;
    let pixels = null;   // Uint8ClampedArray reutilizado entre quadros
    let imageData = null;
    // Tempo virtual: anda a `speed` segundos por segundo real. No shader
    // original animTime = iTime*0.5*0.1*uSpeed; passar uSpeed=1 e este tempo
    // dá o mesmo resultado sem o salto de fase que uma troca brusca de speed
    // provocaria (e speed 0 congela a forma).
    let virtualTime = 0;

    function goTo(key, target, now) {
      const a = anim[key];
      a.from = a.value;
      a.to = target;
      a.start = now;
    }

    let ring = null;
    function setState(next) {
      if (next !== 'speaking') setVolume(0);
      if (ring) ring.setState(next);
      const s = STATES[next] || STATES.idle;
      stateName = STATES[next] ? next : 'idle';
      const now = performance.now();
      speed = s.speed;
      goTo('scale', s.scale, now);
      goTo('amplitude', s.amplitude, now);
      goTo('frequency', s.frequency, now);
      if (s.brightness.length > 1) {
        pulse = s.brightness;
        goTo('brightness', s.brightness[0], now);
      } else {
        pulse = null;
        goTo('brightness', s.brightness[0], now);
      }
    }

    function setVolume(v) {
      volume = Math.max(0, Math.min(1, v || 0));
      if (ring) ring.setVolume(volume);
    }

    function step(now) {
      const dt = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 0;
      lastNow = now;
      virtualTime += dt * speed * (stateName === 'speaking' ? 1 + 0.45 * volume : 1);
      for (const key in anim) {
        const a = anim[key];
        const p = Math.min(1, (now - a.start) / TRANSITION_MS);
        a.value = a.from + (a.to - a.from) * easeOut(p);
      }
      if (pulse && now - anim.brightness.start >= TRANSITION_MS) {
        // Pulso espelhado: vai e volta entre os dois valores, sem salto.
        const ph = ((now - anim.brightness.start - TRANSITION_MS) / PULSE_MS) % 2;
        const k = ph < 1 ? ph : 2 - ph;
        anim.brightness.value = pulse[0] + (pulse[1] - pulse[0]) * easeOut(k);
      }
      // A voz modula a própria aura desde a primeira sílaba. O limite
      // de escala preserva a folga do anel na janela de 64 px.
      if (stateName === 'speaking') {
        anim.scale.value = 0.3 + 0.12 * volume;
        anim.amplitude.value = 0.75 + 0.35 * volume;
        anim.brightness.value = 1.5 + volume;
      }
    }

    // Medir o canvas a cada quadro forçava um layout da página 60 vezes por
    // segundo. O tamanho só muda com resize da janela, troca de zoom ou o
    // canvas aparecendo/sumindo — o ResizeObserver e o resize marcam isso.
    let sizeDirty = true;
    let cssW = 0;
    let cssH = 0;
    const markDirty = () => { sizeDirty = true; };
    if (typeof ResizeObserver === 'function') new ResizeObserver(markDirty).observe(targetCanvas);
    window.addEventListener('resize', markDirty);

    function resize() {
      if (sizeDirty) {
        const rect = targetCanvas.getBoundingClientRect();
        cssW = rect.width;
        cssH = rect.height;
        sizeDirty = false;
      }
      if (cssW === 0 || cssH === 0) return false;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);
      if (targetCanvas.width !== w || targetCanvas.height !== h) {
        targetCanvas.width = w;
        targetCanvas.height = h;
      }
      if (offscreen.width !== w || offscreen.height !== h) {
        offscreen.width = w;
        offscreen.height = h;
        gl.viewport(0, 0, w, h);
      }
      if (!imageData || imageData.width !== w || imageData.height !== h) {
        imageData = ctx2d.createImageData(w, h);
        // WebGL 1 só aceita Uint8Array em readPixels; a view compartilha o
        // buffer do ImageData, então escrever aqui já preenche o quadro.
        pixels = new Uint8Array(imageData.data.buffer);
      }
      return true;
    }

    function render(now) {
      if (!resize()) return;
      step(now);
      const w = offscreen.width;
      const h = offscreen.height;
      gl.uniform2f(loc.iResolution, w, h);
      gl.uniform1f(loc.iTime, virtualTime);
      gl.uniform1f(loc.uSpeed, 1.0);
      gl.uniform1f(loc.uBlur, 0.2);
      gl.uniform1f(loc.uScale, anim.scale.value * scaleMul);
      gl.uniform1f(loc.uShape, 1.0);
      gl.uniform1f(loc.uFrequency, anim.frequency.value);
      gl.uniform1f(loc.uAmplitude, anim.amplitude.value);
      gl.uniform1f(loc.uBloom, 0.0);
      gl.uniform1f(loc.uMix, anim.brightness.value);
      gl.uniform1f(loc.uSpacing, 0.5);
      gl.uniform1f(loc.uColorShift, colorShift);
      gl.uniform1f(loc.uVariance, 0.1);
      gl.uniform1f(loc.uSmoothing, 1.0);
      gl.uniform1f(loc.uMode, mode);
      gl.uniform3f(loc.uColor, color[0], color[1], color[2]);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // O shader escreve cor já multiplicada pelo alfa; putImageData espera cor
      // "reta", então desfaz a multiplicação. O eixo Y do GL é invertido em
      // relação ao canvas, mas a aura é radial e o inverso não se nota.
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      for (let i = 0; i < pixels.length; i += 4) {
        const a = pixels[i + 3];
        if (a > 0 && a < 255) {
          const k = 255 / a;
          pixels[i] = Math.min(255, pixels[i] * k);
          pixels[i + 1] = Math.min(255, pixels[i + 1] * k);
          pixels[i + 2] = Math.min(255, pixels[i + 2] * k);
        }
      }
      ctx2d.putImageData(imageData, 0, 0);
    }

    let frames = 0;
    let lastError = null;
    let running = false;
    let lastFrameAt = 0;

    // O orbe fica na tela o dia inteiro: a 60 quadros por segundo, cada um com
    // shader, readPixels e putImageData, a aura sozinha mantinha CPU e GPU
    // ocupadas mesmo parada. Em repouso a forma anda devagar e 20 quadros
    // bastam; gravando e transcrevendo, 30. Com "reduzir movimento" a forma
    // congela e só o brilho e o volume seguem, a 8 quadros.
    const reducedMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    function frameInterval() {
      if (reducedMotion && reducedMotion.matches) return 1000 / 8;
      return stateName === 'idle' ? 1000 / 20 : 1000 / 30;
    }

    offscreen.addEventListener('webglcontextlost', () => {
      if (raf) cancelAnimationFrame(raf);
      raf = null;
      ring = fallback();
      ring.setState(stateName);
      if (running) ring.start();
    });

    function schedule() {
      if (ring || !running || raf || document.hidden) return;
      raf = requestAnimationFrame(tick);
    }

    function tick(now) {
      raf = null;
      if (!running || document.hidden) return;
      // Tolerância de 2ms: rAF a 60Hz chega a cada ~16,7ms e, sem folga, um
      // intervalo de 50ms viraria 66ms.
      if (now - lastFrameAt >= frameInterval() - 2) {
        lastFrameAt = now;
        if (reducedMotion && reducedMotion.matches) lastNow = now; // dt = 0: forma parada
        try {
          render(now);
          frames++;
        } catch (err) {
          lastError = String(err);
          console.error('Aura: quadro falhou:', err);
        }
      }
      schedule();
    }

    // Janela escondida na bandeja ou minimizada: nada de quadros até voltar.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (raf) cancelAnimationFrame(raf);
        raf = null;
      } else {
        lastNow = 0;
        schedule();
      }
    });

    return {
      start() {
        if (running) return;
        running = true;
        if (ring) ring.start();
        lastNow = 0;
        lastFrameAt = 0;
        schedule();
      },
      stop() {
        running = false;
        if (ring) ring.stop();
        if (raf) cancelAnimationFrame(raf);
        raf = null;
        lastNow = 0;
      },
      setState,
      setVolume,
      setColor(hex) { color = hexToRgb(hex); },
      setColorShift(v) { colorShift = v; },
      setThemeMode(m) { mode = m === 'light' ? 1 : 0; },
      get state() { return stateName; },
      // Diagnóstico: quadros desenhados desde o start e o último erro.
      get frames() { return frames; },
      get lastError() { return lastError; },
      get params() {
        return { speed, virtualTime, volume, scale: anim.scale.value, brightness: anim.brightness.value };
      },
    };
  }

  window.createOrbAura = createOrbAura;
})();
