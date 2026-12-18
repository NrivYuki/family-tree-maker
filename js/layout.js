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

  // 父方・母方の一方だけを表示するときに、隠す人物の id。side: 'both'|'father'|'mother'
  // 反対側の親は残し、その親の父母を通じてのみつながる人物を隠す
  function hiddenBySide(data, side) {
    if (side !== 'father' && side !== 'mother') return new Set();
    const ix = K.buildIndex(data);
    const parents = (ix.childUnion.get(data.selfId) || { partners: [] }).partners;
    const cut = parents.find(id => (ix.byId.get(id).sex === 'F') === (side === 'father'));
    if (!cut) return new Set();
    const reach = skip => {
      const seen = new Set([data.selfId]);
      for (const id of seen) {
        const unions = (ix.unionsOf.get(id) || []).map(u => [u, false]);
        if (ix.childUnion.has(id)) unions.push([ix.childUnion.get(id), true]);
        for (const [u, asChild] of unions) {
          if (asChild && id === skip) continue;
          u.partners.forEach(x => seen.add(x));
          u.children.forEach(x => { if (asChild || x !== skip) seen.add(x); });
        }
      }
      return seen;
    };
    const shown = reach(cut);
    return new Set([...reach(null)].filter(id => !shown.has(id)));
  }

  // opts: { label: 'both'|'term'|'name', oldestRight: true|false, side: 'both'|'father'|'mother' }
  function layout(data, opts) {
    opts = opts || {};
    // 続柄と世代は、隠す人物も含めた全員から求める
    const info = K.computeAll(data);
    const gen = K.generations(data);
    const hidden = hiddenBySide(data, opts.side);
    if (hidden.size) {
      const keep = ids => ids.filter(id => !hidden.has(id));
      data = {
        persons: data.persons.filter(p => !hidden.has(p.id)),
        unions: data.unions.map(u => ({ id: u.id, partners: keep(u.partners), children: keep(u.children) })).filter(u => u.partners.length),
        selfId: data.selfId,
      };
    }
    const ix = K.buildIndex(data);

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
    const crossByRoot = new Map(); // 配偶者の家系の最上位の人物 → { p, q, union }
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
      crossByRoot.set(qRoot, { p, q, union: u });
    }
    const displayOrder = arr => {
      const a = opts.oldestRight ? arr.slice().reverse() : arr.slice();
      return [...a.filter(x => toLeft.has(x)), ...a.filter(x => !toLeft.has(x) && !toRight.has(x)), ...a.filter(x => toRight.has(x) && !toLeft.has(x))];
    };

    // 各家系の最上位: 親が未登録で、夫婦の枠を配置する側の人物(または独身の人物)
    const roots = data.persons.map(p => p.id).filter(id =>
      !ix.childUnion.has(id) &&
      (ownUnions(id).length > 0 || !(ix.unionsOf.get(id) || []).length));
    roots.sort((a, b) => (gen.get(a) || 0) - (gen.get(b) || 0));

    // 全体を 1 回配置する。配偶者の家系が重なった場合は { failed: 家系の最上位の人物 } を返す
    // gaps: 夫婦の間に加える間隔(スロット数)、apart: 独立した図にする家系、
    // tight: 配偶者の兄弟姉妹を、夫婦の子孫の右ではなく、重ならない範囲で配偶者の近くに置く
    // centerTop: 最上位の夫婦を、子の並びの左端と右端の中央に置く
    function build(gaps, apart, tight, centerTop) {
      // 配偶者の枠は夫婦側で配置済みのため、配偶者の家系では幅だけを確保する
      const ghost = new Map(); // id → 確保する幅
      const visiting = new Set();
      // top: 家系の最上位の人物か、最上位から一人っ子だけでつながる人物
      function measure(p, top) {
        if (ghost.has(p)) return { width: ghost.get(p), row: [{ id: p, at: 0, ghost: true }], pi: 0, groups: [], rowOff: 0, kidsOff: 0 };
        if (visiting.has(p)) return { width: 1, row: [{ id: p, at: 0 }], pi: 0, groups: [], rowOff: 0, kidsOff: 0 };
        visiting.add(p);
        const own = ownUnions(p);
        const onlyChild = own.reduce((n, u) => n + u.children.length, 0) === 1;
        const coupled = own.filter(u => u.partners.length > 1);
        const single = own.filter(u => u.partners.length === 1);
        const right = coupled[0], left = coupled[1], extra = coupled.slice(2);
        const other = u => u.partners.find(x => x !== p);
        // at: 並びの左端からの位置(スロット数)
        const row = [];
        let rowW = 0;
        const push = (id, union) => { row.push({ id, union, at: rowW }); rowW++; };
        if (left) push(other(left), left);
        const pi = rowW;
        push(p);
        if (right) { rowW += gaps.get(right) || 0; push(other(right), right); }
        for (const u of extra) push(other(u), u);

        const groups = [];
        for (const u of [...(left ? [left] : []), ...single, ...(right ? [right] : []), ...extra]) {
          const kids = displayOrder(u.children).map(c => ({ id: c, block: measure(c, top && onlyChild) }));
          let drop;
          if (u.partners.length === 1) drop = { type: 'single', slot: pi };
          else {
            const si = row.find(r => r.union === u).at;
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
          // 最上位の夫婦は例外として、中央の子の真上ではなく、子の並びの左端と右端の中央に置く
          // d: 子の並びの左端 - 親の並びの左端(スロット数)。ちょうど中央に置くため、最上位だけは 1 セル単位にする
          const d = top && centerTop
            ? Math.round(dropRel - (anchors[0] + anchors[n - 1]) / 2) / SLOT
            : Math.round((dropRel - target) / SLOT * 2) / 2;
          const rowOff = Math.max(0, -d), kidsOff = Math.max(0, d);
          return { width: Math.max(rowOff + rowW, kidsOff + kidsW), row, pi, groups, rowOff, kidsOff };
        }
        const width = Math.max(rowW, kidsW, 1);
        return {
          width, row, pi, groups,
          rowOff: Math.floor((width - rowW) / 2),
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
        for (const r of block.row) if (!r.ghost) addBox(r.id, colOfSlot(x0 + block.rowOff + r.at), top);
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

      // block を x0 に配置したときの、id の枠の位置(スロット数)
      function slotIn(block, id, x0) {
        const self = block.row.find(r => r.id === id);
        if (self) return x0 + block.rowOff + self.at;
        let kx = x0 + block.kidsOff;
        for (const g of block.groups) for (const k of g.kids) {
          const s = slotIn(k.block, id, kx);
          if (s !== null) return s;
          kx += k.block.width;
        }
        return null;
      }

      const snapshot = () => ({ boxes: boxes.slice(), H: new Set(H), V: new Set(V), D: new Set(D), maxCol, maxRow });
      function restore(s) {
        boxes.length = s.boxes.length;
        for (const [set, old] of [[H, s.H], [V, s.V], [D, s.D]]) { set.clear(); old.forEach(k => set.add(k)); }
        maxCol = s.maxCol; maxRow = s.maxRow;
      }
      // 追加した枠や線が、以前からある枠や線と重なるか
      function collides(old) {
        const gap = SLOT - BOX_W;
        const added = boxes.slice(old.boxes.length);
        const hit = (a, b) => a.col < b.col + b.w + gap && b.col < a.col + a.w + gap && a.row < b.row + b.h && b.row < a.row + a.h;
        if (added.some(a => old.boxes.some(b => hit(a, b)))) return true;
        const cells = set => [...set].map(k => k.split(',').map(Number));
        const fresh = (set, before) => new Set([...set].filter(k => !before.has(k)));
        const oldLines = { across: cells(old.H).concat(cells(old.D)), down: cells(old.V) };
        const newLines = { across: cells(fresh(H, old.H)).concat(cells(fresh(D, old.D))), down: cells(fresh(V, old.V)) };
        const through = (lines, list) => list.some(b =>
          lines.down.some(([r, c]) => b.row <= r && r < b.row + b.h && b.col < c && c < b.col + b.w) ||
          lines.across.some(([r, c]) => b.row < r + 1 && r + 1 < b.row + b.h && b.col <= c && c < b.col + b.w));
        if (through(newLines, old.boxes) || through(oldLines, added)) return true;
        const points = lines => new Set([
          ...lines.across.flatMap(([r, c]) => [key(r + 1, c), key(r + 1, c + 1)]),
          ...lines.down.flatMap(([r, c]) => [key(r, c), key(r + 1, c)]),
        ]);
        const was = points(oldLines);
        return [...points(newLines)].some(k => was.has(k));
      }

      let x = 0; // 次の独立した図の左端
      function placeApart(r) {
        const block = measure(r, true);
        place(block, x, r);
        x = Math.ceil(x + block.width) + 1;
      }
      // 配偶者の家系を、配偶者が夫婦の枠の位置に来るように配置する。重なる場合は false を返す
      function placeBeside(r) {
        const { p, q } = crossByRoot.get(r);
        const at = placedAt.get(p);
        const xq = slotIn(at.block, q, at.x0);
        const full = at.x0 + at.block.width - xq;
        const widths = [full];
        if (tight) for (let w = Math.ceil(full) - 1; w >= 1; w--) widths.unshift(w);
        const old = snapshot();
        for (const w of widths) {
          ghost.set(q, w);
          const block = measure(r, true);
          const x0 = xq - slotIn(block, q, 0);
          ghost.delete(q);
          if (x0 < 0) continue;
          place(block, x0, r);
          if (!collides(old)) {
            x = Math.max(x, Math.ceil(x0 + block.width) + 1);
            return true;
          }
          restore(old);
        }
        return false;
      }

      const pending = new Set(roots.filter(r => crossByRoot.has(r)));
      // 配置済みの夫婦について、配偶者の家系を並べる。重なった場合はその家系の最上位の人物を返す
      function settle() {
        for (let again = true; again;) {
          again = false;
          for (const r of pending) {
            if (apart.has(r) || !placedAt.has(crossByRoot.get(r).p)) continue;
            if (!placeBeside(r)) return r;
            pending.delete(r);
            again = true;
          }
        }
        return null;
      }
      for (const r of roots.filter(r => !crossByRoot.has(r))) {
        placeApart(r);
        const failed = settle();
        if (failed) return { failed };
      }
      while (pending.size) {
        const r = [...pending].find(k => apart.has(k)) || [...pending][0];
        pending.delete(r);
        placeApart(r);
        const failed = settle();
        if (failed) return { failed };
      }
      return { boxes, H, V, D, maxCol, maxRow };
    }

    // 重ならなくなるまで夫婦の間隔を広げる。広げても重なる家系は、独立した図として右に配置する
    function search(tight, centerTop) {
      const gaps = new Map(), apart = new Set();
      for (;;) {
        const res = build(gaps, apart, tight, centerTop);
        if (!res.failed) return Object.assign(res, { apart: apart.size });
        const u = crossByRoot.get(res.failed).union;
        const g = gaps.get(u) || 0;
        // 間隔が広いほど大きく広げ、配置し直す回数を抑える
        const wider = g + Math.max(1, Math.floor(g / 4));
        if (wider <= data.persons.length) gaps.set(u, wider);
        else { apart.add(res.failed); gaps.delete(u); }
      }
    }
    // 独立した図が最も少ない配置を選ぶ。同じ数なら、先に試したものを使う
    let best = null;
    for (const [tight, centerTop] of [[false, true], [true, true], [false, false], [true, false]]) {
      const res = search(tight, centerTop);
      if (!best || res.apart < best.apart) best = res;
      if (!best.apart) break;
    }
    const { boxes, H, V, D, maxCol, maxRow } = best;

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

  const api = { layout, hiddenBySide, DEGREE_COLORS, colorFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FamilyLayout = api;
})(this);
