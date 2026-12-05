// Runs in the Facebook tab: reads the posts and comments that are on screen right now.
(() => {
  const seen = new Set(), out = [];
  const visible = el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight * 3 && r.height > 0; };
  for (const art of document.querySelectorAll('div[role="article"]')) {
    if (!visible(art)) continue;
    const label = art.getAttribute('aria-label') || '';
    const kind = /^(Comment|Reply|Komentář|Odpověď)/i.test(label) ? 'comment' : 'post';
    const textEl = [...art.querySelectorAll('div[dir="auto"]')].filter(d => !d.closest('div[role="article"] div[role="article"]') || d.closest('div[role="article"]') === art);
    const text = textEl.map(d => d.innerText.trim()).filter(Boolean).filter((t, i, a) => a.indexOf(t) === i).join('\n').trim();
    if (!text || text.length < 2 || seen.has(text)) continue;
    seen.add(text);
    const a = art.querySelector('a[role="link"][href*="facebook.com/"] span, h2 a span, h3 a span, strong a span');
    let author = a ? a.innerText.trim() : '';
    if (!author) { const m = label.match(/(?:Comment by|Komentář od|Reply by|Odpověď od)\s+(.+?)(?:\s+\d|$)/i); author = m ? m[1] : 'Neznámý autor'; }
    const link = art.querySelector('a[href*="comment_id"], a[href*="/posts/"], a[href*="/permalink/"]');
    const who = art.querySelector('a[role="link"][href*="facebook.com/"]');
    out.push({kind, text: text.slice(0, 20000), author: author.slice(0, 300),
              author_url: who ? who.href.split('?')[0] : null, permalink: link ? link.href : null});
  }
  return {page_url: location.href, page_title: document.title, items: out.slice(0, 200)};
})();
