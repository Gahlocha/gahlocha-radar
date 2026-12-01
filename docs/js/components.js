import { h, clear, icon, money, pct, dateTime, ago, toast, modal, form, spinner, empty } from './util.js';
import { api } from './api.js';
import { rangeStats, discountInfo } from './stats.js';
import { priceChart } from './chart.js';

const PLACEHOLDER = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#1d1628"/>' +
  '<path d="M38 80l14-18 10 12 8-9 12 15z" fill="#3a2d52"/><circle cx="76" cy="44" r="8" fill="#3a2d52"/>' +
  '<text x="60" y="104" font-family="sans-serif" font-size="9" fill="#7d6f96" text-anchor="middle">sem foto</text></svg>');

export function productImage(p, cls = 'card-img') {
  const img = h('img', { class: cls, src: p.image || PLACEHOLDER, alt: p.image ? p.name : 'Produto sem foto cadastrada', loading: 'lazy', referrerpolicy: 'no-referrer', decoding: 'async' });
  img.addEventListener('error', () => { if (img.src !== PLACEHOLDER) img.src = PLACEHOLDER; }, { once: false });
  return img;
}

export function discountBadge(p) {
  const d = discountInfo(p);
  if (!d) return null;
  return h('span', { class: `badge badge-${d.kind}`, title: d.label }, `-${pct(d.pct)}`, h('small', {}, d.kind === 'verified' ? ' comprovado' : ' anunciado'));
}

function availability(p) {
  if (p.priceBRL === null && p.status === 'watching') return h('span', { class: 'avail wait' }, 'Aguardando 1ª consulta');
  return p.available ? h('span', { class: 'avail in' }, 'Em estoque') : h('span', { class: 'avail out' }, 'Indisponível');
}

export function installmentLine(p) {
  if (!(p.installments > 1) || !p.installmentValue) return null;
  return h('div', { class: 'price-inst' + (p.interestFree ? ' free' : '') }, `ou ${p.installments}x de ${money(p.installmentValue)}`, p.interestFree ? h('strong', {}, ' sem juros') : ' com juros');
}

export function priceBlock(p) {
  const intl = p.currency && p.currency !== 'BRL' && p.price !== null;
  return h('div', { class: 'price-block' },
    h('div', { class: 'price-now' }, p.priceBRL === null ? h('span', { class: 'muted' }, 'Sem preço registrado') : money(p.priceBRL)),
    intl ? h('div', { class: 'price-intl' }, `${money(p.price, p.currency)} · cotação ${p.fxRate ? p.fxRate.toLocaleString('pt-BR', { maximumFractionDigits: 4 }) : '—'}`) : null,
    p.prevPriceBRL ? h('div', { class: 'price-prev' }, 'Antes ', h('s', {}, money(p.prevPriceBRL))) :
      (p.announcedOldPrice ? h('div', { class: 'price-prev' }, 'De ', h('s', {}, money(p.announcedOldPrice, p.currency || 'BRL')), h('span', { class: 'muted' }, ' (loja)')) : null),
    installmentLine(p),
    p.minPriceBRL !== null && p.minPriceBRL !== undefined ? h('div', { class: 'price-min' + (p.isHistoricLow ? ' is-low' : '') }, p.isHistoricLow ? '★ Menor preço histórico' : `Mínimo: ${money(p.minPriceBRL)}`) : null);
}

/** Card do catálogo. onChange(p, what) é chamado após favoritar/ignorar. */
export function productCard(p, { onChange } = {}) {
  const favBtn = h('button', { class: 'icon-btn' + (p.favorite ? ' on' : ''), 'aria-pressed': String(!!p.favorite), title: 'Favoritar', 'aria-label': 'Favoritar' }, icon('heart', 18));
  favBtn.addEventListener('click', async () => {
    const on = !p.favorite;
    favBtn.disabled = true;
    try { await api('prefs.favorite', { productId: p.id, on }); p.favorite = on; favBtn.classList.toggle('on', on); favBtn.setAttribute('aria-pressed', String(on)); toast(on ? 'Adicionado aos favoritos' : 'Removido dos favoritos', 'ok'); onChange && onChange(p, 'favorite'); }
    catch (e) { toast(e.message, 'error'); } finally { favBtn.disabled = false; }
  });
  const ignoreBtn = h('button', { class: 'icon-btn', title: 'Não tenho interesse', 'aria-label': 'Não tenho interesse' }, icon('eyeOff', 18));
  const card = h('article', { class: 'card' + (p.available ? '' : ' is-out'), dataset: { id: p.id } });
  ignoreBtn.addEventListener('click', async () => {
    try {
      await api('prefs.ignore', { productId: p.id, on: true });
      card.classList.add('removing');
      setTimeout(() => card.remove(), 250);
      toast('Produto ocultado. Restaure em Preferências.', 'ok');
      onChange && onChange(p, 'ignore');
    } catch (e) { toast(e.message, 'error'); }
  });
  const tags = [];
  if (p.isNew) tags.push(h('span', { class: 'tag tag-new' }, 'Novo'));
  if (p.backInStockToday) tags.push(h('span', { class: 'tag tag-stock' }, 'Voltou'));
  if (p.refreshPending) tags.push(h('span', { class: 'tag tag-queue' }, 'Atualização pedida'));
  return clear(card,
    h('div', { class: 'card-media', onclick: () => openProduct(p.id, { onChange }) }, productImage(p), h('div', { class: 'card-badges' }, discountBadge(p), tags)),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-meta' }, h('span', { class: 'chip' }, p.category), h('span', { class: 'store' }, icon('store', 14), p.store)),
      h('h3', { class: 'card-title', onclick: () => openProduct(p.id, { onChange }) }, p.name),
      (p.brand || p.model) ? h('p', { class: 'card-sub' }, [p.brand, p.model].filter(Boolean).join(' · ')) : null,
      priceBlock(p),
      h('div', { class: 'card-foot' }, availability(p),
        p.shippingBRL !== null && p.shippingBRL !== undefined ? h('span', {}, p.shippingBRL === 0 ? 'Frete grátis' : `Frete ${money(p.shippingBRL)}`) : null,
        h('span', { class: 'muted', title: dateTime(p.lastCheckedAt) }, icon('clock', 12), ' ', ago(p.lastCheckedAt))),
      p.offers > 1 ? h('button', { class: 'offers-pill', onclick: () => openProduct(p.id, { tab: 'lojas', onChange }), title: p.offersStores.map((o) => `${o.store}: ${money(o.priceBRL)}`).join('\n') },
        icon('store', 12), ` Em ${p.offers} lojas`, p.offersMinBRL !== null && p.offersMinBRL < p.priceBRL ? ` · a partir de ${money(p.offersMinBRL)}` : (p.offersMinBRL === p.priceBRL ? ' · este é o menor' : '')) : null,
      p.alertPrice ? h('div', { class: 'alert-pill' }, icon('bell', 12), ` Alerta em ${money(p.alertPrice)}`) : null,
      h('div', { class: 'card-actions' },
        p.url && !p.url.includes('legado.invalid') ? h('a', { class: 'btn btn-primary btn-sm grow', href: p.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'Consultar oferta', icon('external', 14)) :
          h('span', { class: 'btn btn-sm grow disabled' }, 'Sem link'),
        h('div', { class: 'icon-row' },
          h('button', { class: 'icon-btn', title: 'Ver histórico', 'aria-label': 'Ver histórico', onclick: () => openProduct(p.id, { tab: 'hist', onChange }) }, icon('chart', 18)),
          h('button', { class: 'icon-btn', title: 'Comparar lojas', 'aria-label': 'Comparar lojas', onclick: () => openProduct(p.id, { tab: 'lojas', onChange }) }, icon('store', 18)),
          favBtn, ignoreBtn,
          h('button', { class: 'icon-btn' + (p.alertPrice ? ' on' : ''), title: 'Configurar alerta de preço', 'aria-label': 'Configurar alerta de preço', onclick: () => openProduct(p.id, { tab: 'alerta', onChange }) }, icon('bell', 18))))));
}

export function productGrid(items, opts) {
  return h('div', { class: 'grid' }, items.map((p) => productCard(p, opts)));
}

/* ---------- Modal de produto: histórico, lojas, alerta ---------- */

export async function openProduct(id, { tab = 'hist', onChange } = {}) {
  const m = modal('Produto', spinner(), { wide: true });
  let data;
  try { data = await api('products.detail', { id }); } catch (e) { clear(m.body, empty(e.message)); return; }
  const p = data.product;
  m.panel.querySelector('.modal-head h2').textContent = p.name;
  const tabs = [['hist', 'Histórico'], ['lojas', `Lojas (${data.compare.length || 1})`], ['alerta', 'Alerta']];
  const content = h('div', { class: 'tab-content' });
  const tabBar = h('div', { class: 'tabs', role: 'tablist' });
  const show = (t) => {
    tabBar.querySelectorAll('button').forEach((b) => { b.classList.toggle('active', b.dataset.t === t); b.setAttribute('aria-selected', String(b.dataset.t === t)); });
    clear(content, t === 'hist' ? historyTab(data) : t === 'lojas' ? compareTab(data) : alertTab(p, onChange));
  };
  tabs.forEach(([k, l]) => tabBar.appendChild(h('button', { role: 'tab', dataset: { t: k }, onclick: () => show(k) }, l)));
  clear(m.body,
    h('div', { class: 'pd-head' }, productImage(p, 'pd-img'),
      h('div', { class: 'pd-info' },
        h('div', { class: 'card-meta' }, h('span', { class: 'chip' }, p.category), h('span', { class: 'store' }, icon('store', 14), p.store)),
        (p.brand || p.model) ? h('p', { class: 'card-sub' }, [p.brand, p.model].filter(Boolean).join(' · ')) : null,
        h('div', { class: 'pd-price' }, priceBlock(p), discountBadge(p)),
        h('p', { class: 'muted small' }, `Última consulta: ${dateTime(p.lastCheckedAt)}`, p.fxDate && p.currency !== 'BRL' ? ` · Conversão em ${dateTime(p.fxDate)}` : ''),
        p.taxesBRL ? h('p', { class: 'small' }, `Impostos estimados: ${money(p.taxesBRL)}`) : null,
        p.url && !p.url.includes('legado.invalid') ? h('a', { class: 'btn btn-primary btn-sm', href: p.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'Consultar oferta', icon('external', 14)) : null)),
    tabBar, content);
  show(tab);
}

function historyTab(data) {
  const ranges = [7, 15, 30, 90, 365];
  const box = h('div');
  const chips = h('div', { class: 'chips' });
  const body = h('div');
  const render = (days) => {
    chips.querySelectorAll('button').forEach((b) => b.classList.toggle('active', Number(b.dataset.d) === days));
    const s = rangeStats(data.history, days);
    const stat = (label, val, cls) => h('div', { class: 'stat ' + (cls || '') }, h('span', {}, label), h('strong', {}, val));
    clear(body,
      priceChart(s.points),
      h('div', { class: 'stats' },
        stat('Menor', money(s.min), 'good'), stat('Maior', money(s.max)), stat('Médio', money(s.avg)),
        stat('Variação', s.change === null ? '—' : (s.change > 0 ? '+' : '') + pct(s.change), s.change < 0 ? 'good' : s.change > 0 ? 'bad' : ''),
        stat('Consultas', String(s.checks))),
      discountNote(data.product),
      s.availability.length ? h('div', { class: 'section' }, h('h4', {}, 'Disponibilidade'),
        h('ul', { class: 'timeline' }, s.availability.slice().reverse().map((a) => h('li', { class: a.available ? 'in' : 'out' },
          h('strong', {}, a.available ? 'Em estoque' : 'Indisponível'), ` ${dateTime(a.from)} → ${dateTime(a.until)}`)))) : null,
      h('div', { class: 'section' }, h('h4', {}, 'Consultas registradas'),
        data.history.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Primeira'), h('th', {}, 'Última'), h('th', {}, 'Nº'), h('th', {}, 'Preço'), h('th', {}, 'Original'), h('th', {}, 'Estoque'))),
          h('tbody', {}, data.history.slice().reverse().map((r) => h('tr', {},
            h('td', {}, dateTime(r.checkedAt)), h('td', {}, dateTime(r.lastSeenAt)), h('td', {}, String(r.checks)),
            h('td', {}, money(r.priceBRL), r.installments > 1 ? h('div', { class: 'muted small' }, `${r.installments}x ${money(r.installmentValue)}${r.interestFree ? ' s/ juros' : ''}`) : null),
            h('td', {}, r.currency !== 'BRL' && r.price !== null ? money(r.price, r.currency) : '—'),
            h('td', {}, r.available ? 'Sim' : 'Não')))))) : empty('Nenhuma consulta registrada ainda.')));
  };
  ranges.forEach((d) => chips.appendChild(h('button', { class: 'chip-btn', dataset: { d }, onclick: () => render(d) }, `${d} dias`)));
  box.append(chips, body);
  render(30);
  return box;
}

function discountNote(p) {
  const parts = [];
  if (p.dropPct > 0) parts.push(h('p', { class: 'note good' }, icon('check', 14), ` Queda comprovada pelo histórico: ${pct(p.dropPct)} (de ${money(p.prevPriceBRL)} para ${money(p.priceBRL)}).`));
  if (p.announcedDiscountPct > 0) parts.push(h('p', { class: 'note' }, `Desconto anunciado pela loja: ${pct(p.announcedDiscountPct)} sobre ${money(p.announcedOldPrice, p.currency)}. Não confirmado pelo histórico do Radar.`));
  return parts.length ? h('div', { class: 'section' }, parts) : null;
}

function compareTab(data) {
  const list = data.compare.length ? data.compare : [data.product];
  if (list.length < 2) return h('div', {}, empty('Ainda não encontramos este produto em outras lojas. A pesquisa diária procura e registra as outras ofertas.'), compareRow(list[0], list[0]));
  return h('div', { class: 'compare' }, h('p', { class: 'muted small' }, 'Todas as lojas ficam registradas, mesmo as mais caras: às vezes vale pagar um pouco mais pela loja preferida, pelo frete ou pelo parcelamento.'),
    list.map((o) => compareRow(o, list[0])));
}

function compareRow(o, best) {
  const total = o.priceBRL === null ? null : o.priceBRL + (o.shippingBRL || 0) + (o.taxesBRL || 0);
  return h('div', { class: 'compare-row' + (o.id === best.id && o.priceBRL !== null ? ' best' : '') },
    h('div', {}, h('strong', {}, o.store), h('div', { class: 'muted small' }, o.available ? 'Em estoque' : 'Indisponível', ' · ', ago(o.lastCheckedAt))),
    h('div', { class: 'right' }, h('div', { class: 'price-now sm' }, money(o.priceBRL)),
      h('div', { class: 'muted small' }, o.shippingBRL !== null && o.shippingBRL !== undefined ? `+ frete ${money(o.shippingBRL)} = ${money(total)}` : 'frete não informado'),
      installmentLine(o)),
    o.url && !o.url.includes('legado.invalid') ? h('a', { class: 'icon-btn', href: o.url, target: '_blank', rel: 'noopener noreferrer nofollow', 'aria-label': 'Abrir oferta' }, icon('external', 16)) : h('span'));
}

function alertTab(p, onChange) {
  return h('div', {},
    h('p', { class: 'muted' }, 'Você será avisado no relatório diário quando o preço ficar igual ou abaixo do valor desejado. O alerta é só seu.'),
    form([{ name: 'targetPrice', label: 'Preço desejado (R$)', type: 'number', value: p.alertPrice ?? '', hint: 'Deixe vazio para remover o alerta.' }], {
      submitLabel: 'Salvar alerta',
      onSubmit: async (d) => {
        const r = await api('prefs.priceAlert', { productId: p.id, targetPrice: d.targetPrice.replace(',', '.') });
        p.alertPrice = r.alertPrice;
        toast(r.alertPrice ? `Alerta definido em ${money(r.alertPrice)}` : 'Alerta removido', 'ok');
        onChange && onChange(p, 'alert');
      }
    }));
}

/** Botão "Atualizar meus produtos" (favoritos + alertas), 1x por dia por usuário. */
export function refreshButton(onDone) {
  const info = h('span', { class: 'muted small refresh-info' });
  const btn = h('button', { class: 'btn btn-ghost' }, icon('refresh', 16), ' Atualizar meus produtos');
  const hourTxt = (hh) => (hh === null || hh === undefined ? 'na próxima rodada' : `até ${String(hh).padStart(2, '0')}h`);
  const paint = (st) => {
    btn.disabled = st.usedToday && !st.isAdmin;
    info.textContent = st.pending ? `${st.pending} na fila · previsão ${hourTxt(st.nextRunHour)}` : (st.usedToday ? 'Já pedido hoje' : `${st.products} produto(s): favoritos e alertas`);
  };
  api('refresh.status').then((st) => paint(Object.assign(st, { isAdmin: false }))).catch(() => {});
  btn.addEventListener('click', async () => {
    btn.disabled = true; btn.classList.add('loading');
    try {
      const r = await api('refresh.request');
      const parts = [];
      if (r.updatedNow) parts.push(`${r.updatedNow} atualizado(s) agora (Mercado Livre)`);
      if (r.queued) parts.push(`${r.queued} na fila, previsão ${hourTxt(r.nextRunHour)}`);
      if (r.alreadyQueued) parts.push(`${r.alreadyQueued} já estavam na fila`);
      toast(parts.join(' · ') || 'Pedido registrado', 'ok');
      paint(Object.assign(await api('refresh.status'), { isAdmin: false }));
      onDone && onDone();
    } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
    finally { btn.classList.remove('loading'); }
  });
  return h('div', { class: 'refresh-box' }, btn, info);
}
