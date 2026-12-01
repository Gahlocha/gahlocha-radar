'use strict';
/* Fila de automação (aba Fila_Automacao) e sugestões de lojas. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRuntime, Spreadsheet } = require('../tools/gas-runtime');

const PW = 'Admin12345';
const HEAD = ['batchId', 'createdAt', 'payload', 'status', 'processedAt', 'result', 'finalize', 'notes'];
const it = (o = {}) => Object.assign({ name: 'Máscara Dye i5', brand: 'Dye', model: 'i5', category: 'Máscaras e lentes Dye', store: 'Bravo Paintball', url: 'https://bravo/i5', price: 900, image: 'https://img/i5.jpg' }, o);

function boot() {
  const ss = new Spreadsheet();
  ss.insertSheet('Fila_Automacao').data = [HEAD.slice()];
  const rt = createRuntime({ spreadsheet: ss, properties: { BOOTSTRAP_ADMIN_USER: 'admin', BOOTSTRAP_ADMIN_PASSWORD: PW } });
  rt.ctx.setup();
  let tok = rt.call('auth.login', { username: 'admin', password: PW }).data.token;
  rt.call('auth.changePassword', { current: PW, newPassword: 'Admin99999' }, tok);
  rt.admin = rt.call('auth.login', { username: 'admin', password: 'Admin99999' }).data.token;
  rt.q = rt.sheet('Fila_Automacao');
  rt.add = (batchId, createdAt, payload, extra = {}) => rt.q.data.push([batchId, createdAt, typeof payload === 'string' ? payload : JSON.stringify(payload), extra.status ?? 'pending', extra.processedAt || '', '', extra.finalize ?? '', extra.notes || '']);
  rt.row = (batchId) => { const r = rt.q.data.find((x) => x[0] === batchId); return Object.fromEntries(HEAD.map((h, i) => [h, r[i]])); };
  return rt;
}

test('processa lote: cria, atualiza por productId, guarda resultado e preserva histórico', () => {
  const rt = boot();
  rt.add('2026-12-01-a', '2026-12-01T12:00:00.000Z', { items: [it(), it({ name: 'Luva X', brand: 'HK', model: 'X', category: 'Luvas', url: 'https://bravo/luva', price: 100 })] });
  const r1 = rt.ctx.aq_process({});
  assert.equal(r1.completed, 1); assert.equal(r1.created, 2);
  const row = rt.row('2026-12-01-a');
  assert.equal(row.status, 'completed'); assert.ok(row.processedAt);
  assert.equal(JSON.parse(row.result).created, 2);
  const id = rt.ctx.db_all('Produtos').find((p) => p.name === 'Luva X').id;
  rt.add('2026-12-02-a', '2026-12-02T12:00:00.000Z', { items: [{ productId: id, name: 'Luva X', category: 'Luvas', store: 'Bravo Paintball', url: 'https://bravo/luva', price: 70 }] });
  rt.ctx.aq_process({});
  const p = rt.ctx.db_byId('Produtos', id);
  assert.equal(p.priceBRL, 70); assert.equal(p.dropPct, 30);
  assert.equal(rt.ctx.db_all('Historico').filter((h) => h.productId === id).length, 2, 'histórico preservado (nova linha, antiga intacta)');
});

test('idempotência: batchId repetido e lote reprocessado não duplicam observações', () => {
  const rt = boot();
  const payload = { items: [it()] };
  rt.add('lote-1', '2026-12-01T12:00:00.000Z', payload);
  rt.ctx.aq_process({});
  const hist1 = JSON.stringify(rt.ctx.db_all('Historico').map((h) => [h.checks, h.lastSeenAt]));
  rt.add('lote-1', '2026-12-01T12:00:00.000Z', payload);           // mesmo batchId reenviado
  const r = rt.ctx.aq_process({});
  assert.equal(r.duplicates, 1);
  assert.match(rt.q.data[2][5], /duplicateOf/);
  // reprocessamento forçado do mesmo conteúdo (ex.: via retry) com outro batchId e mesmo createdAt
  rt.add('lote-1-retry', '2026-12-01T12:00:00.000Z', payload);
  rt.ctx.aq_process({});
  assert.equal(JSON.stringify(rt.ctx.db_all('Historico').map((h) => [h.checks, h.lastSeenAt])), hist1, 'nenhuma consulta duplicada');
  assert.equal(JSON.parse(rt.row('lote-1-retry').result).duplicate, 1);
});

test('recuperação: lote preso em processing é retomado sem duplicar', () => {
  const rt = boot();
  rt.add('preso', '2026-12-01T12:00:00.000Z', { items: [it()] });
  rt.ctx.aq_process({});
  // simula interrupção: volta para processing com início antigo
  const r = rt.q.data.find((x) => x[0] === 'preso'); r[3] = 'processing'; r[4] = new Date(Date.now() - 20 * 60000).toISOString();
  const recent = rt.q.data.find((x) => x[0] === 'preso');
  rt.ctx.aq_process({});
  assert.equal(rt.row('preso').status, 'completed');
  assert.equal(rt.ctx.db_all('Historico').length, 1);
  assert.equal(rt.ctx.db_all('Historico')[0].checks, 1);
  // processing recente (outra execução ativa) não é tocado
  rt.add('ativo', '2026-12-01T13:00:00.000Z', { items: [it({ url: 'https://bravo/2', name: 'Outro' })] }, { status: 'processing', processedAt: new Date().toISOString() });
  rt.ctx.aq_process({});
  assert.equal(rt.row('ativo').status, 'processing');
  void recent;
});

test('concorrência: não processa se outra execução segura o bloqueio', () => {
  const rt = boot();
  rt.add('x', '2026-12-01T12:00:00.000Z', { items: [it()] });
  rt.lockState.held = true;
  assert.equal(rt.ctx.aq_process({}).busy, true);
  assert.equal(rt.row('x').status, 'pending');
  rt.lockState.held = false;
  assert.equal(rt.ctx.aq_process({}).completed, 1);
});

test('erros: JSON inválido, lote grande, fora do escopo, fórmula e reprocessamento seguro', () => {
  const rt = boot();
  rt.add('ruim', '2026-12-01T12:00:00.000Z', '{items: [quebrado');
  rt.add('grande', '2026-12-01T12:01:00.000Z', { items: Array.from({ length: 501 }, (_, i) => it({ url: 'https://x/' + i })) });
  rt.add('misto', '2026-12-01T12:02:00.000Z', { items: [it({ name: 'Gearbox V2', url: 'https://x/gb' }), it({ name: '=HYPERLINK("http://mal")', url: 'https://x/f' }), it({ category: 'Armas', url: 'https://x/a' })] });
  const r = rt.ctx.aq_process({});
  assert.equal(r.errors, 2); assert.equal(r.completed, 1);
  assert.match(JSON.parse(rt.row('ruim').result).error, /JSON inválido/);
  assert.match(JSON.parse(rt.row('grande').result).error, /500|49000/);
  const res = JSON.parse(rt.row('misto').result);
  assert.equal(res.created, 1); assert.equal(res.rejected, 2);
  assert.ok(res.rejections.some((x) => /gearbox/.test(x.reason)));
  // reprocessar só os com erro, após corrigir o payload
  rt.q.data.find((x) => x[0] === 'ruim')[2] = JSON.stringify({ items: [it({ url: 'https://x/ok', name: 'Corrigido' })] });
  assert.equal(rt.call('admin.autoRetry', {}, rt.admin).data.reopened, 2);
  const r2 = rt.call('admin.autoProcess', {}, rt.admin).data;
  assert.equal(r2.completed, 1); assert.equal(r2.errors, 1);
  assert.equal(rt.row('ruim').status, 'completed');
});

test('finalize gera relatório só depois dos lotes anteriores', () => {
  const rt = boot();
  rt.add('b1', '2026-12-01T12:00:00.000Z', { items: [it()] });
  rt.add('b2', '2026-12-01T12:05:00.000Z', { items: [it({ url: 'https://x/2', name: 'Luva', category: 'Luvas' })], finalize: true });
  const before = rt.ctx.db_all('Relatorios').length;
  const r = rt.ctx.aq_process({});
  assert.equal(r.completed, 2); assert.equal(r.report, true);
  assert.equal(rt.ctx.db_all('Relatorios').length, before + 1);
  // finalize em coluna (TRUE) também vale; com orçamento estourado, adia
  rt.add('c1', '2026-12-02T12:00:00.000Z', { items: [it({ url: 'https://x/3', name: 'A' })] });
  rt.add('c2', '2026-12-02T12:05:00.000Z', { items: [it({ url: 'https://x/4', name: 'B' })] }, { finalize: true });
  const r2 = rt.ctx.aq_process({ budgetMs: -1 });
  assert.equal(r2.batches, 0); assert.equal(r2.report, false);
  const r3 = rt.ctx.aq_process({});
  assert.equal(r3.report, true);
});

test('gatilho idempotente, migração ignora a fila e painel restrito ao admin', () => {
  const rt = boot();
  rt.ctx.aq_installTrigger(); rt.ctx.aq_installTrigger();
  assert.equal(rt.triggers.filter((t) => t.fn === 'aq_processTrigger').length, 1);
  assert.equal(rt.triggers.find((t) => t.fn === 'aq_processTrigger').minutes, 5);
  const mig = rt.ctx.setup_migrateLegacy();
  assert.ok(!JSON.stringify(mig).includes('Fila_Automacao'));
  assert.equal(rt.q.data[0].join('|'), HEAD.join('|'), 'cabeçalhos intactos');
  assert.ok(rt.call('register' in {} ? 'x' : 'auth.register', { username: 'zeca', name: 'Zeca', password: 'Senha12345' }).ok);
  const id = rt.call('admin.users', {}, rt.admin).data.find((u) => u.username === 'zeca').id;
  rt.call('admin.userUpdate', { id, status: 'active', role: 'curator' }, rt.admin);
  const tok = rt.call('auth.login', { username: 'zeca', password: 'Senha12345' }).data.token;
  assert.equal(rt.call('admin.autoStatus', {}, tok).error.code, 'forbidden');
  assert.equal(rt.call('admin.autoProcess', {}, tok).error.code, 'forbidden');
  const st = rt.call('admin.autoStatus', {}, rt.admin).data;
  assert.equal(st.triggerInstalled, true);
  assert.ok(['ok', 'warn', 'stale', 'waiting'].includes(st.health));
});

test('lojas: com aprovação ligada, usuário sugere, curador aprova e a loja entra nas pesquisas', () => {
  const rt = boot();
  rt.ctx.cfgSet('storesNeedApproval', 'true');
  rt.call('auth.register', { username: 'amigo', name: 'Amigo', password: 'Senha12345' });
  const id = rt.call('admin.users', {}, rt.admin).data.find((u) => u.username === 'amigo').id;
  rt.call('admin.userUpdate', { id, status: 'active' }, rt.admin);
  const tok = rt.call('auth.login', { username: 'amigo', password: 'Senha12345' }).data.token;
  assert.equal(rt.call('stores.suggest', { name: 'Bravo', url: 'https://www.bravopaintball.com.br/x' }, tok).error.code, 'conflict', 'mesmo domínio já cadastrado');
  assert.ok(rt.call('stores.suggest', { name: 'Airsoft Center', url: 'https://airsoftcenter.com.br', country: 'br', notes: 'Boa de luvas' }, tok).ok);
  assert.equal(rt.call('stores.suggest', { name: 'airsoft center', url: 'https://airsoftcenter.com.br' }, tok).error.code, 'conflict', 'já sugerida');
  assert.equal(rt.call('admin.storeSuggestions', {}, tok).error.code, 'forbidden');
  const sug = rt.call('admin.storeSuggestions', { status: 'pending' }, rt.admin).data[0];
  rt.call('admin.storeReview', { id: sug.id, approve: true }, rt.admin);
  const list = rt.call('stores.list', {}, tok).data;
  assert.ok(list.stores.some((s) => s.name === 'Airsoft Center' && s.country === 'BR'));
  assert.equal(list.mine[0].status, 'approved');
  assert.ok(rt.ctx.db_all('Lojas').some((l) => l.name === 'Airsoft Center' && l.active));
});
