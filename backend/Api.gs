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
