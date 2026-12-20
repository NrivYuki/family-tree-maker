// 画面の操作
(function () {
  'use strict';
  const STORE_KEY = 'kakeizu-data';
  // 画面上の 1 セルの大きさ(px)。Excel の列幅 3.43・行の高さ 20.25pt と同じ縦横比
  const CELL_W = 22, CELL_H = 20;
  const $ = id => document.getElementById(id);
  // スマートフォン用の画面にする条件。css/style.css と同じにする
  const MOBILE = matchMedia('(max-width: 767px), (max-height: 480px) and (pointer: coarse)');
  const ZOOM_MIN = 0.1, ZOOM_MAX = 2.5;

  let data = load() || blank();
  let selected = data.selfId;
  let zoom = 1;
  let sheet = 'closed'; // スマートフォンでの編集欄の状態: 'closed' | 'edit' | 'add'

  function blank() {
    return {
      version: 1,
      persons: [{ id: 'p1', name: '', sex: 'M', birth: '', dead: false }],
      unions: [], selfId: 'p1',
      settings: { label: 'term', oldestRight: true, side: 'both' },
    };
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      return d && Array.isArray(d.persons) ? normalize(d) : null;
    } catch (e) { return null; }
  }
  function normalize(d) {
    d.version = 1;
    d.persons = d.persons.map(p => ({ id: String(p.id), name: p.name || '', sex: p.sex === 'F' ? 'F' : 'M', birth: p.birth || '', dead: !!p.dead, note: p.note || '' }));
    const ids = new Set(d.persons.map(p => p.id));
    const born = new Set(); // 実の父母が登録済みの人物。実の父母は 1 組だけにする
    d.unions = (d.unions || []).map(u => {
      const out = {
        id: String(u.id),
        partners: [...new Set((u.partners || []).map(String))].filter(x => ids.has(x)),
        children: [...new Set((u.children || []).map(String))].filter(x => ids.has(x)),
      };
      if (Kinship.statusOf(u) !== 'marriage') out.status = u.status;
      if (u.date) out.date = String(u.date);
      out.children = out.children.filter(c => {
        const l = Kinship.linkOf(u, c);
        if (!l) return !born.has(c) && born.add(c);
        out.adopted = out.adopted || {};
        out.adopted[c] = { kind: l.kind === 'special' ? 'special' : 'normal', ended: !!l.ended, date: l.date || '' };
        return true;
      });
      return out;
    }).filter(u => u.partners.length);
    if (!ids.has(d.selfId)) d.selfId = d.persons[0] ? d.persons[0].id : null;
    d.settings = Object.assign({ label: 'term', oldestRight: true, side: 'both' }, d.settings || {});
    if (d.settings.label !== 'name') d.settings.label = 'term';
    return d;
  }
  // 変更前の状態。「元に戻す」と「やり直す」に使う
  const past = [], future = [];
  let saved = JSON.stringify(data);
  function store() {
    try { localStorage.setItem(STORE_KEY, saved); } catch (e) { /* 保存できなくても編集は続けられる */ }
  }
  function save() {
    const now = JSON.stringify(data);
    if (now === saved) return;
    past.push(saved);
    if (past.length > 100) past.shift();
    future.length = 0;
    saved = now;
    store();
  }
  function travel(from, to) {
    if (!from.length) return;
    to.push(saved);
    saved = from.pop();
    data = JSON.parse(saved);
    store();
    if (!person(selected)) selected = data.selfId;
    render();
    scrollToPerson(selected);
  }

  let seq = Date.now();
  const newId = prefix => prefix + (seq++).toString(36);
  const person = id => data.persons.find(p => p.id === id);
  // 図で親として表示している組
  const parentUnion = id => Kinship.buildIndex(data).childUnion.get(id);
  const birthUnion = id => data.unions.find(u => u.children.includes(id) && !Kinship.linkOf(u, id));
  const unionsOf = id => data.unions.filter(u => u.partners.includes(id));

  function addPerson(attrs) {
    const p = Object.assign({ id: newId('p'), name: '', sex: 'M', birth: '', dead: false }, attrs);
    data.persons.push(p);
    return p;
  }

  // ---------- 編集操作 ----------
  const ops = {
    addParents(id) {
      const u = birthUnion(id);
      if (!u) {
        const f = addPerson({ sex: 'M' }), m = addPerson({ sex: 'F' });
        data.unions.push({ id: newId('u'), partners: [f.id, m.id], children: [id] });
        return f.id;
      }
      if (u.partners.length < 2) {
        const has = person(u.partners[0]);
        const q = addPerson({ sex: has && has.sex === 'M' ? 'F' : 'M' });
        u.partners.push(q.id);
        return q.id;
      }
      return null;
    },
    // withKids: 配偶者のいない親として登録されている子を、夫婦の子とするか
    addSpouse(id, withKids) {
      const s = addPerson({ sex: person(id).sex === 'M' ? 'F' : 'M' });
      const solo = withKids && unionsOf(id).find(u => u.partners.length === 1);
      if (solo) solo.partners.push(s.id);
      else data.unions.push({ id: newId('u'), partners: [id, s.id], children: [] });
      return s.id;
    },
    addAdopted(id, unionId, sex) {
      const c = ops.addChild(id, unionId, sex);
      ops.setLink(data.unions.find(u => u.children.includes(c)), c, 'normal');
      return c;
    },
    addAdoptiveParents(id) {
      const f = addPerson({ sex: 'M' }), m = addPerson({ sex: 'F' });
      const u = { id: newId('u'), partners: [f.id, m.id], children: [id] };
      data.unions.push(u);
      ops.setLink(u, id, 'normal');
      return f.id;
    },
    // kind: 'birth' | 'normal' | 'special' | 'ended'(離縁)
    setLink(u, child, kind) {
      const old = Kinship.linkOf(u, child) || { kind: 'normal', date: '' };
      if (kind === 'birth') {
        if (u.adopted) delete u.adopted[child];
      } else {
        u.adopted = u.adopted || {};
        u.adopted[child] = { kind: kind === 'ended' ? old.kind : kind, ended: kind === 'ended', date: old.date };
      }
      if (u.adopted && !Object.keys(u.adopted).length) delete u.adopted;
    },
    detach(u, child) {
      u.children = u.children.filter(x => x !== child);
      if (u.adopted) delete u.adopted[child];
      if (!u.children.length && u.partners.length < 2) data.unions = data.unions.filter(x => x !== u);
    },
    // 登録済みの人物どうしを夫婦にする
    marry(a, b) {
      data.unions.push({ id: newId('u'), partners: [a, b], children: [] });
    },
    // 登録済みの人物を、id(と partner)の子にする
    adoptExisting(id, partner, child, kind) {
      let u = data.unions.find(x => x.partners.includes(id) && (partner ? x.partners.includes(partner) : x.partners.length === 1));
      if (!u) { u = { id: newId('u'), partners: [id], children: [] }; data.unions.push(u); }
      if (kind === 'birth' && birthUnion(child)) ops.detach(birthUnion(child), child);
      if (!u.children.includes(child)) u.children.push(child);
      ops.setLink(u, child, kind);
    },
    addChild(id, unionId, sex) {
      let u = unionId ? data.unions.find(x => x.id === unionId) : null;
      if (!u) {
        u = unionsOf(id).find(x => x.partners.length === 1);
        if (!u) { u = { id: newId('u'), partners: [id], children: [] }; data.unions.push(u); }
      }
      const c = addPerson({ sex });
      u.children.push(c.id);
      return c.id;
    },
    addSibling(id, sex, older) {
      const u = parentUnion(id);
      if (!u) return null;
      const c = addPerson({ sex });
      const i = u.children.indexOf(id);
      u.children.splice(older ? i : i + 1, 0, c.id);
      return c.id;
    },
    move(id, dir) {
      const u = parentUnion(id);
      if (!u) return;
      const i = u.children.indexOf(id), j = i + dir;
      if (j < 0 || j >= u.children.length) return;
      [u.children[i], u.children[j]] = [u.children[j], u.children[i]];
    },
    remove(id) {
      data.persons = data.persons.filter(p => p.id !== id);
      for (const u of data.unions) {
        u.partners = u.partners.filter(x => x !== id);
        u.children = u.children.filter(x => x !== id);
        if (u.adopted) delete u.adopted[id];
      }
      data.unions = data.unions.filter(u => u.partners.length);
      if (data.selfId === id) ops.setSelf(data.persons[0] ? data.persons[0].id : null);
    },
    // 父方・母方は本人の両親を基準にするため、本人を替えたら両家の表示に戻す
    setSelf(id) {
      data.selfId = id;
      data.settings.side = 'both';
    },
  };

  function commit(nextSelected) {
    if (nextSelected !== undefined && nextSelected !== null) selected = nextSelected;
    if (!person(selected)) selected = data.selfId;
    // 隠している家系に人物を追加した場合は、両家の表示に戻す
    if (nextSelected && FamilyLayout.hiddenBySide(data, data.settings.side).has(selected)) data.settings.side = 'both';
    save();
    render();
  }

  // ---------- 描画 ----------
  let model = null, modelKey = '';
  // 配置を計算する。データが変わっていなければ、前の結果を使う
  function updateModel() {
    const key = JSON.stringify(data);
    if (key !== modelKey) { model = FamilyLayout.layout(data, data.settings); model.law = FamilyLaw.check(data); modelKey = key; }
  }
  function render() {
    updateModel();
    renderCanvas();
    renderList();
    renderEditor();
    $('opt-label').value = data.settings.label;
    $('opt-side').value = data.settings.side;
    $('opt-oldest-right').checked = !!data.settings.oldestRight;
    renderHistory();
  }
  function renderHistory() {
    $('btn-undo').disabled = $('btn-undo-view').disabled = !past.length;
    $('btn-redo').disabled = !future.length;
  }

  const SVGNS = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  // 枠と、枠の上の文字を囲む範囲だけを表示する SVG を作る(線は枠どうしを結ぶため、この範囲に収まる)
  function svgFor(boxes) {
    if (!boxes.length) return el('svg', { width: 0, height: 0 });
    const x0 = Math.min(...boxes.map(b => b.col)), x1 = Math.max(...boxes.map(b => b.col + b.w));
    const y0 = Math.min(...boxes.map(b => b.row)), y1 = Math.max(...boxes.map(b => b.row + (b.h || 1)));
    const pad = 3; // 端の線が切れないための余白(px)
    const W = (x1 - x0) * CELL_W + pad * 2, H = (y1 - y0) * CELL_H + pad * 2;
    return el('svg', {
      width: W * zoom, height: H * zoom, 'data-w': W, 'data-h': H,
      viewBox: `${x0 * CELL_W - pad} ${y0 * CELL_H - pad} ${W} ${H}`,
    });
  }

  // 凡例は左上、家系図は中央に表示するため、別々の SVG に描く
  function renderCanvas() {
    const legend = svgFor(model.boxes.filter(b => b.legend));
    legend.setAttribute('class', 'legend');
    const svg = svgFor([...model.boxes.filter(b => !b.legend), ...model.captions]);
    svg.setAttribute('class', 'tree');
    const lines = el('g', { stroke: '#000', 'stroke-width': 3, 'stroke-linecap': 'square' }, svg);
    // 連続するセルの線は 1 本にまとめて描く(セルごとに描くと、縮小時に破線のように見える)
    const runs = (set, along) => {
      const segs = set.map(k => k.split(',').map(Number))
        .sort((a, b) => along ? (a[1] - b[1] || a[0] - b[0]) : (a[0] - b[0] || a[1] - b[1]));
      const out = [];
      for (const [r, c] of segs) {
        const last = out[out.length - 1];
        if (last && (along ? last.c === c && last.end === r : last.r === r && last.end === c)) last.end++;
        else out.push({ r, c, end: (along ? r : c) + 1 });
      }
      return out;
    };
    for (const s of runs([...model.H], false)) {
      el('line', { x1: s.c * CELL_W, y1: (s.r + 1) * CELL_H, x2: s.end * CELL_W, y2: (s.r + 1) * CELL_H }, lines);
    }
    // 縦の線。養子への線は二重線、離縁は破線
    const styled = (set, styles, name) => [...set].filter(k => styles.get(k) === name);
    for (const s of runs(styled(model.V, model.styleV, undefined), true)) {
      el('line', { x1: s.c * CELL_W, y1: s.r * CELL_H, x2: s.c * CELL_W, y2: s.end * CELL_H }, lines);
    }
    const dbl = el('g', { stroke: '#000', 'stroke-width': 1 }, svg);
    for (const s of runs(styled(model.V, model.styleV, 'adopt'), true)) {
      for (const dx of [-2, 2]) el('line', { x1: s.c * CELL_W + dx, y1: s.r * CELL_H, x2: s.c * CELL_W + dx, y2: s.end * CELL_H }, dbl);
    }
    const dash = { 'stroke-width': 2, 'stroke-dasharray': '5 4' };
    for (const s of runs(styled(model.V, model.styleV, 'ended'), true)) {
      el('line', Object.assign({ x1: s.c * CELL_W, y1: s.r * CELL_H, x2: s.c * CELL_W, y2: s.end * CELL_H }, dash), dbl);
    }
    // 夫婦の線。婚姻は二重線、離婚は破線、婚姻していない相手とは一重線
    const across = (s, dy, attrs) => el('line', Object.assign({ x1: s.c * CELL_W, y1: (s.r + 1) * CELL_H + dy, x2: s.end * CELL_W, y2: (s.r + 1) * CELL_H + dy }, attrs), dbl);
    for (const s of runs(styled(model.D, model.styleD, undefined), false)) [-1.5, 1.5].forEach(dy => across(s, dy));
    for (const s of runs(styled(model.D, model.styleD, 'single'), false)) across(s, 0, { 'stroke-width': 1.5 });
    for (const s of runs(styled(model.D, model.styleD, 'divorced'), false)) across(s, 0, dash);
    for (const l of model.labels) {
      el('text', { x: (l.col + l.w / 2) * CELL_W, y: (l.row + 1) * CELL_H - 5, 'text-anchor': 'middle', 'font-size': Math.min(11, (l.w * CELL_W - 2) / l.text.length) }, svg).textContent = l.text;
    }
    for (const n of model.captions) {
      el('text', { x: (n.col + n.w / 2) * CELL_W, y: (n.row + 0.75) * CELL_H, 'text-anchor': 'middle', 'font-size': Math.min(12, (n.w * CELL_W - 4) / [...n.text].length) }, svg).textContent = n.text;
    }
    for (const b of model.boxes) {
      const g = el('g', { class: 'box' + (b.id && b.id === selected ? ' selected' : ''), 'data-id': b.id || '' }, b.legend ? legend : svg);
      const x = b.col * CELL_W, y = b.row * CELL_H, w = b.w * CELL_W, h = b.h * CELL_H;
      el('rect', {
        class: 'frame', x, y, width: w, height: h, fill: '#' + b.fill, stroke: '#000',
        'stroke-width': b.dotted ? 1.5 : 2, 'stroke-dasharray': b.dotted ? '2 3' : 'none',
      }, g);
      const fs = b.legend ? 12 : 15;
      for (const part of b.parts) {
        const cx = (b.col + part.dc + part.w / 2) * CELL_W;
        if (part.mark) {
          el('text', { x: cx, y: (b.row + part.dr + 0.75) * CELL_H, 'text-anchor': 'middle', 'font-size': 12 }, g).textContent = part.text;
          continue;
        }
        const chars = [...part.text];
        const step = Math.min(fs + 2, ((part.h || b.h) * CELL_H - 6) / Math.max(chars.length, 1));
        // 凡例は上下中央、人物の枠は上揃え(Excel の配置と同じ)
        const y0 = b.legend ? y + (h - step * chars.length) / 2 : y + 4;
        chars.forEach((ch, i) => {
          const t = el('text', {
            x: cx, y: y0 + step * i + step * 0.8, 'text-anchor': 'middle',
            'font-size': Math.min(fs, step), 'font-weight': 'bold',
          }, g);
          t.textContent = ch;
        });
      }
      if (b.id) {
        el('title', {}, g).textContent = b.text;
        g.addEventListener('click', () => { selected = b.id; render(); });
      }
    }
    const row = document.createElement('div');
    row.className = 'legend-row';
    const notes = document.createElement('ul');
    notes.className = 'notes';
    for (const text of model.notes) notes.appendChild(document.createElement('li')).textContent = text;
    row.append(legend, notes);
    $('canvas').replaceChildren(row, svg);
  }

  // 家系図が画面に収まらない場合に、指定した人物が中央に来るようにスクロールする
  function scrollToPerson(id) {
    const box = [...document.querySelectorAll('#canvas .box')].find(g => g.dataset.id === id);
    if (box) box.querySelector('.frame').scrollIntoView({ block: 'center', inline: 'center' });
  }
  const scrollToSelf = () => scrollToPerson(data.selfId);

  // 画面上の点 (cx, cy) にある部分を動かさずに、表示倍率を変える
  function zoomTo(value, cx, cy) {
    const tree = document.querySelector('#canvas .tree'), wrap = $('canvas-wrap');
    const before = tree.getBoundingClientRect();
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
    for (const svg of document.querySelectorAll('#canvas svg')) {
      svg.setAttribute('width', svg.dataset.w * zoom);
      svg.setAttribute('height', svg.dataset.h * zoom);
    }
    $('opt-zoom').value = Math.round(zoom * 100);
    const after = tree.getBoundingClientRect();
    if (!before.width || !before.height) return;
    wrap.scrollLeft += after.left + (cx - before.left) / before.width * after.width - cx;
    wrap.scrollTop += after.top + (cy - before.top) / before.height * after.height - cy;
  }
  // 家系図の全体が収まる倍率にする(拡大はしない)
  function zoomToFit() {
    const wrap = $('canvas-wrap'), st = getComputedStyle($('canvas'));
    const tree = document.querySelector('#canvas .tree').dataset, legend = document.querySelector('#canvas .legend').dataset;
    const notes = document.querySelector('#canvas .notes').offsetHeight;
    const pad = parseFloat(st.paddingLeft) * 2;
    const w = wrap.clientWidth - pad;
    const h = wrap.clientHeight - ($('message').hidden ? 0 : $('message').offsetHeight) - pad - parseFloat(st.rowGap);
    zoomTo(Math.min(1, w / tree.w, (h - notes) / (Number(tree.h) + Number(legend.h))), 0, 0);
  }

  function renderList() {
    const ul = $('person-list');
    ul.replaceChildren();
    const gen = Kinship.generations(data);
    const list = data.persons.slice().sort((a, b) => (gen.get(a.id) || 0) - (gen.get(b.id) || 0));
    const squash = t => t.replace(/\s/g, '');
    const word = MOBILE.matches ? squash($('list-filter').value) : '';
    for (const p of list) {
      const inf = model.info.get(p.id) || {};
      if (word && ![p.name, inf.term || '', p.note || ''].some(t => squash(t).includes(word))) continue;
      const li = document.createElement('li');
      if (p.id === selected) li.className = 'selected';
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = '#' + FamilyLayout.colorFor(inf);
      if (p.dead) sw.style.borderStyle = 'dotted';
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = inf.term || '(続柄なし)';
      const n = document.createElement('span');
      n.textContent = p.name || '(名前なし)';
      li.append(sw, t, n);
      if (model.law.some(x => x.ids.includes(p.id))) {
        const w = document.createElement('span');
        w.className = 'warn';
        w.textContent = '要確認';
        li.appendChild(w);
      }
      li.addEventListener('click', () => {
        commit(p.id);
        if (!MOBILE.matches) return;
        document.body.classList.remove('show-list');
        scrollToPerson(p.id);
      });
      ul.appendChild(li);
    }
  }

  function button(label, onClick, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (cls) b.className = cls;
    b.addEventListener('click', onClick);
    return b;
  }
  function field(label, input) {
    const d = document.createElement('label');
    d.className = 'field edit-part';
    const s = document.createElement('span');
    s.textContent = label;
    d.append(s, input);
    return d;
  }

  // 見出し(続柄・親等。スマートフォンでは名前も表示する)
  function fillHeading(term, p) {
    const inf = model.info.get(p.id) || {};
    term.textContent = inf.term || '(本人との親族関係なし)';
    if (inf.degree !== null && inf.degree !== undefined && inf.kind !== 'self' && inf.kind !== 'spouse') {
      const sm = document.createElement('small');
      sm.textContent = `${inf.degree}親等${inf.kind === 'inlaw' ? '(姻族)' : ''}`;
      term.appendChild(sm);
    }
    const name = document.createElement('span');
    name.className = 'name m-only';
    name.textContent = p.name || '(名前なし)';
    term.appendChild(name);
  }
  // 入力欄の変更を反映する。編集欄を作り直すと、入力の直後に押したボタンが効かなくなるため、見出しだけを書き換える
  function commitField(p) {
    save();
    updateModel();
    const draw = () => {
      renderCanvas();
      renderList();
      renderHistory();
    };
    // 入力欄から図や一覧の人物を直接押した場合は、押し終わるまで描き直さない。押した枠が消えて、選択できなくなるため
    if (pressing) afterPress = draw; else draw();
    const term = document.querySelector('#editor .term');
    if (term && p.id === selected) { fillHeading(term, p); fillLaw(document.querySelector('#editor .law'), p); }
  }
  let pressing = false, afterPress = null;
  const released = () => {
    pressing = false;
    if (afterPress) setTimeout(afterPress, 0);
    afterPress = null;
  };
  document.addEventListener('mousedown', () => { pressing = true; }, true);
  document.addEventListener('mouseup', released, true);
  // マウスを離したことが伝わらない場合(選択欄の一覧や、ドラッグ)
  document.addEventListener('keydown', released, true);
  document.addEventListener('dragend', released, true);
  window.addEventListener('blur', released);

  // 年月日の入力欄。正しくない値は保存せず、欄の下に理由を表示する
  function dateInput(value, onChange, example) {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value || '';
    input.placeholder = example || '例: 1950-04-01、昭和25年';
    input.addEventListener('change', () => {
      const text = input.value.trim(), v = text && Kinship.normalizeDate(text);
      const holder = input.closest('.field, .relation');
      const old = holder.classList.contains('field') ? holder.nextElementSibling : holder.querySelector('.error-text');
      if (old && old.classList.contains('error-text')) old.remove();
      const t = new Date(), today = Kinship.normalizeDate(`${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`);
      const wrong = v === null ? '年月日として読み取れないため、保存していません。1950、1950-04-01、昭和25年 のように入力してください。'
        : v && v > today.slice(0, v.length) ? '未来の日付のため、保存していません。' : '';
      input.setAttribute('aria-invalid', !!wrong);
      if (wrong) {
        const e = document.createElement('p');
        e.className = 'error-text' + (holder.classList.contains('field') ? ' edit-part' : '');
        e.textContent = wrong;
        if (holder.classList.contains('field')) holder.after(e); else holder.appendChild(e);
        return;
      }
      input.value = v;
      onChange(v);
    });
    return input;
  }

  function setSheet(mode) {
    sheet = mode;
    document.body.dataset.sheet = sheet;
    for (const b of document.querySelectorAll('.sheet-tabs button')) b.setAttribute('aria-expanded', b.dataset.sheet === sheet);
    if (MOBILE.matches) { $('editor').scrollTop = 0; scrollToPerson(selected); }
  }
  // 家族を追加したあと、スマートフォンでは編集欄を閉じて、追加した人物を図に表示する
  function added(id) {
    commit(id);
    if (MOBILE.matches) setSheet('closed');
  }

  function renderEditor() {
    const box = $('editor');
    box.replaceChildren();
    const p = person(selected);
    if (!p) {
      box.textContent = '人物を選択してください。';
      return;
    }
    const inf = model.info.get(p.id) || {};
    const h = document.createElement('h2');
    h.textContent = '選択中の人物';
    const term = document.createElement('div');
    term.className = 'term';
    fillHeading(term, p);
    const tabs = document.createElement('div');
    tabs.className = 'sheet-tabs m-only';
    for (const [mode, label] of [['edit', '編集'], ['add', '家族を追加']]) {
      const b = button(label, () => setSheet(sheet === mode ? 'closed' : mode));
      b.dataset.sheet = mode;
      b.setAttribute('aria-expanded', sheet === mode);
      tabs.appendChild(b);
    }
    box.append(h, term, tabs);

    const law = document.createElement('div');
    law.className = 'law';
    fillLaw(law, p);
    box.appendChild(law);

    const name = document.createElement('input');
    name.type = 'text'; name.value = p.name; name.placeholder = '例: 山田 太郎';
    name.addEventListener('change', () => { p.name = name.value.trim(); commitField(p); });
    box.appendChild(field('名前', name));

    const sex = document.createElement('select');
    sex.innerHTML = '<option value="M">男</option><option value="F">女</option>';
    sex.value = p.sex;
    sex.addEventListener('change', () => { p.sex = sex.value; commit(); });
    box.appendChild(field('性別', sex));

    box.appendChild(field('生年月日', dateInput(p.birth, v => { p.birth = v; commitField(p); })));

    const dead = document.createElement('input');
    dead.type = 'checkbox'; dead.checked = p.dead;
    dead.addEventListener('change', () => { p.dead = dead.checked; commit(); });
    box.appendChild(field('故人', dead));

    const note = document.createElement('input');
    note.type = 'text'; note.value = p.note || ''; note.placeholder = '例: 山田家 断絶'; note.maxLength = 40;
    note.title = '図の枠の上に文字だけを表示します';
    note.addEventListener('change', () => { p.note = note.value.trim(); commitField(p); });
    box.appendChild(field('家名・備考', note));

    let acts;
    const sec = (t, part) => {
      acts = document.createElement('div');
      acts.className = 'actions ' + part;
      const e = document.createElement('h3');
      e.textContent = t;
      acts.appendChild(e);
      box.appendChild(acts);
      return acts;
    };

    sec('家族を追加', 'add-part');
    const pu = parentUnion(p.id);
    const bu = birthUnion(p.id);
    const addParentsBtn = button(bu ? 'もう 1 人の親を追加' : pu ? '実の親を追加' : '親を追加', () => added(ops.addParents(p.id)));
    if (bu && bu.partners.length >= 2) addParentsBtn.disabled = true;
    acts.appendChild(addParentsBtn);
    const myUnions = unionsOf(p.id);
    if (myUnions.some(u => u.partners.length === 1 && u.children.length)) {
      acts.appendChild(button('配偶者を追加 (子の親)', () => added(ops.addSpouse(p.id, true))));
      acts.appendChild(button('配偶者を追加 (子の親ではない)', () => added(ops.addSpouse(p.id))));
    } else acts.appendChild(button('配偶者を追加', () => added(ops.addSpouse(p.id, true))));

    const withSpouse = myUnions.filter(u => u.partners.length > 1);
    const kinds = [['息子', 'M', 'addChild'], ['娘', 'F', 'addChild'], ['養子 (男)', 'M', 'addAdopted'], ['養子 (女)', 'F', 'addAdopted']];
    if (withSpouse.length <= 1) {
      const uid = withSpouse[0] ? withSpouse[0].id : null;
      for (const [t, sx, op] of kinds) acts.appendChild(button(`${t}${t.endsWith(')') ? ' ' : ''}を追加`, () => added(ops[op](p.id, uid, sx))));
    } else {
      const names = withSpouse.map(u => {
        const sp = person(u.partners.find(x => x !== p.id));
        return sp.name || (model.info.get(sp.id) || {}).term || '配偶者';
      });
      withSpouse.forEach((u, i) => {
        // 呼び方が同じ相手が 2 人以上いる場合は、番号で区別する
        const same = names.filter(n => n === names[i]).length > 1 ? ` ${names.slice(0, i + 1).filter(n => n === names[i]).length} ` : '';
        for (const [t, sx, op] of kinds) acts.appendChild(button(`${names[i]}${same}との${t}${t.endsWith(')') ? ' ' : ''}を追加`, () => added(ops[op](p.id, u.id, sx))));
      });
    }
    if (pu) {
      for (const [label, sx, older] of [['兄', 'M', true], ['姉', 'F', true], ['弟', 'M', false], ['妹', 'F', false]]) {
        acts.appendChild(button(`${label}を追加`, () => added(ops.addSibling(p.id, sx, older))));
      }
    }

    acts.appendChild(button('養父母を追加', () => added(ops.addAdoptiveParents(p.id))));
    linkForm(p, sec);
    relations(p, sec);

    sec('順序と設定', 'edit-part');
    if (pu && pu.children.length > 1) {
      const i = pu.children.indexOf(p.id);
      const older = button('年長側へ移動', () => { ops.move(p.id, -1); commit(); });
      const younger = button('年少側へ移動', () => { ops.move(p.id, 1); commit(); });
      older.disabled = i === 0;
      younger.disabled = i === pu.children.length - 1;
      acts.append(older, younger);
    }
    const selfBtn = button('本人に設定', () => { ops.setSelf(p.id); commit(); });
    selfBtn.disabled = data.selfId === p.id;
    acts.appendChild(selfBtn);
    const del = button('削除', async () => {
      if (data.persons.length <= 1) return;
      const apart = separated(p.id);
      const effect = apart ? `この人物を通じてつながっている ${apart} 人が、本人の家系から離れます。` : '';
      if (!await ask(`「${label(p.id)}」を削除しますか?${effect}削除したあとも「元に戻す」で取り消せます。`)) return;
      ops.remove(p.id);
      commit(data.selfId);
      if (MOBILE.matches) setSheet('closed');
    }, 'danger');
    del.disabled = data.persons.length <= 1;
    acts.appendChild(del);

    const hint = document.createElement('p');
    hint.className = 'hint edit-part';
    hint.textContent = '兄弟姉妹は年長順に登録します。生年月日を入力すると、いとこなど親の異なる人物の年長・年少も判定します。';
    box.appendChild(hint);
  }

  // 民法の要件に合わない婚姻・縁組の注意
  function fillLaw(d, p) {
    const law = model.law.filter(x => x.ids.includes(p.id));
    d.hidden = !law.length;
    d.replaceChildren(...law.map(x => {
      const e = document.createElement('p');
      const others = x.ids.filter(id => id !== p.id).map(label).join('、');
      e.textContent = `民法 ${x.article}: ${x.text}${others ? `(相手: ${others})` : ''}`;
      return e;
    }));
  }
  const label = id => {
    const term = (model.info.get(id) || {}).term;
    return [term, person(id).name].filter(Boolean).join(' ') || '名前のない人物';
  };
  // 削除すると本人とのつながりを失う人数
  function separated(id) {
    const reach = skip => {
      const seen = new Set([data.selfId === skip ? (data.persons.find(p => p.id !== skip) || {}).id : data.selfId]);
      for (const x of seen) for (const u of data.unions) {
        if (u.partners.every(y => y === skip)) continue;
        const all = [...u.partners, ...u.children].filter(y => y !== skip);
        if (all.includes(x)) all.forEach(y => seen.add(y));
      }
      return seen;
    };
    const after = reach(id);
    return [...reach(null)].filter(x => x !== id && !after.has(x)).length;
  }

  function select(options, value, onChange) {
    const s = document.createElement('select');
    for (const [v, t, disabled] of options) {
      const o = new Option(t, v);
      o.disabled = !!disabled;
      s.add(o);
    }
    if (value !== undefined) s.value = value;
    if (onChange) s.addEventListener('change', () => onChange(s.value));
    return s;
  }
  function labeled(text, input) {
    const l = document.createElement('label');
    l.append(text, input);
    return l;
  }

  // 夫婦と親子の関係の編集
  function relations(p, sec) {
    const row = (acts, who) => {
      const d = document.createElement('div');
      d.className = 'relation';
      const w = document.createElement('div');
      w.className = 'who';
      w.textContent = who;
      d.appendChild(w);
      acts.appendChild(d);
      return d;
    };
    const couples = unionsOf(p.id).filter(u => u.partners.length > 1);
    if (couples.length) {
      const acts = sec('配偶者・相手', 'edit-part');
      for (const u of couples) {
        const d = row(acts, label(u.partners.find(x => x !== p.id)));
        d.append(
          labeled('状態', select(Object.entries(Kinship.STATUS), Kinship.statusOf(u), v => {
            if (v === 'marriage') delete u.status; else u.status = v;
            commit();
          })),
          labeled('婚姻日', dateInput(u.date, v => { if (v) u.date = v; else delete u.date; commitField(p); }, '例: 1950-04-01')),
        );
        if (!u.children.length) d.appendChild(button('関係を外す', () => { data.unions = data.unions.filter(x => x !== u); commit(); }));
      }
    }
    const parents = data.unions.filter(u => u.children.includes(p.id));
    if (parents.length) {
      const acts = sec('親との関係', 'edit-part');
      for (const u of parents) {
        const l = Kinship.linkOf(u, p.id);
        const d = row(acts, u.partners.map(label).join('、'));
        const other = birthUnion(p.id);
        d.appendChild(labeled('関係', select([
          ['birth', '実の親子', other && other !== u], ['normal', '養子 (普通養子縁組)'], ['special', '特別養子'], ['ended', '離縁した養子'],
        ], !l ? 'birth' : l.ended ? 'ended' : l.kind, v => { ops.setLink(u, p.id, v); commit(); })));
        if (l) d.appendChild(labeled('縁組日', dateInput(l.date, v => { l.date = v; commitField(p); }, '例: 1950-04-01')));
        d.appendChild(button('関係を外す', () => { ops.detach(u, p.id); commit(); }));
      }
    }
  }

  // 登録済みの人物を、配偶者や子として結び付ける
  function linkForm(p, sec) {
    if (data.persons.length < 2) return;
    const acts = sec('登録済みの人物と結ぶ', 'add-part');
    const d = document.createElement('div');
    d.className = 'relation';
    acts.appendChild(d);
    const ix = Kinship.buildIndex(data);
    const up = (id, natural) => FamilyLaw.upward(ix, id, natural);
    const kind = select([['spouse', '配偶者・相手'], ['birth', '子 (実子)'], ['normal', '子 (養子)'], ['special', '子 (特別養子)']], 'spouse', refresh);
    const partners = unionsOf(p.id).flatMap(u => u.partners.filter(x => x !== p.id));
    const second = select([...partners.map(id => [id, label(id)]), ['', 'なし']], partners[0] || '', refresh);
    const secondField = labeled('もう 1 人の親', second);
    const who = select([]);
    const go = button('結ぶ', () => {
      if (kind.value === 'spouse') ops.marry(p.id, who.value);
      else ops.adoptExisting(p.id, second.value, who.value, kind.value);
      commit(who.value);
      if (MOBILE.matches) setSheet('edit');
    });
    function allowed(id) {
      if (id === p.id) return false;
      if (kind.value === 'spouse') return !partners.includes(id) && !up(p.id, true).has(id) && !up(id, true).has(p.id);
      const pair = [p.id, second.value].filter(Boolean);
      if (pair.some(x => up(x, false).has(id))) return false;
      const born = birthUnion(id);
      if (kind.value === 'birth') return !born || (born.partners.length < pair.length && born.partners.every(x => pair.includes(x)));
      return !data.unions.some(u => u.children.includes(id) && u.partners.length === pair.length && pair.every(x => u.partners.includes(x))) &&
        !(born && pair.every(x => born.partners.includes(x)));
    }
    function refresh() {
      secondField.hidden = kind.value === 'spouse';
      whoField.firstChild.textContent = kind.value === 'spouse' ? '相手' : '子';
      who.replaceChildren(...data.persons.filter(x => allowed(x.id)).map(x => new Option(label(x.id), x.id)));
      go.disabled = !who.options.length;
      if (go.disabled) who.add(new Option('結べる人物がいません', ''));
    }
    const whoField = labeled('相手', who);
    d.append(labeled('関係', kind), secondField, whoField, go);
    refresh();
  }

  // ---------- ファイル ----------
  // 確認ダイアログ。OK なら true、キャンセルなら false を返す
  function ask(text) {
    const dlg = $('ask');
    $('ask-text').textContent = text;
    return new Promise(resolve => {
      const done = v => { dlg.close(); $('ask-yes').onclick = $('ask-no').onclick = dlg.oncancel = null; resolve(v); };
      $('ask-yes').onclick = () => done(true);
      $('ask-no').onclick = () => done(false);
      dlg.oncancel = ev => { ev.preventDefault(); done(false); };
      dlg.showModal();
      $('ask-no').focus();
    });
  }
  function stamp() {
    const d = new Date(), z = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}`;
  }
  // keep: 閉じるまで表示し続ける
  function message(text, isError, keep) {
    const m = $('message');
    m.textContent = text;
    m.className = 'message' + (isError ? ' error' : '');
    m.hidden = !text;
    clearTimeout(message.t);
    if (keep) m.appendChild(button('閉じる', () => { m.hidden = true; }, 'close'));
    else if (text) message.t = setTimeout(() => { m.hidden = true; }, 6000);
  }

  // スマートフォンのブラウザは、しばらく開かないページの保存内容を消すことがあるため、控えの保存を促す
  const BACKUP_KEY = 'kakeizu-backup', BACKUP_DAYS = 7;
  function markBackup(done) {
    try {
      if (done) localStorage.setItem(BACKUP_KEY, String(Date.now()));
      else localStorage.removeItem(BACKUP_KEY);
    } catch (e) { /* 記録できない場合は、次に開いたときも案内する */ }
  }
  function remindBackup() {
    if (!MOBILE.matches || data.persons.length < 2) return;
    let last = 0;
    try { last = Number(localStorage.getItem(BACKUP_KEY)) || 0; } catch (e) { /* 控えなしとして扱う */ }
    if (Date.now() - last < BACKUP_DAYS * 86400000) return;
    message('家系図はこのブラウザの中だけに保存されています。メニューの「データを保存 (JSON)」で控えを保存してください。', false, true);
  }

  $('btn-xlsx').addEventListener('click', async () => {
    try {
      const buf = Xlsx.buildXlsx(data, data.settings);
      if (await FileSave.save(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `家系図_${stamp()}.xlsx`)) { markBackup(true); message('Excel ファイルを書き出しました。'); }
    } catch (e) { message('書き出しに失敗しました: ' + e.message, true); }
  });
  $('btn-save').addEventListener('click', async () => {
    try {
      if (await FileSave.save(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `家系図_${stamp()}.json`)) { markBackup(true); message('データを保存しました。'); }
    } catch (e) { message('保存に失敗しました: ' + e.message, true); }
  });
  $('file-open').addEventListener('change', async ev => {
    const f = ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try {
      const d = /\.xlsx$/i.test(f.name)
        ? await Xlsx.readXlsxData(await f.arrayBuffer())
        : JSON.parse(await f.text());
      if (!d || !Array.isArray(d.persons)) throw new Error('家系図のデータではありません');
      data = normalize(d);
      commit(data.selfId);
      scrollToSelf();
      message(`「${f.name}」を開きました。`);
    } catch (e) {
      message('ファイルを開けませんでした: ' + e.message, true);
    }
  });
  $('btn-new').addEventListener('click', async () => {
    if (!await ask('編集中の家系図を破棄して、新規作成しますか?')) return;
    data = blank();
    markBackup(false);
    commit(data.selfId);
    scrollToSelf();
  });
  $('btn-sample').addEventListener('click', async () => {
    if (data.persons.length > 1 && !await ask('編集中の家系図を破棄して、サンプルを開きますか?')) return;
    data = normalize(FamilySample.sample());
    markBackup(false);
    commit(data.selfId);
    scrollToSelf();
  });
  for (const id of ['btn-undo', 'btn-undo-view']) $(id).addEventListener('click', () => travel(past, future));
  $('btn-redo').addEventListener('click', () => travel(future, past));
  document.addEventListener('keydown', e => {
    // 文字の入力中は、入力欄の「元に戻す」を優先する
    if (!(e.ctrlKey || e.metaKey) || e.altKey || $('ask').open || e.target.matches('input[type=text], input[type=search]')) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    e.preventDefault();
    if (k === 'y' || e.shiftKey) travel(future, past); else travel(past, future);
  });
  $('opt-label').addEventListener('change', e => { data.settings.label = e.target.value; commit(); });
  $('opt-side').addEventListener('change', e => {
    data.settings.side = e.target.value;
    if (FamilyLayout.hiddenBySide(data, data.settings.side).has(selected)) selected = data.selfId;
    commit();
    scrollToSelf();
  });
  $('opt-oldest-right').addEventListener('change', e => { data.settings.oldestRight = e.target.checked; commit(); });
  $('opt-zoom').addEventListener('input', e => { zoom = Number(e.target.value) / 100; renderCanvas(); });

  // ---------- スマートフォン用の操作 ----------
  function toggleMenu(open) {
    document.body.classList.toggle('menu-open', open);
    $('btn-menu').setAttribute('aria-expanded', open);
  }
  $('btn-menu').addEventListener('click', () => toggleMenu(!document.body.classList.contains('menu-open')));
  $('backdrop').addEventListener('click', () => toggleMenu(false));
  $('menu').addEventListener('click', e => { if (e.target.closest('button, .file-btn')) toggleMenu(false); });
  $('btn-list').addEventListener('click', () => {
    $('list-filter').value = '';
    renderList();
    document.body.classList.add('show-list');
  });
  $('btn-list-close').addEventListener('click', () => document.body.classList.remove('show-list'));
  $('list-filter').addEventListener('input', renderList);
  $('btn-fit').addEventListener('click', zoomToFit);
  $('btn-self').addEventListener('click', () => {
    if (zoom < 1) zoomTo(1, 0, 0);
    selected = data.selfId;
    render();
    scrollToSelf();
  });

  // 2 本の指での拡大・縮小と移動
  const wrap = $('canvas-wrap');
  let pinch = null;
  const fingers = e => {
    const [a, b] = e.touches;
    return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
  };
  wrap.addEventListener('touchstart', e => {
    if (e.touches.length !== 2) { pinch = null; return; }
    e.preventDefault();
    pinch = Object.assign(fingers(e), { zoom });
  }, { passive: false });
  wrap.addEventListener('touchmove', e => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const f = fingers(e);
    wrap.scrollLeft -= f.x - pinch.x;
    wrap.scrollTop -= f.y - pinch.y;
    pinch.x = f.x; pinch.y = f.y;
    if (pinch.d) zoomTo(pinch.zoom * f.d / pinch.d, f.x, f.y);
  }, { passive: false });
  for (const t of ['touchend', 'touchcancel']) wrap.addEventListener(t, () => { pinch = null; });

  // 編集欄の見出しを上下に払うと、開く・閉じる
  let swipeY = null;
  $('editor').addEventListener('touchstart', e => { swipeY = e.target.closest('.term') ? e.touches[0].clientY : null; }, { passive: true });
  $('editor').addEventListener('touchend', e => {
    if (swipeY === null || !MOBILE.matches) return;
    const dy = e.changedTouches[0].clientY - swipeY;
    swipeY = null;
    if (dy < -30 && sheet === 'closed') setSheet('edit');
    else if (dy > 30) setSheet('closed');
  });

  // 画面の幅に合わせて、「家系」の選択欄を上の行(スマートフォン)または表示の設定(パソコン)に置く
  function arrange() {
    if (MOBILE.matches) $('menu').before($('side-field'));
    else {
      $('view-options').children[0].after($('side-field'));
      $('list-filter').value = '';
      toggleMenu(false);
      document.body.classList.remove('show-list');
    }
  }
  MOBILE.addEventListener('change', () => { arrange(); render(); scrollToSelf(); });

  arrange();
  setSheet('closed');
  render();
  scrollToSelf();
  remindBackup();
})();
