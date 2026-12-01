// Utilitários de UI. Todo texto entra no DOM como textContent (sem innerHTML com dados).

export function h(tag, attrs, ...children) {
  const svgTags = /^(svg|path|circle|line|polyline|polygon|rect|g|text|defs|linearGradient|stop)$/;
  const el = svgTags.test(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.setAttribute('class', v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'href' || k === 'src') { const u = safeUrl(v, k === 'href'); if (u) el.setAttribute(k, u); }
    else if (k === 'value' && 'value' in el) el.value = v;
    else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el, ...children) { el.replaceChildren(); append(el, children); return el; }

export function safeUrl(u, allowHash) {
  const s = String(u || '').trim();
  if (allowHash && (s.startsWith('#') || s.startsWith('./'))) return s;
  if (/^(\.\/)?img\/[\w\-.]+$/.test(s)) return s; // imagens do próprio site
  if (/^data:image\/(png|jpeg|webp|gif|svg\+xml);/i.test(s)) return s;
  return /^https?:\/\//i.test(s) ? s : '';
}

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export function money(v, currency = 'BRL') {
  if (v === null || v === undefined || v === '' || isNaN(v)) return '—';
  if (currency === 'BRL') return brl.format(v);
  try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(v); } catch { return currency + ' ' + Number(v).toFixed(2); }
}

export function pct(v) { return v === null || v === undefined ? '' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`; }

export function dateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function dateShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

export function ago(iso) {
  if (!iso) return 'nunca';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const hh = Math.round(m / 60);
  if (hh < 24) return `há ${hh} h`;
  const d = Math.round(hh / 24);
  return d === 1 ? 'ontem' : `há ${d} dias`;
}

export function debounce(fn, ms = 300) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/* ---------- Ícones (SVG próprios, traço simples) ---------- */
const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  heart: 'M12 20s-7-4.4-9-9a5 5 0 019-3 5 5 0 019 3c-2 4.6-9 9-9 9z',
  plus: 'M12 5v14M5 12h14',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  chart: 'M4 19h16M6 16l4-5 3 3 5-7',
  store: 'M4 9l1-5h14l1 5M4 9h16v11H4zM9 20v-6h6v6',
  bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4zM10 20a2 2 0 004 0',
  eyeOff: 'M3 3l18 18M10.6 6.1A9.8 9.8 0 0112 6c5 0 9 6 9 6a17 17 0 01-3 3.4M6.6 6.6C4.3 8.1 3 12 3 12s4 6 9 6c1.4 0 2.7-.4 3.9-1',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  filter: 'M4 5h16l-6 8v6l-4-1v-5z',
  x: 'M6 6l12 12M18 6L6 18',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  report: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3',
  check: 'M5 12l5 5 9-10',
  trend: 'M4 17l6-6 4 4 6-8',
  box: 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  refresh: 'M4 4v6h6M20 20v-6h-6M5 15a7 7 0 0012 3M19 9A7 7 0 007 6',
  menu: 'M4 6h16M4 12h16M4 18h16'
};
export function icon(name, size = 20) {
  return h('svg', { class: 'ico', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    h('path', { d: ICONS[name] || ICONS.box }));
}

/* ---------- Toast ---------- */
export function toast(msg, kind = 'info') {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(box); }
  const t = h('div', { class: `toast toast-${kind}` }, msg);
  box.appendChild(t);
  setTimeout(() => t.classList.add('out'), 3200);
  setTimeout(() => t.remove(), 3700);
}

/* ---------- Modal / bottom sheet ---------- */
export function modal(title, body, { wide = false, onClose } = {}) {
  const prevFocus = document.activeElement;
  const close = () => { wrap.remove(); document.body.classList.remove('no-scroll'); document.removeEventListener('keydown', esc); onClose && onClose(); prevFocus && prevFocus.focus && prevFocus.focus(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const panel = h('div', { class: 'modal-panel' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'modal-head' }, h('h2', {}, title), h('button', { class: 'icon-btn', 'aria-label': 'Fechar', onclick: close }, icon('x'))),
    h('div', { class: 'modal-body' }, body));
  const wrap = h('div', { class: 'modal', onclick: (e) => { if (e.target === wrap) close(); } }, panel);
  document.body.appendChild(wrap);
  document.body.classList.add('no-scroll');
  document.addEventListener('keydown', esc);
  setTimeout(() => { const f = panel.querySelector('input,select,textarea'); (f || panel.querySelector('.modal-head .icon-btn')).focus({ preventScroll: true }); }, 30);
  return { close, panel, body: panel.querySelector('.modal-body') };
}

/**
 * Formulário genérico.
 * fields: [{ name, label, type: text|number|password|email|url|textarea|select|checkbox, options, value, required, hint }]
 */
export function form(fields, { submitLabel = 'Salvar', onSubmit, secondary } = {}) {
  const f = h('form', { class: 'form', novalidate: true });
  const err = h('p', { class: 'form-error', role: 'alert' });
  for (const fd of fields) {
    const id = 'f_' + fd.name + '_' + Math.random().toString(36).slice(2, 7);
    let input;
    if (fd.type === 'textarea') input = h('textarea', { id, name: fd.name, rows: fd.rows || 3, maxlength: fd.max || 1000, required: fd.required }, fd.value || '');
    else if (fd.type === 'select') input = h('select', { id, name: fd.name, required: fd.required },
      (fd.options || []).map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: String(fd.value ?? '') === String(v) }, l); }));
    else if (fd.type === 'checkbox') {
      f.appendChild(h('label', { class: 'check' }, h('input', { type: 'checkbox', name: fd.name, checked: !!fd.value }), h('span', {}, fd.label)));
      continue;
    } else input = h('input', { id, name: fd.name, type: fd.type === 'number' ? 'text' : (fd.type || 'text'), /* número como texto: aceita vírgula no teclado pt-BR */ value: fd.value ?? '', required: fd.required, autocomplete: fd.autocomplete || 'off',
      inputmode: fd.type === 'number' ? 'decimal' : null, pattern: fd.type === 'number' ? '[0-9]*[.,]?[0-9]*' : null, maxlength: fd.max || 300, placeholder: fd.placeholder || '' });
    f.appendChild(h('div', { class: 'field' }, h('label', { for: id }, fd.label, fd.required ? h('span', { class: 'req' }, ' *') : null), input, fd.hint ? h('small', {}, fd.hint) : null));
  }
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, submitLabel);
  f.append(err, h('div', { class: 'form-actions' }, secondary || null, btn));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const data = {};
    for (const fd of fields) {
      const el = f.elements[fd.name];
      data[fd.name] = fd.type === 'checkbox' ? el.checked : el.value.trim();
      if (fd.required && !data[fd.name]) { err.textContent = `Preencha: ${fd.label}`; el.focus(); return; }
    }
    btn.disabled = true; btn.classList.add('loading');
    try { await onSubmit(data, f); } catch (x) { err.textContent = x.message || 'Erro.'; } finally { btn.disabled = false; btn.classList.remove('loading'); }
  });
  return f;
}

export function confirmBox(message, { okLabel = 'Confirmar', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal('Confirmar', h('div', {}, h('p', {}, message), h('div', { class: 'form-actions' },
      h('button', { class: 'btn', onclick: () => { done = true; m.close(); resolve(false); } }, 'Cancelar'),
      h('button', { class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), onclick: () => { done = true; m.close(); resolve(true); } }, okLabel))),
    { onClose: () => { if (!done) resolve(false); } });
  });
}

export function spinner(label = 'Carregando…') { return h('div', { class: 'loading-box', role: 'status' }, h('span', { class: 'spin' }), label); }
export function empty(text, action) { return h('div', { class: 'empty' }, h('p', {}, text), action || null); }
