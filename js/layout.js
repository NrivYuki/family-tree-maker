// 家系図をセルの格子に配置する。結果は画面表示と Excel 書き出しの両方で使う
// 人物 1 人 = 横 2 セル × 縦 7 セルの枠。枠の間隔は横 2 セル、世代の間隔は縦 2 セル
(function (root) {
  'use strict';
  const K = root.Kinship || (typeof require !== 'undefined' ? require('./kinship.js') : null);

  // 親等ごとの塗りの色。本人・配偶者・7 親等以上は白
  const DEGREE_COLORS = {
    1: 'EA9999', 2: '9FC5E8', 3: 'FFE599', 4: 'B6D7A8', 5: 'D5A6BD', 6: 'B4A7D6',
  };
  const WHITE = 'FFFFFF';

  const BOX_W = 2, BOX_H = 7, SLOT = 4, GEN_H = 9;
  const COL0 = 1, ROW0 = 7;

  function colorFor(inf) {
    if (!inf || inf.degree === null || inf.kind === 'self' || inf.kind === 'spouse' || inf.kind === 'none') return WHITE;
    return DEGREE_COLORS[inf.degree] || WHITE;
  }

  // 枠の中の文字。縦書きの列ごとに分ける(右の列が続柄、左の列が名前)
  // dc: 枠の左端からの列のずれ、w: 列の幅
  function partsFor(p, inf, mode) {
    const term = (inf && inf.term) || '';
    const name = (p.name || '').trim();
    mode = mode || 'term';
    if (mode === 'term') return [{ dc: 0, w: BOX_W, text: term || name }];
    if (mode === 'name') return [{ dc: 0, w: BOX_W, text: name || term }];
    if (term && name) return [{ dc: 1, w: 1, text: term }, { dc: 0, w: 1, text: name }];
    return [{ dc: 0, w: BOX_W, text: term || name }];
  }

  // opts: { label: 'both'|'term'|'name', oldestRight: true|false }
  function layout(data, opts) {
    opts = opts || {};
    const ix = K.buildIndex(data);
    const info = K.computeAll(data);
    const gen = K.generations(data, ix);

    // 夫婦の枠は、親が登録されている側(両方なら partners[0])の家系に配置する
    const homeOf = new Map();
    for (const u of data.unions) {
      if (!u.partners.length) continue;
      const withParents = u.partners.filter(p => ix.childUnion.has(p));
      homeOf.set(u, withParents.length ? withParents[0] : u.partners[0]);
    }
    const ownUnions = p => (ix.unionsOf.get(p) || []).filter(u => homeOf.get(u) === p);

    // 夫婦の両方に親が登録されている場合:
    // 一方の家系の右に配偶者の家系を並べ、夫婦を隣り合わせる。
    // そのため、一方は兄弟姉妹の右端、配偶者は左端に配置する(親・祖父母の世代も同じ)
    function pathUp(x) {
      const path = [x];
      for (let cur = x; ix.childUnion.has(cur);) {
        const pu = ix.childUnion.get(cur);
        const h = homeOf.get(pu);
        if (!h || path.includes(h)) break;
        path.push(h);
        cur = h;
      }
      return path;
    }
    const toRight = new Set(), toLeft = new Set();
    const crossByRoot = new Map(); // 配偶者の家系の最上位の人物 → { p, q }
    for (const u of data.unions) {
      if (u.partners.length !== 2) continue;
      const p = homeOf.get(u), q = u.partners.find(x => x !== p);
      if (!ix.childUnion.has(p) || !ix.childUnion.has(q)) continue;
      const coupled = ownUnions(p).filter(x => x.partners.length > 1);
      if (coupled[0] !== u) continue; // 配偶者が右に並ぶ夫婦だけ
      const pp = pathUp(p), qp = pathUp(q);
      const qRoot = qp[qp.length - 1];
      if (pp.includes(qRoot) || qp.includes(pp[pp.length - 1]) || crossByRoot.has(qRoot)) continue;
      pp.forEach(x => toRight.add(x));
      qp.forEach(x => toLeft.add(x));
      crossByRoot.set(qRoot, { p, q });
    }
    const displayOrder = arr => {
      const a = opts.oldestRight ? arr.slice().reverse() : arr.slice();
      return [...a.filter(x => toLeft.has(x)), ...a.filter(x => !toLeft.has(x) && !toRight.has(x)), ...a.filter(x => toRight.has(x) && !toLeft.has(x))];
    };

    // 配偶者の枠は夫婦側で配置済みのため、配偶者の家系では幅だけを確保する
    const ghost = new Map(); // id → 確保する幅
    const visiting = new Set();
    function measure(p) {
      if (ghost.has(p)) return { width: ghost.get(p), row: [{ id: p, ghost: true }], pi: 0, groups: [], rowOff: 0, kidsOff: 0 };
      if (visiting.has(p)) return { width: 1, row: [{ id: p }], pi: 0, groups: [], rowOff: 0, kidsOff: 0 };
      visiting.add(p);
      const own = ownUnions(p);
      const coupled = own.filter(u => u.partners.length > 1);
      const single = own.filter(u => u.partners.length === 1);
      const right = coupled[0], left = coupled[1], extra = coupled.slice(2);
      const other = u => u.partners.find(x => x !== p);
      const row = [];
      if (left) row.push({ id: other(left), union: left });
      const pi = row.length;
      row.push({ id: p });
      if (right) row.push({ id: other(right), union: right });
      for (const u of extra) row.push({ id: other(u), union: u });

      const groups = [];
      for (const u of [...(left ? [left] : []), ...single, ...(right ? [right] : []), ...extra]) {
        const kids = displayOrder(u.children).map(c => ({ id: c, block: measure(c) }));
        let drop;
        if (u.partners.length === 1) drop = { type: 'single', slot: pi };
        else {
          const si = row.findIndex(r => r.union === u);
          drop = { type: 'couple', a: Math.min(si, pi), b: Math.max(si, pi) };
        }
        groups.push({ union: u, drop, kids });
      }
      visiting.delete(p);
      const kidsW = groups.reduce((s, g) => s + g.kids.reduce((t, k) => t + k.block.width, 0), 0);
      // 親からの線の真下に、子が奇数人なら中央の子、偶数人なら中央の 2 人の中間が来るようにずらす(半スロット単位)
      const kidsWithDrop = groups.filter(g => g.kids.length);
      if (kidsWithDrop.length === 1) {
        const g = kidsWithDrop[0];
        const dropRel = g.drop.type === 'single'
          ? g.drop.slot * SLOT + 1
          : Math.floor((g.drop.a * SLOT + BOX_W + g.drop.b * SLOT) / 2);
        const anchors = [];
        let cum = 0;
        for (const { block: k } of g.kids) { anchors.push((cum + k.rowOff + k.pi) * SLOT + 1); cum += k.width; }
        const n = anchors.length;
        const target = n % 2 ? anchors[(n - 1) / 2] : (anchors[n / 2 - 1] + anchors[n / 2]) / 2;
        const d = Math.round((dropRel - target) / SLOT * 2) / 2; // 子の並びの左端 - 親の並びの左端(スロット数)
        const rowOff = Math.max(0, -d), kidsOff = Math.max(0, d);
        return { width: Math.max(rowOff + row.length, kidsOff + kidsW), row, pi, groups, rowOff, kidsOff };
      }
      const width = Math.max(row.length, kidsW, 1);
      return {
        width, row, pi, groups,
        rowOff: Math.floor((width - row.length) / 2),
        kidsOff: Math.floor((width - kidsW) / 2),
      };
    }

    const gens = data.persons.map(p => gen.get(p.id) || 0);
    const minGen = gens.length ? Math.min(...gens) : 0;
    const rowOf = p => ROW0 + ((gen.get(p) || 0) - minGen) * GEN_H;
    const colOfSlot = s => COL0 + s * SLOT;

    const boxes = [];
    const H = new Set(); // "r,c": セル (r,c) の下の辺
    const V = new Set(); // "r,c": セル (r,c) の左の辺
    const D = new Set(); // "r,c": セル (r,c) の下の辺(夫婦をつなぐ二重線)
    const key = (r, c) => r + ',' + c;
    let maxCol = 0, maxRow = 0;

    function addBox(id, col, row) {
      const p = ix.byId.get(id);
      const inf = info.get(id);
      const parts = partsFor(p, inf, opts.label);
      boxes.push({
        id, col, row, w: BOX_W, h: BOX_H, parts,
        text: parts.map(x => x.text).join(' '),
        fill: colorFor(inf),
        dotted: !!p.dead,
      });
      maxCol = Math.max(maxCol, col + BOX_W);
      maxRow = Math.max(maxRow, row + BOX_H);
    }

    const placedAt = new Map(); // id → { block, x0 }
    function place(block, x0, p) {
      const top = rowOf(p);
      placedAt.set(p, { block, x0 });
      block.row.forEach((r, i) => { if (!r.ghost) addBox(r.id, colOfSlot(x0 + block.rowOff + i), top); });
      let kx = x0 + block.kidsOff;
      for (const g of block.groups) {
        let dropB, startRow;
        if (g.drop.type === 'single') {
          dropB = colOfSlot(x0 + block.rowOff + g.drop.slot) + 1;
          startRow = top + BOX_H;
        } else {
          const ca = colOfSlot(x0 + block.rowOff + g.drop.a);
          const cb = colOfSlot(x0 + block.rowOff + g.drop.b);
          // 夫婦の線は二重線で、枠の上から 1 セル下の高さ
          for (let c = ca + BOX_W; c < cb; c++) D.add(key(top, c));
          dropB = Math.floor((ca + BOX_W + cb) / 2);
          startRow = top + 1;
        }
        if (!g.kids.length) continue;
        const barRow = top + BOX_H;
        for (let r = startRow; r <= barRow; r++) V.add(key(r, dropB));
        const anchors = [];
        for (const k of g.kids) {
          const ax = colOfSlot(kx + k.block.rowOff + k.block.pi) + 1;
          anchors.push(ax);
          const childTop = rowOf(k.id);
          for (let r = barRow + 1; r < childTop; r++) V.add(key(r, ax));
          place(k.block, kx, k.id);
          kx += k.block.width;
        }
        const lo = Math.min(dropB, ...anchors), hi = Math.max(dropB, ...anchors);
        for (let c = lo; c < hi; c++) H.add(key(barRow, c));
      }
    }

    // 各家系の最上位: 親が未登録で、夫婦の枠を配置する側の人物(または独身の人物)
    const roots = data.persons.filter(p =>
      !ix.childUnion.has(p.id) &&
      (ownUnions(p.id).length > 0 || !(ix.unionsOf.get(p.id) || []).length));
    roots.sort((a, b) => (gen.get(a.id) || 0) - (gen.get(b.id) || 0));
    let x = 0;
    for (const r of roots.filter(r => !crossByRoot.has(r.id))) {
      const block = measure(r.id);
      place(block, x, r.id);
      x += block.width + 1;
    }

    // block を x0 に配置したときの、id の枠の位置(スロット数)
    function slotIn(block, id, x0) {
      const i = block.row.findIndex(r => r.id === id);
      if (i >= 0) return x0 + block.rowOff + i;
      let kx = x0 + block.kidsOff;
      for (const g of block.groups) for (const k of g.kids) {
        const s = slotIn(k.block, id, kx);
        if (s !== null) return s;
        kx += k.block.width;
      }
      return null;
    }
    const hit = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

    // 配偶者の家系: 配偶者が夫婦の枠の位置に来るように配置する。ほかの枠と重なる場合は、独立した図として右に配置する
    for (const r of roots.filter(r => crossByRoot.has(r.id))) {
      const { p, q } = crossByRoot.get(r.id);
      const at = placedAt.get(p);
      let done = false;
      if (at) {
        const xq = slotIn(at.block, q, at.x0);
        ghost.set(q, at.x0 + at.block.width - xq);
        const block = measure(r.id);
        const x0 = xq - slotIn(block, q, 0);
        const saved = { n: boxes.length, H: new Set(H), V: new Set(V), D: new Set(D), maxCol, maxRow };
        place(block, x0, r.id);
        const added = boxes.slice(saved.n);
        if (x0 >= 0 && !added.some(b => boxes.slice(0, saved.n).some(o => hit(b, o)))) {
          done = true;
          x = Math.max(x, x0 + block.width + 1);
        } else {
          boxes.length = saved.n;
          for (const [s, o] of [[H, saved.H], [V, saved.V], [D, saved.D]]) { s.clear(); o.forEach(k => s.add(k)); }
          maxCol = saved.maxCol; maxRow = saved.maxRow;
        }
        ghost.delete(q);
      }
      if (!done) {
        const block = measure(r.id);
        place(block, x, r.id);
        x += block.width + 1;
      }
    }

    // 親等の凡例(左上)
    const legend = [];
    for (let i = 0; i < 6; i++) {
      const d = 6 - i;
      const text = d + '親等';
      legend.push({ id: null, col: 1 + i, row: 1, w: 1, h: 3, text, parts: [{ dc: 0, w: 1, text }], fill: DEGREE_COLORS[d], dotted: false, legend: true });
    }

    return {
      boxes: legend.concat(boxes), H, V, D,
      cols: Math.max(maxCol + 2, 10),
      rows: Math.max(maxRow + 2, 12),
      info,
    };
  }

  const api = { layout, DEGREE_COLORS, colorFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FamilyLayout = api;
})(this);
