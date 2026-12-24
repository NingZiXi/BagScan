// 首页“要焊的板子”图示：左边三张纸（Gerber / 坐标文件 / BOM）放没放进来，
// 右边一块小板子跟着长出来——有 Gerber 出板子和焊盘，有坐标文件器件落到焊盘上，有 BOM 挂上 C 编号。
// 哪张还缺一眼就看得到，缺了会少什么也看得到。状态和文字沿用 ImportSlots 的 Slot。
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import type { Kind, Slot, SlotState } from './ImportSlots';

export type { Kind };

const title = (k: Kind) => (k === 'gerber' ? 'Gerber' : k === 'cpl' ? t('坐标文件') : 'BOM');
/** 这样文件给板子带来什么（没放时显示） */
const gives = (k: Kind) => (k === 'gerber' ? t('板子外形和焊盘') : k === 'cpl' ? t('每个器件焊在哪') : t('型号和 C 编号'));
const filled = (s: SlotState) => s === 'have' || s === 'new';

/** 三张纸上画的内容 */
export function SheetArt({ kind }: { kind: Kind }) {
  if (kind === 'gerber')
    return (
      <g class="sa-gerber">
        <rect x="11" y="18" width="26" height="20" rx="3" class="sa-l1" />
        <rect x="15" y="24" width="26" height="20" rx="3" class="sa-l2" />
        <rect x="19" y="30" width="26" height="20" rx="3" class="sa-l3" />
        <path d="M23 40h8l4-4h6" class="sa-trace" />
        <circle cx="23" cy="40" r="1.6" class="sa-dot" />
      </g>
    );
  if (kind === 'cpl')
    return (
      <g class="sa-cpl">
        <path d="M12 52V20M12 52h32" class="sa-axis" />
        <path d="M12 42h32M12 32h32M22 52V20M32 52V20" class="sa-grid" />
        {[
          [22, 42],
          [32, 32],
          [40, 46],
        ].map(([x, y]) => (
          <g key={`${x}${y}`} class="sa-pt">
            <circle cx={x} cy={y} r="3" />
            <path d={`M${x - 5} ${y}h10M${x} ${y - 5}v10`} />
          </g>
        ))}
      </g>
    );
  return (
    <g class="sa-bom">
      {[20, 28, 36, 44].map((y, i) => (
        <g key={y} class={i === 1 ? 'is-hi' : undefined}>
          <rect x="11" y={y - 3} width="34" height="6" rx="1.5" class="sa-row" />
          <rect x="13" y={y - 1.5} width="7" height="3" rx="1" class="sa-cell" />
          <path d={`M23 ${y}h${i === 1 ? 14 : 18 - i * 2}`} class="sa-txt" />
        </g>
      ))}
      <path d="M11 52h20" class="sa-txt" />
    </g>
  );
}

/** 一张生产文件：空位（虚线）→ 放进来（实心 + 勾） */
function Sheet({ s, onPick, target, canPick }: { s: Slot; onPick?: (k: Kind) => void; target?: boolean; canPick?: boolean }) {
  const label =
    s.detail ?? (s.state === 'maybe' ? t('松开后识别') : s.state === 'optional' ? t('坐标文件里有 C 编号，可以不要') : s.state === 'have' || s.state === 'new' ? gives(s.kind) : s.state === 'missing' || s.state === 'need' ? gives(s.kind) : gives(s.kind));
  const pick = onPick && canPick !== false && s.state !== 'have' && s.state !== 'new' && s.state !== 'maybe';
  const Tag = pick ? 'button' : 'div';
  const chip = s.state === 'have' ? t('已放入') : s.state === 'new' ? t('放入') : s.state === 'maybe' ? t('可能有') : s.state === 'optional' ? t('可不要') : t('还缺');
  return (
    <Tag
      class={`kit-sheet is-${s.state}${pick ? ' is-pick' : ''}${target ? ' is-target' : ''}`}
      {...(pick ? { type: 'button' as const, onClick: () => onPick?.(s.kind), title: t('点这里选{name}', { name: title(s.kind) }) } : {})}
    >
      <span class="ks-paper">
        <svg viewBox="0 0 56 68" aria-hidden="true">
          <path d="M6 3h33l11 11v51H6z" class="ks-page" />
          <path d="M39 3v11h11" class="ks-fold" />
          <SheetArt kind={s.kind} />
        </svg>
        <i class="ks-badge" aria-hidden="true">
          {filled(s.state) ? <Icon name="check" size={11} /> : s.state === 'missing' ? <Icon name="alert" size={11} /> : <Icon name="plus" size={11} />}
        </i>
      </span>
      <b>{title(s.kind)}</b>
      <span class="ks-chip">{chip}</span>
      <small title={label}>{label}</small>
    </Tag>
  );
}

/** 提示动画：光标拖着一张纸，落进第 i 个空位（循环，很慢） */
function DragGhost({ i }: { i: number }) {
  return (
    <svg class="kit-ghost" style={{ '--gi': i }} viewBox="0 0 40 44" aria-hidden="true">
      <g class="kg-paper">
        <path d="M4 2h17l7 7v23H4z" />
        <path d="M21 2v7h7" class="kg-fold" />
        <path d="M9 15h13M9 20h13M9 25h8" class="kg-line" />
      </g>
      <path d="M24 22l0 17 4.5-4.2 3.2 7 3-1.4-3.2-6.8 6.1-.3z" class="kg-cursor" />
    </svg>
  );
}

// 小板子：5 个器件的位置（两焊盘贴片 + 一颗芯片），走线连在焊盘之间
const PARTS = [
  { x: 40, y: 34, w: 18, h: 9, tag: 'C25804' },
  { x: 40, y: 92, w: 18, h: 9 },
  { x: 140, y: 30, w: 9, h: 18, tag: 'C1525' },
  { x: 154, y: 86, w: 18, h: 9 },
  { x: 92, y: 54, w: 30, h: 30, chip: true, tag: 'C8734' },
];

function MiniBoard({ gerber, cpl, bom }: { gerber: boolean; cpl: boolean; bom: boolean }) {
  return (
    <svg class={`kit-board${gerber ? ' has-gerber' : ''}${cpl ? ' has-cpl' : ''}${bom ? ' has-bom' : ''}`} viewBox="0 0 200 132" aria-hidden="true">
      <rect x="6" y="6" width="188" height="120" rx="10" class="mb-ghost" />
      <g class="mb-gerber">
        <rect x="6" y="6" width="188" height="120" rx="10" class="mb-board" />
        <path d="M58 38H92M58 96H86V84M149 39H176V86M163 86V70H122M107 54V40H140" class="mb-trace" />
        <g class="mb-pads">
          {PARTS.map((p) =>
            p.chip ? (
              <g key={p.x}>
                {[0, 1, 2, 3].map((i) => (
                  <path key={i} d={`M${p.x - 5} ${p.y + 5 + i * 7}h5M${p.x + p.w} ${p.y + 5 + i * 7}h5M${p.x + 5 + i * 7} ${p.y - 5}v5M${p.x + 5 + i * 7} ${p.y + p.h}v5`} />
                ))}
              </g>
            ) : p.w > p.h ? (
              <g key={p.x + p.y}>
                <rect x={p.x - 2} y={p.y - 1} width="6" height={p.h + 2} rx="1" />
                <rect x={p.x + p.w - 4} y={p.y - 1} width="6" height={p.h + 2} rx="1" />
              </g>
            ) : (
              <g key={p.x + p.y}>
                <rect x={p.x - 1} y={p.y - 2} width={p.w + 2} height="6" rx="1" />
                <rect x={p.x - 1} y={p.y + p.h - 4} width={p.w + 2} height="6" rx="1" />
              </g>
            ),
          )}
        </g>
        <circle cx="20" cy="20" r="4" class="mb-hole" />
        <circle cx="180" cy="112" r="4" class="mb-hole" />
      </g>
      <g class="mb-cpl">
        {PARTS.map((p, i) => (
          <g key={i} class="mb-part" style={{ '--d': `${i * 50}ms` }}>
            <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={p.chip ? 3 : 1.5} />
            {p.chip && <circle cx={p.x + 5} cy={p.y + 5} r="1.6" class="mb-pin1" />}
          </g>
        ))}
      </g>
      <g class="mb-bom">
        {PARTS.filter((p) => p.tag).map((p, i) => (
          <g key={p.tag} class="mb-tag" style={{ '--d': `${i * 70}ms` }}>
            <rect x={p.x + p.w / 2 - 19} y={p.y - 20} width="38" height="13" rx="6.5" />
            <text x={p.x + p.w / 2} y={p.y - 10.6}>
              {p.tag}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
}

/** 生产文件拼板子：三张纸 → 小板子，下面一句还缺什么 */
export function FileKit({
  slots,
  drop,
  onPick,
  onHelp,
  canPick,
}: {
  slots: Slot[];
  drop?: boolean;
  /** 点还缺 / 缺了的那张：打开选文件 */
  onPick?: (k: Kind) => void;
  /** “这三样怎么导出”：参数是还缺的那几样 */
  onHelp?: (missing: Kind[]) => void;
  /** 某张缺的纸能不能点（比如 BOM 没法单独补，就不让点） */
  canPick?: (s: Slot) => boolean;
}) {
  const st = (k: Kind) => slots.find((s) => s.kind === k)!.state;
  const ok = (k: Kind) => filled(st(k));
  const missing = slots.filter((s) => !filled(s.state) && s.state !== 'optional' && s.state !== 'maybe');
  const n = slots.filter((s) => filled(s.state)).length;
  const maybe = slots.some((s) => s.state === 'maybe');
  const line = maybe
    ? n
      ? t('已放入 {n}/3 · 其余的松开后识别', { n })
      : t('松开后识别是哪几样文件')
    : !n
      ? t('Gerber、坐标文件、BOM 三样放齐，就拼成一块能用的板子')
      : !missing.length
        ? drop
          ? t('三样齐了，松开就导入')
          : t('三样齐了')
        : t('已放入 {n}/3 · 还缺 {list}', { n, list: missing.map((s) => title(s.kind)).join(t('、')) });
  const done = !maybe && !missing.length && n > 0;
  // 还有空位：一张小纸被光标拖着落进第一个空位，提示“把文件拖进来”
  const hint = drop ? -1 : slots.findIndex((s) => s.state === 'need' || s.state === 'missing');
  return (
    <div class={`kit${drop ? ' is-drop' : ''}`}>
      <div class="kit-sheets">
        {slots.map((s, i) => (
          <Sheet key={s.kind} s={s} onPick={onPick} canPick={canPick ? canPick(s) : true} target={i === hint} />
        ))}
        {hint >= 0 && <DragGhost i={hint} />}
      </div>
      <svg class={`kit-flow${n ? ' is-on' : ''}`} viewBox="0 0 40 16" aria-hidden="true">
        <path d="M2 8h30" class="kf-line" />
        <path d="M28 3l6 5-6 5" class="kf-head" />
      </svg>
      <div class="kit-result">
        <MiniBoard gerber={ok('gerber')} cpl={ok('cpl')} bom={ok('bom') || st('bom') === 'optional'} />
        <span class={`kit-line${done ? ' is-done' : ''}`} role="status">
          {done ? <Icon name="check" size={13} /> : null}
          {line}
        </span>
        {!drop && (onPick || onHelp) && (
          <small class="kit-hint">
            {onPick && !done && t('点虚线的那张选文件')}
            {onHelp && (
              <button type="button" class="kit-help" onClick={() => onHelp(slots.filter((s) => s.state === 'need' || s.state === 'missing').map((s) => s.kind))}>
                <Icon name="help" size={13} />
                {t('这三样怎么导出？')}
              </button>
            )}
          </small>
        )}
      </div>
    </div>
  );
}
