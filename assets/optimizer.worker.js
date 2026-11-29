// Rune-Optimizer: Branch-and-Bound über die Kandidaten je Slot.
self.onmessage = (e)=>{
  const {base, cands, setBonus, setNeed, reqSets, noBroken, mins, w, norm, wEff, topK, INT} = e.data;
  // cands: per slot array of {i, set, v:[8], eff}
  const score = v=>{ let s=0; for(let k=0;k<8;k++) s+=w[k]*v[k]/norm[k]; return s; };
  const bonusScore = sid=>{ const b=setBonus[sid]; return b? score(b):0; };
  // per-set completion counts
  const order=[0,1,2,3,4,5].sort((a,b)=>cands[a].length-cands[b].length);
  const C=order.map(s=>cands[s].map(c=>({...c, sc:score(c.v)+wEff*c.eff/100})).sort((a,b)=>b.sc-a.sc));
  // upper bounds for remaining slots
  const n=6, remMax=new Float64Array(n+1), remStat=[]; for(let k=0;k<8;k++) remStat.push(new Float64Array(n+1));
  for(let d=n-1;d>=0;d--){ remMax[d]=remMax[d+1]+(C[d].length?Math.max(...C[d].map(c=>c.sc)):0);
    for(let k=0;k<8;k++) remStat[k][d]=remStat[k][d+1]+(C[d].length?Math.max(...C[d].map(c=>c.v[k])):0); }
  const ids=Object.keys(setNeed).map(Number);
  const b2=ids.filter(s=>setNeed[s]===2), b4=ids.filter(s=>setNeed[s]===4);
  const mx=(arr,f)=>arr.length?Math.max(0,...arr.map(f)):0;
  const setUB=Math.max(3*mx(b2,bonusScore), mx(b4,bonusScore)+mx(b2,bonusScore));
  const setUBstat=[]; for(let k=0;k<8;k++) setUBstat.push(Math.max(3*mx(b2,s=>setBonus[s][k]), mx(b4,s=>setBonus[s][k])+mx(b2,s=>setBonus[s][k])));
  const need={}; for(const s of reqSets) need[s]=(need[s]||0)+setNeed[s];
  const top=[]; let floor=-Infinity, visited=0, total=1; for(const c of C) total*=Math.max(1,c.length);
  const cnt={}; let intang=0; const pick=new Array(n); const acc=new Float64Array(8);
  const done=c=>{ const out=[]; for(const s in c){ const nd=setNeed[s]||0; if(nd>0){ const k=Math.floor(c[s]/nd); for(let i=0;i<(nd===4?Math.min(1,k):k);i++) out.push(+s);} } return out; };
  function leaf(partSc){
    let best=null, bestSc=-Infinity;
    const tryC=(c)=>{ const d=done(c);
      // required sets satisfied?
      const have={}; for(const s of d) have[s]=(have[s]||0)+setNeed[s];
      for(const s in need) if((have[s]||0)<need[s]) return;
      if(noBroken){ let used=0; for(const s of d) used+=setNeed[s]; if(used<6) return; }
      const v=new Float64Array(8); for(let k=0;k<8;k++) v[k]=base[k]+acc[k];
      for(const s of d){ const b=setBonus[s]; if(b) for(let k=0;k<8;k++) v[k]+=b[k]; }
      for(let k=0;k<8;k++) if(mins[k]!==null && v[k]<mins[k]) return;
      let sc=partSc; for(const s of d) sc+=bonusScore(s);
      if(sc>bestSc){ bestSc=sc; best={v:Array.from(v), sets:d}; } };
    if(intang>0){ tryC(cnt); for(const s in cnt){ cnt[s]++; tryC(cnt); cnt[s]--; } for(const s in need){ if(!(s in cnt)){ cnt[s]=1; tryC(cnt); delete cnt[s]; } } }
    else tryC(cnt);
    if(!best) return;
    if(top.length<topK || bestSc>floor){
      top.push({sc:bestSc, v:best.v, sets:best.sets, ids:pick.map(p=>p.i)}); top.sort((a,b)=>b.sc-a.sc); if(top.length>topK) top.length=topK;
      if(top.length===topK) floor=top[topK-1].sc;
    }
  }
  let lastPost=Date.now(), stop=false;
  function rec(d, partSc){
    if(stop) return;
    if(d===n){ visited++; leaf(partSc); return; }
    // set feasibility: missing pieces must fit in remaining slots (+intangibles count once)
    let missing=0; for(const s in need){ const m=need[s]-(cnt[s]||0); if(m>0) missing+=m; }
    if(missing - (intang>0?1:0) > n-d) return;
    if(top.length===topK && partSc+remMax[d]+setUB <= floor) return;
    for(let k=0;k<8;k++) if(mins[k]!==null && base[k]+acc[k]+remStat[k][d]+setUBstat[k] < mins[k]) return;
    const list=C[d];
    for(let j=0;j<list.length;j++){
      const c=list[j];
      if(top.length===topK && partSc+c.sc+remMax[d+1]+setUB <= floor) break; // sorted desc
      pick[d]=c; for(let k=0;k<8;k++) acc[k]+=c.v[k];
      if(c.set===INT) intang++; else cnt[c.set]=(cnt[c.set]||0)+1;
      rec(d+1, partSc+c.sc);
      if(c.set===INT) intang--; else { cnt[c.set]--; if(!cnt[c.set]) delete cnt[c.set]; }
      for(let k=0;k<8;k++) acc[k]-=c.v[k];
      if(d===0){ self.postMessage({type:"progress", p:(j+1)/list.length, visited}); }
      else if(Date.now()-lastPost>400){ lastPost=Date.now(); self.postMessage({type:"tick", visited}); }
    }
  }
  if(C.some(c=>c.length===0)){ self.postMessage({type:"done", top:[], visited:0, empty:true}); return; }
  rec(0,0);
  self.postMessage({type:"done", top, visited});
};