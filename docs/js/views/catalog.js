import { h, clear, icon, debounce, spinner, empty, modal } from '../util.js?v=1.4.5';
import { api } from '../api.js?v=1.4.5';
import { productCard, refreshButton } from '../components.js?v=1.4.5';
import { state } from '../state.js?v=1.4.5';

const QUICK = [
  ['verifiedOnly', 'Queda comprovada'], ['historicLow', 'Menor preço'], ['availability', 'Em estoque', 'in'],
  ['interestFree', 'Sem juros'], ['multiStore', 'Várias lojas'],
  ['newToday', 'Novos hoje'], ['droppedToday', 'Baixaram hoje'], ['backInStock', 'Voltaram']
];

export async function catalogView(root, { params = {}, title = 'Catálogo', fixed = {} } = {}) {
  const f = Object.assign({ q: '', sort: 'best', page: 1 }, params, fixed);
  ['newToday', 'droppedToday', 'backInStock', 'historicLow', 'verifiedOnly', 'favoritesOnly', 'interestFree', 'multiStore', 'physical', 'noPhoto'].forEach((k) => { if (f[k] === '1') f[k] = true; });
  const grid = h('div', { class: 'grid' });
  const count = h('span', { class: 'muted small' });
  const more = h('button', { class: 'btn btn-wide' }, 'Carregar mais');
  const chips = h('div', { class: 'chips scroll' });
  const filterCount = h('span', { class: 'dot-count' });

  const load = async (append) => {
    if (!append) { f.page = 1; clear(grid, spinner()); }
    more.disabled = true;
    try {
      const r = await api('products.list', f);
      if (!append) clear(grid);
      r.items.forEach((p) => grid.appendChild(productCard(p, { onChange: (_, what) => { if (what === 'favorite' && f.favoritesOnly && !_.favorite) grid.querySelector(`[data-id="${_.id}"]`)?.remove(); } })));
      if (!r.total) clear(grid, empty(f.favoritesOnly ? 'Você ainda não favoritou produtos.' : 'Nenhum produto encontrado com esses filtros.'));
      count.textContent = `${r.total} produto${r.total === 1 ? '' : 's'}`;
      more.hidden = r.page * r.pageSize >= r.total;
    } catch (e) { clear(grid, empty(e.message)); } finally { more.disabled = false; }
    renderChips();
  };
  more.addEventListener('click', () => { f.page++; load(true); });

  function renderChips() {
    const quick = QUICK.slice();
    if (state.location && state.location.city) quick.unshift(['city', `📍 ${state.location.city}`, state.location.city]);
    if (state.isRole('curator')) quick.push(['noPhoto', 'Sem foto']);
    clear(chips, quick.map(([k, l, v]) => {
      const on = v ? f[k] === v : !!f[k];
      return h('button', { class: 'chip-btn' + (on ? ' active' : ''), 'aria-pressed': String(on), onclick: () => { f[k] = on ? (v ? '' : false) : (v || true); load(); } }, l);
    }));
    const n = ['category', 'store', 'brand', 'minDiscount', 'city', 'physical'].filter((k) => f[k] && !fixed[k]).length;
    filterCount.textContent = n ? String(n) : '';
  }

  const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Buscar produto, marca, loja, cidade…', value: f.q, 'aria-label': 'Buscar' });
  search.addEventListener('input', debounce(() => { f.q = search.value; load(); }, 350));
  const sort = h('select', { class: 'select', 'aria-label': 'Ordenar' },
    [['best', 'Melhores oportunidades'], ['discount', 'Maior desconto'], ['priceAsc', 'Menor preço'], ['priceDesc', 'Maior preço'], ['newest', 'Mais recentes'], ['name', 'Nome']]
      .map(([v, l]) => h('option', { value: v, selected: f.sort === v }, l)));
  sort.addEventListener('change', () => { f.sort = sort.value; load(); });

  const openFilters = () => {
    const sel = (name, label, opts) => h('div', { class: 'field' }, h('label', {}, label),
      h('select', { name }, h('option', { value: '' }, 'Todas'), opts.map((o) => h('option', { value: o, selected: f[name] === o }, o))));
    const body = h('form', { class: 'form' },
      sel('category', 'Categoria', state.meta.categories), sel('store', 'Loja', state.meta.stores), sel('brand', 'Marca', state.meta.brands),
      h('div', { class: 'field' }, h('label', {}, 'Cidade da loja'), h('select', { name: 'city' }, h('option', { value: '' }, 'Todas'),
        (state.meta.cities || []).map((c) => { const city = c.split(' / ')[0]; return h('option', { value: city, selected: f.city === city }, c); }))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'physical', checked: !!f.physical }), h('span', {}, 'Só lojas físicas')),
      h('div', { class: 'field' }, h('label', {}, 'Desconto mínimo (%)'), h('input', { name: 'minDiscount', type: 'number', inputmode: 'numeric', min: 0, max: 90, value: f.minDiscount || '' })),
      h('div', { class: 'field' }, h('label', {}, 'Disponibilidade'), h('select', { name: 'availability' },
        [['', 'Todas'], ['in', 'Em estoque'], ['out', 'Indisponível']].map(([v, l]) => h('option', { value: v, selected: (f.availability || '') === v }, l)))),
      h('div', { class: 'form-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => { ['category', 'store', 'brand', 'minDiscount', 'availability', 'city', 'physical'].forEach((k) => { f[k] = ''; }); m.close(); load(); } }, 'Limpar'),
        h('button', { type: 'submit', class: 'btn btn-primary' }, 'Aplicar')));
    body.addEventListener('submit', (e) => { e.preventDefault(); ['category', 'store', 'brand', 'minDiscount', 'availability', 'city'].forEach((k) => { f[k] = body.elements[k].value; }); f.physical = body.elements.physical.checked; m.close(); load(); });
    const m = modal('Filtros', body);
  };

  clear(root,
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, title), count),
      fixed.favoritesOnly ? refreshButton(() => load()) : h('a', { class: 'btn btn-primary hide-mobile', href: '#/novo' }, icon('plus', 16), ' Novo produto')),
    h('div', { class: 'toolbar' },
      h('div', { class: 'search' }, icon('search', 18), search),
      h('button', { class: 'btn btn-icon', onclick: openFilters, 'aria-label': 'Filtros' }, icon('filter', 18), filterCount),
      sort),
    chips, grid, more);
  await load();
}
