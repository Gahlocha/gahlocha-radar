// Cálculos de histórico (funções puras, testadas em tests/frontend.test.mjs).
// Cada linha do histórico é um intervalo: preço constante de checkedAt até lastSeenAt.

export function rangeStats(history, days, now = Date.now()) {
  const start = now - days * 86400000;
  const rows = (history || []).filter((r) => new Date(r.lastSeenAt || r.checkedAt).getTime() >= start);
  const priced = rows.filter((r) => r.priceBRL !== null && r.priceBRL !== undefined);
  const points = [];
  for (const r of priced) {
    const a = Math.max(new Date(r.checkedAt).getTime(), start);
    const b = new Date(r.lastSeenAt || r.checkedAt).getTime();
    points.push({ t: a, v: r.priceBRL, available: r.available });
    if (b > a) points.push({ t: b, v: r.priceBRL, available: r.available });
  }
  if (!priced.length) return { points, count: 0, checks: rows.reduce((s, r) => s + (r.checks || 1), 0), min: null, max: null, avg: null, change: null, availability: availabilityTimeline(rows) };
  const vals = priced.map((r) => r.priceBRL);
  const weights = priced.map((r) => r.checks || 1);
  const wsum = weights.reduce((s, w) => s + w, 0);
  const first = priced[0].priceBRL, last = priced[priced.length - 1].priceBRL;
  return {
    points,
    count: priced.length,
    checks: rows.reduce((s, r) => s + (r.checks || 1), 0),
    min: Math.min(...vals),
    max: Math.max(...vals),
    avg: Math.round(priced.reduce((s, r, i) => s + r.priceBRL * weights[i], 0) / wsum * 100) / 100,
    change: first ? Math.round((last - first) / first * 1000) / 10 : null,
    availability: availabilityTimeline(rows)
  };
}

export function availabilityTimeline(rows) {
  const out = [];
  for (const r of rows || []) {
    const prev = out[out.length - 1];
    if (prev && prev.available === !!r.available) prev.until = r.lastSeenAt || r.checkedAt;
    else out.push({ available: !!r.available, from: r.checkedAt, until: r.lastSeenAt || r.checkedAt });
  }
  return out;
}

/** Rótulo do desconto: comprovado pelo histórico x apenas anunciado pela loja. */
export function discountInfo(p) {
  if (p.dropPct > 0) return { kind: 'verified', pct: p.dropPct, label: 'Queda comprovada' };
  if (p.announcedDiscountPct > 0) return { kind: 'announced', pct: p.announcedDiscountPct, label: 'Desconto anunciado' };
  return null;
}
