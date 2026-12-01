import { h, clear, icon, toast, spinner, empty } from './util.js?v=1.4.5';
import { api, session } from './api.js?v=1.4.5';
import { state } from './state.js?v=1.4.5';
import { logo } from './logo.js?v=1.4.5';
import { authView, mustChangeView } from './views/auth.js?v=1.4.5';
import { dashboardView } from './views/dashboard.js?v=1.4.5';
import { catalogView } from './views/catalog.js?v=1.4.5';
import { newProductView, prefsView, reportView, logout } from './views/user.js?v=1.4.5';
import { adminView } from './views/admin.js?v=1.4.5';
import { storesView } from './views/stores.js?v=1.4.5';
import { openProduct } from './components.js?v=1.4.5';

const app = document.getElementById('app');

const ROUTES = {
  '': { title: 'Início', icon: 'home', view: dashboardView },
  catalogo: { title: 'Catálogo', icon: 'grid', view: (el, o) => catalogView(el, o) },
  favoritos: { title: 'Favoritos', icon: 'heart', view: (el, o) => catalogView(el, Object.assign(o, { title: 'Favoritos', fixed: { favoritesOnly: true } })) },
  novo: { title: 'Novo produto', icon: 'plus', view: newProductView },
  lojas: { title: 'Lojas', icon: 'store', view: storesView },
  produto: { title: 'Produto', icon: 'grid', view: (el, o) => { catalogView(el, { params: {} }); if (o.id) openProduct(o.id); } },
  relatorio: { title: 'Relatório', icon: 'report', view: reportView },
  preferencias: { title: 'Preferências', icon: 'user', view: prefsView },
  admin: { title: 'Admin', icon: 'shield', view: adminView, role: 'curator' }
};

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathFull, qs] = raw.split('?');
  const [path, id] = (pathFull || '').split('/');
  return { path: path || '', id: id ? decodeURIComponent(id) : '', params: Object.fromEntries(new URLSearchParams(qs || '')) };
}

function shell() {
  const nav = (cls, keys) => h('nav', { class: cls, 'aria-label': 'Navegação principal' }, keys.filter((k) => !ROUTES[k].role || state.isRole(ROUTES[k].role)).map((k) =>
    h('a', { href: '#/' + k, dataset: { route: k }, class: k === 'novo' && cls === 'bottom-nav' ? 'fab' : '' }, icon(ROUTES[k].icon, k === 'novo' && cls === 'bottom-nav' ? 24 : 20), h('span', {}, ROUTES[k].title))));
  const side = h('aside', { class: 'sidebar' },
    h('a', { class: 'brand', href: '#/' }, logo(34), h('span', {}, 'Gahlocha ', h('b', {}, 'Radar'))),
    h('a', { class: 'btn btn-primary btn-new', href: '#/novo' }, icon('plus', 18), ' Novo produto'),
    nav('side-nav', ['', 'catalogo', 'favoritos', 'lojas', 'relatorio', 'preferencias', 'admin']),
    h('div', { class: 'side-user' }, h('div', {}, h('strong', {}, state.user.name || state.user.username), h('div', { class: 'muted small' }, '@' + state.user.username)),
      h('button', { class: 'icon-btn', 'aria-label': 'Sair', title: 'Sair', onclick: logout }, icon('logout', 18))));
  const top = h('header', { class: 'topbar' }, h('a', { class: 'brand', href: '#/' }, logo(28), h('span', {}, 'Gahlocha ', h('b', {}, 'Radar'))),
    state.isRole('curator') ? h('a', { class: 'icon-btn', href: '#/admin', 'aria-label': 'Painel admin' }, icon('shield', 20)) : null,
    h('a', { class: 'icon-btn', href: '#/relatorio', 'aria-label': 'Relatório do dia' }, icon('report', 20)),
    h('a', { class: 'icon-btn', href: '#/preferencias', 'aria-label': 'Preferências' }, icon('user', 20)));
  const main = h('main', { class: 'content', id: 'main', tabindex: '-1' });
  const bottom = nav('bottom-nav', ['', 'catalogo', 'novo', 'favoritos', 'lojas']);
  app.classList.add('with-shell');
  clear(app, h('div', { class: 'radar-sweep', 'aria-hidden': 'true' }), h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); main.focus(); } }, 'Pular para o conteúdo'), side, h('div', { class: 'page' }, top, main), bottom);
  return main;
}

let main = null;
let renderSeq = 0;

async function route() {
  if (!state.user) return;
  if (!main) main = shell();
  const { path, params, id } = parseHash();
  const r = ROUTES[path] && (!ROUTES[path].role || state.isRole(ROUTES[path].role)) ? ROUTES[path] : ROUTES[''];
  document.querySelectorAll('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === path));
  document.title = `${r.title} · Gahlocha Radar`;
  const seq = ++renderSeq;
  const holder = h('div', { class: 'view' });
  clear(main, holder);
  window.scrollTo(0, 0);
  try { await r.view(holder, { params, id }); }
  catch (e) { if (seq === renderSeq) clear(holder, empty(e.message, h('button', { class: 'btn', onclick: route }, 'Tentar novamente'))); }
}

async function start() {
  main = null;
  app.classList.remove('with-shell');
  if (!session.token) { authView(app, { onLogin: afterLogin }); return; }
  clear(app, h('div', { class: 'boot' }, logo(64), spinner('Conectando ao Radar…')));
  try {
    const r = await api('auth.me');
    state.user = r.user; Object.assign(state.meta, r.meta); state.location = r.location || { city: '', state: '' };
    if (r.user.mustChangePassword) { mustChangeView(app, { onDone: start }); return; }
    route();
  } catch (e) {
    if (session.token && e.code !== 'auth') clear(app, h('div', { class: 'boot' }, logo(64), empty(e.message, h('button', { class: 'btn', onclick: start }, 'Tentar novamente'))));
    else authView(app, { onLogin: afterLogin });
  }
}

function afterLogin() { location.hash = '#/'; start(); }

session.onExpire((msg, code) => {
  if (code === 'must_change_password') { start(); return; }
  toast(msg || 'Sessão expirada', 'error');
  state.user = null;
  main = null; app.classList.remove('with-shell');
  authView(app, { onLogin: afterLogin });
});

window.addEventListener('hashchange', route);
start();
