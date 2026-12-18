// 保存文件：嘉立创面板里用 EDA 的保存接口（iframe 里 <a download> 常常没反应），桌面版弹系统“另存为”，网页里用 <a download>
import { t } from './i18n';
import { desktopSave, inDesktop } from './desktop';
import { inEda } from './jlceda';
import { helperOs } from './lan';

declare const eda: any; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function saveBlob(blob: Blob, name: string): Promise<void> {
  if (inEda()) {
    await eda.sys_FileSystem.saveFile(new File([blob], name, { type: blob.type }), name);
    return;
  }
  if (inDesktop()) {
    await desktopSave(blob, name);
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 插件包里附带的 BagScan 助手安装程序（app/lan/build-helper.mjs 生成） */
const HELPER_IN_PLUGIN = 'helper/BagScanHelper.exe';

/** 能不能直接从插件里保存助手安装程序（只有在 Windows 上的嘉立创里才行：插件包里带的是 Windows 版） */
export const canSaveHelper = () => inEda() && helperOs() === 'windows';

/** 把助手安装程序存到电脑上（弹 EDA 的保存对话框） */
export async function saveHelperInstaller(): Promise<void> {
  const f: File | undefined = await eda.sys_FileSystem.getExtensionFile(HELPER_IN_PLUGIN);
  if (!f) throw new Error(t('插件包里没有找到助手安装程序，请重新安装插件'));
  await eda.sys_FileSystem.saveFile(f, t('BagScan助手安装程序.exe'));
}
