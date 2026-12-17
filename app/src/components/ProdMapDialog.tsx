// 生产文件导入：有表格认不出哪列是位号、坐标时，让用户自己指定。
// 每列上方一个下拉框；指定了 X、Y 就当坐标文件，否则当 BOM。
import { useState } from 'preact/hooks';
import { Modal } from './Modal';
import { t } from '../lib/i18n';
import { ROLES, type ColMap, type Role, type TableInfo, type Unit } from '../lib/prodFiles';

export type MapResult = Record<string, { cols: ColMap; unit?: Unit; kind: 'cpl' | 'bom'; header: number }>;

/** 角色的显示名（中文原文，显示时 t()） */
const ROLE_LABEL: Record<Role, string> = {
  ref: '位号', // i18n-ignore：显示时 t()
  x: 'X 坐标', // i18n-ignore：显示时 t()
  y: 'Y 坐标', // i18n-ignore：显示时 t()
  layer: '面（顶 / 底）', // i18n-ignore：显示时 t()
  rot: '角度', // i18n-ignore：显示时 t()
  value: '值', // i18n-ignore：显示时 t()
  footprint: '封装', // i18n-ignore：显示时 t()
  lcsc: 'C 编号', // i18n-ignore：显示时 t()
  mpn: '型号', // i18n-ignore：显示时 t()
  qty: '数量', // i18n-ignore：显示时 t()
  dnp: '不贴', // i18n-ignore：显示时 t()
};

interface Props {
  tables: TableInfo[];
  onApply: (m: MapResult) => void;
  onCancel: () => void;
}

export function ProdMapDialog({ tables, onApply, onCancel }: Props) {
  const [cur, setCur] = useState(0);
  const [state, setState] = useState(() =>
    tables.map((x) => ({ header: Math.max(x.header, 0), hasHeader: x.header >= 0, cols: { ...x.cols } as ColMap, unit: x.unit as Unit | undefined, use: true })),
  );
  const tb = tables[cur];
  const st = state[cur];
  const set = (patch: Partial<(typeof state)[number]>) => setState((s) => s.map((x, i) => (i === cur ? { ...x, ...patch } : x)));
  const roleOf = (c: number) => (Object.entries(st.cols) as [Role, number][]).find(([, i]) => i === c)?.[0] ?? '';
  const setRole = (c: number, role: Role | '') => {
    const cols: ColMap = {};
    for (const [r, i] of Object.entries(st.cols) as [Role, number][]) if (i !== c && r !== role) cols[r] = i;
    if (role) cols[role] = c;
    set({ cols });
  };
  const start = st.hasHeader ? st.header + 1 : 0;
  const preview = tb.rows.slice(start, start + 8);
  const width = Math.max(1, ...tb.rows.slice(0, 40).map((r) => r.length));
  const kindOf = (cols: ColMap) => (cols.x !== undefined && cols.y !== undefined ? 'cpl' : 'bom');
  const ready = state.some((s) => s.use && s.cols.ref !== undefined);

  const apply = () => {
    const m: MapResult = {};
    state.forEach((s, i) => {
      if (!s.use || s.cols.ref === undefined) return;
      m[tables[i].name] = { cols: s.cols, unit: s.unit, kind: kindOf(s.cols), header: s.hasHeader ? s.header : -1 };
    });
    onApply(m);
  };

  return (
    <Modal
      class="modal-wide pm-dialog"
      icon="file"
      title={t('指定表格里的列')}
      onClose={onCancel}
      actions={
        <>
          <button onClick={onCancel}>{t('取消')}</button>
          <button class="primary" disabled={!ready} onClick={apply}>
            {t('导入')}
          </button>
        </>
      }
    >
      <p class="modal-text">{t('没认出这些表格的列。在每列上方选它是什么：至少要有“位号”；选了 X、Y 坐标就当坐标文件，否则当 BOM。')}</p>
      {tables.length > 1 && (
        <div class="pm-tabs">
          {tables.map((x, i) => (
            <button key={x.name} class={i === cur ? 'is-on' : ''} onClick={() => setCur(i)}>
              {x.name}
            </button>
          ))}
        </div>
      )}
      <div class="pm-opts">
        <label>
          <input type="checkbox" checked={st.use} onChange={(e) => set({ use: (e.target as HTMLInputElement).checked })} /> {t('导入这个文件')}
        </label>
        <label>
          <input type="checkbox" checked={st.hasHeader} onChange={(e) => set({ hasHeader: (e.target as HTMLInputElement).checked })} /> {t('有表头，在第')}
          <input type="number" min={1} max={tb.rows.length} value={st.header + 1} disabled={!st.hasHeader} onInput={(e) => set({ header: Math.max(0, Number((e.target as HTMLInputElement).value) - 1) })} />
          {t('行')}
        </label>
        {kindOf(st.cols) === 'cpl' && (
          <label>
            {t('坐标单位')}
            <select value={st.unit ?? ''} onChange={(e) => set({ unit: ((e.target as HTMLSelectElement).value || undefined) as Unit | undefined })}>
              <option value="">{t('自动判断')}</option>
              <option value="mm">mm</option>
              <option value="mil">mil</option>
              <option value="in">inch</option>
            </select>
          </label>
        )}
        <span class="pm-kind">{kindOf(st.cols) === 'cpl' ? t('当作：坐标文件') : t('当作：BOM')}</span>
      </div>
      <div class="pm-table">
        <table>
          <thead>
            <tr>
              {Array.from({ length: width }, (_, c) => (
                <th key={c}>
                  <select value={roleOf(c)} class={roleOf(c) ? 'is-set' : ''} onChange={(e) => setRole(c, (e.target as HTMLSelectElement).value as Role | '')}>
                    <option value="">{t('（不用）')}</option>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(ROLE_LABEL[r])}
                      </option>
                    ))}
                  </select>
                </th>
              ))}
            </tr>
            {st.hasHeader && (
              <tr class="pm-head">
                {Array.from({ length: width }, (_, c) => (
                  <th key={c}>{tb.rows[st.header]?.[c] ?? ''}</th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {preview.map((r, i) => (
              <tr key={i}>
                {Array.from({ length: width }, (_, c) => (
                  <td key={c}>{r[c] ?? ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
