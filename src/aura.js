(function () {
  function createOrbAura(canvas) {
    const context = canvas.getContext('2d');
    if (!context) return null;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let state = 'idle';
    let volume = 0;
    let level = 0;
    let visible = false;
    let frame = null;

    function draw(time) {
      frame = null;
      if (!visible) return;

      const size = Math.round((canvas.clientWidth || 64) * Math.min(window.devicePixelRatio || 1, 2));
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = canvas.height = size;
      }

      const center = size / 2;
      const color = state === 'thinking' ? '146, 140, 255' : '0, 255, 112';
      const angleOffset = motion.matches ? 0 : time / 460;
      const pulse = state === 'thinking' ? 0.5 + Math.cos(angleOffset) * 0.5 : 0;
      level += ((state === 'speaking' ? volume : 0) - level) * 0.23;

      context.clearRect(0, 0, size, size);
      const halo = context.createRadialGradient(center, center, size * 0.16, center, center, size * 0.46);
      halo.addColorStop(0, `rgba(${color}, 0)`);
      halo.addColorStop(0.5, `rgba(${color}, ${0.18 + level * 0.2})`);
      halo.addColorStop(1, `rgba(${color}, 0)`);
      context.fillStyle = halo;
      context.fillRect(0, 0, size, size);

      for (let tick = 0; tick < 36; tick++) {
        const angle = tick * Math.PI / 18;
        const variation = 0.5 + Math.sin(angle * 5 - angleOffset) * 0.5;
        const radius = size * 0.31;
        const length = size * (0.035 + level * 0.11 * variation + pulse * 0.04 * variation);
        context.strokeStyle = `rgba(${color}, ${0.35 + variation * (level + pulse) * 0.42})`;
        context.lineWidth = size * 0.016;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(center + Math.cos(angle) * radius, center + Math.sin(angle) * radius);
        context.lineTo(center + Math.cos(angle) * (radius + length), center + Math.sin(angle) * (radius + length));
        context.stroke();
      }

      if (state !== 'idle' && !motion.matches) requestDraw();
    }

    function requestDraw() {
      if (visible && frame === null) frame = window.requestAnimationFrame(draw);
    }

    return {
      get state() {
        return state;
      },
      setState(nextState) {
        state = nextState;
        if (state !== 'speaking') volume = level = 0;
        requestDraw();
      },
      setVolume(value) {
        volume = value;
        if (state === 'speaking') requestDraw();
      },
      start() {
        visible = true;
        requestDraw();
      },
      stop() {
        visible = false;
        if (frame !== null) window.cancelAnimationFrame(frame);
        frame = null;
      },
    };
  }

  window.createOrbAura = createOrbAura;
}());
