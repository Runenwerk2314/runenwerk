"use strict";
/* Overview: account dashboard built only from the imported export (profile, resources, collection, PvP,
   rune and artifact verdicts, dungeon pool scores and a "farm next" hint). Scores and grades are Runenwerk's own
   and use only this account's data; there is no comparison with other players. */
const Overview = (() => {
  const $ = id => document.getElementById(id);
  // rating ids: tier·1000 + level (1–3); 1 Challenger, 2 Fighter, 3 Conqueror, 4 Punisher, 5 Guardian, 6001 Legend
  // (checked in-game by Momo: RTA 3002 = Conqueror II)
  const TIERS = {1:"Challenger",2:"Fighter",3:"Conqueror",4:"Punisher",5:"Guardian"};
  const RATING = {6001:"Legend"};
  for(const [t,n] of Object.entries(TIERS)) [1,2,3].forEach(l=>RATING[t*1000+l]=n+" "+"I".repeat(l));
  const ratingName = id => RATING[id] || (id ? "Rank "+id : "Unranked");
  // in-game emblem (images/ranks/<tier>-<level>.png, Legend: legend.png); unknown ids stay text
  const ratingEmblem = (id, size) => { const t=TIERS[Math.floor(id/1000)], l=id%1000, n=esc(ratingName(id));
    const src = id===6001 ? "images/ranks/legend.png" : t&&l>=1&&l<=3 ? `images/ranks/${t.toLowerCase()}-${l}.png` : "";
    return src ? `<img class="oemb" src="${src}" alt="${n}" title="${n}" height="${size}">` : `<span class="orank">${n}</span>`; };
  // rune sets per Cairos dungeon (B12), artifact dungeons by artifact kind
  const RUNE_DUNGEONS = [
    {key:"gk", name:"Giant's Keep", sets:[1,3,4,8,10]},
    {key:"dl", name:"Dragon's Lair", sets:[2,6,7,13,16,17]},
    {key:"nc", name:"Necropolis", sets:[5,11,14,15,18]}];
  const ART_DUNGEONS = [
    {key:"sf", name:"Steel Fortress", kind:1, what:"Element artifacts"},
    {key:"pc", name:"Punisher's Crypt", kind:2, what:"Archetype artifacts"}];
  // own grade scale; rune scores = avg efficiency %, artifact scores = avg artifact efficiency %
  const GRADES = ["D","C","B","A","S"];
  const RUNE_STEPS = [0,70,80,90,100];
  const ART_STEPS = [0,70,80,88,95];
  const gradeOf = (v, steps) => { let i=0; while(i+1<steps.length && v>=steps[i+1]) i++;
    const next = steps[i+1], prog = next===undefined ? 1 : (v-steps[i])/(next-steps[i]);
    return {i, g:GRADES[i], next: next===undefined?null:{g:GRADES[i+1], need:next-v}, pos:i+Math.max(0,Math.min(1,prog))}; };
  const gradeBadge = (gr, title) => `<span class="ogrd g${gr.i}" title="${esc(title||"Runenwerk grade "+gr.g)}">${gr.g}</span>`;

  /* ---------- keep line + verdicts (also used by the Runes and Artifacts filters) ---------- */
  const LS_KEEP = "runenwerk.keepLine";
  const loadKeep = () => { try{ const v=localStorage.getItem(LS_KEEP); return v&&v!=="auto"&&!isNaN(+v)?+v:"auto"; }catch(e){ return "auto"; } };
  let keepSetting = loadKeep();
  const pctile = (arr, p) => { if(!arr.length) return null; const s=[...arr].sort((a,b)=>a-b); return s[Math.min(s.length-1, Math.max(0, Math.floor(p*(s.length-1))))]; };
  function autoKeep(){ const v=pctile(DB.runes.filter(r=>r.unit&&r.level>=12).map(r=>r.eff), 0.25); return v==null?80:Math.round(v); }
  const keepLine = () => keepSetting==="auto" ? autoKeep() : keepSetting;
  function autoArtKeep(){ const v=pctile((DB.arts||[]).filter(a=>a.unit).map(artEff), 0.25); return v==null?40:Math.round(v); }

  // best efficiency after one gem: swap the weakest substat for the strongest legend gem that fits (gem resets that grind)
  const GEM = {1:580,2:13,3:40,4:13,5:40,6:13,8:10,9:9,10:10,11:11,12:11};
  function gemEff(r){
    if(r.subs.some(s=>s.gem) || !r.subs.length) return r.eff;
    const taken=new Set([r.main[0], ...(r.innate?[r.innate[0]]:[]), ...r.subs.map(s=>s.t)]);
    const ok=t=>!taken.has(t) && !(r.slot===1&&(t===5||t===6)) && !(r.slot===3&&(t===3||t===4));
    const best=Math.max(0,...Object.keys(GEM).map(Number).filter(ok).map(t=>GEM[t]/SUBMAX6[t]));
    const worst=Math.min(...r.subs.map(s=>(s.v+s.grind)/SUBMAX6[s.t]));
    return r.eff + Math.max(0,best-worst)/2.8*100;
  }
  // flat HP / ATK / DEF as main stat on slot 2, 4 or 6 is almost never worth gear: always Sell in the inventory
  const flatMain = r => (r.slot===2||r.slot===4||r.slot===6) && (r.main[0]===1||r.main[0]===3||r.main[0]===5);
  function runeVerdict(r, line){
    if(r.unit) return "keep";
    if(flatMain(r)) return "sell";
    if(r.level<12) return r.effMax>=line ? "power" : "sell";
    if(r.eff>=line) return "keep";
    return gemEff(r)>=line ? "gem" : "sell";
  }
  function artVerdict(a, line){
    if(a.unit) return "keep";
    if((a.level||0)<12) return artEffMax(a)>=line ? "power" : "sell";
    return artEff(a)>=line ? "keep" : "sell";
  }
  const VERD = {keep:["Keep","ok"], gem:["Gem","gem"], power:["Power-up","up"], sell:["Sell","bad"]};

  /* ---------- pools ---------- */
  // rune pool: +12 runes of the given sets; quality = avg efficiency of the best N runes per slot (an empty spot counts as 0)
  function runePool(sets, perSlot, line){
    const S=new Set(sets), L=DB.runes.filter(r=>S.has(r.set)&&r.level>=12);
    let sum=0; for(let s=1;s<=6;s++){ const top=L.filter(r=>r.slot===s).map(r=>r.eff).sort((a,b)=>b-a).slice(0,perSlot); sum+=top.reduce((x,y)=>x+y,0); }
    const spd=L.map(r=>r.subs.reduce((x,s)=>x+(s.t===8?s.v+s.grind:0),0)+(r.innate&&r.innate[0]===8?r.innate[1]:0)).filter(v=>v>0).sort((a,b)=>b-a).slice(0,5);
    return {score:sum/(6*perSlot), n:L.length, spd:spd.length?spd.reduce((x,y)=>x+y,0)/spd.length:0, depth:L.filter(r=>r.eff>=line).length, best:Math.max(0,...L.map(r=>r.eff))};
  }
  function artPool(kind, line){
    const L=(DB.arts||[]).filter(a=>a.kind===kind).map(artEff).sort((a,b)=>b-a);
    const top=L.slice(0,30);
    return {score:top.length?top.reduce((x,y)=>x+y,0)/30:0, n:L.length, best:L[0]||0, at:L.filter(v=>v>=line).length, last:top.length===30?top[29]:0};
  }

  /* ---------- own profile picture: the export only names the representative monster, so a picture can be picked here.
     It is shrunk to 128 px and kept in this browser's local storage only (never uploaded). ---------- */
  const LS_AVA = "runenwerk.avatar";
  const loadAva = () => { try{ const v=localStorage.getItem(LS_AVA); return v&&v.startsWith("data:image/")?v:null; }catch(e){ return null; } };
  function pickAva(){
    const inp=document.createElement("input"); inp.type="file"; inp.accept="image/*";
    inp.addEventListener("change",()=>{ const f=inp.files&&inp.files[0]; if(!f) return;
      const url=URL.createObjectURL(f), img=new Image();
      img.onload=()=>{ const S=128, c=document.createElement("canvas"); c.width=c.height=S; const k=Math.min(img.width,img.height);
        c.getContext("2d").drawImage(img,(img.width-k)/2,(img.height-k)/2,k,k,0,0,S,S); URL.revokeObjectURL(url);
        try{ localStorage.setItem(LS_AVA, c.toDataURL("image/jpeg",0.85)); }catch(e){} render(); };
      img.onerror=()=>URL.revokeObjectURL(url); img.src=url; });
    inp.click();
  }

  /* ---------- helpers ---------- */
  const num = v => v==null ? "–" : fmt(v);
  const wr = (w,l) => (w+l) ? (w/(w+l)*100).toFixed(1)+"%" : "–";
  const dateTxt = s => { if(!s) return ""; const d=new Date(String(s).replace(" ","T")+"Z"); return isNaN(d)?"":d.toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"}); };
  const iconImg = (u, size) => { const m=MONSTERS.get(u); return m&&m.image?`<img src="images/monsters/${encodeURIComponent(m.image)}" alt="" width="${size}" height="${size}" loading="lazy" onerror="this.remove()">`:""; };
  const elIcon = el => EL_FILE[el] ? `<img src="images/elements/${EL_FILE[el]}.png" alt="" width="18" height="18">` : "";
  const isNat5 = u => { const m=MONSTERS.get(u.master); return !!m && m.natStars>=5 && !m.homunculus && m.archetype!=="Material"; };
  const goBtn = (tab, label) => `<button type="button" class="btn ogo" data-go="${tab}">${esc(label)} →</button>`;
  const head = (title, sub, right) => `<div class="ohead"><div><h3>${esc(title)}</h3>${sub?`<p class="note">${sub}</p>`:""}</div>${right||""}</div>`;
  let elFilter = 0;

  /* ---------- sections ---------- */
  function profile(P){
    const w=DB.wizard, g=P&&P.guild, R=DB.runes, A=DB.arts||[];
    const R12=R.filter(r=>r.level>=12), top100=[...R12].sort((a,b)=>b.eff-a.eff).slice(0,100), avgTop=top100.length?top100.reduce((s,r)=>s+r.eff,0)/top100.length:0;
    const aTop=A.map(artEff).sort((a,b)=>b-a).slice(0,100), aAvg=aTop.length?aTop.reduce((x,y)=>x+y,0)/aTop.length:0;
    const rt=P&&P.rta, rep=P&&P.rep, own=DB.demo?null:loadAva();
    const at=P&&P.at ? new Date(P.at*1000).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}) : "";
    return `<div class="ocard oprof">
      <div class="oid"><button type="button" class="oava" data-ava="pick" title="${own?"Your own picture (only in this browser) · click to change":"Your representative monster from the game · click to use your own picture"}">${own?`<img src="${esc(own)}" alt="" width="64" height="64">`:rep?iconImg(rep,64):`<span class="mph">${esc((w.name||"?")[0])}</span>`}</button>
        <div><div class="oname">${esc(w.name)}</div><div class="note">Level ${esc(w.level)}${g&&g.name?" · "+esc(g.name):""}${at?" · export "+esc(at):""}</div>${own?`<button type="button" class="linkbtn" data-ava="reset">Use representative monster</button>`:""}</div></div>
      <div class="otiles">
        <button type="button" class="otile" data-go="runes"><span class="lbl">Runes · best 100</span><span class="big">${pct(avgTop)}%</span><span class="note">${fmt(R.length)} runes · avg efficiency of your best 100 (+12)</span></button>
        <button type="button" class="otile" data-go="artifacts"><span class="lbl">Artifacts · best 100</span><span class="big">${A.length?pct(aAvg)+"%":"–"}</span><span class="note">${fmt(A.length)} artifacts · avg efficiency of your best 100</span></button>
        <div class="otile"><span class="lbl">RTA · World Arena</span><span class="orankrow">${rt?ratingEmblem(rt.rating,44)+`<span class="big">${esc(ratingName(rt.rating))}</span>`:`<span class="big">–</span>`}</span><span class="note">${rt?`Season ${esc(rt.season)} · ${num(rt.w)}W ${num(rt.l)}L`:(DB.demo?"Load your JSON to see PvP data":"Load your JSON again to see PvP data")}</span></div>
      </div></div>`;
  }
  function resources(P){
    const r=P&&P.res; if(!r) return "";
    const it=[["Mana",num(r.mana)],["Crystals",num(r.crystal)],["Energy",`${num(r.energy)}<small> / ${num(r.energyMax)}</small>`],["Arena wings",`${num(r.wings)}<small> / ${num(r.wingsMax)}</small>`],["Glory points",num(r.glory)],["Guild points",num(r.guildPts)]];
    return `<div class="ocard ores"><div class="ostrip">${it.map(([l,v])=>`<div><span class="lbl">${l}</span><span class="v">${v}</span></div>`).join("")}</div></div>`;
  }
  function collection(){
    const U=DB.units, n5=U.filter(isNat5), per={1:0,2:0,3:0,4:0,5:0};
    for(const u of n5) per[u.el]=(per[u.el]||0)+1;
    const order=[2,1,3,4,5];
    let list=[...n5].sort((a,b)=>String(b.created||"").localeCompare(String(a.created||"")));
    if(elFilter) list=list.filter(u=>u.el===elFilter); else list=list.slice(0,6);
    const hasDates=n5.some(u=>u.created);
    return `<div class="ocard">${head("Monster collection","Click an element to see all its Nat 5★", goBtn("monsters","Monsters"))}
      <div class="ocoll">
        <div class="ocount"><div class="orow2"><div><span class="lbl">Monsters</span><span class="v">${fmt(U.length)}</span></div><div class="r"><span class="lbl">Nat 5★</span><span class="v">${fmt(n5.length)}</span></div></div>
          ${order.map(el=>`<button type="button" class="oel${elFilter===el?" on":""}" data-el="${el}" aria-pressed="${elFilter===el}">${elIcon(el)}<span>${ELEM[el]}</span><b>${per[el]||0}</b></button>`).join("")}</div>
        <div class="olatest"><span class="lbl">${elFilter?esc(ELEM[elFilter])+" Nat 5★":"Latest Nat 5★"}</span>
          <div class="omons">${list.length?list.map(u=>`<div class="omon"><span class="mpic elb${u.el}">${iconImg(u.master,64)}</span><b>${esc(u.name)}</b><span class="note">${hasDates?esc(dateTxt(u.created)):`${u.stars}★`}</span></div>`).join(""):`<p class="note">${n5.length?"None of this element.":"No Nat 5★ found."}</p>`}</div>
          ${!hasDates&&n5.length&&!DB.demo?`<p class="note">Load your JSON again to see summon dates.</p>`:""}</div>
      </div></div>`;
  }
  function pvp(P){
    const rt=P&&P.rta, ar=P&&P.arena, g=P&&P.guild;
    if(!rt&&!ar&&!g) return DB.demo?"":`<div class="ocard">${head("PvP","Load your JSON again to see World Arena, Arena and guild data.")}</div>`;
    const card=(title,sub,badge,big,stats,cls)=>`<div class="opvp ${cls}"><div class="ot"><div><b>${esc(title)}</b><span class="note">${sub}</span></div><div class="r">${big!=null?`<span class="big">${big}</span>`:""}${badge}</div></div>
      <div class="o3">${stats.map(([l,v,c])=>`<div><span class="lbl">${l}</span><span class="v ${c||""}">${v}</span></div>`).join("")}</div></div>`;
    let cards="";
    if(rt) cards+=card("World Arena",`Season ${esc(rt.season)}`,ratingEmblem(rt.rating,52),rt.score?fmt(rt.score):null,[["Wins",num(rt.w),"pos"],["Losses",num(rt.l),"neg"],["Win rate",wr(rt.w||0,rt.l||0)]],"rta");
    if(ar) cards+=card("Arena","Lifetime",ratingEmblem(ar.rating,52),num(ar.score),[["Wins",num(ar.w),"pos"],["Losses",num(ar.l),"neg"],["Win rate",wr(ar.w||0,ar.l||0)]],"arena");
    if(g) cards+=card("Guild",esc(g.name),"",null,[["Level",num(g.level)],["Members",`${num(g.members)}<small>/${num(g.max)}</small>`],["Guild XP",num(g.xp)]],"guild");
    let strip="";
    if(rt&&rt.begin&&rt.end){
      const now=(P.at||Date.now()/1000), day=Math.max(1,Math.floor((now-rt.begin)/86400)+1), len=Math.round((rt.end-rt.begin)/86400), left=Math.max(0,Math.ceil((rt.end-now)/86400));
      const battles=(rt.w||0)+(rt.l||0)+(rt.d||0);
      strip=`<div class="ostrip osea"><div><span class="lbl">Season ${esc(rt.season)}</span><span class="v">Day ${day}<small> of ${len}</small></span></div>
        <div><span class="lbl">Days left</span><span class="v">${left}</span></div><div><span class="lbl">Battles</span><span class="v">${fmt(battles)}</span></div>
        <div><span class="lbl">Win rate</span><span class="v">${wr(rt.w||0,rt.l||0)}<small> ${num(rt.w)}–${num(rt.l)}</small></span></div>
        <div><span class="lbl">Battles per day</span><span class="v">${(battles/day).toFixed(1)}</span></div>
</div>
        <p class="note">Streak, last 10 battles, first pick and most used picks need a battle log, which the export does not contain.</p>`;
    }
    return `<div class="ocard">${head("PvP",rt?`World Arena season ${esc(rt.season)} · ${esc(ratingName(rt.rating))}`:"")}<div class="opvps">${cards}</div>${strip}</div>`;
  }
  function runes(){
    const R=DB.runes, line=keepLine(), cnt={keep:0,gem:0,power:0,sell:0};
    for(const r of R) cnt[runeVerdict(r,line)]++;
    const eq=R.filter(r=>r.unit).length, auto=keepSetting==="auto";
    // set quality: the 4 sets you use most on monsters
    const used={}; for(const r of R) if(r.unit) used[r.set]=(used[r.set]||0)+1;
    const sets=Object.keys(used).map(Number).filter(s=>SETS[s]&&SETS[s][1]>0).sort((a,b)=>used[b]-used[a]).slice(0,4);
    const setCards=sets.map(s=>{ const p=runePool([s],5,line), gr=gradeOf(p.score,RUNE_STEPS);
      return `<button type="button" class="oset" data-set="${s}" title="Show ${esc(setName(s))} runes"><div class="ot"><b>${esc(setName(s))}</b>${gradeBadge(gr)}</div>
        <div class="o3"><div><span class="lbl">Quality</span><span class="v">${pct(p.score)}%</span></div><div><span class="lbl">SPD · top 5</span><span class="v">${p.spd.toFixed(1)}</span></div><div><span class="lbl">Runes</span><span class="v">${p.n}</span></div></div></button>`; }).join("");
    const R12=R.filter(r=>r.level>=12);
    return `<div class="ocard">${head("Runes","Click a verdict to open those runes", goBtn("runes","Rune list"))}
      <div class="okeep"><span class="lbl">Keep line</span><div class="seg chips" role="group" aria-label="Keep line"><button type="button" class="chip" data-keep="auto" aria-pressed="${auto}">Auto · ${autoKeep()}%</button><button type="button" class="chip" data-keep="manual" aria-pressed="${!auto}">Manual</button></div>
        <input type="number" id="ovKeep" min="40" max="140" step="1" value="${line}" aria-label="Keep line in efficiency %" ${auto?"hidden":""}>
        <span class="note">${auto?"Auto = the weakest quarter of the +12 runes on your monsters starts here.":"Runes at or above this efficiency are kept."}</span></div>
      <div class="ostrip overd">
        <div><span class="lbl">Total</span><span class="v">${fmt(R.length)}</span></div><div><span class="lbl">Equipped</span><span class="v">${fmt(eq)}</span></div><div><span class="lbl">Inventory</span><span class="v">${fmt(R.length-eq)}</span></div>
        ${Object.entries(VERD).map(([k,[l,c]])=>`<button type="button" class="ov ${c}" data-verdict="${k}" title="${esc(verdHelp(k,line))}"><span class="lbl"><i></i>${l}</span><span class="v">${fmt(cnt[k])}</span></button>`).join("")}</div>
      <div class="orun2"><div><span class="lbl">Set quality · your most used sets</span><div class="osets">${setCards||`<p class="note">No runes on monsters yet.</p>`}</div></div>
        <div class="chart"><span class="lbl">Efficiency of your +12 runes</span>${histogram(R12.map(r=>r.eff),40,125,5,"%")}</div></div>
    </div>`;
  }
  /* ---------- speed: SPD substats per set (substat + grind + innate; slot 2 SPD main stat not counted) ---------- */
  const SPD_SETS=[3,13,10,15,8,5,11,1,2,4,6,7,14,16,17,18,19,20,21,22,23,24];
  const runeSpd = r => r.subs.reduce((x,s)=>x+(s.t===8?s.v+s.grind:0),0)+(r.innate&&r.innate[0]===8?r.innate[1]:0);
  function speed(){
    const R=DB.runes.filter(r=>r.level>=12), avgTop=(a,n)=>a.length>=n?a.slice(0,n).reduce((x,y)=>x+y,0)/n:null;
    const rows=[[0,"All sets",R], ...SPD_SETS.filter(s=>SETS[s]).map(s=>[s,setName(s),R.filter(r=>r.set===s)])]
      .map(([s,name,L])=>{ const v=L.map(runeSpd).filter(x=>x>0).sort((a,b)=>b-a), best=L.reduce((m,r)=>!m||runeSpd(r)>runeSpd(m)||(runeSpd(r)===runeSpd(m)&&r.eff>m.eff)?r:m,null); return {s,name,v,best:best&&runeSpd(best)>0?best.id:0,t5:avgTop(v,5),t10:avgTop(v,10),t15:avgTop(v,15),n20:v.filter(x=>x>=20).length}; })
      .filter(x=>x.s===0||x.v.length>=3).sort((a,b)=>(a.s===0?-1:b.s===0?1:0)||(b.t5??-1)-(a.t5??-1)||b.v.length-a.v.length);
    const c=x=>x==null?`<td class="num note">–</td>`:`<td class="num">${x.toFixed(1)}</td>`;
    const body=rows.map(x=>`<tr${x.s?` class="click" data-spdset="${x.s}" data-rid="${x.best}" tabindex="0" title="Show ${esc(x.name)} runes, fastest first (jumps to the ${x.v.length?x.v[0]:""} SPD rune)"`:""}><td>${x.s?`<span class="setchip">${esc(x.name)}</span>`:`<b>${esc(x.name)}</b>`}</td><td class="num">${x.v.length?x.v[0]:"–"}</td>${c(x.t5)}${c(x.t10)}${c(x.t15)}<td class="num">${fmt(x.n20)}</td><td class="num">${fmt(x.v.length)}</td></tr>`).join("");
    return `<div class="ocard">${head("Speed","SPD on your +12 runes per set: substat + grind + innate (slot 2 SPD main stat not counted). Top 5 / 10 / 15 = average of your fastest runes; “–” = fewer runes than that.")}
      <div class="tablebox"><table class="ospd"><thead><tr><th>Set</th><th class="num">Best</th><th class="num">Top 5</th><th class="num">Top 10</th><th class="num">Top 15</th><th class="num" title="Runes with at least 20 SPD">20+ SPD</th><th class="num" title="+12 runes with any SPD">With SPD</th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  }
  function verdHelp(k, line){
    return {keep:`On a monster, or +12 and at least ${line}%`, gem:`+12, below ${line}%, but one gem (weakest substat → best legend gem) brings it to ${line}%+`,
      power:`Below +12 and could still reach ${line}% with max rolls`, sell:`In the inventory and can't reach ${line}%, or flat HP / ATK / DEF main stat on slot 2, 4 or 6`}[k];
  }
  function dungeons(line){
    const rp=RUNE_DUNGEONS.map(d=>{ const p=runePool(d.sets,10,line); return {...d, p, gr:gradeOf(p.score,RUNE_STEPS)}; });
    const aline=autoArtKeep();
    const ap=ART_DUNGEONS.map(d=>{ const p=artPool(d.kind,aline); return {...d, p, gr:gradeOf(p.score,ART_STEPS)}; });
    const runeCards=rp.map(d=>`<div class="odng ${d.key}"><div class="ot"><div><b>${esc(d.name)}</b><span class="note">${d.sets.map(setName).join(" · ")}</span></div>${gradeBadge(d.gr)}</div>
      <div class="oscore"><span class="lbl">Rune pool score</span><span class="big">${pct(d.p.score)}</span></div>
      <div class="o3"><div><span class="lbl">SPD · top 5</span><span class="v">${d.p.spd.toFixed(1)}</span></div><div><span class="lbl">+12 runes</span><span class="v">${fmt(d.p.n)}</span></div><div><span class="lbl">At keep line</span><span class="v">${fmt(d.p.depth)}</span></div></div></div>`).join("");
    const artCards=!(DB.arts&&DB.arts.length)?"":ap.map(d=>`<div class="odng ${d.key}"><div class="ot"><div><b>${esc(d.name)}</b><span class="note">${esc(d.what)}</span></div>${gradeBadge(d.gr)}</div>
      <div class="oscore"><span class="lbl">Best 30 · avg efficiency</span><span class="big">${pct(d.p.score)}</span></div>
      <div class="o3"><div><span class="lbl">At ${aline}%+</span><span class="v">${fmt(d.p.at)}</span></div><div><span class="lbl">Best piece</span><span class="v">${pct(d.p.best)}%</span></div><div><span class="lbl">30th best</span><span class="v">${d.p.last?pct(d.p.last)+"%":"–"}</span></div></div></div>`).join("");
    // farm next, separately for rune and artifact dungeons: the pool with the lowest grade progress (ties: lower score)
    const pick=L=>[...L].sort((x,y)=>x.gr.pos-y.gr.pos||x.p.score-y.p.score)[0];
    const farmRow=(what,f,n)=>f?`<div class="ofarm"><span class="lbl">Farm next · ${what}</span><span class="odico ${f.key}" aria-hidden="true"></span><b>${esc(f.name)}</b><span>${f.gr.next?`${pct(f.gr.next.need)} pts to grade ${f.gr.next.g}`:"top grade, keep going"} · weakest of your ${n} ${what.slice(0,-1)} pools</span></div>`:"";
    const farmRunes=farmRow("runes",pick(rp),rp.length), farmArts=artCards?farmRow("artifacts",pick(ap),ap.length):"";
    return {runeCards, artCards, farmRunes, farmArts};
  }
  function artifacts(){
    const A=DB.arts||[];
    if(!A.length) return DB.demo?"":`<div class="ocard">${head("Artifacts","No artifacts in this data.")}</div>`;
    const line=autoArtKeep(), cnt={keep:0,power:0,sell:0};
    for(const a of A) cnt[artVerdict(a,line)]++;
    const E=A.filter(a=>a.kind===1), T=A.filter(a=>a.kind===2), all=A.map(artEff), avg=all.reduce((x,y)=>x+y,0)/all.length;
    const chip=(icon,label,n)=>`<span class="ochip">${icon}${label?`<span>${label}</span>`:""}<b>${fmt(n)}</b></span>`;
    const archIcon=s=>`<svg class="aarch s${s}" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">${ARCH_ICON[s]||""}</svg>`;
    const rel=DB.relics||[], onMon=DB.units.filter(u=>u.relic).length;
    return `<div class="ocard">${head("Artifacts","Click a verdict to open those artifacts", goBtn("artifacts","Artifact list"))}
      <div class="ostrip overd">
        ${["keep","power","sell"].map(k=>{ const [l,c]=VERD[k]; return `<button type="button" class="ov ${c}" data-averdict="${k}" title="${esc(artHelp(k,line))}"><span class="lbl"><i></i>${l}</span><span class="v">${fmt(cnt[k])}</span></button>`; }).join("")}
        <div><span class="lbl">Avg efficiency</span><span class="v">${pct(avg)}%</span></div><div><span class="lbl">Best piece</span><span class="v">${pct(Math.max(...all))}%</span></div></div>
      <div class="ocollrow"><span class="lbl">Collection</span><div class="ochips">${chip("","Element",E.length)}${[2,1,3,4,5].map(el=>chip(elIcon(el),"",E.filter(a=>a.el===el).length)).join("")}</div>
        <div class="ochips">${chip("","Archetype",T.length)}${[1,2,3,4].map(s=>chip(archIcon(s),"",T.filter(a=>a.style===s).length)).join("")}</div></div>
      ${rel.length?`<div class="ocollrow"><span class="lbl">Relics</span><div class="ochips">${chip("","All",rel.length)}${chip("","Monsters with a relic",onMon)}</div></div>`:""}
    </div>`;
  }
  function artHelp(k, line){ return {keep:`On a monster, or +12 and at least ${line}% (auto line: weakest quarter of your equipped artifacts)`, power:`Below +12 and could still reach ${line}%`, sell:`In the inventory and can't reach ${line}%`}[k]; }

  function render(){
    const root=$("ovRoot"); if(!root||!DB) return;
    const P=DB.profile||null, line=keepLine(), d=dungeons(line);
    const stale=!P&&!DB.demo?`<p class="note ostale">Load your JSON again to see your profile, resources, PvP records and summon dates.</p>`:"";
    root.innerHTML = stale + profile(P) + resources(P) + collection() + pvp(P) + runes() + speed()
      + `<div class="ocard">${head("Dungeons","Rune pools: avg efficiency of your best 10 +12 runes per slot from the sets each Cairos dungeon drops. Artifact pools: avg efficiency of your best 30. Grades D–S are Runenwerk's own scale.")}${d.farmRunes}<div class="odngs">${d.runeCards}</div>${d.artCards?`${d.farmArts}<div class="odngs">${d.artCards}</div>`:""}</div>`
      + artifacts();
  }

  /* ---------- clicks ---------- */
  function openRunes(verdict, set, bySpd, focusId){
    if(bySpd) runeSort={key:8, dir:-1};
    ["fGrade","fSlot","fMain","fLoc","fSub"].forEach(id=>$(id).value=""); $("fMin").value=0;
    document.querySelectorAll("#fSet input").forEach(i=>i.checked=set!=null&&+i.value===set); updSetSum();
    if(bySpd){ const bg=$("rBeforeGrind"); if(bg) bg.checked=false; }
    $("fVerdict").value=verdict||""; renderRunes(true); showTab("runes");
    // jump to one rune (e.g. the fastest of a set) and highlight it; otherwise start at the top of the list
    requestAnimationFrame(()=>{ const tr=focusId?document.querySelector(`#runeTable tr[data-rid="${focusId}"]`):null;
      if(tr){ tr.scrollIntoView({block:"center"}); tr.classList.remove("rhl"); void tr.offsetWidth; tr.classList.add("rhl"); } else $("v-runes").scrollIntoView({block:"start"}); });
  }
  function openArts(verdict){
    ["aType","aMain","aGrade","aLoc","aEff"].forEach(id=>$(id).value=""); $("aMin").value=0;
    document.querySelectorAll("#aKind input").forEach(i=>i.checked=false); updKindSum();
    $("aVerdict").value=verdict||""; renderArts(true); showTab("artifacts");
  }
  document.addEventListener("click", e=>{
    const root=$("ovRoot"); if(!root||!root.contains(e.target)) return;
    const t=e.target.closest("[data-verdict],[data-averdict],[data-set],[data-spdset],[data-go],[data-el],[data-keep],[data-ava]"); if(!t) return;
    if(t.dataset.ava){ if(DB.demo) return; if(t.dataset.ava==="pick") pickAva(); else { try{ localStorage.removeItem(LS_AVA); }catch(e){} render(); } }
    else if(t.dataset.verdict) openRunes(t.dataset.verdict);
    else if(t.dataset.averdict) openArts(t.dataset.averdict);
    else if(t.dataset.set) openRunes("", +t.dataset.set);
    else if(t.dataset.spdset) openRunes("", +t.dataset.spdset, true, +t.dataset.rid);
    else if(t.dataset.go) t.dataset.go==="runes"?openRunes(""):t.dataset.go==="artifacts"?openArts(""):showTab(t.dataset.go);
    else if(t.dataset.el){ elFilter = elFilter===+t.dataset.el ? 0 : +t.dataset.el; render(); }
    else if(t.dataset.keep){ keepSetting = t.dataset.keep==="auto" ? "auto" : keepLine(); saveKeep(); render(); if(t.dataset.keep==="manual"){ const i=$("ovKeep"); if(i) i.focus(); } }
  });
  document.addEventListener("keydown", e=>{ if(e.key!=="Enter") return; const t=e.target.closest&&e.target.closest("#ovRoot tr[data-spdset]"); if(t) openRunes("", +t.dataset.spdset, true, +t.dataset.rid); });
  document.addEventListener("change", e=>{
    if(e.target.id!=="ovKeep") return; const v=Math.round(+e.target.value);
    if(v>0){ keepSetting=v; saveKeep(); render(); renderRunes(true); }
  });
  function saveKeep(){ try{ localStorage.setItem(LS_KEEP, String(keepSetting)); }catch(e){} }

  // filters in the Runes / Artifacts tabs: the line is fixed once per render
  return {render, runeVerdictFn:()=>{ const l=keepLine(); return r=>runeVerdict(r,l); }, artVerdictFn:()=>{ const l=autoArtKeep(); return a=>artVerdict(a,l); }};
})();
window.Overview = Overview;
if(typeof DB!=="undefined" && DB) Overview.render();
