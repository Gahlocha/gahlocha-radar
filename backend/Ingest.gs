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
