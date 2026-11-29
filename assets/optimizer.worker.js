// Rune optimizer worker: exact branch and bound over the candidate runes per slot.
// Several workers share one search: each takes every n-th branch of the first two slots and
// they exchange their current "k-th best" score so all of them can prune with the best known floor.
// Goal "lin": weighted stats, exact. Stats above the 100% cap (CRI Rate, RES, ACC) do not count.
// Goals "dmg", "avg", "ehp", "ehpb": phase 1 runs weighted searches that follow the goal's gradient
// to find strong builds fast; phase 2 is an exact search with a bound that is valid because every
// goal only grows with each stat. Phase 2 stops at a time limit and then reports "not proven".
let floorExt = -Infinity, go = null;
const yieldNow = () => new Promise(r => setTimeout(r, 0));
self.onmessage = (e) => {
  const d = e.data;
  if (d.type === "floor") { if (d.v > floorExt) floorExt = d.v; }
  else if (d.type === "phase2") { floorExt = Math.max(floorExt, d.floor); if (go) go(); }
  else run(d);
};

async function run(msg) {
  const {base, cands, setBonus, setNeed, reqSets, noBroken, mins, maxs = [], w, norm, wEff, topK, INT,
         goal = "lin", cap = [], dmg = null, part = 0, parts = 1, timeLimit = 20000} = msg;
  const CAP = 100, lin = goal === "lin", n = 6;
  const mult = dmg ? new Function("a", "d", "h", "s", "return " + dmg.expr) : null;
  const goalVal = v => {
    if (goal === "ehp") return v[0] * (1142 + 3.572 * v[2]) / 1000;
    if (goal === "ehpb") return v[0] * (1142 + 3.572 * v[2] * 0.3) / 1000;
    const m = mult(v[1], v[2], v[0], v[3]) * dmg.hits; if (dmg.fixed) return m;
    return goal === "dmg" ? m * (1 + dmg.su + v[5] / 100) : m * (1 + dmg.su + Math.min(v[4], CAP) / 100 * v[5] / 100);
  };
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
    const valN = {}; for (const sid of setIds) valN[sid] = Math.max(0, bonusN(sid));
    const valK = []; for (let k = 0; k < 8; k++) { valK.push({}); for (const sid of setIds) valK[k][sid] = setBonus[sid][k]; }
    const relK = []; for (let k = 0; k < 8; k++) if (wv[k] > 0 || mins[k] !== null) relK.push(k);
    const top = seed ? seed.slice() : []; const keyOf = idl => idl.slice().sort((x, y) => x - y).join(","); const inTop = new Set(top.map(b => keyOf(b.ids))); let floor = top.length >= K ? top[K - 1].sc : -Infinity, visited = 0, sentFloor = -Infinity;
    const cnt = {}; let intang = 0; const pick = new Array(n); const acc = new Float64Array(8), vOpt = new Float64Array(8);
    const eff = () => Math.max(floor, shareFloor ? floorExt : -Infinity);
    const capUB = (d, extra) => { let s = 0; for (const k of capW) { const hi = Math.max(CAP, base[k]); s += wv[k] * (Math.min(hi, base[k] + acc[k] + (extra ? extra[k] : 0) + remStat[k][d] + setUBstat[k]) - base[k]) / norm[k]; } return s; };
    const capUBdyn = d => { let s = 0; for (const k of capW) { const hi = Math.max(CAP, base[k]); s += wv[k] * (Math.min(hi, base[k] + acc[k] + remStat[k][d] + setDyn(valK[k], cnt, intang, n - d)) - base[k]) / norm[k]; } return s; };
    const goalUBdyn = d => { for (let k = 0; k < 8; k++) vOpt[k] = base[k] + acc[k] + remStat[k][d] + (relK.includes(k) ? setDyn(valK[k], cnt, intang, n - d) : setUBstat[k]); return goalVal(vOpt); };
    const goalUB = (d, extra) => { for (let k = 0; k < 8; k++) vOpt[k] = base[k] + acc[k] + (extra ? extra[k] : 0) + remStat[k][d] + setUBstat[k]; return goalVal(vOpt); };
    function leaf(partSc) {
      let best = null, bestSc = -Infinity;
      const tryC = (c) => { const dn = done(c);
        const have = {}; for (const s of dn) have[s] = (have[s] || 0) + setNeed[s];
        for (const s in need) if ((have[s] || 0) < need[s]) return;
        if (noBroken) { let used = 0; for (const s of dn) used += setNeed[s]; if (used < 6) return; }
        const v = new Float64Array(8); for (let k = 0; k < 8; k++) v[k] = base[k] + acc[k];
        for (const s of dn) { const b = setBonus[s]; if (b) for (let k = 0; k < 8; k++) v[k] += b[k]; }
        for (let k = 0; k < 8; k++) { if (mins[k] !== null && v[k] < mins[k]) return; if (maxs[k] != null && v[k] > maxs[k]) return; }
        let sc;
        if (mode === "lin") { sc = partSc; for (const s of dn) sc += bonusScore(s); sc -= overPenalty(v); } else sc = goalVal(v);
        if (sc > bestSc) { bestSc = sc; best = {v: Array.from(v), sets: dn}; } };
      if (intang > 0) { tryC(cnt); for (const s in cnt) { cnt[s]++; tryC(cnt); cnt[s]--; } for (const s in need) { if (!(s in cnt)) { cnt[s] = 1; tryC(cnt); delete cnt[s]; } } }
      else tryC(cnt);
      if (!best) return;
      if (top.length < K || bestSc > eff()) {
        if (bestSc <= floorExt && shareFloor) return;
        const idl = pick.map(p => p.i), kk = keyOf(idl); if (inTop.has(kk)) return;
        top.push({sc: bestSc, v: best.v, sets: best.sets, ids: idl}); inTop.add(kk); top.sort((a, b) => b.sc - a.sc); if (top.length > K) { for (const x of top.splice(K)) inTop.delete(keyOf(x.ids)); }
        if (top.length === K) { floor = top[K - 1].sc; if (shareFloor && floor > sentFloor + 1e-9) { sentFloor = floor; self.postMessage({type: "floor", v: floor}); } }
      }
    }
    const full = () => top.length >= K || (shareFloor && floorExt > -Infinity);
    function rec(d, partSc, partN) {
      if (stopped) return;
      if (d === n) { visited++; if ((visited & 4095) === 0 && Date.now() > deadline && mode === "goal") stopped = true; leaf(partSc); return; }
      if (visited >= budget) return;
      let missing = 0; for (const s in need) { const m = need[s] - (cnt[s] || 0); if (m > 0) missing += m; }
      if (missing - (intang > 0 ? 1 : 0) > n - d) return;
      if (full()) { const fl = eff(); if (mode === "lin" ? partN + remMax[d] + setDyn(valN, cnt, intang, n - d) + capUBdyn(d) <= fl : goalUBdyn(d) <= fl) return; }
      for (let k = 0; k < 8; k++) { if (mins[k] !== null && base[k] + acc[k] + remStat[k][d] + setDyn(valK[k], cnt, intang, n - d) < mins[k]) return; if (maxs[k] != null && base[k] + acc[k] > maxs[k]) return; }
      const list = C[d];
      for (let j = 0; j < list.length; j++) {
        const c = list[j];
        if (full()) { const fl = eff();
          if (mode === "lin") { if (partN + c.scN + remMax[d + 1] + setUB + capUB(d + 1, c.v) <= fl) { if (!capW.length) break; continue; } }
          else if (goalUB(d + 1, c.v) <= fl) continue; }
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
        if (mode === "goal" && Date.now() > deadline) { stopped = true; break; }
        const ca = L0[a], cb = L1[b];
        if (full()) { const fl = eff(), ex = new Float64Array(8); for (let k = 0; k < 8; k++) ex[k] = cb.v[k];
          const ub = mode === "lin" ? ca.scN + cb.scN + remMax[2] + setUB + capUB(2, ex) : goalUB(2, ex);
          if (ub <= fl) { mine++; continue; } }
        enter(1, cb); rec(2, ca.sc + cb.sc, ca.scN + cb.scN); leave(1, cb);
        mine++;
        if (onProgress && (mine & 7) === 0) onProgress(counter / total);
        await yieldNow();
        if (visited >= budget) break;
      }
      leave(0, L0[a]);
    }
    visitedAll += visited;
    return top;
  }

  if (cands.some(c => c.length === 0)) { self.postMessage({type: "done", top: [], visited: 0, empty: true, proven: true}); return; }
  const prog = p => self.postMessage({type: "progress", p, visited: visitedAll});

  if (lin) {
    const top = await search(w, wEff, topK, "lin", true, Infinity, prog);
    self.postMessage({type: "done", top, visited: visitedAll, proven: true}); return;
  }

  // phase 1: weighted searches along the goal's gradient
  const grad = v => { const f0 = goalVal(v) || 1; return w.map((_, k) => { if (cap.includes(k) && v[k] >= CAP) return 0; const x = v.slice(); x[k] += norm[k]; return Math.max(0, (goalVal(x) - f0) / f0 * 10); }); };
  const key = wv => wv.map(x => x.toFixed(2)).join(",");
  const pool = new Map(), tried = new Set(), queue = [w];
  const MAXPASS = 3; let pass = 0; // only needs a good starting floor, phase 2 is exact
  while (queue.length && pass < MAXPASS) {
    const wv = queue.shift(), kk = key(wv); if (tried.has(kk)) continue; tried.add(kk); pass++;
    const top = await search(wv, 0, 40, "lin", false, 300000 / parts, null);
    let best = null;
    for (const b of top) { const id = b.ids.slice().sort().join(","), sc = goalVal(b.v);
      if (!pool.has(id) || pool.get(id).sc < sc) pool.set(id, {...b, sc}); if (!best || sc > best.sc) best = {...b, sc}; }
    self.postMessage({type: "progress", p: 0.3 * pass / MAXPASS, visited: visitedAll});
    if (best) { const g = grad(best.v); if (g.some(x => x > 0)) queue.unshift(g); }
  }
  const p1 = [...pool.values()].sort((a, b) => b.sc - a.sc).slice(0, topK);
  // share phase-1 results, wait for the global floor from the main thread
  await new Promise(r => { go = r; self.postMessage({type: "p1done", top: p1, visited: visitedAll}); });
  // phase 2: exact search on the goal itself, seeded with phase-1 builds of this worker
  const top = await search(w, 0, topK, "goal", true, Infinity, p => prog(0.3 + 0.7 * p), p1);
  self.postMessage({type: "done", top, visited: visitedAll, proven: !stopped});
}
