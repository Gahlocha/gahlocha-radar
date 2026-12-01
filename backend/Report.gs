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
