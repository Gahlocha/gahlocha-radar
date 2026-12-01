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
