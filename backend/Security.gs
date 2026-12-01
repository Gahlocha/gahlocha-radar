/**
 * Primitivas de segurança.
 * Senhas: PBKDF2-HMAC-SHA256 com salt aleatório de 16 bytes; formato
 *   pbkdf2_sha256$<iterações>$<salt b64>$<hash b64>
 */

function AppError(code, message, status) {
  this.code = code; this.message = message; this.status = status || 400;
}
AppError.prototype = Object.create(Error.prototype);

function sec_bytes(str) { return Utilities.newBlob(String(str)).getBytes(); }

function sec_randomBytes(n) {
  var out = [];
  while (out.length < n) {
    var hex = Utilities.getUuid().replace(/-/g, '');
    // UUID v4: ignora os nibbles fixos de versão/variante (posições 12 e 16).
    hex = hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17);
    for (var i = 0; i + 1 < hex.length && out.length < n; i += 2) {
      var b = parseInt(hex.substr(i, 2), 16);
      out.push(b > 127 ? b - 256 : b);
    }
  }
  return out;
}

function sec_b64(bytes) { return Utilities.base64Encode(bytes); }
function sec_b64dec(s) { return Utilities.base64Decode(s); }

function sec_hex(bytes) {
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length < 2 ? '0' + v : v; }).join('');
}

function sec_sha256Hex(str) {
  return sec_hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str), Utilities.Charset.UTF_8));
}

function sec_pbkdf2(password, saltBytes, iterations) {
  var key = sec_bytes(password);
  var u = Utilities.computeHmacSha256Signature(saltBytes.concat([0, 0, 0, 1]), key);
  u = Array.prototype.slice.call(u);
  var t = u.slice();
  for (var i = 1; i < iterations; i++) {
    u = Utilities.computeHmacSha256Signature(u, key);
    for (var j = 0; j < t.length; j++) t[j] ^= u[j];
  }
  return t;
}

function sec_hashPassword(password) {
  var iter = parseInt(cfg('pbkdf2Iterations'), 10) || APP.PBKDF2_ITERATIONS;
  var salt = sec_randomBytes(16);
  return ['pbkdf2_sha256', iter, sec_b64(salt), sec_b64(sec_pbkdf2(password, salt, iter))].join('$');
}

function sec_verifyPassword(password, stored) {
  if (!stored) { sec_pbkdf2(password, sec_randomBytes(16), 1000); return false; } // tempo semelhante
  var p = String(stored).split('$');
  if (p.length !== 4 || p[0] !== 'pbkdf2_sha256') return false;
  var calc = sec_b64(sec_pbkdf2(password, Array.prototype.slice.call(sec_b64dec(p[2])), parseInt(p[1], 10)));
  return sec_safeEqual(calc, p[3]);
}

function sec_safeEqual(a, b) {
  a = String(a); b = String(b);
  var diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function sec_token() { return Utilities.base64EncodeWebSafe(sec_randomBytes(32)).replace(/=+$/, ''); }

/** Evita injeção de fórmulas na planilha. */
function sec_cellSafe(s) { return /^[=+\-@\t\r]/.test(s) ? "'" + s : s; }

function sec_str(v, max, required, label) {
  var s = v === undefined || v === null ? '' : String(v).trim();
  if (required && !s) throw new AppError('validation', (label || 'Campo') + ' é obrigatório.');
  if (s.length > (max || 500)) throw new AppError('validation', (label || 'Campo') + ' muito longo.');
  return s;
}

function sec_url(v, required, label) {
  var s = sec_str(v, 2000, required, label);
  if (!s) return '';
  if (!/^https?:\/\/[^\s<>"']+$/i.test(s)) throw new AppError('validation', (label || 'Link') + ' inválido (use http/https).');
  return s;
}

function sec_num(v, label) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(String(v).replace(',', '.'));
  if (isNaN(n) || n < 0 || n > 1e8) throw new AppError('validation', (label || 'Valor') + ' inválido.');
  return Math.round(n * 100) / 100;
}

function sec_passwordPolicy(pw) {
  pw = String(pw || '');
  if (pw.length < 8) throw new AppError('validation', 'A senha deve ter pelo menos 8 caracteres.');
  if (pw.length > 128) throw new AppError('validation', 'Senha muito longa.');
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw new AppError('validation', 'Use letras e números na senha.');
  return pw;
}

/** Limite simples de frequência por chave (CacheService). */
function sec_throttle(key, max, seconds) {
  var cache = CacheService.getScriptCache();
  var k = 'thr:' + key;
  var n = parseInt(cache.get(k) || '0', 10) + 1;
  cache.put(k, String(n), seconds);
  if (n > max) throw new AppError('rate_limited', 'Muitas tentativas. Aguarde alguns minutos.', 429);
}

/** Foto enviada do aparelho: data URL pequena (já reduzida no navegador), guardada na própria planilha. */
function sec_imageData(v) {
  var s = String(v || '');
  if (s.length > 40000) throw new AppError('validation', 'Foto muito grande. Tente outra imagem.');
  if (!/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+\/=]+$/.test(s)) throw new AppError('validation', 'Arquivo de imagem inválido.');
  return s;
}

function sec_image(v, required) {
  var s = String(v || '').trim();
  if (/^data:/i.test(s)) return sec_imageData(s);
  return sec_url(s, required, 'Foto');
}
