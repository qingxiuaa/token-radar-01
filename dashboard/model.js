(function (root) {
  'use strict';

  const C = {
    version: 'radar-fit-7',
    comps_exclude: ['CEX'],
    exclude_categories: ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'],
    version_re: /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/,
    wrapped_re: /\b(wrapped|staked|staking)\b/i,
    exchange_re: /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/,
    huber_delta: 0.4,
    ridge_lambda: 1.15,
    slope_lambda: 4.5,
    multi_lambda: 35,
    irls_iters: 30,
    lad_alpha: 0.35,
    lad_eps: 0.05,
    odds_prior: 5,
    growth: { floor: -30, cap: 30, weight: 0.5 },
    maturity: { floor: 0.8, range: 0.3, days: 730, unknown: 0.95 },
    family_mult: 0.5,
    haircut: 0.7,
    airdrop_share: 0.08,
    position: 1000,
    verdict: { farm: 3, thin: 1 },
    gas: { Ethereum: 3, Bitcoin: 2, Tron: 1.5 },
    gas_default: 0.25,
    baseline_multiple: 0.25,
  };

  const CAT_GROUPS = {
    vault: new Set(['Risk Curators', 'Onchain Capital Allocator', 'Yield Aggregator', 'Yield', 'Liquidity Manager', 'Leveraged Farming', 'Farm', 'Options Vault', 'Indexes']),
    credit: new Set(['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Markets', 'Collateral Management', 'Dual-Token Stablecoin', 'Algo-Stables', 'Stablecoin Issuer', 'Reserve Currency', 'Stablecoin Wrapper']),
    trade: new Set(['Dexs', 'Derivatives', 'Options', 'Prediction Market', 'Interest Rate Derivatives', 'OTC Marketplace', 'Synthetics']),
    stable: new Set(['Basis Trading', 'CeDeFi']),
    rwa: new Set(['RWA']),
    restake: new Set(['Restaking', 'Staking Pool', 'Anchor BTC', 'Decentralized BTC', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']),
    chain: new Set(['Chain', 'Privacy', 'Cross Chain Bridge', 'Bridge', 'Canonical Bridge']),
  };

  const SECTOR_LABELS = {
    vault: 'Vault & Curation',
    credit: 'Credit & CDP',
    trade: 'Trading & Markets',
    stable: 'Basis & Carry',
    rwa: 'RWA',
    restake: 'Staking & Restaking',
    chain: 'Infra & Chain',
    other: 'Other',
  };
  const SECTORS = Object.keys(SECTOR_LABELS);

  const DAY_MS = 86_400_000;
  const LOG10 = Math.log10;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const r4 = (n) => Math.round(n * 1e4) / 1e4;
  const r2 = (n) => Math.round(n * 1e2) / 1e2;
  const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  function ageDays(asOf, listedAt) {
    if (!listedAt) return null;
    const a = Date.parse(asOf + 'T00:00:00Z');
    const b = Date.parse(listedAt + 'T00:00:00Z');
    return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.floor((a - b) / DAY_MS)) : null;
  }

  function recordsToken(p) {
    return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
  }

  function setAside(p) {
    if (recordsToken(p)) return 'token';
    if (p.category !== null && C.exclude_categories.includes(p.category)) return 'category';
    if (C.version_re.test(p.name)) return 'versioned';
    if (C.wrapped_re.test(p.name)) return 'wrapped';
    if (C.exchange_re.test(p.name)) return 'exchange';
    return null;
  }

  const firstWord = (name) => (name.split(/[\s-]+/)[0] || '').toLowerCase();

  function familyWords(protocols) {
    const words = new Set();
    for (const p of protocols) {
      if (!recordsToken(p)) continue;
      const w = firstWord(p.name);
      if (w.length >= 4) words.add(w);
    }
    return words;
  }

  function isMulti(p) {
    return Array.isArray(p.chains) && p.chains.length > 1 ? 1 : 0;
  }

  function isComp(p) {
    return p.mcap_usd !== null && p.mcap_usd > 0 && (p.gecko_id !== null || p.symbol !== null) && !C.comps_exclude.includes(p.category);
  }

  function clampG(p) {
    const raw = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
    return clamp(raw, C.growth.floor, C.growth.cap);
  }

  function fitModel(comps, opts) {
    const o = opts || {}, n = comps.length;
    const xs = new Array(n), ys = new Array(n), gs = new Array(n), ms = new Array(n), cs = new Array(n);
    const cnt = Object.create(null), fineSet = Object.create(null);
    for (const s of SECTORS) cnt[s] = 0;
    let mf = 0;
    for (let i = 0; i < n; i++) {
      xs[i] = LOG10(comps[i].tvl_usd); ys[i] = LOG10(comps[i].mcap_usd);
      const g = categoryGroup(comps[i].category);
      gs[i] = g; cnt[g]++; ms[i] = isMulti(comps[i]); mf += ms[i];
      cs[i] = comps[i].category || 'Other'; fineSet[cs[i]] = 0;
    }
    mf /= (n || 1);
    const fineKeys = o.useFine ? Object.keys(fineSet) : [], delta = C.huber_delta, lam = C.ridge_lambda, lb = C.slope_lambda;
    const runPass = (isLad) => {
      const w = new Array(n).fill(1), u = Object.create(null), vf = Object.create(null);
      for (const s of SECTORS) u[s] = 0;
      for (const k of fineKeys) vf[k] = 0;
      let a = 0, b = 1, cm = 0;
      const adj = (i) => o.olsOnly ? 0 : u[gs[i]] + cm * (ms[i] - mf) + (o.useFine ? vf[cs[i]] : 0);
      const iters = o.olsOnly ? 1 : C.irls_iters;
      for (let it = 0; it < iters; it++) {
        let sw = 0, mx = 0, my = 0, sxy = 0, sxx = 0;
        for (let i = 0; i < n; i++) { sw += w[i]; mx += w[i] * xs[i]; my += w[i] * (ys[i] - adj(i)); }
        mx /= sw; my /= sw;
        for (let i = 0; i < n; i++) { const dx = xs[i] - mx; sxy += w[i] * dx * (ys[i] - adj(i) - my); sxx += w[i] * dx * dx; }
        b = o.olsOnly ? (sxy / sxx) : ((sxy + lb) / (sxx + lb)); a = my - b * mx;
        if (o.olsOnly) break;
        const num = Object.create(null), den = Object.create(null);
        for (const s of SECTORS) { num[s] = 0; den[s] = lam; }
        for (let i = 0; i < n; i++) { const g = gs[i]; num[g] += w[i] * (ys[i] - a - b * xs[i] - (adj(i) - u[g])); den[g] += w[i]; }
        for (const s of SECTORS) u[s] = num[s] / den[s];
        if (!o.noMulti) {
          let nm = 0, dm = C.multi_lambda;
          for (let i = 0; i < n; i++) { const df = ms[i] - mf; nm += w[i] * df * (ys[i] - a - b * xs[i] - u[gs[i]]); dm += w[i] * df * df; }
          cm = nm / dm;
        }
        if (o.useFine) for (const k of fineKeys) {
          let nf = 0, dfn = 15;
          for (let i = 0; i < n; i++) if (cs[i] === k) { nf += w[i] * (ys[i] - a - b * xs[i] - u[gs[i]] - cm * (ms[i] - mf)); dfn += w[i]; }
          vf[k] = nf / dfn;
        }
        for (let i = 0; i < n; i++) {
          const e = Math.abs(ys[i] - (a + b * xs[i] + adj(i)));
          w[i] = isLad ? 1 / Math.max(C.lad_eps, e) : (e <= delta ? 1 : delta / e);
        }
      }
      return { a, b, cm, u, vf };
    };
    const h = runPass(false), l = (o.noLad || o.olsOnly) ? h : runPass(true), al = (o.noLad || o.olsOnly) ? 0 : C.lad_alpha;
    const a = (1 - al) * h.a + al * l.a, b = (1 - al) * h.b + al * l.b, cm = (1 - al) * h.cm + al * l.cm;
    const u = Object.create(null), vf = Object.create(null);
    for (const s of SECTORS) u[s] = (1 - al) * h.u[s] + al * l.u[s];
    if (o.useFine) for (const k of fineKeys) vf[k] = (1 - al) * h.vf[k] + al * l.vf[k];
    const myAll = ys.reduce((p, q) => p + q, 0) / (n || 1);
    let rss = 0, tss = 0;
    for (let i = 0; i < n; i++) {
      const e = ys[i] - (a + b * xs[i] + u[gs[i]] + cm * (ms[i] - mf) + (o.useFine ? vf[cs[i]] : 0));
      rss += e * e; tss += (ys[i] - myAll) * (ys[i] - myAll);
    }
    const cats = Object.create(null);
    for (const s of SECTORS.slice().sort(cmpStr)) if (cnt[s] > 0) cats[s] = { n: cnt[s], effect: u[s], mult: Math.pow(10, u[s]), label: SECTOR_LABELS[s] || s };
    return { curve: { n, a, b, cm, mf, single_mult: Math.pow(10, -cm * mf), multi_mult: Math.pow(10, cm * (1 - mf)), r2: tss > 0 ? 1 - rss / tss : 0, resid_sd: n > 2 ? Math.sqrt(rss / (n - 2)) : 0 }, cats, fines: o.useFine ? vf : null };
  }

  function predictLog(p, m) {
    const g = categoryGroup(p.category);
    return m.curve.a + m.curve.b * LOG10(p.tvl_usd) + (m.cats[g] ? m.cats[g].effect : 0) + (m.curve.cm ? m.curve.cm * (isMulti(p) - m.curve.mf) : 0) + (m.fines && m.fines[p.category || 'Other'] ? m.fines[p.category || 'Other'] : 0);
  }

  function median(arr) {
    const s = arr.slice().sort((x, y) => x - y);
    const n = s.length, mid = n >> 1;
    return n === 0 ? 0 : n % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function avgRanks(arr) {
    const idx = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const ranks = new Array(arr.length);
    for (let i = 0; i < idx.length; ) {
      let j = i + 1;
      while (j < idx.length && idx[j].v === idx[i].v) j++;
      const avg = (i + j - 1) / 2 + 1;
      for (let k = i; k < j; k++) ranks[idx[k].i] = avg;
      i = j;
    }
    return ranks;
  }

  function spearmanCorr(x, y) {
    const n = x.length;
    if (n < 2) return 0;
    const rx = avgRanks(x), ry = avgRanks(y);
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += rx[i]; my += ry[i]; }
    mx /= n; my /= n;
    let num = 0, sx = 0, sy = 0;
    for (let i = 0; i < n; i++) {
      const dx = rx[i] - mx, dy = ry[i] - my;
      num += dx * dy; sx += dx * dx; sy += dy * dy;
    }
    return sx > 0 && sy > 0 ? num / Math.sqrt(sx * sy) : 0;
  }

  function errorStats(preds, actuals) {
    const absErr = preds.map((yh, i) => Math.abs(yh - actuals[i]));
    const w3 = LOG10(3);
    return {
      n: absErr.length,
      med: median(absErr),
      within3: absErr.filter((e) => e <= w3).length / absErr.length,
      within10: absErr.filter((e) => e <= 1).length / absErr.length,
      spearman: spearmanCorr(preds, actuals),
    };
  }

  function looValidate(comps, opts) {
    const preds = [], actuals = [];
    for (let i = 0; i < comps.length; i++) {
      preds.push(predictLog(comps[i], fitModel(comps.filter((_, j) => j !== i), opts)));
      actuals.push(LOG10(comps[i].mcap_usd));
    }
    return Object.assign(errorStats(preds, actuals), { preds });
  }

  function locoValidate(comps, opts) {
    const cats = [...new Set(comps.map((p) => p.category || 'Other'))];
    const preds = [], actuals = [];
    for (const c of cats) {
      const m = fitModel(comps.filter((p) => (p.category || 'Other') !== c), opts);
      for (const p of comps) if ((p.category || 'Other') === c) { preds.push(predictLog(p, m)); actuals.push(LOG10(p.mcap_usd)); }
    }
    return errorStats(preds, actuals);
  }

  function walkForwardValidate(comps, opts) {
    const undated = comps.filter((p) => !p.listed_at);
    const dated = comps.filter((p) => !!p.listed_at).slice().sort((a, b) => cmpStr(a.listed_at, b.listed_at) || cmpStr(a.slug, b.slug));
    const preds = [], actuals = [];
    for (let i = 30; i < dated.length; i++) {
      const t = dated[i].listed_at;
      preds.push(predictLog(dated[i], fitModel(undated.concat(dated.filter((p) => p.listed_at < t)), opts)));
      actuals.push(LOG10(dated[i].mcap_usd));
    }
    return errorStats(preds, actuals);
  }

  function baselineMetrics(comps) {
    const dated = comps.filter((p) => !!p.listed_at).slice().sort((a, b) => cmpStr(a.listed_at, b.listed_at) || cmpStr(a.slug, b.slug)).slice(30);
    return {
      all: errorStats(comps.map((p) => LOG10(C.baseline_multiple * p.tvl_usd)), comps.map((p) => LOG10(p.mcap_usd))),
      wf: errorStats(dated.map((p) => LOG10(C.baseline_multiple * p.tvl_usd)), dated.map((p) => LOG10(p.mcap_usd))),
    };
  }

  function ablationSummary(comps) {
    return [
      { label: 'radar-fit-7 (Huber+LAD)', tag: 'KEPT', opts: {} },
      { label: 'Huber-only (no LAD)', tag: 'ABL', opts: { noLad: true } },
      { label: 'no multichain', tag: 'ABL', opts: { noMulti: true } },
      { label: '+33 fine categories', tag: 'DROP', opts: { useFine: true } },
      { label: 'OLS log-log (no reg)', tag: 'DROP', opts: { olsOnly: true } },
    ].map((s) => ({ label: s.label, tag: s.tag, loo: looValidate(comps, s.opts), loco: locoValidate(comps, s.opts), wf: walkForwardValidate(comps, s.opts) }));
  }

  function buildPeerOdds(protocols) {
    const sec = Object.create(null), cat = Object.create(null);
    for (const p of protocols) {
      const s = categoryGroup(p.category), c = p.category || 'Other', t = recordsToken(p) ? 1 : 0;
      if (!sec[s]) sec[s] = { tok: 0, tot: 0 };
      if (!cat[c]) cat[c] = { tok: 0, tot: 0 };
      sec[s].tok += t; sec[s].tot += 1; cat[c].tok += t; cat[c].tot += 1;
    }
    return (p) => {
      const ss = sec[categoryGroup(p.category)] || { tok: 0, tot: 0 };
      const cs = cat[p.category || 'Other'] || { tok: 0, tot: 0 };
      return (cs.tok + C.odds_prior * ((ss.tok + 1) / (ss.tot + 2))) / (cs.tot + C.odds_prior);
    };
  }

  function score(p, m, asOf, isFamily, looMed) {
    const age = ageDays(asOf, p.listed_at);
    const curve = Math.pow(10, m.curve.a + m.curve.b * LOG10(p.tvl_usd));
    const sector = categoryGroup(p.category);
    const catMult = m.cats[sector] ? m.cats[sector].mult : 1;
    const multiFlag = isMulti(p);
    const multiMult = m.curve.cm ? Math.pow(10, m.curve.cm * (multiFlag - m.curve.mf)) : 1;
    const growthPct = clampG(p);
    const growthMult = 1 + (growthPct / 100) * C.growth.weight;
    const maturityMult = age === null ? C.maturity.unknown : C.maturity.floor + (Math.min(age, C.maturity.days) / C.maturity.days) * C.maturity.range;
    const familyMult = isFamily ? C.family_mult : 1;
    const implied = Math.max(1, Math.round(curve * catMult * multiMult * growthMult * maturityMult * familyMult * C.haircut));
    const spread = Math.pow(10, looMed || 0);
    return {
      implied, sector, is_multi: multiFlag === 1,
      band: [Math.max(1, Math.round(implied / spread)), Math.max(1, Math.round(implied * spread))],
      age, curve, cat_mult: catMult, multi_mult: multiMult, growth_pct: growthPct, growth_mult: growthMult,
      maturity_mult: maturityMult, family_mult: familyMult, haircut: C.haircut,
    };
  }

  function pickChain(chains) {
    if (!Array.isArray(chains) || chains.length === 0) return { chain: 'its main chain', gas: 1 };
    let best = chains[0], bestG = Object.prototype.hasOwnProperty.call(C.gas, best) ? C.gas[best] : C.gas_default;
    for (let i = 1; i < chains.length; i++) {
      const ch = chains[i], g = Object.prototype.hasOwnProperty.call(C.gas, ch) ? C.gas[ch] : C.gas_default;
      if (g < bestG) { bestG = g; best = ch; }
    }
    return { chain: best, gas: bestG };
  }

  function categoryGroup(cat) {
    if (!cat) return 'other';
    for (const grp of Object.keys(CAT_GROUPS)) if (CAT_GROUPS[grp].has(cat)) return grp;
    return 'other';
  }

  function middleSteps(p, grp, chain, gas, pos) {
    const n = p.name, c = p.category, g = r2(gas), s = (t, d, k, m, a) => ({ t, d, c: k, m, a });
    if (c === 'Prediction Market') return [
      s('Fund USDC collateral', `Deposit $${pos} USDC into ${n} on ${chain} for event outcome shares.`, g, '10 min', 10),
      s('Split YES/NO markets', `Allocate $${pos} across 3+ active ${n} markets ($100-$300 each) via limit orders.`, g, '15 min', 15),
    ];
    if (c === 'Payments') return [
      s('Open channel', `Fund $${pos} and open a payment channel on ${n} (${chain}).`, g, '20 min', 20),
      s('Route payments', `Route small test payments via ${n} to build channel history.`, g, '15 min', 15),
    ];
    const map = {
      vault: [
        s('Primary deposit', `Deposit $${pos} into a ${n} stablecoin vault on ${chain}; keep shares active.`, g, '10 min', 10),
        s('Vault split', `Allocate 20% ($${Math.round(pos * 0.2)}) into a second ${n} vault on ${chain}.`, g, '10 min', 10),
      ],
      credit: [
        s('Collateral supply', `Supply $${pos} USDC to ${n} on ${chain} as lending collateral.`, g, '10 min', 10),
        s('Borrow loop', `Borrow 20-25% against ${n} collateral (<30% LTV); repay bi-weekly.`, g, '10 min', 10),
      ],
      trade: c === 'Dexs' ? [
        s('Liquidity provision', `Add $${pos} balanced LP to ${n}'s core pool on ${chain} and keep active.`, g, '15 min', 15),
        s('Swap volume', `Execute 4 swaps of ~$100 on ${n} (${chain}) including ~0.3% swap fees.`, r2(gas + 1.2), '15 min', 15),
      ] : [
        s('Margin deposit', `Deposit $${pos} as trading margin into ${n} on ${chain}.`, g, '10 min', 10),
        s('Hedged volume', `Trade one hedged position <=$100 notional/week on ${n}.`, g, '10 min', 10),
      ],
      stable: [
        s('Mint or deposit stable', `Mint or deposit $${pos} of ${n}'s yield stablecoin on ${chain}.`, g, '10 min', 10),
        s('External integration', `Deploy ${n} stablecoin in an approved DeFi pool on ${chain}.`, g, '15 min', 15),
      ],
      rwa: [
        s('KYC & subscribe', `Complete ${n} onboarding (1-3d KYC) and subscribe $${pos} on ${chain}.`, g, '1-3d KYC', 30),
        s('Rewards tracking', `Link wallet in ${n}'s official points portal on ${chain}.`, g, '10 min', 10),
      ],
      restake: [
        s('Asset staking', `Stake $${pos} of supported collateral into ${n} on ${chain}.`, g, '10 min', 10),
        s('Operator delegation', `Delegate staked ${n} position to an active operator on ${chain}.`, g, '10 min', 10),
      ],
      chain: [
        s('Bridge & swap', `Bridge $${pos} to ${chain} for ${n} and make one native swap.`, g, '15 min', 15),
        s('Network LP', `Provide a small core-pool LP position on ${n} (${chain}).`, g, '10 min', 10),
      ],
    };
    return map[grp] || [
      s('Core deposit', `Deposit $${pos} into ${n}'s main contract on ${chain} and verify balance.`, g, '10 min', 10),
      s('Extra action', `Run one qualifying governance, claim, or rebalance action on ${n}.`, g, '10 min', 10),
    ];
  }

  function weeklyDesc(p, grp, chain, w) {
    const n = p.name, c = p.category;
    const act = c === 'Prediction Market' ? `Place 2 YES/NO fills or settle resolved ${n} shares/wk on ${chain}`
      : c === 'Payments' ? `Route 2 small ${n} payments ($10-$50) on ${chain}`
      : c === 'Dexs' ? `Run 1 swap (~$100) or rebalance LP/wk on ${n} (${chain})`
      : grp === 'trade' ? `Place 1 maker order and settle funding/wk on ${n}`
      : grp === 'credit' ? `Keep LTV <30% and repay or borrow 5%/wk on ${n}`
      : grp === 'vault' ? `Check ${n} APY and claim or compound/wk on ${chain}`
      : grp === 'stable' ? `Verify funding carry and harvest ${n} yield/wk`
      : grp === 'rwa' ? `Check ${n} RWA accrual and points balance/wk`
      : grp === 'restake' ? `Check operator uptime and claim ${n} rewards/wk`
      : grp === 'chain' ? `Send 1 native swap or bridge tx/wk on ${chain}`
      : `Log 1 ${n} deposit, claim, or vote tx/wk on ${chain}`;
    return `${act} for ${w}w.`;
  }

  function farmPlan(p, implied, age, position, opts) {
    const o = opts || {};
    const pos = typeof position === 'number' && Number.isFinite(position) && position > 0 ? position : C.position;
    const share = typeof o.share === 'number' && Number.isFinite(o.share) && o.share > 0 ? o.share : C.airdrop_share;
    const gasMult = typeof o.gasMult === 'number' && Number.isFinite(o.gasMult) && o.gasMult > 0 ? o.gasMult : 1;
    const picked = pickChain(p.chains);
    const chain = picked.chain, gas = picked.gas * gasMult;
    const hold = age === null ? 60 : age < 180 ? 90 : age < 365 ? 60 : 45;
    const weeks = Math.ceil(hold / 7);
    const dropPerUsd = (implied * share) / p.tvl_usd;
    const drop = dropPerUsd * pos;
    const grp = categoryGroup(p.category);
    const s1 = { t: 'Wallet & fund', d: `Bridge $${pos} capital onto ${chain} in a wallet for ${p.name}.`, c: r2(2 * gas), m: '20 min', a: 20 };
    const [s2, s3] = middleSteps(p, grp, chain, gas, pos);
    const s4 = { t: 'Weekly activity', d: weeklyDesc(p, grp, chain, weeks), c: r2(gas * weeks), m: `5m/wk x${weeks}`, a: 5 * weeks };
    const s5 = { t: 'Hold & monitor', d: `Hold ${hold}d; exit if ${p.name} weekly TVL drops >25%.`, c: 0, m: `${hold} days`, a: 0 };
    const s6c = r2(2 * gas), totalCost = r2(s1.c + s2.c + s3.c + s4.c + s6c), ratio = totalCost > 0 ? drop / totalCost : 0;
    const verdict = ratio >= C.verdict.farm ? 'FARM' : ratio >= C.verdict.thin ? 'THIN' : 'SKIP';
    const s6 = { t: 'Claim & unwind', d: `Est. $${drop.toFixed(2)} drop vs $${totalCost.toFixed(2)} cost ($${pos}); claim via ${p.name} official site.`, c: s6c, m: '15 min', a: 15 };
    const steps = [s1, s2, s3, s4, s5, s6], active_min = steps.reduce((sum, s) => sum + (s.a || 0), 0);
    const net_usd = r2(drop - totalCost), net_per_hr = active_min > 0 ? r2(net_usd / (active_min / 60)) : 0;
    const breakeven_usd = dropPerUsd > 0 ? Math.round(totalCost / dropPerUsd) : 0, farm_at_usd = Math.round(C.verdict.farm * breakeven_usd);
    return { chain, position_usd: pos, hold_days: hold, expected_drop_usd: r2(drop), cost_usd: totalCost, ratio: r2(ratio), verdict, active_min, net_usd, net_per_hr, breakeven_usd, farm_at_usd, steps };
  }

  function stepText(s) {
    const txt = `${s.t}: ${s.d} Cost: $${s.c.toFixed(2)}. Time: ${s.m}.`;
    return txt.length > 600 ? txt.slice(0, 596) + '...' : txt.length < 20 ? txt + ' Verify on official protocol page.' : txt;
  }

  function buildRadar(snapshot) {
    const protos = snapshot.protocols, wSet = new Set(snapshot.watchlist), famSet = familyWords(protos);
    const comps = protos.filter(isComp), m = fitModel(comps), loo = looValidate(comps), loco = locoValidate(comps), wf = walkForwardValidate(comps), base = baselineMetrics(comps), abl = ablationSummary(comps), pOdds = buildPeerOdds(protos);
    const sa = { category: 0, versioned: 0, wrapped: 0, exchange: 0 }, audit = { comps: comps.length, tok_cex: 0, tok_nomcap: 0, tok_symonly: 0, sa_cat: 0, sa_ver: 0, sa_wrap: 0, sa_ex: 0, board_watch: 0, board_out: 0 };
    let recTok = 0; const elig = [];
    for (const p of protos) {
      const rsn = setAside(p);
      if (rsn === 'token') {
        recTok++;
        if (!isComp(p)) audit[p.mcap_usd > 0 && C.comps_exclude.includes(p.category) ? 'tok_cex' : p.gecko_id !== null ? 'tok_nomcap' : 'tok_symonly']++;
      } else if (rsn !== null) sa[rsn]++;
      if (rsn === null || wSet.has(p.slug)) { elig.push(p); audit[wSet.has(p.slug) ? 'board_watch' : 'board_out']++; }
      else if (rsn !== 'token') audit[rsn === 'category' ? 'sa_cat' : rsn === 'versioned' ? 'sa_ver' : rsn === 'wrapped' ? 'sa_wrap' : 'sa_ex']++;
    }
    audit.total = Object.values(audit).reduce((s, v) => s + v, 0);
    const scored = elig.map((p) => {
      const fam = famSet.has(firstWord(p.name)), sc = score(p, m, snapshot.as_of, fam, loo.med);
      return { p, fam, w: wSet.has(p.slug), odds: r4(pOdds(p)), sc, fp: farmPlan(p, sc.implied, sc.age, C.position) };
    }).sort((a, b) => b.sc.implied - a.sc.implied || cmpStr(a.p.slug, b.p.slug));
    const board = [], rows = [];
    scored.forEach(({ p, fam, w, odds, sc, fp }, i) => {
      const rank = i + 1;
      board.push({ rank, slug: p.slug, name: p.name, implied_value_usd: sc.implied, farm_steps: fp.steps.map(stepText), category: p.category, sector: sc.sector, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at, age_days: sc.age, watchlist: w, family_flag: fam, peer_tok: odds, token_status: 'records no token', band: sc.band, farm: { chain: fp.chain, verdict: fp.verdict, expected_drop_usd: fp.expected_drop_usd, cost_usd: fp.cost_usd, position_usd: fp.position_usd, hold_days: fp.hold_days, net_per_hr: fp.net_per_hr, breakeven_usd: fp.breakeven_usd, farm_at_usd: fp.farm_at_usd, active_min: fp.active_min } });
      rows.push({ rank, slug: p.slug, name: p.name, category: p.category, sector: sc.sector, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at, age: sc.age, watch: w, family: fam, multi: sc.is_multi, odds, implied: sc.implied, band: sc.band, parts: { curve: Math.round(sc.curve), cat: r4(sc.cat_mult), multi: r4(sc.multi_mult), gpct: r4(sc.growth_pct), growth: r4(sc.growth_mult), maturity: r4(sc.maturity_mult), family: r4(sc.family_mult), haircut: sc.haircut }, farm: fp });
    });
    const compRows = comps.map((p, i) => ({ slug: p.slug, name: p.name, category: p.category, tvl: p.tvl_usd, mcap: p.mcap_usd, mc: isMulti(p), listed_at: p.listed_at, fit_log: r4(predictLog(p, m)), loo_log: r4(loo.preds[i]) })).sort((a, b) => b.mcap - a.mcap || cmpStr(a.slug, b.slug));
    const rs = (s) => ({ n: s.n, med: r4(s.med), within3: r4(s.within3), within10: r4(s.within10), spearman: r4(s.spearman) });
    return {
      board,
      radar: {
        as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, version: C.version,
        constants: Object.assign({}, C, { version_re: C.version_re.source, wrapped_re: C.wrapped_re.source, exchange_re: C.exchange_re.source }),
        fit: { n: m.curve.n, a: r4(m.curve.a), b: r4(m.curve.b), cm: r4(m.curve.cm), mf: r4(m.curve.mf), single_mult: r4(m.curve.single_mult), multi_mult: r4(m.curve.multi_mult), r2: r4(m.curve.r2), resid_sd: r4(m.curve.resid_sd), loo: rs(loo), loco: rs(loco), wf: rs(wf), baseline: rs(base.all), base_wf: rs(base.wf), ablations: abl.map((x) => ({ label: x.label, tag: x.tag, loo: rs(x.loo), loco: rs(x.loco), wf: rs(x.wf) })), cats: Object.fromEntries(Object.entries(m.cats).map(([k, v]) => [k, { n: v.n, effect: r4(v.effect), mult: r4(v.mult), label: v.label }])) },
        counts: { protocols: protos.length, watchlist: snapshot.watchlist.length, records_token: recTok, comps: comps.length, board: board.length, outside: audit.board_out, set_aside: sa, audit },
        rows, comps: compRows,
      },
    };
  }

  root.RadarModel = {
    C, SECTOR_LABELS, categoryGroup, isMulti, ageDays, recordsToken, setAside, familyWords, isComp, fitModel,
    predictLog, looValidate, locoValidate, walkForwardValidate, baselineMetrics, ablationSummary, buildPeerOdds, score, farmPlan, stepText, buildRadar,
  };
})(globalThis);
