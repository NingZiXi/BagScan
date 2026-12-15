/**
 * BagScan 料袋助手 —— 嘉立创EDA 专业版扩展入口
 *
 * 核心功能都在面板里（iframe/index.html，由 app/ 以 `pnpm build:eda` 单文件构建生成）。
 * 面板内的脚本可以直接使用全局 `eda` 对象读取板子、选中器件、画指示标记。
 * 这里只负责注册菜单和打开面板。
 */

const PANEL_ID = 'bagscan';

// eslint-disable-next-line unused-imports/no-unused-vars
export function activate(status?: 'onStartupFinished', arg?: string): void {}

/** 打开料袋助手面板 */
export async function openPanel(): Promise<void> {
	if (await eda.sys_IFrame.isIFrameAlreadyExist(PANEL_ID)) {
		await eda.sys_IFrame.showIFrame(PANEL_ID);
		return;
	}
	await eda.sys_IFrame.openIFrame('/iframe/index.html', 1200, 760, PANEL_ID, {
		// 跟着嘉立创的界面语言（locales/*.json）
		title: eda.sys_I18n.text('BagScan 料袋助手'),
		maximizeButton: true,
		minimizeButton: true,
		grayscaleMask: false,
	});
}
