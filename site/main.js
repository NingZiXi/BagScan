// BagScan 网站：最新版本信息、首屏的板子和标签、手机画面、“试一试”演示。
// 三处用的是同一块示例板子、同一袋 C1525，讲的是同一件事。
const REPO = 'NingZiXi/BagScan';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ---------- 顶栏滚动后加分隔线 ---------- */
const nav = $('.nav');
const onScroll = () => nav.classList.toggle('is-scrolled', scrollY > 8);
addEventListener('scroll', onScroll, { passive: true });
onScroll();

/* ---------- 首屏桌面版按钮：按访问者的系统给对应的安装包，其他系统在下载区 ---------- */
{
  const ua = navigator.userAgent;
  const D = 'https://github.com/NingZiXi/BagScan/releases/latest/download/';
  // iPad 的 Safari 默认也报 Macintosh，靠触摸点数区分
  const os = /Android|iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? null : /Macintosh|Mac OS X/.test(ua) ? 'mac' : /Linux|X11/.test(ua) ? 'linux' : 'win';
  const pick = { mac: ['BagScan-Desktop-macOS.dmg', '下载 macOS 版', 'Windows、Linux 版'], linux: ['BagScan-Desktop-Linux.AppImage', '下载 Linux 版', 'Windows、macOS 版、.deb 包'] }[os];
  const btn = $('[data-hero-desktop]');
  if (!os) {
    btn.href = '#download';
    btn.textContent = '下载桌面版';
    $('[data-hero-desktop-more]').textContent = 'Windows、macOS、Linux 都有';
  } else if (pick) {
    btn.href = D + pick[0];
    btn.textContent = pick[1];
    $('[data-hero-desktop-more]').textContent = pick[2];
  }
}

/* ---------- 最新版本（构建时已经写进页面，这里再刷新一次） ---------- */
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
  .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
  .then((rel) => {
    const ver = rel.tag_name;
    const date = (rel.published_at || '').slice(0, 10);
    const eext = rel.assets.find((a) => a.name.endsWith('.eext'));
    // 按名字找：Release 里还有桌面版的 BagScan-Desktop-Setup.exe，不能只看后缀
    const exe = rel.assets.find((a) => a.name === 'BagScanHelper.exe');
    const kicad = rel.assets.find((a) => /^bagscan-kicad_v.*\.zip$/.test(a.name));
    $$('[data-version]').forEach((el) => (el.textContent = ver));
    if (eext) {
      $$('[data-eext]').forEach((el) => (el.href = eext.browser_download_url));
      $('[data-eext-meta]').textContent = `${ver} · ${date} · ${mb(eext.size)}`;
    }
    if (exe) {
      $('[data-helper]').href = exe.browser_download_url;
    }
    if (kicad) {
      $('[data-kicad]').href = kicad.browser_download_url;
      $('[data-kicad-meta]').textContent = `${ver} · KiCad 10 · Windows`;
    }
  })
  .catch(() => {});
fetch(`https://api.github.com/repos/${REPO}`)
  .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
  .then((repo) => {
    if (!repo.stargazers_count) return;
    const el = $('[data-stars]');
    el.textContent = `${repo.stargazers_count}`;
    el.hidden = false;
  })
  .catch(() => {});

/* ---------- 示例板子：Easyduino RP2040（Hanqaqa，CERN-OHL-P-2.0），数据在 board/board.js ---------- */
const B = window.BOARD;
// 演示里的几袋料，都是这块板 BOM 里真实的立创编号
const BAGS = [
  { id: 'C1525', name: '100nF', pkg: '0402', mpn: 'CL05B104KO5NNNC', spec: '100nF ±10% 16V X7R' },
  { id: 'C52923', name: '1µF', pkg: '0402', mpn: 'CL05A105KA5NQNC', spec: '1µF ±10% 25V X5R' },
  { id: 'C25905', name: '5.1kΩ', pkg: '0402', mpn: '0402WGF5101TCE', spec: '5.1kΩ ±1% 62.5mW' },
  { id: 'C11702', name: '1kΩ', pkg: '0402', mpn: '0402WGF1001TCE', spec: '1kΩ ±1% 62.5mW' },
  { id: 'C434448', name: 'LED', pkg: '0402', mpn: 'LED 0402', spec: '贴片发光二极管' },
  { id: 'C347376', name: 'XC6206 3.3V', pkg: 'SOT-23', mpn: 'XC6206P332MR', spec: '3.3V 200mA LDO' },
  { id: 'C9002', name: '12MHz', pkg: '3225', mpn: 'X322512MSB4SI', spec: '12MHz 晶振' },
  { id: 'C2040', name: 'RP2040', pkg: 'QFN-56', mpn: 'RP2040', spec: '双核 Cortex-M0+' },
];
const IN_DEMO = new Set(BAGS.map((b) => b.id));
const partsOf = (bag) => B.parts.filter((p) => p.lcsc === bag);
const DEMO_PARTS = B.parts.filter((p) => IN_DEMO.has(p.lcsc));

/* ---------- 二维码样子的图案（不是真的二维码，只为画标签） ---------- */
function qrSvg(seed) {
  const n = 21;
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  const finder = (x, y) => x < 7 && y < 7 ? [x, y] : x >= n - 7 && y < 7 ? [x - n + 7, y] : x < 7 && y >= n - 7 ? [x, y - n + 7] : null;
  let d = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const f = finder(x, y);
      let on;
      if (f) {
        const [fx, fy] = f;
        on = fx === 0 || fx === 6 || fy === 0 || fy === 6 || (fx >= 2 && fx <= 4 && fy >= 2 && fy <= 4);
      } else if ((x === 7 || y === 7) && (x < 8 || x >= n - 8) && (y < 8 || y >= n - 8)) on = false;
      else if (x === 6 || y === 6) on = (x + y) % 2 === 0;
      else on = rnd() < 0.5;
      if (on) d += `M${x} ${y}h1v1h-1z`;
    }
  }
  return `<svg viewBox="-1 -1 ${n + 2} ${n + 2}" aria-hidden="true" shape-rendering="crispEdges"><rect x="-1" y="-1" width="${n + 2}" height="${n + 2}" fill="#fff"/><path d="${d}" fill="#1f1b16"/></svg>`;
}

/* ---------- 板子 ---------- */
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, parent) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent?.appendChild(el);
  return el;
};
// 器件焊上去之后的样子：[本体颜色, 两端颜色]
function bodyColor(ref, fp) {
  if (/^C\d/.test(ref)) return ['#b99a74', '#d7d9db'];
  if (/^R\d/.test(ref)) return ['#232220', '#d7d9db'];
  if (/^D\d/.test(ref) && fp.startsWith('LED')) return ['#ece6cf', '#d7d9db'];
  if (/^Y/.test(ref)) return ['#d9dadc', '#d9dadc'];
  if (ref === 'J1') return ['#bfc3c7', '#bfc3c7'];
  if (/^SW/.test(ref)) return ['#e7c79e', '#e7c79e'];
  if (ref === 'J6') return ['#efe3c9', '#efe3c9'];
  return ['#232220', '#232220'];
}
function padsBox(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [cx, cy, w, h] of p.pads) {
    const r = Math.max(w, h) / 2;
    x0 = Math.min(x0, cx - r); y0 = Math.min(y0, cy - r); x1 = Math.max(x1, cx + r); y1 = Math.max(y1, cy + r);
  }
  return [x0, y0, x1, y1];
}

function drawBoard(svg) {
  svg.setAttribute('viewBox', `-0.6 -0.6 ${B.w + 1.2} ${B.h + 1.2}`);
  svg.classList.add('pcb');
  const layer = (cls) => svgEl('g', { class: cls }, svg);
  svgEl('path', { d: B.outline, class: 'mask' }, svg);
  const cu = layer('cu');
  for (const d of B.pour) svgEl('path', { d, class: 'pour' }, cu);
  for (const t of B.traces) {
    const [d, w] = t.split('|');
    svgEl('path', { d, 'stroke-width': w, class: 'trace' }, cu);
  }
  const silk = layer('silk');
  svgEl('path', { d: B.silk.join('') }, silk);
  for (const [x, y, size, ang, anchor, text, line] of B.texts) {
    const t = svgEl('text', { x, y: y + line * size * 1.5, 'font-size': size * 1.35, 'text-anchor': anchor, 'dominant-baseline': 'middle', transform: `rotate(${-ang} ${x} ${y})` }, silk);
    t.textContent = text;
  }
  const vias = layer('vias');
  for (const [x, y, s, d] of B.vias) {
    svgEl('circle', { cx: x, cy: y, r: s / 2, class: 'ring' }, vias);
    svgEl('circle', { cx: x, cy: y, r: d / 2, class: 'hole' }, vias);
  }
  const els = new Map();
  for (const p of B.parts) {
    const pg = svgEl('g', { class: 'part', 'data-ref': p.ref }, svg);
    const [x0, y0, x1, y1] = padsBox(p);
    svgEl('rect', { class: 'hl', x: x0 - 0.45, y: y0 - 0.45, width: x1 - x0 + 0.9, height: y1 - y0 + 0.9, rx: 0.5 }, pg);
    for (const [cx, cy, w, h, ang, rr, d] of p.pads) {
      svgEl('rect', { class: 'pad', x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: rr * Math.min(w, h), transform: `rotate(${-ang} ${cx} ${cy})` }, pg);
      if (d) svgEl('circle', { class: 'hole', cx, cy, r: d / 2 }, pg);
    }
    // 焊好之后才显示的器件本体
    if (p.lcsc) {
      const [c, end] = bodyColor(p.ref, p.fp);
      const bg = svgEl('g', { class: 'body' }, pg);
      if (p.body) {
        const [cx, cy, w, h, ang] = p.body;
        const tf = `rotate(${-ang} ${cx} ${cy})`;
        svgEl('rect', { x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: 0.08, fill: end, transform: tf }, bg);
        if (end !== c) svgEl('rect', { x: cx - w / 2 + w * 0.22, y: cy - h / 2, width: w * 0.56, height: h, fill: c, transform: tf }, bg);
      } else {
        svgEl('rect', { x: x0 + 0.15, y: y0 + 0.15, width: x1 - x0 - 0.3, height: y1 - y0 - 0.3, rx: 0.2, fill: c }, bg);
      }
      const t = svgEl('title', {}, pg);
      t.textContent = `${p.ref} · ${p.lcsc} ${p.value}`;
    }
    els.set(p.ref, pg);
  }
  return els;
}

/* ---------- 首屏：C1525 的标签压在板子上，它要焊的位置全部亮起 ---------- */
const hero = $('[data-hero-board]');
if (hero) {
  const els = drawBoard(hero);
  for (const p of B.parts) {
    if (p.lcsc === 'C1525') els.get(p.ref).classList.add('is-on');
    else if (p.lcsc && !IN_DEMO.has(p.lcsc)) els.get(p.ref).classList.add('is-done');
  }
}
$$('[data-refs-of]').forEach((el) => {
  el.innerHTML = partsOf(el.dataset.refsOf).map((p) => `<span>${p.ref}</span>`).join('');
});
$$('[data-count-of]').forEach((el) => (el.textContent = partsOf(el.dataset.countOf).length));
const label = $('[data-label]');
if (label) {
  const b = BAGS.find((x) => x.id === label.dataset.label);
  label.innerHTML = `${qrSvg(b.id)}<dl>
    <div class="c"><dd>${b.id}</dd></div>
    <div><dt>型号</dt><dd>${b.mpn}</dd></div>
    <div><dt>封装</dt><dd>${b.pkg}</dd></div>
    <div><dt>参数</dt><dd>${b.spec}</dd></div>
    <div><dt>数量</dt><dd>100</dd></div></dl>`;
}

/* ---------- 手机画面：同一袋，其余几袋已焊好 ---------- */
$$('[data-qr]').forEach((el) => (el.innerHTML = qrSvg(el.dataset.qr)));
const phone = $('[data-phone-board]');
if (phone) {
  const els = drawBoard(phone);
  for (const p of B.parts) if (p.lcsc) els.get(p.ref).classList.add(p.lcsc === 'C1525' ? 'is-on' : 'is-done');
  const n = partsOf('C1525').length;
  const total = DEMO_PARTS.length;
  $('[data-phone-prog]').textContent = `已焊 ${total - n} / ${total}`;
  $('[data-phone-bar]').style.width = `${((total - n) / total) * 100}%`;
}

/* ---------- 试一试 ---------- */
const board = $('[data-board]');
if (board) {
  const els = drawBoard(board);
  // 不在演示料袋里的器件（USB、按键、Flash 等）当作已经焊好
  for (const p of B.parts) if (p.lcsc && !IN_DEMO.has(p.lcsc)) els.get(p.ref).classList.add('is-done');
  const done = new Set();
  let sel = null;

  const list = $('[data-bags]');
  const bagBtns = new Map();
  for (const b of BAGS) {
    const el = document.createElement('button');
    el.className = 'bag';
    el.innerHTML = `${qrSvg(b.id)}<span><b>${b.id}</b><small>${b.name} · ${b.pkg}</small></span><span class="bag-n"></span>`;
    el.addEventListener('click', () => pick(b.id));
    list.appendChild(el);
    bagBtns.set(b.id, el);
  }
  for (const p of DEMO_PARTS) {
    const g = els.get(p.ref);
    g.classList.add('is-click');
    g.addEventListener('click', () => pick(p.lcsc));
  }

  const total = DEMO_PARTS.length;
  const title = $('[data-sel-title]');
  const sub = $('[data-sel-sub]');
  const refsBox = $('[data-refs]');
  const doneBtn = $('[data-done]');

  function render() {
    for (const p of DEMO_PARTS) {
      const g = els.get(p.ref);
      g.classList.toggle('is-done', done.has(p.ref));
      g.classList.toggle('is-on', p.lcsc === sel && !done.has(p.ref));
    }
    for (const b of BAGS) {
      const el = bagBtns.get(b.id);
      const ps = partsOf(b.id);
      const all = ps.every((p) => done.has(p.ref));
      el.classList.toggle('is-on', b.id === sel);
      el.classList.toggle('scan', b.id === sel);
      el.classList.toggle('is-done', all);
      el.setAttribute('aria-pressed', b.id === sel);
      el.querySelector('.bag-n').textContent = all ? '已焊好' : `${ps.length} 个`;
    }
    const b = BAGS.find((x) => x.id === sel);
    const refs = partsOf(sel).map((p) => p.ref);
    const left = refs.filter((r) => !done.has(r)).length;
    title.textContent = `${b.id} · ${b.name}`;
    sub.textContent = left ? `焊到 ${refs.length} 个位置${left < refs.length ? `，还剩 ${left} 个` : ''}` : `${refs.length} 个位置都焊好了`;
    refsBox.innerHTML = refs.map((r) => `<span class="${done.has(r) ? 'is-done' : ''}">${r}</span>`).join('');
    doneBtn.disabled = !left;
    doneBtn.textContent = left ? '焊好了' : '已焊好';
    $('[data-prog-text]').textContent = `已焊 ${done.size} / ${total}`;
    $('[data-prog-bar]').style.width = `${(done.size / total) * 100}%`;
  }

  function pick(id) {
    sel = id;
    render();
  }

  doneBtn.addEventListener('click', () => {
    for (const p of partsOf(sel)) done.add(p.ref);
    render();
    if (done.size === total) {
      sub.textContent = '整块板都焊好了，稍后重新开始';
      setTimeout(() => {
        done.clear();
        pick(BAGS[0].id);
      }, 2600);
      return;
    }
    // 自动跳到下一袋没焊完的
    const next = BAGS.find((x) => partsOf(x.id).some((p) => !done.has(p.ref)));
    if (next) setTimeout(() => pick(next.id), 600);
  });

  pick(BAGS[0].id);
}
