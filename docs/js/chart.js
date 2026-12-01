import { h, money, dateShort } from './util.js?v=1.4.5';

/** Gráfico de degraus em SVG (sem dependências). points: [{t, v, available}] */
export function priceChart(points, { width = 640, height = 220 } = {}) {
  if (!points.length) return h('div', { class: 'empty small' }, 'Sem preços registrados neste período. Nenhum valor é estimado.');
  const pad = { l: 56, r: 12, t: 14, b: 26 };
  const ts = points.map((p) => p.t), vs = points.map((p) => p.v);
  let t0 = Math.min(...ts), t1 = Math.max(...ts);
  if (t1 === t0) { t0 -= 43200000; t1 += 43200000; }
  let v0 = Math.min(...vs), v1 = Math.max(...vs);
  const span = v1 - v0 || v1 * 0.1 || 1;
  v0 = Math.max(0, v0 - span * 0.15); v1 += span * 0.15;
  const x = (t) => pad.l + (t - t0) / (t1 - t0) * (width - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - v0) / (v1 - v0)) * (height - pad.t - pad.b);
  let d = '';
  points.forEach((p, i) => {
    if (i === 0) d += `M${x(p.t)},${y(p.v)}`;
    else d += `H${x(p.t)}V${y(p.v)}`;
  });
  const area = `${d}V${height - pad.b}H${x(points[0].t)}Z`;
  const ticks = [v0 + (v1 - v0) * 0.1, (v0 + v1) / 2, v1 - (v1 - v0) * 0.1];
  const minV = Math.min(...vs);
  const minP = points.find((p) => p.v === minV);
  const svg = h('svg', { class: 'chart', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Gráfico de evolução de preço' },
    h('defs', {}, h('linearGradient', { id: 'gfill', x1: 0, y1: 0, x2: 0, y2: 1 },
      h('stop', { offset: '0%', 'stop-color': 'var(--purple-2)', 'stop-opacity': 0.35 }), h('stop', { offset: '100%', 'stop-color': 'var(--purple-2)', 'stop-opacity': 0 }))),
    ticks.map((v) => h('g', {}, h('line', { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), class: 'grid' }),
      h('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis' }, money(v).replace(/\s/g, ' ')))),
    h('text', { x: pad.l, y: height - 6, class: 'axis' }, dateShort(new Date(t0).toISOString())),
    h('text', { x: width - pad.r, y: height - 6, 'text-anchor': 'end', class: 'axis' }, dateShort(new Date(t1).toISOString())),
    h('path', { d: area, fill: 'url(#gfill)' }),
    h('path', { d, class: 'line' }),
    points.filter((p) => p.available === false).map((p) => h('circle', { cx: x(p.t), cy: y(p.v), r: 3.5, class: 'dot-out' })),
    minP ? h('circle', { cx: x(minP.t), cy: y(minP.v), r: 5, class: 'dot-min' }) : null);
  return h('div', { class: 'chart-wrap' }, svg);
}
