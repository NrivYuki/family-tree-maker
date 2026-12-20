// サンプルの家系図を out/ に書き出す(Excel での表示確認用)。実行: npm run sample
'use strict';
const fs = require('fs');
const path = require('path');
const { buildXlsx } = require('../js/xlsx.js');
const { sample } = require('../js/sample.js');

const out = path.join(__dirname, '..', 'out');
fs.mkdirSync(out, { recursive: true });
for (const kind of ['term', 'name']) {
  const data = sample();
  if (kind === 'name') data.persons.forEach(p => { p.name = p.sex === 'F' ? '山田花子' : '山田太郎'; });
  const file = path.join(out, `sample-${kind}.xlsx`);
  fs.writeFileSync(file, buildXlsx(data, { oldestRight: true }));
  console.log(file);
}
