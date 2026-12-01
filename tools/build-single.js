// Junta backend/*.gs num único arquivo (backend/dist/Radar.gs) para colar no editor do Apps Script.
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', 'backend');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort();
const out = ['/** Gahlocha Radar — backend em arquivo único (gerado por tools/build-single.js). Não edite aqui. */'];
for (const f of files) out.push(`\n/* ======================= ${f} ======================= */\n`, fs.readFileSync(path.join(dir, f), 'utf8'));
fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
fs.writeFileSync(path.join(dir, 'dist', 'Radar.gs'), out.join('\n'));
console.log('backend/dist/Radar.gs', files.length, 'arquivos');
