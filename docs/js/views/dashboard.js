import { h, clear, icon, dateTime, ago, spinner, empty } from '../util.js?v=1.4.5';
import { api } from '../api.js?v=1.4.5';
import { productGrid, refreshButton } from '../components.js?v=1.4.5';
import { state } from '../state.js?v=1.4.5';
import { banner } from '../logo.js?v=1.4.5';
import { updateCountdown } from '../countdown.js?v=1.4.5';

export async function dashboardView(root) {
  clear(root, spinner());
  const d = await api('dashboard');
  const k = d.kpis;
  const tile = (label, value, ic, link, cls = '') => h('a', { class: 'kpi ' + cls, href: link }, h('span', { class: 'kpi-ico' }, icon(ic, 18)), h('strong', {}, String(value)), h('span', {}, label));
  clear(root,
    h('div', { class: 'hero' }, banner('banner banner-hero')),
    h('header', { class: 'page-head' },
      h('div', {}, h('h1', {}, `Olá, ${(state.user.name || state.user.username).split(' ')[0]}`),
        h('p', { class: 'muted' }, icon('clock', 14), ' Última atualização: ', h('strong', {}, k.lastUpdate ? `${dateTime(k.lastUpdate)} (${ago(k.lastUpdate)})` : 'ainda não houve pesquisa'))),
      h('div', { class: 'head-actions' }, refreshButton(() => dashboardView(root)), h('a', { class: 'btn btn-ghost', href: '#/relatorio' }, icon('report', 16), ' Relatório do dia'))),
    updateCountdown(),
    h('section', { class: 'kpis' },
      tile('Monitorados', k.total, 'box', '#/catalogo'),
      tile('Novos hoje', k.newToday, 'plus', '#/catalogo?newToday=1'),
      tile('Baixaram hoje', k.droppedToday, 'trend', '#/catalogo?droppedToday=1', 'good'),
      tile('Voltaram ao estoque', k.backInStock, 'refresh', '#/catalogo?backInStock=1'),
      tile('Menores históricos', k.historicLows, 'chart', '#/catalogo?historicLow=1', 'good'),
      tile('Lojas', k.stores, 'store', '#/catalogo')),
    h('section', {},
      h('div', { class: 'section-head' }, h('h2', {}, 'Melhores oportunidades do dia'),
        h('span', { class: 'muted small' }, `Prioridade para quedas comprovadas acima de ${d.priorityDiscountPct}%`)),
      d.best.length ? productGrid(d.best, { onChange: () => {} }) :
        empty('Nenhuma oportunidade comprovada no momento. Quedas aparecem aqui quando o histórico confirma a redução.', h('a', { class: 'btn', href: '#/catalogo' }, 'Ver catálogo'))));
}
