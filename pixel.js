// ON-Lounge · 빛의 조각 (pixel story game) — the way in and out.
// 항구 → 작은 배 → 외딴 섬 정글 → 포탈 유적. Touching the ruin wakes the portal: runes light up, a ring of light
// turns faster and faster, everything is pulled into the middle, a white flash, and the other world (pixel.html) opens
// over the lounge in a full-screen frame. The game says when it is done with postMessage({source:'onl-pixel', type:'exit'}).
// Nothing here talks to the server: progress is kept on this device by the game itself.
(function () {
  'use strict';
  const GAME_URL = 'pixel.html';
  let layer = null, frame = null, onDone = null, raf = 0;

  function css() {
    if (document.getElementById('onlPixelCss')) return;
    const s = document.createElement('style'); s.id = 'onlPixelCss';
    s.textContent = `
      .onlpx { position: fixed; inset: 0; z-index: 9000; background: #000; display: flex; align-items: center; justify-content: center; }
      .onlpx canvas.fx { position: absolute; inset: 0; width: 100%; height: 100%; image-rendering: pixelated; }
      .onlpx iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; opacity: 0; transition: opacity 1.2s ease; background: #000; }
      .onlpx iframe.on { opacity: 1; }
      .onlpx .msg { position: absolute; left: 0; right: 0; bottom: 18%; text-align: center; color: #ffe9bd; font-weight: 800; font-size: 15px;
        text-shadow: 0 2px 0 #000; letter-spacing: .5px; opacity: 0; transition: opacity .6s; pointer-events: none; padding: 0 20px; }
      .onlpx .msg.on { opacity: 1; }
      .onlpx-veil { position: fixed; inset: 0; z-index: 8999; background: #06121c; display: flex; align-items: center; justify-content: center; color: #d8ecff;
        font-weight: 800; font-size: 15px; text-shadow: 0 2px 0 #000; opacity: 0; transition: opacity .7s; pointer-events: none; text-align: center; padding: 0 24px; }
      .onlpx-veil.on { opacity: 1; pointer-events: auto; }`;
    document.head.appendChild(s);
  }

  // ---- a boat ride: the screen goes blue-dark, waves pass, then the next scene ----
  let sailing = false;
  function sail(text, then) {
    if (sailing) return;
    sailing = true; css();
    const v = document.createElement('div'); v.className = 'onlpx-veil'; v.textContent = text;
    document.body.appendChild(v);
    requestAnimationFrame(() => v.classList.add('on'));
    let gone = false;
    const clear = () => { if (gone) return; gone = true; sailing = false; try { v.classList.remove('on'); } catch (e) {} setTimeout(() => { try { v.remove(); } catch (e) {} }, 800); };
    setTimeout(() => { try { then && then(); } catch (e) { console.error(e); } setTimeout(clear, 500); }, 1900);
    setTimeout(clear, 5000);
  }

  // can this phone/browser run the pixel game? (WebGL2 + import maps). Returns '' when fine, else a Korean reason.
  function unsupported() {
    try {
      const c = document.createElement('canvas');
      if (!(c.getContext('webgl2'))) return '이 기기(또는 앱 안의 브라우저)에서는 3D 화면(WebGL2)을 쓸 수 없어요.';
      if (window.HTMLScriptElement && HTMLScriptElement.supports && !HTMLScriptElement.supports('importmap')) return '브라우저가 오래돼서 게임을 열 수 없어요.';
    } catch (e) { return '이 기기에서는 게임을 열 수 없어요.'; }
    return '';
  }

  // ---- the portal wakes and pulls you in (drawn at 192×108, scaled up crisp) ----
  function suck(done) {
    const W = 192, H = 108, cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.className = 'fx';
    layer.appendChild(cv);
    const g = cv.getContext('2d'), cx = W / 2, cy = H / 2, T = 3200, t0 = performance.now();
    const N = 260, pts = [];
    for (let i = 0; i < N; i++) { const a = Math.random() * Math.PI * 2, r = 30 + Math.random() * 120; pts.push([a, r, 0.4 + Math.random() * 0.8, Math.random()]); }
    const RUNES = 12;
    const step = (now) => {
      const t = Math.min(1, (now - t0) / T);
      g.fillStyle = `rgba(6,10,16,${t < 0.15 ? 0.6 : 0.35})`; g.fillRect(0, 0, W, H);
      // runes around the ring light up one by one
      const ring = 26 + Math.sin(now / 160) * 1.5, lit = Math.floor(Math.min(1, t / 0.35) * RUNES), spin = t * t * 14;
      for (let k = 0; k < RUNES; k++) {
        const a = k / RUNES * Math.PI * 2 + spin, x = Math.round(cx + Math.cos(a) * ring), y = Math.round(cy + Math.sin(a) * ring * 0.9);
        g.fillStyle = k < lit ? '#ffe39a' : '#3c4a52'; g.fillRect(x - 1, y - 1, 3, 3);
        if (k < lit) { g.fillStyle = 'rgba(255,220,140,.25)'; g.fillRect(x - 3, y - 3, 7, 7); }
      }
      // the ring itself, then the light inside it
      if (t > 0.3) {
        const k = Math.min(1, (t - 0.3) / 0.3);
        for (let a = 0; a < 64; a++) { const an = a / 64 * Math.PI * 2 - spin * 1.3; g.fillStyle = a % 4 ? `rgba(160,230,255,${0.5 * k})` : `rgba(255,245,200,${0.9 * k})`;
          g.fillRect(Math.round(cx + Math.cos(an) * (ring - 4)), Math.round(cy + Math.sin(an) * (ring - 4) * 0.9), 1, 1); }
        g.fillStyle = `rgba(140,220,255,${0.35 * k})`; g.beginPath(); g.ellipse(cx, cy, (ring - 6) * k, (ring - 6) * 0.9 * k, 0, 0, Math.PI * 2); g.fill();
      }
      // everything is drawn toward the middle, faster and faster
      if (t > 0.45) {
        const k = (t - 0.45) / 0.55;
        for (const p of pts) {
          p[1] -= (0.4 + k * k * 9) * p[2]; p[0] += 0.02 + k * 0.08 * p[2];
          if (p[1] < 2) { p[1] = 90 + Math.random() * 60; }
          const x = cx + Math.cos(p[0]) * p[1], y = cy + Math.sin(p[0]) * p[1] * 0.6;
          g.fillStyle = p[3] < 0.5 ? '#bfefff' : '#fff1c2'; g.fillRect(Math.round(x), Math.round(y), p[1] > 40 ? 2 : 1, 1);
        }
      }
      if (t > 0.86) { g.fillStyle = `rgba(255,255,255,${(t - 0.86) / 0.14})`; g.fillRect(0, 0, W, H); }
      if (t < 1) raf = requestAnimationFrame(step); else { raf = 0; done(); }
    };
    g.fillStyle = '#060a10'; g.fillRect(0, 0, W, H);
    raf = requestAnimationFrame(step);
    return cv;
  }

  function onMsg(e) {
    const d = e.data;
    if (!d || d.source !== 'onl-pixel' || !frame || e.source !== frame.contentWindow) return;
    if (d.type === 'exit') close(!!d.cleared);
  }

  /** Open the other world. opts.ch: 2 or 3 starts at that chapter. opts.onClose(cleared) runs when the player comes back. */
  function open(opts) {
    if (layer) return;
    const why = unsupported();
    if (why) { alert(why + '\n\n크롬이나 사파리 같은 기본 브라우저로 on-lounge.vercel.app 을 열어서 다시 눌러 주세요. (카카오톡 안에서 열었다면 "다른 브라우저로 열기")'); return; }
    css(); onDone = opts && opts.onClose;
    layer = document.createElement('div'); layer.className = 'onlpx';
    const msg = document.createElement('div'); msg.className = 'msg'; msg.textContent = '유적의 문양이 하나씩 빛나기 시작해요…';
    layer.appendChild(msg); document.body.appendChild(layer);
    setTimeout(() => msg.classList.add('on'), 200);
    setTimeout(() => { msg.textContent = '빛이 소용돌이치며 몸이 끌려 들어가요!'; }, 1500);
    addEventListener('message', onMsg);
    // the game page starts loading under the effect, so the wait is shorter
    frame = document.createElement('iframe'); frame.title = '빛의 조각'; frame.allow = 'autoplay; fullscreen';
    frame.src = GAME_URL + '?' + (opts && opts.ch > 1 ? 'ch=' + opts.ch + '&' : '') + 'from=lounge';
    layer.appendChild(frame);
    const xb = document.createElement('button'); xb.textContent = '✕ 나가기'; xb.className = 'xb';
    xb.style.cssText = 'position:absolute;top:8px;right:8px;z-index:3;padding:8px 12px;border:2px solid #ffe9bd;background:rgba(0,0,0,.6);color:#ffe9bd;font-weight:800;font-size:13px;border-radius:8px;opacity:0;transition:opacity .5s;cursor:pointer';
    xb.onclick = () => close(false); layer.appendChild(xb);
    setTimeout(() => { xb.style.opacity = '1'; }, 4000);
    frame.addEventListener('error', () => { xb.style.opacity = '1'; });
    const fx = suck(() => {
      msg.classList.remove('on');
      frame.classList.add('on');
      fx.style.transition = 'opacity 1.2s'; fx.style.opacity = '0';
      setTimeout(() => { fx.remove(); try { frame.focus(); } catch (e) {} }, 1300);
    });
    layer.insertBefore(fx, msg);
  }

  function close(cleared) {
    if (!layer) return;
    removeEventListener('message', onMsg);
    if (raf) cancelAnimationFrame(raf);
    const l = layer, f = frame; layer = null; frame = null;
    if (f) f.classList.remove('on');
    l.style.transition = 'opacity .9s'; setTimeout(() => { l.style.opacity = '0'; }, 400);
    setTimeout(() => { l.remove(); }, 1400);
    const cb = onDone; onDone = null;
    if (cb) setTimeout(() => cb(cleared), 900);
  }

  window.ONL_PIXEL = { open, close, sail, isOpen: () => !!layer };
})();
