/* Прогон всех наборов по очереди в отдельных процессах */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const suites = [
  'check', 'functional', 'features', 'calc', 'orders', 'dock', 'notify', 'links',
  'zone', 'v3', 'invoice', 'v33', 'v34', 'v35', 'v37', 'v38', 'v39', 'metrolist',
  'ocr', 'backup', 'palette', 'print', 'migrate', 'pwa', 'docklayout', 'v40', 'v41',
  'v50', 'v52', 'v53', 'v54', 'v55', 'v56', 'fit33', 'fit37', 'fit38', 'fit39'
];
const URL = process.argv[2] || 'http://127.0.0.1:8793/';
let port = 25000;
const results = [];
try { fs.writeFileSync('tools/.lastrun.log', ''); } catch (e) {}

function run(name) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [`tools/${name}.mjs`, URL, String(port++)], {
      cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.on('close', (code) => {
      const fails = out.split('\n').filter(l => l.startsWith('FAIL'));
      const summary = out.split('\n').filter(l => /ПРОВЕРОК ПРОЙДЕНЫ|ПРОВАЛЕНО/.test(l)).pop() || '';
      results.push({ name, code, fails, summary: summary.trim() });
      const line = `${fails.length || code ? 'FAIL' : 'OK  '}  ${name.padEnd(12)} ${summary.trim()}\n`;
      try { fs.appendFileSync('tools/.lastrun.log', line); } catch (e) {}
      console.log(line.trimEnd());
      fails.slice(0, 6).forEach(f => {
        try { fs.appendFileSync('tools/.lastrun.log', '        ' + f.trim() + '\n'); } catch (e) {}
        console.log('        ' + f.trim());
      });
      resolve();
    });
  });
}

for (const s of suites) {
  if (!fs.existsSync(`tools/${s}.mjs`)) { console.log('нет файла ' + s); continue; }
  await run(s);
}

const bad = results.filter(r => r.fails.length || r.code);
console.log('\n' + '='.repeat(56));
console.log(bad.length ? `НАБОРОВ С ПРОВАЛАМИ: ${bad.length} — ${bad.map(b => b.name).join(', ')}` : `ВСЕ ${results.length} НАБОРОВ ПРОЙДЕНЫ`);
const total = results.reduce((a, r) => a + (Number((r.summary.match(/(\d+)/) || [0])[1]) || 0), 0);
console.log('проверок всего: ' + total);
fs.writeFileSync('tools/.lastrun.json', JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
