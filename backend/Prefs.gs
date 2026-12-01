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
