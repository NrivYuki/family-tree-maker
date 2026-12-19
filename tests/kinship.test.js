// 続柄と親等のテスト。期待値は、続柄の定義(伯/叔は親より年長/年少、従兄/従弟は本人より年長/年少など)と
// 民法の親等の数え方(第 726 条)から決めている
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const K = require('../js/kinship.js');
const { sample } = require('../js/sample.js');

const EXPECTED = {
  self: ['本人', 0], fa: ['父', 1], mo: ['母', 1],
  gf: ['祖父', 2], gm: ['祖母', 2], mgf: ['祖父', 2], mgm: ['祖母', 2],
  ggf: ['曽祖父', 3], ggm: ['曽祖母', 3],
  b1: ['兄', 2], b2: ['弟', 2], b3: ['妹', 2], b1w: ['兄嫁', 2], n1: ['姪', 3],
  uo: ['伯父', 3], uow: ['伯母', 3], ua: ['叔母', 3], uah: ['叔父', 3], ms: ['伯母', 3],
  gu1: ['大伯父', 4], ga1: ['大伯母', 4], ga1h: ['大伯父', 4], ga2: ['大叔母', 4],
  c1: ['従兄', 4], c3: ['従姉', 4], c2: ['従妹', 4], c4: ['従兄弟', 4],
  p1: ['従伯父', 5], p1w: ['従伯母', 5], p2: ['従叔母', 5], p2h: ['従叔父', 5], p3: ['従叔父', 5], p3w: ['従叔母', 5],
  q1: ['再従兄', 6], q1w: ['再従兄の妻', 6], q2: ['再従妹', 6], q3: ['再従弟', 6],
  r1: ['再従甥', 7], r2: ['再従姪', 7],
};

test('サンプルの全員の続柄と親等', () => {
  const data = sample();
  const info = K.computeAll(data);
  const actual = Object.fromEntries(data.persons.map(p => [p.id, [info.get(p.id).term, info.get(p.id).degree]]));
  assert.deepStrictEqual(actual, EXPECTED);
});

test('生年月日がない場合、兄弟姉妹の順序で年長・年少を判定する', () => {
  const data = sample();
  for (const p of data.persons) p.birth = '';
  const info = K.computeAll(data);
  const term = id => info.get(id).term;
  assert.deepStrictEqual(['b1', 'b2', 'uo', 'ua'].map(term), ['兄', '弟', '伯父', '叔母']);
  assert.strictEqual(term('c1'), '従兄弟', '親の異なる人物は判定できない');
});

test('配偶者とその家族', () => {
  const data = sample();
  data.persons.push(
    { id: 'w', name: '', sex: 'F', birth: '1987' }, { id: 'wf', name: '', sex: 'M', birth: '1955' },
    { id: 'wm', name: '', sex: 'F', birth: '1957' }, { id: 'wb', name: '', sex: 'M', birth: '1984' });
  data.unions.push(
    { id: 'u_w', partners: ['self', 'w'], children: [] },
    { id: 'u_wp', partners: ['wf', 'wm'], children: ['wb', 'w'] });
  const info = K.computeAll(data);
  assert.deepStrictEqual(['w', 'wf', 'wm', 'wb'].map(id => info.get(id).term), ['妻', '義父', '義母', '義兄']);
  assert.strictEqual(info.get('wf').degree, 1);
});

test('血族の配偶者の家族は、その配偶者からの続柄で表し、親等は付けない', () => {
  const data = sample();
  for (const [id, sex, birth] of [['wf', 'M', '1950'], ['wm', 'F', '1952'], ['ws', 'F', '1990'], ['wb', 'M', '1980'], ['wbw', 'F', '1981']]) {
    data.persons.push({ id, name: '', sex, birth });
  }
  data.unions.push(
    { id: 'u_wp', partners: ['wf', 'wm'], children: ['wb', 'b1w', 'ws'] },
    { id: 'u_wb', partners: ['wb', 'wbw'], children: [] });
  const info = K.computeAll(data);
  const ids = ['wf', 'wm', 'ws', 'wb', 'wbw'];
  assert.deepStrictEqual(ids.map(id => info.get(id).term), ['兄嫁の父', '兄嫁の母', '兄嫁の妹', '兄嫁の兄', '兄嫁の兄嫁']);
  for (const id of ids) assert.strictEqual(info.get(id).degree, null);
  for (const [id, want] of Object.entries(EXPECTED)) assert.deepStrictEqual([info.get(id).term, info.get(id).degree], want);
});
