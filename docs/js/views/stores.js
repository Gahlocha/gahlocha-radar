import { h, clear, icon, form, toast, dateTime, spinner, empty, debounce } from '../util.js?v=1.4.5';
import { api } from '../api.js?v=1.4.5';
import { state } from '../state.js?v=1.4.5';

const STATUS = { pending: 'Em análise', approved: 'Ativa', rejected: 'Recusada' };
const FLAG = { BR: '🇧🇷', US: '🇺🇸', CN: '🇨🇳', PY: '🇵🇾', PT: '🇵🇹', ES: '🇪🇸', AR: '🇦🇷', UK: '🇬🇧', GB: '🇬🇧', DE: '🇩🇪', JP: '🇯🇵', HK: '🇭🇰', TW: '🇹🇼' };

export async function storesView(root) {
  clear(root, spinner());
  let data = await api('stores.list');
  const grid = h('div', { class: 'store-grid' });
  const mine = h('div');
  const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Buscar loja ou cidade…', 'aria-label': 'Buscar loja' });
  const flt = { physical: false, mine: false, uf: '' };
  const ufs = [...new Set(data.stores.map((s) => s.state).filter(Boolean))].sort();
  const ufSel = h('select', { class: 'select', 'aria-label': 'Estado' }, h('option', { value: '' }, 'Todos os estados'), ufs.map((u) => h('option', { value: u }, u)));
  ufSel.addEventListener('change', () => { flt.uf = ufSel.value; renderStores(); });
  const chips = h('div', { class: 'chips' });
  const renderChips = () => clear(chips,
    state.location.city ? h('button', { class: 'chip-btn' + (flt.mine ? ' active' : ''), onclick: () => { flt.mine = !flt.mine; renderChips(); renderStores(); } }, `📍 ${state.location.city}`) : null,
    h('button', { class: 'chip-btn' + (flt.physical ? ' active' : ''), onclick: () => { flt.physical = !flt.physical; renderChips(); renderStores(); } }, '🏬 Lojas físicas'));
  const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  const renderStores = () => {
    const q = norm(search.value.trim());
    const list = data.stores.filter((s) => (!q || norm(s.name + ' ' + (s.city || '')).includes(q))
      && (!flt.physical || s.physical) && (!flt.uf || s.state === flt.uf) && (!flt.mine || norm(s.city) === norm(state.location.city)));
    clear(grid, list.length ? list.map((s) => h('article', { class: 'store-card' },
      h('div', { class: 'store-avatar', 'aria-hidden': 'true' }, s.name.slice(0, 1).toUpperCase()),
      h('div', { class: 'grow' },
        h('h3', {}, s.name, s.official ? h('span', { class: 'tag tag-api', title: 'Preços atualizados pela API oficial' }, 'API') : null),
        h('p', { class: 'muted small' }, [FLAG[s.country] || '', s.physical ? `🏬 ${s.city || ''}${s.state ? '/' + s.state : ''}` : (s.city ? `${s.city}${s.state ? '/' + s.state : ''}` : s.country), s.currency].filter(Boolean).join(' · ') || 'País não informado'),
        h('p', { class: 'store-count' }, h('strong', {}, String(s.products)), s.products === 1 ? ' produto monitorado' : ' produtos monitorados')),
      h('div', { class: 'store-actions' },
        h('a', { class: 'icon-btn', href: `#/catalogo?store=${encodeURIComponent(s.name)}`, title: 'Ver produtos desta loja', 'aria-label': `Ver produtos de ${s.name}` }, icon('grid', 18)),
        s.url ? h('a', { class: 'icon-btn', href: s.url, target: '_blank', rel: 'noopener noreferrer nofollow', title: 'Abrir site', 'aria-label': `Abrir site de ${s.name}` }, icon('external', 18)) : null))) :
      empty('Nenhuma loja encontrada. Que tal sugerir?'));
  };
  const renderMine = () => clear(mine, data.mine.length ? h('ul', { class: 'list' }, data.mine.map((s) => h('li', { class: 'list-item' },
    h('div', { class: 'grow' }, h('strong', {}, s.name), h('div', { class: 'muted small' }, dateTime(s.createdAt), s.reviewNote ? ` · “${s.reviewNote}”` : '')),
    h('span', { class: `status status-${s.status}` }, STATUS[s.status] || s.status)))) : empty('Você ainda não sugeriu lojas.'));
  search.addEventListener('input', debounce(renderStores, 200));

  clear(root,
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Lojas'),
      h('p', { class: 'muted' }, `${data.stores.length} lojas monitoradas. Todo mundo pode adicionar: lojas novas entram nas pesquisas diárias do ChatGPT.`))),
    h('div', { class: 'stores-layout' },
      h('section', {},
        h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', 18), search), ufs.length ? ufSel : null), chips,
        grid),
      h('aside', { class: 'stores-side' },
        h('section', { class: 'panel glow' }, h('h2', {}, icon('plus', 18), state.meta.storesNeedApproval && !state.isRole('curator') ? ' Sugerir nova loja' : ' Adicionar loja'),
          form([
            { name: 'name', label: 'Nome da loja', required: true, max: 80 },
            { name: 'url', label: 'Site (ou Instagram/WhatsApp da loja)', type: 'url', max: 2000, placeholder: 'https://' },
            { name: 'physical', label: 'Tem loja física', type: 'checkbox', value: false },
            { name: 'city', label: 'Cidade', max: 60, placeholder: 'Ex.: Curitiba' },
            { name: 'state', label: 'UF', max: 2, placeholder: 'PR' },
            { name: 'notes', label: 'Observações (opcional)', type: 'textarea', max: 500, rows: 2 }
          ], {
            submitLabel: state.meta.storesNeedApproval && !state.isRole('curator') ? 'Enviar sugestão' : 'Adicionar loja',
            onSubmit: async (d, f) => {
              const r = await api('stores.suggest', Object.assign({ country: 'BR', currency: 'BRL' }, d));
              toast(r.message, 'ok'); f.reset();
              data = await api('stores.list'); renderMine(); renderStores();
            }
          })),
        h('section', { class: 'panel' }, h('h2', {}, 'Adicionadas por mim'), mine))));
  renderChips(); renderStores(); renderMine();
}
