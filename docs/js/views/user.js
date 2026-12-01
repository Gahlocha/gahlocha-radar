import { h, clear, icon, form, toast, money, dateTime, spinner, empty, confirmBox } from '../util.js';
import { api, session } from '../api.js';
import { state } from '../state.js';
import { productImage } from '../components.js';

/* ---------- + Novo produto (solicitação) ---------- */
export async function newProductView(root) {
  const mine = h('div', {}, spinner());
  const status = { pending: 'Em análise', approved: 'Aprovada', rejected: 'Recusada' };
  const loadMine = async () => {
    const list = await api('requests.mine');
    clear(mine, list.length ? h('ul', { class: 'list' }, list.map((r) => h('li', { class: 'list-item' },
      h('div', {}, h('strong', {}, r.name), h('div', { class: 'muted small' }, `${r.category} · ${dateTime(r.createdAt)}`, r.reviewNote ? ` · “${r.reviewNote}”` : '')),
      h('span', { class: `status status-${r.status}` }, status[r.status] || r.status)))) : empty('Você ainda não enviou solicitações.'));
  };
  clear(root,
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Novo produto'),
      h('p', { class: 'muted' }, 'Sugira um acessório para monitoramento. Toda solicitação passa por análise antes de entrar nas pesquisas.'))),
    h('div', { class: 'two-col' },
      h('section', { class: 'panel' }, form([
        { name: 'name', label: 'Nome', required: true, max: 200 },
        { name: 'brand', label: 'Marca', max: 80 },
        { name: 'model', label: 'Modelo', max: 120 },
        { name: 'category', label: 'Categoria', type: 'select', required: true, options: [['', 'Selecione…'], ...state.meta.categories] },
        { name: 'url', label: 'Link de referência', type: 'url', max: 2000, placeholder: 'https://' },
        { name: 'image', label: 'Foto (link da imagem)', type: 'url', max: 2000, placeholder: 'https://' },
        { name: 'targetPrice', label: 'Preço desejado (R$)', type: 'number' },
        { name: 'notes', label: 'Observações', type: 'textarea', max: 1000 }
      ], {
        submitLabel: 'Enviar solicitação',
        onSubmit: async (d, f) => { const r = await api('requests.create', d); toast(r.message, 'ok'); f.reset(); loadMine(); }
      }), h('p', { class: 'muted small' }, 'Escopo: proteção, máscaras e lentes, transporte HPA, vestuário, luvas, mochilas, personalizações decorativas e filmagem. Armas, réplicas e componentes funcionais não são aceitos.')),
      h('section', { class: 'panel' }, h('h2', {}, 'Minhas solicitações'), mine)));
  loadMine().catch((e) => clear(mine, empty(e.message)));
}

/* ---------- Preferências ---------- */
export async function prefsView(root) {
  clear(root, spinner());
  const ov = await api('prefs.overview');
  const p = ov.prefs, s = p.alertSettings;
  const hiddenBox = (kind, title, all, hidden) => h('section', { class: 'panel' }, h('h2', {}, title),
    h('p', { class: 'muted small' }, 'Itens marcados ficam ocultos no catálogo, no dashboard e nos seus relatórios.'),
    h('div', { class: 'check-grid' }, all.length ? all.map((v) => {
      const cb = h('input', { type: 'checkbox', checked: hidden.includes(v) });
      cb.addEventListener('change', async () => {
        try { await api('prefs.hide', { kind, value: v, on: cb.checked }); toast(cb.checked ? `“${v}” oculto` : `“${v}” visível`, 'ok'); }
        catch (e) { cb.checked = !cb.checked; toast(e.message, 'error'); }
      });
      return h('label', { class: 'check' }, cb, h('span', {}, v));
    }) : h('p', { class: 'muted' }, 'Nada cadastrado.')));

  const ignored = h('div');
  const renderIgnored = () => clear(ignored, ov.ignored.length ? h('ul', { class: 'list' }, ov.ignored.map((it) => h('li', { class: 'list-item' },
    productImage(it, 'thumb'), h('div', { class: 'grow' }, h('strong', {}, it.name), h('div', { class: 'muted small' }, it.store, ' · ', money(it.priceBRL))),
    h('button', { class: 'btn btn-sm', onclick: async () => { await api('prefs.ignore', { productId: it.id, on: false }); ov.ignored = ov.ignored.filter((x) => x.id !== it.id); renderIgnored(); toast('Produto restaurado', 'ok'); } }, 'Restaurar')))) :
    empty('Nenhum produto ignorado.'));
  renderIgnored();

  const alerts = h('div');
  const renderAlerts = () => clear(alerts, ov.alerts.length ? h('ul', { class: 'list' }, ov.alerts.map((a) => h('li', { class: 'list-item' },
    h('div', { class: 'grow' }, h('strong', {}, a.name), h('div', { class: 'muted small' }, `Atual ${money(a.priceBRL)} · alvo ${money(a.targetPrice)}`)),
    h('button', { class: 'btn btn-sm', onclick: async () => { await api('prefs.priceAlert', { productId: a.id, targetPrice: '' }); ov.alerts = ov.alerts.filter((x) => x.id !== a.id); renderAlerts(); } }, 'Remover')))) :
    empty('Nenhum alerta de preço. Configure pelo sino em qualquer produto.'));
  renderAlerts();

  clear(root,
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Preferências'),
      h('p', { class: 'muted' }, `${state.user.name} · @${state.user.username} · ${({ user: 'Usuário', curator: 'Curador', admin: 'Administrador' })[state.user.role]}`)),
      h('button', { class: 'btn', onclick: logout }, icon('logout', 16), ' Sair')),
    h('div', { class: 'two-col' },
      h('section', { class: 'panel' }, h('h2', {}, 'Alertas e relatório'), form([
        { name: 'dailyReport', label: 'Receber relatório diário', type: 'checkbox', value: s.dailyReport },
        { name: 'email', label: 'Enviar por e-mail (se cadastrado e habilitado pelo admin)', type: 'checkbox', value: s.email },
        { name: 'minDiscount', label: 'Desconto mínimo para avisar (%)', type: 'number', value: s.minDiscount || '' }
      ], { submitLabel: 'Salvar alertas', onSubmit: async (d) => { await api('prefs.alertSettings', Object.assign({}, s, d)); toast('Preferências salvas', 'ok'); } })),
      h('section', { class: 'panel' }, h('h2', {}, 'Meus alertas de preço'), alerts),
      hiddenBox('category', 'Ocultar categorias', state.meta.categories, p.hiddenCategories),
      hiddenBox('brand', 'Ocultar marcas', state.meta.brands, p.hiddenBrands),
      h('section', { class: 'panel' }, h('h2', {}, 'Produtos ignorados'), ignored),
      h('section', { class: 'panel' }, h('h2', {}, 'Alterar senha'), form([
        { name: 'current', label: 'Senha atual', type: 'password', required: true, autocomplete: 'current-password' },
        { name: 'newPassword', label: 'Nova senha', type: 'password', required: true, autocomplete: 'new-password' }
      ], { submitLabel: 'Alterar senha', onSubmit: async (d, f) => { await api('auth.changePassword', d); f.reset(); toast('Senha alterada. Outras sessões foram encerradas.', 'ok'); } }))));
}

export async function logout() {
  if (!(await confirmBox('Deseja sair do Gahlocha Radar?', { okLabel: 'Sair' }))) return;
  try { await api('auth.logout'); } catch { /* sessão já inválida */ }
  session.set(null);
  location.hash = '#/';
  location.reload();
}

/* ---------- Relatório do dia ---------- */
export async function reportView(root) {
  clear(root, spinner());
  const { report, text } = await api('report.latest');
  if (!report) { clear(root, h('header', { class: 'page-head' }, h('h1', {}, 'Relatório do dia')), empty('Nenhum relatório gerado ainda.')); return; }
  const sec = (title, list, extra) => list && list.length ? h('section', { class: 'panel' }, h('h2', {}, `${title} (${list.length})`),
    h('ul', { class: 'list' }, list.map((p) => h('li', { class: 'list-item' }, productImage(p, 'thumb'),
      h('div', { class: 'grow' }, h('strong', {}, p.name), h('div', { class: 'muted small' }, p.store, ' · ', money(p.priceBRL), extra ? extra(p) : '')),
      p.url && !p.url.includes('legado.invalid') ? h('a', { class: 'icon-btn', href: p.url, target: '_blank', rel: 'noopener noreferrer nofollow', 'aria-label': 'Abrir oferta' }, icon('external', 16)) : null)))) : null;
  const sm = report.summary;
  const copy = h('button', { class: 'btn btn-ghost', onclick: async () => { try { await navigator.clipboard.writeText(text); toast('Relatório copiado', 'ok'); } catch { toast('Não foi possível copiar', 'error'); } } }, 'Copiar texto');
  clear(root,
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Relatório do dia'), h('p', { class: 'muted' }, `Gerado em ${dateTime(report.createdAt)} · mudanças desde ${dateTime(report.since)}`)), copy),
    h('section', { class: 'kpis' },
      [['Pesquisas', sm.runs], ['Consultados', sm.received], ['Novos', sm.created], ['Com mudança', sm.updated], ['Rejeitados', sm.rejected]]
        .map(([l, v]) => h('div', { class: 'kpi' }, h('strong', {}, String(v)), h('span', {}, l)))),
    sec('Seus alertas atingidos', report.priceAlerts, (p) => ` · alvo ${money(p.targetPrice)}`),
    sec('Melhores ofertas', report.best, (p) => (p.dropPct ? ` · -${p.dropPct}% comprovado` : '') + (p.isHistoricLow ? ' · menor histórico' : '')),
    sec('Quedas de preço', report.drops, (p) => ` · antes ${money(p.prevPriceBRL)}`),
    sec('Menores preços históricos', report.historicLows),
    sec('Voltaram ao estoque', report.backInStock),
    sec('Novos produtos', report.newProducts),
    h('p', { class: 'muted small center' }, 'Ofertas inalteradas desde o relatório anterior não são repetidas.'));
}
