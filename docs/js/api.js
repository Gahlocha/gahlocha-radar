import { API_URL } from './config.js?v=1.4.5';

const TOKEN_KEY = 'gr_token';
const listeners = new Set();

export const session = {
  get token() { try { return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set(token, remember) {
    try {
      localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY);
      if (token) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
    } catch { /* armazenamento indisponível */ }
  },
  onExpire(fn) { listeners.add(fn); }
};

export class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export async function api(action, data = {}) {
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita preflight CORS no Apps Script
      body: JSON.stringify({ action, data, token: session.token }),
      redirect: 'follow'
    });
  } catch {
    throw new ApiError('network', 'Sem conexão com o servidor. Verifique a internet.');
  }
  let json;
  try { json = await res.json(); } catch { throw new ApiError('bad_response', 'Resposta inválida do servidor.'); }
  if (!json.ok) {
    const e = json.error || {};
    if (e.code === 'auth' && session.token && !action.startsWith('auth.login')) { session.set(null); listeners.forEach((fn) => fn(e.message)); }
    if (e.code === 'must_change_password') listeners.forEach((fn) => fn(e.message, 'must_change_password'));
    throw new ApiError(e.code || 'error', e.message || 'Erro inesperado.');
  }
  return json.data;
}
