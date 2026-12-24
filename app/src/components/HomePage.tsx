import { useEffect, useRef, useState } from 'preact/hooks';
import type { Board } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import type { ImportReport } from '../lib/prodFiles';
import { KICAD_OFFLINE_MSG } from '../lib/host';
import { getLang, t } from '../lib/i18n';
import { Icon } from './Icon';
import { ExportHelp } from './ExportHelp';
import { FileKit, type Kind } from './FileKit';
import { boardSlots, dropState, slotsOf } from './ImportSlots';
import { Logo } from './Logo';
import { PhotoAnim, ScanAnim } from './ModeAnim';
import type { BoardImport } from './useBoardImport';

export type Mode = 'photo' | 'scan';

interface Props {
  board: Board | null;
  art?: BoardArt | null;
  bags: number;
  photos: number;
  progress: { done: number; total: number };
  bi: BoardImport;
  onMode: (m: Mode) => void;
  phoneOn: boolean;
  onPhone: () => void;
  backupBusy: 'backup' | 'restore' | null;
  onBackup: () => void;
  onRestore: () => void;
  /** 打印料袋标签 */
  onLabels: () => void;
}

/** 首页横幅右边的装饰：淡铜色线稿的一小块布线——左边一组总线 45° 拐进芯片，线头都落在引脚、焊盘或过孔上；呼吸的焊盘就是“要焊这里” */
const CX = 262;
const CY = 112;
const CS = 56;
// 左边 4 根平行总线：水平进来 → 45° 斜下 → 水平进芯片引脚；拐点按 45° 等距错开，保持线距不变
const BUS = [0, 1, 2, 3].map((i) => {
  const y0 = 50 + i * 10;
  const y1 = CY + 14 + i * 10;
  const t = Math.round(150 - 4.14 * i);
  return `M0 ${y0}H${t}L${t + (y1 - y0)} ${y1}H${CX - 6}`;
});
export function HeroArt() {
  return (
    <svg class="hh-art" viewBox="0 0 420 220" aria-hidden="true">
      <g class="hh-traces">
        {BUS.map((d) => (
          <path key={d} d={d} />
        ))}
        {/* 上边两根从板边下来，一起错位 45° 进芯片顶边 */}
        <path d={`M300 0V56L${CX + 18} 74V${CY - 6}`} />
        <path d={`M310 0V56L${CX + 28} 74V${CY - 6}`} />
        {/* 右边：引脚 → 要焊的焊盘；引脚 → 串一颗电阻 → 过孔；一根出板 */}
        <path d={`M${CX + CS + 6} ${CY + 14}H334L368 92`} />
        <path d={`M${CX + CS + 6} ${CY + 28}H344`} />
        <path d={`M364 ${CY + 28}H392`} />
        <path d={`M${CX + CS + 6} ${CY + 42}H340l18 18H420`} />
        {/* 下边两根出板 */}
        <path d={`M${CX + 18} ${CY + CS + 6}V196l-14 14V220`} />
        <path d={`M${CX + 38} ${CY + CS + 6}V196l14 14V220`} />
        {/* 左上、左下的零散走线，落在过孔上 */}
        <path d="M0 22H96l14 14H196" />
        <path d="M0 190H112l16-16H196" />
        {/* 芯片左上方的去耦电容接到总线最上一根 */}
        <path d="M222 64V90" />
      </g>
      {/* 芯片：本体 + 四边引脚 */}
      <g class="hh-pins">
        {[0, 1, 2, 3].map((i) => (
          <g key={i}>
            <path d={`M${CX - 6} ${CY + 14 + i * 10}h6M${CX + CS} ${CY + 14 + i * 10}h6`} />
            <path d={`M${CX + 18 + i * 10} ${CY - 6}v6M${CX + 18 + i * 10} ${CY + CS}v6`} />
          </g>
        ))}
      </g>
      <rect x={CX} y={CY} width={CS} height={CS} rx="4" class="hh-chip" />
      <circle cx={CX + 8} cy={CY + 8} r="2" class="hh-mark" />
      {/* 贴片：两个焊盘一组 */}
      <g class="hh-smd">
        <rect x="217" y="44" width="10" height="7" rx="1.5" />
        <rect x="217" y="57" width="10" height="7" rx="1.5" />
        <rect x="344" y={CY + 24} width="7" height="8" rx="1.5" />
        <rect x="357" y={CY + 24} width="7" height="8" rx="1.5" />
      </g>
      {/* 过孔 */}
      <g class="hh-pads">
        {[
          [196, 36],
          [196, 174],
          [392, CY + 28],
          [222, 90],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="4.5" />
        ))}
      </g>
      {/* 要焊的焊盘 */}
      <g class="hh-target">
        <circle cx="372" cy="88" r="16" class="hh-ring" />
        <circle cx="372" cy="88" r="9" class="hh-pad" />
        <circle cx="372" cy="88" r="3.4" class="hh-hole" />
      </g>
    </svg>
  );
}

/**
 * EDA 里当前打开的是哪块板：读取按钮读的就是它，用户不知道“当前 PCB”指什么。
 * 不是 PCB 页面时提示先切过去；和已读的板子不是同一块时提醒会换板；KiCad 插件没连上时提示去点按钮。
 */
export function EdaDocLine({ bi, board }: { bi: BoardImport; board?: Board | null }) {
  const d = bi.edaDoc;
  const n = bi.edaName;
  if (!bi.eda || !d) return null;
  if (d.offline)
    return (
      <span class="eda-doc is-warn">
        <Icon name="alert" size={13} />
        {t('{msg}，这里就能读取它打开的板子。', { msg: t(KICAD_OFFLINE_MSG) })}
      </span>
    );
  if (!d.isPcb)
    return (
      <span class="eda-doc is-warn">
        <Icon name="alert" size={13} />
        {t('{app}里当前打开的不是 PCB。先在{app}切到要焊的那块板的 PCB 页面，再点读取。', { app: n })}
      </span>
    );
  return (
    <span class={`eda-doc${bi.edaOther ? ' is-warn' : ''}`}>
      <Icon name={bi.edaOther ? 'alert' : 'board'} size={13} />
      <span>
        {board ? t('{app} 当前打开：', { app: n }) : t('将读取 {app} 当前打开的：', { app: n })}
        <b>{d.board ?? t('未命名板子')}</b>
        {d.pcb && <small>{t('（{pcb}）', { pcb: d.pcb })}</small>}
        {bi.edaOther && board && t('，和这里的“{name}”不是同一块。读取后换成它，原来那块的焊接进度会保存，换回来时恢复。', { name: board.name ?? t('未命名板子') })}
      </span>
    </span>
  );
}

/** 导入板子的按钮：EDA 里一键读取当前 PCB，网页版选 KiCad 文件 */
export function BoardImportButtons({ bi, again }: { bi: BoardImport; again?: boolean }) {
  const n = bi.edaName;
  const offline = !!bi.edaDoc?.offline;
  const notPcb = !!bi.edaDoc && !bi.edaDoc.isPcb;
  const name = bi.edaDoc?.board;
  return (
    <span class="bi-btns">
      {bi.eda && (
        <button
          class={again && !bi.edaOther ? '' : 'primary'}
          onClick={bi.readCurrentPcb}
          disabled={bi.loading || notPcb}
          title={
            offline
              ? t(KICAD_OFFLINE_MSG)
              : notPcb
                ? t('{app}里当前打开的不是 PCB，先切到要焊的 PCB 页面', {
                    app: n,
                  })
                : name
                  ? t('读取 {app} 里当前打开的 PCB“{name}”：器件、焊盘、板框，并生成板图', { app: n, name })
                  : t('读取 {app} 里当前打开的 PCB：器件、焊盘、板框，并生成板图', { app: n })
          }
        >
          <Icon name={again && !bi.edaOther ? 'refresh' : 'board'} />
          {bi.loading ? t('读取中…') : bi.edaOther ? t('换成当前打开的板') : again ? t('重新读取这块板') : t('读取当前打开的 PCB')}
        </button>
      )}
      <button
        class={again || bi.eda ? (bi.eda ? 'ghost' : '') : 'primary'}
        onClick={bi.pickFile}
        disabled={bi.loading}
        title={t('选生产文件：Gerber + BOM + 坐标文件（可以是压缩包，或文件夹里全选），也可以是 KiCad 的 .kicad_pcb。同一块板子重新导入会保留焊接进度；只选 Gerber 就只换板图。整个文件夹可以直接拖进窗口')}
      >
        <Icon name="file" />
        {bi.loading && !bi.eda ? t('读取中…') : bi.eda ? t('从文件导入') : t('导入板子文件')}
      </button>
    </span>
  );
}

/** 首页：第 1 步导入板子，第 2 步选一种取料方式（照片找料 / 扫码焊接） */
export function HomePage({ board, art, bags, photos, progress, bi, onMode, phoneOn, onPhone, backupBusy, onBackup, onRestore, onLabels }: Props) {
  const desk = !bi.eda;
  // 生产文件三样：没板子时是要放哪几样；生产文件导入的板子是当时放了哪几样、还缺哪样（另一批正等着凑齐时让给下面那块）
  const kitRef = useRef<HTMLDivElement>(null);
  /** “这三样怎么导出”帮助：打开时突出还缺的那几样；null = 关着 */
  const [help, setHelp] = useState<Kind[] | null>(null);
  const kit = !board ? (desk ? slotsOf(bi.staged?.slots ?? null, { todo: true }) : null) : bi.staged ? null : boardSlots(board, !!art);
  const drag = kit && bi.dragging && !bi.dragging.boardFile ? dropState(bi.dragging, bi.staged?.slots ?? null, board, bi.eda) : null;
  // 弹起来时整组要在屏幕里：滚到看得见的位置
  useEffect(() => {
    if (drag) kitRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [!!drag]);
  return (
    <div class="home">
      <div class="home-inner">
        <header class="home-hero">
          <HeroArt />
          <div class="hh-brand">
            <Logo size={52} />
            <h1>
              BagScan
              {/* 英文里副标题就是 BagScan 本身，不重复显示 i18n-ignore */}
              {getLang() === 'zh' && <span>料袋助手</span> /* i18n-ignore */}
            </h1>
          </div>
          <p class="hh-slogan">
            {t('随手拿一袋料，')}
            <em>{t('扫一下')}</em>
            {t('就知道焊在哪。')}
          </p>
          <div class="hh-stats">
            <span class="hh-stat">
              <b>{board ? board.components.length : '—'}</b>
              <small>{t('板子位号')}</small>
            </span>
            <span class="hh-stat">
              <b>
                {progress.done}
                <i>/{progress.total || '—'}</i>
              </b>
              <small>{t('已焊')}</small>
            </span>
            <span class="hh-stat">
              <b>{bags}</b>
              <small>{t('料袋库（袋）')}</small>
            </span>
            <button class={`hh-stat hh-phone${phoneOn ? ' is-on' : ''}`} onClick={onPhone}>
              <b>
                <i class="dot" />
                {phoneOn ? t('已连接') : t('未连接')}
              </b>
              <small>{t('手机 · 点这里连接')}</small>
            </button>
          </div>
        </header>

        <section class="home-step">
          <h2>
            <i class={`step-n${board ? ' is-done' : ''}`}>{board ? <Icon name="check" size={13} /> : 1}</i>
            {board ? t('要焊的板子') : t('导入要焊的板子')}
          </h2>
          <div class={`home-card board-card${board ? '' : ' is-todo'}${kit ? ' has-slots' : ''}`}>
            <span class="bc-icon">
              <Icon name="board" size={24} />
            </span>
            <div class="bc-text">
              {board ? (
                <>
                  <b>{board.name ?? t('未命名板子')}</b>
                  <span>
                    {t('{n} 个位号', { n: board.components.length })}
                    {board.size ? ` · ${board.size.w.toFixed(1)}×${board.size.h.toFixed(1)} mm` : ''}
                    {' · '}
                    {bi.artBusy ? bi.artBusy : art ? (art.model ? t('真实板图 + 3D 器件') : t('真实板图')) : t('还没有真实板图')}
                  </span>
                </>
              ) : (
                <>
                  <b>{bi.eda ? t('两种用法都要先有板子') : t('把 EDA 导出的生产文件拖进窗口')}</b>
                  <span>{bi.eda ? t('直接读取 {app} 里当前打开的 PCB，器件位置、板图自动生成。', { app: bi.edaName }) : t('拖到窗口任何地方都行，文件夹、压缩包也可以；KiCad 的 .kicad_pcb 能直接读。')}</span>
                </>
              )}
            </div>
            <span class="bc-actions">
              <BoardImportButtons bi={bi} again={!!board} />
              {board && bi.fromEda && !bi.artBusy && (
                <button class="ghost" onClick={bi.updateArt}>
                  <Icon name="photo" /> {bi.artLabel}
                </button>
              )}
            </span>
            {kit && (
              // 拖文件进窗口时这组文件图自己弹起来接文件（DropOverlay 只铺一层底），松手或拖走再落回去
              <div class={`bc-slots${drag ? ' is-lifted' : ''}`} data-drop-kit ref={kitRef}>
                {drag && (
                  <b class="kit-drop-title">
                    <Icon name={bi.dragging!.label ? 'folder' : 'upload'} size={16} />
                    {bi.dragging!.label ? t('松开导入文件夹“{name}”', { name: bi.dragging!.label }) : t('松开导入板子')}
                  </b>
                )}
                <FileKit slots={drag ? drag.slots : kit} drop={!!drag} onPick={bi.pickFile} onHelp={setHelp} />
                {drag?.note && <span class="drop-note">{drag.note}</span>}
              </div>
            )}
          </div>
          {board && bi.staged && <StagedLine bi={bi} onHelp={setHelp} />}
          {help && <ExportHelp focus={help.length < 3 ? help : []} onClose={() => setHelp(null)} />}
          {!board && bi.staged && <StagedHint bi={bi} />}
          <EdaDocLine bi={bi} board={board} />
          {bi.folder && <FolderLine bi={bi} />}
          {bi.report && board?.source.tool === 'csv' && <ImportSummary report={bi.report} onClose={bi.clearReport} />}
          {bi.error && <div class="error">{bi.error}</div>}
        </section>

        <section class="home-step">
          <h2>
            <i class="step-n">2</i>
            {t('选一种取料方式')}
          </h2>
          <div class="mode-cards">
            <button class="home-card mode-card" onClick={() => onMode('scan')}>
              <ScanAnim />
              <span class="mc-body">
                <span class="mc-title">
                  <b>{t('扫码焊接')}</b>
                  <span class="mc-tag">{t('料已经收进料盒')}</span>
                </span>
                <span class="mc-foot">
                  <span>
                    {board
                      ? progress.done
                        ? t('已焊 {done}/{total}', {
                            done: progress.done,
                            total: progress.total,
                          })
                        : t('手机 · 扫码枪 · 输入 C 编号')
                      : t('先完成第 1 步')}
                  </span>
                  <span class="mc-go">
                    {t('开始')} <Icon name="next" size={14} />
                  </span>
                </span>
              </span>
            </button>
            <button class="home-card mode-card" onClick={() => onMode('photo')}>
              <PhotoAnim />
              <span class="mc-body">
                <span class="mc-title">
                  <b>{t('照片找料')}</b>
                  <span class="mc-tag">{t('新到一整单料')}</span>
                </span>
                <span class="mc-foot">
                  <span>
                    {bags ? (
                      <>
                        {t('已建库 {n} 袋', { n: bags })} · {t('{n} 张照片', { n: photos })}
                      </>
                    ) : (
                      t('拍照建库 → 核对匹配 → 取料焊接')
                    )}
                  </span>
                  <span class="mc-go">
                    {bags ? t('继续') : t('开始')} <Icon name="next" size={14} />
                  </span>
                </span>
              </span>
            </button>
          </div>
        </section>

        <section class="home-tips">
          <div class="tip">
            <Icon name="scan" size={18} />
            <b>{t('有 USB 扫码枪？')}</b>
            <span>{t('扫码焊接页直接扫，不用先点输入框。')}</span>
          </div>
          <button class="tip" onClick={onPhone}>
            <Icon name="phone" size={18} />
            <b>{t('手机当扫码器和相机')}</b>
            <span>{t('和电脑连同一个 Wi-Fi，扫一下就连上。')}</span>
          </button>
          <button class="tip" onClick={onLabels}>
            <Icon name="grid" size={18} />
            <b>{t('袋子上没有立创标签？')}</b>
            <span>{t('按板子或料单打印二维码标签，贴上就能扫。')}</span>
          </button>
          <div class="tip">
            <Icon name="check" size={18} />
            <b>{t('数据只在这台电脑')}</b>
            <span>{t('照片、料袋、板子和进度都存在本机，不上传。换电脑或重装插件前先备份。')}</span>
            <span class="tip-btns">
              <button class="ghost" onClick={onBackup} disabled={!!backupBusy || (!board && !photos)} title={t('把照片、料袋、板子和焊接进度全部存成一个 zip')}>
                <Icon name="download" size={14} /> {backupBusy === 'backup' ? t('备份中…') : t('备份')}
              </button>
              <button class="ghost" onClick={onRestore} disabled={!!backupBusy} title={t('从备份 zip 恢复（会替换当前所有数据）')}>
                <Icon name="upload" size={14} /> {backupBusy === 'restore' ? t('恢复中…') : t('恢复')}
              </button>
            </span>
          </div>
        </section>

        <footer class="home-foot">
          <Logo size={16} /> {t('BagScan 料袋助手')} · Apache-2.0 · {'宁子希' /* 作者名字，不翻译 i18n-ignore */}
        </footer>
      </div>
    </div>
  );
}

/** 生产文件导入后：三样文件用了哪些、缺了哪些，怎么对齐的，有什么要注意 */
function ImportSummary({ report: r, onClose }: { report: ImportReport; onClose: () => void }) {
  const a = r.align;
  const how =
    a?.method === 'pads'
      ? t('按 Gerber 焊盘自动对齐（{p}% 器件对上）', {
          p: Math.round((a.score ?? 0) * 100),
        })
      : a?.method === 'outline'
        ? t('按板框估计位置')
        : '';
  return (
    <div class="import-summary">
      <div class="is-head">
        <Icon name="check" size={14} />
        <b>{t('已导入 {n} 个位号', { n: r.total })}</b>
        <span>{[how, r.withPads ? t('{n} 个配上了焊盘', { n: r.withPads }) : '', r.lcsc ? t('{n} 个有 C 编号', { n: r.lcsc }) : ''].filter(Boolean).join(' · ')}</span>
        <button class="ghost icon-btn sm" onClick={onClose} title={t('关闭')}>
          <Icon name="x" size={14} />
        </button>
      </div>
      {r.warnings.map((w) => (
        <em key={w}>{w}</em>
      ))}
    </div>
  );
}

/** 板子还没导入：已经收下了 Gerber，还缺表格 */
function StagedHint({ bi }: { bi: BoardImport }) {
  return (
    <div class="staged-line">
      <Icon name="info" size={14} />
      <span>{t('已收下 Gerber，还差坐标文件（贴片坐标）和 BOM：拖进来就一起导入')}</span>
      <button class="ghost sm" onClick={bi.clearStaged}>
        {t('清空')}
      </button>
    </div>
  );
}

/** 已经有板子，又拖进来不完整的一批：先收着，告诉用户还缺什么 */
function StagedLine({ bi, onHelp }: { bi: BoardImport; onHelp: (k: Kind[]) => void }) {
  return (
    <div class="staged-box">
      <div class="staged-line">
        <Icon name="info" size={14} />
        <span>{t('收到了新的 Gerber，还差坐标文件和 BOM 才能换板；现在的板子没动')}</span>
        <button class="ghost sm" onClick={bi.clearStaged}>
          {t('清空')}
        </button>
      </div>
      <FileKit slots={slotsOf(bi.staged!.slots, { todo: true })} onPick={bi.pickFile} onHelp={onHelp} />
    </div>
  );
}

/** 桌面版：板子来自哪个文件夹；EDA 里重新导出后提示重新导入 */
function FolderLine({ bi }: { bi: BoardImport }) {
  const f = bi.folder!;
  const name = f.path.split(/[\\/]/).filter(Boolean).pop() ?? f.path;
  return (
    <div class={`folder-line${f.changed ? ' is-changed' : ''}`} title={f.path}>
      <Icon name="folder" size={14} />
      <span>{f.changed ? t('文件夹「{name}」里的生产文件有更新', { name }) : t('来自文件夹「{name}」，重新导出后这里会提示', { name })}</span>
      <button class={f.changed ? 'primary' : 'ghost'} disabled={bi.loading} onClick={() => void bi.reloadFolder()}>
        {f.changed ? t('重新导入') : t('重新读取')}
      </button>
    </div>
  );
}
