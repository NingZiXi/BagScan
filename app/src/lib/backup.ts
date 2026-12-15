// 完整备份：本地 IndexedDB 里的所有数据（料袋库、照片原图、板子、真实板图、匹配和焊接进度、各块板子的进度）打成一个 zip。
// 换电脑、重装扩展、清空前留底都用它；恢复时整体替换本地数据。
// 格式：manifest.json 列出每一项（键、类型、文件）；JSON 数据里的类型化数组（3D 模型）单独存成 bin 文件。
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { t } from './i18n';

export const BACKUP_FORMAT = 'bagscan.backup';

interface Entry {
  key: string;
  kind: 'json' | 'blob';
  file: string;
  /** blob 的 MIME 类型 */
  type?: string;
}
interface Manifest {
  format: typeof BACKUP_FORMAT;
  version: 1;
  createdAt: string;
  entries: Entry[];
}

const TYPED = { Float32Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, Float64Array } as const;
type TypedName = keyof typeof TYPED;
type TypedArr = InstanceType<(typeof TYPED)[TypedName]>;
const typedName = (v: unknown): TypedName | null => {
  for (const n of Object.keys(TYPED) as TypedName[]) if (v instanceof TYPED[n]) return n;
  return null;
};

/** 键名变成安全的文件名（照片 id、板名里可能有中文和符号） */
const safe = (k: string, i: number) => `${String(i).padStart(4, '0')}-${k.replace(/[^\w.-]+/g, '_').slice(0, 60)}`;
const EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

export async function buildBackup(items: [string, unknown][], now = new Date()): Promise<Uint8Array> {
  const files: Zippable = {};
  const entries: Entry[] = [];
  let bin = 0;
  for (const [i, [key, value]] of items.entries()) {
    if (value instanceof Blob) {
      const file = `photos/${safe(key, i)}${EXT[value.type] ?? ''}`;
      // 照片本来就是压缩过的，不再压
      files[file] = [new Uint8Array(await value.arrayBuffer()), { level: 0 }];
      entries.push({ key, kind: 'blob', file, type: value.type });
      continue;
    }
    const text = JSON.stringify(value, (_k, v) => {
      const t = typedName(v);
      if (!t) return v;
      const f = `bin/${bin++}.bin`;
      const a = v as TypedArr;
      files[f] = new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength));
      return { __typed: t, file: f };
    });
    const file = `data/${safe(key, i)}.json`;
    files[file] = strToU8(text);
    entries.push({ key, kind: 'json', file });
  }
  const manifest: Manifest = { format: BACKUP_FORMAT, version: 1, createdAt: now.toISOString(), entries };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(files, { level: 6 });
}

export function parseBackup(zip: Uint8Array): [string, unknown][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip);
  } catch {
    throw new Error(t('不是 BagScan 备份文件（打不开压缩包）'));
  }
  const m = files['manifest.json'];
  const manifest = m ? (JSON.parse(strFromU8(m)) as Manifest) : null;
  if (manifest?.format !== BACKUP_FORMAT) throw new Error(t('不是 BagScan 备份文件（缺少 manifest.json）'));
  if (manifest.version > 1) throw new Error(t('这个备份是新版 BagScan 做的，请先升级插件再恢复'));
  const need = (f: string) => {
    const d = files[f];
    if (!d) throw new Error(t('备份文件不完整：缺少 {file}', { file: f }));
    return d;
  };
  return manifest.entries.map((e): [string, unknown] => {
    if (e.kind === 'blob') return [e.key, new Blob([need(e.file) as Uint8Array<ArrayBuffer>], { type: e.type ?? '' })];
    const value = JSON.parse(strFromU8(need(e.file)), (_k, v) => {
      if (v && typeof v === 'object' && typeof v.__typed === 'string' && v.__typed in TYPED) {
        const d = need(v.file);
        const C = TYPED[v.__typed as TypedName];
        const buf = d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer;
        return new C(buf);
      }
      return v;
    });
    return [e.key, value];
  });
}

/** 备份里有什么（恢复前给用户确认） */
export function describeBackup(items: [string, unknown][]): { bags: number; photos: number; board?: string; createdAt?: string } {
  const inv = items.find(([k]) => k === 'inventory')?.[1] as { bags?: unknown[]; photos?: unknown[] } | undefined;
  const board = items.find(([k]) => k === 'board')?.[1] as { name?: string } | undefined;
  return { bags: inv?.bags?.length ?? 0, photos: inv?.photos?.length ?? 0, board: board ? (board.name ?? t('未命名板子')) : undefined };
}
