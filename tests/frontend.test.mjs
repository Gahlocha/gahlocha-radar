// Testes das funções puras do frontend. Execute: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeStats, discountInfo } from '../docs/js/stats.js';
import { parseCsv, toCsv } from '../docs/js/csv.js';

const day = 86400000, now = Date.parse('2026-11-30T12:00:00Z');
const iso = (d) => new Date(now - d * day).toISOString();
const hist = [
  { checkedAt: iso(100), lastSeenAt: iso(40), checks: 60, priceBRL: 200, available: true },
  { checkedAt: iso(39), lastSeenAt: iso(10), checks: 29, priceBRL: 180, available: true },
  { checkedAt: iso(9), lastSeenAt: iso(5), checks: 4, priceBRL: null, available: false },
  { checkedAt: iso(4), lastSeenAt: iso(0), checks: 5, priceBRL: 150, available: true }
];

test('estatísticas por período (7/30/365 dias)', () => {
  const s7 = rangeStats(hist, 7, now);
  assert.equal(s7.min, 150); assert.equal(s7.max, 150);
  const s30 = rangeStats(hist, 30, now);
  assert.equal(s30.min, 150); assert.equal(s30.max, 180); assert.equal(s30.change, -16.7);
  const s365 = rangeStats(hist, 365, now);
  assert.equal(s365.max, 200); assert.equal(s365.checks, 98);
  assert.deepEqual(s365.availability.map((a) => a.available), [true, false, true]);
});

test('sem dados não inventa valores', () => {
  const s = rangeStats([], 30, now);
  assert.equal(s.min, null); assert.equal(s.avg, null); assert.equal(s.points.length, 0);
});

test('desconto comprovado tem prioridade sobre anunciado', () => {
  assert.equal(discountInfo({ dropPct: 25, announcedDiscountPct: 40 }).kind, 'verified');
  assert.equal(discountInfo({ dropPct: 0, announcedDiscountPct: 40 }).kind, 'announced');
  assert.equal(discountInfo({}), null);
});

test('CSV: aspas, ponto e vírgula e proteção contra fórmulas', () => {
  assert.deepEqual(parseCsv('name;price\n"Luva ""Pro""";10,5\n'), [{ name: 'Luva "Pro"', price: '10,5' }]);
  assert.equal(toCsv([['=HYPERLINK("x")', 'a,b', -5]]), `"'=HYPERLINK(""x"")","a,b",-5`);
});

test('cronômetro: próxima pesquisa nos horários configurados', async () => {
  globalThis.document = globalThis.document || { createElementNS() {}, createElement() {} };
  const { secondsUntil } = await import('../docs/js/countdown.js');
  assert.deepEqual(secondsUntil([9, 12, 15], 'America/Sao_Paulo', { h: 8, m: 59, s: 0 }), { secs: 60, hour: 9 });
  assert.deepEqual(secondsUntil([9, 12, 15], 'America/Sao_Paulo', { h: 12, m: 0, s: 0 }), { secs: 3 * 3600, hour: 15 });
  assert.deepEqual(secondsUntil([9, 12, 15], 'America/Sao_Paulo', { h: 23, m: 0, s: 0 }), { secs: 10 * 3600, hour: 9 });
});
