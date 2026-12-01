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
