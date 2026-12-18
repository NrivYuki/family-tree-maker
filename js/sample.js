// 架空のサンプル。名前は空で、続柄のみ表示される
(function (root) {
  'use strict';
  function sample() {
    const persons = [];
    const unions = [];
    const P = (id, sex, birth, dead) => { persons.push({ id, name: '', sex, birth: birth || '', dead: !!dead }); return id; };
    const U = (id, partners, children) => { unions.push({ id, partners, children }); };

    // 曽祖父母と、その子(祖父の兄弟姉妹)
    P('ggf', 'M', '1898', true); P('ggm', 'F', '1901', true);
    P('gu1', 'M', '1922', true); P('ga1', 'F', '1924'); P('gf', 'M', '1928', true); P('ga2', 'F', '1933');
    U('u_gg', ['ggf', 'ggm'], ['gu1', 'ga1', 'gf', 'ga2']);
    P('ga1h', 'M', '1920');
    // 祖父母と、その子(親の兄弟姉妹)
    P('gm', 'F', '1930');
    P('uo', 'M', '1952'); P('fa', 'M', '1956'); P('ua', 'F', '1960');
    U('u_g', ['gf', 'gm'], ['uo', 'fa', 'ua']);
    // 伯父の家族
    P('uow', 'F', '1954'); P('c1', 'M', '1980');
    U('u_uo', ['uo', 'uow'], ['c1']);
    // 両親と、兄弟姉妹
    P('mo', 'F', '1958');
    P('b1', 'M', '1982'); P('self', 'M', '1985'); P('b2', 'M', '1988'); P('b3', 'F', '1990');
    U('u_p', ['fa', 'mo'], ['b1', 'self', 'b2', 'b3']);
    P('b1w', 'F', '1984'); P('n1', 'F', '2010');
    U('u_b1', ['b1', 'b1w'], ['n1']);
    // 叔母の家族(末子は生年不明)
    P('uah', 'M', '1958'); P('c3', 'F', '1983'); P('c2', 'F', '1992'); P('c4', 'M', '');
    U('u_ua', ['ua', 'uah'], ['c3', 'c2', 'c4']);
    // 大伯母の家族
    P('p1', 'M', '1950'); P('p2', 'F', '1960');
    U('u_ga1', ['ga1', 'ga1h'], ['p1', 'p2']);
    P('p1w', 'F', '1952'); P('q1', 'M', '1978'); P('q2', 'F', '1990');
    U('u_p1', ['p1', 'p1w'], ['q1', 'q2']);
    P('q1w', 'F', '1980'); P('r1', 'M', '2005'); P('r2', 'F', '2008');
    U('u_q1', ['q1', 'q1w'], ['r1', 'r2']);
    P('p2h', 'M', '1958');
    U('u_p2', ['p2', 'p2h'], []);
    // 大叔母の家族
    P('p3', 'M', '1962'); P('p3w', 'F', '1964'); P('q3', 'M', '1995');
    U('u_ga2', ['ga2'], ['p3']);
    U('u_p3', ['p3', 'p3w'], ['q3']);
    // 母方の祖父母と、母の兄弟姉妹
    P('mgf', 'M', '1927', true); P('mgm', 'F', '1931');
    P('ms', 'F', '1955');
    U('u_mg', ['mgf', 'mgm'], ['ms', 'mo']);
    return { version: 1, persons, unions, selfId: 'self' };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { sample };
  else root.FamilySample = { sample };
})(this);
