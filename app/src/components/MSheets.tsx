// 手机工作台的几个二级页：料袋详情 / 编辑、照片管理、一组位号改匹配、从料袋库选一袋
import { useMemo, useState } from 'preact/hooks';
import { sendOp, type LanPreview, type LibBag, type LibState, type PhoneOp } from '../lib/lan';
import { Icon } from './Icon';
import { PhotoLocator, PhotoViewer } from './PhotoLocator';

const send = (k: string, op: PhoneOp) => sendOp(k, op).catch(() => alert('没发出去，确认手机还连着电脑再试一次'));

export const bagName = (b: LibBag) => b.spec ?? b.value ?? b.mpn ?? b.lcsc ?? '料袋';

function SheetHead({ sup, title, onClose }: { sup: string; title: string; onClose: () => void }) {
  return (
    <header class="ts-head">
      <div class="ts-t">
        <span>{sup}</span>
        <b>{title}</b>
      </div>
      <button class="ts-x" onClick={onClose} aria-label="关闭">
        <Icon name="x" size={20} />
      </button>
    </header>
  );
}

/** 照片上框出这袋（没有预览时显示占位） */
function BagPhoto({ preview, box }: { preview?: LanPreview; box?: [number, number, number, number] }) {
  const [zoom, setZoom] = useState(false);
  return (
    <div class="m-task-map">
      {preview ? <PhotoLocator preview={preview} box={box} onClick={() => setZoom(true)} /> : <div class="pk-wait">正在取照片…</div>}
      {preview && (
        <button class="m-task-zoom" onClick={() => setZoom(true)} aria-label="放大看">
          <Icon name="search" size={15} />
        </button>
      )}
      {zoom && preview && <PhotoViewer preview={preview} box={box} onClose={() => setZoom(false)} />}
    </div>
  );
}

// ---- 料袋详情 / 编辑 ----

const FIELDS: { k: 'value' | 'package' | 'lcsc' | 'mpn' | 'desc' | 'note'; label: string; ph: string; qr?: boolean }[] = [
  { k: 'value', label: '规格', ph: '如 49.9k 1%、100nF 50V' },
  { k: 'package', label: '封装', ph: '如 0603、SOT-23-5' },
  { k: 'lcsc', label: 'C 编号', ph: 'C12345', qr: true },
  { k: 'mpn', label: '型号', ph: '厂家料号', qr: true },
  { k: 'desc', label: '描述', ph: '如 贴片电解电容、磁珠' },
  { k: 'note', label: '备注', ph: '' },
];

export function BagSheet({ k, bag, preview, onClose }: { k: string; bag: LibBag; preview?: LanPreview; onClose: () => void }) {
  const [d, setD] = useState({ ...bag, qty: bag.qty === undefined ? '' : String(bag.qty) });
  const qr = bag.source === 'qr';
  const dirty = FIELDS.some((f) => (d[f.k] ?? '') !== (bag[f.k] ?? '')) || d.qty !== (bag.qty === undefined ? '' : String(bag.qty));

  const save = () => {
    const qty = d.qty.trim() === '' ? undefined : Number(d.qty);
    send(k, { op: 'bag', id: bag.id, patch: { value: d.value ?? '', package: d.package ?? '', lcsc: d.lcsc ?? '', mpn: d.mpn ?? '', desc: d.desc ?? '', note: d.note ?? '', qty } });
    onClose();
  };
  const del = () => {
    if (!confirm(`从料袋库删除 ${bag.lcsc ?? bagName(bag)}？\n${bag.refs ? `它对上的 ${bag.refs} 个位号会重新匹配。` : ''}`)) return;
    send(k, { op: 'bagDel', id: bag.id });
    onClose();
  };

  return (
    <div class="ts mx">
      <SheetHead sup={qr ? '料袋 · 扫码读出' : '料袋 · 手动 / 识别'} title={bag.lcsc ? `${bag.lcsc} · ${bagName(bag)}` : bagName(bag)} onClose={onClose} />
      <div class="ts-body">
        <BagPhoto preview={preview} box={bag.box} />
        <p class={`mx-use${bag.refs ? '' : ' is-idle'}`}>
          <Icon name={bag.refs ? 'check' : 'info'} size={15} />
          {bag.refs ? `对上了板子上 ${bag.refs} 个位号` : '这袋还没对上板子上的位号'}
        </p>
        <div class="mx-form">
          {FIELDS.map((f) => (
            <label key={f.k}>
              <span>{f.label}</span>
              <input
                value={d[f.k] ?? ''}
                placeholder={f.ph}
                disabled={qr && f.qr}
                onInput={(e) => setD({ ...d, [f.k]: (e.target as HTMLInputElement).value })}
              />
            </label>
          ))}
          <label>
            <span>袋内数量</span>
            <input type="number" min={0} inputMode="numeric" value={d.qty} onInput={(e) => setD({ ...d, qty: (e.target as HTMLInputElement).value })} />
          </label>
          {qr && <small class="mx-hint">C 编号和型号是从二维码读出来的，不用改</small>}
        </div>
      </div>
      <footer class="ts-foot mx-foot">
        <button class="ghost mx-del" onClick={del}>
          <Icon name="trash" size={17} /> 删除
        </button>
        <button class="primary" onClick={save} disabled={!dirty}>
          <Icon name="check" size={18} /> 保存
        </button>
      </footer>
    </div>
  );
}

// ---- 照片管理 ----

export function PhotoSheet({ k, photo, preview, busy, onClose }: { k: string; photo: LibState['photos'][number]; preview?: LanPreview; busy?: string | null; onClose: () => void }) {
  const [zoom, setZoom] = useState(false);
  const del = () => {
    if (!confirm(`删除照片“${photo.name}”？${photo.bags ? `\n从这张照片认出的 ${photo.bags} 袋料也会一起删掉。` : ''}`)) return;
    send(k, { op: 'photoDel', id: photo.id });
    onClose();
  };
  return (
    <div class="ts mx">
      <SheetHead sup="照片" title={photo.name} onClose={onClose} />
      <div class="ts-body">
        <div class="m-task-map">
          {preview ? <PhotoLocator preview={preview} onClick={() => setZoom(true)} /> : <div class="pk-wait">正在取照片…</div>}
        </div>
        <p class="mx-use">
          <Icon name="photo" size={15} />
          认出 {photo.bags} 袋{photo.unread ? `，还有 ${photo.unread} 袋标签没读出（在“补拍标签”里）` : ''}
        </p>
        {busy && (
          <p class="mx-use is-busy">
            <Icon name="refresh" size={15} class="spin" /> 电脑：{busy}
          </p>
        )}
        <p class="mx-hint">拍歪了可以转正：料袋的位置会跟着转。拍错了可以删掉，连同从它认出的料袋。</p>
      </div>
      <footer class="ts-foot mx-foot3">
        <button onClick={() => send(k, { op: 'photoRot', id: photo.id, turns: 3 })} disabled={!!busy}>
          <Icon name="undo" size={17} /> 左转
        </button>
        <button onClick={() => send(k, { op: 'photoRot', id: photo.id, turns: 1 })} disabled={!!busy}>
          <Icon name="undo" size={17} class="mirror" /> 右转
        </button>
        <button class="ghost mx-del" onClick={del} disabled={!!busy}>
          <Icon name="trash" size={17} /> 删除
        </button>
      </footer>
      {zoom && preview && <PhotoViewer preview={preview} title={photo.name} onClose={() => setZoom(false)} />}
    </div>
  );
}

// ---- 从料袋库选一袋 ----

export function BagPicker({ bags, first = [], title, onPick, onClose }: { bags: LibBag[]; first?: string[]; title: string; onPick: (b: LibBag) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const hit = (b: LibBag) => !t || [b.lcsc, b.mpn, b.spec, b.value, b.package, b.desc].some((x) => x?.toLowerCase().includes(t));
    const top = first.map((id) => bags.find((b) => b.id === id)).filter((b): b is LibBag => !!b && hit(b));
    return [...top, ...bags.filter((b) => !first.includes(b.id) && hit(b))];
  }, [q, bags, first]);
  return (
    <div class="ts mx mx-pick">
      <SheetHead sup="从料袋库选一袋" title={title} onClose={onClose} />
      <div class="ts-body">
        <input class="mx-search" type="search" placeholder="搜 C 编号、型号、规格" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <ul class="m-rows">
          {list.map((b) => (
            <li key={b.id}>
              <button class="m-row" onClick={() => onPick(b)}>
                <span class="m-row-t">
                  <b>
                    {b.lcsc && <code>{b.lcsc}</code>}
                    {bagName(b)}
                  </b>
                  <small>
                    {first.includes(b.id) ? '推荐 · ' : ''}
                    {b.qty !== undefined ? `袋内 ${b.qty}` : '数量未知'}
                    {b.refs ? ` · 已对上 ${b.refs} 个` : ''}
                  </small>
                </span>
                <Icon name="next" size={16} class="m-go" />
              </button>
            </li>
          ))}
          {!list.length && <p class="m-empty">没有搜到</p>}
        </ul>
      </div>
    </div>
  );
}

// ---- 一组位号：改用别的袋、标成缺料、撤销 ----

export interface MatchGroup {
  key: string;
  status: 'matched' | 'missing';
  title: string;
  bag?: string;
  refs: { ref: string; layer: 'top' | 'bottom' }[];
}

export function GroupSheet({
  k,
  g,
  lib,
  previews,
  onShootBag,
  onClose,
}: {
  k: string;
  g: MatchGroup;
  lib: LibState;
  previews: Record<string, LanPreview>;
  /** 拍这袋料加进库（打开相机，照片按建库处理） */
  onShootBag: () => void;
  onClose: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const refs = g.refs.map((r) => r.ref);
  const manual = refs.some((r) => lib.manual.includes(r));
  const bag = g.bag ? lib.bags.find((b) => b.id === g.bag) : undefined;
  const done = (op: PhoneOp) => {
    send(k, op);
    onClose();
  };
  const short = bag?.qty !== undefined && bag.qty < refs.length;

  return (
    <div class="ts mx">
      <SheetHead sup={g.status === 'missing' ? '缺料' : '已对上'} title={g.title} onClose={onClose} />
      <div class="ts-body">
        <section class="rv-need">
          <span class="rv-lab">板子要的</span>
          <b>{g.title}</b>
          <div class="rv-refs">
            {g.refs.map((r) => (
              <span key={r.ref} class={r.layer === 'bottom' ? 'is-bottom' : ''}>
                {r.ref}
              </span>
            ))}
            <small>共 {refs.length} 个</small>
          </div>
        </section>

        {bag ? (
          <>
            <span class="rv-lab">现在用的料袋</span>
            <BagPhoto preview={previews[bag.photo]} box={bag.box} />
            <p class={`mx-use${short ? ' is-warn' : ''}`}>
              <Icon name={short ? 'alert' : 'check'} size={15} />
              {bag.lcsc ? `${bag.lcsc} · ` : ''}
              {bagName(bag)}
              {bag.qty !== undefined ? ` · 袋内 ${bag.qty}，要 ${refs.length}${short ? '，不够' : ''}` : ''}
            </p>
          </>
        ) : (
          <p class="pk-note">
            <Icon name="alert" size={15} />
            {manual ? '这几个位号已经手动标成缺料了。' : '料袋库里没有对得上的料。'}手头有这种料的话，拍一下它加进库，或者从库里指定一袋。
          </p>
        )}

        <div class="mx-acts">
          {!bag && (
            <button class="primary" onClick={onShootBag}>
              <Icon name="camera" size={17} /> 拍这袋料，加进料袋库
            </button>
          )}
          <button onClick={() => setPicking(true)}>
            <Icon name="search" size={17} /> {bag ? '改用别的袋' : '从料袋库里选一袋'}
          </button>
          {bag && (
            <button onClick={() => confirm(`把 ${refs.length} 个位号标成缺料？`) && done({ op: 'match', items: [{ refs, bag: '' }] })}>
              <Icon name="x" size={17} /> 标成缺料
            </button>
          )}
          {manual && (
            <button class="ghost" onClick={() => done({ op: 'unmatch', refs })}>
              <Icon name="undo" size={17} /> 撤销手动的决定，恢复自动匹配
            </button>
          )}
        </div>
      </div>
      {picking && (
        <BagPicker
          bags={lib.bags}
          title={`给 ${g.title} 选料袋`}
          onPick={(b) => done({ op: 'match', items: [{ refs, bag: b.id, substitute: true, note: '手机上指定' }] })}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
