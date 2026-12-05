/* Soil field guide: routing, rendering, tools and quizzes. */
(function () {
  'use strict';
  const { classify, shownAs, isExact, eq, massParts, isCount, HA } = SoilCalc;

  /* ---------- storage ---------- */
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem('soil.' + key); return v === null ? fallback : JSON.parse(v); }
      catch (e) { return fallback; }
    },
    /* returns false when the browser refuses the write (blocked, private mode or full) */
    set(key, value) {
      let ok = true;
      try { localStorage.setItem('soil.' + key, JSON.stringify(value)); } catch (e) { ok = false; }
      store.broken = !ok;
      const warn = document.getElementById('storewarn');
      if (warn) { warn.hidden = ok; if (!ok) warn.textContent = store.warning(); }
      return ok;
    },
    broken: false,
    warning: () => '',
  };

  /* ---------- language ---------- */
  /* The language is whatever the user last chose. With nothing valid saved this is a first launch:
     the picker is shown and the first language in the display order renders behind it. */
  const isLang = code => LANGS.some(l => l.code === code);
  const FIRST_LAUNCH = !isLang(store.get('lang', null));
  let lang = FIRST_LAUNCH ? LANG_ORDER[0] : store.get('lang', null);
  /* Chinese takes a full-width colon after a label */
  const colon = () => (lang === 'zh' ? '：' : ': ');
  /* the one place a language is set; it is saved even when it equals the current one */
  function setLang(code) {
    if (!isLang(code)) return false;
    lang = code;
    store.set('lang', lang);
    return true;
  }
  /* light unless the user has chosen dark; the choice does not follow the device setting */
  let theme = store.get('theme', 'light') === 'dark' ? 'dark' : 'light';
  const EN = LANGS.findIndex(l => l.code === 'en');
  const li = () => LANGS.findIndex(l => l.code === lang);
  /* translate a tuple; plain strings are language-neutral */
  function tr(x) {
    if (typeof x === 'string') return x;
    if (!Array.isArray(x)) return '';
    const v = x[li()];
    return v === undefined ? x[EN] : v;
  }
  const t = key => tr(UI[key]);
  store.warning = () => t('storeWarn');
  const fill = (key, vars) => t(key).replace(/\{(\w+)\}/g, (m, k) => vars[k]);

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /* escape, then turn **bold** into <strong> */
  const rich = x => esc(tr(x)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const num = (v, d = 1) => Number(v).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-GB', { maximumFractionDigits: d, minimumFractionDigits: 0 });

  /* ---------- state ---------- */
  const ALL_LESSONS = UNITS.flatMap(u => u.lessons);
  let done = store.get('done', []);
  done = (Array.isArray(done) ? done : []).filter(id => ALL_LESSONS.includes(id));
  let best = store.get('best2', {});
  if (!best || typeof best !== 'object' || Array.isArray(best)) best = {};
  for (const k of Object.keys(best)) if (!Number.isInteger(best[k]) || best[k] < 0) delete best[k];
  let horizon = 'A';
  let quiz = null; // { n, qs, i, score, picked, order }
  let glossQuery = '';
  let searchQuery = '';
  let rec = store.get('rec', null) || { plots: [], entries: [] };
  const saveRec = () => store.set('rec', rec);
  /* change the records, and undo the change if the browser cannot store it */
  function commitRec(mutate) {
    /* another tab or the installed app may have saved since this page loaded: start from what is stored */
    try { const fresh = cleanBackup(store.get('rec', null)); if (fresh) rec = fresh; } catch (e) { /* keep what is in memory */ }
    const before = JSON.stringify(rec);
    mutate();
    if (saveRec()) { store.set('lastChange', new Date().toISOString()); return true; }
    rec = JSON.parse(before);
    return false;
  }
  const def = { where: null, pick: null };
  const tex = { sand: 40, clay: 20 };
  let ph = 5.0;
  const phx = { crop: 'gen' };
  const slope = { rise: '', run: '' };
  const fert = Object.assign({
    mode: 'straight', area: 1, unit: 'ha',
    n: 100, p: 40, k: 60, pn: 'urea', pp: 'tsp', pk: 'mop',
    g: [15, 15, 15], basis: 'n', crate: 60,
    need: 20, pct: 60, plants: 300, pnut: 'k', tprice: '', scoop: '',
    bag: 50, bg: [15, 15, 15], price: '',
    trate: 4.5, tapps: 4, ttrees: 100,
  }, store.get('fert', null) || {});
  /* stored calculator settings may be stale or tampered with: force them back into shape */
  (function tidyFert() {
    const triple = v => Array.isArray(v) && v.length === 3 ? v.map(x => (Number.isFinite(Number(x)) ? Number(x) : 0)) : [15, 15, 15];
    if (!['straight', 'compound', 'plant', 'tree', 'bag'].includes(fert.mode)) fert.mode = 'straight';
    if (!['ha', 'm2', 'acre', 'relong'].includes(fert.unit)) fert.unit = 'ha';
    if (!['n', 'p', 'k'].includes(fert.basis)) fert.basis = 'n';
    if (!['', 'n', 'p', 'k'].includes(fert.pnut)) fert.pnut = '';
    fert.g = triple(fert.g); fert.bg = triple(fert.bg);
    [['pn', 'n', 'urea'], ['pp', 'p', 'tsp'], ['pk', 'k', 'mop']].forEach(([key, field, fallback]) => {
      if (!PRODUCTS.some(x => x.id === fert[key] && x[field] > 0)) fert[key] = fallback;
    });
  })();

  const unitOf = id => UNITS.find(u => u.lessons.includes(id));
  const main = document.getElementById('main');

  /* ---------- chrome ---------- */
  const ICONS = {
    guide: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 10h8M8 14h8M8 18h5"/>',
    tools: '<path d="M12 3l9 16H3z"/><path d="M12 10v4"/>',
    records: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>',
    glossary: '<path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z"/>',
    sources: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  };
  const icon = n => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;

  function renderChrome(route) {
    document.documentElement.lang = LANGS.find(l => l.code === lang).html;
    document.title = t('appName');
    document.querySelector('.skip').textContent = t('skip');
    document.getElementById('brand').innerHTML =
      `<img src="icon.svg" width="28" height="28" alt=""><span>${esc(t('appName'))}</span>`;
    const tabs = [['', 'navHome', 'guide'], ['alat', 'navTools', 'tools'], ['rekod', 'navRecords', 'records'], ['istilah', 'navGlossary', 'glossary'], ['sumber', 'navSources', 'sources']];
    const top = ['alat', 'rekod', 'istilah', 'sumber'].includes(route[0]) ? route[0] : '';
    document.getElementById('tabs').innerHTML = tabs.map(([r, key, ic]) =>
      `<a href="#/${r}" ${top === r ? 'aria-current="page"' : ''}>${icon(ic)}<span>${esc(t(key))}</span></a>`).join('');
    const lg = document.getElementById('lang');
    lg.setAttribute('aria-label', t('language'));
    lg.innerHTML = LANG_ORDER.map(code => LANGS.find(l => l.code === code)).map(l =>
      `<button type="button" data-lang="${l.code}" lang="${l.html}" aria-pressed="${l.code === lang}" title="${esc(l.name)}">${esc(l.label)}</button>`).join('');
    document.getElementById('foot').textContent = t('disclaimer');
    document.getElementById('toastmsg').textContent = t('toastMsg');
    document.getElementById('toastgo').textContent = t('toastGo');
    document.getElementById('toastx').setAttribute('aria-label', t('toastClose'));
    if (theme === 'dark') document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
    document.getElementById('themecolor').setAttribute('content', theme === 'dark' ? '#121a15' : '#edf1ec');
    const tb = document.getElementById('theme'), next = theme === 'dark' ? 'themeLight' : 'themeDark';
    tb.setAttribute('aria-label', t(next)); tb.title = t(next); tb.dataset.theme = theme === 'dark' ? 'light' : 'dark';
    tb.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
      theme === 'dark' ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>' : '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'}</svg>`;
  }

  /* ---------- figures ---------- */
  function figProfile() {
    const h = HORIZONS.find(x => x.id === horizon);
    return `<div class="profile">
      <div class="profile-col" role="group" aria-label="${esc(t('profileTitle'))}">
        ${HORIZONS.map(x => `<button type="button" class="hz" data-hz="${x.id}" aria-pressed="${x.id === horizon}" style="background:${x.color};flex:${x.h}" aria-label="${esc(tr(x.name))}"><span>${x.id}</span></button>`).join('')}
      </div>
      <div class="profile-info" aria-live="polite">
        <p class="profile-name">${esc(tr(h.name))}</p>
        <p>${esc(tr(h.text))}</p>
        <p class="hint">${esc(t('profileHint'))}</p>
      </div>
    </div>`;
  }

  function figComposition() {
    const parts = [
      [45, '#a65530', ['Mineral', 'Mineral', '矿物质']],
      [5, '#2a1f17', ['Bahan organik', 'Organic matter', '有机质']],
      [25, '#3f7fa6', ['Air', 'Water', '水']],
      [25, '#c9d6cf', ['Udara', 'Air', '空气']],
    ];
    return `<figure class="comp">
      <div class="comp-bar" role="img" aria-label="${parts.map(p => tr(p[2]) + ' ' + p[0] + '%').join(', ')}">
        ${parts.map(p => `<i style="flex:${p[0]};background:${p[1]}"></i>`).join('')}
      </div>
      <ul class="comp-key">${parts.map(p => `<li><i style="background:${p[1]}"></i>${esc(tr(p[2]))} <b>${p[0]}%</b></li>`).join('')}</ul>
    </figure>`;
  }

  function figStructure() {
    const s = 'fill="var(--soil)" stroke="var(--surface)" stroke-width="1.5"';
    const items = [
      [['Berbutir', 'Granular', '粒状'], [[14, 16, 7], [30, 13, 6], [45, 17, 7], [20, 32, 7], [37, 31, 8], [12, 46, 6], [28, 47, 6], [45, 46, 7]].map(c => `<circle cx="${c[0]}" cy="${c[1]}" r="${c[2]}" ${s}/>`).join('')],
      [['Gumpal', 'Blocky', '块状'], `<path d="M6 8h20v18H6zM30 6h22v22H30zM6 30h24v22H6zM34 32h18v20H34z" ${s}/>`],
      [['Prismatik', 'Prismatic', '棱柱状'], `<path d="M6 6h13v48H6zM23 6h13v48H23zM40 6h13v48H40z" ${s}/>`],
      [['Kolumnar', 'Columnar', '柱状'], [6, 23, 40].map(x => `<path d="M${x} 54V14a6.5 8 0 0 1 13 0v40z" ${s}/>`).join('')],
      [['Berkeping', 'Platy', '片状'], [8, 20, 32, 44].map((y, i) => `<rect x="${4 + (i % 2) * 4}" y="${y}" width="48" height="8" rx="2" ${s}/>`).join('')],
      [['Pejal', 'Massive', '整块状'], `<rect x="5" y="6" width="50" height="48" ${s}/>`],
    ];
    return `<figure class="struct">${items.map(it => `<div><svg viewBox="0 0 60 60" aria-hidden="true">${it[1]}</svg><span>${esc(tr(it[0]))}</span></div>`).join('')}</figure>`;
  }

  const PH_GRADIENT = 'linear-gradient(90deg,#c0392b 0%,#e08a2c 22%,#e5c53a 40%,#5d9e4a 57%,#2f7f86 75%,#3d4f9f 100%)';
  const phTicks = () => `<span class="ph-ticks">${[3, 4, 5, 6, 7, 8, 9].map(v => `<span style="left:${((v - 3) / 6) * 100}%">${v}</span>`).join('')}</span>`;
  function figPhScale() {
    const marks = [['3.0–4.5', ['Tanah gambut', 'Peat soil', '泥炭土']], ['5', ['Kebanyakan tanah tanah tinggi Malaysia', 'Most Malaysian upland soils', '马来西亚多数高地土壤']], ['7', ['Neutral', 'Neutral', '中性']]];
    return `<figure class="phfig">
      <div class="ph-track" style="background:${PH_GRADIENT}"></div>${phTicks()}
      <ul class="ph-marks">${marks.map(m => `<li><b>pH ${m[0]}</b> ${esc(tr(m[1]))}</li>`).join('')}</ul>
    </figure>`;
  }

  /* a drawn illustration: numbers in the picture, words in the key below it */
  function illus(id) {
    const f = ILLUS[id];
    if (!f) return '';
    return `<figure class="illus">
      <svg viewBox="${f.vb}" role="img" aria-label="${esc(tr(f.cap))}" font-family="inherit"><defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs>${f.draw()}</svg>
      <figcaption><b>${esc(tr(f.cap))}</b><ol>${f.key.map(k => `<li>${rich(k)}</li>`).join('')}</ol></figcaption>
    </figure>`;
  }
  /* ----- jar test animation ----- */
  /* The slider runs on a log scale from shaking to two days, so seconds and days both get room. */
  const JAR_MAX = 2 * 86400, JAR_STEPS = 1000, JAR_PLAY_MS = 14000;
  const JAR_SOILS = [
    { id: 'sandy', key: 'jarSandy', f: [75, 15, 10] },
    { id: 'loam', key: 'jarLoam', f: [40, 40, 20] },
    { id: 'clayey', key: 'jarClayey', f: [20, 25, 55] },
  ];
  const JAR_KINDS = ['sand', 'silt', 'clay'];
  const jar = { soil: 'loam', x: 0, playing: false, raf: 0, timer: 0, stage: -1 };
  const jarTime = () => (jar.x <= 0 ? 0 : Math.pow(JAR_MAX, jar.x / JAR_STEPS));
  const jarX = s => Math.round(JAR_STEPS * Math.log(s) / Math.log(JAR_MAX));
  /* fixed pseudo-random particles, so the picture never jumps between frames */
  const JAR_DOTS = (() => { let s = 20240611; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    return Array.from({ length: 140 }, () => ({ k: r(), u: r(), x: r(), y: r() })); })();
  function jarClock(s) {
    const sp = lang === 'zh' ? '' : ' ', part = (n, key) => `${n}${sp}${t(key)}`;
    if (s <= 0) return t('jarJust');
    if (s < 59.5) return part(Math.max(1, Math.round(s)), 'jarSec');
    if (s < 600) { const m = Math.floor(s / 60), r = Math.round(s - m * 60); return part(m, 'jarMin') + (r ? sp + part(r, 'jarSec') : ''); }
    if (s < 3570) return part(Math.round(s / 60), 'jarMin');
    if (s < 86100) { const h = Math.floor(s / 3600 + 0.0083), m = Math.round((s - h * 3600) / 60); return part(h, 'jarHour') + (m > 0 ? sp + part(m, 'jarMin') : ''); }
    const d = Math.floor(s / 86400 + 0.004), h = Math.round((s - d * 86400) / 3600);
    return part(d, d === 1 ? 'jarDay' : 'jarDays') + (h > 0 ? sp + part(h, 'jarHour') : '');
  }
  function jarState() {
    const soil = JAR_SOILS.find(x => x.id === jar.soil), s = jarTime();
    const f = soil.f.map(v => v / 100), done = JAR_KINDS.map(k => SoilCalc.jarSettled(k, s));
    const stage = s <= 0 ? 0 : done[0] < 0.97 ? 1 : done[1] < 0.9 ? 2 : done[2] < 0.9 ? 3 : 4;
    return { soil, s, f, done, stage };
  }
  function jarSvg(st) {
    const C = { water: '#3f7fa6', sand: '#d9b77a', silt: '#b08a5a', clay: '#a65530', mud: '#94693f' };
    const X0 = 112, W = 96, TOP = 30, BOT = 166, SED = 60;       // water surface, jar floor, depth of all the soil once settled
    const h = JAR_KINDS.map((k, i) => SED * st.f[i] * st.done[i]);
    const ySand = BOT - h[0], ySilt = ySand - h[1], yClay = ySilt - h[2];
    const mud = Math.min(0.85, 1.7 * (st.f[1] * (1 - st.done[1]) + st.f[2] * (1 - st.done[2])) + 0.6 * st.f[0] * (1 - st.done[0]));
    const R = [2.6, 1.6, 1];
    const dots = JAR_DOTS.map(d => {
      const i = d.k < st.f[0] ? 0 : d.k < st.f[0] + st.f[1] ? 1 : 2;
      const T = SoilCalc.jarFallTime(JAR_KINDS[i], d.u), y = TOP + 4 + (d.y + st.s / T) * (BOT - TOP - 4);
      return y >= yClay - R[i] ? '' : `<circle cx="${(X0 + 5 + d.x * (W - 10)).toFixed(1)}" cy="${y.toFixed(1)}" r="${R[i]}" fill="${C[JAR_KINDS[i]]}"/>`;
    }).join('');
    const band = (y, hh, col) => (hh > 0.4 ? `<rect x="${X0}" y="${y.toFixed(2)}" width="${W}" height="${(hh + 0.4).toFixed(2)}" fill="${col}"/>` : '');
    /* numbered markers beside the layers, pushed apart so thin layers never overlap */
    const mids = [ySand + h[0] / 2, ySilt + h[1] / 2, yClay + h[2] / 2], at = [];
    mids.forEach((m, i) => { at[i] = i ? Math.min(m, at[i - 1] - 20) : m; });
    const tags = [0, 1, 2].map(i => (h[i] > 2 ? `<path d="M${X0 + W + 2} ${mids[i].toFixed(1)}h12L${X0 + W + 28} ${at[i].toFixed(1)}" fill="none" stroke="var(--ink)" stroke-width="1.5"/><circle cx="${X0 + W + 37}" cy="${at[i].toFixed(1)}" r="9" fill="var(--ink)" stroke="var(--surface)" stroke-width="1.5"/><text x="${X0 + W + 37}" y="${(at[i] + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--surface)">${3 - i}</text>` : '')).join('');
    return `<rect x="118" y="8" width="84" height="12" rx="3" fill="var(--muted)"/>
      <g clip-path="url(#jarclip)"><rect x="${X0}" y="22" width="${W}" height="146" fill="var(--wash)"/>
        <rect x="${X0}" y="${TOP}" width="${W}" height="${BOT - TOP}" fill="${C.water}" opacity="0.3"/>
        <rect x="${X0}" y="${TOP}" width="${W}" height="${Math.max(0, yClay - TOP).toFixed(2)}" fill="${C.mud}" opacity="${mud.toFixed(3)}"/>
        ${dots}${band(ySand, h[0], C.sand)}${band(ySilt, h[1], C.silt)}${band(yClay, h[2], C.clay)}</g>
      <rect x="110" y="20" width="100" height="150" rx="10" fill="none" stroke="var(--muted)" stroke-width="2"/>
      ${tags}`;
  }
  const jarTicks = () => `<span class="ph-ticks">${[0, 60, 3600, JAR_MAX].map(s => `<span style="left:${(s ? jarX(s) / JAR_STEPS : 0) * 100}%">${esc(s ? jarClock(s) : '0')}</span>`).join('')}</span>`;
  const jarKey = st => [2, 1, 0].map(i => `<li><span>${3 - i}. ${esc(t(JAR_KINDS[i]))} (${st.soil.f[i]}%)</span><b>${esc(fill('jarSettledPct', { n: Math.round(st.done[i] * 100) }))}</b></li>`).join('');
  function figJar(onTool) {
    const st = jarState(); jar.stage = st.stage;
    return `<figure class="illus jarsim">
      <svg viewBox="0 0 320 180" role="img" aria-label="${esc(t('jarSimTitle'))}" font-family="inherit"><defs><clipPath id="jarclip"><rect x="112" y="22" width="96" height="146" rx="8"/></clipPath></defs><g id="jarg">${jarSvg(st)}</g></svg>
      <figcaption>
        <b>${esc(t('jarSimTitle'))}</b>
        <div class="seg small" role="group" aria-label="${esc(t('jarSample'))}">${JAR_SOILS.map(x => `<button type="button" data-jarsoil="${x.id}" aria-pressed="${x.id === jar.soil}">${esc(t(x.key))}</button>`).join('')}</div>
        <p class="label">${esc(t('jarSince'))}</p>
        <p class="jartime" id="jartime">${esc(jarClock(st.s))}</p>
        <label class="jarslider"><span class="vh">${esc(t('jarSince'))}</span>
          <input type="range" id="r-jar" min="0" max="${JAR_STEPS}" step="1" value="${Math.round(jar.x)}" aria-valuetext="${esc(jarClock(st.s))}">${jarTicks()}</label>
        <div class="lesson-end"><button type="button" class="btn" id="jarplay" data-jarplay="1">${esc(t(jar.playing ? 'jarPause' : 'jarPlay'))}</button><button type="button" class="btn ghost" data-jarshake="1">${esc(t('jarShake'))}</button></div>
        <p id="jarmsg" aria-live="polite">${esc(t('jarStage' + st.stage))}</p>
        <ul class="res plain-res" id="jarkey">${jarKey(st)}</ul>
        ${onTool ? `<div class="lesson-end"><button type="button" class="btn ghost" data-jaruse="1">${esc(t('jarUse'))}</button></div>` : ''}
        <p class="hint">${esc(t('jarModel'))}</p>
      </figcaption>
    </figure>`;
  }
  /* redraws only the moving parts; returns false once the figure has left the page */
  function updateJar() {
    const g = document.getElementById('jarg');
    if (!g) return false;
    const st = jarState();
    g.innerHTML = jarSvg(st);
    document.getElementById('jartime').textContent = jarClock(st.s);
    const r = document.getElementById('r-jar'); r.value = Math.round(jar.x); r.setAttribute('aria-valuetext', jarClock(st.s));
    document.getElementById('jarkey').innerHTML = jarKey(st);
    document.getElementById('jarplay').textContent = t(jar.playing ? 'jarPause' : 'jarPlay');
    if (st.stage !== jar.stage) { jar.stage = st.stage; document.getElementById('jarmsg').textContent = t('jarStage' + st.stage); }
    return true;
  }
  /* ----- playing an animated figure ----- */
  /* st holds the slider position x (0 to max) and the timers; update() redraws the figure and
     returns false once it has left the page, which ends the loop. */
  function figStop(st) { cancelAnimationFrame(st.raf); clearTimeout(st.timer); st.playing = false; }
  function figPlay(st, max, ms, stops, update) {
    figStop(st);
    if (st.x >= max) st.x = 0;
    st.playing = true;
    if (!update()) { st.playing = false; return; }
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      /* no continuous motion: step from one moment to the next */
      const next = () => { const n = stops.find(v => v > st.x); if (n === undefined) { st.playing = false; update(); return; }
        st.x = n; if (update()) st.timer = setTimeout(next, 1500); else st.playing = false; };
      st.timer = setTimeout(next, 600);
      return;
    }
    let last = performance.now();
    const tick = now => {
      st.x = Math.min(max, st.x + ((now - last) / ms) * max); last = now;
      if (st.x >= max) st.playing = false;
      if (!update()) { st.playing = false; return; }
      if (st.playing) st.raf = requestAnimationFrame(tick);
    };
    st.raf = requestAnimationFrame(tick);
  }
  const jarStop = () => figStop(jar);
  const jarPlay = () => figPlay(jar, JAR_STEPS, JAR_PLAY_MS, [0, 10, 60, 600, 3600, 21600, 86400, JAR_MAX].map(s => (s ? jarX(s) : 0)), updateJar);

  /* ----- infiltration animation ----- */
  /* three soils side by side under the same rain; the slider runs through the first hour */
  const INF_STEPS = 600, INF_PLAY_MS = 12000;      // x is tenths of a minute
  const INF_RAIN = [{ id: 'light', key: 'infLight', mm: 5 }, { id: 'heavy', key: 'infHeavy', mm: 20 }, { id: 'storm', key: 'infStorm', mm: 50 }];
  const INF_SOILS = [{ kind: 'sand', key: 'jarSandy', col: '#d9b77a' }, { kind: 'loam', key: 'jarLoam', col: '#b08a5a' }, { kind: 'clay', key: 'jarClayey', col: '#a65530' }];
  const inf = { rain: 'heavy', x: 0, playing: false, raf: 0, timer: 0, stage: -1 };
  function infState() {
    const rain = INF_RAIN.find(r => r.id === inf.rain), min = inf.x / 10;
    const res = INF_SOILS.map(s => SoilCalc.infiltrate(s.kind, rain.mm, min));
    const ponds = INF_SOILS.filter(s => SoilCalc.INFIL[s.kind].f < rain.mm).length;
    return { rain, min, res, stage: min <= 0 ? 0 : 1 + ponds };
  }
  function infSvg(st) {
    const TOP = 70, BOT = 178, PX = (BOT - TOP) / 600;     // 60 cm of soil drawn
    const scale = [0, 20, 40, 60].map(cm => `<path d="M24 ${TOP + cm * 10 * PX}h4" stroke="var(--muted)" stroke-width="1"/><text x="21" y="${TOP + cm * 10 * PX + 3}" text-anchor="end" font-size="9" fill="var(--muted)">${cm}</text>`).join('') +
      `<text x="21" y="${TOP - 6}" text-anchor="end" font-size="9" fill="var(--muted)">cm</text>`;
    return scale + INF_SOILS.map((s, i) => {
      const x = 32 + i * 98, w = 86, r = st.res[i];
      const d = Math.min(BOT - TOP, r.depth * PX), pond = Math.min(30, r.ponded * 0.6);
      const n = st.min > 0 ? Math.round(st.rain.mm / 4) + 2 : 0, fall = (st.min * 37) % 14;
      const rain = Array.from({ length: n }, (_, k) => { const rx = x + 8 + ((k + 0.5) * (w - 12)) / n, ry = 6 + ((k * 17 + fall * 3) % 44);
        return `<line x1="${rx}" y1="${ry}" x2="${rx - 3}" y2="${ry + 9}" stroke="#3f7fa6" stroke-width="1.6" stroke-linecap="round"/>`; }).join('');
      let edge = '';
      if (d > 0.5) {
        const pts = []; for (let k = 0; k <= 8; k++) { const px = x + w - (k * w) / 8; pts.push(`L${px.toFixed(1)} ${Math.min(BOT, TOP + d + (d < BOT - TOP ? 2.2 * Math.sin(k * 1.7 + i) : 0)).toFixed(1)}`); }
        edge = `<path d="M${x} ${TOP}H${x + w}${pts.join('')}Z" fill="#1d3f57" opacity="0.42"/>`;
      }
      const deeper = r.depth > 600 ? `<line x1="${x + w / 2}" y1="${BOT - 18}" x2="${x + w / 2}" y2="${BOT - 4}" stroke="var(--surface)" stroke-width="2.5" stroke-linecap="round" marker-end="url(#ah)"/>` : '';
      return `${rain}<rect x="${x}" y="${TOP}" width="${w}" height="${BOT - TOP}" fill="${s.col}"/>${edge}${deeper}
        ${pond > 0.3 ? `<rect x="${x}" y="${(TOP - pond).toFixed(1)}" width="${w}" height="${pond.toFixed(1)}" fill="#3f7fa6" opacity="0.75"/>` : ''}
        <circle cx="${x + w / 2}" cy="${BOT + 13}" r="9" fill="var(--ink)" stroke="var(--surface)" stroke-width="1.5"/><text x="${x + w / 2}" y="${BOT + 17}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--surface)">${i + 1}</text>`;
    }).join('');
  }
  const infClock = min => (min <= 0 ? t('infBefore') : jarClock(min * 60));
  const infKey = st => INF_SOILS.map((s, i) => { const r = st.res[i];
    return `<li><span>${i + 1}. ${esc(t(s.key))}</span><b>${esc(fill('infSoaked', { n: fmtMm(r.soaked) }))}</b>
      <small>${esc(r.depth > 600 ? t('infDeeper') : fill('infWet', { n: fmtMm(r.depth / 10) }))}${r.ponded > 0.05 ? ' · ' + esc(fill('infPond', { n: fmtMm(r.ponded) })) : ''}</small></li>`; }).join('');
  const fmtMm = v => (v < 10 ? (Math.round(v * 10) / 10) : Math.round(v)).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-GB');
  function figInfil() {
    const st = infState(); inf.stage = st.stage;
    return `<figure class="illus jarsim infsim">
      <svg viewBox="0 0 320 200" role="img" aria-label="${esc(t('infTitle'))}" font-family="inherit"><defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs><g id="infg">${infSvg(st)}</g></svg>
      <figcaption>
        <b>${esc(t('infTitle'))}</b>
        <div class="seg small" role="group" aria-label="${esc(t('infRain'))}">${INF_RAIN.map(x => `<button type="button" data-infrain="${x.id}" aria-pressed="${x.id === inf.rain}">${esc(t(x.key))}</button>`).join('')}</div>
        <p class="label">${esc(t('infSince'))}</p>
        <p class="jartime" id="inftime">${esc(infClock(st.min))}</p>
        <label class="jarslider"><span class="vh">${esc(t('infSince'))}</span>
          <input type="range" id="r-inf" min="0" max="${INF_STEPS}" step="1" value="${Math.round(inf.x)}" aria-valuetext="${esc(infClock(st.min))}">
          <span class="ph-ticks">${[0, 15, 30, 45, 60].map(m => `<span style="left:${(m / 60) * 100}%">${esc(m ? jarClock(m * 60) : '0')}</span>`).join('')}</span></label>
        <div class="lesson-end"><button type="button" class="btn" id="infplay" data-infplay="1">${esc(t(inf.playing ? 'jarPause' : 'jarPlay'))}</button></div>
        <p id="infmsg" aria-live="polite">${esc(t('infStage' + st.stage))}</p>
        <ul class="res plain-res" id="infkey">${infKey(st)}</ul>
        <p>${esc(t('infPoint'))}</p>
        <p class="hint">${esc(t('infModel'))} <a href="https://www.fao.org/4/s8684e/s8684e0a.htm" target="_blank" rel="noopener">${esc(t('infSource'))}</a></p>
      </figcaption>
    </figure>`;
  }
  function updateInfil() {
    const g = document.getElementById('infg');
    if (!g) return false;
    const st = infState();
    g.innerHTML = infSvg(st);
    document.getElementById('inftime').textContent = infClock(st.min);
    const r = document.getElementById('r-inf'); r.value = Math.round(inf.x); r.setAttribute('aria-valuetext', infClock(st.min));
    document.getElementById('infkey').innerHTML = infKey(st);
    document.getElementById('infplay').textContent = t(inf.playing ? 'jarPause' : 'jarPlay');
    if (st.stage !== inf.stage) { inf.stage = st.stage; document.getElementById('infmsg').textContent = t('infStage' + st.stage); }
    return true;
  }
  const infPlay = () => figPlay(inf, INF_STEPS, INF_PLAY_MS, [0, 50, 100, 200, 300, 450, 600], updateInfil);

  const FIGS = { profile: figProfile, composition: figComposition, structure: figStructure, phscale: figPhScale, jar: () => figJar(false), infiltration: figInfil };
  const TOOLS = ['tekstur', 'ph', 'cerun', 'tanda', 'baja'];
  /* the picture shown under each tool: how to take the measurement it asks for */
  const TOOL_FIG = { tekstur: 'jar', ph: 'phmeter', cerun: 'slope', tanda: 'mobile', baja: 'scoop' };
  const TOOL_KEYS = { tekstur: 'tTexture', ph: 'tPh', cerun: 'tSlope', tanda: 'tDef', baja: 'tFert' };

  /* ---------- lesson blocks ---------- */
  function block(b, i) {
    const [kind, v] = b;
    switch (kind) {
      case 'p': return `<p>${rich(v)}</p>`;
      case 'h': return `<h2 id="s${i}" tabindex="-1">${rich(v)}</h2>`;
      case 'ul': return `<ul>${v.map(x => `<li>${rich(x)}</li>`).join('')}</ul>`;
      case 'steps': return `<ol class="steps">${v.map(x => `<li>${rich(x)}</li>`).join('')}</ol>`;
      case 'note': return `<p class="note">${rich(v)}</p>`;
      case 'case': return `<p class="note case"><b>${esc(t('caseLabel'))}.</b> ${rich(v)}</p>`;
      case 'src': return `<p class="src"><b>${esc(t('srcLabel'))}${colon()}</b>${v.u ? `<a href="${esc(v.u)}" target="_blank" rel="noopener">${esc(v.s)}</a>` : esc(v.s)}.${v.a ? ` <b>${esc(t('appliesLabel'))}${colon()}</b>${rich(v.a)}` : ''}</p>`;
      case 'formula': return `<p class="formula">${rich(v)}</p>`;
      case 'fig': return FIGS[v] ? FIGS[v]() : illus(v);
      case 'tool': return `<a class="toolcard" href="#/alat/${v}"><span><b>${esc(t(TOOL_KEYS[v]))}</b><small>${esc(t(TOOL_KEYS[v] + 'Desc'))}</small></span><em>${esc(t('openTool'))}</em></a>`;
      case 'ex': return `<div class="ex"><h3>${rich(v.title)}</h3><ol>${v.steps.map(x => `<li>${rich(x)}</li>`).join('')}</ol></div>`;
      case 'table': return `<div class="tablewrap"><table><thead><tr>${v.head.map(x => `<th scope="col">${rich(x)}</th>`).join('')}</tr></thead><tbody>${
        v.rows.map(r => `<tr>${r.map((x, i) => i === 0 ? `<th scope="row">${rich(x)}</th>` : `<td>${rich(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      default: return '';
    }
  }

  /* ---------- backup status ---------- */
  const day = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(lang === 'zh' ? 'zh-CN' : lang === 'ms' ? 'ms-MY' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  function backupStatus() {
    if (!rec.plots.length && !rec.entries.length) return t('rNoRecords');
    const last = store.get('lastBackup', null), change = store.get('lastChange', null);
    if (!last || !day(last)) return t('rNever');
    return fill(change && change > last ? 'rStale' : 'rBackedUp', { d: day(last) });
  }

  /* ---------- pages ---------- */
  function pageHome() {
    const pct = Math.round((done.length / ALL_LESSONS.length) * 100);
    return `<section class="hero">
      ${ART.hero()}
      <h1>${esc(t('appName'))}</h1>
      <p class="lede">${esc(t('tagline'))}</p>
      <label class="searchbox">${esc(t('searchGuide'))}<input type="search" id="sq" value="${esc(searchQuery)}" autocomplete="off" placeholder="${esc(t('searchHint'))}"></label>
      <div id="sresults" aria-live="polite">${searchResults()}</div>
    </section>
    <section>
      <h2 class="sec">${esc(t('tasksTitle'))}</h2>
      <ul class="tasks">${TASKS.map(k => `<li><a href="#/${k.href}">${ART.task[k.href] || ''}<span>${esc(tr(k.t))}</span></a></li>`).join('')}</ul>
    </section>
    <section>
      <h2 class="sec">${esc(t('unitsTitle'))}</h2>
      <div class="meter" role="img" aria-label="${esc(t('progress'))} ${pct}%">
        <div class="meter-bar"><i style="width:${pct}%"></i></div>
        <span>${esc(t('progress'))}${colon()}${done.length}/${ALL_LESSONS.length}</span>
      </div>
      ${UNITS.map(u => `<div class="chapter">
        <header><span class="chip emblem" style="background:${u.chip}">${ART.unit[u.n] || u.n}</span>
          <div><h3><span class="unitno">${u.n}</span> ${esc(tr(u.title))}</h3><p>${esc(tr(u.blurb))}</p></div></header>
        <ul class="lessonlist">
          ${u.lessons.map(id => `<li><a href="#/nota/${id}"><span class="ltitle">${esc(tr(LESSONS[id].title))}</span>${done.includes(id) ? `<span class="tick" aria-label="${esc(t('done'))}">✓</span>` : ''}</a></li>`).join('')}
          <li><a class="extra" href="#/amali/${u.n}"><span class="tag">${esc(t('activity'))}</span><span class="ltitle">${esc(tr(ACTIVITIES[u.n].title))}</span></a></li>
          <li><a class="extra" href="#/kuiz/${u.n}"><span class="tag">${esc(t('quiz'))}</span><span class="ltitle">${quizSize(u.n)} ${esc(t('questions'))}</span>${best[u.n] !== undefined ? `<span class="tick">${esc(t('best'))} ${esc(best[u.n])}/${quizSize(u.n)}</span>` : ''}</a></li>
        </ul>
      </div>`).join('')}
    </section>
    ${shareBox()}`;
  }

  /* ----- sharing the app ----- */
  /* the published address; the QR code in icons/qr.svg encodes this same link */
  const APP_URL = 'https://stanleywoosweeleong.github.io/Soil/index.html';
  const shareText = () => `${t('shareMessage')}\n${APP_URL}`;
  function shareBox() {
    return `<section class="sharebox" aria-labelledby="share-h">
      <h2 class="sec" id="share-h">${esc(t('shareTitle'))}</h2>
      <p>${esc(t('shareIntro'))}</p>
      <img class="qr" src="icons/qr.svg" width="180" height="180" alt="${esc(t('shareQrAlt'))}">
      <p class="shareurl"><a href="${APP_URL}">${APP_URL}</a></p>
      <div class="lesson-end">
        <a class="btn" href="https://wa.me/?text=${encodeURIComponent(shareText())}" target="_blank" rel="noopener">${esc(t('shareWhatsApp'))}</a>
        <button type="button" class="btn ghost" data-copylink="1">${esc(t('shareCopy'))}</button>
        ${navigator.share ? `<button type="button" class="btn ghost" data-sharenative="1">${esc(t('shareMore'))}</button>` : ''}
      </div>
      <p class="hint" id="sharemsg" role="status"></p>
    </section>`;
  }
  function copyLink() {
    const say = key => { const m = document.getElementById('sharemsg'); if (m) m.textContent = t(key); };
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = APP_URL; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove(); say(ok ? 'shareCopied' : 'shareCopyFail');
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(APP_URL).then(() => say('shareCopied'), fallback);
    else fallback();
  }

  const unitHead = (u, title) => `<a class="back" href="#/">‹ ${esc(t('backToNotes'))}</a>
    <header class="lesson-head"><span class="chip" style="background:${u.chip}">${u.n}</span>
      <div><p class="label">${esc(t('unit'))} ${u.n}${colon()}${esc(tr(u.title))}</p><h1>${esc(title)}</h1></div></header>`;

  function pageLesson(id) {
    if (!ALL_LESSONS.includes(id)) return pageHome();
    const L = LESSONS[id];
    const u = unitOf(id);
    const i = ALL_LESSONS.indexOf(id);
    const prev = ALL_LESSONS[i - 1], next = ALL_LESSONS[i + 1];
    const isDone = done.includes(id);
    return `<article class="lesson">
      ${unitHead(u, tr(L.title))}
      ${L.body.map((b, i) => block(b, i)).join('')}
      <div class="lesson-end">
        <button type="button" class="btn ${isDone ? 'is-done' : ''}" data-done="${id}" aria-pressed="${isDone}">${isDone ? '✓ ' + esc(t('markedDone')) : esc(t('markDone'))}</button>
        <a class="btn ghost" href="#/kuiz/${u.n}">${esc(t('takeQuiz'))}</a>
      </div>
      <nav class="pager" aria-label="${esc(t('navHome'))}">
        ${prev ? `<a href="#/nota/${prev}"><small>${esc(t('prev'))}</small>${esc(tr(LESSONS[prev].title))}</a>` : '<span></span>'}
        ${next ? `<a class="nx" href="#/nota/${next}"><small>${esc(t('next'))}</small>${esc(tr(LESSONS[next].title))}</a>` : '<span></span>'}
      </nav>
    </article>`;
  }

  function pageActivity(n) {
    const u = UNITS.find(x => x.n === Number(n));
    if (!u) return pageHome();
    const a = ACTIVITIES[u.n];
    return `<article class="lesson">
      ${unitHead(u, tr(a.title))}
      <p class="note"><b>${esc(t('youNeed'))}${colon()}</b>${esc(tr(a.need))}</p>
      <ol class="steps">${a.steps.map(s => `<li>${rich(s)}</li>`).join('')}</ol>
      ${a.fig ? illus(a.fig) : ''}
      <div class="lesson-end"><a class="btn ghost" href="#/kuiz/${u.n}">${esc(t('takeQuiz'))}</a></div>
    </article>`;
  }

  function glossaryRows() {
    const q = glossQuery.trim().toLowerCase();
    const idx = li();
    const rows = GLOSSARY
      .filter(g => !q || g[0].some(x => x.toLowerCase().includes(q)))
      .sort((a, b) => tr(a[0]).localeCompare(tr(b[0]), LANGS[idx].html));
    if (!rows.length) return `<p class="empty">${esc(t('noMatch'))}</p>`;
    return `<dl class="gloss">${rows.map(g => `<div><dt>${esc(tr(g[0]))}</dt>
      <dd class="others">${g[0].map((x, i) => i === idx ? '' : `<span lang="${LANGS[i].html}">${esc(x)}</span>`).join('')}</dd>
      <dd>${esc(tr(g[1]))}</dd></div>`).join('')}</dl>`;
  }
  function pageGlossary() {
    return `<section class="page">
      <h1>${esc(t('navGlossary'))}</h1>
      <p class="lede">${esc(t('glossaryIntro'))}</p>
      <label class="searchbox">${esc(t('search'))}<input type="search" id="gq" value="${esc(glossQuery)}" autocomplete="off"></label>
      <div id="glist" aria-live="polite">${glossaryRows()}</div>
    </section>`;
  }

  function pageTools(which) {
    const cur = TOOLS.includes(which) ? which : 'tekstur';
    const body = { tekstur: toolTexture, ph: toolPh, cerun: toolSlope, tanda: toolDef, baja: toolFert }[cur]();
    return `<section class="page">
      <h1>${esc(t('navTools'))}</h1>
      <p class="lede">${esc(t('toolsIntro'))}</p>
      <div class="seg">${TOOLS.map(k => `<a href="#/alat/${k}" ${k === cur ? 'aria-current="page"' : ''}>${esc(t(TOOL_KEYS[k]))}</a>`).join('')}</div>
      <div class="tool" id="tool">${body}</div>
      ${cur === 'tekstur' ? figJar(true) : illus(TOOL_FIG[cur])}
    </section>`;
  }

  /* ----- texture tool ----- */
  /* triangle: clay apex on top, sand bottom-left, silt bottom-right */
  const W = 320, H = 277, PAD = 26;
  const pt = (sand, clay) => {
    const silt = 100 - sand - clay;
    return [PAD + (silt + clay / 2) / 100 * W, PAD + (1 - clay / 100) * H];
  };
  function triangleSvg() {
    const cls = classify(tex.sand, tex.clay);
    const polys = Object.keys(TEXTURE_POLY).map(k =>
      `<polygon class="tp ${k === cls ? 'on' : ''}" points="${TEXTURE_POLY[k].map(p => pt(p[0], p[1]).map(n => n.toFixed(1)).join(',')).join(' ')}"/>`).join('');
    const [x, y] = pt(tex.sand, tex.clay);
    const a = pt(0, 100), b = pt(100, 0), c = pt(0, 0);
    return `<svg class="tri" viewBox="0 0 ${W + PAD * 2} ${H + PAD * 2 + 8}" role="img" aria-label="${esc(t('tTexture'))}: ${esc(tr(TEXTURE[cls]))}">
      ${polys}
      <circle class="dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7"/>
      <text x="${a[0]}" y="${a[1] - 9}" text-anchor="middle">${esc(t('clay'))}</text>
      <text x="${b[0] - 4}" y="${b[1] + 20}" text-anchor="start">${esc(t('sand'))}</text>
      <text x="${c[0] + 4}" y="${c[1] + 20}" text-anchor="end">${esc(t('silt'))}</text>
    </svg>`;
  }
  function textureResult() {
    const silt = 100 - tex.sand - tex.clay;
    const cls = classify(tex.sand, tex.clay);
    return `<div class="tex-out">
      ${triangleSvg()}
      <div class="readout">
        <p class="label">${esc(t('textureClass'))}</p>
        <p class="big">${esc(tr(TEXTURE[cls]))}</p>
        <p class="split">${esc(t('sand'))} ${tex.sand}% · ${esc(t('silt'))} ${silt}% · ${esc(t('clay'))} ${tex.clay}%</p>
        <p>${esc(tr(TEXTURE_NOTE[TEXTURE_GROUP[cls]]))}</p>
      </div>
    </div>`;
  }
  function toolTexture() {
    return `<p class="tool-desc">${esc(t('tTextureDesc'))}</p>
      <div id="texout" aria-live="polite">${textureResult()}</div>
      <div class="sliders">
        <label for="r-sand">${esc(t('sand'))} <output id="o-sand">${tex.sand}%</output><input type="range" id="r-sand" min="0" max="100" value="${tex.sand}"></label>
        <label for="r-clay">${esc(t('clay'))} <output id="o-clay">${tex.clay}%</output><input type="range" id="r-clay" min="0" max="100" value="${tex.clay}"></label>
        <p class="hint">${esc(t('siltAuto'))}</p>
      </div>
      ${saveBar('texture')}
      <form class="jar" id="jar" novalidate>
        <h2>${esc(t('jarTitle'))}</h2>
        <p>${esc(t('jarDesc'))}</p>
        <div class="row3">
          <label>${esc(t('jarClay'))}<input type="number" inputmode="decimal" min="0" step="any" name="clay"></label>
          <label>${esc(t('jarSilt'))}<input type="number" inputmode="decimal" min="0" step="any" name="silt"></label>
          <label>${esc(t('jarSand'))}<input type="number" inputmode="decimal" min="0" step="any" name="sand"></label>
        </div>
        <button class="btn" type="submit">${esc(t('jarApply'))}</button>
        <p class="err" id="jarerr" role="alert" hidden>${esc(t('jarErr'))}</p>
      </form>`;
  }
  function updateTexture() {
    document.getElementById('texout').innerHTML = textureResult();
    document.getElementById('o-sand').textContent = tex.sand + '%';
    document.getElementById('o-clay').textContent = tex.clay + '%';
    document.getElementById('r-sand').value = tex.sand;
    document.getElementById('r-clay').value = tex.clay;
  }

  /* ----- pH tool ----- */
  function phResult() {
    const b = PH_BANDS.find(x => ph < x.max);
    return `<div class="readout">
        <p class="label">pH ${ph.toFixed(1)}</p>
        <p class="big">${esc(tr(b.name))}</p>
        <p><b>${esc(t('whatToDo'))}${colon()}</b>${esc(tr(b.text))}</p>
      </div>
      <ul class="res plain-res">
        <li><span>${esc(t('alRisk'))}</span><b class="risk ${b.risk}">${esc(t(b.risk))}</b></li>
        <li><span>${esc(t('phLimited'))}</span><b>${b.limited || esc(t('phNone'))}</b></li>
        <li><span>${esc(t('phExcess'))}</span><b>${b.excess || esc(t('phNone'))}</b></li>
      </ul>
      <p class="hint">${esc(t('availNote'))}</p>
      ${limeCard()}`;
  }
  /* says whether the reading is inside the crop's guide range; gives no lime rate */
  function limeCard() {
    const crop = CROP_PH.find(c => c.id === phx.crop);
    const [lo, hi] = crop.range;
    const body = ph > hi ? `<p>${esc(t('aboveRange'))}</p>`
      : ph >= lo ? `<p>${esc(t('inRange'))}</p>`
      : `<p>${esc(t('belowRange'))}</p><ol class="steps">${UI.limeSteps.map(x => `<li>${esc(tr(x))}</li>`).join('')}</ol>`;
    return `<h2>${esc(t('limeEst'))}</h2>
      <p class="label">${esc(tr(crop.name))}${colon()}${esc(t('target'))} ${lo.toFixed(1)} – ${hi.toFixed(1)}</p>${body}
      <p class="hint">${esc(t('limeNote'))}</p>`;
  }
  function toolPh() {
    return `<p class="tool-desc">${esc(t('tPhDesc'))}</p>
      <label class="phslider">${esc(t('phValue'))}
        <input type="range" id="r-ph" min="3" max="9" step="0.1" value="${ph}" style="--track:${PH_GRADIENT}">
        ${phTicks()}
      </label>
      <label>${esc(t('crop'))}<select data-phx="crop">${CROP_PH.map(c => `<option value="${c.id}" ${phx.crop === c.id ? 'selected' : ''}>${esc(tr(c.name))}</option>`).join('')}</select></label>
      <div id="phout" aria-live="polite">${phResult()}</div>
      ${saveBar('ph')}`;
  }

  /* ----- slope tool ----- */
  const slopeValues = () => SoilCalc.slopeOf(slope.rise, slope.run);
  function slopeResult() {
    const v = slopeValues();
    if (!v) return `<p class="empty">${esc(t('enterSlope'))}</p>`;
    const { rise, run, pct, deg } = v;
    return `<div class="readout">
        <p class="label">${esc(t('slope'))}</p>
        <p class="big">${num(pct)}% · ${num(deg)}°</p>
      </div>
      <ul class="res plain-res">
        <li><span>${esc(t('slopeDo'))}</span><b>${esc(tr(SoilCalc.classOf(SLOPE_DO, pct).text))}</b></li>
        <li><span>${esc(t('slopePalm'))}</span><b>${esc(tr(SoilCalc.classOf(SLOPE_PALM, deg, true).name))}</b></li>
      </ul>
      <details open><summary>${esc(t('working'))}</summary><p class="work">${fmt(rise)} ÷ ${fmt(run)} × 100 ${eq(pct, rise, run)} ${fmt(pct)}%</p></details>
      <p class="hint">${esc(t('slopeNote'))}</p>`;
  }
  function toolSlope() {
    const f = (key) => `<label>${esc(t(key))}<input type="number" inputmode="decimal" min="0" step="any" data-slope="${key}" value="${esc(slope[key])}"></label>`;
    return `<p class="tool-desc">${esc(t('tSlopeDesc'))}</p>
      <div class="row2">${f('rise')}${f('run')}</div>
      <div id="slopeout" aria-live="polite">${slopeResult()}</div>
      ${saveBar('slope')}`;
  }

  /* ----- deficiency key ----- */
  function toolDef() {
    const list = def.where ? DEFICIENCY[def.where] : [];
    const hit = list.find(d => d.s === def.pick);
    return `<p class="tool-desc">${esc(t('tDefDesc'))}</p>
      <h2 class="first">${esc(t('defWhere'))}</h2>
      <div class="seg small">${[['old', 'defOld'], ['young', 'defYoung']].map(w =>
        `<button type="button" data-defwhere="${w[0]}" aria-pressed="${def.where === w[0]}">${esc(t(w[1]))}</button>`).join('')}</div>
      ${def.where ? `<h2>${esc(t('defPick'))}</h2>
        <div class="opts">${list.map(d => `<button type="button" class="opt ${def.pick === d.s ? 'chosen' : ''}" data-defpick="${d.s}" aria-pressed="${def.pick === d.s}">${esc(tr(d.sign))}</button>`).join('')}</div>` : ''}
      <div aria-live="polite">${hit ? `<div class="readout">
        <p class="label">${esc(t('defLikely'))}</p>
        <p class="big">${esc(tr(hit.name))} (${hit.s})</p>
        <p><b>${esc(t('whatToDo'))}${colon()}</b>${esc(tr(hit.fix))}</p>
        <p class="note">${esc(t('defCaveat'))}</p></div>` : ''}</div>`;
  }

  /* ----- fertiliser tool ----- */
  const areaHa = () => SoilCalc.areaHa(fert);
  const prod = id => PRODUCTS.find(p => p.id === id);
  /* every quantity on screen is printed through fmt(); see calc.js for the rounding rule */
  const fmt = v => Number(shownAs(v)).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-GB', { maximumFractionDigits: 10 });
  const kg = v => { const [n, unit] = massParts(v); return `${fmt(n)} ${unit}`; };
  const massExact = v => isExact(massParts(v)[0]);
  const numIn = (label, key, extra = '', whole = false) => `<label>${label}<input type="number" inputmode="${whole ? 'numeric' : 'decimal'}" min="${whole ? 1 : 0}" step="${whole ? 1 : 'any'}" data-f="${key}" value="${esc(fert[key])}" ${extra}></label>`;
  function areaFields() {
    return `<div class="row2">${numIn(esc(t('area')), 'area')}
      <label><span class="vh">${esc(t('area'))}</span><select data-f="unit">${['ha', 'm2', 'acre', 'relong'].map(u => `<option value="${u}" ${fert.unit === u ? 'selected' : ''}>${esc(t(u))}</option>`).join('')}</select></label>
    </div>`;
  }
  function gradeFields(key) {
    return `<fieldset class="grade"><legend>${esc(t('grade'))}</legend>
      <div class="row3">${['N', 'P₂O₅', 'K₂O'].map((s, i) => `<label>${s}<input type="number" inputmode="decimal" min="0" max="100" step="any" data-g="${key}" data-i="${i}" value="${esc(fert[key][i])}"></label>`).join('')}</div>
      <div class="presets">${COMPOUND_PRESETS.map(p => `<button type="button" data-preset="${key}:${p.join('-')}">${p.join('-')}</button>`).join('')}</div>
    </fieldset>`;
  }
  function fertInputs() {
    if (fert.mode === 'straight') {
      const row = (sym, rateKey, prodKey, field) => `<div class="row2">
        ${numIn(`${sym} · ${esc(t('rate'))}`, rateKey)}
        <label>${esc(t('product'))}<select data-f="${prodKey}">${PRODUCTS.filter(p => p[field] > 0).map(p => `<option value="${p.id}" ${fert[prodKey] === p.id ? 'selected' : ''}>${esc(tr(p.name))} (${p[field]}%)</option>`).join('')}</select></label>
      </div>`;
      return areaFields() + row('N', 'n', 'pn', 'n') + row('P₂O₅', 'p', 'pp', 'p') + row('K₂O', 'k', 'pk', 'k') + `<p class="hint">${esc(t('typical'))}</p>`;
    }
    if (fert.mode === 'compound') {
      return areaFields() + gradeFields('g') + `<div class="row2">
        <label>${esc(t('basis'))}<select data-f="basis">${[['n', 'N'], ['p', 'P₂O₅'], ['k', 'K₂O']].map(b => `<option value="${b[0]}" ${fert.basis === b[0] ? 'selected' : ''}>${b[1]}</option>`).join('')}</select></label>
        ${numIn(esc(t('rate')), 'crate')}
      </div>`;
    }
    if (fert.mode === 'plant') {
      return `<div class="row2">${numIn(esc(t('perPlantNeed')), 'need')}${numIn(esc(t('pct')), 'pct', 'max="100"')}</div>
        <div class="row2">${numIn(esc(t('plants')), 'plants', '', true)}${numIn(esc(t('scoopG')), 'scoop')}</div>`;
    }
    if (fert.mode === 'tree') {
      return `<div class="row2">${numIn(esc(t('treeRate')), 'trate')}${numIn(esc(t('apps')), 'tapps', '', true)}</div>
        <div class="row2">${numIn(esc(t('trees')), 'ttrees', '', true)}${numIn(esc(t('bagPrice')), 'tprice')}</div>
        ${numIn(esc(t('scoopG')), 'scoop')}`;
    }
    return `<div class="row2">${numIn(esc(t('bagWeight')), 'bag')}${numIn(esc(t('price')), 'price')}</div>` + gradeFields('bg') +
      `<p class="label">${esc(t('organicPresets'))}</p><div class="presets">${ORGANIC_PRESETS.map(o => `<button type="button" data-preset="bg:${o.g.join('-')}">${esc(tr(o.name))}</button>`).join('')}</div>`;
  }
  const fertProblem = () => SoilCalc.fertProblem(fert);
  function fertResult() {
    const a = areaHa();
    const empty = `<p class="empty">${esc(t('enterRate'))}</p>`;
    const problem = fertProblem();
    if (problem) return `<p class="err" role="alert">${esc(t(problem))}</p>`;
    if ((fert.mode === 'straight' || fert.mode === 'compound') && !(a > 0 && a <= SoilStore.LIMITS.areaHa)) return empty;
    const syms = ['N', 'P₂O₅', 'K₂O'];
    const work = lines => `<details open><summary>${esc(t('working'))}</summary><ol class="work">${lines.map(l => `<li>${l}</li>`).join('')}</ol></details>`;
    const bags = v => `${num(v / 50, 1)} ${esc(t('bags50'))}`;
    if (fert.mode === 'straight') {
      const lines = [['N', 'n', 'pn'], ['P₂O₅', 'p', 'pp'], ['K₂O', 'k', 'pk']].map(([sym, rk, pk]) => {
        const rate = Number(fert[rk]) || 0;
        if (rate <= 0) return null;
        const p = prod(fert[pk]);
        const frac = p[rk] / 100, perHa = rate / frac;
        return { sym, rate, p, frac, perHa, total: perHa * a };
      }).filter(Boolean);
      if (!lines.length) return empty;
      return `<h2>${esc(t('result'))}</h2>
        <ul class="res">${lines.map(l => `<li><span>${esc(tr(l.p.name))}</span><b>${kg(l.total)}</b><small>${fmt(l.perHa)} ${esc(t('perHa'))} · ${bags(l.total)}</small></li>`).join('')}</ul>
        ${work(lines.map(l => `${l.sym}: ${fmt(l.rate)} ÷ ${fmt(l.frac)} ${eq(l.perHa, l.rate, l.frac)} ${fmt(l.perHa)} ${esc(t('perHa'))}; × ${fmt(a)} ha ${massExact(l.total) && isExact(l.perHa) && isExact(a) ? '=' : '≈'} ${kg(l.total)}`))}`;
    }
    if (fert.mode === 'compound') {
      const idx = { n: 0, p: 1, k: 2 }[fert.basis];
      const g = fert.g.map(v => Number(v) || 0);
      const rate = Number(fert.crate) || 0;
      if (rate <= 0) return empty;
      if (g[idx] <= 0) return `<p class="empty">${esc(t('gradeZero'))}</p>`;
      const frac = g[idx] / 100, perHa = rate / frac, total = perHa * a;
      return `<h2>${esc(t('result'))}</h2>
        <ul class="res"><li><span>NPK ${g.join('-')}</span><b>${kg(total)}</b><small>${fmt(perHa)} ${esc(t('perHa'))} · ${bags(total)}</small></li></ul>
        <p><b>${esc(t('alsoSupplies'))}</b> (${esc(t('perHa'))}): ${syms.map((sym, i) => `${sym} ${fmt(perHa * g[i] / 100)}`).join(' · ')}</p>
        ${work([
          `${syms[idx]}: ${fmt(rate)} ÷ ${fmt(frac)} ${eq(perHa, rate, frac)} ${fmt(perHa)} ${esc(t('perHa'))}`,
          `${fmt(perHa)} × ${fmt(a)} ha ${massExact(total) && isExact(perHa) && isExact(a) ? '=' : '≈'} ${kg(total)}`,
        ])}`;
    }
    /* the dose counted in the grower's own measure, once they have weighed a level one */
    const inMeasures = kgEach => { const m = SoilCalc.measures(kgEach * 1000, fert.scoop);
      return m === null ? '' : `<li><span>${esc(t('scoops'))}</span><b>≈ ${num(m, 1)}</b><small>${kg(kgEach)} ÷ ${fmt(Number(fert.scoop))} g. ${esc(t('scoopNote'))}</small></li>`; };
    if (fert.mode === 'plant') {
      const need = Number(fert.need) || 0, pctv = Number(fert.pct) || 0;
      if (need <= 0 || pctv <= 0 || !isCount(fert.plants)) return empty;
      const n = Number(fert.plants);
      const frac = pctv / 100, each = need / frac / 1000, total = each * n;   // kilograms
      return `<h2>${esc(t('result'))}</h2>
        <ul class="res">
          <li><span>${esc(t('perPlant'))}</span><b>${kg(each)}</b></li>${inMeasures(each)}
          <li><span>${esc(t('total'))}</span><b>${kg(total)}</b><small>${bags(total)}</small></li>
        </ul>
        ${work([
          `${fmt(need)} g ÷ ${fmt(frac)} ${massExact(each) && isExact(need) && isExact(frac) ? '=' : '≈'} ${kg(each)}`,
          `${kg(each)} × ${fmt(n)} ${massExact(total) && massExact(each) ? '=' : '≈'} ${kg(total)}`,
        ])}`;
    }
    if (fert.mode === 'tree') {
      const rate = Number(fert.trate) || 0;
      if (rate <= 0 || !isCount(fert.tapps) || !isCount(fert.ttrees)) return empty;
      const apps = Number(fert.tapps), n = Number(fert.ttrees);
      const each = rate / apps, round = each * n, year = rate * n;
      const price = Number(fert.tprice);
      const cost = String(fert.tprice).trim() !== '' && Number.isFinite(price) && price >= 0 ? year / 50 * price : null;
      return `<h2>${esc(t('result'))}</h2>
        <ul class="res">
          <li><span>${esc(t('perApp'))}</span><b>${kg(each)}</b></li>${inMeasures(each)}
          <li><span>${esc(t('perRound'))}</span><b>${kg(round)}</b><small>${bags(round)}</small></li>
          <li><span>${esc(t('perYear'))}</span><b>${kg(year)}</b><small>${bags(year)}</small></li>
          ${cost === null ? '' : `<li><span>${esc(t('costRound'))}</span><b>RM ${fmt(cost / apps)}</b></li>
          <li><span>${esc(t('costYear'))}</span><b>RM ${fmt(cost)}</b><small>RM ${fmt(cost / n)} ${esc(t('perPlant'))}</small></li>`}
        </ul>
        ${work([
          `${fmt(rate)} kg ÷ ${fmt(apps)} ${massExact(each) && isExact(rate) ? '=' : '≈'} ${kg(each)}`,
          `${kg(each)} × ${fmt(n)} ${massExact(round) && massExact(each) ? '=' : '≈'} ${kg(round)}`,
          `${fmt(rate)} kg × ${fmt(n)} ${massExact(year) && isExact(rate) ? '=' : '≈'} ${kg(year)}`,
        ].concat(cost === null ? [] : [`${fmt(year)} kg ÷ 50 × RM ${fmt(price)} ${eq(cost, year, price)} RM ${fmt(cost)}`]))}`;
    }
    const w = Number(fert.bag) || 0;
    const g = fert.bg.map(v => Number(v) || 0);
    if (w <= 0) return empty;
    const amt = g.map(x => w * x / 100);
    const sum = amt[0] + amt[1] + amt[2];
    const price = Number(fert.price) || 0;
    return `<h2>${esc(t('contains'))}</h2>
      <ul class="res">${syms.map((sym, i) => `<li><span>${sym}</span><b>${kg(amt[i])}</b><small>${fmt(w)} kg × ${fmt(g[i] / 100)} ${massExact(amt[i]) && isExact(w) ? '=' : '≈'} ${kg(amt[i])}</small></li>`).join('')}</ul>
      <p><b>${esc(t('elemental'))}${colon()}</b>P ${massExact(amt[1] * 0.436) ? '' : '≈ '}${kg(amt[1] * 0.436)} (P₂O₅ × 0.436) · K ${massExact(amt[2] * 0.83) ? '' : '≈ '}${kg(amt[2] * 0.83)} (K₂O × 0.83)</p>
      ${price > 0 && sum > 0 ? `<ul class="res"><li><span>${esc(t('costPerKg'))}</span><b>${isExact(price / sum) ? '' : '≈ '}${fmt(price / sum)}</b><small>${fmt(price)} ÷ ${kg(sum)}. ${esc(t('costNote'))}</small></li></ul>` : ''}`;
  }
  function toolFert() {
    return `<p class="tool-desc">${esc(t('tFertDesc'))}</p>
      <div class="seg small" role="group" aria-label="${esc(t('calcMode'))}">${[['straight', 'modeStraight'], ['compound', 'modeCompound'], ['plant', 'modePlant'], ['tree', 'modeTree'], ['bag', 'modeBag']].map(m =>
        `<button type="button" data-mode="${m[0]}" aria-pressed="${fert.mode === m[0]}">${esc(t(m[1]))}</button>`).join('')}</div>
      <form class="fert" id="fert" onsubmit="return false">${fertInputs()}</form>
      <div class="fert-out" id="fertout" aria-live="polite">${fertResult()}</div>
      ${fert.mode === 'bag' ? '' : saveBar('fert')}`;
  }


  /* ----- field records ----- */
  const today = () => new Date().toLocaleDateString('en-CA');           // YYYY-MM-DD in local time
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const plotById = id => rec.plots.find(p => p.id === id);
  const entriesOf = id => rec.entries.filter(e => e.plot === id).sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));
  const KIND_KEY = { texture: 'kTexture', ph: 'kPh', slope: 'kSlope', fert: 'kFert', note: 'kNote' };
  /* an entry's detail, rendered in the current language from the stored numbers */
  function entryText(e) {
    const d = e.data || {};
    if (e.kind === 'texture') return `${tr(TEXTURE[classify(d.sand, d.clay)])}: ${t('sand')} ${num(d.sand)}% · ${t('silt')} ${num(100 - d.sand - d.clay)}% · ${t('clay')} ${num(d.clay)}%`;
    if (e.kind === 'ph') return `pH ${Number(d.ph).toFixed(1)} · ${tr(PH_BANDS.find(x => d.ph < x.max).name)}`;
    if (e.kind === 'slope') { const v = SoilCalc.slopeOf(d.rise, d.run); return v ? `${num(v.pct)}% · ${num(v.deg)}°` : ''; }
    if (e.kind === 'fert') return `${d.what}: ${kg(Number(d.kg))}` + (d.grade ? ` · ${d.grade.join('-')}` : '') + (d.organic ? ` · ${t('organicTag')}` : '') + (d.cost !== null && d.cost !== undefined ? ` · RM ${fmt(d.cost)}` : '');
    return String(d.text || '');
  }
  const makeEntry = (plot, date, kind, data) => ({ id: newId(), plot, date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today(), kind, data });
  /* returns false if the entries could not be stored */
  const inRange = list => list.every(e => SoilStore.cleanData(e.kind, e.data));
  const addEntries = list => inRange(list) && commitRec(() => { rec.entries.push(...list); });
  /* the lines the fertiliser calculator would apply right now, named in the language on screen */
  function fertLines(material) {
    const fallback = material.trim() || t('product');
    return SoilCalc.fertLines(fert, PRODUCTS).map(l => ({ what: l.product ? tr(prod(l.product).name) : (l.label || fallback), kg: l.kg, grade: l.grade }));
  }
  const gradeInputs = () => `<fieldset class="grade"><legend>${esc(t('gradeOpt'))}</legend><div class="row3">${['N', 'P₂O₅', 'K₂O'].map((sym, i) =>
    `<label>${sym}<input type="number" inputmode="decimal" min="0" max="100" step="any" name="g${i}"></label>`).join('')}</div><p class="hint">${esc(t('gradeAllHint'))}</p></fieldset>`;
  const costInput = () => `<label>${esc(t('costRM'))}<input type="number" inputmode="decimal" min="0" step="any" name="cost"></label>`;
  /* reads the optional grade and cost from a form: { grade, cost } or { error: messageKey } */
  function readGradeCost(f) {
    const g = SoilCalc.parseGrade([0, 1, 2].map(i => f.get('g' + i)));
    if (g.error) return { error: g.error };
    const grade = g.grade;
    const c = String(f.get('cost') == null ? '' : f.get('cost')).trim();
    if (c !== '' && !(Number.isFinite(Number(c)) && Number(c) >= 0)) return { error: 'costBad' };
    return { grade, cost: c === '' ? null : Number(c) };
  }
  function saveBar(kind) {
    if (!rec.plots.length) return `<p class="savebar hint">${esc(t('needPlot'))} <a href="#/rekod">${esc(t('addPlot'))}</a></p>`;
    const last = store.get('lastPlot', '');
    const needsName = kind === 'fert' && (fert.mode === 'plant' || fert.mode === 'tree');
    return `<form class="savebar" data-save="${kind}" novalidate>
      <div class="row2">
        <label>${esc(t('plots'))}<select name="plot">${rec.plots.map(p => `<option value="${esc(p.id)}" ${p.id === last ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label>${esc(t('date'))}<input type="date" name="date" value="${today()}"></label>
      </div>
      ${needsName ? `<label>${esc(t('what'))}<input type="text" name="what" maxlength="60"></label>` : ''}
      ${kind === 'fert' && needsName ? gradeInputs() : ''}
      ${kind === 'fert' ? costInput() : ''}
      <button class="btn" type="submit">${esc(t('saveToRec'))}</button>
      <p class="savemsg" role="status"></p>
    </form>`;
  }
  function handleSave(form) {
    const f = new FormData(form), plot = plotById(f.get('plot')), kind = form.dataset.save;
    const msg = form.querySelector('.savemsg');
    if (!plot) return;
    const date = f.get('date');
    let list = [];
    if (kind === 'texture') list = [makeEntry(plot.id, date, kind, { sand: tex.sand, clay: tex.clay })];
    else if (kind === 'ph') list = [makeEntry(plot.id, date, kind, { ph })];
    else if (kind === 'slope') {
      const v = slopeValues();
      if (v) list = [makeEntry(plot.id, date, kind, { rise: v.rise, run: v.run })];
    } else if (kind === 'fert') {
      const extra = readGradeCost(f);
      if (extra.error) { msg.className = 'savemsg err'; msg.textContent = t(extra.error); return; }
      /* the cost is for the whole application, so it is recorded once, on the first line */
      list = fertLines(String(f.get('what') || '')).map((l, i) => makeEntry(plot.id, date, 'fert',
        { what: l.what, kg: l.kg, grade: l.grade || extra.grade, cost: i === 0 ? extra.cost : null, organic: false, avail: null }));
    }
    const stored = list.length > 0 && addEntries(list);
    if (stored) store.set('lastPlot', plot.id);
    msg.className = 'savemsg ' + (stored ? 'ok' : 'err');
    msg.innerHTML = stored ? `${esc(fill('savedTo', { p: plot.name }))} <a href="#/rekod/${esc(plot.id)}">${esc(t('navRecords'))}</a>`
      : esc(t(list.length ? (inRange(list) ? 'saveFailed' : 'outOfRange') : (kind === 'fert' && fertProblem()) || 'nothingToSave'));
  }

  function latestOf(id, kind) { return entriesOf(id).find(e => e.kind === kind); }
  function pageRecords() {
    return `<section class="page">
      <h1>${esc(t('navRecords'))}</h1>
      <p class="lede">${esc(t('recIntro'))}</p>
      <p class="note">${esc(t('recDevice'))}</p>
      <h2>${esc(t('plots'))}</h2>
      ${rec.plots.length ? `<ul class="quizlist">${rec.plots.map(p => {
        const n = entriesOf(p.id).length, phE = latestOf(p.id, 'ph');
        return `<li><a href="#/rekod/${esc(p.id)}"><span class="ltitle"><b>${esc(p.name)}</b><small>${[p.crop, p.area ? `${p.area} ${t(p.unit)}` : '', `${n} ${t('entries')}`, phE ? `pH ${Number(phE.data.ph).toFixed(1)}` : ''].filter(Boolean).map(esc).join(' · ')}</small></span></a></li>`;
      }).join('')}</ul>` : `<div class="emptybox">${ART.empty()}<p class="empty">${esc(t('noPlots'))}</p></div>`}
      <form class="tool recform" id="plotform" novalidate>
        <h2 class="first">${esc(t('addPlot'))}</h2>
        <label>${esc(t('plotName'))}<input type="text" name="name" maxlength="60" required></label>
        <label>${esc(t('crop'))}<input type="text" name="crop" maxlength="60"></label>
        <div class="row2">
          <label>${esc(t('area'))}<input type="number" inputmode="decimal" min="0" step="any" name="area"></label>
          <label><span class="vh">${esc(t('area'))}</span><select name="unit">${['ha', 'm2', 'acre', 'relong'].map(u => `<option value="${u}">${esc(t(u))}</option>`).join('')}</select></label>
        </div>
        <label>${esc(t('trees'))}<input type="number" inputmode="numeric" min="0" step="1" name="trees"></label>
        <button class="btn" type="submit">${esc(t('savePlot'))}</button>
        <p class="err" role="alert" hidden>${esc(t('nameNeeded'))}</p>
      </form>
      <div class="lesson-end">
        <button type="button" class="btn ghost" data-backup>${esc(t('backup'))}</button>
        <label class="btn ghost filebtn">${esc(t('restore'))}<input type="file" id="restorefile" accept="application/json,.json" class="vh"></label>
      </div>
      <p class="savemsg" id="recmsg" role="status"></p>
    </section>`;
  }
  /* nutrients and cost applied to a plot, year by year */
  function plotSummary(p, list) {
    const ferts = list.filter(e => e.kind === 'fert');
    if (!ferts.length) return '';
    const areaHaOfPlot = p.area ? Number(p.area) * (HA[p.unit] || 1) : 0;
    const years = [...new Set(ferts.map(e => e.date.slice(0, 4)))].sort().reverse();
    const row = (label, vals) => `<tr><th scope="row">${esc(label)}</th>${vals.map(v => `<td>${kg(v)}</td>`).join('')}</tr>`;
    let anyOrganic = false;
    const blocks = years.map(y => {
      const sum = SoilCalc.summarise(ferts.filter(e => e.date.slice(0, 4) === y));
      if (sum.organicCount) anyOrganic = true;
      const graded = sum.count - sum.ungraded;
      return `<h3 class="yr">${esc(y)}</h3>
        ${graded ? `<div class="tablewrap"><table><thead><tr><th scope="col"></th><th scope="col">N</th><th scope="col">P₂O₅</th><th scope="col">K₂O</th></tr></thead><tbody>
          ${row(t('sumMineral'), sum.mineral)}
          ${areaHaOfPlot > 0 ? row(`${t('sumMineral')}, ${t('perHaShort')}`, sum.mineral.map(v => v / areaHaOfPlot)) : ''}
          ${sum.organicCount ? row(t('sumOrganicTotal'), sum.organicTotal) : ''}
          ${sum.organicWithAvail ? row(t('sumOrganicAvail'), sum.organicAvail) : ''}
        </tbody></table></div>` : `<p class="empty">${esc(t('noneGraded'))}</p>`}
        ${sum.costed ? `<p><b>${esc(t('sumCost'))}${colon()}</b>RM ${fmt(sum.cost)}${areaHaOfPlot > 0 ? ` (RM ${fmt(sum.cost / areaHaOfPlot)} ${esc(t('perHaShort'))})` : ''} <span class="plain">${esc(fill('sumCosted', { a: sum.costed, b: sum.count }))}</span></p>` : ''}
        ${sum.ungraded ? `<p class="hint">${esc(fill('sumUngraded', { n: sum.ungraded }))}</p>` : ''}`;
    }).join('');
    return `<h2>${esc(t('summary'))}</h2>${blocks}${anyOrganic ? `<p class="hint">${esc(t('sumOrganicNote'))}</p>` : ''}`;
  }
  function pagePlot(id) {
    const p = plotById(id);
    if (!p) return pageRecords();
    const list = entriesOf(id);
    const latest = kind => { const e = latestOf(id, kind); return e ? `${esc(entryText(e))} <small>${esc(e.date)}</small>` : `<span class="plain">${esc(t('noReading'))}</span>`; };
    return `<section class="page">
      <a class="back" href="#/rekod">‹ ${esc(t('allPlots'))}</a>
      <h1 class="plot-title">${esc(p.name)}</h1>
      <p class="lede">${[p.crop, p.area ? `${p.area} ${t(p.unit)}` : '', p.trees ? `${t('trees')}: ${p.trees}` : ''].filter(Boolean).map(esc).join(' · ')}</p>
      <h2>${esc(t('latest'))}</h2>
      <ul class="res plain-res latest">
        <li><span>${esc(t('kTexture'))}</span><b>${latest('texture')}</b></li>
        <li><span>${esc(t('kPh'))}</span><b>${latest('ph')}</b></li>
        <li><span>${esc(t('kSlope'))}</span><b>${latest('slope')}</b></li>
      </ul>
      ${plotSummary(p, list)}
      <h2>${esc(t('log'))}</h2>
      ${list.length ? `<ul class="loglist">${list.map(e => `<li>
        <div><small>${esc(e.date)} · ${esc(t(KIND_KEY[e.kind] || 'kNote'))}</small><span>${esc(entryText(e))}</span></div>
        <button type="button" class="delbtn" data-delentry="${esc(e.id)}" aria-label="${esc(t('del'))}: ${esc(entryText(e))}">${esc(t('del'))}</button>
      </li>`).join('')}</ul>` : `<p class="empty">${esc(t('noEntries'))}</p>`}
      <form class="tool recform" id="appform" data-plot="${esc(p.id)}" novalidate>
        <h2 class="first">${esc(t('addApp'))}</h2>
        <label>${esc(t('date'))}<input type="date" name="date" value="${today()}"></label>
        <div class="row2">
          <label>${esc(t('what'))}<input type="text" name="what" maxlength="60"></label>
          <label>${esc(t('amountKg'))}<input type="number" inputmode="decimal" min="0" step="any" name="kg"></label>
        </div>
        ${gradeInputs()}
        ${costInput()}
        <label class="check"><input type="checkbox" name="organic"><span>${esc(t('organicChk'))}</span></label>
        <label>${esc(t('availPct'))}<input type="number" inputmode="decimal" min="0" max="100" step="any" name="avail"></label>
        <button class="btn" type="submit">${esc(t('save'))}</button>
        <p class="err" role="alert" hidden>${esc(t('appNeeded'))}</p>
      </form>
      <form class="tool recform" id="noteform" data-plot="${esc(p.id)}" novalidate>
        <h2 class="first">${esc(t('addNote'))}</h2>
        <label>${esc(t('date'))}<input type="date" name="date" value="${today()}"></label>
        <label>${esc(t('note'))}<textarea name="text" rows="3" maxlength="500"></textarea></label>
        <button class="btn" type="submit">${esc(t('save'))}</button>
        <p class="err" role="alert" hidden>${esc(t('noteNeeded'))}</p>
      </form>
      <div class="lesson-end">
        <button type="button" class="btn ghost" data-csv="${esc(p.id)}">${esc(t('csv'))}</button>
        <button type="button" class="btn ghost" data-print>${esc(t('printPlot'))}</button>
        <button type="button" class="btn ghost danger" data-delplot="${esc(p.id)}">${esc(t('delPlot'))}</button>
      </div>
    </section>`;
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function plotCsv(id) {
    const p = plotById(id);
    const cell = v => { let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };  // quote, and stop spreadsheet formulas
    const blankIfNull = v => (v === null || v === undefined ? '' : v);
    const fertCols = e => { const d = e.data; return e.kind === 'fert' ? [d.what, d.kg, ...(d.grade || ['', '', '']), d.organic ? 1 : 0, blankIfNull(d.avail), blankIfNull(d.cost)] : ['', '', '', '', '', '', '', '']; };
    const rows = [[t('date'), t('plotName'), t('csvType'), t('csvDetail'), t('what'), 'kg', 'N %', 'P2O5 %', 'K2O %', t('organicTag'), t('csvAvail'), 'RM'].map(cell).join(',')]
      .concat(entriesOf(id).reverse().map(e => [e.date, p.name, t(KIND_KEY[e.kind] || 'kNote'), entryText(e), ...fertCols(e)].map(cell).join(',')));
    download(`${p.name.replace(/[^\w一-鿿-]+/g, '_') || 'plot'}.csv`, '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
  }
  /* everything read from storage or a backup file is forced into shape first; see store.js */
  const cleanBackup = obj => SoilStore.cleanRecords(obj, { newId, today });

  /* ----- quiz ----- */
  const GENERATED = 3; // calculation questions added to unit 6 with fresh numbers each attempt
  const quizSize = n => QUIZ[n].length + (n === 6 ? GENERATED : 0);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  function shuffled(n) {
    const a = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  /* build a numeric question: the correct answer plus three distinct wrong ones */
  function numericQ(q, right, wrongs, unit, why) {
    const seen = new Set([right]);
    const opts = [right];
    for (const w of wrongs.concat([right * 2, right / 2, right + 10, right * 3])) {
      const v = Math.round(w * 10) / 10;
      if (v > 0 && !seen.has(v) && opts.length < 4) { seen.add(v); opts.push(v); }
    }
    /* q and why are functions, read when the question is shown, so that the text and the number
       format follow the language on screen even if it is changed part-way through a quiz */
    return { get q() { return q(); }, get o() { return opts.map(v => `${num(v)} ${unit}`); }, a: 0, get why() { return why(); } };
  }
  function generated() {
    const straight = [['urea', 'N', 46], ['as', 'N', 21], ['tsp', 'P₂O₅', 46], ['mop', 'K₂O', 60]];
    const out = [];
    { // amount of a straight fertiliser for a nutrient target
      const [id, s, g] = pick(straight);
      const ans = pick([100, 150, 200, 250, 300, 400]);
      const x = ans * g / 100;
      out.push(numericQ(() => fill('gq1', { p: tr(prod(id).name), g, s, x: num(x) }), ans, [x * g / 100, x, ans + 50], 'kg', () => `${num(x)} ÷ ${(g / 100).toFixed(2)} = ${num(ans)} kg`));
    }
    { // nutrient in a weight of compound fertiliser
      const g = pick([[15, 15, 15], [12, 12, 17], [10, 10, 10], [18, 46, 0]]);
      const i = pick(g[2] === 0 ? [0, 1] : [0, 1, 2]);
      const w = pick([100, 200, 250, 300, 500]);
      const ans = w * g[i] / 100;
      out.push(numericQ(() => fill('gq2', { w, g: g.join('-'), s: ['N', 'P₂O₅', 'K₂O'][i] }), ans, [w / g[i] * 10, g[i], w - ans], 'kg', () => `${w} × ${(g[i] / 100).toFixed(2)} = ${num(ans)} kg`));
    }
    { // per-plant amount scaled to a number of plants
      const [id, s, g] = pick(straight);
      const each = pick([25, 50, 100]);           // grams of fertiliser per plant
      const n = pick([100, 200, 400]);
      const x = each * g / 100;
      const ans = each * n / 1000;
      out.push(numericQ(() => fill('gq3', { p: tr(prod(id).name), g, s, x: num(x, 2), n }), ans, [x * n / 1000, ans * 10, x * g / 100 * n / 1000], 'kg', () => `${num(x, 2)} ÷ ${(g / 100).toFixed(2)} = ${num(each)} g; ${num(each)} × ${n} = ${num(ans)} kg`));
    }
    return out;
  }
  function startQuiz(n) {
    const qs = QUIZ[n].map((q, i) => Object.assign({}, q, { l: (QUIZ_LESSON[n] || [])[i] }));
    if (n === 6) qs.push(...generated().map(q => { q.l = '6-4'; return q; }));
    quiz = { n, qs, i: 0, score: 0, picked: null, order: shuffled(4) };
  }
  function pageQuiz(n) {
    const u = UNITS.find(x => x.n === Number(n));
    if (!u) return pageHome();
    const head = unitHead(u, t('quiz'));
    const size = quizSize(u.n);
    if (!quiz || quiz.n !== u.n) {
      return `<section class="page quiz">${head}
        <p>${size} ${esc(t('questions'))}${best[u.n] !== undefined ? ` · ${esc(t('best'))} ${esc(best[u.n])}/${size}` : ''}</p>
        <button type="button" class="btn" data-start="${u.n}">${esc(t('start'))}</button>
      </section>`;
    }
    if (quiz.i >= quiz.qs.length) {
      return `<section class="page quiz">${head}
        ${ART.plant(size ? quiz.score / size : 0)}
        <p class="label">${esc(t('score'))}</p>
        <p class="score">${quiz.score}<span>/${size}</span></p>
        <div class="lesson-end">
          <button type="button" class="btn" data-start="${u.n}">${esc(t('retry'))}</button>
          <a class="btn ghost" href="#/nota/${u.lessons[0]}">${esc(t('reviewNotes'))}</a>
        </div>
      </section>`;
    }
    const q = quiz.qs[quiz.i];
    const answered = quiz.picked !== null;
    return `<section class="page quiz">${head}
      <p class="label">${esc(t('question'))} ${quiz.i + 1}${esc(t('questionSuffix'))} ${esc(t('of'))} ${size}</p>
      <h2 class="qtext">${esc(tr(q.q))}</h2>
      <div class="opts">${quiz.order.map(oi => {
        let cls = '';
        if (answered) cls = oi === q.a ? 'right' : (oi === quiz.picked ? 'wrongpick' : '');
        return `<button type="button" class="opt ${cls}" data-pick="${oi}" ${answered ? 'disabled' : ''}>${esc(tr(q.o[oi]))}</button>`;
      }).join('')}</div>
      <div aria-live="polite">${answered ? `<p class="fb ${quiz.picked === q.a ? 'ok' : 'no'}"><b>${esc(t(quiz.picked === q.a ? 'correct' : 'wrong'))}.</b> ${esc(tr(q.why))}${quiz.picked !== q.a && q.l && LESSONS[q.l] ? ` <a href="#/nota/${esc(q.l)}">${esc(fill('reviewLesson', { t: tr(LESSONS[q.l].title) }))}</a>` : ''}</p>
        <button type="button" class="btn" data-nextq>${esc(t(quiz.i + 1 < quiz.qs.length ? 'nextQ' : 'seeResult'))}</button>` : ''}</div>
    </section>`;
  }

  function pageSources() {
    return `<section class="page">
      <h1>${esc(t('navSources'))}</h1>
      <p class="lede">${esc(t('sourcesIntro'))}</p>
      ${SOURCES.map(s => `<h2>${esc(tr(s.topic))}</h2><ul class="srcs">${s.items.map(i => `<li><a href="${esc(i[1])}" target="_blank" rel="noopener">${esc(i[0])}</a></li>`).join('')}</ul>`).join('')}
    </section>`;
  }


  /* ----- search across the guide ----- */
  /* plain text of a lesson block in one language */
  function blockText(b, i) {
    const pick = x => (typeof x === 'string' ? x : Array.isArray(x) ? (x[i] === undefined ? x[EN] : x[i]) : '');
    const [kind, v] = b;
    if (kind === 'p' || kind === 'note' || kind === 'case' || kind === 'formula') return pick(v);
    if (kind === 'ul' || kind === 'steps') return v.map(pick).join(' ');
    if (kind === 'ex') return pick(v.title) + ' ' + v.steps.map(pick).join(' ');
    if (kind === 'table') return v.head.map(pick).join(' ') + ' ' + v.rows.map(r => r.map(pick).join(' ')).join(' ');
    return '';
  }
  const plain = x => String(x).replace(/\*\*/g, '');
  /* Each entry keeps its text in every language, so a word typed in one language finds
     the section even while the app is showing another. Built once, on first search. */
  let searchIndex = null;
  function buildIndex() {
    const all = fn => LANGS.map((l, i) => plain(fn(i)));
    const idx = [];
    for (const u of UNITS) {
      for (const id of u.lessons) {
        const L = LESSONS[id];
        let head = null, start = 0;
        const flush = end => {
          const body = L.body.slice(start, end);
          if (!body.length) return;
          idx.push({ kind: 'sLesson', href: `nota/${id}` + (head === null ? '' : `/s${head}`),
            title: all(i => (L.title[i] === undefined ? L.title[EN] : L.title[i])),
            sub: head === null ? null : all(i => blockText(['p', L.body[head][1]], i)),
            text: all(i => body.map(b => blockText(b, i)).join(' ')) });
        };
        L.body.forEach((b, i) => { if (b[0] === 'h') { flush(i); head = i; start = i + 1; } });
        flush(L.body.length);
      }
      const a = ACTIVITIES[u.n];
      idx.push({ kind: 'activity', href: `amali/${u.n}`, title: all(i => blockText(['p', a.title], i)), sub: null,
        text: all(i => blockText(['p', a.need], i) + ' ' + a.steps.map(x => blockText(['p', x], i)).join(' ')) });
    }
    for (const k of TOOLS) {
      idx.push({ kind: 'sTool', href: `alat/${k}`, title: all(i => blockText(['p', UI[TOOL_KEYS[k]]], i)), sub: null,
        text: all(i => blockText(['p', UI[TOOL_KEYS[k] + 'Desc']], i)) });
    }
    idx.push({ kind: 'navRecords', href: 'rekod', title: all(i => blockText(['p', UI.navRecords], i)), sub: null, text: all(i => blockText(['p', UI.recIntro], i)) });
    for (const g of GLOSSARY) {
      idx.push({ kind: 'sGloss', href: 'istilah/' + encodeURIComponent(g[0][li()] || g[0][EN]), termOf: g,
        title: all(i => g[0][i] || g[0][EN]), sub: null, text: all(i => g[1][i] || g[1][EN]) });
    }
    for (const e of idx) e.hay = { title: e.title.join(' \n ').toLowerCase(), sub: e.sub ? e.sub.join(' \n ').toLowerCase() : '', text: e.text.join(' \n ').toLowerCase() };
    return idx;
  }
  /* the query word plus every other spelling or language it is known by */
  function variants(word) {
    const out = new Set([word]);
    for (const group of SEARCH_ALIASES) {
      const g = group.map(x => x.toLowerCase());
      if (g.some(x => x === word || (word.length >= 3 && x.startsWith(word)))) g.forEach(x => out.add(x));
    }
    return [...out];
  }
  function runSearch(query) {
    const words = query.toLowerCase().split(/[\s,;，、]+/).filter(Boolean).slice(0, 6);
    if (!words.length) return null;
    if (!searchIndex) searchIndex = buildIndex();
    const sets = words.map(variants);
    /* a word in Latin letters must match from the start of a word, so "ring" does not find "weathering" */
    const matcher = v => {
      if (!/^[a-z0-9 \-]+$/.test(v)) return hay => hay.includes(v);
      const re = new RegExp('(^|[^a-z0-9])' + v.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&'));
      return hay => re.test(hay);
    };
    const tests = sets.map(vs => vs.map(matcher));
    const hits = [];
    for (const e of searchIndex) {
      let score = 0, ok = true;
      for (const ms of tests) {
        const inTitle = ms.some(m => m(e.hay.title)), inSub = ms.some(m => m(e.hay.sub)), inText = ms.some(m => m(e.hay.text));
        if (!inTitle && !inSub && !inText) { ok = false; break; }
        score += (inTitle ? 6 : 0) + (inSub ? 4 : 0) + (inText ? 1 : 0);
      }
      if (ok) hits.push({ e, score: score + (e.kind === 'sTool' ? 2 : 0) });
    }
    hits.sort((a, b) => b.score - a.score);
    return { hits: hits.slice(0, 15), total: hits.length, terms: [...new Set(sets.flat())] };
  }
  /* a short explanation: the sentence around the first match, in the language on screen */
  function snippet(text, terms) {
    const low = text.toLowerCase();
    let at = -1;
    for (const term of terms) { const i = low.indexOf(term); if (i !== -1 && (at === -1 || i < at)) at = i; }
    let start = 0;
    if (at > 60) { const cut = Math.max(text.lastIndexOf('. ', at), text.lastIndexOf('。', at)); start = cut !== -1 && at - cut < 160 ? cut + 1 : at - 60; }
    let out = text.slice(start, start + 170).trim();
    if (start > 0) out = '… ' + out;
    if (start + 170 < text.length) out += ' …';
    return out;
  }
  function highlight(text, terms) {
    let html = esc(text);
    const safe = terms.filter(x => x.length >= 2).sort((a, b) => b.length - a.length).map(x => esc(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (safe.length) html = html.replace(new RegExp('(' + safe.join('|') + ')', 'gi'), '<mark>$1</mark>');
    return html;
  }
  function searchResults() {
    const res = runSearch(searchQuery);
    if (!res) return '';
    if (!res.hits.length) return `<p class="empty">${esc(t('noResults'))}</p>`;
    const i = li();
    return `<p class="hint">${res.total} ${esc(t('resultsCount'))}</p><ul class="results">${res.hits.map(({ e }) => {
      const href = e.termOf ? 'istilah/' + encodeURIComponent(e.termOf[0][i] || e.termOf[0][EN]) : e.href;
      const title = e.title[i] + (e.sub ? ' › ' + e.sub[i] : '');
      return `<li><a href="#/${esc(href)}"><small>${esc(t(e.kind))}</small><b>${highlight(title, res.terms)}</b><span>${highlight(snippet(e.text[i], res.terms), res.terms)}</span></a></li>`;
    }).join('')}</ul>`;
  }

  /* ---------- router ---------- */
  const parse = () => {
    try { return location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); }
    catch (e) { return []; }   // a malformed link opens the home page
  };
  /* What the user has typed into the record forms. These fields are not held in app state, so a
     redraw in place (language, theme, a save elsewhere on the page) would otherwise wipe them. */
  const formKey = el => `${el.form.id || el.form.dataset.save || ''}|${el.name}`;
  const typedFields = () => [...main.querySelectorAll('form [name]')].filter(el => el.form && el.type !== 'file');
  /* a selector that finds the same control again after the page has been rebuilt */
  function sameControl(el) {
    if (!el || el === document.body || !document.body.contains(el)) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    const tag = el.tagName.toLowerCase();
    for (const k of Object.keys(el.dataset)) {
      const attr = 'data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
      let sel = `${tag}[${attr}="${CSS.escape(el.dataset[k])}"]`;
      if (el.dataset.i !== undefined && k !== 'i') sel += `[data-i="${CSS.escape(el.dataset.i)}"]`;
      return sel;
    }
    if (el.form && el.name) { const f = el.form.id ? '#' + CSS.escape(el.form.id) : el.form.dataset.save ? `form[data-save="${CSS.escape(el.form.dataset.save)}"]` : 'form'; return `${f} [name="${CSS.escape(el.name)}"]`; }
    if (tag === 'a' && el.getAttribute('href')) return `a[href="${CSS.escape(el.getAttribute('href'))}"]`;
    return null;
  }
  /* Rebuild part of the page in place without losing what was typed or where the keyboard was. */
  function inPlace(redraw) {
    const typed = new Map();
    for (const el of typedFields()) typed.set(formKey(el), el.type === 'checkbox' ? el.checked : el.value);
    const focused = sameControl(document.activeElement);
    redraw();
    for (const el of typedFields()) {
      if (!typed.has(formKey(el))) continue;
      const v = typed.get(formKey(el));
      if (el.type === 'checkbox') el.checked = v === true; else el.value = v;
    }
    if (focused && document.activeElement === document.body) { const again = document.querySelector(focused); if (again) again.focus({ preventScroll: true }); }
  }
  let firstRender = true;
  function render(keepScroll) {
    const r = parse();
    if (r[0] === 'kuiz' && quiz && quiz.n !== Number(r[1])) quiz = null;   // an open quiz survives a visit to the lesson
    const draw = () => {
      renderChrome(r);
      main.innerHTML =
        r[0] === 'nota' ? pageLesson(r[1]) :
        r[0] === 'amali' ? pageActivity(r[1]) :
        r[0] === 'kuiz' ? pageQuiz(r[1]) :
        r[0] === 'alat' ? pageTools(r[1]) :
        r[0] === 'rekod' ? (r[1] ? pagePlot(r[1]) : pageRecords()) :
        r[0] === 'istilah' ? (!keepScroll && r[1] !== undefined && (glossQuery = r[1].slice(0, 80)), pageGlossary()) :
        r[0] === 'sumber' ? pageSources() : pageHome();
    };
    if (keepScroll) inPlace(draw); else draw();
    /* the browser tab and a screen reader's page list name the page, not only the app */
    const h1 = main.querySelector('h1');
    if (h1 && r[0]) document.title = `${h1.textContent.trim()} · ${t('appName')}`;
    if (!keepScroll) window.scrollTo(0, 0);
    if (!keepScroll) {
      /* after moving to another page the keyboard starts at its content, and a screen reader hears it */
      const target = r[0] === 'nota' && /^s\d+$/.test(r[2] || '') ? document.getElementById(r[2]) : null;
      if (target) { target.scrollIntoView(); target.focus({ preventScroll: true }); }
      else if (!firstRender) main.focus({ preventScroll: true });
    }
    firstRender = false;
  }
  window.addEventListener('hashchange', () => render(false));
  /* records saved in another tab, or in the installed app, appear here without a reload */
  window.addEventListener('storage', e => {
    if (e.key !== 'soil.rec') return;
    try { rec = cleanBackup(store.get('rec', null)) || { plots: [], entries: [] }; } catch (err) { return; }
    if (['rekod', 'alat', ''].includes(parse()[0] || '')) render(true);
  });

  /* ---------- events ---------- */
  const redrawTool = fn => inPlace(() => { document.getElementById('tool').innerHTML = fn(); });
  document.addEventListener('click', e => {
    const el = e.target.closest('button, a');
    if (!el) return;
    if (el.classList.contains('skip')) { e.preventDefault(); main.focus(); main.scrollIntoView(); return; }
    const d = el.dataset;
    if (d.langpick) { if (setLang(d.langpick)) { showLangPick(false); render(false); } return; }
    if (d.lang) { if (setLang(d.lang)) render(true); return; }
    if (d.copylink) { copyLink(); return; }
    if (d.jarsoil) { jar.soil = d.jarsoil; document.querySelectorAll('[data-jarsoil]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.jarsoil === jar.soil))); updateJar(); return; }
    if (d.jarplay) { if (jar.playing) { jarStop(); updateJar(); } else jarPlay(); return; }
    if (d.jarshake) { jar.x = 0; jarPlay(); return; }
    if (d.infrain) { inf.rain = d.infrain; document.querySelectorAll('[data-infrain]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.infrain === inf.rain))); updateInfil(); return; }
    if (d.infplay) { if (inf.playing) { figStop(inf); updateInfil(); } else infPlay(); return; }
    if (d.jaruse) {
      const f = JAR_SOILS.find(x => x.id === jar.soil).f;
      tex.sand = f[0]; tex.clay = f[2]; updateTexture();
      document.getElementById('texout').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (d.sharenative) { navigator.share({ title: t('appName'), text: t('shareMessage'), url: APP_URL }).catch(() => {}); return; }
    if (el.id === 'theme') { theme = d.theme === 'dark' ? 'dark' : 'light'; store.set('theme', theme); render(true); return; }
    if (d.hz) {
      horizon = d.hz;
      document.querySelectorAll('.profile').forEach(p => { p.outerHTML = figProfile(); });
      const again = document.querySelector(`.hz[data-hz="${horizon}"]`);
      if (again) again.focus();
      return;
    }
    if (d.done) {
      done = done.includes(d.done) ? done.filter(x => x !== d.done) : done.concat(d.done);
      store.set('done', done); render(true); return;
    }
    if (d.delentry) {
      if (window.confirm(t('confirmDelEntry'))) { commitRec(() => { rec.entries = rec.entries.filter(x => x.id !== d.delentry); }); render(true); }
      return;
    }
    if (d.delplot) {
      if (window.confirm(t('confirmDelPlot'))) {
        if (commitRec(() => { rec.plots = rec.plots.filter(x => x.id !== d.delplot); rec.entries = rec.entries.filter(x => x.plot !== d.delplot); })) location.hash = '#/rekod';
      }
      return;
    }
    if (d.csv) { plotCsv(d.csv); return; }
    if (d.print !== undefined) { window.print(); return; }
    if (d.backup !== undefined) {
      download('soil-records.json', JSON.stringify(rec, null, 1), 'application/json');
      store.set('lastBackup', new Date().toISOString());
      const m = document.getElementById('recmsg'); if (m) { m.className = 'savemsg ok'; m.textContent = backupStatus(); }
      return;
    }
    if (d.defwhere) { def.where = d.defwhere; def.pick = null; redrawTool(toolDef); return; }
    if (d.defpick) { def.pick = d.defpick; redrawTool(toolDef); return; }
    if (d.mode) { fert.mode = d.mode; store.set('fert', fert); redrawTool(toolFert); return; }
    if (d.preset) {
      const [key, g] = d.preset.split(':');
      fert[key] = g.split('-').map(Number); store.set('fert', fert);
      redrawTool(toolFert); return;
    }
    if (d.start) { startQuiz(Number(d.start)); render(false); return; }
    if (d.pick !== undefined && quiz && quiz.picked === null) {
      quiz.picked = Number(d.pick);
      if (quiz.picked === quiz.qs[quiz.i].a) quiz.score++;
      render(true);
      const nx = document.querySelector('[data-nextq]'); if (nx) nx.focus();
      return;
    }
    if (d.nextq !== undefined && quiz) {
      quiz.i++; quiz.picked = null; quiz.order = shuffled(4);
      if (quiz.i >= quiz.qs.length && (best[quiz.n] === undefined || quiz.score > best[quiz.n])) {
        best[quiz.n] = quiz.score; store.set('best2', best);
      }
      render(false);
    }
  });

  document.addEventListener('input', e => {
    const el = e.target;
    if (el.id === 'r-sand' || el.id === 'r-clay') {
      let sand = Number(document.getElementById('r-sand').value);
      let clay = Number(document.getElementById('r-clay').value);
      if (sand + clay > 100) { if (el.id === 'r-sand') clay = 100 - sand; else sand = 100 - clay; }
      tex.sand = sand; tex.clay = clay; updateTexture(); return;
    }
    if (el.id === 'r-inf') { figStop(inf); inf.x = Number(el.value); updateInfil(); return; }
    if (el.id === 'r-jar') { jarStop(); jar.x = Number(el.value); updateJar(); return; }
    if (el.id === 'r-ph') { ph = Number(el.value); document.getElementById('phout').innerHTML = phResult(); return; }
    if (el.dataset.slope) { slope[el.dataset.slope] = el.value; document.getElementById('slopeout').innerHTML = slopeResult(); return; }
    if (el.dataset.phx) { phx[el.dataset.phx] = el.value; document.getElementById('phout').innerHTML = phResult(); return; }
    if (el.id === 'sq') { searchQuery = el.value; document.getElementById('sresults').innerHTML = searchResults(); return; }
    if (el.id === 'gq') { glossQuery = el.value; document.getElementById('glist').innerHTML = glossaryRows(); return; }
    if (el.dataset.f || el.dataset.g) {
      if (el.dataset.f) fert[el.dataset.f] = el.value;
      else fert[el.dataset.g][Number(el.dataset.i)] = el.value;
      store.set('fert', fert);
      document.getElementById('fertout').innerHTML = fertResult();
    }
  });
  document.addEventListener('submit', e => {
    const form = e.target;
    if (form.dataset.save) { e.preventDefault(); handleSave(form); return; }
    if (form.classList.contains('recform')) {
      e.preventDefault();
      const f = new FormData(form), err = form.querySelector('.err');
      const text = k => String(f.get(k) || '').trim();
      const needed = { plotform: 'nameNeeded', appform: 'appNeeded', noteform: 'noteNeeded' }[form.id];
      let valid = false, stored = false, tooBig = false;
      const treesOk = text('trees') === '' || isCount(text('trees'));
      if (form.id === 'plotform' && text('name') && treesOk && text('area') !== '' && Number(f.get('area')) > 0 && !SoilStore.areaOk(f.get('area'), f.get('unit'))) {
        valid = true; tooBig = true;
      } else if (form.id === 'plotform' && text('name') && treesOk) {
        valid = true;
        const id = newId();
        stored = commitRec(() => { rec.plots.push({ id, name: text('name').slice(0, 60), crop: text('crop').slice(0, 60), area: Number(f.get('area')) > 0 ? Number(f.get('area')) : '', unit: HA[f.get('unit')] ? f.get('unit') : 'ha', trees: isCount(text('trees')) ? Number(text('trees')) : '' }); });
        if (stored) store.set('lastPlot', id);
      } else if (form.id === 'appform' && plotById(form.dataset.plot) && text('what') && Number(f.get('kg')) > 0) {
        const extra = readGradeCost(f), organic = f.get('organic') !== null, av = text('avail');
        const problem = extra.error || (av !== '' && !SoilCalc.pctOk(av) ? 'pctBad' : null);
        if (problem) { err.textContent = t(problem); err.hidden = false; return; }
        valid = true;
        const one = [makeEntry(form.dataset.plot, f.get('date'), 'fert',
          { what: text('what').slice(0, 60), kg: Number(f.get('kg')), grade: extra.grade, cost: extra.cost, organic, avail: organic && av !== '' ? Number(av) : null })];
        tooBig = !inRange(one) || (extra.cost !== null && extra.cost > SoilStore.LIMITS.cost);
        stored = !tooBig && addEntries(one);
      } else if (form.id === 'noteform' && plotById(form.dataset.plot) && text('text')) {
        valid = true;
        stored = addEntries([makeEntry(form.dataset.plot, f.get('date'), 'note', { text: text('text').slice(0, 500) })]);
      }
      if (stored) { form.reset(); render(true); }   // the saved form starts empty; anything typed in the others is kept
      else { err.textContent = t(tooBig ? 'outOfRange' : valid ? 'saveFailed' : (form.id === 'plotform' && text('name') && !treesOk) ? 'countBad' : needed); err.hidden = false; }
      return;
    }
    if (e.target.id !== 'jar') return;
    e.preventDefault();
    const f = new FormData(e.target);
    const s = Math.max(0, Number(f.get('sand')) || 0), si = Math.max(0, Number(f.get('silt')) || 0), c = Math.max(0, Number(f.get('clay')) || 0);
    const total = s + si + c;
    const err = document.getElementById('jarerr');
    if (total <= 0) { err.hidden = false; return; }
    err.hidden = true;
    tex.sand = Math.round(s / total * 100);
    tex.clay = Math.min(100 - tex.sand, Math.round(c / total * 100));
    updateTexture();
    document.getElementById('texout').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  document.addEventListener('change', e => {
    if (e.target.id !== 'restorefile' || !e.target.files[0]) return;
    const reader = new FileReader();
    reader.onload = () => {
      let clean = null;
      try { clean = cleanBackup(JSON.parse(reader.result)); } catch (err) { clean = null; }
      if (clean && window.confirm(t('confirmRestore'))) {
        const stored = commitRec(() => { rec = clean; });
        render(true);
        const m = document.getElementById('recmsg');
        m.className = 'savemsg ' + (stored ? 'ok' : 'err'); m.textContent = t(stored ? 'restoreOk' : 'saveFailed');
      } else if (!clean) { const m = document.getElementById('recmsg'); m.className = 'savemsg err'; m.textContent = t('restoreBad'); }
    };
    reader.readAsText(e.target.files[0]);
    e.target.value = '';
  });

  try { rec = cleanBackup(rec) || { plots: [], entries: [] }; } catch (e) { rec = { plots: [], entries: [] }; }
  store.set('probe', 1);
  render(false);
  /* first launch: choose a language before anything else is usable */
  function showLangPick(on) {
    document.getElementById('langpick').hidden = !on;
    document.body.classList.toggle('picking', on);
    for (const n of [document.querySelector('.skip'), document.querySelector('header'), main, document.getElementById('foot')]) n.inert = on;
  }
  if (FIRST_LAUNCH) { showLangPick(true); document.getElementById('langpick').focus(); }

  /* a new version: the service worker saves it in the background and says so; one tap applies it */
  const toast = document.getElementById('toast');
  document.getElementById('toastgo').onclick = () => location.reload();
  document.getElementById('toastx').onclick = () => { toast.hidden = true; };
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const askForUpdate = () => {
      if (navigator.onLine === false) return;
      navigator.serviceWorker.ready.then(reg => { if (reg.active) reg.active.postMessage('check'); }).catch(() => {});
    };
    navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'updated') {
      /* the words are put in after the box appears, so that a screen reader announces them */
      const msg = document.getElementById('toastmsg');
      msg.textContent = ''; toast.hidden = false;
      setTimeout(() => { msg.textContent = t('toastMsg'); }, 100);
    } });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then(askForUpdate).catch(() => {});
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') askForUpdate(); });
  }
})();
