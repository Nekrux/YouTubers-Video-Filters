// ==UserScript==
// @name         YouTube · Filtri video
// @namespace    kevin.youtube.video-filters
// @version      1.0.0
// @description  Filtra i video e le dirette di un canale per periodo e accesso, senza ricaricare la pagina.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @inject-into  content
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const ID = 'kevin-yt-video-filters';
  const STORE = 'kevin.yt-video-filters.v1';
  const HIDE = 'data-kyvf-hidden';
  const GRID = 'ytd-rich-grid-renderer, ytd-grid-renderer';
  const CARD = 'ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-video-renderer';
  const DATE_FIELDS = [
    '#metadata-line', '#metadata-line span', '#metadata .inline-metadata-item',
    '.inline-metadata-item', 'yt-content-metadata-view-model',
    '.yt-content-metadata-view-model__metadata-text',
    '.yt-content-metadata-view-model-wiz__metadata-text',
    '.yt-content-metadata-view-model__metadata-row',
    '.yt-content-metadata-view-model-wiz__metadata-row',
    'time[datetime]', '#published-time-text', '[id="published-time-text"]'
  ].join(',');
  const BADGE_FIELDS = [
    'ytd-badge-supported-renderer', 'yt-badge-shape', 'badge-shape',
    'yt-thumbnail-overlay-badge-view-model', 'yt-thumbnail-overlay-badge-shape',
    '.yt-badge-shape__text', '.yt-badge-shape-wiz__text',
    '[class*="members-only"]', '[class*="members_only"]',
    '[class*="MEMBERS_ONLY"]', '[class*="membersOnly"]'
  ].join(',');
  const BADGE_RE = /\b(?:members?[\s-]*(?:only|first)|(?:only|exclusive)\s+(?:for\s+)?(?:channel\s+)?members?|(?:solo|esclusiv[oa]|riservat[oa])\s+(?:per\s+|a\s+|ai\s+|agli\s+|alle\s+)?(?:i\s+|gli\s+|le\s+)?(?:membri|abbonat[oi]|iscritt[oi])|(?:membri|abbonati)\s+(?:soltanto|esclusivamente)|(?:accesso\s+)?(?:in\s+)?anteprima\s+(?:per\s+|riservata\s+)(?:i\s+|gli\s+|ai\s+|agli\s+)?(?:membri|abbonati))\b/i;
  const UNIT_RE = /(?:^|[^\p{L}\p{N}])([0-9]+)\s*(second[oi]?|seconds?|sec|s|minut[oi]?|minutes?|mins?|min|or[ae]|hours?|hrs?|h|giorn[oi]|days?|gg|g|d|settiman[ae]|weeks?|sett|wks?|wk|w|mes[ei]?|months?|mos?|mo|ann[oi]|years?|yrs?|yr|y)\.?\s+(?:fa|ago)(?!\p{L})/iu;
  const MONTHS = {
    gen:0, gennaio:0, jan:0, january:0, feb:1, febbraio:1, february:1,
    mar:2, marzo:2, march:2, apr:3, aprile:3, april:3, mag:4, maggio:4, may:4,
    giu:5, giugno:5, jun:5, june:5, lug:6, luglio:6, jul:6, july:6,
    ago:7, agosto:7, aug:7, august:7, set:8, sett:8, settembre:8, sep:8, sept:8, september:8,
    ott:9, ottobre:9, oct:9, october:9, nov:10, novembre:10, november:10,
    dic:11, dicembre:11, dec:11, december:11
  };
  const UNKNOWN = '?';
  const DAY = 86400000;
  const MAX_SCOPES = 80;
  const MAX_LOAD_MS = 5 * 60 * 1000;
  const MAX_BATCHES = 100;
  const normalize = s => String(s || '').replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();

  function routeKey() {
    // Solo le schede di un canale, non la Home, la ricerca o le playlist.
    const path = location.pathname.replace(/\/+$/, '');
    return /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)\/(?:videos|streams)$/i.test(path)
      ? path : null;
  }

  function cleanFilter(x) {
    return {
      base: typeof x?.base === 'boolean' ? x.base : true,
      flips: Array.isArray(x?.flips) ? [...new Set(x.flips.filter(v =>
        typeof v === 'string' && /^(?:\?|h|[dwmy]\d+|cal:\d{4})$/.test(v)))].slice(0, 1000) : []
    };
  }
  function cleanScope(x) {
    return {
      access: ['all','public','members'].includes(x?.access) ? x.access : 'all',
      mode: ['age','calendar'].includes(x?.mode) ? x.mode : 'age',
      age: cleanFilter(x?.age), calendar: cleanFilter(x?.calendar)
    };
  }
  function readStore() {
    try {
      const o = JSON.parse(localStorage.getItem(STORE) || '{}');
      if (!o || typeof o !== 'object') return { open:true, scopes:{} };
      return { open: o.open !== false, scopes: o.scopes && typeof o.scopes === 'object' ? o.scopes : {} };
    } catch { return { open:true, scopes:{} }; }
  }
  const prefs = readStore();
  let route = null, settings = cleanScope(), grid = null;
  let cache = new WeakMap(), dirty = new WeakSet(), hiddenCards = new Set();
  let entries = [], renderSignature = '';
  let host, ui, timer = null, style, observer, loadJob = null, loadMessage = '', lastScan = 0;

  function persist() {
    if (route) {
      // Riporta il canale/scheda appena usato in fondo all'elenco.
      delete prefs.scopes[route];
      prefs.scopes[route] = settings;
      const keys = Object.keys(prefs.scopes);
      for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SCOPES))) delete prefs.scopes[k];
    }
    try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch { /* funziona anche senza storage */ }
  }

  function unitName(raw) {
    const u = raw.toLowerCase();
    if (/^(sec|s$)/.test(u)) return 's';
    if (/^(min)/.test(u)) return 'minute';
    if (/^(or|hour|hr|h$)/.test(u)) return 'hour';
    if (/^(giorn|day|gg|g$|d$)/.test(u)) return 'd';
    if (/^(sett|week|wk|w$)/.test(u)) return 'w';
    if (/^(mes|month|mo)/.test(u)) return 'm';
    if (/^(ann|year|yr|y$)/.test(u)) return 'y';
    return null;
  }

  function parseRelative(text) {
    const s = normalize(text);
    const m = s.match(UNIT_RE);
    if (m) {
      const n = Number(m[1]), unit = unitName(m[2]);
      if (unit && Number.isSafeInteger(n) && n >= 0 && n < 100000) return {n, unit};
    }
    if (/^(?:(?:trasmess[oa]|pubblicat[oa]|première|premiered|streamed)\s+)?(?:oggi|today|proprio ora|just now|moments ago)$/i.test(s)) return {n:0, unit:'hour'};
    if (/^(?:(?:trasmess[oa]|pubblicat[oa]|premiered|streamed)\s+)?(?:ieri|yesterday)$/i.test(s)) return {n:1, unit:'d'};
    return null;
  }

  function validDate(y,m,d) {
    if (!Number.isInteger(y) || y < 2005 || y > new Date().getFullYear() || m < 0 || m > 11 || d < 1 || d > 31) return null;
    const date = new Date(y,m,d,12);
    return date.getFullYear() === y && date.getMonth() === m && date.getDate() === d ? date : null;
  }
  function parseAbsolute(text) {
    const s = normalize(text).toLowerCase();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:t[\d:.+-]+z?)?$/i);
    if (m) return validDate(+m[1],+m[2]-1,+m[3]);
    // Solo date complete in campi metadata, non anni isolati o titoli.
    m = s.match(/(?:^|\s)(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})(?:$|\s)/);
    if (m && Object.hasOwn(MONTHS,m[2])) return validDate(+m[3],MONTHS[m[2]],+m[1]);
    m = s.match(/(?:^|\s)([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})(?:$|\s)/);
    if (m && Object.hasOwn(MONTHS,m[1])) return validDate(+m[3],MONTHS[m[1]],+m[2]);
    return null;
  }

  function subtract(date, n, unit) {
    if (unit === 'm' || unit === 'y') {
      const d = new Date(date), day = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() - n*(unit === 'y' ? 12 : 1));
      d.setDate(Math.min(day,new Date(d.getFullYear(),d.getMonth()+1,0).getDate()));
      return d;
    }
    const ms = {s:1000, minute:60000, hour:3600000, d:DAY, w:7*DAY}[unit];
    return new Date(date.getTime() - n*ms);
  }
  function ageFromDate(date, now) {
    const days = Math.max(0, Math.floor((now-date)/DAY));
    let years = now.getFullYear()-date.getFullYear();
    if (subtract(now, years, 'y') < date) years--;
    if (years > 0) return {n:years,unit:'y'};
    let months = (now.getFullYear()-date.getFullYear())*12+now.getMonth()-date.getMonth();
    if (subtract(now,months,'m') < date) months--;
    if (months > 0) return {n:months,unit:'m'};
    if (days >= 7) return {n:Math.floor(days/7),unit:'w'};
    if (days > 0) return {n:days,unit:'d'};
    return {n:0,unit:'hour'};
  }
  function describeAge(a) {
    if (!a) return {key:UNKNOWN,label:'Data non rilevata',group:5,order:0};
    const n = a.n;
    switch(a.unit) {
      case 's': case 'minute': case 'hour': return {key:'h',label:'Meno di 24 ore',group:0,order:0};
      case 'd': return {key:'d'+n,label:n===1?'1 giorno fa':n+' gg fa',group:1,order:n};
      case 'w': return {key:'w'+n,label:n+' sett. fa',group:2,order:n};
      case 'm': return {key:'m'+n,label:n+' '+(n===1?'mese':'mesi')+' fa',group:3,order:n};
      case 'y': return {key:'y'+n,label:n+' '+(n===1?'anno':'anni')+' fa',group:4,order:n};
      default: return {key:UNKNOWN,label:'Data non rilevata',group:5,order:0};
    }
  }

  function calendarKeys(a, date, now) {
    if (date) return ['cal:'+date.getFullYear()];
    if (!a) return [UNKNOWN];
    // Le date relative sono arrotondate: trattiamo tutti gli anni
    // compatibili con l'intervallo stimato, senza spacciare una stima per una data.
    const newest = subtract(now,a.n,a.unit).getFullYear();
    const oldest = subtract(now,a.n+1,a.unit).getFullYear();
    if (!Number.isFinite(newest) || !Number.isFinite(oldest) || newest < 2005 || oldest > now.getFullYear()) return [UNKNOWN];
    const keys = [];
    for(let y=Math.min(newest,now.getFullYear()); y>=Math.max(oldest,2005); y--) keys.push('cal:'+y);
    return keys.length ? keys : [UNKNOWN];
  }

  function standaloneMemberLabel(value) {
    const s = normalize(value);
    const m = s.match(BADGE_RE);
    if (!m) return false;
    const prefix = s.slice(0,m.index).trim(), suffix = s.slice(m.index+m[0].length).trim();
    return /^(?:|video|contenuto|badge[: ]*)$/i.test(prefix)
      && /^(?:|[.!]|video|content|del canale|del canale[.!]|access|accesso)$/i.test(suffix);
  }

  function videoCard(card) {
    if (card.querySelector('ytd-ad-slot-renderer, ytd-promoted-sparkles-web-renderer, ytd-rich-grid-slim-media, ytd-reel-item-renderer')) return false;
    return !!card.querySelector('a[href*="/watch?"], a[href*="/live/"], ytd-rich-grid-media, ytd-grid-video-renderer')
      || card.matches('ytd-grid-video-renderer, ytd-video-renderer');
  }

  function readCard(card) {
    const now = new Date();
    let age = null, date = null, members = false;
    // textContent resta leggibile anche dopo display:none.
    for(const node of card.querySelectorAll(DATE_FIELDS)) {
      const values = [node.getAttribute('datetime'), node.getAttribute('aria-label'), node.getAttribute('title'), node.textContent];
      for(const value of values) {
        if (!value) continue;
        if (!date) date = parseAbsolute(value);
        if (!age) age = parseRelative(value);
      }
    }
    // Alcuni layout espongono la data soltanto nel titolo accessibile del link.
    // NON leggiamo l'intero titolo: accettiamo solo i segmenti finali del
    // testo accessibile della scheda, separati da puntini/bullet.
    if (!age && !date) {
      const link = card.querySelector('a#video-title-link[aria-label], a#video-title[aria-label], a.yt-lockup-metadata-view-model__title[aria-label]');
      const label = normalize(link?.getAttribute('aria-label'));
      const segments = label.split(/\s*[•·]\s*/).slice(1);
      for (const segment of segments) {
        age ||= parseRelative(segment);
        date ||= parseAbsolute(segment);
      }
    }
    for (const badge of card.querySelectorAll(BADGE_FIELDS)) {
      const cl = String(badge.getAttribute('class') || '');
      if (/members[-_]?only/i.test(cl) || BADGE_RE.test(normalize(badge.textContent)) ||
          BADGE_RE.test(normalize(badge.getAttribute('aria-label'))) ||
          BADGE_RE.test(normalize(badge.getAttribute('title')))) {
        members = true; break;
      }
      // Il messaggio talvolta vive su uno span interno al renderer.
      for (const child of badge.querySelectorAll('[aria-label], [title]')) {
        if (BADGE_RE.test(normalize(child.getAttribute('aria-label'))) || BADGE_RE.test(normalize(child.getAttribute('title')))) {
          members = true; break;
        }
      }
      if (members) break;
    }
    // Alcuni badge moderni hanno il solo label, senza la classe storica.
    if (!members) {
      for (const node of card.querySelectorAll('[aria-label], [title]')) {
        if (node.closest('a, #video-title, #video-title-link, h3')) continue;
        if (standaloneMemberLabel(node.getAttribute('aria-label')) || standaloneMemberLabel(node.getAttribute('title'))) {
          members = true; break;
        }
      }
    }
    if (!age && date) age = ageFromDate(date,now);
    return {age:describeAge(age), years:calendarKeys(age,date,now), exact:!!date, members};
  }

  function isVisibleGrid(node) {
    if (!node?.isConnected || node.closest('[hidden], [aria-hidden="true"]')) return false;
    for (let p=node; p && p!==document.body; p=p.parentElement) {
      if (getComputedStyle(p).display === 'none') return false;
    }
    return true;
  }
  function findGrid() {
    // YouTube conserva spesso in memoria la pagina precedente. Ignorala.
    const roots = [...document.querySelectorAll('ytd-browse')].filter(isVisibleGrid).reverse();
    for (const root of roots) {
      const candidate = [...root.querySelectorAll(GRID)].find(isVisibleGrid);
      if (candidate) return candidate;
    }
    // Supporto a layout più vecchi e fixture, ma non a griglie nascoste.
    return [...document.querySelectorAll(GRID)].find(g => isVisibleGrid(g) && !g.closest('ytd-watch-flexy, ytd-search')) || null;
  }

  function clearHidden() {
    for (const card of hiddenCards) card.removeAttribute(HIDE);
    hiddenCards.clear();
  }
  function setHidden(card, hide) {
    if (hide) {
      if (!card.hasAttribute(HIDE)) card.setAttribute(HIDE,'');
      hiddenCards.add(card);
    } else {
      if (card.hasAttribute(HIDE)) card.removeAttribute(HIDE);
      hiddenCards.delete(card);
    }
  }
  function syncGrid() {
    const next = findGrid();
    if (next !== grid) {
      clearHidden(); grid = next;
      entries = []; cache = new WeakMap(); dirty = new WeakSet();
      renderSignature = '';
    }
    return !!grid;
  }

  function filterForMode() { return settings[settings.mode]; }
  function membership(filter,key) {
    return filter.flips.includes(key) ? !filter.base : filter.base;
  }
  function activeDateFilter(f) { return !f.base || f.flips.length > 0; }
  function toggleKey(key) {
    const f = filterForMode(), i = f.flips.indexOf(key);
    if (i >= 0) f.flips.splice(i,1); else f.flips.push(key);
  }

  function scan(forceRead = false) {
    if (!route) return;
    ensureUI();
    syncGrid();
    const cards = grid ? [...grid.querySelectorAll(CARD)].filter(c =>
      c.closest(GRID) === grid && !c.parentElement?.closest(CARD) && videoCard(c)) : [];
    const present = new Set(cards);
    for(const old of hiddenCards) if (!present.has(old)) setHidden(old,false);
    entries = cards.map(card => {
      let info = cache.get(card);
      if (!info || forceRead || dirty.has(card)) {
        info = readCard(card); cache.set(card,info); dirty.delete(card);
      }
      return {card, info};
    });
    lastScan = performance.now();
    apply();
  }

  function apply() {
    if (!route || !ui) return;
    const f = filterForMode(), enabled = new Set(f.flips), dateAllowed = key => enabled.has(key) ? !f.base : f.base;
    const buckets = new Map();
    const stats = {total:entries.length,public:0,members:0,visible:0,unknown:0,estimated:0,buckets};
    const add = (def) => {
      const prev = buckets.get(def.key);
      if (prev) prev.count++;
      else buckets.set(def.key,{...def,count:1});
    };
    for (const {card,info} of entries) {
      if (info.members) stats.members++; else stats.public++;
      if (info.age.key === UNKNOWN) stats.unknown++;
      if (!info.exact && info.years[0] !== UNKNOWN) stats.estimated++;
      const keys = settings.mode === 'age' ? [info.age.key] : info.years;
      if (settings.mode === 'age') add(info.age);
      else for(const key of keys) {
        if(key===UNKNOWN) add({key,label:'Data non rilevata',group:1,order:0});
        else add({key,label:key.slice(4),group:0,order:-Number(key.slice(4))});
      }
      const accessAllowed = settings.access === 'all' || (settings.access === 'members' ? info.members : !info.members);
      const show = accessAllowed && keys.some(dateAllowed);
      setHidden(card,!show);
      if (show) stats.visible++;
    }
    render(stats);
  }

  // --- Interfaccia isolata da contenuto, CSS e MutationObserver di YouTube ---
  const CSS = `
    :host { all:initial; position:fixed; z-index:2030; inset:66px 16px auto auto;
      color-scheme:light; --bg:#fff; --surface:#f3f5f7; --border:#dce1e6; --fg:#17202a;
      --muted:#586570; --accent:#176d91; --active:#e3f2f7; --hover:#e9edf0; --shadow:#0002;
      font:13px/1.35 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
      color:var(--fg); box-sizing:border-box; }
    :host([data-theme="dark"]) { color-scheme:dark; --bg:#191c20; --surface:#24282e;
      --border:#393f47; --fg:#f0f3f5; --muted:#aeb7c0; --accent:#8ed6ef;
      --active:#263e49; --hover:#2e343b; --shadow:#0007; }
    :host([hidden]) {display:none!important}
    *,*::before,*::after { box-sizing:border-box; }
    button,input {font:inherit}
    button {cursor:pointer;color:var(--fg);border:1px solid var(--border);background:var(--surface);
      border-radius:8px;min-height:32px;padding:5px 10px;display:inline-flex;align-items:center;
      justify-content:center;gap:6px;white-space:nowrap;line-height:1.15;}
    button:hover {background:var(--hover)}
    button:focus-visible, input:focus-visible {outline:2px solid var(--accent);outline-offset:3px}
    button[aria-pressed="true"],button[data-active="true"] {background:var(--active);color:var(--accent);border-color:var(--accent);font-weight:650}
    button:disabled {opacity:.5;cursor:default}
    button.primary {background:var(--accent);color:var(--bg);border-color:transparent;font-weight:650}
    button.primary:hover:not(:disabled) {filter:brightness(.93)}
    .launch {display:flex;margin-left:auto;border-radius:20px;min-height:38px;box-shadow:0 3px 14px var(--shadow);
      background:var(--bg);padding:7px 12px;font-weight:650;}
    .launch[aria-expanded="true"] {display:none}
    .dot {width:7px;height:7px;border-radius:50%;background:var(--accent);display:none}
    .dot.on {display:inline-block}
    .panel {width:min(354px,calc(100vw - 32px));max-height:calc(100vh - 82px);display:flex;flex-direction:column;
      background:var(--bg);border:1px solid var(--border);border-radius:14px;box-shadow:0 10px 38px var(--shadow),0 2px 6px var(--shadow);overflow:hidden}
    .panel[hidden] {display:none}
    header {padding:14px 14px 11px;display:flex;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid var(--border)}
    header .title {font-size:16px;font-weight:700;letter-spacing:-.25px}
    .sub {font-size:12px;color:var(--muted);margin-top:3px;font-variant-numeric:tabular-nums}
    .icon {width:32px;height:32px;padding:0;flex-shrink:0;background:transparent}
    .icon svg {width:17px;height:17px}
    .body {min-height:0;overflow:auto;overscroll-behavior:contain;padding:13px;scrollbar-width:thin}
    .section {margin-bottom:14px}
    .label {font-weight:650;margin-bottom:7px;display:flex;justify-content:space-between;align-items:center}
    .seg {display:flex;gap:4px;padding:4px;background:var(--surface);border-radius:10px}
    .seg button {flex:1;min-width:0;background:transparent;border-color:transparent;padding:7px 3px;font-size:12px}
    .seg button[aria-pressed="true"] {background:var(--bg);color:var(--accent);border-color:var(--border);box-shadow:0 1px 3px var(--shadow)}
    .count {font-size:11px;font-variant-numeric:tabular-nums;color:var(--muted);font-weight:500}
    .note {color:var(--muted);font-size:11.5px;margin:6px 0 0;line-height:1.45}
    .actions {display:flex;gap:5px;margin:9px 0}
    .actions button {flex:1;min-height:29px;font-size:12px;padding:4px 5px}
    .period-list {border:1px solid var(--border);border-radius:10px;overflow:hidden}
    .group-head {padding:7px 10px 5px;font-size:11px;font-weight:650;color:var(--muted);background:var(--surface)}
    .item {display:flex;align-items:center;gap:7px;min-height:34px;padding:2px 8px 2px 10px;border-top:1px solid var(--border)}
    .item:first-child {border-top:0}
    .item:hover {background:var(--surface)}
    .item label {display:flex;align-items:center;gap:8px;flex:1;min-width:0;cursor:pointer;padding:5px 0}
    .item input {width:15px;height:15px;margin:0;accent-color:var(--accent);flex-shrink:0}
    .item label .name {flex:1}
    .item .solo {font-size:11px;padding:2px 7px;min-height:25px;border-color:transparent;background:transparent;color:var(--accent)}
    .item .solo:hover {border-color:var(--border);background:var(--bg)}
    .notice {padding:10px;background:var(--surface);border-radius:8px;color:var(--muted);font-size:12px;line-height:1.45;margin-top:8px}
    footer {padding:11px 13px 12px;border-top:1px solid var(--border);background:var(--bg)}
    .load-actions {display:flex;gap:6px}
    .load-actions button {flex:1;font-size:12px}
    .footnote {font-size:11px;color:var(--muted);margin-top:7px;line-height:1.45}
    .status {font-size:12px;color:var(--accent);margin-bottom:7px;font-weight:550}
    .status:empty {display:none}
    .link {border:0;background:transparent;color:var(--accent);padding:2px 0;min-height:0;font-size:12px;font-weight:600}
    .empty {padding:12px;font-size:12px;color:var(--muted)}
    @media (max-width:500px) { :host {right:8px;top:64px} .panel {width:min(354px,calc(100vw - 16px));max-height:calc(100vh - 72px)} }
  `;
  const ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4"/><circle cx="8" cy="7" r="2" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="2" fill="currentColor" stroke="none"/></svg>';
  const TPL = `
    <style>${CSS}</style>
    <button class="launch" id="launch" aria-expanded="false" aria-controls="panel">${ICON} Filtri <span class="dot" id="dot"></span><span class="count" id="launchCount"></span></button>
    <section class="panel" id="panel" aria-label="Filtri video del canale" hidden>
      <header>
        <div><div class="title">Filtri video</div><div class="sub" id="summary" aria-live="polite">In attesa dei video…</div></div>
        <button class="icon" id="close" title="Chiudi pannello" aria-label="Chiudi pannello"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
      </header>
      <div class="body" id="body">
        <div class="section">
          <div class="label">Accesso <button class="link" id="reset">Azzera filtri</button></div>
          <div class="seg" role="group" aria-label="Accesso ai video">
            <button data-access="all" aria-pressed="true">Tutti <span class="count" id="allCount"></span></button>
            <button data-access="public" aria-pressed="false" title="Video senza badge riservato">Pubblici <span class="count" id="publicCount"></span></button>
            <button data-access="members" aria-pressed="false">Abbonati <span class="count" id="membersCount"></span></button>
          </div>
          <div class="note">Riconoscimento abbonati tramite i badge di YouTube.</div>
        </div>
        <div class="section" style="margin-bottom:0">
          <div class="label">Periodo</div>
          <div class="seg" role="group" aria-label="Tipo di periodo">
            <button data-mode="age" aria-pressed="true">Tempo trascorso</button>
            <button data-mode="calendar" aria-pressed="false">Anno (stima)</button>
          </div>
          <p class="note" id="periodNote"></p>
          <div class="actions">
            <button data-action="all">Tutti</button>
            <button data-action="none">Nessuno</button>
            <button data-action="invert">Inverti</button>
          </div>
          <div class="period-list" id="periodList"><div class="empty">In attesa dei video…</div></div>
          <div id="notice"></div>
        </div>
      </div>
      <footer>
        <div class="status" id="loadStatus" role="status"></div>
        <div class="load-actions">
          <button id="loadMore">Carica altro</button>
          <button class="primary" id="loadAll">Carica tutto</button>
        </div>
        <div class="footnote">Filtri salvati per canale e scheda. I conteggi riguardano solo i video caricati.</div>
      </footer>
    </section>
  `;

  function ensureUI() {
    if (!document.documentElement) return;
    if (!style?.isConnected) {
      style = document.createElement('style'); style.id = ID+'-style';
      style.textContent = '['+HIDE+']{display:none!important;}';
      (document.head || document.documentElement).append(style);
    }
    if (!host?.isConnected) {
      document.getElementById(ID)?.remove();
      host = document.createElement('div'); host.id = ID; host.hidden = !route;
      const shadow = host.attachShadow({mode:'open'});
      shadow.innerHTML = TPL;
      const $ = id => shadow.getElementById(id);
      ui = {shadow,launch:$('launch'),panel:$('panel'), dot:$('dot'), launchCount:$('launchCount'),
        summary:$('summary'),body:$('body'),allCount:$('allCount'),publicCount:$('publicCount'),
        membersCount:$('membersCount'),periodNote:$('periodNote'),periodList:$('periodList'),
        notice:$('notice'),loadStatus:$('loadStatus'),loadMore:$('loadMore'),loadAll:$('loadAll')};
      shadow.addEventListener('click', onClick);
      shadow.addEventListener('change', onChange);
      shadow.addEventListener('keydown', e => {
        if (e.key==='Escape' && !ui.panel.hidden) { e.stopPropagation(); setOpen(false); ui.launch.focus(); }
      });
      // Il pannello non appartiene alla struttura interna dell'app YouTube.
      (document.body || document.documentElement).append(host);
      renderSignature = '';
    }
    host.hidden = !route;
    theme();
    setOpen(prefs.open,false);
  }

  function theme() {
    if (!host) return;
    const html = document.documentElement;
    const dark = html.hasAttribute('dark') || html.getAttribute('data-theme')==='dark' ||
      (html.getAttribute('data-theme')!=='light' && !html.hasAttribute('light') &&
        getComputedStyle(html).colorScheme?.split(' ')[0] === 'dark');
    host.dataset.theme = dark ? 'dark' : 'light';
  }

  function setOpen(open, save=true) {
    if (!ui) return;
    prefs.open = !!open;
    ui.panel.hidden = !open; ui.launch.setAttribute('aria-expanded',String(!!open));
    if (save) persist();
  }

  function changeFilters() { persist(); apply(); }
  function onClick(e) {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if(b.id==='launch') { setOpen(true); ui.shadow.getElementById('close').focus(); return; }
    if(b.id==='close') { setOpen(false); ui.launch.focus(); return; }
    if(b.id==='reset') {
      settings = cleanScope({mode:settings.mode});
      loadMessage=''; changeFilters(); return;
    }
    if(b.dataset.access) { settings.access=b.dataset.access; changeFilters(); return; }
    if(b.dataset.mode) {
      // Il filtro dell'altra modalità resta salvato ma non è applicato.
      settings.mode=b.dataset.mode; renderSignature=''; changeFilters(); return;
    }
    if(b.dataset.action) {
      const f=filterForMode();
      if(b.dataset.action==='all') { f.base=true; f.flips=[]; }
      else if(b.dataset.action==='none') { f.base=false; f.flips=[]; }
      else if(b.dataset.action==='invert') f.base=!f.base;
      changeFilters(); return;
    }
    if(b.dataset.only) {
      const f=filterForMode(); f.base=false; f.flips=[b.dataset.only];
      changeFilters(); return;
    }
    if(b.id==='loadMore' || b.id==='loadAll') {
      if(loadJob) { loadJob.cancelled=true; loadMessage='Interruzione…'; renderLoad(); }
      else void load(b.id==='loadAll');
    }
  }
  function onChange(e) {
    const target=e.target;
    if(target.matches('input[type="checkbox"][data-key]')) {
      toggleKey(target.dataset.key); changeFilters();
    }
  }

  function render(stats) {
    if (!ui) return;
    const f = filterForMode(), active = settings.access!=='all' || activeDateFilter(f);
    ui.summary.textContent=stats.total ? stats.visible.toLocaleString('it-IT')+' di '+stats.total.toLocaleString('it-IT')+' video visibili' : 'In attesa dei video…';
    ui.dot.classList.toggle('on',active);
    ui.launchCount.textContent=stats.total ? stats.visible+'/'+stats.total : '';
    ui.allCount.textContent=stats.total;
    ui.publicCount.textContent=stats.public;
    ui.membersCount.textContent=stats.members;
    for (const b of ui.shadow.querySelectorAll('[data-access]')) b.setAttribute('aria-pressed',String(b.dataset.access===settings.access));
    for (const b of ui.shadow.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed',String(b.dataset.mode===settings.mode));
    ui.periodNote.textContent=settings.mode==='age'
      ? 'Seleziona le fasce da mantenere, oppure usa «Solo» per isolarne una.'
      : 'Gli anni derivati dalle date relative sono stimati: un video può appartenere a due annate possibili. I conteggi possono sovrapporsi.';
    const defs=[...stats.buckets.values()].sort((a,b)=>a.group-b.group || a.order-b.order);
    const signature=JSON.stringify([settings.mode,defs.map(x=>[x.key,x.count])]);
    if(signature!==renderSignature) {
      const focused = ui.shadow.activeElement;
      const focusKey = focused?.dataset?.key || focused?.dataset?.only;
      const focusOnly = !!focused?.dataset?.only;
      const top = ui.body.scrollTop;
      renderSignature=signature;
      const fragment=document.createDocumentFragment();
      if(defs.length===0) {
        const empty=document.createElement('div'); empty.className='empty'; empty.textContent='Nessun video rilevato.'; fragment.append(empty);
      }
      let last=-1;
      const groups=settings.mode==='age'?['Recentissimi','Giorni','Settimane','Mesi','Anni','Altre date']:['Anno solare','Altre date'];
      for(const d of defs) {
        if(d.group!==last) {
          const head=document.createElement('div'); head.className='group-head'; head.textContent=groups[d.group]; fragment.append(head); last=d.group;
        }
        const row=document.createElement('div'); row.className='item';
        const label=document.createElement('label');
        const input=document.createElement('input'); input.type='checkbox'; input.dataset.key=d.key;
        input.checked=membership(f,d.key);
        const name=document.createElement('span'); name.className='name'; name.textContent=d.label;
        const count=document.createElement('span'); count.className='count'; count.textContent=d.count;
        label.append(input,name,count);
        const solo=document.createElement('button'); solo.type='button'; solo.className='solo'; solo.dataset.only=d.key;
        solo.textContent='Solo'; solo.title='Mostra solo '+d.label; solo.setAttribute('aria-label','Mostra solo '+d.label);
        row.append(label,solo); fragment.append(row);
      }
      ui.periodList.replaceChildren(fragment);
      ui.body.scrollTop=top;
      if(focusKey) {
        const candidate=[...ui.periodList.querySelectorAll(focusOnly?'[data-only]':'[data-key]')].find(x=>(focusOnly?x.dataset.only:x.dataset.key)===focusKey);
        candidate?.focus({preventScroll:true});
      }
    } else {
      for(const input of ui.periodList.querySelectorAll('[data-key]')) input.checked=membership(f,input.dataset.key);
    }
    let notice='';
    if(stats.total && !stats.visible) notice='Nessun video corrisponde ai filtri. Cambia la selezione o carica altri video.';
    else if(!stats.total) notice='Se il canale sta ancora caricando, attendi qualche secondo.';
    else if(stats.unknown) notice=stats.unknown+' video senza data rilevata: puoi gestirli con la relativa voce.';
    // Solo testo, senza ricreare il pannello ad ogni mutazione della pagina.
    if(ui.notice.textContent!==notice) {
      ui.notice.textContent=notice; ui.notice.className=notice?'notice':'';
    }
    renderLoad();
  }
  function renderLoad() {
    if(!ui) return;
    ui.loadStatus.textContent=loadMessage;
    ui.loadMore.disabled=!!loadJob || !grid || entries.length===0;
    ui.loadAll.disabled=(!loadJob && (!grid || entries.length===0)) || !!loadJob?.cancelled;
    ui.loadAll.textContent=loadJob?'Interrompi':'Carica tutto';
  }

  // --- Caricamento nativo a blocchi; nessuna richiesta API o chiave ---
  function continuation() {
    if (!grid) return null;
    const list=[...grid.querySelectorAll('ytd-continuation-item-renderer, yt-continuation-item-renderer')].filter(x=>x.isConnected && !x.closest('[hidden]'));
    return list[list.length-1] || null;
  }
  const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
  function jobValid(job) { return loadJob===job && !job.cancelled && route===job.route && routeKey()===job.route; }
  async function load(all) {
    if (loadJob || !grid) return;
    const job={route, cancelled:false, scrollX:window.scrollX,scrollY:window.scrollY, started:performance.now()};
    loadJob=job;
    let batches=0, finalText='';
    try {
      scan();
      const startCount=entries.length;
      while(jobValid(job)) {
        if (performance.now()-job.started>MAX_LOAD_MS || batches>=MAX_BATCHES) {
          finalText='Caricamento in pausa per sicurezza. Puoi riprendere quando vuoi.'; break;
        }
        const before=entries.length;
        const sentinel=continuation();
        if(!sentinel) {
          finalText=batches ? 'Non risultano altri blocchi da caricare.' : 'Non risultano altri blocchi al momento.'; break;
        }
        loadMessage='Caricamento… '+before+' video'+(batches?' · '+batches+' blocchi':'');
        renderLoad();
        let gained=false;
        // Attendi effettivamente i nuovi elementi, non un ritardo fisso.
        for(let attempt=0;attempt<24 && jobValid(job);attempt++) {
          if(attempt===0 || attempt%6===0) {
            const next=continuation();
            if(next) next.scrollIntoView({block:'end',inline:'nearest',behavior:'instant'});
            else window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'});
          }
          await sleep(500);
          if(!jobValid(job)) break;
          if(entries.length>before) {gained=true;break;}
          if(attempt%4===3) scan();
          if(entries.length>before) {gained=true;break;}
        }
        if(!jobValid(job)) break;
        if(!gained) {
          finalText=continuation()?'Nessun nuovo blocco ricevuto. Riprova se necessario.':'Non risultano altri blocchi da caricare.'; break;
        }
        batches++;
        if(!all) {finalText='Caricati '+(entries.length-startCount)+' nuovi video.';break;}
        // Lascia a YouTube il tempo di aggiornare il renderer di continuazione.
        await sleep(350); scan();
        if(!continuation()) {finalText='Fine dei blocchi rilevati · '+entries.length+' video.';break;}
      }
      if(job.cancelled) finalText='Caricamento interrotto.';
    } catch (error) {
      console.warn('[YouTube Filtri]',error);
      finalText='Caricamento non riuscito. Riprova.';
    } finally {
      if(loadJob===job) {
        loadJob=null; loadMessage=finalText;
        if(route===job.route && routeKey()===job.route) {
          scan();
          window.scrollTo({left:job.scrollX,top:job.scrollY,behavior:'instant'});
        } else renderLoad();
      }
    }
  }

  // --- Ciclo di vita: navigazione SPA, hydration ritardata, aggiornamenti ---
  function updateRoute() {
    const next=routeKey();
    if(next===route) return false;
    if(route) persist();
    if(loadJob) {loadJob.cancelled=true;loadJob=null;}
    clearHidden();
    route=next; grid=null; entries=[];
    cache=new WeakMap(); dirty=new WeakSet(); renderSignature='';loadMessage='';
    if(!route) { if(host) host.hidden=true; return true; }
    settings=cleanScope(prefs.scopes[route]);
    ensureUI();
    // Mostra comunque il pannello mentre il nuovo DOM viene creato.
    apply();
    schedule(180);
    return true;
  }

  function schedule(delay=100) {
    if(timer!==null) return;
    // Throttle a finestra fissa: un flusso continuo di mutazioni non può
    // rimandare per sempre la scansione.
    timer=setTimeout(()=>{
      timer=null;
      updateRoute();
      if(route) scan();
    },delay);
  }
  function inGridMutation(record) {
    const target=record.target.nodeType===1 ? record.target : record.target.parentElement;
    if (!target || target===host || target===style) return false;
    if (!grid || !grid.isConnected) return true;
    if(target===grid || grid.contains(target)) {
      const card=target.closest(CARD);
      if(card) dirty.add(card);
      return true;
    }
    // Una griglia può essere sostituita o nascosta durante la navigazione.
    if(target.contains(grid)) return true;
    if(record.type==='childList') for(const node of record.addedNodes) {
      if(node.nodeType===1 && (node.matches?.(GRID) || node.querySelector?.(GRID))) return true;
    }
    return false;
  }

  function kick() {
    updateRoute();
    if(route) {ensureUI();schedule(80);}
  }

  function boot() {
    if(!document.documentElement) return;
    // Prevenzione duplicati se il manager reinietta per errore.
    if(document.getElementById(ID)?.isConnected) return;
    observer=new MutationObserver(records=>{
      if(updateRoute()) return;
      if(!route) return;
      let relevant=false;
      for(const record of records) if(inGridMutation(record)) relevant=true;
      if(relevant) schedule(120);
      if(records.some(r=>r.target===document.documentElement && r.type==='attributes')) theme();
    });
    observer.observe(document.documentElement,{
      childList:true,subtree:true,characterData:true,attributes:true,
      attributeFilter:['class','hidden','aria-hidden','aria-label','title','datetime','href','dark','data-theme','light']
    });
    for(const name of ['yt-navigate-finish','yt-page-data-updated','yt-page-type-changed','yt-navigate-start']) {
      document.addEventListener(name,kick,true);
    }
    window.addEventListener('popstate',kick);
    window.addEventListener('pageshow',kick);
    document.addEventListener('DOMContentLoaded',kick,{once:true});
    // Fallback indipendente dagli eventi privati di YouTube.
    // Evita refresh manuali anche se Polymer/SPA non emette più gli eventi.
    setInterval(()=>{
      updateRoute();
      if(!route) return;
      if(!host?.isConnected || !style?.isConnected) ensureUI();
      if(!grid?.isConnected || !isVisibleGrid(grid) || !entries.length || performance.now()-lastScan>4000) schedule(0);
      theme();
    },800);
    // Aggiorna anche il calendario se l'app resta aperta per molte ore.
    setInterval(()=>{if(route)scan(true);},90000);
    kick();
  }

  if(document.documentElement) boot();
  else {
    const start=new MutationObserver(()=>{
      if(document.documentElement){start.disconnect();boot();}
    });
    start.observe(document,{childList:true});
  }
})();
