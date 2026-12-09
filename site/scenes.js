// “以前 / 用 BagScan”四幅对比动图，和两种用法的小动图。都是代码画的 SVG，用的是同一块示例板子和真实的立创编号。
// 动画写在 style.css 里（.play 下的 .a-* 类），这里只负责画图和按时间重新播放。
// 依赖 main.js 里的 qrSvg、drawBoard、partsOf、IN_DEMO、$、$$。
(() => {
  const W = 320, H = 200;
  const DESK = '#e9e2d5';
  const qrAt = (id, x, y, s) => qrSvg(id).replace('<svg ', `<svg x="${x}" y="${y}" width="${s}" height="${s}" `);
  const svg = (inner, w = W, h = H) => `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true">${inner}</svg>`;
  const layer = (cls, inner, w, h) => `<div class="${cls}">${svg(inner, w, h)}</div>`;
  const d = (s) => `style="animation-delay:${s}s"`;

  // 扫码框四角
  function corners(x, y, w, h, l = 10, cls = '', delay = 0) {
    const p = `M${x} ${y + l}V${y}H${x + l}M${x + w - l} ${y}H${x + w}V${y + l}M${x + w} ${y + h - l}V${y + h}H${x + w - l}M${x + l} ${y + h}H${x}V${y + h - l}`;
    return `<path class="${cls}" ${d(delay)} d="${p}" fill="none" stroke="#e8772e" stroke-width="2.5"/>`;
  }
  // 一袋料：自封袋 + 立创标签 + 里面一截编带
  function bag(id, x, y, rot = 0, s = 1) {
    let pockets = '';
    for (let i = 0; i < 5; i++) pockets += `<rect x="${13 + i * 8.5}" y="58" width="5" height="6" rx="1" fill="#c9ad86"/>`;
    return `<g transform="translate(${x} ${y}) rotate(${rot} 32 40) scale(${s})">
      <rect width="64" height="80" rx="4" fill="#f7f4ee" stroke="#d3cab9"/>
      <path d="M4 9H60" stroke="#cdc2ae" stroke-width="2"/>
      <rect x="8" y="15" width="48" height="31" rx="1.5" fill="#fff" stroke="#e2dcd0"/>
      ${qrAt(id, 10, 17, 25)}
      <rect x="37" y="21" width="15" height="3.5" rx="1" fill="#2a2620"/>
      <rect x="37" y="28" width="13" height="2.5" rx="1" fill="#c3bbae"/>
      <rect x="37" y="33" width="10" height="2.5" rx="1" fill="#c3bbae"/>
      <rect x="37" y="38" width="12" height="2.5" rx="1" fill="#c3bbae"/>
      <rect x="10" y="55" width="44" height="12" rx="1.5" fill="#ebe2d1"/>${pockets}
    </g>`;
  }
  // 带动画的外壳：CSS transform 会盖掉 SVG 的 transform 属性，所以动画都放在外面一层 g 上
  const wrap = (cls, delay, inner) => `<g class="${cls}" ${d(delay)}>${inner}</g>`;
  const chip = (x, y, text, dark = true, cls = '', delay = 0) => {
    const w = [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 11.5 : 6.6), 0) + 16;
    return wrap(cls, delay, `<rect data-chip x="${x}" y="${y}" width="${w}" height="20" rx="5" fill="${dark ? '#1f1b16' : '#e8772e'}"/><text x="${x + w / 2}" y="${y + 14}" text-anchor="middle" class="t-chip">${text}</text>`);
  };
  const flash = (w = W, h = H, delay = 0) => `<rect class="a-flash" ${d(delay)} width="${w}" height="${h}" fill="#fff"/>`;

  /* ---------- 1. 查料：BOM 一行行对、一袋袋翻 / 扫一下就知道 ---------- */
  function bomBefore() {
    const rows = [['C1', 'C1525'], ['C3', 'C52923'], ['R1', 'C25905'], ['R9', 'C11702'], ['D2', 'C434448'], ['U1', 'C347376'], ['Y1', 'C9002']];
    let r = `<rect class="a-row" x="10" y="38" width="132" height="17" fill="#efe6cf"/>`;
    rows.forEach(([ref, c], i) => {
      const y = 50 + i * 18;
      r += `<text x="16" y="${y}" class="t-mono">${ref}</text><text x="56" y="${y}" class="t-mono">${c}</text><path d="M12 ${y + 5}H140" stroke="#ece6dc"/>`;
    });
    return `<rect width="${W}" height="${H}" fill="${DESK}"/>
      <g transform="translate(22 16) rotate(-2)"><rect width="152" height="176" rx="3" fill="#fdfbf7" stroke="#ddd5c7"/>
        <text x="16" y="24" class="t-b">BOM.csv</text>${r}</g>
      ${wrap('a-flip', 0.2, bag('C11702', 192, 20, -10))}${wrap('a-flip', 1.1, bag('C25905', 236, 56, 8))}${wrap('a-flip', 2, bag('C1525', 196, 100, -2))}
      ${chip(214, 170, '是哪袋？', true, 'a-blink')}`;
  }
  function bomAfter() {
    const refs = partsOf('C1525').map((p) => p.ref);
    let chips = '';
    refs.slice(0, 6).forEach((ref, i) => {
      chips += wrap('a-pop', 1.9 + i * 0.09, `<g transform="translate(${174 + (i % 3) * 38} ${108 + Math.floor(i / 3) * 24})"><rect width="34" height="19" rx="4" fill="#efe9df"/><text x="17" y="13.5" text-anchor="middle" class="t-mono">${ref}</text></g>`);
    });
    return `<rect width="${W}" height="${H}" fill="${DESK}"/>
      <rect x="34" y="12" width="104" height="180" rx="16" fill="#24262b"/>
      <rect x="40" y="18" width="92" height="168" rx="11" fill="#3b3731"/>
      <svg x="40" y="18" width="92" height="168" overflow="hidden"><g transform="translate(-40 -18)">
        ${wrap('a-rise', 0.15, `<g transform="rotate(-5 86 92)"><rect x="52" y="64" width="68" height="52" rx="2" fill="#fff"/>${qrAt('C1525', 56, 70, 34)}
          <rect x="94" y="74" width="20" height="4" rx="1" fill="#2a2620"/><rect x="94" y="82" width="16" height="3" rx="1" fill="#c3bbae"/><rect x="94" y="88" width="12" height="3" rx="1" fill="#c3bbae"/></g>`)}
      </g></svg>
      ${corners(46, 56, 80, 68, 10, 'a-snap', 0.7)}
      <rect class="a-scan" ${d(0.9)} x="50" y="58" width="72" height="2" rx="1" fill="#e8772e"/>
      <rect x="48" y="150" width="76" height="24" rx="7" fill="#fdfbf7"/><text x="86" y="166" text-anchor="middle" class="t-b">扫一袋</text>
      ${wrap('a-slide', 1.5, `<rect x="160" y="30" width="146" height="150" rx="10" fill="#fdfbf7" stroke="#ddd5c7"/>
        <text x="174" y="58" class="t-h">C1525 · 100nF</text>
        <text x="174" y="78" class="t-m">0402 · 焊到 ${refs.length} 个位置</text>
        <path d="M174 96H292" stroke="#ece6dc"/>`)}${chips}
      ${wrap('a-fade', 2.6, `<text x="174" y="176" class="t-m">还有 ${refs.length - 6} 个…</text>`)}`;
  }

  /* ---------- 3. 一桌子料袋 / 拍一张，圈出来 ---------- */
  const DESK_BAGS = ['C52923', 'C25905', 'C11702', 'C434448', 'C9002', 'C1525', 'C347376', 'C2040'];
  const ROT = [-6, 4, -3, 7, 3, -5, 6, -2];
  const deskXY = (i) => [14 + (i % 4) * 76, 10 + Math.floor(i / 4) * 92];
  function deskBefore() {
    let g = `<rect width="${W}" height="${H}" fill="${DESK}"/>`;
    DESK_BAGS.forEach((id, i) => {
      const [x, y] = deskXY(i);
      g += wrap('a-flip', [0.3, 1.9, 1.1, 2.7, 3.1, 0.7, 2.3, 1.5][i], bag(id, x, y, ROT[i], 0.92));
    });
    // 一个“？”在几袋之间跳来跳去
    return g + wrap('a-hop', 0, `<circle cx="0" cy="0" r="13" fill="#1f1b16"/><text x="0" y="5" text-anchor="middle" class="t-chip" style="font-size:15px">?</text>`);
  }
  function deskAfter() {
    let g = `<rect width="${W}" height="${H}" fill="${DESK}"/>`;
    DESK_BAGS.forEach((id, i) => {
      const [x, y] = deskXY(i);
      g += id === 'C1525' ? bag(id, x, y, ROT[i], 0.92) : wrap('a-dim', 0.7, bag(id, x, y, ROT[i], 0.92));
    });
    const [x, y] = deskXY(5);
    return g + flash(W, H, 0.1) + corners(x - 6, y - 8, 72, 88, 12, 'a-snap', 0.8) + chip(x + 2, y - 30, 'C1525 在这', false, 'a-drop', 1.2);
  }

  /* ---------- 4. 进度：一行行记在纸上 / 每块板子各一份 ---------- */
  function noteBefore() {
    const lines = [['C1 C2 C5 焊了', false], ['C6 C7 好像也焊了', false], ['R1 R2 R3 —— 换了一袋', true], ['C10 ？', false], ['U1 还没', false]];
    let t = '';
    lines.forEach(([s, strike], i) => {
      const y = 56 + i * 24;
      t += `<text class="t-note a-write" ${d(0.3 + i * 0.6)} x="22" y="${y}">${s}</text>`;
      if (strike) t += `<path class="a-draw" ${d(0.3 + i * 0.6 + 0.5)} pathLength="1" d="M20 ${y - 5}H176" stroke="#8a8276" stroke-width="1.5"/>`;
    });
    let rule = '';
    for (let i = 0; i < 7; i++) rule += `<path d="M14 ${62 + i * 24}H196" stroke="#eee6d8"/>`;
    return `<rect width="${W}" height="${H}" fill="${DESK}"/>
      <g transform="translate(58 10) rotate(-3)"><rect width="210" height="184" rx="3" fill="#fdfbf7" stroke="#ddd5c7"/>${rule}
        <text x="22" y="30" class="t-b">焊到哪了</text>${t}
        <path class="a-draw" ${d(3.4)} pathLength="1" d="M150 150c6-8 14-8 20 0s14 8 20 0" fill="none" stroke="#8a8276" stroke-width="1.5"/></g>`;
  }
  function noteAfter() {
    const rows = [['Easyduino RP2040', 20, 31, true], ['主控板 v0.2', 66, 66, false], ['电源板 v1', 3, 18, false]];
    let g = `<rect width="${W}" height="${H}" fill="${DESK}"/><rect x="28" y="18" width="264" height="164" rx="10" fill="#fdfbf7" stroke="#ddd5c7"/>`;
    rows.forEach(([name, a, b, cur], i) => {
      const y = 34 + i * 48, t = 0.3 + i * 0.35;
      g += `<text x="46" y="${y + 16}" class="${cur ? 't-h' : 't-b'}">${name}</text>
        ${wrap('a-fade', t + 0.6, `<text x="274" y="${y + 16}" text-anchor="end" class="t-mono">${a === b ? '已焊好' : `${a} / ${b}`}</text>`)}
        <rect x="46" y="${y + 26}" width="228" height="5" rx="2.5" fill="#efe9df"/>
        <rect class="a-bar" ${d(t)} x="46" y="${y + 26}" width="${(228 * a) / b}" height="5" rx="2.5" fill="${a === b ? '#4cc38a' : '#1f1b16'}"/>`;
      if (i < 2) g += `<path d="M46 ${y + 44}H274" stroke="#ece6dc"/>`;
    });
    return g;
  }

  /* ---------- 2. 板子：放大镜一个个找 / 一次全亮 ---------- */
  function boardScene(el) {
    const mk = (cls) => {
      const box = document.createElement('div');
      box.className = cls;
      const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      box.appendChild(s);
      el.appendChild(box);
      const els = drawBoard(s);
      s.setAttribute('viewBox', '13 0.4 30.4 19');
      s.setAttribute('preserveAspectRatio', 'xMidYMid slice');
      s.setAttribute('aria-hidden', 'true');
      for (const p of window.BOARD.parts) if (p.lcsc && !IN_DEMO.has(p.lcsc)) els.get(p.ref).classList.add('is-done');
      return { box, els };
    };
    const before = mk('before scene-board');
    const after = mk('after scene-board');
    // 从左到右一个接一个亮起来
    partsOf('C1525').sort((a, b) => a.x - b.x).forEach((p, i) => {
      const g = after.els.get(p.ref);
      g.classList.add('is-on');
      g.style.setProperty('--d', `${0.3 + i * 0.12}s`);
    });
    before.box.insertAdjacentHTML('beforeend', svg(`<g class="a-lens"><circle cx="0" cy="0" r="34" fill="rgba(255,255,255,.14)" stroke="#fdfbf7" stroke-width="6"/><path d="M25 25l26 26" stroke="#fdfbf7" stroke-width="10" stroke-linecap="round"/></g>${chip(16, 16, '找 C10…', true, 'a-blink')}`));
    after.box.insertAdjacentHTML('beforeend', svg(chip(16, 16, 'C1525 · 11 个位置', false, 'a-drop', 0.1)));
  }

  /* ---------- 装到舞台上：每一幕是一层，里面“以前”和“用 BagScan”上下叠着 ---------- */
  // “还有这些”里的拼全景：一张桌面上的料袋，叠着三次拍照的取景框
  const pano = $('[data-pano]');
  if (pano) {
    let g = '<rect x="10" y="8" width="280" height="96" rx="6" fill="#3b3731"/>';
    DESK_BAGS.concat(['C1525', 'C9002', 'C25905', 'C434448']).forEach((id, i) => {
      g += bag(id, 22 + (i % 6) * 45, i < 6 ? 14 : 58, ROT[i % 8], 0.4);
    });
    const shots = [[14, 102], [104, 102], [194, 92]];
    shots.forEach(([x, w], i) => {
      g += `<rect x="${x}" y="12" width="${w}" height="88" rx="4" fill="rgba(253,251,247,.07)" stroke="#fdfbf7" stroke-width="1.5" stroke-dasharray="${i === 1 ? '5 4' : 'none'}"/>`;
      g += `<circle cx="${x + 12}" cy="24" r="8" fill="#fdfbf7"/><text x="${x + 12}" y="28" text-anchor="middle" style="font: 600 11px var(--mono); fill: #1f1b16">${i + 1}</text>`;
    });
    g += '<rect x="8" y="6" width="284" height="100" rx="8" fill="none" stroke="#e8772e" stroke-width="1.5"/>';
    pano.innerHTML = g;
  }

  // “还有这些”里的小板图：同一块示例板子，焊好的器件画出本体
  const mini = $('[data-mini-board]');
  if (mini) {
    const els = drawBoard(mini);
    for (const p of window.BOARD.parts) if (p.lcsc) els.get(p.ref).classList.add('is-done');
  }

  const story = $('[data-story]');
  const stage = $('[data-stage]', story || document);
  if (!story || !stage) return;
  const ACTS = [[bomBefore, bomAfter], null, [deskBefore, deskAfter], [noteBefore, noteAfter]];
  const chs = ACTS.map((act) => {
    const ch = document.createElement('div');
    ch.className = 'ch';
    ch.dataset.phase = 'before';
    stage.appendChild(ch);
    if (act) ch.innerHTML = layer('before', act[0]()) + layer('after', act[1]());
    else boardScene(ch);
    ch.insertAdjacentHTML('beforeend', '<i class="wipe"></i>');
    return ch;
  });

  // 字宽只能估，画完后按真实宽度把标签底板修正一下，右边出界就往左挪
  for (const r of $$('[data-chip]')) {
    const t = r.nextElementSibling, vb = r.ownerSVGElement.viewBox.baseVal;
    const w = t.getComputedTextLength() + 16;
    const x = Math.min(+r.getAttribute('x'), vb.x + vb.width - w - 10);
    r.setAttribute('x', x);
    r.setAttribute('width', w);
    t.setAttribute('x', x + w / 2);
  }

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 重新播放：先摘掉 .play，强制重排，再加回去
  const replay = (el) => {
    el.classList.remove('play');
    void el.getBoundingClientRect();
    el.classList.add('play');
  };

  // 每一幕：“以前”演 3.4 秒，扫描线扫 0.9 秒，“用 BagScan”再演 3.8 秒，然后换下一幕
  const T_BEFORE = 3400, T_WIPE = 900, T_AFTER = 3800;
  story.style.setProperty('--dur', `${T_BEFORE + T_WIPE + T_AFTER}ms`);
  const steps = $$('.story-steps li', story);
  let cur = -1, timer = 0;
  const show = (i, phase) => {
    const ch = chs[i];
    if (i !== cur) {
      // 新的一幕先瞬间回到“以前”，不要倒放扫描线
      ch.classList.add('no-tr');
      ch.dataset.phase = 'before';
      void ch.getBoundingClientRect();
      ch.classList.remove('no-tr');
      chs.forEach((c, k) => c.classList.toggle('is-cur', k === i));
      steps.forEach((li, k) => li.classList.toggle('is-cur', k === i));
      cur = i;
    }
    ch.dataset.phase = phase;
    story.dataset.phase = phase;
    if (!still) replay($(`:scope > .${phase}`, ch));
  };
  const restartBar = () => {
    const bar = $('.st-bar b', steps[cur]);
    bar.style.animation = 'none';
    void bar.getBoundingClientRect();
    bar.style.animation = '';
  };
  const play = (i) => {
    clearTimeout(timer);
    show(i, 'before');
    restartBar();
    timer = setTimeout(() => {
      show(i, 'after');
      timer = setTimeout(() => play((i + 1) % chs.length), T_WIPE + T_AFTER);
    }, T_BEFORE);
  };
  steps.forEach((li, k) => $('button', li).addEventListener('click', () => (still ? show(k, 'after') : play(k))));

  if (still) return show(0, 'after');
  show(0, 'before');
  // 只在舞台露出来时播；滚走就停，回来从这一幕重新开始
  new IntersectionObserver((es) => {
    const vis = es.some((e) => e.isIntersecting);
    story.classList.toggle('is-paused', !vis);
    clearTimeout(timer);
    if (vis) play(cur);
  }, { threshold: 0.35 }).observe(stage);
})();
