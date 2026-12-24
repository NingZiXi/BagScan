// 料袋标签：按当前板子或料单，给没有立创标签的袋子打一批二维码。最初的实现来自 qoleeqi 的 PR（NingZiXi/BagScan#2）。
import { useMemo, useRef, useState } from 'preact/hooks';
import { renderSVG } from 'uqr';
import type { Board } from '@schema/types';
import { labelSheetHtml, labelsFromFile, labelSub, labelTitle, partsToLabels, type BomLabel } from '../lib/bomLabels';
import { inDesktop } from '../lib/desktop';
import { errText, t } from '../lib/i18n';
import { inEda } from '../lib/jlceda';
import { helperOs } from '../lib/lan';
import { saveBlob } from '../lib/saveFile';
import { makeXlsx } from '../lib/xlsx';
import { toast } from './Dialogs';
import { Icon } from './Icon';
import { Modal } from './Modal';

const qrSvg = (text: string) => renderSVG(text, { ecc: 'M', border: 2, whiteColor: '#fff', blackColor: '#000' });

/** 嘉立创面板、macOS 桌面版的内嵌窗口不能打印：存成网页，用浏览器打开再打印 */
const canPrint = () => !inEda() && !(inDesktop() && helperOs() === 'mac');

/** 放进看不见的 iframe 里打印，不会把整个应用打出来 */
function printHtml(html: string) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  f.onload = () => {
    const w = f.contentWindow!;
    w.onafterprint = () => setTimeout(() => f.remove(), 500);
    w.focus();
    w.print();
  };
  f.srcdoc = html;
  document.body.appendChild(f);
}

export function BomLabelsDialog({ board, onClose }: { board: Board | null; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const fromBoard = useMemo(() => (board ? partsToLabels(board.components) : []), [board]);
  const [file, setFile] = useState<{ name: string; labels: BomLabel[] } | null>(null);
  /** 不要打的 */
  const [off, setOff] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const labels = file ? file.labels : fromBoard;
  const on = labels.filter((l) => !off.has(l.text));
  const svgs = useMemo(() => new Map(labels.map((l) => [l.text, qrSvg(l.text)])), [labels]);
  const base = (file ? file.name.replace(/\.[^.]+$/, '') : board?.name) || 'BagScan';

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setErr('');
    try {
      setFile({ name: f.name, labels: labelsFromFile({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }) });
      setOff(new Set());
    } catch (e) {
      setErr(errText(e));
    }
  };
  const toggle = (k: string) =>
    setOff((s) => {
      const n = new Set(s);
      if (!n.delete(k)) n.add(k);
      return n;
    });
  const save = (blob: Blob, name: string) => saveBlob(blob, name).catch((e) => toast(t('保存失败：{err}', { err: errText(e) }), 'err'));
  const sheet = () => labelSheetHtml(on, (x) => svgs.get(x)!);
  const saveHtml = () => save(new Blob([sheet()], { type: 'text/html' }), t('{name}-料袋标签.html', { name: base }));
  const saveXlsx = () => {
    const rows = [[t('二维码内容'), t('名称'), t('封装'), t('位号')], ...on.map((l) => [l.text, labelTitle(l), l.package ?? '', l.refs.join(' ')])];
    return save(new Blob([makeXlsx(rows) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), t('{name}-料袋标签.xlsx', { name: base }));
  };

  return (
    <Modal
      title={t('打印料袋标签')}
      icon="grid"
      class="labels-modal"
      onClose={onClose}
      actions={
        <>
          <button disabled={!on.length} onClick={saveXlsx} title={t('给标签打印机的软件批量导入用：一行一张，第一列是二维码内容')}>
            <Icon name="download" size={15} /> {t('导出 Excel')}
          </button>
          {canPrint() ? (
            <button class="primary" disabled={!on.length} onClick={() => printHtml(sheet())}>
              {t('打印 {n} 张', { n: on.length })}
            </button>
          ) : (
            <button class="primary" disabled={!on.length} onClick={saveHtml} title={t('这个窗口不能直接打印：存好后用浏览器打开，按 Ctrl+P（Mac 上是 ⌘P）')}>
              {t('保存标签页（{n} 张）', { n: on.length })}
            </button>
          )}
        </>
      }
    >
      <p class="hint">{t('没有立创标签的袋子，打一张贴上，扫它就能找到位号。标签上写的是值、封装和型号，换一块板子也能用。')}</p>
      <div class="lb-bar">
        <span>{file ? t('来自料单“{name}”', { name: file.name }) : board ? t('来自当前板子“{name}”', { name: board.name ?? t('未命名板子') }) : t('选一份料单（BOM），CSV 或 Excel 都行')}</span>
        {file && board && (
          <button class="ghost sm" onClick={() => (setFile(null), setOff(new Set()), setErr(''))}>
            {t('改用当前板子')}
          </button>
        )}
        <button class="sm" onClick={() => input.current?.click()}>
          <Icon name="file" size={14} /> {file || board ? t('换成料单文件') : t('选料单文件')}
        </button>
        <input
          ref={input}
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,.xlsm"
          hidden
          onChange={(e) => {
            const el = e.target as HTMLInputElement;
            const f = el.files?.[0];
            el.value = '';
            void pick(f);
          }}
        />
      </div>
      {err && <p class="msg is-err">{err}</p>}
      {labels.length > 0 && (
        <>
          <div class="lb-bar is-pick">
            <span>{t('点一下标签就不打它')}</span>
            {labels.some((l) => l.lcsc) && (
              <button class="ghost sm" onClick={() => setOff(new Set(labels.filter((l) => l.lcsc).map((l) => l.text)))} title={t('在立创买的料，袋子上已经有标签了')}>
                {t('只打没有 C 编号的')}
              </button>
            )}
            <button class="ghost sm" onClick={() => setOff(off.size ? new Set() : new Set(labels.map((l) => l.text)))}>
              {off.size ? t('全选') : t('全不选')}
            </button>
          </div>
          <div class="lb-grid">
            {labels.map((l) => (
              <button key={l.text} class={`lb${off.has(l.text) ? ' is-off' : ''}`} aria-pressed={!off.has(l.text)} onClick={() => toggle(l.text)}>
                <span class="lb-qr" dangerouslySetInnerHTML={{ __html: svgs.get(l.text)! }} />
                <b>{labelTitle(l)}</b>
                {labelSub(l) && <span>{labelSub(l)}</span>}
                {(l.value || l.mpn) && l.lcsc && <span>{l.lcsc}</span>}
                <code>{l.refs.join(' ')}</code>
              </button>
            ))}
          </div>
        </>
      )}
      {board && !file && !labels.length && <p class="msg">{t('这块板子的器件没有值、型号，也没有 C 编号，做不了标签。可以换成料单文件。')}</p>}
    </Modal>
  );
}
