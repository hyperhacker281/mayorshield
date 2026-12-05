importScripts('common.js');
chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.create({id: 'strazce', title: 'Odeslat označený text do Strážce', contexts: ['selection'], documentUrlPatterns: ['https://www.facebook.com/*']}));
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  let msg;
  try {
    const r = await send({page_url: tab.url, page_title: tab.title, items: [{kind: 'comment', text: info.selectionText.slice(0, 20000), author: 'Neznámý autor', permalink: tab.url}]});
    msg = `Odesláno. Nové: ${r.new}, označeno k posouzení: ${r.flagged}.`;
  } catch (e) { msg = e.message; }
  chrome.scripting.executeScript({target: {tabId: tab.id}, func: m => alert('Strážce: ' + m), args: [msg]});
});
