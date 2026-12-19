// Excel 書き出しのテスト。読み込み(readXlsxData)は DOMParser を使うため、ブラウザで確認する
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const X = require('../js/xlsx.js');
const { layout } = require('../js/layout.js');
const { sample } = require('../js/sample.js');

test('CRC-32 の検査値', () => {
  assert.strictEqual(X.crc32(Buffer.from('123456789')), 0xCBF43926);
});

test('3 つのシートと、復元できる編集用データを書き出す', async () => {
  const data = sample();
  data.persons[0].name = '<山田> & "太郎"';
  const z = await X.unzip(X.buildXlsx(data, layout(data, { label: 'both', oldestRight: true })));
  const sheets = [...(await z.read('xl/workbook.xml')).matchAll(/<sheet name="([^"]+)"[^>]*?( state="hidden")?\s+r:id/g)];
  assert.deepStrictEqual(sheets.map(s => [s[1], !!s[2]]), [['家系図', false], ['一覧', false], ['_data', true]]);

  const texts = [...(await z.read('xl/worksheets/sheet3.xml')).matchAll(/<t [^>]*>([^<]*)<\/t>/g)].map(x => x[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  assert.strictEqual(texts[0], 'kakeizu-data-v1');
  assert.deepStrictEqual(JSON.parse(texts.slice(1).join('')), data);
});

test('線種: 枠は中太線、故人は点線、親子は太線、夫婦は二重線', async () => {
  const data = sample();
  const z = await X.unzip(X.buildXlsx(data, layout(data, { label: 'term', oldestRight: true })));
  const styles = await z.read('xl/styles.xml');
  for (const s of ['medium', 'dotted', 'thick', 'double']) assert.ok(styles.includes(`style="${s}"`), s);
});

test('離婚は破線、事実婚は一重線、養子への線は二重線で書き出し、一覧に状態を載せる', async () => {
  const person = (id, sex) => ({ id, name: id, sex, birth: '', dead: false });
  const data = {
    selfId: 'self',
    persons: [person('self', 'M'), person('ex', 'F'), person('partner', 'F'), person('kid', 'F'), person('af', 'M'), person('fa', 'M')],
    unions: [
      { id: 'u1', partners: ['self', 'ex'], children: ['kid'], status: 'divorced' },
      { id: 'u2', partners: ['self', 'partner'], children: [], status: 'partner' },
      { id: 'u3', partners: ['fa'], children: ['self'] },
      { id: 'u4', partners: ['af'], children: ['self'], adopted: { self: { kind: 'normal', ended: false, date: '' } } },
    ],
  };
  const z = await X.unzip(X.buildXlsx(data, layout(data, { label: 'term', oldestRight: true })));
  const styles = await z.read('xl/styles.xml');
  for (const s of ['<bottom style="mediumDashed"', '<bottom style="thin"', '<left style="double"']) assert.ok(styles.includes(s), s);
  const tree = await z.read('xl/worksheets/sheet1.xml');
  for (const s of ['離婚', '事実婚', '※1', '夫婦の破線: 離婚・婚姻の取消し']) assert.ok(tree.includes(`>${s}<`), s);
  const list = await z.read('xl/worksheets/sheet2.xml');
  const self = [.../<row r="2".*?<\/row>/.exec(list)[0].matchAll(/<t[^>]*>([^<]*)</g)].map(m => m[1]);
  assert.deepStrictEqual(self.slice(-3), ['fa', 'af', 'ex(離婚・婚姻の取消し)、partner(事実婚)']);
});
