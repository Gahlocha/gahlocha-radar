import { h } from './util.js?v=1.4.5';

/** Logo quadrado oficial (imagem fornecida pelo dono do projeto). */
export function logo(size = 32) {
  const src = size > 96 ? 'img/logo-256.webp' : 'img/logo-96.webp';
  return h('img', { class: 'logo logo-img', src, width: size, height: size, alt: '', 'aria-hidden': 'true', decoding: 'async' });
}

export function logoBig(cls = 'logo-big') {
  return h('img', { class: cls, src: 'img/logo-512.webp', srcset: 'img/logo-256.webp 256w, img/logo-512.webp 512w', sizes: '240px', width: 512, height: 512, alt: 'Radar Gahlocha — monitor de preços', decoding: 'async' });
}

// Marca vetorial antiga (mantida como reserva).
export function logoSvg(size = 32) {
  return h('svg', { class: 'logo', width: size, height: size, viewBox: '0 0 48 48', 'aria-hidden': 'true' },
    h('defs', {}, h('linearGradient', { id: 'lg' + size, x1: 0, y1: 0, x2: 1, y2: 1 },
      h('stop', { offset: '0%', 'stop-color': '#9b6bff' }), h('stop', { offset: '100%', 'stop-color': '#4b2a86' }))),
    h('path', { d: 'M8 26a16 16 0 0132 0v14l-4-3-4 3-4-3-4 3-4-3-4 3-4-3z', fill: `url(#lg${size})` }),
    h('circle', { cx: 24, cy: 26, r: 9, fill: 'none', stroke: '#1a1226', 'stroke-width': 1.5, opacity: 0.6 }),
    h('circle', { cx: 24, cy: 26, r: 4.5, fill: 'none', stroke: '#1a1226', 'stroke-width': 1.5, opacity: 0.6 }),
    h('path', { d: 'M24 26L33 21', stroke: '#3ddc84', 'stroke-width': 2.5, 'stroke-linecap': 'round' }),
    h('circle', { cx: 33, cy: 21, r: 2.2, fill: '#3ddc84' }),
    h('path', { d: 'M15 19l4 2M33 19l-4 2', stroke: '#ff4d6d', 'stroke-width': 2, 'stroke-linecap': 'round' }));
}

/** Banner oficial do Radar (imagem fornecida pelo dono do projeto). */
export function banner(cls = 'banner') {
  return h('img', { class: cls, src: 'img/banner-1200.webp', srcset: 'img/banner-700.webp 700w, img/banner-1200.webp 1200w',
    sizes: '(max-width: 700px) 100vw, 700px', alt: 'Radar Gahlocha — monitor de preços', width: 1200, height: 400, decoding: 'async' });
}
