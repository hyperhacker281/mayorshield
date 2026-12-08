/* =====================================================================
   Strážce starosty — live demo
   ---------------------------------------------------------------------
   This file turns the real interface (app.js) into a self-contained demo.
   It loads four JSON dumps of an invented Czech town, installs a fake
   `window.fetch` that answers every /api/ call from them, and keeps all
   changes in memory. Nothing is sent anywhere: there is no server, no
   token, no network call. Reload the page and the demo starts again.

   The dumps were taken on 2026-12-08; every date is shifted forward by
   the difference between then and now, so the demo always looks current.
   ===================================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- */
  /* 1. Fixtures                                                       */
  /* ---------------------------------------------------------------- */

  var SCRIPT = document.currentScript;
  var BASE = new URL('./', SCRIPT ? SCRIPT.src : document.baseURI);

  function readJSON(name) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', new URL('data/' + name, BASE).href, false);   // small files, parsed before app.js
    xhr.send(null);
    if (xhr.status >= 200 && xhr.status < 300) return JSON.parse(xhr.responseText);
    throw new Error('demo data missing: data/' + name);
  }

  var DAY = 86400000;
  var TARGET = Date.UTC(2026, 11, 8, 12, 0, 0);          // when the dumps were taken
  var OFFSET = Date.now() - TARGET;                       // move everything to "now"
  var DAY_OFFSET = Math.round(OFFSET / DAY) * DAY;        // whole days only, for dates without a time

  var pad = function (n) { return String(n).length < 2 ? '0' + n : String(n); };

  // One pass, longest pattern first, so a value that has just been shifted
  // is never matched a second time.
  var STAMP = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)|(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})|(\d{4})-(\d{2})-(\d{2})/g;

  function shiftYmd(y, m, d) {
    if (!(y >= 2024 && y <= 2028)) return null;
    var t = Date.UTC(y, m - 1, d) + DAY_OFFSET;
    var x = new Date(t);
    return { d: x.getUTCDate(), m: x.getUTCMonth() + 1, y: x.getUTCFullYear() };
  }

  function shiftString(s) {
    if (typeof s !== 'string' || s.length < 8) return s;
    return s.replace(STAMP, function (all, iso, cd, cm, cy, by, bm, bd) {
      if (iso) {
        var t = Date.parse(/(Z|[+-]\d{2}:\d{2})$/i.test(iso) ? iso : iso + 'Z');
        return isNaN(t) ? all : new Date(t + OFFSET).toISOString();
      }
      if (cd) {
        var a = shiftYmd(+cy, +cm, +cd);
        return a ? a.d + '. ' + a.m + '. ' + a.y : all;
      }
      var b = shiftYmd(+by, +bm, +bd);
      return b ? b.y + '-' + pad(b.m) + '-' + pad(b.d) : all;
    });
  }

  function shift(v) {
    if (typeof v === 'string') return shiftString(v);
    if (Array.isArray(v)) return v.map(shift);
    if (v && typeof v === 'object') {
      var o = {};
      for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = shift(v[k]);
      return o;
    }
    return v;
  }

  var clone = function (v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)); };

  var FIX = {};        // "GET /api/overview" -> payload
  var DETAIL = {};     // "/api/flags/1"      -> payload
  var CONTENT = {};    // "61"               -> {item, actions}
  var MIRROR = null;   // raw /api/mirror dump
  var BROKEN = null;

  try {
    var core = shift(readJSON('core.json'));
    Object.keys(core).forEach(function (k) {
      var m = /^(GET|POST|PATCH|DELETE|PUT)\s+(.*)$/.exec(k);
      if (m) FIX[m[2]] = core[k];
    });
    var details = shift(readJSON('details.json'));
    Object.keys(details).forEach(function (k) { DETAIL[k] = details[k]; });
    CONTENT = shift(readJSON('content.json'));
    MIRROR = shift(readJSON('mirror.json'));
  } catch (e) {
    BROKEN = e.message;
  }

  function fix(path) { return FIX[path] === undefined ? null : clone(FIX[path]); }

  /* ---------------------------------------------------------------- */
  /* 2. Small helpers                                                  */
  /* ---------------------------------------------------------------- */

  var now = function () { return Date.now(); };
  var iso = function (ms) { return new Date(ms).toISOString(); };
  var dayOff = function (days) { return iso(now() + days * DAY); };
  var err = function (msg, status) { var e = new Error(msg); e.status = status || 400; throw e; };

  var J = function (body, status) {
    var code = status || 200;
    var text = JSON.stringify(body === undefined ? null : body);
    return {
      __demo: true, ok: code < 400, status: code, statusText: code < 400 ? 'OK' : 'Error',
      headers: { get: function (k) { return String(k).toLowerCase() === 'content-type' ? 'application/json' : null; } },
      json: function () { return Promise.resolve(JSON.parse(text)); },
      text: function () { return Promise.resolve(text); },
      blob: function () { return Promise.resolve(new Blob([text], { type: 'application/json' })); }
    };
  };

  var B = function (blob) {
    return {
      __demo: true, ok: true, status: 200, statusText: 'OK',
      headers: { get: function (k) { return String(k).toLowerCase() === 'content-type' ? blob.type : null; } },
      blob: function () { return Promise.resolve(blob); },
      json: function () { return Promise.reject(new Error('binary response')); },
      text: function () { return Promise.resolve(''); }
    };
  };

  // A real (tiny) PDF, so "download the proof file" behaves like the real thing.
  function pdfBlob(title, lines) {
    var esc = function (s) {
      return String(s)
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[\\()]/g, function (m) { return '\\' + m; })
        .replace(/[^\x20-\x7e]/g, ' ');
    };
    var wrap = function (line) {
      var out = [], cur = '';
      String(line).split(/\s+/).forEach(function (w) {
        if ((cur + ' ' + w).trim().length > 88) { out.push(cur.trim()); cur = w; }
        else cur += ' ' + w;
      });
      if (cur.trim()) out.push(cur.trim());
      return out.length ? out : [''];
    };
    var body = ['BT', '/F1 15 Tf', '50 800 Td', '20 TL', '(' + esc(title) + ') Tj', 'T*', '/F1 10 Tf', '14 TL'];
    lines.forEach(function (l) {
      if (l === '') { body.push('T*'); return; }
      wrap(l).forEach(function (w) { body.push('(' + esc(w) + ') Tj', 'T*'); });
    });
    body.push('ET');
    var content = body.join('\n');
    var objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
      '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
    ];
    var out = '%PDF-1.4\n', offsets = [];
    objs.forEach(function (o, i) {
      offsets.push(out.length);
      out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n';
    });
    var xref = out.length;
    out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
    offsets.forEach(function (o) { out += ('0000000000' + o).slice(-10) + ' 00000 n \n'; });
    out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    var bytes = new Uint8Array(out.length);
    for (var i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return new Blob([bytes], { type: 'application/pdf' });
  }

  /* ---------------------------------------------------------------- */
  /* 3. The mutable state behind the demo                              */
  /* ---------------------------------------------------------------- */

  // The real app shows an Apify card only once a token is saved. In the demo one
  // is "already saved" so every scraper-backed screen is usable; the prices are
  // the real ones, the spend is zero because nothing is ever fetched.
  function demoScraper() {
    return {
      can_store_keys: true,
      limits: { posts_per_run: 1500, comments_per_run: 3000 },
      connection: {
        status: 'ok',
        account: 'ukazka-demo',
        key_ends_with: 'demo',
        spent_this_month_usd: 0,
        monthly_budget_usd: 5,
        used_this_month: 0,
        prices_usd: { post: 0.0023, comment: 0.0023, start: 0.0004 },
        permission_confirmed_at: shiftString('2026-11-02T09:00:00Z'),
        last_error: null
      }
    };
  }

  var DB = {
    me: fix('/api/auth/me'),
    overview: fix('/api/overview'),
    sources: fix('/api/sources') || [],
    flags: (fix('/api/flags?status=all&limit=100') || { items: [] }).items,
    feed: (fix('/api/feed?limit=40') || { items: [] }).items,
    claimGroups: ((fix('/api/claim-groups?status=all') || {}).items || []),
    reviews: fix('/api/account-reviews') || [],
    evidence: fix('/api/evidence') || [],
    alerts: fix('/api/alerts') || [],
    calendar: fix('/api/calendar') || [],
    users: fix('/api/users') || [],
    kb: fix('/api/kb/documents') || [],
    sites: fix('/api/official-sites') || [],
    people: fix('/api/protected-people') || [],
    connections: fix('/api/connections') || { can_store_keys: true, items: [] },
    scraper: demoScraper(),
    suggested: fix('/api/authors/suggested') || [],
    masking: fix('/api/privacy/masking') || { on: true, can_change: true, allowed_by_server: true },
    audit: (fix('/api/audit?limit=200') || { total: 0, items: [] }),
    dataRange: fix('/api/data-range') || { earliest: null, latest: null },
    settingsStatus: fix('/api/settings/status'),
    catalog: fix('/api/sources/mock-catalog') || [],
    facebook: fix('/api/facebook/status') || {},
    expenses: fix('/api/expenses'),
    rumours: fix('/api/rumours?days=90') || { days: 90, claims: [] },
    community: fix('/api/community?days=90'),
    insights: null,
    trends: null,
    nextId: 900
  };

  Object.keys(FIX).forEach(function (k) {
    if (/^\/api\/insights/.test(k)) DB.insights = clone(FIX[k]);
    if (/^\/api\/trends/.test(k)) DB.trends = clone(FIX[k]);
  });

  DB.people.forEach(function (p) { p.consent = p.consent || null; });

  // A few invented stand-in names have a "real" name behind them, for the
  // reveal action (mayor only, with a reason, written to the audit log).
  var REAL_NAMES = {
    38: 'Zuzana Němcová', 43: 'Lucie Králová', 49: 'Jana Konečná', 56: 'Kateřina Dvořáková',
    57: 'Jakub Vaněk', 30: 'Lucie Čermáková', 58: 'Veronika Fialová', 5: 'Dana Růžičková'
  };

  /* ---------------------------------------------------------------- */
  /* 4. One catalogue of every post and comment we know about          */
  /* ---------------------------------------------------------------- */

  var CAT = new Map();

  function normItem(it, extra) {
    if (!it || typeof it !== 'object') return null;
    var o = extra ? Object.assign({}, it, extra) : it;
    o.id = Number(o.id);
    if (!o.author || !o.author.label) o.author = Object.assign({ id: 0, label: 'Neznámý účet' }, o.author || {});
    if (!o.source || !o.source.name) o.source = Object.assign({ id: 0, name: 'Facebook', kind: 'page' }, o.source || {});
    if (!o.kind) o.kind = o.parent_id ? 'comment' : 'post';
    if (!Array.isArray(o.flags)) o.flags = [];
    if (!Array.isArray(o.claims)) o.claims = [];
    if (!o.analysis_status) o.analysis_status = o.analysis ? 'done' : 'skipped';
    return o;
  }

  function learn(it, extra) {
    var o = normItem(it, extra);
    if (!o || !o.id) return null;
    var prev = CAT.get(o.id);
    var next = prev ? Object.assign({}, prev, o) : o;
    next.id = o.id;
    CAT.set(o.id, next);
    return next;
  }

  // 1. mirror: the fullest copy of posts and comments
  if (MIRROR && Array.isArray(MIRROR.groups)) {
    MIRROR.groups.forEach(function (g) {
      (g.posts || []).forEach(function (p) {
        var pc = clone(p);
        delete pc.comments;
        learn(pc);
        (p.comments || []).forEach(function (c) { learn(c); });
      });
    });
  }
  // 2. content.json: hand-written English, claims, permalinks
  Object.keys(CONTENT).forEach(function (k) { if (CONTENT[k] && CONTENT[k].item) learn(CONTENT[k].item); });
  // 3. the flat feed: analysis objects
  DB.feed.forEach(function (it) { learn(it); });
  // 4. every flag carries the whole item it points at
  DB.flags.forEach(function (f) {
    if (f.content) {
      var flags = Array.isArray(f.content.flags) ? f.content.flags.slice() : [];
      if (!flags.some(function (x) { return x.id === f.id; })) flags.push(f);
      learn(f.content, { flags: flags });
    }
  });
  // 5. the flag detail view knows the analysis even when the item does not
  DB.flags.forEach(function (f) {
    var d = DETAIL['/api/flags/' + f.id];
    var it = CAT.get(Number(f.content_id));
    if (d && d.analysis && it && !it.analysis) it.analysis = clone(d.analysis);
  });

  // attach the live flags by content id, so verdicts made in one place show everywhere
  function attachFlags() {
    CAT.forEach(function (it) { it.flags = []; });
    DB.flags.forEach(function (f) {
      var it = CAT.get(Number(f.content_id));
      if (!it) return;
      var copy = clone(f);
      delete copy.content;
      it.flags.push(copy);
    });
  }
  attachFlags();

  function itemById(id) { return CAT.get(Number(id)) || null; }

  function threadFor(it) {
    var root = Number(it.root_post_id || it.id);
    var out = [];
    CAT.forEach(function (other) {
      var r = Number(other.root_post_id || other.id);
      if (r === root) out.push(other);
    });
    if (!out.length) out = [it];
    out.sort(function (a, b) { return Date.parse(a.posted_at) - Date.parse(b.posted_at); });
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* 5. Act 106 — requests for information                             */
  /* ---------------------------------------------------------------- */
  // A small, coherent set of requests so every screen of the Act 106 part
  // has something real to show. All of it is invented.

  function daysLeft(deadline) {
    return Math.ceil((Date.parse(deadline) - now()) / DAY);
  }

  var A = {
    settings: {
      auto_send: false,
      auto_send_min_confidence: 0.9,
      send_enabled: true,
      signature: 'S pozdravem\nMgr. Marie Dvořáková\nstarostka obce Smyšlenkov',
      batch_min_requests: 3,
      batch_days: 14
    },
    mailboxes: [{
      id: 1, label: 'Podatelna obce', address: 'podatelna@smyslenkov.example', status: 'ok',
      last_checked_at: iso(now() - 12 * 60000), last_error: null,
      imap_host: 'imap.seznam.cz', imap_port: 993, imap_folder: 'INBOX',
      smtp_host: 'smtp.seznam.cz', smtp_port: 465
    }],
    emails: [],
    requests: [],
    batches: [],
    misuse: null
  };

  var bodyR1 = [
    'Dobrý den,',
    '',
    'podle zákona č. 106/1999 Sb., o svobodném přístupu k informacím, Vás žádám o následující informace:',
    '',
    '1) Jaká byla celková cena dětského hřiště u školy v ulici Na Kopci?',
    '2) Která firma hřiště stavěla a na základě jaké smlouvy?',
    '3) Kolik stála údržba hřiště v roce 2025?',
    '',
    'Prosím o zaslání v elektronické podobě.',
    '',
    'S pozdravem',
    'Ing. Pavel Novák'
  ].join('\n');

  var bodyR2 = [
    'Dobrý den,',
    '',
    'žádám o kopii smlouvy s firmou Smyšlenkov Servis s.r.o. na úklid veřejných prostranství.',
    'Pokud smlouvu nevydáte, očekávám odůvodnění podle § 14.',
    '',
    'Pavel Novák'
  ].join('\n');

  var bodyR3 = [
    'Dobrý den,',
    '',
    'žádám o informaci, kolik obec zaplatila za vánoční osvětlení v roce 2025.',
    '',
    'Děkuji.',
    'Jana Konečná'
  ].join('\n');

  var bodyR4 = [
    'Dobrý den,',
    '',
    'žádám o seznam všech obyvatel ulice Na Kopci včetně dat narození a telefonních čísel,',
    'aby si sousedé mohli založit společný chat.',
    '',
    'Děkuji.',
    'Petr Dvořák'
  ].join('\n');

  var mailBodyText = function (s) { return s; };

  A.emails = [
    {
      id: 501, category: 'info_request', pile: 'today', request_id: 1,
      from_name: 'Ing. Pavel Novák', from_email: 'pavel.novak@example.test',
      subject: 'Žádost o informace – dětské hřiště Na Kopci',
      received_at: iso(now() - 3 * 3600000),
      summary: 'Three questions about the price of the playground, the builder and last year\'s maintenance.',
      reason: 'Contains the words "podle zákona č. 106/1999 Sb." and asks for documents.',
      markers: [], body: bodyR1
    },
    {
      id: 502, category: 'spam', pile: 'can_wait', request_id: null,
      from_name: 'Výhodná nabídka', from_email: 'nabidka@example.test',
      subject: 'Zvýšte návštěvnost webu obce o 400 %',
      received_at: iso(now() - 26 * 3600000),
      summary: 'An advert for websites and SEO. Nothing to answer.',
      reason: 'Bulk mail with an unsubscribe footer and no question.',
      markers: [], body: 'Dobrý den, nabízíme tvorbu webu a SEO. Odhlásit se můžete zde.'
    },
    {
      id: 503, category: 'info_request', pile: 'this_week', request_id: 2,
      from_name: 'Pavel Novák', from_email: 'pavel.novak@example.test',
      subject: 'Žádost o smlouvu – úklid veřejných prostranství',
      received_at: iso(now() - 2 * DAY - 4 * 3600000),
      summary: 'Asks for a copy of the cleaning contract and quotes § 14 if it is refused.',
      reason: 'A formal request under Act 106 with a refusal clause quoted.',
      markers: ['threat'], body: bodyR2
    },
    {
      id: 504, category: 'follow_up', pile: 'done', request_id: 3,
      from_name: 'Jana Konečná', from_email: 'jana.konecna@example.test',
      subject: 'Re: Vánoční osvětlení 2025',
      received_at: iso(now() - 5 * DAY),
      summary: 'Thanks for the answer and asks nothing more.',
      reason: 'A reply in an existing thread; the request is answered.',
      markers: [], body: 'Děkuji za odpověď, to mi stačí. Hezký den.'
    },
    {
      id: 505, category: 'other', pile: 'can_wait', request_id: null,
      from_name: 'Spolek Smyšlenkováci sobě', from_email: 'spolek@example.test',
      subject: 'Pozvání na sousedské posezení',
      received_at: iso(now() - 3 * DAY),
      summary: 'An invitation to a neighbourhood gathering on the square.',
      reason: 'Personal mail, no request for information.',
      markers: [], body: 'Zveme Vás na posezení na náměstí v sobotu od 15 hodin.'
    },
    {
      id: 506, category: 'info_request', pile: 'today', request_id: 4,
      from_name: 'Petr Dvořák', from_email: 'petr.dvorak@example.test',
      subject: 'Žádost o seznam obyvatel ulice Na Kopci',
      received_at: iso(now() - 6 * 3600000),
      summary: 'Asks for a list of residents with dates of birth and phone numbers.',
      reason: 'A request under Act 106 that asks for personal data of other people.',
      markers: ['personal_data'], body: bodyR4
    },
    {
      id: 507, category: 'info_request', pile: 'this_week', request_id: 5,
      from_name: 'Redakce Smyšlenkovského zpravodaje', from_email: 'redakce@example.test',
      subject: 'Žádost o rozpočet na rok 2027',
      received_at: iso(now() - 1 * DAY),
      summary: 'Asks for the draft budget for next year.',
      reason: 'Formal request under Act 106.',
      markers: [], body: 'Prosím o zaslání návrhu rozpočtu na rok 2027 v elektronické podobě.'
    },
    {
      id: 508, category: 'info_request', pile: 'this_week', request_id: 6,
      from_name: 'Redakce Smyšlenkovského zpravodaje', from_email: 'redakce@example.test',
      subject: 'Žádost o počet zaměstnanců obecního úřadu',
      received_at: iso(now() - 1 * DAY - 3600000),
      summary: 'Asks how many people work at the municipal office.',
      reason: 'Formal request under Act 106, same sender as two other mails this week.',
      markers: [], body: 'Prosím o informaci, kolik lidí pracuje na obecním úřadě.'
    },
    {
      id: 509, category: 'info_request', pile: 'this_week', request_id: 7,
      from_name: 'Redakce Smyšlenkovského zpravodaje', from_email: 'redakce@example.test',
      subject: 'Žádost o seznam veřejných zakázek za rok 2026',
      received_at: iso(now() - 1 * DAY - 7200000),
      summary: 'Asks for the list of public contracts awarded this year.',
      reason: 'Formal request under Act 106, the third from this sender in two days.',
      markers: [], body: 'Prosím o seznam veřejných zakázek za rok 2026.'
    }
  ];

  function spansOf(body, phrase, label) {
    if (!phrase) return [];
    var i = body.indexOf(phrase);
    return i < 0 ? [] : [{ start: i, end: i + phrase.length, label: label }];
  }

  var q = function (o) { return o; };

  A.requests = [
    {
      id: 1, reference: '106/2026/0042', status: 'in_progress', priority: 'high',
      requester_name: 'Ing. Pavel Novák', requester_email: 'pavel.novak@example.test',
      subject: 'Žádost o informace – dětské hřiště Na Kopci',
      received_on: dayOff(-3), answer_deadline: dayOff(8), misuse_window_ends: dayOff(2),
      batch_id: null, email_id: 501,
      question_list: [
        {
          id: 11, number: 1, finding: 'sourced', confidence: 0.96, answer_status: 'approved',
          uses_private: false,
          text: 'Jaká byla celková cena dětského hřiště u školy v ulici Na Kopci?',
          answer: 'Celková cena dětského hřiště byla 1 248 000 Kč včetně DPH. Vyplývá to z usnesení zastupitelstva č. 14/2026 a z faktury zveřejněné na úřední desce.',
          sources: [{ title: 'Usnesení zastupitelstva č. 14/2026', url: 'https://smyslenkov.example/uredni-deska' }],
          matches: [{ id: 1, status: 'confirmed', title: 'Žádost 106/2025/0017 – hřiště', kind: 'answer', similarity: 0.94, excerpt: 'Cena hřiště 1 248 000 Kč včetně DPH.' }]
        },
        {
          id: 12, number: 2, finding: 'sourced', confidence: 0.93, answer_status: 'approved',
          uses_private: false,
          text: 'Která firma hřiště stavěla a na základě jaké smlouvy?',
          answer: 'Hřiště stavěla firma Hřiště.cz s.r.o. na základě smlouvy o dílo č. 2026/031, která je zveřejněna v registru smluv.',
          sources: [{ title: 'Smlouva o dílo 2026/031', url: 'https://smyslenkov.example/smlouvy' }],
          matches: [{ id: 2, status: 'confirmed', title: 'Smlouva o dílo 2026/031', kind: 'document', similarity: 0.89, excerpt: 'Zhotovitel: Hřiště.cz s.r.o.' }]
        },
        {
          id: 13, number: 3, finding: 'new', confidence: 0.0, answer_status: 'open',
          uses_private: false,
          text: 'Kolik stála údržba hřiště v roce 2025?',
          answer: '',
          sources: [],
          matches: [{ id: 3, status: 'suggested', title: 'Rozpočet obce 2025', kind: 'document', similarity: 0.51, excerpt: 'Paragraf 3419 – sportovní zařízení v majetku obce…' }]
        }
      ],
      drafts: [{
        id: 901, request_id: 1, status: 'draft', sent_at: null, auto: false, kind: 'reply',
        confidence: 0.82, blockers: ['Otázka 3: nikdo se na ni dříve neptal a žádný zdroj ji nezodpovídá.'],
        error: null, to_email: 'pavel.novak@example.test',
        subject: 'Re: Žádost o informace – dětské hřiště Na Kopci',
        body: 'Dobrý den,\n\nk Vaší žádosti ze dne ' + new Date(Date.now() - 3 * DAY).toLocaleDateString('cs-CZ') + ' sděluji:\n\n1) Celková cena dětského hřiště byla 1 248 000 Kč včetně DPH.\n2) Hřiště stavěla firma Hřiště.cz s.r.o. na základě smlouvy o dílo č. 2026/031.\n3) K otázce údržby doplníme informaci do tří pracovních dnů.\n\nS pozdravem\nMgr. Marie Dvořáková\nstarostka obce Smyšlenkov'
      }],
      worklog: [{ minutes: 25, task: 'Přečtení žádosti a rozdělení na otázky', created_at: iso(now() - 2 * DAY) }]
    },
    {
      id: 2, reference: '106/2026/0041', status: 'received', priority: 'high',
      requester_name: 'Pavel Novák', requester_email: 'pavel.novak@example.test',
      subject: 'Žádost o smlouvu – úklid veřejných prostranství',
      received_on: dayOff(-2), answer_deadline: dayOff(12), misuse_window_ends: null,
      batch_id: null, email_id: 503,
      question_list: [{
        id: 21, number: 1, finding: 'sourced', confidence: 0.97, answer_status: 'approved', uses_private: false,
        text: 'Žádám o kopii smlouvy s firmou Smyšlenkov Servis s.r.o. na úklid veřejných prostranství.',
        answer: 'Smlouva č. 2025/014 s firmou Smyšlenkov Servis s.r.o. je zveřejněna v registru smluv a přikládáme ji v příloze.',
        sources: [{ title: 'Smlouva 2025/014', url: 'https://smyslenkov.example/smlouvy' }],
        matches: [{ id: 4, status: 'confirmed', title: 'Smlouva 2025/014', kind: 'document', similarity: 0.92, excerpt: 'Předmět: úklid veřejných prostranství.' }]
      }],
      drafts: [{
        id: 902, request_id: 2, status: 'draft', sent_at: null, auto: false, kind: 'reply',
        confidence: 0.97, blockers: ['E-mail obsahuje výhrůžku. Odpověď musí odeslat člověk.'],
        error: null, to_email: 'pavel.novak@example.test',
        subject: 'Re: Žádost o smlouvu – úklid veřejných prostranství',
        body: 'Dobrý den,\n\nsmlouvu č. 2025/014 přikládáme. Je také zveřejněna v registru smluv.\n\nS pozdravem\nMgr. Marie Dvořáková'
      }],
      worklog: []
    },
    {
      id: 3, reference: '106/2026/0038', status: 'answered', priority: 'normal',
      requester_name: 'Jana Konečná', requester_email: 'jana.konecna@example.test',
      subject: 'Žádost o informaci – vánoční osvětlení 2025',
      received_on: dayOff(-9), answer_deadline: dayOff(2), misuse_window_ends: null,
      batch_id: null, email_id: 504,
      question_list: [{
        id: 31, number: 1, finding: 'sourced', confidence: 0.95, answer_status: 'approved', uses_private: false,
        text: 'Kolik obec zaplatila za vánoční osvětlení v roce 2025?',
        answer: 'Za vánoční osvětlení v roce 2025 obec zaplatila 86 400 Kč včetně DPH.',
        sources: [{ title: 'Rozpočet obce 2025', url: 'https://smyslenkov.example/rozpocet' }],
        matches: []
      }],
      drafts: [{
        id: 903, request_id: 3, status: 'sent', sent_at: iso(now() - 6 * DAY), auto: true, kind: 'reply',
        confidence: 0.95, blockers: [], error: null, to_email: 'jana.konecna@example.test',
        subject: 'Re: Žádost o informaci – vánoční osvětlení 2025',
        body: 'Dobrý den,\n\nza vánoční osvětlení v roce 2025 obec zaplatila 86 400 Kč včetně DPH.\n\nS pozdravem\nMgr. Marie Dvořáková'
      }],
      worklog: []
    },
    {
      id: 4, reference: '106/2026/0035', status: 'refused', priority: 'normal',
      requester_name: 'Petr Dvořák', requester_email: 'petr.dvorak@example.test',
      subject: 'Žádost o seznam obyvatel ulice Na Kopci',
      received_on: dayOff(-14), answer_deadline: dayOff(-2), misuse_window_ends: null,
      batch_id: null, email_id: 506,
      question_list: [{
        id: 41, number: 1, finding: 'protected', confidence: 0.99, answer_status: 'approved', uses_private: true,
        text: 'Žádám o seznam všech obyvatel ulice Na Kopci včetně dat narození a telefonních čísel.',
        answer: 'Informace se podle § 8a zákona č. 106/1999 Sb. neposkytuje, protože by zveřejnila osobní údaje jiných lidí bez jejich souhlasu.',
        sources: [{ title: 'Zákon č. 106/1999 Sb., § 8a', url: null }],
        matches: []
      }],
      drafts: [{
        id: 904, request_id: 4, status: 'sent', sent_at: iso(now() - 12 * DAY), auto: false, kind: 'reply',
        confidence: 0.99, blockers: [], error: null, to_email: 'petr.dvorak@example.test',
        subject: 'Re: Žádost o seznam obyvatel ulice Na Kopci',
        body: 'Dobrý den,\n\ninformace se podle § 8a zákona č. 106/1999 Sb. neposkytuje. Osobní údaje jiných lidí nelze vydat bez jejich souhlasu.\n\nS pozdravem\nMgr. Marie Dvořáková'
      }],
      worklog: []
    },
    {
      id: 5, reference: '106/2026/0044', status: 'received', priority: 'normal',
      requester_name: 'Redakce Smyšlenkovského zpravodaje', requester_email: 'redakce@example.test',
      subject: 'Žádost o rozpočet na rok 2027',
      received_on: dayOff(-1), answer_deadline: dayOff(14), misuse_window_ends: null,
      batch_id: 1, email_id: 507,
      question_list: [{
        id: 51, number: 1, finding: 'sourced', confidence: 0.9, answer_status: 'approved', uses_private: false,
        text: 'Prosím o zaslání návrhu rozpočtu na rok 2027.',
        answer: 'Návrh rozpočtu na rok 2027 je zveřejněn na úřední desce obce.',
        sources: [{ title: 'Úřední deska', url: 'https://smyslenkov.example/uredni-deska' }], matches: []
      }],
      drafts: [], worklog: []
    },
    {
      id: 6, reference: '106/2026/0045', status: 'received', priority: 'normal',
      requester_name: 'Redakce Smyšlenkovského zpravodaje', requester_email: 'redakce@example.test',
      subject: 'Žádost o počet zaměstnanců obecního úřadu',
      received_on: dayOff(-1), answer_deadline: dayOff(14), misuse_window_ends: null,
      batch_id: 1, email_id: 508,
      question_list: [{
        id: 61, number: 1, finding: 'new', confidence: 0.0, answer_status: 'open', uses_private: false,
        text: 'Prosím o informaci, kolik lidí pracuje na obecním úřadě.',
        answer: '', sources: [], matches: []
      }],
      drafts: [], worklog: []
    },
    {
      id: 7, reference: '106/2026/0046', status: 'received', priority: 'normal',
      requester_name: 'Redakce Smyšlenkovského zpravodaje', requester_email: 'redakce@example.test',
      subject: 'Žádost o seznam veřejných zakázek za rok 2026',
      received_on: dayOff(-1), answer_deadline: dayOff(14), misuse_window_ends: null,
      batch_id: 1, email_id: 509,
      question_list: [{
        id: 71, number: 1, finding: 'sourced', confidence: 0.88, answer_status: 'approved', uses_private: false,
        text: 'Prosím o seznam veřejných zakázek za rok 2026.',
        answer: 'Seznam veřejných zakázek za rok 2026 je zveřejněn v profilu zadavatele.',
        sources: [{ title: 'Profil zadavatele', url: 'https://smyslenkov.example/zakazky' }], matches: []
      }],
      drafts: [], worklog: []
    }
  ];

  A.batches = [{
    id: 1, requester_email: 'redakce@example.test',
    reason: 'Tři žádosti od jednoho odesílatele během dvou dnů. Odpovídají se jedním e-mailem, nikdy se kvůli tomu neodmítají.',
    request_ids: [5, 6, 7],
    draft: {
      id: 905, status: 'draft', confidence: 0.86, auto: false,
      blockers: ['Otázka 6/1: nikdo se na ni dříve neptal.'],
      to_email: 'redakce@example.test',
      subject: 'Re: Vaše tři žádosti podle zákona 106/1999 Sb.',
      body: 'Dobrý den,\n\nodpovídáme na Vaše tři žádosti jedním e-mailem.\n\n1) Návrh rozpočtu na rok 2027 je zveřejněn na úřední desce.\n2) Seznam veřejných zakázek za rok 2026 je v profilu zadavatele.\n3) Počet zaměstnanců úřadu doplníme do tří pracovních dnů.\n\nS pozdravem\nMgr. Marie Dvořáková'
    }
  }];

  A.misuse = {
    notice: 'Žádost opakuje otázky, které už byly zodpovězeny, a žádá dokument, který neexistuje. Podle § 11a lze žadateli odpovědět, že se jedná o zneužití práva na informace.',
    can_refuse: true,
    window_ends: dayOff(2),
    days_left: 2,
    markers_note: 'Systém označil opakování otázek. O zneužití práva rozhoduje člověk, nikdy ne samočinně.',
    indicators: [
      {
        id: 1, side: 'for', legal_basis: '§ 11a odst. 2 písm. a)',
        text: 'Žadatel se na tutéž věc ptal již 12. 11. 2026 a odpověď dostal.',
        source_excerpt: 'Žádost 106/2025/0017, otázka 1: „Jaká byla cena hřiště?“ — zodpovězeno 20. 11. 2026.',
        status: 'open'
      },
      {
        id: 2, side: 'for', legal_basis: '§ 11a odst. 2 písm. b)',
        text: 'Žádost se týká dokumentu, který obec nikdy neměla a mít nemohla.',
        source_excerpt: 'Obec nevede evidenci údržby jednotlivých herních prvků.',
        status: 'open'
      },
      {
        id: 3, side: 'against', legal_basis: '§ 11a odst. 4',
        text: 'Žadatel je novinář a ptá se na věc veřejného zájmu; opakování samo o sobě nestačí.',
        source_excerpt: 'Redakce Smyšlenkovského zpravodaje, žádost 106/2026/0044.',
        status: 'open'
      }
    ],
    alternatives: [
      { title: 'Odpovědět na otázku 2 a 3, odložit jen otázku 1', legal_basis: '§ 11a odst. 3', text: 'Informace se poskytují vždy, když je to možné; zneužití práva lze namítnout jen k té části, která se opakuje.' },
      { title: 'Požádat o upřesnění', legal_basis: '§ 14 odst. 5 písm. a)', text: 'Pokud je žádost nesrozumitelná, obec vyzve žadatele k upřesnění ve lhůtě 7 dnů.' }
    ],
    law: [
      { legal_basis: '§ 11a odst. 2', text: 'Obec může odmítnout žádost, pokud žadatel zneužívá právo na informace.' },
      { legal_basis: '§ 11a odst. 4', text: 'K opakované žádosti se nepřihlíží, pokud se nezměnily okolnosti.' },
      { legal_basis: '§ 14 odst. 5', text: 'Není-li žádost srozumitelná, vyzve obec žadatele k upřesnění.' }
    ],
    decision: null
  };

  function requestById(id) { return A.requests.filter(function (r) { return r.id === Number(id); })[0] || null; }
  function batchOf(id) { return A.batches.filter(function (b) { return b.id === Number(id); })[0] || null; }

  function requestRow(r) {
    var openQ = r.question_list.filter(function (x) { return x.finding === 'new'; }).length;
    return {
      id: r.id, reference: r.reference, status: r.status, priority: r.priority,
      requester_name: r.requester_name, requester_email: r.requester_email, subject: r.subject,
      new_questions: openQ, batch_id: r.batch_id,
      answer_deadline: r.answer_deadline, days_left: daysLeft(r.answer_deadline),
      answered: r.question_list.filter(function (x) { return x.answer_status === 'approved' && x.answer; }).length,
      questions: r.question_list.length,
      confidence: r.drafts.length ? r.drafts[0].confidence : null
    };
  }

  function pileCounts() {
    var out = { today: 0, this_week: 0, can_wait: 0, done: 0 };
    A.emails.forEach(function (e) { if (out[e.pile] !== undefined) out[e.pile] += 1; });
    return out;
  }

  function a106Overview() {
    var open = A.requests.filter(function (r) { return r.status === 'received' || r.status === 'in_progress' || r.status === 'clarify'; });
    var overdue = open.filter(function (r) { return daysLeft(r.answer_deadline) < 0; }).length;
    var soon = open.filter(function (r) { var d = daysLeft(r.answer_deadline); return d >= 0 && d <= 3; }).length;
    var newQ = A.requests.reduce(function (n, r) {
      return n + r.question_list.filter(function (x) { return x.finding === 'new'; }).length;
    }, 0);
    var draftsWaiting = 0, autoSent = 0;
    A.requests.forEach(function (r) {
      r.drafts.forEach(function (d) {
        if (d.status === 'draft') draftsWaiting += 1;
        if (d.status === 'sent' && d.auto) autoSent += 1;
      });
    });
    return {
      mailboxes: A.mailboxes.length,
      overdue: overdue, due_in_3_days: soon,
      new_questions: newQ, drafts_waiting: draftsWaiting,
      batches_open: A.batches.filter(function (b) { return b.draft && b.draft.status === 'draft'; }).length,
      auto_sent: autoSent,
      open_requests: open.length,
      piles: pileCounts(),
      settings: clone(A.settings)
    };
  }

  function misusePayload() {
    return clone(Object.assign({}, A.misuse, { days_left: daysLeft(A.misuse.window_ends) }));
  }

  /* ---------------------------------------------------------------- */
  /* 6. Suspicious accounts (the profile reader)                        */
  /* ---------------------------------------------------------------- */

  var SCANS = [
    {
      id: 1, name: 'Tomáš Jelínek', author_id: 53, status: 'ok', schedule: 'weekly',
      profile_url: 'https://facebook.example/profile/tomas-jelinek',
      last_run_at: iso(now() - 2 * DAY), next_run_at: iso(now() + 5 * DAY), error: null, estimate_usd: 0.62,
      insight: {
        activity: 'active', per_week: 6, last_post: iso(now() - 3 * DAY), posts: 31,
        avg_reactions: 14, hostile_posts: 9, by: 'ai',
        categories: { personal_insult: 4, false_or_repeated_claim: 3, rude_political: 2 },
        topics: ['hřiště', 'rozpočet', 'úklid'],
        summary: 'Writes mostly about the playground and the budget. Most posts are critical but factual; nine are personal attacks on the mayor.',
        behaviour: 'Argues in long threads, rarely comments on other people\'s posts.',
        false_claims: [
          { claim: 'Hřiště stálo tři miliony.', about: 'Cena hřiště', why: 'Usnesení 14/2026 uvádí 1 248 000 Kč.', url: 'https://smyslenkov.example/uredni-deska' }
        ],
        links: [{ url: 'https://zpravy.example/smyslenkov-hriste', times: 4 }]
      },
      posts: [
        { posted_at: iso(now() - 3 * DAY), reactions: 22, comments: 9, url: 'https://facebook.example/profile/tomas-jelinek', text: 'Hřiště za tři miliony a ještě na něm teče.' },
        { posted_at: iso(now() - 9 * DAY), reactions: 8, comments: 3, url: null, text: 'Rozpočet je opsaný z loňska, jen se přehodily kolonky.' }
      ]
    },
    {
      id: 2, name: 'Veronika Fialová', author_id: 58, status: 'ok', schedule: 'manual',
      profile_url: 'https://facebook.example/profile/veronika-fialova',
      last_run_at: iso(now() - 11 * DAY), next_run_at: null, error: null, estimate_usd: 0.30,
      insight: {
        activity: 'occasional', per_week: 1, last_post: iso(now() - 16 * DAY), posts: 6,
        avg_reactions: 4, hostile_posts: 3, by: 'rules',
        categories: { personal_insult: 3 },
        topics: ['osvětlení', 'knihovna'],
        summary: 'Posts rarely. Three of six posts are insults aimed at the mayor.',
        behaviour: 'Comments more than posts; almost always in the same two groups.',
        links: []
      },
      posts: [
        { posted_at: iso(now() - 16 * DAY), reactions: 3, comments: 7, url: null, text: 'Ta paní starostka snad ani neumí číst, co jí lidi píšou.' }
      ]
    },
    {
      id: 3, name: 'Účet bez historie', author_id: null, status: 'none', schedule: 'weekly',
      profile_url: 'https://facebook.example/profile/novy-ucet-2026',
      last_run_at: null, next_run_at: iso(now() + 3 * DAY), error: null, estimate_usd: 1.00,
      insight: null, posts: []
    }
  ];

  /* ---------------------------------------------------------------- */
  /* 7. Routes                                                         */
  /* ---------------------------------------------------------------- */

  var routes = [];
  var MIS = [];
  var ERRORS = [];
  window.__demoMiss = MIS;
  window.__demoErrors = ERRORS;
  window.__demoState = DB;

  function route(method, re, fn) { routes.push([method, re, fn]); }

  function auth() {
    if (!DB.me) err('Not signed in', 401);
    return DB.me;
  }

  function recomputeOverview() {
    var o = clone(DB.overview);
    var flags = DB.flags, open = flags.filter(function (f) { return f.status === 'open'; });
    var by = function (s) { return flags.filter(function (f) { return f.status === s; }).length; };
    o.flags = Object.assign({}, o.flags, {
      open: open.length, confirmed: by('confirmed'), escalated: by('escalated'), dismissed: by('dismissed')
    });
    var tiers = {}, types = {};
    open.forEach(function (f) {
      tiers[f.tier] = (tiers[f.tier] || 0) + 1;
      types[f.flag_type] = (types[f.flag_type] || 0) + 1;
    });
    o.flags.open_by_tier = tiers;
    o.flags.open_by_type = types;
    var catsOpen = {}, catsAll = {};
    flags.forEach(function (f) {
      catsAll[f.category] = (catsAll[f.category] || 0) + 1;
      if (f.status === 'open') catsOpen[f.category] = (catsOpen[f.category] || 0) + 1;
    });
    o.categories = Object.assign({}, o.categories, { open: catsOpen, all: catsAll });
    o.categories.urgent_open = open.filter(function (f) { return f.urgent; }).length;
    o.claim_groups_open = DB.claimGroups.filter(function (g) { return g.status === 'open'; }).length;
    o.alerts_open = DB.alerts.filter(function (a) { return a.status === 'open'; }).length;
    o.account_reviews_open = DB.reviews.filter(function (r) { return r.status === 'open'; }).length;
    o.sources = DB.sources.length;
    return o;
  }

  function settingsStatus() {
    var st = clone(DB.settingsStatus);
    var m = st.monitoring;
    m.sources = DB.sources.map(function (s) {
      return { id: s.id, name: s.name, kind: s.kind, official: s.is_official, mode: s.access_mode,
        status: s.status, every_hours: s.fetch_every_hours, from: s.fetch_from, until: s.fetch_until,
        last: s.last_synced_at };
    });
    var byKind = { official: { active: 0, paused: 0, error: 0 }, group: { active: 0, paused: 0, error: 0 }, page: { active: 0, paused: 0, error: 0 }, profile: { active: 0, paused: 0, error: 0 } };
    DB.sources.forEach(function (s) {
      var b = byKind[s.kind] || (byKind[s.kind] = { active: 0, paused: 0, error: 0 });
      if (s.status === 'active') b.active += 1;
      else if (s.status === 'paused') b.paused += 1;
      else b.error += 1;
    });
    m.by_kind = byKind;
    m.scans = {
      total: SCANS.length,
      weekly: SCANS.filter(function (s) { return s.schedule === 'weekly'; }).length
    };
    m.protected_people = DB.people.length;
    return st;
  }

  function feedRows(q) {
    var rows = [];
    CAT.forEach(function (it) {
      if (it.kind !== 'post' && it.kind !== 'comment') return;
      rows.push(it);
    });
    if (q.source_id) rows = rows.filter(function (it) { return Number(it.source.id) === Number(q.source_id); });
    if (q.tier) rows = rows.filter(function (it) { return it.flags.some(function (f) { return f.tier === q.tier && f.status !== 'dismissed'; }); });
    if (q.flagged === 'true') rows = rows.filter(function (it) { return it.flags.some(function (f) { return f.status !== 'dismissed'; }); });
    if (q.analysis_status) rows = rows.filter(function (it) { return it.analysis_status === q.analysis_status; });
    if (q.q) {
      var needle = String(q.q).toLowerCase();
      rows = rows.filter(function (it) { return String(it.text || '').toLowerCase().indexOf(needle) >= 0; });
    }
    rows.sort(function (a, b) { return Date.parse(b.posted_at) - Date.parse(a.posted_at); });
    var limit = Math.min(200, Number(q.limit || 40));
    var offset = Number(q.offset || 0);
    return { total: rows.length, limit: limit, offset: offset, items: rows.slice(offset, offset + limit) };
  }

  function mirrorPayload(q) {
    var since = q.since ? Date.parse(q.since) : -Infinity;
    var until = q.until ? Date.parse(q.until) : Infinity;
    var inWin = function (t) { var x = Date.parse(t); return x >= since && x <= until; };
    var live = function (it) { return (it.flags || []).filter(function (f) { return f.status !== 'dismissed'; }); };
    var totals = { posts: 0, comments: 0, new_comments: 0, flagged: 0 };
    var groups = (MIRROR ? MIRROR.groups : []).map(function (g) {
      var src = DB.sources.filter(function (s) { return s.id === g.source.id; })[0] || {};
      var source = Object.assign({}, g.source, { url: src.url || null, last_synced_at: src.last_synced_at || null });
      var posts = [];
      (g.posts || []).forEach(function (p) {
        var comments = (p.comments || []).filter(function (c) { return inWin(c.posted_at); });
        if (!inWin(p.posted_at) && !comments.length) return;
        var cp = clone(p);
        delete cp.comments;
        cp.is_new = (now() - Date.parse(p.posted_at)) < DAY;
        cp.comments = comments.map(function (c) {
          var cc = clone(c);
          cc.is_new = (now() - Date.parse(c.posted_at)) < DAY;
          return cc;
        });
        cp.new_comments = cp.comments.filter(function (c) { return c.is_new; }).length;
        if (q.flagged === 'true' && !live(cp).length && !cp.comments.some(function (c) { return live(c).length; })) return;
        posts.push(cp);
        totals.posts += 1;
        totals.comments += cp.comments.length;
        totals.new_comments += cp.new_comments;
        totals.flagged += (live(cp).length ? 1 : 0) + cp.comments.filter(function (c) { return live(c).length; }).length;
      });
      posts.sort(function (a, b) { return Date.parse(b.posted_at) - Date.parse(a.posted_at); });
      return { source: source, posts_total: (g.posts || []).length, posts: posts };
    });
    if (q.source_id) groups = groups.filter(function (g) { return Number(g.source.id) === Number(q.source_id); });
    return { since: q.since || null, until: q.until || null, totals: totals, groups: groups };
  }

  /* ---- auth ---- */

  route('POST', /^\/api\/auth\/login$/, function (c) {
    var b = c.body || {};
    if (b.portal === 'admin') err('This demo opens the mayor\'s workspace only.', 403);
    if (!b.email || !b.password) err('Enter the email and the password.', 422);
    DB.me = DB.me || fix('/api/auth/me');
    return { access_token: 'demo-strazce-token', token_type: 'bearer' };
  });

  route('GET', /^\/api\/auth\/me$/, function () { return auth(); });

  route('POST', /^\/api\/auth\/change-password$/, function () {
    return { ok: true, detail: 'The demo has no passwords to change.' };
  });

  /* ---- the demo banner data ---- */

  route('GET', /^\/api\/demo$/, function () {
    var d = fix('/api/demo') || { enabled: true };
    d.enabled = true;
    d.loaded = true;
    d.sources = DB.sources.length;
    d.items = CAT.size;
    d.flags = DB.flags.length;
    d.reviews = DB.reviews.length;
    return d;
  });

  route('POST', /^\/api\/demo\/(enter|empty)$/, function () { return { ok: true, access_token: 'demo-strazce-token' }; });

  /* ---- overview, health ---- */

  route('GET', /^\/api\/overview$/, function () { auth(); return recomputeOverview(); });
  route('GET', /^\/api\/health$/, function () {
    return { status: 'ok', database: 'ok', demo: true, version: 'demo' };
  });
  route('GET', /^\/api\/data-range$/, function () { return DB.dataRange; });

  /* ---- Act 106 ---- */

  route('GET', /^\/api\/act106\/overview$/, function () { auth(); return a106Overview(); });
  route('GET', /^\/api\/act106\/settings$/, function () { return clone(A.settings); });
  route('PATCH', /^\/api\/act106\/settings$/, function (c) {
    Object.assign(A.settings, c.body || {});
    return clone(A.settings);
  });
  route('GET', /^\/api\/act106\/mailboxes$/, function () { return clone(A.mailboxes); });
  route('POST', /^\/api\/act106\/mailboxes$/, function (c) {
    var b = c.body || {};
    var mb = {
      id: ++DB.nextId, label: b.label || 'Schránka', address: b.address || '', status: 'ok',
      last_checked_at: iso(now()), last_error: null,
      imap_host: b.imap_host || '', imap_port: b.imap_port || 993, imap_folder: b.imap_folder || 'INBOX',
      smtp_host: b.smtp_host || '', smtp_port: b.smtp_port || 465
    };
    A.mailboxes.push(mb);
    return mb;
  });
  route('POST', /^\/api\/act106\/mailboxes\/(\d+)\/sync$/, function (c) {
    var mb = A.mailboxes.filter(function (m) { return m.id === Number(c.match[1]); })[0];
    if (!mb) err('That mailbox is not connected.', 404);
    mb.last_checked_at = iso(now());
    return { emails: 2, requests: 1 };
  });
  route('POST', /^\/api\/act106\/mailboxes\/(\d+)\/test$/, function (c) {
    var mb = A.mailboxes.filter(function (m) { return m.id === Number(c.match[1]); })[0];
    if (!mb) err('That mailbox is not connected.', 404);
    mb.status = 'ok';
    mb.last_error = null;
    return { status: 'ok', last_error: null };
  });
  route('DELETE', /^\/api\/act106\/mailboxes\/(\d+)$/, function (c) {
    A.mailboxes = A.mailboxes.filter(function (m) { return m.id !== Number(c.match[1]); });
    return { ok: true };
  });

  route('GET', /^\/api\/act106\/emails$/, function (c) {
    var rows = A.emails.slice();
    if (c.q.pile) rows = rows.filter(function (e) { return e.pile === c.q.pile; });
    if (c.q.category) rows = rows.filter(function (e) { return e.category === c.q.category; });
    rows.sort(function (a, b) { return Date.parse(b.received_at) - Date.parse(a.received_at); });
    return rows;
  });
  route('GET', /^\/api\/act106\/emails\/(\d+)$/, function (c) {
    var e = A.emails.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!e) err('That email is not here.', 404);
    var spans = [];
    if (e.markers.indexOf('threat') >= 0) spans = spans.concat(spansOf(e.body, 'očekávám odůvodnění podle § 14', 'threat'));
    if (e.markers.indexOf('personal_data') >= 0) spans = spans.concat(spansOf(e.body, 'včetně dat narození a telefonních čísel', 'personal_data'));
    if (!spans.length && e.body.indexOf('106/1999') >= 0) spans = spansOf(e.body, '106/1999', 'info_request');
    return Object.assign({}, clone(e), { body: e.body, marker_spans: spans });
  });
  route('PATCH', /^\/api\/act106\/emails\/(\d+)$/, function (c) {
    var e = A.emails.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!e) err('That email is not here.', 404);
    if (c.body && c.body.pile) e.pile = c.body.pile;
    return clone(e);
  });
  route('POST', /^\/api\/act106\/emails\/(\d+)\/make-request$/, function (c) {
    var e = A.emails.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!e) err('That email is not here.', 404);
    if (e.request_id) return { id: e.request_id };
    var id = A.requests.reduce(function (n, r) { return Math.max(n, r.id); }, 0) + 1;
    A.requests.push({
      id: id, reference: '106/2026/' + ('00' + (40 + id)).slice(-4), status: 'received', priority: 'normal',
      requester_name: e.from_name, requester_email: e.from_email, subject: e.subject,
      received_on: e.received_at, answer_deadline: iso(Date.parse(e.received_at) + 15 * DAY),
      misuse_window_ends: null, batch_id: null, email_id: e.id,
      question_list: [{
        id: id * 100 + 1, number: 1, finding: 'new', confidence: 0, answer_status: 'open',
        uses_private: false, text: e.summary || e.subject, answer: '', sources: [], matches: []
      }],
      drafts: [], worklog: []
    });
    e.request_id = id;
    e.category = 'info_request';
    return { id: id };
  });

  route('GET', /^\/api\/act106\/requests$/, function (c) {
    var rows = A.requests.map(requestRow);
    if (c.q.status === 'open') rows = rows.filter(function (r) { return ['received', 'in_progress', 'clarify'].indexOf(r.status) >= 0; });
    else if (c.q.status) rows = rows.filter(function (r) { return r.status === c.q.status; });
    if (c.q.priority) rows = rows.filter(function (r) { return r.priority === c.q.priority; });
    rows.sort(function (a, b) { return Date.parse(a.answer_deadline) - Date.parse(b.answer_deadline); });
    return rows;
  });
  route('GET', /^\/api\/act106\/new-questions$/, function () {
    var out = [];
    A.requests.forEach(function (r) {
      r.question_list.forEach(function (x) {
        if (x.finding === 'new') {
          out.push({
            text: x.text, reference: r.reference, requester: r.requester_name,
            answer_deadline: r.answer_deadline, days_left: daysLeft(r.answer_deadline), request_id: r.id
          });
        }
      });
    });
    return out;
  });
  route('GET', /^\/api\/act106\/drafts$/, function (c) {
    var out = [];
    A.requests.forEach(function (r) {
      r.drafts.forEach(function (d) {
        out.push({
          id: d.id, confidence: d.confidence, auto: d.auto, kind: d.kind, subject: d.subject,
          to_email: d.to_email, blockers: d.blockers, status: d.status, request_id: r.id,
          sent_at: d.sent_at, error: d.error
        });
      });
    });
    return c.q.status ? out.filter(function (d) { return d.status === c.q.status; }) : out;
  });
  route('GET', /^\/api\/act106\/batches$/, function () {
    return A.batches.map(function (b) {
      return {
        id: b.id, requester_email: b.requester_email, reason: b.reason,
        requests: b.request_ids.map(function (id) {
          var r = requestById(id);
          return { id: r.id, reference: r.reference, status: r.status };
        }),
        draft: clone(b.draft)
      };
    });
  });
  route('GET', /^\/api\/act106\/requests\/(\d+)\/misuse$/, function () { return misusePayload(); });
  route('GET', /^\/api\/act106\/requests\/(\d+)\/misuse\/pdf$/, function () {
    return B(pdfBlob('Odmítnutí žádosti podle § 11a', [
      'Obec Smyšlenkov (ukázka)',
      'Žádost 106/2026/0042 — Ing. Pavel Novák',
      '',
      'Odůvodnění:',
      'Žádost opakuje otázky zodpovězené dne ' + new Date(Date.now() - 20 * DAY).toLocaleDateString('cs-CZ') + '.',
      'Podle § 11a odst. 2 zákona č. 106/1999 Sb. se žádost odmítá v části, která se opakuje.',
      '',
      'Toto je ukázkový dokument z dema. Není to právní akt.'
    ]));
  });
  route('PATCH', /^\/api\/act106\/requests\/(\d+)\/misuse\/indicators\/(\d+)$/, function (c) {
    var ind = A.misuse.indicators.filter(function (i) { return i.id === Number(c.match[2]); })[0];
    if (!ind) err('That indicator is not here.', 404);
    if (c.body && c.body.status) ind.status = c.body.status;
    return misusePayload();
  });
  route('POST', /^\/api\/act106\/requests\/(\d+)\/misuse\/decision$/, function (c) {
    A.misuse.decision = { decision: (c.body || {}).decision || 'no', note: (c.body || {}).note || '' };
    return misusePayload();
  });

  route('GET', /^\/api\/act106\/requests\/(\d+)$/, function (c) {
    var r = requestById(c.match[1]);
    if (!r) err('That request is not here.', 404);
    var email = A.emails.filter(function (e) { return e.id === r.email_id; })[0];
    var batch = r.batch_id ? batchOf(r.batch_id) : null;
    return {
      id: r.id, reference: r.reference, subject: r.subject,
      requester_name: r.requester_name, requester_email: r.requester_email,
      received_on: r.received_on, answer_deadline: r.answer_deadline, days_left: daysLeft(r.answer_deadline),
      status: r.status, misuse_window_ends: r.misuse_window_ends,
      batch: batch ? { id: batch.id, reason: batch.reason } : null,
      question_list: clone(r.question_list),
      drafts: clone(r.drafts),
      settings: clone(A.settings),
      email: email ? { body: email.body, marker_spans: [] } : null,
      body: email ? email.body : '',
      worklog: clone(r.worklog)
    };
  });
  route('PATCH', /^\/api\/act106\/requests\/(\d+)$/, function (c) {
    var r = requestById(c.match[1]);
    if (!r) err('That request is not here.', 404);
    if (c.body && c.body.status) r.status = c.body.status;
    return requestRow(r);
  });
  route('POST', /^\/api\/act106\/requests\/(\d+)\/(analyse|split|draft|clarify)$/, function (c) {
    var r = requestById(c.match[1]);
    if (!r) err('That request is not here.', 404);
    var what = c.match[2];
    if (what === 'clarify') {
      var did = ++DB.nextId;
      r.drafts.push({
        id: did, request_id: r.id, status: 'draft', sent_at: null, auto: false, kind: 'clarify',
        confidence: 0.7, blockers: ['Návrh žádosti o upřesnění — zkontrolujte ho.'],
        error: null, to_email: r.requester_email,
        subject: 'Upřesnění žádosti ' + r.reference,
        body: 'Dobrý den,\n\nVaše žádost je v jedné části nesrozumitelná. Prosím upřesněte, kterou informaci máte na mysli.\n\nS pozdravem\nMgr. Marie Dvořáková'
      });
      r.status = 'clarify';
    } else if (what === 'draft' && !r.drafts.length) {
      r.drafts.push({
        id: ++DB.nextId, request_id: r.id, status: 'draft', sent_at: null, auto: false, kind: 'reply',
        confidence: 0.8, blockers: [], error: null, to_email: r.requester_email,
        subject: 'Re: ' + r.subject,
        body: 'Dobrý den,\n\n' + r.question_list.map(function (x) { return x.number + ') ' + (x.answer || '—'); }).join('\n') + '\n\nS pozdravem\nMgr. Marie Dvořáková'
      });
    }
    return requestRow(r);
  });
  route('POST', /^\/api\/act106\/requests$/, function (c) {
    var b = c.body || {};
    if (!b.subject) err('Give the request a subject.', 422);
    var id = A.requests.reduce(function (n, r) { return Math.max(n, r.id); }, 0) + 1;
    var r = {
      id: id, reference: '106/2026/' + ('00' + (40 + id)).slice(-4), status: 'received', priority: 'normal',
      requester_name: b.requester_name || 'Neznámý žadatel', requester_email: b.requester_email || 'neznamy@example.test',
      subject: b.subject, received_on: iso(now()), answer_deadline: iso(now() + 15 * DAY),
      misuse_window_ends: null, batch_id: null, email_id: null,
      question_list: [{
        id: id * 100 + 1, number: 1, finding: 'new', confidence: 0, answer_status: 'open',
        uses_private: false, text: b.question || b.subject, answer: '', sources: [], matches: []
      }],
      drafts: [], worklog: []
    };
    A.requests.push(r);
    return { id: id };
  });
  route('POST', /^\/api\/act106\/requests\/(\d+)\/worklog$/, function (c) {
    var r = requestById(c.match[1]);
    if (!r) err('That request is not here.', 404);
    r.worklog.push({ minutes: Number((c.body || {}).minutes || 0), task: (c.body || {}).task || '', created_at: iso(now()) });
    return requestRow(r);
  });
  route('PATCH', /^\/api\/act106\/questions\/(\d+)$/, function (c) {
    var found = null;
    A.requests.forEach(function (r) {
      r.question_list.forEach(function (x) { if (x.id === Number(c.match[1])) found = x; });
    });
    if (!found) err('That question is not here.', 404);
    if (c.body) {
      if (c.body.answer !== undefined) { found.answer = c.body.answer; found.answer_status = 'approved'; found.confidence = Math.max(found.confidence, 0.9); }
      if (c.body.finding) found.finding = c.body.finding;
    }
    return clone(found);
  });
  route('POST', /^\/api\/act106\/questions\/(\d+)\/publish$/, function (c) {
    var found = null;
    A.requests.forEach(function (r) { r.question_list.forEach(function (x) { if (x.id === Number(c.match[1])) found = x; }); });
    if (!found) err('That question is not here.', 404);
    if (!found.answer) err('Write the answer first.', 422);
    found.answer_status = 'approved';
    return clone(found);
  });
  route('POST', /^\/api\/act106\/questions\/(\d+)\/matches\/(\d+)\/(confirm|dismiss)$/, function (c) {
    var m = null;
    A.requests.forEach(function (r) {
      r.question_list.forEach(function (x) {
        x.matches.forEach(function (y) { if (y.id === Number(c.match[2])) m = y; });
      });
    });
    if (!m) err('That match is not here.', 404);
    m.status = c.match[3] === 'confirm' ? 'confirmed' : 'rejected';
    return clone(m);
  });
  route('PATCH', /^\/api\/act106\/drafts\/(\d+)$/, function (c) {
    var d = null;
    A.requests.forEach(function (r) { r.drafts.forEach(function (x) { if (x.id === Number(c.match[1])) d = x; }); });
    if (!d) err('That draft is not here.', 404);
    if (c.body) {
      ['subject', 'body', 'to_email'].forEach(function (k) { if (c.body[k] !== undefined) d[k] = c.body[k]; });
    }
    return clone(d);
  });
  route('POST', /^\/api\/act106\/drafts\/(\d+)\/send$/, function (c) {
    var d = null;
    A.requests.forEach(function (r) { r.drafts.forEach(function (x) { if (x.id === Number(c.match[1])) d = x; }); });
    if (!d) err('That draft is not here.', 404);
    if (d.blockers && d.blockers.length) err('This reply still has something to check: ' + d.blockers[0], 409);
    d.status = 'sent';
    d.sent_at = iso(now());
    return clone(d);
  });
  route('POST', /^\/api\/act106\/drafts\/(\d+)\/discard$/, function (c) {
    A.requests.forEach(function (r) {
      r.drafts = r.drafts.filter(function (x) { return x.id !== Number(c.match[1]); });
    });
    return { ok: true };
  });
  route('POST', /^\/api\/act106\/batches\/(\d+)\/(draft|split|send)$/, function (c) {
    var b = batchOf(c.match[1]);
    if (!b) err('That batch is not here.', 404);
    if (c.match[2] === 'split') {
      b.request_ids = [];
      b.reason = 'Rozděleno na jednotlivé žádosti.';
      return { ok: true };
    }
    if (c.match[2] === 'send') { b.draft.status = 'sent'; b.draft.sent_at = iso(now()); }
    return clone(b.draft);
  });

  /* ---- flags ---- */

  route('GET', /^\/api\/flags$/, function (c) {
    var rows = DB.flags.slice();
    if (c.q.status && c.q.status !== 'all') rows = rows.filter(function (f) { return f.status === c.q.status; });
    if (c.q.category) rows = rows.filter(function (f) { return f.category === c.q.category; });
    if (c.q.urgent === 'true') rows = rows.filter(function (f) { return !!f.urgent; });
    if (c.q.tier) rows = rows.filter(function (f) { return f.tier === c.q.tier; });
    rows.sort(function (a, b) { return Date.parse(b.created_at) - Date.parse(a.created_at); });
    var limit = Number(c.q.limit || 100);
    return { total: rows.length, limit: limit, offset: 0, items: rows.slice(0, limit) };
  });
  route('POST', /^\/api\/flags$/, function (c) {
    var b = c.body || {};
    var it = itemById(b.content_id);
    if (!it) err('That item is not here.', 404);
    var f = {
      id: DB.flags.reduce(function (n, x) { return Math.max(n, x.id); }, 0) + 1,
      municipality_id: 1, content_id: Number(b.content_id), claim_id: null,
      flag_type: b.flag_type || b.category || 'personal_insult',
      tier: ({ threat: 'red', private_info: 'red', personal_insult: 'orange', false_or_repeated_claim: 'blue' })[b.category || b.flag_type] || 'yellow',
      severity: Number(b.severity || 2), reason: b.reason || 'Flagged by hand.',
      origin: 'manual', status: 'confirmed', reviewed_by: 2, reviewed_at: iso(now()), review_note: null,
      created_at: iso(now()), category: b.category || b.flag_type || 'personal_insult',
      urgent: false, triggers: [], hide_status: 'none'
    };
    DB.flags.push(f);
    attachFlags();
    return f;
  });
  route('GET', /^\/api\/flags\/(\d+)\/suggested-reply$/, function (c) {
    var d = DETAIL['/api/flags/' + c.match[1] + '/suggested-reply'];
    return d ? clone(d) : { available: false, text: null, rests_on_private_document: false, reason: 'Nothing to answer here.' };
  });
  route('GET', /^\/api\/flags\/(\d+)$/, function (c) {
    var live = DB.flags.filter(function (f) { return f.id === Number(c.match[1]); })[0];
    if (!live) err('That flag is not here.', 404);
    var d = DETAIL['/api/flags/' + live.id] ? clone(DETAIL['/api/flags/' + live.id]) : { content: itemById(live.content_id) };
    ['status', 'hide_status', 'category', 'urgent', 'review_note', 'reviewed_at'].forEach(function (k) {
      if (live[k] !== undefined) d[k] = live[k];
    });
    d.content = itemById(live.content_id) || d.content;
    return d;
  });
  route('POST', /^\/api\/flags\/(\d+)\/(confirm|dismiss|escalate|reopen)$/, function (c) {
    var f = DB.flags.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!f) err('That flag is not here.', 404);
    f.status = { confirm: 'confirmed', dismiss: 'dismissed', escalate: 'escalated', reopen: 'open' }[c.match[2]];
    f.reviewed_by = 2;
    f.reviewed_at = iso(now());
    attachFlags();
    return clone(f);
  });
  route('POST', /^\/api\/flags\/(\d+)\/category$/, function (c) {
    var f = DB.flags.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!f) err('That flag is not here.', 404);
    var cat = (c.body || {}).category || f.category;
    f.category = cat;
    f.flag_type = cat;
    if (cat === 'criticism' || cat === 'rude_political') { f.status = 'dismissed'; f.reviewed_at = iso(now()); }
    attachFlags();
    return clone(f);
  });
  route('POST', /^\/api\/flags\/(\d+)\/hide(\/approve|\/reject)?$/, function (c) {
    var f = DB.flags.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!f) err('That flag is not here.', 404);
    var how = c.match[2] || '';
    f.hide_status = how === '/approve' ? 'done' : how === '/reject' ? 'none' : 'requested';
    attachFlags();
    return clone(f);
  });
  route('POST', /^\/api\/flags\/(\d+)\/evidence$/, function (c) {
    var f = DB.flags.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!f) err('That flag is not here.', 404);
    var ev = {
      id: DB.evidence.reduce(function (n, x) { return Math.max(n, x.id); }, 0) + 1,
      title: 'Důkaz: označení ' + f.id, sha256: 'demo', items: 1, created_at: iso(now()), created_by: 2, pdf: true
    };
    DB.evidence.push(ev);
    return ev;
  });

  /* ---- content ---- */

  route('GET', /^\/api\/content\/(\d+)\/actions$/, function (c) {
    var it = itemById(c.match[1]);
    if (!it) err('That item is not here.', 404);
    return { connected: false, send_enabled: false, actions: [], group_id: null };
  });
  route('GET', /^\/api\/content\/(\d+)$/, function (c) {
    var it = itemById(c.match[1]);
    if (!it) err('That item is not here.', 404);
    var out = clone(it);
    var extra = CONTENT[String(it.id)];
    if (extra && extra.actions) out.actions = clone(extra.actions);
    out.thread = threadFor(it).map(function (t) { return clone(t); });
    return out;
  });
  route('POST', /^\/api\/content\/(\d+)\/reply$/, function () {
    err('Posting answers is switched off in the demo.', 409);
  });
  route('POST', /^\/api\/content\/capture$/, function (c) {
    var b = c.body || {};
    var it = {
      id: ++DB.nextId, kind: b.kind || 'post', source: DB.sources.filter(function (s) { return s.id === Number(b.source_id); })[0] || DB.sources[0],
      parent_id: null, root_post_id: null,
      author: { id: 0, label: (b.author || {}).display_name || 'Vloženo ručně', masked: false, pseudonymised: false, is_official: false, can_reveal: false },
      text: b.text || '', permalink: b.permalink || null, pictures_hidden: false,
      posted_at: b.posted_at || iso(now()), fetched_at: iso(now()),
      reactions_count: 0, comments_count: 0, shares_count: 0, capture_hash: 'demo',
      is_deleted_upstream: false, analysis_status: 'pending', media: [], text_en: null, analysis: null, flags: [], claims: []
    };
    learn(it);
    return it;
  });

  /* ---- feed, mirror ---- */

  route('GET', /^\/api\/feed$/, function (c) { return feedRows(c.q); });
  route('GET', /^\/api\/mirror$/, function (c) { return mirrorPayload(c.q); });

  /* ---- alerts ---- */

  route('GET', /^\/api\/alerts$/, function (c) {
    var rows = DB.alerts.slice();
    if (c.q.status && c.q.status !== 'all') rows = rows.filter(function (a) { return a.status === c.q.status; });
    return rows;
  });
  route('POST', /^\/api\/alerts\/(\d+)\/(acknowledge|dismiss|resolve)$/, function (c) {
    var a = DB.alerts.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!a) err('That alert is not here.', 404);
    a.status = c.match[2] === 'acknowledge' ? 'acknowledged' : c.match[2] === 'dismiss' ? 'dismissed' : 'resolved';
    return clone(a);
  });

  /* ---- account reviews ---- */

  route('GET', /^\/api\/account-reviews$/, function (c) {
    var rows = DB.reviews.slice();
    if (c.q.status && c.q.status !== 'all') rows = rows.filter(function (r) { return r.status === c.q.status; });
    return rows;
  });
  route('GET', /^\/api\/account-reviews\/(\d+)$/, function (c) {
    var r = DB.reviews.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!r) err('That review is not here.', 404);
    var out = clone(r);
    // the page shows the confirmed flags behind the review, each with its item
    out.flags = ((r.evidence && r.evidence.flag_ids) || []).map(function (id) {
      var f = DB.flags.filter(function (x) { return x.id === id; })[0];
      if (!f) return null;
      var g = clone(f);
      g.content = clone(itemById(f.content_id) || {});
      return g;
    }).filter(Boolean);
    return out;
  });
  route('POST', /^\/api\/account-reviews\/(\d+)\/decide$/, function (c) {
    var r = DB.reviews.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!r) err('That review is not here.', 404);
    r.status = 'decided';
    r.decision = (c.body || {}).decision || 'no_action';
    r.note = (c.body || {}).note || '';
    r.decided_by = 2;
    r.decided_at = iso(now());
    return clone(r);
  });

  /* ---- evidence ---- */

  route('GET', /^\/api\/evidence$/, function () { return clone(DB.evidence); });
  route('POST', /^\/api\/evidence\/pack$/, function (c) {
    var b = c.body || {};
    var ev = {
      id: DB.evidence.reduce(function (n, x) { return Math.max(n, x.id); }, 0) + 1,
      title: b.title || 'Důkazní soubor', sha256: 'demo' + Date.now(), items: (b.content_ids || []).length,
      created_at: iso(now()), created_by: 2, pdf: true
    };
    DB.evidence.push(ev);
    return ev;
  });
  route('GET', /^\/api\/evidence\/(\d+)\/pdf$/, function (c) {
    var ev = DB.evidence.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    var lines = [
      'Obec Smyšlenkov (ukázka) — důkazní soubor',
      ev ? ev.title : '',
      '',
      'Toto je ukázkový dokument vytvořený v demu. Neobsahuje skutečné údaje.',
      'V ostrém provozu obsahuje otisk (SHA-256) každé položky a čas jejího zachycení.'
    ];
    return B(pdfBlob('Důkazní soubor', lines));
  });
  route('GET', /^\/api\/evidence\/(\d+)$/, function (c) {
    var d = DETAIL['/api/evidence/' + c.match[1]];
    if (d) return clone(d);
    var ev = DB.evidence.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!ev) err('That proof file is not here.', 404);
    return Object.assign(clone(ev), { html: '<!doctype html><p>Ukázkový důkazní soubor.</p>' });
  });
  route('DELETE', /^\/api\/evidence\/(\d+)$/, function (c) {
    DB.evidence = DB.evidence.filter(function (x) { return x.id !== Number(c.match[1]); });
    return { ok: true };
  });

  /* ---- rumour groups ---- */

  route('GET', /^\/api\/claim-groups$/, function (c) {
    var rows = DB.claimGroups.slice();
    if (c.q.status && c.q.status !== 'all') rows = rows.filter(function (g) { return g.status === c.q.status; });
    return { send_enabled: false, items: clone(rows) };
  });
  route('GET', /^\/api\/claim-groups\/(\d+)$/, function (c) {
    var g = DB.claimGroups.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!g) err('That rumour is not here.', 404);
    var d = DETAIL['/api/claim-groups/' + g.id];
    var out = Object.assign({}, d ? clone(d) : {}, clone(g));
    if (!out.comments) {
      out.comments = (g.members || []).slice(0, 6).map(function (m, i) {
        return { content_id: m.content_id || m.id, source: m.source || 'Facebook', posted_at: iso(now() - (i + 1) * DAY), quote: m.quote || m.text || '' };
      });
    }
    return out;
  });
  route('POST', /^\/api\/claim-groups\/(\d+)\/approve$/, function (c) {
    var g = DB.claimGroups.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!g) err('That rumour is not here.', 404);
    g.status = 'approved';
    g.answer = (c.body || {}).text || g.answer;
    g.approved_at = iso(now());
    return { posted: (c.body || {}).send ? 1 : 0, not_posted: 0 };
  });
  route('POST', /^\/api\/claim-groups\/(\d+)\/redraft$/, function (c) {
    var g = DB.claimGroups.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!g) err('That rumour is not here.', 404);
    g.drafts = Object.assign({}, g.drafts);
    return clone(g);
  });
  route('PATCH', /^\/api\/claim-groups\/(\d+)$/, function (c) {
    var g = DB.claimGroups.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!g) err('That rumour is not here.', 404);
    if (c.body && c.body.status) g.status = c.body.status;
    return clone(g);
  });

  /* ---- sources ---- */

  route('GET', /^\/api\/sources\/mock-catalog$/, function () { return clone(DB.catalog); });
  route('GET', /^\/api\/sources$/, function () { return clone(DB.sources); });
  route('POST', /^\/api\/sources$/, function (c) {
    var b = c.body || {};
    var id = DB.sources.reduce(function (n, s) { return Math.max(n, s.id); }, 0) + 1;
    var cat = DB.catalog.filter(function (x) { return x.external_id === b.external_id; })[0] || {};
    var s = {
      id: id, municipality_id: 1, platform: 'facebook', kind: b.kind || 'page',
      is_official: !!b.is_official, municipality_is_admin: !!b.municipality_is_admin,
      external_id: b.external_id || ('demo-' + id), name: b.name || 'Nový zdroj',
      url: b.url || null, access_mode: b.access_mode || 'mock', status: 'active',
      last_synced_at: iso(now()), created_at: iso(now()), scraper_provider: null,
      fetch_limit: 20, fetch_comments: true, comments_limit: 30, fetch_every_hours: null,
      recheck_posts: 5, fetch_from: null, fetch_until: null, backfill_state: null,
      fetching: false, protected_person_id: null, consent_confirmed_at: null,
      items: cat.items || 0
    };
    DB.sources.push(s);
    return s;
  });
  route('PATCH', /^\/api\/sources\/(\d+)$/, function (c) {
    var s = DB.sources.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!s) err('That source is not here.', 404);
    Object.assign(s, c.body || {});
    return clone(s);
  });
  route('DELETE', /^\/api\/sources\/(\d+)$/, function (c) {
    DB.sources = DB.sources.filter(function (x) { return x.id !== Number(c.match[1]); });
    return { ok: true };
  });
  route('POST', /^\/api\/scraped-sources$/, function (c) {
    var b = c.body || {};
    var id = DB.sources.reduce(function (n, s) { return Math.max(n, s.id); }, 0) + 1;
    var s = {
      id: id, municipality_id: 1, platform: 'facebook', kind: b.kind || 'group',
      is_official: false, municipality_is_admin: false, external_id: 'scraped-' + id,
      name: b.name || 'Sledovaný zdroj', url: b.url || null, access_mode: 'scraper', status: 'active',
      last_synced_at: iso(now()), created_at: iso(now()), scraper_provider: 'apify',
      fetch_limit: 50, fetch_comments: !!b.fetch_comments, comments_limit: 30,
      fetch_every_hours: b.fetch_every_hours ? Number(b.fetch_every_hours) : null,
      recheck_posts: 5, fetch_from: b.fetch_from || null, fetch_until: b.fetch_until || null,
      backfill_state: null, fetching: false, protected_person_id: b.protected_person_id || null,
      consent_confirmed_at: b.consent_confirmed ? iso(now()) : null, items: 0
    };
    DB.sources.push(s);
    return s;
  });

  /* ---- official sites and the knowledge base ---- */

  route('GET', /^\/api\/official-sites$/, function () { return clone(DB.sites); });
  route('POST', /^\/api\/official-sites$/, function (c) {
    var b = c.body || {};
    var id = DB.sites.reduce(function (n, s) { return Math.max(n, s.id); }, 0) + 1;
    var docId = DB.kb.reduce(function (n, d) { return Math.max(n, d.id); }, 0) + 1;
    DB.kb.push({
      id: docId, municipality_id: 1, title: b.url, source_type: 'website', url: b.url,
      visibility: 'public', doc_type: 'website', valid_from: null, valid_to: null, status: 'ok',
      content_hash: 'demo', uploaded_by: 2, created_at: iso(now()), chunks: 3
    });
    var s = {
      id: id, url: b.url, title: b.url, refresh_hours: Number(b.refresh_hours || 24), status: 'ok',
      trust: b.trust || 'official', last_error: null, last_fetched_at: iso(now()),
      kb_document_id: docId, created_at: iso(now())
    };
    DB.sites.push(s);
    return s;
  });
  route('POST', /^\/api\/official-sites\/(\d+)\/refresh$/, function (c) {
    var s = DB.sites.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!s) err('That website is not here.', 404);
    s.last_fetched_at = iso(now());
    s.status = 'ok';
    return clone(s);
  });
  route('DELETE', /^\/api\/official-sites\/(\d+)$/, function (c) {
    DB.sites = DB.sites.filter(function (x) { return x.id !== Number(c.match[1]); });
    return { ok: true };
  });

  route('GET', /^\/api\/kb\/documents$/, function () { return clone(DB.kb); });
  route('GET', /^\/api\/kb\/search$/, function (c) {
    var needle = String(c.q.q || '').toLowerCase();
    if (needle.length < 2) return [];
    var hits = [];
    DB.kb.forEach(function (d) {
      if (String(d.title).toLowerCase().indexOf(needle) >= 0) {
        hits.push({ document_id: d.id, document_title: d.title, visibility: d.visibility, text: d.title });
      }
    });
    return hits.slice(0, 20);
  });
  route('POST', /^\/api\/kb\/documents\/upload$/, function () { return kbCreate({ title: 'Nahraný dokument' }); });
  route('POST', /^\/api\/kb\/documents$/, function (c) { return kbCreate(c.body || {}); });
  route('GET', /^\/api\/kb\/documents\/(\d+)$/, function (c) {
    var d = DETAIL['/api/kb/documents/' + c.match[1]];
    if (d) return clone(d);
    var row = DB.kb.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!row) err('That document is not here.', 404);
    return Object.assign(clone(row), { passages: [{ heading: row.title, text: 'Ukázkový dokument v demu.' }] });
  });
  route('DELETE', /^\/api\/kb\/documents\/(\d+)$/, function (c) {
    DB.kb = DB.kb.filter(function (x) { return x.id !== Number(c.match[1]); });
    return { ok: true };
  });

  function kbCreate(b) {
    var id = DB.kb.reduce(function (n, d) { return Math.max(n, d.id); }, 0) + 1;
    var row = {
      id: id, municipality_id: 1, title: b.title || b.url || 'Nový dokument',
      source_type: b.url ? 'website' : 'upload', url: b.url || null,
      visibility: b.visibility || 'public', doc_type: b.doc_type || 'other',
      valid_from: b.valid_from || null, valid_to: b.valid_to || null, status: 'ok',
      content_hash: 'demo', uploaded_by: 2, created_at: iso(now()), chunks: 2
    };
    DB.kb.push(row);
    return row;
  }

  /* ---- protected people ---- */

  route('GET', /^\/api\/protected-people$/, function () { return clone(DB.people); });
  route('POST', /^\/api\/protected-people$/, function (c) {
    var b = c.body || {};
    var p = {
      id: DB.people.reduce(function (n, x) { return Math.max(n, x.id); }, 0) + 1,
      name: b.name || 'Nová osoba', relation: b.relation || 'family',
      aliases: b.aliases ? String(b.aliases).split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [],
      note: b.note || '', is_active: true, created_at: iso(now()), consent: null, profile: null
    };
    DB.people.push(p);
    return p;
  });
  route('PATCH', /^\/api\/protected-people\/(\d+)$/, function (c) {
    var p = DB.people.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!p) err('That person is not here.', 404);
    Object.assign(p, c.body || {});
    if (typeof p.aliases === 'string') p.aliases = p.aliases.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    return clone(p);
  });
  route('GET', /^\/api\/protected-people\/(\d+)\/consent$/, function () {
    return B(new Blob(['<!doctype html><meta charset="utf-8"><title>Souhlas</title><p>Ukázkový souhlas se sledováním profilu. V demu bez skutečných údajů.</p>'], { type: 'text/html' }));
  });
  route('POST', /^\/api\/protected-people\/(\d+)\/consent$/, function (c) {
    var p = DB.people.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!p) err('That person is not here.', 404);
    p.consent = { signed_at: iso(now()), file: 'souhlas.pdf' };
    return clone(p);
  });
  route('DELETE', /^\/api\/protected-people\/(\d+)\/consent$/, function (c) {
    var p = DB.people.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!p) err('That person is not here.', 404);
    p.consent = null;
    return clone(p);
  });
  route('DELETE', /^\/api\/protected-people\/(\d+)$/, function (c) {
    DB.people = DB.people.filter(function (x) { return x.id !== Number(c.match[1]); });
    return { ok: true };
  });

  /* ---- users, connections, scraper, facebook ---- */

  route('GET', /^\/api\/users$/, function () { return clone(DB.users); });
  route('POST', /^\/api\/users$/, function (c) {
    var b = c.body || {};
    var u = {
      id: DB.users.reduce(function (n, x) { return Math.max(n, x.id); }, 0) + 1,
      email: b.email || 'novy@ukazka.test', full_name: b.full_name || 'Nový uživatel',
      role: b.role || 'manager', municipality_id: 1, is_active: true, last_login_at: null,
      created_at: iso(now()),
      permissions: { can_view_authors: false, can_manage_sources: false, can_manage_kb: true, can_decide_reviews: false, can_export: false }
    };
    DB.users.push(u);
    return u;
  });
  route('PATCH', /^\/api\/users\/(\d+)$/, function (c) {
    var u = DB.users.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!u) err('That user is not here.', 404);
    Object.assign(u, c.body || {});
    return clone(u);
  });
  route('DELETE', /^\/api\/users\/(\d+)$/, function (c) {
    DB.users = DB.users.filter(function (x) { return x.id !== Number(c.match[1]); });
    return { ok: true };
  });

  route('GET', /^\/api\/connections$/, function () { return clone(DB.connections); });
  route('POST', /^\/api\/connections$/, function (c) {
    var b = c.body || {};
    var row = {
      id: DB.connections.items.reduce(function (n, x) { return Math.max(n, x.id); }, 0) + 1,
      page_id: b.page_id || 'demo-page', page_name: b.page_name || 'Stránka', status: 'ok',
      auto_reply: false, last_synced_at: null, created_at: iso(now()), access_token_set: true
    };
    DB.connections.items.push(row);
    return row;
  });
  route('PATCH', /^\/api\/connections\/(\d+)$/, function (c) {
    var row = DB.connections.items.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!row) err('That connection is not here.', 404);
    Object.assign(row, c.body || {});
    return clone(row);
  });
  route('POST', /^\/api\/connections\/(\d+)\/test$/, function () { return { status: 'ok', detail: 'The demo does not talk to Facebook.' }; });
  route('POST', /^\/api\/connections\/(\d+)\/sync$/, function () { return { new: 0, analysed: 0, flagged: 0 }; });
  route('DELETE', /^\/api\/connections\/(\d+)$/, function (c) {
    DB.connections.items = DB.connections.items.filter(function (x) { return x.id !== Number(c.match[1]); });
    return { ok: true };
  });

  route('GET', /^\/api\/scraper$/, function () { return clone(DB.scraper); });
  route('PUT', /^\/api\/scraper$/, function (c) {
    DB.scraper.connection = { id: 1, provider: 'apify', has_token: true, monthly_budget_usd: (c.body || {}).monthly_budget_usd || null };
    return { connection: clone(DB.scraper.connection) };
  });
  route('PATCH', /^\/api\/scraper$/, function (c) {
    DB.scraper.connection = Object.assign({ id: 1, provider: 'apify', has_token: true }, DB.scraper.connection || {}, c.body || {});
    return clone(DB.scraper.connection);
  });
  route('DELETE', /^\/api\/scraper$/, function () {
    DB.scraper.connection = null;
    return { ok: true };
  });

  route('GET', /^\/api\/facebook\/status$/, function () { return clone(DB.facebook); });
  route('GET', /^\/api\/facebook\/oauth\/start$/, function () {
    err('Connecting a Facebook page is switched off in the demo.', 409);
  });

  /* ---- authors, community, insights, trends ---- */

  route('GET', /^\/api\/authors\/suggested$/, function () { return clone(DB.suggested); });
  route('GET', /^\/api\/authors$/, function () {
    var rows = [];
    CAT.forEach(function (it) {
      if (it.author && it.author.id && !it.author.is_official) rows.push(it.author);
    });
    var seen = {};
    rows = rows.filter(function (a) { if (seen[a.id]) return false; seen[a.id] = 1; return true; });
    return rows.slice(0, 100);
  });
  route('POST', /^\/api\/authors\/(\d+)\/reveal$/, function (c) {
    var id = Number(c.match[1]);
    DB.audit.total = (DB.audit.total || 0) + 1;
    DB.audit.items.unshift({ id: DB.audit.total, action: 'author_reveal', author_id: id, user_id: 2, reason: (c.body || {}).reason || '', created_at: iso(now()) });
    CAT.forEach(function (it) {
      if (it.author && Number(it.author.id) === id) {
        it.author.masked = false;
        it.author.pseudonymised = false;
        it.author.revealed_until = iso(now() + 15 * 60000);
        if (REAL_NAMES[id]) it.author.label = REAL_NAMES[id];
      }
    });
    var d = DETAIL['/api/authors/' + id];
    if (d) {
      d.masked = false;
      d.pseudonymised = false;
      d.revealed_until = iso(now() + 15 * 60000);
      if (REAL_NAMES[id]) d.label = REAL_NAMES[id];
    }
    return { ok: true };
  });
  route('GET', /^\/api\/authors\/(\d+)$/, function (c) {
    var d = DETAIL['/api/authors/' + c.match[1]];
    if (!d) err('That account is not here.', 404);
    return clone(d);
  });

  route('GET', /^\/api\/community$/, function () { return clone(DB.community); });
  route('GET', /^\/api\/insights$/, function () { return clone(DB.insights); });
  route('GET', /^\/api\/trends$/, function () { return clone(DB.trends); });
  route('GET', /^\/api\/rumours$/, function () { return clone(DB.rumours); });
  route('GET', /^\/api\/privacy\/masking$/, function () { return clone(DB.masking); });
  route('POST', /^\/api\/privacy\/masking$/, function (c) {
    DB.masking.on = !!(c.body || {}).on;
    return clone(DB.masking);
  });
  route('GET', /^\/api\/analysis\/analyzers$/, function () { return fix('/api/analysis/analyzers') || []; });
  route('POST', /^\/api\/analysis\/run$/, function () {
    var o = recomputeOverview();
    o.last_run = {
      started_at: iso(now() - 40000), finished_at: iso(now()),
      items_scanned: CAT.size, items_flagged: DB.flags.filter(function (f) { return f.status === 'open'; }).length
    };
    DB.overview.last_run = clone(o.last_run);
    return { status: 'ok', items_scanned: CAT.size, items_flagged: o.last_run.items_flagged };
  });
  route('POST', /^\/api\/ingest\/run$/, function () { return { status: 'ok', items_new: 0, items_seen: CAT.size }; });

  route('GET', /^\/api\/settings\/status$/, function () { return settingsStatus(); });
  route('GET', /^\/api\/expenses$/, function () { return clone(DB.expenses); });
  route('GET', /^\/api\/audit$/, function () { return clone(DB.audit); });

  /* ---- account scans ---- */

  route('GET', /^\/api\/account-scans$/, function () {
    return { apify_ready: true, items: clone(SCANS) };
  });
  route('GET', /^\/api\/account-scans\/(\d+)$/, function (c) {
    var s = SCANS.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!s) err('That account is not being checked.', 404);
    return clone(s);
  });
  route('POST', /^\/api\/account-scans$/, function (c) {
    var b = c.body || {};
    var s = {
      id: SCANS.reduce(function (n, x) { return Math.max(n, x.id); }, 0) + 1,
      name: b.name || 'Nový účet', author_id: b.author_id || null, status: 'none',
      schedule: b.schedule || 'manual', profile_url: b.profile_url || null,
      last_run_at: null, next_run_at: null, error: null, estimate_usd: 1.0,
      insight: null, posts: []
    };
    SCANS.push(s);
    return s;
  });
  route('PATCH', /^\/api\/account-scans\/(\d+)$/, function (c) {
    var s = SCANS.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!s) err('That account is not being checked.', 404);
    Object.assign(s, c.body || {});
    return clone(s);
  });
  route('POST', /^\/api\/account-scans\/(\d+)\/run$/, function (c) {
    var s = SCANS.filter(function (x) { return x.id === Number(c.match[1]); })[0];
    if (!s) err('That account is not being checked.', 404);
    s.last_run_at = iso(now());
    s.status = 'ok';
    return { status: 'ok', posts: clone(s.posts), error: null };
  });
  route('DELETE', /^\/api\/account-scans\/(\d+)$/, function (c) {
    var at = SCANS.findIndex(function (x) { return x.id === Number(c.match[1]); });
    if (at >= 0) SCANS.splice(at, 1);
    return { ok: true };
  });

  /* ---- calendar ---- */

  route('POST', /^\/api\/calendar$/, function (c) {
    var b = c.body || {};
    var ev = { id: DB.calendar.reduce(function (n, x) { return Math.max(n, x.id); }, 0) + 1, kind: b.kind || 'note', title: b.title || '', date: b.date || iso(now()) };
    DB.calendar.push(ev);
    return ev;
  });
  route('DELETE', /^\/api\/calendar\/(\d+)$/, function (c) {
    DB.calendar = DB.calendar.filter(function (x) { return x.id !== Number(c.match[1]); });
    return { ok: true };
  });

  /* ---------------------------------------------------------------- */
  /* 8. The fake fetch                                                 */
  /* ---------------------------------------------------------------- */

  function parseBody(body) {
    if (!body) return {};
    if (typeof body === 'string') { try { return JSON.parse(body); } catch (e) { return {}; } }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      var o = {};
      body.forEach(function (v, k) { o[k] = typeof v === 'string' ? v : (v && v.name) || ''; });
      return o;
    }
    return {};
  }

  // Everything that is not the app's own API belongs to the page itself — the
  // deployment platform probes the site, a browser prefetches a picture — so it
  // goes to the real fetch instead of being counted as a call the demo cannot
  // answer.
  var REAL = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var abs;
    try { abs = new URL(url, location.href); } catch (e) { return Promise.resolve(J({ detail: 'Bad request' }, 400)); }
    if (abs.origin !== location.origin) {
      MIS.push(method + ' ' + abs.href);
      return Promise.resolve(J({ detail: 'The demo never calls another server.' }, 400));
    }
    if (abs.pathname.indexOf('/api/') !== 0) {
      if (REAL) return REAL(input, init);
      return Promise.resolve(J({ detail: 'Bad request' }, 400));
    }
    var path = abs.pathname;
    var ctx = {
      method: method,
      match: null,
      q: {},
      body: parseBody(init && init.body),
      path: path
    };
    abs.searchParams.forEach(function (v, k) { ctx.q[k] = v; });
    for (var i = 0; i < routes.length; i++) {
      var r = routes[i];
      if (r[0] !== method) continue;
      var m = r[1].exec(path);
      if (!m) continue;
      ctx.match = m;
      try {
        var out = r[2](ctx);
        return Promise.resolve(out && out.__demo ? out : J(out === undefined ? {} : out));
      } catch (e) {
        if (e && e.status) return Promise.resolve(J({ detail: e.message }, e.status));
        ERRORS.push(method + ' ' + path + ' — ' + (e && e.message));
        return Promise.resolve(J({ detail: (e && e.message) || 'Something went wrong' }, 400));
      }
    }
    MIS.push(method + ' ' + path + (abs.search || ''));
    return Promise.resolve(J({}, 200));
  };

  /* ---------------------------------------------------------------- */
  /* 9. Demo chrome: a note, a restart, and no dead links              */
  /* ---------------------------------------------------------------- */

  function tell(text) {
    if (typeof window.toast === 'function') { window.toast(text, true); return; }
    var t = document.getElementById('toast');
    if (t) { t.textContent = text; t.className = 'err'; t.style.display = 'block'; }
  }

  // Links that only exist inside the real deployment: explain instead of 404.
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || a.target === '_blank') return;
    var href = a.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#') return;
    if (/^(mailto:|tel:)/i.test(href)) return;
    var abs;
    try { abs = new URL(href, location.href); } catch (err2) { return; }
    var external = abs.origin !== location.origin;
    var mock = /^\/(mock|media|app)\//.test(abs.pathname) || /\.zip$/.test(abs.pathname);
    var invented = /\.(example|test)$/i.test(abs.hostname);
    if (external && !invented && !mock) return;                      // a real documentation link
    e.preventDefault();
    e.stopPropagation();
    if (mock) tell('That link opens a page that only exists in the real app. In the demo, the item itself is shown here.');
    else tell('This is an invented address (' + abs.hostname + ') so the demo never leaves your browser.');
  }, true);

  // A thread address with no item chosen would have nothing to show; send the
  // visitor to the list of conversations instead of an error.
  function guardContent() {
    if (/^#\/content\/?$/.test(location.hash)) location.replace('#/feed');
  }
  window.addEventListener('hashchange', guardContent);
  guardContent();

  function chrome() {
    if (document.getElementById('demopill')) return;
    var pill = document.createElement('div');
    pill.id = 'demopill';
    pill.innerHTML = '<b>Strážce · live demo</b>' +
      '<span>Smyšlenkov (ukázka) is a made-up town. Every post, request and document here is sample data; nothing leaves your browser.</span>' +
      '<a href="https://github.com/hyperhacker281/mayorshield" target="_blank" rel="noopener noreferrer">README</a>' +
      '<button type="button" id="demorestart">Restart the demo</button>';
    document.body.appendChild(pill);

    // The app is laid out above the bar, so it needs the bar's real height —
    // it changes when the note wraps on a narrower window.
    function measureBar() {
      document.documentElement.style.setProperty('--demoh', pill.offsetHeight + 'px');
    }
    measureBar();
    window.addEventListener('resize', measureBar);
    if (window.ResizeObserver) new ResizeObserver(measureBar).observe(pill);

    document.getElementById('demorestart').addEventListener('click', function () {
      try { sessionStorage.removeItem('cs_token'); } catch (e) {}
      location.hash = '';
      location.reload();
    });
  }

  if (BROKEN) {
    window.addEventListener('DOMContentLoaded', function () {
      tell('The demo data could not be loaded: ' + BROKEN);
    });
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', chrome);
  } else {
    chrome();
  }
})();
