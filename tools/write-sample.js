// サンプルの家系図を out/ に書き出す(Excel での表示確認用)。実行: npm run sample
'use strict';
const fs = require('fs');
const path = require('path');
const { layout } = require('../js/layout.js');
const { buildXlsx } = require('../js/xlsx.js');
const { sample } = require('../js/sample.js');

const out = path.join(__dirname, '..', 'out');
fs.mkdirSync(out, { recursive: true });
for (const label of ['term', 'both']) {
  const data = sample();
  if (label === 'both') data.persons.forEach(p => { p.name = p.sex === 'F' ? '山田花子' : '山田太郎'; });
  const file = path.join(out, `sample-${label}.xlsx`);
  fs.writeFileSync(file, buildXlsx(data, layout(data, { label, oldestRight: true })));
  console.log(file);
}
