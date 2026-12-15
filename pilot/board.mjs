import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('../site/styles.css',import.meta.url),'utf8');
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const receipt=u=>/^https:\/\/github\.com\/midasappai\/midas\/actions\/runs\/[1-9]\d*(?:\/job\/[1-9]\d*)?$/.test(u);
const link=(u,label)=>receipt(u)?`<a href="${esc(u)}" rel="noreferrer">${esc(label)}</a>`:esc(label);
export function render(s) {
  const blocked=new Set(['Checks failed','Stopped before tests','Finished without proof','Cancelled']);
  const current=s.rows.filter(r=>r.current);
  const latest=new Map();
  for(const r of current) if(!latest.has(r.lane))latest.set(r.lane,r);
  const follow=[...latest.values()].filter(r=>blocked.has(r.state));
  const gaps=['Nightly CI','Post-merge CI'].filter(l=>!latest.has(l)||latest.get(l).state==='Unknown');
  const proven=[...latest.values()].filter(r=>r.state==='Checks verified');
  const card=r=>`<article class="run"><div class="run-top"><h3>${esc(r.lane)}</h3><time>${esc(r.at)}</time></div>
    <p><strong>${esc(r.state)}</strong> · ${r.current?'Current base at capture':'Earlier revision'}</p>
    <p>${esc(r.note)}</p>${r.failures.length?'<p>Failed: '+r.failures.map(j=>link(j.url,j.name)).join(', ')+'</p>':''}
    <p>Next: ${esc(r.owner)} <small>(pilot routing suggestion)</small></p>
    <details><summary>View exact evidence</summary><p>${link(r.url,'GitHub run '+r.runId)} · Attempt ${esc(r.attempt)}</p>
    <p>Revision <code>${esc(r.revision)}</code></p>${r.missing?.length?'<p>Required proof not verified: '+r.missing.map(esc).join(', ')+'</p>':''}</details></article>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>CrewWard | Private Midas test drive</title><style>${css}</style></head>
  <body><a class="skip" href="#main">Skip to dashboard</a><header class="bar"><div class="wrap bar-inner"><span class="brand"><span class="mark" aria-hidden="true">CW</span>CrewWard</span><span class="tag">Private snapshot</span></div></header>
  <main class="wrap" id="main"><div class="hero"><p class="kicker">MIDAS LAB · READ-ONLY TEST DRIVE</p><h1>What needs attention?</h1>
  <p class="intro">Two GitHub workflows, checked against their exact revision and attempt.</p>
  <p class="note">Captured ${esc(s.observedAt)}. This file will not refresh. Founder decisions and native agent sessions are not connected.</p>
  <p>Integration base: <code>${esc(s.base??'Unknown')}</code></p></div>
  <nav class="metrics" aria-label="Current base summary"><a href="#follow"><strong>${follow.length}</strong><span>Operator follow-ups</span></a>
  <a href="#visibility"><strong>${gaps.length}</strong><span>Visibility gaps</span></a><a href="#proof"><strong>${proven.length}</strong><span>Verified checks</span></a></nav>
  <section id="follow"><h2>Current base</h2><div class="grid">${[...latest.values()].map(card).join('')||'<p>No exact-head workflow receipts were collected. Earlier revisions cannot clear this base.</p>'}</div></section>
  <section id="visibility"><h2>Visibility gaps</h2><ul>${[...gaps.map(l=>l+': No current exact proof in this snapshot.'),...s.gaps].map(x=>'<li>'+esc(x)+'</li>').join('')||'<li>Both workflows visible at capture.</li>'}</ul></section>
  <section id="proof"><h2>Verified checks at the current base</h2><div class="grid">${proven.map(card).join('')||'<p>No current attempt passed all named proof checks.</p>'}</div></section>
  <section id="history"><h2>Earlier workflow evidence</h2><div class="grid">${s.rows.filter(r=>!r.current).map(card).join('')||'<p>No earlier examples included.</p>'}</div></section>
  </main><footer class="wrap">Private Midas Lab evidence. GitHub links require your existing access. No production, merge, or deployment decisions are made here.</footer></body></html>`;
}
