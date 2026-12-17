// 桌面版（Tauri 2，源码在 ../../desktop）：同一套网页跑在桌面窗口里，本机功能通过 Tauri 调 Rust：
// 手机中转的端口、保存文件（系统“另存为”）、用浏览器打开外部链接。
// 不依赖 @tauri-apps/api：直接用 Tauri 注入的 __TAURI_INTERNALS__（官方 api 包的 invoke 也是调它）。

interface TauriInternals {
  invoke(cmd: string, args?: unknown, options?: { headers?: Record<string, string> }): Promise<unknown>;
  transformCallback(cb: (msg: unknown) => void, once?: boolean): number;
}

const tauri = (): TauriInternals | undefined => (globalThis as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;

/** 在桌面版窗口里 */
export const inDesktop = () => !!tauri();

/** 桌面版跑在 macOS 上（窗口用系统的红黄绿按钮，见 desktop/src-tauri/tauri.macos.conf.json） */
export const desktopIsMac = () => inDesktop() && /Macintosh|Mac OS X/.test(navigator.userAgent);

/** 桌面版自带的手机中转地址；没起来返回 null */
export async function desktopRelayBase(): Promise<string | null> {
  const port = (await tauri()?.invoke('relay_port')) as number | undefined;
  return port ? `http://127.0.0.1:${port}` : null;
}

/** 弹“另存为”保存文件；用户取消返回 false */
export async function desktopSave(blob: Blob, name: string): Promise<boolean> {
  const data = new Uint8Array(await blob.arrayBuffer());
  return (await tauri()!.invoke('save_file', data, { headers: { 'x-name': encodeURIComponent(name) } })) as boolean;
}

/** 用系统浏览器打开链接 */
export async function desktopOpenUrl(url: string): Promise<boolean> {
  try {
    await tauri()!.invoke('plugin:opener|open_url', { url });
    return true;
  } catch {
    return false;
  }
}

/** 桌面窗口里点外部链接（帮助、下载、项目主页）改用系统浏览器打开，不在窗口里跳走 */
export function installDesktopLinks() {
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (!/^(https?|mailto):$/.test(url.protocol) || url.origin === location.origin) return;
      e.preventDefault();
      void desktopOpenUrl(url.href);
    },
    true,
  );
}

/** 选文件（系统对话框，多选）；取消返回空数组 */
export async function desktopPickFiles(filter: string, exts: string[]): Promise<string[]> {
  return ((await tauri()!.invoke('pick_files', { filter, exts })) as string[]) ?? [];
}

/** 读出文件夹里可能是生产文件的文件（Rust 端过滤掉 3D 模型、图片、工程源文件等） */
export async function desktopReadFolder(path: string): Promise<{ name: string; bytes: Uint8Array }[]> {
  return unpack((await tauri()!.invoke('read_folder', { path })) as ArrayBuffer);
}

/** 拖进窗口的文件、文件夹：读出里面的文件（文件夹展开） */
export async function desktopReadPaths(paths: string[]): Promise<{ name: string; bytes: Uint8Array }[]> {
  return unpack((await tauri()!.invoke('read_paths', { paths })) as ArrayBuffer);
}

/** 拖着还没松手：只要文件名（文件夹展开） */
export async function desktopListPaths(paths: string[]): Promise<string[]> {
  return ((await tauri()!.invoke('list_paths', { paths })) as string[]) ?? [];
}

/** [名字长度 u32][名字][内容长度 u32][内容]……，小端 */
function unpack(raw: ArrayBuffer): { name: string; bytes: Uint8Array }[] {
  const view = new DataView(raw);
  const dec = new TextDecoder();
  const out: { name: string; bytes: Uint8Array }[] = [];
  for (let o = 0; o + 4 <= raw.byteLength;) {
    const n = view.getUint32(o, true);
    const name = dec.decode(new Uint8Array(raw, o + 4, n));
    o += 4 + n;
    const len = view.getUint32(o, true);
    out.push({ name, bytes: new Uint8Array(raw, o + 4, len) });
    o += 4 + len;
  }
  return out;
}

/** 文件夹内容的指纹（文件名、大小、修改时间）；文件夹没了返回 null */
export async function desktopFolderStamp(path: string): Promise<string | null> {
  return ((await tauri()!.invoke('folder_stamp', { path })) as string | null) ?? null;
}

// ---- 窗口：无边框，标题栏是页面自己画的顶栏 ----

const win = (cmd: string) =>
  tauri()
    ?.invoke(`plugin:window|${cmd}`, { label: 'main' })
    .catch(() => undefined) ?? Promise.resolve();
export const winMinimize = () => win('minimize');
export const winToggleMax = () => win('toggle_maximize');
export const winClose = () => win('close');
export const winStartDrag = () => win('start_dragging');
/** 页面画好第一帧再显示窗口（窗口开始是藏着的，免得闪一下白屏） */
export const winShow = () => win('show').then(() => win('set_focus'));

/** 系统拖放：桌面版窗口拦下了文件拖放，拿到的是路径（能盯着文件夹的变化），不是网页里的 File */
export type DropEvent = { type: 'enter'; paths: string[] } | { type: 'leave' } | { type: 'drop'; paths: string[] };

/** 订阅拖放事件，返回取消订阅 */
export function onDesktopDrop(cb: (e: DropEvent) => void): () => void {
  const t = tauri();
  if (!t) return () => {};
  const ids: Promise<unknown>[] = [];
  const on = (event: string, f: (payload: { paths?: string[] }) => void) => {
    const handler = t.transformCallback((msg) => f(((msg as { payload?: unknown }).payload ?? {}) as { paths?: string[] }));
    ids.push(t.invoke('plugin:event|listen', { event, target: { kind: 'Any' }, handler }).catch(() => undefined));
    return { event, handler };
  };
  const subs = [
    on('tauri://drag-enter', (p) => cb({ type: 'enter', paths: p.paths ?? [] })),
    on('tauri://drag-leave', () => cb({ type: 'leave' })),
    on('tauri://drag-drop', (p) => cb({ type: 'drop', paths: p.paths ?? [] })),
  ];
  return () => {
    subs.forEach((s, i) => void ids[i].then((eventId) => t.invoke('plugin:event|unlisten', { event: s.event, eventId }).catch(() => undefined)));
  };
}
