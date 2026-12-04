(function (root) {
  'use strict';

  const C = {
    version: 'radar-fit-5',
    comps_exclude: ['CEX'],
    exclude_categories: ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'],
    version_re: /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/,
    wrapped_re: /\b(wrapped|staked|staking)\b/i,
    exchange_re: /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/,
    huber_delta: 0.4,
    ridge_lambda: 1.25,
    slope_lambda: 5,
    irls_iters: 30,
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
    credit: new Set(['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Markets', 'Collateral Management']),
    trade: new Set(['Dexs', 'Derivatives', 'Options', 'Prediction Market', 'Interest Rate Derivatives', 'OTC Marketplace', 'Synthetics']),
    stable: new Set(['Basis Trading', 'Stablecoin Wrapper', 'Dual-Token Stablecoin', 'Algo-Stables', 'Stablecoin Issuer', 'Reserve Currency', 'CeDeFi']),
    rwa: new Set(['RWA']),
    restake: new Set(['Restaking', 'Staking Pool', 'Anchor BTC', 'Decentralized BTC', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']),
    chain: new Set(['Chain', 'Payments', 'Privacy', 'Cross Chain Bridge', 'Bridge', 'Canonical Bridge']),
  };

  const SECTOR_LABELS = {
    vault: 'Vault & Curation',
    credit: 'Credit & CDP',
    trade: 'Trading & Markets',
    stable: 'Stablecoin & Basis',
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

  function isComp(p) {
    return p.mcap_usd !== null && p.mcap_usd > 0 && (p.gecko_id !== null || p.symbol !== null) && !C.comps_exclude.includes(p.category);
  }

  function fitModel(comps) {
    const n = comps.length;
    const xs = new Array(n), ys = new Array(n), gs = new Array(n), w = new Array(n).fill(1);
    const cnt = Object.create(null), u = Object.create(null);
    for (const s of SECTORS) { cnt[s] = 0; u[s] = 0; }
    for (let i = 0; i < n; i++) {
      xs[i] = LOG10(comps[i].tvl_usd);
      ys[i] = LOG10(comps[i].mcap_usd);
      const g = categoryGroup(comps[i].category);
      gs[i] = g;
      cnt[g] += 1;
    }
    let a = 0, b = 1;
    const delta = C.huber_delta, lam = C.ridge_lambda, lb = C.slope_lambda;
    for (let it = 0; it < C.irls_iters; it++) {
      let sw = 0, mx = 0, my = 0;
      for (let i = 0; i < n; i++) { sw += w[i]; mx += w[i] * xs[i]; my += w[i] * (ys[i] - u[gs[i]]); }
      mx /= sw; my /= sw;
      let sxy = 0, sxx = 0;
      for (let i = 0; i < n; i++) { const dx = xs[i] - mx; sxy += w[i] * dx * ((ys[i] - u[gs[i]]) - my); sxx += w[i] * dx * dx; }
      b = (sxy + lb) / (sxx + lb);
      a = my - b * mx;
      const num = Object.create(null), den = Object.create(null);
      for (const s of SECTORS) { num[s] = 0; den[s] = lam; }
      for (let i = 0; i < n; i++) { const g = gs[i]; num[g] += w[i] * (ys[i] - a - b * xs[i]); den[g] += w[i]; }
      for (const s of SECTORS) u[s] = num[s] / den[s];
      for (let i = 0; i < n; i++) {
        const e = Math.abs(ys[i] - (a + b * xs[i] + u[gs[i]]));
        w[i] = e <= delta ? 1 : delta / e;
      }
    }
    const myAll = ys.reduce((p, q) => p + q, 0) / (n || 1);
    let rss = 0, tss = 0;
    for (let i = 0; i < n; i++) {
      const e = ys[i] - (a + b * xs[i] + u[gs[i]]);
      rss += e * e;
      tss += (ys[i] - myAll) * (ys[i] - myAll);
    }
    const cats = Object.create(null);
    for (const s of SECTORS.slice().sort(cmpStr)) {
      if (cnt[s] > 0) cats[s] = { n: cnt[s], effect: u[s], mult: Math.pow(10, u[s]), label: SECTOR_LABELS[s] || s };
    }
    return { curve: { n, a, b, r2: tss > 0 ? 1 - rss / tss : 0, resid_sd: n > 2 ? Math.sqrt(rss / (n - 2)) : 0 }, cats };
  }

  function predictLog(p, m) {
    const g = categoryGroup(p.category);
    return m.curve.a + m.curve.b * LOG10(p.tvl_usd) + (m.cats[g] ? m.cats[g].effect : 0);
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

  function looValidate(comps) {
    const preds = [], actuals = [];
    for (let i = 0; i < comps.length; i++) {
      const train = comps.filter((_, j) => j !== i);
      preds.push(predictLog(comps[i], fitModel(train)));
      actuals.push(LOG10(comps[i].mcap_usd));
    }
    return Object.assign(errorStats(preds, actuals), { preds });
  }

  function baselineMetrics(comps) {
    return errorStats(comps.map((p) => LOG10(C.baseline_multiple * p.tvl_usd)), comps.map((p) => LOG10(p.mcap_usd)));
  }

  function score(p, m, asOf, isFamily, looMed) {
    const age = ageDays(asOf, p.listed_at);
    const curve = Math.pow(10, m.curve.a + m.curve.b * LOG10(p.tvl_usd));
    const sector = categoryGroup(p.category);
    const catMult = m.cats[sector] ? m.cats[sector].mult : 1;
    const rawG = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
    const growthPct = clamp(rawG, C.growth.floor, C.growth.cap);
    const growthMult = 1 + (growthPct / 100) * C.growth.weight;
    const maturityMult = age === null ? C.maturity.unknown : C.maturity.floor + (Math.min(age, C.maturity.days) / C.maturity.days) * C.maturity.range;
    const familyMult = isFamily ? C.family_mult : 1;
    const implied = Math.max(1, Math.round(curve * catMult * growthMult * maturityMult * familyMult * C.haircut));
    const spread = Math.pow(10, looMed || 0);
    return {
      implied, sector,
      band: [Math.max(1, Math.round(implied / spread)), Math.max(1, Math.round(implied * spread))],
      age, curve, cat_mult: catMult, growth_pct: growthPct, growth_mult: growthMult,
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
    const n = p.name, g = r2(gas);
    const step = (t, d, c, m, a) => ({ t, d, c, m, a });
    if (grp === 'vault') return [
      step('Primary deposit', `Deposit $${pos} into a ${n} stablecoin vault on ${chain} and keep the receipt shares active.`, g, '10 min', 10),
      step('Secondary diversification', `Split 20% ($${Math.round(pos * 0.2)}) into a second ${n} vault on ${chain} to qualify across strategies.`, g, '10 min', 10),
    ];
    if (grp === 'credit') return [
      step('Collateral supply', `Supply $${pos} of USDC to ${n} on ${chain} as lending collateral.`, g, '10 min', 10),
      step('Conservative borrow loop', `Borrow 20-25% against your ${n} collateral while keeping LTV below 30%, and repay a small slice every two weeks.`, g, '10 min', 10),
    ];
    if (grp === 'trade') return p.category === 'Dexs'
      ? [
          step('Liquidity provision', `Add $${pos} of balanced liquidity to ${n}'s main pool on ${chain} and keep LP active.`, g, '15 min', 15),
          step('Qualifying swap volume', `Execute 4 organic swaps of about $100 each on ${n} (${chain}) including ~0.3% swap fees.`, r2(gas + 1.2), '15 min', 15),
        ]
      : [
          step('Margin deposit', `Deposit $${pos} as trading margin into ${n} on ${chain}.`, g, '10 min', 10),
          step('Low-notional activity', `Open and close one hedged position at <=$100 notional per week on ${n} to build volume.`, g, '10 min', 10),
        ];
    if (grp === 'stable') return [
      step('Mint or deposit stable', `Mint or deposit $${pos} of ${n}'s yield-bearing stablecoin on ${chain}.`, g, '10 min', 10),
      step('External venue deployment', `Deploy the ${n} asset in one external DeFi integration listed in ${n}'s documentation on ${chain}.`, g, '15 min', 15),
    ];
    if (grp === 'rwa') return [
      step('Onboarding & subscription', `Complete ${n} onboarding (KYC may take 1-3 days) and subscribe at the protocol minimum or $${pos} on ${chain}.`, g, '1-3 days onboarding', 30),
      step('Points registration', `Link your wallet in ${n}'s official points or rewards portal on ${chain} to verify position tracking.`, g, '10 min', 10),
    ];
    if (grp === 'restake') return [
      step('Asset staking', `Stake $${pos} of the supported collateral asset into ${n} on ${chain}.`, g, '10 min', 10),
      step('Operator delegation', `Delegate the staked ${n} position to an active operator on ${chain} to accrue restaking points.`, g, '10 min', 10),
    ];
    if (grp === 'chain') return p.category === 'Payments'
      ? [
          step('Open payment channel', `Fund $${pos} and open one payment channel on ${n} (${chain}).`, g, '20 min', 20),
          step('Route payments', `Route several small test payments across ${n} to establish active channel history.`, g, '15 min', 15),
        ]
      : [
          step('Bridge & swap', `Bridge $${pos} onto ${chain} for ${n} and execute one native swap on the network.`, g, '15 min', 15),
          step('Network LP anchor', `Provide a modest LP position in a core pool on ${n} (${chain}) so capital stays sticky.`, g, '10 min', 10),
        ];
    return [
      step('Core deposit', `Deposit $${pos} into ${n}'s primary contract on ${chain} and verify the balance on-chain.`, g, '10 min', 10),
      step('Secondary interaction', `Complete one additional qualifying action supported by ${n} on ${chain} (claim, vote, or rebalance).`, g, '10 min', 10),
    ];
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
    const s1 = { t: 'Wallet & funding', d: `Create a dedicated wallet for ${p.name} and bridge $${pos} of capital onto ${chain}.`, c: r2(2 * gas), m: '20 min', a: 20 };
    const [s2, s3] = middleSteps(p, grp, chain, gas, pos);
    const s4 = { t: 'Weekly qualifying action', d: `Perform 1 qualifying on-chain action per week on ${p.name} (${chain}) across ${weeks} weeks.`, c: r2(gas * weeks), m: `5 min/week x ${weeks}`, a: 5 * weeks };
    const s5 = { t: 'Hold & TVL monitor', d: `Hold for ${hold} days; exit early if ${p.name}'s weekly TVL falls more than 25%.`, c: 0, m: `${hold} days`, a: 0 };
    const s6Cost = r2(2 * gas);
    const totalCost = r2(s1.c + s2.c + s3.c + s4.c + s6Cost);
    const ratio = totalCost > 0 ? drop / totalCost : 0;
    const verdict = ratio >= C.verdict.farm ? 'FARM' : ratio >= C.verdict.thin ? 'THIN' : 'SKIP';
    const s6 = { t: 'Claim & unwind', d: `Est. $${drop.toFixed(2)} drop vs $${totalCost.toFixed(2)} gas/fees on $${pos} position; verify claims only on ${p.name}'s official site and ignore DM links.`, c: s6Cost, m: '15 min', a: 15 };
    const steps = [s1, s2, s3, s4, s5, s6];
    const active_min = steps.reduce((sum, s) => sum + (s.a || 0), 0);
    const breakeven_usd = dropPerUsd > 0 ? Math.round(totalCost / dropPerUsd) : 0;
    const farm_at_usd = Math.round(C.verdict.farm * breakeven_usd);
    return { chain, gas, grp, position_usd: pos, hold_days: hold, weeks, expected_drop_usd: r2(drop), cost_usd: totalCost, ratio: r2(ratio), verdict, active_min, breakeven_usd, farm_at_usd, share, gas_mult: gasMult, steps };
  }

  function stepText(s) {
    let txt = `${s.t}: ${s.d} Cost: $${s.c.toFixed(2)}. Time: ${s.m}.`;
    if (txt.length > 600) txt = txt.slice(0, 596) + '...';
    return txt.length < 20 ? txt + ' Verify on official protocol page.' : txt;
  }

  function buildRadar(snapshot) {
    const protocols = snapshot.protocols, watchSet = new Set(snapshot.watchlist), family = familyWords(protocols);
    const comps = protocols.filter(isComp), model = fitModel(comps), loo = looValidate(comps), base = baselineMetrics(comps);
    const saCounts = { category: 0, versioned: 0, wrapped: 0, exchange: 0 };
    let recTokenCount = 0;
    const eligible = [];
    for (const p of protocols) {
      const reason = setAside(p);
      if (reason === 'token') recTokenCount++;
      else if (reason !== null) saCounts[reason]++;
      if (reason === null || watchSet.has(p.slug)) eligible.push(p);
    }

    const scored = eligible.map((p) => {
      const fam = family.has(firstWord(p.name));
      const sc = score(p, model, snapshot.as_of, fam, loo.med);
      return { p, fam, watch: watchSet.has(p.slug), sc, fp: farmPlan(p, sc.implied, sc.age, C.position) };
    }).sort((a, b) => b.sc.implied - a.sc.implied || cmpStr(a.p.slug, b.p.slug));

    const board = scored.map(({ p, fam, watch, sc, fp }, idx) => ({
      rank: idx + 1, slug: p.slug, name: p.name, implied_value_usd: sc.implied, farm_steps: fp.steps.map(stepText),
      category: p.category, sector: sc.sector, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
      age_days: sc.age, watchlist: watch, family_flag: fam, token_status: 'records no token',
      value_parts: { curve_usd: Math.round(sc.curve), cat_mult: r4(sc.cat_mult), growth_pct: r4(sc.growth_pct), growth_mult: r4(sc.growth_mult), maturity_mult: r4(sc.maturity_mult), family_mult: r4(sc.family_mult), haircut: sc.haircut },
      band: sc.band,
      farm: { chain: fp.chain, verdict: fp.verdict, expected_drop_usd: fp.expected_drop_usd, cost_usd: fp.cost_usd, position_usd: fp.position_usd, hold_days: fp.hold_days, breakeven_usd: fp.breakeven_usd, farm_at_usd: fp.farm_at_usd, active_min: fp.active_min },
    }));

    const rows = scored.map(({ p, fam, watch, sc, fp }, idx) => ({
      rank: idx + 1, slug: p.slug, name: p.name, category: p.category, sector: sc.sector, chains: p.chains, tvl_usd: p.tvl_usd,
      change_7d: p.change_7d, listed_at: p.listed_at, age: sc.age, watch, family: fam, implied: sc.implied, band: sc.band,
      parts: { curve: Math.round(sc.curve), cat: r4(sc.cat_mult), gpct: r4(sc.growth_pct), growth: r4(sc.growth_mult), maturity: r4(sc.maturity_mult), family: r4(sc.family_mult), haircut: sc.haircut },
      farm: fp,
    }));

    const compRows = comps.map((p, i) => ({
      slug: p.slug, name: p.name, category: p.category, tvl: p.tvl_usd, mcap: p.mcap_usd,
      fit_log: r4(predictLog(p, model)), loo_log: r4(loo.preds[i]),
    })).sort((a, b) => b.mcap - a.mcap || cmpStr(a.slug, b.slug));

    const radar = {
      as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, version: C.version,
      constants: Object.assign({}, C, { version_re: C.version_re.source, wrapped_re: C.wrapped_re.source, exchange_re: C.exchange_re.source }),
      fit: {
        n: model.curve.n, a: r4(model.curve.a), b: r4(model.curve.b), r2: r4(model.curve.r2), resid_sd: r4(model.curve.resid_sd),
        loo: { n: loo.n, med: r4(loo.med), within3: r4(loo.within3), within10: r4(loo.within10), spearman: r4(loo.spearman) },
        baseline: { n: base.n, med: r4(base.med), within3: r4(base.within3), within10: r4(base.within10), spearman: r4(base.spearman) },
        cats: Object.fromEntries(Object.entries(model.cats).map(([k, v]) => [k, { n: v.n, effect: r4(v.effect), mult: r4(v.mult), label: v.label }])),
      },
      counts: {
        protocols: protocols.length, watchlist: snapshot.watchlist.length, records_token: recTokenCount,
        mcap_positive: protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0).length,
        comps: comps.length, eligible: eligible.length, board: board.length, outside: board.filter((r) => !r.watchlist).length, set_aside: saCounts,
      },
      rows, comps: compRows,
    };
    return { board, radar };
  }

  root.RadarModel = {
    C, SECTOR_LABELS, categoryGroup, ageDays, recordsToken, setAside, familyWords, isComp, fitModel,
    predictLog, looValidate, baselineMetrics, score, farmPlan, stepText, buildRadar,
  };
})(globalThis);
