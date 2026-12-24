// 本地持久化：料袋库 JSON 和照片原图都存在浏览器 IndexedDB 里，离线可用、刷新不丢。
import { createStore, del, entries, get, keys, promisifyRequest, set } from 'idb-keyval';
import type { Board, Inventory, Session } from '@schema/types';
import type { BoardArt } from './boardArt';
import type { BoardProgress } from './boardSwitch';

const db = createStore('bagscan', 'kv');

export const emptyInventory = (): Inventory => ({ format: 'bagscan.inventory', version: 1, photos: [], bags: [] });

export async function loadInventory(): Promise<Inventory> {
  return (await get<Inventory>('inventory', db)) ?? emptyInventory();
}

export function saveInventory(inv: Inventory): Promise<void> {
  return set('inventory', inv, db);
}

export const emptySession = (): Session => ({ format: 'bagscan.session', version: 1, matches: [], picked: [], soldered: [] });

export const loadBoard = () => get<Board>('board', db);
export const saveBoard = (b: Board) => set('board', b, db);
export const clearBoard = () => del('board', db);
export const loadSession = async (): Promise<Session> => (await get<Session>('session', db)) ?? emptySession();
export const saveSession = (s: Session) => set('session', s, db);
/** 每块板子各自的进度（换板子时存 / 读回时恢复），按板名区分 */
/** 每块板子各自的进度；key 用 boardKey(board)（有板名就是板名） */
export const loadBoardProgress = (key: string) => get<BoardProgress>(`progress:${key}`, db);
export const saveBoardProgress = (key: string, p: BoardProgress) => set(`progress:${key}`, p, db);
export const deleteBoardProgress = (key: string) => del(`progress:${key}`, db);

export function savePhotoBlob(id: string, blob: Blob): Promise<void> {
  return set(`photo:${id}`, blob, db);
}

export function loadPhotoBlob(id: string): Promise<Blob | undefined> {
  return get<Blob>(`photo:${id}`, db);
}

export async function deletePhoto(id: string): Promise<void> {
  await del(`photo:${id}`, db);
}

/** 本地所有数据（完整备份用） */
export const allEntries = () => entries<string, unknown>(db);
/**
 * 用备份整体替换本地数据。清空和写入在同一个事务里：写到一半出错（存储空间不够、页面被关）
 * 整个事务回滚，原来的数据原样保留，不会出现“清空了但备份没写进去”。
 */
export function replaceAll(items: [string, unknown][]): Promise<void> {
  return db('readwrite', (store) => {
    store.clear();
    for (const [k, v] of items) store.put(v, k);
    return promisifyRequest(store.transaction);
  });
}

export async function clearAll(): Promise<void> {
  for (const k of await keys(db)) await del(k, db);
}

// 真实板图（Gerber 渲染的 SVG），跟着当前板子走；换板子时清掉
export const loadBoardArt = () => get<BoardArt>('boardArt', db);
export const saveBoardArt = (a: BoardArt) => set('boardArt', a, db);
export const clearBoardArt = () => del('boardArt', db);
