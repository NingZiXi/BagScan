// 桌面版的试用 / 授权接口：由 Electron preload 注入 window.bagScan（网页版、嘉立创面板里没有）。
// 试用期、机器码、注册码的校验都在桌面版主进程里（desktop/license.cjs），这里只负责调用。
export interface LicInfo {
  state: 'trial' | 'expired' | 'licensed';
  /** 机器码：只在到期弹出的授权页、或隐藏入口（点 Logo 10 次）里才拿得到并显示 */
  machineCode?: string;
  /** 授权到期（注册码还在但过了有效期），state 为 expired 时区分于试用期结束 */
  licenseExpired?: boolean;
  /** 已激活时的到期时间（毫秒时间戳）；null = 永久有效；undefined = 没这项 */
  expiresAt?: number | null;
}

export interface DesktopLicenseApi {
  info(): Promise<LicInfo>;
  activate(code: string): Promise<{ ok: boolean; error?: string; expiresAt?: number | null }>;
}

export const desktopLicense = (): DesktopLicenseApi | undefined => (typeof window !== 'undefined' ? window.bagScan?.license : undefined);
