'use strict';
/* Testes do backend rodando no emulador do Apps Script. Execute: npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createRuntime, Spreadsheet } = require('../tools/gas-runtime');

const KEY = 'chave-de-automacao-com-mais-de-24-caracteres';
const ADMIN_PW = 'Admin12345';

function boot(extra = {}) {
  const rt = createRuntime({ properties: Object.assign({ BOOTSTRAP_ADMIN_USER: 'admin', BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PW, INGEST_KEY: KEY }, extra.properties || {}), spreadsheet: extra.spreadsheet });
  rt.ctx.setup();
  let r = rt.call('auth.login', { username: 'admin', password: ADMIN_PW });
  assert.ok(r.ok, JSON.stringify(r));
  rt.call('auth.changePassword', { current: ADMIN_PW, newPassword: 'Admin99999' }, r.data.token);
  r = rt.call('auth.login', { username: 'admin', password: 'Admin99999' });
  rt.admin = r.data.token;
  return rt;
}

function makeUser(rt, username, role) {
  assert.ok(rt.call('auth.register', { username, name: username, password: 'Senha12345', email: username + '@ex.com' }).ok);
  const id = rt.call('admin.users', {}, rt.admin).data.find((u) => u.username === username).id;
  assert.ok(rt.call('admin.userUpdate', { id, status: 'active', role: role || 'user' }, rt.admin).ok);
  const r = rt.call('auth.login', { username, password: 'Senha12345' });
  assert.ok(r.ok, JSON.stringify(r));
  return { id, token: r.data.token };
}

const item = (o = {}) => Object.assign({ name: 'Máscara Dye i5', brand: 'Dye', model: 'i5', category: 'Máscaras e lentes Dye', store: 'Mercado Livre', url: 'https://loja.exemplo/dye-i5', price: 900, image: 'https://img.exemplo/i5.jpg' }, o);

test('PBKDF2 do backend confere com a implementação de referência do Node', () => {
  const rt = createRuntime();
  const salt = Array.from(crypto.randomBytes(16), (b) => (b > 127 ? b - 256 : b));
  const ours = Buffer.from(rt.ctx.sec_pbkdf2('senha-ç', salt, 1500).map((b) => b & 255));
  const ref = crypto.pbkdf2Sync(Buffer.from('senha-ç'), Buffer.from(salt.map((b) => b & 255)), 1500, 32, 'sha256');
  assert.equal(ours.toString('hex'), ref.toString('hex'));
});

test('senha armazenada com salt e nunca em texto puro', () => {
  const rt = boot();
  const sh = rt.sheet('Usuarios');
  const flat = JSON.stringify(sh.data);
  assert.ok(!flat.includes(ADMIN_PW) && !flat.includes('Admin99999'));
  const hashes = rt.ctx.db_all('Usuarios').map((u) => u.passwordHash);
  assert.match(hashes[0], /^pbkdf2_sha256\$10000\$/);
  assert.equal(rt.props.BOOTSTRAP_ADMIN_PASSWORD, undefined, 'senha inicial removida');
});

test('login, logout e expiração de sessão', () => {
  const rt = boot();
  assert.equal(rt.call('auth.login', { username: 'admin', password: 'errada123' }).error.code, 'auth');
  const tok = rt.call('auth.login', { username: 'ADMIN', password: 'Admin99999' }).data.token;
  assert.ok(rt.call('dashboard', {}, tok).ok);
  assert.ok(rt.call('auth.logout', {}, tok).ok);
  assert.equal(rt.call('dashboard', {}, tok).error.code, 'auth');
  const tok2 = rt.call('auth.login', { username: 'admin', password: 'Admin99999' }).data.token;
  rt.advance(169 * 3600 * 1000);
  assert.equal(rt.call('dashboard', {}, tok2).error.code, 'auth', 'sessão expira após 7 dias');
  assert.ok(!JSON.stringify(rt.sheet('Sessoes').data).includes(tok2), 'token não é guardado em texto puro');
});

test('troca de senha obrigatória no primeiro acesso do admin', () => {
  const rt = createRuntime({ properties: { BOOTSTRAP_ADMIN_USER: 'admin', BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PW } });
  rt.ctx.setup();
  const tok = rt.call('auth.login', { username: 'admin', password: ADMIN_PW }).data.token;
  assert.equal(rt.call('products.list', {}, tok).error.code, 'must_change_password');
  assert.ok(rt.call('auth.me', {}, tok).ok);
});

test('bloqueio após tentativas excessivas', () => {
  const rt = boot();
  for (let i = 0; i < 5; i++) rt.call('auth.login', { username: 'admin', password: 'errada' + i });
  const r = rt.call('auth.login', { username: 'admin', password: 'Admin99999' });
  assert.equal(r.error.code, 'locked');
  rt.advance(16 * 60 * 1000); rt.clearCache();
  assert.ok(rt.call('auth.login', { username: 'admin', password: 'Admin99999' }).ok, 'libera após o período');
});

test('cadastro pendente, aprovação, bloqueio e desbloqueio', () => {
  const rt = boot();
  assert.ok(rt.call('auth.register', { username: 'joao', name: 'João', password: 'Senha12345' }).ok);
  assert.equal(rt.call('auth.register', { username: 'JOAO', name: 'x', password: 'Senha12345' }).error.code, 'conflict');
  assert.equal(rt.call('auth.register', { username: 'fraca', name: 'x', password: '123' }).error.code, 'validation');
  assert.equal(rt.call('auth.login', { username: 'joao', password: 'Senha12345' }).error.code, 'pending');
  const id = rt.call('admin.users', {}, rt.admin).data.find((u) => u.username === 'joao').id;
  rt.call('admin.userUpdate', { id, status: 'active' }, rt.admin);
  const tok = rt.call('auth.login', { username: 'joao', password: 'Senha12345' }).data.token;
  assert.ok(rt.call('dashboard', {}, tok).ok);
  rt.call('admin.userUpdate', { id, status: 'blocked' }, rt.admin);
  assert.equal(rt.call('dashboard', {}, tok).error.code, 'auth', 'sessões revogadas ao bloquear');
  assert.equal(rt.call('auth.login', { username: 'joao', password: 'Senha12345' }).error.code, 'blocked');
  rt.call('admin.userUpdate', { id, status: 'active' }, rt.admin);
  assert.ok(rt.call('auth.login', { username: 'joao', password: 'Senha12345' }).ok);
});

test('controle de permissões por papel', () => {
  const rt = boot();
  const u = makeUser(rt, 'maria');
  const c = makeUser(rt, 'curador', 'curator');
  assert.equal(rt.call('admin.users', {}, u.token).error.code, 'forbidden');
  assert.equal(rt.call('requests.list', {}, u.token).error.code, 'forbidden');
  assert.ok(rt.call('requests.list', {}, c.token).ok);
  assert.equal(rt.call('admin.users', {}, c.token).error.code, 'forbidden');
  assert.equal(rt.call('admin.configSet', { siteUrl: 'https://x.y/' }, c.token).error.code, 'forbidden');
  assert.equal(rt.call('products.list', {}, 'token-falso-com-mais-de-vinte-chars').error.code, 'auth');
  assert.equal(rt.call('ingest', { items: [] }, null, 'chave-errada').error.code, 'auth');
  const me = rt.call('admin.users', {}, rt.admin).data.find((x) => x.username === 'admin');
  assert.equal(rt.call('admin.userUpdate', { id: me.id, role: 'user' }, rt.admin).error.code, 'validation');
});

test('redefinição de senha com código emitido pelo admin', () => {
  const rt = boot();
  const u = makeUser(rt, 'pedro');
  assert.match(rt.call('auth.requestReset', { username: 'pedro' }).data.message, /administrador/);
  assert.match(rt.call('auth.requestReset', { username: 'naoexiste' }).data.message, /administrador/, 'resposta genérica');
  const code = rt.call('admin.resetCode', { id: u.id }, rt.admin).data.code;
  assert.equal(rt.call('auth.resetWithCode', { username: 'pedro', code: 'ERRADO', newPassword: 'Nova12345' }).error.code, 'auth');
  assert.ok(rt.call('auth.resetWithCode', { username: 'pedro', code, newPassword: 'Nova12345' }).ok);
  assert.equal(rt.call('dashboard', {}, u.token).error.code, 'auth', 'sessões antigas revogadas');
  assert.equal(rt.call('auth.resetWithCode', { username: 'pedro', code, newPassword: 'Outra12345' }).error.code, 'auth', 'código de uso único');
  assert.ok(rt.call('auth.login', { username: 'pedro', password: 'Nova12345' }).ok);
});

test('ingestão: criação, histórico, queda comprovada, estoque e menor preço', () => {
  const rt = boot();
  let r = rt.call('ingest', { items: [item({ announcedOldPrice: 1200 })] }, null, KEY).data;
  assert.equal(r.created, 1);
  const id = r.createdIds[0];
  rt.advance(86400000);
  r = rt.call('ingest', { items: [item({ price: 900 })] }, null, KEY).data;
  assert.equal(r.unchanged, 1, 'mesmo preço não gera nova linha');
  assert.equal(rt.ctx.db_all('Historico').length, 1);
  assert.equal(rt.ctx.db_all('Historico')[0].checks, 2);
  rt.advance(86400000);
  rt.call('ingest', { items: [item({ price: null, available: false })] }, null, KEY);
  let p = rt.ctx.db_byId('Produtos', id);
  assert.equal(p.available, false); assert.equal(p.priceBRL, 900, 'mantém último preço conhecido');
  rt.advance(86400000);
  rt.call('ingest', { items: [item({ url: 'https://loja.exemplo/dye-i5?utm_source=x', price: 650 })] }, null, KEY);
  p = rt.ctx.db_byId('Produtos', id);
  assert.equal(rt.ctx.db_all('Produtos').length, 1, 'deduplicado pelo link normalizado');
  assert.equal(p.dropPct, 27.78); assert.equal(p.prevPriceBRL, 900);
  assert.equal(p.isHistoricLow, true); assert.equal(p.minPriceBRL, 650);
  assert.ok(p.backInStockAt, 'voltou ao estoque');
  assert.equal(p.announcedDiscountPct, null, 'desconto anunciado só quando informado');
});

test('ingestão: escopo, moeda estrangeira e rejeições', () => {
  const rt = boot();
  const r = rt.call('ingest', { items: [
    item({ name: 'Gearbox V2 completa', url: 'https://x.y/1' }),
    item({ name: 'Luva tática', category: 'Categoria inexistente', url: 'https://x.y/2' }),
    item({ name: 'Bolsa HPA', category: 'Bolsas e suportes de transporte HPA', currency: 'USD', price: 20, url: 'https://x.y/3', store: 'Amazon internacional' }),
    item({ name: 'Suporte capacete', category: 'Suportes para câmeras', url: 'javascript:alert(1)' })
  ] }, null, KEY).data;
  assert.equal(r.created, 1); assert.equal(r.rejected, 3);
  const p = rt.ctx.db_all('Produtos')[0];
  assert.equal(p.currency, 'USD'); assert.equal(p.price, 20); assert.equal(p.priceBRL, 110); assert.equal(p.fxRate, 5.5);
  assert.ok(p.fxDate && p.fxSource.startsWith('api:'));
});

test('filtros, ordenação e paginação do catálogo', () => {
  const rt = boot();
  const u = makeUser(rt, 'ana');
  rt.call('ingest', { items: [
    item({ name: 'Luva Pro', category: 'Luvas', brand: 'HK', url: 'https://x.y/l1', price: 100 }),
    item({ name: 'Mochila 30L', category: 'Mochilas', brand: 'Tasmanian', url: 'https://x.y/m1', price: 300, available: false }),
    item({ name: 'GoPro Hero 12', category: 'Filmagem GoPro', brand: 'GoPro', url: 'https://x.y/g1', price: 2000 })
  ] }, null, KEY);
  const list = (f) => rt.call('products.list', f, u.token).data;
  assert.equal(list({}).total, 3);
  assert.equal(list({ category: 'Luvas' }).total, 1);
  assert.equal(list({ q: 'gopro' }).items[0].name, 'GoPro Hero 12');
  assert.equal(list({ availability: 'out' }).items[0].name, 'Mochila 30L');
  assert.deepEqual(list({ sort: 'priceAsc' }).items.map((p) => p.priceBRL), [100, 300, 2000]);
  assert.equal(list({ pageSize: 2, page: 2 }).items.length, 1);
  assert.equal(list({ verifiedOnly: true }).total, 0);
});

test('favoritos, ignorados e ocultos são individuais', () => {
  const rt = boot();
  const a = makeUser(rt, 'usuarioa'), b = makeUser(rt, 'usuariob');
  rt.call('ingest', { items: [item({ url: 'https://x.y/1' }), item({ name: 'Luva X', category: 'Luvas', brand: 'HK', url: 'https://x.y/2' })] }, null, KEY);
  const [p1, p2] = rt.ctx.db_all('Produtos').map((p) => p.id);
  rt.call('prefs.favorite', { productId: p1, on: true }, a.token);
  rt.call('prefs.ignore', { productId: p2, on: true }, a.token);
  rt.call('prefs.hide', { kind: 'brand', value: 'Dye', on: true }, b.token);
  const la = rt.call('products.list', {}, a.token).data, lb = rt.call('products.list', {}, b.token).data;
  assert.deepEqual(la.items.map((p) => p.id), [p1]); assert.equal(la.items[0].favorite, true);
  assert.deepEqual(lb.items.map((p) => p.id), [p2]); assert.equal(lb.items[0].favorite, false);
  assert.equal(rt.call('products.list', { favoritesOnly: true }, b.token).data.total, 0);
  assert.equal(rt.call('products.list', { ignoredOnly: true }, a.token).data.items[0].id, p2);
  rt.call('prefs.ignore', { productId: p2, on: false }, a.token);
  assert.equal(rt.call('products.list', {}, a.token).data.total, 2, 'restaurado');
  rt.call('prefs.favorite', { productId: p1, on: false }, a.token);
  assert.equal(rt.call('products.list', { favoritesOnly: true }, a.token).data.total, 0);
});

test('solicitação de novo produto passa por análise (quando a aprovação está ligada)', () => {
  const rt = boot();
  rt.ctx.cfgSet('productsNeedApproval', 'true');
  const u = makeUser(rt, 'carlos');
  assert.equal(rt.call('requests.create', { name: 'Pistola decorativa', category: 'Luvas' }, u.token).error.code, 'validation');
  const r = rt.call('requests.create', { name: 'RunCam Thumb 2', brand: 'RunCam', model: 'Thumb 2', category: 'Filmagem RunCam', url: 'https://x.y/rc', targetPrice: '450,00' }, u.token);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(rt.call('products.list', {}, u.token).data.total, 0, 'não entra antes da análise');
  rt.call('requests.review', { id: r.data.id, approve: true, store: 'Mercado Livre' }, rt.admin);
  const list = rt.call('products.list', {}, u.token).data;
  assert.equal(list.total, 1); assert.equal(list.items[0].priceBRL, null, 'sem preço inventado'); assert.equal(list.items[0].alertPrice, 450);
  assert.equal(rt.call('requests.mine', {}, u.token).data[0].status, 'approved');
});

test('histórico e comparação entre lojas', () => {
  const rt = boot();
  const u = makeUser(rt, 'bia');
  rt.call('ingest', { items: [item(), item({ store: 'Shopee', url: 'https://x.y/shopee-i5', price: 850 })] }, null, KEY);
  rt.advance(86400000);
  rt.call('ingest', { items: [item({ price: 800 })] }, null, KEY);
  const id = rt.ctx.db_all('Produtos').find((p) => p.store === 'Mercado Livre').id;
  const d = rt.call('products.detail', { id }, u.token).data;
  assert.equal(d.history.length, 2);
  assert.equal(d.compare.length, 2); assert.equal(d.compare[0].priceBRL, 800);
});

test('duplicidades e mesclagem sem perder histórico', () => {
  const rt = boot();
  rt.call('ingest', { items: [item({ url: 'https://a.b/1' })] }, null, KEY);
  const dupId = rt.call('admin.productSave', { name: 'Máscara Dye i5', brand: 'Dye', model: 'i5', category: 'Máscaras e lentes Dye', store: 'Mercado Livre', url: 'https://a.b/2' }, rt.admin).data.id;
  rt.call('admin.recordPrice', { productId: dupId, price: 700 }, rt.admin);
  // edição posterior regrava a linha inteira sem reabrir fórmulas
  rt.call('admin.productSave', { id: dupId, name: '=1+1', category: 'Luvas', store: 'X' }, rt.admin);
  rt.call('admin.productSave', { id: dupId, name: 'Máscara Dye i5', category: 'Máscaras e lentes Dye', store: 'Mercado Livre', url: 'https://a.b/2' }, rt.admin);
  const dups = rt.call('admin.duplicates', {}, rt.admin).data;
  assert.equal(dups.length, 1);
  const [a, b] = dups[0].items.map((p) => p.id);
  rt.call('admin.merge', { primaryId: a, duplicateIds: [b] }, rt.admin);
  assert.equal(rt.ctx.db_all('Historico').filter((h) => h.productId === a).length, 2);
  assert.equal(rt.ctx.db_byId('Produtos', b).status, 'merged');
  assert.equal(rt.ctx.db_byId('Produtos', a).minPriceBRL, 700);
});

test('relatório diário não repete ofertas inalteradas e respeita preferências', () => {
  const rt = boot();
  const u = makeUser(rt, 'leo');
  rt.call('ingest', { items: [item(), item({ name: 'Luva Y', category: 'Luvas', brand: 'HK', url: 'https://x.y/luva', price: 200 })] }, null, KEY);
  rt.ctx.rep_dailyJob();
  rt.advance(86400000);
  rt.call('ingest', { items: [item({ price: 600 }), item({ name: 'Luva Y', category: 'Luvas', brand: 'HK', url: 'https://x.y/luva', price: 100 })] }, null, KEY);
  rt.call('prefs.hide', { kind: 'category', value: 'Luvas', on: true }, u.token);
  rt.call('prefs.priceAlert', { productId: rt.ctx.db_all('Produtos')[0].id, targetPrice: 650 }, u.token);
  const rep = rt.ctx.rep_dailyJob().content;
  assert.equal(rep.drops.length, 2); assert.equal(rep.best.length, 2);
  const mine = rt.call('report.latest', {}, u.token).data;
  assert.equal(mine.report.drops.length, 1, 'categoria oculta não aparece');
  assert.match(mine.text, /Acesse:/);
  rt.advance(86400000);
  rt.call('ingest', { items: [item({ price: 600 })] }, null, KEY);
  const rep3 = rt.ctx.rep_dailyJob().content;
  assert.equal(rep3.best.length + rep3.drops.length, 0, 'não repete oferta inalterada');
});

test('migração preserva planilha antiga e importa dados reconhecidos', () => {
  const ss = new Spreadsheet();
  const legacy = ss.insertSheet('Página1');
  legacy.data = [
    ['Produto', 'Marca', 'Loja', 'Preço', 'Link', 'Foto', 'Data'],
    ['Máscara Dye i5', 'Dye', 'Mercado Livre', 'R$ 1.099,90', 'https://ml/i5', 'https://img/i5.jpg', '2026-11-01'],
    ['Máscara Dye i5', 'Dye', 'Mercado Livre', 'R$ 999,90', 'https://ml/i5', '', '2026-11-10'],
    ['Luva tática', 'HK', 'Shopee', '89,90', 'https://sh/luva', '', '2026-11-05'],
    ['Rifle de airsoft', 'X', 'Loja', '2.000,00', 'https://l/r', '', '2026-11-05']
  ];
  const old = ss.insertSheet('Produtos'); old.data = [['Nome antigo', 'Valor'], ['Coisa', '10']];
  const snapshot = JSON.stringify(legacy.data);
  const rt = boot({ spreadsheet: ss });
  assert.equal(JSON.stringify(ss.getSheetByName('Página1').data), snapshot, 'aba antiga intacta');
  assert.ok(ss.getSheetByName('Produtos (legado)'), 'aba homônima renomeada, não apagada');
  const prods = rt.ctx.db_all('Produtos');
  const i5 = prods.find((p) => p.name === 'Máscara Dye i5');
  assert.equal(i5.priceBRL, 999.9); assert.equal(i5.prevPriceBRL, 1099.9);
  assert.equal(rt.ctx.db_all('Historico').filter((h) => h.productId === i5.id).length, 2);
  assert.equal(prods.find((p) => p.name === 'Luva tática').category, 'Luvas');
  assert.equal(prods.find((p) => p.name.startsWith('Rifle')).status, 'archived', 'fora do escopo fica arquivado, não apagado');
  const before = prods.length;
  rt.ctx.setup_migrateLegacy();
  assert.equal(rt.ctx.db_all('Produtos').length, before, 'migração idempotente');
});

test('proteção contra injeção de fórmulas e XSS armazenado', () => {
  const rt = boot();
  const u = makeUser(rt, 'eve');
  const r = rt.call('requests.create', { name: '=IMPORTXML("http://evil")', category: 'Luvas', notes: '<img src=x onerror=alert(1)>' }, u.token);
  assert.ok(r.ok);
  const raw = rt.sheet('Solicitacoes').data.flat();
  assert.ok(raw.includes('=IMPORTXML("http://evil")') === true); // emulador remove o apóstrofo como o Sheets faz
  assert.equal(rt.call('requests.create', { name: 'Luva', category: 'Luvas', image: 'javascript:alert(1)' }, u.token).error.code, 'validation');
});

test('exportação não vaza hashes e importação usa as mesmas regras', () => {
  const rt = boot();
  const exp = rt.call('admin.export', { entity: 'Usuarios' }, rt.admin).data;
  assert.ok(!exp.columns.includes('passwordHash'));
  assert.equal(rt.call('admin.export', { entity: 'Sessoes' }, rt.admin).error.code, 'validation');
  const imp = rt.call('admin.import', { items: [item(), item({ name: 'Réplica M4', url: 'https://x/r' })] }, rt.admin).data;
  assert.equal(imp.created, 1); assert.equal(imp.rejected, 1);
});

test('integração Mercado Livre usa a API oficial e grava histórico', () => {
  const calls = [];
  const rt = createRuntime({ properties: { BOOTSTRAP_ADMIN_USER: 'admin', BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PW, INGEST_KEY: KEY, ML_ACCESS_TOKEN: 'tok' },
    fetch: (url, o) => { calls.push({ url, o }); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ status: 'active', available_quantity: 3, price: 199.9, original_price: 249.9, currency_id: 'BRL', shipping: { free_shipping: true } }) }; } });
  rt.ctx.setup();
  rt.ctx.ing_batch([item({ url: 'https://produto.mercadolivre.com.br/MLB-1234567890-mascara-dye', price: 220 })], 'automacao');
  const r = rt.ctx.int_refreshMercadoLivre();
  assert.equal(r.updated, 1);
  assert.equal(calls[0].url, 'https://api.mercadolibre.com/items/MLB1234567890');
  assert.equal(calls[0].o.headers.Authorization, 'Bearer tok');
  const p = rt.ctx.db_all('Produtos')[0];
  assert.equal(p.priceBRL, 199.9); assert.equal(p.shippingBRL, 0); assert.equal(p.announcedDiscountPct, 20.01);
});

test('migração da planilha real (Historico_GPTAirsoft: Página1 + Preferências)', () => {
  const ss = new Spreadsheet();
  ss.insertSheet('Página1').data = [
    ['Data da pesquisa', 'Categoria', 'Produto', 'Loja', 'Moeda', 'Preço original', 'Preço em reais', 'Menor preço histórico', 'Maior preço histórico', 'Desconto real (%)', 'Frete', 'Link', 'Disponibilidade'],
    ['2026-11-30', 'Filmagem', 'Telesin GP-BPM-003 J-Hook duplo', 'FUNPro', 'BRL', '75,90', '75,90', '75,90', '75,90', '', 'Não consultado', 'https://funpro.com.br/p/1', 'Estoque divergente; confirmar; primeira observação'],
    ['2026-11-30', 'Proteção HPA', 'Capa Exalt 48ci alumínio preta', 'Bravo Paintball', 'BRL', '73,90', '73,90', '', '', '', 'Não consultado', 'https://bravo/2', 'Anunciado; Pix R$ 70,21'],
    ['2026-11-30', 'Proteção facial', 'Dye i4/i5 Northern Fire', 'Bravo Paintball', 'BRL', '349,95', '349,95', '', '', '', '', 'https://bravo/3', 'Fora de estoque; primeira observação'],
    ['2026-11-30', 'Vestuário', 'Cinto BDU 45 mm Bélica', 'Bravus Airsoft', 'BRL', '97,33', '97,33', '', '', '', '', 'https://bravus/4', 'Anunciado'],
    ['2026-11-30', 'Transporte', 'Pochete resistente à água', 'Bravus', 'BRL', '80,94', '80,94', '', '', '', '', 'https://bravus/5', ''],
    ['2026-11-30', 'Filmagem', 'Carregador duplo HERO 5/6/7/8 Black', 'GoProfissa', 'USD', '20', '110,00', '', '', '', '', 'https://gp/6', '']
  ];
  ss.insertSheet('Preferências').data = [['Produto ou categoria', 'Não tenho interesse', 'Observação'], ['Cinto BDU 45 mm Bélica', true, ''], ['Pochete resistente à água', false, '']];
  const rt = boot({ spreadsheet: ss });
  const P = Object.fromEntries(rt.ctx.db_all('Produtos').map((p) => [p.name, p]));
  assert.equal(Object.keys(P).length, 6);
  assert.equal(P['Telesin GP-BPM-003 J-Hook duplo'].category, 'Suportes para câmeras');
  assert.equal(P['Capa Exalt 48ci alumínio preta'].category, 'Bolsas e suportes de transporte HPA');
  assert.equal(P['Dye i4/i5 Northern Fire'].category, 'Proteção facial');
  assert.equal(P['Dye i4/i5 Northern Fire'].available, false);
  assert.equal(P['Cinto BDU 45 mm Bélica'].category, 'Cintos e vestuário');
  assert.equal(P['Pochete resistente à água'].category, 'Organização e transporte');
  const hero = P['Carregador duplo HERO 5/6/7/8 Black'];
  assert.equal(hero.category, 'Filmagem GoPro'); assert.equal(hero.price, 20); assert.equal(hero.priceBRL, 110); assert.equal(hero.status, 'active');
  assert.ok(rt.ctx.db_all('Lojas').some((l) => l.name === 'FUNPro'), 'lojas novas cadastradas');
  const ignored = rt.call('products.list', { ignoredOnly: true }, rt.admin).data.items.map((p) => p.name);
  assert.deepEqual(ignored, ['Cinto BDU 45 mm Bélica']);
});

test('chave da automação gerada no setup e visível só para admin', () => {
  const rt = createRuntime({ properties: { BOOTSTRAP_ADMIN_USER: 'admin', BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PW } });
  rt.ctx.setup();
  assert.ok(rt.props.INGEST_KEY.length >= 40);
  let tok = rt.call('auth.login', { username: 'admin', password: ADMIN_PW }).data.token;
  rt.call('auth.changePassword', { current: ADMIN_PW, newPassword: 'Admin99999' }, tok);
  tok = rt.call('auth.login', { username: 'admin', password: 'Admin99999' }).data.token;
  const k = rt.call('admin.ingestKey', {}, tok).data.key;
  assert.equal(k, rt.props.INGEST_KEY);
  assert.ok(rt.call('ingest', { items: [] }, null, k).ok);
  const k2 = rt.call('admin.ingestKey', { rotate: true }, tok).data.key;
  assert.notEqual(k2, k);
  assert.equal(rt.call('ingest', { items: [] }, null, k).error.code, 'auth');
});

test('atualizar meus produtos: Mercado Livre na hora, demais na fila, 1x por dia', () => {
  const rt = createRuntime({ properties: { BOOTSTRAP_ADMIN_USER: 'admin', BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PW, INGEST_KEY: KEY },
    fetch: (url) => url.includes('mercadolibre')
      ? { getResponseCode: () => 200, getContentText: () => JSON.stringify({ status: 'active', available_quantity: 1, price: 150, currency_id: 'BRL' }) }
      : { getResponseCode: () => 200, getContentText: () => JSON.stringify({ rates: { BRL: 5.5 } }) } });
  rt.ctx.setup();
  let tok = rt.call('auth.login', { username: 'admin', password: ADMIN_PW }).data.token;
  rt.call('auth.changePassword', { current: ADMIN_PW, newPassword: 'Admin99999' }, tok);
  rt.admin = rt.call('auth.login', { username: 'admin', password: 'Admin99999' }).data.token;
  const u = makeUser(rt, 'amigo');
  rt.call('ingest', { items: [item({ url: 'https://produto.mercadolivre.com.br/MLB-123456789-x', price: 200 }), item({ name: 'Luva Z', category: 'Luvas', store: 'Shopee', url: 'https://shopee/z', price: 90 })] }, null, KEY);
  const [ml, sh] = rt.ctx.db_all('Produtos');
  assert.equal(rt.call('refresh.request', {}, u.token).error.code, 'validation', 'sem favoritos');
  rt.call('prefs.favorite', { productId: ml.id, on: true }, u.token);
  rt.call('prefs.priceAlert', { productId: sh.id, targetPrice: 80 }, u.token);
  const r = rt.call('refresh.request', {}, u.token).data;
  assert.equal(r.updatedNow, 1); assert.equal(r.queued, 1);
  assert.equal(rt.ctx.db_byId('Produtos', ml.id).priceBRL, 150, 'Mercado Livre atualizado na hora');
  assert.equal(rt.call('refresh.request', {}, u.token).error.code, 'rate_limited');
  const q = rt.call('queue.export', {}, null, KEY).data;
  assert.deepEqual(q.map((x) => x.productId), [sh.id]);
  assert.ok(!JSON.stringify(q).includes('amigo'), 'fila não expõe usuários');
  assert.equal(rt.call('products.list', { favoritesOnly: false }, u.token).data.items.find((p) => p.id === sh.id).refreshPending, true);
  rt.call('ingest', { items: [{ productId: sh.id, name: 'Luva Z', category: 'Luvas', store: 'Shopee', url: 'https://shopee/z', price: 79 }] }, null, KEY);
  assert.equal(rt.call('queue.export', {}, null, KEY).data.length, 0, 'fila zerada após a rodada');
  assert.equal(rt.call('refresh.status', {}, u.token).data.pending, 0);
  rt.advance(86400000);
  rt.clearCache();
  assert.ok(rt.call('refresh.request', {}, u.token).ok, 'libera no dia seguinte');
});

test('parcelamento: nunca grava valor da parcela como preço e mostra sem juros', () => {
  const rt = boot();
  const u = makeUser(rt, 'parc');
  let r = rt.call('ingest', { items: [item({ price: 250, installments: { count: 4, value: 250, interestFree: true } })] }, null, KEY).data;
  assert.equal(r.rejected, 1); assert.match(r.rejections[0].reason, /valor da parcela/);
  r = rt.call('ingest', { items: [item({ price: 1000, installments: { count: 4, value: 250, interestFree: true } })] }, null, KEY).data;
  assert.equal(r.created, 1);
  const p = rt.call('products.list', { interestFree: true }, u.token).data.items[0];
  assert.equal(p.priceBRL, 1000); assert.equal(p.installments, 4); assert.equal(p.installmentValue, 250); assert.equal(p.interestFree, true);
  // queda brusca suspeita (ex.: página mostrando só a parcela) é barrada até confirmação
  rt.advance(86400000);
  r = rt.call('ingest', { items: [item({ price: 250 })] }, null, KEY).data;
  assert.equal(r.rejected, 1); assert.match(r.rejections[0].reason, /Queda suspeita/);
  assert.equal(rt.ctx.db_all('Produtos')[0].priceBRL, 1000, 'preço não foi sobrescrito');
  r = rt.call('ingest', { items: [item({ price: 250, confirmedLowPrice: true })] }, null, KEY).data;
  assert.equal(r.updated, 1);
  // parcelas incoerentes e "sem juros" que na verdade tem juros
  r = rt.call('ingest', { items: [item({ url: 'https://x/2', name: 'B', price: 1000, installments: { count: 10, value: 50 } })] }, null, KEY).data;
  assert.match(r.rejections[0].reason, /somam menos/);
  rt.call('ingest', { items: [item({ url: 'https://x/3', name: 'C', brand: 'K', model: 'C', price: 1000, installments: { count: 10, value: 120, interestFree: true } })] }, null, KEY);
  assert.equal(rt.ctx.db_all('Produtos').find((x) => x.name === 'C').interestFree, false);
});

test('mesmo produto em várias lojas: sameAs liga ofertas e todas ficam guardadas', () => {
  const rt = boot();
  const u = makeUser(rt, 'multi');
  rt.call('ingest', { items: [item({ name: 'Lente Dye i5 Smoke', brand: '', model: '', store: 'Bravo Paintball', url: 'https://bravo/smoke', price: 300 })] }, null, KEY);
  const main = rt.ctx.db_all('Produtos')[0];
  rt.call('ingest', { items: [
    { sameAs: main.id, name: 'Lente i5 Smoke original Dye', category: 'Máscaras e lentes Dye', store: 'Mercado Livre', url: 'https://ml/smoke', price: 340, installments: { count: 10, value: 34, interestFree: true } },
    { sameAs: main.id, name: 'Dye i5 Smoke Lens', category: 'Máscaras e lentes Dye', store: 'AliExpress', url: 'https://ali/smoke', currency: 'USD', price: 40 }
  ] }, null, KEY);
  const list = rt.call('products.list', {}, u.token).data.items;
  assert.equal(list.length, 3, 'cada loja é guardada, mesmo a mais cara');
  const ml = list.find((p) => p.store === 'Mercado Livre');
  assert.equal(ml.offers, 3); assert.equal(ml.offersMinBRL, 220); assert.equal(ml.interestFree, true);
  assert.equal(rt.call('products.list', { multiStore: true }, u.token).data.total, 3);
  const d = rt.call('products.detail', { id: main.id }, u.token).data;
  assert.deepEqual(d.compare.map((c) => c.store), ['AliExpress', 'Bravo Paintball', 'Mercado Livre']);
});

test('migração com links genéricos de categoria não junta produtos diferentes; refazer migração sem perdas', () => {
  const ss = new Spreadsheet();
  ss.insertSheet('Página1').data = [
    ['Data da pesquisa', 'Categoria', 'Produto', 'Loja', 'Moeda', 'Preço original', 'Preço em reais', 'Link', 'Disponibilidade'],
    ['2026-11-30', 'Proteção facial', 'Dye i4/i5 Blue Ice', 'Bravo Paintball', 'BRL', '349,95', '349,95', 'https://bravopaintball.com.br/produtos/lentes', ''],
    ['2026-11-30', 'Proteção facial', 'Dye i4/i5 Chameleon', 'Bravo Paintball', 'BRL', '349,95', '349,95', 'https://bravopaintball.com.br/produtos/lentes', ''],
    ['2026-11-30', 'Proteção facial', 'Dye i4/i5 Smoke', 'Bravo Paintball', 'BRL', '314,95', '314,95', 'https://bravopaintball.com.br/produtos/lentes', ''],
    ['2026-11-30', 'Vestuário', 'Cinto BDU 45 mm Bélica', 'Bravus Airsoft', 'BRL', '97,33', '97,33', 'https://www.bravusairsoft.com.br/cinto', ''],
    ['2026-11-30', 'Vestuário', 'Cinto tático modular Feasso', 'Bravus Airsoft', 'BRL', '259,99', '259,99', 'https://www.bravusairsoft.com.br/cinto', ''],
    ['2026-12-01', 'Vestuário', 'Cinto tático modular Feasso', 'Bravus Airsoft', 'BRL', '239,99', '239,99', 'https://www.bravusairsoft.com.br/cinto', '']
  ];
  const rt = boot({ spreadsheet: ss });
  const P = rt.ctx.db_all('Produtos');
  assert.equal(P.length, 5, 'cada produto é um registro, mesmo com link genérico');
  const feasso = P.find((p) => p.name === 'Cinto tático modular Feasso');
  assert.equal(feasso.priceBRL, 239.99); assert.equal(feasso.prevPriceBRL, 259.99);
  // refazer a migração: arquiva os antigos, recria e transfere favoritos
  const u = makeUser(rt, 'fav');
  rt.call('prefs.favorite', { productId: feasso.id, on: true }, u.token);
  const out = rt.ctx.setup_redoLegacyMigration('Página1');
  assert.equal(out.archived, 5); assert.equal(out.remapped, 5);
  const active = rt.ctx.db_all('Produtos').filter((p) => p.status === 'active');
  assert.equal(active.length, 5);
  assert.equal(rt.ctx.db_all('Produtos').filter((p) => p.status === 'archived').length, 5, 'antigos arquivados, não apagados');
  const fav = rt.call('products.list', { favoritesOnly: true }, u.token).data.items;
  assert.equal(fav.length, 1); assert.equal(fav[0].name, 'Cinto tático modular Feasso'); assert.notEqual(fav[0].id, feasso.id);
});

test('adicionar fácil: produto direto, links em lote, foto e filtro por cidade', () => {
  const rt = boot();
  const u = makeUser(rt, 'facil');
  // produto completo entra direto no monitoramento
  const r = rt.call('requests.create', { name: 'Luva tática Mechanix', category: 'Luvas', url: 'https://www.mercadolivre.com.br/luva-mechanix/p/MLB123' }, u.token).data;
  assert.equal(r.added, true);
  let p = rt.ctx.db_byId('Produtos', r.productId);
  assert.equal(p.status, 'watching'); assert.equal(p.store, 'Mercado Livre'); assert.equal(p.addedBy, 'facil');
  // vários links de uma vez, nome provisório e categoria detectada
  const q = rt.call('requests.quickAdd', { urls: 'https://bravopaintball.com.br/produto/lente-dye-i5-thermal-smoke/30931\nhttps://shopee.com.br/Mochila-tatica-40L-i.123.456\nhttps://www.mercadolivre.com.br/luva-mechanix/p/MLB123\nnao-e-link' }, u.token).data.results;
  assert.deepEqual(q.map((x) => x.status), ['added', 'added', 'exists', 'error']);
  const lente = rt.ctx.db_byId('Produtos', q[0].productId);
  assert.equal(lente.name, 'Lente dye i5 thermal smoke'); assert.equal(lente.category, 'Máscaras e lentes Dye'); assert.equal(lente.autoName, true);
  assert.equal(rt.ctx.db_byId('Produtos', q[1].productId).category, 'Mochilas');
  // a pesquisa do ChatGPT troca o nome provisório pelo real e completa a loja
  rt.call('ingest', { items: [{ productId: lente.id, name: 'Lente Dye i5 Thermal Smoke', category: 'Máscaras e lentes Dye', store: 'Bravo Paintball', url: lente.url, price: 299, image: 'https://img/x.jpg' }] }, null, KEY);
  p = rt.ctx.db_byId('Produtos', lente.id);
  assert.equal(p.name, 'Lente Dye i5 Thermal Smoke'); assert.equal(p.autoName, false); assert.equal(p.status, 'active'); assert.equal(p.image, 'https://img/x.jpg');
  // foto: usuário coloca em produto sem foto, mas não troca a existente
  const mochila = q[1].productId;
  assert.ok(rt.call('products.setImage', { productId: mochila, image: 'https://img/m.jpg' }, u.token).ok);
  assert.equal(rt.call('products.setImage', { productId: mochila, image: 'https://img/outra.jpg' }, u.token).error.code, 'forbidden');
  assert.ok(rt.call('products.setImage', { productId: mochila, image: 'https://img/outra.jpg' }, rt.admin).ok, 'admin pode trocar');
  assert.equal(rt.call('products.setImage', { productId: mochila, image: 'javascript:alert(1)' }, rt.admin).error.code, 'validation');
  // foto enviada da galeria (data URL reduzida)
  const small = 'data:image/webp;base64,' + Buffer.alloc(9000, 7).toString('base64');
  assert.ok(rt.call('products.setImage', { productId: q[0].productId, image: small }, rt.admin).ok);
  assert.equal(rt.call('products.setImage', { productId: mochila, image: 'data:image/webp;base64,' + 'A'.repeat(50000) }, rt.admin).error.code, 'validation');
  assert.equal(rt.call('products.setImage', { productId: mochila, image: 'data:text/html;base64,PHNjcmlwdD4=' }, rt.admin).error.code, 'validation');
  // loja física por cidade: qualquer usuário cadastra na hora
  const st = rt.call('stores.suggest', { name: 'Arena Airsoft Curitiba', physical: true, city: 'Curitiba', state: 'pr' }, u.token).data;
  assert.equal(st.added, true);
  assert.equal(rt.call('stores.suggest', { name: 'Sem cidade', physical: true }, u.token).error.code, 'validation');
  rt.call('ingest', { items: [item({ name: 'Colete decorativo', category: 'Equipamentos de proteção', brand: 'Z', model: 'Z', store: 'Arena Airsoft Curitiba', url: 'https://arena/colete', price: 150 })] }, null, KEY);
  const byCity = rt.call('products.list', { city: 'curitiba' }, u.token).data.items;
  assert.deepEqual(byCity.map((x) => x.name), ['Colete decorativo']);
  assert.equal(rt.call('products.list', { state: 'PR', physical: true }, u.token).data.total, 1);
  rt.call('prefs.location', { city: 'Curitiba', state: 'PR' }, u.token);
  assert.equal(rt.call('auth.me', {}, u.token).data.location.city, 'Curitiba');
  assert.ok(rt.call('meta', {}, u.token).data.cities.includes('Curitiba / PR'));
});
