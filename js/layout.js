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

  // 枠の中の文字(縦書き)。mode: 'term'(続柄)|'name'(名前)。一方がない人物は、もう一方を表示する
  // dc: 枠の左端からの列のずれ、w: 列の幅
  function partsFor(p, inf, mode) {
    const term = (inf && inf.term) || '';
    const name = (p.name || '').trim();
    return [{ dc: 0, w: BOX_W, text: mode === 'name' ? name || term : term || name }];
  }

  // 夫婦の線に添える文字
  const UNION_LABEL = { divorced: '離婚', ended: '姻族終了', partner: '事実婚', unmarried: '婚姻なし' };

  // 図に描く親子関係を 1 人につき 1 組にする。実の父母と養父母の両方がいる人物は、
  // 現在の養父母の側に本人と家族を、もう一方の側には別の枠だけを置く
  // twins: 別の枠の id → 人物の id、links: '組の id|子の id' → 'adopt'(養子) | 'ended'(離縁)
  // sonInLaw: 養子と、その養親の子(婿養子など)または養親本人との組。養子の枠は相手の隣だけに置く
  function expand(data) {
    const ix = K.buildIndex(data);
    const twins = new Map(), links = new Map(), sonInLaw = new Map();
    const childrenOf = new Map(data.unions.map(u => [u, []]));
    const spouseAmong = (c, u) => (ix.unionsOf.get(c) || []).find(v =>
      v.partners.some(x => x !== c && (u.partners.includes(x) || (K.statusOf(v) === 'marriage' && u.children.includes(x) && !K.linkOf(u, x)))));
    const hidden = new Set();
    for (const u of data.unions) for (const c of u.children) {
      const l = K.linkOf(u, c);
      const v = l && spouseAmong(c, u);
      if (v) { sonInLaw.set(v, l.ended ? '離縁' : '養子縁組'); hidden.add(u.id + '|' + c); }
    }
    for (const u of data.unions) for (const c of u.children) {
      const key = u.id + '|' + c;
      if (hidden.has(key)) continue;
      const shown = ix.parentUnions.get(c).filter(x => !hidden.has(x.id + '|' + c));
      const main = shown.includes(ix.childUnion.get(c)) ? ix.childUnion.get(c) : shown[0];
      const l = K.linkOf(u, c);
      let id = c;
      if (u !== main) { id = key; twins.set(id, c); }
      if (l) links.set(u.id + '|' + id, l.ended ? 'ended' : 'adopt');
      childrenOf.get(u).push(id);
    }
    const persons = data.persons.concat([...twins].map(([id, c]) => Object.assign({}, ix.byId.get(c), { id })));
    const unions = data.unions.map(u => ({
      id: u.id, partners: u.partners, children: childrenOf.get(u),
      status: K.statusOf(u), label: sonInLaw.get(u) || UNION_LABEL[K.statusOf(u)] || '',
    }));
    return { data: { persons, unions, selfId: data.selfId }, twins, links };
  }

  // 父方・母方の一方だけを表示するときに、隠す人物の id。side: 'both'|'father'|'mother'
  // 反対側の親は残し、その親の父母を通じてのみつながる人物を隠す
  function hiddenBySide(data, side) {
    if (side !== 'father' && side !== 'mother') return new Set();
    data = expand(data).data;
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

  // opts: { label: 'term'|'name', oldestRight: true|false, side: 'both'|'father'|'mother' }
  function layout(data, opts) {
    opts = opts || {};
    // 続柄と世代は、隠す人物も含めた全員から求める
    const info = K.computeAll(data);
    const hidden = hiddenBySide(data, opts.side);
    const expanded = expand(data);
    const { twins, links } = expanded;
    data = expanded.data;
    const gen = K.generations(data, [...twins]);
    const personOf = id => twins.get(id) || id;
    if (hidden.size) {
      const keep = ids => ids.filter(id => !hidden.has(id));
      data = {
        persons: data.persons.filter(p => !hidden.has(p.id)),
        unions: data.unions.map(u => Object.assign({}, u, { partners: keep(u.partners), children: keep(u.children) })).filter(u => u.partners.length),
        selfId: data.selfId,
      };
    }
    const ix = K.buildIndex(data);

    // 夫婦の枠は、親が登録されている側(両方なら partners[0])の家系に配置する
    // どちらの親も登録されていない場合は、婚姻の多い側を基準にする
    const homeOf = new Map();
    for (const u of data.unions) {
      if (!u.partners.length) continue;
      const withParents = u.partners.filter(p => ix.childUnion.has(p));
      const count = p => ix.unionsOf.get(p).length;
      homeOf.set(u, withParents.length ? withParents[0] : u.partners.reduce((a, b) => (count(b) > count(a) ? b : a)));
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
      if (coupled.length > 2 && ownUnions(q).length) continue; // 配偶者の別の婚姻を、その右に並べられない
      const pp = pathUp(p), qp = pathUp(q);
      const qRoot = qp[qp.length - 1];
      if (gen.get(p) !== gen.get(q)) continue; // 世代の異なる人どうしは、横に並べられない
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
    // 別の家系の夫婦に続けて並べられる人物(再婚相手の前の配偶者など)は、あとに回す
    const elsewhere = (p, u) => (ix.unionsOf.get(p) || []).some(v => v !== u && homeOf.get(v) !== p);
    const later = new Map(roots.map(r => [r, ownUnions(r).some(u => elsewhere(r, u) || u.partners.some(q => q !== r && elsewhere(q, u))) ? 1 : 0]));
    roots.sort((a, b) => later.get(a) - later.get(b) || (gen.get(a) || 0) - (gen.get(b) || 0));
    const lanesOf = new Map(); // 世代 → 子の並びの線に必要な段数

    // 全体を 1 回配置する。配偶者の家系が重なった場合は { failed: 家系の最上位の人物 } を返す
    // gaps: 夫婦の間に加える間隔(スロット数)、apart: 独立した図にする家系、
    // tight: 配偶者の兄弟姉妹を、夫婦の子孫の右ではなく、重ならない範囲で配偶者の近くに置く
    // center: 夫婦を子の並びの左端と右端の中央に置く。false なら、中央の子の真上に置く
    function build(gaps, apart, tight, center) {
      // 配偶者の枠は夫婦側で配置済みのため、配偶者の家系では幅だけを確保する
      const ghost = new Map(); // id → 確保する幅
      const visiting = new Set();
      const claimed = new Map(); // 組 → その組を含む並びの中心の人物(同じ組を 2 回描かないため)
      const drawn = []; // 描き終えた組
      const claim = (u, p) => { if (drawn.includes(u) || (claimed.has(u) && claimed.get(u) !== p)) return false; claimed.set(u, p); return true; };
      // 組 v の子孫に、配置の途中の人物がいるか(親族どうしの婚姻で、家系が輪になる場合)
      function leadsBack(v) {
        const seen = new Set(v.children);
        for (const id of seen) {
          if (visiting.has(id)) return true;
          for (const u of ix.unionsOf.get(id) || []) u.children.forEach(c => seen.add(c));
        }
        return false;
      }
      // p の枠と同じ高さに並べる人物。近い順の right と left、および配偶者のいない親としての組 singles
      function rowFor(p) {
        const singles = new Map(), used = new Set([p]);
        const solo = (id, list) => { const x = list.filter(u => u.partners.length === 1); if (x.length) singles.set(id, x); };
        // anchor の婚姻を外側へ並べる。遠い相手への線ほど高い位置に引き、手前の夫婦の線や子への線と重ねない
        function side(anchor, unions) {
          const step = unions.length > 3 ? 1 : 2;
          const items = unions.map((u, i) => ({ id: u.partners.find(x => x !== anchor), union: u, anchor, line: step * (unions.length - 1 - i) }));
          items.forEach(x => used.add(x.id));
          const last = items[items.length - 1];
          if (!last) return items;
          // いちばん外側の相手に別の婚姻や子がいる場合は、さらに外側に続ける
          const q = last.id, u = last.union;
          const beside = [...crossByRoot].some(([r, x]) => x.union === u && x.q === q && !apart.has(r));
          if (ix.childUnion.has(q) && !beside) return items;
          const more = (ix.unionsOf.get(q) || []).filter(v => v !== u && v.partners.every(x => x === q || !used.has(x)) &&
            (homeOf.get(v) === q || !v.partners.some(x => ix.childUnion.has(x))) &&
            v.children.every(c => gen.get(c) > gen.get(p)) && !leadsBack(v) && claim(v, p));
          solo(q, more);
          return items.concat(side(q, more.filter(v => v.partners.length > 1)));
        }
        const own = ownUnions(p).filter(u => claim(u, p));
        solo(p, own);
        const coupled = own.filter(u => u.partners.length > 1);
        coupled.forEach(u => u.partners.forEach(x => used.add(x)));
        return { singles, right: side(p, coupled.filter((u, i) => i % 2 === 0)), left: side(p, coupled.filter((u, i) => i % 2 === 1)) };
      }

      // 子の並びの線が横に重なる組を、別の段に分ける。groups は左から順。段 0 がいちばん高い
      // 右へ張り出す組の上に次の組を、左へ張り出す組の下に次の組を置くと、線が交わらない
      function setLanes(groups, rowOff, kidsOff) {
        let cum = 0;
        const list = [];
        for (const g of groups) {
          const anchors = g.kids.map(k => { const x = (kidsOff + cum + k.block.rowOff + k.block.pi) * SLOT + 1; cum += k.block.width; return x; });
          if (anchors.length) list.push({ g, drop: rowOff * SLOT + dropOf(g.drop), lo: anchors[0], hi: anchors[anchors.length - 1], above: [] });
        }
        list.forEach((a, i) => list.slice(i + 1).forEach(b => {
          if (a.hi >= b.drop) a.above.push(b);
          else if (b.lo <= a.drop) b.above.push(a);
        }));
        const lane = x => x.above.reduce((n, y) => Math.max(n, lane(y) + 1), 0);
        for (const x of list) x.g.lane = lane(x);
      }
      // 親の並びの左端から、子への線までのセル数
      const dropOf = d => (d.type === 'single' ? d.slot * SLOT + 1 : Math.floor((d.a * SLOT + BOX_W + d.b * SLOT) / 2));

      function measure(p) {
        if (ghost.has(p)) return { width: ghost.get(p), row: [{ id: p, at: 0, ghost: true }], pi: 0, groups: [], rowOff: 0, kidsOff: 0 };
        if (visiting.has(p)) return { width: 1, row: [{ id: p, at: 0 }], pi: 0, groups: [], rowOff: 0, kidsOff: 0 };
        visiting.add(p);
        // row: 夫婦の並び。at は左端からの位置(スロット数)。line は夫婦の線の高さ(枠の上端からのセル数)
        const { right, left, singles } = rowFor(p);
        const row = [];
        let rowW = 0;
        const push = item => { row.push(Object.assign({ at: rowW }, item)); rowW++; };
        left.slice().reverse().forEach(push);
        const pi = rowW;
        push({ id: p });
        right.forEach((item, i) => { if (!i) rowW += gaps.get(item.union) || 0; push(item); });

        const at = new Map(row.map(r => [r.id, r.at]));
        const groups = [];
        const addGroup = (unions, drop) => groups.push({
          lane: 0,
          unions, drop,
          kids: unions.flatMap(u => displayOrder(u.children).map(c => ({ id: c, link: links.get(u.id + '|' + c), block: measure(c) }))),
        });
        // 左から順に、夫婦の間から下りる線と、1 人の親から下りる線
        row.forEach((r, i) => {
          if (singles.has(r.id)) addGroup(singles.get(r.id), { type: 'single', slot: r.at });
          const next = row[i + 1];
          if (!next) return;
          const c = i + 1 <= row.findIndex(x => x.id === p) ? r : next; // 2 人のうち、p から遠い方
          addGroup([c.union], { type: 'couple', a: r.at, b: next.at, from: Math.min(at.get(c.anchor), c.at), to: Math.max(at.get(c.anchor), c.at), line: c.line });
        });
        visiting.delete(p);
        const kidsW = groups.reduce((s, g) => s + g.kids.reduce((t, k) => t + k.block.width, 0), 0);
        // 親からの線が、子の並びの左端と右端の中央に下りるようにずらす(1 セル単位)
        const kidsWithDrop = groups.filter(g => g.kids.length);
        if (kidsWithDrop.length === 1) {
          const g = kidsWithDrop[0];
          const dropRel = dropOf(g.drop);
          const anchors = [];
          let cum = 0;
          for (const { block: k } of g.kids) { anchors.push((cum + k.rowOff + k.pi) * SLOT + 1); cum += k.width; }
          const n = anchors.length;
          const target = n % 2 ? anchors[(n - 1) / 2] : (anchors[n / 2 - 1] + anchors[n / 2]) / 2;
          // 両家を並べるために中央に置けない場合は、中央の子(偶数人なら中央の 2 人の中間)に合わせる(半スロット単位)
          // d: 子の並びの左端 - 親の並びの左端(スロット数)
          const d = center
            ? Math.round(dropRel - (anchors[0] + anchors[n - 1]) / 2) / SLOT
            : Math.round((dropRel - target) / SLOT * 2) / 2;
          const rowOff = Math.max(0, -d), kidsOff = Math.max(0, d);
          return { width: Math.max(rowOff + rowW, kidsOff + kidsW), row, pi, groups, rowOff, kidsOff };
        }
        const width = Math.max(rowW, kidsW, 1);
        const rowOff = Math.floor((width - rowW) / 2), kidsOff = Math.floor((width - kidsW) / 2);
        setLanes(groups, rowOff, kidsOff);
        return { width, row, pi, groups, rowOff, kidsOff };
      }

      const gens = data.persons.map(p => gen.get(p.id) || 0);
      const minGen = gens.length ? Math.min(...gens) : 0;
      const rowOf = p => {
        let r = ROW0;
        for (let g = minGen; g < (gen.get(p) || 0); g++) r += GEN_H + (lanesOf.get(g) || 1) - 1;
        return r;
      };
      let moreLanes = false; // 段数が足りず、世代の間隔を広げて配置し直す必要があるか
      const colOfSlot = s => COL0 + s * SLOT;

      const boxes = [];
      const H = new Set(); // "r,c": セル (r,c) の下の辺
      const V = new Set(); // "r,c": セル (r,c) の左の辺
      const D = new Set(); // "r,c": セル (r,c) の下の辺(夫婦をつなぐ線)
      const styleD = new Map(); // D のうち二重線でないもの → 'divorced' | 'single'
      const styleV = new Map(); // V のうち養子への線 → 'adopt' | 'ended'
      const labels = []; // 夫婦の線に添える文字 { row, col, w, text }
      const key = (r, c) => r + ',' + c;
      let maxCol = 0, maxRow = 0;

      function addBox(id, col, row) {
        const p = ix.byId.get(id);
        id = personOf(id);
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
          drawn.push(...g.unions);
          let dropB, startRow;
          if (g.drop.type === 'single') {
            dropB = colOfSlot(x0 + block.rowOff + g.drop.slot) + 1;
            startRow = top + BOX_H;
          } else {
            const at = s => colOfSlot(x0 + block.rowOff + s);
            const ca = at(g.drop.a), cb = at(g.drop.b);
            const u = g.unions[0], row = top + g.drop.line;
            // 夫婦の線は、枠の上から 1 セル下の高さ。遠い相手への線は、手前の相手の枠の後ろを通る
            for (let c = at(g.drop.from) + BOX_W; c < at(g.drop.to); c++) {
              if (block.row.some(r => at(r.at) <= c && c < at(r.at) + BOX_W)) continue;
              D.add(key(row, c));
              styleD.delete(key(row, c));
              if (u.status !== 'marriage' && u.status !== 'ended') styleD.set(key(row, c), u.status === 'divorced' ? 'divorced' : 'single');
            }
            if (u.label) labels.push({ row, col: ca + BOX_W, w: cb - ca - BOX_W, text: u.label });
            dropB = Math.floor((ca + BOX_W + cb) / 2);
            startRow = row + 1;
          }
          if (!g.kids.length) continue;
          const barRow = top + BOX_H + g.lane;
          const level = gen.get(p) || 0;
          if (g.lane >= (lanesOf.get(level) || 1)) { lanesOf.set(level, g.lane + 1); moreLanes = true; }
          for (let r = startRow; r <= barRow; r++) { V.add(key(r, dropB)); styleV.delete(key(r, dropB)); }
          const anchors = [];
          for (const k of g.kids) {
            const ax = colOfSlot(kx + k.block.rowOff + k.block.pi) + 1;
            anchors.push(ax);
            const childTop = rowOf(k.id);
            for (let r = barRow + 1; r < childTop; r++) {
              V.add(key(r, ax));
              if (k.link) styleV.set(key(r, ax), k.link); else styleV.delete(key(r, ax));
            }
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

      const snapshot = () => ({ boxes: boxes.slice(), H: new Set(H), V: new Set(V), D: new Set(D), labels: labels.length, drawn: drawn.length, maxCol, maxRow });
      function restore(s) {
        boxes.length = s.boxes.length;
        labels.length = s.labels;
        drawn.length = s.drawn;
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
        const block = measure(r);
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
          const block = measure(r);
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
      // ほかの家系の並びに含めて配置済みの人物は、繰り返さない
      const done = r => {
        const own = ownUnions(r);
        return own.length ? own.every(u => drawn.includes(u)) : placedAt.has(r);
      };
      const queue = roots.filter(r => !crossByRoot.has(r));
      while (queue.length || pending.size) {
        // 別の家系に続けて並べられる人物は、配偶者の家系をすべて配置したあとにする
        let r = queue[0];
        if (r !== undefined && (!later.get(r) || !pending.size)) queue.shift();
        else { r = [...pending].find(k => apart.has(k)) || [...pending][0]; pending.delete(r); }
        if (done(r)) continue;
        placeApart(r);
        const failed = settle();
        if (failed) return { failed };
      }
      if (moreLanes) return { again: true };
      return { boxes, H, V, D, styleD, styleV, labels, maxCol, maxRow };
    }

    // 重ならなくなるまで夫婦の間隔を広げる。広げても重なる家系は、独立した図として右に配置する
    function search(tight, center) {
      const gaps = new Map(), apart = new Set();
      for (;;) {
        const res = build(gaps, apart, tight, center);
        if (res.again) continue;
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
    for (const [tight, center] of [[false, true], [true, true], [false, false], [true, false]]) {
      const res = search(tight, center);
      if (!best || res.apart < best.apart) best = res;
      if (!best.apart) break;
    }
    const { boxes, H, V, D, styleD, styleV, labels, maxCol, maxRow } = best;

    // 同じ人物の枠が 2 つ以上ある場合は、枠の下端に同じ番号を付ける
    const byPerson = new Map();
    for (const b of boxes) byPerson.set(b.id, (byPerson.get(b.id) || []).concat(b));
    let number = 0;
    for (const same of byPerson.values()) {
      if (same.length < 2) continue;
      number++;
      for (const b of same) {
        b.parts.forEach(x => { x.h = BOX_H - 1; });
        b.parts.push({ dc: 0, dr: BOX_H - 1, w: BOX_W, h: 1, text: '※' + number, mark: true });
      }
    }
    // 基本の線と枠のほかに使った記号の説明
    const styles = new Set([...V].map(k => styleV.get(k)).concat([...D].map(k => styleD.get(k))));
    const notes = [
      styles.has('divorced') && '夫婦の破線: 離婚・婚姻の取消し',
      styles.has('single') && '夫婦の一重線: 事実婚、または婚姻していない父母',
      styles.has('adopt') && '親子の二重線: 養子縁組',
      styles.has('ended') && '親子の破線: 離縁した養子縁組',
      number && '※と番号: 同じ番号の枠は同じ人物',
    ].filter(Boolean);

    // 家名・備考は、枠のすぐ上の行に枠より左右 1 セルずつ広い幅で入れる。縦の線が通る場合は、線で分けた広い方に入れる
    const captions = [];
    for (const b of boxes) {
      const text = (ix.byId.get(b.id).note || '').trim();
      if (!text) continue;
      const row = b.row - 1, end = b.col + b.w + 1;
      let span = null, from = b.col - 1;
      for (let c = from + 1; c <= end; c++) {
        if (c < end && !V.has(row + ',' + c)) continue;
        if (!span || c - from >= span.w) span = { row, col: from, w: c - from, text };
        from = c;
      }
      captions.push(span);
    }

    // 親等の凡例(左上)
    const legend = [];
    for (let i = 0; i < 6; i++) {
      const d = 6 - i;
      const text = d + '親等';
      legend.push({ id: null, col: 1 + i, row: 1, w: 1, h: 3, text, parts: [{ dc: 0, w: 1, text }], fill: DEGREE_COLORS[d], dotted: false, legend: true });
    }

    return {
      boxes: legend.concat(boxes), H, V, D, styleD, styleV, labels, captions, notes,
      cols: Math.max(maxCol + 2, 10),
      rows: Math.max(maxRow + 2, 12),
      info,
    };
  }

  const api = { layout, hiddenBySide, DEGREE_COLORS, colorFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FamilyLayout = api;
})(this);
