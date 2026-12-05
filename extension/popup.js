const $ = id => document.getElementById(id), say = t => { $('msg').textContent = t; };
async function show() { const c = await cfg(); $('server').value = c.server; $('login').hidden = !!c.token; $('main').hidden = !c.token; }
$('signin').onclick = async () => {
  const server = $('server').value.trim().replace(/\/$/, '') || DEFAULT_SERVER;
  try {
    const url = new URL(server);
    if ((url.protocol !== 'https:' && url.origin !== 'http://127.0.0.1:8100') || url.username || url.password) {
      throw new Error('Use an HTTPS server URL or http://127.0.0.1:8100.');
    }
    const allowed = await chrome.permissions.request({origins: [url.protocol + '//' + url.hostname + '/*']});
    if (!allowed) throw new Error('Allow access to the configured server first.');
    const r = await fetch(server + '/api/auth/login', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: $('email').value, password: $('password').value})});
    const d = await r.json();
    if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : 'Přihlášení se nepovedlo');
    await chrome.storage.local.set({server, token: d.access_token}); $('password').value = ''; say('Přihlášeno.'); show();
  } catch (e) { say(e.message); }
};
$('signout').onclick = async () => { await chrome.storage.local.remove('token'); say('Odhlášeno.'); show(); };
$('capture').onclick = async () => {
  say('Čtu stránku…');
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    if (!/^https:\/\/www\.facebook\.com\//.test(tab.url || '')) throw new Error('Otevřete stránku na facebook.com.');
    const [{result}] = await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['collect.js']});
    if (!result.items.length) throw new Error('Na obrazovce jsem nenašel žádné komentáře. Rozbalte je a zkuste to znovu.');
    say(`Posílám ${result.items.length}…`);
    const r = await send(result);
    say(`Hotovo. Přijato ${r.received}, nových ${r.new}, k posouzení označeno ${r.flagged}. Najdete je ve Strážci.`);
  } catch (e) { say(e.message); }
};
show();
