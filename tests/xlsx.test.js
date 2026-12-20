// Excel 書き出しのテスト。読み込み(readXlsxData)は DOMParser を使うため、ブラウザで確認する
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const X = require('../js/xlsx.js');
const { sample } = require('../js/sample.js');

test('CRC-32 の検査値', () => {
  assert.strictEqual(X.crc32(Buffer.from('123456789')), 0xCBF43926);
});

test('家系図・続柄・一覧のシートと、復元できる編集用データを書き出す', async () => {
  const data = sample();
  data.persons[0].name = '<山田> & "太郎"';
  const z = await X.unzip(X.buildXlsx(data, { oldestRight: true }));
  const sheets = [...(await z.read('xl/workbook.xml')).matchAll(/<sheet name="([^"]+)"[^>]*?( state="hidden")?\s+r:id/g)];
  assert.deepStrictEqual(sheets.map(s => [s[1], !!s[2]]), [['家系図', false], ['続柄', false], ['一覧', false], ['_data', true]]);

  const texts = [...(await z.read('xl/worksheets/sheet4.xml')).matchAll(/<t [^>]*>([^<]*)<\/t>/g)].map(x => x[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  assert.strictEqual(texts[0], 'kakeizu-data-v1');
  assert.deepStrictEqual(JSON.parse(texts.slice(1).join('')), data);
});

test('線種: 枠は中太線、故人は点線、親子は太線、夫婦は二重線', async () => {
  const data = sample();
  const z = await X.unzip(X.buildXlsx(data, { oldestRight: true }));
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
  const z = await X.unzip(X.buildXlsx(data, { oldestRight: true }));
  const styles = await z.read('xl/styles.xml');
  for (const s of ['<bottom style="mediumDashed"', '<bottom style="thin"', '<left style="double"']) assert.ok(styles.includes(s), s);
  const tree = await z.read('xl/worksheets/sheet1.xml');
  for (const s of ['離婚', '事実婚', '※1', '夫婦の破線: 離婚・婚姻の取消し']) assert.ok(tree.includes(`>${s}<`), s);
  const list = await z.read('xl/worksheets/sheet3.xml');
  const self = [.../<row r="2".*?<\/row>/.exec(list)[0].matchAll(/<t[^>]*>([^<]*)</g)].map(m => m[1]);
  assert.deepStrictEqual(self.slice(-3), ['fa', 'af', 'ex(離婚・婚姻の取消し)、partner(事実婚)']);
});

test('枠に収まらない長い文字は、小さい文字で書き出す', async () => {
  const name = n => '長'.repeat(n);
  const data = {
    selfId: 'a', unions: [],
    persons: [6, 7, 12].map((n, i) => ({ id: 'abc'[i], name: name(n), sex: 'M', birth: '', dead: false })),
  };
  const z = await X.unzip(X.buildXlsx(data, { oldestRight: true }));
  const styles = await z.read('xl/styles.xml'), tree = await z.read('xl/worksheets/sheet1.xml');
  const sizes = [.../<fonts.*<\/fonts>/.exec(styles)[0].matchAll(/<sz val="([\d.]+)"/g)].map(m => Number(m[1]));
  const xfs = [.../<cellXfs.*<\/cellXfs>/.exec(styles)[0].matchAll(/<xf [^>]*fontId="(\d+)"/g)].map(m => sizes[m[1]]);
  const sizeOf = n => xfs[new RegExp(`s="(\\d+)" t="inlineStr"><is><t [^>]*>${name(n)}<`).exec(tree)[1]];
  assert.strictEqual(sizeOf(6), 14);
  // 枠の高さは 20.25pt の行が 7 行。Meiryo の 1 文字の高さは、文字の大きさの約 1.5 倍
  for (const n of [7, 12]) assert.ok(sizeOf(n) * 1.5 * n <= 20.25 * 7 && sizeOf(n) >= 6, `${n} 文字: ${sizeOf(n)}pt`);
});

test('編集用データを分ける位置に 2 単位の文字があっても、文字が壊れない', async () => {
  for (const pad of [0, 1]) {
    const data = { selfId: 'a', unions: [], persons: [{ id: 'a', name: 'x'.repeat(pad) + '𠮷'.repeat(40000), sex: 'M', birth: '', dead: false }] };
    const z = await X.unzip(X.buildXlsx(data, { oldestRight: true }));
    const texts = [...(await z.read('xl/worksheets/sheet4.xml')).matchAll(/<t [^>]*>([^<]*)<\/t>/g)].map(x => x[1].replace(/&quot;/g, '"'));
    assert.ok(JSON.parse(texts.slice(1).join('')).persons[0].name === data.persons[0].name);
  }
});

test('名前の図と続柄の図を別のシートに分け、名前がなければ続柄の図だけにする', async () => {
  const data = {
    selfId: 'a', unions: [{ id: 'u', partners: ['f'], children: ['a'] }],
    persons: [['a', '山田一郎'], ['f', '山田太郎']].map(([id, name]) => ({ id, name, sex: 'M', birth: '', dead: false })),
  };
  const read = async (d, n) => {
    const z = await X.unzip(X.buildXlsx(d, { label: 'term', oldestRight: true }));
    const names = [...(await z.read('xl/workbook.xml')).matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
    const texts = [...(await z.read(`xl/worksheets/sheet${n}.xml`)).matchAll(/<t [^>]*>([^<]*)<\/t>/g)].map(m => m[1]).filter(t => !/^\d親等$/.test(t));
    return [names, texts.sort()];
  };
  assert.deepStrictEqual(await read(data, 1), [['家系図', '続柄', '一覧', '_data'], ['山田一郎', '山田太郎'].sort()]);
  assert.deepStrictEqual((await read(data, 2))[1], ['本人', '父'].sort());
  data.persons.forEach(p => { p.name = ' '; });
  assert.deepStrictEqual(await read(data, 1), [['続柄', '一覧', '_data'], ['本人', '父'].sort()]);
});

test('家名・備考を、両方の図と一覧に書き出す', async () => {
  const data = sample();
  data.persons[0].name = '山田太郎';
  data.persons[0].note = '山田家 断絶';
  const z = await X.unzip(X.buildXlsx(data, { oldestRight: true }));
  for (const n of [1, 2, 3]) assert.ok((await z.read(`xl/worksheets/sheet${n}.xml`)).includes('>山田家 断絶<'), `sheet${n}`);
});
