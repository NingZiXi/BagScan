import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Bag, Board, Inventory, Match, Session } from '@schema/types';
import { refKey } from '../lib/kicadPcb';
import { bagSpec, matchBoard, type RefMatch, type Status } from '../lib/match';
import { formatValue, packageFromFootprint } from '../lib/parts';
import { boardHost, locateTitle, type Host } from '../lib/host';
import type { BoardArt } from '../lib/boardArt';
import type { BoardImport } from './useBoardImport';
import { BoardImportButtons, EdaDocLine } from './HomePage';
import { Icon } from './Icon';
import { PhotoAnim } from './ModeAnim';
import { ask } from './Dialogs';
import { t } from '../lib/i18n';

interface Props {
  inv: Inventory;
  board: Board | null;
  art?: BoardArt | null;
  session: Session;
  onSession: (s: Session) => void;
  onLocate: (bagId: string) => void;
  /** 去“取料焊接” */
  onGoWork: () => void;
  /** 去“拍照建库” */
  onGoInventory: () => void;
  bi: BoardImport;
}

interface Group {
  key: string;
  status: Status;
  rows: RefMatch[];
  bag?: Bag;
}

const STATUS_LABEL: Record<Status, string> = { matched: '已匹配', review: '待确认', missing: '缺料', dnp: '不贴' }; // i18n-ignore
const ORDER: Status[] = ['review', 'missing', 'matched', 'dnp'];
/** 每一类的分组标题下的一句话：告诉用户这类要不要管、怎么管 */
const STATUS_HINT: Record<Status, string> = {
  review: '有推荐的料袋，看一眼规格对不对再采用', // i18n-ignore
  missing: '料袋库里没找到：拍了再来，或用“改为…”手动指定', // i18n-ignore
  matched: '已经对上，不用管', // i18n-ignore
  dnp: '板子上标了不贴', // i18n-ignore
};

export function BoardPage({ inv, board, session, onSession, onLocate, onGoWork, onGoInventory, bi }: Props) {
  const [filter, setFilter] = useState<Status | 'all'>('all');

  const eh = boardHost(board);
  const matches = useMemo(() => (board ? matchBoard(board, inv.bags, session.matches) : []), [board, inv.bags, session.matches]);
  const bagById = useMemo(() => new Map(inv.bags.map((b) => [b.id, b])), [inv.bags]);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const m of matches) {
      const c = m.comp;
      const key =
        m.status === 'matched'
          ? `m:${m.bag}`
          : `${m.status}:${c.value ?? ''}|${packageFromFootprint(c.footprint) ?? c.footprint ?? ''}|${c.mpn ?? ''}|${c.lcsc ?? ''}`;
      const g = map.get(key) ?? { key, status: m.status, rows: [], bag: m.bag ? bagById.get(m.bag) : undefined };
      g.rows.push(m);
      map.set(key, g);
    }
    const list = [...map.values()];
    list.forEach((g) => g.rows.sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref))));
    list.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || refKey(a.rows[0].ref).localeCompare(refKey(b.rows[0].ref)));
    return list;
  }, [matches, bagById]);

  const count = (s: Status) => matches.filter((m) => m.status === s).length;
  // 筛选的那类全处理完了（比如“待确认”全部采用）→ 自动回到“全部”，不留一片空白
  useEffect(() => {
    if (filter !== 'all' && !count(filter)) setFilter('all');
  });

  /** 待确认里每组的首选候选，一次全部采用 */
  const reviewGroups = groups.filter((g) => g.status === 'review' && g.rows[0].candidates[0]);
  const adoptAll = async () => {
    const pick = new Map<string, { bag: string; substitute: boolean; reason: string }>();
    reviewGroups.forEach((g) => g.rows.forEach((r) => pick.set(r.ref, g.rows[0].candidates[0])));
    const subs = reviewGroups.filter((g) => g.rows[0].candidates[0].substitute).length;
    const ok = await ask({
      title: t('{n} 组（{refs} 个位号）都用推荐的料袋？', { n: reviewGroups.length, refs: pick.size }),
      body: (
        <>
          {subs > 0 && <p>{t('其中 {n} 组是替代料（参数相近但不完全一样），建议先筛“待确认”看一眼。', { n: subs })}</p>}
          <p>{t('之后可以逐组撤销。')}</p>
        </>
      ),
      ok: t('全部采用'),
    });
    if (!ok) return;
    setOverrides([...pick.keys()], (ref) => {
      const c = pick.get(ref)!;
      return { ref, bag: c.bag, method: 'manual', confirmed: true, substitute: c.substitute, note: c.reason };
    });
  };

  const setOverrides = (refs: string[], make: (ref: string) => Match | null) => {
    const keep = session.matches.filter((m) => !refs.includes(m.ref));
    const add = refs.map(make).filter((m): m is Match => !!m);
    onSession({ ...session, matches: [...keep, ...add] });
  };

  return (
    <div class="board-page">
      <div class="board-inner">
      <header class="board-head">
        <div class="board-title">
          <h2>{t('核对匹配')}</h2>
          <span class="sub">{t('料袋已经自动对上板子位号，只需要看“待确认”和“缺料”两类。')}</span>
        </div>
        {board && count('matched') > 0 && (
          <button class="primary" onClick={onGoWork} title={t('照片和板子并排：照着照片取料、照着板子焊接')}>
            {t('下一步：取料焊接')} <Icon name="next" />
          </button>
        )}
      </header>

      {bi.error && <div class="error">{bi.error}</div>}
      {board && !inv.bags.length && (
        <div class="placeholder">
          <div class="hero">
            <PhotoAnim />
            <b>{t('料袋库还是空的')}</b>
            <span class="hero-sub">{t('拍照建库后，这里自动把料袋和板子的位号对上')}</span>
            <span class="hero-btns">
              <button class="primary" onClick={onGoInventory}>
                <Icon name="camera" /> {t('去拍照建库')}
              </button>
            </span>
          </div>
        </div>
      )}

      {!board ? (
        <div class="placeholder">
          <Icon name="board" size={36} class="ph-icon" />
          <p>{t('先导入要焊的板子，才能把料袋和位号对上。')}</p>
          <EdaDocLine bi={bi} />
          <BoardImportButtons bi={bi} />
        </div>
      ) : !inv.bags.length ? null : (
        <>
          <div class="chips-row">
          <nav class="chips">
            <button class={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>{t('全部')} {matches.length}</button>
            {ORDER.map((s) => (
              <button key={s} class={`st-${s} ${filter === s ? 'is-active' : ''}`} onClick={() => setFilter(s)} disabled={!count(s)}>
                {t(STATUS_LABEL[s])} {count(s)}
              </button>
            ))}
          </nav>
            {reviewGroups.length > 0 && (
              <button class="soft adopt-all" onClick={adoptAll} title={t('待确认的每组都采用排第一的候选料袋')}>
                <Icon name="check" size={14} /> {t('全部采用推荐（{n} 组）', { n: reviewGroups.length })}
              </button>
            )}
          </div>
          {ORDER.filter((st) => (filter === 'all' || filter === st) && count(st) > 0).map((st) => {
            const list = groups.filter((g) => g.status === st);
            return (
              <section key={st} class={`g-sec st-${st}`}>
                <h3 class="g-sec-h">
                  <span class="dot" />
                  {t(STATUS_LABEL[st])}
                  <span class="n">{t('{n} 个位号', { n: count(st) })} · {t('{n} 组', { n: list.length })}</span>
                  <span class="hint">{t(STATUS_HINT[st])}</span>
                </h3>
                <ul class="groups">
                  {list.map((g) => (
                    <GroupRow key={g.key} g={g} bags={inv.bags} bagById={bagById} session={session} setOverrides={setOverrides} onLocate={onLocate} eh={eh} />
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
      </div>
    </div>
  );
}

function GroupRow({
  g,
  bags,
  bagById,
  session,
  setOverrides,
  onLocate,
  eh,
}: {
  g: Group;
  bags: Bag[];
  bagById: Map<string, Bag>;
  session: Session;
  setOverrides: (refs: string[], make: (ref: string) => Match | null) => void;
  onLocate: (id: string) => void;
  /** 板子是从当前 EDA 读来的：能在画布上选中 */
  eh: Host | null;
}) {
  const first = g.rows[0];
  const c = first.comp;
  const refs = g.rows.map((r) => r.ref);
  const pkg = packageFromFootprint(c.footprint) ?? c.footprint?.split(':').pop();
  const manual = g.rows.some((r) => session.matches.some((m) => m.ref === r.ref));
  const need = g.rows.length;
  const short = g.bag?.qty !== undefined && g.bag.qty < need;
  const top = first.candidates[0];

  const assign = (bagId: string, substitute: boolean, note?: string) =>
    setOverrides(refs, (ref) => ({ ref, bag: bagId, method: 'manual', confirmed: true, substitute, note }));

  // 下拉：候选在前，其余料袋按 C 编号
  const candIds = new Set(first.candidates.map((x) => x.bag));
  const others = bags.filter((b) => !candIds.has(b.id) && b.id !== first.bag).sort((a, b) => (a.lcsc ?? '').localeCompare(b.lcsc ?? ''));

  return (
    <li class={`group st-${g.status}`}>
      <div class="g-refs">
        <b>{refs.join(', ')}</b>
      </div>
      <div class="g-board">
        <div>
          {c.value} {pkg && <span class="muted">· {pkg}</span>}
        </div>
        {(c.mpn || c.lcsc) && <div class="sub">{[c.lcsc, c.mpn].filter(Boolean).join(' · ')}</div>}
      </div>
      <div class="g-bag">
        {g.bag ? (
          <>
            <b>{g.bag.lcsc}</b> {g.bag.mpn}
            <span class={short ? 'warn' : 'muted'}> · {t('袋内 {qty}，需 {need}', { qty: g.bag.qty ?? '?', need })}{short ? t('（不够）') : ''}</span>
            {bagSpec(g.bag) && <span class="muted"> · {formatValue(bagSpec(g.bag)!)}</span>}
            <div class="reason">
              {first.substitute && <span class="badge st-review">{t('替代')}</span>} {first.reason && t(first.reason)}
            </div>
          </>
        ) : (
          <div class="reason">{first.reason && t(first.reason)}</div>
        )}
      </div>
      <div class="g-actions">
        {g.status === 'review' && top && (
          <button class="soft" onClick={() => assign(top.bag, top.substitute, top.reason)} title={t(top.reason)}>
            <Icon name="check" size={14} /> {t('采用 {name}', { name: (() => { const b = bagById.get(top.bag); return b?.lcsc ?? b?.mpn ?? b?.value ?? t('推荐的料袋'); })() })}
          </button>
        )}
        {g.bag && (
          <button class="icon-btn sm" onClick={() => onLocate(g.bag!.id)} title={t('在照片上看这袋')}>
            <Icon name="photo" size={14} />
          </button>
        )}
        {eh && g.rows.some((r) => r.comp.uid) && (
          <button class="icon-btn sm" onClick={() => eh.select(g.rows.map((r) => r.comp.uid!).filter(Boolean), true)} title={locateTitle(eh)}>
            <Icon name="target" size={14} />
          </button>
        )}
        <select
          value=""
          onChange={(e) => {
            const v = (e.target as HTMLSelectElement).value;
            if (v === '__missing') setOverrides(refs, (ref) => ({ ref, bag: '', method: 'manual', note: '人工标记缺料' })); // i18n-ignore 存进会话的数据，显示时再 t()
            else if (v) {
              // 从候选里选的沿用候选自己的判断（规格一致就不算替代）；候选外的一律按替代料提醒
              const cand = first.candidates.find((x) => x.bag === v);
              assign(v, cand ? cand.substitute : true, cand ? cand.reason : '人工指定'); // i18n-ignore 存进会话的数据
            }
          }}
        >
          <option value="">{t('改为…')}</option>
          {first.candidates.length > 0 && (
            <optgroup label={t('候选')}>
              {first.candidates.map((x) => (
                <option key={x.bag} value={x.bag}>
                  {bagById.get(x.bag)?.lcsc} {bagById.get(x.bag)?.mpn} — {t(x.reason)}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={t('全部料袋')}>
            {others.map((b) => (
              <option key={b.id} value={b.id}>
                {b.lcsc} {b.mpn}
              </option>
            ))}
          </optgroup>
          <option value="__missing">{t('标记为缺料')}</option>
        </select>
        {manual && (
          <button class="ghost icon-btn sm" onClick={() => setOverrides(refs, () => null)} title={t('撤销人工决定，恢复自动匹配')}>
            <Icon name="undo" size={14} />
          </button>
        )}
      </div>
    </li>
  );
}
