/**
 * Autenticação, sessões e redefinição de senha.
 * Tokens de sessão são aleatórios (256 bits); apenas o SHA-256 do token é guardado na planilha.
 */

function auth_publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, email: u.email, role: u.role, status: u.status,
    mustChangePassword: !!u.mustChangePassword, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt };
}

function auth_userKey(username) { return String(username || '').trim().toLowerCase(); }

function auth_findUser(username) {
  var key = auth_userKey(username);
  return key ? db_find('Usuarios', function (u) { return u.usernameKey === key; }) : null;
}

function auth_validUsername(username) {
  var u = sec_str(username, 30, true, 'Usuário');
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(u)) throw new AppError('validation', 'Usuário deve ter 3–30 caracteres: letras, números, ponto, hífen ou sublinhado.');
  return u;
}

function auth_register(data) {
  sec_throttle('register', 30, 3600);
  var username = auth_validUsername(data.username);
  var name = sec_str(data.name, 80, true, 'Nome');
  var email = sec_str(data.email, 120, false, 'E-mail');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('validation', 'E-mail inválido.');
  var pw = sec_passwordPolicy(data.password);
  return withLock(function () {
    db_reset();
    if (auth_findUser(username)) throw new AppError('conflict', 'Este usuário já existe ou aguarda aprovação.');
    var u = db_insert('Usuarios', {
      id: db_newId('u'), username: username, usernameKey: auth_userKey(username), name: name, email: email,
      role: 'user', status: 'pending', passwordHash: sec_hashPassword(pw), mustChangePassword: false,
      failedCount: 0, createdAt: nowIso()
    });
    logAction(u, 'register_request', username);
    return { message: 'Solicitação enviada. Um administrador precisa aprovar seu acesso.' };
  });
}

function auth_login(data) {
  var username = sec_str(data.username, 60, true, 'Usuário');
  var password = sec_str(data.password, 128, true, 'Senha');
  var key = auth_userKey(username);
  sec_throttle('login:' + key, 20, 900);   // teto por usuário (mesmo inexistente)
  sec_throttle('login:all', 300, 600);     // teto global contra varredura

  var generic = new AppError('auth', 'Usuário ou senha inválidos.', 401);
  var u = auth_findUser(username);
  var now = new Date();
  if (u && u.lockedUntil && new Date(u.lockedUntil) > now) {
    throw new AppError('locked', 'Conta temporariamente bloqueada por tentativas excessivas. Tente mais tarde.', 429);
  }
  var ok = sec_verifyPassword(password, u ? u.passwordHash : '');
  if (!u) throw generic;
  if (!ok) {
    var fails = (u.failedCount || 0) + 1;
    var patch = { failedCount: fails };
    if (fails >= APP.MAX_LOGIN_FAILS) {
      patch.lockedUntil = new Date(now.getTime() + APP.LOCK_MINUTES * 60000).toISOString();
      patch.failedCount = 0;
      logAction(u, 'login_locked', 'Bloqueio temporário após ' + fails + ' falhas');
    }
    db_update('Usuarios', u, patch);
    throw generic;
  }
  if (u.status === 'pending') throw new AppError('pending', 'Seu cadastro ainda aguarda aprovação do administrador.', 403);
  if (u.status === 'blocked') throw new AppError('blocked', 'Seu acesso está bloqueado. Fale com o administrador.', 403);

  var token = sec_token();
  var hours = parseInt(cfg('sessionHours'), 10) || APP.SESSION_HOURS_DEFAULT;
  var sess = db_insert('Sessoes', {
    id: db_newId('s'), tokenHash: sec_sha256Hex(token), userId: u.id, createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + hours * 3600000).toISOString(), lastSeenAt: now.toISOString(),
    revoked: false, agent: sec_str(data.agent, 200).slice(0, 200)
  });
  db_update('Usuarios', u, { failedCount: 0, lockedUntil: '', lastLoginAt: now.toISOString() });
  logAction(u, 'login', '');
  return { token: token, expiresAt: sess.expiresAt, user: auth_publicUser(u) };
}

/** Retorna {user, session} ou lança erro 401. */
function auth_requireSession(token) {
  if (!token || typeof token !== 'string' || token.length < 20) throw new AppError('auth', 'Sessão inválida. Entre novamente.', 401);
  var th = sec_sha256Hex(token);
  var s = db_find('Sessoes', function (r) { return r.tokenHash === th; });
  var now = new Date();
  if (!s || s.revoked || new Date(s.expiresAt) <= now) throw new AppError('auth', 'Sessão expirada. Entre novamente.', 401);
  var u = db_byId('Usuarios', s.userId);
  if (!u || u.status !== 'active') throw new AppError('auth', 'Acesso não autorizado.', 401);
  if (!s.lastSeenAt || now - new Date(s.lastSeenAt) > 3600000) db_update('Sessoes', s, { lastSeenAt: now.toISOString() });
  return { user: u, session: s };
}

function auth_logout(ctx) {
  db_update('Sessoes', ctx.session, { revoked: true });
  logAction(ctx.user, 'logout', '');
  return { ok: true };
}

function auth_revokeUserSessions(userId, exceptId) {
  db_filter('Sessoes', function (s) { return s.userId === userId && !s.revoked && s.id !== exceptId; })
    .forEach(function (s) { db_update('Sessoes', s, { revoked: true }); });
}

function auth_changePassword(ctx, data) {
  if (!sec_verifyPassword(String(data.current || ''), ctx.user.passwordHash)) throw new AppError('auth', 'Senha atual incorreta.', 400);
  var pw = sec_passwordPolicy(data.newPassword);
  db_update('Usuarios', ctx.user, { passwordHash: sec_hashPassword(pw), mustChangePassword: false });
  auth_revokeUserSessions(ctx.user.id, ctx.session.id);
  logAction(ctx.user, 'password_change', '');
  return { ok: true };
}

/** Pedido de redefinição: resposta sempre genérica (não revela se o usuário existe). */
function auth_requestReset(data) {
  sec_throttle('reset:' + auth_userKey(data.username), 3, 3600);
  sec_throttle('reset:all', 60, 3600);
  var msg = { message: 'Se o usuário existir, o administrador foi notificado' +
    (cfg('allowSelfServiceReset') === 'true' ? ' e um código foi enviado ao e-mail cadastrado.' : '. Peça a ele seu código de redefinição.') };
  var u = auth_findUser(data.username);
  if (!u || u.status !== 'active') return msg;
  logAction(u, 'reset_request', 'Usuário pediu redefinição de senha');
  if (cfg('allowSelfServiceReset') === 'true' && u.email) {
    var code = auth_issueResetCode(u);
    try {
      MailApp.sendEmail(u.email, 'Gahlocha Radar — código de redefinição',
        'Seu código de redefinição é: ' + code + '\nEle expira em ' + APP.RESET_CODE_MINUTES + ' minutos.\n' +
        'Se não foi você, ignore esta mensagem.');
    } catch (e) { logAction(u, 'reset_mail_error', String(e)); }
  }
  return msg;
}

function auth_issueResetCode(u) {
  var code = sec_hex(sec_randomBytes(5)).toUpperCase(); // 10 caracteres hex
  db_update('Usuarios', u, {
    resetCodeHash: sec_sha256Hex(u.id + ':' + code),
    resetExpires: new Date(Date.now() + APP.RESET_CODE_MINUTES * 60000).toISOString()
  });
  return code;
}

function auth_resetWithCode(data) {
  sec_throttle('resetcode:' + auth_userKey(data.username), 8, 3600);
  var u = auth_findUser(data.username);
  var code = String(data.code || '').trim().toUpperCase();
  var bad = new AppError('auth', 'Código inválido ou expirado.', 400);
  if (!u || !u.resetCodeHash || !code) throw bad;
  if (!u.resetExpires || new Date(u.resetExpires) < new Date()) throw bad;
  if (!sec_safeEqual(sec_sha256Hex(u.id + ':' + code), u.resetCodeHash)) throw bad;
  var pw = sec_passwordPolicy(data.newPassword);
  db_update('Usuarios', u, { passwordHash: sec_hashPassword(pw), resetCodeHash: '', resetExpires: '',
    failedCount: 0, lockedUntil: '', mustChangePassword: false });
  auth_revokeUserSessions(u.id);
  logAction(u, 'password_reset', '');
  return { message: 'Senha redefinida. Entre com a nova senha.' };
}

function auth_requireRole(ctx, role) {
  var rank = { user: 1, curator: 2, admin: 3 };
  if ((rank[ctx.user.role] || 0) < rank[role]) throw new AppError('forbidden', 'Você não tem permissão para esta ação.', 403);
}
