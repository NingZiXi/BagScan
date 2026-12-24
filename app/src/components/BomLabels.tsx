// 料单（References / Value / Footprint / Quantity）→ 料袋二维码标签：预览、打印。
// 打印用隐藏 iframe 写一份独立的标签页再调 print()，不依赖当前页面的样式，也不会把整个应用打出来。
import { useMemo, useRef, useState } from 'preact/hooks';
import { renderSVG } from 'uqr';
import type { BomLabel } from '../lib/bomLabels';
import { bomToLabels } from '../lib/bomLabels';
import { decodeText } from '../lib/altium';
import { saveBlob } from '../lib/saveFile';
import { makeXlsx } from '../lib/xlsx';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { Modal } from './Modal';

const qrSvg = (text: string) => renderSVG(text, { ecc: 'M', border: 2, pixelSize: 4, whiteColor: '#ffffff', blackColor: '#000000' });

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function printLabels(labels: BomLabel[], svgs: string[]) {
  const cards = labels
    .map((l, i) => {
      const sub = [l.footprint, l.qty !== undefined ? `×${l.qty}` : ''].filter(Boolean).join(' · ');
      return (
        `<div class="lbl">` +
        `<div class="qr">${svgs[i]}</div>` +
        `<div class="txt">` +
        (l.lcsc ? `<span class="code">${esc(l.lcsc)}</span>` : '') +
        `<b class="v">${esc(l.value ?? l.mpn ?? l.lcsc ?? l.refs.join(' '))}</b>` +
        (sub ? `<span class="sub">${esc(sub)}</span>` : '') +
        `<span class="refs">${esc(l.refs.join(' '))}</span>` +
        `</div></div>`
      );
    })
    .join('');
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><title>BagScan</title><style>` +
    `@page{size:A4;margin:30mm 5mm 3mm}` +
    `*{box-sizing:border-box}` +
    `body{margin:0;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;color:#000}` +
    // A4 一行 6 个：宽约 31mm，竖向排（上二维码 20mm，下文字 5~7.5pt），每张约 32mm 高
    `.grid{display:grid;grid-template-columns:repeat(6,1fr);gap:2mm}` +
    `.lbl{display:flex;flex-direction:column;align-items:center;gap:1mm;border:1px dashed #999;border-radius:1mm;padding:1.2mm 1mm;break-inside:avoid;page-break-inside:avoid;text-align:center}` +
    `.qr{flex:none;width:20mm;height:20mm}` +
    `.qr svg{width:100%;height:100%;display:block}` +
    `.txt{min-width:0;width:100%;display:flex;flex-direction:column;gap:.2mm;font-size:6pt;line-height:1.25;overflow-wrap:anywhere}` +
    `.txt .code{font:700 5.5pt ui-monospace,Consolas,monospace;color:#444}` +
    `.txt .v{font-size:7.5pt;font-weight:700}` +
    `.txt .sub{font-size:6pt}` +
    `.txt .refs{font:5pt/1.25 ui-monospace,Consolas,monospace;color:#222;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}` +
    `</style></head><body><div class="grid">${cards}</div></body></html>`;

  const ifr = document.createElement('iframe');
  ifr.setAttribute('aria-hidden', 'true');
  ifr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(ifr);
  const doc = ifr.contentDocument;
  const win = ifr.contentWindow;
  if (!doc || !win) {
    ifr.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  const clean = () => ifr.remove();
  win.addEventListener('afterprint', () => setTimeout(clean, 200));
  setTimeout(() => {
    win.focus();
    win.print();
  }, 200);
  setTimeout(clean, 60000);
}

export function BomLabelsDialog({ onClose }: { onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [labels, setLabels] = useState<BomLabel[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** 二维码里带不带位号：默认不带（这袋料换到别的项目还能用）；勾上只认料单上的位号 */
  const [includeRefs, setIncludeRefs] = useState(false);
  /** 料单原文：切“带位号”时重新生成标签 */
  const [bomText, setBomText] = useState<string | null>(null);

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const text = decodeText(await f.arrayBuffer());
      setBomText(text);
      setLabels(bomToLabels(text, { includeRefs }));
      setFileName(f.name);
    } catch (e) {
      setLabels(null);
      setBomText(null);
      setFileName('');
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const toggleRefs = (on: boolean) => {
    setIncludeRefs(on);
    if (bomText) {
      try {
        setLabels(bomToLabels(bomText, { includeRefs: on }));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }
  };

  const svgs = useMemo(() => labels?.map((l) => qrSvg(l.text)) ?? [], [labels]);

  /** 导出一份 xlsx：第一行“内容”，下面是每张二维码的内容（和当前“带不带位号”选项一致） */
  const exportXlsx = (ls: BomLabel[]) => {
    const base = fileName.replace(/\.[^.]+$/, '').trim() || new Date().toISOString().slice(0, 10);
    // xlsx 列：A 列“内容”= 二维码内容；B 列“物料名称”= Value（没有就用型号 / C 编号 / 位号） // i18n-ignore：表头按要求写中文
    const nameOf = (l: BomLabel) => l.value ?? l.mpn ?? l.lcsc ?? l.refs.join(' ');
    const data = makeXlsx([['内容', '物料名称'], ...ls.map((l) => [l.text, nameOf(l)])]); // i18n-ignore
    void saveBlob(new Blob([data as unknown as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), t('二维码内容-{name}.xlsx', { name: base }));
  };

  return (
    <Modal
      title={t('料单生成料袋二维码')}
      icon="file"
      class="bom-labels-modal"
      onClose={onClose}
      actions={
        <>
          <button onClick={onClose}>{t('关闭')}</button>
          <button disabled={!labels?.length} onClick={() => labels && exportXlsx(labels)} title={t('导出一份 xlsx，第一列“内容”是每张二维码的内容')}>
            <Icon name="download" size={15} /> {t('导出 xlsx')}
          </button>
          <button
            class="primary"
            disabled={!labels?.length}
            onClick={() => {
              if (!labels) return;
              exportXlsx(labels);
              setTimeout(() => printLabels(labels, svgs), 300);
            }}
          >
            <Icon name="file" size={15} /> {t('打印标签')}
          </button>
        </>
      }
    >
      <p class="hint">
        {t('选料单导出文件（CSV / TSV，需有 References、Value、Footprint、Quantity 列）；每行生成一张二维码标签，打印后贴到袋子上。')}
      </p>
      <div class="bom-bar">
        <button onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={15} /> {t('选择料单文件')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt"
          hidden
          onChange={(e) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            (e.target as HTMLInputElement).value = '';
            void importFile(f);
          }}
        />
        {labels && (
          <span class="bom-count">
            {fileName} · {t('共 {n} 张标签', { n: labels.length })}
          </span>
        )}
      </div>
      <label class="bom-opt">
        <input type="checkbox" checked={includeRefs} onChange={(e) => toggleRefs((e.target as HTMLInputElement).checked)} />
        {t('二维码里带上位号（只用于当前这块板）')}
      </label>
      <p class="bom-opt-hint">
        {t('不勾时二维码里只有 Value、封装、数量（和 C 编号/型号），这袋料换到别的项目也能用，按值和封装匹配。')}
      </p>
      {error && <div class="msg is-err bom-err">{error}</div>}
      {labels && (
        <div class="bom-preview">
          {labels.map((l, i) => {
            const sub = [l.footprint, l.qty !== undefined ? `×${l.qty}` : ''].filter(Boolean).join(' · ');
            return (
              <div class="bom-label" key={l.id} title={l.text}>
                <div class="bom-qr" dangerouslySetInnerHTML={{ __html: svgs[i] }} />
                <div class="bom-txt">
                  {l.lcsc && <span class="bom-code">{l.lcsc}</span>}
                  <b class="bom-v">{l.value ?? l.mpn ?? l.lcsc ?? l.refs.join(' ')}</b>
                  {sub && <span class="bom-sub">{sub}</span>}
                  <span class="bom-refs">{l.refs.join(' ')}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
