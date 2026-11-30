const fs = require('fs');
const V = process.argv[2] || '2.7';

let h = fs.readFileSync('index.html', 'utf8');
h = h.replace(/(\?v=)[\d.]+/g, '$1' + V);
h = h.replace(/<span class="ver">v[\d.]+<\/span>/, '<span class="ver">v' + V + '</span>');
fs.writeFileSync('index.html', h);

let s = fs.readFileSync('sw.js', 'utf8');
s = s.replace(/kugoo-v[\d.]+/, 'kugoo-v' + V + '.0');
s = s.replace(/(\?v=)[\d.]+/g, '$1' + V);
fs.writeFileSync('sw.js', s);

const checks = [
  ['index styles', new RegExp('styles\\.css\\?v=' + V.replace(/\./g, '\\.')).test(h)],
  ['index ver', h.includes('<span class="ver">v' + V + '</span>')],
  ['index app', new RegExp('app\\.js\\?v=' + V.replace(/\./g, '\\.')).test(h)],
  ['sw cache', s.includes("'kugoo-v" + V + ".0'")],
  ['sw app', new RegExp('app\\.js\\?v=' + V.replace(/\./g, '\\.')).test(s)],
  ['sw sync', s.includes('sync.js?v=' + V)]
];
checks.forEach(([n, ok]) => console.log((ok ? 'OK   ' : 'НЕТ  ') + n));
console.log('\nВерсия: v' + V);
