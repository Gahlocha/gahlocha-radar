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
function int_refreshMercadoLivre() {
  db_reset();
  var stores = {};
  db_filter('Lojas', function (l) { return l.active && l.adapter === 'mercadolivre'; }).forEach(function (l) { stores[l.name] = 1; });
  var token = PropertiesService.getScriptProperties().getProperty('ML_ACCESS_TOKEN');
  var items = [], errors = 0;
  db_filter('Produtos', function (p) { return (p.status === 'active' || p.status === 'watching') && stores[p.store] && int_mlItemId(p.url); })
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
  var stats = items.length ? ing_batch(items, 'mercadolivre', null) : { received: 0 };
  stats.httpErrors = errors;
  return stats;
}

function int_installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'int_refreshMercadoLivre') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('int_refreshMercadoLivre').timeBased().everyDays(1).atHour(9).create();
}
