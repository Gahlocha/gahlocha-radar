/**
 * Fila de automação via Google Sheets (aba Fila_Automacao).
 *
 * O ChatGPT (conector do Google Drive) acrescenta linhas:
 *   batchId | createdAt | payload | status | processedAt | result | finalize | notes
 * com status "pending" e payload JSON: {"items":[...]} (ou a lista diretamente).
 *
 * Um gatilho a cada 5 minutos chama aq_processTrigger(), que:
 *  - usa tryLock (nunca roda em paralelo com outra execução nem com escritas do Radar);
 *  - processa os lotes em ordem de createdAt, reutilizando ing_batchCore();
 *  - marca processing → completed | error, gravando resultado e motivos de rejeição;
 *  - recupera lotes presos em "processing" (execução interrompida) sem duplicar observações
 *    (o checkedAt de cada item é determinístico e ing_record ignora observações já registradas);
 *  - gera o relatório quando um lote com finalize=true termina e não há lotes anteriores pendentes.
 * Só escreve nas colunas status, processedAt, result e notes, localizando a linha pelo batchId.
 */

var AQ_SHEET = 'Fila_Automacao';
var AQ_MAX_ITEMS = 500;
var AQ_MAX_PAYLOAD = 49000;        // limite de 50.000 caracteres por célula no Sheets
var AQ_STALE_MINUTES = 15;          // "processing" mais antigo que isso é considerado interrompido
var AQ_TIME_BUDGET_MS = 270000;     // 4,5 min (execução máxima do Apps Script: 6 min)

function aq_rows() {
  delete _DB_CACHE[AQ_SHEET];
  return db_all(AQ_SHEET).filter(function (r) { return r.batchId || r.payload; });
}

/** Atualiza apenas as colunas indicadas, relocalizando a linha pelo batchId (a planilha pode ter mudado). */
function aq_patch(batchId, rowHint, patch) {
  var t = db_table(AQ_SHEET);
  var sh = t.sheet;
  var colOf = function (h) { return t.headers.indexOf(h) + 1; };
  var row = rowHint;
  var idCol = colOf('batchId');
  if (!row || String(sh.getRange(row, idCol).getValue()) !== String(batchId)) {
    var last = sh.getLastRow();
    var ids = last > 1 ? sh.getRange(2, idCol, last - 1, 1).getValues() : [];
    row = 0;
    for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(batchId)) { row = i + 2; break; }
    if (!row) return false;
  }
  Object.keys(patch).forEach(function (k) {
    var c = colOf(k);
    if (c > 0) sh.getRange(row, c).setValue(db_encode(patch[k], SCHEMA[AQ_SHEET][k]));
  });
  delete _DB_CACHE[AQ_SHEET];
  return true;
}

function aq_parse(r) {
  var raw = String(r.payload || '').trim();
  if (!raw) throw new AppError('validation', 'payload vazio');
  if (raw.length > AQ_MAX_PAYLOAD) throw new AppError('validation', 'payload acima de ' + AQ_MAX_PAYLOAD + ' caracteres: divida em mais lotes');
  var data;
  try { data = JSON.parse(raw); } catch (e) { throw new AppError('validation', 'JSON inválido: ' + String(e.message || e).slice(0, 120)); }
  var items = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : null);
  if (!items) throw new AppError('validation', 'payload deve ser {"items":[...]} ou uma lista');
  if (!items.length) throw new AppError('validation', 'lote sem itens');
  if (items.length > AQ_MAX_ITEMS) throw new AppError('validation', 'máximo de ' + AQ_MAX_ITEMS + ' itens por lote');
  items.forEach(function (it, i) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw new AppError('validation', 'item ' + (i + 1) + ' não é um objeto');
  });
  return { items: items, finalize: !!(data && !Array.isArray(data) && data.finalize) };
}

function aq_isPendingLike(r, now) {
  var st = String(r.status || '').toLowerCase().trim();
  if (st === 'pending' || st === '') return !!String(r.payload || '').trim();
  if (st === 'processing') return !r.processedAt || (now - new Date(r.processedAt)) > AQ_STALE_MINUTES * 60000;
  return false;
}

function aq_sortKey(r) { return String(r.createdAt || '') + '|' + String(r._r).padStart(7, '0'); }

/**
 * Processa a fila. Retorna estatísticas. opts: { budgetMs, source }.
 * Seguro para chamar a qualquer momento: se outra execução estiver ativa, retorna {busy:true}.
 */
function aq_process(opts) {
  opts = opts || {};
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { busy: true, message: 'Outra execução está em andamento. Tente em instantes.' };
  var started = Date.now();
  var out = { batches: 0, completed: 0, errors: 0, duplicates: 0, items: 0, created: 0, updated: 0, unchanged: 0, rejected: 0, report: false, remaining: 0 };
  try {
    db_reset();
    db_ensureSheet(AQ_SHEET);
    var props = PropertiesService.getScriptProperties();
    props.setProperty('AQ_LAST_TICK', nowIso());
    var now = new Date();
    var rows = aq_rows();
    var doneIds = {};
    rows.forEach(function (r) { if (String(r.status).toLowerCase() === 'completed' && r.batchId) doneIds[r.batchId] = r; });
    var queue = rows.filter(function (r) { return aq_isPendingLike(r, now); }).sort(function (a, b) { return aq_sortKey(a).localeCompare(aq_sortKey(b)); });
    var seenInRun = {};
    var finalizeAfter = null;
    for (var i = 0; i < queue.length; i++) {
      if (Date.now() - started > (opts.budgetMs || AQ_TIME_BUDGET_MS)) { out.remaining = queue.length - i; break; }
      var r = queue[i];
      var batchId = String(r.batchId || '').trim();
      if (!batchId) {
        batchId = 'auto-' + Utilities.formatDate(new Date(), tz(), 'yyyyMMdd-HHmmss') + '-' + r._r;
        db_table(AQ_SHEET).sheet.getRange(r._r, db_table(AQ_SHEET).headers.indexOf('batchId') + 1).setValue(batchId);
      }
      // Lote repetido (mesmo batchId já concluído ou repetido nesta rodada): não reprocessa.
      if ((doneIds[batchId] && doneIds[batchId]._r !== r._r) || seenInRun[batchId]) {
        aq_patch(batchId, r._r, { status: 'completed', processedAt: nowIso(), result: JSON.stringify({ duplicateOf: batchId, note: 'batchId já processado; ignorado' }) });
        out.duplicates++;
        continue;
      }
      seenInRun[batchId] = true;
      var createdAt = r.createdAt && !isNaN(new Date(r.createdAt)) ? new Date(r.createdAt).toISOString() : '';
      if (!createdAt) { createdAt = nowIso(); aq_patch(batchId, r._r, { createdAt: createdAt }); }
      var attempt = String(r.status).toLowerCase() === 'processing' ? ' (retomado após interrupção)' : '';
      aq_patch(batchId, r._r, { status: 'processing', processedAt: nowIso(), notes: String(r.notes || '').replace(/\s*\[radar:[^\]]*\]$/, '') + ' [radar: processando' + attempt + ']' });
      out.batches++;
      try {
        var parsed = aq_parse(r);
        // checkedAt determinístico: o do item ou o createdAt do lote (garante idempotência no reprocessamento).
        var stats = ing_batchCore(parsed.items, 'automacao', null, { label: batchId, defaults: { checkedAt: createdAt } });
        var finalize = parsed.finalize || r.finalize === true;
        var result = { received: stats.received, created: stats.created, updated: stats.updated, unchanged: stats.unchanged,
          duplicate: stats.duplicate, rejected: stats.rejected, rejections: stats.rejections.slice(0, 60), runId: stats.runId, finalize: finalize };
        aq_patch(batchId, r._r, { status: 'completed', processedAt: nowIso(), result: JSON.stringify(result).slice(0, 45000),
          notes: String(r.notes || '').replace(/\s*\[radar:[^\]]*\]$/, '') + ' [radar: ok]' });
        out.completed++; out.items += stats.received; out.created += stats.created; out.updated += stats.updated;
        out.unchanged += stats.unchanged + stats.duplicate; out.rejected += stats.rejected;
        if (finalize) finalizeAfter = createdAt;
      } catch (e) {
        aq_patch(batchId, r._r, { status: 'error', processedAt: nowIso(), result: JSON.stringify({ error: String(e && e.message || e).slice(0, 500) }),
          notes: String(r.notes || '').replace(/\s*\[radar:[^\]]*\]$/, '') + ' [radar: erro]' });
        out.errors++;
        logAction(null, 'auto_queue_error', batchId + ': ' + (e && e.message || e));
      }
    }
    // Relatório: só quando não restar lote anterior (ou igual) ao lote finalizador ainda pendente.
    if (finalizeAfter) {
      var stillBefore = aq_rows().some(function (x) { return aq_isPendingLike(x, new Date(0 + Date.now())) && String(x.createdAt || '') <= finalizeAfter; });
      if (!stillBefore) {
        rep_buildAndStoreUnlocked();
        out.report = true;
      } else props.setProperty('AQ_FINALIZE_PENDING', finalizeAfter);
    } else if (props.getProperty('AQ_FINALIZE_PENDING')) {
      var f = props.getProperty('AQ_FINALIZE_PENDING');
      if (!aq_rows().some(function (x) { return aq_isPendingLike(x, new Date()) && String(x.createdAt || '') <= f; })) {
        rep_buildAndStoreUnlocked(); out.report = true; props.deleteProperty('AQ_FINALIZE_PENDING');
      }
    }
    props.setProperty('AQ_LAST_RESULT', JSON.stringify(Object.assign({ at: nowIso(), source: opts.source || 'gatilho' }, out)));
    if (out.batches) logAction(null, 'auto_queue', out);
    return out;
  } finally {
    lock.releaseLock();
  }
}

/** Handler do gatilho de 5 minutos. */
function aq_processTrigger() {
  if (cfg('autoQueueEnabled') === 'false') return { disabled: true };
  return aq_process({ source: 'gatilho' });
}

/** Instala (uma única vez) o gatilho de 5 minutos. Idempotente: remove duplicados. */
function aq_installTrigger() {
  var found = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'aq_processTrigger'; });
  for (var i = 1; i < found.length; i++) ScriptApp.deleteTrigger(found[i]);
  if (!found.length) ScriptApp.newTrigger('aq_processTrigger').timeBased().everyMinutes(5).create();
  return { everyMinutes: 5, installed: true };
}

/** Reabre lotes com erro (ou os informados) para nova tentativa. */
function aq_retry(batchIds) {
  return withLock(function () {
    db_reset();
    var set = null;
    if (batchIds && batchIds.length) { set = {}; batchIds.forEach(function (b) { set[b] = 1; }); }
    var n = 0;
    aq_rows().forEach(function (r) {
      if (String(r.status).toLowerCase() !== 'error' || (set && !set[r.batchId])) return;
      aq_patch(r.batchId, r._r, { status: 'pending', notes: String(r.notes || '').replace(/\s*\[radar:[^\]]*\]$/, '') + ' [radar: reenviado para nova tentativa]' });
      n++;
    });
    return { reopened: n };
  });
}

function aq_parseResult(r) { try { return JSON.parse(r.result || '{}'); } catch (e) { return {}; } }

/** Painel Admin → Automação. */
function aq_status() {
  db_reset();
  db_ensureSheet(AQ_SHEET);
  var rows = aq_rows();
  var now = new Date();
  var props = PropertiesService.getScriptProperties();
  var lastTick = props.getProperty('AQ_LAST_TICK') || '';
  var trigger = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'aq_processTrigger'; });
  var counts = { pending: 0, processing: 0, completed: 0, error: 0 };
  var totals = { created: 0, updated: 0, rejected: 0, unchanged: 0 };
  var reasons = {};
  var weekAgo = new Date(now - 7 * 86400000).toISOString();
  rows.forEach(function (r) {
    var st = String(r.status || 'pending').toLowerCase();
    if (aq_isPendingLike(r, now) && st !== 'processing') counts.pending++;
    else if (counts[st] !== undefined) counts[st]++;
    if (st === 'completed' && String(r.processedAt) >= weekAgo) {
      var res = aq_parseResult(r);
      totals.created += res.created || 0; totals.updated += res.updated || 0; totals.rejected += res.rejected || 0;
      totals.unchanged += (res.unchanged || 0) + (res.duplicate || 0);
      (res.rejections || []).forEach(function (x) { var k = String(x.reason || '').replace(/".*"/, '"…"').slice(0, 120); reasons[k] = (reasons[k] || 0) + 1; });
    }
  });
  var lastReceived = rows.reduce(function (m, r) { return String(r.createdAt) > m ? String(r.createdAt) : m; }, '');
  var lastProcessed = rows.reduce(function (m, r) { return String(r.processedAt) > m ? String(r.processedAt) : m; }, '');
  var recentErrors = rows.filter(function (r) { return String(r.status).toLowerCase() === 'error'; });
  var tickAgeMin = lastTick ? (now - new Date(lastTick)) / 60000 : Infinity;
  var health = !trigger ? 'off' : (!lastTick ? 'waiting' : (tickAgeMin > 15 ? 'stale' : (recentErrors.length ? 'warn' : 'ok')));
  return {
    health: health, triggerInstalled: trigger, enabled: cfg('autoQueueEnabled') !== 'false',
    lastTick: lastTick, nextRun: lastTick ? new Date(new Date(lastTick).getTime() + 5 * 60000).toISOString() : '',
    lastReceived: lastReceived, lastProcessed: lastProcessed, counts: counts, totals7d: totals,
    reasons: Object.keys(reasons).map(function (k) { return { reason: k, count: reasons[k] }; }).sort(function (a, b) { return b.count - a.count; }).slice(0, 20),
    lastResult: (function () { try { return JSON.parse(props.getProperty('AQ_LAST_RESULT') || 'null'); } catch (e) { return null; } })(),
    batches: rows.slice().sort(function (a, b) { return aq_sortKey(b).localeCompare(aq_sortKey(a)); }).slice(0, 30).map(function (r) {
      var res = aq_parseResult(r);
      return { batchId: r.batchId, createdAt: r.createdAt, status: r.status || 'pending', processedAt: r.processedAt, finalize: r.finalize,
        items: res.received || null, created: res.created || 0, updated: res.updated || 0, rejected: res.rejected || 0, error: res.error || '',
        rejections: (res.rejections || []).slice(0, 10) };
    })
  };
}
