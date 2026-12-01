/**
 * Emulador mínimo do Google Apps Script para desenvolvimento e testes locais.
 * Carrega backend/*.gs num contexto isolado com SpreadsheetApp, Utilities, CacheService etc. em memória.
 * Não é usado em produção.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const toSigned = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const toBuf = (v) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(Array.from(v, (b) => b & 255)));

class Range {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sheet.data[this.r - 1 + i] || [];
      const vals = [];
      for (let j = 0; j < this.nc; j++) { const v = row[this.c - 1 + j]; vals.push(v === undefined ? '' : v); }
      out.push(vals);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((r) => r.length !== this.nc)) throw new Error('Range size mismatch');
    vals.forEach((row, i) => {
      const target = (this.sheet.data[this.r - 1 + i] = this.sheet.data[this.r - 1 + i] || []);
      row.forEach((v, j) => {
        if (typeof v === 'string' && /^[=+@]/.test(v)) throw new Error('Fórmula gravada sem escape: ' + v);
        if (typeof v === 'string' && v.startsWith("'")) v = v.slice(1); // comportamento do Sheets
        target[this.c - 1 + j] = v;
      });
    });
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
}

class Sheet {
  constructor(name) { this.name = name; this.data = []; }
  getName() { return this.name; }
  setName(n) { this.name = n; return this; }
  getLastRow() { let n = this.data.length; while (n && !(this.data[n - 1] || []).some((v) => v !== '' && v !== undefined)) n--; return n; }
  getLastColumn() { return this.data.reduce((m, r) => { let n = (r || []).length; while (n && (r[n - 1] === '' || r[n - 1] === undefined)) n--; return Math.max(m, n); }, 0); }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  appendRow(row) { this.data[this.getLastRow()] = row.slice(); return this; }
  setFrozenRows() { return this; }
}

class Spreadsheet {
  constructor() { this.sheets = []; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets.slice(); }
}

function createRuntime(opts = {}) {
  const ss = opts.spreadsheet || new Spreadsheet();
  const props = Object.assign({}, opts.properties || {});
  let cache = {};
  const mails = [];
  const triggers = [];
  const fetchMock = opts.fetch || ((url) => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ rates: { BRL: 5.5 }, time_last_update_utc: new Date().toUTCString() }) }));
  let clockOffset = 0;
  const lockState = { held: false };
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(RealDate.now() + clockOffset); else super(...a); }
    static now() { return RealDate.now() + clockOffset; }
  }

  const ctx = {
    console, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, isNaN, parseInt, parseFloat, encodeURIComponent, Infinity,
    Date: FakeDate,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: (k) => { delete props[k]; }
    }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => { const e = cache[k]; return e && e.exp > FakeDate.now() ? e.v : null; },
      put: (k, v, s = 600) => { cache[k] = { v: String(v), exp: FakeDate.now() + s * 1000 }; },
      remove: (k) => { delete cache[k]; }
    }) },
    LockService: { getScriptLock: () => ({
      waitLock() { if (lockState.held && !opts.reentrantLock) throw new Error('Lock timeout (já ocupado)'); lockState.held = true; },
      tryLock() { if (lockState.held) return false; lockState.held = true; return true; },
      releaseLock() { lockState.held = false; },
      hasLock() { return lockState.held; } }) },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Logger: { log: () => {} },
    MailApp: { sendEmail: (to, subject, body) => mails.push({ to, subject, body }) },
    UrlFetchApp: { fetch: (url, o) => fetchMock(url, o) },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => { const t = { fn, getHandlerFunction: () => fn }; const b = { timeBased: () => b, everyDays: () => b, atHour: (h) => { t.hour = h; return b; }, everyMinutes: (m) => { t.minutes = m; return b; }, create: () => { triggers.push(t); return t; } }; return b; }
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ content: s, setMimeType() { return this; }, getContent() { return s; } }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      getUuid: () => crypto.randomUUID(),
      newBlob: (s) => ({ getBytes: () => toSigned(Buffer.from(String(s), 'utf8')) }),
      computeDigest: (alg, v) => toSigned(crypto.createHash(alg).update(toBuf(v)).digest()),
      computeHmacSha256Signature: (v, k) => toSigned(crypto.createHmac('sha256', toBuf(k)).update(toBuf(v)).digest()),
      base64Encode: (b) => toBuf(b).toString('base64'),
      base64EncodeWebSafe: (b) => toBuf(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64Decode: (s) => toSigned(Buffer.from(s, 'base64')),
      formatDate: (d, tz, fmt) => {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
          .formatToParts(d).map((x) => [x.type, x.value]));
        return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour === '24' ? '00' : p.hour).replace('mm', p.minute);
      }
    }
  };
  vm.createContext(ctx);
  const dir = path.join(__dirname, '..', 'backend');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort();
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });

  return {
    ctx, ss, props, mails, triggers,
    /** Executa uma chamada como se fosse um POST ao Web App. */
    call(action, data, token, key) {
      const out = ctx.doPost({ postData: { contents: JSON.stringify({ action, data, token, key }) } });
      return JSON.parse(out.getContent());
    },
    clearCache() { cache = {}; },
    lockState,
    advance(ms) { clockOffset += ms; },
    sheet(name) { return ss.getSheetByName(name); }
  };
}

module.exports = { createRuntime, Spreadsheet };
