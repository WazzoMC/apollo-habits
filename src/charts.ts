const NS = "http://www.w3.org/2000/svg";
function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const el = activeDocument.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (parent) parent.appendChild(el);
  return el;
}

export interface LinePoint { label: string; v: number | null }

/** Single-variable line chart with dots, a dashed 7-day average and an optional goal line. */
export function lineChart(parent: HTMLElement, pts: LinePoint[], opt: { min?: number; max?: number; goal?: number | null; unit?: string }) {
  const W = 640, H = 170, L = 34, R = 10, T = 12, B = 22;
  const vals = pts.map((p) => p.v).filter((v): v is number => v !== null);
  const wrap = parent.createDiv({ cls: "apollo-chart" });
  if (!vals.length) {
    wrap.createDiv({ cls: "apollo-empty", text: "No numbers logged in this range yet." });
    return;
  }
  let lo = opt.min ?? Math.min(...vals), hi = opt.max ?? Math.max(...vals);
  if (opt.min === undefined || opt.max === undefined) {
    const pad = (hi - lo) * 0.15 || 1;
    if (opt.min === undefined) lo = Math.min(...vals) - pad;
    if (opt.max === undefined) hi = Math.max(...vals) + pad;
  }
  if (hi === lo) hi = lo + 1;
  const n = pts.length;
  const x = (i: number) => L + (n === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "apollo-svg", role: "img" }, wrap);

  // grid + y labels
  const r = hi - lo, step = r >= 50 ? 10 : r >= 20 ? 5 : r >= 5 ? 1 : 0.5;
  for (const v of [lo, Math.round((lo + hi) / 2 / step) * step, hi]) {
    const yy = y(v);
    svgEl("line", { x1: L, x2: W - R, y1: yy, y2: yy, class: "apollo-grid" }, svg);
    const t = svgEl("text", { x: L - 6, y: yy + 4, class: "apollo-axis", "text-anchor": "end" }, svg);
    t.textContent = String(Math.round(v * 10) / 10);
  }
  // x labels: first, middle, last
  for (const i of [0, Math.floor((n - 1) / 2), n - 1]) {
    const t = svgEl("text", { x: x(i), y: H - 5, class: "apollo-axis", "text-anchor": i === 0 ? "start" : i === n - 1 ? "end" : "middle" }, svg);
    t.textContent = pts[i].label;
  }
  if (opt.goal !== null && opt.goal !== undefined && opt.goal >= lo && opt.goal <= hi) {
    svgEl("line", { x1: L, x2: W - R, y1: y(opt.goal), y2: y(opt.goal), class: "apollo-goal" }, svg);
  }
  // 7-day average (of logged values in the window)
  let avgD = "";
  pts.forEach((_, i) => {
    const win = pts.slice(Math.max(0, i - 6), i + 1).map((p) => p.v).filter((v): v is number => v !== null);
    if (!win.length) return;
    const a = win.reduce((s, v) => s + v, 0) / win.length;
    avgD += (avgD ? " L" : "M") + x(i).toFixed(1) + " " + y(a).toFixed(1);
  });
  if (avgD) svgEl("path", { d: avgD, class: "apollo-avg" }, svg);
  // main line, broken at gaps
  let d = "", pen = false;
  pts.forEach((p, i) => {
    if (p.v === null) { pen = false; return; }
    d += (pen ? " L" : " M") + x(i).toFixed(1) + " " + y(p.v).toFixed(1);
    pen = true;
  });
  svgEl("path", { d: d.trim(), class: "apollo-line" }, svg);
  pts.forEach((p, i) => {
    if (p.v === null) return;
    const c = svgEl("circle", { cx: x(i), cy: y(p.v), r: 3.2, class: "apollo-dot" }, svg);
    const tt = svgEl("title", {}, c);
    tt.textContent = `${p.label}: ${p.v}${opt.unit ? " " + opt.unit : ""}`;
  });
}

/** GitHub-style grid: columns = weeks (Mon→Sun rows).
 *  level -1 = outside the range (invisible), -2 = no data yet / future (faint), 0–4 = intensity. */
export function heatmap(parent: HTMLElement, cells: { title: string; level: number; today?: boolean }[][], opt: { labels?: string[]; fill?: boolean } = {}) {
  const wrap = parent.createDiv({ cls: "apollo-heat-wrap" + (opt.fill ? " is-fill" : "") });
  wrap.style.setProperty("--apollo-cols", String(cells.length));
  if (opt.labels) {
    const row = wrap.createDiv({ cls: "apollo-heat-months" });
    for (const l of opt.labels) row.createDiv({ cls: "apollo-heat-month", text: l });
  }
  const grid = wrap.createDiv({ cls: "apollo-heat" });
  for (const week of cells) {
    const col = grid.createDiv({ cls: "apollo-heat-col" });
    for (const c of week) {
      const el = col.createDiv({ cls: "apollo-heat-cell" });
      if (c.level === -1) el.addClass("is-blank");
      else if (c.level === -2) el.addClass("is-empty");
      else el.addClass("lv-" + c.level);
      if (c.today) el.addClass("is-today");
      if (c.title) { el.setAttr("aria-label", c.title); el.setAttr("title", c.title); }
    }
  }
}
