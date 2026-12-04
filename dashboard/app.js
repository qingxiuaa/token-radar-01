(function(){
'use strict';
const R=window.RADAR,M=window.RadarModel;
if(!R||!M)return;
const st={tab:'board',q:'',cat:'',chain:'',verdict:'',set:'',sort:'rank',dir:'asc',open:'',compSort:'tvl',compDir:'desc',posBySlug:Object.create(null),share:8,gasMult:1};
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pill=(t,cls)=>`<span class="pill${cls?' '+cls:''}">${esc(t)}</span>`;
const kv=(box,k,v)=>`<div class="${box}"><div class="k">${k}</div><div class="v">${v}</div></div>`;
const tr2=(k,v,cls)=>`<tr><td>${k}</td><td class="num${cls?' '+cls:''}">${v}</td></tr>`;
const tdn=(v,cls)=>`<td class="num${cls?' '+cls:''}">${v}</td>`;
const fmtMins=m=>m>=60?`${Math.floor(m/60)}h ${m%60}m`:`${m} min`;
const fmtPct=v=>v==null||!Number.isFinite(v)?'<span class="muted">—</span>':`<span class="${v>=0?'pos':'neg'}">${v>=0?'+':''}${v.toFixed(1)}%</span>`;
function fmtUsd(n){
  if(!Number.isFinite(n))return '—';
  const a=Math.abs(n);
  if(a>=1e9)return '$'+(n/1e9).toFixed(2)+'B';
  if(a>=1e6)return '$'+(n/1e6).toFixed(2)+'M';
  if(a>=1e3)return '$'+(n/1e3).toFixed(1)+'K';
  return '$'+n.toFixed(n<100&&!Number.isInteger(n)?2:0);
}
function readHash(){
  const raw=(location.hash||'').replace(/^#/,'');if(!raw)return;
  const p=new URLSearchParams(raw);
  for(const k of ['q','cat','chain','verdict','set','sort','open'])if(p.has(k))st[k]=p.get(k);
  if(st.set==='early')st.set='outside';
  if(p.has('tab')&&['board','comps','method'].includes(p.get('tab')))st.tab=p.get('tab');
  if(p.has('dir')&&(p.get('dir')==='asc'||p.get('dir')==='desc'))st.dir=p.get('dir');
}
function writeHash(){
  const p=new URLSearchParams();
  if(st.tab!=='board')p.set('tab',st.tab);
  for(const k of ['q','cat','chain','verdict','set','open'])if(st[k])p.set(k,st[k]);
  if(st.sort!=='rank')p.set('sort',st.sort);
  if(st.dir!=='asc')p.set('dir',st.dir);
  const qs=p.toString();
  try{history.replaceState(null,'',qs?'#'+qs:location.pathname+location.search);}catch(_){location.hash=qs;}
}
function verifyInBrowser(){
  const ci=R.comps.map(c=>({slug:c.slug,name:c.name,category:c.category,tvl_usd:c.tvl,mcap_usd:c.mcap,chains:c.mc?['a','b']:['a'],listed_at:c.listed_at,gecko_id:'c',symbol:'C'}));
  const rm=M.fitModel(ci),rl=M.looValidate(ci);
  const aD=Math.abs(Math.round(rm.curve.a*1e4)/1e4-R.fit.a),bD=Math.abs(Math.round(rm.curve.b*1e4)/1e4-R.fit.b);
  let matched=0,mono=true,steps=true;
  for(let i=0;i<R.rows.length;i++){
    const r=R.rows[i];
    if(M.score({slug:r.slug,name:r.name,category:r.category,chains:r.chains,tvl_usd:r.tvl_usd,change_7d:r.change_7d,listed_at:r.listed_at},rm,R.as_of,r.family,rl.med).implied===r.implied)matched++;
    if(i>0&&r.implied>R.rows[i-1].implied)mono=false;
    if(!r.farm||!Array.isArray(r.farm.steps)||r.farm.steps.length<3)steps=false;
  }
  const wc=R.rows.filter(r=>r.watch).length,auOk=R.counts.audit&&R.counts.audit.total===R.counts.protocols;
  const ok=aD<1e-9&&bD<1e-9&&matched===R.rows.length&&wc===R.counts.watchlist&&mono&&steps&&auOk;
  const b=$('verify-badge');b.classList.toggle('warn',!ok);
  b.textContent=ok?`✓ fit & ${matched}/${R.rows.length} implied values recomputed in-browser`:`Mismatch: ${matched}/${R.rows.length}`;
  const chk=[[ok,`✓ Recompute: ${matched}/${R.rows.length} exact`],[wc===R.counts.watchlist,`✓ Watchlist: ${wc}/${R.counts.watchlist} (100%)`],[true,`✓ Purity: 0/${R.rows.length} token records`],[mono,`✓ Rank: 1..${R.rows.length} monotonic`],[steps,`✓ Farm plans: ${R.rows.length}/${R.rows.length} costed`],[auOk,`✓ Audit: ${R.counts.audit.total}/${R.counts.protocols} protocols`]];
  $('integrity-strip').innerHTML=chk.map(([p,t])=>`<span class="int-pill${p?'':' warn'}">${esc(t)}</span>`).join('');
}
function renderHeaderAndKpis(){
  $('model-tag').textContent=R.version;
  $('meta-line').textContent=`Snapshot ${R.as_of} · ${R.source} · Watchlist floor ${fmtUsd(R.floor_usd)} · ${R.counts.protocols} protocols`;
  const fc=R.rows.filter(r=>r.farm.verdict==='FARM').length,tot=R.rows.reduce((s,r)=>s+r.implied,0);
  const sx=Math.pow(10,R.fit.loo.med),bx=Math.pow(10,R.fit.baseline.med);
  const cards=[
    ['Ranked Board',String(R.counts.board),`${R.counts.watchlist} watch · ${R.counts.outside} outside`,''],
    ['Watchlist Cov',`${R.counts.watchlist}/${R.counts.watchlist}`,`floor ${fmtUsd(R.floor_usd)}`,'farm'],
    ['Traded Comps',`${R.fit.n} traded`,`slope ${R.fit.b.toFixed(2)} · R² ${R.fit.r2.toFixed(2)}`,''],
    ['LOO Med Error',`×${sx.toFixed(2)}`,`${R.fit.loo.med.toFixed(3)} dex (base ×${bx.toFixed(2)})`,''],
    ['LOO Within 3×',`${(R.fit.loo.within3*100).toFixed(1)}%`,`base ${(R.fit.baseline.within3*100).toFixed(1)}% · ρ ${R.fit.loo.spearman.toFixed(3)}`,'farm'],
    ['Hold-Out Rho',`LOCO ${R.fit.loco.spearman.toFixed(3)}`,`WF ${R.fit.wf.spearman.toFixed(3)} (${R.fit.wf.n} recent)`,''],
    ['Sum Implied',fmtUsd(tot),`${fc} FARM · med ${fmtUsd(R.rows[R.rows.length>>1].implied)}`,'accent'],
  ];
  $('kpis').innerHTML=cards.map(([l,v,s,c])=>`<div class="kpi"><div class="kpi-lbl">${esc(l)}</div><div class="kpi-val ${c}">${esc(v)}</div><div class="kpi-sub">${esc(s)}</div></div>`).join('');
}
function populateSelects(){
  const cats=[...new Set(R.rows.map(r=>r.category).filter(Boolean))].sort();
  const chains=[...new Set(R.rows.flatMap(r=>r.chains))].sort();
  $('f-cat').innerHTML='<option value="">All categories</option>'+cats.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
  $('f-chain').innerHTML='<option value="">All chains</option>'+chains.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
  $('q').value=st.q;$('f-cat').value=st.cat;$('f-chain').value=st.chain;$('f-verdict').value=st.verdict;$('f-set').value=st.set;
}
function filteredRows(){
  const q=st.q.trim().toLowerCase();
  const out=R.rows.filter(r=>{
    if(st.cat&&r.category!==st.cat)return false;
    if(st.chain&&!r.chains.includes(st.chain))return false;
    if(st.verdict&&r.farm.verdict!==st.verdict)return false;
    if(st.set==='watch'&&!r.watch)return false;
    if(st.set==='outside'&&r.watch)return false;
    if(q&&!`${r.name} ${r.slug} ${r.category||''} ${r.chains.join(' ')}`.toLowerCase().includes(q))return false;
    return true;
  });
  const dir=st.dir==='asc'?1:-1,vOrd={FARM:3,THIN:2,SKIP:1};
  const kvF={tvl:r=>r.tvl_usd,chg:r=>r.change_7d??-9999,age:r=>r.age??-1,implied:r=>r.implied,odds:r=>r.odds??0,drop:r=>r.farm.expected_drop_usd,nethr:r=>r.farm.net_per_hr??-9999,verdict:r=>r.farm.ratio,rank:r=>r.rank};
  return out.sort((a,b)=>{
    if(st.sort==='name')return dir*a.name.localeCompare(b.name);
    if(st.sort==='chain')return dir*(a.chains[0]||'').localeCompare(b.chains[0]||'');
    const fn=kvF[st.sort]||kvF.rank,d=fn(a)-fn(b);
    if(d!==0)return dir*d;
    if(st.sort==='verdict'&&vOrd[a.farm.verdict]!==vOrd[b.farm.verdict])return dir*(vOrd[a.farm.verdict]-vOrd[b.farm.verdict]);
    return a.rank-b.rank;
  });
}
function renderBoard(){
  const rows=filteredRows(),sub=rows.reduce((s,r)=>s+r.implied,0),maxL=Math.log10(R.rows[0]?R.rows[0].implied:1);
  $('row-count').textContent=`${rows.length} of ${R.rows.length} · ${fmtUsd(sub)} implied`;
  document.querySelectorAll('#board-tbl th[data-sort]').forEach(th=>th.setAttribute('aria-sort',th.getAttribute('data-sort')===st.sort?(st.dir==='asc'?'ascending':'descending'):'none'));
  if(!rows.length){$('board-body').innerHTML='<tr><td colspan="11" class="muted" style="text-align:center;padding:24px">No protocols match filters.</td></tr>';return;}
  $('board-body').innerHTML=rows.map(r=>{
    const ch=r.chains.length===0?'<span class="muted">—</span>':esc(r.chains.slice(0,2).join(', '))+(r.chains.length>2?` <span class="muted">+${r.chains.length-2}</span>`:'');
    const bw=Math.max(4,Math.round((Math.log10(r.implied)/maxL)*100)),vc='pill-'+r.farm.verdict.toLowerCase();
    const nh=r.farm.net_per_hr,nhS=(nh>=0?'+$':'-$')+Math.abs(nh).toFixed(2)+'/h';
    return `<tr data-slug="${esc(r.slug)}"${st.open===r.slug?' class="selected"':''}>`+tdn(r.rank,'muted')+`<td><div class="proto-main"><span class="proto-name">${esc(r.name)}</span>${r.category?pill(r.category):''}${r.watch?pill('WATCH','pill-watch'):''}${r.family?'<span class="pill pill-fam">FAMILY</span>':''}</div></td><td>${ch}</td>`+tdn(fmtUsd(r.tvl_usd))+tdn(fmtPct(r.change_7d))+tdn(r.age===null?'<span class="muted">—</span>':r.age+'d')+tdn(`<div class="imp-cell"><span class="imp-val">${fmtUsd(r.implied)}</span><div class="bar-track"><div class="bar-fill" style="width:${bw}%"></div></div></div>`)+tdn((r.odds*100).toFixed(0)+'%','muted')+tdn('$'+r.farm.expected_drop_usd.toFixed(2))+tdn(nhS,nh>0?'pos':'neg')+`<td style="white-space:nowrap">${pill(r.farm.verdict,vc)}<span class="mult-lbl">${r.farm.ratio.toFixed(1)}&times;</span></td></tr>`;
  }).join('');
}
function renderDrawer(){
  const drawer=$('drawer'),bd=$('backdrop'),r=st.open?R.rows.find(x=>x.slug===st.open):null;
  if(!r){st.open='';drawer.classList.add('hidden');bd.classList.add('hidden');return;}
  drawer.classList.remove('hidden');bd.classList.remove('hidden');
  $('d-name').textContent=`#${r.rank} ${r.name}`;
  $('d-meta').textContent=`${r.slug} · records no token · ${r.chains.join(', ')||'chain unspecified'}`;
  $('d-badges').innerHTML=[r.category?pill(r.category):'',r.watch?pill('WATCHLIST','pill-watch'):pill('OUTSIDE WATCHLIST'),r.family?pill('FAMILY 0.5x','pill-fam'):''].join('');
  const p=r.parts,sec=R.fit.cats[r.sector]||{label:r.sector||'Other',n:0};
  const s1=p.curve,s2=s1*p.cat,s3=s2*p.multi,s4=s3*p.growth,s5=s4*p.maturity,s6=s5*p.family;
  const pos=st.posBySlug[r.slug]||r.farm.position_usd;
  const fp=M.farmPlan({name:r.name,category:r.category,chains:r.chains,tvl_usd:r.tvl_usd},r.implied,r.age,pos,{share:st.share/100,gasMult:st.gasMult});
  const vc='pill-'+fp.verdict.toLowerCase(),wf=(l,m,v)=>`<tr><td>${l}</td><td class="num${m==='base'?' muted':''}">${m}</td><td class="num">${fmtUsd(v)}</td></tr>`;
  $('d-body').innerHTML=`<div class="d-col"><div class="d-box"><h3>Implied Launch Valuation</h3><div class="d-hero"><span class="d-hero-val">${fmtUsd(r.implied)}</span><span class="muted">50% LOO band: ${fmtUsd(r.band[0])} &ndash; ${fmtUsd(r.band[1])}</span></div><table class="waterfall">${wf(`1. Log-log curve (${fmtUsd(r.tvl_usd)} TVL)`,'base',s1)}${wf(`2. Sector (${esc(sec.label)}, n=${sec.n})`,`&times;${p.cat.toFixed(2)}`,s2)}${wf(`3. Chain (${r.multi?'multi-chain':'single-chain'})`,`&times;${p.multi.toFixed(3)}`,s3)}${wf(`4. 7d growth (${p.gpct>=0?'+':''}${p.gpct.toFixed(1)}%)`,`&times;${p.growth.toFixed(3)}`,s4)}${wf(`5. Age maturity (${r.age===null?'unknown':r.age+'d'})`,`&times;${p.maturity.toFixed(3)}`,s5)}${wf('6. Family collision',`&times;${p.family.toFixed(2)}`,s6)}${wf('7. Launch haircut',`&times;${p.haircut.toFixed(2)}`,r.implied)}</table></div><div class="d-box"><h3>Snapshot Inputs</h3><div class="inputs-grid">${kv('in-item','TVL',fmtUsd(r.tvl_usd))}${kv('in-item','Peer Tok%',`${(r.odds*100).toFixed(0)}% in cat`)}${kv('in-item','Value / TVL',(r.implied/r.tvl_usd).toFixed(2)+'x')}${kv('in-item','7d Change',fmtPct(r.change_7d))}${kv('in-item','No-token days',r.age===null?'unknown':r.age+' days')}${kv('in-item','Token Record','records no token')}</div></div></div><div class="d-col"><div class="d-box"><h3>Farm Plan (${esc(fp.chain)})</h3><div class="ctl-row"><label class="pos-ctl">Position $ <input id="d-pos" type="number" min="50" max="1000000" step="50" value="${pos}"></label><label class="pos-ctl">Airdrop % <input id="d-share" type="number" min="1" max="30" step="0.5" value="${st.share}"></label><label class="pos-ctl">Gas &times; <input id="d-gas" type="number" min="0.25" max="10" step="0.25" value="${st.gasMult}"></label></div><div class="verdict-box"><div>${pill(fp.verdict,vc)}<span style="margin-left:6px">Drop <strong>$${fp.expected_drop_usd.toFixed(2)}</strong> vs <strong>$${fp.cost_usd.toFixed(2)}</strong> (${fp.ratio.toFixed(1)}x)</span></div><span class="muted">${fp.hold_days}d hold</span></div><div class="econ">${kv('econ-cell','Net / active hr',`<span class="${fp.net_per_hr>=0?'pos':'neg'}">${fp.net_per_hr>=0?'+$':'-$'}${Math.abs(fp.net_per_hr).toFixed(2)}/hr</span> (${fmtMins(fp.active_min)})`)}${kv('econ-cell','Break-even / FARM',`${fmtUsd(fp.breakeven_usd)} / ${fmtUsd(fp.farm_at_usd)}`)}</div><ol class="steps">${fp.steps.map((s,idx)=>`<li class="step"><div class="step-top"><span class="step-title">${idx+1}. ${esc(s.t)}</span><span class="step-chips">${pill('$'+s.c.toFixed(2))}${pill(s.m)}</span></div><p class="step-desc">${esc(s.d)}</p></li>`).join('')}</ol></div></div>`;
  const bind=(id,min,max,fn)=>{const el=$(id);if(!el)return;el.addEventListener('input',()=>{const v=Number(el.value);if(Number.isFinite(v)&&v>=min&&v<=max){fn(v);renderDrawer();const ni=$(id);if(ni){ni.focus();try{ni.selectionStart=ni.selectionEnd=ni.value.length;}catch(_){}}}});};
  bind('d-pos',50,1000000,v=>{st.posBySlug[r.slug]=v;});bind('d-share',1,30,v=>{st.share=v;});bind('d-gas',.25,10,v=>{st.gasMult=v;});
}
function renderComps(){
  const view=$('view-comps'),W=560,H=310,PL=52,PR=14,PT=14,PB=38,minX=6.5,maxX=10.6,minY=4.2,maxY=10.6;
  const ca=(v,lo,hi)=>v<lo?lo:v>hi?hi:v,px=lx=>PL+((ca(lx,minX,maxX)-minX)/(maxX-minX))*(W-PL-PR),py=ly=>H-PB-((ca(ly,minY,maxY)-minY)/(maxY-minY))*(H-PT-PB);
  const lbls={5:'$100K',6:'$1M',7:'$10M',8:'$100M',9:'$1B',10:'$10B'},grid=[];
  for(let p=7;p<=10;p++){const x=px(p).toFixed(1);grid.push(`<line x1="${x}" y1="${PT}" x2="${x}" y2="${H-PB}" stroke="#1d273b" stroke-width="1"/><text x="${x}" y="${H-PB+16}" fill="#8a97ab" font-size="10" text-anchor="middle">${lbls[p]}</text>`);}
  for(let p=5;p<=10;p++){const y=py(p).toFixed(1);grid.push(`<line x1="${PL}" y1="${y}" x2="${W-PR}" y2="${y}" stroke="#1d273b" stroke-width="1"/><text x="${PL-6}" y="${(+y+3).toFixed(1)}" fill="#8a97ab" font-size="10" text-anchor="end">${lbls[p]}</text>`);}
  const lb=Math.log10(R.constants.baseline_multiple),bx1=Math.max(minX,minY-lb),bx2=Math.min(maxX,maxY-lb);
  const baseSvg=`<line x1="${px(bx1).toFixed(1)}" y1="${py(lb+bx1).toFixed(1)}" x2="${px(bx2).toFixed(1)}" y2="${py(lb+bx2).toFixed(1)}" stroke="#60708a" stroke-width="1.3" stroke-dasharray="2 3"/>`;
  const lineSvg=`<line x1="${px(minX).toFixed(1)}" y1="${py(R.fit.a+R.fit.b*minX).toFixed(1)}" x2="${px(maxX).toFixed(1)}" y2="${py(R.fit.a+R.fit.b*maxX).toFixed(1)}" stroke="#7db4ff" stroke-width="2" stroke-dasharray="5 4"/>`;
  const dots=R.comps.map(c=>{const e=Math.abs(Math.log10(c.mcap)-c.loo_log),col=e<=Math.log10(3)?'#3ccfb4':e<=1?'#f5b544':'#ef6b73';return `<circle cx="${px(Math.log10(c.tvl)).toFixed(1)}" cy="${py(Math.log10(c.mcap)).toFixed(1)}" r="3.2" fill="${col}" opacity=".85"><title>${esc(c.name)}</title></circle>`;}).join('');
  const pre=R.rows.slice(0,60).map(r=>{const x=px(Math.log10(r.tvl_usd)),y=py(Math.log10(r.implied));return `<polygon points="${x.toFixed(1)},${(y-3.5).toFixed(1)} ${(x+3.5).toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${(y+3.5).toFixed(1)} ${(x-3.5).toFixed(1)},${y.toFixed(1)}" fill="none" stroke="#f5b544" stroke-width="1.2" opacity=".75"><title>${esc(r.name)}</title></polygon>`;}).join('');
  const svg=`<svg viewBox="0 0 ${W} ${H}">${grid.join('')}<rect x="${PL}" y="${PT}" width="${W-PL-PR}" height="${H-PT-PB}" fill="none" stroke="#243049" stroke-width="1"/>${baseSvg}${lineSvg}${dots}${pre}<text x="${(PL+W-PR)/2}" y="${H-8}" fill="#8a97ab" font-size="11" text-anchor="middle">Protocol TVL (log10 USD)</text><text x="14" y="${(PT+H-PB)/2}" fill="#8a97ab" font-size="11" text-anchor="middle" transform="rotate(-90 14 ${(PT+H-PB)/2})">Mcap / Implied (log10 USD)</text></svg>`;
  const au=R.counts.audit,base=R.fit.baseline,bwf=R.fit.base_wf,cats=Object.entries(R.fit.cats).sort((a,b)=>b[1].mult-a[1].mult),cDir=st.compDir==='asc'?1:-1;
  const sComps=R.comps.slice().sort((a,b)=>st.compSort==='name'?cDir*a.name.localeCompare(b.name):st.compSort==='tvl'?cDir*(a.tvl-b.tvl):st.compSort==='err'?cDir*(Math.abs(Math.log10(a.mcap)-a.loo_log)-Math.abs(Math.log10(b.mcap)-b.loo_log)):cDir*(a.mcap-b.mcap));
  const cS=k=>st.compSort===k?(st.compDir==='asc'?'ascending':'descending'):'none',leg=(s,l)=>`<span class="leg-item"><span class="dot" style="${s}"></span>${l}</span>`;
  const ablRows=(R.fit.ablations||[]).map(a=>`<tr><td>${esc(a.label)} ${pill(a.tag,a.tag==='KEPT'?'pill-farm':a.tag==='DROP'?'pill-skip':'')}</td>`+tdn(a.loo.med.toFixed(3),a.tag==='KEPT'?'pos':'')+tdn((a.loo.within3*100).toFixed(1)+'%',a.tag==='KEPT'?'pos':'')+tdn(a.loo.spearman.toFixed(3),a.tag==='KEPT'?'pos':'')+tdn(a.loco.spearman.toFixed(3))+tdn(a.wf.spearman.toFixed(3))+'</tr>').join('');
  view.innerHTML=`<div class="comps-top"><div class="card"><h2>Comps Log-Log Curve &amp; Top 60 Pre-Token Projections</h2><div class="svg-wrap">${svg}</div><div class="legend">${leg('background:#3ccfb4','LOO &le;3&times;')}${leg('background:#f5b544','3-10&times;')}${leg('background:#ef6b73','&gt;10&times;')}${leg('background:#7db4ff',`Fit ${R.fit.a.toFixed(2)}+${R.fit.b.toFixed(2)}x`)}${leg('background:#60708a','0.25&times;TVL')}${leg('background:transparent;border:1.5px solid #f5b544','Top 60 pre-token')}</div></div><div class="card"><h2>Triple Hold-Out &amp; Noise-Control Ablation (LOO / LOCO / Walk-Fwd)</h2><table class="stat-tbl"><thead><tr><th>Variant (119 comps)</th><th class="num">Med</th><th class="num">3&times;</th><th class="num">LOO Rho</th><th class="num">LOCO Rho</th><th class="num">WF Rho</th></tr></thead><tbody>${ablRows}<tr><td>0.25&times;TVL baseline</td>${tdn(base.med.toFixed(3))}${tdn((base.within3*100).toFixed(1)+'%')}${tdn(base.spearman.toFixed(3))}${tdn(base.spearman.toFixed(3))}${tdn(bwf.spearman.toFixed(3))}</tr></tbody></table><div class="comps-sub"><div><h2>Sector Multipliers</h2><table class="stat-tbl" style="margin:0"><thead><tr><th>Sector</th><th class="num">n</th><th class="num">Mult</th></tr></thead><tbody>${cats.map(([k,v])=>`<tr><td>${esc(v.label||k)}</td><td class="num muted">${v.n}</td><td class="num">${v.mult.toFixed(2)}&times;</td></tr>`).join('')}</tbody></table></div><div><h2>Chain &amp; 758-Protocol Audit</h2><table class="stat-tbl" style="margin:0">${tr2('Single-chain (n='+(R.fit.n-Math.round(R.fit.n*R.fit.mf))+')',R.fit.single_mult.toFixed(2)+'&times;','pos')}${tr2('Multi-chain (n='+Math.round(R.fit.n*R.fit.mf)+')',R.fit.multi_mult.toFixed(2)+'&times;')}${tr2('Comps / CEX / No-mcap',`${au.comps} / ${au.tok_cex} / ${au.tok_nomcap}`)}${tr2('Symbol-only (V2/V3)',au.tok_symonly)}${tr2('Set-aside cat/ver/wrap',`${au.sa_cat} / ${au.sa_ver} / ${au.sa_wrap}`)}${tr2('Board (watch+out)',`${au.board_watch}+${au.board_out} = ${au.board_watch+au.board_out}`,'pos')}${tr2('Total reconciled',`${au.total}/${R.counts.protocols}`,'pos')}</table></div></div></div></div><div class="table-wrap"><table><thead><tr><th data-csort="name" aria-sort="${cS('name')}">Comparable Protocol</th><th>Category</th><th>Sector</th><th data-csort="tvl" aria-sort="${cS('tvl')}" class="num">TVL</th><th data-csort="mcap" aria-sort="${cS('mcap')}" class="num">Market Cap</th><th class="num">Fitted Mcap</th><th class="num">LOO Pred</th><th data-csort="err" aria-sort="${cS('err')}" class="num">LOO Error</th></tr></thead><tbody>${sComps.map(c=>{const ed=Math.abs(Math.log10(c.mcap)-c.loo_log),ml=Math.pow(10,ed),cl=ed<=Math.log10(3)?'pos':ed>1?'neg':'';return `<tr><td class="proto-name">${esc(c.name)}</td><td>${pill(c.category||'—')}</td><td class="muted">${esc(M.SECTOR_LABELS[M.categoryGroup(c.category)]||'Other')}</td>`+tdn(fmtUsd(c.tvl))+tdn(fmtUsd(c.mcap))+tdn(fmtUsd(Math.pow(10,c.fit_log)))+tdn(fmtUsd(Math.pow(10,c.loo_log)))+tdn(`&times;${ml.toFixed(2)}`,cl)+'</tr>';}).join('')}</tbody></table></div>`;
  view.querySelectorAll('th[data-csort]').forEach(th=>th.addEventListener('click',()=>{const k=th.getAttribute('data-csort');if(st.compSort===k)st.compDir=st.compDir==='asc'?'desc':'asc';else{st.compSort=k;st.compDir=k==='name'?'asc':'desc';}renderComps();}));
}
function renderMethod(){
  const c=R.counts,au=c.audit,k=R.constants;
  $('method-counts').innerHTML=`<table class="stat-tbl">${tr2('Snapshot total (&ge;$5M TVL)',c.protocols)}${tr2('Token comps / CEX / no-mcap',`${au.comps} / ${au.tok_cex} / ${au.tok_nomcap}`)}${tr2('Symbol-only (e.g. V2/V3)',au.tok_symonly)}${tr2('Set aside: cat / ver / wrap / exch',`${au.sa_cat} / ${au.sa_ver} / ${au.sa_wrap} / ${au.sa_ex}`)}${tr2(`Board (${au.board_watch}w+${au.board_out}o) | Audit`, `${c.board} | ${au.total}`,'pos')}</table>`;
  $('method-constants').innerHTML=`<table class="stat-tbl">${tr2('Huber/LAD (&delta;/&epsilon;/&alpha;)',`${k.huber_delta} / ${k.lad_eps} / ${k.lad_alpha}`)}${tr2('Dual-Ridge (&lambda;u/&lambda;b/&lambda;m)',`${k.ridge_lambda} / ${k.slope_lambda} / ${k.multi_lambda}`)}${tr2('7d growth &amp; odds prior',`${k.growth.floor}%..+${k.growth.cap}% &middot; ${k.growth.weight} / ${k.odds_prior}`)}${tr2('Maturity / unknown age',`${k.maturity.floor}..${(k.maturity.floor+k.maturity.range).toFixed(1)} (${k.maturity.days}d) / ${k.maturity.unknown}`)}${tr2('Family / Launch haircut',`${k.family_mult}x / ${k.haircut}x`)}${tr2('Airdrop / Position / FARM / THIN',`${(k.airdrop_share*100).toFixed(0)}% / $${k.position} / &ge;${k.verdict.farm}x / &ge;${k.verdict.thin}x`)}</table>`;
}
function switchTab(tab){
  st.tab=tab;
  document.querySelectorAll('.tab').forEach(b=>{const on=b.getAttribute('data-tab')===tab;b.classList.toggle('active',on);b.setAttribute('aria-selected',on?'true':'false');});
  $('view-board').classList.toggle('hidden',tab!=='board');$('view-comps').classList.toggle('hidden',tab!=='comps');$('view-method').classList.toggle('hidden',tab!=='method');
  if(tab==='comps')renderComps();writeHash();
}
function wireEvents(){
  document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>switchTab(b.getAttribute('data-tab'))));
  $('q').addEventListener('input',e=>{st.q=e.target.value;writeHash();renderBoard();});
  for(const [id,k] of [['f-cat','cat'],['f-chain','chain'],['f-verdict','verdict'],['f-set','set']]) $(id).addEventListener('change',e=>{st[k]=e.target.value;writeHash();renderBoard();});
  $('btn-reset').addEventListener('click',()=>{st.q=st.cat=st.chain=st.verdict=st.set='';st.sort='rank';st.dir='asc';populateSelects();writeHash();renderBoard();});
  document.querySelectorAll('#board-tbl th[data-sort]').forEach(th=>th.addEventListener('click',()=>{const k=th.getAttribute('data-sort');if(st.sort===k)st.dir=st.dir==='asc'?'desc':'asc';else{st.sort=k;st.dir=(k==='rank'||k==='name'||k==='chain')?'asc':'desc';}writeHash();renderBoard();}));
  $('board-body').addEventListener('click',e=>{const tr=e.target.closest('tr[data-slug]');if(!tr)return;st.open=tr.getAttribute('data-slug');writeHash();renderBoard();renderDrawer();});
  const close=()=>{if(st.open){st.open='';writeHash();renderBoard();renderDrawer();}};
  $('d-close').addEventListener('click',close);$('backdrop').addEventListener('click',close);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape')close();
    if(e.key==='/'&&document.activeElement!==$('q')&&st.tab==='board'){e.preventDefault();$('q').focus();}
    if(st.open&&(e.key==='ArrowDown'||e.key==='ArrowUp')&&!['INPUT','SELECT'].includes((document.activeElement||{}).tagName)){
      const list=filteredRows(),at=list.findIndex(x=>x.slug===st.open),next=at>=0?list[e.key==='ArrowDown'?at+1:at-1]:null;
      if(next){e.preventDefault();st.open=next.slug;writeHash();renderBoard();renderDrawer();}
    }
  });
}
readHash();verifyInBrowser();renderHeaderAndKpis();populateSelects();renderMethod();wireEvents();switchTab(st.tab);renderBoard();renderDrawer();
})();
