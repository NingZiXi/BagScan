// “这三样文件从哪来”：常用 EDA 里导出 Gerber、坐标文件、BOM 的菜单路径。
// 菜单名照各家官方文档写（嘉立创 / KiCad 用中文界面的叫法，Altium / Eagle 用英文界面原名）。
import { useState } from 'preact/hooks';
import { t } from '../lib/i18n';
import { SheetArt, type Kind } from './FileKit';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { Seg } from './SettingsDialog';

type Eda = 'jlcpro' | 'jlcstd' | 'kicad' | 'altium' | 'eagle' | 'other';
interface Step {
  /** 菜单路径，一段一格 */
  menu?: string[];
  note: string;
}
const EDA_KEY = 'bagscan.helpEda';

function guide(eda: Eda): { tip?: string; steps: Record<Kind, Step> } {
  switch (eda) {
    case 'jlcpro':
      return {
        steps: {
          gerber: { menu: [t('文件'), t('导出'), t('PCB制板文件(Gerber)')], note: t('在 PCB 页面导出，得到一个压缩包，不用解压。') },
          cpl: { menu: [t('文件'), t('导出'), t('坐标文件')], note: t('只能在 PCB 页面导出。格式选 CSV 或 XLSX，单位 mm。') },
          bom: { menu: [t('文件'), t('导出'), t('物料清单(BOM)')], note: t('带上立创 C 编号那一列，扫码才能对上料袋。') },
        },
      };
    case 'jlcstd':
      return {
        steps: {
          gerber: { menu: [t('制造'), t('PCB制板文件(Gerber)')], note: t('在 PCB 页面导出，得到一个压缩包，不用解压。') },
          cpl: { menu: [t('制造'), t('坐标文件')], note: t('只能在 PCB 页面导出，得到一个 CSV。') },
          bom: { menu: [t('制造'), t('物料清单(BOM)')], note: t('带上立创 C 编号那一列，扫码才能对上料袋。') },
        },
      };
    case 'kicad':
      return {
        tip: t('最省事：直接把 .kicad_pcb 拖进来，三样都不用导出。'),
        steps: {
          gerber: { menu: [t('文件'), t('制造输出'), 'Gerber (.gbr)'], note: t('在 PCB 编辑器里。绘制完在同一个窗口点“生成钻孔文件”。') },
          cpl: { menu: [t('文件'), t('制造输出'), t('元件位置文件 (.pos)')], note: t('在 PCB 编辑器里。格式选 CSV，单位毫米。') },
          bom: { menu: [t('工具'), t('生成物料清单')], note: t('在原理图编辑器里，导出成 CSV。') },
        },
      };
    case 'altium':
      return {
        steps: {
          gerber: {
            menu: ['File', 'Fabrication Outputs', 'Gerber Files'],
            note: t('在 PCB 编辑器里；Units 选 Millimeters、Outputs 选 filename.*（gtl、gbl…）；钻孔在同一个菜单的 NC Drill Files。'),
          },
          cpl: {
            menu: ['File', 'Assembly Outputs', 'Generates pick and place files'],
            note: t('格式选 CSV、单位 mm、分隔符逗号，不要勾 Y-翻转底层元件。'),
          },
          bom: {
            menu: ['File', 'Assembly Outputs', 'BOM_Supplier Part / BOM_Manufacturer Part'],
            note: t('在拣料文件对话框左侧勾选这两列一起导出（列里是 C 编号或型号），或者在 Comment 里写 C 编号。'),
          },
        },
      };
    case 'eagle':
      return {
        steps: {
          gerber: { menu: [t('CAM 处理器')], note: t('用打样厂给的 CAM 模板导出 Gerber 和钻孔。') },
          cpl: { menu: ['ULP', 'mountsmd.ulp'], note: t('在板图编辑器里运行，得到 .mnt（顶层）和 .mnb（底层）。') },
          bom: { menu: ['ULP', 'bom.ulp'], note: t('在原理图编辑器里运行，导出成 CSV。') },
        },
      };
    default:
      return {
        steps: {
          gerber: { note: t('在“制造输出”“Fabrication”或“CAM”里，导出 Gerber 和钻孔文件。') },
          cpl: { note: t('也叫 CPL、Pick and Place、Centroid、贴片坐标、元件位置，一般在“装配输出”“Assembly”或“报告”里。') },
          bom: { note: t('也叫物料清单、Bill of Materials，一般在“报告”“Reports”里。') },
        },
      };
  }
}

const TITLE: Record<Kind, () => string> = { gerber: () => 'Gerber', cpl: () => t('坐标文件'), bom: () => 'BOM' };
/** 这样文件管什么（和首页那三张纸说的一样） */
const GIVES: Record<Kind, () => string> = { gerber: () => t('板子外形和焊盘'), cpl: () => t('每个器件焊在哪'), bom: () => t('型号和 C 编号') };

/** 帮助弹窗：选自己用的 EDA，看三样文件各在哪个菜单导出。focus = 打开时突出哪几样（首页上还缺的） */
export function ExportHelp({ onClose, focus = [] }: { onClose: () => void; focus?: Kind[] }) {
  const [eda, setEda] = useState<Eda>(() => (localStorage.getItem(EDA_KEY) as Eda | null) ?? 'altium');
  const pick = (e: Eda) => {
    setEda(e);
    localStorage.setItem(EDA_KEY, e);
  };
  const g = guide(eda);
  return (
    <Modal
      title={t('这三样文件怎么导出')}
      icon="help"
      class="help-modal"
      onClose={onClose}
      actions={
        <button class="primary" onClick={onClose}>
          {t('知道了')}
        </button>
      }
    >
      <p class="modal-text">{t('就是做板、贴片时交给工厂的那三样文件。选你用的 EDA：')}</p>
      <div class="eh-eda">
        <Seg<Eda>
          label={t('用的 EDA')}
          value={eda}
          onChange={pick}
          options={[
            { value: 'altium', label: 'Altium' },
            { value: 'kicad', label: 'KiCad' },
            { value: 'jlcpro', label: t('嘉立创专业版') },
            { value: 'jlcstd', label: t('嘉立创标准版') },
            { value: 'eagle', label: 'Eagle' },
            { value: 'other', label: t('其他') },
          ]}
        />
      </div>
      {g.tip && (
        <p class="eh-tip">
          <Icon name="info" size={14} />
          {g.tip}
        </p>
      )}
      <ol class="eh-steps" key={eda}>
        {(['gerber', 'cpl', 'bom'] as Kind[]).map((k, i) => {
          const s = g.steps[k];
          return (
            <li key={k} class={`eh-step${focus.includes(k) ? ' is-focus' : ''}`} style={{ '--d': `${i * 40}ms` }}>
              <svg class="eh-sheet" viewBox="0 0 56 68" aria-hidden="true">
                <path d="M6 3h33l11 11v51H6z" class="ks-page" />
                <path d="M39 3v11h11" class="ks-fold" />
                <SheetArt kind={k} />
              </svg>
              <div class="eh-body">
                <b>
                  {TITLE[k]()}
                  <small>{GIVES[k]()}</small>
                  {focus.includes(k) && <span class="eh-miss">{t('还缺这样')}</span>}
                </b>
                {s.menu && (
                  <span class="eh-menu">
                    {s.menu.map((m, j) => (
                      <span key={j} class="eh-seg">
                        {j > 0 && <Icon name="next" size={12} />}
                        <kbd>{m}</kbd>
                      </span>
                    ))}
                  </span>
                )}
                <span class="eh-note">{s.note}</span>
              </div>
            </li>
          );
        })}
      </ol>
      <ul class="eh-more">
        <li>{t('三样导出到同一个文件夹，导入时把整个文件夹里的文件一次全选，或者打包成 zip。')}</li>
        <li>{t('不同软件版本的菜单名可能略有不同，找意思相近的那一项就行。')}</li>
      </ul>
    </Modal>
  );
}
