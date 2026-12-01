/** Gahlocha Radar — backend em arquivo único (gerado por tools/build-single.js). Não edite aqui. */

/* ======================= Admin.gs ======================= */

/**
 * Solicitações de monitoramento e painel administrativo.
 */

/* ---------- Solicitações (qualquer usuário ativo) ---------- */

function req_create(ctx, data) {
  sec_throttle('req:' + ctx.user.id, 60, 3600);
  var name = sec_str(data.name, 200, true, 'Nome');
  var blocked = ing_blockedTerm([name, data.model, data.notes].join(' '));
  if (blocked) throw new AppError('validation', 'Item fora do escopo do Radar (apenas acessórios não funcionais, proteção, transporte, vestuário e filmagem).');
  var category = ing_matchCategory(data.category) || req_guessCategory(name + ' ' + (data.url || ''));
  if (!category) throw new AppError('validation', 'Escolha uma categoria válida.');
  var r = db_insert('Solicitacoes', {
    id: db_newId('q'), userId: ctx.user.id, username: ctx.user.username, name: name, brand: sec_str(data.brand, 80),
    model: sec_str(data.model, 120), category: category, url: sec_url(data.url, false, 'Link de referência'),
    image: sec_image(data.image, false), targetPrice: sec_num(data.targetPrice, 'Preço desejado'),
    notes: sec_str(data.notes, 1000, false, 'Observações'), status: 'pending', createdAt: nowIso()
  });
  logAction(ctx.user, 'request_create', name);
  if (req_direct(ctx)) {
    var rev = req_reviewCore({ username: 'automático' }, r, true, sec_str(data.store, 80) || req_storeFromUrl(r.url), '', ctx.user.username);
    return { id: r.id, productId: rev.productId, added: true, message: 'Produto adicionado! O ChatGPT confere preço, foto e outras lojas na próxima pesquisa.' };
  }
  return { id: r.id, message: 'Solicitação enviada para análise.' };
}

function req_direct(ctx) { return cfg('productsNeedApproval') !== 'true' || ctx.user.role !== 'user'; }

function req_guessCategory(text) {
  var t = norm(text);
  for (var i = 0; i < LEGACY_CATEGORY_GUESS.length; i++) if (LEGACY_CATEGORY_GUESS[i][0].test(t)) return ing_matchCategory(LEGACY_CATEGORY_GUESS[i][1]);
  return null;
}

/** Nome provisório a partir do link (ex.: .../lente-dye-i5-smoke/123 → "Lente dye i5 smoke"). */
function req_nameFromUrl(url) {
  var path = String(url).replace(/^https?:\/\/[^\/]+/i, '').split(/[?#]/)[0];
  var parts = path.split('/').filter(function (x) { return x && !/^\d+$/.test(x) && !/^(p|dp|produto|produtos|product|products|item|itm|i)$/i.test(x) && !/^MLB-?\d+/i.test(x); });
  var best = parts.sort(function (a, b) { return b.length - a.length; })[0] || '';
  best = decodeURIComponent(best).replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim();
  best = best.replace(/\b(MLB\s?\d+|_jm|jm)\b/gi, '').trim();
  if (best.length < 4) return '';
  return (best.charAt(0).toUpperCase() + best.slice(1)).slice(0, 120);
}

function req_storeFromUrl(url) {
  var dom = st_domain(url);
  if (!dom) return 'A definir';
  var l = db_find('Lojas', function (x) { return x.active && st_domain(x.url) && (dom === st_domain(x.url) || dom.slice(-st_domain(x.url).length - 1) === '.' + st_domain(x.url)); });
  if (l) return l.name;
  if (/mercadoli(vre|bre)/.test(dom)) return 'Mercado Livre';
  if (/amazon\.com\.br$/.test(dom)) return 'Amazon Brasil';
  if (/amazon\./.test(dom)) return 'Amazon internacional';
  if (/aliexpress/.test(dom)) return 'AliExpress';
  if (/shopee/.test(dom)) return 'Shopee';
  if (/temu/.test(dom)) return 'Temu';
  return 'A definir';
}

/** Adição rápida: cola vários links, um por linha. */
function req_quickAdd(ctx, data) {
  var urls = String(data.urls || '').split(/[\s,]+/).map(function (u) { return u.trim(); }).filter(Boolean);
  if (!urls.length) throw new AppError('validation', 'Cole pelo menos um link.');
  if (urls.length > 30) throw new AppError('validation', 'Máximo de 30 links por vez.');
  var catFixed = data.category ? ing_matchCategory(data.category) : null;
  var out = [];
  urls.forEach(function (u) {
    try {
      var url = sec_url(u, true, 'Link');
      var existing = db_find('Produtos', function (p) { return p.urlKey === ing_urlKey(url) && ing_matchable(p) && p.status !== 'archived'; });
      var auto = req_nameFromUrl(url);
      if (existing && (!auto || ing_sameName(existing.name, auto))) { out.push({ url: url, status: 'exists', name: existing.name, productId: existing.id }); return; }
      var name = auto || ('Produto de ' + (st_domain(url) || 'loja'));
      var category = catFixed || req_guessCategory(name + ' ' + url);
      if (!category) { out.push({ url: url, status: 'error', message: 'Não deu para descobrir a categoria. Escolha uma categoria e tente de novo.' }); return; }
      var r = req_create(ctx, { name: name, category: category, url: url, notes: 'Adicionado pelo link (nome provisório)' });
      if (r.productId) db_update('Produtos', db_byId('Produtos', r.productId), { autoName: true });
      out.push({ url: url, status: r.added ? 'added' : 'requested', name: name, category: category, productId: r.productId });
    } catch (e) { out.push({ url: u, status: 'error', message: e.message || String(e) }); }
  });
  return { results: out };
}

/** Qualquer usuário pode colocar foto em produto SEM foto; curador/admin pode trocar. */
function prod_setImage(ctx, data) {
  sec_throttle('img:' + ctx.user.id, 60, 3600);
  var p = db_byId('Produtos', data.productId);
  if (!p || !cat_visibleStatus(p)) throw new AppError('not_found', 'Produto não encontrado.', 404);
  var image = sec_image(data.image, true);
  if (p.image && ctx.user.role === 'user') throw new AppError('forbidden', 'Este produto já tem foto. Peça a um curador para trocar.', 403);
  db_update('Produtos', p, { image: image, updatedAt: nowIso() });
  logAction(ctx.user, 'product_image', p.name);
  return { image: image };
}

function req_mine(ctx) {
  return db_filter('Solicitacoes', function (r) { return r.userId === ctx.user.id; })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })
    .map(req_public);
}

function req_public(r) {
  return { id: r.id, username: r.username, name: r.name, brand: r.brand, model: r.model, category: r.category, url: r.url,
    image: r.image, targetPrice: r.targetPrice, notes: r.notes, status: r.status, createdAt: r.createdAt,
    reviewedBy: r.reviewedBy, reviewedAt: r.reviewedAt, reviewNote: r.reviewNote, productId: r.productId };
}

function req_list(ctx, data) {
  auth_requireRole(ctx, 'curator');
  var st = data && data.status;
  return db_filter('Solicitacoes', function (r) { return !st || r.status === st; })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).map(req_public);
}

function req_review(ctx, data) {
  auth_requireRole(ctx, 'curator');
  return withLock(function () {
    db_reset();
    var r = db_byId('Solicitacoes', data.id);
    if (!r || r.status !== 'pending') throw new AppError('not_found', 'Solicitação não encontrada ou já analisada.', 404);
    req_reviewCore(ctx.user, r, !!data.approve, sec_str(data.store, 80), sec_str(data.note, 500), r.username);
    logAction(ctx.user, data.approve ? 'request_approve' : 'request_reject', r.name);
    return req_public(r);
  });
}

function req_reviewCore(reviewer, r, approve, store, note, addedBy) {
  var patch = { status: approve ? 'approved' : 'rejected', reviewedBy: reviewer.username, reviewedAt: nowIso(), reviewNote: note || '' };
  if (approve) {
    var url = r.url || '';
    var existing = url ? db_find('Produtos', function (p) { return p.urlKey === ing_urlKey(url) && ing_matchable(p) && ing_sameName(p.name, r.name); }) : null;
    if (existing) patch.productId = existing.id;
    else {
      var p = db_insert('Produtos', {
        id: db_newId('p'), name: r.name, brand: r.brand, model: r.model, category: r.category, store: store || 'A definir',
        url: url, urlKey: ing_urlKey(url), image: r.image, currency: 'BRL', price: null, priceBRL: null, available: false,
        groupKey: ing_groupKey(r.brand, r.model), status: 'watching', source: 'solicitacao', notes: r.notes,
        targetPrice: r.targetPrice, firstSeenAt: nowIso(), createdAt: nowIso(), updatedAt: nowIso(), addedBy: addedBy || ''
      });
      ing_brandEnsure(r.brand);
      patch.productId = p.id;
      if (r.targetPrice) db_insert('Alertas', { id: db_newId('a'), userId: r.userId, productId: p.id, targetPrice: r.targetPrice, active: true, createdAt: nowIso() });
    }
  }
  db_update('Solicitacoes', r, patch);
  return patch;
}

/* ---------- Usuários ---------- */

function adm_users(ctx) {
  auth_requireRole(ctx, 'admin');
  return db_all('Usuarios').map(auth_publicUser)
    .sort(function (a, b) { var o = { pending: 0, active: 1, blocked: 2 }; return (o[a.status] - o[b.status]) || String(a.username).localeCompare(b.username); });
}

function adm_userUpdate(ctx, data) {
  auth_requireRole(ctx, 'admin');
  var u = db_byId('Usuarios', data.id);
  if (!u) throw new AppError('not_found', 'Usuário não encontrado.', 404);
  var patch = {};
  if (data.status) {
    if (APP.USER_STATUS.indexOf(data.status) < 0) throw new AppError('validation', 'Status inválido.');
    if (u.id === ctx.user.id && data.status !== 'active') throw new AppError('validation', 'Você não pode bloquear a si mesmo.');
    patch.status = data.status;
    if (data.status === 'active' && u.status === 'pending') { patch.approvedBy = ctx.user.username; patch.approvedAt = nowIso(); }
    if (data.status === 'active') { patch.lockedUntil = ''; patch.failedCount = 0; }
  }
  if (data.role) {
    if (APP.ROLES.indexOf(data.role) < 0) throw new AppError('validation', 'Permissão inválida.');
    if (u.id === ctx.user.id && data.role !== 'admin') throw new AppError('validation', 'Você não pode remover seu próprio acesso de administrador.');
    patch.role = data.role;
  }
  db_update('Usuarios', u, patch);
  if (patch.status === 'blocked') auth_revokeUserSessions(u.id);
  logAction(ctx.user, 'user_update', u.username + ' ' + JSON.stringify(patch));
  return auth_publicUser(u);
}

function adm_resetCode(ctx, data) {
  auth_requireRole(ctx, 'admin');
  var u = db_byId('Usuarios', data.id);
  if (!u) throw new AppError('not_found', 'Usuário não encontrado.', 404);
  var code = auth_issueResetCode(u);
  logAction(ctx.user, 'reset_code_issued', u.username);
  return { code: code, expiresMinutes: APP.RESET_CODE_MINUTES, username: u.username };
}

/* ---------- Produtos ---------- */

function adm_products(ctx, data) {
  auth_requireRole(ctx, 'curator');
  var q = norm(data && data.q), st = data && data.status;
  return db_all('Produtos').filter(function (p) {
    if (st && p.status !== st) return false;
    return !q || norm([p.name, p.brand, p.model, p.store, p.id].join(' ')).indexOf(q) >= 0;
  }).slice(0, 300).map(function (p) { return cat_publicProduct(p); });
}

function adm_productSave(ctx, data) {
  auth_requireRole(ctx, 'curator');
  return withLock(function () {
    db_reset();
    var fields = {
      name: sec_str(data.name, 200, true, 'Nome'), brand: sec_str(data.brand, 80), model: sec_str(data.model, 120),
      store: sec_str(data.store, 80, true, 'Loja'), url: sec_url(data.url, false, 'Link'), image: sec_url(data.image, false, 'Foto'),
      notes: sec_str(data.notes, 1000), groupKey: sec_str(data.groupKey, 200) || ing_groupKey(data.brand, data.model)
    };
    var cat = ing_matchCategory(data.category);
    if (!cat) throw new AppError('validation', 'Categoria inválida.');
    fields.category = cat;
    fields.urlKey = ing_urlKey(fields.url);
    fields.updatedAt = nowIso();
    if (data.status) {
      if (['active', 'watching', 'archived'].indexOf(data.status) < 0) throw new AppError('validation', 'Status inválido.');
      fields.status = data.status;
    }
    var p;
    if (data.id) {
      p = db_byId('Produtos', data.id);
      if (!p) throw new AppError('not_found', 'Produto não encontrado.', 404);
      db_update('Produtos', p, fields);
    } else {
      fields.id = db_newId('p'); fields.status = fields.status || 'watching'; fields.firstSeenAt = nowIso(); fields.createdAt = nowIso();
      fields.currency = 'BRL'; fields.available = false; fields.source = 'manual';
      p = db_insert('Produtos', fields);
    }
    ing_brandEnsure(fields.brand);
    logAction(ctx.user, data.id ? 'product_update' : 'product_create', p.name);
    return cat_publicProduct(p);
  });
}

/** Lançamento manual de preço observado (gera histórico normalmente). */
function adm_recordPrice(ctx, data) {
  auth_requireRole(ctx, 'curator');
  var p = db_byId('Produtos', data.productId);
  if (!p) throw new AppError('not_found', 'Produto não encontrado.', 404);
  var item = {
    productId: p.id, name: p.name, brand: p.brand, model: p.model, category: p.category, store: p.store,
    url: p.url || data.url, image: p.image, currency: data.currency || 'BRL', price: data.price, priceBRL: data.priceBRL,
    fxRate: data.fxRate, shippingBRL: data.shippingBRL, taxesBRL: data.taxesBRL, available: data.available,
    announcedOldPrice: data.announcedOldPrice, installments: data.installments, installmentValue: data.installmentValue,
    interestFree: data.interestFree, confirmedLowPrice: data.confirmedLowPrice === true
  };
  return ing_batch([item], 'manual', ctx.user);
}

/* ---------- Categorias, marcas e lojas ---------- */

var ADM_ENTITIES = {
  Categorias: function (d) { return { name: sec_str(d.name, 80, true, 'Nome'), slug: norm(d.name).replace(/ /g, '-'), active: d.active !== false, order: Number(d.order) || 0 }; },
  Marcas: function (d) { return { name: sec_str(d.name, 80, true, 'Nome'), active: d.active !== false }; },
  Lojas: function (d) {
    return { name: sec_str(d.name, 80, true, 'Nome'), country: sec_str(d.country, 2).toUpperCase(), currency: sec_str(d.currency, 3).toUpperCase() || 'BRL',
      url: sec_url(d.url, false, 'Site'), adapter: sec_str(d.adapter, 30) || 'manual', active: d.active !== false && d.active !== 'false', notes: sec_str(d.notes, 500),
      city: sec_str(d.city, 60), state: sec_str(d.state, 2).toUpperCase(), physical: d.physical === true || d.physical === 'true' };
  }
};

function adm_entityList(ctx, data) {
  auth_requireRole(ctx, 'curator');
  if (!ADM_ENTITIES[data.entity]) throw new AppError('validation', 'Entidade inválida.');
  return db_all(data.entity).map(function (r) { var o = {}; Object.keys(SCHEMA[data.entity]).forEach(function (k) { o[k] = r[k]; }); return o; });
}

function adm_entitySave(ctx, data) {
  auth_requireRole(ctx, 'admin');
  var build = ADM_ENTITIES[data.entity];
  if (!build) throw new AppError('validation', 'Entidade inválida.');
  var fields = build(data.item || {});
  var dup = db_find(data.entity, function (r) { return norm(r.name) === norm(fields.name) && r.id !== (data.item || {}).id; });
  if (dup) throw new AppError('conflict', 'Já existe um registro com esse nome.');
  var row;
  if (data.item && data.item.id) {
    row = db_byId(data.entity, data.item.id);
    if (!row) throw new AppError('not_found', 'Registro não encontrado.', 404);
    var oldName = row.name;
    db_update(data.entity, row, fields);
    if (oldName !== fields.name) adm_renameRefs(data.entity, oldName, fields.name);
  } else {
    fields.id = db_newId(data.entity.charAt(0).toLowerCase());
    row = db_insert(data.entity, fields);
  }
  logAction(ctx.user, 'entity_save', data.entity + ': ' + fields.name);
  return { ok: true, id: row.id };
}

/** Renomeia referências em produtos ao renomear categoria/marca/loja. */
function adm_renameRefs(entity, oldName, newName) {
  var col = { Categorias: 'category', Marcas: 'brand', Lojas: 'store' }[entity];
  db_filter('Produtos', function (p) { return p[col] === oldName; }).forEach(function (p) { var o = {}; o[col] = newName; db_update('Produtos', p, o); });
}

/* ---------- Duplicidades ---------- */

function adm_duplicates(ctx) {
  auth_requireRole(ctx, 'curator');
  var groups = {};
  db_filter('Produtos', function (p) { return p.status !== 'merged'; }).forEach(function (p) {
    var keys = [];
    if (p.urlKey) keys.push('url:' + p.urlKey);
    keys.push('nome:' + norm(p.name) + '|' + norm(p.store));
    keys.forEach(function (k) { (groups[k] = groups[k] || []).push(p); });
  });
  var seen = {}, out = [];
  Object.keys(groups).forEach(function (k) {
    var g = groups[k];
    if (g.length < 2) return;
    var sig = g.map(function (p) { return p.id; }).sort().join(',');
    if (seen[sig]) return;
    seen[sig] = 1;
    out.push({ reason: k.indexOf('url:') === 0 ? 'Mesmo link' : 'Mesmo nome e loja', items: g.map(function (p) { return cat_publicProduct(p); }) });
  });
  return out;
}

function adm_merge(ctx, data) {
  auth_requireRole(ctx, 'curator');
  return withLock(function () {
    db_reset();
    var primary = db_byId('Produtos', data.primaryId);
    if (!primary) throw new AppError('not_found', 'Produto principal não encontrado.', 404);
    var ids = (data.duplicateIds || []).filter(function (id) { return id !== primary.id; });
    ids.forEach(function (id) {
      var d = db_byId('Produtos', id);
      if (!d) return;
      db_filter('Historico', function (h) { return h.productId === id; }).forEach(function (h) { db_update('Historico', h, { productId: primary.id }); });
      db_filter('Favoritos', function (f) { return f.productId === id; }).forEach(function (f) {
        var has = db_find('Favoritos', function (x) { return x.userId === f.userId && x.productId === primary.id; });
        db_update('Favoritos', f, has ? { userId: '', productId: '' } : { productId: primary.id });
      });
      db_filter('Alertas', function (a) { return a.productId === id; }).forEach(function (a) { db_update('Alertas', a, { productId: primary.id }); });
      db_update('Produtos', d, { status: 'merged', mergedInto: primary.id, updatedAt: nowIso() });
    });
    // Recalcula mínimo/máximo do principal a partir do histórico unificado.
    var priced = db_filter('Historico', function (h) { return h.productId === primary.id && h.priceBRL !== null; });
    if (priced.length) {
      var min = priced.reduce(function (a, h) { return h.priceBRL < a.priceBRL ? h : a; });
      db_update('Produtos', primary, { minPriceBRL: min.priceBRL, minPriceAt: min.checkedAt,
        maxPriceBRL: priced.reduce(function (m, h) { return Math.max(m, h.priceBRL); }, 0), updatedAt: nowIso() });
    }
    logAction(ctx.user, 'merge', primary.id + ' <- ' + ids.join(','));
    return { ok: true, merged: ids.length };
  });
}

/* ---------- Logs, pesquisas, configuração ---------- */

function adm_logs(ctx, data) {
  auth_requireRole(ctx, 'admin');
  var q = norm(data && data.q);
  return db_all('Logs').filter(function (l) { return !q || norm([l.username, l.action, l.detail].join(' ')).indexOf(q) >= 0; })
    .slice(-300).reverse().map(function (l) { return { at: l.at, username: l.username, action: l.action, detail: l.detail }; });
}

function adm_runs(ctx) {
  auth_requireRole(ctx, 'curator');
  return db_all('Pesquisas').slice(-60).reverse().map(function (r) {
    var o = {}; Object.keys(SCHEMA.Pesquisas).forEach(function (k) { o[k] = r[k]; }); return o;
  });
}

var ADM_CONFIG_KEYS = ['siteUrl', 'sessionHours', 'pbkdf2Iterations', 'priorityDiscountPct', 'reportHour', 'reportEmailEnabled',
  'allowSelfServiceReset', 'dailyDiscoveryTarget', 'queueHours', 'autoQueueEnabled', 'suspiciousDropPct', 'storesNeedApproval', 'productsNeedApproval', 'blockedTerms', 'fxFallbackApi'];

function adm_configGet(ctx) {
  auth_requireRole(ctx, 'admin');
  var o = {};
  ADM_CONFIG_KEYS.forEach(function (k) { o[k] = cfg(k); });
  o._ingestKeyConfigured = !!PropertiesService.getScriptProperties().getProperty('INGEST_KEY');
  return o;
}

function adm_configSet(ctx, data) {
  auth_requireRole(ctx, 'admin');
  Object.keys(data || {}).forEach(function (k) {
    if (ADM_CONFIG_KEYS.indexOf(k) < 0) return;
    var v = sec_str(data[k], 4000);
    if (k === 'pbkdf2Iterations' && (parseInt(v, 10) < 5000 || parseInt(v, 10) > 200000)) throw new AppError('validation', 'Iterações entre 5.000 e 200.000.');
    if (k === 'siteUrl' || k === 'fxFallbackApi') sec_url(v, true, k);
    cfgSet(k, v);
  });
  logAction(ctx.user, 'config_set', Object.keys(data || {}).join(','));
  if (data && data.reportHour) rep_installTrigger();
  return adm_configGet(ctx);
}

/* ---------- Importação / exportação ---------- */

var ADM_EXPORT_HIDE = { passwordHash: 1, resetCodeHash: 1, tokenHash: 1, resetExpires: 1 };

function adm_export(ctx, data) {
  auth_requireRole(ctx, 'admin');
  var entity = data.entity;
  if (!SCHEMA[entity] || entity === 'Sessoes') throw new AppError('validation', 'Entidade não exportável.');
  var cols = Object.keys(SCHEMA[entity]).filter(function (k) { return !ADM_EXPORT_HIDE[k]; });
  logAction(ctx.user, 'export', entity);
  return { entity: entity, columns: cols, rows: db_all(entity).map(function (r) { return cols.map(function (c) { return r[c]; }); }) };
}

function adm_import(ctx, data) {
  auth_requireRole(ctx, 'admin');
  return ing_batch(data.items, 'importacao', ctx.user);
}

/** Mostra (ou gera nova) chave da automação. Somente administradores; fica registrado no log. */
function adm_ingestKey(ctx, data) {
  auth_requireRole(ctx, 'admin');
  var props = PropertiesService.getScriptProperties();
  if (data && data.rotate || !props.getProperty('INGEST_KEY')) props.setProperty('INGEST_KEY', sec_token());
  logAction(ctx.user, data && data.rotate ? 'ingest_key_rotated' : 'ingest_key_viewed', '');
  return { key: props.getProperty('INGEST_KEY') };
}


/* ======================= Api.gs ======================= */

/**
 * Ponto de entrada HTTP (Web App).
 * O frontend envia POST com Content-Type text/plain (evita preflight CORS) e corpo JSON:
 *   { "action": "products.list", "token": "...", "data": { ... } }
 * Resposta: { ok: true, data } | { ok: false, error: { code, message } }
 */

// level: public | key (chave da automação) | user | curator | admin
var ROUTES = {
  'ping':                 { level: 'public', fn: function () { return { app: APP.NAME, version: APP.VERSION, time: nowIso() }; } },
  'auth.login':           { level: 'public', fn: function (c, d) { return auth_login(d); } },
  'auth.register':        { level: 'public', fn: function (c, d) { return auth_register(d); } },
  'auth.requestReset':    { level: 'public', fn: function (c, d) { return auth_requestReset(d); } },
  'auth.resetWithCode':   { level: 'public', fn: function (c, d) { return auth_resetWithCode(d); } },

  'ingest':               { level: 'key', fn: function (c, d) {
                              var r = ing_batch(d.items, 'automacao', null);
                              if (d.finalize) { var rep = rep_dailyJob(); r.report = rep_text(Object.assign({ priceAlerts: [] }, rep.content)); }
                              return r; } },
  'queue.export':         { level: 'key', fn: function () { return rq_export(); } },
  'report.text':          { level: 'key', fn: function () { var l = rep_lastReport(); return { text: l ? rep_text(Object.assign({ priceAlerts: [] }, l.content)) : '' }; } },
  'catalog.export':       { level: 'key', fn: function () {
                              // Lista para a automação atualizar preços (sem dados de usuários).
                              var pend = rq_pendingSet();
                              return db_filter('Produtos', function (p) { return p.status === 'active' || p.status === 'watching'; }).map(function (p) {
                                return { productId: p.id, priority: !!pend[p.id], name: p.name, brand: p.brand, model: p.model, category: p.category, store: p.store, url: p.url,
                                  currency: p.currency, lastPrice: p.price, lastPriceBRL: p.priceBRL, available: p.available, lastCheckedAt: p.lastCheckedAt };
                              }); } },

  'auth.me':              { level: 'user', allowMustChange: true, fn: function (c) { return { user: auth_publicUser(c.user), meta: cat_meta(), location: prefs_get(c.user.id).location }; } },
  'auth.logout':          { level: 'user', allowMustChange: true, fn: function (c) { return auth_logout(c); } },
  'auth.changePassword':  { level: 'user', allowMustChange: true, fn: function (c, d) { return auth_changePassword(c, d); } },
  'meta':                 { level: 'user', fn: function () { return cat_meta(); } },
  'dashboard':            { level: 'user', fn: function (c) { return cat_dashboard(c); } },
  'products.list':        { level: 'user', fn: function (c, d) { return cat_list(c, d); } },
  'products.detail':      { level: 'user', fn: function (c, d) { return cat_detail(c, d); } },
  'prefs.overview':       { level: 'user', fn: function (c) { return prefs_overview(c); } },
  'prefs.favorite':       { level: 'user', fn: function (c, d) { return prefs_setFavorite(c, d); } },
  'prefs.ignore':         { level: 'user', fn: function (c, d) { return prefs_setIgnored(c, d); } },
  'prefs.hide':           { level: 'user', fn: function (c, d) { return prefs_setHidden(c, d); } },
  'prefs.alertSettings':  { level: 'user', fn: function (c, d) { return prefs_setAlertSettings(c, d); } },
  'prefs.priceAlert':     { level: 'user', fn: function (c, d) { return prefs_setPriceAlert(c, d); } },
  'requests.create':      { level: 'user', fn: function (c, d) { return req_create(c, d); } },
  'requests.mine':        { level: 'user', fn: function (c) { return req_mine(c); } },
  'refresh.status':       { level: 'user', fn: function (c) { return rq_status(c); } },
  'refresh.request':      { level: 'user', fn: function (c) { return rq_request(c); } },
  'requests.quickAdd':    { level: 'user', fn: function (c, d) { return withLock(function () { db_reset(); return req_quickAdd(c, d); }); } },
  'products.setImage':    { level: 'user', fn: function (c, d) { return prod_setImage(c, d); } },
  'prefs.location':       { level: 'user', fn: function (c, d) { return prefs_setLocation(c, d); } },
  'stores.list':          { level: 'user', fn: function (c) { return st_list(c); } },
  'stores.suggest':       { level: 'user', fn: function (c, d) { return st_suggest(c, d); } },
  'report.latest':        { level: 'user', fn: function (c) { return rep_latestForUser(c); } },

  'requests.list':        { level: 'curator', fn: function (c, d) { return req_list(c, d); } },
  'requests.review':      { level: 'curator', fn: function (c, d) { return req_review(c, d); } },
  'admin.products':       { level: 'curator', fn: function (c, d) { return adm_products(c, d); } },
  'admin.productSave':    { level: 'curator', fn: function (c, d) { return adm_productSave(c, d); } },
  'admin.recordPrice':    { level: 'curator', fn: function (c, d) { return adm_recordPrice(c, d); } },
  'admin.entityList':     { level: 'curator', fn: function (c, d) { return adm_entityList(c, d); } },
  'admin.duplicates':     { level: 'curator', fn: function (c) { return adm_duplicates(c); } },
  'admin.merge':          { level: 'curator', fn: function (c, d) { return adm_merge(c, d); } },
  'admin.storeSuggestions': { level: 'curator', fn: function (c, d) { return st_suggestions(c, d); } },
  'admin.storeReview':    { level: 'curator', fn: function (c, d) { return st_review(c, d); } },
  'admin.runs':           { level: 'curator', fn: function (c) { return adm_runs(c); } },

  'admin.users':          { level: 'admin', fn: function (c) { return adm_users(c); } },
  'admin.userUpdate':     { level: 'admin', fn: function (c, d) { return adm_userUpdate(c, d); } },
  'admin.resetCode':      { level: 'admin', fn: function (c, d) { return adm_resetCode(c, d); } },
  'admin.entitySave':     { level: 'admin', fn: function (c, d) { return adm_entitySave(c, d); } },
  'admin.logs':           { level: 'admin', fn: function (c, d) { return adm_logs(c, d); } },
  'admin.config':         { level: 'admin', fn: function (c) { return adm_configGet(c); } },
  'admin.configSet':      { level: 'admin', fn: function (c, d) { return adm_configSet(c, d); } },
  'admin.export':         { level: 'admin', fn: function (c, d) { return adm_export(c, d); } },
  'admin.import':         { level: 'admin', fn: function (c, d) { return adm_import(c, d); } },
  'admin.runReport':      { level: 'admin', fn: function (c) { var r = rep_dailyJob(); return { recipients: r.recipients, text: rep_text(Object.assign({ priceAlerts: [] }, r.content)) }; } },
  'admin.ingestKey':      { level: 'admin', fn: function (c, d) { return adm_ingestKey(c, d); } },
  'admin.autoStatus':     { level: 'admin', fn: function () { return aq_status(); } },
  'admin.autoProcess':    { level: 'admin', fn: function (c) { var r = aq_process({ budgetMs: 60000, source: 'painel:' + c.user.username }); logAction(c.user, 'auto_queue_manual', r); return r; } },
  'admin.autoRetry':      { level: 'admin', fn: function (c, d) { var r = aq_retry(d.batchIds); logAction(c.user, 'auto_queue_retry', r); return r; } },
  'admin.migrate':        { level: 'admin', fn: function (c) { var r = setup_migrateLegacy(); logAction(c.user, 'migrate_run', r); return r; } }
};

function api_handle(body) {
  db_reset();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('SCHEMA_VERSION') !== APP.VERSION) setup_ensureSchema(true);
  var route = ROUTES[body && body.action];
  if (!route) throw new AppError('not_found', 'Ação desconhecida.', 404);
  var data = (body.data && typeof body.data === 'object') ? body.data : {};
  var ctx = null;
  if (route.level === 'key') ing_checkKey(body.key);
  else if (route.level !== 'public') {
    ctx = auth_requireSession(body.token);
    if (ctx.user.mustChangePassword && !route.allowMustChange) throw new AppError('must_change_password', 'Defina uma nova senha para continuar.', 403);
    if (route.level !== 'user') auth_requireRole(ctx, route.level);
  }
  return route.fn(ctx, data);
}

function api_respond(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents;
    if (!raw || raw.length > 2000000) throw new AppError('validation', 'Requisição inválida.');
    var body;
    try { body = JSON.parse(raw); } catch (x) { throw new AppError('validation', 'JSON inválido.'); }
    return api_respond({ ok: true, data: api_handle(body) });
  } catch (err) {
    var known = err instanceof AppError;
    if (!known) { try { console.error(err && err.stack || err); } catch (x) {} }
    return api_respond({ ok: false, error: { code: known ? err.code : 'internal', status: known ? err.status : 500,
      message: known ? err.message : 'Erro interno. Tente novamente.' } });
  }
}

function doGet() {
  return api_respond({ ok: true, data: { app: APP.NAME, version: APP.VERSION, hint: 'Use POST.' } });
}


/* ======================= Auth.gs ======================= */

/**
 * Autenticação, sessões e redefinição de senha.
 * Tokens de sessão são aleatórios (256 bits); apenas o SHA-256 do token é guardado na planilha.
 */

function auth_publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, email: u.email, role: u.role, status: u.status,
    mustChangePassword: !!u.mustChangePassword, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt };
}

function auth_userKey(username) { return String(username || '').trim().toLowerCase(); }

function auth_findUser(username) {
  var key = auth_userKey(username);
  return key ? db_find('Usuarios', function (u) { return u.usernameKey === key; }) : null;
}

function auth_validUsername(username) {
  var u = sec_str(username, 30, true, 'Usuário');
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(u)) throw new AppError('validation', 'Usuário deve ter 3–30 caracteres: letras, números, ponto, hífen ou sublinhado.');
  return u;
}

function auth_register(data) {
  sec_throttle('register', 30, 3600);
  var username = auth_validUsername(data.username);
  var name = sec_str(data.name, 80, true, 'Nome');
  var email = sec_str(data.email, 120, false, 'E-mail');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('validation', 'E-mail inválido.');
  var pw = sec_passwordPolicy(data.password);
  return withLock(function () {
    db_reset();
    if (auth_findUser(username)) throw new AppError('conflict', 'Este usuário já existe ou aguarda aprovação.');
    var u = db_insert('Usuarios', {
      id: db_newId('u'), username: username, usernameKey: auth_userKey(username), name: name, email: email,
      role: 'user', status: 'pending', passwordHash: sec_hashPassword(pw), mustChangePassword: false,
      failedCount: 0, createdAt: nowIso()
    });
    logAction(u, 'register_request', username);
    return { message: 'Solicitação enviada. Um administrador precisa aprovar seu acesso.' };
  });
}

function auth_login(data) {
  var username = sec_str(data.username, 60, true, 'Usuário');
  var password = sec_str(data.password, 128, true, 'Senha');
  var key = auth_userKey(username);
  sec_throttle('login:' + key, 20, 900);   // teto por usuário (mesmo inexistente)
  sec_throttle('login:all', 300, 600);     // teto global contra varredura

  var generic = new AppError('auth', 'Usuário ou senha inválidos.', 401);
  var u = auth_findUser(username);
  var now = new Date();
  if (u && u.lockedUntil && new Date(u.lockedUntil) > now) {
    throw new AppError('locked', 'Conta temporariamente bloqueada por tentativas excessivas. Tente mais tarde.', 429);
  }
  var ok = sec_verifyPassword(password, u ? u.passwordHash : '');
  if (!u) throw generic;
  if (!ok) {
    var fails = (u.failedCount || 0) + 1;
    var patch = { failedCount: fails };
    if (fails >= APP.MAX_LOGIN_FAILS) {
      patch.lockedUntil = new Date(now.getTime() + APP.LOCK_MINUTES * 60000).toISOString();
      patch.failedCount = 0;
      logAction(u, 'login_locked', 'Bloqueio temporário após ' + fails + ' falhas');
    }
    db_update('Usuarios', u, patch);
    throw generic;
  }
  if (u.status === 'pending') throw new AppError('pending', 'Seu cadastro ainda aguarda aprovação do administrador.', 403);
  if (u.status === 'blocked') throw new AppError('blocked', 'Seu acesso está bloqueado. Fale com o administrador.', 403);

  var token = sec_token();
  var hours = parseInt(cfg('sessionHours'), 10) || APP.SESSION_HOURS_DEFAULT;
  var sess = db_insert('Sessoes', {
    id: db_newId('s'), tokenHash: sec_sha256Hex(token), userId: u.id, createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + hours * 3600000).toISOString(), lastSeenAt: now.toISOString(),
    revoked: false, agent: sec_str(data.agent, 200).slice(0, 200)
  });
  db_update('Usuarios', u, { failedCount: 0, lockedUntil: '', lastLoginAt: now.toISOString() });
  logAction(u, 'login', '');
  return { token: token, expiresAt: sess.expiresAt, user: auth_publicUser(u) };
}

/** Retorna {user, session} ou lança erro 401. */
function auth_requireSession(token) {
  if (!token || typeof token !== 'string' || token.length < 20) throw new AppError('auth', 'Sessão inválida. Entre novamente.', 401);
  var th = sec_sha256Hex(token);
  var s = db_find('Sessoes', function (r) { return r.tokenHash === th; });
  var now = new Date();
  if (!s || s.revoked || new Date(s.expiresAt) <= now) throw new AppError('auth', 'Sessão expirada. Entre novamente.', 401);
  var u = db_byId('Usuarios', s.userId);
  if (!u || u.status !== 'active') throw new AppError('auth', 'Acesso não autorizado.', 401);
  if (!s.lastSeenAt || now - new Date(s.lastSeenAt) > 3600000) db_update('Sessoes', s, { lastSeenAt: now.toISOString() });
  return { user: u, session: s };
}

function auth_logout(ctx) {
  db_update('Sessoes', ctx.session, { revoked: true });
  logAction(ctx.user, 'logout', '');
  return { ok: true };
}

function auth_revokeUserSessions(userId, exceptId) {
  db_filter('Sessoes', function (s) { return s.userId === userId && !s.revoked && s.id !== exceptId; })
    .forEach(function (s) { db_update('Sessoes', s, { revoked: true }); });
}

function auth_changePassword(ctx, data) {
  if (!sec_verifyPassword(String(data.current || ''), ctx.user.passwordHash)) throw new AppError('auth', 'Senha atual incorreta.', 400);
  var pw = sec_passwordPolicy(data.newPassword);
  db_update('Usuarios', ctx.user, { passwordHash: sec_hashPassword(pw), mustChangePassword: false });
  auth_revokeUserSessions(ctx.user.id, ctx.session.id);
  logAction(ctx.user, 'password_change', '');
  return { ok: true };
}

/** Pedido de redefinição: resposta sempre genérica (não revela se o usuário existe). */
function auth_requestReset(data) {
  sec_throttle('reset:' + auth_userKey(data.username), 3, 3600);
  sec_throttle('reset:all', 60, 3600);
  var msg = { message: 'Se o usuário existir, o administrador foi notificado' +
    (cfg('allowSelfServiceReset') === 'true' ? ' e um código foi enviado ao e-mail cadastrado.' : '. Peça a ele seu código de redefinição.') };
  var u = auth_findUser(data.username);
  if (!u || u.status !== 'active') return msg;
  logAction(u, 'reset_request', 'Usuário pediu redefinição de senha');
  if (cfg('allowSelfServiceReset') === 'true' && u.email) {
    var code = auth_issueResetCode(u);
    try {
      MailApp.sendEmail(u.email, 'Gahlocha Radar — código de redefinição',
        'Seu código de redefinição é: ' + code + '\nEle expira em ' + APP.RESET_CODE_MINUTES + ' minutos.\n' +
        'Se não foi você, ignore esta mensagem.');
    } catch (e) { logAction(u, 'reset_mail_error', String(e)); }
  }
  return msg;
}

function auth_issueResetCode(u) {
  var code = sec_hex(sec_randomBytes(5)).toUpperCase(); // 10 caracteres hex
  db_update('Usuarios', u, {
    resetCodeHash: sec_sha256Hex(u.id + ':' + code),
    resetExpires: new Date(Date.now() + APP.RESET_CODE_MINUTES * 60000).toISOString()
  });
  return code;
}

function auth_resetWithCode(data) {
  sec_throttle('resetcode:' + auth_userKey(data.username), 8, 3600);
  var u = auth_findUser(data.username);
  var code = String(data.code || '').trim().toUpperCase();
  var bad = new AppError('auth', 'Código inválido ou expirado.', 400);
  if (!u || !u.resetCodeHash || !code) throw bad;
  if (!u.resetExpires || new Date(u.resetExpires) < new Date()) throw bad;
  if (!sec_safeEqual(sec_sha256Hex(u.id + ':' + code), u.resetCodeHash)) throw bad;
  var pw = sec_passwordPolicy(data.newPassword);
  db_update('Usuarios', u, { passwordHash: sec_hashPassword(pw), resetCodeHash: '', resetExpires: '',
    failedCount: 0, lockedUntil: '', mustChangePassword: false });
  auth_revokeUserSessions(u.id);
  logAction(u, 'password_reset', '');
  return { message: 'Senha redefinida. Entre com a nova senha.' };
}

function auth_requireRole(ctx, role) {
  var rank = { user: 1, curator: 2, admin: 3 };
  if ((rank[ctx.user.role] || 0) < rank[role]) throw new AppError('forbidden', 'Você não tem permissão para esta ação.', 403);
}


/* ======================= Catalog.gs ======================= */

/**
 * Catálogo, dashboard e histórico (leitura).
 */

function tz() { return Session.getScriptTimeZone() || 'America/Sao_Paulo'; }

function dayKey(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d)) return '';
  return Utilities.formatDate(d, tz(), 'yyyy-MM-dd');
}

function todayKey() { return dayKey(new Date().toISOString()); }

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function cat_visibleStatus(p) { return p.status === 'active' || p.status === 'watching'; }

function cat_publicProduct(p, prefs, favSet, alertMap, pendingSet) {
  var today = todayKey();
  return {
    id: p.id, name: p.name, brand: p.brand, model: p.model, category: p.category, store: p.store,
    url: p.url, image: p.image, currency: p.currency, price: p.price, priceBRL: p.priceBRL,
    fxRate: p.fxRate, fxDate: p.fxDate, fxSource: p.fxSource, shippingBRL: p.shippingBRL, taxesBRL: p.taxesBRL,
    available: p.available, announcedOldPrice: p.announcedOldPrice, announcedDiscountPct: p.announcedDiscountPct,
    prevPriceBRL: p.prevPriceBRL, dropPct: p.dropPct, minPriceBRL: p.minPriceBRL, minPriceAt: p.minPriceAt,
    maxPriceBRL: p.maxPriceBRL, lastCheckedAt: p.lastCheckedAt, lastChangeAt: p.lastChangeAt,
    firstSeenAt: p.firstSeenAt, backInStockAt: p.backInStockAt, isHistoricLow: p.isHistoricLow,
    groupKey: p.groupKey, status: p.status,
    isNew: dayKey(p.firstSeenAt) === today,
    droppedToday: dayKey(p.lastChangeAt) === today && (p.dropPct || 0) > 0,
    backInStockToday: dayKey(p.backInStockAt) === today,
    favorite: favSet ? !!favSet[p.id] : false,
    ignored: prefs ? (prefs.ignoredProducts || []).indexOf(p.id) >= 0 : false,
    alertPrice: alertMap && alertMap[p.id] ? alertMap[p.id].targetPrice : null,
    refreshPending: pendingSet ? !!pendingSet[p.id] : false,
    installments: p.installments, installmentValue: p.installmentValue, interestFree: p.interestFree,
    offers: 1, offersMinBRL: p.priceBRL, offersStores: []
  };
}

/** Pontuação de oportunidade: queda comprovada pesa mais que desconto anunciado. */
function cat_score(p) {
  if (p.priceBRL === null || p.priceBRL === undefined || !p.available) return -1;
  var prio = parseFloat(cfg('priorityDiscountPct')) || 20;
  var s = (p.dropPct || 0) * 2;
  if ((p.dropPct || 0) >= prio) s += 40;
  if (p.isHistoricLow) s += 25;
  if (p.backInStockToday) s += 10;
  s += Math.min(p.announcedDiscountPct || 0, 60) * 0.3;
  return s;
}

/** Função pura de filtro/ordenação — testada em tests/. */
function cat_query(products, prefs, f) {
  f = f || {};
  prefs = prefs || {};
  var hiddenCats = prefs.hiddenCategories || [], hiddenBrands = prefs.hiddenBrands || [];
  var q = norm(f.q);
  var minDisc = parseFloat(f.minDiscount) || 0;
  var list = products.filter(function (p) {
    if (f.ignoredOnly) return p.ignored;
    if (p.ignored) return false;
    if (!f.category && hiddenCats.indexOf(p.category) >= 0) return false;
    if (!f.brand && hiddenBrands.indexOf(p.brand) >= 0) return false;
    if (f.category && p.category !== f.category) return false;
    if (f.store && p.store !== f.store) return false;
    if (f.brand && p.brand !== f.brand) return false;
    if (f.availability === 'in' && !p.available) return false;
    if (f.availability === 'out' && p.available) return false;
    if (f.favoritesOnly && !p.favorite) return false;
    if (f.historicLow && !p.isHistoricLow) return false;
    if (f.newToday && !p.isNew) return false;
    if (f.droppedToday && !p.droppedToday) return false;
    if (f.backInStock && !p.backInStockToday) return false;
    if (f.interestFree && !p.interestFree) return false;
    if (f.city && norm(p.storeCity) !== norm(f.city)) return false;
    if (f.state && String(p.storeState || '').toUpperCase() !== String(f.state).toUpperCase()) return false;
    if (f.physical && !p.storePhysical) return false;
    if (f.noPhoto && p.image) return false;
    if (f.multiStore && !(p.offers > 1)) return false;
    var disc = f.verifiedOnly ? (p.dropPct || 0) : Math.max(p.dropPct || 0, p.announcedDiscountPct || 0);
    if (f.verifiedOnly && !(p.dropPct > 0)) return false;
    if (minDisc && disc < minDisc) return false;
    if (q && norm([p.name, p.brand, p.model, p.category, p.store, p.storeCity].join(' ')).indexOf(q) < 0) return false;
    return true;
  });
  var price = function (p) { return p.priceBRL === null || p.priceBRL === undefined ? Infinity : p.priceBRL; };
  var sorters = {
    best: function (a, b) { return cat_score(b) - cat_score(a); },
    discount: function (a, b) { return Math.max(b.dropPct || 0, b.announcedDiscountPct || 0) - Math.max(a.dropPct || 0, a.announcedDiscountPct || 0); },
    priceAsc: function (a, b) { return price(a) - price(b); },
    priceDesc: function (a, b) { return (b.priceBRL || 0) - (a.priceBRL || 0); },
    newest: function (a, b) { return String(b.firstSeenAt).localeCompare(String(a.firstSeenAt)); },
    name: function (a, b) { return String(a.name).localeCompare(String(b.name), 'pt'); }
  };
  list.sort(sorters[f.sort] || sorters.best);
  var size = Math.min(Math.max(parseInt(f.pageSize, 10) || 24, 1), 100);
  var page = Math.max(parseInt(f.page, 10) || 1, 1);
  return { total: list.length, page: page, pageSize: size, items: list.slice((page - 1) * size, page * size) };
}

function cat_userContext(user) {
  var prefs = prefs_get(user.id);
  var favSet = {};
  db_filter('Favoritos', function (f) { return f.userId === user.id; }).forEach(function (f) { favSet[f.productId] = true; });
  var alertMap = {};
  db_filter('Alertas', function (a) { return a.userId === user.id && a.active; }).forEach(function (a) { alertMap[a.productId] = a; });
  return { prefs: prefs, favSet: favSet, alertMap: alertMap, pending: rq_pendingSet() };
}

function cat_userProducts(user) {
  var c = cat_userContext(user);
  var list = db_filter('Produtos', cat_visibleStatus).map(function (p) { return cat_publicProduct(p, c.prefs, c.favSet, c.alertMap, c.pending); });
  cat_attachOffers(list);
  cat_attachStores(list);
  return list;
}

/** Marca, em cada produto, em quantas lojas ele existe e o menor preço entre elas (mesmo groupKey). */
function cat_attachStores(list) {
  var m = {};
  db_all('Lojas').forEach(function (l) { m[l.name] = l; });
  list.forEach(function (p) { var l = m[p.store]; p.storeCity = l ? l.city : ''; p.storeState = l ? l.state : ''; p.storePhysical = !!(l && l.physical); p.storeUrl = l ? l.url : ''; });
}

function cat_attachOffers(list) {
  var g = {};
  list.forEach(function (p) { if (p.groupKey) (g[p.groupKey] = g[p.groupKey] || []).push(p); });
  Object.keys(g).forEach(function (k) {
    var arr = g[k];
    if (arr.length < 2) return;
    var priced = arr.filter(function (x) { return x.priceBRL !== null && x.available; });
    var min = priced.length ? Math.min.apply(null, priced.map(function (x) { return x.priceBRL; })) : null;
    arr.forEach(function (p) {
      p.offers = arr.length; p.offersMinBRL = min;
      p.offersStores = arr.filter(function (x) { return x.id !== p.id; }).map(function (x) { return { store: x.store, priceBRL: x.priceBRL, available: x.available, interestFree: x.interestFree, installments: x.installments }; });
    });
  });
}

function cat_list(ctx, f) {
  return cat_query(cat_userProducts(ctx.user), prefs_get(ctx.user.id), f);
}

function cat_dashboard(ctx) {
  var all = cat_userProducts(ctx.user);
  var visible = cat_query(all, prefs_get(ctx.user.id), { pageSize: 100000 }).items;
  var lastRun = db_all('Pesquisas').filter(function (r) { return r.finishedAt; })
    .sort(function (a, b) { return String(b.finishedAt).localeCompare(String(a.finishedAt)); })[0];
  var lastChecked = all.reduce(function (m, p) { return p.lastCheckedAt > m ? p.lastCheckedAt : m; }, '');
  var stores = {};
  all.forEach(function (p) { if (p.store) stores[p.store] = 1; });
  db_filter('Lojas', function (l) { return l.active; }).forEach(function (l) { stores[l.name] = 1; });
  var best = visible.filter(function (p) { return cat_score(p) > 0; })
    .sort(function (a, b) { return cat_score(b) - cat_score(a); }).slice(0, 12);
  return {
    kpis: {
      total: all.length,
      newToday: all.filter(function (p) { return p.isNew; }).length,
      droppedToday: all.filter(function (p) { return p.droppedToday; }).length,
      backInStock: all.filter(function (p) { return p.backInStockToday; }).length,
      historicLows: all.filter(function (p) { return p.isHistoricLow && p.priceBRL !== null; }).length,
      stores: Object.keys(stores).length,
      lastUpdate: (lastRun && lastRun.finishedAt > lastChecked) ? lastRun.finishedAt : lastChecked
    },
    best: best,
    priorityDiscountPct: parseFloat(cfg('priorityDiscountPct')) || 20
  };
}

function cat_detail(ctx, data) {
  var p = db_byId('Produtos', data.id);
  if (!p || !cat_visibleStatus(p)) throw new AppError('not_found', 'Produto não encontrado.', 404);
  var c = cat_userContext(ctx.user);
  var since = new Date(Date.now() - 366 * 86400000).toISOString();
  var history = db_filter('Historico', function (h) { return h.productId === p.id && (h.lastSeenAt || h.checkedAt) >= since; })
    .sort(function (a, b) { return String(a.checkedAt).localeCompare(String(b.checkedAt)); })
    .map(function (h) {
      return { checkedAt: h.checkedAt, lastSeenAt: h.lastSeenAt || h.checkedAt, checks: h.checks || 1, currency: h.currency,
        price: h.price, priceBRL: h.priceBRL, fxRate: h.fxRate, shippingBRL: h.shippingBRL, taxesBRL: h.taxesBRL,
        installments: h.installments, installmentValue: h.installmentValue, interestFree: h.interestFree,
        available: h.available, announcedOldPrice: h.announcedOldPrice, source: h.source };
    });
  var compare = [];
  if (p.groupKey) {
    compare = db_filter('Produtos', function (o) { return o.groupKey === p.groupKey && cat_visibleStatus(o); })
      .map(function (o) { return cat_publicProduct(o, c.prefs, c.favSet, c.alertMap); })
      .sort(function (a, b) { return (a.priceBRL === null ? Infinity : a.priceBRL + (a.shippingBRL || 0)) - (b.priceBRL === null ? Infinity : b.priceBRL + (b.shippingBRL || 0)); });
  }
  var prod = cat_publicProduct(p, c.prefs, c.favSet, c.alertMap, c.pending);
  cat_attachStores([prod].concat(compare));
  return { product: prod, history: history, compare: compare };
}

function cat_meta() {
  return {
    categories: db_filter('Categorias', function (c) { return c.active; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); }).map(function (c) { return c.name; }),
    brands: db_filter('Marcas', function (b) { return b.active; }).map(function (b) { return b.name; })
      .sort(function (a, b) { return a.localeCompare(b, 'pt'); }),
    stores: db_filter('Lojas', function (l) { return l.active; }).map(function (l) { return l.name; }),
    siteUrl: cfg('siteUrl'),
    version: APP.VERSION,
    cities: (function () { var c = {}; db_filter('Lojas', function (l) { return l.active && l.city; }).forEach(function (l) { c[l.city + (l.state ? ' / ' + l.state : '')] = 1; }); return Object.keys(c).sort(); })(),
    productsNeedApproval: cfg('productsNeedApproval') === 'true',
    schedule: { searchHours: String(cfg('queueHours')).split(',').map(function (h) { return parseInt(h, 10); }).filter(function (h) { return h >= 0 && h < 24; }),
      reportHour: parseInt(cfg('reportHour'), 10), queueEveryMin: 5, lastQueueTick: PropertiesService.getScriptProperties().getProperty('AQ_LAST_TICK') || '', timeZone: tz() },
    storesNeedApproval: cfg('storesNeedApproval') === 'true'
  };
}


/* ======================= Config.gs ======================= */

/** @OnlyCurrentDoc */

/**
 * Gahlocha Radar — configuração e esquema de dados.
 *
 * Segredos (nunca no código): ficam em Propriedades do Script
 *   INGEST_KEY                chave da automação diária (POST action=ingest)
 *   BOOTSTRAP_ADMIN_USER      usuário do primeiro administrador (consumido no setup)
 *   BOOTSTRAP_ADMIN_PASSWORD  senha inicial do primeiro administrador (apagada após o setup)
 *   ML_ACCESS_TOKEN           (opcional) token oficial da API do Mercado Livre
 *
 * Configurações não secretas ficam na aba "Config" e são editáveis pelo painel admin.
 */

var APP = {
  NAME: 'Gahlocha Radar',
  VERSION: '1.4.1',
  PBKDF2_ITERATIONS: 10000,     // ajuste em Config (pbkdf2Iterations) se o login ficar lento
  SESSION_HOURS_DEFAULT: 168,   // 7 dias
  MAX_LOGIN_FAILS: 5,
  LOCK_MINUTES: 15,
  RESET_CODE_MINUTES: 60,
  ROLES: ['user', 'curator', 'admin'],
  USER_STATUS: ['pending', 'active', 'blocked']
};

/** Tipos: s=texto, n=número, b=booleano, j=JSON, d=data ISO */
var SCHEMA = {
  Produtos: {
    id: 's', name: 's', brand: 's', model: 's', category: 's', store: 's', url: 's', urlKey: 's',
    image: 's', currency: 's', price: 'n', priceBRL: 'n', fxRate: 'n', fxDate: 'd', fxSource: 's',
    shippingBRL: 'n', taxesBRL: 'n', available: 'b', announcedOldPrice: 'n', announcedDiscountPct: 'n',
    prevPriceBRL: 'n', dropPct: 'n', minPriceBRL: 'n', minPriceAt: 'd', maxPriceBRL: 'n',
    firstSeenAt: 'd', lastCheckedAt: 'd', lastChangeAt: 'd', backInStockAt: 'd', isHistoricLow: 'b',
    installments: 'n', installmentValue: 'n', interestFree: 'b',
    groupKey: 's', status: 's', mergedInto: 's', source: 's', notes: 's', targetPrice: 'n',
    legacyKey: 's', createdAt: 'd', updatedAt: 'd', autoName: 'b', addedBy: 's'
  },
  Historico: {
    id: 's', productId: 's', checkedAt: 'd', lastSeenAt: 'd', checks: 'n', currency: 's', price: 'n',
    priceBRL: 'n', fxRate: 'n', fxDate: 'd', shippingBRL: 'n', taxesBRL: 'n', available: 'b',
    announcedOldPrice: 'n', installments: 'n', installmentValue: 'n', interestFree: 'b', source: 's'
  },
  Lojas: { id: 's', name: 's', country: 's', currency: 's', url: 's', adapter: 's', active: 'b', notes: 's', city: 's', state: 's', physical: 'b', addedBy: 's' },
  Categorias: { id: 's', name: 's', slug: 's', active: 'b', order: 'n' },
  Marcas: { id: 's', name: 's', active: 'b' },
  Usuarios: {
    id: 's', username: 's', usernameKey: 's', name: 's', email: 's', role: 's', status: 's',
    passwordHash: 's', mustChangePassword: 'b', failedCount: 'n', lockedUntil: 'd',
    resetCodeHash: 's', resetExpires: 'd', createdAt: 'd', approvedBy: 's', approvedAt: 'd', lastLoginAt: 'd'
  },
  Sessoes: { id: 's', tokenHash: 's', userId: 's', createdAt: 'd', expiresAt: 'd', lastSeenAt: 'd', revoked: 'b', agent: 's' },
  Favoritos: { userId: 's', productId: 's', createdAt: 'd' },
  Preferencias: {
    userId: 's', hiddenCategories: 'j', hiddenBrands: 'j', ignoredProducts: 'j', alertSettings: 'j', location: 'j', updatedAt: 'd'
  },
  Solicitacoes: {
    id: 's', userId: 's', username: 's', name: 's', brand: 's', model: 's', category: 's', url: 's',
    image: 's', targetPrice: 'n', notes: 's', status: 's', createdAt: 'd', reviewedBy: 's',
    reviewedAt: 'd', reviewNote: 's', productId: 's'
  },
  Alertas: {
    id: 's', userId: 's', productId: 's', targetPrice: 'n', active: 'b', createdAt: 'd',
    lastTriggeredAt: 'd', lastTriggeredPrice: 'n'
  },
  Logs: { at: 'd', userId: 's', username: 's', action: 's', detail: 's' },
  Pesquisas: {
    id: 's', startedAt: 'd', finishedAt: 'd', source: 's', received: 'n', created: 'n', updated: 'n',
    unchanged: 'n', rejected: 'n', status: 's', message: 's'
  },
  PedidosAtualizacao: { id: 's', productId: 's', userId: 's', username: 's', requestedAt: 'd', status: 's', doneAt: 'd' },
  // Fila escrita pelo ChatGPT (conector do Google Drive). Cabeçalhos definidos em automation/queue-schema.json.
  Fila_Automacao: { batchId: 's', createdAt: 'd', payload: 's', status: 's', processedAt: 'd', result: 's', finalize: 'b', notes: 's' },
  SugestoesLojas: {
    id: 's', userId: 's', username: 's', name: 's', url: 's', country: 's', currency: 's', notes: 's', status: 's',
    createdAt: 'd', reviewedBy: 's', reviewedAt: 'd', reviewNote: 's', storeId: 's', city: 's', state: 's', physical: 'b'
  },
  Relatorios: { id: 's', date: 's', createdAt: 'd', content: 'j', recipients: 'n' },
  Config: { key: 's', value: 's' }
};

var DEFAULT_CATEGORIES = [
  'Proteção facial', 'Máscaras e lentes Dye', 'Bolsas e suportes de transporte HPA', 'Cintos e vestuário',
  'Luvas', 'Mochilas', 'Personalizações decorativas (não funcionais)', 'Filmagem GoPro', 'Filmagem RunCam',
  'Suportes para câmeras', 'Equipamentos de proteção', 'Organização e transporte'
];

var DEFAULT_STORES = [
  ['Mercado Livre', 'BR', 'BRL', 'https://www.mercadolivre.com.br', 'mercadolivre'],
  ['Amazon Brasil', 'BR', 'BRL', 'https://www.amazon.com.br', 'manual'],
  ['Amazon internacional', 'US', 'USD', 'https://www.amazon.com', 'manual'],
  ['AliExpress', 'CN', 'USD', 'https://www.aliexpress.com', 'manual'],
  ['Shopee', 'BR', 'BRL', 'https://shopee.com.br', 'manual'],
  ['Temu', 'CN', 'BRL', 'https://www.temu.com', 'manual'],
  ['Arsenal Sports Paraguai', 'PY', 'USD', 'https://www.arsenalsports.com.py', 'manual'],
  ['Bravo Paintball', 'BR', 'BRL', 'https://www.bravopaintball.com.br', 'manual']
];

/** Configurações editáveis no painel (aba Config). */
var DEFAULT_CONFIG = {
  siteUrl: 'https://SEU-USUARIO.github.io/gahlocha-radar/',
  sessionHours: String(APP.SESSION_HOURS_DEFAULT),
  pbkdf2Iterations: String(APP.PBKDF2_ITERATIONS),
  priorityDiscountPct: '20',
  reportHour: '10',          // relatório consolidado após a pesquisa das 9h
  reportEmailEnabled: 'false',
  allowSelfServiceReset: 'false',
  dailyDiscoveryTarget: '50',
  queueHours: '9,12,15,18,21',   // horários das rodadas do GPT que atendem os pedidos de atualização
  autoQueueEnabled: 'true',
  storesNeedApproval: 'false',   // false: qualquer usuário ativo cadastra loja na hora
  productsNeedApproval: 'false', // false: produto adicionado entra direto no monitoramento (o ChatGPT confere)
  suspiciousDropPct: '60',       // queda maior que isso exige confirmação (evita gravar valor de parcela como preço)      // processamento automático da aba Fila_Automacao (a cada 5 min)
  // Termos que bloqueiam itens fora do escopo (armas, réplicas e componentes funcionais).
  blockedTerms: 'arma,armas,rifle,fuzil,pistola,revólver,revolver,réplica,replica,marcador,airsoft gun,' +
    'gearbox,hop-up,hop up,bucking,cano de precisão,inner barrel,pistão,piston,engrenagem,gatilho,mosfet,' +
    'magazine,magazines,regulador,cilindro hpa,tanque hpa,loader,carregador de bbs,bbs,bolinhas de paintball,munição,municao,silenciador,supressor,mira,red dot,luneta',
  fxFallbackApi: 'https://open.er-api.com/v6/latest/'
};


/* ======================= Db.gs ======================= */

/**
 * Camada de acesso ao Google Sheets.
 * - Cada aba é uma tabela; linha 1 = cabeçalhos.
 * - Colunas desconhecidas (dados antigos) são preservadas: nunca sobrescrevemos o que não conhecemos.
 * - Nenhuma função aqui exclui linhas. Registros são arquivados por status.
 */

var _DB_CACHE = {};
var _SS = null;

function db_ss() {
  if (_SS) return _SS;
  // Script vinculado à planilha: acesso SOMENTE a este arquivo (escopo spreadsheets.currentonly).
  _SS = SpreadsheetApp.getActiveSpreadsheet();
  if (!_SS) throw new AppError('config', 'Abra o Apps Script pela planilha (Extensões → Apps Script).');
  return _SS;
}

function db_reset() { _DB_CACHE = {}; _SS = null; }

/** Garante que a aba existe e possui todos os cabeçalhos do esquema (acrescenta à direita). */
function db_ensureSheet(name) {
  var schema = SCHEMA[name];
  var ss = db_ss();
  var sh = ss.getSheetByName(name);
  var wanted = Object.keys(schema);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, wanted.length).setValues([wanted]);
    sh.setFrozenRows(1);
    return sh;
  }
  var lastCol = sh.getLastColumn();
  var headers = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  var missing = wanted.filter(function (h) { return headers.indexOf(h) < 0; });
  if (missing.length) {
    sh.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
  }
  delete _DB_CACHE[name];
  return sh;
}

function db_table(name) {
  if (_DB_CACHE[name]) return _DB_CACHE[name];
  var sh = db_ss().getSheetByName(name) || db_ensureSheet(name);
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  var values = lastRow && lastCol ? sh.getRange(1, 1, lastRow, lastCol).getValues() : [[]];
  var headers = (values[0] || []).map(String);
  var types = SCHEMA[name] || {};
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var raw = values[i], o = { _r: i + 1, _raw: raw };
    var empty = true;
    for (var c = 0; c < headers.length; c++) {
      var h = headers[c];
      if (!h) continue;
      if (raw[c] !== '' && raw[c] !== null) empty = false;
      if (types[h]) o[h] = db_decode(raw[c], types[h]);
    }
    if (!empty) rows.push(o);
  }
  var t = { name: name, sheet: sh, headers: headers, rows: rows };
  _DB_CACHE[name] = t;
  return t;
}

function db_all(name) { return db_table(name).rows; }

function db_find(name, pred) {
  var rows = db_table(name).rows;
  for (var i = 0; i < rows.length; i++) if (pred(rows[i])) return rows[i];
  return null;
}

function db_filter(name, pred) { return db_table(name).rows.filter(pred); }

function db_byId(name, id) { return id ? db_find(name, function (r) { return r.id === id; }) : null; }

function db_rowArray(t, obj, base) {
  var types = SCHEMA[t.name] || {};
  var arr = base ? base.slice() : t.headers.map(function () { return ''; });
  while (arr.length < t.headers.length) arr.push('');
  // Valores lidos voltam sem o apóstrofo de escape: reaplica antes de regravar a linha.
  for (var i = 0; i < arr.length; i++) if (typeof arr[i] === 'string') arr[i] = sec_cellSafe(arr[i]);
  for (var c = 0; c < t.headers.length; c++) {
    var h = t.headers[c];
    if (types[h] && Object.prototype.hasOwnProperty.call(obj, h)) arr[c] = db_encode(obj[h], types[h]);
  }
  return arr;
}

function db_insert(name, obj) { return db_insertMany(name, [obj])[0]; }

function db_insertMany(name, objs) {
  if (!objs.length) return [];
  var t = db_table(name);
  var start = t.sheet.getLastRow() + 1;
  var arrs = objs.map(function (o) { return db_rowArray(t, o); });
  t.sheet.getRange(start, 1, arrs.length, t.headers.length).setValues(arrs);
  var types = SCHEMA[name];
  return objs.map(function (o, i) {
    var row = { _r: start + i, _raw: arrs[i] };
    Object.keys(types).forEach(function (k) { row[k] = db_decode(arrs[i][t.headers.indexOf(k)], types[k]); });
    t.rows.push(row);
    return row;
  });
}

function db_update(name, row, patch) {
  var t = db_table(name);
  var arr = db_rowArray(t, patch, row._raw);
  t.sheet.getRange(row._r, 1, 1, t.headers.length).setValues([arr]);
  row._raw = arr;
  var types = SCHEMA[name];
  Object.keys(patch).forEach(function (k) { if (types[k]) row[k] = db_decode(db_encode(patch[k], types[k]), types[k]); });
  return row;
}

function db_encode(v, type) {
  if (v === undefined || v === null) return '';
  switch (type) {
    case 'n': return v === '' || isNaN(Number(v)) ? '' : Number(v);
    case 'b': return v === true || v === 'true' || v === 'TRUE' || v === 1;
    case 'j': return JSON.stringify(v);
    case 'd': return v instanceof Date ? v.toISOString() : String(v);
    default: return sec_cellSafe(String(v));
  }
}

function db_decode(v, type) {
  switch (type) {
    case 'n': return v === '' || v === null || isNaN(Number(v)) ? null : Number(v);
    case 'b': return v === true || v === 'TRUE' || v === 'true' || v === 1;
    case 'j':
      if (v === '' || v === null) return null;
      try { return JSON.parse(v); } catch (e) { return null; }
    case 'd': return v instanceof Date ? v.toISOString() : (v === null ? '' : String(v));
    default: return v === null || v === undefined ? '' : String(v);
  }
}

function db_newId(prefix) {
  return prefix + '_' + Date.now().toString(36) + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

function nowIso() { return new Date().toISOString(); }

function cfg(key) {
  var row = db_find('Config', function (r) { return r.key === key; });
  if (row && row.value !== '') return row.value;
  return DEFAULT_CONFIG[key] !== undefined ? DEFAULT_CONFIG[key] : '';
}

function cfgSet(key, value) {
  var row = db_find('Config', function (r) { return r.key === key; });
  if (row) db_update('Config', row, { value: String(value) });
  else db_insert('Config', { key: key, value: String(value) });
}

function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function logAction(user, action, detail) {
  try {
    db_insert('Logs', {
      at: nowIso(), userId: user ? user.id : '', username: user ? user.username : 'sistema',
      action: action, detail: typeof detail === 'string' ? detail : JSON.stringify(detail || '')
    });
  } catch (e) { /* log nunca derruba a operação */ }
}


/* ======================= Ingest.gs ======================= */

/**
 * Ingestão de observações de preço (automação diária, importação em lote e lançamento manual).
 *
 * Regras:
 * - Nunca inventa preço: sem preço informado, registra apenas disponibilidade.
 * - Cada linha do Histórico é um intervalo com preço/disponibilidade constantes
 *   (checkedAt = primeira consulta, lastSeenAt = última, checks = nº de consultas).
 * - "Queda comprovada" (dropPct) só existe quando o preço anterior foi registrado pelo próprio Radar.
 * - "Desconto anunciado" (announcedDiscountPct) vem do preço "de" divulgado pela loja.
 */

function ing_urlKey(url) {
  if (!url) return '';
  var u = String(url).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/#.*$/, '');
  // Remove parâmetros de rastreamento comuns, mantém identificadores de produto.
  u = u.replace(/[?&](utm_[^=&]+|ref|tag|spm|gclid|fbclid|aff[^=&]*|tracking_id|source)=[^&]*/g, '').replace(/[?&]+$/, '');
  return u.replace(/\/+$/, '');
}

function ing_groupKey(brand, model) {
  var b = norm(brand), m = norm(model);
  return b && m ? b + '|' + m : '';
}

function ing_blockedTerm(text) {
  var t = ' ' + norm(text) + ' ';
  var terms = String(cfg('blockedTerms')).split(',').map(function (s) { return norm(s); }).filter(Boolean);
  for (var i = 0; i < terms.length; i++) if (t.indexOf(' ' + terms[i] + ' ') >= 0) return terms[i];
  return '';
}

function ing_matchCategory(name) {
  var n = norm(name);
  if (!n) return null;
  var cats = db_filter('Categorias', function (c) { return c.active; });
  for (var i = 0; i < cats.length; i++) if (norm(cats[i].name) === n || norm(cats[i].slug) === n) return cats[i].name;
  return null;
}

function ing_fxRate(currency, cache) {
  currency = String(currency || 'BRL').toUpperCase();
  if (currency === 'BRL') return { rate: 1, date: nowIso(), source: 'BRL' };
  if (cache[currency]) return cache[currency];
  var sc = CacheService.getScriptCache();
  var hit = sc.get('fx:' + currency);
  if (hit) return (cache[currency] = JSON.parse(hit));
  var res = UrlFetchApp.fetch(cfg('fxFallbackApi') + encodeURIComponent(currency), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new AppError('fx', 'Cotação indisponível para ' + currency);
  var j = JSON.parse(res.getContentText());
  var rate = j && j.rates && j.rates.BRL;
  if (!rate) throw new AppError('fx', 'Cotação indisponível para ' + currency);
  var out = { rate: Number(rate), date: j.time_last_update_utc ? new Date(j.time_last_update_utc).toISOString() : nowIso(), source: 'api:' + cfg('fxFallbackApi') };
  sc.put('fx:' + currency, JSON.stringify(out), 21600);
  return (cache[currency] = out);
}

function ing_round(n) { return n === null || n === undefined || isNaN(n) ? null : Math.round(Number(n) * 100) / 100; }

function ing_lastHistoryIndex() {
  var idx = {};
  db_all('Historico').forEach(function (h) {
    var cur = idx[h.productId];
    if (!cur || String(h.checkedAt) >= String(cur.checkedAt)) idx[h.productId] = h;
  });
  return idx;
}

/** Normaliza e valida um item recebido. Retorna {ok, item} ou {ok:false, reason}. */
function ing_normalize(raw, fxCache, opts) {
  opts = opts || {};
  try {
    var name = sec_str(raw.name, 200, true, 'Nome');
    var existing = raw.productId ? db_byId('Produtos', raw.productId) : null;
    var url = sec_url(raw.url, !existing, 'Link'); // produto já cadastrado pode não ter link (lançamento manual)
    var blocked = ing_blockedTerm([name, raw.model, raw.category, raw.notes].join(' '));
    if (blocked && !opts.skipScope) return { ok: false, reason: 'Fora do escopo (termo bloqueado: "' + blocked + '")', name: name };
    var category = ing_matchCategory(raw.category) || (existing ? existing.category : null) || (opts.skipScope ? String(raw.category || '') : null);
    if (!category) return { ok: false, reason: 'Categoria não elegível: ' + (raw.category || '(vazia)'), name: name };
    var currency = String(raw.currency || 'BRL').toUpperCase().slice(0, 3);
    var price = sec_num(raw.price, 'Preço');
    var available = raw.available === undefined || raw.available === null || raw.available === '' ? price !== null :
      (raw.available === true || raw.available === 'true' || raw.available === 1 || raw.available === 'sim');
    var priceBRL = sec_num(raw.priceBRL, 'Preço em reais'), fxRate = sec_num(raw.fxRate, 'Cotação'), fxDate = raw.fxDate || '', fxSource = raw.fxSource || '';
    if (price !== null) {
      if (currency === 'BRL') { priceBRL = price; fxRate = 1; fxSource = 'BRL'; fxDate = ''; }
      else if (priceBRL === null) {
        if (fxRate === null) { var fx = ing_fxRate(currency, fxCache); fxRate = fx.rate; fxDate = fx.date; fxSource = fx.source; }
        else fxSource = fxSource || 'informada';
        priceBRL = ing_round(price * fxRate);
      } else if (fxRate === null) { fxRate = ing_round(priceBRL / price * 10000) / 10000; fxSource = fxSource || 'informada'; }
      fxDate = fxDate || (currency === 'BRL' ? '' : nowIso());
    }
    var old = sec_num(raw.announcedOldPrice, 'Preço anunciado');
    // Parcelamento: {count, value, interestFree} ou campos soltos installments/installmentValue/interestFree.
    var inst = raw.installments && typeof raw.installments === 'object' ? raw.installments : null;
    var instCount = inst ? sec_num(inst.count, 'Parcelas') : sec_num(raw.installments, 'Parcelas');
    var instValue = inst ? sec_num(inst.value, 'Valor da parcela') : sec_num(raw.installmentValue, 'Valor da parcela');
    var interestFree = inst ? !!inst.interestFree : (raw.interestFree === true || raw.interestFree === 'true' || raw.interestFree === 'sim');
    if (instCount !== null && (instCount < 1 || instCount > 48 || Math.round(instCount) !== instCount)) return { ok: false, reason: 'Número de parcelas inválido', name: name };
    if (price !== null && instCount > 1 && instValue !== null) {
      // Proteção principal: "4x de 250" não pode virar preço de 250.
      if (Math.abs(price - instValue) <= Math.max(0.01, price * 0.02)) return { ok: false, reason: 'Preço igual ao valor da parcela (' + instCount + 'x). Envie o preço total à vista/no cartão em "price".', name: name };
      var total = instCount * instValue;
      if (total < price * 0.97) return { ok: false, reason: 'Parcelas (' + instCount + 'x ' + instValue + ') somam menos que o preço: dados incoerentes', name: name };
      if (interestFree && total > price * 1.03) interestFree = false; // com juros, na prática
    }
    if (instCount === null || instCount <= 1) { instCount = null; instValue = null; interestFree = false; }
    var sameAs = sec_str(raw.sameAs, 60);
    return { ok: true, item: {
      productId: raw.productId || '', name: name, brand: sec_str(raw.brand, 80), model: sec_str(raw.model, 120), category: category,
      store: sec_str(raw.store, 80, true, 'Loja'), url: url, image: sec_url(raw.image, false, 'Foto'),
      currency: currency, price: price, priceBRL: priceBRL, fxRate: fxRate, fxDate: fxDate, fxSource: fxSource,
      shippingBRL: sec_num(raw.shippingBRL, 'Frete'), taxesBRL: sec_num(raw.taxesBRL, 'Impostos'), available: available,
      announcedOldPrice: old, announcedDiscountPct: old && price && old > price ? ing_round((old - price) / old * 100) : null,
      checkedAt: raw.checkedAt && !isNaN(new Date(raw.checkedAt)) ? new Date(raw.checkedAt).toISOString() : nowIso(),
      groupKey: sec_str(raw.groupKey, 200) || ing_groupKey(raw.brand, raw.model), notes: sec_str(raw.notes, 500), source: sec_str(raw.source, 60) || 'automacao',
      installments: instCount, installmentValue: instValue, interestFree: interestFree, sameAs: sameAs,
      confirmedLowPrice: raw.confirmedLowPrice === true
    } };
  } catch (e) {
    return { ok: false, reason: e.message || String(e), name: raw && raw.name };
  }
}

/** Nomes compatíveis: iguais, um contido no outro (todas as palavras), ou Jaccard ≥ 0,85. */
function ing_sameName(a, b) {
  var na = norm(a), nb = norm(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  var A = {}, B = {};
  na.split(' ').forEach(function (w) { A[w] = 1; });
  nb.split(' ').forEach(function (w) { B[w] = 1; });
  var ka = Object.keys(A), kb = Object.keys(B);
  var common = ka.filter(function (w) { return B[w]; }).length;
  if (common === Math.min(ka.length, kb.length) && common >= 2) return true;
  return common / (ka.length + kb.length - common) >= 0.85;
}

/** Produtos substituídos (mesclados ou arquivados ao refazer migração) não recebem novas observações. */
function ing_matchable(x) { return x.status !== 'merged' && String(x.legacyKey || '').indexOf('redo:') !== 0; }

function ing_findProduct(it) {
  var p = null;
  if (it.productId) p = db_byId('Produtos', it.productId);
  var key = ing_urlKey(it.url);
  // Mesmo link só identifica o mesmo produto se o nome também for compatível:
  // há lojas/planilhas com links genéricos de categoria (ex.: /produtos/lentes) para vários itens.
  if (!p && key) p = db_find('Produtos', function (x) { return x.urlKey === key && ing_matchable(x) && ing_sameName(x.name, it.name); });
  if (!p) {
    var n = norm(it.name), s = norm(it.store);
    p = db_find('Produtos', function (x) { return norm(x.name) === n && norm(x.store) === s && ing_matchable(x); });
  }
  var guard = 0;
  while (p && p.status === 'merged' && p.mergedInto && guard++ < 5) p = db_byId('Produtos', p.mergedInto);
  return p;
}

/**
 * Registra uma observação. Retorna 'created' | 'updated' | 'unchanged'.
 * histIdx: índice do último registro de histórico por produto (atualizado aqui).
 */
/** Liga a oferta a um produto de outra loja (mesmo item): compartilham o groupKey. */
function ing_linkSameAs(it) {
  if (!it.sameAs) return;
  var ref = db_byId('Produtos', it.sameAs);
  if (!ref) return;
  if (!ref.groupKey) db_update('Produtos', ref, { groupKey: 'g:' + ref.id });
  it.groupKey = ref.groupKey;
}

/** Menor preço atual entre as outras lojas do mesmo produto (referência para detectar valor de parcela). */
function ing_groupMin(groupKey, exceptId) {
  if (!groupKey) return null;
  var m = null;
  db_filter('Produtos', function (x) { return x.groupKey === groupKey && x.id !== exceptId && cat_visibleStatus(x) && x.priceBRL !== null; })
    .forEach(function (x) { if (m === null || x.priceBRL < m) m = x.priceBRL; });
  return m;
}

function ing_record(it, histIdx) {
  var now = it.checkedAt;
  ing_linkSameAs(it);
  var p = ing_findProduct(it);
  var lim = (parseFloat(cfg('suspiciousDropPct')) || 60) / 100;
  if (it.priceBRL !== null && !it.confirmedLowPrice) {
    var ref = p && p.priceBRL !== null ? p.priceBRL : ing_groupMin(it.groupKey || (p && p.groupKey), p && p.id);
    if (ref && it.priceBRL < ref * (1 - lim)) {
      return { result: 'rejected', product: p, reason: 'Queda suspeita de ' + Math.round((1 - it.priceBRL / ref) * 100) + '% (R$ ' + ref.toFixed(2) + ' → R$ ' + it.priceBRL.toFixed(2) + '). Pode ser valor de parcela. Se o preço total for esse mesmo, reenvie com confirmedLowPrice: true.' };
    }
  }
  var histRow = {
    id: db_newId('h'), checkedAt: now, lastSeenAt: now, checks: 1, currency: it.currency, price: it.price, priceBRL: it.priceBRL,
    fxRate: it.fxRate, fxDate: it.fxDate, shippingBRL: it.shippingBRL, taxesBRL: it.taxesBRL, available: it.available,
    announcedOldPrice: it.announcedOldPrice, installments: it.installments, installmentValue: it.installmentValue, interestFree: it.interestFree, source: it.source
  };
  if (!p) {
    p = db_insert('Produtos', {
      id: db_newId('p'), name: it.name, brand: it.brand, model: it.model, category: it.category, store: it.store, url: it.url,
      urlKey: ing_urlKey(it.url), image: it.image, currency: it.currency, price: it.price, priceBRL: it.priceBRL, fxRate: it.fxRate,
      fxDate: it.fxDate, fxSource: it.fxSource, shippingBRL: it.shippingBRL, taxesBRL: it.taxesBRL, available: it.available,
      announcedOldPrice: it.announcedOldPrice, announcedDiscountPct: it.announcedDiscountPct, prevPriceBRL: null, dropPct: null,
      installments: it.installments, installmentValue: it.installmentValue, interestFree: it.interestFree,
      minPriceBRL: it.priceBRL, minPriceAt: it.priceBRL !== null ? now : '', maxPriceBRL: it.priceBRL, firstSeenAt: now,
      lastCheckedAt: now, lastChangeAt: now, isHistoricLow: false, groupKey: it.groupKey, status: 'active', source: it.source,
      notes: it.notes, createdAt: nowIso(), updatedAt: nowIso()
    });
    histRow.productId = p.id;
    histIdx[p.id] = db_insert('Historico', histRow);
    ing_brandEnsure(it.brand);
    ing_storeEnsure(it.store);
    return { result: 'created', product: p };
  }

  var last = histIdx[p.id];
  // Idempotência: observação igual ou mais antiga do que o já registrado não gera nada novo
  // (reprocessar um lote interrompido não duplica histórico nem consultas).
  var samePrice = last && ((last.priceBRL === null && it.priceBRL === null) || (last.priceBRL !== null && it.priceBRL !== null && Math.abs(last.priceBRL - it.priceBRL) < 0.01));
  var sameAvail = last && !!last.available === !!it.available;
  if (last && String(it.checkedAt) < String(last.checkedAt)) return { result: 'duplicate', product: p }; // observação antiga
  if (last && samePrice && sameAvail && String(it.checkedAt) <= String(last.lastSeenAt || last.checkedAt)) return { result: 'duplicate', product: p };
  var patch = { lastCheckedAt: now, updatedAt: nowIso(), status: p.status === 'watching' ? 'active' : p.status };
  if (it.image && !p.image) patch.image = it.image;
  if (p.autoName && it.name && it.source !== 'manual') { patch.name = it.name; patch.autoName = false; }
  if ((p.store === 'A definir' || !p.store) && it.store) patch.store = it.store;
  if (it.brand && !p.brand) patch.brand = it.brand;
  if (it.model && !p.model) patch.model = it.model;
  if (it.groupKey && !p.groupKey) patch.groupKey = it.groupKey;
  patch.shippingBRL = it.shippingBRL; patch.taxesBRL = it.taxesBRL;
  patch.announcedOldPrice = it.announcedOldPrice; patch.announcedDiscountPct = it.announcedDiscountPct;
  if (it.groupKey && it.sameAs) patch.groupKey = it.groupKey;
  if (it.priceBRL !== null) { patch.installments = it.installments; patch.installmentValue = it.installmentValue; patch.interestFree = it.interestFree; }

  if (last && samePrice && sameAvail) {
    db_update('Historico', last, { lastSeenAt: now, checks: (last.checks || 1) + 1 });
    db_update('Produtos', p, patch);
    return { result: 'unchanged', product: p };
  }

  histRow.productId = p.id;
  var prevPrice = p.priceBRL;
  // Se o item está sem preço agora, mantém o último preço conhecido no card, mas registra indisponibilidade.
  if (it.priceBRL !== null) {
    Object.assign(patch, { currency: it.currency, price: it.price, priceBRL: it.priceBRL, fxRate: it.fxRate, fxDate: it.fxDate, fxSource: it.fxSource });
    if (prevPrice !== null && Math.abs(prevPrice - it.priceBRL) >= 0.01) {
      patch.prevPriceBRL = prevPrice;
      patch.dropPct = it.priceBRL < prevPrice ? ing_round((prevPrice - it.priceBRL) / prevPrice * 100) : 0;
    }
    var priced = db_filter('Historico', function (h) { return h.productId === p.id && h.priceBRL !== null; });
    var prevMin = priced.reduce(function (m, h) { return Math.min(m, h.priceBRL); }, Infinity);
    var prevMax = priced.reduce(function (m, h) { return Math.max(m, h.priceBRL); }, -Infinity);
    patch.isHistoricLow = priced.length > 0 && it.priceBRL <= prevMin;
    if (it.priceBRL < prevMin || prevMin === Infinity) { patch.minPriceBRL = it.priceBRL; patch.minPriceAt = now; }
    if (it.priceBRL > prevMax) patch.maxPriceBRL = it.priceBRL;
  }
  patch.available = it.available;
  if (it.available && last && !last.available) patch.backInStockAt = now;
  patch.lastChangeAt = now;
  histIdx[p.id] = db_insert('Historico', histRow);
  db_update('Produtos', p, patch);
  return { result: 'updated', product: p };
}

function ing_storeEnsure(store) {
  if (!store || store === 'Não informada' || store === 'A definir') return;
  var n = norm(store);
  if (!db_find('Lojas', function (l) { return norm(l.name) === n; })) db_insert('Lojas', { id: db_newId('l'), name: store, country: '', currency: 'BRL', url: '', adapter: 'manual', active: true, notes: 'Criada automaticamente' });
}

function ing_brandEnsure(brand) {
  if (!brand) return;
  var n = norm(brand);
  if (!db_find('Marcas', function (b) { return norm(b.name) === n; })) db_insert('Marcas', { id: db_newId('b'), name: brand, active: true });
}

/** Processa um lote. source: 'automacao' | 'importacao' | 'manual'. */
function ing_batch(items, source, user) {
  return withLock(function () { db_reset(); return ing_batchCore(items, source, user, {}); });
}

/** Processa um lote sem adquirir bloqueio (o chamador deve segurar o LockService). */
function ing_batchCore(items, source, user, opts) {
  opts = opts || {};
  if (!Array.isArray(items)) throw new AppError('validation', 'Envie "items" como lista.');
  if (items.length > 500) throw new AppError('validation', 'Máximo de 500 itens por lote.');
  return (function () {
    var run = db_insert('Pesquisas', { id: db_newId('r'), startedAt: nowIso(), source: opts.label ? source + ':' + opts.label : source, received: items.length, status: 'running' });
    var stats = { received: items.length, created: 0, updated: 0, unchanged: 0, duplicate: 0, rejected: 0, rejections: [], createdIds: [] };
    var fxCache = {}, histIdx = ing_lastHistoryIndex(), touched = [];
    items.forEach(function (raw) {
      var n = ing_normalize(Object.assign({ source: source }, opts.defaults || {}, raw || {}), fxCache);
      if (!n.ok) { stats.rejected++; stats.rejections.push({ name: n.name || '', reason: n.reason }); return; }
      var r = ing_record(n.item, histIdx);
      if (r.result === 'rejected') { stats.rejected++; stats.rejections.push({ name: n.item.name, reason: r.reason }); return; }
      stats[r.result]++;
      touched.push(r.product.id);
      if (r.result === 'created') stats.createdIds.push(r.product.id);
    });
    rq_markDone(touched);
    db_update('Pesquisas', run, { finishedAt: nowIso(), created: stats.created, updated: stats.updated, unchanged: stats.unchanged + stats.duplicate,
      rejected: stats.rejected, status: 'ok', message: stats.rejections.slice(0, 20).map(function (r) { return r.name + ': ' + r.reason; }).join(' | ').slice(0, 2000) });
    logAction(user || null, 'ingest_' + source, { received: stats.received, created: stats.created, updated: stats.updated, rejected: stats.rejected });
    stats.runId = run.id;
    return stats;
  })();
}

function ing_checkKey(key) {
  sec_throttle('ingest', 60, 3600);
  var expected = PropertiesService.getScriptProperties().getProperty('INGEST_KEY');
  if (!expected || expected.length < 24) throw new AppError('config', 'INGEST_KEY não configurada (mínimo 24 caracteres).', 500);
  if (!key || !sec_safeEqual(sec_sha256Hex(key), sec_sha256Hex(expected))) throw new AppError('auth', 'Chave de automação inválida.', 401);
}


/* ======================= Integrations.gs ======================= */

/**
 * Integrações com APIs oficiais.
 * Hoje: Mercado Livre (API pública de itens, opcionalmente autenticada com ML_ACCESS_TOKEN).
 * Demais lojas: dados chegam pela automação diária (ingest) ou por lançamento/importação manual,
 * respeitando os termos de uso de cada plataforma (sem raspagem automatizada de páginas).
 */

function int_mlItemId(url) {
  var m = String(url || '').toUpperCase().match(/MLB-?(\d{6,})/);
  return m ? 'MLB' + m[1] : '';
}

/** Atualiza produtos de lojas com adapter "mercadolivre". Executado pelo gatilho das 9h. */
function int_refreshMercadoLivre(onlyIds) {
  if (!onlyIds) db_reset();
  var only = null;
  if (onlyIds) { only = {}; onlyIds.forEach(function (id) { only[id] = 1; }); }
  var stores = {};
  db_filter('Lojas', function (l) { return l.active && l.adapter === 'mercadolivre'; }).forEach(function (l) { stores[l.name] = 1; });
  var token = PropertiesService.getScriptProperties().getProperty('ML_ACCESS_TOKEN');
  var items = [], errors = 0;
  db_filter('Produtos', function (p) { return (p.status === 'active' || p.status === 'watching') && stores[p.store] && int_mlItemId(p.url) && (!only || only[p.id]); })
    .slice(0, 300).forEach(function (p) {
      var id = int_mlItemId(p.url);
      var opts = { muteHttpExceptions: true, headers: token ? { Authorization: 'Bearer ' + token } : {} };
      var res = UrlFetchApp.fetch('https://api.mercadolibre.com/items/' + id, opts);
      if (res.getResponseCode() !== 200) { errors++; return; }
      var j = JSON.parse(res.getContentText());
      var available = j.status === 'active' && (j.available_quantity === undefined || j.available_quantity > 0);
      items.push({
        productId: p.id, name: p.name, category: p.category, store: p.store, url: p.url,
        image: p.image || (j.pictures && j.pictures[0] && j.pictures[0].secure_url) || j.thumbnail || '',
        currency: j.currency_id || 'BRL', price: available ? j.price : null, available: available,
        announcedOldPrice: j.original_price || null,
        shippingBRL: j.shipping && j.shipping.free_shipping ? 0 : null
      });
    });
  var stats = items.length ? ing_batch(items, 'mercadolivre', null) : { received: 0, updated: 0, unchanged: 0 };
  stats.productIds = items.map(function (i) { return i.productId; });
  stats.httpErrors = errors;
  return stats;
}

function int_installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'int_refreshMercadoLivre') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('int_refreshMercadoLivre').timeBased().everyDays(1).atHour(9).create();
}

function int_isMercadoLivre(p) {
  var l = db_find('Lojas', function (x) { return x.name === p.store; });
  return !!(l && l.active && l.adapter === 'mercadolivre' && int_mlItemId(p.url));
}


/* ======================= Prefs.gs ======================= */

/**
 * Preferências individuais: favoritos, ignorados, categorias/marcas ocultas e alertas.
 * Tudo é indexado por userId — um usuário nunca altera dados de outro.
 */

function prefs_row(userId) {
  return db_find('Preferencias', function (p) { return p.userId === userId; });
}

function prefs_get(userId) {
  var r = prefs_row(userId);
  var def = { dailyReport: true, email: true, minDiscount: 0, categories: [] };
  return {
    hiddenCategories: (r && r.hiddenCategories) || [],
    hiddenBrands: (r && r.hiddenBrands) || [],
    ignoredProducts: (r && r.ignoredProducts) || [],
    alertSettings: Object.assign(def, (r && r.alertSettings) || {}),
    location: (r && r.location) || { city: '', state: '' }
  };
}

function prefs_patch(userId, patch) {
  patch.updatedAt = nowIso();
  var r = prefs_row(userId);
  if (r) db_update('Preferencias', r, patch);
  else db_insert('Preferencias', Object.assign({ userId: userId, hiddenCategories: [], hiddenBrands: [], ignoredProducts: [], alertSettings: {} }, patch));
  return prefs_get(userId);
}

function prefs_toggleList(list, value, on) {
  list = (list || []).filter(function (v) { return v !== value; });
  if (on) list.push(value);
  return list;
}

function prefs_existingProduct(id) {
  var p = db_byId('Produtos', id);
  if (!p) throw new AppError('not_found', 'Produto não encontrado.', 404);
  return p;
}

function prefs_setFavorite(ctx, data) {
  prefs_existingProduct(data.productId);
  var uid = ctx.user.id;
  var cur = db_find('Favoritos', function (f) { return f.userId === uid && f.productId === data.productId; });
  var on = !!data.on;
  if (on && !cur) db_insert('Favoritos', { userId: uid, productId: data.productId, createdAt: nowIso() });
  if (!on && cur) db_update('Favoritos', cur, { userId: '', productId: '' }); // libera a linha sem excluir a aba
  return { favorite: on };
}

function prefs_setIgnored(ctx, data) {
  prefs_existingProduct(data.productId);
  var p = prefs_get(ctx.user.id);
  return prefs_patch(ctx.user.id, { ignoredProducts: prefs_toggleList(p.ignoredProducts, data.productId, !!data.on) });
}

function prefs_setHidden(ctx, data) {
  var p = prefs_get(ctx.user.id);
  var value = sec_str(data.value, 120, true, 'Valor');
  if (data.kind === 'category') return prefs_patch(ctx.user.id, { hiddenCategories: prefs_toggleList(p.hiddenCategories, value, !!data.on) });
  if (data.kind === 'brand') return prefs_patch(ctx.user.id, { hiddenBrands: prefs_toggleList(p.hiddenBrands, value, !!data.on) });
  throw new AppError('validation', 'Tipo inválido.');
}

function prefs_setAlertSettings(ctx, data) {
  var s = data || {};
  return prefs_patch(ctx.user.id, { alertSettings: {
    dailyReport: !!s.dailyReport, email: !!s.email,
    minDiscount: Math.min(Math.max(parseFloat(s.minDiscount) || 0, 0), 90),
    categories: Array.isArray(s.categories) ? s.categories.slice(0, 50).map(String) : []
  } });
}

function prefs_setPriceAlert(ctx, data) {
  prefs_existingProduct(data.productId);
  var uid = ctx.user.id;
  var target = sec_num(data.targetPrice, 'Preço desejado');
  var cur = db_find('Alertas', function (a) { return a.userId === uid && a.productId === data.productId; });
  if (target === null || target === 0) {
    if (cur) db_update('Alertas', cur, { active: false });
    return { alertPrice: null };
  }
  if (cur) db_update('Alertas', cur, { targetPrice: target, active: true });
  else db_insert('Alertas', { id: db_newId('a'), userId: uid, productId: data.productId, targetPrice: target, active: true, createdAt: nowIso() });
  return { alertPrice: target };
}

function prefs_overview(ctx) {
  var uid = ctx.user.id;
  var prefs = prefs_get(uid);
  var byId = {};
  db_all('Produtos').forEach(function (p) { byId[p.id] = p; });
  var brief = function (id) { var p = byId[id]; return p ? { id: p.id, name: p.name, store: p.store, image: p.image, priceBRL: p.priceBRL } : null; };
  return {
    prefs: prefs,
    ignored: prefs.ignoredProducts.map(brief).filter(Boolean),
    alerts: db_filter('Alertas', function (a) { return a.userId === uid && a.active; })
      .map(function (a) { var b = brief(a.productId); return b ? Object.assign(b, { targetPrice: a.targetPrice }) : null; }).filter(Boolean)
  };
}

function prefs_setLocation(ctx, data) {
  return prefs_patch(ctx.user.id, { location: { city: sec_str(data.city, 60), state: sec_str(data.state, 2).toUpperCase() } });
}


/* ======================= Queue.gs ======================= */

/**
 * Fila de automação via Google Sheets (aba Fila_Automacao).
 *
 * O ChatGPT (conector do Google Drive) acrescenta linhas:
 *   batchId | createdAt | payload | status | processedAt | result | finalize | notes
 * com status "pending" e payload JSON: {"items":[...]} (ou a lista diretamente).
 *
 * Um gatilho a cada 5 minutos chama aq_processTrigger(), que:
 *  - usa tryLock (nunca roda em paralelo com outra execução nem com escritas do Radar);
 *  - processa os lotes em ordem de createdAt, reutilizando ing_batchCore();
 *  - marca processing → completed | error, gravando resultado e motivos de rejeição;
 *  - recupera lotes presos em "processing" (execução interrompida) sem duplicar observações
 *    (o checkedAt de cada item é determinístico e ing_record ignora observações já registradas);
 *  - gera o relatório quando um lote com finalize=true termina e não há lotes anteriores pendentes.
 * Só escreve nas colunas status, processedAt, result e notes, localizando a linha pelo batchId.
 */

var AQ_SHEET = 'Fila_Automacao';
var AQ_MAX_ITEMS = 500;
var AQ_MAX_PAYLOAD = 49000;        // limite de 50.000 caracteres por célula no Sheets
var AQ_STALE_MINUTES = 15;          // "processing" mais antigo que isso é considerado interrompido
var AQ_TIME_BUDGET_MS = 270000;     // 4,5 min (execução máxima do Apps Script: 6 min)

function aq_rows() {
  delete _DB_CACHE[AQ_SHEET];
  return db_all(AQ_SHEET).filter(function (r) { return r.batchId || r.payload; });
}

/** Atualiza apenas as colunas indicadas, relocalizando a linha pelo batchId (a planilha pode ter mudado). */
function aq_patch(batchId, rowHint, patch) {
  var t = db_table(AQ_SHEET);
  var sh = t.sheet;
  var colOf = function (h) { return t.headers.indexOf(h) + 1; };
  var row = rowHint;
  var idCol = colOf('batchId');
  if (!row || String(sh.getRange(row, idCol).getValue()) !== String(batchId)) {
    var last = sh.getLastRow();
    var ids = last > 1 ? sh.getRange(2, idCol, last - 1, 1).getValues() : [];
    row = 0;
    for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(batchId)) { row = i + 2; break; }
    if (!row) return false;
  }
  Object.keys(patch).forEach(function (k) {
    var c = colOf(k);
    if (c > 0) sh.getRange(row, c).setValue(db_encode(patch[k], SCHEMA[AQ_SHEET][k]));
  });
  delete _DB_CACHE[AQ_SHEET];
  return true;
}

function aq_parse(r) {
  var raw = String(r.payload || '').trim();
  if (!raw) throw new AppError('validation', 'payload vazio');
  if (raw.length > AQ_MAX_PAYLOAD) throw new AppError('validation', 'payload acima de ' + AQ_MAX_PAYLOAD + ' caracteres: divida em mais lotes');
  var data;
  try { data = JSON.parse(raw); } catch (e) { throw new AppError('validation', 'JSON inválido: ' + String(e.message || e).slice(0, 120)); }
  var items = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : null);
  if (!items) throw new AppError('validation', 'payload deve ser {"items":[...]} ou uma lista');
  if (!items.length) throw new AppError('validation', 'lote sem itens');
  if (items.length > AQ_MAX_ITEMS) throw new AppError('validation', 'máximo de ' + AQ_MAX_ITEMS + ' itens por lote');
  items.forEach(function (it, i) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw new AppError('validation', 'item ' + (i + 1) + ' não é um objeto');
  });
  return { items: items, finalize: !!(data && !Array.isArray(data) && data.finalize) };
}

function aq_isPendingLike(r, now) {
  var st = String(r.status || '').toLowerCase().trim();
  if (st === 'pending' || st === '') return !!String(r.payload || '').trim();
  if (st === 'processing') return !r.processedAt || (now - new Date(r.processedAt)) > AQ_STALE_MINUTES * 60000;
  return false;
}

function aq_sortKey(r) { return String(r.createdAt || '') + '|' + String(r._r).padStart(7, '0'); }

/**
 * Processa a fila. Retorna estatísticas. opts: { budgetMs, source }.
 * Seguro para chamar a qualquer momento: se outra execução estiver ativa, retorna {busy:true}.
 */
function aq_process(opts) {
  opts = opts || {};
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { busy: true, message: 'Outra execução está em andamento. Tente em instantes.' };
  var started = Date.now();
  var out = { batches: 0, completed: 0, errors: 0, duplicates: 0, items: 0, created: 0, updated: 0, unchanged: 0, rejected: 0, report: false, remaining: 0 };
  try {
    db_reset();
    db_ensureSheet(AQ_SHEET);
    var props = PropertiesService.getScriptProperties();
    props.setProperty('AQ_LAST_TICK', nowIso());
    var now = new Date();
    var rows = aq_rows();
    var doneIds = {};
    rows.forEach(function (r) { if (String(r.status).toLowerCase() === 'completed' && r.batchId) doneIds[r.batchId] = r; });
    var queue = rows.filter(function (r) { return aq_isPendingLike(r, now); }).sort(function (a, b) { return aq_sortKey(a).localeCompare(aq_sortKey(b)); });
    var seenInRun = {};
    var finalizeAfter = null;
    for (var i = 0; i < queue.length; i++) {
      if (Date.now() - started > (opts.budgetMs || AQ_TIME_BUDGET_MS)) { out.remaining = queue.length - i; break; }
      var r = queue[i];
      var batchId = String(r.batchId || '').trim();
      if (!batchId) {
        batchId = 'auto-' + Utilities.formatDate(new Date(), tz(), 'yyyyMMdd-HHmmss') + '-' + r._r;
        db_table(AQ_SHEET).sheet.getRange(r._r, db_table(AQ_SHEET).headers.indexOf('batchId') + 1).setValue(batchId);
      }
      // Lote repetido (mesmo batchId já concluído ou repetido nesta rodada): não reprocessa.
      if ((doneIds[batchId] && doneIds[batchId]._r !== r._r) || seenInRun[batchId]) {
        aq_patch(batchId, r._r, { status: 'completed', processedAt: nowIso(), result: JSON.stringify({ duplicateOf: batchId, note: 'batchId já processado; ignorado' }) });
        out.duplicates++;
        continue;
      }
      seenInRun[batchId] = true;
      var createdAt = r.createdAt && !isNaN(new Date(r.createdAt)) ? new Date(r.createdAt).toISOString() : '';
      if (!createdAt) { createdAt = nowIso(); aq_patch(batchId, r._r, { createdAt: createdAt }); }
      var attempt = String(r.status).toLowerCase() === 'processing' ? ' (retomado após interrupção)' : '';
      aq_patch(batchId, r._r, { status: 'processing', processedAt: nowIso(), notes: String(r.notes || '').replace(/\s*\[radar:[^\]]*\]$/, '') + ' [radar: processando' + attempt + ']' });
      out.batches++;
      try {
        var parsed = aq_parse(r);
        // checkedAt determinístico: o do item ou o createdAt do lote (garante idempotência no reprocessamento).
        var stats = ing_batchCore(parsed.items, 'automacao', null, { label: batchId, defaults: { checkedAt: createdAt } });
        var finalize = parsed.finalize || r.finalize === true;
        var result = { received: stats.received, created: stats.created, updated: stats.updated, unchanged: stats.unchanged,
          duplicate: stats.duplicate, rejected: stats.rejected, rejections: stats.rejections.slice(0, 60), runId: stats.runId, finalize: finalize };
        aq_patch(batchId, r._r, { status: 'completed', processedAt: nowIso(), result: JSON.stringify(result).slice(0, 45000),
          notes: String(r.notes || '').replace(/\s*\[radar:[^\]]*\]$/, '') + ' [radar: ok]' });
        out.completed++; out.items += stats.received; out.created += stats.created; out.updated += stats.updated;
        out.unchanged += stats.unchanged + stats.duplicate; out.rejected += stats.rejected;
        if (finalize) finalizeAfter = createdAt;
      } catch (e) {
        aq_patch(batchId, r._r, { status: 'error', processedAt: nowIso(), result: JSON.stringify({ error: String(e && e.message || e).slice(0, 500) }),
          notes: String(r.notes || '').replace(/\s*\[radar:[^\]]*\]$/, '') + ' [radar: erro]' });
        out.errors++;
        logAction(null, 'auto_queue_error', batchId + ': ' + (e && e.message || e));
      }
    }
    // Relatório: só quando não restar lote anterior (ou igual) ao lote finalizador ainda pendente.
    if (finalizeAfter) {
      var stillBefore = aq_rows().some(function (x) { return aq_isPendingLike(x, new Date(0 + Date.now())) && String(x.createdAt || '') <= finalizeAfter; });
      if (!stillBefore) {
        rep_buildAndStoreUnlocked();
        out.report = true;
      } else props.setProperty('AQ_FINALIZE_PENDING', finalizeAfter);
    } else if (props.getProperty('AQ_FINALIZE_PENDING')) {
      var f = props.getProperty('AQ_FINALIZE_PENDING');
      if (!aq_rows().some(function (x) { return aq_isPendingLike(x, new Date()) && String(x.createdAt || '') <= f; })) {
        rep_buildAndStoreUnlocked(); out.report = true; props.deleteProperty('AQ_FINALIZE_PENDING');
      }
    }
    props.setProperty('AQ_LAST_RESULT', JSON.stringify(Object.assign({ at: nowIso(), source: opts.source || 'gatilho' }, out)));
    if (out.batches) logAction(null, 'auto_queue', out);
    return out;
  } finally {
    lock.releaseLock();
  }
}

/** Handler do gatilho de 5 minutos. */
function aq_processTrigger() {
  if (cfg('autoQueueEnabled') === 'false') return { disabled: true };
  return aq_process({ source: 'gatilho' });
}

/** Instala (uma única vez) o gatilho de 5 minutos. Idempotente: remove duplicados. */
function aq_installTrigger() {
  var found = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'aq_processTrigger'; });
  for (var i = 1; i < found.length; i++) ScriptApp.deleteTrigger(found[i]);
  if (!found.length) ScriptApp.newTrigger('aq_processTrigger').timeBased().everyMinutes(5).create();
  return { everyMinutes: 5, installed: true };
}

/** Reabre lotes com erro (ou os informados) para nova tentativa. */
function aq_retry(batchIds) {
  return withLock(function () {
    db_reset();
    var set = null;
    if (batchIds && batchIds.length) { set = {}; batchIds.forEach(function (b) { set[b] = 1; }); }
    var n = 0;
    aq_rows().forEach(function (r) {
      if (String(r.status).toLowerCase() !== 'error' || (set && !set[r.batchId])) return;
      aq_patch(r.batchId, r._r, { status: 'pending', notes: String(r.notes || '').replace(/\s*\[radar:[^\]]*\]$/, '') + ' [radar: reenviado para nova tentativa]' });
      n++;
    });
    return { reopened: n };
  });
}

function aq_parseResult(r) { try { return JSON.parse(r.result || '{}'); } catch (e) { return {}; } }

/** Painel Admin → Automação. */
function aq_status() {
  db_reset();
  db_ensureSheet(AQ_SHEET);
  var rows = aq_rows();
  var now = new Date();
  var props = PropertiesService.getScriptProperties();
  var lastTick = props.getProperty('AQ_LAST_TICK') || '';
  var trigger = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'aq_processTrigger'; });
  var counts = { pending: 0, processing: 0, completed: 0, error: 0 };
  var totals = { created: 0, updated: 0, rejected: 0, unchanged: 0 };
  var reasons = {};
  var weekAgo = new Date(now - 7 * 86400000).toISOString();
  rows.forEach(function (r) {
    var st = String(r.status || 'pending').toLowerCase();
    if (aq_isPendingLike(r, now) && st !== 'processing') counts.pending++;
    else if (counts[st] !== undefined) counts[st]++;
    if (st === 'completed' && String(r.processedAt) >= weekAgo) {
      var res = aq_parseResult(r);
      totals.created += res.created || 0; totals.updated += res.updated || 0; totals.rejected += res.rejected || 0;
      totals.unchanged += (res.unchanged || 0) + (res.duplicate || 0);
      (res.rejections || []).forEach(function (x) { var k = String(x.reason || '').replace(/".*"/, '"…"').slice(0, 120); reasons[k] = (reasons[k] || 0) + 1; });
    }
  });
  var lastReceived = rows.reduce(function (m, r) { return String(r.createdAt) > m ? String(r.createdAt) : m; }, '');
  var lastProcessed = rows.reduce(function (m, r) { return String(r.processedAt) > m ? String(r.processedAt) : m; }, '');
  var recentErrors = rows.filter(function (r) { return String(r.status).toLowerCase() === 'error'; });
  var tickAgeMin = lastTick ? (now - new Date(lastTick)) / 60000 : Infinity;
  var health = !trigger ? 'off' : (!lastTick ? 'waiting' : (tickAgeMin > 15 ? 'stale' : (recentErrors.length ? 'warn' : 'ok')));
  return {
    health: health, triggerInstalled: trigger, enabled: cfg('autoQueueEnabled') !== 'false',
    lastTick: lastTick, nextRun: lastTick ? new Date(new Date(lastTick).getTime() + 5 * 60000).toISOString() : '',
    lastReceived: lastReceived, lastProcessed: lastProcessed, counts: counts, totals7d: totals,
    reasons: Object.keys(reasons).map(function (k) { return { reason: k, count: reasons[k] }; }).sort(function (a, b) { return b.count - a.count; }).slice(0, 20),
    lastResult: (function () { try { return JSON.parse(props.getProperty('AQ_LAST_RESULT') || 'null'); } catch (e) { return null; } })(),
    batches: rows.slice().sort(function (a, b) { return aq_sortKey(b).localeCompare(aq_sortKey(a)); }).slice(0, 30).map(function (r) {
      var res = aq_parseResult(r);
      return { batchId: r.batchId, createdAt: r.createdAt, status: r.status || 'pending', processedAt: r.processedAt, finalize: r.finalize,
        items: res.received || null, created: res.created || 0, updated: res.updated || 0, rejected: res.rejected || 0, error: res.error || '',
        rejections: (res.rejections || []).slice(0, 10) };
    })
  };
}


/* ======================= Refresh.gs ======================= */

/**
 * Pedidos de atualização feitos pelos usuários ("Atualizar meus produtos", 1x por dia).
 * - Produtos do Mercado Livre: atualizados na hora pela API oficial.
 * - Demais lojas: entram na fila, processada pelas rodadas do GPT (queue.export → ingest).
 */

function rq_nextRunHour() {
  var hours = String(cfg('queueHours')).split(',').map(function (h) { return parseInt(h, 10); })
    .filter(function (h) { return h >= 0 && h <= 23; }).sort(function (a, b) { return a - b; });
  if (!hours.length) return null;
  var now = parseInt(Utilities.formatDate(new Date(), tz(), 'HH'), 10);
  for (var i = 0; i < hours.length; i++) if (hours[i] > now) return hours[i];
  return hours[0];
}

function rq_userProductIds(userId) {
  var ids = {};
  db_filter('Favoritos', function (f) { return f.userId === userId; }).forEach(function (f) { ids[f.productId] = 1; });
  db_filter('Alertas', function (a) { return a.userId === userId && a.active; }).forEach(function (a) { ids[a.productId] = 1; });
  return Object.keys(ids).filter(function (id) { var p = db_byId('Produtos', id); return p && cat_visibleStatus(p); });
}

function rq_lastRequest(userId) {
  return db_all('PedidosAtualizacao').filter(function (r) { return r.userId === userId; })
    .sort(function (a, b) { return String(b.requestedAt).localeCompare(String(a.requestedAt)); })[0] || null;
}

function rq_pendingSet() {
  var s = {};
  db_filter('PedidosAtualizacao', function (r) { return r.status === 'pending'; }).forEach(function (r) { s[r.productId] = 1; });
  return s;
}

function rq_status(ctx) {
  var last = rq_lastRequest(ctx.user.id);
  var mine = db_filter('PedidosAtualizacao', function (r) { return r.userId === ctx.user.id && r.status === 'pending'; }).length;
  var usedToday = !!(last && dayKey(last.requestedAt) === todayKey());
  return { usedToday: usedToday, lastRequestAt: last ? last.requestedAt : '', pending: mine,
    products: rq_userProductIds(ctx.user.id).length, nextRunHour: rq_nextRunHour() };
}

function rq_request(ctx) {
  var uid = ctx.user.id;
  var st = rq_status(ctx);
  if (st.usedToday && ctx.user.role !== 'admin') throw new AppError('rate_limited', 'Você já pediu atualização hoje. Tente amanhã.', 429);
  var ids = rq_userProductIds(uid);
  if (!ids.length) throw new AppError('validation', 'Favorite produtos ou crie alertas de preço para atualizar.');
  var ml = [], others = [];
  ids.forEach(function (id) { var p = db_byId('Produtos', id); (int_isMercadoLivre(p) ? ml : others).push(id); });
  var now = { updated: 0, unchanged: 0 };
  if (ml.length) {
    try { var r = int_refreshMercadoLivre(ml); now.updated = r.updated || 0; now.unchanged = r.unchanged || 0; now.created = r.created || 0; }
    catch (e) { others = others.concat(ml); logAction(ctx.user, 'ml_refresh_error', String(e)); }
  }
  var queued = 0;
  withLock(function () {
    db_reset();
    var pending = rq_pendingSet();
    var rows = others.filter(function (id) { return !pending[id]; }).map(function (id) {
      return { id: db_newId('f'), productId: id, userId: uid, username: ctx.user.username, requestedAt: nowIso(), status: 'pending' };
    });
    // registra o pedido do dia mesmo se tudo já estava na fila (controla o limite diário)
    if (!rows.length) rows.push({ id: db_newId('f'), productId: '', userId: uid, username: ctx.user.username, requestedAt: nowIso(), status: 'done', doneAt: nowIso() });
    db_insertMany('PedidosAtualizacao', rows);
    queued = rows.filter(function (r) { return r.productId; }).length;
  });
  logAction(ctx.user, 'refresh_request', { total: ids.length, mercadoLivre: ml.length, queued: queued });
  return { total: ids.length, updatedNow: (now.updated || 0) + (now.unchanged || 0), queued: queued,
    alreadyQueued: others.length - queued, nextRunHour: rq_nextRunHour() };
}

/** Para a automação: produtos pendentes na fila (sem dados de usuários). */
function rq_export() {
  var pending = rq_pendingSet();
  return db_filter('Produtos', function (p) { return pending[p.id] && cat_visibleStatus(p); }).map(function (p) {
    return { productId: p.id, name: p.name, brand: p.brand, model: p.model, category: p.category, store: p.store, url: p.url,
      currency: p.currency, lastPrice: p.price, lastPriceBRL: p.priceBRL, available: p.available, lastCheckedAt: p.lastCheckedAt };
  });
}

/** Marca como concluídos os pedidos dos produtos recém-atualizados. */
function rq_markDone(productIds) {
  if (!productIds || !productIds.length) return;
  var set = {};
  productIds.forEach(function (id) { set[id] = 1; });
  db_filter('PedidosAtualizacao', function (r) { return r.status === 'pending' && set[r.productId]; })
    .forEach(function (r) { db_update('PedidosAtualizacao', r, { status: 'done', doneAt: nowIso() }); });
}


/* ======================= Report.gs ======================= */

/**
 * Relatório diário e alertas.
 * - Considera apenas mudanças desde o último relatório (não repete ofertas inalteradas).
 * - Personaliza por usuário (ignorados, categorias/marcas ocultas, desconto mínimo, alertas de preço).
 */

function rep_lastReport() {
  return db_all('Relatorios').slice().sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })[0] || null;
}

function rep_brief(p) {
  return { id: p.id, name: p.name, store: p.store, category: p.category, brand: p.brand, priceBRL: p.priceBRL, prevPriceBRL: p.prevPriceBRL,
    dropPct: p.dropPct, announcedDiscountPct: p.announcedDiscountPct, minPriceBRL: p.minPriceBRL, isHistoricLow: p.isHistoricLow,
    available: p.available, url: p.url, image: p.image, currency: p.currency, price: p.price };
}

/** Monta o relatório global (sem filtro de usuário). */
function rep_build() {
  var last = rep_lastReport();
  var since = last ? last.createdAt : new Date(Date.now() - 86400000).toISOString();
  var lastMap = (last && last.content && last.content.reported) || {};
  var prio = parseFloat(cfg('priorityDiscountPct')) || 20;
  var prods = db_filter('Produtos', function (p) { return p.status === 'active'; })
    .map(function (p) { var o = cat_publicProduct(p); o.backInStockToday = p.backInStockAt > since; return o; });
  var sig = function (p) { return String(p.priceBRL) + '|' + (p.available ? 1 : 0); };
  var changed = function (p) { return lastMap[p.id] !== sig(p); };
  var runs = db_filter('Pesquisas', function (r) { return r.startedAt > since; });
  var sum = function (k) { return runs.reduce(function (s, r) { return s + (r[k] || 0); }, 0); };

  var best = prods.filter(function (p) { return p.available && p.priceBRL !== null && changed(p) && ((p.dropPct || 0) >= prio || p.isHistoricLow); })
    .sort(function (a, b) { return cat_score(b) - cat_score(a); }).slice(0, 15);
  var content = {
    since: since,
    summary: { runs: runs.length, received: sum('received'), created: sum('created'), updated: sum('updated'), rejected: sum('rejected'), total: prods.length },
    priorityDiscountPct: prio,
    best: best.map(rep_brief),
    newProducts: prods.filter(function (p) { return p.firstSeenAt > since; }).map(rep_brief),
    drops: prods.filter(function (p) { return p.lastChangeAt > since && (p.dropPct || 0) > 0 && changed(p); })
      .sort(function (a, b) { return b.dropPct - a.dropPct; }).map(rep_brief),
    historicLows: prods.filter(function (p) { return p.isHistoricLow && p.lastChangeAt > since && changed(p); }).map(rep_brief),
    backInStock: prods.filter(function (p) { return p.backInStockAt > since && p.available; }).map(rep_brief),
    link: cfg('siteUrl'),
    reported: {}
  };
  prods.forEach(function (p) { content.reported[p.id] = sig(p); });
  return content;
}

/** Aplica as preferências de um usuário ao relatório global. */
function rep_forUser(content, user) {
  var prefs = prefs_get(user.id), s = prefs.alertSettings || {};
  var ok = function (p) {
    if (prefs.ignoredProducts.indexOf(p.id) >= 0) return false;
    if (prefs.hiddenCategories.indexOf(p.category) >= 0) return false;
    if (prefs.hiddenBrands.indexOf(p.brand) >= 0) return false;
    if (s.categories && s.categories.length && s.categories.indexOf(p.category) < 0) return false;
    return true;
  };
  var minD = parseFloat(s.minDiscount) || 0;
  var alerts = db_filter('Alertas', function (a) { return a.userId === user.id && a.active; }).map(function (a) {
    var p = db_byId('Produtos', a.productId);
    return p && p.priceBRL !== null && p.available && p.priceBRL <= a.targetPrice && a.lastTriggeredPrice !== p.priceBRL
      ? Object.assign(rep_brief(p), { targetPrice: a.targetPrice, _alert: a }) : null;
  }).filter(Boolean);
  return {
    since: content.since, summary: content.summary, priorityDiscountPct: content.priorityDiscountPct, link: content.link,
    best: content.best.filter(ok).filter(function (p) { return Math.max(p.dropPct || 0, p.isHistoricLow ? minD : 0) >= minD; }),
    newProducts: content.newProducts.filter(ok), drops: content.drops.filter(ok).filter(function (p) { return (p.dropPct || 0) >= minD; }),
    historicLows: content.historicLows.filter(ok), backInStock: content.backInStock.filter(ok),
    priceAlerts: alerts.map(function (a) { var o = Object.assign({}, a); delete o._alert; return o; }),
    _alertRows: alerts.map(function (a) { return a._alert; })
  };
}

function rep_money(v) { return v === null || v === undefined ? '—' : 'R$ ' + Number(v).toFixed(2).replace('.', ','); }

function rep_text(r) {
  var lines = ['GAHLOCHA RADAR — relatório de ' + Utilities.formatDate(new Date(), tz(), 'dd/MM/yyyy HH:mm'), ''];
  var s = r.summary;
  lines.push('Resumo: ' + s.runs + ' pesquisa(s), ' + s.received + ' itens consultados, ' + s.created + ' novos, ' + s.updated + ' com mudança, ' + s.rejected + ' rejeitados. Total monitorado: ' + s.total + '.');
  var sec = function (title, list, fmt) {
    if (!list || !list.length) return;
    lines.push('', '== ' + title + ' (' + list.length + ') ==');
    list.slice(0, 15).forEach(function (p) { lines.push('• ' + fmt(p)); });
  };
  var base = function (p) { return p.name + ' — ' + p.store + ' — ' + rep_money(p.priceBRL); };
  sec('Alertas de preço atingidos', r.priceAlerts, function (p) { return base(p) + ' (seu alvo: ' + rep_money(p.targetPrice) + ')\n  ' + p.url; });
  sec('Melhores ofertas', r.best, function (p) { return base(p) + (p.dropPct ? ' (queda comprovada de ' + p.dropPct + '%)' : '') + (p.isHistoricLow ? ' [menor preço histórico]' : '') + '\n  ' + p.url; });
  sec('Quedas de preço', r.drops, function (p) { return base(p) + ' (antes ' + rep_money(p.prevPriceBRL) + ', -' + p.dropPct + '%)'; });
  sec('Menores preços históricos', r.historicLows, base);
  sec('Voltaram ao estoque', r.backInStock, base);
  sec('Novos produtos cadastrados', r.newProducts, base);
  var empty = !(r.priceAlerts && r.priceAlerts.length) && !r.best.length && !r.drops.length && !r.historicLows.length && !r.backInStock.length && !r.newProducts.length;
  if (empty) lines.push('', 'Nenhuma novidade desde o último relatório — ofertas inalteradas não são repetidas.');
  lines.push('', 'Acesse: ' + r.link);
  return lines.join('\n');
}

/** Executado pelo gatilho diário (ou pela automação com finalize=true). */
function rep_dailyJob() {
  db_reset();
  return withLock(rep_dailyJobCore);
}

/** Usado pela fila de automação, que já segura o bloqueio. */
function rep_buildAndStoreUnlocked() { return rep_dailyJobCore(); }

function rep_dailyJobCore() {
  return (function () {
    var content = rep_build();
    var sent = 0;
    var emailOn = cfg('reportEmailEnabled') === 'true';
    db_filter('Usuarios', function (u) { return u.status === 'active'; }).forEach(function (u) {
      var r = rep_forUser(content, u);
      r._alertRows.forEach(function (a) { var p = db_byId('Produtos', a.productId); db_update('Alertas', a, { lastTriggeredAt: nowIso(), lastTriggeredPrice: p.priceBRL }); });
      var s = prefs_get(u.id).alertSettings;
      if (emailOn && u.email && s.email && s.dailyReport) {
        try { MailApp.sendEmail(u.email, 'Gahlocha Radar — relatório diário', rep_text(r)); sent++; }
        catch (e) { logAction(null, 'report_mail_error', u.username + ': ' + e); }
      }
    });
    var row = db_insert('Relatorios', { id: db_newId('rep'), date: todayKey(), createdAt: nowIso(), content: content, recipients: sent });
    logAction(null, 'daily_report', { recipients: sent, best: content.best.length });
    return { id: row.id, recipients: sent, content: content };
  })();
}

function rep_latestForUser(ctx) {
  var last = rep_lastReport();
  if (!last) return { report: null };
  var r = rep_forUser(last.content, ctx.user);
  delete r._alertRows;
  r.createdAt = last.createdAt;
  return { report: r, text: rep_text(r) };
}

function rep_installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'rep_dailyJob') ScriptApp.deleteTrigger(t); });
  var hour = Math.min(Math.max(parseInt(cfg('reportHour'), 10) || 10, 0), 23);
  ScriptApp.newTrigger('rep_dailyJob').timeBased().everyDays(1).atHour(hour).create();
  return { hour: hour };
}


/* ======================= Security.gs ======================= */

/**
 * Primitivas de segurança.
 * Senhas: PBKDF2-HMAC-SHA256 com salt aleatório de 16 bytes; formato
 *   pbkdf2_sha256$<iterações>$<salt b64>$<hash b64>
 */

function AppError(code, message, status) {
  this.code = code; this.message = message; this.status = status || 400;
}
AppError.prototype = Object.create(Error.prototype);

function sec_bytes(str) { return Utilities.newBlob(String(str)).getBytes(); }

function sec_randomBytes(n) {
  var out = [];
  while (out.length < n) {
    var hex = Utilities.getUuid().replace(/-/g, '');
    // UUID v4: ignora os nibbles fixos de versão/variante (posições 12 e 16).
    hex = hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17);
    for (var i = 0; i + 1 < hex.length && out.length < n; i += 2) {
      var b = parseInt(hex.substr(i, 2), 16);
      out.push(b > 127 ? b - 256 : b);
    }
  }
  return out;
}

function sec_b64(bytes) { return Utilities.base64Encode(bytes); }
function sec_b64dec(s) { return Utilities.base64Decode(s); }

function sec_hex(bytes) {
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length < 2 ? '0' + v : v; }).join('');
}

function sec_sha256Hex(str) {
  return sec_hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str), Utilities.Charset.UTF_8));
}

function sec_pbkdf2(password, saltBytes, iterations) {
  var key = sec_bytes(password);
  var u = Utilities.computeHmacSha256Signature(saltBytes.concat([0, 0, 0, 1]), key);
  u = Array.prototype.slice.call(u);
  var t = u.slice();
  for (var i = 1; i < iterations; i++) {
    u = Utilities.computeHmacSha256Signature(u, key);
    for (var j = 0; j < t.length; j++) t[j] ^= u[j];
  }
  return t;
}

function sec_hashPassword(password) {
  var iter = parseInt(cfg('pbkdf2Iterations'), 10) || APP.PBKDF2_ITERATIONS;
  var salt = sec_randomBytes(16);
  return ['pbkdf2_sha256', iter, sec_b64(salt), sec_b64(sec_pbkdf2(password, salt, iter))].join('$');
}

function sec_verifyPassword(password, stored) {
  if (!stored) { sec_pbkdf2(password, sec_randomBytes(16), 1000); return false; } // tempo semelhante
  var p = String(stored).split('$');
  if (p.length !== 4 || p[0] !== 'pbkdf2_sha256') return false;
  var calc = sec_b64(sec_pbkdf2(password, Array.prototype.slice.call(sec_b64dec(p[2])), parseInt(p[1], 10)));
  return sec_safeEqual(calc, p[3]);
}

function sec_safeEqual(a, b) {
  a = String(a); b = String(b);
  var diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function sec_token() { return Utilities.base64EncodeWebSafe(sec_randomBytes(32)).replace(/=+$/, ''); }

/** Evita injeção de fórmulas na planilha. */
function sec_cellSafe(s) { return /^[=+\-@\t\r]/.test(s) ? "'" + s : s; }

function sec_str(v, max, required, label) {
  var s = v === undefined || v === null ? '' : String(v).trim();
  if (required && !s) throw new AppError('validation', (label || 'Campo') + ' é obrigatório.');
  if (s.length > (max || 500)) throw new AppError('validation', (label || 'Campo') + ' muito longo.');
  return s;
}

function sec_url(v, required, label) {
  var s = sec_str(v, 2000, required, label);
  if (!s) return '';
  if (!/^https?:\/\/[^\s<>"']+$/i.test(s)) throw new AppError('validation', (label || 'Link') + ' inválido (use http/https).');
  return s;
}

function sec_num(v, label) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(String(v).replace(',', '.'));
  if (isNaN(n) || n < 0 || n > 1e8) throw new AppError('validation', (label || 'Valor') + ' inválido.');
  return Math.round(n * 100) / 100;
}

function sec_passwordPolicy(pw) {
  pw = String(pw || '');
  if (pw.length < 8) throw new AppError('validation', 'A senha deve ter pelo menos 8 caracteres.');
  if (pw.length > 128) throw new AppError('validation', 'Senha muito longa.');
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw new AppError('validation', 'Use letras e números na senha.');
  return pw;
}

/** Limite simples de frequência por chave (CacheService). */
function sec_throttle(key, max, seconds) {
  var cache = CacheService.getScriptCache();
  var k = 'thr:' + key;
  var n = parseInt(cache.get(k) || '0', 10) + 1;
  cache.put(k, String(n), seconds);
  if (n > max) throw new AppError('rate_limited', 'Muitas tentativas. Aguarde alguns minutos.', 429);
}

/** Foto enviada do aparelho: data URL pequena (já reduzida no navegador), guardada na própria planilha. */
function sec_imageData(v) {
  var s = String(v || '');
  if (s.length > 40000) throw new AppError('validation', 'Foto muito grande. Tente outra imagem.');
  if (!/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+\/=]+$/.test(s)) throw new AppError('validation', 'Arquivo de imagem inválido.');
  return s;
}

function sec_image(v, required) {
  var s = String(v || '').trim();
  if (/^data:/i.test(s)) return sec_imageData(s);
  return sec_url(s, required, 'Foto');
}


/* ======================= Setup.gs ======================= */

/**
 * Instalação, atualização de esquema e migração de dados antigos.
 *
 * Execute uma vez no editor do Apps Script: setup()
 * A função é idempotente: pode ser executada novamente sem duplicar nem apagar nada.
 */

function setup() {
  db_reset();
  var report = setup_ensureSchema();
  setup_seed();
  report.admin = setup_bootstrapAdmin();
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('INGEST_KEY')) { props.setProperty('INGEST_KEY', sec_token()); report.ingestKey = 'Gerada automaticamente (veja em Admin → Alertas e config.)'; }
  report.migration = setup_migrateLegacy();
  try { report.trigger = rep_installTrigger(); int_installTrigger(); report.queueTrigger = aq_installTrigger(); } catch (e) { report.trigger = 'Não instalado: ' + e; }
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

/** Cria/atualiza abas. Abas homônimas com estrutura antiga são renomeadas para "<nome> (legado)" — nada é apagado. */
function setup_ensureSchema(onlyIfOutdated) {
  return withLock(function () {
    // Outra execução pode ter atualizado o esquema enquanto esperávamos o bloqueio.
    if (onlyIfOutdated && PropertiesService.getScriptProperties().getProperty('SCHEMA_VERSION') === APP.VERSION) return { renamed: [] };
    return setup_ensureSchemaUnlocked();
  });
}

function setup_ensureSchemaUnlocked() {
  db_reset();
  var ss = db_ss(), renamed = [];
  Object.keys(SCHEMA).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh && sh.getLastRow() > 0) {
      var headers = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
      var firstKey = Object.keys(SCHEMA[name])[0];
      if (headers.indexOf(firstKey) < 0) {
        var newName = name + ' (legado)', n = 2;
        while (ss.getSheetByName(newName)) newName = name + ' (legado ' + n++ + ')';
        sh.setName(newName);
        renamed.push(name + ' → ' + newName);
      }
    }
    db_ensureSheet(name);
  });
  PropertiesService.getScriptProperties().setProperty('SCHEMA_VERSION', APP.VERSION);
  db_reset();
  return { renamed: renamed };
}

function setup_seed() {
  if (!db_all('Categorias').length) {
    db_insertMany('Categorias', DEFAULT_CATEGORIES.map(function (c, i) {
      return { id: db_newId('c'), name: c, slug: norm(c).replace(/ /g, '-'), active: true, order: i + 1 };
    }));
  }
  if (!db_all('Lojas').length) {
    db_insertMany('Lojas', DEFAULT_STORES.map(function (s) {
      return { id: db_newId('l'), name: s[0], country: s[1], currency: s[2], url: s[3], adapter: s[4], active: true, notes: '' };
    }));
  }
  Object.keys(DEFAULT_CONFIG).forEach(function (k) {
    if (!db_find('Config', function (r) { return r.key === k; })) db_insert('Config', { key: k, value: DEFAULT_CONFIG[k] });
  });
}

function setup_bootstrapAdmin() {
  var props = PropertiesService.getScriptProperties();
  var user = props.getProperty('BOOTSTRAP_ADMIN_USER'), pw = props.getProperty('BOOTSTRAP_ADMIN_PASSWORD');
  if (!user || !pw) {
    return db_find('Usuarios', function (u) { return u.role === 'admin'; }) ? 'Administrador já existe.' :
      'Defina BOOTSTRAP_ADMIN_USER e BOOTSTRAP_ADMIN_PASSWORD nas Propriedades do Script e execute setup() de novo.';
  }
  var existing = auth_findUser(user);
  if (existing) {
    db_update('Usuarios', existing, { role: 'admin', status: 'active' });
  } else {
    auth_validUsername(user);
    sec_passwordPolicy(pw);
    db_insert('Usuarios', {
      id: db_newId('u'), username: user, usernameKey: auth_userKey(user), name: 'Administrador', email: '', role: 'admin',
      status: 'active', passwordHash: sec_hashPassword(pw), mustChangePassword: true, failedCount: 0, createdAt: nowIso(),
      approvedBy: 'setup', approvedAt: nowIso()
    });
  }
  props.deleteProperty('BOOTSTRAP_ADMIN_PASSWORD');
  logAction(null, 'bootstrap_admin', user);
  return 'Administrador "' + user + '" pronto (troca de senha exigida no primeiro acesso). Senha inicial removida das propriedades.';
}

/* ---------------- Migração de planilhas antigas ---------------- */

var LEGACY_COLS = {
  name: ['produto', 'nome', 'nome do produto', 'item', 'titulo', 'title', 'name', 'product', 'descricao'],
  brand: ['marca', 'brand', 'fabricante'],
  model: ['modelo', 'model', 'referencia'],
  category: ['categoria', 'category', 'tipo', 'grupo'],
  store: ['loja', 'store', 'site', 'marketplace', 'vendedor', 'plataforma'],
  url: ['link', 'url', 'endereco', 'link do produto', 'link da oferta'],
  image: ['foto', 'imagem', 'image', 'img', 'link da foto', 'url da imagem'],
  price: ['preco', 'preco atual', 'valor', 'price', 'preco original', 'valor atual'],
  priceBRL: ['preco em reais', 'preco brl', 'preco r', 'valor em reais'],
  oldPrice: ['preco anterior', 'preco original', 'preco antigo', 'de', 'preco de', 'valor anterior'],
  currency: ['moeda', 'currency'],
  date: ['data', 'data da pesquisa', 'data da consulta', 'data consulta', 'atualizado em', 'ultima consulta', 'date', 'consultado em'],
  available: ['disponibilidade', 'estoque', 'disponivel', 'em estoque', 'status'],
  shipping: ['frete', 'shipping'],
  notes: ['observacoes', 'obs', 'notas', 'notes', 'comentarios']
};

var LEGACY_CATEGORY_GUESS = [
  [/dye|lente/, 'Máscaras e lentes Dye'], [/mascara|goggle|facial|rosto/, 'Proteção facial'],
  [/hpa|garrafa|cilindro.*(bolsa|capa|suporte)|tank (pouch|cover)/, 'Bolsas e suportes de transporte HPA'],
  [/luva/, 'Luvas'], [/mochila|backpack/, 'Mochilas'], [/cinto|harness|calca|camisa|jersey|vestu|bone|uniforme/, 'Cintos e vestuário'],
  [/gopro/, 'Filmagem GoPro'], [/runcam/, 'Filmagem RunCam'], [/suporte|mount|montagem|j hook/, 'Suportes para câmeras'],
  [/patch|adesivo|sticker|decor|skin/, 'Personalizações decorativas (não funcionais)'],
  [/joelheira|cotoveleira|colete|protetor|capacete|helmet/, 'Equipamentos de proteção'], [/bolsa|bolso|pochete|case|estojo|organiz|bag|caixa/, 'Organização e transporte'],
  [/hero|telesin|j hook|camera/, 'Filmagem GoPro'], [/chapeu|boonie|bone/, 'Cintos e vestuário'],
  [/filmagem/, 'Filmagem GoPro'], [/transporte/, 'Organização e transporte'], [/vestuario/, 'Cintos e vestuário'], [/protecao/, 'Equipamentos de proteção']
];

function setup_parseMoney(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  var s = String(v).replace(/[^\d,.\-]/g, '');
  if (!s) return null;
  if (s.indexOf(',') >= 0 && s.indexOf('.') >= 0) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.indexOf(',') >= 0) s = s.replace(',', '.');
  var n = parseFloat(s);
  return isNaN(n) ? null : n;
}

function setup_mapHeaders(headers) {
  var map = {};
  headers.forEach(function (h, i) {
    var n = norm(h);
    Object.keys(LEGACY_COLS).forEach(function (k) { if (map[k] === undefined && LEGACY_COLS[k].indexOf(n) >= 0) map[k] = i; });
  });
  return map;
}

/**
 * Copia dados de abas que não pertencem ao esquema (ex.: a planilha atual) para Produtos/Histórico.
 * As abas antigas NÃO são alteradas. O progresso fica em LEGACY_DONE:<aba> (última linha migrada).
 */
function setup_migrateLegacy() {
  var ss = db_ss(), props = PropertiesService.getScriptProperties(), out = [];
  ss.getSheets().forEach(function (sh) {
    var name = sh.getName();
    if (SCHEMA[name]) return;
    var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
    if (lastRow < 2 || !lastCol) return;
    var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
    var hn = values[0].map(norm);
    // Aba de solicitações do protótipo antigo: não são produtos observados, fica intacta.
    if (norm(name) === 'solicitacoes' || (hn.indexOf('status') >= 0 && hn.indexOf('preco') < 0 && hn.indexOf('preco em reais') < 0)) { out.push({ sheet: name, skipped: 'Aba de solicitações antiga (preservada)' }); return; }
    if (hn.indexOf('nao tenho interesse') >= 0) {
      // Aplica só uma vez: depois disso o usuário controla as próprias preferências pelo Radar.
      if (props.getProperty('LEGACY_PREFS_DONE:' + name)) { out.push({ sheet: name, note: 'Preferências antigas já aplicadas' }); return; }
      out.push(setup_migrateLegacyPrefs(name, values, hn)); props.setProperty('LEGACY_PREFS_DONE:' + name, nowIso()); return;
    }
    var map = setup_mapHeaders(values[0]);
    if (map.name === undefined || (map.url === undefined && map.price === undefined)) { out.push({ sheet: name, skipped: 'Cabeçalhos não reconhecidos' }); return; }
    var doneKey = 'LEGACY_DONE:' + name;
    var done = parseInt(props.getProperty(doneKey) || '1', 10);
    var rows = [];
    for (var r = Math.max(done, 1); r < values.length; r++) rows.push({ row: r + 1, v: values[r] });
    if (!rows.length) { out.push({ sheet: name, migrated: 0, note: 'Já migrada' }); return; }
    var get = function (v, k) { return map[k] === undefined ? '' : v[map[k]]; };
    rows.sort(function (a, b) { return new Date(get(a.v, 'date') || 0) - new Date(get(b.v, 'date') || 0); });
    var stats = withLock(function () {
      db_reset();
      var s = { sheet: name, migrated: 0, review: 0, outOfScope: 0, errors: [] };
      var histIdx = ing_lastHistoryIndex(), fxCache = {};
      rows.forEach(function (it) {
        var v = it.v;
        var nm = String(get(v, 'name') || '').trim();
        if (!nm) return;
        try {
          var rawCat = String(get(v, 'category') || '');
          var cat = ing_matchCategory(rawCat), guessed = false;
          if (!cat) {
            var t = norm(nm + ' ' + rawCat);
            for (var i = 0; i < LEGACY_CATEGORY_GUESS.length && !cat; i++) if (LEGACY_CATEGORY_GUESS[i][0].test(t)) cat = LEGACY_CATEGORY_GUESS[i][1];
            guessed = true;
          }
          var blocked = ing_blockedTerm(nm + ' ' + rawCat);
          var avRaw = norm(get(v, 'available'));
          var url = String(get(v, 'url') || '').trim();
          var d = get(v, 'date');
          var raw = {
            name: nm, brand: get(v, 'brand'), model: get(v, 'model'), category: cat || DEFAULT_CATEGORIES[DEFAULT_CATEGORIES.length - 1],
            store: String(get(v, 'store') || '').trim() || 'Não informada',
            url: /^https?:\/\//i.test(url) ? url : 'https://legado.invalid/' + encodeURIComponent(name) + '/' + it.row,
            image: /^https?:\/\//i.test(String(get(v, 'image'))) ? get(v, 'image') : '',
            currency: String(get(v, 'currency') || 'BRL').toUpperCase(), price: setup_parseMoney(get(v, 'price')),
            priceBRL: setup_parseMoney(get(v, 'priceBRL')),
            announcedOldPrice: setup_parseMoney(get(v, 'oldPrice')), shippingBRL: setup_parseMoney(get(v, 'shipping')),
            available: avRaw ? !/(indispon|esgot|sem estoque|fora de estoque|nao disponivel|false|out of stock)/.test(avRaw) : undefined,
            checkedAt: d instanceof Date ? d.toISOString() : (d && !isNaN(new Date(d)) ? new Date(d).toISOString() : undefined),
            notes: [get(v, 'notes'), get(v, 'available') ? 'Disponibilidade: ' + get(v, 'available') : '', 'Migrado de "' + name + '" linha ' + it.row].filter(Boolean).join(' — '), source: 'legado'
          };
          var n = ing_normalize(raw, fxCache, { skipScope: true });
          if (!n.ok) { s.errors.push('Linha ' + it.row + ': ' + n.reason); return; }
          var res = ing_record(n.item, histIdx);
          var patch = { legacyKey: res.product.legacyKey || (name + ':' + it.row) };
          if (blocked) { patch.status = 'archived'; s.outOfScope++; }
          else if (guessed && !cat) { patch.status = 'review'; s.review++; }
          db_update('Produtos', res.product, patch);
          s.migrated++;
        } catch (e) { s.errors.push('Linha ' + it.row + ': ' + (e.message || e)); }
      });
      return s;
    });
    props.setProperty(doneKey, String(values.length));
    stats.errors = stats.errors.slice(0, 50);
    logAction(null, 'legacy_migration', stats);
    out.push(stats);
  });
  return out;
}

/** Aba antiga de preferências ("Produto ou categoria" | "Não tenho interesse"): aplica aos administradores. */
function setup_migrateLegacyPrefs(sheetName, values, hn) {
  var nameCol = hn.indexOf('produto ou categoria') >= 0 ? hn.indexOf('produto ou categoria') : 0;
  var flagCol = hn.indexOf('nao tenho interesse');
  var names = {};
  values.slice(1).forEach(function (r) { if (r[flagCol] === true || norm(r[flagCol]) === 'true' || norm(r[flagCol]) === 'sim') names[norm(r[nameCol])] = 1; });
  var cats = db_all('Categorias').map(function (c) { return c.name; });
  var ids = db_filter('Produtos', function (p) { return names[norm(p.name)]; }).map(function (p) { return p.id; });
  var hideCats = cats.filter(function (c) { return names[norm(c)]; });
  db_filter('Usuarios', function (u) { return u.role === 'admin'; }).forEach(function (u) {
    var p = prefs_get(u.id);
    ids.forEach(function (id) { if (p.ignoredProducts.indexOf(id) < 0) p.ignoredProducts.push(id); });
    hideCats.forEach(function (c) { if (p.hiddenCategories.indexOf(c) < 0) p.hiddenCategories.push(c); });
    prefs_patch(u.id, { ignoredProducts: p.ignoredProducts, hiddenCategories: p.hiddenCategories });
  });
  return { sheet: sheetName, ignoredProducts: ids.length, hiddenCategories: hideCats.length, note: 'Aplicado aos administradores' };
}

/**
 * Refaz a migração de uma aba antiga (ex.: após corrigir regras de importação).
 * Nada é apagado: os produtos migrados antes são ARQUIVADOS (com histórico intacto) e
 * favoritos, alertas e "não tenho interesse" são transferidos para os novos produtos (mesmo nome + loja).
 * Execute no editor: setup_redoLegacyMigration()  (padrão: aba "Página1").
 */
function setup_redoLegacyMigration(sheetName) {
  sheetName = sheetName || 'Página1';
  var props = PropertiesService.getScriptProperties();
  var old = withLock(function () {
    db_reset();
    var list = db_filter('Produtos', function (p) { return String(p.legacyKey || '').indexOf(sheetName + ':') === 0 && p.status !== 'archived-redo'; });
    list.forEach(function (p) {
      db_update('Produtos', p, { status: 'archived', notes: (p.notes ? p.notes + ' — ' : '') + 'Arquivado ao refazer a migração em ' + nowIso(), legacyKey: 'redo:' + p.legacyKey });
    });
    return list.map(function (p) { return { id: p.id, key: norm(p.name) + '|' + norm(p.store) }; });
  });
  props.deleteProperty('LEGACY_DONE:' + sheetName);
  var result = setup_migrateLegacy();
  var map = withLock(function () {
    db_reset();
    var byKey = {};
    db_filter('Produtos', function (p) { return String(p.legacyKey || '').indexOf(sheetName + ':') === 0; })
      .forEach(function (p) { byKey[norm(p.name) + '|' + norm(p.store)] = p.id; });
    var oldToNew = {};
    old.forEach(function (o) { if (byKey[o.key]) oldToNew[o.id] = byKey[o.key]; });
    db_filter('Favoritos', function (f) { return oldToNew[f.productId]; }).forEach(function (f) { db_update('Favoritos', f, { productId: oldToNew[f.productId] }); });
    db_filter('Alertas', function (a) { return oldToNew[a.productId]; }).forEach(function (a) { db_update('Alertas', a, { productId: oldToNew[a.productId] }); });
    db_all('Preferencias').forEach(function (pr) {
      var ig = (pr.ignoredProducts || []).map(function (id) { return oldToNew[id] || id; });
      db_update('Preferencias', pr, { ignoredProducts: ig });
    });
    return Object.keys(oldToNew).length;
  });
  var out = { archived: old.length, remapped: map, migration: result };
  logAction(null, 'legacy_migration_redo', out);
  Logger.log(JSON.stringify(out, null, 2));
  return out;
}


/* ======================= Stores.gs ======================= */

/**
 * Lojas: lista para todos os usuários e sugestões de novas lojas (aprovadas por curador/admin).
 * Lojas ativas entram automaticamente nas pesquisas diárias do ChatGPT (aba Lojas).
 */

function st_domain(url) {
  var m = String(url || '').toLowerCase().match(/^https?:\/\/(?:www\.)?([^\/:?#]+)/);
  return m ? m[1] : '';
}

function st_list(ctx) {
  var counts = {};
  db_filter('Produtos', cat_visibleStatus).forEach(function (p) { counts[p.store] = (counts[p.store] || 0) + 1; });
  return {
    stores: db_filter('Lojas', function (l) { return l.active; }).map(function (l) {
      return { id: l.id, name: l.name, url: l.url, country: l.country, currency: l.currency, notes: l.notes, products: counts[l.name] || 0,
        official: l.adapter === 'mercadolivre', city: l.city, state: l.state, physical: !!l.physical, addedBy: l.addedBy };
    }).sort(function (a, b) { return b.products - a.products || a.name.localeCompare(b.name, 'pt'); }),
    mine: db_filter('SugestoesLojas', function (s) { return s.userId === ctx.user.id; })
      .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).map(st_public)
  };
}

function st_public(s) {
  return { id: s.id, username: s.username, name: s.name, url: s.url, country: s.country, currency: s.currency, notes: s.notes,
    status: s.status, createdAt: s.createdAt, reviewedBy: s.reviewedBy, reviewedAt: s.reviewedAt, reviewNote: s.reviewNote,
    city: s.city, state: s.state, physical: !!s.physical };
}

function st_suggest(ctx, data) {
  sec_throttle('store:' + ctx.user.id, 30, 86400);
  var name = sec_str(data.name, 80, true, 'Nome da loja');
  var url = sec_url(data.url, false, 'Site da loja');
  var physical = data.physical === true || data.physical === 'true';
  if (!url && !physical) throw new AppError('validation', 'Informe o site da loja (ou marque como loja física).');
  var city = sec_str(data.city, 60), state = sec_str(data.state, 2).toUpperCase();
  if (physical && !city) throw new AppError('validation', 'Informe a cidade da loja física.');
  var dom = st_domain(url), n = norm(name);
  var exists = db_find('Lojas', function (l) { return norm(l.name) === n || (dom && st_domain(l.url) === dom); });
  if (exists) throw new AppError('conflict', 'Essa loja já está cadastrada: ' + exists.name + '.');
  var pending = db_find('SugestoesLojas', function (s) { return s.status === 'pending' && (norm(s.name) === n || (dom && st_domain(s.url) === dom)); });
  if (pending) throw new AppError('conflict', 'Essa loja já foi enviada e aguarda análise.');
  var direct = cfg('storesNeedApproval') !== 'true' || ctx.user.role !== 'user';
  var base = { name: name, url: url, country: (sec_str(data.country, 2) || 'BR').toUpperCase(), currency: (sec_str(data.currency, 3) || 'BRL').toUpperCase(),
    notes: sec_str(data.notes, 500), city: city, state: state, physical: physical };
  var sug = db_insert('SugestoesLojas', Object.assign({ id: db_newId('sl'), userId: ctx.user.id, username: ctx.user.username,
    status: direct ? 'approved' : 'pending', createdAt: nowIso() }, base, direct ? { reviewedBy: 'automático', reviewedAt: nowIso() } : {}));
  if (direct) {
    var l = db_insert('Lojas', Object.assign({ id: db_newId('l'), adapter: 'manual', active: true, addedBy: ctx.user.username }, base));
    db_update('SugestoesLojas', sug, { storeId: l.id });
  }
  logAction(ctx.user, direct ? 'store_add' : 'store_suggest', name);
  return { added: direct, message: direct ? 'Loja cadastrada! Ela já entra nas próximas pesquisas.' : 'Sugestão enviada. Assim que aprovada, a loja entra nas pesquisas diárias.' };
}

function st_suggestions(ctx, data) {
  auth_requireRole(ctx, 'curator');
  var stt = data && data.status;
  return db_filter('SugestoesLojas', function (s) { return !stt || s.status === stt; })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).map(st_public);
}

function st_review(ctx, data) {
  auth_requireRole(ctx, 'curator');
  return withLock(function () {
    db_reset();
    var s = db_byId('SugestoesLojas', data.id);
    if (!s || s.status !== 'pending') throw new AppError('not_found', 'Sugestão não encontrada ou já analisada.', 404);
    var patch = { status: data.approve ? 'approved' : 'rejected', reviewedBy: ctx.user.username, reviewedAt: nowIso(), reviewNote: sec_str(data.note, 500) };
    if (data.approve) {
      var name = sec_str(data.name || s.name, 80, true, 'Nome');
      var dup = db_find('Lojas', function (l) { return norm(l.name) === norm(name); });
      if (dup) { patch.storeId = dup.id; if (!dup.active) db_update('Lojas', dup, { active: true }); }
      else {
        var l = db_insert('Lojas', { id: db_newId('l'), name: name, country: s.country, currency: s.currency || 'BRL', url: s.url,
          adapter: 'manual', active: true, notes: s.notes, city: s.city, state: s.state, physical: s.physical, addedBy: s.username });
        patch.storeId = l.id;
      }
    }
    db_update('SugestoesLojas', s, patch);
    logAction(ctx.user, data.approve ? 'store_approve' : 'store_reject', s.name);
    return st_public(s);
  });
}
