/* Mapa bazowa (bez wydarzeń i legendy): podkład z GeoJSON, zoom, nazwy miejscowości, suwak lat.
   Podstrona mapa2/. Kod podkładu pochodzi z mapa.js. Zależność: d3. */
(function () {
  'use strict';
  var K = window.KONFIG, DANE = '../dane/';
  var LON0 = 19.53, LAT0 = 49.89, RKM = 6371, RAD = Math.PI / 180, COS0 = Math.cos(LAT0 * RAD);
  function rzut(ll) { return [RKM * (ll[0] - LON0) * RAD * COS0, -RKM * (ll[1] - LAT0) * RAD]; }
  function odrzut(p) { return [p[0] / (RKM * RAD * COS0) + LON0, -p[1] / (RKM * RAD) + LAT0]; }

  var sv = d3.select('#plotno'), swiat = d3.select('#swiat'), gMiejsca = d3.select('#e-miejsca');
  var dotyk = window.matchMedia('(pointer: coarse)').matches;
  var MAX_PRZYBLIZENIE = 150; // ile razy można przybliżyć względem widoku startowego (główna strona: K.maxPrzyblizenie)
  var stan = { od: 0, do: 1945, kontekst: false };
  var D = {}, tr = d3.zoomIdentity, W = 0, H = 0, widokStartowy = null, doWidoku = null, widokKontekstu = null, kontekstDane = null, ruszona = false;
  var zoom = d3.zoom();

  var ctx = document.createElement('canvas').getContext('2d'), pamiec = {};
  function szer(t, font) { var kl = font + '|' + t; if (pamiec[kl] === undefined) { ctx.font = font; pamiec[kl] = ctx.measureText(t).width; } return pamiec[kl]; }
  var F = K.czcionka;
  var FONT = { miasto: '600 15px ' + F, wies: '400 12.5px ' + F, przysiolek: '400 11px ' + F, gmina: '400 11px ' + F };

  /* ---------- geometria ---------- */
  function sciezka(geom) {
    var cz = [];
    function pierscien(r, zamknij) {
      cz.push(r.map(function (ll, i) { var p = rzut(ll); return (i ? 'L' : 'M') + p[0].toFixed(3) + ' ' + p[1].toFixed(3); }).join('') + (zamknij ? 'Z' : ''));
    }
    if (geom.type === 'Polygon') geom.coordinates.forEach(function (r) { pierscien(r, true); });
    else if (geom.type === 'MultiPolygon') geom.coordinates.forEach(function (p) { p.forEach(function (r) { pierscien(r, true); }); });
    else if (geom.type === 'LineString') pierscien(geom.coordinates);
    else if (geom.type === 'MultiLineString') geom.coordinates.forEach(function (l) { pierscien(l); });
    return cz.join('');
  }
  function bbox(cechy) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    function pkt(ll) { var p = rzut(ll); if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    function chodz(c) { if (typeof c[0] === 'number') pkt(c); else c.forEach(chodz); }
    cechy.forEach(function (f) { chodz(f.geometry.coordinates); });
    return [x0, y0, x1, y1];
  }

  /* ---------- historyczne mapy nałożone na podkład ----------
     Obraz jest dopasowany do obrysu miejscowości z OSM (transformacja podobieństwa z 4 punktów kontrolnych),
     macierz przenosi piksele obrazu na kilometry świata mapy. Widoczny, gdy zakres lat obejmuje rok. */
  var MAPY_HIST = [
    { id: 'barwald-gorny-1845', rok: 1845, plik: DANE + 'mapy/barwald_gorny_1845.webp', w: 2340, h: 2699,
      macierz: 'matrix(0.00133093927 -8.11256639e-05 8.11256639e-05 0.00133093927 4.96528399 1.55681258)',
      opis: 'Mapa katastralna Barwałdu Górnego z 1845 roku',
      // pełna rozdzielczość skanu, doczytywana dopiero po przybliżeniu
      hd: { plik: DANE + 'mapy/barwald_gorny_1845_hd.webp', w: 5616, h: 6478,
            macierz: 'matrix(0.000554558 -3.38024e-05 3.38024e-05 0.000554558 4.96528399 1.55681258)' } },
    { id: 'barwald-sredni-1845', rok: 1845, plik: DANE + 'mapy/barwald_sredni_1845.webp', w: 2337, h: 2840,
      macierz: 'matrix(0.00169234109 -0.000107426535 0.000107426535 0.00169234109 3.17792469 0.0202859988)',
      opis: 'Mapa katastralna Barwałdu Średniego z 1845 roku',
      hd: { plik: DANE + 'mapy/barwald_sredni_1845_hd.webp', w: 5453, h: 6626,
            macierz: 'matrix(0.000725289041 -4.60399436e-05 4.60399436e-05 0.000725289041 3.17792469 0.0202859988)' } },
    { id: 'stanislaw-1845', rok: 1845, plik: DANE + 'mapy/stanislaw_1845.webp', w: 2554, h: 2954,
      macierz: 'matrix(0.00190068366 -0.000124577389 0.000124577389 0.00190068366 5.53398655 -3.78387877)',
      opis: 'Mapa katastralna Stanisławia (Górnego i Dolnego) z 1845 roku. Brakuje arkusza VII',
      hd: { plik: DANE + 'mapy/stanislaw_1845_hd.webp', w: 5108, h: 5908,
            macierz: 'matrix(0.000950341832 -6.22886945e-05 6.22886945e-05 0.000950341832 5.53398655 -3.78387877)' } }
  ];
  function rysujMapyHist() {
    d3.select('#w-mapy-hist').selectAll('image').data(MAPY_HIST, function (m) { return m.id; }).join('image')
      .attr('href', function (m) { return m.plik; }).attr('width', function (m) { return m.w; }).attr('height', function (m) { return m.h; })
      .attr('transform', function (m) { return m.macierz; }).attr('aria-label', function (m) { return m.opis; })
      .style('pointer-events', 'none');
  }
  var PRZYBLIZENIE_HD = 5; // krotność widoku startowego, od której doczytujemy wersję w pełnej rozdzielczości
  function doczytajHd(m, el) {
    if (m._hd || !m.hd) return;
    m._hd = true;
    var podglad = new Image();
    podglad.onload = function () { // podmiana dopiero po wczytaniu, żeby mapa nie migała
      d3.select(el).attr('href', m.hd.plik).attr('width', m.hd.w).attr('height', m.hd.h).attr('transform', m.hd.macierz);
    };
    podglad.src = m.hd.plik;
  }
  // Czy obraz (prostokąt w jego własnych pikselach przekształcony macierzą) zachodzi na widoczny fragment mapy?
  function naEkranie(m) {
    var v = /matrix\(([^)]+)\)/.exec(m.macierz)[1].split(' ').map(Number);
    var k = tr.k, ok = false, xs = [], ys = [];
    [[0, 0], [m.w, 0], [0, m.h], [m.w, m.h]].forEach(function (c) {
      var x = v[0] * c[0] + v[2] * c[1] + v[4], y = v[1] * c[0] + v[3] * c[1] + v[5];
      xs.push(x * k + tr.x); ys.push(y * k + tr.y);
    });
    return Math.max.apply(null, xs) > 0 && Math.min.apply(null, xs) < W && Math.max.apply(null, ys) > 0 && Math.min.apply(null, ys) < H;
  }
  function odswiezMapyHist() {
    var duze = tr.k >= widokStartowy.k * PRZYBLIZENIE_HD;
    d3.select('#w-mapy-hist').selectAll('image').each(function (m) {
      if (duze && m.rok >= stan.od && m.rok <= stan.do && naEkranie(m)) doczytajHd(m, this);
    });
    d3.select('#w-mapy-hist').selectAll('image').attr('display', function (m) { return m.rok >= stan.od && m.rok <= stan.do ? null : 'none'; });
    d3.select('#w-mapy-hist').attr('display', null);
  }

  function rysujPodklad() {
    d3.select('#w-powiat').attr('d', sciezka(D.powiat.features[0].geometry));
    var gminy = D.gminy.features; // wszystkie gminy, także wewnątrz powiatu: granice kreskowane
    d3.select('#w-gminy').selectAll('path').data(gminy).join('path').attr('d', function (f) { return sciezka(f.geometry); });
    d3.select('#przyciecie-sciezka').attr('d', sciezka(D.zasieg.features[0].geometry));
    rysujMapyHist();
    var klasy = ['droga-0', 'droga-1', 'droga-2', 'droga-3', 'droga-4'];
    d3.select('#w-drogi').selectAll('path.droga').data(D.drogi.features).join('path')
      .attr('class', function (f) { return 'droga ' + klasy[f.properties.klasa]; })
      .attr('d', function (f) { return sciezka(f.geometry); });
  }

  /* ---------- stan w adresie ---------- */
  function kodStanu() {
    var cz = [], c = odrzut(tr.invert([W / 2, H / 2]));
    cz.push('w=' + c[0].toFixed(4) + ',' + c[1].toFixed(4) + ',' + tr.k.toFixed(1));
    if (stan.od > 0 || stan.do < 1945) cz.push('lata=' + stan.od + '-' + stan.do);
    if (stan.kontekst) cz.push('k=1');
    return cz.join('&');
  }
  var zapisCzasomierz = 0;
  function zapiszStan() { history.replaceState(null, '', '#' + kodStanu()); }
  function zapiszPozniej() { clearTimeout(zapisCzasomierz); zapisCzasomierz = setTimeout(zapiszStan, 250); }
  function czytajStan() {
    var h = {};
    location.hash.slice(1).split('&').forEach(function (p) { var i = p.indexOf('='); if (i > 0) h[p.slice(0, i)] = p.slice(i + 1); });
    if (h.lata && /^\d+-\d+$/.test(h.lata)) { var l = h.lata.split('-').map(Number); stan.od = Math.max(0, l[0]); stan.do = Math.min(1945, l[1]); }
    stan.kontekst = h.k === '1';
    if (h.w) { var v = h.w.split(',').map(Number); if (v.length === 3 && v.every(isFinite) && v[2] > 0) doWidoku = v; }
  }

  /* ---------- szerszy kontekst ---------- */
  function doczytajKontekst() {
    if (kontekstDane) return Promise.resolve();
    return Promise.all([json(DANE + 'geo/kontekst.geojson'), json(DANE + 'kontekst_miejsca.json')]).then(function (w) {
      kontekstDane = w[1];
      d3.select('#w-kontekst').selectAll('path').data(w[0].features).join('path').attr('d', function (f) { return sciezka(f.geometry); });
      zaplanujUklad();
    });
  }
  function ustawKontekst(wlacz, animuj) {
    stan.kontekst = wlacz;
    if (animuj) ruszona = true;
    var b = document.querySelector('.kontekst-btn');
    b.textContent = wlacz ? 'Wróć do powiatu' : 'Pokaż szerszy kontekst';
    b.setAttribute('aria-pressed', wlacz);
    d3.select('#w-kontekst').attr('display', wlacz ? null : 'none');
    if (wlacz) doczytajKontekst();
    ustawWymiary(false);
    if (animuj) sv.transition().duration(500).call(zoom.transform, wlacz ? widokKontekstu : widokStartowy);
    zapiszPozniej();
  }

  /* ---------- wymiary i zoom ---------- */
  function ustawPrzyciski() {
    var dol = window.innerHeight - document.querySelector('.suwak-panel').getBoundingClientRect().top;
    document.querySelector('.zoom').style.bottom = (dol + 10) + 'px';
    document.querySelector('.kontekst-btn').style.bottom = (dol + 10) + 'px';
  }
  function przeszkodyUi() {
    var r = [];
    document.querySelectorAll('.naglowek, .suwak-panel, .zoom, .kontekst-btn').forEach(function (el) {
      var b = el.getBoundingClientRect();
      if (b.width) r.push([b.left - 4, b.top - 4, b.right + 4, b.bottom + 4]);
    });
    return r;
  }
  function polozenia() {
    return { gora: document.querySelector('.naglowek').getBoundingClientRect().bottom, dol: H - document.querySelector('.suwak-panel').getBoundingClientRect().top };
  }
  function ustawWymiary(zachowaj) {
    var srodek = (zachowaj && W) ? tr.invert([W / 2, H / 2]) : null, staryK = tr.k;
    W = window.innerWidth; H = window.innerHeight;
    sv.attr('width', W).attr('height', H).attr('viewBox', '0 0 ' + W + ' ' + H);
    var u = polozenia(), m = W < 700 ? 10 : 34;
    var uzytW = Math.max(40, W - 2 * m), uzytH = Math.max(40, H - u.gora - u.dol - 2 * m);
    var pw = bbox(D.powiat.features), za = bbox(D.zasieg.features);
    var kStart = Math.min(uzytW / (pw[2] - pw[0]), uzytH / (pw[3] - pw[1]));
    var kCaly = Math.min(uzytW / (za[2] - za[0]), uzytH / (za[3] - za[1]));
    var kMin = Math.min(kStart, kCaly);
    widokStartowy = d3.zoomIdentity.translate(m + uzytW / 2 - kStart * (pw[0] + pw[2]) / 2, u.gora + m + uzytH / 2 - kStart * (pw[1] + pw[3]) / 2).scale(kStart);
    var zapas = 300 / kMin;
    var zakresSwiata = [[za[0] - zapas, za[1] - zapas - u.gora / kMin], [za[2] + zapas, za[3] + zapas + u.dol / kMin]];
    var ko0 = rzut([K.kontekstOkno[0], K.kontekstOkno[3]]), ko1 = rzut([K.kontekstOkno[2], K.kontekstOkno[1]]);
    var kKontekst = Math.min(uzytW / (ko1[0] - ko0[0]), uzytH / (ko1[1] - ko0[1]));
    widokKontekstu = d3.zoomIdentity.translate(m + uzytW / 2 - kKontekst * (ko0[0] + ko1[0]) / 2, u.gora + m + uzytH / 2 - kKontekst * (ko0[1] + ko1[1]) / 2).scale(kKontekst);
    if (stan.kontekst) {
      var z = 300 / kKontekst;
      zakresSwiata = [[ko0[0] - z, ko0[1] - z - u.gora / kKontekst], [ko1[0] + z, ko1[1] + z + u.dol / kKontekst]];
      kMin = kKontekst;
    }
    zoom.scaleExtent([kMin, kStart * MAX_PRZYBLIZENIE]).extent([[0, 0], [W, H]]).translateExtent(zakresSwiata);
    if (srodek) sv.call(zoom.transform, d3.zoomIdentity.translate(W / 2 - staryK * srodek[0], H / 2 - staryK * srodek[1]).scale(staryK));
  }

  /* ---------- nazwy miejscowości ---------- */
  function wolne(r, zajete) {
    for (var i = 0; i < zajete.length; i++) { var z = zajete[i]; if (r[0] < z[2] && r[2] > z[0] && r[1] < z[3] && r[3] > z[1]) return false; }
    return true;
  }
  function wEkranie(r) { return r[0] >= 2 && r[1] >= 2 && r[2] <= W - 2 && r[3] <= H - 2; }
  function prost(ax, ay, w, h, po, pi) {
    var x = ax - (po === 'c' ? w / 2 : po === 'r' ? w : 0), y = ay - (pi === 'b' ? h : pi === 'm' ? h / 2 : 0);
    return [x, y, x + w, y + h];
  }
  var ramka = 0;
  function zaplanujUklad() { if (!ramka) ramka = requestAnimationFrame(function () { ramka = 0; uklad(); }); }

  function uklad() {
    var k = tr.k, ekr = function (p) { return [p[0] * k + tr.x, p[1] * k + tr.y]; };
    swiat.attr('transform', tr.toString());
    if (k >= K.pxKmDrobneDrogi) doczytajDrobne();
    if (k >= K.pxKmPrzysiolki) doczytajPrzysiolki();
    d3.select('#w-drogi').classed('z-drobnymi', k >= K.pxKmDrobneDrogi);

    odswiezMapyHist();
    var zajete = przeszkodyUi(), miejscaUkl = [];
    function dodaj(id, kl, t, font, s, h) {
      var w = szer(t, font) + 2;
      var kand = [prost(s[0], s[1], w, h, 'c', 'm'), prost(s[0], s[1] - 12, w, h, 'c', 'm'), prost(s[0], s[1] + 12, w, h, 'c', 'm')];
      for (var i = 0; i < kand.length; i++) {
        if (wEkranie(kand[i]) && wolne(kand[i], zajete)) { zajete.push(kand[i]); miejscaUkl.push({ id: id, kl: kl, t: t, r: kand[i] }); return; }
      }
    }
    if (stan.kontekst && kontekstDane) {
      Object.keys(kontekstDane).forEach(function (n) { dodaj('k:' + n, 'm-miasto m-poza', n, FONT.miasto, ekr(rzut([kontekstDane[n].lon, kontekstDane[n].lat])), 18); });
      K.kontekstKraje.forEach(function (x) { dodaj('kr:' + x[0], 'm-gmina m-kraj', x[0].toUpperCase(), FONT.gmina, ekr(rzut([x[1], x[2]])), 14); });
    }
    D.miejscowosciPosort.forEach(function (m) {
      if (k < 8 && m.nazwa !== 'Wadowice') return;
      if (m.miasto) dodaj('p:' + m.id, 'm-miasto' + (m.wew ? '' : ' m-poza'), m.nazwa, FONT.miasto, ekr(m.xy), 18);
    });
    if (k >= 8) D.gminyEtykiety.forEach(function (g) { dodaj('n:' + g.nazwa, 'm-gmina', g.nazwa.toUpperCase(), FONT.gmina, ekr(g.xy), 14); });
    D.miejscowosciPosort.forEach(function (m) {
      if (m.miasto) return;
      if (m.typ === 'hamlet' ? k < K.pxKmPrzysiolki : k < K.pxKmWsie) return;
      dodaj('p:' + m.id, (m.typ === 'hamlet' ? 'm-przysiolek' : 'm-wies') + (m.wew ? '' : ' m-poza'), m.nazwa, m.typ === 'hamlet' ? FONT.przysiolek : FONT.wies, ekr(m.xy), m.typ === 'hamlet' ? 13 : 15);
    });

    var ms = gMiejsca.selectAll('text').data(miejscaUkl, function (m) { return m.id; });
    ms.exit().remove();
    ms.enter().append('text').merge(ms)
      .attr('class', function (m) { return m.kl; })
      .attr('x', function (m) { return (m.r[0] + m.r[2]) / 2; })
      .attr('y', function (m) { return (m.r[1] + m.r[3]) / 2; })
      .attr('dy', '0.35em').attr('text-anchor', 'middle')
      .text(function (m) { return m.t; });

    document.getElementById('lata-odczyt').textContent = 'Lata ' + stan.od + '–' + stan.do;
  }

  /* ---------- suwak: każda epoka ma równy odcinek ---------- */
  var odcinki = [];
  function budujSkale() {
    var n = D.epoki.length, p = 0;
    odcinki = D.epoki.map(function (e) { var o = { od: e.od, do: e.do, p0: p, p1: p + 1 / n }; p = o.p1; return o; });
  }
  function rokNaPoz(r) {
    for (var i = 0; i < odcinki.length; i++) { var o = odcinki[i]; if (r <= o.do) return o.p0 + (o.p1 - o.p0) * (r - o.od) / (o.do - o.od); }
    return 1;
  }
  function pozNaRok(p) {
    for (var i = 0; i < odcinki.length; i++) { var o = odcinki[i]; if (p <= o.p1) return Math.round(o.od + (o.do - o.od) * (p - o.p0) / (o.p1 - o.p0)); }
    return odcinki[odcinki.length - 1].do;
  }
  var uOd = document.getElementById('uchwyt-od'), uDo = document.getElementById('uchwyt-do'), elSuwak = document.getElementById('suwak');
  function odswiezSuwak() {
    var a = rokNaPoz(stan.od) * 100, b = rokNaPoz(stan.do) * 100;
    uOd.style.left = a + '%'; uDo.style.left = b + '%';
    var z = document.getElementById('suwak-zakres'); z.style.left = a + '%'; z.style.width = (b - a) + '%';
    [[uOd, stan.od], [uDo, stan.do]].forEach(function (u) {
      u[0].setAttribute('aria-valuemin', 0); u[0].setAttribute('aria-valuemax', 1945);
      u[0].setAttribute('aria-valuenow', u[1]); u[0].setAttribute('aria-valuetext', 'rok ' + u[1]);
    });
  }
  function ustawLata(od, do_) {
    stan.od = Math.max(0, Math.min(od, do_)); stan.do = Math.min(1945, Math.max(od, do_));
    odswiezSuwak(); zaplanujUklad(); zapiszPozniej();
  }
  function rysujSuwak() {
    budujSkale();
    d3.select('#suwak-epoki').selectAll('button').data(odcinki).join('button')
      .attr('type', 'button').attr('tabindex', -1).attr('class', 'epoka epoka-gotowa')
      .style('left', function (o) { return o.p0 * 100 + '%'; }).style('width', function (o) { return (o.p1 - o.p0) * 100 + '%'; })
      .attr('title', function (o) { return o.od + '–' + o.do; })
      .attr('aria-label', function (o) { return 'Pokaż lata ' + o.od + '–' + o.do; })
      .on('click', function (ev, o) { ustawLata(o.od, o.do); });
    rysujLataSuwaka();
    odswiezSuwak();
    function przeciagnij(u, ktory) {
      u.addEventListener('pointerdown', function (ev) { u.setPointerCapture(ev.pointerId); ev.preventDefault(); u.focus(); });
      u.addEventListener('pointermove', function (ev) {
        if (!u.hasPointerCapture(ev.pointerId)) return;
        var b = elSuwak.getBoundingClientRect(), p = Math.max(0, Math.min(1, (ev.clientX - b.left) / b.width)), r = pozNaRok(p);
        if (ktory === 0) ustawLata(Math.min(r, stan.do), stan.do); else ustawLata(stan.od, Math.max(r, stan.od));
      });
      u.addEventListener('keydown', function (ev) {
        var kr = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -25, PageUp: 25 }[ev.key];
        var v = ktory === 0 ? stan.od : stan.do;
        if (ev.key === 'Home') v = ktory === 0 ? 0 : stan.od;
        else if (ev.key === 'End') v = ktory === 0 ? stan.do : 1945;
        else if (kr) v += kr; else return;
        ev.preventDefault();
        if (ktory === 0) ustawLata(Math.min(Math.max(0, v), stan.do), stan.do); else ustawLata(stan.od, Math.max(Math.min(1945, v), stan.od));
      });
    }
    przeciagnij(uOd, 0); przeciagnij(uDo, 1);
  }
  function rysujLataSuwaka() {
    var host = document.getElementById('suwak-lata'), szerS = elSuwak.getBoundingClientRect().width;
    var wart = {}; odcinki.forEach(function (o) { wart[o.od] = 2; wart[o.do] = 2; });
    wart[0] = 2; wart[1945] = 2;
    var lista = Object.keys(wart).map(Number).sort(function (a, b) { return a - b; });
    var zaj = [], wyj = [];
    lista.forEach(function (r) {
      var x = rokNaPoz(r) * szerS;
      if (!zaj.some(function (z) { return Math.abs(z - x) < 30; })) { zaj.push(x); wyj.push(r); }
    });
    d3.select(host).selectAll('span').data(wyj, function (r) { return r; }).join('span')
      .style('left', function (r) { return rokNaPoz(r) * 100 + '%'; }).classed('rok-mocny', true).text(function (r) { return r; });
  }

  /* ---------- zdarzenia ---------- */
  function podepnij() {
    zoom.on('zoom', function (ev) { if (ev.sourceEvent) ruszona = true; tr = ev.transform; zaplanujUklad(); zapiszPozniej(); });
    sv.call(zoom);
    document.getElementById('zoom-plus').addEventListener('click', function () { ruszona = true; sv.transition().duration(200).call(zoom.scaleBy, 1.6); });
    document.getElementById('zoom-minus').addEventListener('click', function () { ruszona = true; sv.transition().duration(200).call(zoom.scaleBy, 1 / 1.6); });
    document.getElementById('mapa').addEventListener('keydown', function (ev) {
      if (ev.target.id !== 'mapa') return;
      ruszona = true;
      var kr = 70 / tr.k, m = { ArrowLeft: [kr, 0], ArrowRight: [-kr, 0], ArrowUp: [0, kr], ArrowDown: [0, -kr] }[ev.key];
      if (m) { ev.preventDefault(); sv.call(zoom.translateBy, m[0], m[1]); }
      if (ev.key === '+' || ev.key === '=') sv.call(zoom.scaleBy, 1.4);
      if (ev.key === '-') sv.call(zoom.scaleBy, 1 / 1.4);
    });
    document.querySelector('.kontekst-btn').addEventListener('click', function () { ustawKontekst(!stan.kontekst, true); });
    ustawPrzyciski();
    if (window.ResizeObserver) new ResizeObserver(ustawPrzyciski).observe(document.querySelector('.suwak-panel'));
    var opoz = 0;
    window.addEventListener('resize', function () { clearTimeout(opoz); opoz = setTimeout(function () {
      if (ruszona || doWidoku) ustawWymiary(true);
      else { ustawWymiary(false); sv.call(zoom.transform, stan.kontekst ? widokKontekstu : widokStartowy); }
      rysujLataSuwaka(); zaplanujUklad();
    }, 120); });
  }

  /* ---------- start ---------- */
  function json(u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u + ': ' + r.status); return r.json(); }); }
  function doczytajPrzysiolki() {
    if (D.przysiolki) return;
    D.przysiolki = true;
    json(DANE + 'geo/przysiolki.geojson').then(function (g) {
      D.miejscowosciPosort = D.miejscowosciPosort.concat(g.features.map(function (f, i) {
        var p = f.properties;
        return { id: 'h' + i, nazwa: p.nazwa, typ: p.typ, wew: p.w_powiecie, miasto: false, xy: rzut(f.geometry.coordinates) };
      }));
      zaplanujUklad();
    }).catch(function () {});
  }
  function doczytajDrobne() {
    if (D.drobne) return;
    D.drobne = true;
    json(DANE + 'geo/drogi_drobne.geojson').then(function (g) {
      d3.select('#w-drogi').selectAll('path.drobna').data(g.features).join('path').attr('class', 'drobna').attr('d', function (f) { return sciezka(f.geometry); });
    }).catch(function () {});
  }
  Promise.all([
    json(DANE + 'epoki.json'), json(DANE + 'geo/powiat.geojson'), json(DANE + 'geo/gminy.geojson'), json(DANE + 'geo/zasieg.geojson'),
    json(DANE + 'geo/drogi.geojson'), json(DANE + 'geo/miejscowosci.geojson')
  ]).then(function (w) {
    D = { epoki: w[0], powiat: w[1], gminy: w[2], zasieg: w[3], drogi: w[4] };
    D.miejscowosciPosort = w[5].features.map(function (f, i) {
      var p = f.properties;
      return { id: i, nazwa: p.nazwa, typ: p.typ, wew: p.w_powiecie, miasto: p.typ === 'town' || p.typ === 'city', xy: rzut(f.geometry.coordinates), lud: p.ludnosc || 0 };
    }).sort(function (a, b) { return (b.wew ? 1 : 0) - (a.wew ? 1 : 0) || b.lud - a.lud || (a.nazwa < b.nazwa ? -1 : 1); });
    D.gminyEtykiety = w[2].features.filter(function (f) { return !f.properties.w_powiecie || K.gminyWewnetrzne; })
      .map(function (f) { return { nazwa: f.properties.nazwa, xy: rzut(f.properties.etykieta) }; });
    czytajStan();
    rysujPodklad();
    ustawWymiary(false);
    podepnij();
    rysujSuwak();
    if (stan.kontekst) ustawKontekst(true, false);
    if (doWidoku) {
      var c = rzut([doWidoku[0], doWidoku[1]]), kk = doWidoku[2];
      sv.call(zoom.transform, d3.zoomIdentity.translate(W / 2 - kk * c[0], H / 2 - kk * c[1]).scale(kk));
    } else {
      sv.call(zoom.transform, stan.kontekst ? widokKontekstu : widokStartowy);
    }
    uklad();
  }).catch(function (b) {
    var p = document.getElementById('pusto');
    p.textContent = 'Nie udało się wczytać danych mapy (' + b.message + ').';
    p.hidden = false;
    console.error(b);
  });
})();
