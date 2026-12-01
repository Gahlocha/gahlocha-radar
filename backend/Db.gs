/**
 * Camada de acesso ao Google Sheets.
 * - Cada aba é uma tabela; linha 1 = cabeçalhos.
 * - Colunas desconhecidas (dados antigos) são preservadas: nunca sobrescrevemos o que não conhecemos.
 * - Nenhuma função aqui exclui linhas. Registros são arquivados por status.
 */

var _DB_CACHE = {};
var _SS = null;

function db_ss() {
  if (_SS) return _SS;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  _SS = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!_SS) throw new AppError('config', 'Planilha não configurada (defina SPREADSHEET_ID).');
  return _SS;
}

function db_reset() { _DB_CACHE = {}; _SS = null; }

/** Garante que a aba existe e possui todos os cabeçalhos do esquema (acrescenta à direita). */
function db_ensureSheet(name) {
  var schema = SCHEMA[name];
  var ss = db_ss();
  var sh = ss.getSheetByName(name);
  var wanted = Object.keys(schema);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, wanted.length).setValues([wanted]);
    sh.setFrozenRows(1);
    return sh;
  }
  var lastCol = sh.getLastColumn();
  var headers = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  var missing = wanted.filter(function (h) { return headers.indexOf(h) < 0; });
  if (missing.length) {
    sh.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
  }
  delete _DB_CACHE[name];
  return sh;
}

function db_table(name) {
  if (_DB_CACHE[name]) return _DB_CACHE[name];
  var sh = db_ss().getSheetByName(name) || db_ensureSheet(name);
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  var values = lastRow && lastCol ? sh.getRange(1, 1, lastRow, lastCol).getValues() : [[]];
  var headers = (values[0] || []).map(String);
  var types = SCHEMA[name] || {};
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var raw = values[i], o = { _r: i + 1, _raw: raw };
    var empty = true;
    for (var c = 0; c < headers.length; c++) {
      var h = headers[c];
      if (!h) continue;
      if (raw[c] !== '' && raw[c] !== null) empty = false;
      if (types[h]) o[h] = db_decode(raw[c], types[h]);
    }
    if (!empty) rows.push(o);
  }
  var t = { name: name, sheet: sh, headers: headers, rows: rows };
  _DB_CACHE[name] = t;
  return t;
}

function db_all(name) { return db_table(name).rows; }

function db_find(name, pred) {
  var rows = db_table(name).rows;
  for (var i = 0; i < rows.length; i++) if (pred(rows[i])) return rows[i];
  return null;
}

function db_filter(name, pred) { return db_table(name).rows.filter(pred); }

function db_byId(name, id) { return id ? db_find(name, function (r) { return r.id === id; }) : null; }

function db_rowArray(t, obj, base) {
  var types = SCHEMA[t.name] || {};
  var arr = base ? base.slice() : t.headers.map(function () { return ''; });
  while (arr.length < t.headers.length) arr.push('');
  // Valores lidos voltam sem o apóstrofo de escape: reaplica antes de regravar a linha.
  for (var i = 0; i < arr.length; i++) if (typeof arr[i] === 'string') arr[i] = sec_cellSafe(arr[i]);
  for (var c = 0; c < t.headers.length; c++) {
    var h = t.headers[c];
    if (types[h] && Object.prototype.hasOwnProperty.call(obj, h)) arr[c] = db_encode(obj[h], types[h]);
  }
  return arr;
}

function db_insert(name, obj) { return db_insertMany(name, [obj])[0]; }

function db_insertMany(name, objs) {
  if (!objs.length) return [];
  var t = db_table(name);
  var start = t.sheet.getLastRow() + 1;
  var arrs = objs.map(function (o) { return db_rowArray(t, o); });
  t.sheet.getRange(start, 1, arrs.length, t.headers.length).setValues(arrs);
  var types = SCHEMA[name];
  return objs.map(function (o, i) {
    var row = { _r: start + i, _raw: arrs[i] };
    Object.keys(types).forEach(function (k) { row[k] = db_decode(arrs[i][t.headers.indexOf(k)], types[k]); });
    t.rows.push(row);
    return row;
  });
}

function db_update(name, row, patch) {
  var t = db_table(name);
  var arr = db_rowArray(t, patch, row._raw);
  t.sheet.getRange(row._r, 1, 1, t.headers.length).setValues([arr]);
  row._raw = arr;
  var types = SCHEMA[name];
  Object.keys(patch).forEach(function (k) { if (types[k]) row[k] = db_decode(db_encode(patch[k], types[k]), types[k]); });
  return row;
}

function db_encode(v, type) {
  if (v === undefined || v === null) return '';
  switch (type) {
    case 'n': return v === '' || isNaN(Number(v)) ? '' : Number(v);
    case 'b': return v === true || v === 'true' || v === 'TRUE' || v === 1;
    case 'j': return JSON.stringify(v);
    case 'd': return v instanceof Date ? v.toISOString() : String(v);
    default: return sec_cellSafe(String(v));
  }
}

function db_decode(v, type) {
  switch (type) {
    case 'n': return v === '' || v === null || isNaN(Number(v)) ? null : Number(v);
    case 'b': return v === true || v === 'TRUE' || v === 'true' || v === 1;
    case 'j':
      if (v === '' || v === null) return null;
      try { return JSON.parse(v); } catch (e) { return null; }
    case 'd': return v instanceof Date ? v.toISOString() : (v === null ? '' : String(v));
    default: return v === null || v === undefined ? '' : String(v);
  }
}

function db_newId(prefix) {
  return prefix + '_' + Date.now().toString(36) + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

function nowIso() { return new Date().toISOString(); }

function cfg(key) {
  var row = db_find('Config', function (r) { return r.key === key; });
  if (row && row.value !== '') return row.value;
  return DEFAULT_CONFIG[key] !== undefined ? DEFAULT_CONFIG[key] : '';
}

function cfgSet(key, value) {
  var row = db_find('Config', function (r) { return r.key === key; });
  if (row) db_update('Config', row, { value: String(value) });
  else db_insert('Config', { key: key, value: String(value) });
}

function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function logAction(user, action, detail) {
  try {
    db_insert('Logs', {
      at: nowIso(), userId: user ? user.id : '', username: user ? user.username : 'sistema',
      action: action, detail: typeof detail === 'string' ? detail : JSON.stringify(detail || '')
    });
  } catch (e) { /* log nunca derruba a operação */ }
}
