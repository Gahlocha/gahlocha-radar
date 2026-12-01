// Carimba a versão em todos os imports dos módulos do site (evita cache antigo no celular).
// Uso: node tools/stamp.js 1.4.5
const fs = require('fs'), path = require('path');
const v = process.argv[2]; if (!v) { console.error('informe a versão'); process.exit(1); }
const root = path.join(__dirname, '..', 'docs');
const walk = (d) => fs.readdirSync(d).flatMap((f) => { const p = path.join(d, f); return fs.statSync(p).isDirectory() ? walk(p) : [p]; });
for (const f of walk(path.join(root, 'js')).filter((x) => x.endsWith('.js'))) {
  const s = fs.readFileSync(f, 'utf8').replace(/(from\s+'|import\(\s*')(\.{1,2}\/[^'?]+\.js)(\?v=[^']*)?'/g, `$1$2?v=${v}'`);
  fs.writeFileSync(f, s);
}
const idx = path.join(root, 'index.html');
fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace(/\?v=[\d.]+/g, `?v=${v}`));
console.log('versão carimbada:', v);
