import type { Board } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import { KICAD_OFFLINE_MSG } from '../lib/host';
import { Icon } from './Icon';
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
        {KICAD_OFFLINE_MSG}，这里就能读取它打开的板子。
      </span>
    );
  if (!d.isPcb)
    return (
      <span class="eda-doc is-warn">
        <Icon name="alert" size={13} />
        {n}里当前打开的不是 PCB。先在{n}切到要焊的那块板的 PCB 页面，再点读取。
      </span>
    );
  return (
    <span class={`eda-doc${bi.edaOther ? ' is-warn' : ''}`}>
      <Icon name={bi.edaOther ? 'alert' : 'board'} size={13} />
      <span>
        {board ? `${n} 当前打开` : `将读取 ${n} 当前打开的`}：<b>{d.board ?? '未命名板子'}</b>
        {d.pcb && <small>（{d.pcb}）</small>}
        {bi.edaOther && board && <>{'，和这里的“'}{board.name}{'”不是同一块。读取后换成它，原来那块的焊接进度会保存，换回来时恢复。'}</>}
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
          title={offline ? KICAD_OFFLINE_MSG : notPcb ? `${n}里当前打开的不是 PCB，先切到要焊的 PCB 页面` : `读取 ${n} 里当前打开的 PCB${name ? `“${name}”` : ''}：器件、焊盘、板框，并生成板图`}
        >
          <Icon name={again && !bi.edaOther ? 'refresh' : 'board'} />
          {bi.loading ? '读取中…' : bi.edaOther ? '换成当前打开的板' : again ? '重新读取这块板' : '读取当前打开的 PCB'}
        </button>
      )}
      <button class={again || bi.eda ? (bi.eda ? 'ghost' : '') : 'primary'} onClick={bi.pickFile} title="导入 KiCad 的 .kicad_pcb，或 BagScan 导出的 board.json">
        <Icon name="file" />
        {bi.eda ? '从文件导入' : again ? '换一块板子' : '导入 KiCad 板子文件'}
      </button>
    </span>
  );
}

/** 首页：第 1 步导入板子，第 2 步选一种取料方式（照片找料 / 扫码焊接） */
export function HomePage({ board, art, bags, photos, progress, bi, onMode, phoneOn, onPhone, backupBusy, onBackup, onRestore }: Props) {
  return (
    <div class="home">
      <div class="home-inner">
        <header class="home-hero">
          <HeroArt />
          <div class="hh-brand">
            <Logo size={52} />
            <h1>
              BagScan<span>料袋助手</span>
            </h1>
          </div>
          <p class="hh-slogan">
            随手拿一袋料，<em>扫一下</em>就知道焊在哪。
          </p>
          <div class="hh-stats">
            <span class="hh-stat">
              <b>{board ? board.components.length : '—'}</b>
              <small>板子位号</small>
            </span>
            <span class="hh-stat">
              <b>
                {progress.done}
                <i>/{progress.total || '—'}</i>
              </b>
              <small>已焊</small>
            </span>
            <span class="hh-stat">
              <b>{bags}</b>
              <small>料袋库（袋）</small>
            </span>
            <button class={`hh-stat hh-phone${phoneOn ? ' is-on' : ''}`} onClick={onPhone}>
              <b>
                <i class="dot" />
                {phoneOn ? '已连接' : '未连接'}
              </b>
              <small>手机 · 点这里连接</small>
            </button>
          </div>
        </header>

        <section class="home-step">
          <h2>
            <i class={`step-n${board ? ' is-done' : ''}`}>{board ? <Icon name="check" size={13} /> : 1}</i>
            {board ? '要焊的板子' : '导入要焊的板子'}
          </h2>
          <div class={`home-card board-card${board ? '' : ' is-todo'}`}>
            <span class="bc-icon">
              <Icon name="board" size={24} />
            </span>
            <div class="bc-text">
              {board ? (
                <>
                  <b>{board.name ?? '未命名板子'}</b>
                  <span>
                    {board.components.length} 个位号
                    {board.size ? ` · ${board.size.w.toFixed(1)}×${board.size.h.toFixed(1)} mm` : ''}
                    {bi.artBusy ? ` · ${bi.artBusy}` : art ? (art.model ? ' · 真实板图 + 3D 器件' : ' · 真实板图') : ' · 还没有真实板图'}
                  </span>
                </>
              ) : (
                <>
                  <b>两种用法都要先有板子</b>
                  <span>{bi.eda ? `直接读取 ${bi.edaName} 里当前打开的 PCB，器件位置、板图自动生成。` : '导入 KiCad 的 .kicad_pcb 文件（直接读，不用装插件），或 BagScan 导出的 board.json。'}</span>
                </>
              )}
            </div>
            <span class="bc-actions">
              <BoardImportButtons bi={bi} again={!!board} />
              {board && !bi.artBusy && (
                <button class="ghost" onClick={bi.updateArt}>
                  <Icon name="photo" /> {bi.artLabel}
                </button>
              )}
            </span>
          </div>
          <EdaDocLine bi={bi} board={board} />
          {bi.error && <div class="error">{bi.error}</div>}
        </section>

        <section class="home-step">
          <h2>
            <i class="step-n">2</i>选一种取料方式
          </h2>
          <div class="mode-cards">
            <button class="home-card mode-card" onClick={() => onMode('scan')}>
              <ScanAnim />
              <span class="mc-body">
                <span class="mc-title">
                  <b>扫码焊接</b>
                  <span class="mc-tag">料已经收进料盒</span>
                </span>
                <span class="mc-foot">
                  <span>{board ? (progress.done ? `已焊 ${progress.done}/${progress.total}` : '手机 · 扫码枪 · 输入 C 编号') : '先完成第 1 步'}</span>
                  <span class="mc-go">
                    开始 <Icon name="next" size={14} />
                  </span>
                </span>
              </span>
            </button>
            <button class="home-card mode-card" onClick={() => onMode('photo')}>
              <PhotoAnim />
              <span class="mc-body">
                <span class="mc-title">
                  <b>照片找料</b>
                  <span class="mc-tag">新到一整单料</span>
                </span>
                <span class="mc-foot">
                  <span>{bags ? `已建库 ${bags} 袋 · ${photos} 张照片` : '拍照建库 → 核对匹配 → 取料焊接'}</span>
                  <span class="mc-go">
                    {bags ? '继续' : '开始'} <Icon name="next" size={14} />
                  </span>
                </span>
              </span>
            </button>
          </div>
        </section>

        <section class="home-tips">
          <div class="tip">
            <Icon name="scan" size={18} />
            <b>有 USB 扫码枪？</b>
            <span>扫码焊接页直接扫，不用先点输入框。</span>
          </div>
          <button class="tip" onClick={onPhone}>
            <Icon name="phone" size={18} />
            <b>手机当扫码器和相机</b>
            <span>和电脑连同一个 Wi-Fi，扫一下就连上。</span>
          </button>
          <div class="tip">
            <Icon name="check" size={18} />
            <b>数据只在这台电脑</b>
            <span>照片、料袋、板子和进度都存在本机，不上传。换电脑或重装插件前先备份。</span>
            <span class="tip-btns">
              <button class="ghost" onClick={onBackup} disabled={!!backupBusy || (!board && !photos)} title="把照片、料袋、板子和焊接进度全部存成一个 zip">
                <Icon name="download" size={14} /> {backupBusy === 'backup' ? '备份中…' : '备份'}
              </button>
              <button class="ghost" onClick={onRestore} disabled={!!backupBusy} title="从备份 zip 恢复（会替换当前所有数据）">
                <Icon name="upload" size={14} /> {backupBusy === 'restore' ? '恢复中…' : '恢复'}
              </button>
            </span>
          </div>
        </section>

        <footer class="home-foot">
          <Logo size={16} /> BagScan 料袋助手 · Apache-2.0 · 宁子希
        </footer>
      </div>
    </div>
  );
}
