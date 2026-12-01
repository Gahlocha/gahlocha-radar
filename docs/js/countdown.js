import { h } from './util.js?v=1.4.5';
import { state } from './state.js?v=1.4.5';

// Hora atual no fuso do Radar (Brasília), independente do fuso do aparelho.
function nowParts(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { h: +p.hour % 24, m: +p.minute, s: +p.second };
}

/** Segundos até a próxima hora cheia da lista (ex.: [9,12,15,18,21]). */
export function secondsUntil(hours, tz, parts) {
  const n = parts || nowParts(tz);
  const nowSec = n.h * 3600 + n.m * 60 + n.s;
  const list = (hours || []).slice().sort((a, b) => a - b);
  if (!list.length) return null;
  for (const hr of list) if (hr * 3600 > nowSec) return { secs: hr * 3600 - nowSec, hour: hr };
  return { secs: 86400 - nowSec + list[0] * 3600, hour: list[0] };
}

const pad = (v) => String(v).padStart(2, '0');

function whenLabel(secs, hour, tz) {
  const when = new Date(Date.now() + secs * 1000);
  const f = (o, d) => new Intl.DateTimeFormat('pt-BR', Object.assign({ timeZone: tz }, o)).format(d);
  const dm = f({ day: '2-digit', month: '2-digit' }, when);
  const today = f({ day: '2-digit', month: '2-digit' }, new Date());
  const tomorrow = f({ day: '2-digit', month: '2-digit' }, new Date(Date.now() + 86400000));
  const wd = f({ weekday: 'long' }, when);
  const rel = dm === today ? 'Hoje' : dm === tomorrow ? 'Amanhã' : wd.charAt(0).toUpperCase() + wd.slice(1);
  return { rel, date: dm, time: `${pad(hour)}:00`, full: `${wd}, ${f({ day: '2-digit', month: 'long' }, when)} às ${pad(hour)}:00` };
}

/** Bloco de dígito com animação ao trocar. */
function unit(label) {
  const val = h('span', { class: 'cdx-val' }, '00');
  const el = h('div', { class: 'cdx-unit' }, h('div', { class: 'cdx-box' }, val), h('span', { class: 'cdx-ulabel' }, label));
  return { el, set(v) { const t = pad(v); if (val.textContent !== t) { val.textContent = t; el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick'); } } };
}

/** Cronômetro grande: próxima pesquisa do ChatGPT (data + hora) e próxima verificação da fila. */
export function updateCountdown() {
  const sc = state.meta.schedule || { searchHours: [9, 12, 15, 18, 21], queueEveryMin: 5, timeZone: 'America/Sao_Paulo' };
  const tz = sc.timeZone || 'America/Sao_Paulo';
  const H = unit('horas'), M = unit('min'), S = unit('seg');
  const rel = h('span', { class: 'cdx-rel' }, '—');
  const date = h('span', { class: 'cdx-date' }, '');
  const time = h('span', { class: 'cdx-time' }, '');
  const bar = h('div', { class: 'cdx-bar' }, h('span', {}));
  const queue = h('span', { class: 'cdx-queue' });
  const slots = h('div', { class: 'cdx-slots' }, (sc.searchHours || []).slice().sort((a, b) => a - b).map((hr) => h('span', { class: 'cdx-slot', dataset: { h: hr } }, `${pad(hr)}h`)));
  const box = h('section', { class: 'cdx', role: 'timer', 'aria-label': 'Cronômetro da próxima atualização' },
    h('div', { class: 'cdx-glow', 'aria-hidden': 'true' }),
    h('div', { class: 'cdx-head' },
      h('div', {}, h('span', { class: 'cdx-kicker' }, h('span', { class: 'cdx-dot' }), 'Próxima atualização'),
        h('div', { class: 'cdx-when' }, rel, h('span', { class: 'cdx-sep' }, '·'), date, h('span', { class: 'cdx-sep' }, '·'), time)),
      slots),
    h('div', { class: 'cdx-digits' }, H.el, h('span', { class: 'cdx-colon' }, ':'), M.el, h('span', { class: 'cdx-colon' }, ':'), S.el),
    bar,
    h('div', { class: 'cdx-foot' }, queue, h('span', { class: 'cdx-tz' }, 'Horário de Brasília')));
  let attached = false;
  const tick = () => {
    if (box.isConnected) attached = true;
    else if (attached) { clearInterval(timer); return; }
    const n = secondsUntil(sc.searchHours, tz);
    if (!n) return;
    H.set(Math.floor(n.secs / 3600)); M.set(Math.floor((n.secs % 3600) / 60)); S.set(n.secs % 60);
    const w = whenLabel(n.secs, n.hour, tz);
    rel.textContent = w.rel; date.textContent = w.date; time.textContent = w.time; box.title = `Próxima atualização: ${w.full} (horário de Brasília)`;
    const hrs = (sc.searchHours || []).slice().sort((a, b) => a - b);
    const prev = hrs[(hrs.indexOf(n.hour) - 1 + hrs.length) % hrs.length];
    const gap = ((n.hour - prev + 24) % 24 || 24) * 3600;
    bar.firstChild.style.width = `${Math.max(2, Math.min(100, (1 - n.secs / gap) * 100))}%`;
    slots.querySelectorAll('.cdx-slot').forEach((s) => s.classList.toggle('next', +s.dataset.h === n.hour));
    const every = (sc.queueEveryMin || 5) * 60, p = nowParts(tz), q = every - ((p.m * 60 + p.s) % every);
    queue.textContent = `⚡ Fila do Radar processa em ${Math.floor(q / 60)}:${pad(q % 60)}`;
    box.classList.toggle('soon', n.secs < 600);
  };
  const timer = setInterval(tick, 1000);
  tick();
  return box;
}
