const DEFAULT_SERVER = 'http://127.0.0.1:8100';
async function cfg() { return Object.assign({server: DEFAULT_SERVER, token: ''}, await chrome.storage.local.get(['server', 'token'])); }
async function send(payload) {
  const {server, token} = await cfg();
  if (!token) throw new Error('Nejdřív se přihlaste v okně rozšíření.');
  const r = await fetch(server.replace(/\/$/, '') + '/api/extension/capture', {method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token}, body: JSON.stringify(payload)});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Odeslání se nepovedlo (' + r.status + ').');
  return data;
}
