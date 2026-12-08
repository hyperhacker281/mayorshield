/* Strážce starosty web app. Plain JavaScript, no build step.
   Everything that comes from Facebook or from a user is escaped before it reaches the page. */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const safeUrl = u => (/^(https?:\/\/|\/mock\/)/i.test(u || '') ? u : null);
const isDemoLink = u => /^\/mock\//.test(u || '');
const store = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* private mode */ } },
};
// Two doors into the same app: /admin/ for the platform admin, /app/ for mayors and their assistants.
const PORTAL = location.pathname.startsWith('/admin') ? 'admin' : 'municipality';
const TOKEN_KEY = PORTAL === 'admin' ? 'cs_admin_token' : 'cs_token';
const S = {token: store.get(TOKEN_KEY), user: null, muni: Number(store.get('cs_muni')) || null, munis: [],
           counts: null, timer: null, seen: null, live: true};

const FLAG = {offensive: 'Offensive', threat: 'Threat', contradicts_official_data: 'Contradicts municipal records',
              no_source: 'No source in knowledge base', impersonation: 'Impersonation'};
const TONE = ['Factual criticism', 'Strong opinion or sarcasm', 'Personal insult or vulgar abuse',
              'Dehumanising language or unsupported accusation', 'Threat or approval of violence'];
const VERDICT = {supported: ['ok', '✓ Matches municipal records'], contradicted: ['yellow', '≠ Contradicts municipal records'],
                 no_source: ['yellow', '? No source in knowledge base'], not_checkable: ['', '– Not checkable']};
const DECISION = {no_action: 'No action', warn: 'Warn the account', report_to_platform: 'Report to Facebook',
                  ask_group_admin: 'Ask the group admin', remove_from_own_channel: 'Remove from our own page or group',
                  legal_referral: 'Refer for legal assessment'};
const ALERT = {surge: 'Surge of activity', identical_text: 'Identical text from several accounts',
               new_account_cluster: 'Cluster of newly seen accounts', lookalike_page: 'Page with a lookalike name'};
const STANCE = {supportive: 'Supportive', critical: 'Critical, without abuse', hostile: 'Hostile', mixed: 'Mixed', neutral: 'No clear position'};
const STANCE_COLOR = {supportive: 'var(--s0)', critical: 'var(--s2)', hostile: 'var(--s4)', mixed: 'var(--s1)', neutral: 'var(--axis)'};
const REPLY = {agrees: 'backs the comment above', disagrees: 'pushes back on the comment above'};
const PERMS = {can_view_authors: 'See author names', can_manage_sources: 'Manage watch list',
               can_manage_kb: 'Manage knowledge base', can_decide_reviews: 'Decide account reviews', can_export: 'Export evidence'};
const STATUS_BADGE = {open: '', confirmed: 'ok', escalated: 'red', dismissed: '', actioned: 'ok', expired: '',
                      acknowledged: 'ok', active: 'ok', paused: '', error: 'red', suspended: 'red', ready: 'ok', ok: 'ok', partial: 'yellow'};

// ------------------------------------------------------------------ helpers

// routes that are not tied to one municipality. The ending matters: /api/authors is not /api/auth
const GLOBAL_ROUTE = /^\/api\/(auth|admin|users|audit|health|demo|facebook\/(status|oauth)|sources\/mock-catalog)(\/|\?|$)/;

async function api(method, path, body, isForm) {
  let url = path;
  if (S.user && S.user.role === 'admin' && !GLOBAL_ROUTE.test(path)) {
    if (!S.muni) throw new Error('Choose a municipality first');
    url += (url.includes('?') ? '&' : '?') + 'municipality_id=' + S.muni;
  }
  const headers = {};
  if (S.token) headers.Authorization = 'Bearer ' + S.token;
  let payload;
  if (isForm) payload = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(url, {method, headers, body: payload});
  if (r.status === 401 && S.token && !path.startsWith('/api/auth/login')) {
    signOut();
    throw new Error('Your session has ended. Please sign in again.');
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const d = data && data.detail;
    throw new Error(Array.isArray(d) ? d.map(e => `${(e.loc || []).slice(1).join('.')}: ${e.msg}`).join('; ')
                                     : (d || `The request failed (${r.status})`));
  }
  return data;
}

function toast(message, isError) {
  const t = $('#toast');
  t.textContent = (isError ? '' : '✓ ') + tr(message);
  t.className = isError ? 'err' : '';
  t.style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.style.display = 'none'; }, isError ? 6000 : 2600);
}

const LOC = () => (I18N.lang === 'cs' ? 'cs-CZ' : 'en-GB');
const can = perm => S.user.role !== 'manager' || !!(S.user.permissions && S.user.permissions[perm]);
const isReviewer = () => S.user.role === 'mayor' || S.user.role === 'manager';
const fmtDate = iso => (iso ? new Date(iso).toLocaleString(LOC(), {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '–');
const fmtDay = iso => (iso ? new Date(iso).toLocaleDateString(LOC(), {day: 'numeric', month: 'short', year: 'numeric'}) : '–');
const num = n => Number(n || 0).toLocaleString(LOC());
const qs = obj => Object.entries(obj).filter(([, v]) => v !== '' && v != null && v !== false).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const badge = (text, cls) => `<span class="badge ${cls || ''}">${esc(text)}</span>`;
const statusBadge = s => badge(s, STATUS_BADGE[s] || '');
// Four colours, most serious first. Each has its own symbol and words, so colour is never the only signal.
const TIERS = ['red', 'orange', 'yellow', 'blue'];
const TIER_SYMBOL = {red: '▲', orange: '◆', yellow: '■', blue: '●'};
const TIER_NAME = {red: 'Red: threat to life, or aimed at family', orange: 'Orange: indirect threat or serious abuse',
                   yellow: 'Yellow: threat to property', blue: 'Blue: claim to check'};
const tierOptions = sel => TIERS.map(t => `<option value="${t}" ${sel === t ? 'selected' : ''}>${TIER_NAME[t]}</option>`).join('');
const flagName = t => tr(FLAG[t] || t);
const tierBadge = f => `<span class="badge ${f.tier}" data-tip="${TIER_NAME[f.tier] || ''}">${TIER_SYMBOL[f.tier] || '◆'} ${esc(flagName(f.flag_type))}</span>`;
const empty = text => `<div class="empty">${esc(text)}</div>`;

function authorHtml(a) {
  const until = a.revealed_until ? new Date(a.revealed_until).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '';
  return `<b data-notr>${esc(a.label)}</b>`
    + (a.masked ? ` <span class="badge" data-tip="Real names are hidden. This is a made-up stand-in name. Only the mayor can show the real one, with a reason.">stand-in name</span>`
      : a.pseudonymised ? ` <span class="badge" data-tip="Your account shows pseudonyms. The mayor can allow names.">pseudonym</span>` : '')
    + (until ? ` <span class="badge yellow" data-tip="You asked to see this real name. It is hidden again afterwards.">${L('real name, shown until', 'skutečné jméno, zobrazeno do')} ${esc(until)}</span>` : '')
    + (a.is_official ? ' <span class="badge ok">✓ official</span>' : '');
}
function toneHtml(an) {
  if (!an) return '';
  return `<span class="tone" data-tip="${esc(tr(an.rationale || ''))}"><i style="background:var(--s${an.tone_level})"></i>${L('Level', 'Stupeň')} ${an.tone_level} · ${esc(tr(TONE[an.tone_level]))}</span>`;
}
// The hand-written English version of a demo comment. Shown at once when the interface is in English.
function enHtml(it) {
  if (!it.text_en) return '';
  const show = I18N.lang === 'en';
  return `<div class="en" ${show ? '' : 'hidden'}><span class="enl">English, written for the demo:</span><div data-notr>${esc(it.text_en)}</div></div>
    <button type="button" class="link enb" data-act="en">${show ? 'Hide English' : 'Show in English'}</button>`;
}
const protectedBadge = an => (an && an.protected_person_id ? `<span class="badge red" data-tip="This text names someone on your list of people to look out for.">▲ names a protected person</span>` : '');
// Pictures attached to a post or comment, with the words found inside them.
function mediaHtml(it) {
  const CONCERN = {threat: ['red', 'the picture looks like a threat'], abuse: ['orange', 'the picture looks abusive']};
  const figures = mediaFigures(it);
  return figures && it.pictures_hidden ? `<details class="pichide"><summary>Picture hidden while names are hidden. It may show names or faces. Show it</summary>${figures}</details>` : figures;
}
function mediaFigures(it) {
  const CONCERN = {threat: ['red', 'the picture looks like a threat'], abuse: ['orange', 'the picture looks abusive']};
  return (it.media || []).filter(m => m && m.kind === 'image' && /^(https:\/\/|\/mock-media\/|\/media\/)/.test(m.local || m.url || '')).map(m => `<figure class="media">
    <img src="${esc(m.local || m.url)}" alt="${esc(m.description || '')}" loading="lazy" referrerpolicy="no-referrer">
    <figcaption>${CONCERN[m.concern] ? `<span class="badge ${CONCERN[m.concern][0]}">${CONCERN[m.concern][1]}</span> ` : ''}
      ${m.description ? `<span><b>What the picture shows:</b> <span data-notr>${esc(m.description)}</span></span> ` : ''}
      ${m.text ? `<span><b>Words in the picture:</b> <span data-notr>${esc(m.text)}</span>${m.text_en && I18N.lang === 'en' ? ` <span class="muted" data-notr>(${esc(m.text_en)})</span>` : ''}</span>` : ''}
      ${!m.text && !m.description && m.text_source === 'unread' ? '<span class="badge yellow">The picture could not be read. A person has to look at it.</span>' : ''}
      ${m.text_source === 'claude' && !m.text ? '<span class="small muted">No words in the picture.</span>' : ''}</figcaption></figure>`).join('');
}
const notCzech = it => (it.analysis_status === 'not_czech' ? `<span class="badge yellow" data-tip="This text is not in Czech. The analysis reads Czech only, so a person has to read it.">not analysed: not Czech</span>` : '');
function itemCard(it, opt = {}) {
  const link = safeUrl(it.permalink);
  const flags = (it.flags || []).filter(f => f.status !== 'dismissed');
  const cls = ['item', opt.cls || '', it.kind === 'comment' && opt.thread ? 'reply' : '', opt.current ? 'current' : ''].join(' ');
  return `<article class="${cls}" data-id="${it.id}">
    <div class="meta">${authorHtml(it.author)}<span data-notr>${esc(it.source.name)}</span><span>${it.kind}</span>
      <span class="nowrap">${fmtDate(it.posted_at)}</span>${it.analysis_status === 'pending' ? badge('waiting for analysis') : ''}
      ${it.analysis_status === 'error' ? badge('needs a human look', 'yellow') : ''}${notCzech(it)}</div>
    <p class="text" data-notr>${esc(it.text)}</p>${enHtml(it)}${mediaHtml(it)}
    <div class="foot">${toneHtml(it.analysis)}${flags.map(tierBadge).join('')}${protectedBadge(it.analysis)}
      ${opt.current ? '' : `<a href="#/content/${it.id}">Open thread</a>`}
      ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${isDemoLink(link) ? 'Open on the demo page' : 'Original on Facebook'}</a>` : ''}</div>
  </article>`;
}

// ------------------------------------------------------------------ charts (inline SVG)

function vbars(rows, unit, color) {
  if (!rows.length) return empty('No data yet');
  const W = 640, H = 190, L = 34, B = 24, T = 8, max = Math.max(...rows.map(r => r.value), 1);
  const step = (W - L) / rows.length, bw = Math.max(4, Math.min(34, step - 2)), h = H - B - T;
  const top = Math.ceil(max / 4) * 4 || 4;
  let out = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(unit)}">`;
  for (let g = 0; g <= 4; g++) {
    const y = T + h - (h * g) / 4;
    out += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="var(--grid)"/><text x="${L - 6}" y="${y + 4}" text-anchor="end">${Math.round((top * g) / 4)}</text>`;
  }
  rows.forEach((r, i) => {
    const bh = Math.max(r.value ? 2 : 0, (h * r.value) / top), x = L + i * step + (step - bw) / 2, y = T + h - bh, rr = Math.min(4, bh);
    out += `<path class="hit" data-tip="${esc(r.label)}: ${num(r.value)}" fill="${color || 'var(--c1)'}" d="M${x},${T + h}V${y + rr}q0,-${rr} ${rr},-${rr}h${bw - 2 * rr}q${rr},0 ${rr},${rr}V${T + h}z"/>`;
    if (i === 0 || i === rows.length - 1 || rows.length <= 8) out += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(r.short)}</text>`;
  });
  return out + '</svg>';
}
function hbars(rows) {
  if (!rows.length) return empty('Nothing here');
  const max = Math.max(...rows.map(r => r.value), 1);
  return `<table><tbody>${rows.map(r => `<tr><td style="width:46%">${r.swatch ? `<span class="tone"><i style="background:${r.swatch}"></i>${esc(r.label)}</span>` : esc(r.label)}</td>
    <td><svg viewBox="0 0 200 14" preserveAspectRatio="none" style="height:14px"><rect class="hit" data-tip="${esc(r.label)}: ${num(r.value)}" width="${Math.max(r.value ? 2 : 0, (200 * r.value) / max)}" height="14" rx="3" fill="${r.color || 'var(--c1)'}"/></svg></td>
    <td class="num"><b>${num(r.value)}</b></td></tr>`).join('')}</tbody></table>`;
}

// ------------------------------------------------------------------ session and shell

function signOut() {
  S.token = S.user = S.counts = null;
  store.set(TOKEN_KEY, null);
  clearInterval(S.timer);
  render();
}

async function boot() {
  try { S.demoTools = !!(await api('GET', '/api/demo')).enabled; } catch { S.demoTools = false; }
  if (S.token) {
    try {
      S.user = await api('GET', '/api/auth/me');
      if (S.user.role === 'admin') {
        S.munis = await api('GET', '/api/admin/municipalities');
        if (!S.munis.some(m => m.id === S.muni)) S.muni = null;
      }
    } catch { S.token = S.user = null; store.set(TOKEN_KEY, null); }
    if (S.user && (S.user.role === 'admin') !== (PORTAL === 'admin')) { S.token = S.user = null; store.set(TOKEN_KEY, null); }
  }
  render();
}

// Public demo: the sign-in form is already filled in with the mayor of the
// made-up town, so a visitor needs one click and nothing else. Everything
// behind it runs against sample data held in the browser (see demo/demo.js).
const DEMO_LOGIN = {email: 'starostka@ukazka.test', password: 'demo'};
function loginView() {
  $('#app').innerHTML = `<div class="login">${langSwitch()}<div class="card">
    <p class="demotag" data-notr>Live demo · sample data</p>
    <h1 data-notr>Strážce starosty</h1><p class="sub">${PORTAL === 'admin' ? 'Platform administration. Mayors and assistants sign in on a different page.' : 'Sign in to review what is being said about your municipality.'}</p>
    <form data-form="login"><div class="field"><label for="le">Email</label><input id="le" name="email" type="email" autocomplete="username" required value="${DEMO_LOGIN.email}"></div>
    <div class="field"><label for="lp">Password</label><input id="lp" name="password" type="password" autocomplete="current-password" required value="${DEMO_LOGIN.password}"></div>
    <p class="err" id="lerr" hidden></p><button class="primary big">Enter the demo</button></form></div>
    <p class="small muted" style="text-align:center">You are signing in as the mayor of <b data-notr>Smyšlenkov (ukázka)</b>, a made-up town. Every post, claim and request is sample data held in this page; no real municipality is involved and nothing leaves your browser.</p>
    <div id="demo"></div></div>`;
  translateDom($('#app'));
}

// Mock data buttons. The server offers them only when it was started with CIVSHIELD_DEMO_TOOLS=1.
// The mock data lives in its own made-up town with its own accounts, so real towns are never touched.
async function demoBox(state, note) {
  const box = $('#demo');
  if (!box) return;
  try { state = state || await api('GET', '/api/demo'); } catch { return; }
  if (!$('#demo') || !state.enabled) return;
  const fb = state.loaded
    ? L(`Facebook: ${state.items} posts and comments, ${state.flags} flagged, ${state.reviews} account reviews.`,
        `Facebook: ${state.items} příspěvků a komentářů, ${state.flags} označených, ${state.reviews} posouzení účtů.`)
    : L('Facebook: not loaded.', 'Facebook: nenahráno.');
  const any = state.loaded;
  box.innerHTML = `<div class="card demo"><h2>Mock data</h2>
    <p class="small" data-notr>${esc(fb)}</p>
    ${note ? `<p class="small ${note.bad ? 'err' : 'okmsg'}" data-notr>${esc(note.text)}</p>` : ''}
    <div class="row"><button type="button" class="primary" data-act="demo" data-do="enter">Try with mock data</button>
    <button type="button" class="danger" data-act="demo" data-do="empty" ${any ? '' : 'disabled'}>Delete mock data</button></div>
    <p class="small muted">A made-up town with posts, flags, alerts and evidence, for showing every screen. It is kept in its own town with its own accounts: deleting it never touches real data.</p>
    <p class="small muted" data-notr>${esc(L(`Mock town: ${state.municipality}. Mayor: ${state.mayor}, assistant: ${state.manager}.`,
      `Ukázkové město: ${state.municipality}. Starostka: ${state.mayor}, asistent: ${state.manager}.`))}</p></div>`;
  translateDom(box);
}

// The few things used every day sit at the top. Everything else is under one entry.
// Navigation in three groups: what to do every day, what to look back at, and how it is set up.
const ICON_PATHS = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10', inbox: 'M4 4h16v12H4zM4 13h5l1 3h4l1-3h5', rumour: 'M4 5h16v10H9l-5 4z',
  alert: 'M12 3l10 18H2zM12 10v4M12 17v.5', chat: 'M3 5h18v11H8l-5 4zM7 9h10M7 12h6', chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  trend: 'M3 17l6-6 4 4 8-8M15 7h6v6', people: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-7 7-7s7 3 7 7M17 11a3 3 0 100-6M22 21c0-3-2-5-4-6',
  file: 'M6 2h9l5 5v15H6zM14 2v6h6', plug: 'M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0zM12 18v4', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', doc: 'M7 3h10v18H7zM10 8h4M10 12h4M10 16h2', help: 'M12 22a10 10 0 100-20 10 10 0 000 20zM9.5 9a2.5 2.5 0 015 .5c0 2-2.5 2-2.5 4M12 17v.5',
  user: 'M12 12a5 5 0 100-10 5 5 0 000 10zM3 22c0-5 4-8 9-8s9 3 9 8', act: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3',
};
const icon = n => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON_PATHS[n] || ICON_PATHS.doc}"/></svg>`;
const NAV_GROUPS = () => [
  [L('Every day', 'Každý den'), [['overview', L('Home', 'Přehled'), null, 'home'], ['review', L('To review', 'Ke kontrole'), 'flags', 'inbox'],
    ['rumours', L('Rumours and answers', 'Fámy a odpovědi'), 'groups', 'rumour'], ['alerts', L('Early warnings', 'Včasná varování'), 'alerts', 'alert'],
    ['feed', L('Conversations', 'Konverzace'), null, 'chat']]],
  [L('Look back', 'Přehledy'), [['insights', L('Summary', 'Souhrn'), null, 'chart'], ['trends', L('Trends and elections', 'Trendy a volby'), null, 'trend'],
    ['reviews', L('Accounts to check', 'Účty k prověření'), 'reviews', 'eye'], ['evidence', L('Proof files', 'Důkazní soubory'), null, 'file']]],
  [L('Set up', 'Nastavení'), [['settings', L('Settings', 'Nastavení'), null, 'plug']]],
];
const SET_ROUTES = new Set(['settings', 'apis', 'expenses', 'pages', 'groups', 'profiles', 'scans', 'sources', 'kb', 'protected', 'users', 'connect']);
const isSet = name => SET_ROUTES.has(name) && !(S.user && S.user.role === 'admin' && !S.muni);
const NAV_SET = () => [
  [L('Settings', 'Nastavení'), [['settings', L('What is running', 'Co právě běží'), null, 'home'], ['apis', L('APIs and keys', 'API a klíče'), null, 'plug'],
    ['expenses', L('API spending', 'Výdaje za API'), null, 'chart']]],
  [L('Sources', 'Zdroje'), [['pages', L('Facebook pages', 'Facebookové stránky'), null, 'doc'], ['groups', L('Groups', 'Skupiny'), null, 'people'],
    ['profiles', L('Profiles of people', 'Profily osob'), null, 'user'], ['scans', L('Suspicious accounts', 'Podezřelé účty'), null, 'eye'],
    ['kb', L('Documents and websites', 'Dokumenty a weby'), null, 'file']]],
  [L('People', 'Lidé'), [['protected', L('People we protect', 'Chránění lidé'), null, 'shield'],
    ...(S.user.role === 'mayor' ? [['users', L('Managers and assistants', 'Manažeři a asistenti'), null, 'people']] : [])]],
  [L('Facebook', 'Facebook'), [['connect', L('Facebook and extension', 'Facebook a rozšíření'), null, 'plug']]],
];
const MORE = [['flags', 'All flagged items'], ['authors', 'Accounts']];
const MORE_ROUTES = new Set(['flags', 'authors', 'audit', 'account']);
function shell(active, id) {
  const u = S.user, tenant = u.role !== 'admin' || S.muni;
  if (active === 'content') active = 'feed';
  const C = is106(active) ? S.c106 : S.counts;
  const link = ([route, label, count, ic]) => `<a href="#/${route}" ${active === route ? 'aria-current="page"' : ''}><span class="lbl">${ic ? icon(ic) : ''}<span>${label}</span></span>${count && C && C[count] ? `<span class="count ${(count === 'flags' && C.urgent) || count === 'newq' ? 'urgent' : ''}">${C[count]}</span>` : ''}</a>`;
  let nav = '';
  if (u.role === 'admin') nav += link(['admin', 'Municipalities']) + link(['users', 'All users']) + link(['audit', 'Audit log']) + '<div class="sep"></div>';
  if (tenant) {
    const inSet = isSet(active);
    const groups = is106(active) ? NAV106() : inSet ? NAV_SET() : NAV_GROUPS();
    if (inSet) nav += `<a class="navback" href="#/overview">← ${L('Back to monitoring', 'Zpět na sledování')}</a>`;
    nav += groups.map(([title, rows], i) => {
      const extra = '';
      const here = rows.some(r => r[0] === active) || (extra && active === 'users');
      const key = 'cs_nav_' + (is106(active) ? '106_' : inSet ? 'set_' : '') + i;
      let open = true;
      try { open = here || i === 0 || store.get(key) !== '0'; } catch { /* keep open */ }
      return i === 0 ? `<div class="navgroup"><div class="navtitle" data-notr>${title}</div>${rows.map(link).join('')}</div>`
        : `<details class="navgroup" data-navkey="${key}" ${open ? 'open' : ''}><summary class="navtitle" data-notr>${title}</summary>${rows.map(link).join('')}${extra}</details>`;
    }).join('');
  }
  let more = tenant ? MORE.map(link).join('') : '';
  if (u.role === 'mayor') more += link(['audit', 'Audit log']);
  more += link(['account', 'My account']);
  nav += `<details class="more" ${MORE_ROUTES.has(active) && !(u.role === 'admin' && active !== 'account' && !MORE.some(m => m[0] === active)) ? 'open' : ''}><summary>Settings and more</summary>${more}</details>`;
  const where = u.role === 'admin'
    ? `<label for="muni" class="small" style="padding:0 8px">Working in</label><select id="muni" data-change="muni"><option value="">Choose a municipality…</option>${S.munis.map(m => `<option value="${m.id}" ${m.id === S.muni ? 'selected' : ''} data-notr>${esc(m.name)}</option>`).join('')}</select>`
    : `<div class="where" data-notr>${esc(u.municipality ? u.municipality.name : '')}</div>`;
  return `${partSwitch(active)}<div class="shell"><aside class="side">
    <div class="top"><a class="brand" href="#/" data-notr><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3l11 4v8c0 7-4.6 12-11 14C9.600 27 5 22 5 15V7z" fill="var(--c1)"/></svg>Strážce starosty</a>
      <button type="button" class="menu" data-act="menu" aria-expanded="false">Menu</button></div>
    <div class="drawer">${where}<nav class="nav" aria-label="Sections">${nav}</nav>
    <div class="dbstatus" id="dbstatus" aria-live="polite"></div>
    ${langSwitch()}
    <div class="who"><div><b data-notr>${esc(u.full_name)}</b><span>${esc(u.role)}</span></div>
      <button data-act="signout">Sign out</button></div></div>
  </aside><main id="main"><p class="loading">Loading…</p></main></div>`;
}

async function loadCounts() {
  if (S.user.role === 'admin' && !S.muni) { S.counts = null; return; }
  try {
    const o = await api('GET', '/api/overview');
    S.counts = {flags: o.flags.open, alerts: o.alerts_open, reviews: o.account_reviews_open,
                groups: o.claim_groups_open, urgent: o.categories ? o.categories.urgent_open : 0};
    S.overview = o;
  } catch { S.counts = null; }
}

const TENANT_VIEWS = new Set(['a106', 'a106mail', 'a106req', 'a106new', 'a106drafts', 'a106batch', 'a106settings', 'connect', 'overview', 'review', 'protected', 'insights', 'feed', 'content', 'flags', 'reviews', 'alerts', 'authors', 'sources', 'kb', 'trends', 'rumours', 'evidence', 'settings', 'apis', 'pages', 'groups', 'profiles', 'scans', 'expenses']);

async function render() {
  if (!S.user) { clearInterval(S.timer); return loginView(); }
  const [path, query] = (location.hash.replace(/^#\/?/, '') || (S.user.role === 'admin' ? 'admin' : 'overview')).split('?');
  const [name, id] = path.split('/');
  clearInterval(S.timer);
  const q = Object.fromEntries(new URLSearchParams(query || ''));
  if (TENANT_VIEWS.has(name) && S.user.role === 'admin' && !S.muni) { location.hash = '#/admin'; return; }
  // pages a role has no use for lead home instead of to an error
  if ((name === 'users' || name === 'audit') && S.user.role === 'manager') { location.hash = '#/overview'; return; }
  const view = VIEWS[name] || VIEWS.overview;
  await Promise.all([loadCounts(), S.user.role !== 'admin' || S.muni ? load106Counts() : null]);
  if (!S.user) return loginView();          // the session ended while the page was loading
  const same = S.route && S.route.name === name;          // same page redrawn after an action: no fade, keep the place
  const y = same ? scrollY : 0;
  $('#app').innerHTML = shell(name, id);
  translateDom($('#app'));
  S.route = {name, id, q};
  const main = $('#main');
  loadDbStatus();
  try {
    main.innerHTML = await view(q, id);
    wireLabels(main);
    if (name === 'feed') startFeedPolling();
  } catch (e) {
    main.innerHTML = `<div class="card"><p class="err">${esc(tr(e.message))}</p></div>`;
  }
  translateDom(main);
  if (!same) main.classList.add('fade');
  scrollTo(0, y);
}
const refresh = () => render();

// Whether the database answers, in words, at the bottom of the menu.
async function loadDbStatus() {
  let ok = true;
  try { await api('GET', '/api/health'); } catch { ok = false; }
  const box = $('#dbstatus');
  if (box) box.innerHTML = `<div><span class="dot ${ok ? 'ok' : 'bad'}" aria-hidden="true"></span>${tr('Facebook data')}: ${ok ? tr('connected') : tr('not reachable')}</div>`;
}

// Tie every visible label to its control, so screen readers and click-on-label both work.
let labelSeq = 0;
function wireLabels(root) {
  root.querySelectorAll('.field').forEach(field => {
    const label = field.querySelector('label:not(.check)'), control = field.querySelector('input, select, textarea');
    if (label && control && !label.htmlFor) {
      control.id = control.id || `f${++labelSeq}`;
      label.htmlFor = control.id;
    }
  });
}

// ------------------------------------------------------------------ views

const VIEWS = {};


VIEWS.overview = async () => {
  const o = S.overview || await api('GET', '/api/overview');
  const analyzers = S.user.role === 'manager' ? [] : await api('GET', '/api/analysis/analyzers');
  const days = o.items.per_day.map(d => ({label: fmtDay(d.date), short: new Date(d.date).toLocaleDateString(LOC(), {day: 'numeric', month: 'short'}), value: d.items}));
  const tone = TONE.map((label, i) => ({label: `${i} · ${tr(label)}`, value: o.tone_levels[i], color: `var(--s${i})`, swatch: `var(--s${i})`}));
  const types = Object.entries(o.flags.open_by_type).map(([t, n]) => ({label: flagName(t), value: n})).sort((a, b) => b.value - a.value);
  const run = o.last_run;
  const reviewed = o.flags.confirmed + o.flags.escalated + o.flags.dismissed;
  const open = o.flags.open, threats = o.flags.open_by_type.threat || 0, fresh = o.items.last_24h;
  const reviewer = isReviewer();
  return `<h1 data-notr>${esc(o.municipality.name)}</h1>
  <p class="sub">What needs a person's attention now. Nothing here has any consequence until someone confirms it.</p>
  <div class="bigcards">
    <section class="bigcard ${open ? 'todo' : 'calm'}"><div class="n">${num(open)}</div>
      <h2>${L(open === 1 ? 'item needs your review' : 'items need your review', open === 1 ? 'položka čeká na vaše posouzení' : open >= 2 && open <= 4 ? 'položky čekají na vaše posouzení' : 'položek čeká na vaše posouzení')}</h2>
      ${open ? `<a class="btn primary big" href="#/${reviewer ? 'review' : 'flags'}">Start reviewing</a>` : '<p>Nothing is waiting for you. Everything has been reviewed.</p>'}</section>
    <section class="bigcard ${threats ? 'alarm' : 'calm'}"><div class="n">${num(threats)}</div>
      <h2>${L(threats === 1 ? 'possible threat' : 'possible threats', threats === 1 ? 'možná výhrůžka' : threats >= 2 && threats <= 4 ? 'možné výhrůžky' : 'možných výhrůžek')}</h2>
      ${threats ? `<a class="btn big" href="#/${reviewer ? 'review' : 'flags'}?flag_type=threat">Look at these first</a>` : '<p>No possible threats are waiting.</p>'}</section>
    <section class="bigcard"><div class="n">${num(fresh)}</div>
      <h2>${L('new posts and comments in the last 24 hours', 'nových příspěvků a komentářů za posledních 24 hodin')}</h2>
      <a class="btn big" href="#/feed">Read the conversations</a></section>
  </div>
  <h3>Waiting, by colour</h3>
  <div class="tiles">${TIERS.map(t => `<a class="tile tier ${t}" href="#/${reviewer ? 'review' : 'flags'}?tier=${t}"><div class="n">${num(o.flags.open_by_tier[t])}</div><div class="l">${TIER_SYMBOL[t]} ${tr(TIER_NAME[t])}</div></a>`).join('')}</div>
  <h3>Other things to look at</h3>
  <div class="tiles">
    <a class="tile" href="#/alerts?status=open"><div class="n">${num(o.alerts_open)}</div><div class="l">Open pattern alerts</div></a>
    <a class="tile" href="#/reviews?status=open"><div class="n">${num(o.account_reviews_open)}</div><div class="l">Open account reviews</div></a>
    <div class="tile"><div class="n">${num(o.items.pending_analysis)}</div><div class="l">Waiting for the next analysis</div></div>
  </div>
  <div class="card"><h2>Reading the comments</h2><div class="actions">
    <button class="primary" data-act="analyse">Run analysis now</button>
    ${analyzers.length ? `<select id="analyzer" aria-label="Analyzer" data-tip="Which analyzer reads the comments">${analyzers.map(a => `<option value="${a.name}" ${a.default ? 'selected' : ''} ${a.configured ? '' : 'disabled'} data-notr>${esc(a.name)}${a.default ? L(' (default)', ' (výchozí)') : ''}${a.configured ? '' : L(' – not set up', ' – není nastaven')}</option>`).join('')}</select>
      <label class="check" data-tip="Reads every item again with the chosen analyzer. Flags a person already reviewed are kept."><input type="checkbox" id="reanalyse">Re-read everything</label>` : ''}
    ${can('can_manage_sources') ? '<button data-act="ingest">Fetch new posts</button>' : ''}</div>
    <p class="small muted" style="margin-top:12px">${run ? L(`Last analysis ${fmtDate(run.finished_at || run.started_at)} (${esc(run.analyzer)}): ${num(run.items_scanned)} read, ${num(run.items_flagged)} flagged.`,
        `Poslední rozbor ${fmtDate(run.finished_at || run.started_at)} (${esc(run.analyzer)}): přečteno ${num(run.items_scanned)}, označeno ${num(run.items_flagged)}.`) : 'No analysis has run yet.'}
      ${L(`Sources last checked ${fmtDate(o.last_synced_at)}.`, `Zdroje naposledy zkontrolovány ${fmtDate(o.last_synced_at)}.`)}</p>
    ${o.items.needs_human_look ? `<p style="margin-top:10px">${badge(String(o.items.needs_human_look), 'yellow')} ${L('could not be analysed and need a person to read them.', 'se nepodařilo rozebrat a musí je přečíst člověk.')} <a href="#/feed?analysis_status=error">Show them</a></p>` : ''}
    ${o.items.not_czech ? `<p style="margin-top:10px">${badge(String(o.items.not_czech), 'yellow')} ${L('are not in Czech. The analysis reads Czech only, so a person has to read them.', 'není česky. Rozbor čte jen češtinu, proto je musí přečíst člověk.')} <a href="#/feed?analysis_status=not_czech">Show them</a></p>` : ''}
  </div>
  <details class="card fold"><summary>More numbers and charts</summary>
  <div class="grid" style="margin-top:14px">
    <div class="card w8"><h2>Posts and comments per day</h2><p class="small muted">Last 14 days, all watched sources</p>${vbars(days, L('Posts and comments per day', 'Příspěvky a komentáře za den'))}</div>
    <div class="card w4"><h2>Open flags by reason</h2>${hbars(types)}</div>
    <div class="card w8"><h2>Tone of everything analysed</h2><p class="small muted">Levels 0 and 1 are legitimate criticism and are never flagged</p>${hbars(tone)}</div>
    <div class="card w4"><h2>Review so far</h2>
      <dl class="kv"><dt>Confirmed</dt><dd>${num(o.flags.confirmed)}</dd><dt>Escalated</dt><dd>${num(o.flags.escalated)}</dd>
      <dt>Dismissed</dt><dd>${num(o.flags.dismissed)}</dd><dt>False-alert rate</dt><dd>${reviewed ? (o.flags.false_alert_rate * 100).toFixed(0) + ' % ' + L('of', 'z') + ' ' + reviewed : 'nothing reviewed yet'}</dd>
      <dt>Items stored</dt><dd>${num(o.items.total)}</dd><dt>Sources</dt><dd>${num(o.sources)}</dd></dl></div>
  </div></details>`;
};

// ---- review, one flagged item at a time
VIEWS.review = async q => {
  if (!isReviewer()) { location.hash = '#/flags'; return ''; }
  const data = await api('GET', '/api/flags?' + qs({status: 'open', flag_type: q.flag_type, tier: q.tier, limit: 100}));
  S.skipped = S.skipped || new Set();
  const left = data.items.filter(f => !S.skipped.has(f.id));
  const pick = (params, label) => `<a href="#/review${qs(params) ? '?' + qs(params) : ''}" ${(q.flag_type || '') === (params.flag_type || '') && (q.tier || '') === (params.tier || '') ? 'aria-current="page"' : ''}>${label}</a>`;
  const DID = {confirm: 'a problem', dismiss: 'fine', escalate: 'for a lawyer'};
  const undoBar = S.lastDecision ? `<div class="undobar"><span>${L('You marked the last one as', 'Poslední položku jste označili jako')} <b>${DID[S.lastDecision.did]}</b>.</span><button class="big" data-act="undoLast">↶ Undo</button></div>` : '';
  const head = `<h1>Needs your attention</h1><p class="sub">Read the comment and the reason, then choose. You can always change a decision later.</p>${undoBar}
    <div class="tabs">${pick({}, 'All kinds')}${TIERS.map(t => pick({tier: t}, `<span class="dot ${t}"></span>${TIER_NAME[t]}`)).join('')}</div>`;
  if (!left.length) {
    return `${head}<div class="card done"><div class="tick" aria-hidden="true">✓</div><h2>All done</h2><p>Nothing more is waiting for your review.</p>
      <div class="actions" style="justify-content:center"><a class="btn primary big" href="#/overview">Back to home</a>
      ${S.skipped.size ? '<button class="big" data-act="unskip">Show the skipped items again</button>' : ''}</div></div>`;
  }
  const f = left[0], c = f.content;
  return `${head}
  <p class="progress">${L(`${left.length} waiting`, `Čeká: ${left.length}`)} · <a href="#/flags">See them all as a list</a></p>
  <article class="onecard ${f.tier}">
    <div class="kind">${TIER_SYMBOL[f.tier] || '◆'} ${esc(flagName(f.flag_type))} <span class="kindnote">${TIER_NAME[f.tier] || ''}</span></div>
    <div class="meta">${authorHtml(c.author)}<span data-notr>${esc(c.source.name)}</span><span class="nowrap">${fmtDate(c.posted_at)}</span></div>
    <p class="text" data-notr>${esc(c.text)}</p>${enHtml(c)}${mediaHtml(c)}
    <div class="whybox"><b>Why it was flagged:</b> <span>${esc(f.reason)}</span></div>
    <div class="choices">
      <button class="big yes" data-act="decide" data-id="${f.id}" data-do="confirm">Yes, this is a problem</button>
      <button class="big no" data-act="decide" data-id="${f.id}" data-do="dismiss">No, this is fine</button>
      <button class="big" data-act="skip" data-id="${f.id}">Skip for now</button>
    </div>
    <div class="foot"><a href="#/content/${c.id}">Read the whole conversation</a>
      <button class="link" data-act="decide" data-id="${f.id}" data-do="escalate">Hand to a lawyer</button>${f.flag_type === 'contradicts_official_data' && isReviewer() ? `<button type="button" class="link" data-act="reply" data-id="${f.id}">Draft a reply</button>` : ''}</div>
    <div class="replybox" hidden></div>
  </article>`;
};

// ---- insights: the community, the pressure, the accounts to look at
// What an account did, in words. The server sends the English sentence and the counts behind it.
function summaryText(r) {
  if (I18N.lang !== 'cs' || !r.by_type) return r.summary;
  const f = (n, one, few, many) => `${n} ${n === 1 ? one : n <= 4 ? few : many}`;
  const parts = {threat: n => f(n, 'výhrůžka', 'výhrůžky', 'výhrůžek'), offensive: n => f(n, 'urážlivý komentář', 'urážlivé komentáře', 'urážlivých komentářů'),
    contradicts_official_data: n => f(n, 'komentář opakující tvrzení v rozporu s dokumenty obce', 'komentáře opakující tvrzení v rozporu s dokumenty obce', 'komentářů opakujících tvrzení v rozporu s dokumenty obce'),
    no_source: n => f(n, 'konkrétní tvrzení bez zdroje', 'konkrétní tvrzení bez zdroje', 'konkrétních tvrzení bez zdroje'),
    impersonation: n => f(n, 'položka označená jako vydávání se za obec', 'položky označené jako vydávání se za obec', 'položek označených jako vydávání se za obec')};
  return Object.keys(parts).filter(t => r.by_type[t]).map(t => parts[t](r.by_type[t])).join('; ') + `, ${r.days === 1 ? 'v 1 dni' : 've ' + r.days + ' dnech'}`;
}
function accountRows(rows, emptyText) {
  if (!rows.length) return empty(emptyText);
  return rows.map(r => `<article class="item"><div class="meta"><a href="#/authors/${r.author.id}">${authorHtml(r.author)}</a><span>${fmtDay(r.first)} – ${fmtDay(r.last)}</span></div>
    <p class="text">${esc(summaryText(r))}</p>
    <div class="foot">${r.content_ids.slice(0, 5).map((cid, i) => `<a href="#/content/${Number(cid)}">${L('Item', 'Položka')} ${i + 1}</a>`).join('')}${r.content_ids.length > 5 ? `<span class="muted">${L('and', 'a dalších')} ${r.content_ids.length - 5}${L(' more', '')}</span>` : ''}</div></article>`).join('');
}
VIEWS.insights = async q => {
  const per = await period(q);
  const d = await api('GET', '/api/insights?' + qs({since: per.from, until: per.to}));
  const days = d.window_days;
  const c = d.community, p = d.pressure, k = p.concentration, fc = c.false_claims, rf = c.replies_to_flagged;
  const pct = v => (v == null ? '–' : Math.round(v * 100) + '%');
  const stanceRows = obj => Object.entries(obj).filter(([s]) => STANCE[s]).map(([s, n]) => ({label: tr(STANCE[s]), value: n, color: STANCE_COLOR[s], swatch: STANCE_COLOR[s]}));
  const en = [
    `<b>${num(c.accounts_active)} accounts</b> wrote ${num(c.items)} posts and comments in the chosen period (${days} days).`,
    `By what they wrote: <b>${num(c.accounts_by_stance.supportive)}</b> mostly supportive, <b>${num(c.accounts_by_stance.critical)}</b> mostly critical without abuse, <b>${num(c.accounts_by_stance.hostile)}</b> wrote at least one hostile item, ${num(c.accounts_by_stance.mixed + c.accounts_by_stance.neutral)} mixed or without a clear position.`,
    k.flagged_items ? `Flagged items are concentrated: <b>${num(k.accounts_for_half)} account${k.accounts_for_half === 1 ? '' : 's'}</b> wrote half of all ${num(k.flagged_items)} flagged items, and the three most flagged accounts wrote ${pct(k.top3_share)}. ${num(k.accounts_with_flags)} of ${num(c.accounts_active)} accounts have any flag at all.` : 'No item is currently flagged.',
    `Claims that contradict municipal records: <b>${num(fc.items)} items from ${num(fc.accounts)} account${fc.accounts === 1 ? '' : 's'}</b>. ${num(fc.countering_accounts)} account${fc.countering_accounts === 1 ? '' : 's'} replied to correct them, ${num(fc.backing_accounts)} backed them.`,
    `Under all flagged comments: <b>${num(rf.countering_accounts)}</b> account${rf.countering_accounts === 1 ? '' : 's'} pushed back, <b>${num(rf.backing_accounts)}</b> backed the flagged comment.`,
    `Aimed at the mayor, officials or their families: ${num(p.items)} items from ${num(p.accounts)} accounts, of which <b>${num(p.abusive_items)} abusive or threatening, from ${num(p.abusive_accounts)} account${p.abusive_accounts === 1 ? '' : 's'}</b>.`,
    c.reactions.avg_on_flagged != null ? `Flagged items drew ${c.reactions.avg_on_flagged} reactions on average, other items ${c.reactions.avg_on_other}.` : '',
  ];
  const cs = [
    `<b>${P.account(c.accounts_active)}</b>: tolik účtů napsalo ve zvoleném období (${days} dní) celkem ${num(c.items)} příspěvků a komentářů.`,
    `Podle toho, co psaly: <b>${num(c.accounts_by_stance.supportive)}</b> převážně podporující, <b>${num(c.accounts_by_stance.critical)}</b> převážně kritické bez urážek, <b>${num(c.accounts_by_stance.hostile)}</b> s alespoň jednou nepřátelskou položkou, ${num(c.accounts_by_stance.mixed + c.accounts_by_stance.neutral)} smíšené nebo bez jasného postoje.`,
    k.flagged_items ? `Označené položky se soustřeďují u několika účtů: polovinu ze všech ${num(k.flagged_items)} označených položek napsal tento počet účtů: <b>${num(k.accounts_for_half)}</b>. Tři nejčastěji označené účty napsaly ${pct(k.top3_share)}. Nějaké označení má ${num(k.accounts_with_flags)} z ${num(c.accounts_active)} účtů.` : 'Momentálně není označena žádná položka.',
    `Tvrzení v rozporu s dokumenty obce: <b>položek ${num(fc.items)}, účtů ${num(fc.accounts)}</b>. Účtů, které je v odpovědi opravily: ${num(fc.countering_accounts)}. Účtů, které je podpořily: ${num(fc.backing_accounts)}.`,
    `Pod všemi označenými komentáři: účtů, které nesouhlasily: <b>${num(rf.countering_accounts)}</b>; účtů, které označený komentář podpořily: <b>${num(rf.backing_accounts)}</b>.`,
    `Mířeno na starostu, úředníky nebo jejich rodiny: ${num(p.items)} položek od ${num(p.accounts)} účtů, z toho <b>urážlivých nebo výhrůžných ${num(p.abusive_items)}, od ${num(p.abusive_accounts)} účtů</b>.`,
    c.reactions.avg_on_flagged != null ? `Označené položky měly v průměru ${c.reactions.avg_on_flagged} reakcí, ostatní ${c.reactions.avg_on_other}.` : '',
  ];
  const findings = L(en, cs).filter(Boolean);

  const act = fillDays(c.activity || [], per.from, per.to);
  return `<h1>Summary</h1><p class="sub">What the stored posts and comments add up to. Counts of attitude come from the analysis and are approximate; they describe what was written, not who a person is.</p>
  ${periodBar('insights', per)}
  <div class="grid"><div class="card w8"><h2>${L('Posts and comments over time', 'Příspěvky a komentáře v čase')}</h2><p class="small muted">${L(`${num(c.items)} in total, ${act.unit}`, `Celkem ${num(c.items)}, ${act.unitCs}`)}</p>${vbars(act.rows.map(r => ({...r, value: r.items})), L('Posts and comments', 'Příspěvky a komentáře'))}</div>
    <div class="card w4"><h2>${L('Flagged over time', 'Označené v čase')}</h2><p class="small muted">${L('Items with an open or confirmed flag', 'Položky s otevřeným nebo potvrzeným označením')}</p>${vbars(act.rows.map(r => ({...r, value: r.flagged})), L('Flagged', 'Označené'), 'var(--red, #c0392b)')}</div></div>
  <div class="card"><h2>In short</h2><ul class="findings">${findings.map(f => `<li>${f}</li>`).join('')}</ul></div>
  <div class="grid">
    <div class="card"><h2>Accounts by attitude toward the municipality</h2><p class="small muted">${L(`${num(c.accounts_active)} active accounts, each counted once`, `Aktivních účtů: ${num(c.accounts_active)}, každý započítán jednou`)}</p>${hbars(stanceRows(c.accounts_by_stance))}</div>
    <div class="card"><h2>Posts and comments by attitude</h2><p class="small muted">${L(`${num(c.items_analysed)} analysed items`, `Rozebraných položek: ${num(c.items_analysed)}`)}</p>${hbars(stanceRows(c.items_by_stance))}</div>
    <div class="card w8"><h2>Items aimed at the mayor, officials or their families, per day</h2><p class="small muted">${L(`${num(p.items)} items in ${days} days`, `Položek: ${num(p.items)} za ${days} dní`)}</p>${vbars(fillDays(p.per_day.map(x => ({date: x.date, value: x.abusive + x.other})), per.from, per.to).rows.map(r => ({...r, value: r.value || 0})), L('Items per day', 'Položky za den'))}</div>
    <div class="card w4"><h2>Their tone</h2><p class="small muted">Levels 0 and 1 are legitimate criticism</p>${hbars(TONE.map((label, i) => ({label: `${i} · ${tr(label)}`, value: p.by_tone[i], color: `var(--s${i})`, swatch: `var(--s${i})`})))}</div>
    <div class="card w12 scroll"><h2>By source</h2><table><thead><tr><th>Source</th><th class="num">Accounts</th><th class="num">Items</th><th class="num">Supportive</th><th class="num">Critical</th><th class="num">Hostile</th><th class="num">No clear position</th></tr></thead><tbody>
      ${c.by_source.map(r => `<tr><td><a href="#/feed?source_id=${r.source_id}" data-notr>${esc(r.name)}</a></td><td class="num">${num(r.accounts)}</td><td class="num">${num(r.items)}</td><td class="num">${num(r.supportive)}</td><td class="num">${num(r.critical)}</td><td class="num">${num(r.hostile)}</td><td class="num">${num(r.neutral)}</td></tr>`).join('')}</tbody></table></div>
  </div>
  ${(d.protected || []).length ? `<h3>Pressure on protected people</h3>
  <p class="small muted">Comments on their own profiles, where those are watched, and comments elsewhere that name them.</p>
  <div class="card scroll"><table><thead><tr><th>Person</th><th class="num">Comments on own profile</th><th class="num">Named elsewhere</th><th class="num">Abusive or threatening</th><th class="num">Threats</th><th class="num">From accounts</th><th></th></tr></thead><tbody>
  ${d.protected.map(p => `<tr><td><b data-notr>${esc(p.name)}</b><div class="small muted">${RELATION[p.relation] || p.relation}${p.has_profile ? '' : ' · ' + tr('profile not watched')}</div></td>
    <td class="num">${p.has_profile ? num(p.on_own_profile) : '–'}</td><td class="num">${num(p.named_elsewhere)}</td>
    <td class="num">${p.abusive_or_threatening ? badge(String(p.abusive_or_threatening), 'red') : '0'}</td><td class="num">${num(p.threats)}</td><td class="num">${num(p.accounts)}</td>
    <td>${p.content_ids.slice(0, 3).map((cid, i) => `<a href="#/content/${Number(cid)}">${L('Item', 'Položka')} ${i + 1}</a>`).join(' ')}</td></tr>`).join('')}</tbody></table></div>` : ''}
  <h3>Accounts to look at: confirmed by a person</h3>
  <p class="small muted">What each account wrote, counted only from flags a reviewer confirmed.</p>
  ${accountRows(d.accounts_confirmed, 'Nothing confirmed yet. Review the flag queue first.')}
  <h3>Accounts to look at: raised by the analysis, not yet reviewed</h3>
  <p class="small muted">Pointers for where to look next. These counts carry no consequence until a person confirms the flags behind them.</p>
  ${accountRows(d.accounts_unreviewed, 'No unreviewed flags.')}`;
};

// ---- live feed
async function feedData(q) {
  const params = {limit: q.limit || 40, source_id: q.source_id, tier: q.tier, q: q.q, analysis_status: q.analysis_status,
                  flagged: q.flagged === 'true' ? 'true' : ''};
  return api('GET', '/api/feed?' + qs(params));
}
function feedList(feed) {
  const fresh = S.seen;
  const html = feed.items.map(it => itemCard(it, {cls: fresh && !fresh.has(it.id) ? 'new' : ''})).join('') || empty('No posts or comments match.');
  S.seen = new Set([...(S.seen || []), ...feed.items.map(i => i.id)]);
  return html;
}
async function flatFeed(q) {
  S.seen = null;
  const [feed, sources] = await Promise.all([feedData(q), api('GET', '/api/sources')]);
  const limit = Number(q.limit || 40);
  return `<h1>Search the conversations</h1><p class="sub">Every post and comment that matches, newest first. <a href="#/feed">Back to the groups</a></p>
  <form class="bar" data-form="feedFilter">
    <div class="grow"><input type="search" name="q" placeholder="Search the text" value="${esc(q.q || '')}" aria-label="Search the text"></div>
    <select name="source_id" aria-label="Source"><option value="">All sources</option>${sources.map(s => `<option value="${s.id}" ${String(s.id) === q.source_id ? 'selected' : ''} data-notr>${esc(s.name)}</option>`).join('')}</select>
    <select name="tier" aria-label="Flag tier"><option value="">Any colour</option>${tierOptions(q.tier)}</select>
    <label class="check"><input type="checkbox" name="flagged" value="true" ${q.flagged === 'true' ? 'checked' : ''}>Flagged only</label>
    <button>Apply</button>
    <label class="check"><input type="checkbox" data-change="live" ${S.live ? 'checked' : ''}>Refresh every 5 s</label>
  </form>
  <p class="small muted" id="feedCount">${P.item(feed.total)}${feed.total > limit ? L(`, showing the newest ${limit}`, `, zobrazeno nejnovějších ${limit}`) : ''}</p>
  <div id="feedList">${feedList(feed)}</div>
  ${feed.total > limit ? `<button data-act="more" data-limit="${Math.min(200, limit + 40)}">Show more</button>` : ''}`;
}

// ---- the watched sources laid out as on Facebook: group, its posts, the comments under each post
const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['all', 'Everything'], ['custom', 'Choose dates']];
function rangeWindow(range, q = {}) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const day = 86400000;
  if (range === 'all') return {};
  if (range === 'custom') {
    const from = q.from ? new Date(q.from + 'T00:00:00') : null, to = q.to ? new Date(q.to + 'T00:00:00') : null;
    return {since: from ? from.toISOString() : '', until: to ? new Date(+to + day).toISOString() : ''};
  }
  if (range === 'yesterday') return {since: new Date(start - day).toISOString(), until: start.toISOString()};
  if (range === '7' || range === '30') return {since: new Date(start - (Number(range) - 1) * day).toISOString()};
  return {since: start.toISOString()};
}
const avatar = a => `<span class="avatar" aria-hidden="true" data-notr>${esc((a.label || '?').trim().charAt(0).toUpperCase())}</span>`;
const whoHtml = a => (a.id && !a.is_official ? `<a class="whoa" href="#/authors/${a.id}">${authorHtml(a)}</a>` : authorHtml(a));
const liveFlags = it => (it.flags || []).filter(f => f.status !== 'dismissed');
const worst = it => { const o = ['red', 'orange', 'yellow', 'blue']; return liveFlags(it).map(f => f.tier).sort((x, y) => o.indexOf(x) - o.indexOf(y))[0] || ''; };
function fbComment(c, kids, depth) {
  const flags = liveFlags(c), link = safeUrl(c.permalink);
  return `<div class="fbc ${worst(c) ? 'hit ' + worst(c) : ''}" data-id="${c.id}">${avatar(c.author)}<div class="fbcb">
    <div class="bubble"><div class="fbh">${whoHtml(c.author)}${c.is_new ? '<span class="badge ok">new</span>' : ''}</div>
      <p class="text" data-notr>${esc(c.text)}</p>${enHtml(c)}${mediaHtml(c)}</div>
    <div class="fbf"><span class="nowrap">${fmtDate(c.posted_at)}</span>${c.reactions_count ? `<span>👍 ${num(c.reactions_count)}</span>` : ''}${toneHtml(c.analysis)}${flags.map(tierBadge).join('')}${protectedBadge(c.analysis)}${notCzech(c)}
      <a href="#/content/${c.id}">Details</a>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${isDemoLink(link) ? 'Demo page' : 'Facebook'}</a>` : ''}${flagBtn(c)}</div>
    ${(kids.get(c.id) || []).map(k => fbComment(k, kids, depth + 1)).join('')}</div></div>`;
}
function fbPost(p, windowed) {
  const ids = new Set(p.comments.map(c => c.id)), kids = new Map(), top = [];
  p.comments.forEach(c => { if (c.parent_id && ids.has(c.parent_id)) { kids.set(c.parent_id, [...(kids.get(c.parent_id) || []), c]); } else top.push(c); });
  // in a time window, older comments without a flag fold away so the new ones stand out
  const matters = c => !windowed || c.is_new || liveFlags(c).length || (kids.get(c.id) || []).some(matters);
  const front = top.filter(matters), rest = top.filter(c => !matters(c));
  const link = safeUrl(p.permalink), flags = liveFlags(p);
  return `<article class="fbpost ${worst(p) ? 'hit ' + worst(p) : ''}" data-id="${p.id}">
    <header>${avatar(p.author)}<div><div class="fbh">${whoHtml(p.author)}${p.is_new ? '<span class="badge ok">new post</span>' : ''}${!p.is_new && p.new_comments ? `<span class="badge ok">${L(`${p.new_comments} new comment${p.new_comments === 1 ? '' : 's'}`, `nové komentáře: ${p.new_comments}`)}</span>` : ''}</div>
      <div class="small muted nowrap">${fmtDate(p.posted_at)}</div></div></header>
    <p class="text" data-notr>${esc(p.text)}</p>${enHtml(p)}${mediaHtml(p)}
    <div class="fbstats"><span>👍 ${num(p.reactions_count)}</span><span>${L(`${num(p.comments_count || p.comments.length)} comments`, `Komentáře: ${num(p.comments_count || p.comments.length)}`)}${p.comments_count > p.comments.length ? L(` (${p.comments.length} stored here)`, ` (zde uloženo ${p.comments.length})`) : ''}</span><span>${L(`${num(p.shares_count)} shares`, `Sdílení: ${num(p.shares_count)}`)}</span></div>
    <div class="fbf">${toneHtml(p.analysis)}${flags.map(tierBadge).join('')}${protectedBadge(p.analysis)}${notCzech(p)}<a href="#/content/${p.id}">Details</a>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${isDemoLink(link) ? 'Open on the demo page' : 'Original on Facebook'}</a>` : ''}${flagBtn(p)}</div>
    ${p.comments.length ? `<div class="fbcs">${front.map(c => fbComment(c, kids, 0)).join('')}
      ${rest.length ? `<details class="older"><summary>${L(`Show ${rest.length} earlier comment${rest.length === 1 ? '' : 's'}`, `Zobrazit starší komentáře (${rest.length})`)}</summary>${rest.map(c => fbComment(c, kids, 0)).join('')}</details>` : ''}</div>` : ''}
  </article>`;
}
async function mirrorFeed(q) {
  const range = q.range || '30'; // the demo opens on a month so the page is not empty on a quiet day
  if (range === 'custom' && !q.from && !q.to) { const r = await dataRange(); q = {...q, from: r.from, to: r.to}; }
  const win = rangeWindow(range, q);
  const [d, sources] = await Promise.all([
    api('GET', '/api/mirror?' + qs({...win, source_id: q.source_id, flagged: q.flagged === 'true' ? 'true' : ''})), api('GET', '/api/sources')]);
  const windowed = range !== 'all', t = d.totals;
  const tab = ([key, label]) => `<a href="#/feed?${qs({...q, range: key})}" ${key === range ? 'aria-current="page"' : ''}>${label}</a>`;
  const groups = d.groups.filter(g => g.posts.length || q.source_id);
  const quiet = d.groups.filter(g => !g.posts.length);
  const fbLink = g => { const u = safeUrl(g.source.url); return u && !isDemoLink(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">Open on Facebook</a>` : ''; };
  return `<h1>Conversations</h1><p class="sub">Each group and page as it looks on Facebook: its posts, and the comments under every post.</p>
  <div class="tabs">${RANGES.map(tab).join('')}</div>
  <form class="bar" data-form="mirrorFilter"><input type="hidden" name="range" value="${esc(range)}">
    ${range === 'custom' ? `<label class="small">${L('From', 'Od')} <input type="date" name="from" value="${esc(q.from || '')}"></label><label class="small">${L('To', 'Do')} <input type="date" name="to" value="${esc(q.to || '')}"></label>` : ''}
    <select name="source_id" aria-label="Source"><option value="">All groups and pages</option>${sources.map(s => `<option value="${s.id}" ${String(s.id) === q.source_id ? 'selected' : ''} data-notr>${esc(s.name)}</option>`).join('')}</select>
    <label class="check"><input type="checkbox" name="flagged" value="true" ${q.flagged === 'true' ? 'checked' : ''}>Flagged only</label>
    <button>Apply</button>
    <div class="grow"><input type="search" name="q" placeholder="Search the text" aria-label="Search the text"></div></form>
  <p class="small muted">${windowed
    ? L(`${num(t.posts)} posts with something new, ${num(t.new_comments)} new comments, ${num(t.flagged)} flagged. A post appears here when it was written in this period or got a comment in it, however old the post is.`,
        `Příspěvků s něčím novým: ${num(t.posts)}, nových komentářů: ${num(t.new_comments)}, označeno: ${num(t.flagged)}. Příspěvek se zde objeví, když byl v tomto období napsán nebo k němu přibyl komentář, ať je jakkoli starý.`)
    : L(`${num(t.posts)} posts, ${num(t.comments)} comments, ${num(t.flagged)} flagged.`, `Příspěvků: ${num(t.posts)}, komentářů: ${num(t.comments)}, označeno: ${num(t.flagged)}.`)}</p>
  ${groups.map(g => `<details class="fbgroup" open><summary><span class="gname" data-notr>${esc(g.source.name)}</span>
      <span class="small muted">${g.source.is_official ? tr('official') + ' · ' : ''}${L(`${g.posts_total} post${g.posts_total === 1 ? '' : 's'}`, `příspěvků: ${g.posts_total}`)}${g.source.last_synced_at ? ' · ' + L('last fetched', 'naposledy načteno') + ' ' + fmtDate(g.source.last_synced_at) : ''}</span></summary>
    <p class="small">${fbLink(g)}</p>
    ${g.posts.map(p => fbPost(p, windowed)).join('') || empty('Nothing in this period.')}
    ${g.posts_total > g.posts.length ? `<p class="small muted">${L(`Showing the ${g.posts.length} most recently active of ${g.posts_total} posts.`, `Zobrazeno ${g.posts.length} naposledy aktivních příspěvků z ${g.posts_total}.`)}</p>` : ''}</details>`).join('')
    || `<div class="empty">${windowed ? `${tr('Nothing new in this period.')} <a href="#/feed?${qs({...q, range: 'all'})}">${tr('Show everything')}</a>` : tr('No posts have been fetched yet.')}</div>`}
  ${quiet.length && groups.length && !q.source_id ? `<p class="small muted">${tr('Nothing in this period in:')} <span data-notr>${quiet.map(g => esc(g.source.name)).join(', ')}</span></p>` : ''}`;
}
VIEWS.feed = q => (q.q || q.tier || q.analysis_status || q.limit ? flatFeed(q) : mirrorFeed(q));
function startFeedPolling() {
  S.timer = setInterval(async () => {
    if (!S.live || S.route.name !== 'feed' || document.hidden) return;
    try {
      const feed = await feedData(S.route.q), list = $('#feedList');
      if (!list) return;
      const openEn = new Set([...list.querySelectorAll('.en:not([hidden])')].map(e => e.closest('[data-id]').dataset.id));
      list.innerHTML = feedList(feed);
      translateDom(list);
      if (I18N.lang !== 'en') list.querySelectorAll('.item').forEach(a => { if (openEn.has(a.dataset.id)) toggleEn(a.querySelector('.enb')); });
      $('#feedCount').textContent = P.item(feed.total);
    } catch { /* next tick */ }
  }, 5000);
}

// ---- one item with its thread, analysis, claims and flags
function claimHtml(c) {
  const [cls, label] = VERDICT[c.verdict] || ['', c.verdict];
  const ev = c.evidence.map(e => `<blockquote data-notr>${esc(e.quote)}<cite>${e.document_title ? esc(e.document_title) : tr('Document')}${e.document_visibility === 'private' ? ' ' + tr('· private document, do not quote publicly') : ''}</cite></blockquote>`).join('');
  return `<div class="card"><p>${badge(tr(label), cls)}</p>
    <div class="compare"><div><h4>The comment says</h4><blockquote data-notr>${esc(c.quote || c.claim_text)}</blockquote></div>
    <div><h4>Municipal records say</h4>${ev || '<p class="small muted">No passage in the knowledge base addresses this.</p>'}</div></div>
    <p class="reason">${esc(c.explanation || '')}</p></div>`;
}
function flagActions(f, readonly, compact) {
  if (readonly || !isReviewer()) return '';
  const b = (act, label, cls) => `<button class="${cls || ''}" data-act="flag" data-id="${f.id}" data-do="${act}">${label}</button>`;
  const undo = (f.status !== 'open' ? b('reopen', 'Undo this decision') : '') + `<button data-act="evidence" data-id="${f.id}">Evidence file for police or a lawyer</button>`;
  if (f.status === 'escalated') return `<div class="actions">${undo}</div>`;
  if (f.status === 'open' && compact) return `<div class="actions">${b('confirm', 'Confirm')}${b('dismiss', 'False alert')}</div>`;
  if (compact) return `<div class="actions">${f.status !== 'confirmed' ? b('confirm', 'Confirm') : ''}${f.status !== 'dismissed' ? b('dismiss', 'False alert') : ''}${undo}</div>`;
  return `<div class="actions"><input type="text" placeholder="Note (optional)" aria-label="Note" maxlength="2000">
    ${f.status !== 'confirmed' ? b('confirm', 'Confirm', 'primary') : ''}${f.status !== 'dismissed' ? b('dismiss', 'Dismiss as false alert') : ''}${b('escalate', 'Escalate for legal review')}${undo}</div>`;
}
function flagCard(f, withItem, readonly) {
  const c = f.content;
  return `<article class="item flag ${f.tier}">
    <div class="meta">${tierBadge(f)}<span>${L(`Severity ${f.severity} of 4`, `Závažnost ${f.severity} ze 4`)}</span>${statusBadge(f.status)}${f.origin === 'manual' ? badge('added by a reviewer') : ''}<span class="nowrap">${fmtDate(f.created_at)}</span></div>
    ${withItem && c ? `<div class="meta">${authorHtml(c.author)}<span data-notr>${esc(c.source.name)}</span><span class="nowrap">${fmtDate(c.posted_at)}</span></div><p class="text" data-notr>${esc(c.text)}</p>${enHtml(c)}${mediaHtml(c)}` : ''}
    <p class="reason"><b>Why it was flagged:</b> ${esc(f.reason)}</p>
    ${f.review_note ? `<p class="small muted">${L("Reviewer's note:", 'Poznámka posuzovatele:')} <span data-notr>${esc(f.review_note)}</span></p>` : ''}
    <div class="foot" style="margin-bottom:8px">${withItem && c ? `<a href="#/content/${c.id}">Open thread and evidence</a>` : ''}${f.flag_type === 'contradicts_official_data' && isReviewer() ? `<button type="button" class="link" data-act="reply" data-id="${f.id}">Draft a reply</button>` : ''}</div>
    <div class="replybox" hidden></div>
    ${flagActions(f, readonly)}</article>`;
}
// A thread drawn the way people know it from social networks: a post, comments under it, replies
// indented under the comment they answer. Flagged items carry the reason right where they sit.
const initials = label => label.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
function threadNode(t, kids, currentId) {
  const an = t.analysis, flags = (t.flags || []).filter(f => f.status !== 'dismissed');
  const dismissed = (t.flags || []).filter(f => f.status === 'dismissed').length;
  const why = flags.map(f => `<div class="why ${f.tier}"><div><b>${TIER_SYMBOL[f.tier] || '◆'} ${esc(flagName(f.flag_type))}</b> · ${statusBadge(f.status)}</div>
    <div>${esc(f.reason)}</div>${flagActions(f, false, true)}</div>`).join('');
  const meta = [`<span class="nowrap">${fmtDate(t.posted_at)}</span>`, t.reactions_count ? `<span>${num(t.reactions_count)} ${L('reactions', 'reakcí')}</span>` : '',
    notCzech(t), protectedBadge(an),
    an ? toneHtml(an) : (t.analysis_status === 'skipped' || t.analysis_status === 'not_czech' ? '' : '<span>not analysed yet</span>'),
    an && REPLY[an.reply_stance] ? `<span class="badge">${an.reply_stance === 'agrees' ? '↳ ' : '↯ '}${tr(REPLY[an.reply_stance])}</span>` : '',
    dismissed ? '<span>a flag here was dismissed</span>' : '',
    t.id === currentId ? '' : `<a href="#/content/${t.id}">details</a>`].filter(Boolean).join('');
  const children = (kids[t.id] || []).map(c => threadNode(c, kids, currentId)).join('');
  return `<div class="tc ${t.kind === 'post' ? 'tpost' : ''} ${t.id === currentId ? 'current' : ''}" data-id="${t.id}">
    <div class="avatar" aria-hidden="true">${esc(initials(t.author.label))}</div>
    <div class="tbody"><div class="bubble"><div class="tname">${authorHtml(t.author)}${t.kind === 'post' ? ` <span class="muted">${L('in', 've zdroji')} <span data-notr>${esc(t.source.name)}</span></span>` : ''}</div>
      <div class="ttext" data-notr>${esc(t.text)}</div>${enHtml(t)}${mediaHtml(t)}</div>
      <div class="tmeta">${meta}</div>${why}
      ${children ? `<div class="replies">${children}</div>` : ''}</div></div>`;
}
function threadHtml(thread, currentId) {
  const ids = new Set(thread.map(t => t.id)), kids = {};
  const roots = [];
  for (const t of thread) {
    if (t.parent_id && ids.has(t.parent_id)) (kids[t.parent_id] = kids[t.parent_id] || []).push(t);
    else roots.push(t);
  }
  return `<div class="thread">${roots.map(r => threadNode(r, kids, currentId)).join('')}</div>`;
}

VIEWS.content = async (q, id) => {
  const it = await api('GET', `/api/content/${Number(id)}`);
  const an = it.analysis;
  const flaggedInThread = it.thread.filter(t => (t.flags || []).some(f => f.status !== 'dismissed')).length;
  return `<p class="back"><a href="#/feed">← Conversations</a></p><h1>${L(it.kind === 'post' ? 'Post in' : 'Comment in', it.kind === 'post' ? 'Příspěvek ve zdroji' : 'Komentář ve zdroji')} <span data-notr>${esc(it.source.name)}</span></h1>
  <p class="sub">The item, what the analysis found, and the thread it belongs to.</p>
  ${itemCard(it, {current: true})}
  ${an ? `<div class="card"><h2>Analysis</h2><dl class="kv"><dt>Tone</dt><dd>${toneHtml(an)}</dd><dt>Aimed at</dt><dd>${esc(L(an.target.replace('_', ' '), TARGET_CS[an.target.replace('_', ' ')] || an.target))}</dd>
    <dt>About the municipality</dt><dd>${an.is_municipal_topic ? 'yes' : 'no'}</dd><dt>Confidence</dt><dd>${Math.round(an.confidence * 100)}%</dd></dl>
    <p class="reason">${esc(an.rationale || '')}</p></div>` : ''}
  ${it.flags.length ? `<h3>Flags on this item</h3>${it.flags.map(f => flagCard(f, false)).join('')}` : ''}
  ${it.claims.length ? `<h3>Factual claims checked</h3>${it.claims.map(claimHtml).join('')}` : ''}
  ${isReviewer() && !it.author.is_official ? `<details class="card"><summary>Flag this item by hand</summary>
    <form data-form="manualFlag" data-id="${it.id}" style="margin-top:12px"><div class="row">
      <div class="field"><label>Reason type</label><select name="flag_type">${Object.entries(FLAG).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
      <div class="field"><label>Severity (1 to 4)</label><input name="severity" type="number" min="1" max="4" value="2"></div></div>
      <div class="field" style="margin-top:10px"><label>Why</label><input name="reason" required minlength="3" maxlength="2000"></div><button class="primary">Add flag</button></form></details>` : ''}
  <h3>${L(`The whole thread: ${it.thread.length} items, ${flaggedInThread} flagged`, `Celá diskuse: položek ${it.thread.length}, označených ${flaggedInThread}`)}</h3>
  <p class="small muted">Replies sit under the comment they answer. A coloured box explains why an item was flagged; everything without a box was left alone.</p>
  ${threadHtml(it.thread, it.id)}`;
};

// ---- flag queue
VIEWS.flags = async q => {
  const status = q.status || 'open';
  const data = await api('GET', '/api/flags?' + qs({status, tier: q.tier, flag_type: q.flag_type, limit: 100}));
  const o = S.overview ? S.overview.flags : {};
  const tab = (s, label) => `<a href="#/flags?${qs({status: s, tier: q.tier, flag_type: q.flag_type})}" ${status === s ? 'aria-current="page"' : ''}>${tr(label)}${o[s] != null ? ` (${o[s]})` : ''}</a>`;
  return `<h1>All flagged items</h1><p class="sub">Most severe first. Confirm what is right, dismiss false alerts. Only confirmed flags count toward anything.</p>
  <div class="tabs">${tab('open', 'Open')}${tab('confirmed', 'Confirmed')}${tab('escalated', 'Escalated')}${tab('dismissed', 'Dismissed')}${tab('all', 'All')}</div>
  <form class="bar" data-form="flagFilter" data-status="${esc(status)}">
    <select name="tier" aria-label="Tier"><option value="">All colours</option>${tierOptions(q.tier)}</select>
    <select name="flag_type" aria-label="Reason"><option value="">Any reason</option>${Object.entries(FLAG).map(([k, v]) => `<option value="${k}" ${q.flag_type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <button>Apply</button><span class="small muted">${P.flag(data.total)}</span></form>
  ${data.items.map(f => flagCard(f, true)).join('') || empty('No flags here.')}`;
};

// ---- account reviews
function reviewCard(r, detail) {
  return `<article class="item"><div class="meta">${authorHtml(r.author)}${statusBadge(r.status)}<span>${L('opened', 'otevřeno')} ${fmtDay(r.created_at)}</span><span>${L('expires', 'vyprší')} ${fmtDay(r.expires_at)}</span></div>
    <p class="text"><b>Why this review opened:</b> ${esc(r.trigger_rule)}</p>
    <p class="reason">${L('Suggested:', 'Návrh:')} ${esc(tr(DECISION[r.suggested_action] || r.suggested_action))}.${r.decision ? ` ${L('Decided:', 'Rozhodnuto:')} <b>${esc(tr(DECISION[r.decision] || r.decision))}</b>, ${fmtDay(r.decided_at)}.` : ''}${r.note ? ` ${L('Note:', 'Poznámka:')} <span data-notr>${esc(r.note)}</span>` : ''}</p>
    ${detail ? '' : `<div class="foot"><a href="#/reviews/${r.id}">Open the evidence</a><a href="#/authors/${r.author.id}">Everything from this account</a>${S.user.role === 'mayor' ? `<a href="#/scans?author=${r.author.id}">${L('Check their profile', 'Prověřit profil')}</a>` : ''}</div>`}</article>`;
}
VIEWS.reviews = async (q, id) => {
  if (id) {
    const r = await api('GET', `/api/account-reviews/${Number(id)}`);
    const mayDecide = r.status === 'open' && isReviewer() && can('can_decide_reviews');
    return `<p class="back"><a href="#/reviews">← Account reviews</a></p><h1>Account review</h1>
    <p class="sub">The system takes no action against any account. This page records what a person decided, and why.</p>
    ${reviewCard(r, true)}
    ${mayDecide ? `<div class="card"><h2>Decision</h2><form data-form="decide" data-id="${r.id}"><div class="row">
      <div class="field"><label>What will be done</label><select name="decision">${Object.entries(DECISION).map(([k, v]) => `<option value="${k}" ${k === r.suggested_action ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="field"><label>Note</label><input name="note" maxlength="2000"></div><button class="primary">Record decision</button></div></form></div>`
      : (r.status === 'open' ? '<p class="small muted">Your account cannot decide reviews. The mayor can.</p>' : '')}
    <h3>${L(`Evidence: ${r.flags.length} confirmed flags`, `Podklady: potvrzených označení ${r.flags.length}`)}</h3>${r.flags.map(f => flagCard(f, true, true)).join('')}`;
  }
  const sug = q.status ? [] : await api('GET', '/api/authors/suggested');
  const rows = await api('GET', '/api/account-reviews?' + qs({status: q.status}));
  const tab = (s, label) => `<a href="#/reviews${s ? '?status=' + s : ''}" ${(q.status || '') === s ? 'aria-current="page"' : ''}>${label}</a>`;
  return `<h1>Account reviews</h1>
  <p class="sub">A review opens when one account has several flags that a person already confirmed, spread over several days. It is a prompt to look, not a verdict, and it expires after 90 days.</p>
  <div class="tabs">${tab('', 'All')}${tab('open', 'Open')}${tab('actioned', 'Actioned')}${tab('dismissed', 'No action')}${tab('expired', 'Expired')}</div>
  ${rows.map(r => reviewCard(r)).join('') || empty('No account reviews. They open only after flags are confirmed.')}
  ${sug.length ? `<h3>Suggested by the analysis</h3><p class="small muted">Accounts with a threat, or with repeated abuse or unsupported claims. These are pointers for a person; open the account to see what it wrote.</p>
    ${sug.map(a => `<article class="item"><div class="meta"><a href="#/authors/${a.id}">${authorHtml(a)}</a><span>${L(`${a.history.items} items, ${a.history.flags} flags`, `položek: ${a.history.items}, označení: ${a.history.flags}`)}</span></div>
      ${suggestionHtml(a.history, true)}<div class="foot"><a href="#/authors/${a.id}">See what this account wrote</a>${safeUrl(a.profile_url) ? `<a href="${esc(a.profile_url)}" target="_blank" rel="noopener noreferrer">Profile on Facebook</a>` : ''}</div></article>`).join('')}` : ''}`;
};

// ---- pattern alerts
VIEWS.alerts = async q => {
  const rows = await api('GET', '/api/alerts?' + qs({status: q.status}));
  const tab = (s, label) => `<a href="#/alerts${s ? '?status=' + s : ''}" ${(q.status || '') === s ? 'aria-current="page"' : ''}>${label}</a>`;
  const METRIC_CS = {items: 'položek', peak_per_hour: 'nejvíce za hodinu', baseline_per_hour: 'obvykle za hodinu', ratio: 'poměr', accounts: 'účtů',
                     minutes: 'minut', official: 'oficiální', other: 'druhá', similarity: 'podobnost', copies: 'kopií'};
  const metrics = a => Object.entries(a.metrics).filter(([k]) => k !== 'sample').map(([k, v]) => `${L(k.replace(/_/g, ' '), METRIC_CS[k] || k.replace(/_/g, ' '))}: ${typeof v === 'number' ? num(v) : v}`).join(' · ');
  return `<h1>Unusual activity</h1><p class="sub">Counts that stand out: surges, identical texts, new accounts appearing together, lookalike names. Each one states a measurement, never a conclusion about who is behind it.</p>
  <div class="tabs">${tab('', 'All')}${tab('open', 'Open')}${tab('acknowledged', 'Acknowledged')}${tab('dismissed', 'Dismissed')}</div>
  ${rows.map(a => `<article class="item"><div class="meta"><b>${esc(ALERT[a.alert_type] || a.alert_type)}</b>${statusBadge(a.status)}
      ${a.window_start ? `<span class="nowrap">${fmtDate(a.window_start)} – ${fmtDate(a.window_end)}</span>` : ''}</div>
    <p class="text">${esc(a.explanation)}</p>${a.metrics.sample ? `<blockquote data-notr>${esc(a.metrics.sample)}</blockquote>` : ''}
    <p class="small muted" data-notr>${esc(metrics(a))}</p>
    <div class="foot">${a.content_ids.slice(0, 4).map((cid, i) => `<a href="#/content/${Number(cid)}">${L('Item', 'Položka')} ${i + 1}</a>`).join('')}${a.content_ids.length > 4 ? `<span class="muted">${L('and', 'a dalších')} ${a.content_ids.length - 4}${L(' more', '')}</span>` : ''}
      ${isReviewer() && a.status === 'open' ? `<button data-act="alert" data-id="${a.id}" data-do="acknowledge">Acknowledge</button><button data-act="alert" data-id="${a.id}" data-do="dismiss">Dismiss</button>` : ''}</div></article>`).join('') || empty('No alerts.')}`;
};

// ---- evidence files
function showEvidence(pkg) {
  // a saved file the person opens, prints or attaches; it holds no script
  const url = URL.createObjectURL(new Blob([pkg.html], {type: 'text/html'}));
  const a = Object.assign(document.createElement('a'), {href: url, download: `zaznam-o-incidentu-${pkg.id}.html`});
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
VIEWS.evidence = async () => {
  const rows = await api('GET', '/api/evidence');
  const mayDelete = S.user.role === 'mayor';
  return `<h1>Evidence files</h1><p class="sub">A file for the police or a lawyer about one flagged post or comment: what was written, by whom, where and when, the saved picture, the thread around it, and other flagged items by the same account. Create one with the button on any flagged item.</p>
  <div class="card"><ul class="findings"><li>The file is downloaded to your computer. Open it and print it, or save it as PDF.</li>
    <li>It carries a checksum, and a copy stays on the server, so a later copy can be compared with the original.</li>
    <li>It contains names and other personal data. Give it only to the police or your lawyer. Do not publish it.</li></ul></div>
  ${rows.length ? `<div class="card scroll"><table><thead><tr><th>File</th><th>Created</th><th class="num">Items in it</th><th>Checksum</th><th></th></tr></thead><tbody>
  ${rows.map(r => `<tr><td data-notr>${esc(r.title)}</td><td class="nowrap">${fmtDate(r.created_at)}</td><td class="num">${num(r.items)}</td><td><code>${esc(r.sha256.slice(0, 16))}…</code></td>
    <td><button data-act="evidenceOpen" data-id="${r.id}">Download again</button>${mayDelete ? ` <button class="danger" data-act="evidenceDelete" data-id="${r.id}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : empty('No evidence file has been created yet.')}`;
};

// ---- claims that keep being repeated, and a notice the municipality can publish
VIEWS.rumours = async q => {
  const days = Number(q.days || 60), d = await api('GET', '/api/rumours?days=' + days);
  const speed = c => [L(`${c.items} post${c.items === 1 ? '' : 's'} or comments from ${c.accounts} account${c.accounts === 1 ? '' : 's'}`, `příspěvků a komentářů: ${c.items}, účtů: ${c.accounts}`),
    L(`${c.last_24h} in the last 24 hours, ${c.last_7d} in the last 7 days`, `za posledních 24 hodin: ${c.last_24h}, za 7 dní: ${c.last_7d}`),
    c.per_day ? L(`about ${c.per_day} a day since it first appeared`, `asi ${c.per_day} denně od prvního výskytu`) : ''].filter(Boolean).join(' · ');
  return `<h1>Claims that are spreading</h1><p class="sub">Factual claims that keep coming back, with how fast they travel. Where a public document says otherwise, there is a short notice ready for you to change and publish yourself. The system publishes nothing.</p>
  <div class="card"><h2>Before you publish, especially before an election</h2><ul class="findings">
    <li>State the fact and where it can be checked. Nothing else.</li><li>Name no person, no candidate and no party, and do not comment on anyone's motives.</li>
    <li>Publish it where the municipality always publishes: the website and the official page, not as a reply in someone else's group.</li>
    <li>Add the link to the document. If the document is not public yet, publish it first.</li></ul></div>
  ${d.claims.map(c => `<div class="card"><p>${badge(c.kind === 'contradicts_records' ? 'contradicts municipal records' : 'no document covers this', 'blue')} ${c.last_24h ? badge('active today', 'orange') : ''}</p>
    <blockquote data-notr>${esc(c.claim)}</blockquote>
    <p class="small" data-notr>${esc(speed(c))}</p><p class="small muted">${L('First seen', 'Poprvé')} ${fmtDate(c.first_at)} · ${L('last', 'naposledy')} ${fmtDate(c.last_at)} · <span data-notr>${esc(c.sources.join(', '))}</span></p>
    <p class="small">${c.content_ids.map((id, i) => `<a href="#/content/${Number(id)}">${L('Item', 'Položka')} ${i + 1}</a>`).join(' · ')}</p>
    ${c.fact_card ? `<h3>Notice you can publish</h3>${c.document.public ? '' : '<p class="small"><span class="badge yellow">The document behind this is private, so the notice does not quote it. Consider publishing the document.</span></p>'}
      <textarea rows="6" data-notr style="width:100%">${esc(c.fact_card)}</textarea><div class="actions"><button class="primary" data-act="copyCard">Copy the text</button></div>`
      : '<p class="small muted">No document in your knowledge base covers this, so nothing can be quoted. If the municipality holds the facts, add the document under Documents and websites, and the next analysis will compare the claim with it.</p>'}</div>`).join('')
    || empty('No factual claim is being repeated right now.')}`;
};

// ---- activity over time, against elections and council meetings
VIEWS.trends = async q => {
  const per = await period(q), t = await api('GET', '/api/trends?' + qs({since: per.from, until: per.to}));
  const wk = iso => new Date(iso).toLocaleDateString(LOC(), {day: 'numeric', month: 'numeric'});
  const KIND = {election: 'Election', council: 'Council meeting', other: 'Other date'};
  const x = t.expectation, next = x.next_election;
  const expect = x.enough_data
    ? L(`In the four weeks before past elections, activity was about ${x.times_normal} times a normal week (${x.baseline_per_week} posts and comments).${next ? ` Expect roughly the same before ${next.title} in ${next.days_away} days.` : ''} This is an estimate from ${x.based_on_elections} election${x.based_on_elections === 1 ? '' : 's'}, not a forecast of any result.`,
        `Ve čtyřech týdnech před minulými volbami byla aktivita asi ${x.times_normal}krát vyšší než v běžném týdnu (${x.baseline_per_week} příspěvků a komentářů).${next ? ` Podobný nárůst lze čekat před událostí ${next.title} za ${next.days_away} dní.` : ''} Jde o odhad z ${x.based_on_elections} voleb, ne o předpověď výsledku.`)
    : tr('There is not enough stored history around a past election yet to say how much busier an election period is. It builds up as the groups are fetched.');
  return `<h1>Trends and elections</h1><p class="sub">How busy the watched groups are week by week, set against elections and council meetings. Counts only: nothing here says how anyone votes or which side a person or a group is on.</p>
  ${periodBar('trends', per)}
  <div class="card"><h2>Posts and comments per week</h2><p class="small muted">${L(`${t.weeks_with_data} of ${t.weeks} weeks hold data`, `Data jsou za ${t.weeks_with_data} z ${t.weeks} týdnů`)}</p>
    ${vbars(t.series.map(w => ({label: L('Week of', 'Týden od') + ' ' + wk(w.week), short: wk(w.week), value: w.items})), L('Posts and comments per week', 'Příspěvky a komentáře za týden'))}</div>
  <div class="grid"><div class="card"><h2>${L('People writing per week', 'Lidé, kteří psali, za týden')}</h2>${vbars(t.series.map(w => ({label: L('Week of', 'Týden od') + ' ' + wk(w.week), short: wk(w.week), value: w.people})), L('People writing', 'Píšící lidé'), 'var(--c2, #6c5ce7)')}</div>
    <div class="card"><h2>${L('Hostile share per week (%)', 'Podíl nepřátelských položek za týden (%)')}</h2>${vbars(t.series.map(w => ({label: L('Week of', 'Týden od') + ' ' + wk(w.week), short: wk(w.week), value: w.hostile_share == null ? 0 : Math.round(w.hostile_share * 100)})), L('Hostile share', 'Podíl nepřátelských'), 'var(--red, #c0392b)')}</div></div>
  <div class="card"><h2>What to expect</h2><p data-notr>${esc(expect)}</p></div>
  <div class="card scroll"><h2>Week by week</h2><table><thead><tr><th>Week of</th><th class="num">Posts</th><th class="num">Comments</th><th class="num">People writing</th><th class="num">New people</th><th class="num">Hostile share</th><th class="num">Flagged</th></tr></thead><tbody>
    ${t.series.filter(w => w.items).reverse().map(w => `<tr><td class="nowrap">${fmtDay(w.week)}${w.partial ? ' <span class="badge yellow">sample only</span>' : ''}</td><td class="num">${num(w.posts)}</td><td class="num">${num(w.comments)}</td><td class="num">${num(w.people)}</td><td class="num">${num(w.new_people)}</td><td class="num">${w.hostile_share == null ? '–' : Math.round(w.hostile_share * 100) + ' %'}</td><td class="num">${num(w.flagged)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No data in this period.</td></tr>'}</tbody></table>
    ${t.complete_from ? `<p class="small muted">${L(`Fetching started in the week of ${fmtDay(t.complete_from)}. Earlier weeks hold only the few older posts that came with the first fetch, so they are shown but not compared with anything.`, `Načítání začalo v týdnu od ${fmtDay(t.complete_from)}. Dřívější týdny obsahují jen několik starších příspěvků z prvního načtení, proto se zobrazují, ale s ničím se neporovnávají.`)}</p>` : ''}
    <p class="small muted">Hostile share: of the analysed items that week, how many were personal insults, dehumanising language or threats. Criticism, however sharp, is not counted.</p></div>
  <div class="card scroll"><h2>Elections and council meetings</h2><table><thead><tr><th>Date</th><th>What</th><th class="num">Per week in the 4 weeks before</th><th class="num">Per week in the 2 weeks after</th><th class="num">Against a normal week</th><th></th></tr></thead><tbody>
    ${t.events.map(e => `<tr><td class="nowrap">${fmtDay(e.date)}<div class="small muted">${e.days_away >= 0 ? L(`in ${e.days_away} days`, `za ${e.days_away} dní`) : L(`${-e.days_away} days ago`, `před ${-e.days_away} dny`)}</div></td>
      <td><span data-notr>${esc(e.title)}</span><div class="small muted">${tr(KIND[e.kind])}${e.source_url ? ` · <a href="${esc(e.source_url)}" target="_blank" rel="noopener noreferrer">${L('source', 'zdroj')}</a>` : ''}</div></td>
      <td class="num">${e.avg_before == null ? '–' : num(e.avg_before)}</td><td class="num">${e.avg_after == null ? '–' : num(e.avg_after)}</td><td class="num">${e.times_normal == null ? '–' : e.times_normal + ' ×'}</td>
      <td>${e.national || !isReviewer() ? '' : `<button class="danger" data-act="eventRemove" data-id="${e.id}">Remove</button>`}</td></tr>`).join('')}</tbody></table>
    <p class="small muted">A dash means no posts are stored for those weeks. National election dates come from the Ministry of the Interior; add later ones when they are announced.</p>
    ${isReviewer() ? `<form data-form="addEvent"><div class="row"><div class="field"><label>What</label><select name="kind"><option value="council">Council meeting</option><option value="election">Election</option><option value="other">Other date</option></select></div>
      <div class="field" style="flex:2 1 240px"><label>Name</label><input name="title" required maxlength="300"></div><div class="field"><label>Date</label><input name="date" type="date" required></div><button class="primary">Add to the calendar</button></div></form>` : ''}</div>
  <div class="grid"><div class="card"><h2>Subjects on the rise</h2><p class="small muted">The last two weeks against the two before.</p>
    ${t.topics.length ? `<table><tbody>${t.topics.map(r => `<tr><td data-notr>${esc(r.topic)}</td><td class="num"><b>${num(r.recent)}</b></td><td class="num muted">${L('before', 'předtím')} ${num(r.before)}</td></tr>`).join('')}</tbody></table>` : empty('No subjects yet.')}</div>
  <div class="card"><h2>Early warning</h2>${Object.keys(t.warnings.open_alerts).length ? `<ul class="findings">${Object.entries(t.warnings.open_alerts).map(([k, n]) => `<li>${esc(ALERT[k] || k)}: <b>${num(n)}</b></li>`).join('')}</ul><p><a href="#/alerts?status=open">Open Unusual activity</a></p>` : '<p>No open warning: no surge, no cluster of new accounts, no copied text.</p>'}
    <p><a href="#/rumours">See the claims that are spreading</a></p></div></div>`;
};

// ---- accounts seen in the sources
const SUGGEST = {
  report_threat: ['red', 'Threat: report it and consider blocking', 'Report the comment to Facebook and, if it is serious, to the police. Blocking the account on your own page or asking the group administrator to remove it are the other options.'],
  consider_block: ['orange', 'Consider blocking or reporting this account', 'On your own page you can block the account. In a group you do not run, ask its administrator. Confirm the flags first, so the decision rests on what a person has checked.'],
  watch: ['yellow', 'Keep an eye on this account', 'One or two flags so far. Nothing to do yet beyond reviewing them.'],
};
function reasonText(r) {
  if (r.code === 'threat') return L(`${r.n} comment${r.n === 1 ? '' : 's'} flagged as a threat`, `komentáře označené jako výhrůžka: ${r.n}`);
  if (r.code === 'unsupported') return L(`${r.n} claim${r.n === 1 ? '' : 's'} with no source or against the records`, `tvrzení bez zdroje nebo v rozporu se záznamy: ${r.n}`);
  if (r.code === 'abusive') return L(`${r.n} abusive comment${r.n === 1 ? '' : 's'}`, `urážlivé komentáře: ${r.n}`);
  if (r.code === 'share') return L(`${r.n} of its ${r.of} items are flagged`, `označeno ${r.n} z ${r.of} položek`);
  return L(`${r.n} flag${r.n === 1 ? '' : 's'}`, `označení: ${r.n}`);
}
function suggestionHtml(h, compact) {
  const sg = h.suggestion, def = SUGGEST[sg.action];
  if (!def) return compact ? '' : '<p class="small muted">The analysis has no suggestion for this account.</p>';
  return `<div class="suggest ${def[0]}"><b>${def[1]}</b>
    <p class="small" data-notr>${esc(sg.reasons.map(reasonText).join(' · '))}</p>
    ${compact ? '' : `<p class="small">${def[2]}</p>`}
    ${sg.unconfirmed ? `<p class="small muted" data-notr>${esc(L(`${sg.unconfirmed} of these flags have not been confirmed by a person yet.`, `Z těchto označení jich člověk zatím nepotvrdil: ${sg.unconfirmed}.`))}</p>` : ''}
    <p class="small muted">A suggestion only. The system never blocks, reports or contacts anyone.</p></div>`;
}
// A few plain sentences about how the account behaves in the watched sources, from stored counts only.
function behaviour(h) {
  const out = [], src = Object.entries(h.sources).sort((x, y) => y[1] - x[1]);
  out.push(L(`Wrote ${h.posts} post${h.posts === 1 ? '' : 's'} and ${h.comments} comment${h.comments === 1 ? '' : 's'} on ${h.active_days} day${h.active_days === 1 ? '' : 's'} between ${fmtDay(h.first_item_at)} and ${fmtDay(h.last_item_at)}.`,
    `Napsal(a) příspěvků: ${h.posts}, komentářů: ${h.comments}, ve dnech: ${h.active_days}, mezi ${fmtDay(h.first_item_at)} a ${fmtDay(h.last_item_at)}.`));
  if (h.comments) out.push(L(`The comments sit under ${h.posts_commented_on} different post${h.posts_commented_on === 1 ? '' : 's'}${h.per_active_day >= 3 ? `, about ${h.per_active_day} items on an active day` : ''}.`,
    `Komentáře jsou pod ${h.posts_commented_on} různými příspěvky${h.per_active_day >= 3 ? `, asi ${h.per_active_day} položek za aktivní den` : ''}.`));
  if (src.length) out.push(L('Active in: ', 'Aktivní v: ') + src.map(([n, c]) => `${n} (${c})`).join(', ') + '.');
  const st = h.stance, parts = [['supportive', 'supportive', 'podpůrné'], ['critical', 'critical', 'kritické'], ['hostile', 'hostile', 'nepřátelské'], ['neutral', 'no clear position', 'bez jasného postoje']]
    .filter(([k]) => st[k]).map(([k, en, cs]) => `${st[k]} ${L(en, cs)}`);
  if (parts.length) out.push(L('Attitude toward the municipality: ', 'Postoj k obci: ') + parts.join(', ') + '.');
  if (h.aimed_at_representatives) out.push(L(`${h.aimed_at_representatives} item${h.aimed_at_representatives === 1 ? ' is' : 's are'} aimed at the mayor, an official or their family.`, `Na starostu, úředníka nebo jejich rodinu míří položek: ${h.aimed_at_representatives}.`));
  out.push(h.flags ? L(`${h.flags} flag${h.flags === 1 ? '' : 's'} on ${h.flagged_items} item${h.flagged_items === 1 ? '' : 's'}: ${h.threats} threat, ${h.abusive} abusive, ${h.unsupported_claims} unsupported claim. ${h.flags_confirmed} confirmed by a person.`,
    `Označení: ${h.flags} u ${h.flagged_items} položek: výhrůžky ${h.threats}, urážky ${h.abusive}, nepodložená tvrzení ${h.unsupported_claims}. Člověk potvrdil: ${h.flags_confirmed}.`)
    : L('Nothing this account wrote is flagged.', 'Nic z toho, co tento účet napsal, není označeno.'));
  return out;
}
VIEWS.authors = async (q, id) => {
  if (id) {
    const a = await api('GET', `/api/authors/${Number(id)}`);
    const st = a.stats;
    return `<p class="back"><a href="#/authors">← Accounts</a></p><h1>${authorHtml(a)}</h1>
    ${a.masked ? `<div class="card"><p>Real names are hidden for everyone. What you see is a made-up stand-in name.</p>
      ${a.can_reveal ? `<p><button data-act="reveal" data-id="${a.id}">Show the real name</button></p>` : '<p class="small muted">Only the mayor can show a real name.</p>'}</div>` : ''}
    <p class="sub">What this account wrote in your watched sources. Only what Facebook shows publicly is stored.</p>
    ${a.history ? `<div class="card"><h2>What the analysis suggests</h2>${suggestionHtml(a.history)}
      <h2>How this account behaves here</h2><ul class="findings">${behaviour(a.history).map(t => `<li data-notr>${esc(t)}</li>`).join('')}</ul>
      <p class="small muted">Built only from what the account wrote in your watched groups and pages. The person's own profile is not read or stored.</p>
      ${safeUrl(a.profile_url) ? `<p><a class="btn" href="${esc(a.profile_url)}" target="_blank" rel="noopener noreferrer">Open this person's profile on Facebook</a></p>` : ''}</div>` : ''}
    <div class="card"><dl class="kv"><dt>First seen</dt><dd>${fmtDay(a.first_seen_at)}</dd><dt>Last seen</dt><dd>${fmtDay(a.last_seen_at)}</dd>
      ${st ? `<dt>${L(`Last ${st.window_days} days`, `Posledních ${st.window_days} dní`)}</dt><dd>${L(`${num(st.items_total)} items, ${num(st.flags_ai)} flagged by the analysis, ${num(st.flags_confirmed)} confirmed by a person on ${num(st.active_days)} days`,
        `položek ${num(st.items_total)}, rozbor označil ${num(st.flags_ai)}, člověk potvrdil ${num(st.flags_confirmed)} (počet dní: ${num(st.active_days)})`)}</dd>` : ''}
      ${safeUrl(a.profile_url) ? `<dt>Profile</dt><dd><a href="${esc(a.profile_url)}" target="_blank" rel="noopener noreferrer">Open on Facebook</a></dd>` : ''}</dl></div>
    ${a.reviews.length ? `<h3>Account reviews</h3>${a.reviews.map(r => reviewCard(r)).join('')}` : ''}
    <h3>${L('Recent items', 'Poslední položky')} (${a.recent_items.length})</h3>${a.recent_items.map(i => itemCard(i)).join('')}`;
  }
  const days = Number(q.days || 30);
  const [rows, c, mask] = await Promise.all([api('GET', '/api/authors?limit=100'), api('GET', '/api/community?days=' + days), api('GET', '/api/privacy/masking')]);
  const maskCard = `<div class="card"><h2>Hiding real names</h2><p>${mask.on ? badge('✓ on', 'ok') : badge('▲ off', 'red')} ${tr(mask.on ? 'Everyone sees made-up stand-in names. Real names stay hidden.' : 'Real names are shown. Switch hiding back on as soon as you can.')}</p>
    ${mask.can_change && mask.allowed_by_server ? `<p><button class="${mask.on ? 'danger' : 'primary'}" data-act="maskingSwitch" data-on="${mask.on ? '0' : '1'}">${tr(mask.on ? 'Switch hiding off' : 'Hide real names again')}</button></p>` : `<p class="small muted">${tr('Only the mayor can change this.')}</p>`}</div>`;
  const tab = d => `<a href="#/authors?days=${d}" ${d === days ? 'aria-current="page"' : ''}>${L(`Last ${d} days`, `Posledních ${d} dní`)}</a>`;
  const tile = (n, label, note) => `<div class="stat"><b>${num(n)}</b><span>${label}</span>${note ? `<span class="small muted">${note}</span>` : ''}</div>`;
  return `<h1>People in the conversation</h1><p class="sub">Numbers about everyone who writes in your watched groups and pages, and below them only the accounts with a flagged post or comment. People who simply take part are counted, not listed.</p>
  ${maskCard}
  <div class="tabs">${tab(7)}${tab(30)}${tab(90)}</div>
  <div class="stats">${tile(c.people_writing, 'people wrote something', L(`${num(c.people_posting)} posted, ${num(c.people_commenting)} commented`, `příspěvek napsalo ${num(c.people_posting)}, komentovalo ${num(c.people_commenting)}`))}
    ${tile(c.people_new, 'appeared for the first time')}${tile(c.people_today, 'wrote today')}
    ${tile(c.reactions, 'likes and other reactions')}${tile(c.comments_on_facebook, 'comments on Facebook', L(`${num(c.comments_stored)} of them stored here`, `z toho zde uloženo ${num(c.comments_stored)}`))}
    ${tile(c.shares, 'shares')}${tile(c.people_with_flags, 'people with something flagged', L(`${num(c.people_without_flags)} with nothing flagged`, `bez označení: ${num(c.people_without_flags)}`))}</div>
  ${c.busiest_day ? `<p class="small muted">${L(`Busiest day: ${fmtDay(c.busiest_day.date)}, when ${num(c.busiest_day.people)} people wrote.`, `Nejrušnější den: ${fmtDay(c.busiest_day.date)}, kdy psalo ${num(c.busiest_day.people)} lidí.`)}</p>` : ''}
  <div class="card scroll"><h2>By group</h2><table><thead><tr><th>Group or page</th><th class="num">People writing</th><th class="num">Posts</th><th class="num">Comments on Facebook</th><th class="num">Reactions</th><th class="num">Shares</th><th>Most active post</th></tr></thead><tbody>
  ${c.groups.map(g => `<tr><td><a href="#/feed?source_id=${g.source_id}&range=all" data-notr>${esc(g.name)}</a></td><td class="num">${num(g.people_writing)}</td><td class="num">${num(g.posts)}</td><td class="num">${num(g.comments_on_facebook)}</td><td class="num">${num(g.reactions)}</td><td class="num">${num(g.shares)}</td>
    <td>${g.most_active_post ? `<a href="#/content/${g.most_active_post.id}">${L(`${num(g.most_active_post.reactions)} reactions, ${num(g.most_active_post.comments)} comments`, `reakcí ${num(g.most_active_post.reactions)}, komentářů ${num(g.most_active_post.comments)}`)}</a>` : '–'}</td></tr>`).join('')}</tbody></table></div>
  <p class="small muted">How many people saw a post, and how many members or followers a group has, are not shown: Facebook does not give those numbers out for groups, so nothing that was fetched contains them. Reactions, comments and shares are the nearest measure of how far a post travelled.</p>
  <h3>Accounts with something flagged</h3>
  <p class="small muted">Only accounts with at least one flagged post or comment appear here. The counts point reviewers to where to look. They carry no consequence until flags are confirmed.</p>
  ${rows.length ? `<div class="card scroll"><table><thead><tr><th>Account</th><th class="num">Items</th><th class="num">Flagged by analysis</th><th class="num">Confirmed by a person</th><th class="num">Days with confirmed flags</th><th class="num" data-tip="Items by attitude toward the municipality">Supportive / critical / hostile</th><th>Last seen</th></tr></thead><tbody>
  ${rows.map(a => `<tr><td><a href="#/authors/${a.id}" data-notr>${esc(a.label)}</a>${a.pseudonymised ? ' ' + badge('pseudonym') : ''}</td>
    <td class="num">${num(a.stats && a.stats.items_total)}</td><td class="num">${num(a.stats && a.stats.flags_ai)}</td><td class="num">${num(a.stats && a.stats.flags_confirmed)}</td>
    <td class="num">${num(a.stats && a.stats.active_days)}</td><td class="num">${a.stats ? `${a.stats.stance.supportive} / ${a.stats.stance.critical} / ${a.stats.stance.hostile}` : '–'}</td><td class="nowrap">${fmtDay(a.last_seen_at)}</td></tr>`).join('')}</tbody></table></div>` : empty('No account has a flagged post or comment.')}`;
};

// ---- people to look out for
const RELATION = {self: 'The mayor', family: 'Family member', official: 'Colleague at the office', other: 'Someone else'};
const relationOptions = sel => Object.entries(RELATION).map(([k, v]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${v}</option>`).join('');
VIEWS.protected = async () => {
  const rows = await api('GET', '/api/protected-people');
  const mayor = S.user.role === 'mayor' || S.user.role === 'admin';
  return `<h1>People we look out for</h1>
  <p class="sub">Name yourself, your family and anyone else who may be targeted. When a comment in a monitored page or group names one of them and is abusive or threatening, it is marked red and shown first.</p>
  <div class="card note"><p><b>What this does and does not do.</b> Names are matched in the pages and groups you watch. A person's own Facebook profile is read only after you upload their <b>signed written consent (PDF)</b>; it is then checked every 24 hours for abusive comments on their posts. Without the PDF a profile can be on the watch list, but nothing is fetched. Withdrawing consent deletes the document and stops the checks.</p></div>
  ${rows.map(p => `<div class="card"><div class="meta" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center"><b data-notr style="font-size:20px">${esc(p.name)}</b>${badge(RELATION[p.relation] || p.relation)}${p.is_active ? '' : statusBadge('paused')}
      ${p.aliases.length ? `<span class="muted">${L('also written as', 'psáno také')}: <span data-notr>${esc(p.aliases.join(', '))}</span></span>` : ''}${p.note ? `<span class="muted" data-notr>${esc(p.note)}</span>` : ''}</div>
    ${p.profile ? `<div class="meta" style="margin-top:8px"><span>${L('Profile', 'Profil')}: <a href="${esc(p.profile.url)}" target="_blank" rel="noopener" data-notr>${esc(p.profile.url.replace('https://', ''))}</a></span>
      · ${p.profile.blocked ? `<span class="muted">${esc(p.profile.blocked)}</span>` : `<span>${L('checked every', 'kontrola každých')} ${p.profile.every_hours || 24} h · ${L('last', 'naposledy')} ${fmtDate(p.profile.last_synced_at)}</span>`}</div>`
      : `<div class="meta small muted" style="margin-top:8px">${L('No Facebook profile address yet — add it under Change.', 'Zatím bez adresy profilu — doplňte ji v Upravit.')}</div>`}
    <div class="meta" style="margin-top:10px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      ${p.consent ? `${statusBadge('active')} <span>${L('Signed consent uploaded', 'Podepsaný souhlas nahrán')} ${esc(fmtDate ? fmtDate(p.consent.uploaded_at) : p.consent.uploaded_at)}</span>
        <span class="small muted" title="SHA-256" data-notr>${esc(p.consent.sha256.slice(0, 16))}…</span>
        ${mayor ? `<button type="button" data-act="consentView" data-id="${p.id}">${L('View PDF', 'Zobrazit PDF')}</button>
        <button type="button" class="danger" data-act="consentWithdraw" data-id="${p.id}">${L('Consent withdrawn', 'Souhlas odvolán')}</button>` : ''}`
      : `${badge(L('No consent — profile not checked', 'Bez souhlasu — profil se nekontroluje'))}
        ${mayor ? `<form data-form="uploadConsent" data-id="${p.id}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <input type="file" name="file" accept="application/pdf,.pdf" required>
          <button class="primary">${L('Upload signed consent (PDF)', 'Nahrát podepsaný souhlas (PDF)')}</button></form>` : ''}`}
    </div>
    ${mayor ? `<details class="fold" style="margin-top:10px"><summary>Change</summary>
      <form data-form="editProtected" data-id="${p.id}" style="margin-top:12px"><div class="row">
        <div class="field"><label>Full name</label><input name="name" required minlength="3" maxlength="200" value="${esc(p.name)}"></div>
        <div class="field"><label>Who it is</label><select name="relation">${relationOptions(p.relation)}</select></div></div>
        <div class="field" style="margin-top:12px"><label>Other spellings or nicknames, separated by commas</label><input name="aliases" maxlength="600" value="${esc(p.aliases.join(', '))}"></div>
        <div class="field"><label>Note (optional)</label><input name="note" maxlength="1000" value="${esc(p.note || '')}"></div>
        <div class="field"><label>Their Facebook profile address (checked every 24 h once the signed consent PDF is uploaded)</label><input name="profile_url" type="url" maxlength="500" placeholder="https://www.facebook.com/…" value="${esc((p.profile && p.profile.url) || '')}"></div>
        <div class="actions"><button class="primary">Save changes</button>
          <button type="button" data-act="protectedToggle" data-id="${p.id}" data-do="${p.is_active ? 'off' : 'on'}">${p.is_active ? 'Pause' : 'Resume'}</button>
          <button type="button" class="danger" data-act="protectedDelete" data-id="${p.id}">Delete</button></div></form></details>` : ''}</div>`).join('') || empty('Nobody is on the list yet.')}
  ${mayor ? `<div class="card"><h2>Add a person</h2><form data-form="addProtected"><div class="row">
      <div class="field"><label>Full name</label><input name="name" required minlength="3" maxlength="200"></div>
      <div class="field"><label>Who it is</label><select name="relation">${relationOptions('family')}</select></div></div>
      <div class="field" style="margin-top:12px"><label>Other spellings or nicknames, separated by commas</label><input name="aliases" maxlength="600"></div>
      <div class="field"><label>Note (optional)</label><input name="note" maxlength="1000"></div>
      <div class="field"><label>Their Facebook profile address (optional; checked only after the signed consent PDF is uploaded)</label><input name="profile_url" type="url" maxlength="500" placeholder="https://www.facebook.com/…"></div>
      <button class="primary">Add to the list</button></form></div>` : '<p class="small muted">Only the mayor can change this list.</p>'}`;
};

// ---- watch list
VIEWS.sources = async (q = {}) => {
  const kind = q.kind || '';
  const [rows, catalog] = await Promise.all([api('GET', '/api/sources'), api('GET', '/api/sources/mock-catalog')]);
  const manage = can('can_manage_sources');
  const have = new Set(rows.map(r => r.external_id));
  const left = catalog.filter(c => !have.has(c.external_id));
  const manual = rows.filter(r => r.access_mode === 'manual_capture');
  const isMayor = S.user.role === 'mayor';
  const conn = isMayor ? await api('GET', '/api/connections') : null;
  const [scr, people] = isMayor ? await Promise.all([api('GET', '/api/scraper'), api('GET', '/api/protected-people')]) : [null, []];
  const sc = scr && scr.connection;
  const ready = sc && sc.status === 'ok' && sc.permission_confirmed_at;
  const tokenCards = scr ? `<h3>Apify: groups, other pages and profiles</h3>
  <p class="small muted">For what Meta's own connection does not reach. Apify charges for every post and comment it returns, so each source has small limits and nothing is fetched until you press Fetch now or set a schedule.</p>
  <div class="card"><h2>1. Your Apify token</h2>
    ${sc ? `<div class="meta" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:10px">${badge(sc.status === 'ok' ? '✓ token works' : sc.status === 'error' ? '✕ token refused' : 'not tested', sc.status === 'ok' ? 'ok' : sc.status === 'error' ? 'red' : '')}
        ${sc.account ? `<span data-notr>${esc(sc.account)}</span>` : ''}<span class="muted">${L('token ends with', 'token končí na')} <code>…${esc(sc.key_ends_with || '')}</code></span>
        <span><b>USD ${sc.spent_this_month_usd.toFixed(2)}</b> ${L('of', 'z')} USD ${sc.monthly_budget_usd.toFixed(2)} ${L('spent this month', 'utraceno tento měsíc')} <span class="muted">(${num(sc.used_this_month)} ${L('posts and comments', 'příspěvků a komentářů')})</span></span></div>
      <p class="small muted" data-notr>${esc(L(`Apify charges USD ${sc.prices_usd.post} for each post it returns, USD ${sc.prices_usd.comment} for each comment and USD ${sc.prices_usd.start} for each call. The amount here is worked out from those prices; your Apify bill is the final word.`, `Apify účtuje USD ${sc.prices_usd.post} za každý vrácený příspěvek, USD ${sc.prices_usd.comment} za každý komentář a USD ${sc.prices_usd.start} za každé volání. Částka je vypočtena z těchto cen; rozhodující je vyúčtování od Apify.`))}</p>
      ${sc.last_error ? `<p class="err" data-notr>${esc(sc.last_error)}</p>` : ''}` : '<p>No token saved yet.</p>'}
    <form data-form="scraperToken"><div class="row">
      <div class="field" style="flex:3 1 320px"><label>${sc ? 'Replace the token' : 'Apify API token'}</label><input name="access_token" type="password" required minlength="20" autocomplete="off"></div>
      <div class="field"><label>Most to spend per month (US dollars)</label><input name="monthly_budget_usd" type="number" min="0.1" max="500" step="0.1" value="${sc ? sc.monthly_budget_usd : 5}"></div></div>
      <p class="small muted">The token is stored encrypted and never shown again. Saving it runs one free check; it does not fetch anything.</p>
      <div class="actions"><button class="primary" ${scr.can_store_keys ? '' : 'disabled'}>Save and check</button>${sc ? '<button type="button" class="danger" data-act="scraperRemove">Forget the token</button>' : ''}</div></form></div>
  ${sc ? `<div class="card"><h2>2. Meta's permission</h2>
    <label class="check" style="white-space:normal"><input type="checkbox" data-change="scraperPermission" ${sc.permission_confirmed_at ? 'checked' : ''}>I confirm that the municipality has Meta's permission to collect this content through a scraping service.</label>
    <p class="small muted">${sc.permission_confirmed_at ? L(`Confirmed ${fmtDate(sc.permission_confirmed_at)}. Untick to stop all fetching.`, `Potvrzeno ${fmtDate(sc.permission_confirmed_at)}. Zrušením zaškrtnutí se veškeré načítání zastaví.`) : 'Nothing is fetched until this is ticked. Your confirmation is recorded with your name and the time.'}</p></div>` : ''}` : '';
  const scraper = scr && kind !== 'profile' ? `<div class="card"><h2>${kind === 'page' ? L('Add a page of someone else', 'Přidat cizí stránku') : L('Add a public group', 'Přidat veřejnou skupinu')}</h2>
    ${ready ? '' : `<p class="err">${L('Apify is not ready yet, so nothing can be fetched.', 'Apify zatím není připraveno, nic se nenačte.')} <a href="#/apis">${L('Set it up under APIs and keys', 'Nastavte v API a klíčích')}</a></p>`}
    <form data-form="addScraped"><div class="row">
      <div class="field"><label>What it is</label><select name="kind" data-change="scrapedKind"><option value="group" ${kind !== 'page' ? 'selected' : ''}>Public group</option><option value="page" ${kind === 'page' ? 'selected' : ''}>Page of someone else</option></select></div>
      <p class="small muted" style="flex-basis:100%">A protected person's own profile (the mayor, family) is added on “People we look out for”, together with their signed consent.</p>
      <div class="field"><label>Name</label><input name="name" required maxlength="300"></div></div>
    <div class="field" style="margin-top:12px"><label>Facebook address</label><input name="url" type="url" required maxlength="500" placeholder="https://www.facebook.com/groups/..."></div>
    <label class="check" style="margin-top:10px"><input type="checkbox" name="fetch_history" value="1" checked> ${L('Fetch older posts too', 'Načíst i starší příspěvky')}</label>
    <div class="row"><div class="field"><label>${L('From', 'Od')}</label><input name="fetch_from" type="date" value="${yearAgo()}"></div>
      <div class="field"><label>${L('Until (empty = up to now, then keep following live)', 'Do (prázdné = až dodnes a dál živě)')}</label><input name="fetch_until" type="date"></div>
      <div class="field"><label>${L('Check for new posts every (hours)', 'Kontrolovat nové příspěvky každých (hodin)')}</label><input name="fetch_every_hours" type="number" min="1" max="720" value="24"></div></div>
    <p class="small muted">${L('Everything in the period is read: all posts and their comments. Only the monthly Apify budget limits it; if the budget runs out, reading carries on next month where it stopped.', 'Načte se vše v daném období: všechny příspěvky a jejich komentáře. Omezuje to jen měsíční rozpočet Apify; když dojde, čtení pokračuje příští měsíc tam, kde skončilo.')}</p>
    
    <p style="margin-top:12px"><button class="primary">Add to the list</button> <span class="small muted">Adding does not fetch anything.</span></p></form></div>` : '';
  const pages = conn ? `<h3>Facebook pages your municipality runs</h3>
  <p class="small muted">Connect each page with its own access key from Meta. Posts and comments are fetched only for pages whose key passed its test. Meta gives no such access to groups or personal profiles.</p>
  ${conn.can_store_keys ? '' : '<div class="card"><p class="err">Keys cannot be saved yet: the server has no CIVSHIELD_SECRET_KEY setting. Ask the platform admin to set it.</p></div>'}
  ${conn.items.map(c => `<div class="card"><div class="meta" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center"><b data-notr style="font-size:20px">${esc(c.page_name || c.page_id)}</b><span class="muted" data-notr>id ${esc(c.page_id)}</span>
      ${badge(c.status === 'ok' ? '✓ connected' : c.status === 'error' ? '✕ key refused' : 'not tested', c.status === 'ok' ? 'ok' : c.status === 'error' ? 'red' : '')}
      <span class="muted">${L('key ends with', 'klíč končí na')} <code>…${esc(c.key_ends_with || '')}</code></span><span class="muted nowrap">${L('checked', 'ověřeno')} ${fmtDate(c.last_checked_at)}</span></div>
    ${c.last_error ? `<p class="err" style="margin-top:8px" data-notr>${esc(c.last_error)}</p>` : ''}
    <div class="actions" style="margin-top:10px"><button data-act="connTest" data-id="${c.id}">Test the key</button><button class="danger" data-act="connRemove" data-id="${c.id}">Disconnect</button></div>
    <details class="fold" style="margin-top:10px"><summary>Replace the key</summary><form data-form="connKey" data-id="${c.id}" style="margin-top:12px">
      <div class="field"><label>New access key</label><input name="access_token" type="password" required minlength="20" autocomplete="off"></div><button class="primary">Save and test</button></form></details></div>`).join('') || empty('No page is connected.')}
  <div class="card"><h2>Connect a page</h2><form data-form="addConn"><div class="row">
    <div class="field"><label>Page id</label><input name="page_id" required maxlength="120" pattern="[A-Za-z0-9._-]+" autocomplete="off"></div>
    <div class="field"><label>Name (optional)</label><input name="page_name" maxlength="300" autocomplete="off"></div></div>
    <div class="field" style="margin-top:12px"><label>Page access key</label><input name="access_token" type="password" required minlength="20" autocomplete="off"></div>
    <p class="small muted">The key is stored encrypted, is never shown again, and belongs to this municipality only.</p>
    <button class="primary" ${conn.can_store_keys ? '' : 'disabled'}>Connect and test</button></form></div>` : '';
  if (q.part === 'apis') return apisPage(tokenCards, pages);
  const shown = kind ? rows.filter(r => r.kind === kind) : rows;
  const TITLE = {page: [L('Facebook pages', 'Facebookové stránky'), L('The municipality\'s own pages and pages of others that are followed.', 'Vlastní stránky obce a cizí stránky, které sledujeme.')],
    group: [L('Groups', 'Skupiny'), L('Public groups that are followed. Each has its own limits, schedule and period.', 'Veřejné skupiny, které sledujeme. Každá má vlastní limity, plán a období.')],
    profile: [L('Profiles of people', 'Profily osob'), L('Profiles of protected people, read only with their signed consent. Add them under People we protect.', 'Profily chráněných osob, čtené jen s podepsaným souhlasem. Přidávají se v Chráněných lidech.')]};
  const [title, sub] = TITLE[kind] || [L('What we monitor', 'Co sledujeme'), L('The Facebook pages and groups being followed.', 'Sledované stránky a skupiny.')];
  return `<h1 data-notr>${title}</h1><p class="sub" data-notr>${sub}</p>
  <div class="card scroll"><table><thead><tr><th>Source</th><th>Kind</th><th>Filled by</th><th>Status</th><th class="num">Items</th><th>Last checked</th><th></th></tr></thead><tbody>
  ${shown.map(s => `<tr><td>${safeUrl(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" data-notr>${esc(s.name)}</a>` : `<span data-notr>${esc(s.name)}</span>`} ${s.is_official ? badge('✓ official', 'ok') : ''}</td>
    <td>${s.kind}</td><td>${{mock: 'synthetic feed', page_api: 'Facebook Page API', manual_capture: 'staff, by hand', scraper: 'Apify'}[s.access_mode]}${s.access_mode === 'scraper' ? `<div class="small muted">${s.fetch_every_hours ? L(`every ${s.fetch_every_hours} h`, `každých ${s.fetch_every_hours} h`) : L('only on request', 'jen na vyžádání')}${periodText(s)}${s.fetch_from ? ' · ' + (s.backfill_state === 'done' ? L('history read', 'historie načtena') : L('history still being read', 'historie se ještě načítá')) : ''}</div>` : ''}</td><td>${s.fetching ? badge(L('reading now…', 'načítá se…'), 'yellow') : statusBadge(s.status)}</td>
    <td class="num"><a href="#/feed?source_id=${s.id}">${num(s.items)}</a></td><td class="nowrap">${fmtDate(s.last_synced_at)}</td>
    <td class="nowrap">${s.access_mode === 'scraper' && isMayor ? `<button class="primary" data-act="fetchNow" data-id="${s.id}" data-posts="${s.last_synced_at ? Math.max(s.recheck_posts ?? 5, 1) : s.fetch_limit}" data-comments="${s.fetch_comments ? s.comments_limit : 0}" ${ready ? '' : 'disabled'}>Fetch now</button> ` : ''}${manage ? `<button data-act="sourceStatus" data-id="${s.id}" data-do="${s.status === 'paused' ? 'active' : 'paused'}">${s.status === 'paused' ? 'Resume' : 'Pause'}</button>
      ${!s.items || isMayor ? `<button class="danger" data-act="sourceRemove" data-id="${s.id}" data-items="${s.items}" data-name="${esc(s.name)}">Remove</button>` : ''}` : ''}
      ${s.access_mode === 'scraper' && manage ? srcEditForm(s) : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nothing is being watched yet.</td></tr>'}
  </tbody></table></div>
  ${isMayor && kind !== 'group' ? `<div class="card"><p>${L('The town\'s own Facebook pages (official connection, automatic answers, sync) are under', 'Vlastní stránky obce na Facebooku (oficiální propojení, automatické odpovědi, synchronizace) najdete v')} <a href="#/connect">${L('Facebook and extension', 'Facebook a rozšíření')}</a> ${L('and', 'a')} <a href="#/apis">${L('APIs and keys', 'API a klíče')}</a>.</p></div>` : ''}
  ${kind === 'profile' ? `<div class="card"><p><a href="#/protected">${L('Add a person and their profile under People we protect', 'Osobu a její profil přidáte v Chráněných lidech')}</a> · <a href="#/scans">${L('Profiles of suspicious accounts', 'Profily podezřelých účtů')}</a></p></div>` : scraper}
  ${manage && kind !== 'profile' ? `<h3>${L('Filled by hand', 'Plněné ručně')}</h3><div class="grid">
    ${S.demoTools ? `<div class="card"><h2>Add a synthetic source</h2><p class="small muted">Invented pages and groups for the prototype.</p>
      ${left.length ? `<form data-form="addMock"><div class="field"><label>Source</label><select name="external_id">${left.map(c => `<option value="${esc(c.external_id)}" data-notr>${esc(c.name)} (${tr(c.kind)}, ${P.item(c.items_available)})</option>`).join('')}</select></div><button class="primary">Add to watch list</button></form>` : '<p class="muted">All synthetic sources are already on the list.</p>'}</div>` : ''}
    <div class="card"><h2>Add a page or group filled by hand</h2>
      <form data-form="addManual"><div class="row"><div class="field"><label>Name</label><input name="name" required maxlength="300"></div>
        <div class="field"><label>Kind</label><select name="kind"><option value="group" ${kind !== 'page' ? 'selected' : ''}>Group</option><option value="page" ${kind === 'page' ? 'selected' : ''}>Page</option></select></div></div>
        <div class="row" style="margin-top:10px"><div class="field"><label>Facebook id or short name</label><input name="external_id" required maxlength="120"></div>
        <div class="field"><label>Address (optional)</label><input name="url" type="url" maxlength="500" placeholder="https://"></div></div>
        <p style="margin-top:10px"><label class="check"><input type="checkbox" name="municipality_is_admin">The municipality administers it</label></p><button class="primary">Add to watch list</button></form></div></div>` : ''}
  ${isReviewer() && manual.length && kind !== 'profile' ? `<div class="card"><h2>Record a post or comment by hand</h2><p class="small muted">For sources that staff fill themselves. Record only what is publicly visible.</p>
    <form data-form="capture"><div class="row"><div class="field"><label>Source</label><select name="source_id">${manual.map(s => `<option value="${s.id}" data-notr>${esc(s.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Kind</label><select name="kind"><option value="post">Post</option><option value="comment">Comment</option></select></div>
      <div class="field"><label>Written at</label><input name="posted_at" type="datetime-local" required value="${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}"></div></div>
      <div class="row" style="margin-top:10px"><div class="field"><label>Author's name as shown</label><input name="display_name" required maxlength="300"></div>
      <div class="field"><label>Author's Facebook id</label><input name="author_id" required maxlength="120"></div>
      <div class="field"><label>Id of this item (optional)</label><input name="external_id" maxlength="160"></div>
      <div class="field"><label>Id of the post it replies to (comments)</label><input name="parent_external_id" maxlength="160"></div></div>
      <div class="field" style="margin-top:10px"><label>Link to the original (optional)</label><input name="permalink" type="url" maxlength="600" placeholder="https://"></div>
      <div class="field"><label>Text</label><textarea name="text" required maxlength="20000"></textarea></div><button class="primary">Save</button></form></div>` : ''}`;
};

// ---- knowledge base
const DOC_TYPES = ['budget', 'resolution', 'notice', 'contract', 'website', 'other'];
const docFields = `<div class="row"><div class="field"><label>Type</label><select name="doc_type">${DOC_TYPES.map(t => `<option ${t === 'other' ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
  <div class="field"><label>Who may see quotes</label><select name="visibility"><option value="public">Public document</option><option value="private">Private, internal only</option></select></div>
  <div class="field"><label>Valid from (optional)</label><input name="valid_from" type="date"></div><div class="field"><label>Valid to (optional)</label><input name="valid_to" type="date"></div></div>`;
VIEWS.kb = async (q, id) => {
  if (id) {
    const d = await api('GET', `/api/kb/documents/${Number(id)}`);
    return `<p class="back"><a href="#/kb">← Knowledge base</a></p><h1 data-notr>${esc(d.title)}</h1>
    <p class="sub" data-notr>${esc(tr(d.doc_type))} · ${tr(d.visibility === 'private' ? 'private' : 'public')} · ${L('valid', 'platí')} ${d.valid_from ? fmtDay(d.valid_from) : L('from the start', 'od začátku')} – ${d.valid_to ? fmtDay(d.valid_to) : L('now', 'dosud')} · ${P.passage(d.passages.length)}</p>
    ${d.passages.map(p => `<div class="card" data-notr><h2>${esc(p.heading || '')}</h2><p style="white-space:pre-wrap">${esc(p.text)}</p></div>`).join('')}`;
  }
  const manage = can('can_manage_kb');
  const [docs, hits, sites] = await Promise.all([api('GET', '/api/kb/documents'), q.q ? api('GET', '/api/kb/search?' + qs({q: q.q})) : null, api('GET', '/api/official-sites')]);
  return `<h1>Documents and websites</h1><p class="sub">The municipality's own documents and web pages. Factual claims in comments are compared with these, and every verdict quotes the passage it rests on.</p>
  <form class="bar" data-form="kbSearch"><div class="grow"><input type="search" name="q" placeholder="Try a search, for example: hřiště cena" value="${esc(q.q || '')}" aria-label="Search documents" minlength="2"></div><button>Search</button></form>
  ${hits ? `<h3 data-notr>${P.passage(hits.length)}: “${esc(q.q)}”</h3>${hits.map(h => `<div class="card" data-notr><p class="small muted"><a href="#/kb/${h.document_id}">${esc(h.document_title)}</a>${h.visibility === 'private' ? ' · ' + tr('private') : ''}</p><p style="white-space:pre-wrap">${esc(h.text)}</p></div>`).join('') || empty('No passage matches.')}` : ''}
  <h3>${L('Websites', 'Weby')} (${sites.length})</h3>
  <p class="small muted">The municipality's own web pages and trusted public sources. Each is read again on its own; claims in comments are checked against them, together with the documents and the posts of the town's official page and the mayor.</p>
  <div class="card scroll"><table><thead><tr><th>Address</th><th>Kind</th><th>Status</th><th>Last read</th><th>Read again every</th><th></th></tr></thead><tbody>
  ${sites.map(s => `<tr><td data-notr>${s.kb_document_id ? `<a href="#/kb/${s.kb_document_id}">${esc(s.title || s.url)}</a>` : esc(s.title || s.url)}<div class="small muted">${esc(s.url)}</div></td>
    <td>${s.trust === 'trusted' ? badge(L('Trusted source', 'Důvěryhodný zdroj')) : badge(L('Official', 'Oficiální'))}</td>
    <td>${statusBadge(s.status)}${s.last_error ? `<div class="small muted">${esc(tr(s.last_error))}</div>` : ''}</td><td class="nowrap">${fmtDate(s.last_fetched_at)}</td><td class="nowrap">${s.refresh_hours} h</td>
    <td class="nowrap">${manage ? `<button data-act="siteRefresh" data-id="${s.id}">Read now</button> <button class="danger" data-act="siteRemove" data-id="${s.id}">Remove</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No website has been added yet.</td></tr>'}</tbody></table></div>
  ${manage ? `<div class="card"><h2>Add a website</h2><form data-form="addSite"><div class="row">
    <div class="field" style="flex:3 1 320px"><label>Address</label><input name="url" type="url" required maxlength="600" placeholder="https://www.example.cz/uredni-deska"></div>
    <div class="field"><label>What it is</label><select name="trust"><option value="official">Official — the municipality's own site</option><option value="trusted">Trusted public source (e.g. ministry, statistics office, regional authority)</option></select></div>
    <div class="field"><label>Read again every (hours)</label><input name="refresh_hours" type="number" min="1" max="720" value="24"></div></div>
    <p style="margin-top:12px"><button class="primary">Add and read now</button></p></form></div>` : ''}
  <h3>${L('Documents', 'Dokumenty')} (${docs.length})</h3>
  <div class="card scroll"><table><thead><tr><th>Title</th><th>Type</th><th>Visibility</th><th>Valid</th><th class="num">Passages</th><th>Added</th><th></th></tr></thead><tbody>
  ${docs.map(d => `<tr><td><a href="#/kb/${d.id}" data-notr>${esc(d.title)}</a></td><td>${esc(d.doc_type)}</td><td>${d.visibility === 'private' ? badge('private') : 'public'}</td>
    <td class="nowrap">${d.valid_from ? fmtDay(d.valid_from) : '…'} – ${d.valid_to ? fmtDay(d.valid_to) : '…'}</td><td class="num">${num(d.chunks)}</td><td class="nowrap">${fmtDay(d.created_at)}</td>
    <td>${manage ? `<button class="danger" data-act="docRemove" data-id="${d.id}">Remove</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No documents yet. Without them, no claim can be checked.</td></tr>'}</tbody></table></div>
  ${manage ? `<div class="grid">
    <div class="card"><h2>Upload a file</h2><form data-form="docFile"><div class="field"><label>File (.txt, .md or .html, up to 2 MB)</label><input name="file" type="file" accept=".txt,.md,.html,.htm" required></div>
      <div class="field"><label>Title (optional)</label><input name="title" maxlength="300"></div>${docFields}<p style="margin-top:10px"><button class="primary">Upload</button></p></form>
</div></div>` : ''}`;
};

// ---- users
VIEWS.users = async () => {
  const rows = await api('GET', '/api/users');
  if (S.user.role === 'admin') {
    const name = id => (S.munis.find(m => m.id === id) || {}).name || '–';
    return `<h1>All users</h1><p class="sub">Every account on the platform. Mayors are created from the Municipalities page.</p>
    <div class="card scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Municipality</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead><tbody>
    ${rows.map(u => `<tr><td data-notr>${esc(u.full_name)}</td><td data-notr>${esc(u.email)}</td><td>${esc(u.role)}</td><td>${esc(name(u.municipality_id))}</td><td>${statusBadge(u.is_active ? 'active' : 'inactive')}</td><td class="nowrap">${fmtDate(u.last_login_at)}</td>
      <td>${u.is_active && u.id !== S.user.id ? `<button class="danger" data-act="userOff" data-id="${u.id}">Deactivate</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  }
  const managers = rows.filter(u => u.role === 'manager');
  return `<h1>Assistants</h1><p class="sub">People who help you review. Each one sees your municipality's data only, and only what you allow below.</p>
  ${managers.map(u => `<div class="card"><div class="meta" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px"><b data-notr>${esc(u.full_name)}</b><span class="muted" data-notr>${esc(u.email)}</span>${statusBadge(u.is_active ? 'active' : 'inactive')}<span class="small muted">${L('last sign-in', 'poslední přihlášení')} ${fmtDate(u.last_login_at)}</span></div>
    <div class="actions" data-user="${u.id}">${Object.entries(PERMS).map(([k, label]) => `<label class="check"><input type="checkbox" data-change="perm" data-perm="${k}" ${u.permissions[k] ? 'checked' : ''} ${u.is_active ? '' : 'disabled'}>${label}</label>`).join('')}
      </div>
    <details class="fold" style="margin-top:10px"><summary>Change name, email or password</summary>
      <form data-form="editUser" data-id="${u.id}" style="margin-top:12px"><div class="row">
        <div class="field"><label>Full name</label><input name="full_name" required maxlength="200" value="${esc(u.full_name)}"></div>
        <div class="field"><label>Email</label><input name="email" type="email" required value="${esc(u.email)}" autocomplete="off"></div>
        <div class="field"><label>New password (leave empty to keep)</label><input name="new_password" type="password" minlength="10" autocomplete="new-password"></div></div>
        <p style="margin-top:12px"><button class="primary">Save changes</button></p></form></details>
    <div class="actions" style="margin-top:10px">${u.is_active ? `<button class="danger" data-act="userOff" data-id="${u.id}">Deactivate</button>` : `<button data-act="userOn" data-id="${u.id}">Activate again</button>`}
      ${u.last_login_at ? '' : `<button class="danger" data-act="userDelete" data-id="${u.id}">Delete</button>`}</div></div>`).join('') || empty('No assistants yet.')}
  <div class="card"><h2>Add an assistant</h2><form data-form="addManager"><div class="row"><div class="field"><label>Full name</label><input name="full_name" required maxlength="200"></div>
    <div class="field"><label>Email</label><input name="email" type="email" required autocomplete="off"></div>
    <div class="field"><label>First password (10 characters or more)</label><input name="password" type="password" required minlength="10" autocomplete="new-password"></div></div>
    <p class="small muted" style="margin-top:8px">New assistants see pseudonyms instead of author names until you allow names.</p><button class="primary">Create account</button></form></div>`;
};

// ---- admin: municipalities
VIEWS.admin = async () => {
  if (S.user.role !== 'admin') { location.hash = '#/overview'; return ''; }
  S.munis = await api('GET', '/api/admin/municipalities');
  return `<h1>Municipalities</h1><p class="sub">Each municipality has exactly one mayor account. Opening a municipality's data from here is recorded in its audit log.</p>
  <div class="card scroll"><table><thead><tr><th>Municipality</th><th>Mayor</th><th class="num">Managers</th><th class="num">Sources</th><th class="num">Items</th><th class="num">Open flags</th><th>Last analysis</th><th>Status</th><th></th></tr></thead><tbody>
  ${S.munis.map(m => `<tr><td data-notr><b>${esc(m.name)}</b><div class="small muted">${esc(m.region || '')}</div></td>
    <td>${m.mayor ? `<span data-notr>${esc(m.mayor.full_name)}<div class="small muted">${esc(m.mayor.email)}</div></span>` : '<span class="muted">none yet</span>'}</td>
    <td class="num">${num(m.managers)}</td><td class="num">${num(m.sources)}</td><td class="num">${num(m.items)}</td><td class="num">${num(m.open_flags)}</td>
    <td class="nowrap">${m.last_run ? fmtDate(m.last_run.started_at) : '–'}</td><td>${statusBadge(m.status)}</td>
    <td class="nowrap"><button data-act="enter" data-id="${m.id}">Open</button>
      <button data-act="muniStatus" data-id="${m.id}" data-do="${m.status === 'active' ? 'suspended' : 'active'}">${m.status === 'active' ? 'Suspend' : 'Activate'}</button></td></tr>`).join('') || '<tr><td colspan="9" class="muted">No municipalities yet.</td></tr>'}</tbody></table></div>
  <div class="grid"><div class="card"><h2>Add a municipality with its mayor</h2><form data-form="addMuni">
    <div class="row"><div class="field"><label>Name</label><input name="name" required maxlength="200"></div><div class="field"><label>Region</label><input name="region" maxlength="120"></div></div>
    <div class="row" style="margin-top:10px"><div class="field"><label>Population</label><input name="population" type="number" min="0"></div>
      <div class="field"><label>Office size (employees)</label><select name="office_size"><option value="">not stated</option>${['1-3', '4-10', '11-30', '31-60', '60+'].map(s => `<option>${s}</option>`).join('')}</select></div></div>
    <h3>Mayor account</h3><div class="row"><div class="field"><label>Full name</label><input name="mayor_name" required maxlength="200"></div><div class="field"><label>Email</label><input name="mayor_email" type="email" required autocomplete="off"></div>
      <div class="field"><label>First password (10 characters or more)</label><input name="mayor_password" type="password" required minlength="10" autocomplete="new-password"></div></div>
    <p style="margin-top:12px"><button class="primary">Create</button></p></form></div>
  <div class="card"><h2>Replace a mayor</h2><p class="small muted">The current mayor's account is deactivated and the new one takes over.</p><form data-form="setMayor">
    <div class="field"><label>Municipality</label><select name="municipality_id">${S.munis.map(m => `<option value="${m.id}" data-notr>${esc(m.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Full name</label><input name="full_name" required maxlength="200"></div><div class="field"><label>Email</label><input name="email" type="email" required autocomplete="off"></div>
    <div class="field"><label>First password</label><input name="password" type="password" required minlength="10" autocomplete="new-password"></div><button>Set as mayor</button></form></div></div>`;
};

// ---- audit log
VIEWS.audit = async q => {
  const params = {limit: 200, action: q.action, municipality_id: S.user.role === 'admin' ? S.muni : ''};
  const [log, users] = await Promise.all([api('GET', '/api/audit?' + qs(params)), api('GET', '/api/users')]);
  const who = Object.fromEntries(users.map(u => [u.id, `${u.full_name} (${tr(u.role)})`]));
  return `<h1>Audit log</h1><p class="sub">${L(`Who signed in, who looked at an author's name, who decided what${S.user.role === 'admin' && S.muni ? ', for the selected municipality' : ''}.`, `Kdo se přihlásil, kdo se díval na jméno autora, kdo co rozhodl${S.user.role === 'admin' && S.muni ? ' (pro vybranou obec)' : ''}.`)} ${P.entry(log.total)}.</p>
  <div class="card scroll"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>On</th><th>Detail</th></tr></thead><tbody>
  ${log.items.map(e => `<tr><td class="nowrap">${fmtDate(e.created_at)}</td><td>${who[e.user_id] ? `<span data-notr>${esc(who[e.user_id])}</span>` : (e.user_id ? 'platform admin' : '–')}</td><td data-notr><a href="#/audit?action=${esc(e.action)}">${esc(e.action.replace(/_/g, ' '))}</a></td>
    <td data-notr>${e.entity_type ? `${esc(e.entity_type.replace(/_/g, ' '))} ${e.entity_id}` : ''}</td><td class="small">${e.detail ? `<code>${esc(JSON.stringify(e.detail))}</code>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nothing recorded.</td></tr>'}</tbody></table></div>
  ${q.action ? '<p><a href="#/audit">Show all actions</a></p>' : ''}`;
};

// ---- own account
VIEWS.account = async () => `<h1>Your account</h1><p class="sub" data-notr>${esc(S.user.email)} · ${esc(tr(S.user.role))}</p>
  ${S.user.role === 'manager' ? `<div class="card"><h2>What you may do</h2><p>${Object.entries(PERMS).map(([k, l]) => badge((S.user.permissions[k] ? '✓ ' : '✕ ') + tr(l), S.user.permissions[k] ? 'ok' : '')).join(' ')}</p><p class="small muted">The mayor sets these.</p></div>` : ''}
  <div class="card" style="max-width:420px"><h2>Change password</h2><form data-form="password">
    <div class="field"><label>Current password</label><input name="current_password" type="password" required autocomplete="current-password"></div>
    <div class="field"><label>New password (10 characters or more)</label><input name="new_password" type="password" required minlength="10" autocomplete="new-password"></div><button class="primary">Change password</button></form></div>`;

// ------------------------------------------------------------------ actions

const fd = form => Object.fromEntries(new FormData(form));
const blank = v => (v === '' || v == null ? null : v);

function toggleEn(btn) {
  if (!btn) return;
  const box = btn.previousElementSibling, show = box.hidden;
  box.hidden = !show;
  btn.textContent = tr(show ? 'Hide English' : 'Show in English');
}

const ACTIONS = {
  async evidenceDelete(el) {
    if (!confirm(tr('Delete this evidence file from the server? This cannot be undone. The audit log keeps a note that it existed.'))) return;
    await api('DELETE', `/api/evidence/${Number(el.dataset.id)}`);
    toast(tr('Evidence file deleted.')); refresh();
  },
  async maskingSwitch(el) {
    const on = el.dataset.on === '1';
    const body = {on};
    if (!on) {
      if (!confirm(tr('Warning: switching this off shows the real names of everyone who wrote in the watched groups, on every page, until you switch it back on. Do this only if you must. It is written to the audit log.'))) return;
      body.reason = (prompt(tr('Why do you need the real names? (at least 10 characters)')) || '').trim();
      if (body.reason.length < 10) { toast(tr('No reason given, the names stay hidden.'), true); return; }
    }
    await api('POST', '/api/privacy/masking', body);
    toast(tr(on ? 'Real names are hidden again.' : 'Real names are now shown.')); refresh();
  },
  async reveal(el) {
    if (!confirm(tr('Warning: you are about to see a real person\'s name. Do this only when you need it, for example to report a threat to the police. Your name, the time and your reason are written to the audit log.'))) return;
    const reason = (prompt(tr('Why do you need the real name? (at least 10 characters)')) || '').trim();
    if (reason.length < 10) { toast(tr('No reason given, the name stays hidden.'), true); return; }
    await api('POST', `/api/authors/${Number(el.dataset.id)}/reveal`, {reason});
    toast(tr('The real name is shown to you for 15 minutes.'));
    refresh();
  },
  signout: () => signOut(),
  async demo(el) {
    const what = el.dataset.do;
    if (what === 'empty' && !confirm(tr('Delete all mock data? Only the made-up town is deleted; real data stays.'))) return;
    $('#demo').querySelectorAll('button').forEach(b => { b.disabled = true; });
    el.textContent = tr(what === 'enter' ? 'Preparing the mock town, about half a minute…' : 'Deleting…');
    try {
      if (what === 'enter') {
        const d = await api('POST', '/api/demo/enter');
        S.token = d.access_token; store.set(TOKEN_KEY, S.token);
        location.hash = '';
        await boot();
        return;
      }
      const state = await api('POST', '/api/demo/empty');
      demoBox(state, {text: tr('Mock data deleted. Real data was not touched.')});
    } catch (e) { demoBox(null, {text: tr(e.message), bad: true}); }
  },
  lang(el) { setLang(el.dataset.lang); S.route = null; render(); },
  menu(el) { const open = el.closest('.side').classList.toggle('open'); el.setAttribute('aria-expanded', open); el.textContent = tr(open ? 'Close menu' : 'Menu'); },
  en: el => toggleEn(el),
  async decide(el) {
    el.closest('.onecard').classList.add('leaving');
    await api('POST', `/api/flags/${Number(el.dataset.id)}/${el.dataset.do}`, {});
    S.lastDecision = {id: Number(el.dataset.id), did: el.dataset.do};
    toast({confirm: 'Flag confirmed', dismiss: 'Dismissed as a false alert', escalate: 'Escalated for legal review'}[el.dataset.do]);
    refresh();
  },
  async evidence(el) { showEvidence(await api('POST', `/api/flags/${Number(el.dataset.id)}/evidence`)); toast('Evidence file created. Print it or save it as PDF'); },
  async evidenceOpen(el) { showEvidence(await api('GET', `/api/evidence/${Number(el.dataset.id)}`)); },
  copyCard(el) { const t = el.closest('.card').querySelector('textarea'); t.select(); navigator.clipboard.writeText(t.value).then(() => toast('Copied'), () => toast('Select the text and copy it by hand', true)); },
  async eventRemove(el) { await api('DELETE', `/api/calendar/${Number(el.dataset.id)}`); refresh(); },
  async undoLast() {
    const last = S.lastDecision;
    if (!last) return;
    S.lastDecision = null;
    await api('POST', `/api/flags/${last.id}/reopen`);
    if (S.skipped) S.skipped.delete(last.id);
    toast('Decision undone. It is waiting for review again');
    refresh();
  },
  skip(el) { S.skipped.add(Number(el.dataset.id)); refresh(); },
  unskip() { S.skipped = new Set(); refresh(); },
  async analyse(el) {
    const pick = $('#analyzer'), again = $('#reanalyse');
    const body = {};
    if (pick && !pick.selectedOptions[0].defaultSelected) body.analyzer = pick.value;
    if (again && again.checked) body.reanalyse = true;
    const slow = pick && pick.value !== 'rules';
    if (body.reanalyse && slow && !confirm(tr('Re-read every item with an AI analyzer? This can take several minutes and uses your AI quota.'))) return;
    el.disabled = true; el.textContent = tr(slow ? 'Analysing… this can take minutes' : 'Analysing…');
    try {
      const run = await api('POST', '/api/analysis/run', body);
      toast(L(`Analysis finished (${run.analyzer}): ${run.items_scanned} read, ${run.items_flagged} flagged${run.status === 'ok' ? '' : ', status ' + run.status}`,
              `Rozbor dokončen (${run.analyzer}): přečteno ${run.items_scanned}, označeno ${run.items_flagged}${run.status === 'ok' ? '' : ', stav ' + run.status}`));
    } finally { refresh(); }
  },
  async ingest() { const r = await api('POST', '/api/ingest/run', {}); toast(L(`${r.items_new} new posts and comments`, `Nových příspěvků a komentářů: ${r.items_new}`)); refresh(); },
  more(el) { location.hash = '#/feed?' + qs({...S.route.q, limit: el.dataset.limit}); },
  async flag(el) {
    const input = el.closest('.actions').querySelector('input'), note = input ? input.value.trim() : '';
    await api('POST', `/api/flags/${Number(el.dataset.id)}/${el.dataset.do}`, el.dataset.do !== 'reopen' && note ? {note} : {});
    toast({confirm: 'Flag confirmed', dismiss: 'Dismissed as a false alert', escalate: 'Escalated for legal review', reopen: 'Decision undone. It is waiting for review again'}[el.dataset.do]);
    refresh();
  },
  async alert(el) { await api('POST', `/api/alerts/${Number(el.dataset.id)}/${el.dataset.do}`); refresh(); },
  async fetchNow(el) {
    if (!confirm(L('Read this source now through Apify? Everything new in its period is read, and paid for, until the month\'s budget is used. You can watch the cost under API spending.',
                   'Načíst tento zdroj teď přes Apify? Načte se vše nové v jeho období a zaplatí se to, dokud nedojde měsíční rozpočet. Cenu uvidíte ve Výdajích za API.'))) return;
    el.disabled = true;
    const r = await api('POST', '/api/ingest/run', {source_id: Number(el.dataset.id)});
    toast(r.already_running ? L('It is already being read.', 'Už se načítá.') : L('Reading started in the background. It can take a while; new posts appear as they arrive and are analysed right after.', 'Načítání běží na pozadí. Může chvíli trvat; nové příspěvky se objeví průběžně a hned se rozeberou.'));
    refresh();
  },
  async scraperRemove() { if (confirm(tr('Forget the Apify token? Fetching through Apify stops.'))) { await api('DELETE', '/api/scraper'); refresh(); } },
  async sourceStatus(el) { await api('PATCH', `/api/sources/${Number(el.dataset.id)}`, {status: el.dataset.do}); refresh(); },
  async sourceRemove(el) {
    const items = Number(el.dataset.items || 0), name = el.dataset.name || '';
    if (!items) { if (confirm(tr('Remove this source from the watch list?'))) { await api('DELETE', `/api/sources/${Number(el.dataset.id)}`); refresh(); } return; }
    if (!confirm(L(`Stop watching "${name}" and delete its ${items} stored posts and comments, their flags and pictures? This cannot be undone. To keep what is stored and only stop fetching, press Cancel and use Pause.`,
                   `Přestat sledovat „${name}“ a smazat uložené příspěvky a komentáře (${items}), jejich označení a obrázky? Nelze to vrátit. Chcete-li uložené ponechat a jen zastavit načítání, stiskněte Zrušit a použijte Pozastavit.`))) return;
    const r = await api('DELETE', `/api/sources/${Number(el.dataset.id)}?with_content=true`);
    toast(L(`Removed, with ${r.items} posts and comments`, `Odstraněno, včetně příspěvků a komentářů: ${r.items}`)); refresh();
  },
  async docRemove(el) { if (confirm(tr('Remove this document? Claims can no longer be checked against it.'))) { await api('DELETE', `/api/kb/documents/${Number(el.dataset.id)}`); refresh(); } },
  async userOff(el) { if (confirm(tr('Deactivate this account? The person will be signed out.'))) { await api('DELETE', `/api/users/${Number(el.dataset.id)}`); refresh(); } },
  async userOn(el) { await api('PATCH', `/api/users/${Number(el.dataset.id)}`, {is_active: true}); toast('Account activated again'); refresh(); },
  async userDelete(el) { if (confirm(tr('Delete this account for good? This is possible only because it was never used.'))) { await api('DELETE', `/api/users/${Number(el.dataset.id)}?permanent=true`); toast('Account deleted'); refresh(); } },
  async consentView(el) {
    let url = `/api/protected-people/${Number(el.dataset.id)}/consent`;
    if (S.user && S.user.role === 'admin' && S.muni) url += '?municipality_id=' + S.muni;
    const r = await fetch(url, {headers: {Authorization: 'Bearer ' + S.token}});
    if (!r.ok) { toast('Could not open the consent'); return; }
    window.open(URL.createObjectURL(await r.blob()), '_blank');
  },
  async consentWithdraw(el) {
    if (!confirm(tr('Delete the consent document and stop checking this person\'s profile?'))) return;
    await api('DELETE', `/api/protected-people/${Number(el.dataset.id)}/consent`); toast('Consent withdrawn. The profile is no longer checked'); refresh();
  },
  async protectedToggle(el) { await api('PATCH', `/api/protected-people/${Number(el.dataset.id)}`, {is_active: el.dataset.do === 'on'}); toast('Changes saved'); refresh(); },
  async protectedDelete(el) { if (confirm(tr('Remove this person from the list?'))) { await api('DELETE', `/api/protected-people/${Number(el.dataset.id)}`); toast('Removed from the list'); refresh(); } },
  async siteRefresh(el) { el.disabled = true; const s = await api('POST', `/api/official-sites/${Number(el.dataset.id)}/refresh`); toast(s.status === 'ok' ? 'Page read' : 'The page could not be read', s.status !== 'ok'); refresh(); },
  async siteRemove(el) { if (confirm(tr('Remove this web page? Its text leaves the documents too.'))) { await api('DELETE', `/api/official-sites/${Number(el.dataset.id)}`); refresh(); } },
  async reply(el) {
    const box = el.closest('article').querySelector('.replybox');
    if (!box.hidden) { box.hidden = true; return; }
    const r = await api('GET', `/api/flags/${Number(el.dataset.id)}/suggested-reply`);
    box.innerHTML = r.available ? `<label for="rp${el.dataset.id}">A reply you can post yourself</label>
      <textarea id="rp${el.dataset.id}" rows="5" data-notr>${esc(r.text)}</textarea>
      ${r.rests_on_private_document ? '<p class="small"><span class="badge yellow">The proof is in a private document, so the draft does not quote it.</span></p>' : ''}
      <p class="small muted">Nothing is posted for you. Change the wording as you like, copy it, and post it on Facebook yourself.</p>
      <div class="actions"><button type="button" class="primary" data-act="copyReply">Copy the text</button></div>` : `<p class="small muted">${esc(r.reason)}</p>`;
    box.hidden = false;
    translateDom(box);
  },
  async copyReply(el) {
    const area = el.closest('.replybox').querySelector('textarea');
    try { await navigator.clipboard.writeText(area.value); } catch { area.select(); document.execCommand('copy'); }
    toast('Copied');
  },
  async connTest(el) { el.disabled = true; const c = await api('POST', `/api/connections/${Number(el.dataset.id)}/test`); toast(c.status === 'ok' ? 'The key works' : 'Facebook refused the key', c.status !== 'ok'); refresh(); },
  async connRemove(el) { if (confirm(tr('Disconnect this page? The key is forgotten and the page is paused.'))) { await api('DELETE', `/api/connections/${Number(el.dataset.id)}`); refresh(); } },
  enter(el) { S.muni = Number(el.dataset.id); store.set('cs_muni', S.muni); location.hash = '#/overview'; },
  async muniStatus(el) { await api('PATCH', `/api/admin/municipalities/${Number(el.dataset.id)}`, {status: el.dataset.do}); refresh(); },
};

const FORMS = {
  async login(form) {
    const err = $('#lerr');
    err.hidden = true;
    try {
      const d = await api('POST', '/api/auth/login', {...fd(form), portal: PORTAL});
      S.token = d.access_token; store.set(TOKEN_KEY, S.token);
      location.hash = '';
      await boot();
    } catch (e) { err.textContent = tr(e.message); err.hidden = false; }
  },
  mirrorFilter(form) { const d = fd(form); location.hash = '#/feed?' + (d.q ? qs({q: d.q, source_id: d.source_id}) : qs({range: d.range, from: d.from, to: d.to, source_id: d.source_id, flagged: d.flagged})); },
  feedFilter(form) { const d = fd(form); location.hash = '#/feed?' + qs({q: d.q, source_id: d.source_id, tier: d.tier, flagged: d.flagged}); },
  flagFilter(form) { const d = fd(form); location.hash = '#/flags?' + qs({status: form.dataset.status, tier: d.tier, flag_type: d.flag_type}); },
  kbSearch(form) { location.hash = '#/kb?' + qs({q: fd(form).q}); },
  async manualFlag(form) {
    const d = fd(form);
    await api('POST', '/api/flags', {content_id: Number(form.dataset.id), flag_type: d.flag_type, severity: Number(d.severity), reason: d.reason});
    toast('Flag added'); refresh();
  },
  async addEvent(form) {
    const d = fd(form);
    await api('POST', '/api/calendar', {kind: d.kind, title: d.title, date: d.date});
    toast('Added to the calendar'); refresh();
  },
  async decide(form) {
    const d = fd(form);
    await api('POST', `/api/account-reviews/${Number(form.dataset.id)}/decide`, {decision: d.decision, note: blank(d.note)});
    toast('Decision recorded'); refresh();
  },
  async addMock(form) {
    const c = (await api('GET', '/api/sources/mock-catalog')).find(x => x.external_id === fd(form).external_id);
    const s = await api('POST', '/api/sources', {kind: c.kind, name: c.name, external_id: c.external_id, url: c.url, is_official: c.is_official, access_mode: 'mock'});
    toast(L(`Added. ${s.items} posts and comments loaded`, `Přidáno. Načteno příspěvků a komentářů: ${s.items}`)); refresh();
  },
  async addManual(form) {
    const d = fd(form);
    await api('POST', '/api/sources', {kind: d.kind, name: d.name, external_id: d.external_id, url: blank(d.url), municipality_is_admin: !!d.municipality_is_admin, access_mode: 'manual_capture'});
    toast('Added to the watch list'); refresh();
  },
  async capture(form) {
    const d = fd(form);
    await api('POST', '/api/content/capture', {source_id: Number(d.source_id), kind: d.kind, text: d.text, posted_at: new Date(d.posted_at).toISOString(),
      external_id: blank(d.external_id), parent_external_id: blank(d.parent_external_id), permalink: blank(d.permalink),
      author: {external_id: d.author_id, display_name: d.display_name}});
    toast('Saved. It will be analysed in the next run'); refresh();
  },
  async docText(form) {
    const d = fd(form);
    await api('POST', '/api/kb/documents', {title: d.title, text: d.text, doc_type: d.doc_type, visibility: d.visibility, valid_from: blank(d.valid_from), valid_to: blank(d.valid_to)});
    toast('Document added'); refresh();
  },
  async docFile(form) {
    const data = new FormData(form);
    for (const k of ['title', 'valid_from', 'valid_to']) if (!data.get(k)) data.delete(k);
    await api('POST', '/api/kb/documents/upload', data, true);
    toast('Document uploaded'); refresh();
  },
  async docUrl(form) {
    const d = fd(form);
    await api('POST', '/api/kb/documents', {source_type: 'url', url: d.url, doc_type: d.doc_type, visibility: d.visibility, valid_from: blank(d.valid_from), valid_to: blank(d.valid_to)});
    toast('Page fetched and added'); refresh();
  },
  async uploadConsent(form) {
    const f = form.querySelector('input[type=file]').files[0];
    if (!f) throw new Error('Choose the PDF first');
    const body = new FormData(); body.append('file', f);
    await api('POST', `/api/protected-people/${Number(form.dataset.id)}/consent`, body, true);
    toast('Consent saved. Their profile will be checked every 24 hours'); refresh();
  },
  async addProtected(form) {
    const d = fd(form);
    await api('POST', '/api/protected-people', {name: d.name, relation: d.relation, aliases: d.aliases.split(',').map(x => x.trim()).filter(Boolean), note: blank(d.note), profile_url: blank(d.profile_url)});
    toast('Added to the list. It applies from the next analysis'); refresh();
  },
  async editProtected(form) {
    const d = fd(form);
    await api('PATCH', `/api/protected-people/${Number(form.dataset.id)}`, {name: d.name, relation: d.relation, aliases: d.aliases.split(',').map(x => x.trim()).filter(Boolean), note: blank(d.note), profile_url: d.profile_url || ''});
    toast('Changes saved'); refresh();
  },
  async addSite(form) {
    const d = fd(form);
    const s = await api('POST', '/api/official-sites', {url: d.url, refresh_hours: Number(d.refresh_hours) || 24, trust: d.trust || 'official'});
    toast(s.status === 'ok' ? 'Page added and read' : 'Added, but the page could not be read yet', s.status !== 'ok'); refresh();
  },
  async addConn(form) {
    const d = fd(form);
    const c = await api('POST', '/api/connections', {page_id: d.page_id.trim(), page_name: blank(d.page_name), access_token: d.access_token});
    toast(c.status === 'ok' ? 'Page connected' : 'Saved, but Facebook refused the key', c.status !== 'ok'); refresh();
  },
  async connKey(form) {
    const c = await api('PATCH', `/api/connections/${Number(form.dataset.id)}`, {access_token: fd(form).access_token});
    toast(c.status === 'ok' ? 'The key works' : 'Facebook refused the key', c.status !== 'ok'); refresh();
  },
  async scraperToken(form) {
    const d = fd(form);
    const r = await api('PUT', '/api/scraper', {access_token: d.access_token.trim(), monthly_budget_usd: Number(d.monthly_budget_usd) || 5});
    toast(r.connection.status === 'ok' ? 'The token works' : 'Apify refused the token', r.connection.status !== 'ok'); refresh();
  },
  async addScraped(form) {
    const d = fd(form), body = {kind: d.kind, name: d.name, url: d.url.trim(), fetch_comments: true,
      fetch_every_hours: d.fetch_every_hours ? Number(d.fetch_every_hours) : 24, fetch_history: !!d.fetch_history,
      fetch_from: d.fetch_history ? (d.fetch_from || null) : null, fetch_until: d.fetch_until || null};
    if (d.kind === 'profile') { body.protected_person_id = Number(d.protected_person_id); body.consent_confirmed = !!d.consent_confirmed; }
    await api('POST', '/api/scraped-sources', body);
    toast('Added. Press Fetch now when you want to read it'); refresh();
  },
  async addManager(form) { await api('POST', '/api/users', fd(form)); toast('Assistant account created'); refresh(); },
  async editUser(form) {
    const d = fd(form), body = {full_name: d.full_name, email: d.email};
    if (d.new_password) body.new_password = d.new_password;
    await api('PATCH', `/api/users/${Number(form.dataset.id)}`, body);
    toast('Changes saved'); refresh();
  },
  async addMuni(form) {
    const d = fd(form);
    await api('POST', '/api/admin/municipalities', {name: d.name, region: blank(d.region), population: d.population ? Number(d.population) : null,
      office_size: blank(d.office_size), mayor: {email: d.mayor_email, full_name: d.mayor_name, password: d.mayor_password}});
    toast('Municipality created'); refresh();
  },
  async setMayor(form) {
    const d = fd(form);
    await api('POST', `/api/admin/municipalities/${Number(d.municipality_id)}/mayor?replace=true`, {email: d.email, full_name: d.full_name, password: d.password});
    toast('Mayor replaced'); refresh();
  },
  async password(form) { await api('POST', '/api/auth/change-password', fd(form)); form.reset(); toast('Password changed'); },
};

const CHANGES = {
  muni(el) { S.muni = Number(el.value) || null; store.set('cs_muni', S.muni); location.hash = S.muni ? '#/overview' : '#/admin'; render(); },
  live(el) { S.live = el.checked; },
  async scraperPermission(el) { await api('PATCH', '/api/scraper', {permission_confirmed: el.checked}); toast(el.checked ? 'Confirmation recorded' : 'Confirmation withdrawn. Fetching is stopped'); refresh(); },
  scrapedKind(el) { const box = el.closest('form').querySelector('.profileOnly'); if (box) box.hidden = el.value !== 'profile'; },
  async perm(el) {
    const box = el.closest('[data-user]');
    const permissions = Object.fromEntries([...box.querySelectorAll('[data-perm]')].map(c => [c.dataset.perm, c.checked]));
    await api('PATCH', `/api/users/${Number(box.dataset.user)}`, {permissions});
    toast('Permissions saved');
  },
};

// ================================================================== seven categories, inbox, rumours, Facebook
// Every analysed comment gets one of seven categories. Threats and private details are urgent.
const CATS = ['threat', 'private_info', 'personal_insult', 'false_or_repeated_claim', 'spam', 'rude_political', 'criticism'];
const CAT = {
  threat: [L('Threat', 'Výhrůžka'), '!', L('Threat of violence, vandalism or stalking. Urgent.', 'Výhrůžka násilím, poškozením majetku nebo sledováním. Naléhavé.')],
  private_info: [L('Private details', 'Soukromé údaje'), '!', L('Reveals an address, a child\'s school, a phone number or family details. Urgent.', 'Zveřejňuje adresu, školu dítěte, telefon nebo údaje o rodině. Naléhavé.')],
  personal_insult: [L('Personal insult', 'Osobní urážka'), '✕', L('Attacks the person, not the decision: names, looks, family, slurs.', 'Útočí na osobu, ne na rozhodnutí: nadávky, vzhled, rodina.')],
  false_or_repeated_claim: [L('False or repeated claim', 'Nepravdivé tvrzení'), '?', L('States something checkable that the town\'s facts contradict, or that has no source.', 'Tvrdí něco ověřitelného, co fakta obce vyvracejí nebo pro co není zdroj.')],
  spam: [L('Spam', 'Spam'), '⌀', L('Adverts, scams and off-topic links.', 'Reklama, podvody a odkazy mimo téma.')],
  rude_political: [L('Rude political talk', 'Hrubá politická debata'), '~', L('Rude or mocking, but about politics. Protected speech: labelled, never flagged.', 'Hrubé nebo posměšné, ale k politice. Chráněný projev: jen označeno, nikdy nehlášeno.')],
  criticism: [L('Criticism', 'Kritika'), '✓', L('Objections to decisions, however blunt. Protected speech.', 'Výhrady k rozhodnutím, i ostré. Chráněný projev.')],
};
const catName = c => (CAT[c] || [c])[0];
const catBadge = (c, urgent) => `<span class="cat cat-${esc(c)}" data-tip="${esc((CAT[c] || [])[2] || '')}"><b aria-hidden="true">${(CAT[c] || [])[1] || '•'}</b>${esc(catName(c))}${urgent ? `<i>${L('urgent', 'naléhavé')}</i>` : ''}</span>`;
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function marked(text, triggers) {
  let html = esc(text);
  for (const t of (triggers || []).filter(x => x && x.length > 1).sort((a, b) => b.length - a.length)) {
    html = html.replace(new RegExp(reEsc(esc(t)), 'gi'), m => `<mark>${m}</mark>`);
  }
  return html;
}
const TONES = [['neutral', L('Matter-of-fact', 'Věcně')], ['warm', L('Friendly', 'Vlídně')], ['brief', L('Short', 'Stručně')]];
S.pick = S.pick || new Set();

VIEWS.overview = async () => {
  const o = S.overview || await api('GET', '/api/overview');
  const reviewer = isReviewer(), cats = o.categories || {open: {}, all: {}, urgent_open: 0};
  const urgent = cats.urgent_open, open = o.flags.open, groups = o.claim_groups_open || 0, alerts = o.alerts_open;
  const run = o.last_run;
  const task = (n, cls, title, text, href, button) => `<a class="task ${n ? cls : 'calm'}" href="${href}"><div class="n">${num(n)}</div>
    <div><h2>${title}</h2><p>${n ? text : L('Nothing waiting.', 'Nic nečeká.')}</p></div><span class="go">${n ? button : ''}</span></a>`;
  const totalAll = CATS.reduce((a, c) => a + (cats.all[c] || 0), 0) || 1;
  return `<h1 data-notr>${esc(o.municipality.name)}</h1>
  <p class="sub">${L('What needs you today. Nothing happens on Facebook unless you decide it.', 'Co dnes potřebuje vaši pozornost. Na Facebooku se nic nestane, dokud to nerozhodnete.')}</p>
  <div class="tasks">
    ${task(urgent, 'alarm', L('Urgent: threats and private details', 'Naléhavé: výhrůžky a soukromé údaje'), L('Look at these first. A threat goes to the police.', 'Podívejte se na ně jako první. Výhrůžka patří na policii.'), `#/${reviewer ? 'review' : 'flags'}?urgent=1`, L('Open', 'Otevřít') + ' →')}
    ${task(open, 'todo', L('Comments to review', 'Komentáře ke kontrole'), L('Approve, dismiss, change the category, hide or answer.', 'Schvalte, zamítněte, změňte kategorii, skryjte nebo odpovězte.'), `#/${reviewer ? 'review' : 'flags'}`, L('Start', 'Začít') + ' →')}
    ${task(groups, 'info', L('Rumours to answer', 'Fámy k zodpovězení'), L('The same claim from several people, answered once from town facts.', 'Stejné tvrzení od více lidí, zodpovězené jednou z faktů obce.'), '#/rumours', L('Answer', 'Odpovědět') + ' →')}
    ${task(alerts, 'warn', L('Early warnings', 'Včasná varování'), L('Fake town pages, campaigns, sudden surges.', 'Falešné stránky obce, kampaně, náhlé nárůsty.'), '#/alerts?status=open', L('Check', 'Zkontrolovat') + ' →')}
  </div>
  <h3>${L('All analysed comments by category', 'Všechny rozebrané komentáře podle kategorie')}</h3>
  <div class="catbars">${CATS.map(c => `<a class="catbar" href="#/${reviewer ? 'review' : 'flags'}?category=${c}">${catBadge(c)}
    <span class="bar"><span style="width:${Math.round(100 * (cats.all[c] || 0) / totalAll)}%" class="fill cat-${c}"></span></span>
    <span class="num">${num(cats.all[c] || 0)}</span><span class="muted small">${cats.open[c] ? L(`${cats.open[c]} to review`, `${cats.open[c]} ke kontrole`) : ''}</span></a>`).join('')}</div>
  <details class="card fold"><summary>${L('Fetching and analysis', 'Načítání a rozbor')}</summary><div style="margin-top:12px">
    <div class="actions"><button class="primary" data-act="analyse">${L('Analyse new comments now', 'Rozebrat nové komentáře')}</button>
    ${can('can_manage_sources') ? `<a class="btn" href="#/connect">${L('Sync Facebook pages', 'Synchronizovat stránky')}</a>` : ''}</div>
    <p class="small muted" style="margin-top:12px">${run ? L(`Last analysis ${fmtDate(run.finished_at || run.started_at)}: ${num(run.items_scanned)} read, ${num(run.items_flagged)} flagged.`, `Poslední rozbor ${fmtDate(run.finished_at || run.started_at)}: přečteno ${num(run.items_scanned)}, označeno ${num(run.items_flagged)}.`) : L('No analysis has run yet.', 'Rozbor zatím neproběhl.')}
      ${L(`${num(o.items.pending_analysis)} waiting. Replies posted automatically so far: ${num(o.replies_sent || 0)}.`, `Čeká: ${num(o.items.pending_analysis)}. Automaticky odeslaných odpovědí: ${num(o.replies_sent || 0)}.`)}</p>
    ${o.items.needs_human_look ? `<p>${badge(String(o.items.needs_human_look), 'yellow')} ${L('could not be analysed.', 'se nepodařilo rozebrat.')} <a href="#/feed?analysis_status=error">${L('Show', 'Zobrazit')}</a></p>` : ''}</div></details>`;
};

// ---- the inbox: every flagged comment as a card with its category, the words behind it and the choices
VIEWS.review = async q => {
  if (!isReviewer()) { location.hash = '#/flags'; return ''; }
  const status = q.status || 'open';
  const [data, ov] = await Promise.all([api('GET', '/api/flags?' + qs({status, category: q.category, urgent: q.urgent ? 'true' : '', limit: 100})),
    S.overview ? Promise.resolve(S.overview) : api('GET', '/api/overview')]);
  const counts = (ov.categories || {}).open || {};
  const chip = (params, label, n) => `<a class="chip ${params.category ? 'cat-' + params.category : ''}" href="#/review?${qs({...params, status: status === 'open' ? '' : status})}" ${(q.category || '') === (params.category || '') && !!q.urgent === !!params.urgent ? 'aria-current="page"' : ''}>${label}${n ? ` <b>${num(n)}</b>` : ''}</a>`;
  const undo = S.lastDecision ? `<div class="undobar"><span>${L('Done.', 'Hotovo.')} ${esc(S.lastDecision.text || '')}</span><button data-act="undoLast">↶ ${L('Undo', 'Vrátit')}</button></div>` : '';
  const head = `<h1>${L('To review', 'Ke kontrole')}</h1>
  <p class="sub">${L('Urgent items are first. Words that led to the category are highlighted. You can change any decision later.', 'Naléhavé položky jsou nahoře. Slova, která vedla k zařazení, jsou zvýrazněná. Každé rozhodnutí můžete později změnit.')}</p>${undo}
  <div class="chips">${chip({}, L('All', 'Vše'), ov.flags.open)}${chip({urgent: 1}, '⚠ ' + L('Urgent', 'Naléhavé'), (ov.categories || {}).urgent_open)}
    ${CATS.filter(c => c !== 'criticism' && c !== 'rude_political').map(c => chip({category: c}, catName(c), counts[c])).join('')}</div>
  <div class="tabs small">${['open', 'confirmed', 'escalated', 'dismissed'].map(st => `<a href="#/review?${qs({category: q.category, urgent: q.urgent, status: st === 'open' ? '' : st})}" ${status === st ? 'aria-current="page"' : ''}>${{open: L('Waiting', 'Čeká'), confirmed: L('Approved', 'Schváleno'), escalated: L('With a lawyer', 'U právníka'), dismissed: L('Dismissed', 'Zamítnuto')}[st]}</a>`).join('')}</div>`;
  if (!data.items.length) {
    return `${head}<div class="card done"><div class="tick" aria-hidden="true">✓</div><h2>${L('All done', 'Hotovo')}</h2><p>${L('Nothing here is waiting for you.', 'Nic tu na vás nečeká.')}</p></div>`;
  }
  return `${head}<div class="inbox">${data.items.map(inboxCard).join('')}</div>${pickBar()}`;
};
function inboxCard(f) {
  const c = f.content, mayor = S.user.role === 'mayor', open = f.status === 'open';
  const b = (act, label, cls, extra = '') => `<button type="button" class="${cls || ''}" data-act="${act}" data-id="${f.id}" ${extra}>${label}</button>`;
  const hide = !f.on_connected_page ? '' : f.hide_status === 'done' ? `<span class="badge ok">${L('Hidden on Facebook', 'Skryto na Facebooku')}</span>`
    : f.hide_status === 'requested' ? (mayor ? `${b('hideApprove', L('Approve hiding', 'Schválit skrytí'), 'primary')}${b('hideReject', L('Keep visible', 'Nechat viditelné'))}` : `<span class="badge yellow">${L('Hiding waits for the mayor', 'Skrytí čeká na starostu')}</span>`)
    : b('hide', L('Hide on Facebook', 'Skrýt na Facebooku'));
  const claim = f.category === 'false_or_repeated_claim';
  return `<article class="ibx ${f.urgent ? 'urgent' : ''}" data-flag="${f.id}" data-content="${c.id}">
    <header>${catBadge(f.category, f.urgent)}${f.status !== 'open' ? statusBadge(f.status) : ''}
      <label class="pick" data-tip="${L('Add to a proof file', 'Přidat do důkazního souboru')}"><input type="checkbox" data-change="pick" value="${c.id}" ${S.pick.has(c.id) ? 'checked' : ''}> ${L('Proof', 'Důkaz')}</label></header>
    <div class="meta">${authorHtml(c.author)}<span data-notr>${esc(c.source.name)}</span><span class="nowrap">${fmtDate(c.posted_at)}</span>${c.permalink && safeUrl(c.permalink) ? `<a href="${esc(c.permalink)}" target="_blank" rel="noopener noreferrer">${L('On Facebook ↗', 'Na Facebooku ↗')}</a>` : ''}</div>
    <p class="text" data-notr>${marked(c.text, f.triggers)}</p>${mediaHtml(c)}
    <div class="why"><b>${L('Why:', 'Proč:')}</b> <span>${esc(f.reason)}</span></div>
    ${f.claim ? claimHtml(f.claim) : ''}
    <div class="decide">
      ${open ? b('verdict', '✓ ' + L('Approve', 'Schválit'), 'yes', 'data-do="confirm"') + b('verdict', L('Dismiss', 'Zamítnout'), 'no', 'data-do="dismiss"') : b('verdict', '↶ ' + L('Reopen', 'Vrátit k posouzení'), '', 'data-do="reopen"')}
      ${claim || f.on_connected_page ? b('answer', '✎ ' + L(claim ? 'Edit the answer' : 'Answer', claim ? 'Upravit odpověď' : 'Odpovědět')) : ''}
      ${hide}
      <label class="catpick">${L('Category', 'Kategorie')} <select data-change="flagCategory" data-id="${f.id}">${CATS.map(k => `<option value="${k}" ${k === f.category ? 'selected' : ''}>${esc(catName(k))}</option>`).join('')}</select></label>
      ${f.status !== 'escalated' ? b('verdict', '⚖ ' + L('To a lawyer', 'Předat právníkovi'), 'link', 'data-do="escalate"') : ''}
      <a class="link" href="#/content/${c.id}">${L('Whole conversation', 'Celá konverzace')}</a>
    </div>
    <div class="replybox" hidden></div></article>`;
}
function pickBar() {
  return S.pick.size ? `<div class="pickbar"><span>${L(`${S.pick.size} chosen for a proof file`, `Vybráno do důkazního souboru: ${S.pick.size}`)}</span>
    <button class="primary" data-act="makePack">${L('Create proof file (PDF)', 'Vytvořit důkazní soubor (PDF)')}</button><button data-act="clearPick">${L('Clear', 'Zrušit výběr')}</button></div>` : '';
}

// ---- rumours: comments repeating the same claim, answered once
VIEWS.rumours = async q => {
  const status = q.status || 'open';
  const d = await api('GET', '/api/claim-groups?status=' + status);
  const mayor = S.user.role === 'mayor';
  const tab = (st, label) => `<a href="#/rumours${st === 'open' ? '' : '?status=' + st}" ${status === st ? 'aria-current="page"' : ''}>${label}</a>`;
  const card = g => {
    const tone = g.tone || 'neutral', text = g.answer || g.drafts[tone] || '';
    return `<article class="card rumour" data-group="${g.id}">
      <div class="rhead"><span class="big">${num(g.members)}×</span><div><blockquote data-notr>${esc(g.title)}</blockquote>
        <p class="small muted">${L(`${g.members} comments from ${g.accounts} accounts`, `${g.members} komentářů od ${g.accounts} účtů`)} · ${L('first', 'poprvé')} ${fmtDate(g.first_at)} · ${L('last', 'naposledy')} ${fmtDate(g.last_at)}
        ${g.replies_sent ? ' · ' + L(`${g.replies_sent} answers posted`, `odesláno odpovědí: ${g.replies_sent}`) : ''}</p></div>
        ${badge(g.verdict === 'contradicted' ? L('Town facts say otherwise', 'Fakta obce říkají jinak') : L('No document covers it', 'Žádný dokument to nepokrývá'), g.verdict === 'contradicted' ? 'blue' : 'yellow')}</div>
      ${g.sources.length ? `<div class="srcs"><b>${L('Facts used:', 'Použitá fakta:')}</b>${g.sources.map(s => `<blockquote data-notr>${esc(s.quote)}<cite>${s.url && safeUrl(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>` : esc(s.title)}</cite></blockquote>`).join('')}</div>`
        : `<p class="small muted">${L('No public document answers this yet. Add one under Documents and websites and the draft will quote it.', 'Zatím to neřeší žádný veřejný dokument. Přidejte ho v Dokumentech a webech a návrh ho bude citovat.')}</p>`}
      <div class="tones" role="tablist">${TONES.map(([t, label]) => `<button type="button" role="tab" data-act="tone" data-tone="${t}" aria-selected="${t === tone && !g.answer}">${label}</button>`).join('')}${g.answer ? `<span class="badge ok">${L('Approved answer', 'Schválená odpověď')}</span>` : ''}</div>
      <textarea rows="5" data-notr data-drafts="${esc(JSON.stringify(g.drafts))}">${esc(text)}</textarea>
      <div class="actions">
        ${mayor ? `<button class="primary" data-act="groupApprove" data-id="${g.id}">${L('Approve answer', 'Schválit odpověď')}</button>
          <label class="check"><input type="checkbox" class="sendnow" ${d.send_enabled ? '' : 'disabled'}> ${L('and post it now under these comments on our pages', 'a hned ji zveřejnit pod těmito komentáři na našich stránkách')}</label>` : ''}
        <button data-act="copyCard">${L('Copy', 'Kopírovat')}</button><button data-act="groupRedraft" data-id="${g.id}">${L('Write again', 'Napsat znovu')}</button>
        ${status !== 'dismissed' ? `<button class="link" data-act="groupStatus" data-id="${g.id}" data-do="dismissed">${L('Not a rumour', 'Nejde o fámu')}</button>` : `<button class="link" data-act="groupStatus" data-id="${g.id}" data-do="open">${L('Restore', 'Obnovit')}</button>`}
        <button class="link" data-act="groupComments" data-id="${g.id}">${L('Show the comments', 'Zobrazit komentáře')}</button></div>
      <div class="members" hidden></div></article>`;
  };
  return `<h1>${L('Rumours and answers', 'Fámy a odpovědi')}</h1>
  <p class="sub">${L('Comments that repeat the same claim are grouped by meaning, so you answer the rumour once. Each answer is drafted from your documents in three tones, with the source link.', 'Komentáře, které opakují stejné tvrzení, jsou seskupené podle smyslu, takže fámu zodpovíte jednou. Odpověď je navržená z vašich dokumentů ve třech tónech a s odkazem na zdroj.')}</p>
  <div class="tabs">${tab('open', L('To answer', 'K zodpovězení'))}${tab('answered', L('Answered', 'Zodpovězené'))}${tab('dismissed', L('Set aside', 'Odložené'))}</div>
  ${d.items.map(card).join('') || empty(L('No claim is being repeated right now.', 'Žádné tvrzení se teď neopakuje.'))}
  <details class="card fold"><summary>${L('Before you publish, especially before an election', 'Než odpověď zveřejníte, zvlášť před volbami')}</summary><ul class="findings">
    <li>${L('State the fact and where it can be checked. Nothing else.', 'Uveďte fakt a kde si ho lze ověřit. Nic víc.')}</li>
    <li>${L('Name no person, candidate or party and do not comment on motives.', 'Nejmenujte osoby, kandidáty ani strany a nekomentujte motivy.')}</li>
    <li>${L('Add the link to the document. If it is not public yet, publish it first.', 'Přidejte odkaz na dokument. Pokud ještě není veřejný, nejdřív ho zveřejněte.')}</li></ul></details>`;
};

// ---- Facebook pages (Graph API), automatic answers, the browser extension
VIEWS.connect = async () => {
  const mayor = S.user.role === 'mayor';
  const [st, conn] = await Promise.all([api('GET', '/api/facebook/status'), mayor ? api('GET', '/api/connections') : Promise.resolve({items: [], can_store_keys: true})]);
  const pages = conn.items.filter(c => c.platform === 'facebook');
  const page = c => `<div class="card page"><div class="phead"><b data-notr>${esc(c.page_name || c.page_id)}</b>
      ${badge(c.status === 'ok' ? '✓ ' + L('connected', 'připojeno') : c.status === 'error' ? '✕ ' + L('key refused', 'klíč odmítnut') : L('not tested', 'neověřeno'), c.status === 'ok' ? 'ok' : c.status === 'error' ? 'red' : '')}
      <span class="muted small">${L('checked', 'ověřeno')} ${fmtDate(c.last_checked_at)}</span></div>
    ${c.last_error ? `<p class="err" data-notr>${esc(c.last_error)}</p>` : ''}
    <label class="switch"><input type="checkbox" data-change="autoReply" data-id="${c.id}" ${c.auto_reply ? 'checked' : ''} ${st.send_enabled ? '' : 'disabled'}><span></span>
      <div><b>${L('Automatic answers', 'Automatické odpovědi')}</b><br><span class="small muted">${L('When a new comment repeats a claim your documents contradict, the answer for that rumour is posted under it (your approved text, otherwise the draft). Threats, insults and hiding are never automatic.', 'Když nový komentář opakuje tvrzení, které vaše dokumenty vyvracejí, zveřejní se pod ním odpověď k té fámě (vámi schválený text, jinak návrh). Výhrůžky, urážky a skrývání nejsou nikdy automatické.')}</span></div></label>
    <div class="actions"><button class="primary" data-act="syncPage" data-id="${c.id}" ${c.status === 'ok' ? '' : 'disabled'}>${L('Sync comments now', 'Synchronizovat komentáře')}</button>
      <button data-act="connTest" data-id="${c.id}">${L('Test the key', 'Ověřit klíč')}</button><button class="danger" data-act="connRemove" data-id="${c.id}">${L('Disconnect', 'Odpojit')}</button></div>
    <details class="fold"><summary>${L('Replace the key', 'Vyměnit klíč')}</summary><form data-form="connKey" data-id="${c.id}" style="margin-top:12px">
      <div class="field"><label>${L('New page access key', 'Nový přístupový klíč stránky')}</label><input name="access_token" type="password" required minlength="20" autocomplete="off"></div><button class="primary">${L('Save and test', 'Uložit a ověřit')}</button></form></details></div>`;
  return `<h1>${L('Facebook and extension', 'Facebook a rozšíření')}</h1>
  <p class="sub">${L('Three ways comments come in: your own pages through Facebook\'s official connection, groups and other pages through the watch list, and anything you see through the browser extension.', 'Komentáře přicházejí třemi cestami: vaše stránky přes oficiální propojení Facebooku, skupiny a cizí stránky přes seznam sledovaných zdrojů a cokoli, co vidíte, přes rozšíření prohlížeče.')}</p>
  <h3>1. ${L('Your Facebook pages', 'Vaše stránky na Facebooku')}</h3>
  <p class="small muted">${L('For the town\'s page and the mayor\'s public page. Facebook allows answering and hiding comments only on pages you manage, never in groups or on personal profiles.', 'Pro stránku obce a veřejnou stránku starosty. Facebook dovoluje odpovídat a skrývat komentáře jen na stránkách, které spravujete, nikdy ve skupinách ani na osobních profilech.')}
    ${st.send_enabled ? '' : `<br><b>${L('Posting to Facebook is switched off on this server.', 'Odesílání na Facebook je na tomto serveru vypnuté.')}</b>`}</p>
  ${mayor ? `${pages.map(page).join('') || empty(L('No page is connected yet.', 'Zatím není připojena žádná stránka.'))}
  <div class="card"><h2>${L('Connect a page', 'Připojit stránku')}</h2>
    ${st.oauth_available ? `<p><button class="primary big" data-act="fbLogin">${L('Connect with Facebook', 'Připojit přes Facebook')}</button></p><p class="small muted">${L('You sign in on Facebook and choose the pages. Their keys are stored encrypted.', 'Přihlásíte se na Facebooku a vyberete stránky. Jejich klíče se uloží šifrovaně.')}</p>
      <details class="fold"><summary>${L('Or paste a page key by hand', 'Nebo vložit klíč stránky ručně')}</summary>` : `<p class="small muted">${L('Paste the page id and its access key from Meta (Business settings → Page → access token).', 'Vložte id stránky a její přístupový klíč z Meta (Nastavení firmy → Stránka → přístupový token).')}</p>`}
    <form data-form="addConn"><div class="row"><div class="field"><label>${L('Page id', 'Id stránky')}</label><input name="page_id" required maxlength="120" pattern="[A-Za-z0-9._-]+" autocomplete="off"></div>
      <div class="field"><label>${L('Name (optional)', 'Název (nepovinné)')}</label><input name="page_name" maxlength="300" autocomplete="off"></div></div>
      <div class="field" style="margin-top:12px"><label>${L('Page access key', 'Přístupový klíč stránky')}</label><input name="access_token" type="password" required minlength="20" autocomplete="off"></div>
      <p style="margin-top:12px"><button class="primary" ${conn.can_store_keys ? '' : 'disabled'}>${L('Connect and test', 'Připojit a ověřit')}</button></p></form>${st.oauth_available ? '</details>' : ''}</div>
  <details class="card fold"><summary>${L('New comments by webhook (for the server administrator)', 'Nové komentáře přes webhook (pro správce serveru)')}</summary><div style="margin-top:10px">
    <p class="small">${L('In the Meta app, subscribe the Page webhook (field “feed”) to this address. New comments are then fetched and analysed within seconds; without it, use “Sync comments now” or wait for the regular check.', 'V aplikaci Meta přihlaste webhook stránky (pole „feed“) na tuto adresu. Nové komentáře se pak načtou a rozeberou během pár sekund; bez něj použijte „Synchronizovat komentáře“ nebo počkejte na pravidelnou kontrolu.')}</p>
    <p><code data-notr>${esc(st.webhook_url)}</code> ${badge(st.webhook_ready ? L('ready', 'připraveno') : L('needs FB_APP_SECRET and FB_VERIFY_TOKEN', 'chybí FB_APP_SECRET a FB_VERIFY_TOKEN'), st.webhook_ready ? 'ok' : 'yellow')}</p></div></details>`
  : `<p>${L('Only the mayor can connect pages.', 'Stránky může připojit jen starosta.')}</p>`}
  <h3>2. ${L('Groups and other people\'s pages', 'Skupiny a cizí stránky')}</h3>
  <p class="small muted">${L('Facebook has no official access to groups. They are read through the watch list.', 'Ke skupinám Facebook oficiální přístup nedává. Čtou se přes seznam sledovaných zdrojů.')} <a href="#/sources">${L('Open What we monitor', 'Otevřít Co sledujeme')} →</a></p>
  <h3>3. ${L('Browser extension: send what you see', 'Rozšíření prohlížeče: pošlete, co vidíte')}</h3>
  <div class="card"><ol class="findings">
    <li>${L('Download the extension and unzip it.', 'Stáhněte rozšíření a rozbalte ho.')} <a class="btn" href="/app/strazce-extension.zip" download>${L('Download', 'Stáhnout')} (.zip)</a></li>
    <li>${L('In Chrome or Edge open chrome://extensions, switch on Developer mode and choose “Load unpacked”, then the unzipped folder.', 'V Chrome nebo Edge otevřete chrome://extensions, zapněte Režim pro vývojáře a zvolte „Načíst rozbalené“, pak rozbalenou složku.')}</li>
    <li>${L('Click the shield icon, sign in with your Strážce e-mail and password.', 'Klikněte na ikonu štítu a přihlaste se e-mailem a heslem do Strážce.')}</li>
    <li>${L('On Facebook, open the comments and press “Send the comments I see”, or select a text and right-click “Send selected text to Strážce”. They are analysed at once and appear in To review.', 'Na Facebooku rozbalte komentáře a stiskněte „Poslat komentáře, které vidím“, nebo označte text a pravým tlačítkem zvolte „Odeslat označený text do Strážce“. Hned se rozeberou a objeví se v Ke kontrole.')}</li></ol></div>`;
};

// ---- proof files: single-item HTML records and multi-comment PDFs
VIEWS.evidence = async () => {
  const rows = await api('GET', '/api/evidence');
  const mayDelete = S.user.role === 'mayor';
  return `<h1>${L('Proof files', 'Důkazní soubory')}</h1>
  <p class="sub">${L('Files for the police or a lawyer. In To review, tick “Proof” on the comments you want and press “Create proof file”: you get a PDF with a timeline and a SHA-256 fingerprint for every comment.', 'Soubory pro policii nebo právníka. V Ke kontrole zaškrtněte u komentářů „Důkaz“ a stiskněte „Vytvořit důkazní soubor“: dostanete PDF s časovou osou a otiskem SHA-256 u každého komentáře.')}</p>
  <div class="card"><ul class="findings"><li>${L('Each fingerprint can be computed again later; any change to the record changes it.', 'Každý otisk lze později spočítat znovu; jakákoli změna záznamu ho změní.')}</li>
    <li>${L('A copy stays on the server. The files contain personal data: give them only to the police or your lawyer.', 'Kopie zůstává na serveru. Soubory obsahují osobní údaje: dávejte je jen policii nebo právníkovi.')}</li></ul></div>
  ${rows.length ? `<div class="card scroll"><table><thead><tr><th>${L('File', 'Soubor')}</th><th>${L('Created', 'Vytvořeno')}</th><th class="num">${L('Items', 'Položek')}</th><th>SHA-256</th><th></th></tr></thead><tbody>
  ${rows.map(r => `<tr><td data-notr>${r.pdf ? '📄 ' : ''}${esc(r.title)}</td><td class="nowrap">${fmtDate(r.created_at)}</td><td class="num">${num(r.items)}</td><td><code>${esc(r.sha256.slice(0, 16))}…</code></td>
    <td class="nowrap"><button data-act="${r.pdf ? 'pdfOpen' : 'evidenceOpen'}" data-id="${r.id}">${L('Download', 'Stáhnout')}</button>${mayDelete ? ` <button class="danger" data-act="evidenceDelete" data-id="${r.id}">${L('Delete', 'Smazat')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
    : empty(L('No proof file has been created yet.', 'Zatím nebyl vytvořen žádný důkazní soubor.'))}`;
};
Object.assign(ALERT, {impersonation: L('Account posing as the town', 'Účet vydávající se za obec'), campaign: L('Campaign: one claim, many accounts', 'Kampaň: jedno tvrzení, mnoho účtů'),
  lookalike_page: ALERT.lookalike_page || L('Lookalike page', 'Podobná stránka')});

async function downloadPdf(id) {
  const r = await fetch(`/api/evidence/${Number(id)}/pdf` + (S.user.role === 'admin' && S.muni ? `?municipality_id=${S.muni}` : ''), {headers: {Authorization: 'Bearer ' + S.token}});
  if (!r.ok) throw new Error(L('The file could not be downloaded.', 'Soubor se nepodařilo stáhnout.'));
  const url = URL.createObjectURL(await r.blob());
  const a = Object.assign(document.createElement('a'), {href: url, download: `dukazni-soubor-${id}.pdf`});
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const NEW_ACTIONS = {
  async verdict(el) {
    const id = Number(el.dataset.id), what = el.dataset.do;
    el.closest('article').classList.add('leaving');
    await api('POST', `/api/flags/${id}/${what}`, {});
    S.lastDecision = what === 'reopen' ? null : {id, did: what, text: {confirm: L('Approved.', 'Schváleno.'), dismiss: L('Dismissed.', 'Zamítnuto.'), escalate: L('Handed to a lawyer.', 'Předáno právníkovi.')}[what]};
    refresh();
  },
  async hide(el) {
    const mayor = S.user.role === 'mayor';
    if (mayor && !confirm(L('Hide this comment on Facebook? Its author and friends still see it; others do not.', 'Skrýt tento komentář na Facebooku? Autor a jeho přátelé ho uvidí dál, ostatní ne.'))) return;
    const r = await api('POST', `/api/flags/${Number(el.dataset.id)}/hide`, {approve: mayor});
    toast(r.hide_status === 'done' ? L('Hidden on Facebook.', 'Skryto na Facebooku.') : r.hide_status === 'requested' ? L('Sent to the mayor for approval.', 'Odesláno starostovi ke schválení.') : L('Facebook did not hide it.', 'Facebook komentář neskryl.'), r.hide_status === 'failed');
    refresh();
  },
  async hideApprove(el) { const r = await api('POST', `/api/flags/${Number(el.dataset.id)}/hide/approve`); toast(r.hide_status === 'done' ? L('Hidden on Facebook.', 'Skryto na Facebooku.') : L('Facebook did not hide it.', 'Facebook komentář neskryl.'), r.hide_status !== 'done'); refresh(); },
  async hideReject(el) { await api('POST', `/api/flags/${Number(el.dataset.id)}/hide/reject`); refresh(); },
  async answer(el) {
    const art = el.closest('article'), box = art.querySelector('.replybox'), cid = Number(art.dataset.content);
    if (!box.hidden) { box.hidden = true; return; }
    const info = await api('GET', `/api/content/${cid}/actions`);
    const g = info.group_id ? await api('GET', `/api/claim-groups/${info.group_id}`) : null;
    const sent = info.actions.find(a => a.kind === 'reply' && a.status === 'sent');
    const drafts = g ? g.drafts : {};
    const start = (g && g.answer) || drafts[(g && g.tone) || 'neutral'] || '';
    box.innerHTML = sent ? `<p><span class="badge ok">${L('Answered on Facebook', 'Zodpovězeno na Facebooku')} ${fmtDate(sent.sent_at)}</span></p><blockquote data-notr>${esc(sent.text)}</blockquote>`
      : `${g ? `<div class="tones">${TONES.map(([t, label]) => `<button type="button" data-act="tone" data-tone="${t}" aria-selected="${t === (g.tone || 'neutral')}">${label}</button>`).join('')}</div>` : ''}
      <textarea rows="5" data-notr data-drafts="${esc(JSON.stringify(drafts))}">${esc(start)}</textarea>
      <div class="actions">${info.connected && S.user.role === 'mayor' ? `<button class="primary" data-act="sendAnswer" data-id="${cid}" ${info.send_enabled ? '' : 'disabled'}>${L('Post under the comment', 'Zveřejnit pod komentářem')}</button>` : ''}
        <button data-act="copyCard">${L('Copy', 'Kopírovat')}</button>${g ? `<a class="link" href="#/rumours">${L(`Same claim in ${g.members} comments →`, `Stejné tvrzení ve ${g.members} komentářích →`)}</a>` : ''}</div>
      ${info.connected ? '' : `<p class="small muted">${L('This comment is not on a page you connected, so copy the text and post it yourself.', 'Komentář není na vámi připojené stránce, text proto zkopírujte a zveřejněte sami.')}</p>`}`;
    box.hidden = false;
  },
  tone(el) {
    const wrap = el.closest('.card, .replybox'), area = wrap.querySelector('textarea');
    const drafts = JSON.parse(area.dataset.drafts || '{}');
    if (drafts[el.dataset.tone]) area.value = drafts[el.dataset.tone];
    wrap.querySelectorAll('[data-act="tone"]').forEach(b => b.setAttribute('aria-selected', b === el));
    wrap.dataset.tone = el.dataset.tone;
  },
  async sendAnswer(el) {
    const text = el.closest('.replybox').querySelector('textarea').value.trim();
    if (!text || !confirm(L('Post this answer under the comment on Facebook?', 'Zveřejnit tuto odpověď pod komentářem na Facebooku?'))) return;
    const a = await api('POST', `/api/content/${Number(el.dataset.id)}/reply`, {text});
    toast(a.status === 'sent' ? L('Posted on Facebook.', 'Zveřejněno na Facebooku.') : (a.error || L('Not posted.', 'Neodesláno.')), a.status !== 'sent');
    refresh();
  },
  async groupApprove(el) {
    const card = el.closest('.card'), text = card.querySelector('textarea').value.trim(), send = card.querySelector('.sendnow') && card.querySelector('.sendnow').checked;
    if (send && !confirm(L('Post this answer under every comment of this rumour on your pages?', 'Zveřejnit tuto odpověď pod všemi komentáři této fámy na vašich stránkách?'))) return;
    const r = await api('POST', `/api/claim-groups/${Number(el.dataset.id)}/approve`, {text, tone: card.dataset.tone || 'neutral', send});
    toast(send ? L(`Approved. Posted: ${r.posted}, not posted: ${r.not_posted}.`, `Schváleno. Zveřejněno: ${r.posted}, neodesláno: ${r.not_posted}.`) : L('Answer approved. New comments repeating it get it automatically where auto-answers are on.', 'Odpověď schválena. Nové komentáře s tímto tvrzením ji dostanou automaticky tam, kde jsou zapnuté automatické odpovědi.'));
    refresh();
  },
  async groupRedraft(el) { el.disabled = true; el.textContent = L('Writing…', 'Píšu…'); await api('POST', `/api/claim-groups/${Number(el.dataset.id)}/redraft`, {}); refresh(); },
  async groupStatus(el) { await api('PATCH', `/api/claim-groups/${Number(el.dataset.id)}`, {status: el.dataset.do}); refresh(); },
  async groupComments(el) {
    const box = el.closest('.card').querySelector('.members');
    if (!box.hidden) { box.hidden = true; return; }
    const g = await api('GET', `/api/claim-groups/${Number(el.dataset.id)}`);
    box.innerHTML = g.comments.map(c => `<div class="member"><span class="nowrap muted small">${fmtDate(c.posted_at)} · <span data-notr>${esc(c.source)}</span></span>
      <blockquote data-notr>${esc(c.quote || c.claim)}</blockquote><a href="#/content/${c.content_id}">${L('Open', 'Otevřít')}</a></div>`).join('');
    box.hidden = false;
  },
  async makePack() {
    const title = prompt(L('Name of the proof file', 'Název důkazního souboru'), L('Proof file', 'Důkazní soubor') + ' ' + new Date().toLocaleDateString(LOC()));
    if (!title) return;
    const r = await api('POST', '/api/evidence/pack', {content_ids: [...S.pick], title});
    S.pick = new Set();
    await downloadPdf(r.id);
    toast(L('Proof file created and downloaded.', 'Důkazní soubor vytvořen a stažen.'));
    refresh();
  },
  clearPick() { S.pick = new Set(); refresh(); },
  async pdfOpen(el) { await downloadPdf(el.dataset.id); },
  async syncPage(el) {
    el.disabled = true; el.textContent = L('Syncing…', 'Synchronizuji…');
    try {
      const r = await api('POST', `/api/connections/${Number(el.dataset.id)}/sync`);
      toast(L(`New: ${r.new}, analysed: ${r.analysed}, flagged: ${r.flagged}.`, `Nové: ${r.new}, rozebráno: ${r.analysed}, označeno: ${r.flagged}.`));
    } finally { refresh(); }
  },
  copyCard(el) { const t = el.closest('.card, .replybox').querySelector('textarea'); t.select(); navigator.clipboard.writeText(t.value).then(() => toast(L('Copied', 'Zkopírováno')), () => toast(L('Select the text and copy it by hand', 'Označte text a zkopírujte ho ručně'), true)); },
  async fbLogin() { const r = await api('GET', '/api/facebook/oauth/start'); location.href = r.url; },
};
Object.assign(ACTIONS, NEW_ACTIONS);
Object.assign(CHANGES, {
  async flagCategory(el) {
    const f = await api('POST', `/api/flags/${Number(el.dataset.id)}/category`, {category: el.value});
    toast(f.status === 'dismissed' ? L('Filed as protected speech and closed.', 'Zařazeno jako chráněný projev a uzavřeno.') : L(`Category changed to ${catName(f.category)}.`, `Kategorie změněna na ${catName(f.category)}.`));
    refresh();
  },
  pick(el) {
    const id = Number(el.value);
    if (el.checked) S.pick.add(id); else S.pick.delete(id);
    const old = $('.pickbar'); if (old) old.remove();
    $('#main').insertAdjacentHTML('beforeend', pickBar());
  },
  async autoReply(el) {
    await api('PATCH', `/api/connections/${Number(el.dataset.id)}`, {auto_reply: el.checked});
    toast(el.checked ? L('Automatic answers are on for this page.', 'Automatické odpovědi jsou pro tuto stránku zapnuté.') : L('Automatic answers are off for this page.', 'Automatické odpovědi jsou pro tuto stránku vypnuté.'));
  },
});

// ================================================================== Form 106: requests for information (Act 106/1999)
const is106 = name => /^a106/.test(name || '');
const pct = x => `${Math.round((x || 0) * 100)} %`;
const FINDING = {
  already_answered: [L('Asked before', 'Už se ptali dříve'), 'ok', L('The same question was answered and approved before.', 'Stejná otázka už byla dříve zodpovězena a schválena.')],
  sourced: [L('From your sources', 'Z vašich zdrojů'), 'blue', L('Answered from your documents, websites or official posts.', 'Zodpovězeno z vašich dokumentů, webů nebo oficiálních příspěvků.')],
  uncertain: [L('Partly covered', 'Částečně pokryto'), 'yellow', L('The sources cover it only in part. Check the answer.', 'Zdroje to pokrývají jen zčásti. Zkontrolujte odpověď.')],
  new: [L('New question: priority', 'Nová otázka: přednostně'), 'red', L('Nobody asked this before and no source answers it. The office has to answer it.', 'Nikdo se na to dříve neptal a žádný zdroj to neřeší. Musí odpovědět úřad.')],
  meaningless: [L('Not a real question', 'Není skutečná otázka'), '', L('Not a request for information, e.g. nonsense or a greeting.', 'Nejde o žádost o informaci, např. nesmysl nebo pozdrav.')],
  outstanding: [L('Not looked at yet', 'Zatím neposouzeno'), '', ''],
};
const findingBadge = f => { const [t, c, tip] = FINDING[f] || [f, '']; return `<span class="badge ${c}" data-tip="${esc(tip || '')}">${esc(t)}</span>`; };
const meter = (x, need) => `<span class="meter ${x >= (need || 0.95) ? 'hi' : x >= 0.7 ? 'mid' : 'lo'}" data-tip="${L('How sure the AI is that the answer is right and complete', 'Jak moc si je AI jistá, že odpověď je správná a úplná')}"><i class="mbar"><i class="mfill" style="width:${Math.round((x || 0) * 100)}%"></i></i><b>${pct(x)}</b></span>`;
const daysLeft = n => n < 0 ? `<span class="badge red">${L(`${-n} days overdue`, `${-n} dní po lhůtě`)}</span>` : n <= 3 ? `<span class="badge orange">${L(`${n} days left`, `zbývá ${n} dní`)}</span>` : `<span class="muted small">${L(`${n} days left`, `zbývá ${n} dní`)}</span>`;
const STATUS106 = {received: L('Received', 'Přijato'), in_progress: L('In progress', 'Rozpracováno'), clarify: L('Asked to clarify', 'Vyžádáno upřesnění'), answered: L('Answered', 'Zodpovězeno'), refused: L('Refused', 'Odmítnuto'), closed: L('Closed', 'Uzavřeno')};
const PILE = {today: L('Today', 'Dnes'), this_week: L('This week', 'Tento týden'), can_wait: L('Can wait', 'Počká'), done: L('Done', 'Vyřízeno')};
const CAT106 = {info_request: L('Request under Act 106', 'Žádost podle 106'), follow_up: L('Follow-up', 'Navazující'), spam: L('Advert or scam', 'Reklama/podvod'), other: L('Other mail', 'Ostatní pošta')};

const NAV106 = () => [
  [L('Requests for information', 'Žádosti o informace'), [['a106', L('Overview', 'Přehled'), null, 'home'], ['a106mail', L('Mail', 'Pošta'), 'mail', 'inbox'],
    ['a106req', L('Requests', 'Žádosti'), 'open', 'doc'], ['a106new', L('New questions', 'Nové otázky'), 'newq', 'alert'],
    ['a106drafts', L('Replies to approve', 'Odpovědi ke schválení'), 'drafts', 'file'], ['a106batch', L('Many from one sender', 'Hromadné od jednoho'), 'batches', 'people']]],
  [L('Set up', 'Nastavení'), [['a106settings', L('Mailboxes and auto-send', 'Schránky a automatické odesílání'), null, 'plug'], ['kb', L('Documents and websites', 'Dokumenty a weby'), null, 'doc']]],
];
async function load106Counts() {
  try {
    const o = await api('GET', '/api/act106/overview');
    S.o106 = o;
    S.c106 = {mail: o.piles.today, open: o.open_requests, newq: o.new_questions, drafts: o.drafts_waiting, batches: o.batches_open};
  } catch { S.c106 = null; }
}

VIEWS.a106 = async () => {
  const o = S.o106 || await api('GET', '/api/act106/overview');
  const st = o.settings;
  const task = (n, cls, title, text, href) => `<a class="task ${n ? cls : 'calm'}" href="${href}"><div class="n">${num(n)}</div><div><h2>${title}</h2><p>${n ? text : L('Nothing waiting.', 'Nic nečeká.')}</p></div><span class="go">${n ? L('Open', 'Otevřít') + ' →' : ''}</span></a>`;
  return `<h1>${L('Requests for information', 'Žádosti o informace')}</h1>
  <p class="sub">${L('Requests under Act 106/1999 from your mailboxes: split into questions, compared with earlier answers and your sources, and answered with a confidence score.', 'Žádosti podle zákona 106/1999 z vašich schránek: rozdělené na otázky, porovnané s dřívějšími odpověďmi a vašimi zdroji a zodpovězené se skóre jistoty.')}</p>
  ${o.mailboxes ? '' : `<div class="card notice"><b>${L('No mailbox is connected yet.', 'Zatím není připojena žádná schránka.')}</b> ${L('Connect the address where requests arrive.', 'Připojte adresu, kam žádosti chodí.')} <a class="btn primary" href="#/a106settings">${L('Connect a mailbox', 'Připojit schránku')}</a></div>`}
  <div class="tasks">
    ${task(o.overdue + o.due_in_3_days, 'alarm', L('Deadline in 3 days or past', 'Lhůta do 3 dnů nebo po lhůtě'), L(`${o.overdue} overdue.`, `Po lhůtě: ${o.overdue}.`), '#/a106req?status=open')}
    ${task(o.new_questions, 'todo', L('New questions', 'Nové otázky'), L('Nobody asked them before and nothing answers them: answer these first.', 'Nikdo se na ně dříve neptal a nic je neřeší: odpovězte přednostně.'), '#/a106new')}
    ${task(o.drafts_waiting, 'info', L('Replies to approve', 'Odpovědi ke schválení'), L('Drafted from your sources, each with its confidence.', 'Připravené z vašich zdrojů, každá se skóre jistoty.'), '#/a106drafts')}
    ${task(o.batches_open, 'warn', L('Many requests from one sender', 'Mnoho žádostí od jednoho odesílatele'), L('Answered together in one email, never refused for that.', 'Zodpoví se společně jedním e-mailem, nikdy se kvůli tomu neodmítají.'), '#/a106batch')}
  </div>
  <div class="card"><h2>${L('Automatic sending', 'Automatické odesílání')}: ${st.auto_send ? `<span class="badge ok">${L('on', 'zapnuto')}</span>` : `<span class="badge">${L('off', 'vypnuto')}</span>`}</h2>
    <p class="small">${st.auto_send ? L(`Replies with confidence of at least ${pct(st.auto_send_min_confidence)} and nothing to check are sent by themselves. Sent automatically so far: ${o.auto_sent}.`, `Odpovědi s jistotou alespoň ${pct(st.auto_send_min_confidence)}, u kterých není co kontrolovat, se odešlou samy. Zatím automaticky odesláno: ${o.auto_sent}.`)
      : L('Every reply waits for a person to approve it.', 'Každá odpověď čeká na schválení člověkem.')} <a href="#/a106settings">${L('Change', 'Změnit')}</a></p></div>
  <div class="card"><h2>${L('Mail by pile', 'Pošta podle hromádek')}</h2><div class="chips">${Object.entries(PILE).map(([p, l]) => `<a class="chip" href="#/a106mail?pile=${p}">${l} <b>${num(o.piles[p])}</b></a>`).join('')}</div>
    <details class="fold"><summary>${L('Add a request that came on paper or by data box', 'Přidat žádost, která přišla papírově nebo datovou schránkou')}</summary>
    <form data-form="add106" style="margin-top:12px"><div class="row"><div class="field"><label>${L('Subject', 'Předmět')}</label><input name="subject" required maxlength="500"></div>
      <div class="field"><label>${L('Received on', 'Doručeno dne')}</label><input name="received_on" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
      <div class="field"><label>${L('Came by', 'Přišlo')}</label><select name="source"><option value="paper">${L('paper', 'papírově')}</option><option value="data_box">${L('data box', 'datovou schránkou')}</option><option value="email">e-mail</option><option value="other">${L('other', 'jinak')}</option></select></div></div>
      <div class="row"><div class="field"><label>${L('Requester', 'Žadatel')}</label><input name="requester_name" maxlength="200"></div><div class="field"><label>${L('Requester e-mail', 'E-mail žadatele')}</label><input name="requester_email" type="email" maxlength="255"></div></div>
      <div class="field"><label>${L('Text of the request', 'Text žádosti')}</label><textarea name="body" rows="6" required></textarea></div>
      <p style="margin-top:10px"><button class="primary">${L('Add and analyse', 'Přidat a rozebrat')}</button></p></form></details></div>`;
};

VIEWS.a106mail = async q => {
  const pile = q.pile || 'today';
  const rows = await api('GET', '/api/act106/emails?' + qs({pile, category: q.category}));
  const tab = p => `<a href="#/a106mail?pile=${p}" ${pile === p ? 'aria-current="page"' : ''}>${PILE[p]}${S.o106 ? ` <b>${num(S.o106.piles[p])}</b>` : ''}</a>`;
  return `<h1>${L('Mail', 'Pošta')}</h1><p class="sub">${L('Everything that arrived in your connected mailboxes, sorted by what needs doing and when. The pile describes the email and its deadline, never the sender.', 'Vše, co přišlo do připojených schránek, seřazené podle toho, co a kdy je potřeba udělat. Hromádka popisuje e-mail a jeho lhůtu, nikdy odesílatele.')}</p>
  <div class="tabs">${Object.keys(PILE).map(tab).join('')}</div>
  <div class="inbox">${rows.map(m => `<article class="ibx mail" data-email="${m.id}">
    <header><span class="badge ${m.category === 'info_request' ? 'blue' : m.category === 'spam' ? 'yellow' : ''}">${esc(CAT106[m.category] || m.category)}</span>
      ${m.markers.includes('threat') ? `<span class="badge red">${L('threat', 'výhrůžka')}</span>` : ''}${m.markers.includes('family') ? `<span class="badge red">${L('family', 'rodina')}</span>` : ''}
      <span class="muted small" style="margin-left:auto">${fmtDate(m.received_at)}</span></header>
    <div class="meta"><b data-notr>${esc(m.from_name || m.from_email)}</b><span class="muted" data-notr>${esc(m.from_email)}</span></div>
    <p class="text" data-notr style="font-weight:600">${esc(m.subject)}</p><p class="small" data-notr>${esc(m.summary || '')}</p>
    <div class="why">${esc(m.reason || '')}</div>
    <div class="decide">${m.request_id ? `<a class="btn primary" href="#/a106req/${m.request_id}">${L('Open the request', 'Otevřít žádost')}</a>` : `<button data-act="mailToRequest" data-id="${m.id}">${L('This is a request under Act 106', 'Je to žádost podle 106')}</button>`}
      <button data-act="mailBody" data-id="${m.id}">${L('Read the email', 'Přečíst e-mail')}</button>
      <label class="catpick">${L('Move to', 'Přesunout do')} <select data-change="mailPile" data-id="${m.id}">${Object.entries(PILE).map(([p, l]) => `<option value="${p}" ${p === m.pile ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="replybox" hidden></div></article>`).join('') || empty(L('Nothing in this pile.', 'V této hromádce nic není.'))}</div>`;
};

VIEWS.a106req = async (q, id) => {
  if (id) return request106(Number(id));
  const status = q.status || 'open';
  const rows = await api('GET', '/api/act106/requests?' + qs({status: status === 'all' ? '' : status, priority: q.priority}));
  const tab = (st, label) => `<a href="#/a106req?status=${st}" ${status === st ? 'aria-current="page"' : ''}>${label}</a>`;
  return `<h1>${L('Requests', 'Žádosti')}</h1><p class="sub">${L('Soonest deadline first. Open a request to check its questions, answers and the reply.', 'Nejbližší lhůta nahoře. Otevřete žádost a zkontrolujte otázky, odpovědi a odpověď žadateli.')}</p>
  <div class="tabs">${tab('open', L('Open', 'Otevřené'))}${tab('answered', L('Answered', 'Zodpovězené'))}${tab('refused', L('Refused', 'Odmítnuté'))}${tab('all', L('All', 'Vše'))}</div>
  ${rows.length ? `<div class="card scroll"><table class="reqs"><thead><tr><th>${L('No.', 'Č. j.')}</th><th>${L('Requester and subject', 'Žadatel a předmět')}</th><th>${L('Deadline', 'Lhůta')}</th><th>${L('Questions answered', 'Zodpovězeno otázek')}</th><th>${L('Confidence', 'Jistota')}</th><th></th></tr></thead><tbody>
  ${rows.map(r => `<tr><td class="nowrap"><a href="#/a106req/${r.id}"><b data-notr>${esc(r.reference)}</b></a><br><span class="small muted">${STATUS106[r.status] || r.status}</span></td>
    <td><span data-notr>${esc(r.requester_name || r.requester_email || '–')}</span><br><span class="small" data-notr>${esc(r.subject)}</span>
      ${r.priority === 'high' ? `<br><span class="badge red">${L(`${r.new_questions} new question(s)`, `nových otázek: ${r.new_questions}`)}</span>` : ''}${r.batch_id ? ` <span class="badge yellow">${L('one of many', 'hromadná')}</span>` : ''}</td>
    <td class="nowrap">${fmtDay(r.answer_deadline)}<br>${['answered', 'refused', 'closed'].includes(r.status) ? '' : daysLeft(r.days_left)}</td>
    <td class="num">${r.answered} / ${r.questions}</td><td>${meter(r.confidence)}</td><td><a class="btn" href="#/a106req/${r.id}">${L('Open', 'Otevřít')}</a></td></tr>`).join('')}</tbody></table></div>` : empty(L('No requests here.', 'Žádné žádosti.'))}`;
};

function markedBody(body, spans) {
  let out = '', at = 0;
  for (const s of (spans || []).slice().sort((a, b) => a.start - b.start)) {
    if (s.start < at) continue;
    out += esc(body.slice(at, s.start)) + `<mark title="${esc(s.label)}">${esc(body.slice(s.start, s.end))}</mark>`;
    at = s.end;
  }
  return out + esc(body.slice(at));
}

async function request106(id) {
  const r = await api('GET', `/api/act106/requests/${id}`);
  const need = r.settings.auto_send_min_confidence;
  const draft = r.drafts.find(d => d.status === 'draft') || r.drafts[0];
  const qcard = qq => `<article class="q106 f-${qq.finding}" data-q="${qq.id}">
    <header><b>${L('Question', 'Otázka')} ${qq.number}</b>${findingBadge(qq.finding)}${qq.answer ? meter(qq.confidence, need) : ''}${qq.answer_status === 'approved' ? `<span class="badge ok">${L('approved', 'schváleno')}</span>` : ''}${qq.uses_private ? `<span class="badge yellow" data-tip="${L('Check what may be released.', 'Ověřte, co lze poskytnout.')}">${L('uses a private document', 'z neveřejného dokumentu')}</span>` : ''}</header>
    <p class="qtext" data-notr>${esc(qq.text)}</p>
    <label class="small muted">${L('Answer', 'Odpověď')}</label><textarea rows="${qq.answer ? 4 : 2}" data-notr placeholder="${L('Write the answer…', 'Napište odpověď…')}">${esc(qq.answer || '')}</textarea>
    ${qq.sources.length ? `<div class="small srcline">${L('Sources:', 'Zdroje:')} ${qq.sources.map(s => s.url && safeUrl(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" data-notr>${esc(s.title)}</a>` : `<span data-notr>${esc(s.title)}</span>`).join(' · ')}</div>` : ''}
    <div class="decide"><button class="primary" data-act="q106Save" data-id="${qq.id}">${L('Save and approve the answer', 'Uložit a schválit odpověď')}</button>
      ${qq.answer_status === 'approved' ? `<button data-act="q106Publish" data-id="${qq.id}" data-tip="${L('Later questions will find it', 'Pozdější otázky ji najdou')}">${L('Add to documents', 'Přidat do dokumentů')}</button>` : ''}
      <label class="catpick">${L('Mark as', 'Označit jako')} <select data-change="q106Finding" data-id="${qq.id}">${Object.keys(FINDING).filter(k => k !== 'outstanding').map(k => `<option value="${k}" ${k === qq.finding ? 'selected' : ''}>${esc(FINDING[k][0])}</option>`).join('')}</select></label></div>
    ${qq.matches.filter(m => m.status === 'suggested').length ? `<details class="fold"><summary>${L('Suggestions', 'Návrhy')} (${qq.matches.filter(m => m.status === 'suggested').length})</summary>${qq.matches.filter(m => m.status === 'suggested').map(m => `<div class="member"><b data-notr>${esc(m.title)}</b> <span class="muted small">${m.kind === 'answer' ? pct(m.similarity) + ' ' + L('similar', 'podobné') : ''}</span>
      <blockquote data-notr>${esc(m.excerpt)}</blockquote><button data-act="m106" data-q="${qq.id}" data-id="${m.id}" data-do="confirm">${L('Use this', 'Použít')}</button> <button class="link" data-act="m106" data-q="${qq.id}" data-id="${m.id}" data-do="dismiss">${L('Not relevant', 'Nesouvisí')}</button></div>`).join('')}</details>` : ''}
  </article>`;
  return `<p class="back"><a href="#/a106req">← ${L('Requests', 'Žádosti')}</a></p>
  <h1><span data-notr>${esc(r.reference)}</span> · <span data-notr>${esc(r.subject)}</span></h1>
  <div class="reqhead"><span>${L('From', 'Od')} <b data-notr>${esc(r.requester_name || '')} ${esc(r.requester_email || '')}</b></span>
    <span>${L('Received', 'Doručeno')} ${fmtDay(r.received_on)}</span><span>${L('Answer by', 'Odpovědět do')} <b>${fmtDay(r.answer_deadline)}</b> ${['answered', 'refused', 'closed'].includes(r.status) ? '' : daysLeft(r.days_left)}</span>
    <span>§ 11a ${L('until', 'do')} ${fmtDay(r.misuse_window_ends)}</span>
    <label class="catpick">${L('Status', 'Stav')} <select data-change="req106Status" data-id="${r.id}">${Object.entries(STATUS106).map(([k, v]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
  ${r.batch ? `<div class="card notice"><b>${L('One of several requests from this sender.', 'Jedna z více žádostí od tohoto odesílatele.')}</b> <span data-notr>${esc(r.batch.reason)}</span> <a href="#/a106batch">${L('See them together', 'Zobrazit společně')}</a></div>` : ''}
  <div class="grid106">
    <section><h3>${L('Questions', 'Otázky')} (${r.question_list.length})</h3>${r.question_list.map(qcard).join('')}
      <div class="actions"><button data-act="req106" data-id="${r.id}" data-do="analyse">${L('Look for answers again', 'Hledat odpovědi znovu')}</button><button data-act="req106" data-id="${r.id}" data-do="split">${L('Split into questions again', 'Znovu rozdělit na otázky')}</button></div></section>
    <section><h3>${L('Reply to the requester', 'Odpověď žadateli')}</h3>
      ${draft ? `<div class="card draft" data-draft="${draft.id}">
        <div class="dhead">${meter(draft.confidence, need)}<span class="small muted">${draft.status === 'sent' ? L(`sent ${fmtDate(draft.sent_at)}${draft.auto ? ' automatically' : ''}`, `odesláno ${fmtDate(draft.sent_at)}${draft.auto ? ' automaticky' : ''}`) : draft.kind === 'batch' ? L('joint reply to all requests of this sender', 'společná odpověď na všechny žádosti odesílatele') : draft.kind === 'clarify' ? L('request to clarify', 'výzva k upřesnění') : ''}</span></div>
        ${draft.blockers.length ? `<ul class="blockers">${draft.blockers.map(b => `<li data-notr>${esc(b)}</li>`).join('')}</ul>` : draft.status === 'draft' ? `<p class="small okmsg">${L('Nothing to check.', 'Není co kontrolovat.')} ${r.settings.auto_send && draft.confidence >= need ? '' : L(`Auto-send needs ${pct(need)} and must be on.`, `Automatické odeslání vyžaduje ${pct(need)} a musí být zapnuté.`)}</p>` : ''}
        ${draft.error ? `<p class="err" data-notr>${esc(draft.error)}</p>` : ''}
        <label class="small muted">${L('To', 'Komu')}</label><input class="dto" value="${esc(draft.to_email)}" ${draft.status === 'draft' ? '' : 'disabled'} data-notr>
        <label class="small muted">${L('Subject', 'Předmět')}</label><input class="dsubj" value="${esc(draft.subject)}" ${draft.status === 'draft' ? '' : 'disabled'} data-notr>
        <textarea class="dbody" rows="16" ${draft.status === 'draft' ? '' : 'disabled'} data-notr>${esc(draft.body)}</textarea>
        ${draft.status === 'draft' ? `<div class="actions"><button class="primary" data-act="d106Send" data-id="${draft.id}">${L('Approve and send', 'Schválit a odeslat')}</button><button data-act="d106Save" data-id="${draft.id}">${L('Save changes', 'Uložit změny')}</button>
          <button data-act="req106" data-id="${r.id}" data-do="draft">${L('Prepare again', 'Připravit znovu')}</button><button class="link" data-act="d106Discard" data-id="${draft.id}">${L('Discard', 'Zahodit')}</button></div>` : ''}
      </div>` : empty(L('No reply prepared yet.', 'Odpověď zatím není připravená.'))}
      <div class="actions"><button data-act="req106" data-id="${r.id}" data-do="clarify" data-tip="§ 14 odst. 5 písm. b)">${L('Ask the requester to clarify', 'Vyžádat upřesnění')}</button></div>
      ${r.email ? `<details class="card fold"><summary>${L('The original email', 'Původní e-mail')}</summary><pre class="mailbody" data-notr>${markedBody(r.email.body, r.email.marker_spans)}</pre></details>`
        : `<details class="card fold"><summary>${L('Text of the request', 'Text žádosti')}</summary><pre class="mailbody" data-notr>${esc(r.body)}</pre></details>`}
      <details class="card fold" data-act="misuseLoad" data-id="${r.id}"><summary>§ 11a – ${L('possible misuse of the right to information', 'možné zneužití práva na informace')}</summary><div class="misuse"><p class="muted small">${L('Loading…', 'Načítám…')}</p></div></details>
      <details class="card fold"><summary>${L('Work log', 'Výkaz práce')} (${r.worklog.reduce((a, w) => a + w.minutes, 0)} min)</summary>
        ${r.worklog.map(w => `<p class="small"><b>${w.minutes} min</b> <span data-notr>${esc(w.task)}</span> <span class="muted">${fmtDate(w.created_at)}</span></p>`).join('')}
        <form data-form="work106" data-id="${r.id}"><div class="row"><div class="field"><label>${L('What', 'Co')}</label><input name="task" required maxlength="500"></div><div class="field"><label>${L('Minutes', 'Minut')}</label><input name="minutes" type="number" min="1" max="6000" required></div></div><p><button>${L('Add', 'Přidat')}</button></p></form></details>
    </section></div>`;
}

VIEWS.a106new = async () => {
  const rows = await api('GET', '/api/act106/new-questions');
  return `<h1>${L('New questions', 'Nové otázky')}</h1><p class="sub">${L('Nobody asked these before and none of your documents, websites or posts answers them. Answer them first; once approved, later requests asking the same get the answer automatically.', 'Na tyto otázky se dříve nikdo neptal a žádný váš dokument, web ani příspěvek je neřeší. Odpovězte na ně přednostně; po schválení dostanou stejnou odpověď automaticky i další žádosti.')}</p>
  <div class="inbox">${rows.map(qq => `<article class="ibx"><header>${findingBadge('new')}<span class="small" style="margin-left:auto">${L('Answer by', 'Odpovědět do')} ${fmtDay(qq.answer_deadline)} ${daysLeft(qq.days_left)}</span></header>
    <p class="text" data-notr>${esc(qq.text)}</p><p class="small muted"><span data-notr>${esc(qq.reference)} · ${esc(qq.requester || '')}</span></p>
    <div class="decide"><a class="btn primary" href="#/a106req/${qq.request_id}">${L('Answer it', 'Odpovědět')}</a></div></article>`).join('') || empty(L('No new questions are waiting.', 'Žádné nové otázky nečekají.'))}</div>`;
};

VIEWS.a106drafts = async q => {
  const status = q.status || 'draft';
  const rows = await api('GET', '/api/act106/drafts?status=' + status);
  const need = S.o106 ? S.o106.settings.auto_send_min_confidence : 0.95;
  const tab = (st, label) => `<a href="#/a106drafts?status=${st}" ${status === st ? 'aria-current="page"' : ''}>${label}</a>`;
  return `<h1>${L('Replies to approve', 'Odpovědi ke schválení')}</h1><p class="sub">${L('Highest confidence first. Open one to read, change and send it.', 'Nejvyšší jistota nahoře. Otevřete odpověď, přečtěte ji, upravte a odešlete.')}</p>
  <div class="tabs">${tab('draft', L('Waiting', 'Čekají'))}${tab('sent', L('Sent', 'Odeslané'))}${tab('failed', L('Failed', 'Neodeslané'))}</div>
  <div class="inbox">${rows.map(d => `<article class="ibx"><header>${meter(d.confidence, need)}${d.auto ? `<span class="badge ok">${L('sent automatically', 'odesláno automaticky')}</span>` : ''}${d.kind === 'batch' ? `<span class="badge yellow">${L('joint reply', 'společná odpověď')}</span>` : d.kind === 'clarify' ? `<span class="badge">${L('clarification', 'upřesnění')}</span>` : ''}</header>
    <p class="text" data-notr style="font-weight:600">${esc(d.subject)}</p><p class="small muted" data-notr>${esc(d.to_email)}</p>
    ${d.blockers.length ? `<ul class="blockers">${d.blockers.map(b => `<li data-notr>${esc(b)}</li>`).join('')}</ul>` : ''}
    <div class="decide">${d.request_id ? `<a class="btn primary" href="#/a106req/${d.request_id}">${L('Open', 'Otevřít')}</a>` : `<a class="btn primary" href="#/a106batch">${L('Open', 'Otevřít')}</a>`}</div></article>`).join('') || empty(L('Nothing here.', 'Nic tu není.'))}</div>`;
};

VIEWS.a106batch = async () => {
  const rows = await api('GET', '/api/act106/batches');
  return `<h1>${L('Many requests from one sender', 'Hromadné žádosti od jednoho odesílatele')}</h1>
  <p class="sub">${L('When one address sends many requests in a short time, or asks the same thing again, the requests are linked. Nothing is blocked or refused (§ 11a odst. 2): they get one joint reply that lists every request and answers repeated questions once.', 'Když jedna adresa pošle v krátké době mnoho žádostí nebo se ptá znovu na totéž, žádosti se propojí. Nic se neblokuje ani neodmítá (§ 11a odst. 2): dostanou jednu společnou odpověď, která vyjmenuje všechny žádosti a opakované otázky zodpoví jednou.')}</p>
  ${rows.map(b => `<div class="card" data-draft="${b.draft ? b.draft.id : ''}"><h2 data-notr>${esc(b.requester_email)}</h2><p data-notr>${esc(b.reason)}</p>
    <p class="small">${b.requests.map(r => `<a href="#/a106req/${r.id}" data-notr>${esc(r.reference)}</a> <span class="muted">${STATUS106[r.status] || r.status}</span>`).join(' · ')}</p>
    ${b.draft ? `<div class="dhead">${meter(b.draft.confidence)}<span class="small muted">${b.draft.status === 'sent' ? L('sent', 'odesláno') : ''}</span></div>
      ${b.draft.blockers.length ? `<ul class="blockers">${b.draft.blockers.map(x => `<li data-notr>${esc(x)}</li>`).join('')}</ul>` : ''}
      <input class="dto" type="hidden" value="${esc(b.draft.to_email)}"><input class="dsubj" value="${esc(b.draft.subject)}" ${b.draft.status === 'draft' ? '' : 'disabled'} data-notr>
      <textarea class="dbody" rows="14" ${b.draft.status === 'draft' ? '' : 'disabled'} data-notr>${esc(b.draft.body)}</textarea>
      ${b.draft.status === 'draft' ? `<div class="actions"><button class="primary" data-act="d106Send" data-id="${b.draft.id}">${L('Approve and send the joint reply', 'Schválit a odeslat společnou odpověď')}</button><button data-act="d106Save" data-id="${b.draft.id}">${L('Save changes', 'Uložit změny')}</button>
        <button data-act="b106" data-id="${b.id}" data-do="draft">${L('Prepare again', 'Připravit znovu')}</button><button class="link" data-act="b106" data-id="${b.id}" data-do="split">${L('Answer one by one instead', 'Raději odpovídat zvlášť')}</button></div>` : ''}` : ''}</div>`).join('') || empty(L('No sender has sent many requests.', 'Žádný odesílatel neposlal mnoho žádostí.'))}`;
};

const MAIL_PRESETS = {gmail: ['imap.gmail.com', 993, 'smtp.gmail.com', 587], seznam: ['imap.seznam.cz', 993, 'smtp.seznam.cz', 465], o365: ['outlook.office365.com', 993, 'smtp.office365.com', 587]};
VIEWS.a106settings = async () => {
  const [st, boxes] = await Promise.all([api('GET', '/api/act106/settings'), api('GET', '/api/act106/mailboxes')]);
  const mayor = S.user.role === 'mayor';
  return `<h1>${L('Mailboxes and auto-send', 'Schránky a automatické odesílání')}</h1>
  <p class="sub">${L('Only your municipality uses these mailboxes and settings. Other municipalities connect their own.', 'Tyto schránky a nastavení používá jen vaše obec. Ostatní obce si připojují vlastní.')}</p>
  <div class="card"><h2>${L('Automatic sending', 'Automatické odesílání')}</h2>
    <label class="switch"><input type="checkbox" data-change="s106auto" ${st.auto_send ? 'checked' : ''} ${mayor && st.send_enabled ? '' : 'disabled'}><span></span>
      <div><b>${L('Send replies by themselves', 'Odesílat odpovědi samy')}</b><br><span class="small muted">${L('Only when every question is answered, the AI confidence is at least the threshold below, and nothing needs checking (no new question, no private document, no threat in the email, no open § 11a indicator). Requests to clarify are always sent by a person.', 'Jen když jsou zodpovězené všechny otázky, jistota AI je alespoň níže nastavená hranice a není co kontrolovat (žádná nová otázka, neveřejný dokument, výhrůžka v e-mailu ani otevřený ukazatel § 11a). Výzvy k upřesnění vždy odesílá člověk.')}</span></div></label>
    <div class="field"><label>${L('Minimum confidence for automatic sending', 'Minimální jistota pro automatické odeslání')}: <b id="thr">${pct(st.auto_send_min_confidence)}</b></label>
      <input type="range" min="50" max="100" step="1" value="${Math.round(st.auto_send_min_confidence * 100)}" data-change="s106thr" ${mayor ? '' : 'disabled'} oninput="document.getElementById('thr').textContent=this.value+' %'"></div>
    <form data-form="s106" style="margin-top:12px"><div class="field"><label>${L('Signature under every reply', 'Podpis pod každou odpovědí')}</label><textarea name="signature" rows="3" ${mayor ? '' : 'disabled'} placeholder="S pozdravem&#10;Obecní úřad …">${esc(st.signature || '')}</textarea></div>
      <div class="row"><div class="field"><label>${L('Link requests from one sender from this many', 'Propojit žádosti jednoho odesílatele od počtu')}</label><input name="batch_min_requests" type="number" min="2" max="50" value="${st.batch_min_requests}" ${mayor ? '' : 'disabled'}></div>
        <div class="field"><label>${L('…within days', '…během dní')}</label><input name="batch_days" type="number" min="1" max="365" value="${st.batch_days}" ${mayor ? '' : 'disabled'}></div></div>
      ${mayor ? `<p><button class="primary">${L('Save', 'Uložit')}</button></p>` : ''}</form></div>
  <h3>${L('Mailboxes', 'Schránky')}</h3>
  ${boxes.map(b => `<div class="card page"><div class="phead"><b data-notr>${esc(b.label)}</b><span data-notr>${esc(b.address)}</span>
      ${badge(b.status === 'ok' ? '✓ ' + L('connected', 'připojeno') : b.status === 'error' ? '✕ ' + L('error', 'chyba') : L('not tested', 'neověřeno'), b.status === 'ok' ? 'ok' : b.status === 'error' ? 'red' : '')}
      <span class="muted small">${L('checked', 'ověřeno')} ${fmtDate(b.last_checked_at)}</span></div>
    ${b.last_error ? `<p class="err" data-notr>${esc(b.last_error)}</p>` : ''}
    <p class="small muted" data-notr>IMAP ${esc(b.imap_host)}:${b.imap_port} · ${esc(b.imap_folder)} · SMTP ${esc(b.smtp_host || '–')}:${b.smtp_port}</p>
    <div class="actions"><button class="primary" data-act="mb106" data-id="${b.id}" data-do="sync">${L('Check for new mail now', 'Zkontrolovat poštu teď')}</button>
      ${mayor ? `<button data-act="mb106" data-id="${b.id}" data-do="test">${L('Test', 'Ověřit')}</button><button class="danger" data-act="mb106" data-id="${b.id}" data-do="delete">${L('Disconnect', 'Odpojit')}</button>` : ''}</div></div>`).join('') || empty(L('No mailbox connected yet.', 'Zatím není připojena žádná schránka.'))}
  ${mayor ? `<div class="card"><h2>${L('Connect a mailbox', 'Připojit schránku')}</h2>
    <p class="small muted">${L('Use an app password where the provider offers one (Gmail, Seznam, Microsoft 365). New mail is checked every 10 minutes; mail stays unread in the mailbox.', 'Kde to poskytovatel nabízí, použijte heslo pro aplikace (Gmail, Seznam, Microsoft 365). Nová pošta se kontroluje každých 10 minut; v schránce zůstává nepřečtená.')}</p>
    <div class="chips">${Object.keys(MAIL_PRESETS).map(k => `<button type="button" class="chip" data-act="mbPreset" data-p="${k}">${{gmail: 'Gmail', seznam: 'Seznam', o365: 'Microsoft 365'}[k]}</button>`).join('')}</div>
    <form data-form="mb106"><div class="row"><div class="field"><label>${L('Name', 'Název')}</label><input name="label" required maxlength="200" value="Podatelna"></div><div class="field"><label>${L('E-mail address', 'E-mailová adresa')}</label><input name="address" type="email" required></div></div>
      <div class="row"><div class="field"><label>IMAP server</label><input name="imap_host" required></div><div class="field"><label>IMAP port</label><input name="imap_port" type="number" value="993"></div><div class="field"><label>${L('User name', 'Uživatelské jméno')}</label><input name="imap_user" required></div><div class="field"><label>${L('Password', 'Heslo')}</label><input name="password" type="password" required autocomplete="new-password"></div></div>
      <div class="row"><div class="field"><label>SMTP server</label><input name="smtp_host"></div><div class="field"><label>SMTP port</label><input name="smtp_port" type="number" value="587"></div><div class="field"><label>${L('Read mail from (first time)', 'Číst poštu od (poprvé)')}</label><input name="since_date" type="date"></div></div>
      <p style="margin-top:10px"><button class="primary">${L('Connect and test', 'Připojit a ověřit')}</button></p></form></div>` : ''}`;
};

async function after106(fn) { await fn(); delete S.o106; refresh(); }
Object.assign(ACTIONS, {
  async mailBody(el) {
    const box = el.closest('article').querySelector('.replybox');
    if (!box.hidden) { box.hidden = true; return; }
    const m = await api('GET', `/api/act106/emails/${Number(el.dataset.id)}`);
    box.innerHTML = `<pre class="mailbody" data-notr>${markedBody(m.body, m.marker_spans)}</pre>`; box.hidden = false;
  },
  async mailToRequest(el) { const r = await api('POST', `/api/act106/emails/${Number(el.dataset.id)}/make-request`); location.hash = `#/a106req/${r.id}`; },
  async q106Save(el) {
    const t = el.closest('.q106').querySelector('textarea').value.trim();
    await api('PATCH', `/api/act106/questions/${Number(el.dataset.id)}`, t ? {answer: t} : {answer: ''});
    toast(L('Answer saved. The reply was prepared again.', 'Odpověď uložena. Odpověď žadateli byla znovu připravena.')); refresh();
  },
  async q106Publish(el) { await api('POST', `/api/act106/questions/${Number(el.dataset.id)}/publish`); toast(L('Added to your documents.', 'Přidáno do dokumentů.')); },
  async m106(el) { await api('POST', `/api/act106/questions/${Number(el.dataset.q)}/matches/${Number(el.dataset.id)}/${el.dataset.do}`); refresh(); },
  async req106(el) {
    el.disabled = true; el.textContent = L('Working…', 'Pracuji…');
    try { await api('POST', `/api/act106/requests/${Number(el.dataset.id)}/${el.dataset.do}`); } finally { refresh(); }
  },
  async d106Save(el) {
    const c = el.closest('[data-draft]');
    await api('PATCH', `/api/act106/drafts/${Number(el.dataset.id)}`, {subject: c.querySelector('.dsubj').value, body: c.querySelector('.dbody').value, to_email: c.querySelector('.dto').value});
    toast(L('Saved.', 'Uloženo.'));
  },
  async d106Send(el) {
    const c = el.closest('[data-draft]');
    if (!confirm(L(`Send this reply to ${c.querySelector('.dto').value}?`, `Odeslat tuto odpověď na ${c.querySelector('.dto').value}?`))) return;
    await api('PATCH', `/api/act106/drafts/${Number(el.dataset.id)}`, {subject: c.querySelector('.dsubj').value, body: c.querySelector('.dbody').value, to_email: c.querySelector('.dto').value});
    await after106(async () => { await api('POST', `/api/act106/drafts/${Number(el.dataset.id)}/send`); toast(L('Sent.', 'Odesláno.')); });
  },
  async d106Discard(el) { await after106(() => api('POST', `/api/act106/drafts/${Number(el.dataset.id)}/discard`)); },
  async b106(el) { el.disabled = true; await after106(() => api('POST', `/api/act106/batches/${Number(el.dataset.id)}/${el.dataset.do}`)); },
  async mb106(el) {
    const id = Number(el.dataset.id), what = el.dataset.do;
    if (what === 'delete' && !confirm(L('Disconnect this mailbox? The password is forgotten; emails already read stay.', 'Odpojit schránku? Heslo se zapomene, už načtené e-maily zůstanou.'))) return;
    el.disabled = true;
    try {
      if (what === 'delete') await api('DELETE', `/api/act106/mailboxes/${id}`);
      else { const r = await api('POST', `/api/act106/mailboxes/${id}/${what}`); if (what === 'sync') toast(L(`New emails: ${r.emails}, new requests: ${r.requests}.`, `Nových e-mailů: ${r.emails}, nových žádostí: ${r.requests}.`)); else toast(r.status === 'ok' ? L('The mailbox works.', 'Schránka funguje.') : r.last_error, r.status !== 'ok'); }
    } finally { delete S.o106; refresh(); }
  },
  mbPreset(el) {
    const [ih, ip, sh, sp] = MAIL_PRESETS[el.dataset.p], f = $('form[data-form="mb106"]');
    f.imap_host.value = ih; f.imap_port.value = ip; f.smtp_host.value = sh; f.smtp_port.value = sp;
  },
  misuseLoad() {},
});
document.addEventListener('toggle', async e => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement) || d.dataset.act !== 'misuseLoad' || !d.open || d.dataset.loaded) return;
  d.dataset.loaded = '1';
  try { renderMisuse(d, await api('GET', `/api/act106/requests/${Number(d.dataset.id)}/misuse`)); } catch (err) { toast(err.message, true); }
}, true);
function renderMisuse(d, s) {
  const id = Number(d.dataset.id), mayor = S.user.role === 'mayor';
  const row = i => `<li class="ind ${i.side}"><b>${i.side === 'for' ? L('For refusing', 'Pro odmítnutí') : L('Against refusing', 'Proti odmítnutí')}</b>${i.legal_basis ? ` <span class="muted small">${esc(i.legal_basis)}</span>` : ''}
    <p data-notr>${esc(i.text)}</p>${i.source_excerpt ? `<blockquote data-notr>${esc(i.source_excerpt)}</blockquote>` : ''}
    <label class="catpick">${L('Status', 'Stav')} <select data-change="ind106" data-r="${id}" data-id="${i.id}">${['suggested', 'confirmed', 'rejected'].map(k => `<option value="${k}" ${k === i.status ? 'selected' : ''}>${{suggested: L('suggested', 'navrženo'), confirmed: L('confirmed', 'potvrzeno'), rejected: L('rejected', 'zamítnuto')}[k]}</option>`).join('')}</select></label></li>`;
  d.querySelector('.misuse').innerHTML = `<p class="small"><b data-notr>${esc(s.notice)}</b></p>
    <p class="small">${s.can_refuse ? L(`The 7-day window ends ${fmtDay(s.window_ends)} (${s.days_left} days left).`, `Lhůta 7 dnů končí ${fmtDay(s.window_ends)} (zbývá ${s.days_left} dní).`) : L('The 7-day window has passed: the request cannot be refused under § 11a.', 'Lhůta 7 dnů uplynula: podle § 11a už žádost odmítnout nelze.')}</p>
    <ul class="inds">${s.indicators.map(row).join('') || `<li class="muted">${L('No indicators.', 'Žádné ukazatele.')}</li>`}</ul>
    <h4>${L('Gentler steps', 'Mírnější postupy')}</h4><ul class="findings">${s.alternatives.map(a => `<li><b>${esc(a.title)}</b> (${esc(a.legal_basis)}): ${esc(a.text)}</li>`).join('')}</ul>
    <details class="fold"><summary>${L('The law', 'Právní rámec')}</summary><ul class="findings">${s.law.map(l => `<li><b>${esc(l.legal_basis)}</b>: ${esc(l.text)}</li>`).join('')}</ul><p class="small muted">${esc(s.markers_note)}</p></details>
    ${s.decision ? `<p><b>${L('Decision', 'Rozhodnutí')}:</b> ${esc(s.decision.decision)} – <span data-notr>${esc(s.decision.note || '')}</span></p>${s.decision.letter ? `<pre class="mailbody" data-notr>${esc(s.decision.letter)}</pre>` : ''}` : ''}
    ${mayor ? `<form data-form="dec106" data-id="${id}"><div class="row"><div class="field"><label>${L('Decision', 'Rozhodnutí')}</label><select name="decision"><option value="provide">${L('Provide the information', 'Informace poskytnout')}</option><option value="refuse_part">${L('Refuse in part', 'Částečně odmítnout')}</option><option value="refuse">${L('Refuse', 'Odmítnout')}</option></select></div>
      <div class="field" style="flex:3 1 300px"><label>${L('Reasoning (required to refuse)', 'Odůvodnění (u odmítnutí povinné)')}</label><input name="note" maxlength="5000"></div></div><p><button>${L('Record the decision', 'Zaznamenat rozhodnutí')}</button></p></form>` : ''}
    <p><button data-act="misusePdf" data-id="${id}">${L('Download for the lawyer (PDF)', 'Stáhnout pro právníka (PDF)')}</button></p>`;
  translateDom(d);
}
ACTIONS.misusePdf = async el => {
  const r = await fetch(`/api/act106/requests/${Number(el.dataset.id)}/misuse/pdf` + (S.user.role === 'admin' && S.muni ? `?municipality_id=${S.muni}` : ''), {headers: {Authorization: 'Bearer ' + S.token}});
  if (!r.ok) throw new Error(L('The file could not be downloaded.', 'Soubor se nepodařilo stáhnout.'));
  const url = URL.createObjectURL(await r.blob()), a = Object.assign(document.createElement('a'), {href: url, download: 'paragraf-11a.pdf'});
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
};
Object.assign(CHANGES, {
  async mailPile(el) { await after106(() => api('PATCH', `/api/act106/emails/${Number(el.dataset.id)}`, {pile: el.value})); },
  async q106Finding(el) { await api('PATCH', `/api/act106/questions/${Number(el.dataset.id)}`, {finding: el.value}); refresh(); },
  async req106Status(el) { await after106(() => api('PATCH', `/api/act106/requests/${Number(el.dataset.id)}`, {status: el.value})); },
  async s106auto(el) {
    if (el.checked && !confirm(L('Turn on automatic sending? Replies that meet the threshold and need no check will be emailed without anyone approving them.', 'Zapnout automatické odesílání? Odpovědi, které splní hranici a není u nich co kontrolovat, se odešlou bez schválení.'))) { el.checked = false; return; }
    await api('PATCH', '/api/act106/settings', {auto_send: el.checked}); delete S.o106;
    toast(el.checked ? L('Automatic sending is on.', 'Automatické odesílání je zapnuté.') : L('Automatic sending is off.', 'Automatické odesílání je vypnuté.'));
  },
  async s106thr(el) { await api('PATCH', '/api/act106/settings', {auto_send_min_confidence: Number(el.value) / 100}); delete S.o106; toast(L('Threshold saved.', 'Hranice uložena.')); },
  async ind106(el) { const d = el.closest('details'); renderMisuse(d, await api('PATCH', `/api/act106/requests/${Number(el.dataset.r)}/misuse/indicators/${Number(el.dataset.id)}`, {status: el.value})); },
});
Object.assign(FORMS, {
  async add106(form) { const d = fd(form); const r = await api('POST', '/api/act106/requests', {...d, received_on: blank(d.received_on), requester_name: blank(d.requester_name), requester_email: blank(d.requester_email)}); delete S.o106; location.hash = `#/a106req/${r.id}`; },
  async work106(form) { const d = fd(form); await api('POST', `/api/act106/requests/${Number(form.dataset.id)}/worklog`, {task: d.task, minutes: Number(d.minutes)}); refresh(); },
  async s106(form) { const d = fd(form); await api('PATCH', '/api/act106/settings', {signature: d.signature, batch_min_requests: Number(d.batch_min_requests), batch_days: Number(d.batch_days)}); toast(L('Saved.', 'Uloženo.')); },
  async mb106(form) {
    const d = fd(form);
    const c = await api('POST', '/api/act106/mailboxes', {...d, imap_port: Number(d.imap_port), smtp_port: Number(d.smtp_port), smtp_host: blank(d.smtp_host), since_date: blank(d.since_date)});
    toast(c.status === 'ok' ? L('Connected. Checking for mail…', 'Připojeno. Kontroluji poštu…') : (c.last_error || L('The mailbox did not answer.', 'Schránka neodpověděla.')), c.status !== 'ok');
    if (c.status === 'ok') { try { await api('POST', `/api/act106/mailboxes/${c.id}/sync`); } catch (e) { toast(e.message, true); } }
    delete S.o106; refresh();
  },
  async dec106(form) { const d = fd(form); const det = form.closest('details'); renderMisuse(det, await api('POST', `/api/act106/requests/${Number(form.dataset.id)}/misuse/decision`, {decision: d.decision, note: blank(d.note)})); },
});

// ---- the floating switch between the two parts, top right; it slides away while scrolling down
function partSwitch(active) {
  if (!S.user || (S.user.role === 'admin' && !S.muni)) return '';
  const in106 = is106(active);
  return `<nav class="partswitch" aria-label="${L('Part of the app', 'Část aplikace')}">
    <a href="#/overview" ${in106 ? '' : 'aria-current="page"'}>${icon('chat')}<span>Facebook</span></a>
    <a href="#/a106" ${in106 ? 'aria-current="page"' : ''}>${icon('doc')}<span>${L('Requests 106', 'Žádosti 106')}</span>${S.c106 && S.c106.mail ? `<b>${S.c106.mail}</b>` : ''}</a></nav>`;
}
(() => {
  let last = 0;
  addEventListener('scroll', () => {
    const y = scrollY, el = document.querySelector('.partswitch');
    if (el) el.classList.toggle('hidden', y > last && y > 80);
    last = y;
  }, {passive: true});
})();

document.addEventListener('toggle', e => {      // remember which menu groups are folded
  const d = e.target;
  if (d instanceof HTMLDetailsElement && d.dataset.navkey) { try { store.set(d.dataset.navkey, d.open ? '1' : '0'); } catch { /* private mode */ } }
}, true);
// ------------------------------------------------------------------ periods, settings, spending, profile scans
const isoDay = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
async function dataRange() {
  try { const r = await api('GET', '/api/data-range'); if (r.earliest) return {from: r.earliest, to: r.latest}; } catch { /* fall through */ }
  return {from: isoDay(new Date(Date.now() - 29 * 86400000)), to: isoDay(new Date())};
}
// the chosen period, or from the first to the last day of stored data
async function period(q) {
  if (q.from || q.to) {
    const all = await dataRange();
    return {from: q.from || all.from, to: q.to || all.to, chosen: true, all};
  }
  const all = await dataRange();
  return {...all, chosen: false, all};
}
function periodBar(route, per) {
  const back = n => isoDay(new Date(new Date(per.all.to + 'T00:00:00') - (n - 1) * 86400000));
  const quick = (label, from) => `<a href="#/${route}?${qs({from, to: per.all.to})}" ${per.chosen && per.from === from && per.to === per.all.to ? 'aria-current="page"' : ''}>${label}</a>`;
  return `<form class="bar period" data-form="periodGo" data-route="${route}">
    <label class="small">${L('From', 'Od')} <input type="date" name="from" value="${esc(per.from)}" min="${esc(per.all.from)}"></label>
    <label class="small">${L('To', 'Do')} <input type="date" name="to" value="${esc(per.to)}"></label>
    <button>${L('Show', 'Zobrazit')}</button>
    <div class="tabs"><a href="#/${route}" ${per.chosen ? '' : 'aria-current="page"'}>${L('All stored data', 'Všechna data')}</a>${quick(L('Last 30 days', 'Posledních 30 dní'), back(30))}${quick(L('Last 90 days', 'Posledních 90 dní'), back(90))}</div>
    <span class="small muted">${L('Stored data runs', 'Uložená data jsou')} ${fmtDay(per.all.from)} – ${fmtDay(per.all.to)}</span></form>`;
}
// fill the days with nothing in them, and fold long periods into weeks so the bars stay readable
function fillDays(rows, from, to) {
  const by = new Map(rows.map(r => [r.date, r]));
  const out = [], start = new Date(from + 'T00:00:00'), end = new Date(to + 'T00:00:00');
  const days = Math.max(1, Math.round((end - start) / 86400000) + 1), weekly = days > 92;
  for (let i = 0; i < Math.min(days, 3700); i++) {
    const d = new Date(+start + i * 86400000), key = isoDay(d), r = by.get(key) || {};
    const bucket = weekly ? Math.floor(i / 7) : i;
    if (!out[bucket]) out[bucket] = {date: key, label: (weekly ? L('Week of ', 'Týden od ') : '') + fmtDay(key), short: d.toLocaleDateString(LOC(), {day: 'numeric', month: 'numeric'}), items: 0, flagged: 0, value: 0};
    for (const k of ['items', 'flagged', 'value']) out[bucket][k] += Number(r[k] || 0);
  }
  return {rows: out, unit: weekly ? 'per week' : 'per day', unitCs: weekly ? 'po týdnech' : 'po dnech'};
}
const periodText = s => (s.fetch_from || s.fetch_until ? ` · ${s.fetch_from ? fmtDay(s.fetch_from) : '…'} – ${s.fetch_until ? fmtDay(s.fetch_until) : L('live', 'živě')}` : '');
const yearAgo = () => isoDay(new Date(Date.now() - 365 * 86400000));
const srcEditForm = s => `<details class="fold"><summary>${L('Period and schedule', 'Období a plán')}</summary>
  <form data-form="srcEdit" data-id="${s.id}" class="mini"><div class="row">
    <div class="field"><label>${L('From', 'Od')}</label><input type="date" name="fetch_from" value="${esc(s.fetch_from || '')}"></div>
    <div class="field"><label>${L('Until (empty = live)', 'Do (prázdné = živě)')}</label><input type="date" name="fetch_until" value="${esc(s.fetch_until || '')}"></div>
    <div class="field"><label>${L('Every (hours, empty = by hand)', 'Každých (hodin, prázdné = ručně)')}</label><input type="number" name="fetch_every_hours" min="1" max="720" value="${s.fetch_every_hours || ''}"></div></div>
    <button class="primary">${L('Save', 'Uložit')}</button></form></details>`;
const flagBtn = it => (isReviewer() && it.author && !it.author.is_official ? `<button type="button" class="linkbtn" data-act="qflag" data-id="${it.id}">⚑ ${L('Flag', 'Označit')}</button>` : '');

// ---- settings: what is running
const onBadge = on => badge(on ? L('on', 'zapnuto') : L('off', 'vypnuto'), on ? 'ok' : '');
const guideHtml = a => (a && a.guide && a.guide.length ? `<details class="fold"><summary>${L('How to get it, step by step', 'Jak ho získat, krok za krokem')}</summary><ol class="findings">${a.guide.map(g => `<li>${g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">${esc(g.label)}</a>` : esc(g.label)}</li>`).join('')}</ol></details>` : '');
const API_NAME = {apify: L('Apify (groups, other pages, profiles)', 'Apify (skupiny, cizí stránky, profily)'), facebook: L('Facebook pages of the municipality (Graph API)', 'Facebookové stránky obce (Graph API)'),
  email: L('E-mail for Act 106 requests', 'E-mail pro žádosti podle 106'), ai: L('AI model', 'AI model'), embed: L('Meaning search (embeddings)', 'Hledání podle významu (embeddingy)')};
const apiTable = apis => `<table><thead><tr><th>${L('Service', 'Služba')}</th><th>${L('State', 'Stav')}</th><th>${L('Detail', 'Podrobnosti')}</th><th>${L('Costs money', 'Placené')}</th></tr></thead><tbody>
  ${apis.map(a => `<tr><td><b>${esc(API_NAME[a.key] || a.name)}</b></td><td>${onBadge(a.on)}</td><td class="small">${esc(a.detail)}</td><td>${a.paid ? badge('USD', 'yellow') : L('free', 'zdarma')}</td></tr>`).join('')}</tbody></table>`;
const KIND_LABEL = {official: L('Own pages', 'Vlastní stránky'), page: L('Pages', 'Stránky'), group: L('Groups', 'Skupiny'), profile: L('Profiles', 'Profily')};
const MODE_LABEL = {mock: L('demo', 'ukázka'), page_api: 'Graph API', manual_capture: L('by hand', 'ručně'), scraper: 'Apify'};
VIEWS.settings = async () => {
  const st = await api('GET', '/api/settings/status'), m = st.monitoring;
  const tile = (route, n, label) => `<a class="bigcard" href="#/${route}"><span class="n">${num(n)}</span><span>${label}</span></a>`;
  const count = k => { const r = m.by_kind[k]; return r ? r.active + r.paused + r.error : 0; };
  return `<h1>${L('Settings', 'Nastavení')}</h1><p class="sub">${L('Everything that is switched on, in one place. Pick a part on the left to change it.', 'Vše, co je zapnuté, na jednom místě. Část ke změně vyberte vlevo.')}</p>
  <div class="tiles">${tile('pages', count('official') + count('page'), L('pages', 'stránek'))}${tile('groups', count('group'), L('groups', 'skupin'))}${tile('profiles', count('profile'), L('profiles of people', 'profilů osob'))}${tile('scans', m.scans.total, L('suspicious accounts', 'podezřelých účtů'))}${tile('protected', m.protected_people, L('protected people', 'chráněných lidí'))}</div>
  <div class="card"><h2>${L('Which APIs are on', 'Která API jsou zapnutá')}</h2>${apiTable(st.apis)}<p><a href="#/apis">${L('Set up keys', 'Nastavit klíče')}</a> · <a href="#/expenses">${L('See spending', 'Zobrazit výdaje')}</a></p></div>
  <div class="card scroll"><h2>${L('What we monitor right now', 'Co právě sledujeme')}</h2><table><thead><tr><th>${L('Source', 'Zdroj')}</th><th>${L('Kind', 'Druh')}</th><th>${L('How', 'Jak')}</th><th>${L('Schedule', 'Plán')}</th><th>${L('Period', 'Období')}</th><th>${L('State', 'Stav')}</th><th>${L('Last fetched', 'Naposledy načteno')}</th></tr></thead><tbody>
    ${m.sources.map(s => `<tr><td data-notr>${esc(s.name)}</td><td>${KIND_LABEL[s.official ? 'official' : s.kind] || s.kind}</td><td>${MODE_LABEL[s.mode] || s.mode}</td>
      <td>${s.mode === 'scraper' ? (s.every_hours ? L(`every ${s.every_hours} h`, `každých ${s.every_hours} h`) : L('by hand', 'ručně')) : L('automatic', 'automaticky')}</td>
      <td class="nowrap">${s.from || s.until ? `${s.from ? fmtDay(s.from) : '…'} – ${s.until ? fmtDay(s.until) : L('live', 'živě')}` : L('live', 'živě')}</td><td>${statusBadge(s.status)}</td><td class="nowrap">${fmtDate(s.last)}</td></tr>`).join('') || `<tr><td colspan="7" class="muted">${L('Nothing is monitored yet.', 'Zatím se nic nesleduje.')}</td></tr>`}</tbody></table>
    <p class="small muted">${L(`Suspicious accounts: ${m.scans.total}, of which ${m.scans.weekly} are read once a week.`, `Podezřelé účty: ${m.scans.total}, z toho ${m.scans.weekly} se čte jednou týdně.`)}</p></div>`;
};
async function apisPage(tokenCards, pages) {
  const st = await api('GET', '/api/settings/status'), a = k => st.apis.find(x => x.key === k);
  const mayor = S.user.role === 'mayor';
  const head = k => `<div class="apihead"><h3>${esc(API_NAME[k] || a(k).name)}</h3>${onBadge(a(k).on)}<span class="small muted">${esc(a(k).detail)}</span></div>`;
  return `<h1>${L('APIs and keys', 'API a klíče')}</h1><p class="sub">${L('Every outside service the app uses, with its key and a step-by-step guide to get one.', 'Všechny vnější služby, které aplikace používá, s klíčem a návodem, jak ho získat.')}</p>
  <div class="card">${apiTable(st.apis)}</div>
  ${head('apify')}<div class="card">${guideHtml(a('apify'))}</div>${tokenCards || `<div class="card"><p class="muted">${L('Only the mayor can set the Apify token.', 'Token Apify může nastavit jen starosta.')}</p></div>`}
  ${head('facebook')}<div class="card">${guideHtml(a('facebook'))}<p>${L('One-click login, webhook, auto-reply and the browser extension:', 'Přihlášení jedním klikem, webhook, automatické odpovědi a rozšíření prohlížeče:')} <a href="#/connect">${L('Facebook and extension', 'Facebook a rozšíření')}</a></p></div>
  ${mayor ? pages : ''}
  ${head('email')}<div class="card">${guideHtml(a('email'))}<p><a href="#/a106settings">${L('Connect mailboxes for Act 106 requests', 'Připojit schránky pro žádosti podle 106')}</a></p></div>
  ${head('ai')}<div class="card">${guideHtml(a('ai'))}</div>
  ${head('embed')}`;
}
VIEWS.apis = q => VIEWS.sources({...q, part: 'apis'});
VIEWS.pages = q => VIEWS.sources({...q, kind: 'page'});
VIEWS.groups = q => VIEWS.sources({...q, kind: 'group'});
VIEWS.profiles = q => VIEWS.sources({...q, kind: 'profile'});

// ---- spending on outside services
const usd = v => 'USD ' + Number(v || 0).toFixed(Number(v || 0) < 1 ? 3 : 2);
const SPEND_KIND = {group: L('group', 'skupina'), page: L('page', 'stránka'), profile: L('profile', 'profil'), suspect: L('suspicious account', 'podezřelý účet')};
VIEWS.expenses = async q => {
  const d = await api('GET', '/api/expenses?' + qs({since: q.from, until: q.to}));
  const a = d.apify, days = fillDays(d.per_day.map(x => ({date: x.date, value: Math.round(x.usd * 1000) / 10})), d.since, d.until);
  const left = a.budget_usd != null ? Math.max(0, a.budget_usd - a.spent_this_month_usd) : null;
  return `<h1>${L('API spending', 'Výdaje za API')}</h1><p class="sub">${L('What each service was used for and what it cost. Apify charges per post and comment; the rest is free on the current setup.', 'K čemu se která služba použila a kolik stála. Apify účtuje za každý příspěvek a komentář; ostatní je v současném nastavení zdarma.')}</p>
  <form class="bar period" data-form="periodGo" data-route="expenses"><label class="small">${L('From', 'Od')} <input type="date" name="from" value="${esc(d.since)}"></label>
    <label class="small">${L('To', 'Do')} <input type="date" name="to" value="${esc(d.until)}"></label><button>${L('Show', 'Zobrazit')}</button></form>
  <div class="tiles"><div class="bigcard"><span class="n">${usd(d.total_usd)}</span><span>${L('in this period', 'v tomto období')}</span></div>
    <div class="bigcard"><span class="n">${usd(a.total_usd)}</span><span>Apify</span></div>
    <div class="bigcard"><span class="n">${usd(d.ai.cost_usd)}</span><span>${L('AI model', 'AI model')}${d.ai.priced ? '' : ' (' + L('free', 'zdarma') + ')'}</span></div>
    ${left != null ? `<div class="bigcard"><span class="n">${usd(left)}</span><span>${L(`left of USD ${a.budget_usd} this month`, `zbývá z USD ${a.budget_usd} tento měsíc`)}</span></div>` : ''}</div>
  <div class="grid"><div class="card w8"><h2>${L('Apify spending over time (US cents)', 'Výdaje za Apify v čase (centy USD)')}</h2>${vbars(days.rows, L('US cents', 'centy USD'))}</div>
    <div class="card w4"><h2>${L('By kind of source', 'Podle druhu zdroje')}</h2>${hbars(Object.entries(a.by_kind).map(([k, v]) => ({label: SPEND_KIND[k] || k, value: Math.round(v * 1000) / 10})))}<p class="small muted">${L('US cents', 'centy USD')}</p></div></div>
  <div class="card scroll"><h2>${L('Which group, page or person cost what', 'Co stála která skupina, stránka nebo osoba')}</h2><table><thead><tr><th>${L('Source', 'Zdroj')}</th><th>${L('Kind', 'Druh')}</th><th class="num">${L('Fetches', 'Načtení')}</th><th class="num">${L('Posts', 'Příspěvky')}</th><th class="num">${L('Comments', 'Komentáře')}</th><th class="num">${L('Cost', 'Cena')}</th></tr></thead><tbody>
    ${a.rows.map(r => `<tr><td data-notr>${r.kind === 'suspect' && r.id ? `<a href="#/scans/${r.id}">${esc(r.name || '')}</a>` : esc(r.name || '')}</td><td>${SPEND_KIND[r.kind] || r.kind}</td><td class="num">${num(r.runs)}</td><td class="num">${num(r.posts)}</td><td class="num">${num(r.comments)}</td><td class="num"><b>${usd(r.cost_usd)}</b></td></tr>`).join('') || `<tr><td colspan="6" class="muted">${L('Nothing was fetched through Apify in this period.', 'V tomto období se přes Apify nic nenačetlo.')}</td></tr>`}</tbody></table>
    <p class="small muted">${L(`Apify prices used: USD ${a.prices_usd.post} per post, ${a.prices_usd.comment} per comment, ${a.prices_usd.start} per call. Your Apify bill is the final word.`, `Použité ceny Apify: USD ${a.prices_usd.post} za příspěvek, ${a.prices_usd.comment} za komentář, ${a.prices_usd.start} za volání. Rozhoduje vyúčtování Apify.`)}</p></div>
  <div class="card scroll"><h2>${L('Other services', 'Ostatní služby')}</h2><table><thead><tr><th>${L('Service', 'Služba')}</th><th>${L('Used for', 'Použito na')}</th><th class="num">${L('Cost', 'Cena')}</th></tr></thead><tbody>
    <tr><td>${L('AI model', 'AI model')}</td><td>${L(`${num(d.ai.runs)} analysis runs, ${num(d.ai.items)} posts and comments read, ${num(d.ai.input_tokens + d.ai.output_tokens)} tokens`, `${num(d.ai.runs)} rozborů, přečteno ${num(d.ai.items)} příspěvků a komentářů, ${num(d.ai.input_tokens + d.ai.output_tokens)} tokenů`)}</td><td class="num">${usd(d.ai.cost_usd)}</td></tr>
    <tr><td>Facebook Graph API</td><td>${L(`${num(d.facebook.syncs)} page syncs, ${num(d.facebook.actions.reply || 0)} replies, ${num(d.facebook.actions.hide || 0)} hidden comments`, `${num(d.facebook.syncs)} synchronizací, ${num(d.facebook.actions.reply || 0)} odpovědí, ${num(d.facebook.actions.hide || 0)} skrytých komentářů`)}</td><td class="num">${usd(0)}</td></tr>
    <tr><td>E-mail</td><td>${L(`${num(d.email.messages)} messages received`, `přijato ${num(d.email.messages)} zpráv`)}</td><td class="num">${usd(0)}</td></tr></tbody></table></div>`;
};

// ---- suspicious accounts: their own profiles, read weekly or on request
const ACT_LABEL = {'very active': L('very active', 'velmi aktivní'), active: L('active', 'aktivní'), occasional: L('occasional', 'občas'), 'no public posts found': L('no public posts found', 'žádné veřejné příspěvky')};
function insightHtml(i) {
  if (!i) return `<p class="muted">${L('Not read yet. Press Fetch now, or wait for the weekly run.', 'Zatím nenačteno. Stiskněte Načíst teď, nebo počkejte na týdenní běh.')}</p>`;
  const cats = Object.entries(i.categories || {});
  return `<dl class="kv"><dt>${L('Activity', 'Aktivita')}</dt><dd>${ACT_LABEL[i.activity] || esc(i.activity)} · ${L(`${i.per_week} posts a week`, `${i.per_week} příspěvků týdně`)} · ${L('last post', 'poslední příspěvek')} ${fmtDay(i.last_post)}</dd>
    <dt>${L('Read', 'Přečteno')}</dt><dd>${L(`${i.posts} posts, ${i.avg_reactions} reactions on average`, `${i.posts} příspěvků, průměrně ${i.avg_reactions} reakcí`)}</dd>
    <dt>${L('Tone', 'Tón')}</dt><dd>${i.hostile_posts ? badge(L(`${i.hostile_posts} hostile`, `nepřátelských: ${i.hostile_posts}`), 'orange') : L('no hostile post found', 'žádný nepřátelský příspěvek')} ${cats.map(([c, n]) => catBadge(c) + ' ' + n).join(' ')}</dd>
    ${i.topics && i.topics.length ? `<dt>${L('Writes about', 'Píše o')}</dt><dd data-notr>${i.topics.map(esc).join(', ')}</dd>` : ''}</dl>
    ${i.summary ? `<p data-notr>${esc(i.summary)}</p>` : ''}${i.behaviour ? `<p data-notr><b>${L('Behaviour:', 'Chování:')}</b> ${esc(i.behaviour)}</p>` : ''}
    ${i.false_claims && i.false_claims.length ? `<h4>${L('Claims the town\'s documents contradict', 'Tvrzení, která dokumenty obce vyvracejí')}</h4><ul class="findings">${i.false_claims.map(c => `<li data-notr>„${esc(c.claim)}“${c.about ? ` → <b>${esc(c.about)}</b>` : ''}<div class="small muted">${esc(c.why)} ${c.url && safeUrl(c.url) ? `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${L('post', 'příspěvek')}</a>` : ''}</div></li>`).join('')}</ul>` : ''}
    ${i.links && i.links.length ? `<details class="fold"><summary>${L(`Links it shares (${i.links.length})`, `Sdílené odkazy (${i.links.length})`)}</summary><ul class="findings">${i.links.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow" data-notr>${esc(l.url)}</a> ×${l.times}</li>`).join('')}</ul></details>` : ''}
    <p class="small muted">${i.by === 'ai' ? L('Read by the AI model. A pointer for a person, not a verdict.', 'Přečteno AI modelem. Vodítko pro člověka, ne verdikt.') : L('Counted by rules only; no AI model is connected.', 'Spočteno jen pravidly; AI model není připojen.')}</p>`;
}
function scanCard(s, ready) {
  const mayor = S.user.role === 'mayor';
  return `<article class="card"><div class="meta" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><b data-notr style="font-size:19px">${esc(s.name)}</b>
      ${badge(s.status === 'ok' ? L('read', 'přečteno') : s.status === 'error' ? L('failed', 'chyba') : L('not read yet', 'zatím nečteno'), s.status === 'ok' ? 'ok' : s.status === 'error' ? 'red' : '')}
      <span class="small muted">${s.schedule === 'weekly' ? L('once a week', 'jednou týdně') : L('only on request', 'jen na vyžádání')}${s.last_run_at ? ' · ' + L('last', 'naposledy') + ' ' + fmtDate(s.last_run_at) : ''}${s.next_run_at ? ' · ' + L('next', 'příště') + ' ' + fmtDay(s.next_run_at) : ''}${periodText(s)}</span>
      ${safeUrl(s.profile_url) ? `<a class="small" href="${esc(s.profile_url)}" target="_blank" rel="noopener noreferrer">Facebook</a>` : ''}</div>
    ${s.error ? `<p class="err" data-notr>${esc(s.error)}</p>` : ''}
    ${insightHtml(s.insight)}
    <div class="actions">${mayor ? `<button class="primary" data-act="scanRun" data-id="${s.id}" data-cost="${s.estimate_usd}" ${ready ? '' : 'disabled'}>${L('Fetch now', 'Načíst teď')}</button>
      <select data-change="scanSchedule" data-id="${s.id}" aria-label="${L('Schedule', 'Plán')}"><option value="weekly" ${s.schedule === 'weekly' ? 'selected' : ''}>${L('Once a week', 'Jednou týdně')}</option><option value="manual" ${s.schedule === 'manual' ? 'selected' : ''}>${L('Only when I press Fetch', 'Jen když stisknu Načíst')}</option></select>` : ''}
      <a href="#/scans/${s.id}">${L('Posts read', 'Přečtené příspěvky')}</a>${s.author_id ? `<a href="#/authors/${s.author_id}">${L('In our conversations', 'V našich konverzacích')}</a>` : ''}
      ${mayor ? `<button class="danger" data-act="scanRemove" data-id="${s.id}">${L('Remove', 'Odebrat')}</button>` : ''}</div></article>`;
}
VIEWS.scans = async (q, id) => {
  if (id) {
    const s = await api('GET', `/api/account-scans/${Number(id)}`);
    return `<p class="back"><a href="#/scans">← ${L('Suspicious accounts', 'Podezřelé účty')}</a></p><h1 data-notr>${esc(s.name)}</h1>
    ${scanCard(s, true)}<h3>${L(`Posts read (${s.posts.length})`, `Přečtené příspěvky (${s.posts.length})`)}</h3>
    ${s.posts.map(p => `<article class="item"><div class="meta"><span class="nowrap">${fmtDate(p.posted_at)}</span><span>👍 ${num(p.reactions)}</span><span>💬 ${num(p.comments)}</span>${p.url && safeUrl(p.url) ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Facebook</a>` : ''}</div><p class="text" data-notr>${esc(p.text)}</p></article>`).join('') || empty(L('No posts read yet.', 'Zatím žádné příspěvky.'))}`;
  }
  const d = await api('GET', '/api/account-scans');
  let pre = null;
  if (q.author) { try { pre = await api('GET', `/api/authors/${Number(q.author)}`); } catch { pre = null; } }
  const mayor = S.user.role === 'mayor';
  return `<h1>${L('Suspicious accounts', 'Podezřelé účty')}</h1><p class="sub">${L('The own profiles of accounts that look suspicious, read once a week or when you press Fetch now: how active they are, what they write about, how they treat others, which links they spread and whether they repeat claims your documents contradict. Kept apart from the conversations.', 'Vlastní profily účtů, které vypadají podezřele, čtené jednou týdně nebo po stisknutí Načíst teď: jak jsou aktivní, o čem píší, jak jednají s ostatními, jaké odkazy šíří a zda opakují tvrzení, která dokumenty obce vyvracejí. Drží se odděleně od konverzací.')}</p>
  ${d.apify_ready ? '' : `<div class="card"><p class="err">${esc(tr(d.apify_reason || ''))}</p><p><a href="#/apis">${L('Set up Apify under APIs and keys', 'Nastavte Apify v API a klíčích')}</a></p></div>`}
  ${mayor ? `<details class="card" ${pre || !d.items.length ? 'open' : ''}><summary><b>${L('Add an account to check', 'Přidat účet k prověření')}</b></summary>
    <form data-form="scanAdd" style="margin-top:12px">${pre ? `<input type="hidden" name="author_id" value="${Number(q.author)}">` : ''}<div class="row">
      <div class="field"><label>${L('Name', 'Jméno')}</label><input name="name" maxlength="300" value="${esc(pre ? pre.label || '' : '')}" ${pre ? '' : 'required'}></div>
      <div class="field" style="flex:2 1 300px"><label>${L('Facebook profile address', 'Adresa profilu na Facebooku')}${pre ? ' ' + L('(empty = the one we know)', '(prázdné = známá adresa)') : ''}</label><input name="profile_url" type="url" maxlength="500" placeholder="https://www.facebook.com/..." ${pre ? '' : 'required'}></div></div>
      <div class="row"><div class="field"><label>${L('Read', 'Číst')}</label><select name="schedule"><option value="weekly">${L('Once a week', 'Jednou týdně')}</option><option value="manual">${L('Only when I press Fetch', 'Jen když stisknu Načíst')}</option></select></div>
      <div class="field"><label>${L('From', 'Od')}</label><input name="fetch_from" type="date" value="${yearAgo()}"></div><div class="field"><label>${L('Until (optional)', 'Do (nepovinné)')}</label><input name="fetch_until" type="date"></div></div>
      <p class="small muted">${L('The first read takes the whole period (at most 200 posts, about USD 1); later reads only what is new. Accounts that open a review in Accounts to check are added here automatically.', 'První čtení vezme celé období (nejvýše 200 příspěvků, asi USD 1); další čtení jen to nové. Účty, které se objeví v Účtech k prověření, se sem přidají samy.')}</p>
      <button class="primary">${L('Add', 'Přidat')}</button></form></details>` : ''}
  ${d.items.map(s => scanCard(s, d.apify_ready)).join('') || empty(L('No account is being checked. Open Accounts to check and choose Check their profile.', 'Žádný účet se neprověřuje. Otevřete Účty k prověření a zvolte Prověřit profil.'))}`;
};

Object.assign(ACTIONS, {
  qflag(el) {
    const foot = el.closest('.fbf'), next = foot.nextElementSibling;
    if (next && next.matches('form.qflag')) { next.remove(); return; }
    foot.insertAdjacentHTML('afterend', `<form class="qflag" data-form="qflag" data-id="${Number(el.dataset.id)}">
      <select name="category" aria-label="${L('What is wrong', 'Co je špatně')}">${CATS.filter(c => c !== 'criticism').map(c => `<option value="${c}">${esc(catName(c))}</option>`).join('')}</select>
      <input name="reason" required minlength="3" maxlength="2000" placeholder="${L('Why, in a few words', 'Proč, několika slovy')}">
      <button class="primary">${L('Flag it', 'Označit')}</button><button type="button" data-act="qflagClose">${L('Cancel', 'Zrušit')}</button></form>`);
    foot.nextElementSibling.querySelector('input').focus();
  },
  qflagClose(el) { el.closest('form').remove(); },
  async scanRun(el) {
    if (!confirm(L(`Read this profile now through Apify? It costs at most about USD ${el.dataset.cost}.`, `Načíst tento profil teď přes Apify? Stojí nejvýše asi USD ${el.dataset.cost}.`))) return;
    el.disabled = true; el.textContent = L('Reading… this can take a few minutes', 'Načítám… může to trvat pár minut');
    try {
      const s = await api('POST', `/api/account-scans/${Number(el.dataset.id)}/run`);
      toast(s.status === 'ok' ? L(`Read ${s.posts.length} posts.`, `Načteno příspěvků: ${s.posts.length}.`) : (s.error || L('The read failed', 'Načtení selhalo')), s.status !== 'ok');
    } finally { refresh(); }
  },
  async scanRemove(el) { if (confirm(L('Stop checking this account? What was read is deleted.', 'Přestat prověřovat tento účet? Přečtené se smaže.'))) { await api('DELETE', `/api/account-scans/${Number(el.dataset.id)}`); refresh(); } },
});
Object.assign(FORMS, {
  async qflag(form) {
    const d = fd(form), sev = {threat: 4, private_info: 4, personal_insult: 3}[d.category] || 2;
    await api('POST', '/api/flags', {content_id: Number(form.dataset.id), category: d.category, severity: sev, reason: d.reason});
    toast(L('Flagged. It is now in To review as confirmed.', 'Označeno. Je nyní v Ke kontrole jako potvrzené.')); refresh();
  },
  periodGo(form) { const d = fd(form); location.hash = `#/${form.dataset.route}?` + qs({from: d.from, to: d.to}); },
  async srcEdit(form) {
    const d = fd(form);
    await api('PATCH', `/api/sources/${Number(form.dataset.id)}`, {fetch_from: d.fetch_from || null, fetch_until: d.fetch_until || null,
      fetch_every_hours: d.fetch_every_hours ? Number(d.fetch_every_hours) : 0, fetch_comments: true});
    toast(L('Saved.', 'Uloženo.')); refresh();
  },
  async scanAdd(form) {
    const d = fd(form);
    await api('POST', '/api/account-scans', {author_id: d.author_id ? Number(d.author_id) : null, name: d.name || null, profile_url: d.profile_url || null,
      schedule: d.schedule, fetch_from: d.fetch_from || null, fetch_until: d.fetch_until || null});
    toast(L('Added. Nothing is fetched until Fetch now or the weekly run.', 'Přidáno. Nic se nenačte do stisknutí Načíst teď nebo do týdenního běhu.'));
    location.hash = '#/scans';
  },
});
Object.assign(CHANGES, {
  async scanSchedule(el) { await api('PATCH', `/api/account-scans/${Number(el.dataset.id)}`, {schedule: el.value}); toast(L('Saved.', 'Uloženo.')); },
});

const guard = fn => async (...args) => { try { await fn(...args); } catch (e) { toast(e.message, true); } };
document.addEventListener('click', e => {      // on a phone, choosing a page closes the menu
  if (e.target.closest('.nav a')) { const side = $('.side'); if (side) side.classList.remove('open'); }
});

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el && ACTIONS[el.dataset.act]) { e.preventDefault(); guard(ACTIONS[el.dataset.act])(el); }
});
document.addEventListener('submit', e => {
  const form = e.target.closest('[data-form]');
  if (form && FORMS[form.dataset.form]) { e.preventDefault(); guard(FORMS[form.dataset.form])(form); }
});
document.addEventListener('change', e => {
  const el = e.target.closest('[data-change]');
  if (el && CHANGES[el.dataset.change]) guard(CHANGES[el.dataset.change])(el);
});
document.addEventListener('mousemove', e => {
  const tip = $('#tip'), el = e.target.closest ? e.target.closest('[data-tip]') : null;
  if (!el || !el.dataset.tip) { tip.style.display = 'none'; return; }
  tip.textContent = el.dataset.tip;
  tip.style.display = 'block';
  tip.style.left = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8) + 'px';
  tip.style.top = (e.clientY + 14) + 'px';
});
window.addEventListener('hashchange', render);
setInterval(() => { if (S.user && !document.hidden) loadDbStatus(); }, 30000);
boot();
