// 手机独立的页面：扫码焊接；照片找料的三步 拍照建库 / 核对匹配 / 取料焊接
import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { filterPickSide, type LanPreview, type LanTask, type LibBag, type LibState, type PickGroup, type PickState, type SolderState } from '../lib/lan';
import { Icon } from './Icon';
import { bagName, type MatchGroup } from './MSheets';
import { CompanionAnim, MatchAnim, PhotoAnim, ReadPcbAnim, ScanAnim, ShootAnim } from './ModeAnim';

// ---- 建库 ----

export function LibTab({
  lib,
  previews,
  tasks,
  pendingN,
  feed,
  onShoot,
  onAlbum,
  onTasks,
  onPhoto,
  onBag,
}: {
  lib: LibState | null;
  previews: Record<string, LanPreview>;
  tasks: LanTask[];
  pendingN: number;
  /** 最近发给电脑的照片和识别结果 */
  feed: ComponentChildren;
  onShoot: () => void;
  onAlbum: () => void;
  onTasks: () => void;
  onPhoto: (id: string) => void;
  onBag: (b: LibBag) => void;
}) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const bags = lib?.bags ?? [];
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? bags.filter((b) => [b.lcsc, b.mpn, b.spec, b.value, b.package, b.desc, b.note].some((x) => x?.toLowerCase().includes(t))) : bags;
  }, [q, bags]);
  const shown = all || q ? list : list.slice(0, 12);

  return (
    <>
      <section class="m-acts">
        <button class="m-act is-scan" onClick={onShoot}>
          <span class="m-act-ic">
            <Icon name="camera" size={26} />
          </span>
          <b>拍料袋</b>
          <small>标签朝上平铺一桌</small>
        </button>
        <button class="m-act is-shoot" onClick={onAlbum}>
          <span class="m-act-ic">
            <Icon name="photo" size={26} />
          </span>
          <b>从相册选</b>
          <small>已经拍好的照片</small>
        </button>
      </section>

      {tasks.length > 0 && (
        <button class={`m-job${pendingN ? '' : ' is-done'}`} onClick={onTasks}>
          <span class="m-job-ic">
            <Icon name={pendingN ? 'alert' : 'check'} size={20} />
          </span>
          <span class="m-job-t">
            <b>{pendingN ? `${pendingN} 袋标签要补拍` : '标签都补好了'}</b>
            <small>{pendingN ? '电脑没读出这几袋的二维码，点开选一袋拍' : `共 ${tasks.length} 袋，点开可以重拍`}</small>
          </span>
          <Icon name="next" size={18} class="m-go" />
        </button>
      )}

      {feed}

      {lib && lib.photos.length > 0 && (
        <section class="m-card">
          <h3>
            照片 <span class="m-count">{lib.photos.length} 张</span>
          </h3>
          <ul class="m-photos">
            {lib.photos.map((p) => {
              const pv = previews[p.id];
              return (
                <li key={p.id}>
                  <button onClick={() => onPhoto(p.id)}>
                    {pv ? <img src={pv.url} alt="" /> : <span class="m-ph-wait" />}
                    <span class="m-ph-cap">
                      <b>{p.bags} 袋</b>
                      {p.unread > 0 && <em>{p.unread} 没读出</em>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {bags.length > 0 && (
        <section class="m-card">
          <h3>
            料袋库 <span class="m-count">{bags.length} 袋</span>
          </h3>
          {bags.length > 8 && <input class="mx-search" type="search" placeholder="搜 C 编号、型号、规格" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />}
          <ul class="m-rows">
            {shown.map((b) => (
              <li key={b.id}>
                <button class="m-row" onClick={() => onBag(b)}>
                  <span class="m-row-t">
                    <b>
                      {b.lcsc && <code>{b.lcsc}</code>}
                      {bagName(b)}
                    </b>
                    <small>
                      {b.qty !== undefined ? `袋内 ${b.qty}` : '数量未知'}
                      {b.refs ? ` · 对上 ${b.refs} 个位号` : ' · 没用上'}
                      {b.source === 'manual' ? ' · 手动' : ''}
                    </small>
                  </span>
                  <Icon name="edit" size={15} class="m-go" />
                </button>
              </li>
            ))}
            {!shown.length && <p class="m-empty">没有搜到</p>}
          </ul>
          {!all && !q && list.length > shown.length && (
            <button class="ghost m-more" onClick={() => setAll(true)}>
              显示全部 {list.length} 袋
            </button>
          )}
        </section>
      )}

      {lib && !lib.photos.length && !tasks.length && (
        <section class="m-card m-guide">
          <b>先拍料袋建库</b>
          <ShootAnim />
          <p>一张拍 10～20 袋，避开反光。</p>
        </section>
      )}
    </>
  );
}

// ---- 核对 ----

const refsText = (refs: { ref: string }[], n = 6) => refs.slice(0, n).map((r) => r.ref).join(' ') + (refs.length > n ? ` 等 ${refs.length} 个` : '');

export function MatchTab({
  lib,
  pick,
  hasBoard,
  onReview,
  onGroup,
  onAdoptAll,
  onGoLib,
}: {
  lib: LibState | null;
  pick: PickState | null;
  hasBoard: boolean;
  onReview: (key?: string) => void;
  onGroup: (g: MatchGroup) => void;
  onAdoptAll: () => void;
  onGoLib: () => void;
}) {
  const [showOk, setShowOk] = useState(false);
  const [allMiss, setAllMiss] = useState(false);
  const c = lib?.count;
  const reviews = pick?.reviews ?? [];
  const toGroup = (g: PickGroup): MatchGroup => ({ key: g.key, status: g.bag ? 'matched' : 'missing', title: g.title, bag: g.bag, refs: g.refs });
  const missing = (pick?.groups ?? []).filter((g) => g.status === 'missing').map(toGroup);
  const matched = (pick?.groups ?? []).filter((g) => g.bag).map(toGroup);
  const manual = new Set(lib?.manual ?? []);
  const isManual = (g: MatchGroup) => g.refs.some((r) => manual.has(r.ref));

  if (!hasBoard)
    return (
      <section class="m-card m-guide">
        <b>电脑上还没导入板子</b>
        <ReadPcbAnim />
      </section>
    );
  if (lib && !lib.bags.length)
    return (
      <section class="m-card m-guide">
        <b>料袋库还是空的</b>
        <MatchAnim />
        <button class="primary" onClick={onGoLib}>
          <Icon name="camera" size={17} /> 去拍料袋
        </button>
      </section>
    );

  return (
    <>
      {c && (
        <section class="m-stats">
          <div class="is-ok">
            <b>{c.matched}</b>
            <span>已对上</span>
          </div>
          <div class={c.review ? 'is-warn' : ''}>
            <b>{c.review}</b>
            <span>待确认</span>
          </div>
          <div class={c.missing ? 'is-err' : ''}>
            <b>{c.missing}</b>
            <span>缺料</span>
          </div>
        </section>
      )}

      {reviews.length > 0 && (
        <section class="m-card">
          <h3>
            待确认 <span class="m-count">{reviews.length} 组</span>
            <button class="m-h-btn" onClick={onAdoptAll}>
              全部用推荐
            </button>
          </h3>
          <p class="m-sub-hint">自动匹配拿不准：值对上了，但封装、耐压或精度不完全一样。点开看照片上是哪袋再决定。</p>
          <ul class="m-rows">
            {reviews.map((g) => (
              <li key={g.key}>
                <button class="m-row" onClick={() => onReview(g.key)}>
                  <span class="m-dot is-warn" />
                  <span class="m-row-t">
                    <b>{g.title}</b>
                    <small>
                      {refsText(g.refs)} · 推荐 {g.cands[0]?.lcsc ?? g.cands[0]?.spec ?? '—'}
                    </small>
                  </span>
                  <Icon name="next" size={16} class="m-go" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {matched.length > 0 && (
        <section class="m-card">
          <h3>
            已对上 <span class="m-count">{matched.length} 袋</span>
            <button class="m-h-btn" onClick={() => setShowOk(!showOk)}>
              {showOk ? '收起' : '展开'}
            </button>
          </h3>
          {showOk ? (
            <ul class="m-rows">
              {matched.map((g) => {
                const b = lib?.bags.find((x) => x.id === g.bag);
                return (
                  <li key={g.key}>
                    <button class="m-row" onClick={() => onGroup(g)}>
                      <span class="m-dot is-ok" />
                      <span class="m-row-t">
                        <b>
                          {g.title}
                          {isManual(g) && <em>手动</em>}
                        </b>
                        <small>
                          {b?.lcsc ? `${b.lcsc} · ` : ''}
                          {refsText(g.refs)}
                        </small>
                      </span>
                      <Icon name="next" size={16} class="m-go" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p class="m-sub-hint">对错了可以展开，点一袋改用别的袋。</p>
          )}
        </section>
      )}
      {missing.length > 0 && (
        <section class="m-card">
          <h3>
            缺料 <span class="m-count">{missing.length} 种</span>
          </h3>
          <p class="m-sub-hint">料袋库里没有这些料。手头有的话点开拍一下加进库；没有的话要去买，或者先不焊。</p>
          <ul class="m-rows">
            {(allMiss ? missing : missing.slice(0, 8)).map((g) => (
              <li key={g.key}>
                <button class="m-row" onClick={() => onGroup(g)}>
                  <span class="m-dot is-err" />
                  <span class="m-row-t">
                    <b>
                      {g.title}
                      {isManual(g) && <em>手动</em>}
                    </b>
                    <small>{refsText(g.refs)}</small>
                  </span>
                  <Icon name="next" size={16} class="m-go" />
                </button>
              </li>
            ))}
          </ul>
          {!allMiss && missing.length > 8 && (
            <button class="ghost m-more" onClick={() => setAllMiss(true)}>
              显示全部 {missing.length} 种
            </button>
          )}
        </section>
      )}

    </>
  );
}

// ---- 扫码焊接（手机独立的另一个工具，和电脑上的“扫码焊接”一样：不用先建库） ----

export function ScanTab({ hasBoard, onScan, onType, onByRef }: { hasBoard: boolean; onScan: () => void; onType: () => void; onByRef: () => void }) {
  return (
    <>
      <section class="m-acts">
        <button class="m-act is-scan" onClick={onScan}>
          <span class="m-act-ic">
            <Icon name="scan" size={26} />
          </span>
          <b>扫一袋</b>
          <small>拍标签，看它焊在哪</small>
        </button>
        <button class="m-act is-shoot" onClick={onByRef} disabled={!hasBoard}>
          <span class="m-act-ic">
            <Icon name="board" size={26} />
          </span>
          <b>按位号焊</b>
          <small>板子图上点着勾</small>
        </button>
      </section>
      <button class="m-type" onClick={onType} disabled={!hasBoard}>
        二维码糊了扫不上？<u>手动输入 C 编号</u>
      </button>
      <section class="m-card m-guide">
        {hasBoard ? (
          <>
            <b>料已经收进料盒时用</b>
            <ScanAnim />
            <p>随手拿一袋，扫标签上的二维码，手机上标出它焊在哪几个位号，焊完点着勾。不用先拍照建库。</p>
          </>
        ) : (
          <>
            <b>电脑上还没导入板子</b>
            <ReadPcbAnim />
          </>
        )}
      </section>
    </>
  );
}

// ---- 照片找料第 3 步：取料焊接 ----

export function PickTab({ pick, hasBoard, onPick, onReset }: { pick: PickState | null; hasBoard: boolean; onPick: (key?: string) => void; onReset: () => void }) {
  // 板子上要焊的全列：对上料袋的在前，没对上料袋的（待确认 / 库里没有，料可能放在别处）在最后
  const groups = pick?.groups ?? [];
  const done = (g: PickGroup) => g.refs.every((r) => r.done);
  const left = groups.filter((g) => !done(g)).length;
  const noBag = groups.filter((g) => !g.bag).length;
  const anyDone = groups.some((g) => g.picked || g.refs.some((r) => r.done));

  return (
    <>
      {groups.length > 0 ? (
        <section class="m-card">
          <h3>
            取料单 <span class="m-count">{left ? `还剩 ${left} 组` : '都焊完了'}</span>
            {left > 0 && (
              <button class="m-h-btn is-go" onClick={() => onPick()}>
                继续 <Icon name="next" size={14} />
              </button>
            )}
          </h3>
          <p class="m-sub-hint">照着照片一袋一袋取，焊完点着勾。点哪组从哪组开始。</p>
          <ul class="m-rows">
            {groups.map((g, i) => {
              const d = done(g);
              const n = g.refs.filter((r) => r.done).length;
              const now = g.key === pick?.focus?.key;
              return (
                <li key={g.key}>
                  <button class={`m-row${d ? ' is-done' : ''}${now ? ' is-now' : ''}`} onClick={() => onPick(g.key)}>
                    <span class="pk-i">{d ? <Icon name="check" size={14} /> : i + 1}</span>
                    <span class="m-row-t">
                      <b>{g.title}</b>
                      <small>
                        {g.skipped && !d ? '已跳过 · ' : ''}
                        {!g.bag ? (g.status === 'review' ? '待确认 · ' : '没对上料袋 · ') : ''}
                        {g.lcsc ? `${g.lcsc} · ` : ''}
                        {d ? `${g.refs.length} 个都焊了` : n ? `焊了 ${n} / ${g.refs.length}` : `焊 ${g.refs.length} 个`}
                        {now && !d ? ' · 正在焊' : ''}
                      </small>
                    </span>
                    <Icon name="next" size={16} class="m-go" />
                  </button>
                </li>
              );
            })}
          </ul>
          {noBag > 0 && <p class="m-sub-hint">最后 {noBag} 组没对上料袋，料可能放在别处，照着规格找来焊；待确认的也可以到第 2 步“核对匹配”确认用哪袋。</p>}
        </section>
      ) : (
        <section class="m-card m-guide">
          <b>{hasBoard ? '还没有取料单' : '电脑上还没导入板子'}</b>
          {hasBoard ? (
            <>
              <PhotoAnim />
              <p>第 1 步拍照建库、第 2 步核对匹配做完，这里按袋列出要焊的位号，照着照片一袋一袋取。</p>
            </>
          ) : (
            <ReadPcbAnim />
          )}
        </section>
      )}

      {anyDone && (
        <button class="ghost m-reset" onClick={onReset}>
          <Icon name="undo" size={15} /> 清空焊接进度，从头焊
        </button>
      )}
    </>
  );
}

// ---- 两种用法 ----

export type PhoneMode = 'pc' | 'solo';

/** 两种用法的名字和说明：首次选择、顶部切换、标题下的小字都用这一份，叫法对得上 */
export const MODES: Record<PhoneMode, { name: string; icon: 'camera' | 'phone'; desc: string }> = {
  pc: { name: '电脑在旁边', icon: 'camera', desc: '手机当相机和扫码枪：拍料袋、扫标签，结果在电脑屏幕上看。' },
  solo: { name: '手机独立', icon: 'phone', desc: '拿着手机走开也能干活：扫码焊接、照片找料都在手机上看、在手机上点。电脑开着别关，识别和匹配还是电脑在算。' },
};

/** 第一次打开：选用法 */
export function ModeChooser({ onPick }: { onPick: (m: PhoneMode) => void }) {
  return (
    <section class="m-choose">
      <h2>手机怎么用？</h2>
      {(['pc', 'solo'] as const).map((m) => (
        <button key={m} class="m-mode-card" onClick={() => onPick(m)}>
          <span class={`m-mc-ic${m === 'solo' ? ' is-solo' : ''}`}>
            <Icon name={MODES[m].icon} size={24} />
          </span>
          <span class="m-mc-t">
            <b>{MODES[m].name}</b>
            <small>{MODES[m].desc}</small>
          </span>
          <Icon name="next" size={18} class="m-go" />
        </button>
      ))}
      <p class="m-sub-hint">随时可以在顶部切换。</p>
    </section>
  );
}

/** 电脑在旁边：手机只管拍，结果看电脑 */
/**
 * 配合电脑时首页的“电脑上正在焊”：电脑开着扫码焊接就是扫到的那袋，开着取料焊接就是当前那组。
 * 位号勾选、换组两边同步，点开在手机上接着焊。
 */
function NowCard({ pick, solder, onPick, onSolder }: { pick: PickState | null; solder: SolderState | null; onPick: (key: string) => void; onSolder: () => void }) {
  const twoSided = (side: 'top' | 'bottom') => pick?.groups.some((g) => g.refs.some((r) => r.layer === side));
  if (pick?.view === 'work' && pick.focus?.key) {
    const side = twoSided('top') && twoSided('bottom') ? pick.focus.side : 'all';
    const g = filterPickSide(pick.groups, side).find((x) => x.key === pick.focus!.key);
    if (g) return <NowRow kind="照片找料" title={g.title} code={g.lcsc} refs={g.refs} side={side} onClick={() => onPick(g.key)} />;
  }
  const cur = pick?.view === 'scan' || !pick?.view ? solder?.current : null;
  if (cur && (cur.refs.length || cur.maybe.length)) {
    const title = cur.spec || cur.mpn || cur.lcsc || '这袋料';
    return <NowRow kind="扫码焊接" title={title} code={cur.lcsc} refs={cur.refs.length ? cur.refs : cur.maybe} side="all" onClick={onSolder} />;
  }
  return null;
}

function NowRow({ kind, title, code, refs, side, onClick }: { kind: string; title: string; code?: string; refs: { ref: string; done: boolean }[]; side: string; onClick: () => void }) {
  const n = refs.filter((r) => r.done).length;
  const all = n === refs.length;
  return (
    <button class={`m-job m-now${all ? ' is-done' : ''}`} onClick={onClick}>
      <span class="m-job-ic">
        <Icon name={all ? 'check' : 'board'} size={20} />
      </span>
      <span class="m-job-t">
        <small>
          电脑上正在焊 · {kind}
          {side === 'top' ? ' · 只看顶面' : side === 'bottom' ? ' · 只看底面' : ''}
        </small>
        <b>
          {code ? `${code} ` : ''}
          {title}
        </b>
        <span class="m-now-refs">
          {refs.map((r) => (
            <i key={r.ref} class={r.done ? 'is-done' : ''}>
              {r.ref}
            </i>
          ))}
        </span>
        <small>{all ? `${refs.length} 个都焊好了` : `焊了 ${n} / ${refs.length}，点开在手机上勾`}</small>
      </span>
      <Icon name="next" size={18} class="m-go" />
    </button>
  );
}

export function CompanionHome({
  tasks,
  pendingN,
  feed,
  pick,
  solder,
  onPick,
  onSolder,
  onScan,
  onType,
  onShoot,
  onAlbum,
  onTasks,
}: {
  pick: PickState | null;
  solder: SolderState | null;
  /** 打开取料焊接，停在这组 */
  onPick: (key: string) => void;
  /** 打开扫码焊接（显示电脑上扫到的那袋） */
  onSolder: () => void;
  tasks: LanTask[];
  pendingN: number;
  feed: ComponentChildren;
  onScan: () => void;
  /** 二维码糊了：手动输入 C 编号 */
  onType: () => void;
  onShoot: () => void;
  onAlbum: () => void;
  onTasks: () => void;
}) {
  return (
    <>
      <NowCard pick={pick} solder={solder} onPick={onPick} onSolder={onSolder} />
      <section class="m-acts">
        <button class="m-act is-scan" onClick={onScan}>
          <span class="m-act-ic">
            <Icon name="scan" size={26} />
          </span>
          <b>扫一袋</b>
          <small>拍标签，电脑上标出它焊在哪</small>
        </button>
        <button class="m-act is-shoot" onClick={onShoot}>
          <span class="m-act-ic">
            <Icon name="camera" size={26} />
          </span>
          <b>拍料袋</b>
          <small>平铺一桌，发给电脑建库</small>
        </button>
      </section>
      <button class="m-type" onClick={onType}>
        二维码糊了扫不上？<u>手动输入 C 编号</u>
      </button>
      <button class="m-line" onClick={onAlbum}>
        <Icon name="photo" size={16} /> 从相册选照片发给电脑
      </button>

      {tasks.length > 0 && (
        <button class={`m-job${pendingN ? '' : ' is-done'}`} onClick={onTasks}>
          <span class="m-job-ic">
            <Icon name={pendingN ? 'alert' : 'check'} size={20} />
          </span>
          <span class="m-job-t">
            <b>{pendingN ? `${pendingN} 袋标签要补拍` : '标签都补好了'}</b>
            <small>{pendingN ? '电脑没读出这几袋的二维码，点开选一袋拍' : `共 ${tasks.length} 袋，点开可以重拍`}</small>
          </span>
          <Icon name="next" size={18} class="m-go" />
        </button>
      )}

      {feed}

      <section class="m-howto">
        <CompanionAnim />
        <p>要拿着手机离开电脑焊，顶部切到“手机独立”。</p>
      </section>
    </>
  );
}
