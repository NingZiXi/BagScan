import type { ComponentChildren, JSX } from 'preact';
import { t } from '../lib/i18n';
/**
 * 首页两种取料方式的小动画：用画面讲清楚“人要做什么”，不靠大段文字。
 * 纯 SVG + CSS 关键帧（styles.css 里 .ma-*），一轮 9 秒循环；系统开了“减少动态效果”时停在最后一帧。
 * 每段三步，下面的步骤文字跟着画面高亮。
 */

/** 料袋：封口线 + 二维码标签 + 两行字 */
function Bag({ x, y, w = 34, h = 44, cls = '' }: { x: number; y: number; w?: number; h?: number; cls?: string }) {
  const q = Math.round(w * 0.42);
  return (
    <g class={`ma-bagshape ${cls}`}>
      <rect x={x} y={y} width={w} height={h} rx="3" class="ma-bag-body" />
      <path d={`M${x} ${y + 5}h${w}`} class="ma-bag-seal" />
      <rect x={x + 5} y={y + 10} width={q} height={q} rx="1" class="ma-qr" />
      <rect x={x + 7} y={y + 12} width={q / 3} height={q / 3} class="ma-qr-dot" />
      <rect x={x + 5 + q - q / 3 - 2} y={y + 12} width={q / 3} height={q / 3} class="ma-qr-dot" />
      <rect x={x + 7} y={y + 10 + q - q / 3 - 2} width={q / 3} height={q / 3} class="ma-qr-dot" />
      <path d={`M${x + 8 + q} ${y + 13}h${w - q - 12}M${x + 8 + q} ${y + 19}h${w - q - 16}M${x + 5} ${y + 16 + q}h${w - 12}`} class="ma-bag-text" />
    </g>
  );
}

type Part = { ref: string; x: number; y: number; v?: boolean; kind: 'c' | 'r' };

/** 板上的贴片阻容（以 124×108 的板子为坐标） */
const PARTS: Part[] = [
  { ref: 'C5', x: 16, y: 20, kind: 'c' },
  { ref: 'C6', x: 16, y: 29, kind: 'c' },
  { ref: 'R1', x: 16, y: 38, kind: 'r' },
  { ref: 'R2', x: 16, y: 63, kind: 'r' },
  { ref: 'C9', x: 16, y: 72, kind: 'c' },
  { ref: 'C3', x: 78, y: 30, v: true, kind: 'c' },
  { ref: 'R5', x: 85, y: 30, v: true, kind: 'r' },
  { ref: 'C4', x: 80, y: 70, kind: 'c' },
  { ref: 'R3', x: 80, y: 79, kind: 'r' },
  { ref: 'C27', x: 104, y: 70, kind: 'c' },
  { ref: 'C28', x: 104, y: 79, kind: 'c' },
  { ref: 'R8', x: 104, y: 46, v: true, kind: 'r' },
];

/** 0603 贴片：两端焊锡、中间本体，外面一圈丝印 */
function Smd({ p }: { p: Part }) {
  const rot = p.v ? `rotate(90 ${p.x} ${p.y})` : undefined;
  return (
    <g transform={rot} class={rot ? 'ma-place' : undefined}>
      <rect x={p.x - 6.5} y={p.y - 3.4} width="13" height="6.8" rx=".8" class="ma-silk" />
      <rect x={p.x - 5} y={p.y - 2.2} width="3" height="4.4" class="ma-tin" />
      <rect x={p.x + 2} y={p.y - 2.2} width="3" height="4.4" class="ma-tin" />
      <rect x={p.x - 2} y={p.y - 1.8} width="4" height="3.6" class={p.kind === 'c' ? 'ma-cap' : 'ma-res'} />
    </g>
  );
}

/** QFP 芯片：黑色本体，四边银色引脚，左上角 1 脚圆点 */
function Qfp({ x, y, s }: { x: number; y: number; s: number }) {
  const n = 6;
  const step = (s - 8) / (n - 1);
  const pins: JSX.Element[] = [];
  for (let i = 0; i < n; i++) {
    const o = 4 + i * step - 0.7;
    pins.push(<rect key={`t${i}`} x={x + o} y={y - 3.2} width="1.4" height="3.2" class="ma-pin" />);
    pins.push(<rect key={`b${i}`} x={x + o} y={y + s} width="1.4" height="3.2" class="ma-pin" />);
    pins.push(<rect key={`l${i}`} x={x - 3.2} y={y + o} width="3.2" height="1.4" class="ma-pin" />);
    pins.push(<rect key={`r${i}`} x={x + s} y={y + o} width="3.2" height="1.4" class="ma-pin" />);
  }
  return (
    <g>
      <rect x={x - 5} y={y - 5} width={s + 10} height={s + 10} rx="1" class="ma-silk" />
      {pins}
      <rect x={x} y={y} width={s} height={s} rx="1.2" class="ma-ic" />
      <circle cx={x + 3.5} cy={y + 3.5} r="1.1" class="ma-ic-dot" />
    </g>
  );
}

/**
 * 示意电路板（124×108，用 transform 放到画面里）：阻焊绿、铜环安装孔、走线、QFP 芯片、晶振、SOT 小管子、
 * 一排排针和一些 0603 阻容。hits 里的位号亮起、带脉冲圈。
 */
function Pcb({ hits, label, sets }: { hits?: string[]; label?: string; sets?: { refs: string[]; label: string; cls: string }[] }) {
  const groups = (sets ?? [{ refs: hits ?? [], label: label ?? '', cls: 'ma-hit' }]).filter((g) => g.refs.length);
  return (
    <g>
      <rect x="0" y="0" width="124" height="108" rx="4" class="ma-pcb" />
      {/* 走线（在元件下面） */}
      <path d="M38 40H26l-4-4V24M38 47H28l-6 6v10M56 30V18l6-6h28M70 50h8l4-4V36M64 66v8l6 6h4M46 66v14l4 4h8M84 70h14M22 72v10l6 6h12" class="ma-trace" />
      <path d="M92 18h12l6 6v16M60 84v6M66 84v6" class="ma-trace" />
      {[
        [6, 6],
        [118, 6],
        [6, 102],
        [118, 102],
      ].map(([cx, cy]) => (
        <g key={`${cx}${cy}`}>
          <circle cx={cx} cy={cy} r="3.6" class="ma-ring-cu" />
          <circle cx={cx} cy={cy} r="1.9" class="ma-drill" />
        </g>
      ))}
      {/* 过孔 */}
      {[
        [30, 50],
        [72, 22],
        [94, 58],
        [40, 86],
      ].map(([cx, cy]) => (
        <g key={`v${cx}${cy}`}>
          <circle cx={cx} cy={cy} r="1.6" class="ma-via" />
          <circle cx={cx} cy={cy} r=".7" class="ma-drill" />
        </g>
      ))}
      <Qfp x={38} y={30} s={24} />
      <text x="50" y="24" class="ma-silk-t">
        U1
      </text>
      {/* 晶振 */}
      <rect x="64" y="58" width="12" height="6" rx="3" class="ma-xtal" />
      {/* SOT-23 */}
      <g>
        <rect x="95" y="12" width="1.4" height="2.4" class="ma-pin" />
        <rect x="101" y="12" width="1.4" height="2.4" class="ma-pin" />
        <rect x="98" y="21.6" width="1.4" height="2.4" class="ma-pin" />
        <rect x="93.5" y="14.4" width="10.5" height="7.2" rx=".8" class="ma-ic" />
      </g>
      {/* 排针 */}
      <rect x="27" y="88" width="56" height="12" rx="1" class="ma-silk" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <g key={`j${i}`}>
          <rect x={30.5 + i * 8.6} y="91" width="6" height="6" rx={i ? 3 : 0.6} class="ma-ring-cu" />
          <circle cx={33.5 + i * 8.6} cy="94" r="1.4" class="ma-drill" />
        </g>
      ))}
      <text x="90" y="97" class="ma-silk-t">
        J1
      </text>
      {PARTS.map((p) => (
        <Smd key={p.ref} p={p} />
      ))}
      {groups.map((g) => (
        <g key={g.cls} class={g.cls}>
          {PARTS.filter((p) => g.refs.includes(p.ref)).map((p) => (
            <g key={p.ref}>
              <rect x={p.x - 6.5} y={p.y - 3.4} width="13" height="6.8" rx=".8" class={p.v ? 'ma-silk-on ma-place' : 'ma-silk-on'} transform={p.v ? `rotate(90 ${p.x} ${p.y})` : undefined} />
              <circle cx={p.x} cy={p.y} r="8" class="ma-ring" />
            </g>
          ))}
          <rect x="66" y="-12" width="58" height="16" rx="4" class="ma-tag" />
          <text x="95" y="-1" class="ma-tag-t">
            {g.label}
          </text>
        </g>
      ))}
    </g>
  );
}

/** 扫码焊接：从料盒拿一袋 → 手机扫标签 → 板子上亮出位号 */
export function ScanAnim() {
  return (
    <div class="ma ma-scan">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('从料盒拿出一袋料，用手机扫标签，板子上亮出它要焊的位置')}>
        {/* 料盒 */}
        <path d="M18 104l10-12h84l10 12" class="ma-box-lid" />
        <g class="ma-s-bag">
          <Bag x={50} y={52} w={40} h={52} />
        </g>
        <path d="M18 104h104v36a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4z" class="ma-box" />
        <text x="70" y="128" class="ma-box-t">
          {t('料盒')}
        </text>
        {/* 手机 */}
        <g class="ma-s-phone">
          <rect x="38" y="30" width="64" height="104" rx="10" class="ma-phone" />
          <rect x="44" y="40" width="52" height="84" rx="4" class="ma-screen" />
          <path d="M44 62h52" class="ma-scanline" />
          <g class="ma-s-ok">
            <circle cx="70" cy="82" r="11" class="ma-ok" />
            <path d="M64.5 82l3.8 3.8 7.2-7.6" class="ma-ok-tick" />
          </g>
        </g>
        <path d="M134 82h30m-6-6 6 6-6 6" class="ma-arrow ma-s-arrow" />
        <g transform="translate(184 30)">
          <Pcb hits={['C4', 'C27', 'C28']} label="C4 C27 C28" />
        </g>
      </svg>
      <ol class="ma-steps">
        <li class="ma-cap1">{t('拿一袋')}</li>
        <li class="ma-cap2">{t('扫标签')}</li>
        <li class="ma-cap3">{t('看焊在哪')}</li>
      </ol>
    </div>
  );
}

const TABLE: [number, number][] = [
  [20, 34],
  [58, 34],
  [96, 34],
  [134, 34],
  [20, 88],
  [58, 88],
  [96, 88],
  [134, 88],
];

/** 照片找料：料袋铺开 → 拍照 → 照片上圈出要拿的那袋，板子上标出焊哪 */
export function PhotoAnim() {
  return (
    <div class="ma ma-photo">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('料袋铺在桌上拍一张照片，照片上圈出要拿的那袋，板子上标出焊在哪')}>
        <rect x="10" y="24" width="168" height="118" rx="6" class="ma-table" />
        {TABLE.map(([x, y], i) => (
          <g key={i} class="ma-p-bag" style={{ animationDelay: `${i * 0.12}s` }}>
            <Bag x={x} y={y} w={32} h={44} />
          </g>
        ))}
        {/* 取景框 + 闪光 */}
        <g class="ma-p-vf">
          <path d="M8 40V22h18M162 22h18v18M180 128v18h-18M26 146H8v-18" class="ma-vf" />
        </g>
        <rect x="10" y="24" width="168" height="118" rx="6" class="ma-flash" />
        {/* 圈出要拿的那袋 */}
        <g class="ma-hit">
          <rect x="91" y="83" width="42" height="54" rx="5" class="ma-pick" />
          <rect x="88" y="62" width="48" height="16" rx="4" class="ma-tag" />
          <text x="112" y="73" class="ma-tag-t">
            C1525
          </text>
        </g>
        <path d="M134 104C168 104 176 58 205 56" class="ma-link ma-hit" />
        <g transform="translate(198 36) scale(.9)">
          <Pcb hits={['C5', 'C6']} label="C5 C6" />
        </g>
      </svg>
      <ol class="ma-steps">
        <li class="ma-cap1">{t('料袋铺开')}</li>
        <li class="ma-cap2">{t('拍一张')}</li>
        <li class="ma-cap3">{t('照片上找袋')}</li>
      </ol>
    </div>
  );
}

/** 拍照建库怎么拍：料袋平铺标签朝上 → 手机离桌面 30～40 厘米拍 → 每袋自动认出来 */
export function ShootAnim() {
  return (
    <div class="ma ma-shoot">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('料袋平铺在桌上标签朝上，手机举在桌面上方三四十厘米拍一张，电脑自动认出每一袋')}>
        <g class="sh-side">
          {/* 桌子（侧面看） */}
          <rect x="24" y="118" width="210" height="6" rx="1.5" class="ma-desk" />
          <path d="M34 124v20M224 124v20" class="ma-desk-leg" />
          {[44, 86, 128, 170].map((x, i) => (
            <g key={x} class="sh-flat" style={{ animationDelay: `${i * 0.15}s` }}>
              <rect x={x} y="111" width="36" height="7" rx="1.5" class="ma-bag-body" />
              <rect x={x + 5} y="109" width="12" height="2.4" rx=".6" class="ma-qr" />
            </g>
          ))}
          {/* 镜头视野 */}
          <path d="M129 40 34 110M129 40l95 70" class="sh-cone" />
          <path d="M129 40 34 110h190z" class="sh-flash" />
          {/* 手机（平举，镜头朝下） */}
          <g class="sh-phone">
            <rect x="98" y="30" width="62" height="7" rx="3" class="ma-phone-solid" />
            <rect x="125" y="37" width="8" height="2.5" rx="1" class="ma-ic" />
          </g>
          <g class="sh-dim">
            <path d="M262 40v70M258 44l4-4 4 4M258 106l4 4 4-4" class="ma-dim" />
            <path d="M254 40h16M254 110h16" class="ma-dim" />
            <text x="276" y="72" class="ma-dim-t">{t('30～40')}</text>
            <text x="276" y="84" class="ma-dim-t">{t('厘米')}</text>
          </g>
        </g>
        {/* 拍出来的照片：每袋的二维码都框上了 */}
        <g class="sh-res">
          <rect x="62" y="12" width="196" height="128" rx="6" class="ma-photo-frame" />
          {TABLE.map(([x, y], i) => (
            <g key={i}>
              <Bag x={x + 62} y={y - 6} w={32} h={44} />
              <rect x={x + 62 + 3} y={y - 6 + 8} width="17.4" height="17.4" rx="2" class="sh-ok" style={{ animationDelay: `${i * 0.12}s` }} />
            </g>
          ))}
          <rect x="196" y="4" width="70" height="16" rx="4" class="ma-tag-ok" />
          <text x="231" y="15" class="ma-tag-t">
            {t('认出 {n} 袋', { n: 8 })}
          </text>
        </g>
      </svg>
      <ol class="ma-steps">
        <li class="ma-cap1">{t('平铺，标签朝上')}</li>
        <li class="ma-cap2">{t('离桌 30～40 厘米')}</li>
        <li class="ma-cap3">{t('自动认出每一袋')}</li>
      </ol>
    </div>
  );
}

/** 扫码焊接的三种扫法轮流演示：扫码枪 → 手机 → 输入 C 编号，每次板子上亮出对应位号 */
export function ScanWaysAnim() {
  return (
    <div class="ma ma-ways">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('三种扫法：USB 扫码枪扫标签、手机拍标签、手动输入 C 编号，板子上都会亮出要焊的位置')}>
        <Bag x={74} y={34} w={46} h={60} />
        <text x="97" y="86" class="ma-bag-c">
          C1525
        </text>
        {/* 扫码枪 */}
        <g class="sw-a">
          <path d="M8 40h42a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H32l-5 20a3 3 0 0 1-3 2h-7a2 2 0 0 1-2-2.4L19 56h-7a4 4 0 0 1-4-4z" class="ma-gun" />
          <path d="M54 44 80 50v14L54 52z" class="sw-beam" />
        </g>
        {/* 手机 */}
        <g class="sw-b">
          <rect x="64" y="22" width="66" height="90" rx="10" class="ma-phone" />
          <path d="M70 46h54" class="sw-scan" />
        </g>
        {/* 输入框 */}
        <g class="sw-c">
          <rect x="22" y="112" width="148" height="24" rx="5" class="ma-input" />
          <clipPath id="sw-typing">
            <rect x="30" y="114" width="0" height="20" class="sw-type" />
          </clipPath>
          <text x="32" y="128" class="ma-input-t" clip-path="url(#sw-typing)">
            C1525
          </text>
          <path d="M150 118v12" class="sw-enter" />
          <text x="156" y="128" class="ma-key">
            ⏎
          </text>
        </g>
        <g transform="translate(186 30)">
          <Pcb
            sets={[
              { refs: ['C5', 'C6'], label: 'C5 C6', cls: 'sw-hit-a' },
              { refs: ['C5', 'C6'], label: 'C5 C6', cls: 'sw-hit-b' },
              { refs: ['C5', 'C6'], label: 'C5 C6', cls: 'sw-hit-c' },
            ]}
          />
        </g>
      </svg>
      <ol class="ma-steps">
        <li class="sw-cap1">{t('扫码枪')}</li>
        <li class="sw-cap2">{t('手机拍')}</li>
        <li class="sw-cap3">{t('输 C 编号')}</li>
      </ol>
    </div>
  );
}

/** 连接手机：同一个 Wi-Fi → 手机扫电脑上的二维码 → 手机上就能用 */
export function PhoneLinkAnim() {
  return (
    <div class="ma ma-pair">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('手机和电脑连同一个 Wi-Fi，用手机扫电脑屏幕上的二维码，手机上就打开了 BagScan')}>
        {/* 笔记本 */}
        <rect x="28" y="20" width="136" height="88" rx="5" class="ma-laptop" />
        <path d="M14 114h164l-8 8H22z" class="ma-laptop-base" />
        <g>
          <rect x="72" y="36" width="48" height="48" rx="2" class="ma-qr" />
          {[
            [76, 40],
            [104, 40],
            [76, 68],
          ].map(([x, y]) => (
            <g key={`${x}${y}`}>
              <rect x={x} y={y} width="12" height="12" class="ma-qr-dot" />
              <rect x={x + 3} y={y + 3} width="6" height="6" class="ma-qr" />
            </g>
          ))}
          {[
            [94, 44],
            [92, 56],
            [100, 62],
            [108, 58],
            [106, 70],
            [96, 74],
            [112, 76],
            [92, 78],
          ].map(([x, y]) => (
            <rect key={`d${x}${y}`} x={x} y={y} width="4" height="4" class="ma-qr-dot" />
          ))}
        </g>
        {/* Wi-Fi */}
        <g class="pl-wifi">
          <path d="M196 40a20 20 0 0 1 28 0M201 46a12 12 0 0 1 18 0" class="ma-wifi" />
          <circle cx="210" cy="52" r="2.2" class="ma-wifi-dot" />
        </g>
        {/* 手机 */}
        <g class="pl-phone">
          <rect x="236" y="26" width="58" height="104" rx="10" class="ma-phone-body" />
          <rect x="242" y="36" width="46" height="84" rx="4" class="ma-screen" />
          <path d="M242 52h46" class="pl-scan" />
          <g class="pl-ui">
            <rect x="246" y="42" width="38" height="22" rx="4" class="ma-ui-main" />
            <rect x="246" y="68" width="18" height="16" rx="3" class="ma-ui-tile" />
            <rect x="266" y="68" width="18" height="16" rx="3" class="ma-ui-tile" />
            <circle cx="265" cy="102" r="8" class="ma-ok" />
            <path d="M261 102l3 3 5.5-6" class="ma-ok-tick" />
          </g>
        </g>
      </svg>
      <ol class="ma-steps">
        <li class="ma-cap1">{t('连同一个 Wi-Fi')}</li>
        <li class="ma-cap2">{t('扫电脑上的二维码')}</li>
        <li class="ma-cap3">{t('手机上就能用')}</li>
      </ol>
    </div>
  );
}

// ---------------- 手机上的引导小动画（代替大段说明文字） ----------------
// 时间轴和上面一样：9 秒一轮，三步分别在 0–16%、19–42%、45–94%。
// 通用的出现方式见 styles.css：.ma-in1/2/3（第几步出现并保持到结尾）、.ma-only1/2（只在那一步出现）、.ma-tap（第 2 步的点击波纹）。

/** 迷你手机：外框 + 屏幕，children 画在屏幕里（屏幕左上角是 x+5, y+10） */
function MiniPhone({ x, y, w = 58, h = 104, children }: { x: number; y: number; w?: number; h?: number; children?: ComponentChildren }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="10" class="ma-phone-body" />
      <rect x={x + 5} y={y + 10} width={w - 10} height={h - 20} rx="4" class="ma-screen" />
      {children}
    </g>
  );
}

/** 笔记本：屏幕 + 底座，children 画在屏幕里 */
function Laptop({ x, y, w = 140, h = 90, children }: { x: number; y: number; w?: number; h?: number; children?: ComponentChildren }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="5" class="ma-laptop" />
      <path d={`M${x - 12} ${y + h + 6}h${w + 24}l-8 8H${x - 4}z`} class="ma-laptop-base" />
      {children}
    </g>
  );
}

/** 读取 PCB：电脑上的 EDA（嘉立创 / KiCad）打开要焊的 PCB → 手机点“读取” → 位号都读进来 */
export function ReadPcbAnim() {
  return (
    <div class="ma ma-read">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('电脑上的 EDA 打开要焊的 PCB，手机上点读取，板子的位号就都读进来了')}>
        <Laptop x={22} y={18}>
          <rect x="27" y="23" width="130" height="9" rx="2" class="ma-ui-tile" />
          <text x="32" y="30.5" class="ma-mini-t">{t('PCB 编辑器')}</text>
          {/* transform 放外层：CSS 动画的 transform 会盖掉 SVG 的 transform 属性 */}
          <g transform="translate(60 38) scale(.52)" class="ma-place">
            <g class="ma-in1">
              <Pcb />
            </g>
          </g>
        </Laptop>
        {/* 数据从电脑流到手机 */}
        <path d="M174 64h44m-6-6 6 6-6 6" class="ma-arrow ma-in3" />
        <MiniPhone x={238} y={22}>
          <rect x="248" y="38" width="38" height="14" rx="4" class="ma-ui-main" />
          <text x="267" y="48" class="ma-btn-t">{t('读取')}</text>
          <circle cx="267" cy="45" r="12" class="ma-tap" />
          {['U1', 'C5 C6', 'R1 R2', 'C27'].map((row, i) => (
            <g key={row} class="ma-in3" style={{ animationDelay: `${i * 0.18}s` }}>
              <rect x="248" y={60 + i * 14} width="38" height="10" rx="2" class="ma-row" />
              <text x="252" y={67.5 + i * 14} class="ma-row-t">{row}</text>
            </g>
          ))}
        </MiniPhone>
      </svg>
      <ol class="ma-steps">
        <li class="ma-cap1">{t('电脑打开 PCB')}</li>
        <li class="ma-cap2">{t('点“读取”')}</li>
        <li class="ma-cap3">{t('位号都读进来')}</li>
      </ol>
    </div>
  );
}

/** 料袋对上位号：拍料袋 → 认出 C 编号 → 板子上亮出用这袋料的位号 */
export function MatchAnim() {
  return (
    <div class="ma ma-match">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('拍一袋料，电脑认出它的 C 编号，自动在板子上找到用这袋料的位号')}>
        <Bag x={44} y={44} w={60} h={78} />
        {/* 第 1 步：取景框 */}
        <path d="M34 50V36h14M100 36h14v14M114 116v14h-14M48 130H34v-14" class="ma-vf ma-only1" />
        {/* 第 2 步：认出编号 */}
        <g class="ma-in2">
          <rect x="47" y="52" width="27" height="27" rx="2" class="sh-ok-still" />
          <rect x="44" y="20" width="60" height="16" rx="4" class="ma-tag" />
          <text x="74" y="31" class="ma-tag-t">C1525</text>
        </g>
        <path d="M120 84C150 84 160 60 190 60" class="ma-link ma-in3" />
        <g transform="translate(186 30)">
          <Pcb hits={['C5', 'C6']} label="C5 C6" />
        </g>
      </svg>
      <ol class="ma-steps">
        <li class="ma-cap1">{t('拍料袋')}</li>
        <li class="ma-cap2">{t('认出 C 编号')}</li>
        <li class="ma-cap3">{t('对上板子位号')}</li>
      </ol>
    </div>
  );
}

/** 电脑在旁边：手机扫一袋 → 发给电脑 → 电脑上标出焊在哪 */
export function CompanionAnim() {
  return (
    <div class="ma ma-comp">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('手机扫一袋料，结果发给旁边的电脑，电脑屏幕上标出这袋焊在哪')}>
        <MiniPhone x={14} y={26} w={58} h={100}>
          {/* 手机屏幕里拍到的标签 */}
          <rect x="24" y="44" width="38" height="50" rx="3" class="ma-bag-body" />
          <rect x="29" y="52" width="16" height="16" rx="1" class="ma-qr" />
          <path d="M48 55h10M48 61h7M29 74h26" class="ma-bag-text" />
          <path d="M19 44h48" class="ma-scanline cp-scan" />
          <g class="cp-ok">
            <circle cx="43" cy="76" r="10" class="ma-ok" />
            <path d="M38 76l3.4 3.4 6.4-6.8" class="ma-ok-tick" />
          </g>
        </MiniPhone>
        {/* 发给电脑 */}
        <g class="ma-in2">
          <path d="M84 74h52" class="cp-path" />
          {[0, 1, 2].map((i) => (
            <circle key={i} cx="86" cy="74" r="3" class="cp-dot" style={{ animationDelay: `${i * 0.25}s` }} />
          ))}
        </g>
        <Laptop x={154} y={20} w={150} h={96}>
          <g transform="translate(184 33) scale(.74)" class="ma-place">
            <Pcb hits={['C4', 'C27', 'C28']} label="C4 C27 C28" />
          </g>
        </Laptop>
      </svg>
      <ol class="ma-steps">
        <li class="ma-cap1">{t('手机扫一袋')}</li>
        <li class="ma-cap2">{t('发给电脑')}</li>
        <li class="ma-cap3">{t('电脑上看焊哪')}</li>
      </ol>
    </div>
  );
}

/** 补拍标签：照片上红框那袋没读出来 → 手机对准它的标签近拍 → 自动补进库 */
export function RetakeAnim() {
  return (
    <div class="ma ma-retake">
      <svg viewBox="0 0 320 150" role="img" aria-label={t('照片上红框标出的那袋没读出来，找到它，用手机对准标签近拍一张，就自动补进料袋库')}>
        <rect x="10" y="20" width="200" height="124" rx="6" class="ma-table" />
        {TABLE.map(([x, y], i) => (
          <Bag key={i} x={x + 6} y={y - 4} w={32} h={44} />
        ))}
        {/* 没读出来的那袋：红色虚线框 → 补上后变绿 */}
        <rect x="98" y="80" width="40" height="52" rx="4" class="rt-red" />
        <g class="ma-in3">
          <rect x="98" y="80" width="40" height="52" rx="4" class="rt-green" />
          <rect x="88" y="60" width="60" height="16" rx="4" class="ma-tag-ok" />
          <text x="118" y="71" class="ma-tag-t">{t('补上了')}</text>
        </g>
        {/* 手机：从右边移过来对准那袋 */}
        <g class="rt-phone">
          <MiniPhone x={226} y={24} w={70} h={112}>
            <rect x="243" y="50" width="36" height="48" rx="3" class="ma-bag-body" />
            <rect x="248" y="58" width="15" height="15" rx="1" class="ma-qr" />
            <path d="M236 44v-8h8M286 36h8v8M294 100v8h-8M244 108h-8v-8" class="ma-vf" />
            <circle cx="261" cy="118" r="5" class="ma-shutter" />
          </MiniPhone>
        </g>
      </svg>
      <ol class="ma-steps">
        <li class="ma-cap1">{t('找到红框那袋')}</li>
        <li class="ma-cap2">{t('对准标签拍')}</li>
        <li class="ma-cap3">{t('自动补进库')}</li>
      </ol>
    </div>
  );
}
