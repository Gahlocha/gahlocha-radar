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
