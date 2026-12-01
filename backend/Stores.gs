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
