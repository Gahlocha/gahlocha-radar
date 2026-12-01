/**
 * Solicitações de monitoramento e painel administrativo.
 */

/* ---------- Solicitações (qualquer usuário ativo) ---------- */

function req_create(ctx, data) {
  sec_throttle('req:' + ctx.user.id, 30, 3600);
  var name = sec_str(data.name, 200, true, 'Nome');
  var blocked = ing_blockedTerm([name, data.model, data.notes].join(' '));
  if (blocked) throw new AppError('validation', 'Item fora do escopo do Radar (apenas acessórios não funcionais, proteção, transporte, vestuário e filmagem).');
  var category = ing_matchCategory(data.category);
  if (!category) throw new AppError('validation', 'Escolha uma categoria válida.');
  var r = db_insert('Solicitacoes', {
    id: db_newId('q'), userId: ctx.user.id, username: ctx.user.username, name: name, brand: sec_str(data.brand, 80),
    model: sec_str(data.model, 120), category: category, url: sec_url(data.url, false, 'Link de referência'),
    image: sec_url(data.image, false, 'Foto'), targetPrice: sec_num(data.targetPrice, 'Preço desejado'),
    notes: sec_str(data.notes, 1000, false, 'Observações'), status: 'pending', createdAt: nowIso()
  });
  logAction(ctx.user, 'request_create', name);
  return { id: r.id, message: 'Solicitação enviada para análise.' };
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
    var patch = { status: data.approve ? 'approved' : 'rejected', reviewedBy: ctx.user.username, reviewedAt: nowIso(),
      reviewNote: sec_str(data.note, 500) };
    if (data.approve) {
      var url = r.url || '';
      var existing = url ? db_find('Produtos', function (p) { return p.urlKey === ing_urlKey(url) && p.status !== 'merged'; }) : null;
      if (existing) patch.productId = existing.id;
      else {
        var p = db_insert('Produtos', {
          id: db_newId('p'), name: r.name, brand: r.brand, model: r.model, category: r.category, store: sec_str(data.store, 80) || 'A definir',
          url: url, urlKey: ing_urlKey(url), image: r.image, currency: 'BRL', price: null, priceBRL: null, available: false,
          groupKey: ing_groupKey(r.brand, r.model), status: 'watching', source: 'solicitacao', notes: r.notes,
          targetPrice: r.targetPrice, firstSeenAt: nowIso(), createdAt: nowIso(), updatedAt: nowIso()
        });
        ing_brandEnsure(r.brand);
        patch.productId = p.id;
        if (r.targetPrice) db_insert('Alertas', { id: db_newId('a'), userId: r.userId, productId: p.id, targetPrice: r.targetPrice, active: true, createdAt: nowIso() });
      }
    }
    db_update('Solicitacoes', r, patch);
    logAction(ctx.user, data.approve ? 'request_approve' : 'request_reject', r.name);
    return req_public(r);
  });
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
      url: sec_url(d.url, false, 'Site'), adapter: sec_str(d.adapter, 30) || 'manual', active: d.active !== false, notes: sec_str(d.notes, 500) };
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
  'allowSelfServiceReset', 'dailyDiscoveryTarget', 'queueHours', 'autoQueueEnabled', 'suspiciousDropPct', 'blockedTerms', 'fxFallbackApi'];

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
