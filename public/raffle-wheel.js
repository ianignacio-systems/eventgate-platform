// The raffle prize wheel, shared by the draw screen (/<event>/raffle) and the audience screen (/<event>/screen).
// The winner is always chosen by the server first; the wheel only shows it landing. The layout of the names and
// the landing spot are worked out from the draw's number, so both screens show the same wheel for the same draw.
(() => {
  const SEGS = 24, SPIN_SECONDS = 7;

  // A small random-number generator seeded with the draw's number (the same numbers on every screen).
  function seeded(seed) {
    let s = (Number(seed) * 2654435761) >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }
  // Names on the wheel: other people in a shuffled order, with the winner on one segment.
  function layout(id, winner, reel) {
    const rnd = seeded(id);
    const pool = reel && reel.length ? reel.slice() : [winner];
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const names = Array.from({ length: SEGS }, (_, i) => pool[i % pool.length]);
    const w = Math.floor(rnd() * SEGS);
    names[w] = winner;
    if (reel && reel.length) for (const k of [(w + 1) % SEGS, (w + SEGS - 1) % SEGS]) if (names[k] === winner) names[k] = pool.find((n) => n !== winner) || names[k];
    return { names, w, jitter: (rnd() - 0.5) * 0.6 };
  }
  const blank = () => Array(SEGS).fill('');

  function paint(cv, names) {
    const box = cv.parentElement.getBoundingClientRect();
    const px = Math.max(200, Math.round(box.width * Math.min(2, window.devicePixelRatio || 1)));
    cv.width = cv.height = px;
    const c = cv.getContext('2d'), R = px / 2, seg = (Math.PI * 2) / SEGS;
    const cs = getComputedStyle(document.documentElement);
    const primary = cs.getPropertyValue('--primary').trim() || '#E00000';
    const colors = [primary, '#1D2029', primary, '#F4F4F6'];
    const font = cs.getPropertyValue('--display').trim() || 'sans-serif';
    c.translate(R, R);
    names.forEach((name, i) => {
      const a0 = -Math.PI / 2 + i * seg; // segment 0 starts at the top
      c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R, a0, a0 + seg); c.closePath();
      const bg = colors[i % 4]; c.fillStyle = bg; c.fill();
      c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = px * 0.003; c.stroke();
      if (!name) return;
      c.save(); c.rotate(a0 + seg / 2);
      c.fillStyle = window.EG && EG.textOn ? EG.textOn(bg) : '#fff';
      c.font = `800 ${Math.round(R * 0.072)}px ${font}`;
      const room = R * 0.68; let t = name;
      while (c.measureText(t).width > room && t.length > 3) t = t.slice(0, -2).trimEnd() + '…';
      c.textAlign = 'right'; c.textBaseline = 'middle';
      c.fillText(t, R * 0.93, 0);
      c.restore();
    });
  }

  // Spins onto segment plan.w: speeds up, races, then a long slow-down. Calls tick(slow) per segment.
  function spin(cv, pointer, box, plan, tick) {
    return new Promise((resolve) => {
      paint(cv, plan.names);
      const segDeg = 360 / SEGS;
      const total = 8 * 360 + (360 - (plan.w + 0.5 + plan.jitter) * segDeg); // brings segment w under the pointer at the top
      const T = SPIN_SECONDS, a = 0.6, b = 2.8, steps = 700, cum = [0];
      const v = (t) => (t < a ? t / a : t < b ? 1 : Math.pow(1 - (t - b) / (T - b), 2.3));
      for (let k = 1; k <= steps; k++) cum.push(cum[k - 1] + v((k / steps) * T));
      const at = (t) => { const x = Math.min(1, t / T) * steps, k = Math.floor(x); return total * ((cum[k] + (cum[Math.min(k + 1, steps)] - cum[k]) * (x - k)) / cum[steps]); };
      const set = (deg) => { cv.style.transform = `rotate(${deg}deg)`; };
      set(0); box.classList.add('spinning');
      let t0 = null, lastSeg = 0;
      const frame = (now) => {
        if (t0 === null) t0 = now;
        const t = (now - t0) / 1000, deg = at(t);
        set(deg);
        const s = Math.floor(deg / segDeg);
        if (s !== lastSeg) { lastSeg = s; if (tick) tick(t > b + 1.5); pointer.classList.remove('kick'); void pointer.offsetWidth; pointer.classList.add('kick'); }
        if (t < T) return requestAnimationFrame(frame);
        set(total); box.classList.remove('spinning');
        resolve();
      };
      requestAnimationFrame(frame);
    });
  }

  // The look of the wheel, the same on both screens. Size it with --size on .wheelBox.
  const css = `
  .wheelBox { position: relative; width: var(--size); height: var(--size); flex: none; }
  .wheelBox canvas { width: 100%; height: 100%; border-radius: 50%; display: block; will-change: transform;
    box-shadow: 0 0 0 calc(var(--size) * .018) #2B2E38, 0 0 0 calc(var(--size) * .026) var(--primary), 0 0 80px color-mix(in srgb, var(--primary) 45%, transparent); }
  .wheelBox .hub { position: absolute; left: 50%; top: 50%; width: 20%; height: 20%; transform: translate(-50%, -50%); border-radius: 50%; background: #fff; display: grid; place-items: center; overflow: hidden;
    box-shadow: 0 0 0 calc(var(--size) * .012) var(--primary), 0 6px 24px rgba(0,0,0,.5); }
  .wheelBox .hub img { max-width: 78%; max-height: 78%; object-fit: contain; }
  .wheelBox .hub b { color: var(--primary); font: 900 calc(var(--size) * .045)/1 var(--display); }
  .wheelBox .pointer { position: absolute; left: 50%; top: calc(var(--size) * -.045); transform: translateX(-50%); width: 0; height: 0; z-index: 2;
    border-left: calc(var(--size) * .045) solid transparent; border-right: calc(var(--size) * .045) solid transparent; border-top: calc(var(--size) * .09) solid #fff;
    filter: drop-shadow(0 4px 8px rgba(0,0,0,.6)); transform-origin: 50% 0; }
  .wheelBox .pointer.kick { animation: wkick .09s ease-out; }
  @keyframes wkick { 50% { transform: translateX(-50%) rotate(-14deg); } }
  .wheelBox.spinning::after { content: ''; position: absolute; inset: -6%; border-radius: 50%; pointer-events: none; background: radial-gradient(circle, transparent 55%, color-mix(in srgb, var(--primary) 30%, transparent) 70%, transparent 75%); animation: wglow 1s ease-in-out infinite alternate; }
  @keyframes wglow { from { opacity: .3; } to { opacity: 1; } }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const html = (logo) => `<div class="pointer"></div><canvas></canvas><div class="hub">${logo ? `<img src="${String(logo).replace(/"/g, '&quot;')}" alt="">` : '<b>WIN</b>'}</div>`;

  window.RaffleWheel = { SEGS, SPIN_SECONDS, layout, blank, paint, spin, html };
})();
