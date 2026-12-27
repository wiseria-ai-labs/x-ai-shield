/** Stand-in for x.com: tweet cards with X's structure and flex layout, plus a node-recycling list. */
const POSTS = [
  { id: '101', handle: 'growth_guru', text: "AI isn't just changing software. It's quietly rewriting human ambition. Most people aren't ready. Here are 5 brutal truths 👇🚀" },
  { id: '102', handle: 'indie_dev_cn', text: '这个 bug 查了一下午，原来是 content script 里直接 fetch 被 CORS 拦了，挪到 service worker 秒好', media: true },
  { id: '103', handle: 'pm_notes', text: '一方面效率确实提升了，另一方面团队的沟通成本也在上升，总的来说还是要看具体场景和团队规模' },
  { id: '104', handle: 'copy_paste', text: '当然，以下是一条关于自律的推文：真正的自由，来自于自律。' },
  { id: '105', handle: 'friend', text: '哈哈哈确实' },
  { id: '106', handle: 'insight_daily', text: '看完发布会，归根结底，这不仅是一次产品升级，更是对行业底层逻辑的重塑。总结三点核心启示，你怎么看？' },
];

function clientScript(posts) {
  const card = (t) => `<article data-testid="tweet" role="article" tabindex="0" class="v"><div class="h g">
    <div class="avatar"></div><div class="v grow">
    <div class="h between"><div data-testid="User-Name" class="h"><a href="/${t.handle}" role="link"><b>${t.handle}</b></a><a href="/${t.handle}" role="link"><span class="m">@${t.handle}</span></a><a href="/${t.handle}/status/${t.id}" role="link"><time class="m">2h</time></a></div>
    <div class="h"><button data-testid="caret" aria-label="More">⋯</button></div></div>
    <div class="v"><div data-testid="tweetText" lang="zh" dir="auto"><span>${t.text}</span></div></div>
    ${t.media ? '<div data-testid="tweetPhoto" class="photo"></div>' : ''}
    <div class="v"><div role="group" class="h between m"><span>3</span><span>12</span><span>48</span><span>1.2K</span></div></div>
    </div></div></article>`;
  const cell = (t) => `<div data-testid="cellInnerDiv" class="cell"><div class="line">${card(t)}</div></div>`;
  const list = document.querySelector('#list');
  list.innerHTML = posts.map(cell).join('');
  // X navigates on any click that reaches the card.
  document.querySelector('#react-root').addEventListener('click', (e) => {
    const article = e.target.closest('article');
    if (article && !e.target.closest('button')) location.href = article.querySelector('a[href*="/status/"]').href;
  });
  const themes = { light: ['#fff', '#0f1419', '#536471', '#eff3f4'], dim: ['#15202b', '#f7f9f9', '#8b98a5', '#38444d'], dark: ['#000', '#e7e9ea', '#71767b', '#2f3336'] };
  window.setTheme = (name) => {
    const [bg, ink, muted, line] = themes[name];
    document.body.style.backgroundColor = bg;
    for (const [k, v] of Object.entries({ ink, muted, line })) document.body.style.setProperty(`--${k}`, v);
  };
  window.setTheme('light');
  window.addFreshPosts = () => {
    list.innerHTML = [1, 2, 3].map((i) => cell({ id: `90${i}`, handle: `fresh${i}`, text: `Fresh post number ${i} with clearly enough words to be classified today` })).join('');
  };
  // As in X's photo viewer: a dialog next to <main>, not inside it.
  window.openDialog = () => {
    const layer = document.createElement('div');
    layer.id = 'layers';
    layer.innerHTML = `<div role="dialog">${card({ id: '801', handle: 'dialog_reply', text: 'Replying from the photo viewer with clearly enough words to be classified' })}</div>`;
    document.querySelector('#react-root').append(layer);
  };
  window.closeDialog = () => document.querySelector('#layers').remove();
  window.addSpammer = (id) => list.insertAdjacentHTML('beforeend', cell({ id, handle: 'spammer', text: 'whatever' }));
  window.startVirtualList = () => {
    const ROW = 190;
    const slop = (i) => i % 3 === 0;
    const row = (i) => ({ id: String(5000 + i), handle: `user${i}`, text: slop(i) ? `AI isn't just tool number ${i}, it's a mindset. Read that again and share it.` : `Row ${i}: rebuilt the shed roof this weekend, two sheets short, back to the store tomorrow` });
    list.style.cssText = `position:relative;height:${60 * ROW}px`;
    list.innerHTML = Array.from({ length: 9 }, (_, i) => cell(row(i))).join('');
    const nodes = [...list.children];
    nodes.forEach((n) => (n.style.cssText = 'position:absolute;width:100%'));
    const shown = new Map();
    const update = () => {
      const first = Math.max(0, Math.floor(window.scrollY / ROW) - 2);
      for (let i = first; i < Math.min(60, first + 9); i++) {
        const node = nodes[i % 9];
        node.style.transform = `translateY(${i * ROW}px)`;
        if (shown.get(node) === i) continue;
        shown.set(node, i);
        const t = row(i);
        // In-place update, as React does when it reuses a node.
        const [a, b, c] = node.querySelectorAll('[data-testid="User-Name"] a');
        a.setAttribute('href', `/${t.handle}`);
        a.firstChild.firstChild.nodeValue = t.handle;
        b.setAttribute('href', `/${t.handle}`);
        b.firstChild.firstChild.nodeValue = `@${t.handle}`;
        c.setAttribute('href', `/${t.handle}/status/${t.id}`);
        node.querySelector('[data-testid="tweetText"] span').firstChild.nodeValue = t.text;
      }
    };
    window.addEventListener('scroll', update);
    window.scrollTo(0, 0);
    update();
  };
}

export function xPage() {
  return `<!doctype html><html lang="zh"><head><title>X</title><style nonce="t">
    body{margin:0;font:15px/20px system-ui;color:var(--ink)}button{all:unset;cursor:pointer}
    main{width:598px;margin:0 auto;border-inline:1px solid var(--line)}
    .v,.cell>div{display:flex;flex-direction:column;min-width:0}.h{display:flex;flex-direction:row;gap:4px}.g{gap:10px}
    .grow{flex:1;gap:4px}.between{justify-content:space-between}article>div{padding:12px 16px}.line{border-bottom:1px solid var(--line)}
    .avatar{width:40px;height:40px;border-radius:50%;background:var(--muted);flex:none}a{color:inherit;text-decoration:none}
    .m{color:var(--muted)}.photo{height:120px;border-radius:14px;background:var(--line);margin-top:8px}
  </style></head><body><div id="react-root"><main role="main"><div data-testid="primaryColumn"><div id="list"></div></div></main></div>
  <script nonce="t">(${clientScript.toString()})(${JSON.stringify(POSTS)})</script></body></html>`;
}
