"use strict";
/* ---------- static game data ---------- */
let NAMES = {};               // Fallback-Namen (SW-Exporter-Mapping + SWARFARM)
let MONSTERS = new Map();     // com2us_id -> SWARFARM-Monster (data/monsters.json)
let SKILLS_BY_C2U = new Map(); // com2us Skill-ID -> Skill
let SKILLS_BY_ID = new Map();  // SWARFARM Skill-ID -> Skill
let META = null;
let EFFECTS = [];             // SWARFARM Skill-Effekte (data/effects.json)
const ELEM = {1:"Wasser",2:"Feuer",3:"Wind",4:"Licht",5:"Dunkel"};
const ELEM_EN = {1:"Water",2:"Fire",3:"Wind",4:"Light",5:"Dark"};
const STATN = {1:"HP",2:"HP%",3:"ATK",4:"ATK%",5:"DEF",6:"DEF%",8:"SPD",9:"KR%",10:"KS%",11:"RES%",12:"ACC%"};
const SUBMAX6 = {1:1875,2:40,3:100,4:40,5:100,6:40,8:30,9:30,10:35,11:40,12:40};
const MAINMAX = {1:[804,1092,1380,1704,2088,2448],2:[18,20,38,43,51,63],3:[54,74,93,113,135,160],4:[18,20,38,43,51,63],5:[54,74,93,113,135,160],8:[18,19,25,30,39,42],9:[18,20,37,41,47,58],10:[20,37,43,58,65,80],11:[18,20,38,44,51,64],12:[18,20,38,44,51,64]};
// vector index: 0 HP,1 ATK,2 DEF,3 SPD,4 CR,5 CD,6 RES,7 ACC
const VK = ["hp","atk","def","spd","cr","cd","res","acc"];
const VL = ["HP","ATK","DEF","SPD","KR","KS","RES","ACC"];
const SETS = {
  1:["Energy",2,{hp:15}],2:["Guard",2,{def:15}],3:["Swift",4,{spd:25}],4:["Blade",2,{cr:12}],5:["Rage",4,{cd:40}],
  6:["Focus",2,{acc:20}],7:["Endure",2,{res:20}],8:["Fatal",4,{atk:35}],10:["Despair",4,{}],11:["Vampire",4,{}],
  13:["Violent",4,{}],14:["Nemesis",2,{}],15:["Will",2,{}],16:["Shield",2,{}],17:["Revenge",2,{}],18:["Destroy",2,{}],
  19:["Fight",2,{atk:8}],20:["Determination",2,{def:8}],21:["Enhance",2,{hp:8}],22:["Accuracy",2,{acc:10}],
  23:["Tolerance",2,{res:10}],24:["Seal",4,{}],25:["Intangible",0,{}],99:["Immemorial",0,{}]
};
const INTANGIBLE = 25;
const setName = s => (SETS[s]||["Set "+s])[0];

function monsterName(id){
  const m=MONSTERS.get(+id); if(m) return m.name;
  if(NAMES[id]) return NAMES[id];
  const s=String(id), fam=s.slice(0,3), el=+s.slice(-1);
  if(NAMES[fam]) return NAMES[fam]+(ELEM_EN[el]?" ("+ELEM_EN[el]+")":"");
  return "Monster #"+id;
}
const esc = v => String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = n => Math.round(n).toLocaleString("de-DE");
const pct = n => n.toFixed(1).replace(".",",");

/* ---------- import & sanitize ---------- */
function normRune(r, unitId){
  const stars = r.class>10 ? r.class-10 : r.class;
  const subs = (r.sec_eff||[]).map(s=>({t:s[0],v:s[1],gem:s[2]===1,grind:s[3]||0}));
  const main = [r.pri_eff[0], r.pri_eff[1]];
  const innate = r.prefix_eff && r.prefix_eff[0] ? [r.prefix_eff[0], r.prefix_eff[1]] : null;
  let ratio = MAINMAX[main[0]] ? MAINMAX[main[0]][Math.max(1,Math.min(6,stars))-1]/MAINMAX[main[0]][5] : 1;
  for(const s of subs) ratio += (s.v+s.grind)/SUBMAX6[s.t];
  if(innate) ratio += innate[1]/SUBMAX6[innate[0]];
  const eff = ratio/2.8*100;
  const open = Math.max(Math.ceil((12-r.upgrade_curr)/3),0);
  return {id:r.rune_id, slot:r.slot_no, set:r.set_id, stars, ancient:r.class>10, grade:r.rank%10, level:r.upgrade_curr,
    main, innate, subs, unit:unitId||0, eff, effMax: eff + open*0.2/2.8*100};
}
function sanitize(raw){
  if(!raw || !Array.isArray(raw.unit_list) || !Array.isArray(raw.runes)) throw new Error("Das sieht nicht nach einem SW-Exporter-JSON aus (unit_list oder runes fehlt).");
  const units=[], runes=[];
  for(const u of raw.unit_list){
    const art={hp:0,atk:0,def:0};
    for(const a of (u.artifacts||[])){ const t=a.pri_effect&&a.pri_effect[0], v=a.pri_effect?a.pri_effect[1]:0; if(t===100)art.hp+=v; if(t===101)art.atk+=v; if(t===102)art.def+=v; }
    units.push({id:u.unit_id, master:u.unit_master_id, name:monsterName(u.unit_master_id), el:u.attribute, stars:u.class, level:u.unit_level,
      base:{hp:u.con*15, atk:u.atk, def:u.def, spd:u.spd, cr:u.critical_rate, cd:u.critical_damage, res:u.resist, acc:u.accuracy}, art,
      skills:(u.skills||[]).map(s=>[s[0],s[1]])});
    for(const r of (u.runes||[])) runes.push(normRune(r, u.unit_id));
  }
  for(const r of raw.runes) runes.push(normRune(r, 0));
  const w = raw.wizard_info||{};
  return {wizard:{name:w.wizard_name||"Unbekannt", level:w.wizard_level||0}, units, runes, demo:false};
}

/* ---------- demo account (synthetic, clearly marked) ---------- */
function makeDemo(){
  let seed=7; const rnd=()=>((seed=(seed*16807)%2147483647)/2147483647);
  const pick=a=>a[Math.floor(rnd()*a.length)];
  const mons=[[19811,"Lapis",1,9765,736,582,95],[14315,"Lushen",3,9225,834,483,103],[15105,"Ifrit-Ersatz",5,10875,692,560,107],[13314,"Bella",4,11040,659,758,102],[11702,"Chasun-Probe",3,11205,692,571,102],[12112,"Galleon",1,11370,450,780,111]];
  const units=mons.map((m,i)=>({id:1000+i,master:m[0],name:monsterName(m[0]),el:m[2],stars:6,level:40,base:{hp:m[3],atk:m[4],def:m[5],spd:m[6],cr:15,cd:50,res:15,acc:0},art:{hp:0,atk:i%2?100:0,def:0}}));
  const setPool=[3,13,15,19,8,4,1,2,5,10,11,7,6];
  const mainBy={1:[3],2:[2,4,6,8,1,3,5],3:[5],4:[2,4,6,9,10,1,3,5],5:[1],6:[2,4,6,11,12,1,3,5]};
  const mainVal={1:2448,2:63,3:160,4:63,5:160,6:63,8:42,9:58,10:80,11:64,12:64};
  const roll={1:[135,375],2:[5,8],3:[10,20],4:[5,8],5:[10,20],6:[5,8],8:[4,6],9:[4,6],10:[4,7],11:[4,8],12:[4,8]};
  const runes=[];
  for(let k=0;k<420;k++){
    const slot=1+(k%6), set=pick(setPool), main=pick(mainBy[slot]);
    const pool=[1,2,3,4,5,6,8,9,10,11,12].filter(t=>t!==main && !(slot===1&&(t===5||t===6)) && !(slot===3&&(t===3||t===4)));
    const subsT=[]; while(subsT.length<4){const t=pick(pool); if(!subsT.includes(t)) subsT.push(t);}
    const level = rnd()<0.5?15:12;
    const v=subsT.map(t=>{const [a,b]=roll[t]; return a+Math.floor(rnd()*(b-a+1));});
    for(let u=0;u<4;u++){ const i=Math.floor(rnd()*4); const [a,b]=roll[subsT[i]]; v[i]+=a+Math.floor(rnd()*(b-a+1)); }
    const raw={rune_id:500000+k,slot_no:slot,set_id:set,class:6,rank:5,upgrade_curr:level,pri_eff:[main,mainVal[main]],prefix_eff:[0,0],
      sec_eff:subsT.map((t,i)=>[t,v[i],0,(rnd()<0.3&&[2,4,6,8].includes(t))?Math.ceil(rnd()*(t===8?4:8)):0])};
    runes.push(normRune(raw, k<36 ? 1000+Math.floor(k/6) : 0));
  }
  return {wizard:{name:"Demo-Konto",level:50}, units, runes, demo:true};
}

/* ---------- state ---------- */
let DB=null; let runeById=new Map(), unitById=new Map();
function setData(d, persist){
  DB=d; runeById=new Map(d.runes.map(r=>[r.id,r])); unitById=new Map(d.units.map(u=>[u.id,u]));
  for(const u of d.units){ u.name = monsterName(u.master); u.runes = d.runes.filter(r=>r.unit===u.id).sort((a,b)=>a.slot-b.slot); }
  if(persist){ try{ localStorage.setItem("runenwerk.data", JSON.stringify(d)); }catch(e){} }
  document.getElementById("acctName").textContent = d.wizard.name+" · Lv "+d.wizard.level;
  const p=document.getElementById("acctPill"); p.textContent = d.demo?"Demo-Daten":d.runes.length+" Runen"; p.className="pill"+(d.demo?" demo":"");
  renderAll();
}

/* ---------- stat math ---------- */
function runeVec(r, base){
  const v=new Float64Array(8);
  const add=(t,x)=>{ switch(t){
    case 1:v[0]+=x;break; case 2:v[0]+=base.hp*x/100;break; case 3:v[1]+=x;break; case 4:v[1]+=base.atk*x/100;break;
    case 5:v[2]+=x;break; case 6:v[2]+=base.def*x/100;break; case 8:v[3]+=x;break; case 9:v[4]+=x;break;
    case 10:v[5]+=x;break; case 11:v[6]+=x;break; case 12:v[7]+=x;break; } };
  add(r.main[0], r.main[1]); if(r.innate) add(r.innate[0], r.innate[1]);
  for(const s of r.subs) add(s.t, s.v+s.grind);
  return v;
}
function setBonusVec(setId, base){
  const v=new Float64Array(8), b=(SETS[setId]||[])[2]||{};
  if(b.hp) v[0]=base.hp*b.hp/100; if(b.atk) v[1]=base.atk*b.atk/100; if(b.def) v[2]=base.def*b.def/100; if(b.spd) v[3]=base.spd*b.spd/100;
  if(b.cr) v[4]=b.cr; if(b.cd) v[5]=b.cd; if(b.res) v[6]=b.res; if(b.acc) v[7]=b.acc;
  return v;
}
function baseVec(u, towers){
  const b=u.base, t=towers||{};
  return Float64Array.from([b.hp*(1+(t.hp||0)/100)+u.art.hp, b.atk*(1+(t.atk||0)/100)+u.art.atk, b.def*(1+(t.def||0)/100)+u.art.def,
    b.spd*(1+(t.spd||0)/100), b.cr, b.cd+(t.cd||0), b.res, b.acc]);
}
/* completed sets, intangible counts as one piece for whichever set it completes best */
function completedSets(runes, scoreFn){
  const cnt={}; let intang=0;
  for(const r of runes){ if(r.set===INTANGIBLE) intang++; else cnt[r.set]=(cnt[r.set]||0)+1; }
  const done=c=>{ const out=[]; for(const s in c){ const need=SETS[s]?SETS[s][1]:0; if(need>0) for(let i=0;i<Math.floor(c[s]/need)&&(need===2||i<1);i++) out.push(+s); } return out; };
  let best=done(cnt);
  if(intang>0){ let bestScore=scoreFn?scoreFn(best):best.length;
    for(const s in cnt){ const c2={...cnt}; c2[s]++; const d=done(c2); const sc=scoreFn?scoreFn(d):d.length; if(sc>bestScore){best=d;bestScore=sc;} } }
  return best;
}
function statsOf(u, runes, towers){
  const v=baseVec(u,towers);
  for(const r of runes){ const rv=runeVec(r,u.base); for(let i=0;i<8;i++) v[i]+=rv[i]; }
  for(const s of completedSets(runes)){ const sv=setBonusVec(s,u.base); for(let i=0;i<8;i++) v[i]+=sv[i]; }
  return v;
}
const avgEff = rs => rs.length ? rs.reduce((a,r)=>a+r.eff,0)/rs.length : 0;
const effClass = e => e>=100?"hi":(e<70?"lo":"mid");

/* ---------- rendering helpers ---------- */
const runeLoc = r => r.unit ? (unitById.get(r.unit)||{}).name || "Monster" : "Inventar";
function subsHtml(r){
  const lines=[];
  if(r.innate) lines.push(`<span class="note">${esc(STATN[r.innate[0]])} +${r.innate[1]} (innate)</span>`);
  for(const s of r.subs){
    lines.push(`<span>${esc(STATN[s.t])} +${s.v}${s.grind?` <span class="grind">+${s.grind}</span>`:""}${s.gem?` <span class="gem">◆</span>`:""}</span>`);
  }
  return `<div class="subs">${lines.join("")}</div>`;
}
const mainTxt = r => `${STATN[r.main[0]]} +${r.main[1]}`;
const starTxt = r => `${r.stars}★${r.ancient?" antik":""}`;

function histogram(values, lo, hi, step, label){
  const bins=[]; for(let x=lo;x<hi;x+=step) bins.push({x,n:0});
  for(const v of values){ const i=Math.min(bins.length-1, Math.max(0, Math.floor((v-lo)/step))); bins[i].n++; }
  const W=560,H=200,pl=34,pb=26,pt=10, maxN=Math.max(1,...bins.map(b=>b.n));
  const nice = maxN<=5?1:maxN<=20?5:maxN<=50?10:maxN<=100?20:maxN<=250?50:100;
  const top=Math.ceil(maxN/nice)*nice, bw=(W-pl-8)/bins.length;
  let g="";
  for(let t=0;t<=top;t+=nice){ const y=pt+(H-pt-pb)*(1-t/top); g+=`<line x1="${pl}" x2="${W-8}" y1="${y}" y2="${y}" stroke="var(--line)" stroke-width="1"/><text x="${pl-6}" y="${y+4}" text-anchor="end">${t}</text>`; }
  bins.forEach((b,i)=>{ const h=(H-pt-pb)*b.n/top, x=pl+i*bw; g+=`<rect x="${x+1}" y="${H-pb-h}" width="${Math.max(1,bw-2)}" height="${h}" fill="var(--accent)" rx="2"><title>${b.x}–${b.x+step}${label}: ${b.n}</title></rect>`;
    if(i%2===0) g+=`<text x="${x+bw/2}" y="${H-8}" text-anchor="middle">${b.x}</text>`; });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogramm">${g}</svg>`;
}

/* ---------- views ---------- */
function renderAll(){ renderOverview(); fillRuneFilters(); renderRunes(true); renderMonsters(); fillOptimizer(); if(window.Bestiary) Bestiary.refreshOwned(); }

function renderOverview(){
  const R=DB.runes, R12=R.filter(r=>r.level>=12);
  const inv=R.filter(r=>!r.unit);
  const kp=[["Monster",DB.units.length],["Runen",R.length],["davon Inventar",inv.length],["Ø Effizienz (+12)",pct(avgEff(R12))+" %"],["Runen ≥ 100 %",R12.filter(r=>r.eff>=100).length],["Speed-Subs ≥ 20",R.filter(r=>r.subs.some(s=>s.t===8&&s.v+s.grind>=20)).length]];
  document.getElementById("kpis").innerHTML = kp.map(([l,v])=>`<div class="kpi"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`).join("");
  document.getElementById("histEff").innerHTML = histogram(R12.map(r=>r.eff),40,125,5," %");
  const sp=[]; for(const r of R) for(const s of r.subs) if(s.t===8) sp.push(s.v+s.grind);
  document.getElementById("histSpd").innerHTML = histogram(sp,0,34,2," SPD");
  const bySet={}; for(const r of R12){ (bySet[r.set]=bySet[r.set]||[]).push(r); }
  const rows=Object.entries(bySet).sort((a,b)=>b[1].length-a[1].length), mx=Math.max(1,...rows.map(r=>r[1].length));
  document.getElementById("setBars").innerHTML = rows.map(([s,rs])=>`<div class="barrow"><span>${esc(setName(+s))}</span><div class="track"><div class="fill" style="width:${rs.length/mx*100}%"></div></div><span class="n">${rs.length} · ${pct(avgEff(rs))} %</span></div>`).join("");
  const top=[...R].sort((a,b)=>b.eff-a.eff).slice(0,8);
  document.getElementById("topRunes").innerHTML = `<thead><tr><th>Set</th><th>Slot</th><th>Haupt</th><th class="num">Eff.</th><th>Ort</th></tr></thead><tbody>${top.map(r=>`<tr><td>${esc(setName(r.set))}</td><td>${r.slot}</td><td>${esc(mainTxt(r))}</td><td class="num eff ${effClass(r.eff)}">${pct(r.eff)}</td><td>${esc(runeLoc(r))}</td></tr>`).join("")}</tbody>`;
}

let runeShown=100;
function fillRuneFilters(){
  const sets=[...new Set(DB.runes.map(r=>r.set))].sort((a,b)=>setName(a).localeCompare(setName(b)));
  document.getElementById("fSet").innerHTML = `<option value="">Alle</option>`+sets.map(s=>`<option value="${s}">${esc(setName(s))}</option>`).join("");
  const st=Object.entries(STATN).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join("");
  document.getElementById("fMain").innerHTML = `<option value="">Alle</option>`+st;
  document.getElementById("fSub").innerHTML = `<option value="">egal</option>`+st;
}
function renderRunes(reset){
  if(reset) runeShown=100;
  const g=id=>document.getElementById(id).value;
  const fs=g("fSet"), sl=g("fSlot"), fm=g("fMain"), fl=g("fLoc"), fsub=g("fSub"), mn=+g("fMin")||0, so=g("fSort");
  let L=DB.runes.filter(r=>(!fs||r.set==fs)&&(!sl||r.slot==sl)&&(!fm||r.main[0]==fm)&&(!fl||(fl==="inv"?!r.unit:!!r.unit))&&(!fsub||r.subs.some(s=>s.t==fsub)||(r.innate&&r.innate[0]==fsub))&&r.eff>=mn);
  const spd=r=>r.subs.reduce((a,s)=>a+(s.t===8?s.v+s.grind:0),0)+(r.innate&&r.innate[0]===8?r.innate[1]:0);
  const key={eff:r=>r.eff,effMax:r=>r.effMax,spd,lvl:r=>r.level}[so];
  L.sort((a,b)=>key(b)-key(a));
  document.getElementById("runeCount").textContent = L.length+" Runen";
  const rows=L.slice(0,runeShown).map(r=>`<tr><td><span class="setchip">${esc(setName(r.set))}</span></td><td class="num">${r.slot}</td><td>${esc(starTxt(r))} +${r.level}</td><td>${esc(mainTxt(r))}</td><td>${subsHtml(r)}</td><td class="num eff ${effClass(r.eff)}">${pct(r.eff)}</td><td class="num">${pct(r.effMax)}</td><td>${esc(runeLoc(r))}</td></tr>`).join("");
  document.getElementById("runeTable").innerHTML = `<thead><tr><th>Set</th><th class="num">Slot</th><th>Stufe</th><th>Hauptwert</th><th>Substats</th><th class="num">Eff. %</th><th class="num">Max %</th><th>Ort</th></tr></thead><tbody>${rows||`<tr><td colspan="8" class="empty">Keine Runen für diese Filter.</td></tr>`}</tbody>`;
  document.getElementById("moreRunes").hidden = L.length<=runeShown;
}

function renderMonsters(){
  const q=document.getElementById("mSearch").value.trim().toLowerCase(), st=document.getElementById("mStars").value, only=document.getElementById("mRuned").checked;
  const L=DB.units.filter(u=>(!q||u.name.toLowerCase().includes(q))&&(!st||(st==="4"?u.stars<=4:u.stars==st))&&(!only||u.runes.length));
  const rows=L.map(u=>({u,s:statsOf(u,u.runes),e:avgEff(u.runes)})).sort((a,b)=>b.s[3]-a.s[3]);
  document.getElementById("monTable").innerHTML = `<thead><tr><th>Monster</th><th>★ / Lv</th>${VL.map(l=>`<th class="num">${l}</th>`).join("")}<th>Sets</th><th class="num">Ø Eff.</th></tr></thead><tbody>${
    rows.map(({u,s,e})=>`<tr class="click" data-unit="${u.id}" tabindex="0"><td><span class="el el${u.el}" title="${esc(ELEM[u.el]||"")}"></span>${esc(u.name)}</td><td>${u.stars}★ ${u.level}</td>${[0,1,2,3,4,5,6,7].map(i=>`<td class="num">${fmt(s[i])}${i>=4&&i!==7?"%":i===7?"%":""}</td>`).join("")}<td>${completedSets(u.runes).map(x=>`<span class="setchip">${esc(setName(x))}</span>`).join(" ")||"–"}</td><td class="num eff ${effClass(e)}">${u.runes.length?pct(e):"–"}</td></tr>`).join("")
    || `<tr><td colspan="12" class="empty">Keine Monster für diese Filter.</td></tr>`}</tbody>`;
}

/* ---------- optimizer UI ---------- */
const PRESETS = {
  dmg:{hp:0,atk:1,def:0,spd:0.5,cr:1,cd:1,res:0,acc:0,eff:0},
  spd:{hp:0.3,atk:0.2,def:0.3,spd:3,cr:0,cd:0,res:0.2,acc:0.2,eff:0},
  bruiser:{hp:1,atk:0.3,def:1,spd:1,cr:0.3,cd:0.3,res:0.3,acc:0,eff:0},
  support:{hp:1,atk:0,def:0.8,spd:2,cr:0,cd:0,res:1,acc:0.8,eff:0},
  eff:{hp:0,atk:0,def:0,spd:0,cr:0,cd:0,res:0,acc:0,eff:1},
};
let selUnit=null, worker=null;
function fillOptimizer(){
  const mk=(id,prefix,keys,attrs)=>document.getElementById(id).innerHTML = keys.map((k,i)=>`<div class="field"><label for="${prefix}${k}">${attrs.labels[i]}</label><input id="${prefix}${k}" type="number" step="${attrs.step}" min="0" value="${attrs.val(k)}"></div>`).join("");
  mk("oMins","min_",VK,{labels:VL,step:1,val:()=>""});
  mk("oWeights","w_",[...VK,"eff"],{labels:[...VL,"Eff."],step:0.1,val:k=>PRESETS.dmg[k]});
  mk("oTowers","t_",["hp","atk","def","spd","cd"],{labels:["HP","ATK","DEF","SPD","KS"],step:1,val:()=>0});
  const setOpts=`<option value="">– beliebig –</option>`+Object.entries(SETS).filter(([,v])=>v[1]>0).sort((a,b)=>a[1][0].localeCompare(b[1][0])).map(([k,v])=>`<option value="${k}">${esc(v[0])} (${v[1]})</option>`).join("");
  ["oSet1","oSet2","oSet3"].forEach(id=>document.getElementById(id).innerHTML=setOpts);
  document.querySelectorAll(".chips[data-slot]").forEach(el=>{
    const s=+el.dataset.slot, opts={2:[2,4,6,8,1,3,5],4:[2,4,6,9,10,1,3,5],6:[2,4,6,11,12,1,3,5]}[s];
    el.innerHTML=opts.map(t=>`<button type="button" class="chip" aria-pressed="false" data-t="${t}">${esc(STATN[t])}</button>`).join("");
  });
  document.getElementById("oPreset").value="dmg";
  renderUnitList();
  const first = DB.units.filter(u=>u.runes.length===6).sort((a,b)=>avgEff(b.runes)-avgEff(a.runes))[0] || DB.units[0];
  if(first) selectUnit(first.id);
}
function renderUnitList(){
  const q=document.getElementById("oSearch").value.trim().toLowerCase();
  const L=DB.units.filter(u=>!q||u.name.toLowerCase().includes(q)).sort((a,b)=>(b.stars-a.stars)||a.name.localeCompare(b.name));
  document.getElementById("oUnit").innerHTML = L.map(u=>`<option value="${u.id}" ${selUnit&&selUnit.id===u.id?"selected":""}>${esc(u.name)} · ${u.stars}★ ${u.level}${u.runes.length?"":" · ohne Runen"}</option>`).join("");
}
function statCells(v, ref){
  return VL.map((l,i)=>{ const d=ref?v[i]-ref[i]:0, ds=ref&&Math.round(d)!==0?`<span class="${d>0?"up":"down"}"> ${d>0?"+":""}${fmt(d)}</span>`:"";
    return `<div class="stat"><b>${l}</b>${fmt(v[i])}${i>=4?"%":""}${ds}</div>`; }).join("");
}
function towersVal(){ const o={}; for(const k of ["hp","atk","def","spd","cd"]) o[k]=+document.getElementById("t_"+k).value||0; return o; }
function selectUnit(id){
  selUnit=unitById.get(+id); if(!selUnit) return; renderUnitList();
  const u=selUnit, s=statsOf(u,u.runes,towersVal());
  document.getElementById("curBuild").innerHTML = `<div class="buildhead"><span class="el el${u.el}"></span><strong style="font:700 20px var(--f-display)">${esc(u.name)}</strong><span class="note">Aktueller Build · ${u.runes.length}/6 Runen · Ø ${pct(avgEff(u.runes))} % · ${completedSets(u.runes).map(setName).join(" + ")||"keine Sets"}</span></div><div class="statline">${statCells(s)}</div>`;
  document.getElementById("results").innerHTML = "";
}
function readOptions(){
  const num=id=>{const v=document.getElementById(id).value; return v===""?null:+v;};
  const sets=["oSet1","oSet2","oSet3"].map(id=>+document.getElementById(id).value).filter(Boolean);
  const mains={}; document.querySelectorAll(".chips[data-slot]").forEach(el=>{ const on=[...el.querySelectorAll('[aria-pressed="true"]')].map(b=>+b.dataset.t); if(on.length) mains[el.dataset.slot]=on; });
  return { sets, noBroken:document.getElementById("oNoBroken").checked, mains,
    mins:VK.map(k=>num("min_"+k)), weights:VK.map(k=>+document.getElementById("w_"+k).value||0), wEff:+document.getElementById("w_eff").value||0,
    others:document.getElementById("oOthers").checked, only12:document.getElementById("oOnly12").checked, depth:+document.getElementById("oDepth").value, towers:towersVal() };
}


function runOptimizer(ev){
  ev.preventDefault(); if(!selUnit) return;
  const o=readOptions(), u=selUnit;
  const base=Array.from(baseVec(u,o.towers));
  const norm=[u.base.hp*0.08, u.base.atk*0.08, u.base.def*0.08, 6, 6, 7, 8, 8];
  // candidate pool
  const needSets=new Set(o.sets);
  let fill=0; for(const s of o.sets) fill+=SETS[s][1];
  const restrictToSets = fill>=6; // all six slots are claimed by required sets
  const pool=DB.runes.filter(r=>(o.others||!r.unit||r.unit===u.id)&&(!o.only12||r.level>=12)&&(!restrictToSets||needSets.has(r.set)||r.set===INTANGIBLE)&&(!o.mains[r.slot]||o.mains[r.slot].includes(r.main[0])));
  const minIdx=o.mins.map((m,i)=>m!==null?i:-1).filter(i=>i>=0);
  const cands=[1,2,3,4,5,6].map(slot=>{
    const L=pool.filter(r=>r.slot===slot).map(r=>({r, v:Array.from(runeVec(r,u.base))}));
    const sc=c=>{ let s=0; for(let k=0;k<8;k++) s+=o.weights[k]*c.v[k]/norm[k]; return s + o.wEff*c.r.eff/100; };
    const keep=new Map();
    const take=(arr,n)=>arr.slice(0,n).forEach(c=>keep.set(c.r.id,c));
    take([...L].sort((a,b)=>sc(b)-sc(a)), o.depth);
    for(const k of minIdx) take([...L].sort((a,b)=>b.v[k]-a.v[k]), Math.ceil(o.depth/2));
    for(const s of needSets) take([...L].filter(c=>c.r.set===s).sort((a,b)=>sc(b)-sc(a)), Math.ceil(o.depth/2));
    return [...keep.values()].map(c=>({i:c.r.id, set:c.r.set, v:c.v, eff:c.r.eff}));
  });
  const setBonus={}, setNeed={};
  for(const [k,v] of Object.entries(SETS)){ if(v[1]>0){ setNeed[k]=v[1]; setBonus[k]=Array.from(setBonusVec(+k,u.base)); } }
  if(worker) worker.terminate();
  worker=new Worker("assets/optimizer.worker.js");
  const status=document.getElementById("oStatus"), prog=document.getElementById("oProg");
  document.getElementById("oRun").disabled=true; document.getElementById("oStop").disabled=false;
  const t0=performance.now(); prog.style.width="0";
  status.textContent=`Suche läuft · ${cands.map(c=>c.length).join(" / ")} Kandidaten je Slot`;
  worker.onmessage=(m)=>{
    const d=m.data;
    if(d.type==="progress"){ prog.style.width=(d.p*100)+"%"; status.textContent=`Suche läuft · ${fmt(d.visited)} Builds geprüft`; }
    else if(d.type==="tick"){ status.textContent=`Suche läuft · ${fmt(d.visited)} Builds geprüft`; }
    else if(d.type==="done"){
      prog.style.width="100%"; document.getElementById("oRun").disabled=false; document.getElementById("oStop").disabled=true;
      const secs=((performance.now()-t0)/1000).toFixed(1).replace(".",",");
      status.textContent = d.top.length ? `${d.top.length} Builds gefunden · ${fmt(d.visited)} vollständig geprüft · ${secs} s` : (d.empty?"Für mindestens einen Slot gibt es keine passende Rune. Lockere Hauptwert- oder Set-Vorgaben.":"Kein Build erfüllt alle Vorgaben. Senke Mindestwerte oder erlaube mehr Sets.");
      renderResults(d.top, base); worker.terminate(); worker=null;
    }
  };
  worker.postMessage({base, cands, setBonus, setNeed, reqSets:o.sets, noBroken:o.noBroken, mins:o.mins, w:o.weights, norm, wEff:o.wEff, topK:20, INT:INTANGIBLE});
}
function renderResults(top, base){
  const u=selUnit, cur=statsOf(u,u.runes,towersVal());
  document.getElementById("results").innerHTML = top.map((b,i)=>{
    const rs=b.ids.map(id=>runeById.get(id)).sort((a,c)=>a.slot-c.slot);
    const moved=rs.filter(r=>r.unit!==u.id).length;
    return `<article class="build${i===0?" best":""}"><div class="buildhead"><span class="rank">#${i+1}</span><span>${b.sets.map(setName).join(" + ")||"keine Sets"}</span><span class="note">Ø Eff. ${pct(avgEff(rs))} % · Punkte ${b.sc.toFixed(1).replace(".",",")} · ${moved?moved+" Runen wechseln":"keine Änderung"}</span></div>
      <div class="statline">${statCells(b.v,cur)}</div>
      <div class="runelist">${rs.map(r=>`<div class="rcard${r.unit!==u.id?" moved":""}"><span><strong>${r.slot}</strong> · ${esc(setName(r.set))} · ${esc(mainTxt(r))}</span><span class="note">${r.subs.map(s=>esc(STATN[s.t])+" "+(s.v+s.grind)).join(", ")}</span><span class="from">${r.unit===u.id?"bereits ausgerüstet":"von: "+esc(runeLoc(r))} · ${pct(r.eff)} %</span></div>`).join("")}</div></article>`;
  }).join("");
}

/* ---------- wiring ---------- */
const TABS=["overview","runes","monsters","bestiary","optimizer"];
function showTab(t){
  document.querySelectorAll("nav.tabs button").forEach(b=>b.setAttribute("aria-selected", String(b.dataset.tab===t)));
  document.querySelectorAll("section.view").forEach(s=>s.hidden = s.id!=="v-"+t);
  if(location.hash!=="#"+t) history.replaceState(null,"","#"+t);
}
document.querySelectorAll("nav.tabs button").forEach(b=>b.addEventListener("click",()=>showTab(b.dataset.tab)));
window.addEventListener("hashchange",()=>{ const t=location.hash.slice(1); if(TABS.includes(t)) showTab(t); });

async function loadFile(file){
  try{
    const txt=await file.text(); const raw=JSON.parse(txt);
    setData(sanitize(raw), true); showTab("overview");
  }catch(err){
    const p=document.getElementById("acctPill"); p.textContent="Datei nicht lesbar"; p.className="pill";
    document.querySelector("#drop p").textContent = "Die Datei konnte nicht gelesen werden: "+err.message+" Bitte die .json-Datei aus dem Ordner des SW Exporters wählen.";
  }
}
document.getElementById("fileIn").addEventListener("change",e=>{ if(e.target.files[0]) loadFile(e.target.files[0]); });
const drop=document.getElementById("drop");
["dragenter","dragover"].forEach(t=>document.addEventListener(t,e=>{e.preventDefault(); drop.classList.add("over");}));
["dragleave","drop"].forEach(t=>document.addEventListener(t,e=>{e.preventDefault(); if(t==="drop"||e.target===document.documentElement) drop.classList.remove("over");}));
document.addEventListener("drop",e=>{ const f=e.dataTransfer&&e.dataTransfer.files[0]; if(f) loadFile(f); });
document.getElementById("demoBtn").addEventListener("click",()=>setData(makeDemo(),false));
document.getElementById("forgetBtn").addEventListener("click",()=>{ try{localStorage.removeItem("runenwerk.data");}catch(e){} setData(makeDemo(),false); });

["fSet","fSlot","fMain","fLoc","fSub","fMin","fSort"].forEach(id=>document.getElementById(id).addEventListener("input",()=>renderRunes(true)));
document.getElementById("moreRunes").addEventListener("click",()=>{ runeShown+=100; renderRunes(false); });
["mSearch","mStars","mRuned"].forEach(id=>document.getElementById(id).addEventListener("input",renderMonsters));
const openUnit=id=>{ showTab("optimizer"); document.getElementById("oSearch").value=""; selectUnit(id); };
const openDetail=id=>showMonster(+id);
document.getElementById("monTable").addEventListener("click",e=>{ const tr=e.target.closest("tr[data-unit]"); if(tr) openDetail(tr.dataset.unit); });
document.getElementById("monTable").addEventListener("keydown",e=>{ const tr=e.target.closest("tr[data-unit]"); if(tr&&e.key==="Enter") openDetail(tr.dataset.unit); });
document.getElementById("oSearch").addEventListener("input",renderUnitList);
document.getElementById("oUnit").addEventListener("change",e=>selectUnit(e.target.value));
document.getElementById("oPreset").addEventListener("change",e=>{ const p=PRESETS[e.target.value]; if(p) for(const k of [...VK,"eff"]) document.getElementById("w_"+k).value=p[k]; });
document.getElementById("oWeights").addEventListener("input",()=>{ document.getElementById("oPreset").value="custom"; });
document.getElementById("oTowers").addEventListener("input",()=>selUnit&&selectUnit(selUnit.id));
document.getElementById("optForm").addEventListener("click",e=>{ const b=e.target.closest(".chip"); if(b) b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed")!=="true")); });
document.getElementById("optForm").addEventListener("submit",runOptimizer);
document.getElementById("oStop").addEventListener("click",()=>{ if(worker){worker.terminate(); worker=null;} document.getElementById("oRun").disabled=false; document.getElementById("oStop").disabled=true; document.getElementById("oStatus").textContent="Abgebrochen."; });

/* ---------- monster detail ---------- */
const AREA_DE = {General:"überall", Dungeon:"in Dungeons", Arena:"in der Arena", Guild:"in Gildeninhalten", Element:"für Element"};
const STAT_DE = {"Attack Power":"ATK", "Defense":"DEF", "HP":"HP", "Attack Speed":"SPD", "Critical Rate":"Krit-Rate", "Critical DMG":"Krit-Schaden", "Resistance":"RES", "Accuracy":"ACC"};
function leaderText(ls){
  if(!ls) return null;
  const area = ls.area==="Element" && ls.element ? `für ${ls.element}-Monster` : (AREA_DE[ls.area]||ls.area);
  return `${STAT_DE[ls.stat]||ls.stat} +${ls.amount}% ${area}`;
}
function imgTag(folder, file, alt, cls){
  if(!file) return "";
  return `<img class="${cls}" src="images/${folder}/${encodeURIComponent(file)}" alt="${esc(alt)}" loading="lazy" onerror="this.remove()">`;
}
function skillsBlock(skills){
  return `<div><h3>Skills</h3>${skills.length ? `<div class="skills">${skills.map(({s:sk,lv})=>`
      <div class="skill">
        ${imgTag("skills",sk.icon,sk.name,"simg")}
        <div style="min-width:0">
          <div class="skhead"><strong>${esc(sk.name)}</strong>
            <span class="note">Skill ${sk.slot}${sk.passive?" · passiv":""}${sk.cooltime?` · Abklingzeit ${sk.cooltime}`:""}${lv!=null?` · Stufe ${lv}/${sk.maxLevel}`:` · max. Stufe ${sk.maxLevel}`}</span></div>
          <p>${esc(sk.description)}</p>
          ${sk.multiplier?`<p class="note">Multiplikator: ${esc(sk.multiplier)}</p>`:""}
          ${sk.levels.length?`<p class="note">Skill-Ups: ${sk.levels.map((t,i)=>`<span class="${lv!=null&&i<lv-1?"lvdone":""}">${esc(t)}</span>`).join(" · ")}</p>`:""}
        </div>
      </div>`).join("")}</div>`
      : `<p class="note">${MONSTERS.size?"Für dieses Monster sind keine Skills hinterlegt.":"Skill-Daten werden beim ersten SWARFARM-Abgleich geladen."}</p>`}
    </div>`;
}
function showMonster(id){
  const u=unitById.get(id); if(!u) return;
  const m=MONSTERS.get(u.master);
  // skills: from the export ([com2us skill id, level]); fall back to the SWARFARM list
  let skills = (u.skills||[]).map(([cid,lv])=>({s:SKILLS_BY_C2U.get(cid), lv}));
  if(!skills.some(x=>x.s) && m) skills = m.skills.map(sid=>({s:SKILLS_BY_ID.get(sid), lv:null}));
  skills = skills.filter(x=>x.s).sort((a,b)=>a.s.slot-b.s.slot);
  const s=statsOf(u,u.runes), base=baseVec(u);
  const ls=m?leaderText(m.leader):null;
  const box=document.getElementById("monBody");
  box.innerHTML = `
    <div class="mhead">
      ${m?imgTag("monsters",m.image,u.name,"mimg"):""}
      <div class="mtitle">
        <h2 id="monTitle"><span class="el el${u.el}"></span>${esc(u.name)}</h2>
        <p class="note">${esc(ELEM[u.el]||"")} · ${u.stars}★ · Level ${u.level}${m&&m.archetype?" · "+esc(m.archetype):""}${m&&m.natStars?" · natürlich "+m.natStars+"★":""}</p>
        ${ls?`<p><span class="pill">Leader</span> ${esc(ls)}</p>`:""}
      </div>
    </div>
    <div><h3>Werte</h3>
      <div class="statline">${VL.map((l,i)=>`<div class="stat"><b>${l}</b>${fmt(s[i])}${i>=4?"%":""}<span class="note"> / ${fmt(base[i])}${i>=4?"%":""}</span></div>`).join("")}</div>
      <p class="note" style="margin-top:4px">Mit Runen und Artefakten / Grundwert. ${u.runes.length}/6 Runen, Ø ${pct(avgEff(u.runes))} %, ${completedSets(u.runes).map(setName).join(" + ")||"keine Sets"}.</p>
    </div>
    ${skillsBlock(skills)}
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn primary" type="button" id="monOpt">Im Optimizer öffnen</button>
      <button class="btn" type="button" id="monClose2">Schließen</button>
    </div>`;
  document.getElementById("monOpt").onclick=()=>{ dlg.close(); openUnit(u.id); };
  document.getElementById("monClose2").onclick=()=>dlg.close();
  dlg.showModal();
}
const dlg=document.getElementById("monDlg");
document.getElementById("monClose").addEventListener("click",()=>dlg.close());
dlg.addEventListener("click",e=>{ if(e.target===dlg) dlg.close(); });

/* boot */
async function loadGameData(){
  const get=async p=>{ const r=await fetch(p,{cache:"no-cache"}); if(!r.ok) throw new Error(p+": "+r.status); return r.json(); };
  try{ NAMES = await get("data/names-fallback.json"); }catch(e){ NAMES = {}; }
  try{
    const [mons, skills] = await Promise.all([get("data/monsters.json"), get("data/skills.json")]);
    MONSTERS = new Map(mons.map(m=>[m.id,m]));
    SKILLS_BY_C2U = new Map(skills.map(s=>[s.com2usId,s])); SKILLS_BY_ID = new Map(skills.map(s=>[s.id,s]));
    try{ META = await get("data/meta.json"); }catch(e){}
    try{ EFFECTS = await get("data/effects.json"); }catch(e){ EFFECTS = []; }
  }catch(e){ console.info("SWARFARM-Daten noch nicht vorhanden, nutze Fallback-Namen.", e.message); }
  const src=document.getElementById("dataSource");
  if(src) src.textContent = META ? `Monster- und Skill-Daten: SWARFARM, Stand ${new Date(META.syncedAt).toLocaleDateString("de-DE")}.` : "Monsternamen: SW-Exporter-Mapping und SWARFARM. Skill-Daten folgen nach dem ersten Daten-Abgleich.";
}
(async function(){
  await loadGameData();
  let saved=null; try{ const s=localStorage.getItem("runenwerk.data"); if(s) saved=JSON.parse(s); }catch(e){}
  setData(saved && saved.runes ? saved : makeDemo(), false);
  const t=location.hash.slice(1); if(TABS.includes(t)) showTab(t);
})();
