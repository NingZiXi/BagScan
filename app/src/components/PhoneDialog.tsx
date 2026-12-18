import { useEffect, useMemo, useState } from 'preact/hooks';
import { renderSVG } from 'uqr';
import { hostKind } from '../lib/host';
import { inDesktop } from '../lib/desktop';
import { DESKTOP_DOWNLOAD_URL, helperDownloadUrl, helperOs, helperSupported, lanStatus, phoneUrl, type LanInfo } from '../lib/lan';
import { inEda, openExternalUrl } from '../lib/jlceda';
import { canSaveHelper, saveHelperInstaller } from '../lib/saveFile';
import { errText, t } from '../lib/i18n';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { PhoneLinkAnim } from './ModeAnim';

interface Props {
  /** undefined = 正在找；null = 没找到局域网助手 */
  info: LanInfo | null | undefined;
  received: number;
  tasks: number;
  onRetry: () => void;
  onClose: () => void;
}

/** 下载助手安装程序：嘉立创里直接从插件包保存；网页版给下载链接或文件名 */
export function HelperDownload({ label: labelProp, onSaved }: { label?: string; /** 给了就由调用方显示“已保存”说明，按钮旁不再挤一行字 */ onSaved?: () => void }) {
  const label = labelProp ?? t('下载 BagScan 助手');
  const [st, setSt] = useState<'idle' | 'saving' | 'saved' | { err: string }>('idle');
  if (canSaveHelper())
    return (
      <span class="helper-dl">
        <button
          class={st === 'saved' && onSaved ? '' : 'primary'}
          disabled={st === 'saving'}
          onClick={async () => {
            setSt('saving');
            try {
              await saveHelperInstaller();
              setSt('saved');
              onSaved?.();
            } catch (e) {
              setSt({ err: errText(e) });
            }
          }}
        >
          <Icon name="download" size={15} /> {st === 'saving' ? t('正在保存…') : st === 'saved' && onSaved ? t('重新保存') : label}
        </button>
        {st === 'saved' && !onSaved && <span class="ok">{t('已保存，到保存的位置双击“BagScan助手安装程序.exe”')}</span>}
        {typeof st === 'object' && <span class="err">{st.err}</span>}
      </span>
    );
  return (
    <a class="button primary" href={helperDownloadUrl()} target="_blank" rel="noreferrer" onClick={openInBrowser}>
      <Icon name="download" size={15} /> {label}
    </a>
  );
}

/** 嘉立创面板里的链接打不开：走客户端的打开网址接口，用系统浏览器下载 */
function openInBrowser(e: MouseEvent) {
  if (!inEda()) return;
  e.preventDefault();
  void openExternalUrl((e.currentTarget as HTMLAnchorElement).href);
}

/** 下载后怎么装：每个系统不一样 */
function HelperInstallStep() {
  const os = helperOs();
  if (os === 'mac')
    return <li>{t('解压下载的 BagScanHelper-macOS.zip，双击 BagScan Helper，按提示安装（需要 macOS 12 及以上）。如果提示无法验证开发者，到“系统设置 → 隐私与安全性”里点“仍要打开”（助手没有经过苹果公证）。')}</li>;
  if (os === 'linux') return <li>{t('给下载的 BagScanHelper-Linux 加上可执行权限（右键 → 属性里勾选“允许作为程序执行”，或在终端里 chmod +x），然后运行它，按提示安装。')}</li>;
  return <li>{t('双击保存下来的安装程序；Windows 问“是否允许此应用对你的设备进行更改”时点“是”（只是让手机能连进来）。如果弹出蓝色的“Windows 已保护你的电脑”，点“更多信息”→“仍要运行”（安装程序还没有数字签名）。')}</li>;
}

/** 等这么久手机还没连上，就给出排查提示 */
const HELP_AFTER = 20_000;

/** 手机扫码传照片：显示给手机扫的二维码和连接状态；手机迟迟连不上时按自检结果给出具体原因 */
export function PhoneDialog({ info, received, tasks, onRetry, onClose }: Props) {
  const [ip, setIp] = useState<string | null>(null);
  const [live, setLive] = useState<LanInfo | null>(null);
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const cur = live ?? info;
  const addr = ip ?? cur?.ips[0]?.address;
  const url = cur && addr ? phoneUrl(cur, addr) : '';
  const svg = useMemo(() => (url ? renderSVG(url, { border: 2, ecc: 'M' }) : ''), [url]);

  // 打开期间轮询助手：手机连上没有、自检结果
  useEffect(() => {
    if (!info) return;
    let stop = false;
    const tick = async () => {
      try {
        const s = await lanStatus(info);
        if (!stop) setLive(s);
      } catch {
        /* 下次再试 */
      }
      if (!stop) setNow(Date.now());
    };
    tick();
    const tm = setInterval(tick, 2500);
    return () => {
      stop = true;
      clearInterval(tm);
    };
  }, [info]);

  const phoneOn = cur?.phoneAgo != null && cur.phoneAgo < 8000;
  const everPhone = cur?.phoneAgo != null;
  const diag = cur?.diag;
  // 能确定原因的（旧版助手、防火墙没放行）马上只显示这一条；其他情况等一会儿还没连上再列出几种可能
  const oldHelper = !!cur && cur.base !== '' && !diag;
  const keyIssue = oldHelper || diag?.firewall === 'missing';
  const showHelp = !!cur && !phoneOn && (keyIssue || (!everPhone && now - since > HELP_AFTER));
  const nicName = cur?.ips.find((x) => x.address === addr)?.name;
  const net = diag?.networks.find((n) => n.alias === nicName);
  const wifi = net && /wlan|wi-?fi|无线/i.test(net.alias) ? net.name : null;

  return (
    <Modal title={t('连接手机')} icon="phone" class="phone-dialog" onClose={onClose}>
        {info === undefined ? (
          <p>{inDesktop() ? t('正在连接…') : t('正在连接 BagScan 助手（没在运行的话会自动启动它，稍等几秒）…')}</p>
        ) : info === null && !helperSupported() ? (
          <div class="phone-setup">
            <p>
              <b>{t('手机连电脑要用到 BagScan 助手，它只有 Windows、macOS、Linux 版')}</b>
              {t('，这台设备上用不了手机扫码和手机拍照。')}
            </p>
            <p>{t('其余功能都能正常用：')}</p>
            <ul>
              <li>{t('拍照建库：手机拍的照片用微信、QQ、隔空投送传到电脑，在“照片找料 → 拍照建库”里点“添加照片”；')}</li>
              <li>{t('扫码焊接：用 USB 扫码枪扫料袋，或者直接输入 C 编号；')}</li>
              <li>{t('核对匹配、取料焊接都能正常用。')}</li>
            </ul>
            <button onClick={onClose}>{t('知道了')}</button>
          </div>
        ) : info === null ? (
          <div class="phone-setup">
            <p>
              {t('手机连电脑要用到')} <b>{t('BagScan 助手')}</b>
              {hostKind() === 'jlceda' ? (
                <>
                  {t('：插件在嘉立创里不能直接接收手机的连接，需要这个小程序帮忙。')}
                  <b>{t('只需要装一次')}</b>
                  {t('，以后打开插件时它会自动在后台启动，关掉嘉立创后自动退出，不用管它。')}
                </>
              ) : (
                <>
                  {t('：浏览器里的网页不能直接接收手机的连接，需要这个小程序帮忙。')}
                  <b>{t('只需要装一次')}</b>
                  {t('。')}
                </>
              )}
            </p>
            <ol>
              <li>
                <HelperDownload />
              </li>
              <HelperInstallStep />
              <li>{t('装好后点“已装好，重新连接”')}</li>
            </ol>
            <button onClick={onRetry}>{t('已装好，重新连接')}</button>
            <p class="muted">
              {t('不想装也可以：手机拍的照片用微信、QQ 传到电脑，在“照片找料 → 拍照建库”里点“添加照片”，效果一样。装过了还连不上：再双击一次安装程序就会重新启动它。')}
            </p>
          </div>
        ) : !cur?.ips.length ? (
          <div class="phone-setup">
            <p>{t('电脑没有连上任何 Wi-Fi / 热点（找不到局域网地址）。让电脑和手机连同一个 Wi-Fi，或电脑连上手机开的热点，然后重试。')}</p>
            <button class="primary" onClick={onRetry}>
              {t('重试')}
            </button>
          </div>
        ) : (
          <div class="phone-body">
            <div class="phone-qr" dangerouslySetInnerHTML={{ __html: svg }} />
            <div class="phone-info">
              <div class={`phone-link ${phoneOn ? 'is-on' : ''}`}>
                {phoneOn ? (
                  <>
                    <Icon name="check" size={15} /> {t('手机已连上')}
                  </>
                ) : everPhone ? (
                  <>{t('手机暂时没在线（页面在后台或锁屏了）')}</>
                ) : (
                  <>
                    <Icon name="refresh" size={14} class="spin" /> {t('等手机扫码…')}
                  </>
                )}
              </div>
              <PhoneLinkAnim />
              <p class="phone-wifi">
                {wifi ? (
                  <>
                    {t('手机连 Wi-Fi')} <b>{wifi}</b>
                    {t('，再用相机扫左边的二维码')}
                  </>
                ) : (
                  t('手机和电脑连同一个 Wi-Fi（或电脑连手机热点），再用相机扫左边的二维码')
                )}
              </p>
              {cur.ips.length > 1 && (
                <label class="phone-ip">
                  {t('电脑地址')}
                  <select value={addr} onChange={(e) => setIp((e.target as HTMLSelectElement).value)}>
                    {cur.ips.map((x) => (
                      <option key={x.address} value={x.address}>
                        {x.address}（{x.name}）
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div class="phone-url">
                <code>{url}</code>
              </div>
              {(received > 0 || tasks > 0) && (
                <div class="phone-stat">
                  <Icon name="check" size={14} />
                  {[received ? t('已收到 {n} 张', { n: received }) : '', tasks ? t('{n} 袋没读出的标签已发到手机“补拍标签”', { n: tasks }) : ''].filter(Boolean).join(' · ')}
                </div>
              )}
              {showHelp && (
                <div class="phone-help">
                  <b>{keyIssue ? t('手机连不上的原因') : t('手机扫了打不开？')}</b>
                  <ul>
                    {diag?.firewall === 'missing' &&
                      (inDesktop() ? (
                        <li class="is-key">
                          {t('BagScan 的防火墙放行没加上：重新运行一次 BagScan 安装程序（覆盖安装就行），Windows 询问时点“是”。')}
                          <div>
                            <a class="button" href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">
                              <Icon name="download" size={15} /> {t('下载安装程序')}
                            </a>
                          </div>
                        </li>
                      ) : (
                        <li class="is-key">
                          {t('BagScan 助手的防火墙放行没加上：再运行一次安装程序，Windows 询问时点“是”。')}
                          <div>
                            <HelperDownload label={t('重新下载安装程序')} />
                          </div>
                        </li>
                      ))}
                    {oldHelper && (
                      <li class="is-key">
                        {t('电脑上运行的是旧版局域网助手（开发用的 pnpm lan）：关掉它的窗口，安装 BagScan 助手。')}
                        <div>
                          <HelperDownload />
                        </div>
                      </li>
                    )}
                    {!keyIssue && (
                      <>
                        <li>{wifi ? t('确认手机连的是「{wifi}」，不是别的 Wi-Fi 或流量。', { wifi }) : t('确认手机和电脑连的是同一个 Wi-Fi。')}</li>
                        <li>
                          {t('公司、学校、实验室和访客 Wi-Fi 常常不让设备互相访问。最省事的办法：')}
                          <b>{t('手机开热点，电脑连上手机热点')}</b>
                          {t('，再扫一次。')}
                        </li>
                        {cur.ips.length > 1 && <li>{t('换上面的“电脑地址”再扫。')}</li>}
                        <li>{t('微信里打不开时，点右上角“…”选“在浏览器打开”。')}</li>
                      </>
                    )}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}
    </Modal>
  );
}
