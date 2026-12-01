import { h, clear, icon, form, toast, dateTime, spinner, empty, debounce } from '../util.js';
import { api } from '../api.js';

const STATUS = { pending: 'Em análise', approved: 'Aprovada', rejected: 'Recusada' };
const FLAG = { BR: '🇧🇷', US: '🇺🇸', CN: '🇨🇳', PY: '🇵🇾', PT: '🇵🇹', ES: '🇪🇸', AR: '🇦🇷', UK: '🇬🇧', GB: '🇬🇧', DE: '🇩🇪', JP: '🇯🇵', HK: '🇭🇰', TW: '🇹🇼' };

export async function storesView(root) {
  clear(root, spinner());
  let data = await api('stores.list');
  const grid = h('div', { class: 'store-grid' });
  const mine = h('div');
  const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Buscar loja…', 'aria-label': 'Buscar loja' });

  const renderStores = () => {
    const q = search.value.trim().toLowerCase();
    const list = data.stores.filter((s) => !q || s.name.toLowerCase().includes(q));
    clear(grid, list.length ? list.map((s) => h('article', { class: 'store-card' },
      h('div', { class: 'store-avatar', 'aria-hidden': 'true' }, s.name.slice(0, 1).toUpperCase()),
      h('div', { class: 'grow' },
        h('h3', {}, s.name, s.official ? h('span', { class: 'tag tag-api', title: 'Preços atualizados pela API oficial' }, 'API') : null),
        h('p', { class: 'muted small' }, [FLAG[s.country] || '', s.country, s.currency].filter(Boolean).join(' · ') || 'País não informado'),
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
      h('p', { class: 'muted' }, `${data.stores.length} lojas monitoradas. Sugira novas: depois de aprovadas, elas entram nas pesquisas diárias.`))),
    h('div', { class: 'stores-layout' },
      h('section', {},
        h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', 18), search)),
        grid),
      h('aside', { class: 'stores-side' },
        h('section', { class: 'panel glow' }, h('h2', {}, icon('plus', 18), ' Sugerir nova loja'),
          form([
            { name: 'name', label: 'Nome da loja', required: true, max: 80 },
            { name: 'url', label: 'Site', type: 'url', required: true, max: 2000, placeholder: 'https://' },
            { name: 'country', label: 'País (sigla)', max: 2, placeholder: 'BR' },
            { name: 'currency', label: 'Moeda', max: 3, placeholder: 'BRL' },
            { name: 'notes', label: 'Por que monitorar? (opcional)', type: 'textarea', max: 500, rows: 2 }
          ], {
            submitLabel: 'Enviar sugestão',
            onSubmit: async (d, f) => {
              const r = await api('stores.suggest', d);
              toast(r.message, 'ok'); f.reset();
              data = await api('stores.list'); renderMine();
            }
          })),
        h('section', { class: 'panel' }, h('h2', {}, 'Minhas sugestões'), mine))));
  renderStores(); renderMine();
}
