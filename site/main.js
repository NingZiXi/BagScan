// BagScan 推广页：最新版本信息、顶栏、“试一试”演示。
const REPO = 'NingZiXi/BagScan';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ---------- 顶栏滚动后加分隔线 ---------- */
const nav = $('.nav');
const onScroll = () => nav.classList.toggle('is-scrolled', scrollY > 8);
addEventListener('scroll', onScroll, { passive: true });
onScroll();

/* ---------- 最新版本：直接下载链接、版本号、大小 ---------- */
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
  .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
  .then((rel) => {
    const ver = rel.tag_name;
    const date = (rel.published_at || '').slice(0, 10);
    const eext = rel.assets.find((a) => a.name.endsWith('.eext'));
    const exe = rel.assets.find((a) => a.name.endsWith('.exe'));
    $$('[data-version]').forEach((el) => (el.textContent = ver));
    if (eext) {
      $$('[data-eext]').forEach((el) => (el.href = eext.browser_download_url));
      $('[data-eext-meta]').textContent = `${ver} · ${date} · ${mb(eext.size)}`;
    }
    if (exe) {
      $('[data-helper]').href = exe.browser_download_url;
      $('[data-helper-meta]').textContent = `Windows · ${mb(exe.size)} · 用手机时需要`;
    }
  })
  .catch(() => {
    /* 拿不到就用默认的“最新版本”链接 */
  });
fetch(`https://api.github.com/repos/${REPO}`)
  .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
  .then((repo) => {
    if (!repo.stargazers_count) return;
    const el = $('[data-stars]');
    el.textContent = `★ ${repo.stargazers_count}`;
    el.hidden = false;
  })
  .catch(() => {});

/* ---------- 试一试 ---------- */
const BAGS = [
  { id: 'C1525', name: '100nF', pkg: '0402 · 电容' },
  { id: 'C25744', name: '10kΩ', pkg: '0402 · 电阻' },
  { id: 'C15850', name: '10µF', pkg: '0805 · 电容' },
  { id: 'C23186', name: '5.1kΩ', pkg: '0603 · 电阻' },
  { id: 'C6186', name: 'AMS1117-3.3', pkg: 'SOT-223 · LDO' },
  { id: 'C2040', name: 'RP2040', pkg: 'QFN-56 · 主控' },
];
// 位号、用哪袋、位置、封装、是否竖着
const PARTS = [
  ['U1', 'C2040', 300, 170, 'qfn'],
  ['U2', 'C6186', 120, 96, 'sot'],
  ['C1', 'C1525', 244, 112, '0402'], ['C2', 'C1525', 356, 112, '0402'], ['C3', 'C1525', 244, 228, '0402'],
  ['C4', 'C1525', 356, 228, '0402'], ['C5', 'C1525', 232, 170, '0402', 1], ['C6', 'C1525', 368, 170, '0402', 1],
  ['C7', 'C1525', 300, 100, '0402'],
  ['R1', 'C25744', 420, 120, '0402'], ['R2', 'C25744', 420, 150, '0402'], ['R3', 'C25744', 440, 250, '0402', 1],
  ['R4', 'C25744', 200, 280, '0402'],
  ['C8', 'C15850', 80, 168, '0805', 1], ['C9', 'C15850', 160, 168, '0805', 1], ['C10', 'C15850', 120, 214, '0805'],
  ['R5', 'C23186', 60, 262, '0603', 1], ['R6', 'C23186', 96, 262, '0603', 1],
];
const SIZES = { '0402': [4, 5, 4], '0603': [5.5, 7, 6], '0805': [7, 9, 8] };
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, parent) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent?.appendChild(el);
  return el;
};

const board = $('[data-board]');
if (board) {
  const done = new Set();
  let sel = null;

  // 板子底、安装孔、USB、丝印
  svgEl('rect', { x: 8, y: 8, width: 504, height: 324, rx: 16, fill: '#2a47a0' }, board);
  for (const [x, y] of [[26, 26], [494, 26], [26, 314], [494, 314]]) {
    svgEl('circle', { cx: x, cy: y, r: 8, fill: '#c8a65a' }, board);
    svgEl('circle', { cx: x, cy: y, r: 3.5, fill: '#1b1c1f' }, board);
  }
  svgEl('rect', { x: 8, y: 300 - 30, width: 26, height: 44, rx: 3, fill: 'none', stroke: '#6f8ad6', 'stroke-opacity': 0.7 }, board);
  for (let i = 0; i < 5; i++) svgEl('rect', { x: 12, y: 275 + i * 7, width: 9, height: 3, rx: 1, fill: '#c8a65a' }, board);
  const silk = svgEl('text', { x: 494, y: 314 - 18, 'text-anchor': 'end', 'font-size': 11, fill: '#6f8ad6', 'font-family': 'ui-monospace,Consolas,monospace' }, board);
  silk.textContent = 'DEMO BOARD v1';
  // 一些走线做装饰
  const traces = 'M244 112H210V60H120V82 M356 112H400V120H420 M300 100V70H470V140 M356 228H400V250H440 M244 228V280H200 M160 168H232 M96 262V230H120V214';
  svgEl('path', { d: traces, fill: 'none', stroke: '#3c5bc0', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, board);

  // 不属于这几袋的其他器件：只做陪衬，点了没反应
  const FILLER = [[60, 60, 0], [180, 40, 1], [200, 60, 0], [460, 60, 0], [470, 90, 1], [440, 190, 0], [480, 210, 1],
    [160, 300, 0], [260, 300, 1], [330, 300, 0], [370, 280, 0], [400, 300, 1], [180, 230, 1], [200, 120, 0]];
  for (const [x, y, rot] of FILLER) {
    const [w, h, gap] = SIZES['0402'];
    if (rot) {
      svgEl('rect', { x: x - h / 2, y: y - gap / 2 - w, width: h, height: w, rx: 1, fill: '#c8a65a', 'fill-opacity': 0.55 }, board);
      svgEl('rect', { x: x - h / 2, y: y + gap / 2, width: h, height: w, rx: 1, fill: '#c8a65a', 'fill-opacity': 0.55 }, board);
    } else {
      svgEl('rect', { x: x - gap / 2 - w, y: y - h / 2, width: w, height: h, rx: 1, fill: '#c8a65a', 'fill-opacity': 0.55 }, board);
      svgEl('rect', { x: x + gap / 2, y: y - h / 2, width: w, height: h, rx: 1, fill: '#c8a65a', 'fill-opacity': 0.55 }, board);
    }
  }
  // 一颗晶振、一个按键，丰富一下
  svgEl('rect', { x: 384, y: 52, width: 26, height: 16, rx: 3, fill: 'none', stroke: '#6f8ad6', 'stroke-opacity': 0.7 }, board);
  for (const dx of [388, 400]) svgEl('rect', { x: dx, y: 56, width: 6, height: 8, rx: 1, fill: '#c8a65a', 'fill-opacity': 0.55 }, board);
  svgEl('rect', { x: 300, y: 30, width: 30, height: 24, rx: 3, fill: 'none', stroke: '#6f8ad6', 'stroke-opacity': 0.7 }, board);
  svgEl('circle', { cx: 315, cy: 42, r: 7, fill: 'none', stroke: '#6f8ad6', 'stroke-opacity': 0.7 }, board);

  const partEls = new Map();
  for (const [ref, bag, x, y, kind, rot] of PARTS) {
    const g = svgEl('g', { class: 'part', 'data-ref': ref, 'data-bag': bag, tabindex: -1 }, board);
    const big = kind === 'qfn' ? 34 : kind === 'sot' ? 22 : 13;
    svgEl('circle', { class: 'hl', cx: x, cy: y, r: big, fill: '#e8772e', 'fill-opacity': 0.35 }, g);
    if (kind === 'qfn') {
      svgEl('rect', { class: 'body', x: x - 22, y: y - 22, width: 44, height: 44, rx: 3, fill: '#1b1c1f', stroke: 'transparent' }, g);
      for (let i = 0; i < 9; i++) {
        const o = -16 + i * 4;
        svgEl('rect', { class: 'pad', x: x + o - 1, y: y - 27, width: 2, height: 4, fill: '#c8a65a' }, g);
        svgEl('rect', { class: 'pad', x: x + o - 1, y: y + 23, width: 2, height: 4, fill: '#c8a65a' }, g);
        svgEl('rect', { class: 'pad', x: x - 27, y: y + o - 1, width: 4, height: 2, fill: '#c8a65a' }, g);
        svgEl('rect', { class: 'pad', x: x + 23, y: y + o - 1, width: 4, height: 2, fill: '#c8a65a' }, g);
      }
      svgEl('circle', { cx: x - 16, cy: y - 16, r: 2, fill: '#555' }, g);
    } else if (kind === 'sot') {
      svgEl('rect', { class: 'body', x: x - 18, y: y - 10, width: 36, height: 20, rx: 2, fill: '#1b1c1f', stroke: 'transparent' }, g);
      svgEl('rect', { class: 'pad', x: x - 14, y: y - 20, width: 28, height: 8, rx: 1, fill: '#c8a65a' }, g);
      for (const dx of [-12, 0, 12]) svgEl('rect', { class: 'pad', x: x + dx - 3, y: y + 12, width: 6, height: 8, rx: 1, fill: '#c8a65a' }, g);
    } else {
      const [w, h, gap] = SIZES[kind];
      const a = rot ? { w: h, h: w } : { w, h };
      svgEl('rect', { class: 'body', x: x - big + 2, y: y - big + 4, width: 2 * big - 4, height: 2 * big - 8, rx: 3, fill: 'transparent', stroke: 'transparent' }, g);
      if (rot) {
        svgEl('rect', { class: 'pad', x: x - a.w / 2, y: y - gap / 2 - a.h, width: a.w, height: a.h, rx: 1, fill: '#c8a65a' }, g);
        svgEl('rect', { class: 'pad', x: x - a.w / 2, y: y + gap / 2, width: a.w, height: a.h, rx: 1, fill: '#c8a65a' }, g);
      } else {
        svgEl('rect', { class: 'pad', x: x - gap / 2 - a.w, y: y - a.h / 2, width: a.w, height: a.h, rx: 1, fill: '#c8a65a' }, g);
        svgEl('rect', { class: 'pad', x: x + gap / 2, y: y - a.h / 2, width: a.w, height: a.h, rx: 1, fill: '#c8a65a' }, g);
      }
    }
    svgEl('circle', { class: 'ring', cx: x, cy: y, r: big - 2 }, g);
    const title = svgEl('title', {}, g);
    title.textContent = `${ref} · ${bag}`;
    g.addEventListener('click', () => pick(bag));
    partEls.set(ref, g);
  }

  // 料袋列表
  const list = $('[data-bags]');
  const qr = '<svg viewBox="0 0 7 7" width="24" height="24" aria-hidden="true"><path fill="#1b1c1f" d="M0 0h3v3H0zM4 0h3v3H4zM0 4h3v3H0zM4 4h1v1H4zM6 4h1v1H6zM5 5h1v1H5zM4 6h1v1H4zM6 6h1v1H6z"/><path fill="#fff" d="M1 1h1v1H1zM5 1h1v1H5zM1 5h1v1H1z"/></svg>';
  const bagBtns = new Map();
  for (const b of BAGS) {
    const n = PARTS.filter((p) => p[1] === b.id).length;
    const el = document.createElement('button');
    el.className = 'bag';
    el.setAttribute('role', 'listitem');
    el.innerHTML = `<span class="bag-qr">${qr}</span><span><b>${b.id}</b><small>${b.name} · ${b.pkg}</small></span><span class="bag-n">${n} 个</span>`;
    el.addEventListener('click', () => pick(b.id));
    list.appendChild(el);
    bagBtns.set(b.id, el);
  }

  const total = PARTS.length;
  const title = $('[data-sel-title]');
  const sub = $('[data-sel-sub]');
  const refsBox = $('[data-refs]');
  const doneBtn = $('[data-done]');

  function render() {
    const refs = PARTS.filter((p) => p[1] === sel).map((p) => p[0]);
    for (const [ref, bag] of PARTS) {
      const g = partEls.get(ref);
      g.classList.toggle('is-done', done.has(ref));
      g.classList.toggle('is-on', bag === sel && !done.has(ref));
    }
    for (const b of BAGS) {
      const el = bagBtns.get(b.id);
      const all = PARTS.filter((p) => p[1] === b.id).every((p) => done.has(p[0]));
      el.classList.toggle('is-on', b.id === sel);
      el.classList.toggle('is-done', all);
      el.querySelector('.bag-n').textContent = all ? '焊好了' : `${PARTS.filter((p) => p[1] === b.id).length} 个`;
    }
    const b = BAGS.find((x) => x.id === sel);
    if (b) {
      const left = refs.filter((r) => !done.has(r)).length;
      title.textContent = `${b.id} · ${b.name}`;
      sub.textContent = left ? `焊到 ${refs.length} 个位置${left < refs.length ? `，还剩 ${left} 个` : ''}` : `${refs.length} 个位置都焊好了`;
      refsBox.innerHTML = refs.map((r) => `<span class="${done.has(r) ? 'is-done' : ''}">${done.has(r) ? '✓ ' : ''}${r}</span>`).join('');
      doneBtn.disabled = !left;
      doneBtn.textContent = left ? '焊好了' : '已焊好';
    }
    $('[data-prog-text]').textContent = `已焊 ${done.size} / ${total}`;
    $('[data-prog-bar]').style.width = `${(done.size / total) * 100}%`;
  }

  function pick(id) {
    sel = id;
    render();
  }

  doneBtn.addEventListener('click', () => {
    for (const p of PARTS) if (p[1] === sel) done.add(p[0]);
    render();
    // 全部焊完：过一会儿重置，方便再玩一次
    if (done.size === total) {
      sub.textContent = '整块板都焊好了！过一会儿重新开始';
      setTimeout(() => {
        done.clear();
        pick(BAGS[0].id);
      }, 2600);
      return;
    }
    // 自动跳到下一袋没焊完的
    const next = BAGS.find((b) => PARTS.some((p) => p[1] === b.id && !done.has(p[0])));
    if (next) setTimeout(() => pick(next.id), 700);
  });

  pick(BAGS[0].id);
}
