(function () {
  'use strict';

  const R = window.RADAR, M = window.RadarModel;
  if (!R || !M) return;

  const state = {
    tab: 'board', q: '', cat: '', chain: '', verdict: '', set: '',
    sort: 'rank', dir: 'asc', open: '', compSort: 'tvl', compDir: 'desc',
    posBySlug: Object.create(null), share: 8, gasMult: 1,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function fmtUsd(n) {
    if (!Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(n < 100 && !Number.isInteger(n) ? 2 : 0);
  }

  function fmtMins(m) {
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`;
  }

  function fmtPct(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '<span class="muted">—</span>';
    return `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${v.toFixed(1)}%</span>`;
  }

  function readHash() {
    const raw = (location.hash || '').replace(/^#/, '');
    if (!raw) return;
    const p = new URLSearchParams(raw);
    for (const k of ['q', 'cat', 'chain', 'verdict', 'set', 'sort', 'open']) if (p.has(k)) state[k] = p.get(k);
    if (state.set === 'early') state.set = 'outside';
    if (p.has('tab') && ['board', 'comps', 'method'].includes(p.get('tab'))) state.tab = p.get('tab');
    if (p.has('dir') && (p.get('dir') === 'asc' || p.get('dir') === 'desc')) state.dir = p.get('dir');
  }

  function writeHash() {
    const p = new URLSearchParams();
    if (state.tab !== 'board') p.set('tab', state.tab);
    for (const k of ['q', 'cat', 'chain', 'verdict', 'set', 'open']) if (state[k]) p.set(k, state[k]);
    if (state.sort !== 'rank') p.set('sort', state.sort);
    if (state.dir !== 'asc') p.set('dir', state.dir);
    const qs = p.toString();
    try { history.replaceState(null, '', qs ? '#' + qs : location.pathname + location.search); }
    catch (_) { location.hash = qs; }
  }

  function verifyInBrowser() {
    const compInputs = R.comps.map((c) => ({
      slug: c.slug, name: c.name, category: c.category, tvl_usd: c.tvl, mcap_usd: c.mcap, gecko_id: 'c', symbol: 'C',
    }));
    const reModel = M.fitModel(compInputs);
    const reLoo = M.looValidate(compInputs);
    const aDiff = Math.abs(Math.round(reModel.curve.a * 1e4) / 1e4 - R.fit.a);
    const bDiff = Math.abs(Math.round(reModel.curve.b * 1e4) / 1e4 - R.fit.b);
    let matched = 0;
    for (const row of R.rows) {
      const sc = M.score({ slug: row.slug, name: row.name, category: row.category, chains: row.chains, tvl_usd: row.tvl_usd, change_7d: row.change_7d, listed_at: row.listed_at }, reModel, R.as_of, row.family, reLoo.med);
      if (sc.implied === row.implied) matched++;
    }
    const ok = aDiff < 1e-9 && bDiff < 1e-9 && matched === R.rows.length;
    const badge = $('verify-badge');
    badge.classList.toggle('warn', !ok);
    badge.textContent = ok
      ? `✓ fit and ${matched}/${R.rows.length} implied values recomputed in-browser by model.js`
      : `Mismatch: ${matched}/${R.rows.length} matched`;
  }

  function renderHeaderAndKpis() {
    $('model-tag').textContent = R.version;
    $('meta-line').textContent = `Snapshot ${R.as_of} · ${R.source} · Watchlist floor ${fmtUsd(R.floor_usd)} · ${R.counts.protocols} protocols`;
    const farmCount = R.rows.filter((r) => r.farm.verdict === 'FARM').length;
    const totalImplied = R.rows.reduce((s, r) => s + r.implied, 0);
    const spreadX = Math.pow(10, R.fit.loo.med), baseX = Math.pow(10, R.fit.baseline.med);
    const cards = [
      ['Ranked Board', String(R.counts.board), `${R.counts.watchlist} watch · ${R.counts.outside} outside`, ''],
      ['Watchlist Cov', `${R.counts.watchlist}/${R.counts.watchlist}`, `floor ${fmtUsd(R.floor_usd)}`, 'farm'],
      ['Traded Comps', `${R.fit.n} traded`, `off-board · slope ${R.fit.b.toFixed(2)} · R² ${R.fit.r2.toFixed(2)}`, ''],
      ['LOO Med Error', `×${spreadX.toFixed(2)}`, `${R.fit.loo.med.toFixed(3)} dex (base ×${baseX.toFixed(2)})`, ''],
      ['LOO Within 3×', `${(R.fit.loo.within3 * 100).toFixed(1)}%`, `base ${(R.fit.baseline.within3 * 100).toFixed(1)}%`, 'farm'],
      ['FARM Verdicts', String(farmCount), `at $${R.constants.position} default pos`, 'farm'],
      ['Sum Implied', fmtUsd(totalImplied), `median ${fmtUsd(R.rows[R.rows.length >> 1].implied)}`, 'accent'],
    ];
    $('kpis').innerHTML = cards.map(([l, v, s, c]) => `<div class="kpi"><div class="kpi-lbl">${esc(l)}</div><div class="kpi-val ${c}">${esc(v)}</div><div class="kpi-sub">${esc(s)}</div></div>`).join('');
  }

  function populateSelects() {
    const cats = [...new Set(R.rows.map((r) => r.category).filter(Boolean))].sort();
    const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
    $('f-cat').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    $('q').value = state.q; $('f-cat').value = state.cat; $('f-chain').value = state.chain;
    $('f-verdict').value = state.verdict; $('f-set').value = state.set;
  }

  function filteredRows() {
    const q = state.q.trim().toLowerCase();
    const out = R.rows.filter((r) => {
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && !r.chains.includes(state.chain)) return false;
      if (state.verdict && r.farm.verdict !== state.verdict) return false;
      if (state.set === 'watch' && !r.watch) return false;
      if (state.set === 'outside' && r.watch) return false;
      if (q && !`${r.name} ${r.slug} ${r.category || ''} ${r.chains.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = state.dir === 'asc' ? 1 : -1, vOrd = { FARM: 3, THIN: 2, SKIP: 1 };
    const keyVal = {
      tvl: (r) => r.tvl_usd, chg: (r) => r.change_7d ?? -9999, age: (r) => r.age ?? -1,
      implied: (r) => r.implied, ratio: (r) => r.implied / r.tvl_usd, drop: (r) => r.farm.expected_drop_usd,
      verdict: (r) => r.farm.ratio, rank: (r) => r.rank,
    };
    return out.sort((a, b) => {
      if (state.sort === 'name') return dir * a.name.localeCompare(b.name);
      if (state.sort === 'chain') return dir * (a.chains[0] || '').localeCompare(b.chains[0] || '');
      const fn = keyVal[state.sort] || keyVal.rank;
      const d = fn(a) - fn(b);
      if (d !== 0) return dir * d;
      if (state.sort === 'verdict' && vOrd[a.farm.verdict] !== vOrd[b.farm.verdict]) {
        return dir * (vOrd[a.farm.verdict] - vOrd[b.farm.verdict]);
      }
      return a.rank - b.rank;
    });
  }

  function renderBoard() {
    const rows = filteredRows();
    const subImplied = rows.reduce((s, r) => s + r.implied, 0);
    $('row-count').textContent = `${rows.length} of ${R.rows.length} · ${fmtUsd(subImplied)} implied`;
    const maxLog = Math.log10(R.rows[0] ? R.rows[0].implied : 1);
    document.querySelectorAll('#board-tbl th[data-sort]').forEach((th) => {
      const k = th.getAttribute('data-sort');
      th.setAttribute('aria-sort', k === state.sort ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    });
    if (rows.length === 0) {
      $('board-body').innerHTML = '<tr><td colspan="10" class="muted" style="text-align:center;padding:24px">No protocols match current filters.</td></tr>';
      return;
    }
    $('board-body').innerHTML = rows.map((r) => {
      const ch = r.chains.length === 0 ? '<span class="muted">—</span>' : esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ` <span class="muted">+${r.chains.length - 2}</span>` : '');
      const barW = Math.max(4, Math.round((Math.log10(r.implied) / maxLog) * 100));
      const vCls = r.farm.verdict === 'FARM' ? 'pill-farm' : r.farm.verdict === 'THIN' ? 'pill-thin' : 'pill-skip';
      return `<tr data-slug="${esc(r.slug)}"${state.open === r.slug ? ' class="selected"' : ''}>
        <td class="num muted">${r.rank}</td>
        <td><div class="proto-main"><span class="proto-name">${esc(r.name)}</span>${r.category ? `<span class="pill">${esc(r.category)}</span>` : ''}${r.watch ? '<span class="pill pill-watch">WATCH</span>' : ''}${r.family ? '<span class="pill pill-fam" title="First word matches a token-bearing protocol (0.5x)">FAMILY</span>' : ''}</div></td>
        <td>${ch}</td>
        <td class="num">${fmtUsd(r.tvl_usd)}</td>
        <td class="num">${fmtPct(r.change_7d)}</td>
        <td class="num">${r.age === null ? '<span class="muted">—</span>' : r.age + 'd'}</td>
        <td class="num"><div class="imp-cell"><span class="imp-val">${fmtUsd(r.implied)}</span><div class="bar-track"><div class="bar-fill" style="width:${barW}%"></div></div></div></td>
        <td class="num">${(r.implied / r.tvl_usd).toFixed(2)}x</td>
        <td class="num">$${r.farm.expected_drop_usd.toFixed(2)}</td>
        <td style="white-space:nowrap"><span class="pill ${vCls}">${r.farm.verdict}</span><span class="mult-lbl">${r.farm.ratio.toFixed(1)}&times;</span></td>
      </tr>`;
    }).join('');
  }

  function renderDrawer() {
    const drawer = $('drawer'), backdrop = $('backdrop');
    const r = state.open ? R.rows.find((x) => x.slug === state.open) : null;
    if (!r) {
      state.open = '';
      drawer.classList.add('hidden'); backdrop.classList.add('hidden');
      return;
    }
    drawer.classList.remove('hidden'); backdrop.classList.remove('hidden');
    $('d-name').textContent = `#${r.rank} ${r.name}`;
    $('d-meta').textContent = `${r.slug} · records no token · ${r.chains.join(', ') || 'chain unspecified'}`;
    $('d-badges').innerHTML = [
      r.category ? `<span class="pill">${esc(r.category)}</span>` : '',
      r.watch ? '<span class="pill pill-watch">WATCHLIST</span>' : '<span class="pill">OUTSIDE WATCHLIST</span>',
      r.family ? '<span class="pill pill-fam">FAMILY COLLISION 0.5x</span>' : '',
    ].join('');

    const p = r.parts;
    const secInfo = R.fit.cats[r.sector] || { label: r.sector || 'Other', n: 0 };
    const s1 = p.curve, s2 = s1 * p.cat, s3 = s2 * p.growth, s4 = s3 * p.maturity, s5 = s4 * p.family;
    const pos = state.posBySlug[r.slug] || r.farm.position_usd;
    const fp = M.farmPlan(
      { name: r.name, category: r.category, chains: r.chains, tvl_usd: r.tvl_usd },
      r.implied, r.age, pos, { share: state.share / 100, gasMult: state.gasMult },
    );
    const vCls = fp.verdict === 'FARM' ? 'pill-farm' : fp.verdict === 'THIN' ? 'pill-thin' : 'pill-skip';

    $('d-body').innerHTML = `
      <div class="d-col">
        <div class="d-box">
          <h3>Implied Launch Valuation</h3>
          <div class="d-hero"><span class="d-hero-val">${fmtUsd(r.implied)}</span><span class="muted">50% LOO band: ${fmtUsd(r.band[0])} &ndash; ${fmtUsd(r.band[1])}</span></div>
          <table class="waterfall" style="margin-top:8px">
            <tr><td>1. Log-log curve @ TVL (${fmtUsd(r.tvl_usd)})</td><td class="num muted">baseline</td><td class="num">${fmtUsd(s1)}</td></tr>
            <tr><td>2. Sector effect (${esc(secInfo.label || r.sector)}, n=${secInfo.n})</td><td class="num">&times;${p.cat.toFixed(2)}</td><td class="num">${fmtUsd(s2)}</td></tr>
            <tr><td>3. 7d growth (${p.gpct >= 0 ? '+' : ''}${p.gpct.toFixed(1)}% clamped)</td><td class="num">&times;${p.growth.toFixed(3)}</td><td class="num">${fmtUsd(s3)}</td></tr>
            <tr><td>4. Age maturity (${r.age === null ? 'unknown' : r.age + 'd'})</td><td class="num">&times;${p.maturity.toFixed(3)}</td><td class="num">${fmtUsd(s4)}</td></tr>
            <tr><td>5. Family name collision</td><td class="num">&times;${p.family.toFixed(2)}</td><td class="num">${fmtUsd(s5)}</td></tr>
            <tr><td>6. Pre-token launch haircut</td><td class="num">&times;${p.haircut.toFixed(2)}</td><td class="num">${fmtUsd(r.implied)}</td></tr>
          </table>
        </div>
        <div class="d-box">
          <h3>Snapshot Inputs</h3>
          <div class="inputs-grid">
            <div class="in-item"><div class="k">TVL</div><div class="v">${fmtUsd(r.tvl_usd)}</div></div>
            <div class="in-item"><div class="k">7d Change</div><div class="v">${fmtPct(r.change_7d)}</div></div>
            <div class="in-item"><div class="k">Listed At</div><div class="v">${esc(r.listed_at || 'null')}</div></div>
            <div class="in-item"><div class="k">Days w/o token</div><div class="v">${r.age === null ? 'unknown' : r.age + ' days'}</div></div>
            <div class="in-item"><div class="k">Value / TVL</div><div class="v">${(r.implied / r.tvl_usd).toFixed(2)}x</div></div>
            <div class="in-item"><div class="k">Token Record</div><div class="v">records no token</div></div>
          </div>
        </div>
      </div>
      <div class="d-col">
        <div class="d-box">
          <h3>Farm Plan (${esc(fp.chain)})</h3>
          <div class="ctl-row">
            <label class="pos-ctl">Position $ <input id="d-pos" type="number" min="50" max="1000000" step="50" value="${pos}"></label>
            <label class="pos-ctl">Airdrop % <input id="d-share" type="number" min="1" max="30" step="0.5" value="${state.share}"></label>
            <label class="pos-ctl">Gas &times; <input id="d-gas" type="number" min="0.25" max="10" step="0.25" value="${state.gasMult}"></label>
          </div>
          <div class="verdict-box"><div><span class="pill ${vCls}">${fp.verdict}</span><span style="margin-left:6px">Est. drop <strong>$${fp.expected_drop_usd.toFixed(2)}</strong> vs cost <strong>$${fp.cost_usd.toFixed(2)}</strong> (${fp.ratio.toFixed(1)}x)</span></div><span class="muted">${fp.hold_days}d hold</span></div>
          <div class="econ">
            <div class="econ-cell"><div class="k">Break-even deposit</div><div class="v">${fmtUsd(fp.breakeven_usd)}</div></div>
            <div class="econ-cell"><div class="k">FARM at &ge;</div><div class="v">${fmtUsd(fp.farm_at_usd)}</div></div>
            <div class="econ-cell"><div class="k">Active time</div><div class="v">${fmtMins(fp.active_min)}</div></div>
            <div class="econ-cell"><div class="k">Capital at risk</div><div class="v">${fmtUsd(pos)} &middot; ${fp.hold_days}d hold</div></div>
          </div>
          <ol class="steps">${fp.steps.map((s, idx) => `<li class="step"><div class="step-top"><span class="step-title">${idx + 1}. ${esc(s.t)}</span><span class="step-chips"><span class="pill">$${s.c.toFixed(2)}</span><span class="pill">${esc(s.m)}</span></span></div><p class="step-desc">${esc(s.d)}</p></li>`).join('')}</ol>
        </div>
      </div>`;

    const bindCtl = (id, min, max, apply) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('input', () => {
        const v = Number(el.value);
        if (Number.isFinite(v) && v >= min && v <= max) {
          apply(v);
          renderDrawer();
          const ni = $(id);
          if (ni) {
            ni.focus();
            try { ni.selectionStart = ni.selectionEnd = ni.value.length; } catch (_) {}
          }
        }
      });
    };
    bindCtl('d-pos', 50, 1000000, (v) => { state.posBySlug[r.slug] = v; });
    bindCtl('d-share', 1, 30, (v) => { state.share = v; });
    bindCtl('d-gas', 0.25, 10, (v) => { state.gasMult = v; });
  }

  function renderComps() {
    const view = $('view-comps'), W = 640, H = 360, PL = 56, PR = 18, PT = 18, PB = 42;
    const minX = 6.5, maxX = 10.6, minY = 4.2, maxY = 10.6;
    const clampAxis = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    const px = (lx) => PL + ((clampAxis(lx, minX, maxX) - minX) / (maxX - minX)) * (W - PL - PR);
    const py = (ly) => H - PB - ((clampAxis(ly, minY, maxY) - minY) / (maxY - minY)) * (H - PT - PB);
    const lbls = { 5: '$100K', 6: '$1M', 7: '$10M', 8: '$100M', 9: '$1B', 10: '$10B' };
    const grid = [];
    for (let p = 7; p <= 10; p++) {
      const x = px(p).toFixed(1);
      grid.push(`<line x1="${x}" y1="${PT}" x2="${x}" y2="${H - PB}" stroke="#1d273b" stroke-width="1"/><text x="${x}" y="${H - PB + 16}" fill="#8a97ab" font-size="10" text-anchor="middle">${lbls[p]}</text>`);
    }
    for (let p = 5; p <= 10; p++) {
      const y = py(p).toFixed(1);
      grid.push(`<line x1="${PL}" y1="${y}" x2="${W - PR}" y2="${y}" stroke="#1d273b" stroke-width="1"/><text x="${PL - 6}" y="${(+y + 3).toFixed(1)}" fill="#8a97ab" font-size="10" text-anchor="end">${lbls[p]}</text>`);
    }
    const logBase = Math.log10(R.constants.baseline_multiple);
    const bx1 = Math.max(minX, minY - logBase), bx2 = Math.min(maxX, maxY - logBase);
    const baseSvg = `<line x1="${px(bx1).toFixed(1)}" y1="${py(logBase + bx1).toFixed(1)}" x2="${px(bx2).toFixed(1)}" y2="${py(logBase + bx2).toFixed(1)}" stroke="#60708a" stroke-width="1.3" stroke-dasharray="2 3"/>`;
    const lineSvg = `<line x1="${px(minX).toFixed(1)}" y1="${py(R.fit.a + R.fit.b * minX).toFixed(1)}" x2="${px(maxX).toFixed(1)}" y2="${py(R.fit.a + R.fit.b * maxX).toFixed(1)}" stroke="#7db4ff" stroke-width="2" stroke-dasharray="5 4"/>`;
    const dots = R.comps.map((c) => {
      const err = Math.abs(Math.log10(c.mcap) - c.loo_log);
      const col = err <= Math.log10(3) ? '#3ccfb4' : err <= 1 ? '#f5b544' : '#ef6b73';
      return `<circle cx="${px(Math.log10(c.tvl)).toFixed(1)}" cy="${py(Math.log10(c.mcap)).toFixed(1)}" r="3.2" fill="${col}" opacity="0.85"><title>${esc(c.name)} | TVL ${fmtUsd(c.tvl)} | Mcap ${fmtUsd(c.mcap)}</title></circle>`;
    }).join('');
    const pre = R.rows.slice(0, 60).map((r) => {
      const x = px(Math.log10(r.tvl_usd)), y = py(Math.log10(r.implied));
      return `<polygon points="${x.toFixed(1)},${(y - 3.5).toFixed(1)} ${(x + 3.5).toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${(y + 3.5).toFixed(1)} ${(x - 3.5).toFixed(1)},${y.toFixed(1)}" fill="none" stroke="#f5b544" stroke-width="1.2" opacity="0.75"><title>${esc(r.name)} | Implied ${fmtUsd(r.implied)}</title></polygon>`;
    }).join('');
    const svg = `<svg viewBox="0 0 ${W} ${H}">${grid.join('')}<rect x="${PL}" y="${PT}" width="${W - PL - PR}" height="${H - PT - PB}" fill="none" stroke="#243049" stroke-width="1"/>${baseSvg}${lineSvg}${dots}${pre}<text x="${(PL + W - PR) / 2}" y="${H - 8}" fill="#8a97ab" font-size="11" text-anchor="middle">Protocol TVL (log10 USD)</text><text x="14" y="${(PT + H - PB) / 2}" fill="#8a97ab" font-size="11" text-anchor="middle" transform="rotate(-90 14 ${(PT + H - PB) / 2})">Mcap / Implied (log10 USD)</text></svg>`;

    const loo = R.fit.loo, base = R.fit.baseline;
    const catEntries = Object.entries(R.fit.cats).sort((a, b) => b[1].mult - a[1].mult);
    const cDir = state.compDir === 'asc' ? 1 : -1;
    const sortedComps = R.comps.slice().sort((a, b) => {
      if (state.compSort === 'name') return cDir * a.name.localeCompare(b.name);
      if (state.compSort === 'tvl') return cDir * (a.tvl - b.tvl);
      if (state.compSort === 'err') return cDir * (Math.abs(Math.log10(a.mcap) - a.loo_log) - Math.abs(Math.log10(b.mcap) - b.loo_log));
      return cDir * (a.mcap - b.mcap);
    });
    const cSort = (k) => (state.compSort === k ? (state.compDir === 'asc' ? 'ascending' : 'descending') : 'none');

    view.innerHTML = `
      <div class="comps-top">
        <div class="card">
          <h2>Comps Log-Log Curve &amp; Top 60 Pre-Token Projections</h2>
          <div class="svg-wrap">${svg}</div>
          <div class="legend">
            <span class="leg-item"><span class="dot" style="background:#3ccfb4"></span>LOO err &le;3&times;</span>
            <span class="leg-item"><span class="dot" style="background:#f5b544"></span>3&times;-10&times;</span>
            <span class="leg-item"><span class="dot" style="background:#ef6b73"></span>&gt;10&times;</span>
            <span class="leg-item"><span class="dot" style="background:#7db4ff"></span>Fit: ${R.fit.a.toFixed(3)} + ${R.fit.b.toFixed(3)}&middot;log10(TVL)</span>
            <span class="leg-item"><span class="dot" style="background:#60708a"></span>0.25&times;TVL baseline</span>
            <span class="leg-item"><span class="dot" style="background:transparent;border:1.5px solid #f5b544"></span>Pre-token (top 60)</span>
          </div>
        </div>
        <div class="card">
          <h2>Leave-One-Out Validation vs Baseline</h2>
          <table class="stat-tbl">
            <thead><tr><th>Metric (${loo.n} comps)</th><th class="num">Fitted Comps</th><th class="num">Flat 0.25&times;TVL</th></tr></thead>
            <tbody>
              <tr><td>Median abs error</td><td class="num pos">${loo.med.toFixed(3)} dex (&times;${Math.pow(10, loo.med).toFixed(2)})</td><td class="num">${base.med.toFixed(3)} dex (&times;${Math.pow(10, base.med).toFixed(2)})</td></tr>
              <tr><td>Within 3&times;</td><td class="num pos">${(loo.within3 * 100).toFixed(1)}%</td><td class="num">${(base.within3 * 100).toFixed(1)}%</td></tr>
              <tr><td>Within 10&times;</td><td class="num pos">${(loo.within10 * 100).toFixed(1)}%</td><td class="num">${(base.within10 * 100).toFixed(1)}%</td></tr>
              <tr><td>Spearman &rho;</td><td class="num ${loo.spearman >= base.spearman ? 'pos' : ''}">${loo.spearman.toFixed(3)}</td><td class="num">${base.spearman.toFixed(3)}</td></tr>
              <tr><td>In-sample R&sup2; / SD</td><td class="num" colspan="2">${R.fit.r2.toFixed(3)} / ${R.fit.resid_sd.toFixed(3)} dex</td></tr>
            </tbody>
          </table>
          <h2>Shrunk Sector Multipliers (8 sectors, n0=${R.constants.n0})</h2>
          <div style="border:1px solid var(--line);border-radius:4px">
            <table class="stat-tbl" style="margin:0">
              <thead><tr><th>Sector</th><th class="num">n</th><th class="num">Mult</th></tr></thead>
              <tbody>${catEntries.map(([k, v]) => `<tr><td>${esc(v.label || k)}</td><td class="num muted">${v.n}</td><td class="num">${v.mult.toFixed(2)}&times;</td></tr>`).join('')}</tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th data-csort="name" aria-sort="${cSort('name')}">Comparable Protocol</th><th>Category</th><th>Sector</th><th data-csort="tvl" aria-sort="${cSort('tvl')}" class="num">TVL</th><th data-csort="mcap" aria-sort="${cSort('mcap')}" class="num">Market Cap</th><th class="num">Fitted Mcap</th><th class="num">LOO Pred</th><th data-csort="err" aria-sort="${cSort('err')}" class="num">LOO Error</th></tr></thead>
          <tbody>${sortedComps.map((c) => {
            const errDex = Math.abs(Math.log10(c.mcap) - c.loo_log);
            const mult = Math.pow(10, errDex);
            const cls = errDex <= Math.log10(3) ? 'pos' : errDex > 1 ? 'neg' : '';
            const sec = M.SECTOR_LABELS[M.categoryGroup(c.category)] || 'Other';
            return `<tr><td class="proto-name">${esc(c.name)}</td><td><span class="pill">${esc(c.category || '—')}</span></td><td class="muted">${esc(sec)}</td><td class="num">${fmtUsd(c.tvl)}</td><td class="num">${fmtUsd(c.mcap)}</td><td class="num">${fmtUsd(Math.pow(10, c.fit_log))}</td><td class="num">${fmtUsd(Math.pow(10, c.loo_log))}</td><td class="num ${cls}">&times;${mult.toFixed(2)}</td></tr>`;
          }).join('')}</tbody>
        </table>
      </div>`;

    view.querySelectorAll('th[data-csort]').forEach((th) => th.addEventListener('click', () => {
      const k = th.getAttribute('data-csort');
      if (state.compSort === k) state.compDir = state.compDir === 'asc' ? 'desc' : 'asc';
      else { state.compSort = k; state.compDir = k === 'name' ? 'asc' : 'desc'; }
      renderComps();
    }));
  }

  function renderMethod() {
    const c = R.counts, k = R.constants;
    $('method-counts').innerHTML = `<table class="stat-tbl">
      <tr><td>Total snapshot protocols (&ge;$5M TVL)</td><td class="num">${c.protocols}</td></tr>
      <tr><td>Records token (${c.mcap_positive} mcap&gt;0, ${c.comps} comps)</td><td class="num">${c.records_token}</td></tr>
      <tr><td>Set aside: Bridge/Liquid Staking/CEX</td><td class="num">${c.set_aside.category}</td></tr>
      <tr><td>Set aside: versioned / wrapped / exchange</td><td class="num">${c.set_aside.versioned + c.set_aside.wrapped + c.set_aside.exchange}</td></tr>
      <tr><td>Eligible ranked board (${c.watchlist} watchlist + ${c.outside} outside watchlist)</td><td class="num pos">${c.board}</td></tr>
    </table>`;
    $('method-constants').innerHTML = `<table class="stat-tbl">
      <tr><td>Sector shrinkage (8 sectors, n0 / clip)</td><td class="num">${k.n0} / &plusmn;${k.clip} dex</td></tr>
      <tr><td>7d growth clamp &amp; weight</td><td class="num">${k.growth.floor}%..+${k.growth.cap}% &middot; ${k.growth.weight}</td></tr>
      <tr><td>Maturity range / unknown age</td><td class="num">${k.maturity.floor}..${(k.maturity.floor + k.maturity.range).toFixed(1)} (${k.maturity.days}d) / ${k.maturity.unknown}</td></tr>
      <tr><td>Family collision / Launch haircut</td><td class="num">${k.family_mult}x / ${k.haircut}x</td></tr>
      <tr><td>Airdrop share / Default position</td><td class="num">${(k.airdrop_share * 100).toFixed(0)}% / $${k.position}</td></tr>
      <tr><td>Verdict thresholds (FARM / THIN)</td><td class="num">&ge;${k.verdict.farm}x / &ge;${k.verdict.thin}x</td></tr>
    </table>`;
  }

  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab').forEach((b) => {
      const on = b.getAttribute('data-tab') === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('view-board').classList.toggle('hidden', tab !== 'board');
    $('view-comps').classList.toggle('hidden', tab !== 'comps');
    $('view-method').classList.toggle('hidden', tab !== 'method');
    if (tab === 'comps') renderComps();
    writeHash();
  }

  function wireEvents() {
    document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.getAttribute('data-tab'))));
    $('q').addEventListener('input', (e) => { state.q = e.target.value; writeHash(); renderBoard(); });
    for (const [id, key] of [['f-cat', 'cat'], ['f-chain', 'chain'], ['f-verdict', 'verdict'], ['f-set', 'set']]) {
      $(id).addEventListener('change', (e) => { state[key] = e.target.value; writeHash(); renderBoard(); });
    }
    $('btn-reset').addEventListener('click', () => {
      state.q = state.cat = state.chain = state.verdict = state.set = '';
      state.sort = 'rank'; state.dir = 'asc';
      populateSelects(); writeHash(); renderBoard();
    });
    document.querySelectorAll('#board-tbl th[data-sort]').forEach((th) => th.addEventListener('click', () => {
      const k = th.getAttribute('data-sort');
      if (state.sort === k) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      else { state.sort = k; state.dir = (k === 'rank' || k === 'name' || k === 'chain') ? 'asc' : 'desc'; }
      writeHash(); renderBoard();
    }));
    $('board-body').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-slug]');
      if (!tr) return;
      state.open = tr.getAttribute('data-slug');
      writeHash(); renderBoard(); renderDrawer();
    });
    const closeDrawer = () => { if (state.open) { state.open = ''; writeHash(); renderBoard(); renderDrawer(); } };
    $('d-close').addEventListener('click', closeDrawer);
    $('backdrop').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeDrawer();
      if (e.key === '/' && document.activeElement !== $('q') && state.tab === 'board') { e.preventDefault(); $('q').focus(); }
      if (state.open && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !['INPUT', 'SELECT'].includes((document.activeElement || {}).tagName)) {
        const list = filteredRows();
        const at = list.findIndex((x) => x.slug === state.open);
        if (at >= 0) {
          const next = list[e.key === 'ArrowDown' ? at + 1 : at - 1];
          if (next) {
            e.preventDefault();
            state.open = next.slug;
            writeHash(); renderBoard(); renderDrawer();
          }
        }
      }
    });
  }

  readHash();
  verifyInBrowser();
  renderHeaderAndKpis();
  populateSelects();
  renderMethod();
  wireEvents();
  switchTab(state.tab);
  renderBoard();
  renderDrawer();
})();
