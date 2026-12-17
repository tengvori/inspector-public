// Builds the offline interactive before/after gallery (one self-contained index.html next to before/ and after/):
// filter by screen, state, device, theme and language; compare side by side or with a slider; motion videos and the
// manifest numbers (overflow, page errors) shown with each picture. No external resources.
//   node scripts/design-b/gallery-page.mjs <dir with before/ and after/> [motion dir relative to it]
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DIR = resolve(process.argv[2] ?? '.'); const MOTION = process.argv[3] ?? '../12_MOTION';
const load = (k) => { const f = join(DIR, k, 'shots.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { shots: [] }; };
const before = load('before'), after = load('after');
const key = (x) => `${x.screen}|${x.state}|${x.vw}|${x.theme}|${x.lang}`;
const b = new Map(before.shots.map((x) => [key(x), x]));
const rows = after.shots.map((a) => ({ ...a, before: b.get(key(a)) ?? null }));
const videos = existsSync(join(DIR, MOTION)) ? readdirSync(join(DIR, MOTION)).filter((f) => f.endsWith('.webm')) : [];
const data = JSON.stringify({ rows, videos: videos.map((v) => `${MOTION}/${v}`), states: after.states, at: after.at, beforeAt: before.at }).replace(/</g, '\\u003c');

writeFileSync(join(DIR, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tengvori Design B · B1 gallery</title>
<style>
:root{--bg:#f6f6f4;--card:#fff;--ink:#111214;--t2:#5c5f67;--line:#e4e4e0;--acc:#2b59ff;--ok:#0e6b3c;--bad:#b8262c}
@media (prefers-color-scheme:dark){:root{--bg:#0f1012;--card:#17181c;--ink:#f1f2f4;--t2:#8d919a;--line:#2a2c31;--acc:#7c9bff;--ok:#4cc38a;--bad:#ff6b6b}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink)}
header{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(6px);border-bottom:1px solid var(--line);padding:14px 20px}
h1{margin:0 0 4px;font-size:18px;letter-spacing:-.01em}.sub{color:var(--t2);font-size:12.5px;margin:0 0 10px}
.bar{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center}.grp{display:flex;gap:4px;flex-wrap:wrap;align-items:center}.grp b{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--t2);margin-right:4px}
button{font:inherit;font-size:12.5px;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer}button[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
main{padding:20px;display:grid;gap:22px}.item{background:var(--card);border-radius:16px;padding:14px;box-shadow:0 0 0 1px var(--line)}
.item h2{font-size:14px;margin:0 0 10px;display:flex;gap:10px;flex-wrap:wrap;align-items:baseline}.tag{font-size:11.5px;color:var(--t2);font-weight:500}.warn{color:var(--bad)}.good{color:var(--ok)}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start}.pair.phone{grid-template-columns:repeat(2,minmax(0,390px))}
figure{margin:0}figcaption{font-size:11.5px;color:var(--t2);margin-bottom:4px;text-transform:uppercase;letter-spacing:.06em}
img{max-width:100%;display:block;border-radius:10px;box-shadow:0 0 0 1px var(--line);background:var(--bg)}
.none{display:grid;place-items:center;min-height:120px;border:1px dashed var(--line);border-radius:10px;color:var(--t2);font-size:12.5px;padding:12px;text-align:center}
.slider{position:relative;overflow:hidden;border-radius:10px;box-shadow:0 0 0 1px var(--line);max-width:100%}.slider img{box-shadow:none;border-radius:0}.slider .top{position:absolute;inset:0;overflow:hidden;border-right:2px solid var(--acc)}.slider .top img{max-width:none}
.slider input{width:100%;margin-top:6px}.videos{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}video{width:100%;border-radius:10px;background:#000}
.count{font-size:12.5px;color:var(--t2)}
@media (max-width:760px){.pair,.pair.phone{grid-template-columns:1fr}}
</style></head><body>
<header><h1>Tengvori · Design B, batch B1 — before / after</h1>
<p class="sub">Synthetic demo only (scenario.mjs). Before = pre-Design-B commit f0612b1 (its report screen is the printable document). After = current tree. Pictures are taken with reduced motion; normal motion is in the videos.</p>
<div class="bar" id="bar"></div></header>
<main><section class="item" id="motion" hidden><h2>Normal motion (recorded, headless Chromium)</h2><div class="videos" id="vids"></div></section><p class="count" id="count"></p><div id="list" style="display:grid;gap:22px"></div></main>
<script>
const D=${data};
const order=['report','inspection','findings','compare','export'];const dims={screen:[...new Set(D.rows.map(r=>r.screen))].sort((a,b)=>order.indexOf(a)-order.indexOf(b)),state:['all',...new Set(D.rows.map(r=>r.state))],vw:['desktop','phone'],theme:['light','dark'],lang:['en','mn'],mode:['side by side','slider','after only']};
const st={screen:dims.screen[0],state:'all',vw:'desktop',theme:'light',lang:'en',mode:'side by side'};
try{Object.assign(st,JSON.parse(localStorage.getItem('tvg')||'{}'))}catch{}
const bar=document.getElementById('bar');
for(const [k,vals] of Object.entries(dims)){const g=document.createElement('div');g.className='grp';g.innerHTML='<b>'+k+'</b>';for(const v of vals){const b=document.createElement('button');b.textContent=v;b.dataset.k=k;b.dataset.v=v;b.onclick=()=>{st[k]=v;try{localStorage.setItem('tvg',JSON.stringify(st))}catch{};render()};g.append(b)}bar.append(g)}
if(D.videos.length){document.getElementById('motion').hidden=false;document.getElementById('vids').innerHTML=D.videos.map(v=>'<figure><figcaption>'+v.split('/').pop()+'</figcaption><video controls muted loop playsinline src="'+v+'"></video></figure>').join('')}
const shot=(dir,x)=>x?'<img loading="lazy" src="'+dir+'/'+x.file+'" alt="'+dir+' '+x.file+'">':'<div class="none">No matching picture: this state or interaction does not exist on the earlier screens.</div>';
const meta=x=>x?' <span class="tag">HTTP '+x.status+(x.overflowPx>0?' · <span class=warn>sideways overflow '+x.overflowPx+'px</span>':'')+(x.errors&&x.errors.length?' · <span class=warn>'+x.errors.length+' console error(s)</span>':'')+'</span>':'';
function render(){
 const okStates=new Set(D.rows.filter(r=>r.screen===st.screen).map(r=>r.state));if(st.state!=='all'&&!okStates.has(st.state))st.state='all';
 for(const b of bar.querySelectorAll('button')){b.setAttribute('aria-pressed',String(st[b.dataset.k]===b.dataset.v));if(b.dataset.k==='state')b.hidden=b.dataset.v!=='all'&&!okStates.has(b.dataset.v)}
 const rows=D.rows.filter(r=>r.screen===st.screen&&(st.state==='all'||r.state===st.state)&&r.vw===st.vw&&r.theme===st.theme&&r.lang===st.lang);
 document.getElementById('count').textContent=rows.length+' picture(s)';
 document.getElementById('list').innerHTML=rows.map((r,i)=>{
  const head='<h2>'+r.screen+' · '+r.state+(r.interaction?' <span class=tag>interaction: '+r.interaction+'</span>':'')+'<span class=tag>'+r.path+'</span></h2>';
  if(st.mode==='after only')return '<section class=item>'+head+'<figure><figcaption>after'+meta(r)+'</figcaption>'+shot('after',r)+'</figure></section>';
  if(st.mode==='slider'&&r.before)return '<section class=item>'+head+'<div class=slider id=s'+i+'>'+shot('after',r)+'<div class=top style="width:50%">'+shot('before',r.before)+'</div></div><input type=range min=0 max=100 value=50 aria-label="before / after" oninput="const t=document.querySelector(\\'#s'+i+' .top\\');t.style.width=this.value+\\'%\\';t.firstElementChild.style.width=document.querySelector(\\'#s'+i+'\\').offsetWidth+\\'px\\'"><p class=tag>left: before · right: after</p></section>';
  return '<section class=item>'+head+'<div class="pair '+(r.vw==='phone'?'phone':'')+'"><figure><figcaption>before'+meta(r.before)+'</figcaption>'+shot('before',r.before)+'</figure><figure><figcaption>after'+meta(r)+'</figcaption>'+shot('after',r)+'</figure></div></section>';
 }).join('');
 for(const s of document.querySelectorAll('.slider')){const t=s.querySelector('.top img');if(t)t.style.width=s.offsetWidth+'px'}
}
render();
</script></body></html>`);
console.log(`gallery: ${rows.length} after pictures, ${rows.filter((r) => r.before).length} with a matching before, ${videos.length} video(s) -> ${join(DIR, 'index.html')}`);
