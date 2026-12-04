"use strict";
/* ---------- static game data ---------- */
let NAMES = {};               // Fallback-Namen (SW-Exporter-Mapping + SWARFARM)
let MONSTERS = new Map();     // com2us_id -> SWARFARM-Monster (data/monsters.json)
let SKILLS_BY_C2U = new Map(); // com2us Skill-ID -> Skill
let SKILLS_BY_ID = new Map();  // SWARFARM Skill-ID -> Skill
let META = null;
let EFFECTS = [];             // SWARFARM Skill-Effekte (data/effects.json)
const ELEM = {1:"Water",2:"Fire",3:"Wind",4:"Light",5:"Dark"};
const ELEM_EN = {1:"Water",2:"Fire",3:"Wind",4:"Light",5:"Dark"};
const STATN = {1:"HP",2:"HP%",3:"ATK",4:"ATK%",5:"DEF",6:"DEF%",8:"SPD",9:"CRI Rate%",10:"CRI Dmg%",11:"RES%",12:"ACC%"};
const SUBMAX6 = {1:1875,2:40,3:100,4:40,5:100,6:40,8:30,9:30,10:35,11:40,12:40};
const MAINMAX = {1:[804,1092,1380,1704,2088,2448],2:[18,20,38,43,51,63],3:[54,74,93,113,135,160],4:[18,20,38,43,51,63],5:[54,74,93,113,135,160],8:[18,19,25,30,39,42],9:[18,20,37,41,47,58],10:[20,37,43,58,65,80],11:[18,20,38,44,51,64],12:[18,20,38,44,51,64]};
// vector index: 0 HP,1 ATK,2 DEF,3 SPD,4 CR,5 CD,6 RES,7 ACC
const VK = ["hp","atk","def","spd","cr","cd","res","acc"];
const VL = ["HP","ATK","DEF","SPD","CRI Rate","CRI Dmg","RES","ACC"];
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
const fmt = n => Math.round(n).toLocaleString("en-US");
const pct = n => n.toFixed(1);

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
  return {id:r.rune_id, slot:r.slot_no, set:r.set_id, stars, ancient:r.class>10, grade:(r.extra||r.rank)%10, og:1, level:r.upgrade_curr,
    main, innate, subs, unit:unitId||0, eff, effMax: eff + open*0.2/2.8*100};
}
// only what the optimizer needs: kind (1 element, 2 archetype), element / archetype (98 = any), main stat, substats, owner
function normArt(a, unitId){
  return {id:a.rid, kind:a.type, el:a.attribute, style:a.unit_style, grade:(a.natural_rank||a.rank||0)%10, level:a.level||0, main:[a.pri_effect[0], a.pri_effect[1]], subs:(a.sec_effects||[]).map(x=>[x[0],x[1]]), unit:unitId||0};
}
// relic: main stat % (100 HP, 101 ATK, 102 DEF) and one unique effect: +pct per X of a stat (X shrinks with upgrades)
function normRelic(r){
  return {id:r.rid, type:r.sec_effect[0], lvl:r.upgrade_curr||0, main:[r.pri_effect[0], r.pri_effect[1]], X:r.sec_effect[1], pct:r.sec_effect[2]};
}
function sanitize(raw){
  if(!raw || !Array.isArray(raw.unit_list) || !Array.isArray(raw.runes)) throw new Error("This does not look like a SW Exporter JSON (unit_list or runes is missing).");
  const units=[], runes=[], arts=[], seen=new Set(), relics=[], seenR=new Set();
  const addRelic=r=>{ if(!r||!r.pri_effect||!r.sec_effect) return 0; if(!seenR.has(r.rid)){ seenR.add(r.rid); relics.push(normRelic(r)); } return r.rid; };
  const addArt=(a,unitId)=>{ if(!a||seen.has(a.rid)||!a.pri_effect) return; seen.add(a.rid); arts.push(normArt(a,unitId)); };
  // Monster Storage = building master id 25; units placed in it carry its building_id
  const stoIds=new Set((raw.building_list||[]).filter(b=>b.building_master_id===25).map(b=>b.building_id));
  for(const u of raw.unit_list){
    for(const a of (u.artifacts||[])) addArt(a, u.unit_id);
    const art={hp:0,atk:0,def:0};
    for(const a of (u.artifacts||[])){ const t=a.pri_effect&&a.pri_effect[0], v=a.pri_effect?a.pri_effect[1]:0; if(t===100)art.hp+=v; if(t===101)art.atk+=v; if(t===102)art.def+=v; }
    units.push({id:u.unit_id, master:u.unit_master_id, name:monsterName(u.unit_master_id), el:u.attribute, stars:u.class, level:u.unit_level,
      base:{hp:u.con*15, atk:u.atk, def:u.def, spd:u.spd, cr:u.critical_rate, cd:u.critical_damage, res:u.resist, acc:u.accuracy}, art,
      skills:(u.skills||[]).map(s=>[s[0],s[1]]), storage:stoIds.has(u.building_id), created:u.create_time||"", relic:(u.relics||[]).map(addRelic).find(Boolean)||0});
    for(const r of (u.runes||[])) runes.push(normRune(r, u.unit_id));
  }
  for(const r of raw.runes) runes.push(normRune(r, 0));
  for(const a of (raw.artifacts||[])) addArt(a, a.occupied_id||0);
  for(const r of (raw.relics||[])) addRelic(r);
  // grindstones only (craft_type 2 normal, 4 immemorial = any set, 6 ancient); craft_type_id = set·10000 + stat·100 + rank
  const grinds=(raw.rune_craft_item_list||[]).filter(c=>[2,4,6].includes(c.craft_type)).map(c=>({set:Math.floor(c.craft_type_id/10000), stat:Math.floor(c.craft_type_id/100)%100, rank:c.craft_type_id%100, ancient:c.craft_type===6, n:c.amount||1}));
  // saved team presets (deck_list): type, slot, monsters and each monster's rune / artifact loadout in that preset
  const unitIds=new Set(units.map(u=>u.id)), idList=a=>(Array.isArray(a)?a:[]).filter(x=>typeof x==="number"&&x>0);
  const decks=(Array.isArray(raw.deck_list)?raw.deck_list:[]).map(d=>({type:+d.deck_type||0, seq:+d.deck_seq||0, units:idList(d.unit_id_list).filter(id=>unitIds.has(id)), leader:unitIds.has(d.leader_unit_id)?d.leader_unit_id:0,
    equip:Object.fromEntries((Array.isArray(d.equip)?d.equip:[]).filter(e=>e&&unitIds.has(e.unit_id)).map(e=>[e.unit_id,{r:idList(e.rune_id_list), a:idList(e.artifact_id_list)}]))})).filter(d=>d.units.length);
  // Arena defense (defense_deck_info) as deck type -1
  const dd=raw.defense_deck_info;
  if(dd&&Array.isArray(dd.unit_id_list)){ const us=idList(dd.unit_id_list).filter(id=>unitIds.has(id));
    if(us.length) decks.push({type:-1, seq:1, units:us, leader:us[0], equip:Object.fromEntries((Array.isArray(dd.equip)?dd.equip:[]).filter(e=>e&&unitIds.has(e.unit_id)).map(e=>[e.unit_id,{r:idList(e.rune_id_list), a:idList(e.artifact_id_list)}]))}); }
  const w = raw.wizard_info||{};
  return {wizard:{name:w.wizard_name||"Unknown", level:w.wizard_level||0}, profile:profileOf(raw), units, runes, arts, relics, grinds, decks, demo:false};
}
// overview header: only counters and records (no IDs, tokens, chat texts or member lists)
function profileOf(raw){
  const w=raw.wizard_info||{}, g=raw.guild&&raw.guild.guild_info, pv=raw.pvp_info, rt=raw.rtpvp_info, rs=raw.rtpvp_season_info||{};
  const rep=(raw.unit_list.find(u=>u.unit_id===w.rep_unit_id)||{}).unit_master_id||0, n=v=>typeof v==="number"?v:null;
  return {rep, at:n(raw.tvalue),
    guild: g ? {name:String(g.name||""), level:n(g.level), members:n(g.member_now), max:n(g.member_max), xp:n(g.experience)} : null,
    res: {mana:n(w.wizard_mana), crystal:n(w.wizard_crystal), energy:n(w.wizard_energy), energyMax:n(w.energy_max), wings:n(w.arena_energy), wingsMax:n(w.arena_energy_max), glory:n(w.honor_point), guildPts:n(w.guild_point)},
    arena: pv ? {w:n(pv.arena_win), l:n(pv.arena_lose), score:n(pv.arena_score), rating:n(pv.rating_id)} : null,
    rta: rt ? {season:n(rs.current_season), begin:n(rs.current_season_begin), end:n(rs.current_season_end), w:n(rt.win_count), l:n(rt.lose_count), d:n(rt.draw_count), rating:n(rt.rtpvp_rating_id), score:n(rt.rtpvp_score), rank:n(rt.rank)} : null};
}

/* ---------- demo account (synthetic, clearly marked) ---------- */
function makeDemo(){
  let seed=7; const rnd=()=>((seed=(seed*16807)%2147483647)/2147483647);
  const pick=a=>a[Math.floor(rnd()*a.length)];
  const mons=[[19811,"Lapis",1,9765,736,582,95],[14315,"Lushen",3,9225,834,483,103],[15105,"Ifrit",5,10875,692,560,107],[13314,"Bella",4,11040,659,758,102],[11702,"Chasun",3,11205,692,571,102],[12112,"Galleon",1,11370,450,780,111]];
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
  return {wizard:{name:"Demo account",level:50}, units, runes, arts:[], relics:[], demo:true};
}

/* ---------- state ---------- */
let DB=null; let runeById=new Map(), unitById=new Map(), artById=new Map(), relicById=new Map();
function setData(d, persist){
  DB=d; runeById=new Map(d.runes.map(r=>[r.id,r])); unitById=new Map(d.units.map(u=>[u.id,u])); artById=new Map((d.arts||[]).map(a=>[a.id,a])); relicById=new Map((d.relics||[]).map(r=>[r.id,r]));
  for(const u of d.units){ u.runes = d.runes.filter(r=>r.unit===u.id).sort((a,b)=>a.slot-b.slot); }
  applyNames(d);
  if(persist){ try{ localStorage.setItem("runenwerk.data", JSON.stringify(d)); }catch(e){} }
  document.getElementById("acctName").textContent = d.wizard.name+" · Lv "+d.wizard.level;
  document.getElementById("forgetTop").hidden = !!d.demo;
  const p=document.getElementById("acctPill"); p.textContent = d.demo?"Demo data":d.runes.length+" runes"; p.className="pill"+(d.demo?" demo":"");
  renderAll();
}

/* names: duplicates of the same monster get a stable number by unit ID (older unit first), a nickname wins */
function loadNicks(){ try{ return JSON.parse(localStorage.getItem("runenwerk.nicks")||"{}")||{}; }catch(e){ return {}; } }
function saveNicks(n){ try{ localStorage.setItem("runenwerk.nicks", JSON.stringify(n)); }catch(e){} }
function applyNames(d){
  const nicks=d.demo?{}:loadNicks(), groups=new Map();
  for(const u of d.units){ u.baseName=monsterName(u.master); if(!groups.has(u.master)) groups.set(u.master,[]); groups.get(u.master).push(u); }
  for(const list of groups.values()){
    list.sort((a,b)=>a.id-b.id);
    list.forEach((u,i)=>{ u.dup = list.length>1 ? i+1 : 0; u.autoName = u.baseName+(u.dup?" "+u.dup:""); u.nick = nicks[u.id]||""; u.name = u.nick || u.autoName; });
  }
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
function baseVec(u, towers, noArt){
  const b=u.base, t=towers||{}, ar=noArt?{hp:0,atk:0,def:0}:u.art;
  return Float64Array.from([b.hp*(1+(t.hp||0)/100)+ar.hp, b.atk*(1+(t.atk||0)/100)+ar.atk, b.def*(1+(t.def||0)/100)+ar.def,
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
  const rr=applyRelic(v, u.base, relicObj(u.relic)); v.dm=rr.dm; v.red=rr.red;
  return v;
}
/* ---------- relics ----------
   type → [name, kind, stat it scales with, stat it raises]. Stat index 0 HP, 1 ATK, 2 DEF, 3 SPD.
   Mapping read from the export: the unique effect's X matches the scaling stat (45,000 HP, 2,500 ATK/DEF, 300 SPD at +0)
   and its step is 1% for Conquest / Resolute and 2% for the stat effects. */
const RELIC_T={1:["Conquest","dmg",1],2:["Conquest","dmg",2],3:["Conquest","dmg",0],4:["Resolute","red",1],5:["Resolute","red",2],6:["Resolute","red",0],
  7:["Valiant","stat",3,1],8:["Valiant","stat",2,1],9:["Valiant","stat",0,1],10:["Timeless","stat",1,2],11:["Timeless","stat",3,2],12:["Timeless","stat",0,2],
  13:["Primal","stat",1,0],14:["Primal","stat",3,0],15:["Primal","stat",2,0],16:["Restore","heal",0]};
const RELIC_MAIN={100:0,101:1,102:2}, STAT4=["Max HP","ATK","DEF","SPD"];
const relicObj = id => id<0 ? {id, type:0, lvl:15, main:[-id,20], X:0, pct:0, assumed:true} : relicById.get(id)||null;
function relicTxt(r){
  const t=RELIC_T[r.type]; if(!t) return "";
  const what={dmg:"DMG dealt",red:"DMG taken",heal:"Recovery & shields"}[t[1]]||STAT4[t[3]];
  return `${t[0]}: ${what} ${t[1]==="red"?"−":"+"}${r.pct}% per ${fmt(r.X)} ${STAT4[t[2]]}`;
}
// v: stats before the relic (runes, sets, artifacts); the relic's % count on the base stat like rune %. Returns DMG +% and DMG taken −%.
function applyRelic(v, base, r){
  const out={dm:0, red:0}; if(!r) return out;
  const b=[base.hp, base.atk, base.def, base.spd], t=RELIC_T[r.type];
  const n = t&&r.X>0 ? Math.floor(v[t[2]]/r.X) : 0;
  if(RELIC_MAIN[r.main[0]]!=null) v[RELIC_MAIN[r.main[0]]] += b[RELIC_MAIN[r.main[0]]]*r.main[1]/100;
  if(t&&t[1]==="stat") v[t[3]] += b[t[3]]*r.pct*n/100;
  if(t&&t[1]==="dmg") out.dm=r.pct*n; if(t&&t[1]==="red") out.red=Math.min(90, r.pct*n);
  return out;
}
/* grind potential: every grindable substat (HP, ATK, DEF flat and %, SPD) at the best grind. Max value per grade from the
   SW Exporter mapping (Legend: HP 550, % 10, flat ATK/DEF 30, SPD 5). A grind never goes below the current one. */
const GRIND_MAX={1:[120,200,250,450,550],2:[3,5,6,7,10],3:[8,12,18,22,30],4:[3,5,6,7,10],5:[8,12,18,22,30],6:[3,5,6,7,10],8:[2,2,3,4,5]};
// ancient grindstones (ancient runes only), max per grade Common…Legend, values from the in-game table
const GRIND_MAX_ANC={1:[180,260,310,510,610],2:[5,7,8,9,12],3:[12,16,22,26,34],4:[5,7,8,9,12],5:[12,16,22,26,34],6:[5,7,8,9,12],8:[3,3,4,5,6]};
// best grind for this substat: "theory" = Legend stone (Ancient Legend on ancient runes), otherwise the best stone you own
// (set must match, Immemorial fits any set, ancient stones only ancient runes)
function bestGrind(r, t, mine){
  if(!GRIND_MAX[t]) return 0;
  if(!mine) return (r.ancient?GRIND_MAX_ANC:GRIND_MAX)[t][4];
  let b=0; for(const g of (DB.grinds||[])) if(g.stat===t && (g.set===r.set||g.set===99) && (!g.ancient||r.ancient)){ const q=g.rank>10?g.rank-10:g.rank; if(q>=1&&q<=5) b=Math.max(b,(g.ancient?GRIND_MAX_ANC:GRIND_MAX)[t][q-1]); }
  return b;
}
function grindPot(r, mine){
  let gain=0; for(const s of r.subs){ const g=bestGrind(r,s.t,mine); if(g>s.grind) gain+=(g-s.grind)/SUBMAX6[s.t]; }
  return r.effMax + gain/2.8*100;
}
const avgEff = rs => rs.length ? rs.reduce((a,r)=>a+r.eff,0)/rs.length : 0;
const effClass = e => e>=100?"hi":(e<70?"lo":"mid");

/* ---------- rendering helpers ---------- */
const runeLoc = r => r.unit ? (unitById.get(r.unit)||{}).name || "Monster" : "Inventory";
// circular arrow for substats changed with a gem (enchanted gem)
const GEM_ICON='<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><path d="M21 3.5v5.5h-5.5z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
// stat name colours, same as the optimizer's main stat grid (flat stats dimmer)
const STCLS={1:"st-hp flat",2:"st-hp",3:"st-atk flat",4:"st-atk",5:"st-def flat",6:"st-def",8:"st-spd",9:"st-cr",10:"st-cd",11:"st-res",12:"st-acc"};
const statName = t => `<span class="sn ${STCLS[t]||""}">${esc(STATN[t])}</span>`;
// Runes tab view options (per browser): grinds merged into the substat value, coloured stat names
const runeView={merge:false, color:true};
try{ const v=JSON.parse(localStorage.getItem("runenwerk.runeView")||"{}"); if(typeof v.merge==="boolean") runeView.merge=v.merge; if(typeof v.color==="boolean") runeView.color=v.color; }catch(e){}
function saveRuneView(){ try{ localStorage.setItem("runenwerk.runeView", JSON.stringify(runeView)); }catch(e){} document.body.classList.toggle("statcol", runeView.color); }
document.body.classList.toggle("statcol", runeView.color);
function subValHtml(s){
  if(!s.grind) return `+${s.v}`;
  return runeView.merge ? `<span class="merged" title="${s.v} rolled + ${s.grind} grind">+${s.v+s.grind}</span>` : `+${s.v} <span class="grind">+${s.grind}</span>`;
}
function subsHtml(r){
  const lines=[];
  if(r.innate) lines.push(`<span class="note">${statName(r.innate[0])} +${r.innate[1]} (innate)</span>`);
  for(const s of r.subs){
    lines.push(`<span>${statName(s.t)} ${subValHtml(s)}${s.gem?` <span class="gem" title="Gem: this substat was converted" aria-label="converted with a gem">${GEM_ICON}</span>`:""}</span>`);
  }
  return `<div class="subs">${lines.join("")}</div>`;
}
const mainTxt = r => `${STATN[r.main[0]]} +${r.main[1]}`;
const mainHtml = r => `${statName(r.main[0])} +${r.main[1]}`;
const starTxt = r => `${r.stars}★${r.ancient?" ancient":""}`;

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
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram">${g}</svg>`;
}

/* ---------- views ---------- */
function renderAll(){ renderOverview(); fillRuneFilters(); renderRunes(true); fillArtFilters(); renderArts(true); renderMonsters(); fillOptimizer(); renderSavedStrip(); updLockNote(); if(window.Bestiary) Bestiary.refreshOwned(); if(window.TeamBuilder) TeamBuilder.refresh(); }

function renderOverview(){ if(window.Overview) Overview.render(); }
let runeShown=100;
function fillRuneFilters(){
  const sets=[...new Set(DB.runes.map(r=>r.set))].sort((a,b)=>setName(a).localeCompare(setName(b)));
  document.getElementById("fSet").innerHTML = `<div class="mselact"><span class="note">none ticked = all</span><button type="button" class="chip" data-all="1">Clear</button></div>`+sets.map(s=>`<label class="check"><input type="checkbox" value="${s}"> ${esc(setName(s))}</label>`).join("");
  updSetSum();
  const st=Object.entries(STATN).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join("");
  document.getElementById("fMain").innerHTML = `<option value="">All</option>`+st;
  document.getElementById("fSub").innerHTML = `<option value="">any</option>`+st;
}
function renderRunes(reset){
  if(reset) runeShown=100;
  const g=id=>document.getElementById(id).value;
  const fs=selSets(), fg=g("fGrade"), sl=g("fSlot"), fm=g("fMain"), fl=g("fLoc"), fsub=g("fSub"), mn=+g("fMin")||0;
  const fv=g("fVerdict"), vf=fv&&window.Overview?Overview.runeVerdictFn():null;
  let L=DB.runes.filter(r=>(!vf||vf(r)===fv)&&(!fs||fs.has(r.set))&&(!fg||r.grade==fg)&&(!sl||r.slot==sl)&&(!fm||r.main[0]==fm)&&(!fl||(fl==="inv"?!r.unit:!!r.unit))&&(!fsub||r.subs.some(s=>s.t==fsub)||(r.innate&&r.innate[0]==fsub))&&r.eff>=mn);
  const mine=!!(document.getElementById("rMyStones")||{}).checked, gp=r=>grindPot(r,mine);
  // default order: efficiency, highest first; a sort chip overrides it (runes without that substat go last)
  L.sort((a,b)=>b.eff-a.eff);
  if(runeSort.key&&runeSort.dir){ const k=runeSort.key, dir=runeSort.dir, pre=document.getElementById("rBeforeGrind").checked;
    const val=new Map(L.map(r=>[r, k==="grind"?gp(r):runeSortVal(r,k,pre)]));
    L.sort((a,b)=>{ const x=val.get(a), y=val.get(b); if(x==null||y==null) return (x==null)-(y==null); return dir*(x-y); }); }
  renderRuneSort();
  document.getElementById("runeCount").textContent = L.length+" runes"+(DB.staleGrade?" · load your JSON again to see grades":"");
  const rows=L.slice(0,runeShown).map(r=>`<tr data-rid="${r.id}"><td><span class="setchip">${esc(setName(r.set))}</span></td><td class="gradecell">${gradeIcon(r)}</td><td>${esc(starTxt(r))} +${r.level}</td><td>${mainHtml(r)}</td><td class="subscell" title="Click: ${runeView.merge?"show grinds separately":"merge grinds into the value"}">${subsHtml(r)}</td><td class="num eff ${effClass(r.eff)}">${pct(r.eff)}</td><td class="num">${pct(r.effMax)}</td><td class="num">${pct(gp(r))}</td><td>${r.unit&&unitById.get(r.unit)?tinyPortrait(unitById.get(r.unit)):""}${esc(runeLoc(r))}</td><td class="exclcell">${exclBtn(r.id)}</td></tr>`).join("");
  document.getElementById("runeTable").innerHTML = `<thead><tr><th>Set</th><th title="Slot (direction like in game) and original grade (colour)">Slot</th><th>Level</th><th>Main stat</th><th>Substats</th><th class="num">Eff. %</th><th class="num">Max %</th><th class="num" title="${mine?"Max % plus the best grinds from the grindstones you own":"Max % plus a max Legend grind on every grindable substat"}">Grind %</th><th>Location</th><th title="Exclude a rune: the optimizer and Team Building never use it"><span class="sr">Exclude</span></th></tr></thead><tbody>${rows||`<tr><td colspan="10" class="empty">No runes match these filters.</td></tr>`}</tbody>`;
  document.getElementById("moreRunes").hidden = L.length<=runeShown;
}

// set filter (several sets at once): no box ticked = all sets
function selSets(){ const v=[...document.querySelectorAll("#fSet input:checked")].map(i=>+i.value); return v.length?new Set(v):null; }
function updSetSum(){ const v=[...document.querySelectorAll("#fSet input:checked")].map(i=>setName(+i.value)); document.getElementById("fSetSum").textContent = !v.length?"All":v.length<=2?v.join(" + "):v.length+" sets"; }
document.getElementById("fSet").addEventListener("change",()=>{ updSetSum(); renderRunes(true); });
document.getElementById("fSet").addEventListener("click",e=>{ const b=e.target.closest("[data-all]"); if(!b) return; document.querySelectorAll("#fSet input").forEach(i=>i.checked=false); updSetSum(); renderRunes(true); });
document.addEventListener("click",e=>{ const d=document.getElementById("fSetBox"); if(d.open&&!d.contains(e.target)) d.open=false; });
// slot + original grade (export "extra") in one icon: the slot's diamond in the in-game star (1 top, then clockwise), coloured by grade
const GRADE=[null,["Normal","g1"],["Magic","g2"],["Rare","g3"],["Hero","g4"],["Legend","g5"]];
const SLOT_D=["M0.00 -11.80L3.38 -6.36L0.00 -1.60L-3.38 -6.36Z", "M10.22 -5.90L7.20 -0.25L1.39 -0.80L3.82 -6.11Z", "M10.22 5.90L3.82 6.11L1.39 0.80L7.20 0.25Z", "M0.00 11.80L-3.38 6.36L0.00 1.60L3.38 6.36Z", "M-10.22 5.90L-7.20 0.25L-1.39 0.80L-3.82 6.11Z", "M-10.22 -5.90L-3.82 -6.11L-1.39 -0.80L-7.20 -0.25Z"];
function gradeIcon(r){ const g=r.grade?(GRADE[r.grade]||GRADE[1]):["grade unknown, load your JSON again","g0"], t=`Slot ${r.slot} · ${g[0]}`;
  return `<span class="slotg ${g[1]}" title="${t}" role="img" aria-label="${t}"><svg viewBox="-12.5 -12.5 25 25" width="34" height="34" aria-hidden="true">${SLOT_D.map((d,i)=>`<path d="${d}" class="${i===r.slot-1?"on":"off"}"/>`).join("")}</svg><span class="n">${r.slot}</span></span>`; }

// rune sort chips: substat keys are stat IDs; the value is the substat (with grind unless "before grind") plus the innate stat of the same type
const RUNE_SORT=[[1,"HP"],[2,"HP%"],[3,"ATK"],[4,"ATK%"],[5,"DEF"],[6,"DEF%"],[8,"SPD"],[9,"CRI Rate"],[10,"CRI Dmg"],[11,"RES"],[12,"ACC"],["eff","Eff."],["effMax","Max"],["grind","Grind"],["lvl","Level"]];
let runeSort={key:null, dir:0};
function runeSortVal(r, k, preGrind){
  if(k==="eff") return r.eff; if(k==="effMax") return r.effMax; if(k==="lvl") return r.level;
  let v=null; for(const s of r.subs) if(s.t===k) v=(v||0)+s.v+(preGrind?0:s.grind);
  if(r.innate&&r.innate[0]===k) v=(v||0)+r.innate[1];
  return v;
}
function renderRuneSort(){
  const el=document.getElementById("runeSort"), pre=document.getElementById("rBeforeGrind");
  const chips=RUNE_SORT.map(([k,l])=>{ const on=runeSort.key===k&&runeSort.dir, arrow=on?(runeSort.dir<0?"▼":"▲"):"⇅";
    return `<button type="button" class="sortchip${on?" on":""}" data-k="${k}" aria-pressed="${!!on}" title="${on?(runeSort.dir<0?"Highest first · click for lowest first":"Lowest first · click to go back to efficiency order"):"Click: highest first"}">${esc(l)}<span class="arr" aria-hidden="true">${arrow}</span></button>`; }).join("");
  const checked=pre?pre.checked:false, ms=document.getElementById("rMyStones"), myChecked=ms?ms.checked:false;
  el.innerHTML=`<span class="lbl">Sort results</span><div class="sortchips">${chips}</div><label class="check" title="Sort substats by their rolled value, without grinds"><input type="checkbox" id="rBeforeGrind"${checked?" checked":""}> before grind</label><label class="check" title="Grind %: use only the grindstones you own (set, stat and grade must fit) instead of a Legend stone"><input type="checkbox" id="rMyStones"${myChecked?" checked":""}${DB&&DB.grinds?"":" disabled"}> grind %: my stones</label><label class="check" title="Show substats with the grind already added (you can also click the substats)"><input type="checkbox" id="rMerge"${runeView.merge?" checked":""}> merge grinds</label><label class="check" title="Colour the stat names like the optimizer's main stat grid"><input type="checkbox" id="rColor"${runeView.color?" checked":""}> coloured stats</label>`;
}
document.getElementById("runeSort").addEventListener("click",e=>{
  const c=e.target.closest(".sortchip"); if(!c) return;
  const k=isNaN(+c.dataset.k)?c.dataset.k:+c.dataset.k;
  if(runeSort.key!==k) runeSort={key:k, dir:-1}; else if(runeSort.dir===-1) runeSort.dir=1; else runeSort={key:null, dir:0};
  renderRunes(true);
});
document.getElementById("runeSort").addEventListener("change",e=>{ if(e.target.id==="rBeforeGrind"||e.target.id==="rMyStones") renderRunes(true);
  else if(e.target.id==="rMerge"){ runeView.merge=e.target.checked; saveRuneView(); renderRunes(false); }
  else if(e.target.id==="rColor"){ runeView.color=e.target.checked; saveRuneView(); } });
// click on the substats of a rune: merge the grinds into the values (or split them again), for all runes
document.getElementById("runeTable").addEventListener("click",e=>{ if(!e.target.closest(".subscell")||e.target.closest("button,a")) return; if(getSelection().toString()) return;
  runeView.merge=!runeView.merge; saveRuneView(); renderRunes(false); });
function renderMonsters(){
  const q=document.getElementById("mSearch").value.trim().toLowerCase(), st=document.getElementById("mStars").value, only=document.getElementById("mRuned").checked;
  const L=DB.units.filter(u=>(!q||u.name.toLowerCase().includes(q)||(u.baseName||"").toLowerCase().includes(q))&&(!st||(st==="4"?u.stars<=4:u.stars==st))&&(!only||u.runes.length));
  const rows=L.map(u=>({u,s:statsOf(u,u.runes),e:avgEff(u.runes)})).sort((a,b)=>b.s[3]-a.s[3]);
  document.getElementById("monTable").innerHTML = `<thead><tr><th>Monster</th><th>★ / Lv</th>${VL.map(l=>`<th class="num">${l}</th>`).join("")}<th>Sets</th><th class="num">Avg. eff.</th><th><span class="sr">Optimize</span></th></tr></thead><tbody>${
    rows.map(({u,s,e})=>`<tr class="click" data-unit="${u.id}" tabindex="0"><td>${tinyPortrait(u)}${esc(u.name)}</td><td>${u.stars}★ ${u.level}</td>${[0,1,2,3,4,5,6,7].map(i=>`<td class="num">${fmt(s[i])}${i>=4&&i!==7?"%":i===7?"%":""}</td>`).join("")}<td>${completedSets(u.runes).map(x=>`<span class="setchip">${esc(setName(x))}</span>`).join(" ")||"–"}</td><td class="num eff ${effClass(e)}">${u.runes.length?pct(e):"–"}</td><td><button type="button" class="btn mini" data-optunit="${u.id}" title="Open ${esc(u.name)} in the optimizer">Optimize</button></td></tr>`).join("")
    || `<tr><td colspan="13" class="empty">No monsters match these filters.</td></tr>`}</tbody>`;
}

/* ---------- artifacts tab ---------- */
const ARCH_N={1:"Attack",2:"Defense",3:"HP",4:"Support"};
// small archetype glyphs: sword, shield, heart, plus
const ARCH_ICON={1:'<path d="M17.5 3.5h3v3l-9 9-3-3zM6 14l4 4-1.5 1.5L7 18l-2.5 2.5-1-1L6 17l-1.5-1.5z"/>',2:'<path d="M12 2.5l8 3v6c0 5-3.5 8.6-8 10-4.5-1.4-8-5-8-10v-6z"/>',
  3:'<path d="M12 20.5l-1.3-1.2C5.9 15 3 12.3 3 8.9 3 6.2 5.1 4 7.8 4c1.6 0 3.1.7 4.2 1.9C13.1 4.7 14.6 4 16.2 4 18.9 4 21 6.2 21 8.9c0 3.4-2.9 6.1-7.7 10.4z"/>',4:'<path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z"/>'};
const artKindKey = a => a.kind===1 ? "e"+a.el : "a"+a.style;
function artKindHtml(a){
  if(a.kind===1){ const n=ELEM[a.el]||"Any element"; return `<span class="akind" title="Element artifact · ${esc(n)}">${EL_FILE[a.el]?`<img src="images/elements/${EL_FILE[a.el]}.png" alt="" width="20" height="20">`:""}<span>${esc(n)}</span></span>`; }
  const n=ARCH_N[a.style]||"Any archetype"; return `<span class="akind" title="Archetype artifact · ${esc(n)}"><svg class="aarch s${a.style}" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">${ARCH_ICON[a.style]||""}</svg><span>${esc(n)}</span></span>`;
}
const GRADE_N={1:"Normal",2:"Magic",3:"Rare",4:"Hero",5:"Legend"};
const artGradeHtml = a => a.grade ? `<span class="agrade g${a.grade}">${GRADE_N[a.grade]||"?"}</span>` : `<span class="note" title="Load your JSON again to see the grade">?</span>`;
const artEffMax = a => artEff(a) + Math.max(Math.ceil((12-(a.level||0))/3),0)*12.5;
let artShown=100, artSort={key:null, dir:0};
// sort chips: efficiency, level and the effects people sort by most; any other effect via "Has effect" + the Effect chip
const ART_SORT=[["eff","Eff."],["effMax","Max"],["lvl","Level"],[400,"S1 CD"],[401,"S2 CD"],[410,"S3/S4 CD"],[411,"First atk CD"],[224,"1-target CD"],[222,"CD HP high"],[223,"CD HP low"],[218,"Add HP"],[219,"Add ATK"],[220,"Add DEF"],[221,"Add SPD"],[215,"Life Drain"],[214,"CD received"]];
const artEffVal = (a,t) => { let v=null; for(const [x,y] of a.subs) if(x===t) v=(v||0)+y; return v; };
function artSortVal(a,k){ if(k==="eff") return artEff(a); if(k==="effMax") return artEffMax(a); if(k==="lvl") return a.level||0; if(k==="sel"){ const t=+document.getElementById("aEff").value; return t?artEffVal(a,t):null; } return artEffVal(a,k); }
function fillArtFilters(){
  const A=DB.arts||[], keys=[...new Set(A.map(artKindKey))];
  const order=k=>(k[0]==="e"?0:10)+(+k.slice(1)||9);
  keys.sort((x,y)=>order(x)-order(y));
  const lab=k=>k[0]==="e"?(ELEM[+k.slice(1)]||"Any element"):(ARCH_N[+k.slice(1)]||"Any archetype");
  document.getElementById("aKind").innerHTML = `<div class="mselact"><span class="note">none ticked = all</span><button type="button" class="chip" data-all="1">Clear</button></div>`+keys.map(k=>`<label class="check"><input type="checkbox" value="${k}"> ${esc(lab(k))}</label>`).join("");
  const effs=[...new Set(A.flatMap(a=>a.subs.map(x=>x[0])))].sort((x,y)=>x-y);
  document.getElementById("aEff").innerHTML = `<option value="">any</option>`+effs.map(t=>`<option value="${t}">${esc((ART_EFF[t]||"Effect "+t).replace(" +{}%","").replace(" −{}%","").replace(" {}%",""))}</option>`).join("");
  updKindSum();
}
const selKinds = () => { const v=[...document.querySelectorAll("#aKind input:checked")].map(i=>i.value); return v.length?new Set(v):null; };
function updKindSum(){ const v=[...document.querySelectorAll("#aKind input:checked")].map(i=>i.parentNode.textContent.trim()); document.getElementById("aKindSum").textContent = !v.length?"All":v.length<=2?v.join(" + "):v.length+" picked"; }
function renderArts(reset){
  if(reset) artShown=100;
  const g=id=>document.getElementById(id).value, A=DB.arts||[];
  const ty=g("aType"), ks=selKinds(), mn=g("aMain"), gr=g("aGrade"), lo=g("aLoc"), ef=+g("aEff")||0, me=+g("aMin")||0;
  const av=g("aVerdict"), avf=av&&window.Overview?Overview.artVerdictFn():null;
  let L=A.filter(a=>(!avf||avf(a)===av)&&(!ty||a.kind==ty)&&(!ks||ks.has(artKindKey(a)))&&(!mn||a.main[0]==mn)&&(!gr||a.grade==gr)&&(!lo||(lo==="inv"?!a.unit:!!a.unit))&&(!ef||a.subs.some(x=>x[0]===ef))&&artEff(a)>=me);
  L.sort((a,b)=>artEff(b)-artEff(a));
  if(artSort.key&&artSort.dir){ const val=new Map(L.map(a=>[a,artSortVal(a,artSort.key)])), dir=artSort.dir;
    L.sort((a,b)=>{ const x=val.get(a), y=val.get(b); if(x==null||y==null) return (x==null)-(y==null); return dir*(x-y); }); }
  renderArtSort();
  const stale=A.some(a=>!a.grade&&a.level===undefined);
  document.getElementById("artCount").textContent = !A.length ? (DB.demo?"Load your JSON to see your artifacts":"No artifacts in this data") : L.length+" artifacts"+(stale?" · load your JSON again to see grade and level":"");
  const hl=artSort.key&&!isNaN(+artSort.key)?+artSort.key:(artSort.key==="sel"?ef:0);
  const rows=L.slice(0,artShown).map(a=>{ const m=ART_MAIN[a.main[0]]||["?"], u=a.unit&&unitById.get(a.unit);
    return `<tr><td>${artKindHtml(a)}</td><td>${artGradeHtml(a)}</td><td class="num">${a.level===undefined?"?":"+"+a.level}</td><td>${m[0]} +${fmt(a.main[1])}</td><td><div class="subs">${a.subs.map(x=>`<span${x[0]===hl||x[0]===ef?' class="hl"':""}>${esc(artEffTxt(x))}</span>`).join("")}</div></td><td class="num eff ${effClass(artEff(a))}">${pct(artEff(a))}</td><td class="num">${pct(artEffMax(a))}</td><td>${u?tinyPortrait(u)+esc(u.name):a.unit?"Monster":"Inventory"}</td></tr>`; }).join("");
  document.getElementById("artTable").innerHTML = `<thead><tr><th>Type</th><th>Grade</th><th class="num">Level</th><th>Main stat</th><th>Effects</th><th class="num">Eff. %</th><th class="num">Max %</th><th>Location</th></tr></thead><tbody>${rows||`<tr><td colspan="8" class="empty">${A.length?"No artifacts match these filters.":"No artifacts yet. Load your SW Exporter JSON."}</td></tr>`}</tbody>`;
  document.getElementById("moreArts").hidden = L.length<=artShown;
}
function renderArtSort(){
  const ef=+document.getElementById("aEff").value||0;
  const list=ART_SORT.concat(ef&&!ART_SORT.some(x=>x[0]===ef)?[["sel","Picked effect"]]:[]);
  const chips=list.map(([k,l])=>{ const on=artSort.key===k&&artSort.dir, arrow=on?(artSort.dir<0?"▼":"▲"):"⇅";
    return `<button type="button" class="sortchip${on?" on":""}" data-k="${k}" aria-pressed="${!!on}" title="${k==="sel"?"Sort by the effect picked under Has effect · ":""}${on?(artSort.dir<0?"Highest first · click for lowest first":"Lowest first · click to go back to efficiency order"):"Click: highest first"}">${esc(l)}<span class="arr" aria-hidden="true">${arrow}</span></button>`; }).join("");
  document.getElementById("artSort").innerHTML=`<span class="lbl">Sort results</span><div class="sortchips">${chips}</div>`;
}
document.getElementById("artSort").addEventListener("click",e=>{
  const c=e.target.closest(".sortchip"); if(!c) return;
  const k=isNaN(+c.dataset.k)?c.dataset.k:+c.dataset.k;
  if(artSort.key!==k) artSort={key:k, dir:-1}; else if(artSort.dir===-1) artSort.dir=1; else artSort={key:null, dir:0};
  renderArts(true);
});
["aType","aMain","aGrade","aLoc","aMin","aVerdict"].forEach(id=>document.getElementById(id).addEventListener("input",()=>renderArts(true)));
document.getElementById("aEff").addEventListener("input",()=>{ if(artSort.key==="sel"&&!document.getElementById("aEff").value) artSort={key:null,dir:0}; renderArts(true); });
document.getElementById("aKind").addEventListener("change",()=>{ updKindSum(); renderArts(true); });
document.getElementById("aKind").addEventListener("click",e=>{ if(!e.target.closest("[data-all]")) return; document.querySelectorAll("#aKind input").forEach(i=>i.checked=false); updKindSum(); renderArts(true); });
document.addEventListener("click",e=>{ const d=document.getElementById("aKindBox"); if(d.open&&!d.contains(e.target)) d.open=false; });
document.getElementById("moreArts").addEventListener("click",()=>{ artShown+=100; renderArts(false); });

// where runes may come from: the monster's own runes always; "only inventory" / "only storage" (both = either) override "allow other monsters"
function runeSrcOk(r,u,o){
  if(EXCL[r.id]) return false;   // excluded by the user: never used, not even by the monster wearing it
  if(o.runeBlocked){ if(o.runeBlocked(r.id)) return false; }
  else if(!o.useLocked){ const lo=+LOCKS[r.id]||0; if(lo&&lo!==u.id) return false; }
  if(r.unit===u.id) return true;
  if(o.invOnly||o.stoOnly) return (o.invOnly&&!r.unit) || (o.stoOnly&&!!r.unit&&!!(unitById.get(r.unit)||{}).storage);
  return o.others||!r.unit;
}
/* ---------- optimizer UI ---------- */
const PRESETS = {
  dmg:{hp:0,atk:1,def:0,spd:0.5,cr:1,cd:1,res:0,acc:0,eff:0},
  spd:{hp:0.3,atk:0.2,def:0.3,spd:3,cr:0,cd:0,res:0.2,acc:0.2,eff:0},
  bruiser:{hp:1,atk:0.3,def:1,spd:1,cr:0.3,cd:0.3,res:0.3,acc:0,eff:0},
  support:{hp:1,atk:0,def:0.8,spd:2,cr:0,cd:0,res:1,acc:0.8,eff:0},
  eff:{hp:0,atk:0,def:0,spd:0,cr:0,cd:0,res:0,acc:0,eff:1},
};
let selUnit=null;
function fillOptimizer(){
  const mk=(id,prefix,keys,attrs)=>document.getElementById(id).innerHTML = keys.map((k,i)=>`<div class="field"><label for="${prefix}${k}">${attrs.labels[i]}</label><input id="${prefix}${k}" type="number" step="${attrs.step}" min="0" value="${attrs.val(k)}"></div>`).join("");
  document.getElementById("oMins").innerHTML = VK.map((k,i)=>`<div class="field mmfield"><label for="min_${k}">${VL[i]}</label><div class="mmrow"><input id="min_${k}" type="number" step="1" min="0" placeholder="min" aria-label="${VL[i]} minimum"><span aria-hidden="true">–</span><input id="max_${k}" type="number" step="1" min="0" placeholder="max" aria-label="${VL[i]} maximum"></div></div>`).join("");
  mk("oWeights","w_",[...VK,"eff"],{labels:["HP","ATK","DEF","SPD","CR","CD","RES","ACC","Eff."],step:0.1,val:k=>PRESETS.dmg[k]});
  mk("oTowers","t_",["hp","atk","def","spd","cd"],{labels:["HP","ATK","DEF","SPD","CRI Dmg"],step:1,val:()=>0});
  const setOpts=`<option value="">– any –</option>`+Object.entries(SETS).filter(([,v])=>v[1]>0).sort((a,b)=>a[1][0].localeCompare(b[1][0])).map(([k,v])=>`<option value="${k}">${esc(v[0])} (${v[1]})</option>`).join("");
  ["oSet1","oSet2","oSet3"].forEach(id=>document.getElementById(id).innerHTML=setOpts);
  document.getElementById("oAltBox").innerHTML=""; updSetLimits();
  document.querySelectorAll(".chips[data-slot]").forEach(el=>{
    const s=+el.dataset.slot, opts={2:[2,4,6,8,1,3,5],4:[2,4,6,9,10,1,3,5],6:[2,4,6,11,12,1,3,5]}[s];
    el.innerHTML=opts.map(t=>`<button type="button" class="chip" aria-pressed="false" data-t="${t}">${esc(STATN[t])}</button>`).join("");
  });
  document.getElementById("oPreset").value="dmg";
  closePicker();
  const first = DB.units.filter(u=>u.runes.length===6).sort((a,b)=>avgEff(b.runes)-avgEff(a.runes))[0] || DB.units[0];
  if(first) selectUnit(first.id);
}
/* monster picker: search cards with portrait, element and family */
const EL_FILE = {1:"water",2:"fire",3:"wind",4:"light",5:"dark"};
let pickList=[], pickIdx=0, famCache=null;
function familyName(m){
  if(!m) return "";
  if(!famCache){ famCache=new Map(); for(const x of MONSTERS.values()) if(x.awaken===0) famCache.set(x.family+":"+x.element, x.name); }
  return famCache.get(m.family+":"+m.element) || "";
}
function tinyPortrait(u){
  const m=MONSTERS.get(u.master);
  const img=m&&m.image?`<img src="images/monsters/${encodeURIComponent(m.image)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('noimg');this.remove()">`:"";
  return `<span class="tpic elb${u.el}${img?"":" noimg"}" title="${esc(ELEM[u.el]||"")}">${img}</span>`;
}
function unitPortrait(u, cls){
  const m=MONSTERS.get(u.master);
  const img = m && m.image ? imgTag("monsters", m.image, "", "") : `<span class="mph">${esc((u.name||"?")[0])}</span>`;
  const el = EL_FILE[u.el] ? `<img class="melem" src="images/elements/${EL_FILE[u.el]}.png" alt="${esc(ELEM[u.el]||"")}" title="${esc(ELEM[u.el]||"")}" onerror="this.remove()">` : "";
  return `<span class="mpic ${cls||""} elb${u.el}">${img}${el}</span>`;
}
function renderUnitList(){
  const box=document.getElementById("oResults"), input=document.getElementById("oSearch");
  if(!DB){ box.hidden=true; return; }
  const q=input.value.trim().toLowerCase(), awak=document.getElementById("oAwak").checked;
  pickList = DB.units.filter(u=>{
    const m=MONSTERS.get(u.master);
    if(awak && m && m.awaken<1) return false;
    if(!q) return true;
    return u.name.toLowerCase().includes(q) || (u.baseName||"").toLowerCase().includes(q) || familyName(m).toLowerCase().includes(q) || (ELEM[u.el]||"").toLowerCase()===q;
  }).sort((a,b)=>{
    if(q){ const pa=a.name.toLowerCase().startsWith(q)?0:1, pb=b.name.toLowerCase().startsWith(q)?0:1; if(pa!==pb) return pa-pb; }
    return (b.runes.length>0)-(a.runes.length>0) || (b.stars-a.stars) || a.name.localeCompare(b.name);
  });
  pickIdx=Math.min(pickIdx, Math.max(0,pickList.length-1));
  const LIMIT=24, shown=pickList.slice(0,LIMIT);
  box.innerHTML = shown.map((u,i)=>{ const m=MONSTERS.get(u.master), fam=familyName(m);
    return `<button type="button" class="mcard${i===pickIdx?" active":""}${selUnit&&selUnit.id===u.id?" current":""}" role="option" id="opt_${u.id}" aria-selected="${i===pickIdx}" data-unit="${u.id}" tabindex="-1">
      ${unitPortrait(u)}
      <span class="mtxt"><span class="mname">${esc(u.name)}</span><span class="mfam">${esc(fam && fam!==u.name ? fam : (ELEM[u.el]||""))}</span>
      <span class="mmeta">${u.stars}★ · Lv ${u.level}${u.runes.length?` · ${u.runes.length}/6 runes`:" · no runes"}</span></span>
      <kbd aria-hidden="true">↵</kbd></button>`; }).join("")
    + (pickList.length>LIMIT ? `<p class="note mmore">${pickList.length-LIMIT} more · keep typing to narrow it down</p>` : "")
    + (!pickList.length ? `<p class="note mmore">No monster in your box matches “${esc(input.value.trim())}”.</p>` : "");
  input.setAttribute("aria-activedescendant", shown[pickIdx] ? "opt_"+shown[pickIdx].id : "");
}
function openPicker(){ const box=document.getElementById("oResults"); renderUnitList(); box.hidden=false; document.getElementById("oSearch").setAttribute("aria-expanded","true"); }
function closePicker(){ document.getElementById("oResults").hidden=true; document.getElementById("oSearch").setAttribute("aria-expanded","false"); }
function pickUnit(id){ const input=document.getElementById("oSearch"); input.value=""; pickIdx=0; closePicker(); const moved=!selUnit||selUnit.id!==+id; if(moved) stashResults(); selectUnit(id); if(moved) Nav.push(); }
function movePick(d){
  if(!pickList.length) return;
  const cols=Math.max(1, Math.round(document.getElementById("oResults").clientWidth / 260));
  const step = d==="down"?cols : d==="up"?-cols : d==="right"?1 : -1;
  pickIdx=Math.max(0, Math.min(Math.min(pickList.length,24)-1, pickIdx+step));
  renderUnitList();
  const el=document.querySelector("#oResults .mcard.active"); if(el) el.scrollIntoView({block:"nearest"});
}
/* stat caps and damage model (swcalc.cz game mechanics) */
const CAP_IDX=[4,6,7], CAP=100;
const capV = v => v.map((x,i)=>CAP_IDX.includes(i)?Math.min(x,CAP):x);
function statCells(v, ref){
  const cv=capV(v), cr=ref?capV(ref):null;
  return VL.map((l,i)=>{ const d=cr?cv[i]-cr[i]:0, ds=cr&&Math.round(d)!==0?`<span class="${d>0?"up":"down"}"> ${d>0?"+":""}${fmt(d)}</span>`:"";
    const capped=CAP_IDX.includes(i)&&v[i]>=CAP, over=v[i]-CAP;
    const val=capped?`<span class="capped" title="${over>0.5?`${fmt(v[i])}% total, ${fmt(over)}% over the 100% cap`:"At the 100% cap"}">${fmt(CAP)}%</span>`:`${fmt(v[i])}${i>=4?"%":""}`;
    return `<div class="stat"><b>${l}</b>${val}${ds}</div>`; }).join("");
}
// skill multiplier formula from SWARFARM -> expression in a (ATK), d (DEF), h (MAX HP), s (SPD)
const MULT_VARS={"{ATK}":"a","{DEF}":"d","{MAX HP}":"h","{SPD}":"s","{Current HP}":"h","{Current HP %}":"1","{Target Current HP %}":"1","{Living Ally %}":"1","{Target MAX HP}":"0"};
function compileMult(sk){
  if(!sk||!sk.multiplier||sk.passive) return null;
  let f=sk.multiplier.replace(/[\r\n]/g," ").trim();
  const fixed=/\(Fixed\)/i.test(f); f=f.replace(/\(Fixed\)/ig,"");
  let partial=false;
  f=f.replace(/\{[^}]*\}/g,t=>{ if(t in MULT_VARS){ if(t.startsWith("{Target MAX")) partial=true; return "("+MULT_VARS[t]+")"; } return "§"; });
  if(f.includes("§")||!/^[0-9.+\-*\/() adhs]+$/.test(f)||/[adhs]\s*[0-9.(adhs]|[0-9.)]\s*[adhs]/.test(f)) return null;
  try{ const fn=new Function("a","d","h","s","return "+f); const t=fn(1000,500,10000,100); if(!isFinite(t)||t<=0) return null; return {expr:f, fn, fixed, partial}; }catch{ return null; }
}
function skillUpDmg(sk, lv){
  const n=(lv==null?sk.maxLevel:lv)-1; let s=0;
  for(const t of (sk.levels||[]).slice(0,Math.max(0,n))){ const m=/Damage\s*\+\s*(\d+)%/i.exec(t); if(m) s+=+m[1]; }
  return s/100;
}
function unitSkillList(u){
  const m=MONSTERS.get(u.master);
  let skills=(u.skills||[]).map(([cid,lv])=>({s:SKILLS_BY_C2U.get(cid), lv}));
  if(!skills.some(x=>x.s) && m) skills=m.skills.map(sid=>({s:SKILLS_BY_ID.get(sid), lv:null}));
  return skills.filter(x=>x.s).sort((a,b)=>a.s.slot-b.s.slot);
}
function dmgSkills(u){
  return unitSkillList(u).map(({s,lv})=>{ const c=compileMult(s); return c?{...c, sk:s, hits:Math.max(1,s.hits||1), su:skillUpDmg(s,lv)}:null; }).filter(Boolean);
}
const DEF_K=(def)=>1142+3.572*def;   // inverse of the defense factor 1000/(1142+3.572*DEF), times 1000
// ap: artifact effects {cd, add:[HP,ATK,DEF,SPD]} in %. CRI Dmg lines join the crit term, "additional damage by X% of a stat"
// is added per hit. It ignores enemy DEF, so it is scaled to these before-DEF numbers with the factor for enemy DEF 1000.
const ADD_K=DEF_K(1000)/1000;
function metricsOf(v, g, ap){
  const red=(ap&&ap.red)||0, ehp=v[0]*DEF_K(v[2])/1000/(1-red/100), ehpb=v[0]*DEF_K(v[2]*0.3)/1000/(1-red/100);
  if(!g) return {ehp, ehpb, dmg:null, avg:null};
  const m=g.fn(v[1],v[2],v[0],v[3])*g.hits*(1+((ap&&ap.dm)||0)/100), cr=Math.min(v[4],CAP)/100, cdA=ap?ap.cd:0;
  const add=ap?g.hits*ADD_K*(ap.add[0]*v[0]+ap.add[1]*v[1]+ap.add[2]*v[2]+ap.add[3]*v[3])/100:0;
  return {ehp, ehpb, dmg: g.fixed?m+add:m*(1+g.su+(v[5]+cdA)/100)+add, avg: g.fixed?m+add:m*(1+g.su+cr*(v[5]+cdA)/100)+add};
}
/* ---------- artifacts ---------- */
const ARCH_CODE={Attack:1,Defense:2,HP:3,Support:4};
const ART_MAIN={100:["HP",0,1500],101:["ATK",1,100],102:["DEF",2,100]};   // name, stat index, value at +15
const ART_CHOICE={hp:100,atk:101,def:102};
const ART_EFF={206:"SPD Up effect +{}%",210:"Bomb DMG +{}%",214:"CRIT DMG received −{}%",215:"Life Drain +{}%",
  218:"Add. DMG {}% of HP",219:"Add. DMG {}% of ATK",220:"Add. DMG {}% of DEF",221:"Add. DMG {}% of SPD",
  222:"CRIT DMG +{}% (enemy HP high)",223:"CRIT DMG +{}% (enemy HP low)",224:"1-target CRIT DMG +{}% (own turn)",
  225:"Counter / co-op DMG +{}%",226:"ATK/DEF Up effect +{}%",
  300:"DMG to Fire +{}%",301:"DMG to Water +{}%",302:"DMG to Wind +{}%",303:"DMG to Light +{}%",304:"DMG to Dark +{}%",
  305:"DMG from Fire −{}%",306:"DMG from Water −{}%",307:"DMG from Wind −{}%",308:"DMG from Light −{}%",309:"DMG from Dark −{}%",
  400:"S1 CRIT DMG +{}%",401:"S2 CRIT DMG +{}%",402:"S3 CRIT DMG +{}%",403:"S4 CRIT DMG +{}%",
  404:"S1 Recovery +{}%",405:"S2 Recovery +{}%",406:"S3 Recovery +{}%",407:"S1 ACC +{}%",408:"S2 ACC +{}%",409:"S3 ACC +{}%",
  410:"S3/S4 CRIT DMG +{}%",411:"First attack CRIT DMG +{}%"};
const artEffTxt = ([t,v]) => (ART_EFF[t]||("Effect "+t+" {}")).replace("{}", +(+v).toFixed(1));
// effects that raise damage for skill g (null or generic = no skill chosen). Line 222/223 depend on the enemy's HP: the larger one counts.
function artParams(a, g){
  const p={cd:0, add:[0,0,0,0]}; if(!a||!a.subs) return p;
  const e={}; for(const [t,v] of a.subs) e[t]=(e[t]||0)+v;
  p.cd=(e[411]||0)+Math.max(e[222]||0, e[223]||0);
  if(g&&!g.generic){ const sl=g.sk.slot; p.cd+=(e[399+sl]||0)+(sl>=3?(e[410]||0):0)+(!g.sk.aoe?(e[224]||0):0); }
  p.add=[e[218]||0, e[219]||0, e[220]||0, e[221]||0];
  return p;
}
const sumAp = list => list.reduce((s,p)=>({cd:s.cd+p.cd, add:s.add.map((x,i)=>x+p.add[i])}), {cd:0, add:[0,0,0,0]});
// assumed artifact (switch off, ATK/HP/DEF chosen): id −100/−101/−102, main stat at +15, no substats
const artObj = id => id<0 ? {id, kind:0, main:[-id, ART_MAIN[-id][2]], subs:[], assumed:true} : artById.get(id)||null;
const equippedIds = u => [1,2].map(k=>((DB.arts||[]).find(a=>a.unit===u.id&&a.kind===k)||{id:0}).id);
const artsAp = (ids, g) => sumAp(ids.filter(Boolean).map(artObj).filter(Boolean).map(a=>artParams(a,g)));
function artCard(a, u, slotName, lockable){
  if(!a) return `<div class="rcard acard"><span><strong>${slotName}</strong> · none</span></div>`;
  const mn=ART_MAIN[a.main[0]]||["?",0,0];
  const where=a.assumed?"assumed, no substats":a.unit===u.id?"already equipped":a.unit?"from: "+esc((unitById.get(a.unit)||{}).name||"Monster"):"from: Inventory";
  const lo=a.assumed?0:+ALOCKS[a.id]||0, lk=lockable&&!a.assumed?itemLockBtn("a",a.id,lo,u):"";
  return `<div class="rcard acard${!a.assumed&&a.unit!==u.id?" moved":""}${lk?" haslock":""}">${lk}<span><strong>${slotName}</strong> · ${mn[0]} +${fmt(a.main[1])}</span>${a.subs.length?`<span class="note">${a.subs.map(x=>esc(artEffTxt(x))).join(", ")}</span>`:""}<span class="from">${where}${a.assumed?"":" · "+pct(artEff(a))+"%"}${lo&&lo!==u.id?` · <span class="lockmark">locked: ${esc((unitById.get(lo)||{}).name||"other monster")}</span>`:""}</span></div>`;
}
// ids: [element artifact, archetype artifact], 0 = none; relicId: 0 = none; src: stats object with dm / red for the relic line
function artRow(ids, u, relicId, src, lockable){
  return `<div class="runelist artlist">${artCard(ids[0]?artObj(ids[0]):null,u,"Element",lockable)}${artCard(ids[1]?artObj(ids[1]):null,u,"Archetype",lockable)}${relicId||DB.relics?relicCard(relicId?relicObj(relicId):null,u):""}</div>`;
}
function relicCard(r, u){
  if(!r) return `<div class="rcard acard"><span><strong>Relic</strong> · none</span></div>`;
  const mn=ART_MAIN[r.main[0]]||["?"];
  const where=r.assumed?"assumed +15, no unique effect":r.id===u.relic?"already engraved":"from: your relics";
  return `<div class="rcard acard${!r.assumed&&r.id!==u.relic?" moved":""}"><span><strong>Relic</strong> · ${mn[0]} +${r.main[1]}%</span>${r.type?`<span class="note">${esc(relicTxt(r))}</span>`:""}<span class="from">${where}${r.assumed?"":" · +"+r.lvl}</span></div>`;
}
const withRel = (ap, src) => ({...ap, dm:(src&&src.dm)||0, red:(src&&src.red)||0});
// artifact efficiency like runes: each substat roll compared with the best possible roll, 8 rolls on a +15 legendary (4 start + 4 upgrades)
const ART_ROLLMAX={206:6,210:4,214:4,215:8,218:0.3,219:4,220:4,221:40,222:6,223:12,224:4,225:4,226:5,300:5,301:5,302:5,303:5,304:5,305:6,306:6,307:6,308:6,309:6,
  400:6,401:6,402:6,403:6,404:6,405:6,406:6,407:6,408:6,409:6,410:6,411:6};
const artEff = a => a.subs.reduce((s,[t,v])=>s+(ART_ROLLMAX[t]?v/ART_ROLLMAX[t]:0),0)/8*100;
// Pareto filter: drop an artifact when another one with the same main stat is at least as good in every damage effect
function paretoArts(items){
  const dims=x=>[x.cd,...x.add];
  return items.filter(a=>!items.some(b=>{ if(b===a) return false; const A=dims(a), B=dims(b); let strict=false;
    for(let i=0;i<A.length;i++){ if(B[i]<A[i]) return false; if(B[i]>A[i]) strict=true; } return strict || b.id<a.id; }));
}
// groups per side for the worker: [{flat:[8], items:[{id, cd, add}]}]; one group per allowed main stat
function artGroups(u, o, g){
  const m=MONSTERS.get(u.master), style=ARCH_CODE[m&&m.archetype]||0, have=DB.arts;
  const flatOf=(t,v)=>{ const f=new Array(8).fill(0); if(ART_MAIN[t]) f[ART_MAIN[t][1]]=v; return f; };
  const none=[{flat:new Array(8).fill(0), items:[{id:0, cd:0, add:[0,0,0,0]}]}];
  let pairs=1, counts=[];
  const out=[[1,o.artE],[2,o.artA]].map(([kind,choice])=>{
    const mains=choice==="any"?[100,101,102]:[ART_CHOICE[choice]];
    if(!o.artOpt){
      if(choice!=="any"){ const t=mains[0]; counts.push(1); return [{flat:flatOf(t,ART_MAIN[t][2]), items:[{id:-t, cd:0, add:[0,0,0,0]}]}]; }
      if(!have){ counts.push(1); return kind===1?[{flat:[u.art.hp,u.art.atk,u.art.def,0,0,0,0,0], items:[{id:0,cd:0,add:[0,0,0,0]}]}]:none; }
      const eq=have.find(a=>a.unit===u.id&&a.kind===kind); counts.push(1);
      return eq?[{flat:flatOf(eq.main[0],eq.main[1]), items:[{id:eq.id, ...artParams(eq,g)}]}]:none;
    }
    const cand=(have||[]).filter(a=>a.kind===kind && (kind===1?(a.el===u.el||a.el===98):(a.style===style||a.style===98))
      && (o.others||!a.unit||a.unit===u.id) && mains.includes(a.main[0]) && (o.artBlocked ? !o.artBlocked(a.id) : (o.useLocked||!ALOCKS[a.id]||+ALOCKS[a.id]===u.id)));
    const groups=new Map();
    for(const a of cand){ const k=a.main[0]+":"+a.main[1]; if(!groups.has(k)) groups.set(k,{flat:flatOf(a.main[0],a.main[1]), items:[]}); groups.get(k).items.push({id:a.id, ...artParams(a,g)}); }
    const res=[...groups.values()].map(gr=>({flat:gr.flat, items:paretoArts(gr.items)}));
    counts.push(cand.length);
    return res.length?res:none;
  });
  // stats the goal can use: a relic that only raises another stat counts by its main stat alone
  const relStat=[0,1,2,3].map(k=>{
    if(o.goal==="lin") return o.weights[k]>0||o.mins[k]!==null;
    if(o.goal==="ehp"||o.goal==="ehpb") return k===0||k===2;
    return new RegExp("\\b"+"hads"[k]+"\\b").test(g.expr) || out.some(side=>side.some(gr=>gr.items.some(it=>it.add[k]>0)));
  });
  const R=relicSide(u,o,relStat);
  return {E:out[0], A:out[1], R:R.items, counts, kept:out.map(side=>side.reduce((s,gr)=>s+gr.items.filter(x=>x.id).length,0)), relicN:R.n, relicAll:R.all};
}
// relic choices for the worker: {id, mv: main stat as a stat vector, kind, src, X, dst, gain}. Relics are shared, so every owned relic can be used.
function relicItem(r, u){
  const b=[u.base.hp, u.base.atk, u.base.def, u.base.spd], mv=new Array(8).fill(0), t=RELIC_T[r.type]||null;
  if(RELIC_MAIN[r.main[0]]!=null) mv[RELIC_MAIN[r.main[0]]]=b[RELIC_MAIN[r.main[0]]]*r.main[1]/100;
  const it={id:r.id, mv, kind:t?t[1]:"none", src:t?t[2]:0, X:r.X||0, dst:t&&t[1]==="stat"?t[3]:0, gain:0};
  if(it.kind==="stat") it.gain=b[it.dst]*r.pct/100; else if(it.kind==="dmg"||it.kind==="red") it.gain=r.pct;
  if(!(it.X>0)) it.kind="none";
  return it;
}
function relicSide(u, o, relStat){
  const NONE={items:[{id:0, mv:new Array(8).fill(0), kind:"none", src:0, X:0, dst:0, gain:0}], n:0, all:0};
  const choice=o.artR, have=DB.relics;
  if(choice==="none") return NONE;
  if(!o.artOpt){
    if(choice!=="any"){ const t=ART_CHOICE[choice]; return {items:[relicItem(relicObj(-t),u)], n:1, all:1}; }
    const r=relicObj(u.relic); return r?{items:[relicItem(r,u)], n:1, all:1}:NONE;
  }
  const mains=choice==="any"?[100,101,102]:[ART_CHOICE[choice]];
  const useful={dmg:o.goal==="dmg"||o.goal==="avg", red:o.goal==="ehp"||o.goal==="ehpb", stat:true, heal:false, none:false};
  const list=(have||[]).filter(r=>mains.includes(r.main[0])).map(r=>relicItem(r,u));
  // drop a relic when another one has at least the same main stat and an equal or better unique effect (or its effect does not matter here)
  const keep=list.filter(a=>!list.some(b=>{ if(b===a) return false; const am=a.mv.reduce((x,y)=>x+y,0), bm=b.mv.reduce((x,y)=>x+y,0);
    if(a.mv.findIndex(Boolean)!==b.mv.findIndex(Boolean)||bm<am) return false;
    const uf=x=>x.kind==="stat"?useful.stat&&relStat[x.dst]:useful[x.kind], aU=uf(a);
    const better = !aU || (b.kind===a.kind&&b.src===a.src&&b.dst===a.dst&&b.X<=a.X&&b.gain>=a.gain);
    const strict = bm>am || (aU&&(b.X<a.X||b.gain>a.gain)) || (!aU&&uf(b));
    return better&&(strict||b.id<a.id); }));
  return keep.length?{items:keep, n:keep.length, all:list.length}:NONE;
}
function artNote(){
  const el=document.getElementById("artNote"); if(!el) return;
  const on=document.getElementById("oArtOpt").checked, u=selUnit;
  if(DB&&DB.arts===undefined){ el.textContent="Import your JSON again to use your artifacts. Until then the artifacts you have equipped count with their main stat only."; return; }
  if(!u){ el.textContent=""; return; }
  const m=MONSTERS.get(u.master), style=ARCH_CODE[m&&m.archetype]||0;
  const nE=(DB.arts||[]).filter(a=>a.kind===1&&(a.el===u.el||a.el===98)).length, nA=(DB.arts||[]).filter(a=>a.kind===2&&(a.style===style||a.style===98)).length;
  const nR=(DB.relics||[]).length;
  el.textContent = on
    ? `Picks the best pair for your goal from ${nE} element artifacts (${ELEM[u.el]||"?"}) and ${nA} archetype artifacts (${(m&&m.archetype)||"?"}), plus the best of your ${nR} relics. Damage effects count for the chosen damage skill.`
    : "Off: runes only. Any keeps what this monster has equipped, ATK / HP / DEF adds that main stat at +15 without substats or unique effect.";
}
document.getElementById("artPanel").addEventListener("click",e=>{
  const b=e.target.closest(".chip"); if(!b) return; const box=b.parentElement;
  box.querySelectorAll(".chip").forEach(c=>c.setAttribute("aria-pressed", String(c===b)));
});
document.getElementById("oArtOpt").addEventListener("change", artNote);
let curSkills=[];
// without a chosen skill: general damage = ATK × (1 + CRI Dmg), average with CRI Rate (swcalc crit term, multiplier ATK × 1)
const GENERIC_DMG={expr:"(a)", fn:a=>a, hits:1, su:0, fixed:false, partial:false, generic:true, sk:null};
const selSkill=()=>{ const v=document.getElementById("oSkill").value; return v===""?GENERIC_DMG:curSkills[+v]||GENERIC_DMG; };
function metricLine(v, ref, ap, refAp){
  const g=selSkill(), a=metricsOf(v,g,ap), b=ref?metricsOf(ref,g,refAp):null;
  const cell=(label,key,title)=>{ const x=a[key]; if(x==null) return `<div class="stat metric"><b>${label}</b>–</div>`;
    const d=b&&b[key]!=null?x-b[key]:0, ds=b&&Math.round(d)!==0?`<span class="${d>0?"up":"down"}"> ${d>0?"+":""}${fmt(d)}</span>`:"";
    return `<div class="stat metric" title="${esc(title)}"><b>${label}</b>${fmt(x)}${ds}</div>`; };
  const sn=g.generic?"":` S${g.sk.slot}`;
  const what=(g.generic?"ATK × (1 + CRI Dmg)":`${g.sk.name} (S${g.sk.slot}${g.hits>1?`, ${g.hits} hits`:""}), skill-ups included`)+(ap&&(ap.cd||ap.add.some(Boolean))?". Artifact CRIT DMG lines included; additional damage by % of a stat ignores DEF, so it counts as against 1000 enemy DEF":"");
  const dmgCells = `${cell("DMG"+sn,"dmg",`Damage on a crit hit: ${what}, before enemy DEF${g.partial?" (part based on target HP not counted)":""}`)}${cell("Avg DMG"+sn,"avg",`Average damage with your CRI Rate (max 100%): ${what}, before enemy DEF`)}`;
  // note: artifact "additional damage" ignores DEF, so it is counted as if the enemy had 1000 DEF (×4.7 on the before-DEF scale)
  return `<div class="statline metrics">${dmgCells}${cell("E.HP","ehp","Effective HP: HP × (1142 + 3.572 × DEF) / 1000")}${cell("E.HP DEF break","ehpb","Effective HP while you have Defense Break (−70% DEF)")}</div>`;
}
function towersVal(){ const o={}; for(const k of ["hp","atk","def","spd","cd"]) o[k]=+document.getElementById("t_"+k).value||0; return o; }
function selectUnit(id){
  const changed=!selUnit||selUnit.id!==+id;
  selUnit=unitById.get(+id); if(!selUnit) return;
  const u=selUnit, s=statsOf(u,u.runes,towersVal());
  if(changed){
    curSkills=dmgSkills(u);
    document.getElementById("oSkill").innerHTML = curSkills.length ? `<option value="">General (ATK × CRI Dmg)</option>`+curSkills.map((g,i)=>`<option value="${i}">S${g.sk.slot} · ${esc(g.sk.name)}${g.hits>1?` (${g.hits} hits)`:""}</option>`).join("") : `<option value="">General (ATK × CRI Dmg)</option>`;
    document.getElementById("oSkill").value="";
    lastTop=null; lastClose=null; pinned.clear(); if(viewSaved){ viewSaved=0; renderSavedStrip(); }
  }
  const eqIds=equippedIds(u), eqAp=withRel(artsAp(eqIds, selSkill()), s);
  document.getElementById("curBuild").classList.toggle("open",curOpen());
  document.getElementById("curBuild").innerHTML = `<div class="buildhead">${unitPortrait(u,"big")}<div class="bhtxt"><strong style="font:700 22px var(--f-display)">${esc(u.name)}</strong><span class="note">${esc(ELEM[u.el]||"")} · ${u.stars}★ · Lv ${u.level}</span><span class="note">Current build · ${u.runes.length}/6 runes · avg. ${pct(avgEff(u.runes))}% · ${completedSets(u.runes).map(setName).join(" + ")||"no sets"}</span></div><button type="button" class="btn" id="oChange">Change monster</button><button type="button" class="btn curtoggle" id="oCurToggle" aria-expanded="${curOpen()}" aria-controls="curDetail">${curOpen()?"Hide runes":"Show runes"}</button></div><div class="statline">${statCells(s)}</div>${metricLine(s,null,eqAp)}<div class="bdetail" id="curDetail"${curOpen()?"":" hidden"}><div class="runelist">${u.runes.map(r=>runeCardHtml(r,u)).join("")||`<p class="note">No runes equipped.</p>`}</div>${DB.arts?artRow(eqIds,u,u.relic||0,s,true):""}</div>`;
  renderMonCard(u,s); artNote();
  document.getElementById("oChange").onclick=()=>{ const i=document.getElementById("oSearch"); i.focus(); openPicker(); document.getElementById("mPick").scrollIntoView({block:"nearest"}); };
  if(changed){ document.getElementById("results").innerHTML = ""; document.getElementById("moreRes").hidden=true; renderSortBar(); } else if(viewSaved&&SAVED[viewSaved]) showSaved(viewSaved); else if(lastTop) renderResults(lastTop);
}
/* step 1 of the optimizer: portrait, base / equipped stats */
let monView="eq";
const ST_CLS=["hp","atk","def","spd","cr","cd","res","acc"];
function renderMonCard(u,s){
  const el=document.getElementById("oMonCard"); if(!el||!u) return;
  const v=monView==="base"?baseVec(u,towersVal()):s;
  el.innerHTML=`<button type="button" class="ow-pic" id="oMonPick" title="Change monster" aria-label="Change monster">${unitPortrait(u,"big")}</button>`+
    `<div class="ow-name"><strong>${esc(u.name)}</strong><span class="note">${esc(ELEM[u.el]||"")} · ${u.stars}★ · Lv ${u.level}</span></div>`+
    `<div class="chips seg ow-bv"><button type="button" class="chip" data-mv="base" aria-pressed="${monView==="base"}">Base</button><button type="button" class="chip" data-mv="eq" aria-pressed="${monView!=="base"}">Equipped</button></div>`+
    `<dl class="ow-stats">${VL.map((l,i)=>`<div class="st-${ST_CLS[i]}"><dt>${l}</dt><dd>${fmt(v[i])}${i>=4?"%":""}</dd></div>`).join("")}</dl>`;
}
document.getElementById("oMonCard").addEventListener("click",e=>{
  const b=e.target.closest("[data-mv]"); if(b&&selUnit){ monView=b.dataset.mv; renderMonCard(selUnit,statsOf(selUnit,selUnit.runes,towersVal())); return; }
  if(e.target.closest("#oMonPick")){ const i=document.getElementById("oSearch"); i.focus(); openPicker(); document.getElementById("mPick").scrollIntoView({block:"nearest"}); }
});
const artChoice = side => (document.querySelector(`[data-art="${side}"] [aria-pressed="true"]`)||{dataset:{v:"any"}}).dataset.v;
function readOptions(){
  const num=id=>{const v=document.getElementById(id).value; return v===""?null:+v;};
  const sets=["oSet1","oSet2","oSet3"].map(id=>+document.getElementById(id).value).filter(Boolean);
  const altA=[...document.querySelectorAll("#oAltBox select")].map(s=>+s.value).filter(Boolean);
  const mains={}; document.querySelectorAll(".chips[data-slot]").forEach(el=>{ const on=[...el.querySelectorAll('[aria-pressed="true"]')].map(b=>+b.dataset.t); if(on.length) mains[el.dataset.slot]=on; });
  return { sets, altA, noBroken:document.getElementById("oNoBroken").checked, mains,
    mins:VK.map(k=>num("min_"+k)), maxs:VK.map(k=>num("max_"+k)), weights:VK.map(k=>+document.getElementById("w_"+k).value||0), wEff:+document.getElementById("w_eff").value||0,
    others:document.getElementById("oOthers").checked, invOnly:document.getElementById("oInvOnly").checked, useLocked:document.getElementById("oUseLocked").checked, stoOnly:document.getElementById("oStoOnly").checked, only12:document.getElementById("oOnly12").checked, depth:+document.getElementById("oDepth").value, dominated:document.getElementById("oDominated").checked, sim15:document.getElementById("oSim15").checked, simGrind:document.getElementById("oSimGrind").value, topK:+document.getElementById("oTop").value, towers:towersVal(), goal:document.getElementById("oGoal").value,
    artOpt:document.getElementById("oArtOpt").checked, artE:artChoice("E"), artA:artChoice("A"), artR:artChoice("R") };
}


// candidate runes, artifacts and the worker message for one monster. o.runeBlocked / o.artBlocked (optional) replace the
// optimizer's own locks; the Team Building tab uses them for its per-content locks.
function buildJob(u, o0, g){
  const o={...o0, weights:o0.weights.slice()};
  const base=Array.from(baseVec(u,o.towers,true));   // artifacts come from the artifact groups below
  // o.bonus: flat stats added in battle (Team Building: leader skill, element advantage); mins / maxs then count them too
  if(o.bonus) for(let k=0;k<8;k++) base[k]+=o.bonus[k]||0;
  const norm=[u.base.hp*0.08, u.base.atk*0.08, u.base.def*0.08, 6, 6, 7, 8, 8];
  const art=artGroups(u,o,g);
  if(o.goal!=="lin"){
    // candidate pools: rank runes by how much one max roll of each stat raises the goal at the current build
    const v0=statsOf(u,u.runes,o.towers); if(o.bonus) for(let k=0;k<8;k++) v0[k]+=o.bonus[k]||0; v0[4]=Math.min(v0[4],80);
    const f=v=>{ const m=metricsOf(v,g); return o.goal==="dmg"?m.dmg:o.goal==="avg"?m.avg:o.goal==="ehp"?m.ehp:m.ehpb; };
    const f0=f(v0)||1; o.weights=VK.map((_,k)=>{ const v=v0.slice(); v[k]+=norm[k]; return Math.max(0,(f(v)-f0)/f0*10); });
    o.wEff=0;
  }
  // candidate pool
  const needSets=new Set(o.sets);
  let fill=0; for(const s of o.sets) fill+=SETS[s][1];
  const restrictToSets = fill>=6; // all six slots are claimed by required sets
  const pool=DB.runes.filter(r=>runeSrcOk(r,u,o)&&(!o.only12||r.level>=12)&&(!restrictToSets||needSets.has(r.set)||r.set===INTANGIBLE)&&(!o.mains[r.slot]||o.mains[r.slot].includes(r.main[0])));
  const minIdx=o.mins.map((m,i)=>m!==null?i:-1).filter(i=>i>=0);
  const maxIdx=o.maxs.map((m,i)=>m!==null?i:-1).filter(i=>i>=0);
  // stats that matter for this search: weighted (or used by the goal) or limited by min/max
  const rel=VK.map((_,k)=>o.weights[k]>0||o.mins[k]!==null||o.maxs[k]!==null);
  let total=1, before=1;
  const cands=[1,2,3,4,5,6].map(slot=>{
    let L=pool.filter(r=>r.slot===slot).map(r=>{ const v=Array.from(runeVec(r,u.base));
      if(o.simGrind) for(const s of r.subs){ const gr=bestGrind(r,s.t,o.simGrind==="mine"); if(gr>s.grind){ const dv=runeVec({main:[r.main[0],0], innate:null, subs:[{t:s.t, v:gr-s.grind, grind:0}]},u.base); for(let k=0;k<8;k++) v[k]+=dv[k]; } }
      if(o.sim15 && r.level<15 && MAINMAX[r.main[0]]){ const mm=MAINMAX[r.main[0]][Math.max(0,Math.min(5,r.stars-1))]; const dv=Array.from(runeVec({...r,main:[r.main[0],mm],innate:null,subs:[]},u.base)), cv=Array.from(runeVec({...r,innate:null,subs:[]},u.base)); for(let k=0;k<8;k++) v[k]+=Math.max(0,dv[k]-cv[k]); }
      return {r, v}; });
    before*=Math.max(1,L.length);
    // a rune is dominated when another rune of the same set in this slot is at least as good in every stat that matters
    // (lower for stats with a max) and in efficiency when it is weighted. It can never be part of a better build.
    if(o.dominated){
      const better=(b,a)=>{ let strict=false; for(let k=0;k<8;k++){ if(!rel[k]) continue; const up=o.maxs[k]!==null&&o.weights[k]===0&&o.mins[k]===null?-1:1;
          if(o.maxs[k]!==null && (o.weights[k]>0||o.mins[k]!==null)){ if(b.v[k]!==a.v[k]) return false; continue; }
          const x=(b.v[k]-a.v[k])*up; if(x<-1e-9) return false; if(x>1e-9) strict=true; }
        if(o.wEff>0){ if(b.r.eff<a.r.eff-1e-9) return false; if(b.r.eff>a.r.eff+1e-9) strict=true; }
        return strict || b.r.id<a.r.id; };
      L=L.filter(a=>!L.some(b=>b!==a && b.r.set===a.r.set && better(b,a)));
    }
    const sc=c=>{ let s=0; for(let k=0;k<8;k++) s+=o.weights[k]*c.v[k]/norm[k]; return s + o.wEff*c.r.eff/100; };
    let out=L;
    if(o.depth>0 && L.length>o.depth){
      const keep=new Map();
      const take=(arr,n)=>arr.slice(0,n).forEach(c=>keep.set(c.r.id,c));
      take([...L].sort((a,b)=>sc(b)-sc(a)), o.depth);
      for(const k of minIdx) take([...L].sort((a,b)=>b.v[k]-a.v[k]), Math.ceil(o.depth/2));
      for(const k of maxIdx) take([...L].sort((a,b)=>a.v[k]-b.v[k]||sc(b)-sc(a)), Math.ceil(o.depth/2));
      for(const s of needSets) take([...L].filter(c=>c.r.set===s).sort((a,b)=>sc(b)-sc(a)), Math.ceil(o.depth/2));
      out=[...keep.values()];
    }
    total*=Math.max(1,out.length);
    return out.map(c=>({i:c.r.id, set:c.r.set, v:c.v, eff:c.r.eff}));
  });
  const setBonus={}, setNeed={};
  for(const [k,v] of Object.entries(SETS)){ if(v[1]>0){ setNeed[k]=v[1]; setBonus[k]=Array.from(setBonusVec(+k,u.base)); } }
  const msg={base, cands, setBonus, setNeed, reqSets:o.sets, noBroken:o.noBroken, mins:o.mins, maxs:o.maxs, w:o.weights, norm, wEff:o.wEff, topK:o.topK, INT:INTANGIBLE,
    goal:o.goal, cap:CAP_IDX, dmg:g?{expr:g.expr, hits:g.hits, su:g.su, fixed:g.fixed}:null, art:{E:art.E, A:art.A, R:art.R, addK:ADD_K}, timeLimit:o.timeLimit||(o.depth===0?60000:25000)};
  return {msg, total, before, art, cands};
}
// runs one search on W workers. cb: {onProgress(fraction, visited)}. Returns {promise, cancel}; the promise gives {top, proven, empty, visited}.
function runJob(msg, cb){
  const W=Math.max(1,Math.min(8,navigator.hardwareConcurrency||4)), list=[];
  const visited=new Array(W).fill(0), progress=new Array(W).fill(0), p1=[], results=[]; let p1n=0, doneN=0, proven=true, empty=false, resolveP;
  const topK=msg.topK, keyOf=b=>b.ids.slice().sort((x,y)=>x-y).join(",");
  const merge=lists=>{ const m=new Map(); for(const l of lists) for(const b of l){ const k=keyOf(b); if(!m.has(k)||m.get(k).sc<b.sc) m.set(k,b); } return [...m.values()].sort((a,b)=>b.sc-a.sc).slice(0,topK); };
  const sumV=()=>visited.reduce((a,b)=>a+b,0), upd=()=>{ if(cb&&cb.onProgress) cb.onProgress(progress.reduce((a,b)=>a+b,0)/W, sumV()); };
  const promise=new Promise(res=>{ resolveP=res; });
  const cancel=()=>{ for(const x of list) x.terminate(); list.length=0; if(resolveP){ resolveP({top:[], proven:false, empty:false, visited:sumV(), cancelled:true}); resolveP=null; } };
  for(let i=0;i<W;i++){
    const wk=new Worker("assets/optimizer.worker.js?v=dev"); list.push(wk);
    wk.onmessage=(m)=>{ const d=m.data;
      if(d.type==="floor"){ for(const x of list) if(x!==wk) x.postMessage({type:"floor", v:d.v}); }
      else if(d.type==="progress"){ progress[i]=d.p; visited[i]=d.visited; upd(); }
      else if(d.type==="tick"){ visited[i]=d.visited; upd(); }
      else if(d.type==="p1done"){ visited[i]=d.visited; p1.push(d.top); if(++p1n===W){ const mg=merge(p1); const fl=mg.length>=topK?mg[topK-1].sc:-Infinity; for(const x of list) x.postMessage({type:"phase2", floor:fl}); } }
      else if(d.type==="done"){ visited[i]=d.visited; results.push(d.top); proven=proven&&d.proven; empty=empty||d.empty;
        if(++doneN===W){ for(const x of list) x.terminate(); list.length=0; if(resolveP){ resolveP({top:merge(results), proven, empty, visited:sumV()}); resolveP=null; } } }
    };
  }
  list.forEach((wk,i)=>wk.postMessage({...msg, parts:W, part:i}));
  return {promise, cancel, threads:W};
}
let optJob=null;
async function runOptimizer(ev){
  ev.preventDefault(); if(!selUnit) return;
  const o=readOptions(), u=selUnit, g=selSkill();
  // Set A alternatives: one search per variant (Set A choice + Set B / C), results merged
  const rest=o.sets.slice(1), A=[...new Set([+document.getElementById("oSet1").value, ...o.altA].filter(Boolean))];
  const B=[+document.getElementById("oSet2").value, +document.getElementById("oSet3").value].filter(Boolean);
  const variants = A.length>1 ? A.map(a=>[a,...B]).filter(v=>v.reduce((x,y)=>x+SETS[y][1],0)<=6) : [o.sets];
  stopWorkers();
  const status=document.getElementById("oStatus"), prog=document.getElementById("oProg");
  document.getElementById("oRun").disabled=true; document.getElementById("oStop").disabled=false;
  const t0=performance.now(); prog.style.width="0";
  const simNote=(o.sim15?" · +15 simulated":"")+(o.simGrind?(o.simGrind==="mine"?" · grinds from your stones simulated":" · max Legend grinds simulated"):""), gv=o.goal, n=variants.length;
  lastRunForm=formSnap();
  const keyOf=b=>b.ids.slice().sort((x,y)=>x-y).join(","), merged=new Map();
  let totalAll=0, visitedAll=0, provenAll=true, emptyAll=true;
  for(let vi=0; vi<n; vi++){
    const ov={...o, sets:variants[vi]}, {msg, total, before, art, cands}=buildJob(u,ov,g); totalAll+=total;
    const vlabel = n>1 ? `${variants[vi].map(setName).join(" + ")} (${vi+1}/${n}) · ` : "";
    const artTxt = o.artOpt ? ` · artifacts: ${art.kept[0]} element × ${art.kept[1]} archetype × ${art.relicN} relics left of ${art.counts[0]} × ${art.counts[1]} × ${art.relicAll} (only the best in some effect stay)` : "";
    document.getElementById("oCombos").textContent = `${vlabel}${bigNum(total)} combinations · ${cands.map(c=>c.length).join(" / ")} runes per slot${o.dominated&&before>total?` (${bigNum(before)} before removing dominated runes)`:""}${artTxt}`;
    const job=runJob(msg,{onProgress:(p,v)=>{ prog.style.width=((vi+p)/n*100)+"%"; status.textContent=`${vlabel}Searching with ${job.threads} threads · ${fmt(visitedAll+v)} builds checked`; }});
    optJob=job; status.textContent=`${vlabel}Searching with ${job.threads} threads …`;
    const r=await job.promise;
    if(r.cancelled||optJob!==job) return;
    visitedAll+=r.visited; provenAll=provenAll&&r.proven; if(!r.empty) emptyAll=false;
    for(const b of r.top){ const k=keyOf(b); if(!merged.has(k)||merged.get(k).sc<b.sc) merged.set(k,b); }
  }
  optJob=null;
  let top=[...merged.values()].sort((a,b)=>b.sc-a.sc).slice(0,o.topK), close=null;
  const combo=`${bigNum(totalAll)} combinations${n>1?` in ${n} set variants`:""}`;
  // nothing meets the limits: search again with soft limits and show the builds that come closest, with what is missing
  const hasLim=o.mins.some(x=>x!==null)||o.maxs.some(x=>x!==null);
  if(!top.length&&!emptyAll&&hasLim){
    const cm=new Map(); let cProven=true;
    for(let vi=0; vi<n; vi++){
      const ov={...o, sets:variants[vi], topK:CLOSE_K, timeLimit:15000}, {msg}=buildJob(u,ov,g); msg.close=true;
      const vlabel = n>1 ? `(${vi+1}/${n}) ` : "";
      const job=runJob(msg,{onProgress:(p,v)=>{ prog.style.width=((vi+p)/n*100)+"%"; status.textContent=`No build meets all requirements · looking for the closest build ${vlabel}· ${fmt(v)} builds checked`; }});
      optJob=job; status.textContent=`No build meets all requirements · looking for the closest build ${vlabel}…`;
      const r=await job.promise;
      if(r.cancelled||optJob!==job) return;
      cProven=cProven&&r.proven;
      for(const b of r.top){ const k=keyOf(b); if(!cm.has(k)||cm.get(k).sc<b.sc) cm.set(k,b); }
    }
    optJob=null;
    top=[...cm.values()].sort((a,b)=>b.sc-a.sc).slice(0,CLOSE_K);
    if(top.length) close={mins:o.mins.slice(), maxs:o.maxs.slice(), proven:cProven};
  }
  prog.style.width="100%"; document.getElementById("oRun").disabled=false; document.getElementById("oStop").disabled=true;
  const secs=((performance.now()-t0)/1000).toFixed(1);
  status.textContent = close ? `No build meets all requirements. Showing the ${top.length===1?"build that comes":top.length+" builds that come"} closest${close.proven?"":" (time limit reached, best found)"}, with what is missing for each (${secs}s).${simNote}`
    : top.length ? `${top.length} builds found in ${secs}s · ${provenAll?`proven best of all ${combo}`:`time limit reached, best found among ${combo}`} (${fmt(visitedAll)} checked in full, the rest ruled out by math)${simNote}` : (emptyAll?"At least one slot has no matching rune. Loosen your main stat or set choices.":"No build meets all requirements. Lower the minimum stats or allow more sets.");
  lastClose=close; lastTop=top; lastGoal=gv; lastArtOpt=o.artOpt; lastRunOpts={useLocked:!!o.useLocked, form:lastRunForm}; resSort={key:null, dir:0}; openBuilds.clear(); pinned.clear(); resShown=50; resultSession=null; resultLockSig=lockSig(selUnit.id); renderResults(top);
}
function stopWorkers(){ if(optJob){ optJob.cancel(); optJob=null; } }
function bigNum(x){ if(x<1e4) return fmt(x); const u=[[1e15,"quadrillion"],[1e12,"trillion"],[1e9,"billion"],[1e6,"million"],[1e3,"thousand"]]; for(const [d,n] of u) if(x>=d) return (x/d).toFixed(x/d<10?1:0)+" "+n; return fmt(x); }
let lastRunForm=null;
/* optimizer settings as a plain object (saved with a build, so it can be optimized again with the same settings) */
function formSnap(){
  const f={v:{}, chips:{}, alt:[...document.querySelectorAll("#oAltBox select")].map(x=>x.value)};
  document.querySelectorAll("#optForm input[id], #optForm select[id], #artPanel input[id]").forEach(el=>{ if(el.id==="oSearch") return; f.v[el.id]=el.type==="checkbox"?el.checked:el.value; });
  document.querySelectorAll(".chips[data-slot], .chips[data-art]").forEach(el=>{ f.chips[el.dataset.slot?"s"+el.dataset.slot:"a"+el.dataset.art]=[...el.querySelectorAll('[aria-pressed="true"]')].map(b=>b.dataset.t||b.dataset.v); });
  return f;
}
function formRestore(f){
  if(!f) return;
  document.getElementById("oAltBox").innerHTML="";
  for(const a of (f.alt||[])){ document.getElementById("oAddAlt").click(); const sel=[...document.querySelectorAll("#oAltBox select")].pop(); if(sel) sel.value=a; }
  for(const [id,v] of Object.entries(f.v||{})){ const el=document.getElementById(id); if(!el||id==="oSearch") continue; if(el.type==="checkbox") el.checked=!!v; else el.value=v; }
  document.querySelectorAll(".chips[data-slot], .chips[data-art]").forEach(el=>{ const on=(f.chips||{})[el.dataset.slot?"s"+el.dataset.slot:"a"+el.dataset.art]; if(!on) return;
    el.querySelectorAll(".chip").forEach(b=>b.setAttribute("aria-pressed", String(on.includes(b.dataset.t||b.dataset.v)))); });
  document.getElementById("fWeights").hidden = document.getElementById("oGoal").value!=="lin";
  updSetLimits(); artNote();
}
// lastClose: set when the results are the closest builds of a search where nothing met the limits ({mins, maxs, proven})
const CLOSE_K=5;
let lastClose=null;
let resShown=50, lastRunOpts=null, lastTop=null, lastGoal="lin", lastArtOpt=false, resSort={key:null, dir:0};
// builds start collapsed (head, stats, damage line); a click opens one, "show all details" opens all
const openBuilds=new Set();
const allDetails=()=>{ try{ return localStorage.getItem("runenwerk.allDetails")==="1"; }catch(e){ return false; } };
const SORT_KEYS=[["hp","HP"],["atk","ATK"],["def","DEF"],["spd","SPD"],["cr","CRI Rate"],["cd","CRI Dmg"],["res","RES"],["acc","ACC"],["dmg","DMG"],["avg","Avg DMG"],["ehp","E.HP"],["ehpb","E.HP DEF break"],["eff","Eff."]];
function sortValue(b, key, g){
  const i=VK.indexOf(key);
  if(i>=0) return CAP_IDX.includes(i) ? Math.min(b.v[i],CAP)+b.v[i]*1e-6 : b.v[i];
  if(key==="eff") return avgEff(b.ids.map(id=>runeById.get(id)).filter(Boolean));
  return metricsOf(b.v,g,withRel(artsAp(b.arts||[],g),b))[key] ?? 0;
}
function renderSortBar(){
  const el=document.getElementById("resSort");
  if(!lastTop||!lastTop.length){ el.hidden=true; el.innerHTML=""; return; }
  el.hidden=false;
  el.innerHTML=`<span class="lbl">Sort results</span><div class="sortchips">${SORT_KEYS.map(([k,l])=>{ const on=resSort.key===k&&resSort.dir;
    const arrow=on?(resSort.dir<0?"▼":"▲"):"⇅";
    return `<button type="button" class="sortchip${on?" on":""}" data-k="${k}" aria-pressed="${!!on}" title="${on?(resSort.dir<0?"Highest first · click for lowest first":"Lowest first · click to restore the optimizer order"):"Click: highest first"}">${esc(l)}<span class="arr" aria-hidden="true">${arrow}</span></button>`; }).join("")}</div><label class="toggle" title="Show the runes, artifacts and relic of every build"><input type="checkbox" id="oAllDetails" role="switch"${allDetails()?" checked":""}><span class="track" aria-hidden="true"></span>Show all details</label>`;
}
function toggleBuild(art){
  const i=+art.dataset.i, open=!art.classList.contains("open");
  if(open) openBuilds.add(i); else openBuilds.delete(i);
  art.classList.toggle("open",open); art.querySelector(".bdetail").hidden=!open;
  const h=art.querySelector(".buildhead"); h.setAttribute("aria-expanded",open); h.title=open?"Click to hide the runes":"Click to show the runes";
}
document.getElementById("results").addEventListener("click",e=>{ if(e.target.closest(".bact")) return; const h=e.target.closest(".buildhead"); if(h&&h.closest(".build[data-i]")) toggleBuild(h.closest(".build")); });
document.getElementById("results").addEventListener("keydown",e=>{ if((e.key==="Enter"||e.key===" ")&&e.target.classList.contains("buildhead")){ e.preventDefault(); toggleBuild(e.target.closest(".build")); } });
document.getElementById("resSort").addEventListener("change",e=>{ if(e.target.id!=="oAllDetails") return; try{ localStorage.setItem("runenwerk.allDetails", e.target.checked?"1":"0"); }catch(x){} if(!e.target.checked) openBuilds.clear(); if(lastTop) renderResults(lastTop); });
function runeCardHtml(r,u){ const lo=lockOwner(r); return `<div class="rcard haslock${r.unit!==u.id?" moved":""}${EXCL[r.id]?" excl":""}"><span class="rbtns">${itemLockBtn("r",r.id,lo,u)}${exclBtn(r.id)}</span><span><strong>${r.slot}</strong> · ${esc(setName(r.set))} · ${esc(mainTxt(r))}</span><span class="note">${r.subs.map(s=>esc(STATN[s.t])+" "+(s.v+s.grind)).join(", ")}</span><span class="from">${r.unit===u.id?"already equipped":"from: "+esc(runeLoc(r))} · ${pct(r.eff)}%${lo&&lo!==u.id?` · <span class="lockmark">locked: ${esc((unitById.get(lo)||{}).name||"other monster")}</span>`:""}${EXCL[r.id]?` · <span class="lockmark">excluded</span>`:""}</span></div>`;  }
// current build card: runes + artifacts can be shown or hidden; the choice is remembered
const curOpen=()=>{ try{ return localStorage.getItem("runenwerk.curOpen")==="1"; }catch(e){ return false; } };
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-excl]"); if(!b) return; e.stopPropagation(); toggleExcl(+b.dataset.excl);
  if(b.closest("#runeTable")){ b.outerHTML=exclBtn(+b.dataset.excl); return; }
  if(selUnit){ if(b.closest("#curBuild")) selectUnit(selUnit.id); else if(viewSaved) showSaved(viewSaved); else if(lastTop) renderResults(lastTop); }
}, true);
document.getElementById("curBuild").addEventListener("click",e=>{
  if(e.target.id==="oCurToggle"){ try{ localStorage.setItem("runenwerk.curOpen", curOpen()?"0":"1"); }catch(x){} if(selUnit) selectUnit(selUnit.id); return; }
  const bt=e.target.closest(".ilock"); if(!bt||!selUnit) return;
  const map=bt.dataset.lk==="a"?ALOCKS:LOCKS, id=bt.dataset.id, uid=selUnit.id;
  if(+map[id]===uid) delete map[id]; else map[id]=uid; saveLocks(); selectUnit(uid);
});
function buildHtml(b, i, u, cur, g, curAp, saved){
  const rs=b.ids.map(id=>runeById.get(id)).filter(Boolean).sort((a,c)=>a.slot-c.slot);
  const moved=rs.filter(r=>r.unit!==u.id).length, open=saved||allDetails()||openBuilds.has(i);
  const lk=buildLockedFor(b,u), sv=isSavedBuild(b,u), pin=!saved&&pinned.has(i);
  const btn=(act,on,label,icon)=>`<button type="button" class="bact${on?" on":""}" data-act="${act}" aria-pressed="${on}" title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></button>`;
  const acts=saved
    ? `<span class="bacts">${btn("unsave",false,"Delete this saved build and unlock its runes",ICON_TRASH)}</span>`
    : `<span class="bacts">${btn("pin",pin,pin?"Unpin":"Pin to the top of the list",ICON_PIN)}${btn("lock",lk,lk?"Unlock these runes":"Lock these runes for "+u.name+" (other monsters won't use them)",lk?ICON_LOCK:ICON_UNLOCK)}${btn("save",sv,sv?"Saved for "+u.name:"Save this build for "+u.name+" (also locks its runes)",ICON_SAVE)}</span>`;
  const head=saved?`<span class="rank">Saved</span>`:`<span class="chev" aria-hidden="true">▸</span><span class="rank">#${i+1}</span>${pin?`<span class="pinmark" title="Pinned">pinned</span>`:""}`;
  return `<article class="build${i===0&&!saved?" best":""}${open?" open":""}${pin?" pinned":""}"${saved?' data-saved="'+u.id+'"':' data-i="'+i+'"'}><div class="buildhead"${saved?"":` role="button" tabindex="0" aria-expanded="${open}" title="${open?"Click to hide the runes":"Click to show the runes"}"`}>${head}<span>${b.sets.map(setName).join(" + ")||"no sets"}</span><span class="note">avg. eff. ${pct(avgEff(rs))}% · ${b.sc!=null&&(saved?b.lin:lastGoal==="lin"&&!lastClose)?`score ${b.sc.toFixed(1)} · `:""}${moved?moved+(moved===1?" rune changes":" runes change"):"no changes"}${rs.length<b.ids.length?` · ${b.ids.length-rs.length} rune(s) no longer in your data`:""}</span>${acts}</div>
      <div class="statline">${statCells(b.v,cur)}</div>${!saved&&lastClose?shortHtml(b.v,lastClose):""}${metricLine(b.v,cur,withRel(artsAp(b.arts||[],g),b),curAp)}
      <div class="bdetail"${open?"":" hidden"}><div class="runelist">${rs.map(r=>runeCardHtml(r,u)).join("")}</div>${b.arts&&(b.arts.some(Boolean)||b.relic)?artRow(b.arts,u,b.relic||0,b,true):""}</div></article>`;
}
// what a closest build misses: every min it falls short of and every max it goes over
function shortHtml(v, lim){
  const unit=i=>i>=4?"%":"", out=[];
  for(let i=0;i<8;i++){
    if(lim.mins[i]!==null&&v[i]<lim.mins[i]-1e-9){ const d=lim.mins[i]-v[i]; out.push(`<span class="miss"><b>${VL[i]}</b> ${fmt(Math.floor(v[i]+1e-9))}${unit(i)} / ${fmt(lim.mins[i])}${unit(i)} min · <strong>${fmt(Math.ceil(d-1e-9))}${unit(i)} short</strong></span>`); }
    if(lim.maxs[i]!==null&&v[i]>lim.maxs[i]+1e-9){ const d=v[i]-lim.maxs[i]; out.push(`<span class="miss"><b>${VL[i]}</b> ${fmt(Math.ceil(v[i]-1e-9))}${unit(i)} / ${fmt(lim.maxs[i])}${unit(i)} max · <strong>${fmt(Math.ceil(d-1e-9))}${unit(i)} over</strong></span>`); }
  }
  return `<div class="shortline"><span class="lbl">Does not meet the limits</span>${out.join("")||'<span class="miss">all limits met</span>'}</div>`;
}
function renderResults(top){
  viewSaved=0;
  const u=selUnit, cur=statsOf(u,u.runes,towersVal()), g=selSkill(), curAp=withRel(artsAp(equippedIds(u),g),cur);
  let list=top.map((b,i)=>({b,i}));
  if(resSort.key&&resSort.dir){ const k=resSort.key, dir=resSort.dir; const sv=new Map(list.map(x=>[x, sortValue(x.b,k,g)])); list.sort((x,y)=>dir*(sv.get(x)-sv.get(y))||x.i-y.i); }
  // pinned builds go first (in the order they were pinned), keeping their rank number
  const pins=[...pinned]; list.sort((x,y)=>{ const a=pins.indexOf(x.i), c=pins.indexOf(y.i); return (a<0?1e9:a)-(c<0?1e9:c); });
  renderSortBar();
  const stale=!o_useLockedAtRun()&&lockSig(u.id)!==resultLockSig?`<p class="note lockchg">Locks changed after this search. Run the optimizer again so it uses the freed runes and artifacts (and skips newly locked ones).</p>`:"";
  // long lists (Top 100 to 1000) are shown 50 at a time; pinned builds are always on top
  const shown=list.slice(0,Math.max(resShown,pins.length));
  document.getElementById("results").innerHTML = stale+shown.map(({b,i})=>buildHtml(b,i,u,cur,g,curAp,false)).join("");
  const more=document.getElementById("moreRes"), left=list.length-shown.length;
  more.hidden=left<=0; more.textContent=`Show ${Math.min(50,left)} more builds (${left} left)`;
}
/* ---------- locked runes, saved builds, pins (kept in this browser) ---------- */
const ICON_PIN='<path d="M14.5 3.5l6 6-2.2.8-3.4 3.4.4 4.3-1.8 1.8-3.8-3.8L5 20.7 3.3 19l4.7-4.7L4.2 10.5 6 8.7l4.3.4 3.4-3.4z"/>';
const ICON_LOCK='<path d="M7 10V7.5a5 5 0 0 1 10 0V10h1.5v11h-13V10zm2.2 0h5.6V7.5a2.8 2.8 0 0 0-5.6 0z"/>';
const ICON_UNLOCK='<path d="M7 10V7.5a5 5 0 0 1 9.8-1.4l-2.1.6A2.8 2.8 0 0 0 9.2 7.5V10h9.3v11h-13V10z"/>';
const ICON_SAVE='<path d="M6 3h12v18l-6-4.2L6 21z"/>';
const ICON_TRASH='<path d="M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7z"/>';
// ask before anything that can't be undone with one click
const sure = msg => { try{ return window.confirm(msg); }catch(e){ return true; } };
const lsGet=(k,d)=>{ try{ const v=JSON.parse(localStorage.getItem(k)); return v&&typeof v==="object"?v:d; }catch(e){ return d; } };
const lsSet=(k,v)=>{ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){} };
let EXCL=lsGet("runenwerk.excl",{});   // rune id -> 1: never used by the optimizer or Team Building
const ICON_BAN='<path d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19zm0 2.3a7.2 7.2 0 0 1 5.8 11.4L7.8 6.3A7.2 7.2 0 0 1 12 4.8zM6.2 7.8l10 10A7.2 7.2 0 0 1 6.2 7.8z"/>';
function exclBtn(id){ const on=!!EXCL[id], t=on?"Excluded: the optimizer and Team Building never use this rune · click to use it again":"Exclude this rune: the optimizer and Team Building will never use it";
  return `<button type="button" class="iexcl${on?" on":""}" data-excl="${id}" aria-pressed="${on}" title="${t}" aria-label="${on?"Use this rune again":"Exclude this rune"}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON_BAN}</svg></button>`; }
function toggleExcl(id){ if(EXCL[id]) delete EXCL[id]; else EXCL[id]=1; lsSet("runenwerk.excl",EXCL); updLockNote(); }
let LOCKS=lsGet("runenwerk.locks",{}), ALOCKS=lsGet("runenwerk.alocks",{}), SAVED=lsGet("runenwerk.saved",{}), viewSaved=0;
// artifacts of a build that can be locked (real ids only; relics are never locked, one relic can be engraved on many monsters)
const buildArtIds = b => (b.arts||[]).filter(id=>id>0);
function itemLockBtn(kind,id,lo,u){ const on=lo===u.id, other=lo&&lo!==u.id;
  const t=on?"Unlock":other?"Locked for "+((unitById.get(lo)||{}).name||"another monster")+" · click to lock for "+u.name:"Lock for "+u.name;
  return `<button type="button" class="ilock${on?" on":""}${other?" other":""}" data-lk="${kind}" data-id="${id}" aria-pressed="${on}" title="${esc(t)}" aria-label="${esc(t)}"><svg viewBox="0 0 24 24" aria-hidden="true">${on||other?ICON_LOCK:ICON_UNLOCK}</svg></button>`; }
const pinned=new Set();
const lockOwner = r => +LOCKS[r.id]||0;
const buildLockedFor = (b,u) => b.ids.length>0 && b.ids.every(id=>+LOCKS[id]===u.id) && buildArtIds(b).every(id=>+ALOCKS[id]===u.id);
const isSavedBuild = (b,u) => { const s=SAVED[u.id]; return !!s && s.b.ids.length===b.ids.length && s.b.ids.every(id=>b.ids.includes(id)); };
function saveLocks(){ lsSet("runenwerk.locks",LOCKS); lsSet("runenwerk.alocks",ALOCKS); updLockNote(); }
// lock / unlock a build's runes and artifacts
function lockIds(ids,uid,arts){ for(const id of ids) LOCKS[id]=uid; for(const id of (arts||[])) ALOCKS[id]=uid; saveLocks(); }
function unlockIds(ids,uid,arts){ for(const id of ids) if(+LOCKS[id]===uid) delete LOCKS[id]; for(const id of (arts||[])) if(+ALOCKS[id]===uid) delete ALOCKS[id]; saveLocks(); }
function updLockNote(){
  const el=document.getElementById("oLockNote"); if(!el) return;
  const n=Object.keys(LOCKS).length, m=Object.keys(ALOCKS).length;
  const x=Object.keys(EXCL).filter(id=>runeById.has(+id)).length;
  el.innerHTML = (n||m ? `${n} rune${n===1?"":"s"} and ${m} artifact${m===1?"":"s"} locked <button type="button" class="linkbtn" id="oUnlockAll">unlock all</button>` : "Nothing locked yet. Use the lock on a build to reserve its runes and artifacts.")
    + (x ? `<br>${x} rune${x===1?"":"s"} excluded <button type="button" class="linkbtn" id="oInclAll">use all again</button>` : "");
}
function renderSavedStrip(){
  const el=document.getElementById("savedStrip"), ids=Object.keys(SAVED).map(Number).filter(id=>unitById.has(id));
  el.hidden=!ids.length;
  el.innerHTML = ids.length ? `<span class="lbl">Saved builds</span><div class="savedpics">${ids.map(id=>{ const u=unitById.get(id); return `<span class="savedwrap"><button type="button" class="savedpic${viewSaved===id?" on":""}" data-unit="${id}" title="Show the saved build of ${esc(u.name)}" aria-label="Saved build: ${esc(u.name)}">${tinyPortrait(u)}</button><button type="button" class="savedx" data-del="${id}" title="Delete the saved build of ${esc(u.name)} and unlock its runes and artifacts" aria-label="Delete saved build: ${esc(u.name)}">×</button></span>`; }).join("")}</div>` : "";
}
// the running result list survives a look at a saved build: stash it, and "Back to results" restores it
let resultSession=null, resultLockSig="";
// locks that matter for a search of unit uid: everything locked for other monsters
const lockSig = uid => Object.entries(LOCKS).filter(([,o])=>+o!==uid).map(([k])=>k).sort().join()+"|"+Object.entries(ALOCKS).filter(([,o])=>+o!==uid).map(([k])=>k).sort().join();
function stashResults(){
  if(!lastTop||!selUnit||viewSaved) return;
  resultSession={unit:selUnit.id, top:lastTop, close:lastClose, goal:lastGoal, artOpt:lastArtOpt, sort:{...resSort}, lockSig:resultLockSig, runOpts:lastRunOpts, pins:[...pinned], open:[...openBuilds], shown:resShown, skill:document.getElementById("oSkill").value, y:window.scrollY};
}
const o_useLockedAtRun=()=>!!(lastRunOpts&&lastRunOpts.useLocked);
function backToResults(){
  const r=resultSession; if(!r||!unitById.has(r.unit)) return;
  viewSaved=0;
  if(!selUnit||selUnit.id!==r.unit) selectUnit(r.unit);
  document.getElementById("oSkill").value=r.skill;
  lastTop=r.top; lastClose=r.close||null; lastGoal=r.goal; lastArtOpt=r.artOpt; resSort={...r.sort}; resultLockSig=r.lockSig; lastRunOpts=r.runOpts;
  pinned.clear(); r.pins.forEach(i=>pinned.add(i)); openBuilds.clear(); r.open.forEach(i=>openBuilds.add(i)); resShown=r.shown||50;
  resultSession=null;
  selectUnit(r.unit); renderResults(lastTop); renderSavedStrip();
  window.scrollTo(0, r.y);
}
document.getElementById("moreRes").addEventListener("click",()=>{ if(!lastTop) return; resShown+=50; renderResults(lastTop); });
function showSaved(id){
  const s=SAVED[id], u=unitById.get(+id); if(!s||!u) return;
  stashResults();
  if(!selUnit||selUnit.id!==u.id) selectUnit(u.id);
  viewSaved=u.id;
  const cur=statsOf(u,u.runes,towersVal()), g=selSkill(), curAp=withRel(artsAp(equippedIds(u),g),cur);
  document.getElementById("resSort").hidden=true; document.getElementById("moreRes").hidden=true;
  document.getElementById("results").innerHTML = `<p class="note">Saved ${new Date(s.at).toLocaleDateString("en-US",{month:"short",day:"numeric"})} · stats as calculated when saved.${s.form?` <button type="button" class="btn" id="reoptSaved" title="Load the settings this build was found with and run the optimizer again (uses your current runes)">Re-optimize with these settings</button>`:` <span>Saved before settings were stored: save it again to re-optimize it later with the same settings.</span>`}</p>${resultSession?`<div class="backbar"><button type="button" class="btn" id="backToResults">← Back to results</button><span class="note">${esc((unitById.get(resultSession.unit)||{}).name||"")} · ${resultSession.top.length} builds, pins and open builds are kept</span></div>`:""}`+buildHtml(s.b,0,u,cur,g,curAp,true);
  renderSavedStrip();
  document.getElementById("results").scrollIntoView({block:"nearest"});
}
document.getElementById("results").addEventListener("click",e=>{
  const bt=e.target.closest(".ilock"); if(!bt||!selUnit) return; e.stopPropagation();
  const map=bt.dataset.lk==="a"?ALOCKS:LOCKS, id=bt.dataset.id, uid=selUnit.id;
  if(+map[id]===uid) delete map[id]; else map[id]=uid; saveLocks();
  if(viewSaved) showSaved(viewSaved); else if(lastTop) renderResults(lastTop);
});
function deleteSaved(id){
  const s=SAVED[id], u=unitById.get(+id);
  if(s&&!sure(`Delete the saved build of ${u?u.name:"this monster"}? Its runes and artifacts get unlocked.`)) return;
  if(s){ unlockIds(s.b.ids,id,buildArtIds(s.b)); delete SAVED[id]; lsSet("runenwerk.saved",SAVED); }
  const was=viewSaved===id; if(was) viewSaved=0; renderSavedStrip();
  if(was){ if(lastTop) renderResults(lastTop); else document.getElementById("results").innerHTML=""; }
  else if(viewSaved) showSaved(viewSaved); else if(lastTop) renderResults(lastTop);
  if(selUnit) selectUnit(selUnit.id);
}
document.getElementById("savedStrip").addEventListener("click",e=>{ const x=e.target.closest(".savedx"); if(x){ deleteSaved(+x.dataset.del); return; } const b=e.target.closest(".savedpic"); if(b&&viewSaved!==+b.dataset.unit){ showSaved(+b.dataset.unit); Nav.push(); } });
document.getElementById("results").addEventListener("click",e=>{
  const bt=e.target.closest(".bact"); if(!bt) return; e.stopPropagation();
  const art=bt.closest(".build"), act=bt.dataset.act, u=selUnit; if(!u) return;
  if(act==="unsave"){ deleteSaved(+art.dataset.saved); return; }
  const i=+art.dataset.i, b=lastTop&&lastTop[i]; if(!b) return;
  if(act==="pin"){ if(pinned.has(i)) pinned.delete(i); else pinned.add(i); }
  if(act==="lock"){ if(buildLockedFor(b,u)) unlockIds(b.ids,u.id,buildArtIds(b)); else lockIds(b.ids,u.id,buildArtIds(b)); }
  if(act==="save"){
    if(isSavedBuild(b,u)){ unlockIds(b.ids,u.id,buildArtIds(b)); delete SAVED[u.id]; }
    else { const old=SAVED[u.id]; if(old) unlockIds(old.b.ids.filter(id=>!b.ids.includes(id)),u.id,buildArtIds(old.b).filter(id=>!buildArtIds(b).includes(id)));
      SAVED[u.id]={b:{...b, lin:lastGoal==="lin"}, at:Date.now(), form:(lastRunOpts&&lastRunOpts.form)||null}; lockIds(b.ids,u.id,buildArtIds(b)); }
    lsSet("runenwerk.saved",SAVED); renderSavedStrip();
  }
  renderResults(lastTop);
});
document.getElementById("results").addEventListener("click",e=>{ if(e.target.closest("#backToResults")){ backToResults(); Nav.push(); } });
document.getElementById("results").addEventListener("click",e=>{ if(!e.target.closest("#reoptSaved")) return; const s=SAVED[viewSaved]; if(!s||!s.form) return;
  formRestore(s.form); resultSession=null; document.getElementById("resSort").hidden=false; document.getElementById("optForm").requestSubmit(); document.getElementById("oStatus").scrollIntoView({block:"nearest"}); });
document.getElementById("optForm").addEventListener("click",e=>{ if(e.target.id!=="oInclAll") return; if(!sure("Use all excluded runes again?")) return; EXCL={}; lsSet("runenwerk.excl",EXCL); updLockNote(); if(viewSaved) showSaved(viewSaved); else if(lastTop) renderResults(lastTop); if(selUnit) selectUnit(selUnit.id); renderRunes(false); });
document.getElementById("optForm").addEventListener("click",e=>{ if(e.target.id!=="oUnlockAll") return; if(!sure("Unlock all runes and artifacts? Saved builds stay, but their runes can then be used by other monsters.")) return; LOCKS={}; ALOCKS={}; saveLocks(); if(viewSaved) showSaved(viewSaved); else if(lastTop) renderResults(lastTop); });
document.getElementById("resSort").addEventListener("click",e=>{
  const c=e.target.closest(".sortchip"); if(!c||!lastTop) return;
  const k=c.dataset.k;
  if(resSort.key!==k) resSort={key:k, dir:-1}; else if(resSort.dir===-1) resSort.dir=1; else resSort={key:null, dir:0};
  renderResults(lastTop);
});

/* ---------- wiring ---------- */
const TABS=["overview","runes","artifacts","monsters","bestiary","optimizer","team"];
let curTab="overview";
// mode: none (restoring from history), "replace" (update this history entry), default: a new entry when the tab changes
function showTab(t, mode){
  const same=curTab===t; curTab=t;
  document.querySelectorAll("nav.tabs button").forEach(b=>b.setAttribute("aria-selected", String(b.dataset.tab===t)));
  document.querySelectorAll("section.view").forEach(s=>s.hidden = s.id!=="v-"+t);
  if(mode==="none") return;
  if(mode==="replace"||same) Nav.commit(); else Nav.push();
}
document.querySelectorAll("nav.tabs button").forEach(b=>b.addEventListener("click",()=>showTab(b.dataset.tab)));

/* ---------- browser back / forward ----------
   Every navigation (tab, a click from the Overview into a filtered list, a saved build, another monster in the optimizer,
   a monster card) is one browser history entry. The entry holds the filters, sort, list length and scroll position,
   so Back puts the page back the way it was. Filter changes update the current entry instead of adding new ones. */
const Nav = (()=>{
  const FIELDS=["fGrade","fSlot","fMain","fLoc","fSub","fMin","fVerdict","aType","aMain","aGrade","aLoc","aEff","aMin","aVerdict","mSearch","mStars","mRuned"];
  let restoring=false, timer=0, typing=false;
  const D=document.getElementById("monDlg"); // the monster card dialog (const dlg is declared further down)
  try{ history.scrollRestoration="manual"; }catch(e){}
  function snap(){
    const f={}; for(const id of FIELDS){ const el=document.getElementById(id); if(el) f[id]=el.type==="checkbox"?el.checked:el.value; }
    f.fSet=[...document.querySelectorAll("#fSet input:checked")].map(i=>i.value);
    f.aKind=[...document.querySelectorAll("#aKind input:checked")].map(i=>i.value);
    return {rw:1, tab:curTab, f, rs:{...runeSort}, as:{...artSort}, rn:runeShown, an:artShown, unit:selUnit?selUnit.id:0, saved:viewSaved||0, y:Math.round(window.scrollY)};
  }
  const url = t => "#"+t;
  // the current entry follows what the user changes (keeps an open monster card marked as such)
  function commit(){ clearTimeout(timer); timer=0; typing=false; if(restoring) return; const st={...snap()}; if(history.state&&history.state.dlg) st.dlg=history.state.dlg; history.replaceState(st,"",url(st.tab)); }
  const later = (ms, input) => { if(restoring) return; clearTimeout(timer); typing=!!input; timer=setTimeout(commit, ms); };
  function push(extra){
    if(restoring) return;
    // typed text belongs to the page being left; anything else pending already shows the new page
    if(typing) commit(); else { clearTimeout(timer); timer=0; }
    if(history.state) history.replaceState({...history.state, y:Math.round(window.scrollY)},"",location.hash);
    const st={...snap(), ...extra};
    // from an open monster card the card is replaced, so Back goes to the list it was opened from
    if(history.state&&history.state.dlg) history.replaceState(st,"",url(st.tab)); else history.pushState(st,"",url(st.tab));
  }
  function restoreOpt(s){
    if(s.saved){ if(viewSaved!==s.saved&&SAVED[s.saved]&&unitById.has(s.saved)) showSaved(s.saved); return; }
    const u=s.unit&&unitById.has(s.unit)?s.unit:0;
    if(resultSession&&resultSession.unit===u&&(viewSaved||!selUnit||selUnit.id!==u)){ backToResults(); return; }
    if(viewSaved){ viewSaved=0; renderSavedStrip(); if(!u||(selUnit&&selUnit.id===u)){ if(lastTop) renderResults(lastTop); else document.getElementById("results").innerHTML=""; } }
    if(u&&(!selUnit||selUnit.id!==u)){ stashResults(); selectUnit(u); }
  }
  function restore(s){
    restoring=true; clearTimeout(timer); timer=0; typing=false;
    try{
      const f=s.f||{};
      for(const id of FIELDS){ const el=document.getElementById(id); if(!el||!(id in f)) continue; if(el.type==="checkbox") el.checked=!!f[id]; else el.value=f[id]; }
      const fs=new Set(f.fSet||[]), ak=new Set(f.aKind||[]);
      document.querySelectorAll("#fSet input").forEach(i=>i.checked=fs.has(i.value)); updSetSum();
      document.querySelectorAll("#aKind input").forEach(i=>i.checked=ak.has(i.value)); updKindSum();
      if(s.rs) runeSort={...s.rs}; if(s.as) artSort={...s.as};
      renderRunes(true); if(s.rn>runeShown){ runeShown=s.rn; renderRunes(false); }
      renderArts(true); if(s.an>artShown){ artShown=s.an; renderArts(false); }
      renderMonsters();
      restoreOpt(s);
      showTab(TABS.includes(s.tab)?s.tab:"overview","none");
      if(s.dlg){ if(!D.open){ if(s.dlg.k==="b"&&window.Bestiary) Bestiary.show(s.dlg.id); else showMonster(s.dlg.id); } }
      else if(D.open) D.close();
    }catch(e){ console.warn("Could not restore this view", e); }
    requestAnimationFrame(()=>{ if(!s.dlg) window.scrollTo(0, s.y||0); restoring=false; });
  }
  window.addEventListener("popstate",e=>{
    const s=e.state;
    if(s&&s.rw){ restore(s); return; }
    // a hash typed into the address bar
    const t=location.hash.slice(1); if(TABS.includes(t)) showTab(t,"replace");
  });
  // a monster card is an entry too: Back closes it, and closing it steps back
  function openDlg(k, id){ if(restoring) return; push({dlg:{k, id:+id}}); }
  D.addEventListener("close",()=>{ if(!restoring&&history.state&&history.state.dlg) history.back(); });
  // clicks and changes: handlers on the element ran already; the Overview's own document handler runs after this one
  document.addEventListener("click",commit);
  document.addEventListener("change",commit);
  document.addEventListener("input",()=>later(300,true));
  window.addEventListener("scroll",()=>{ if(!D.open) later(250); },{passive:true});
  // after a reload the browser keeps the entry: start where the user was
  function boot(){ const s=history.state; if(s&&s.rw) restore(s); else { const t=location.hash.slice(1); showTab(TABS.includes(t)?t:"overview","replace"); } }
  return {commit, push, openDlg, boot};
})();

/* ---------- in-game "Suggested" rune data ----------
   Collected by the Runenwerk SWEX plugin (swex-plugin/RunenwerkSuggested.js) from the game's Suggested tab: per monster the most
   popular set combos, slot 2/4/6 main stats and substats, counted over all players. Only popularity counts, no account data.
   Stored in localStorage "runenwerk.sugg": {v:1, u:{[master id]:{at, sets:[[ids],count], mains:[[slot,stat,count]], subs:[[slot,stat,count]]}}}.
   Accepts the plugin's collected file and single getUnitStatsRuneInfo answers. */
const Sugg = (() => {
  let D = lsGet("runenwerk.sugg", null); if(!D||D.v!==1||typeof D.u!=="object") D={v:1, u:{}};
  const L=(a,k)=>(Array.isArray(a)?a:[]).map(x=>Array.isArray(x)?x:k.map(n=>x[n]));
  const norm = x => ({at:+x.at||Date.now(), sets:L(x.sets||x.runeset,["set_list","count"]).filter(r=>Array.isArray(r[0])),
    mains:L(x.mains||x.primary_effect,["slot_id","effect_id","count"]), subs:L(x.subs||x.secondary_effect,["slot_id","effect_id","count"])});
  const is = raw => !!raw && (raw.runenwerk==="suggested" || raw.command==="getUnitStatsRuneInfo" || (raw.response&&raw.response.command==="getUnitStatsRuneInfo"));
  // returns how many monsters were added or updated
  function load(raw){
    let n=0;
    if(raw.runenwerk==="suggested"){ for(const [id,x] of Object.entries(raw.units||{})){ const o=D.u[id]; if(!o||!(o.at>x.at)){ D.u[id]=norm(x); n++; } } }
    else { const r=raw.response||raw, id=+(raw.request&&raw.request.unit_master_id); if(id&&r.runeset){ D.u[id]=norm({...r, at:Date.now()}); n=1; } }
    lsSet("runenwerk.sugg", D); return n;
  }
  const get = master => D.u[master] || null;
  // shares: set combos among the listed ones, main stats per slot, substats summed over all slots
  function view(master){
    const x=get(master); if(!x) return null;
    const tot=x.sets.reduce((a,r)=>a+r[1],0)||1;
    const sets=x.sets.slice().sort((a,b)=>b[1]-a[1]).map(([ids,c])=>({ids:ids.map(Number), p:c/tot}));
    const mains={}; for(const s of [2,4,6]){ const L2=x.mains.filter(r=>+r[0]===s), t=L2.reduce((a,r)=>a+r[2],0)||1; mains[s]=L2.sort((a,b)=>b[2]-a[2]).map(r=>({t:+r[1], p:r[2]/t})); }
    const sm=new Map(); for(const [,t,c] of x.subs) sm.set(+t,(sm.get(+t)||0)+c); const st=[...sm.values()].reduce((a,b)=>a+b,0)||1;
    const subs=[...sm.entries()].sort((a,b)=>b[1]-a[1]).map(([t,c])=>({t, p:c/st}));
    return {sets, mains, subs, at:x.at};
  }
  return {is, load, get, view, count:()=>Object.keys(D.u).length};
})();
window.Sugg = Sugg;

async function loadFile(file){
  try{
    const txt=await file.text(); const raw=JSON.parse(txt);
    if(Sugg.is(raw)){ const n=Sugg.load(raw); const p=document.getElementById("acctPill"); if(p) p.title=`In-game suggestions for ${Sugg.count()} monsters`;
      if(window.TeamBuilder) TeamBuilder.suggLoaded(n); return; }
    setData(sanitize(raw), true); showTab("overview");
  }catch(err){
    const p=document.getElementById("acctPill"); p.textContent="File not readable"; p.className="pill";
    document.querySelector("#drop p").textContent = "The file could not be read: "+err.message+" Please pick the .json file from your SW Exporter folder.";
  }
}
document.getElementById("fileIn").addEventListener("change",e=>{ if(e.target.files[0]) loadFile(e.target.files[0]); });
const drop=document.getElementById("drop");
["dragenter","dragover"].forEach(t=>document.addEventListener(t,e=>{e.preventDefault(); drop.classList.add("over");}));
["dragleave","drop"].forEach(t=>document.addEventListener(t,e=>{e.preventDefault(); if(t==="drop"||e.target===document.documentElement) drop.classList.remove("over");}));
document.addEventListener("drop",e=>{ for(const f of (e.dataTransfer&&e.dataTransfer.files)||[]) loadFile(f); });
document.getElementById("demoBtn").addEventListener("click",()=>setData(makeDemo(),false));
const forgetData=()=>{ if(!sure("Remove your account data from this browser? Locks, saved builds and teams stay, but you need to load your JSON again.")) return; try{localStorage.removeItem("runenwerk.data"); localStorage.removeItem("runenwerk.nicks"); localStorage.removeItem("runenwerk.avatar");}catch(e){} document.getElementById("fileIn").value=""; setData(makeDemo(),false); };
document.getElementById("forgetBtn").addEventListener("click",forgetData);
document.getElementById("forgetTop").addEventListener("click",forgetData);

["fGrade","fSlot","fMain","fLoc","fSub","fMin","fVerdict"].forEach(id=>document.getElementById(id).addEventListener("input",()=>renderRunes(true)));
document.getElementById("moreRunes").addEventListener("click",()=>{ runeShown+=100; renderRunes(false); });
["mSearch","mStars","mRuned"].forEach(id=>document.getElementById(id).addEventListener("input",renderMonsters));
const openUnit=id=>{ document.getElementById("oSearch").value=""; closePicker(); if(!selUnit||selUnit.id!==+id) stashResults(); selectUnit(id); showTab("optimizer"); window.scrollTo(0,0); };
const openDetail=id=>showMonster(+id);
document.getElementById("monTable").addEventListener("click",e=>{ const ob=e.target.closest("[data-optunit]"); if(ob){ e.stopPropagation(); openUnit(ob.dataset.optunit); return; } const tr=e.target.closest("tr[data-unit]"); if(tr) openDetail(tr.dataset.unit); });
document.getElementById("monTable").addEventListener("keydown",e=>{ if(e.target.closest("button")) return; const tr=e.target.closest("tr[data-unit]"); if(tr&&e.key==="Enter") openDetail(tr.dataset.unit); });
{
  const input=document.getElementById("oSearch"), box=document.getElementById("oResults");
  input.addEventListener("input",()=>{ pickIdx=0; openPicker(); });
  input.addEventListener("focus",openPicker);
  input.addEventListener("keydown",e=>{
    const k={ArrowDown:"down",ArrowUp:"up"}[e.key] || (box.clientWidth>=520 && input.selectionStart===input.value.length ? {ArrowRight:"right",ArrowLeft:"left"}[e.key] : null);
    if(k){ e.preventDefault(); if(box.hidden) openPicker(); else movePick(k); }
    else if(e.key==="Enter"){ e.preventDefault(); const u=pickList[pickIdx]; if(u && !box.hidden) pickUnit(u.id); }
    else if(e.key==="Escape"){ if(!box.hidden){ e.preventDefault(); closePicker(); } }
  });
  box.addEventListener("mousedown",e=>e.preventDefault()); // keep focus in the search box
  box.addEventListener("click",e=>{ const c=e.target.closest(".mcard"); if(c) pickUnit(c.dataset.unit); });
  document.getElementById("oAwak").addEventListener("change",()=>{ pickIdx=0; openPicker(); });
  document.addEventListener("pointerdown",e=>{ if(!e.target.closest("#mPick")) closePicker(); });
  input.addEventListener("blur",()=>setTimeout(()=>{ if(!document.getElementById("mPick").contains(document.activeElement)) closePicker(); },150));
}
document.getElementById("oGoal").addEventListener("change",e=>{ document.getElementById("fWeights").hidden = e.target.value!=="lin"; });
document.getElementById("oSkill").addEventListener("change",()=>selUnit&&selectUnit(selUnit.id));
document.getElementById("oPreset").addEventListener("change",e=>{ const p=PRESETS[e.target.value]; if(p) for(const k of [...VK,"eff"]) document.getElementById("w_"+k).value=p[k]; });
document.getElementById("oWeights").addEventListener("input",()=>{ document.getElementById("oPreset").value="custom"; });
document.getElementById("oTowers").addEventListener("input",()=>selUnit&&selectUnit(selUnit.id));
document.getElementById("optForm").addEventListener("click",e=>{ const b=e.target.closest(".chip"); if(b&&!b.closest("[data-art]")&&!b.dataset.mv) b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed")!=="true")); });
document.getElementById("optForm").addEventListener("submit",runOptimizer);
// set fields: at most 6 pieces (one 4-set + one 2-set, or three 2-sets); options that don't fit with the other two fields are disabled
function updSetLimits(){
  const pcV=v=>+v?(SETS[v]||[0,0])[1]:0, A=[document.getElementById("oSet1"), ...document.querySelectorAll("#oAltBox select")], B=document.getElementById("oSet2"), C=document.getElementById("oSet3");
  const aP=Math.max(0,...A.map(s=>pcV(s.value))), lim=(el,other)=>{ for(const op of el.options){ if(!op.value) continue; op.disabled=SETS[op.value][1]+other>6&&op.value!==el.value; } };
  for(const el of A) lim(el, pcV(B.value)+pcV(C.value)); lim(B, aP+pcV(C.value)); lim(C, aP+pcV(B.value));
  document.getElementById("oAddAlt").hidden=!+document.getElementById("oSet1").value;
}
// Set A alternatives ("Fatal or Rage"): one search per variant, the result lists are merged
document.getElementById("oAddAlt").addEventListener("click",()=>{
  const row=document.createElement("div"); row.className="slotrow";
  row.innerHTML=`<span class="lbl">or</span><span style="display:flex;gap:6px;align-items:center"><select aria-label="Set A alternative">${document.getElementById("oSet1").innerHTML}</select><button type="button" class="linkbtn" data-rmalt="1" aria-label="Remove this alternative">remove</button></span>`;
  row.querySelector("select").value=""; document.getElementById("oAltBox").appendChild(row); updSetLimits(); row.querySelector("select").focus();
});
document.getElementById("oAltBox").addEventListener("click",e=>{ if(e.target.closest("[data-rmalt]")){ e.target.closest(".slotrow").remove(); updSetLimits(); } });
document.getElementById("oAltBox").addEventListener("change",updSetLimits);
["oSet1","oSet2","oSet3"].forEach(id=>document.getElementById(id).addEventListener("change",updSetLimits));
document.getElementById("oStop").addEventListener("click",()=>{ stopWorkers(); document.getElementById("oRun").disabled=false; document.getElementById("oStop").disabled=true; document.getElementById("oStatus").textContent="Cancelled."; });

/* ---------- monster detail ---------- */
const AREA_EN = {General:"in all content", Dungeon:"in dungeons", Arena:"in Arena", Guild:"in guild content", Element:"for element"};
const STAT_EN = {"Attack Power":"ATK", "Defense":"DEF", "HP":"HP", "Attack Speed":"SPD", "Critical Rate":"CRI Rate", "Critical DMG":"CRI Dmg", "Resistance":"RES", "Accuracy":"ACC"};
function leaderText(ls){
  if(!ls) return null;
  const area = ls.area==="Element" && ls.element ? `for ${ls.element} monsters` : (AREA_EN[ls.area]||ls.area);
  return `${STAT_EN[ls.stat]||ls.stat} +${ls.amount}% ${area}`;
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
            <span class="note">Skill ${sk.slot}${sk.passive?" · passive":""}${sk.cooltime?` · cooldown ${sk.cooltime}`:""}${lv!=null?` · level ${lv}/${sk.maxLevel}`:` · max level ${sk.maxLevel}`}</span></div>
          <p>${esc(sk.description)}</p>
          ${sk.multiplier?`<p class="note">Multiplier: ${esc(sk.multiplier)}</p>`:""}
          ${sk.levels.length?`<p class="note">Skill-ups: ${sk.levels.map((t,i)=>`<span class="${lv!=null&&i<lv-1?"lvdone":""}">${esc(t)}</span>`).join(" · ")}</p>`:""}
        </div>
      </div>`).join("")}</div>`
      : `<p class="note">${MONSTERS.size?"No skills are listed for this monster.":"Skill data loads with the first SWARFARM sync."}</p>`}
    </div>`;
}
function showMonster(id){
  const u=unitById.get(id); if(!u) return;
  const m=MONSTERS.get(u.master);
  // skills: from the export ([com2us skill id, level]); fall back to the SWARFARM list
  const skills = unitSkillList(u);
  const s=statsOf(u,u.runes), base=baseVec(u);
  const ls=m?leaderText(m.leader):null;
  const box=document.getElementById("monBody");
  box.innerHTML = `
    <div class="mhead">
      ${m?imgTag("monsters",m.image,u.name,"mimg"):""}
      <div class="mtitle">
        <h2 id="monTitle"><span class="el el${u.el}"></span>${esc(u.name)}</h2>
        ${DB.demo?"":`<div class="nickrow"><label for="nickIn">Nickname</label><input id="nickIn" type="text" maxlength="24" placeholder="${esc(u.autoName)}" value="${esc(u.nick)}" autocomplete="off"><span class="note">${u.dup?`${esc(u.baseName)} #${u.dup} in your box (numbered by unit ID, oldest first).`:"Optional, shown everywhere instead of the name."}</span></div>`}
        <p class="note">${esc(ELEM[u.el]||"")} · ${u.stars}★ · Level ${u.level}${m&&m.archetype?" · "+esc(m.archetype):""}${m&&m.natStars?" · natural "+m.natStars+"★":""}</p>
        ${ls?`<p><span class="pill">Leader</span> ${esc(ls)}</p>`:""}
      </div>
    </div>
    <div><h3>Stats</h3>
      <div class="statline">${VL.map((l,i)=>`<div class="stat"><b>${l}</b>${fmt(s[i])}${i>=4?"%":""}<span class="note"> / ${fmt(base[i])}${i>=4?"%":""}</span></div>`).join("")}</div>
      <p class="note" style="margin-top:4px">With runes and artifacts / base. ${u.runes.length}/6 runes, avg. ${pct(avgEff(u.runes))}%, ${completedSets(u.runes).map(setName).join(" + ")||"no sets"}.</p>
    </div>
    ${skillsBlock(skills)}
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn primary" type="button" id="monOpt">Open in optimizer</button>
      <button class="btn" type="button" id="monClose2">Close</button>
    </div>`;
  document.getElementById("monOpt").onclick=()=>{ dlg.close(); openUnit(u.id); };
  document.getElementById("monClose2").onclick=()=>dlg.close();
  const ni=document.getElementById("nickIn");
  if(ni) ni.addEventListener("change",()=>{ const n=loadNicks(), v=ni.value.trim(); if(v) n[u.id]=v; else delete n[u.id]; saveNicks(n); applyNames(DB);
    document.getElementById("monTitle").lastChild.textContent=u.name; renderOverview(); renderRunes(true); renderMonsters(); if(selUnit) selectUnit(selUnit.id); });
  dlg.showModal(); Nav.openDlg("u", u.id);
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
    MONSTERS = new Map(mons.map(m=>[m.id,m])); famCache=null;
    SKILLS_BY_C2U = new Map(skills.map(s=>[s.com2usId,s])); SKILLS_BY_ID = new Map(skills.map(s=>[s.id,s]));
    try{ META = await get("data/meta.json"); }catch(e){}
    try{ EFFECTS = await get("data/effects.json"); }catch(e){ EFFECTS = []; }
  }catch(e){ console.info("SWARFARM data not available yet, using fallback names.", e.message); }
  const src=document.getElementById("dataSource");
  if(src) src.textContent = META ? `Monster and skill data: SWARFARM, updated ${new Date(META.syncedAt).toLocaleDateString("en-US",{year:"numeric",month:"short",day:"numeric"})}.` : "Monster names: SW Exporter mapping and SWARFARM. Skill data follows after the first sync.";
}
(async function(){
  await loadGameData();
  let saved=null; try{ const s=localStorage.getItem("runenwerk.data"); if(s) saved=JSON.parse(s); }catch(e){}
  // data saved before original grades were read: grade there is the current substat count, so don't show it
  if(saved && saved.runes && saved.runes.some(r=>!r.og)){ for(const r of saved.runes) if(!r.og) r.grade=0; saved.staleGrade=true; }
  setData(saved && saved.runes ? saved : makeDemo(), false);
  Nav.boot();
})();
