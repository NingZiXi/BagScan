import { describe, expect, it } from 'vitest';
import type { Board, Session } from '@schema/types';
import { boardKey, sameBoard, switchSession } from './boardSwitch';

const board = (name: string | undefined, refs: string[]): Board =>
  ({ format: 'bagscan.board', version: 1, name, source: { tool: 'jlceda' }, components: refs.map((ref) => ({ ref })) }) as unknown as Board;
const sess = (p: Partial<Session>): Session => ({ format: 'bagscan.session', version: 1, matches: [], picked: [], soldered: [], ...p });

describe('switchSession', () => {
  it('同一块板重新读取：保留进度，去掉已经没有的位号', () => {
    const cur = sess({ board: 'A', soldered: ['R1', 'R9'], picked: ['bag1'], matches: [{ ref: 'R9', bag: 'b' } as never] });
    const r = switchSession(cur, board('A', ['R1', 'R2']), board('A', ['R1', 'R2']));
    expect(r.session.soldered).toEqual(['R1']);
    expect(r.session.picked).toEqual(['bag1']);
    expect(r.session.matches).toEqual([]);
    expect(r.archive).toBeUndefined();
  });

  it('之前没有板子：沿用当前进度', () => {
    const r = switchSession(sess({ soldered: ['R1'] }), null, board('A', ['R1']));
    expect(r.session.soldered).toEqual(['R1']);
    expect(r.session.board).toBe('A');
  });

  it('换成另一块板：旧进度存起来，新板从零开始，同名位号不会带过去', () => {
    const cur = sess({ board: 'A', soldered: ['R1', 'C3'], picked: ['bag1'], skipped: ['b:bag2'], matches: [{ ref: 'R1', bag: 'b' } as never] });
    const r = switchSession(cur, board('A', ['R1', 'C3']), board('B', ['R1', 'C3']));
    expect(r.session).toMatchObject({ board: 'B', soldered: [], picked: [], skipped: [], matches: [] });
    expect(r.archive).toEqual({ soldered: ['R1', 'C3'], picked: ['bag1'], skipped: ['b:bag2'], matches: [{ ref: 'R1', bag: 'b' }] });
  });

  it('读回之前焊过的板：恢复它存着的进度', () => {
    const r = switchSession(sess({ board: 'B' }), board('B', ['U1']), board('A', ['R1', 'C3']), { soldered: ['R1'], picked: ['bag1'], matches: [] });
    expect(r.session).toMatchObject({ board: 'A', soldered: ['R1'], picked: ['bag1'] });
    expect(r.archive).toEqual({ matches: [], picked: [], soldered: [], skipped: [] }); // B 上是空的也存，免得以后读回更早的旧进度
  });

  it('没有板名的板子按位号区分，不会把进度带到另一块无名板上', () => {
    const a = board(undefined, ['R1', 'R2', 'C1', 'C2', 'U1']);
    const b = board(undefined, ['R1', 'D1', 'D2', 'Q1', 'J1']);
    expect(sameBoard(a, b)).toBe(false);
    expect(boardKey(a)).not.toBe(boardKey(b));
    const r = switchSession(sess({ soldered: ['R1'] }), a, b);
    expect(r.session.soldered).toEqual([]);
    // 同一块无名板改了一个器件重新读取：仍算同一块
    expect(sameBoard(a, board(undefined, ['R1', 'R2', 'C1', 'C2', 'U1', 'U2']))).toBe(true);
    expect(boardKey(board('A', ['R1']))).toBe('A');
  });
});
