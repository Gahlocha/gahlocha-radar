#!/usr/bin/env node
/**
 * Servidor local de desenvolvimento: serve docs/ e emula o Web App do Apps Script em /api.
 *   node tools/dev-server.js [--port 8080] [--seed]
 * --seed cria usuários e produtos de DEMONSTRAÇÃO (apenas local; nunca vão para a planilha real).
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createRuntime } = require('./gas-runtime');

const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]) || 8080;
const ROOT = path.join(__dirname, '..', 'docs');
const KEY = 'dev-ingest-key-local-somente-0123456789';

const rt = createRuntime({ properties: { BOOTSTRAP_ADMIN_USER: 'admin', BOOTSTRAP_ADMIN_PASSWORD: 'Admin12345', INGEST_KEY: KEY } });
rt.ctx.setup();
rt.ctx.cfgSet('siteUrl', `http://localhost:${port}/`);

function seed() {
  const c = rt.ctx;
  const admin = c.db_find('Usuarios', (u) => u.username === 'admin');
  c.db_update('Usuarios', admin, { mustChangePassword: false, name: 'Gahlocha Admin', email: 'admin@exemplo.local' });
  const mk = (username, name, role, status) => {
    c.db_insert('Usuarios', { id: c.db_newId('u'), username, usernameKey: username, name, email: '', role, status,
      passwordHash: c.sec_hashPassword('Senha12345'), mustChangePassword: false, failedCount: 0, createdAt: new Date().toISOString() });
  };
  mk('curador', 'Carla Curadora', 'curator', 'active');
  mk('joao', 'João Silva', 'user', 'active');
  mk('maria', 'Maria Souza', 'user', 'pending');

  const P = [
    ['Máscara Dye i5 Thermal', 'Dye', 'i5', 'Máscaras e lentes Dye', 'Mercado Livre', 'BRL', 1299, 1499],
    ['Máscara Dye i5 Thermal', 'Dye', 'i5', 'Máscaras e lentes Dye', 'Shopee', 'BRL', 1349, null],
    ['Lente Dye i5 Dyetanium', 'Dye', 'Lente i5', 'Máscaras e lentes Dye', 'Bravo Paintball', 'BRL', 389, 450],
    ['Máscara Virtue Vio Extend', 'Virtue', 'Vio Extend', 'Proteção facial', 'Amazon internacional', 'USD', 139.95, 159.95],
    ['Capa para cilindro HPA 68ci', 'Exalt', 'Tank Cover 68', 'Bolsas e suportes de transporte HPA', 'AliExpress', 'USD', 18.5, 29],
    ['Harness Planet Eclipse GX 4+3', 'Planet Eclipse', 'GX Harness', 'Cintos e vestuário', 'Arsenal Sports Paraguai', 'USD', 69, null],
    ['Luva HK Army Hardline', 'HK Army', 'Hardline', 'Luvas', 'Mercado Livre', 'BRL', 219.9, 279.9],
    ['Mochila tática 40L Molle', 'Invictus', 'Molle 40', 'Mochilas', 'Amazon Brasil', 'BRL', 329, 399],
    ['Patch emborrachado Gahlocha', 'Genérico', 'Patch PVC', 'Personalizações decorativas (não funcionais)', 'Shopee', 'BRL', 24.9, null],
    ['GoPro HERO12 Black', 'GoPro', 'HERO12', 'Filmagem GoPro', 'Amazon Brasil', 'BRL', 2399, 2999],
    ['RunCam Scope Cam 2 (câmera de capacete)', 'RunCam', 'Scope Cam 2', 'Filmagem RunCam', 'AliExpress', 'USD', 89, 119],
    ['Suporte de capacete NVG para GoPro', 'Wosport', 'NVG Mount', 'Suportes para câmeras', 'Mercado Livre', 'BRL', 79.9, null],
    ['Joelheira tática articulada', 'Invictus', 'Kneepad', 'Equipamentos de proteção', 'Mercado Livre', 'BRL', 119.9, 149.9],
    ['Bolsa organizadora para equipamento', 'HK Army', 'Gear Bag', 'Organização e transporte', 'Temu', 'BRL', 159, 259],
    ['Calça Infamous Pro DNA', 'Infamous', 'Pro DNA', 'Cintos e vestuário', 'Bravo Paintball', 'BRL', 699, null],
    ['Protetor de pescoço acolchoado', 'Virtue', 'Neck', 'Equipamentos de proteção', 'Shopee', 'BRL', 99, null]
  ];
  let s = 7;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const DAYS = 75;
  for (let d = DAYS; d >= 0; d--) {
    const day = new Date(Date.now() - d * 86400000); day.setHours(12, 0, 0, 0);
    const items = [];
    P.forEach((p, i) => {
      if (d > DAYS - (i % 5) * 12 && d !== 0) return; // entradas em datas diferentes
      if (i === 15 && d > 0) return; // um produto novo hoje
      const wave = Math.round((Math.sin((d + i * 3) / 9) * 0.06 + (rnd() < 0.1 ? 0.04 : 0)) * 100) / 100;
      let price = Math.round(p[6] * (1 + Math.max(wave, -0.03)) * 100) / 100;
      if (d === 0 && [0, 6, 9, 13].includes(i)) price = Math.round(p[6] * 0.74 * 100) / 100; // quedas reais hoje
      if (d < 5 && d > 0 && [0, 6, 9, 13].includes(i)) price = p[6];
      const available = !(i === 7 && d > 0 && d < 6) && !(i === 14 && d < 2);
      items.push({ name: p[0], brand: p[1], model: p[2], category: p[3], store: p[4], currency: p[5], price: available ? price : null, available,
        announcedOldPrice: p[7], url: `https://exemplo.local/${encodeURIComponent(p[4])}/${i}`, checkedAt: day.toISOString(), shippingBRL: i % 3 === 0 ? 0 : i % 3 === 1 ? 19.9 : null });
    });
    if (items.length) rt.ctx.ing_batch(items, 'automacao', null);
  }
  rt.call('requests.create', { name: 'Máscara Dye i6', brand: 'Dye', model: 'i6', category: 'Máscaras e lentes Dye', targetPrice: '1100' },
    rt.call('auth.login', { username: 'joao', password: 'Senha12345' }).data.token);
  rt.ctx.rep_dailyJob();
  console.log('Dados de demonstração criados: admin/Admin12345, curador/Senha12345, joao/Senha12345 (maria pendente).');
}
if (args.includes('--seed')) seed();
else console.log('Admin inicial: admin / Admin12345 (troca obrigatória no 1º acesso).');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 3e6) req.destroy(); });
    req.on('end', () => {
      const out = rt.ctx.doPost({ postData: { contents: body } });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(out.getContent());
    });
    return;
  }
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.normalize(path.join(ROOT, url === '/' ? 'index.html' : url));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Não encontrado'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(port, () => console.log(`Gahlocha Radar local em http://localhost:${port}  (chave de ingestão local: ${KEY})`));

module.exports = { rt };
