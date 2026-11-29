// Rune optimizer: branch and bound over the candidates per slot.
// Goal "lin": weighted stats; stats above the 100% cap (CRI Rate, RES, ACC) are not counted.
// Goals "dmg", "avg", "ehp", "ehpb" are nonlinear. They run several weighted searches whose weights
// follow the goal's gradient (plus variations), then rank every build found by the real goal value.
self.onmessage = (e)=>{
  const {base, cands, setBonus, setNeed, reqSets, noBroken, mins, maxs=[], w, norm, wEff, topK, INT, goal="lin", cap=[], dmg=null} = e.data;
  const CAP=100, lin = goal==="lin", n=6;
  const mult = dmg ? new Function("a","d","h","s","return "+dmg.expr) : null;
  const goalVal = v=>{
    if(goal==="ehp") return v[0]*(1142+3.572*v[2])/1000;
    if(goal==="ehpb") return v[0]*(1142+3.572*v[2]*0.3)/1000;
    const m=mult(v[1],v[2],v[0],v[3])*dmg.hits; if(dmg.fixed) return m;
    return goal==="dmg" ? m*(1+dmg.su+v[5]/100) : m*(1+dmg.su+Math.min(v[4],CAP)/100*v[5]/100);
  };
  const ids=Object.keys(setNeed).map(Number);
  const b2=ids.filter(s=>setNeed[s]===2), b4=ids.filter(s=>setNeed[s]===4);
  const mx=(arr,f)=>arr.length?Math.max(0,...arr.map(f)):0;
  const need={}; for(const s of reqSets) need[s]=(need[s]||0)+setNeed[s];
  const order=[0,1,2,3,4,5].sort((a,b)=>cands[a].length-cands[b].length);
  const done=c=>{ const out=[]; for(const s in c){ const nd=setNeed[s]||0; if(nd>0){ const k=Math.floor(c[s]/nd); for(let i=0;i<(nd===4?Math.min(1,k):k);i++) out.push(+s);} } return out; };
  let visitedAll=0, lastPost=Date.now();

  // one weighted search (cands: per slot array of {i, set, v:[8], eff})
  function search(w, wEff, topK, onProgress, budget=Infinity){
    const score = v=>{ let s=0; for(let k=0;k<8;k++) s+=w[k]*v[k]/norm[k]; return s; };
    // bound part without the capped stats; capped stats are bounded separately with min(cap, best case)
    const capW = cap.filter(k=>w[k]>0);
    const scoreN = v=>{ let s=score(v); for(const k of capW) s-=w[k]*v[k]/norm[k]; return s; };
    const bonusScore = sid=>{ const b=setBonus[sid]; return b? score(b):0; };
    const overPenalty = v=>{ let p=0; for(const k of cap){ const o=v[k]-Math.max(CAP,base[k]); if(o>0) p+=w[k]*o/norm[k]; } return p; };
    const C=order.map(s=>cands[s].map(c=>({...c, sc:score(c.v)+wEff*c.eff/100, scN:scoreN(c.v)+wEff*c.eff/100})).sort((a,b)=>b.sc-a.sc));
    const remMax=new Float64Array(n+1), remStat=[]; for(let k=0;k<8;k++) remStat.push(new Float64Array(n+1));
    for(let d=n-1;d>=0;d--){ remMax[d]=remMax[d+1]+(C[d].length?Math.max(...C[d].map(c=>c.scN)):0);
      for(let k=0;k<8;k++) remStat[k][d]=remStat[k][d+1]+(C[d].length?Math.max(...C[d].map(c=>c.v[k])):0); }
    const bonusN = sid=>{ const b=setBonus[sid]; return b? scoreN(b):0; };
    const setUB=Math.max(3*mx(b2,bonusN), mx(b4,bonusN)+mx(b2,bonusN));
    const setUBstat=[]; for(let k=0;k<8;k++) setUBstat.push(Math.max(3*mx(b2,s=>setBonus[s][k]), mx(b4,s=>setBonus[s][k])+mx(b2,s=>setBonus[s][k])));
    const top=[]; let floor=-Infinity, visited=0;
    const cnt={}; let intang=0; const pick=new Array(n); const acc=new Float64Array(8);
    function leaf(partSc){
      let best=null, bestSc=-Infinity;
      const tryC=(c)=>{ const d=done(c);
        const have={}; for(const s of d) have[s]=(have[s]||0)+setNeed[s];
        for(const s in need) if((have[s]||0)<need[s]) return;
        if(noBroken){ let used=0; for(const s of d) used+=setNeed[s]; if(used<6) return; }
        const v=new Float64Array(8); for(let k=0;k<8;k++) v[k]=base[k]+acc[k];
        for(const s of d){ const b=setBonus[s]; if(b) for(let k=0;k<8;k++) v[k]+=b[k]; }
        for(let k=0;k<8;k++) if(mins[k]!==null && v[k]<mins[k]) return;
        for(let k=0;k<8;k++) if(maxs[k]!=null && v[k]>maxs[k]) return;
        let sc=partSc; for(const s of d) sc+=bonusScore(s); sc-=overPenalty(v);
        if(sc>bestSc){ bestSc=sc; best={v:Array.from(v), sets:d}; } };
      if(intang>0){ tryC(cnt); for(const s in cnt){ cnt[s]++; tryC(cnt); cnt[s]--; } for(const s in need){ if(!(s in cnt)){ cnt[s]=1; tryC(cnt); delete cnt[s]; } } }
      else tryC(cnt);
      if(!best) return;
      if(top.length<topK || bestSc>floor){
        top.push({sc:bestSc, v:best.v, sets:best.sets, ids:pick.map(p=>p.i)}); top.sort((a,b)=>b.sc-a.sc); if(top.length>topK) top.length=topK;
        if(top.length===topK) floor=top[topK-1].sc;
      }
    }
    // upper bound of the capped stats' contribution, given what is already picked (acc) plus extra
    const capUB=(d, extra)=>{ let s=0; for(const k of capW){ const hi=Math.max(CAP,base[k]); s+=w[k]*(Math.min(hi, base[k]+acc[k]+(extra?extra[k]:0)+remStat[k][d]+setUBstat[k])-base[k])/norm[k]; } return s; };
    function rec(d, partSc, partN){
      if(visited>=budget) return;
      if(d===n){ visited++; leaf(partSc); return; }
      // set feasibility: missing pieces must fit in remaining slots (+intangibles count once)
      let missing=0; for(const s in need){ const m=need[s]-(cnt[s]||0); if(m>0) missing+=m; }
      if(missing - (intang>0?1:0) > n-d) return;
      if(top.length===topK && partN+remMax[d]+setUB+capUB(d) <= floor) return;
      for(let k=0;k<8;k++) if(mins[k]!==null && base[k]+acc[k]+remStat[k][d]+setUBstat[k] < mins[k]) return;
      for(let k=0;k<8;k++) if(maxs[k]!=null && base[k]+acc[k] > maxs[k]) return; // runes only add stats
      const list=C[d];
      for(let j=0;j<list.length;j++){
        const c=list[j];
        if(top.length===topK && partN+c.scN+remMax[d+1]+setUB+capUB(d+1,c.v) <= floor){ if(!capW.length) break; continue; } // sorted desc
        pick[d]=c; for(let k=0;k<8;k++) acc[k]+=c.v[k];
        if(c.set===INT) intang++; else cnt[c.set]=(cnt[c.set]||0)+1;
        rec(d+1, partSc+c.sc, partN+c.scN);
        if(c.set===INT) intang--; else { cnt[c.set]--; if(!cnt[c.set]) delete cnt[c.set]; }
        for(let k=0;k<8;k++) acc[k]-=c.v[k];
        if(d===0 && onProgress) onProgress((j+1)/list.length, visitedAll+visited);
        else if(Date.now()-lastPost>400){ lastPost=Date.now(); self.postMessage({type:"tick", visited:visitedAll+visited}); }
      }
    }
    rec(0,0,0);
    visitedAll+=visited;
    return top;
  }

  if(C_empty()){ self.postMessage({type:"done", top:[], visited:0, empty:true}); return; }
  function C_empty(){ return cands.some(c=>c.length===0); }

  if(lin){
    const top=search(w, wEff, topK, (p,v)=>self.postMessage({type:"progress", p, visited:v}));
    self.postMessage({type:"done", top, visited:visitedAll}); return;
  }

  // nonlinear goal
  const grad = v=>{ const f0=goalVal(v)||1; return w.map((_,k)=>{ if(cap.includes(k) && v[k]>=CAP) return 0; const x=v.slice(); x[k]+=norm[k]; return Math.max(0,(goalVal(x)-f0)/f0*10); }); };
  const key = wv=>wv.map(x=>x.toFixed(2)).join(",");
  const pool=new Map(), tried=new Set();
  const queue=[w];
  const nz=w.map((x,k)=>x>0?k:-1).filter(k=>k>=0);
  for(const k of nz) for(const f of [0.5,2]){ const x=w.slice(); x[k]*=f; queue.push(x); }
  const MAXPASS=queue.length+4; let pass=0;
  while(queue.length && pass<MAXPASS){
    const wv=queue.shift(), kk=key(wv); if(tried.has(kk)) continue; tried.add(kk); pass++;
    const top=search(wv, 0, 50, null, 600000);
    let best=null;
    for(const b of top){
      const id=b.ids.slice().sort().join(",");
      const sc=goalVal(b.v);
      if(!pool.has(id) || pool.get(id).sc<sc) pool.set(id,{...b, sc});
      if(!best || sc>best.sc) best={...b, sc};
    }
    self.postMessage({type:"progress", p:Math.min(1,pass/MAXPASS), visited:visitedAll});
    if(best){ const g=grad(best.v); if(g.some(x=>x>0)) queue.unshift(g); } // follow the goal from the best build so far
  }
  const top=[...pool.values()].sort((a,b)=>b.sc-a.sc).slice(0,topK);
  self.postMessage({type:"done", top, visited:visitedAll});
};
