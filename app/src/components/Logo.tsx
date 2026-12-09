/**
 * BagScan 图标：墨黑圆角底，米白料袋（热封口锯齿线 + 二维码标签），右下角一个铜色焊盘——
 * “从一袋料到板子上的焊盘”。纯色、无渐变，16px 下也能认出。
 * 与 public/favicon.svg、plugins/jlceda/images/src/logo.svg 同一图形（改这里后运行 images/src/render.sh 同步）。
 */
export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
<rect width="128" height="128" rx="28" fill="#1b1c1f"/>
<path d="M30 24h62v68a10 10 0 0 1-10 10H40a10 10 0 0 1-10-10z" fill="#f3f2ee"/>
<path d="M30 35h62" stroke="#1b1c1f" stroke-width="3" stroke-dasharray="4.5 3.5"/>
<rect x="39" y="45" width="28" height="28" rx="3.5" fill="#1b1c1f"/>
<g fill="#f3f2ee"><rect x="42.5" y="48.5" width="9" height="9" rx="1.6"/><rect x="54.5" y="48.5" width="9" height="9" rx="1.6"/><rect x="42.5" y="60.5" width="9" height="9" rx="1.6"/><rect x="55" y="61" width="3.5" height="3.5" rx=".8"/><rect x="60" y="66" width="3.5" height="3.5" rx=".8"/><rect x="60" y="61" width="3.5" height="3.5" rx=".8"/></g><g fill="#1b1c1f"><rect x="45.25" y="51.25" width="3.5" height="3.5" rx=".8"/><rect x="57.25" y="51.25" width="3.5" height="3.5" rx=".8"/><rect x="45.25" y="63.25" width="3.5" height="3.5" rx=".8"/></g>
<rect x="72" y="47" width="12" height="4" rx="2" fill="#c9c5bc"/>
<rect x="72" y="56" width="8" height="4" rx="2" fill="#c9c5bc"/>
<circle cx="91" cy="93" r="21" fill="#1b1c1f"/>
<circle cx="91" cy="93" r="15.5" fill="#e8772e"/>
<circle cx="91" cy="93" r="6" fill="#1b1c1f"/>
</svg>`;

export function Logo({ size = 24 }: { size?: number }) {
  return <span class="logo-mark" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: LOGO_SVG }} />;
}
