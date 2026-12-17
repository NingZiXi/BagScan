// 桌面版软件更新（和 Mason 一样用 Tauri 的更新插件）：
//
// 1. 启动时检查 GitHub Release 上的 latest.json（地址、公钥在 desktop/src-tauri/tauri.conf.json；设置里能关）。
//    只检查，不下载：有新版就在右下角提示，点开是设置 → 关于。
// 2. 在“关于”里看更新内容，点“更新并重启”确认后才下载；下完插件用公钥校验签名，签名不对不会装。
// 3. 校验通过就安装：Windows 上安装程序接手，装完自动重新打开。
//
// 只在桌面版用：嘉立创扩展走扩展商店更新，网页版本来就是最新的。启动时查不到（没网、GitHub 打不开）不吭声。

import { useEffect, useState } from 'preact/hooks';
import type { Update } from '@tauri-apps/plugin-updater';

export type UpdateStatus = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'installing' | 'ready';

export interface UpdateState {
  status: UpdateStatus;
  /** 新版本号、更新内容（CHANGELOG 里这一版那段 Markdown） */
  version?: string;
  notes?: string;
  /** 已下载 / 总字节；总数不知道时为 0 */
  got: number;
  total: number;
  /** 出错时的原始信息；failed 说是哪一步 */
  error?: string;
  failed?: 'check' | 'download' | 'restart';
}

const REPO = 'https://github.com/NingZiXi/BagScan';
export const releasePage = (v?: string) => (v ? `${REPO}/releases/tag/v${v}` : `${REPO}/releases`);

let state: UpdateState = { status: 'idle', got: 0, total: 0 };
let pending: Update | null = null;
const subs = new Set<(s: UpdateState) => void>();

function setState(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  subs.forEach((f) => f(state));
}

/** 下载进度 0–100；总大小不知道时 -1 */
export function percent(s: UpdateState): number {
  return s.total > 0 ? Math.min(100, Math.round((s.got / s.total) * 100)) : -1;
}

/** 查到的新版本号（没有就是空） */
export const getUpdateVersion = () => state.version ?? '';

/** 组件里用：跟着更新状态重新渲染 */
export function useUpdate(): UpdateState {
  const [s, set] = useState(state);
  useEffect(() => {
    subs.add(set);
    set(state);
    return () => void subs.delete(set);
  }, []);
  return s;
}

const busy = () => ['checking', 'downloading', 'installing'].includes(state.status);

/** 检查有没有新版（只查，不下载）。quiet：启动时自动查，出错不显示。返回是否有新版 */
export async function checkUpdate(quiet = false): Promise<boolean> {
  if (busy() || state.status === 'ready') return state.status === 'available';
  setState({ status: 'checking', error: undefined, failed: undefined });
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const next = await check({ timeout: 15000 });
    await pending?.close().catch(() => {});
    pending = next;
    setState(next ? { status: 'available', version: next.version, notes: next.body ?? '' } : { status: 'latest' });
    return !!next;
  } catch (e) {
    // 之前查到过新版就还停在“有新版”
    setState({ status: pending ? 'available' : 'idle', ...(quiet ? {} : { error: String(e), failed: 'check' as const }) });
    return !!pending;
  }
}

/** 更新并重启：下载 → 校验签名 → 安装（Windows 上装完自动重新打开） */
export async function installUpdate(): Promise<void> {
  if (!pending || busy() || state.status === 'ready') return;
  setState({ status: 'downloading', got: 0, total: 0, error: undefined, failed: undefined });
  try {
    // 下载、校验和安装分开：签名不对就停在这里，不会走到安装
    await pending.download(
      (ev) => {
        if (ev.event === 'Started') setState({ total: ev.data.contentLength ?? 0 });
        else if (ev.event === 'Progress') setState({ got: state.got + ev.data.chunkLength });
      },
      { timeout: 600_000 },
    );
    setState({ status: 'installing' });
    await pending.install();
  } catch (e) {
    setState({ status: 'available', error: String(e), failed: 'download' });
    return;
  }
  // Windows 上安装程序接手、这个进程已经退出，走不到这里；别的系统要自己重启
  setState({ status: 'ready' });
  await restartApp();
}

export async function restartApp(): Promise<void> {
  try {
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
  } catch (e) {
    setState({ error: String(e), failed: 'restart' });
  }
}

/** 更新内容（Markdown）→ 标题、段落、列表，界面上按块显示 */
export type NoteBlock = { kind: 'heading' | 'paragraph'; text: string } | { kind: 'list'; items: string[] };

export function parseNotes(md: string): NoteBlock[] {
  const out: NoteBlock[] = [];
  const clean = (s: string) =>
    s
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .trim();
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^#{1,6}\s+(.*)$/);
    const li = line.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/);
    const last = out[out.length - 1];
    if (h) out.push({ kind: 'heading', text: clean(h[1]) });
    else if (li) {
      if (last?.kind === 'list') last.items.push(clean(li[1]));
      else out.push({ kind: 'list', items: [clean(li[1])] });
    } else if (last?.kind === 'list' && /^\s{2,}/.test(raw)) last.items[last.items.length - 1] += ' ' + clean(line);
    else out.push({ kind: 'paragraph', text: clean(line) });
  }
  return out;
}
