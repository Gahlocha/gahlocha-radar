import { h, icon } from './util.js';
import { state } from './state.js';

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

const fmt = (t) => [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map((v) => String(v).padStart(2, '0')).join(':');

/** Cronômetro: próxima pesquisa do ChatGPT e próxima verificação da fila (a cada 5 min). */
export function updateCountdown() {
  const sc = state.meta.schedule || { searchHours: [9], queueEveryMin: 5, timeZone: 'America/Sao_Paulo' };
  const tz = sc.timeZone || 'America/Sao_Paulo';
  const big = h('strong', { class: 'cd-time' }, '--:--:--');
  const label = h('span', { class: 'cd-label' }, 'Próxima pesquisa');
  const queue = h('span', { class: 'cd-sub' });
  const ring = h('svg', { class: 'cd-ring', viewBox: '0 0 44 44', 'aria-hidden': 'true' },
    h('circle', { cx: 22, cy: 22, r: 19, class: 'cd-track' }), h('circle', { cx: 22, cy: 22, r: 19, class: 'cd-bar', 'stroke-dasharray': '119.4', 'stroke-dashoffset': '119.4' }));
  const box = h('div', { class: 'countdown', role: 'timer', 'aria-live': 'off' }, ring, h('div', { class: 'cd-text' }, label, big, queue));
  let attached = false;
  const tick = () => {
    if (box.isConnected) attached = true;
    else if (attached) { clearInterval(timer); return; } // saiu da tela: para o cronômetro
    const n = secondsUntil(sc.searchHours, tz);
    if (!n) { big.textContent = '—'; return; }
    big.textContent = fmt(n.secs);
    const when = new Date(Date.now() + n.secs * 1000);
    const dia = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit' }).format(when).replace('.', '');
    const hoje = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit' }).format(new Date());
    const diaNum = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit' }).format(when);
    label.textContent = `Próxima pesquisa · ${diaNum === hoje ? 'hoje, ' + diaNum : dia} às ${String(n.hour).padStart(2, '0')}:00`;
    box.title = `Próxima atualização: ${dia} às ${String(n.hour).padStart(2, '0')}:00 (horário de Brasília)`;
    // anel: fração do intervalo entre a pesquisa anterior e a próxima
    const hrs = sc.searchHours.slice().sort((a, b) => a - b);
    const idx = hrs.indexOf(n.hour);
    const prev = hrs[(idx - 1 + hrs.length) % hrs.length];
    const gap = ((n.hour - prev + 24) % 24 || 24) * 3600;
    const frac = Math.max(0, Math.min(1, 1 - n.secs / gap));
    ring.querySelector('.cd-bar').setAttribute('stroke-dashoffset', String(119.4 * (1 - frac)));
    const every = (sc.queueEveryMin || 5) * 60;
    const p = nowParts(tz);
    const q = every - ((p.m * 60 + p.s) % every);
    queue.textContent = `Fila do Radar em ${Math.floor(q / 60)}:${String(q % 60).padStart(2, '0')}`;
    box.classList.toggle('soon', n.secs < 600);
  };
  const timer = setInterval(tick, 1000);
  tick();
  return box;
}
