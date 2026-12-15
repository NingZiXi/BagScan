// 3D 板图：嘉立创导出的 OBJ（装配体，含器件模型）→ WebGL 正交俯视渲染。
// 不用 three.js：只要“从正上方/正下方看、带光照”这一种视角，自己画几百行就够了，面板体积也小。
// 坐标：OBJ 单位 mm，X 向右、Y 向上、Z 朝顶面外；板子顶面 z≈0，底面 z≈-板厚。
import { t } from './i18n';

export interface Mesh3d {
  /** 三角形顶点（已展开），xyz */
  pos: Float32Array;
  /** 每个顶点的颜色 rgb（0–255） */
  col: Uint8Array;
  /** 包围盒 [minX, minY, minZ, maxX, maxY, maxZ] */
  bbox: [number, number, number, number, number, number];
}

/** 解析 MTL：材质名 → 漫反射颜色 */
export function parseMtl(text: string): Map<string, [number, number, number]> {
  const out = new Map<string, [number, number, number]>();
  let cur = '';
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t.startsWith('newmtl ')) cur = t.slice(7).trim();
    else if (t.startsWith('Kd ') && cur) {
      const [r, g, b] = t.slice(3).trim().split(/\s+/).map(Number);
      out.set(cur, [r, g, b]);
    }
  }
  return out;
}

/** 解析 OBJ（v / f / usemtl），多边形按扇形拆三角形 */
export function parseObj(text: string, mtl: Map<string, [number, number, number]>): Mesh3d {
  const vs: number[] = [];
  const pos: number[] = [];
  const col: number[] = [];
  let rgb: [number, number, number] = [180, 180, 180];
  const bb: Mesh3d['bbox'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let i = 0;
  const n = text.length;
  while (i < n) {
    let j = text.indexOf('\n', i);
    if (j < 0) j = n;
    const c0 = text.charCodeAt(i);
    const c1 = text.charCodeAt(i + 1);
    if (c0 === 118 /* v */ && c1 === 32) {
      const p = text.slice(i + 2, j).trim().split(/\s+/);
      const x = +p[0];
      const y = +p[1];
      const z = +p[2];
      vs.push(x, y, z);
      if (x < bb[0]) bb[0] = x;
      if (y < bb[1]) bb[1] = y;
      if (z < bb[2]) bb[2] = z;
      if (x > bb[3]) bb[3] = x;
      if (y > bb[4]) bb[4] = y;
      if (z > bb[5]) bb[5] = z;
    } else if (c0 === 102 /* f */ && c1 === 32) {
      const p = text.slice(i + 2, j).trim().split(/\s+/);
      const nv = vs.length / 3;
      const idx = p.map((s) => {
        const k = parseInt(s, 10);
        return (k < 0 ? nv + k : k - 1) * 3;
      });
      for (let k = 1; k + 1 < idx.length; k++) {
        for (const v of [idx[0], idx[k], idx[k + 1]]) {
          pos.push(vs[v], vs[v + 1], vs[v + 2]);
          col.push(rgb[0], rgb[1], rgb[2]);
        }
      }
    } else if (text.startsWith('usemtl ', i)) {
      const m = mtl.get(text.slice(i + 7, j).trim());
      rgb = m ? [Math.round(m[0] * 255), Math.round(m[1] * 255), Math.round(m[2] * 255)] : [180, 180, 180];
    }
    i = j + 1;
  }
  return { pos: new Float32Array(pos), col: new Uint8Array(col), bbox: bb };
}

const VS = `#version 300 es
in vec3 aPos;
in vec3 aCol;
uniform mat4 uMvp;
out vec3 vPos;
out vec3 vCol;
void main() {
  vPos = aPos;
  vCol = aCol / 255.0;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

// 平面法线用屏幕导数求，不用存法线；朝向观察者翻正（OBJ 的绕序不可靠）
const FS = `#version 300 es
precision highp float;
in vec3 vPos;
in vec3 vCol;
uniform vec3 uLight;
uniform vec3 uEye;
out vec4 o;
void main() {
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(n, uEye) < 0.0) n = -n;
  float diff = max(dot(n, uLight), 0.0);
  vec3 h = normalize(uLight + uEye);
  float spec = pow(max(dot(n, h), 0.0), 40.0) * 0.3;
  vec3 c = vCol * (0.62 + 0.55 * diff) + vec3(spec);
  o = vec4(c, 1.0);
}`;

export interface View3d {
  /** 视野（OBJ 坐标，mm）：x 从左到右，y 从上到下（即 y0 > y1 也可） */
  x0: number;
  x1: number;
  yTop: number;
  yBottom: number;
  side: 'top' | 'bottom';
  /** 只画这个 z 范围内的三角形（按三角形重心） */
  zMin?: number;
  zMax?: number;
}

export class Board3dRenderer {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject | null = null;
  private count = 0;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error(t('浏览器不支持 WebGL2'));
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    this.prog = p;
  }

  setMesh(m: { pos: Float32Array; col: Uint8Array }) {
    const gl = this.gl;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, m.pos, gl.STATIC_DRAW);
    const lp = gl.getAttribLocation(this.prog, 'aPos');
    gl.enableVertexAttribArray(lp);
    gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
    const cb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cb);
    gl.bufferData(gl.ARRAY_BUFFER, m.col, gl.STATIC_DRAW);
    const lc = gl.getAttribLocation(this.prog, 'aCol');
    gl.enableVertexAttribArray(lc);
    gl.vertexAttribPointer(lc, 3, gl.UNSIGNED_BYTE, false, 0, 0);
    gl.bindVertexArray(null);
    this.count = m.pos.length / 3;
  }

  render(v: View3d) {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.vao) return;
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.prog);
    // 正交投影：x → [-1,1]，y → [-1,1]；顶面看：z 大的近；底面看：左右镜像，z 小的近
    const top = v.side === 'top';
    const sx = 2 / (v.x1 - v.x0);
    const sy = 2 / (v.yTop - v.yBottom);
    const zr = 200;
    // 列主序
    const m = new Float32Array([
      top ? sx : -sx, 0, 0, 0,
      0, sy, 0, 0,
      0, 0, top ? -1 / zr : 1 / zr, 0,
      top ? -1 - v.x0 * sx : 1 + v.x0 * sx, -1 - v.yBottom * sy, 0, 1,
    ]);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.prog, 'uMvp'), false, m);
    const eye = top ? [0, 0, 1] : [0, 0, -1];
    // 光从左上方斜照（顶面看）；底面看时 x 镜像，光仍在屏幕左上
    const L = [top ? -0.45 : 0.45, 0.55, top ? 0.7 : -0.7];
    const ln = Math.hypot(L[0], L[1], L[2]);
    gl.uniform3f(gl.getUniformLocation(this.prog, 'uLight'), L[0] / ln, L[1] / ln, L[2] / ln);
    gl.uniform3f(gl.getUniformLocation(this.prog, 'uEye'), eye[0], eye[1], eye[2]);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
    gl.bindVertexArray(null);
  }
}

/** 只保留某一面器件的网格；板身、铜皮这些贴着板面的三角形去掉（板面由 Gerber 板图画） */
export interface SideMesh {
  pos: Float32Array;
  col: Uint8Array;
}

export interface Model3d {
  top: SideMesh;
  bottom: SideMesh;
  /** 板子顶面、底面的 z（mm） */
  boardTop: number;
  boardBottom: number;
}

/** 找板身：近水平、面积合计超过包围盒 30% 的高度层，最高的是顶面、最低的是底面 */
export function findBoardPlanes(m: Mesh3d): { top: number; bottom: number } {
  const p = m.pos;
  const area = new Map<number, number>();
  for (let i = 0; i < p.length; i += 9) {
    const z0 = p[i + 2];
    const z1 = p[i + 5];
    const z2 = p[i + 8];
    if (Math.max(z0, z1, z2) - Math.min(z0, z1, z2) > 0.005) continue;
    const ax = p[i + 3] - p[i];
    const ay = p[i + 4] - p[i + 1];
    const bx = p[i + 6] - p[i];
    const by = p[i + 7] - p[i + 1];
    const a = Math.abs(ax * by - ay * bx) / 2;
    const z = Math.round(((z0 + z1 + z2) / 3) * 100) / 100;
    area.set(z, (area.get(z) ?? 0) + a);
  }
  const full = (m.bbox[3] - m.bbox[0]) * (m.bbox[4] - m.bbox[1]);
  const planes = [...area].filter(([z, a]) => a > full * 0.3 && Math.abs(z) < 10).map(([z]) => z);
  if (!planes.length) return { top: 0, bottom: -1.6 };
  return { top: Math.max(...planes), bottom: Math.min(...planes) };
}

export function prepareModel(m: Mesh3d): Model3d {
  const { top, bottom } = findBoardPlanes(m);
  const cut = 0.04;
  const pick = (keep: (zMin: number, zMax: number) => boolean): SideMesh => {
    const p = m.pos;
    const idx: number[] = [];
    for (let i = 0; i < p.length; i += 9) {
      const zMin = Math.min(p[i + 2], p[i + 5], p[i + 8]);
      const zMax = Math.max(p[i + 2], p[i + 5], p[i + 8]);
      if (keep(zMin, zMax)) idx.push(i);
    }
    const pos = new Float32Array(idx.length * 9);
    const col = new Uint8Array(idx.length * 9);
    idx.forEach((i, k) => {
      pos.set(m.pos.subarray(i, i + 9), k * 9);
      col.set(m.col.subarray(i, i + 9), k * 9);
    });
    return { pos, col };
  };
  return {
    top: pick((zMin, zMax) => zMax > top + cut && zMin > bottom + 0.01),
    bottom: pick((zMin, zMax) => zMin < bottom - cut && zMax < top - 0.01),
    boardTop: top,
    boardBottom: bottom,
  };
}
