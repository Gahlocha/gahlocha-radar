import { h, clear, icon, money, pct, dateTime, ago, toast, modal, form, spinner, empty } from './util.js';
import { api } from './api.js';
import { state } from './state.js';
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
    h('div', { class: 'card-media', onclick: () => openProduct(p.id, { onChange }) }, productImage(p), h('div', { class: 'card-badges' }, discountBadge(p), tags),
      !p.image ? h('button', { class: 'add-photo', onclick: (e) => { e.stopPropagation(); photoDialog(p, (img) => { p.image = img; card.querySelector('.card-img').src = img; card.querySelector('.add-photo')?.remove(); }); } }, icon('plus', 14), ' Adicionar foto') : null),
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
        h('div', { class: 'row-actions' },
          p.url && !p.url.includes('legado.invalid') ? h('a', { class: 'btn btn-primary btn-sm', href: p.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'Consultar oferta', icon('external', 14)) : null,
          h('button', { class: 'btn btn-sm', onclick: () => shareProduct(p) }, icon('external', 14), ' Compartilhar'),
          (!p.image || state.isRole('curator')) ? h('button', { class: 'btn btn-sm', onclick: () => photoDialog(p, (img) => { m.panel.querySelector('.pd-img').src = img; }) }, p.image ? 'Trocar foto' : 'Adicionar foto') : null),
        p.storeCity ? h('p', { class: 'muted small' }, icon('store', 12), ` ${p.storePhysical ? 'Loja física em' : 'Loja de'} ${p.storeCity}${p.storeState ? ' / ' + p.storeState : ''}`) : null)),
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
    h('div', {}, h('strong', {}, o.store), h('div', { class: 'muted small' }, o.available ? 'Em estoque' : 'Indisponível', ' · ', ago(o.lastCheckedAt), o.storeCity ? ` · ${o.storeCity}${o.storeState ? '/' + o.storeState : ''}` : '')),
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

/** Reduz a foto no próprio aparelho (máx. 360 px) para caber na planilha (< 40 mil caracteres). */
export async function shrinkImage(file) {
  if (!/^image\//.test(file.type)) throw new Error('Escolha um arquivo de imagem.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('Não consegui abrir essa imagem.')); i.src = url; });
    for (const [max, q] of [[360, 0.72], [320, 0.6], [280, 0.5], [220, 0.45]]) {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
      let data = c.toDataURL('image/webp', q);
      if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', q);
      if (data.length < 39000) return data;
    }
    throw new Error('Foto muito pesada. Tente recortar ou usar outra.');
  } finally { URL.revokeObjectURL(url); }
}

/** Foto do produto: enviar da galeria/câmera ou colar o link da imagem. */
export function photoDialog(p, onSaved) {
  let value = '';
  const preview = h('img', { class: 'photo-preview', alt: 'Pré-visualização', hidden: true, referrerpolicy: 'no-referrer' });
  const err = h('p', { class: 'form-error' });
  const file = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'photo-file-' + p.id });
  const pick = h('label', { class: 'btn btn-primary btn-wide-inline', for: file.id }, icon('plus', 16), ' Escolher foto do celular / câmera');
  const input = h('input', { type: 'url', placeholder: 'ou cole o link da imagem (https://…)', 'aria-label': 'Link da foto' });
  const setPreview = (src) => { value = src; preview.src = src; preview.hidden = !src; err.textContent = ''; };
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    pick.classList.add('loading');
    try { setPreview(await shrinkImage(file.files[0])); input.value = ''; } catch (e) { err.textContent = e.message; } finally { pick.classList.remove('loading'); }
  });
  input.addEventListener('input', () => { const u = input.value.trim(); if (/^https:\/\//i.test(u)) setPreview(u); else if (!u) setPreview(''); });
  preview.addEventListener('error', () => { if (value.startsWith('http')) { preview.hidden = true; err.textContent = 'Não consegui abrir esse link. Use o endereço direto da imagem (.jpg, .png, .webp) ou envie a foto do celular.'; } });
  const save = h('button', { class: 'btn btn-primary' }, 'Salvar foto');
  const m = modal('Foto do produto', h('div', { class: 'form' }, file, pick, input, preview, err,
    h('p', { class: 'muted small' }, 'Dica: na página da loja, toque e segure na foto → "Copiar endereço da imagem". Ou tire um print e envie pelo botão acima.'),
    h('div', { class: 'form-actions' }, save)));
  save.addEventListener('click', async () => {
    if (!value) { err.textContent = 'Escolha uma foto ou cole um link.'; return; }
    save.disabled = true; save.classList.add('loading');
    try { const r = await api('products.setImage', { productId: p.id, image: value }); toast('Foto adicionada!', 'ok'); m.close(); onSaved && onSaved(r.image); }
    catch (e) { err.textContent = e.message; } finally { save.disabled = false; save.classList.remove('loading'); }
  });
}

export async function shareProduct(p) {
  const base = (state.meta.siteUrl && /^https?:/.test(state.meta.siteUrl) ? state.meta.siteUrl : location.href.split('#')[0]).replace(/#.*$/, '');
  const url = `${base}#/produto/${encodeURIComponent(p.id)}`;
  const text = `${p.name} — ${money(p.priceBRL)} na ${p.store} (Gahlocha Radar)`;
  try {
    if (navigator.share) await navigator.share({ title: p.name, text, url });
    else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Link copiado!', 'ok'); }
  } catch { /* compartilhamento cancelado */ }
}
