// Rune optimizer worker: exact branch and bound over the candidate runes per slot.
// Several workers share one search: each takes every n-th branch of the first two slots and
// they exchange their current "k-th best" score so all of them can prune with the best known floor.
// Goal "lin": weighted stats, exact. Stats above the 100% cap (CRI Rate, RES, ACC) do not count.
// Goals "dmg", "avg", "ehp", "ehpb": phase 1 runs weighted searches that follow the goal's gradient
// to find strong builds fast; phase 2 is an exact search with a bound that is valid because every
// goal only grows with each stat. Phase 2 stops at a time limit and then reports "not proven".
// Artifacts: msg.art holds groups per side (element / archetype), one per main stat, each with a flat stat vector and
// the artifacts' damage effects (cd, add). Every build gets the best pair. For a fixed main-stat pair the goal is linear
// in the effects, so the best artifact of each side is found on its own. Bounds use the largest flat stats and effects.
// msg.close: fallback when no build meets the limits. Mins and maxs become soft: the search finds the builds with the
// smallest shortfall (sum of (min - stat) and (stat - max), each divided by the stat's norm), ties broken by the weights.
let floorExt = -Infinity, go = null;
const yieldNow = () => new Promise(r => setTimeout(r, 0));
// yield to the message queue (floor updates) at most every 20 ms: browsers clamp setTimeout to about 4 ms each time
let lastYield = 0;
self.onmessage = (e) => {
  const d = e.data;
  if (d.type === "floor") { if (d.v > floorExt) floorExt = d.v; }
  else if (d.type === "phase2") { floorExt = Math.max(floorExt, d.floor); if (go) go(); }
  else run(d);
};

async function run(msg) {
  const {base, cands, setBonus, setNeed, reqSets, noBroken, mins, maxs = [], w, norm, wEff, topK, INT,
         goal = "lin", cap = [], dmg = null, art = null, part = 0, parts = 1, timeLimit = 20000, close = false} = msg;
  const CAP = 100, lin = goal === "lin", n = 6;
  const mult = dmg ? new Function("a", "d", "h", "s", "return " + dmg.expr) : null;
  const addK = art ? art.addK : 0, Z4 = [0, 0, 0, 0], dmgW = dmg && !dmg.fixed;
  const goalCore = (v, cd, ad, dm = 0, red = 0) => {
    if (goal === "ehp") return v[0] * (1142 + 3.572 * v[2]) / 1000 / (1 - red / 100);
    if (goal === "ehpb") return v[0] * (1142 + 3.572 * v[2] * 0.3) / 1000 / (1 - red / 100);
    const m = mult(v[1], v[2], v[0], v[3]) * dmg.hits * (1 + dm / 100), add = dmg.hits * addK * (ad[0] * v[0] + ad[1] * v[1] + ad[2] * v[2] + ad[3] * v[3]) / 100;
    if (dmg.fixed) return m + add;
    return (goal === "avg" ? m * (1 + dmg.su + Math.min(v[4], CAP) / 100 * (v[5] + cd) / 100) : m * (1 + dmg.su + (v[5] + cd) / 100)) + add;
  };
  // artifact pairs: every element group × archetype group, each with every relic choice
  const NONE = [{flat: [0, 0, 0, 0, 0, 0, 0, 0], items: [{id: 0, cd: 0, add: Z4}]}];
  const NONER = [{id: 0, mv: [0, 0, 0, 0, 0, 0, 0, 0], kind: "none", src: 0, X: 0, dst: 0, gain: 0}];
  const sideE = art && art.E.length ? art.E : NONE, sideA = art && art.A.length ? art.A : NONE, sideR = art && art.R && art.R.length ? art.R : NONER;
  const pairs = []; for (const ge of sideE) for (const ga of sideA) pairs.push({f: ge.flat.map((x, k) => x + ga.flat[k]), ge, ga});
  const combos = []; for (const p of pairs) for (const r of sideR) combos.push({...p, r});
  const flatMax = new Float64Array(8); for (const c of pairs) for (let k = 0; k < 8; k++) flatMax[k] = Math.max(flatMax[k], c.f[k]);
  // relic on stats v (in place): main stat % plus the unique effect, counted from the stats before the relic
  let relDm = 0, relRed = 0;
  function applyR(v, r) {
    relDm = 0; relRed = 0; const nX = r.kind !== "none" ? Math.floor(v[r.src] / r.X) : 0;
    for (let k = 0; k < 3; k++) v[k] += r.mv[k];
    if (r.kind === "stat") v[r.dst] += r.gain * nX; else if (r.kind === "dmg") relDm = r.gain * nX; else if (r.kind === "red") relRed = Math.min(90, r.gain * nX);
  }
  // the largest gain of any relic in each stat at stats x (valid bound: every relic gain grows with the stats)
  const rD = new Float64Array(8);
  function relicMaxAt(x) {
    rD.fill(0); let dmM = 0, redM = 0;
    for (const r of sideR) { const nX = r.kind !== "none" ? Math.floor(x[r.src] / r.X) : 0;
      for (let k = 0; k < 4; k++) { let d = k < 3 ? r.mv[k] : 0; if (r.kind === "stat" && r.dst === k) d += r.gain * nX; if (d > rD[k]) rD[k] = d; }
      if (r.kind === "dmg") dmM = Math.max(dmM, r.gain * nX); if (r.kind === "red") redM = Math.max(redM, Math.min(90, r.gain * nX)); }
    relDm = dmM; relRed = redM;
  }
  const goalVal = v => goalCore(v, 0, Z4);            // runes only (used for gradients)
  // bound: stats at their bound plus the largest flat stats and relic gains, then per side the artifact that is best at those stats.
  // Valid because each artifact's gain grows with every stat, so its gain at the bound is at least its real gain.
  const paretoIt = list => list.filter(a => !list.some(b => b !== a && b.cd >= a.cd && b.add.every((x, i) => x >= a.add[i]) && (b.cd > a.cd || b.add.some((x, i) => x > a.add[i]) || b.id < a.id)));
  const uE = paretoIt(sideE.flatMap(g => g.items)), uA = paretoIt(sideA.flatMap(g => g.items));
  const xU = new Float64Array(8), dmgGoal = goal === "dmg" || goal === "avg";
  const bestLin = (L, cC, sC) => { let bs = 0; for (const it of L) { const x = it.cd * cC + sC * (it.add[0] * xU[0] + it.add[1] * xU[1] + it.add[2] * xU[2] + it.add[3] * xU[3]); if (x > bs) bs = x; } return bs; };
  const coefC = (x, dm) => dmgW ? mult(x[1], x[2], x[0], x[3]) * dmg.hits * (1 + dm / 100) / 100 * (goal === "avg" ? Math.min(x[4], CAP) / 100 : 1) : 0;
  for (const g of [...sideE, ...sideA]) g.u = paretoIt(g.items);
  const goalValUB = (v, tight) => {
    if (!tight || pairs.length === 1) {   // one bound with the largest flat stats, relic gains and the best artifacts of each side
      for (let k = 0; k < 8; k++) xU[k] = v[k] + flatMax[k];
      relicMaxAt(xU); for (let k = 0; k < 4; k++) xU[k] += rD[k];
      const sc = goalCore(xU, 0, Z4, relDm, relRed); if (!dmgGoal) return sc;
      const cC = coefC(xU, relDm), sC = dmg.hits * addK / 100;
      return sc + bestLin(uE, cC, sC) + bestLin(uA, cC, sC);
    }
    let best = -Infinity;   // tighter: one bound per artifact main-stat pair, with the largest relic gains (taken once at the largest flat stats)
    for (let k = 0; k < 8; k++) xU[k] = v[k] + flatMax[k];
    relicMaxAt(xU); const dmR = relDm, redR = relRed;
    for (const c of pairs) {
      for (let k = 0; k < 8; k++) xU[k] = v[k] + c.f[k] + (k < 4 ? rD[k] : 0);
      let sc = goalCore(xU, 0, Z4, dmR, redR); relDm = dmR;
      if (dmgGoal) { const cC = coefC(xU, dmR), sC = dmg.hits * addK / 100; sc += bestLin(c.ge.u, cC, sC) + bestLin(c.ga.u, cC, sC); }
      if (sc > best) best = sc;
    }
    return best;
  };
  // best artifact of one group for stats v: the goal is linear in (cd, add) for fixed stats (damage goals); else the first one
  function pickItem(items, v, dm) {
    if (items.length === 1 || !dmg) return items[0];
    const cC = coefC(v, dm), sC = dmg.hits * addK / 100;
    let best = items[0], bs = -Infinity;
    for (const it of items) { const x = it.cd * cC + sC * (it.add[0] * v[0] + it.add[1] * v[1] + it.add[2] * v[2] + it.add[3] * v[3]); if (x > bs) { bs = x; best = it; } }
    return best;
  }
  // best artifacts + relic for rune stats vr; lin: score via linF(v2) instead of the goal. Returns null when no choice meets the limits.
  const v2 = new Float64Array(8), adB = new Float64Array(4);
  const TN = true, TL = false, TC = false;   // per-pair bound at each node only: tighter there pays off, at children and leaves it costs more than it saves
  // pair bound at exact rune stats: lets a leaf skip a whole artifact main-stat pair before trying each relic
  function pairUB(vr, c) {
    for (let k = 0; k < 8; k++) xU[k] = vr[k] + c.f[k];
    relicMaxAt(xU); for (let k = 0; k < 4; k++) xU[k] += rD[k];
    let sc = goalCore(xU, 0, Z4, relDm, relRed);
    if (dmgGoal) { const cC = coefC(xU, relDm), sC = dmg.hits * addK / 100; sc += bestLin(c.ge.u, cC, sC) + bestLin(c.ga.u, cC, sC); }
    return sc;
  }
  function bestCombo(vr, linF, floorV = -Infinity) {
    let best = null;
    const skipPairs = !linF && sideR.length > 1 && floorV > -Infinity;
    let lastPair = null, skip = false;
    for (const c of combos) {
      if (skipPairs && c.ge !== (lastPair && lastPair.ge) || skipPairs && c.ga !== (lastPair && lastPair.ga)) { lastPair = c; skip = pairUB(vr, c) <= Math.max(floorV, best ? best.sc : -Infinity); }
      if (skip) continue;
      for (let k = 0; k < 8; k++) v2[k] = vr[k] + c.f[k];
      applyR(v2, c.r); const dm = relDm, red = relRed;
      if (!close) { let ok = true;
        for (let k = 0; k < 8; k++) if ((mins[k] !== null && v2[k] < mins[k]) || (maxs[k] != null && v2[k] > maxs[k])) { ok = false; break; }
        if (!ok) continue; }
      if (linF) { const sc = linF(v2); if (!best || sc > best.sc) best = {sc, v: Array.from(v2), c, dm, red}; continue; }   // artifact effects do not change a weighted score
      const ie = pickItem(c.ge.items, v2, dm), ia = pickItem(c.ga.items, v2, dm);
      adB[0] = ie.add[0] + ia.add[0]; adB[1] = ie.add[1] + ia.add[1]; adB[2] = ie.add[2] + ia.add[2]; adB[3] = ie.add[3] + ia.add[3];
      const sc = goalCore(v2, ie.cd + ia.cd, adB, dm, red);
      if (!best || sc > best.sc) best = {sc, v: Array.from(v2), arts: [ie.id, ia.id], relic: c.r.id, cd: ie.cd + ia.cd, ad: Array.from(adB), dm, red};
    }
    if (best && linF) { const ie = pickItem(best.c.ge.items, best.v, best.dm), ia = pickItem(best.c.ga.items, best.v, best.dm);
      best.arts = [ie.id, ia.id]; best.relic = best.c.r.id; best.cd = ie.cd + ia.cd; best.ad = [0, 1, 2, 3].map(i => ie.add[i] + ia.add[i]); delete best.c; }
    return best;
  }
  const ids = Object.keys(setNeed).map(Number);
  const b2 = ids.filter(s => setNeed[s] === 2), b4 = ids.filter(s => setNeed[s] === 4);
  const mx = (arr, f) => arr.length ? Math.max(0, ...arr.map(f)) : 0;
  const need = {}; for (const s of reqSets) need[s] = (need[s] || 0) + setNeed[s];
  const order = [0, 1, 2, 3, 4, 5].sort((a, b) => cands[a].length - cands[b].length);
  const done = c => { const out = []; for (const s in c) { const nd = setNeed[s] || 0; if (nd > 0) { const k = Math.floor(c[s] / nd); for (let i = 0; i < (nd === 4 ? Math.min(1, k) : k); i++) out.push(+s); } } return out; };
  const setUBstat = []; for (let k = 0; k < 8; k++) setUBstat.push(Math.max(3 * mx(b2, s => setBonus[s][k]), mx(b4, s => setBonus[s][k]) + mx(b2, s => setBonus[s][k])));
  const setIds = ids.filter(sid => setBonus[sid]);
  // best extra set bonus reachable with r more set pieces, given the pieces counted so far (small knapsack)
  const dpBuf = new Float64Array(8);
  function setDyn(val, cnt, intang, r) {
    let cur = 0; const re = r + (intang > 0 ? 1 : 0);
    for (let i = 0; i <= re; i++) dpBuf[i] = 0;
    for (const sid of setIds) {
      const v = val[sid]; const nd = setNeed[sid], c = cnt[sid] || 0;
      if (nd === 4) { if (c >= 4) { cur += v; continue; } if (v <= 0) continue; const cost = 4 - c; if (cost > re) continue;
        for (let i = re; i >= cost; i--) { const x = dpBuf[i - cost] + v; if (x > dpBuf[i]) dpBuf[i] = x; } }
      else { cur += Math.floor(c / 2) * v; if (v <= 0) continue; const first = 2 - (c % 2);
        // taking t completions costs first + 2(t-1); try every t in one pass from high to low capacity
        for (let i = re; i >= first; i--) { for (let t = 1, cost = first; cost <= i; t++, cost += 2) { const x = dpBuf[i - cost] + t * v; if (x > dpBuf[i]) dpBuf[i] = x; } } }
    }
    return cur + dpBuf[re];
  }
  let visitedAll = 0, lastPost = Date.now(), stopped = false;
  const deadline = Date.now() + timeLimit;
  // close mode: minus the normalized shortfall at the highest stats hi (mins) and the lowest stats lo (maxs), plus a tiny
  // weighted tie-break at hi. It only grows with every stat in hi and only shrinks with every stat in lo, so with hi / lo
  // at their best reachable values it is a valid bound.
  const TIE = 1e-6, capSet = new Set(cap);
  const closeAt = (hi, lo) => { let s = 0;
    for (let k = 0; k < 8; k++) { if (mins[k] !== null && hi[k] < mins[k]) s -= (mins[k] - hi[k]) / norm[k];
      if (maxs[k] != null && lo[k] > maxs[k]) s -= (lo[k] - maxs[k]) / norm[k];
      if (w[k] > 0) s += TIE * w[k] * (capSet.has(k) ? Math.min(hi[k], Math.max(CAP, base[k])) : hi[k]) / norm[k]; }
    return s; };
  const closeSc = v => closeAt(v, v);

  // one search. mode "lin": weights wv; mode "goal": exact on goalVal. Returns local top list.
  async function search(wv, wE, K, mode, shareFloor, budget, onProgress, seed) {
    const score = v => { let s = 0; for (let k = 0; k < 8; k++) s += wv[k] * v[k] / norm[k]; return s; };
    const capW = cap.filter(k => wv[k] > 0);
    const scoreN = v => { let s = score(v); for (const k of capW) s -= wv[k] * v[k] / norm[k]; return s; };
    const bonusScore = sid => { const b = setBonus[sid]; return b ? score(b) : 0; };
    const bonusN = sid => { const b = setBonus[sid]; return b ? scoreN(b) : 0; };
    const overPenalty = v => { let p = 0; for (const k of capW) { const o = v[k] - Math.max(CAP, base[k]); if (o > 0) p += wv[k] * o / norm[k]; } return p; };
    const C = order.map(s => cands[s].map(c => ({...c, sc: score(c.v) + wE * c.eff / 100, scN: scoreN(c.v) + wE * c.eff / 100})).sort((a, b) => b.sc - a.sc));
    const remMax = new Float64Array(n + 1), remStat = []; for (let k = 0; k < 8; k++) remStat.push(new Float64Array(n + 1));
    for (let d = n - 1; d >= 0; d--) { remMax[d] = remMax[d + 1] + (C[d].length ? Math.max(...C[d].map(c => c.scN)) : 0);
      for (let k = 0; k < 8; k++) remStat[k][d] = remStat[k][d + 1] + (C[d].length ? Math.max(...C[d].map(c => c.v[k])) : 0); }
    const setUB = Math.max(3 * mx(b2, bonusN), mx(b4, bonusN) + mx(b2, bonusN));
    // constant bounds for this search: largest flat artifact stats and relic gains at the highest reachable stats
    const vMaxAll = new Float64Array(8); for (let k = 0; k < 8; k++) vMaxAll[k] = base[k] + remStat[k][0] + setUBstat[k] + flatMax[k];
    relicMaxAt(vMaxAll); const relAll = Float64Array.from(rD);
    let artUB = -Infinity; for (const c of pairs) artUB = Math.max(artUB, scoreN(c.f)); artUB += scoreN(relAll);
    const valN = {}; for (const sid of setIds) valN[sid] = Math.max(0, bonusN(sid));
    const valK = []; for (let k = 0; k < 8; k++) { valK.push({}); for (const sid of setIds) valK[k][sid] = setBonus[sid][k]; }
    const relK = []; for (let k = 0; k < 8; k++) if (wv[k] > 0 || mins[k] !== null) relK.push(k);
    const top = seed ? seed.slice() : []; const keyOf = idl => idl.slice().sort((x, y) => x - y).join(","); const inTop = new Set(top.map(b => keyOf(b.ids))); let floor = top.length >= K ? top[K - 1].sc : -Infinity, visited = 0, sentFloor = -Infinity;
    const cnt = {}; let intang = 0; const pick = new Array(n); const acc = new Float64Array(8), vOpt = new Float64Array(8);
    const eff = () => Math.max(floor, shareFloor ? floorExt : -Infinity);
    const capUB = (d, extra) => { let s = 0; for (const k of capW) { const hi = Math.max(CAP, base[k]); s += wv[k] * (Math.min(hi, base[k] + acc[k] + (extra ? extra[k] : 0) + remStat[k][d] + setUBstat[k]) - base[k]) / norm[k]; } return s; };
    const capUBdyn = d => { let s = 0; for (const k of capW) { const hi = Math.max(CAP, base[k]); s += wv[k] * (Math.min(hi, base[k] + acc[k] + remStat[k][d] + setDyn(valK[k], cnt, intang, n - d)) - base[k]) / norm[k]; } return s; };
    const goalUBdyn = d => { for (let k = 0; k < 8; k++) vOpt[k] = base[k] + acc[k] + remStat[k][d] + (relK.includes(k) ? setDyn(valK[k], cnt, intang, n - d) : setUBstat[k]); return goalValUB(vOpt, TN); };
    const goalUB = (d, extra) => { for (let k = 0; k < 8; k++) vOpt[k] = base[k] + acc[k] + (extra ? extra[k] : 0) + remStat[k][d] + setUBstat[k]; return goalValUB(vOpt, TC); };
    const vLo = new Float64Array(8);
    const closeUB = (d, extra, dyn) => { for (let k = 0; k < 8; k++) { vLo[k] = base[k] + acc[k] + (extra ? extra[k] : 0);
      vOpt[k] = vLo[k] + remStat[k][d] + (dyn && relK.includes(k) ? setDyn(valK[k], cnt, intang, n - d) : setUBstat[k]) + flatMax[k] + relAll[k]; } return closeAt(vOpt, vLo); };
    function leaf(partSc) {
      let best = null, bestSc = -Infinity;
      const tryC = (c) => { const dn = done(c);
        const have = {}; for (const s of dn) have[s] = (have[s] || 0) + setNeed[s];
        for (const s in need) if ((have[s] || 0) < need[s]) return;
        if (noBroken) { let used = 0; for (const s of dn) used += setNeed[s]; if (used < 6) return; }
        const v = new Float64Array(8); for (let k = 0; k < 8; k++) v[k] = base[k] + acc[k];
        for (const s of dn) { const b = setBonus[s]; if (b) for (let k = 0; k < 8; k++) v[k] += b[k]; }
        let linF = null;
        if (mode === "close") {
          if (top.length >= K) { for (let k = 0; k < 8; k++) vOpt[k] = v[k] + flatMax[k] + relAll[k]; if (closeAt(vOpt, v) <= eff()) return; }
          linF = closeSc; }
        if (mode === "lin") { let ps = partSc; for (const s of dn) ps += bonusScore(s); const s0 = score(v) + overPenalty(v); linF = v2 => ps + score(v2) - s0; }   // artifacts and relics never touch the capped stats
        if (mode === "goal" && bestSc === -Infinity && top.length >= K && goalValUB(v, TL) <= eff()) return;   // exact rune stats: cheap check first
        const bc = bestCombo(v, linF, mode === "goal" && top.length >= K ? eff() : -Infinity); if (!bc) return;
        if (bc.sc > bestSc) { bestSc = bc.sc; best = {v: bc.v, vr: Array.from(v), sets: dn, arts: bc.arts, relic: bc.relic, cd: bc.cd, ad: bc.ad, dm: bc.dm, red: bc.red}; } };
      if (intang > 0) { tryC(cnt); for (const s in cnt) { cnt[s]++; tryC(cnt); cnt[s]--; } for (const s in need) { if (!(s in cnt)) { cnt[s] = 1; tryC(cnt); delete cnt[s]; } } }
      else tryC(cnt);
      if (!best) return;
      if (top.length < K || bestSc > eff()) {
        if (bestSc <= floorExt && shareFloor) return;
        const idl = pick.map(p => p.i), kk = keyOf(idl); if (inTop.has(kk)) return;
        top.push({sc: bestSc, v: best.v, vr: best.vr, sets: best.sets, ids: idl, arts: best.arts, relic: best.relic, cd: best.cd, ad: best.ad, dm: best.dm, red: best.red}); inTop.add(kk); top.sort((a, b) => b.sc - a.sc); if (top.length > K) { for (const x of top.splice(K)) inTop.delete(keyOf(x.ids)); }
        if (top.length === K) { floor = top[K - 1].sc; if (shareFloor && floor > sentFloor + 1e-9) { sentFloor = floor; self.postMessage({type: "floor", v: floor}); } }
      }
    }
    const full = () => top.length >= K || (shareFloor && floorExt > -Infinity);
    function rec(d, partSc, partN) {
      if (stopped) return;
      if (d === n) { visited++; if ((visited & 4095) === 0 && Date.now() > deadline && mode !== "lin") stopped = true; leaf(partSc); return; }
      if (visited >= budget) return;
      let missing = 0; for (const s in need) { const m = need[s] - (cnt[s] || 0); if (m > 0) missing += m; }
      if (missing - (intang > 0 ? 1 : 0) > n - d) return;
      if (full()) { const fl = eff(); if (mode === "lin" ? partN + remMax[d] + setDyn(valN, cnt, intang, n - d) + capUBdyn(d) + artUB <= fl : mode === "close" ? closeUB(d, null, true) <= fl : goalUBdyn(d) <= fl) return; }
      if (mode !== "close") for (let k = 0; k < 8; k++) { if (mins[k] !== null && base[k] + acc[k] + remStat[k][d] + setDyn(valK[k], cnt, intang, n - d) + flatMax[k] + relAll[k] < mins[k]) return; if (maxs[k] != null && base[k] + acc[k] > maxs[k]) return; }
      const list = C[d];
      for (let j = 0; j < list.length; j++) {
        const c = list[j];
        if (full()) { const fl = eff();
          if (mode === "lin") { if (partN + c.scN + remMax[d + 1] + setUB + capUB(d + 1, c.v) + artUB <= fl) { if (!capW.length) break; continue; } }
          else if (mode === "close" ? closeUB(d + 1, c.v) <= fl : goalUB(d + 1, c.v) <= fl) continue; }
        enter(d, c); rec(d + 1, partSc + c.sc, partN + c.scN); leave(d, c);
        if (Date.now() - lastPost > 500) { lastPost = Date.now(); self.postMessage({type: "tick", visited: visitedAll + visited}); }
      }
    }
    function enter(d, c) { pick[d] = c; for (let k = 0; k < 8; k++) acc[k] += c.v[k]; if (c.set === INT) intang++; else cnt[c.set] = (cnt[c.set] || 0) + 1; }
    function leave(d, c) { if (c.set === INT) intang--; else { cnt[c.set]--; if (!cnt[c.set]) delete cnt[c.set]; } for (let k = 0; k < 8; k++) acc[k] -= c.v[k]; }
    // first two slots are split between the workers; yield after each branch so floor updates arrive
    const L0 = C[0], L1 = C[1]; let counter = 0, total = L0.length * L1.length, mine = 0;
    for (let a = 0; a < L0.length && !stopped; a++) {
      enter(0, L0[a]);
      for (let b = 0; b < L1.length && !stopped; b++) {
        if ((counter++ % parts) !== part) continue;
        if (mode !== "lin" && Date.now() > deadline) { stopped = true; break; }
        const ca = L0[a], cb = L1[b];
        if (full()) { const fl = eff(), ex = new Float64Array(8); for (let k = 0; k < 8; k++) ex[k] = cb.v[k];
          const ub = mode === "lin" ? ca.scN + cb.scN + remMax[2] + setUB + capUB(2, ex) + artUB : mode === "close" ? closeUB(2, ex) : goalUB(2, ex);
          if (ub <= fl) { mine++; continue; } }
        enter(1, cb); rec(2, ca.sc + cb.sc, ca.scN + cb.scN); leave(1, cb);
        mine++;
        if (onProgress && (mine & 7) === 0) onProgress(counter / total);
        if (Date.now() - lastYield > 20) { await yieldNow(); lastYield = Date.now(); }
        if (visited >= budget) break;
      }
      leave(0, L0[a]);
    }
    visitedAll += visited;
    return top;
  }

  if (cands.some(c => c.length === 0)) { self.postMessage({type: "done", top: [], visited: 0, empty: true, proven: true}); return; }
  const prog = p => self.postMessage({type: "progress", p, visited: visitedAll});

  if (close) {   // candidate order: runes that help the limited stats first (weights only break ties)
    const wc = w.map((x, k) => (mins[k] !== null ? 1 : 0) + (maxs[k] != null ? -1 : 0) + 1e-3 * x);
    const top = await search(wc, 0, topK, "close", true, Infinity, prog);
    self.postMessage({type: "done", top, visited: visitedAll, proven: !stopped}); return;
  }
  if (lin) {
    const top = await search(w, wEff, topK, "lin", true, Infinity, prog);
    self.postMessage({type: "done", top, visited: visitedAll, proven: true}); return;
  }

  // phase 1: weighted searches along the goal's gradient
  const grad = b => { const gv = x => goalCore(x, b.cd, b.ad, b.dm, b.red), v = b.v, f0 = gv(v) || 1; return w.map((_, k) => { if (cap.includes(k) && v[k] >= CAP) return 0; const x = v.slice(); x[k] += norm[k]; return Math.max(0, (gv(x) - f0) / f0 * 10); }); };
  const key = wv => wv.map(x => x.toFixed(2)).join(",");
  const pool = new Map(), tried = new Set(), queue = [w];
  const MAXPASS = 3; let pass = 0; // only needs a good starting floor, phase 2 is exact
  while (queue.length && pass < MAXPASS) {
    const wv = queue.shift(), kk = key(wv); if (tried.has(kk)) continue; tried.add(kk); pass++;
    const top = await search(wv, 0, 40, "lin", false, 300000 / parts, null);
    let best = null;
    for (const b0 of top) { const bc = bestCombo(b0.vr, null); if (!bc) continue;
      const b = {...b0, sc: bc.sc, v: bc.v, arts: bc.arts, relic: bc.relic, cd: bc.cd, ad: bc.ad, dm: bc.dm, red: bc.red}, id = b.ids.slice().sort().join(","), sc = b.sc;
      if (!pool.has(id) || pool.get(id).sc < sc) pool.set(id, b); if (!best || sc > best.sc) best = b; }
    self.postMessage({type: "progress", p: 0.3 * pass / MAXPASS, visited: visitedAll});
    if (best) { const g = grad(best); if (g.some(x => x > 0)) queue.unshift(g); }
  }
  const p1 = [...pool.values()].sort((a, b) => b.sc - a.sc).slice(0, topK);
  // share phase-1 results, wait for the global floor from the main thread
  await new Promise(r => { go = r; self.postMessage({type: "p1done", top: p1, visited: visitedAll}); });
  // phase 2: exact search on the goal itself, seeded with phase-1 builds of this worker
  const top = await search(w, 0, topK, "goal", true, Infinity, p => prog(0.3 + 0.7 * p), p1);
  self.postMessage({type: "done", top, visited: visitedAll, proven: !stopped});
}
