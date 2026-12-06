"use strict";
/* Team Building: rune up to 5 monsters for one piece of content in one go.
   The monsters are optimized one after the other in the order of the team (monster 1 gets first pick), and a rune or
   artifact can be used only once inside a team. Locks belong to the content: a rune locked for the Giants team is still
   free for the Dragons team, like the in-game preset decks. The Optimizer tab and its locks stay separate ("main build")
   and only count here when "respect Optimizer locks" is on.
   Stored in localStorage "runenwerk.teams": {v, cur, c:{[content]:{teams:[{units, cfg, ref, from}], builds:{[unit]:build}, opts}}}.
   Each content keeps a list of teams; Siege and World Guild War hold up to 5 teams at once ({ti} = the team shown). A monster can
   be in only one team of a content and the teams of one content never share a rune: they are optimized in tab order (team 1 first).
   Team lock ("excl" on a team or saved team): its locked runes are reserved for it everywhere, so no other team of any content uses them. */
const TeamBuilder = (() => {
  const $ = id => document.getElementById(id);
  const CONTENTS = [
    {id:"gk", grp:"cd", name:"Giant's Keep", short:"Giants", deck:1, el:1},
    {id:"dl", grp:"cd", name:"Dragon's Lair", short:"Dragons", deck:2, el:2},
    {id:"nc", grp:"cd", name:"Necropolis", short:"Necro", deck:3, el:5},
    {id:"sf", grp:"cd", name:"Steel Fortress", short:"Steel Fortress", deck:5, el:3},
    {id:"pc", grp:"cd", name:"Punisher's Crypt", short:"Punisher's Crypt", deck:6, el:4},
    {id:"sr", grp:"cd", name:"Spiritual Realm", short:"Spiritual Realm", deck:4, el:3},
    // PvP: no fixed enemy, so no enemy stats and no element bonus. Leader skills for Arena / Guild count.
    // Presets (a guess from the export): deck type 1 = Arena offense decks (4 monsters), type 2 = guild battle decks (3 monsters),
    // the Arena defense comes from defense_deck_info (stored as type -1).
    {id:"ao", grp:"ar", name:"Arena Offense", short:"Arena Offense", ptype:1, max:4, area:"Arena", pvp:true},
    {id:"ad", grp:"ar", name:"Arena Defense", short:"Arena Defense", ptype:-1, max:4, area:"Arena", pvp:true},
    {id:"gw", grp:"gw", name:"World Guild War", short:"WGW", ptype:2, max:3, area:"Guild", pvp:true, teams:5},
    {id:"sg", grp:"sg", name:"Siege Battle", short:"Siege", ptype:2, max:3, area:"Guild", pvp:true, teams:5},
  ];
  const GROUPS = [{id:"cd", name:"Cairos Dungeon"}, {id:"ar", name:"Arena"}, {id:"gw", name:"World Guild War"}, {id:"sg", name:"Siege Battle"}];
  const maxOf = c => c.max || 5;
  const maxTeams = c => c.teams || 1;
  const newId = () => Date.now().toString(36)+Math.random().toString(36).slice(2,6);
  const emptyTeam = () => ({id:newId(), units:[], cfg:{}, ref:{}, from:""});
  const VARS = 3;              // team variants per run: #1 is the best, #2 and #3 must use clearly different runes
  // element advantage: attacker element -> element it beats (Water > Fire > Wind > Water, Light <-> Dark). Advantage gives +15% CRI Rate.
  const BEATS = {1:2, 2:3, 3:1, 4:5, 5:4};
  const LEAD_STAT = {"HP":0, "Attack Power":1, "Defense":2, "Attack Speed":3, "Critical Rate":4, "Critical DMG":5, "Resistance":6, "Accuracy":7};
  const ROLES = {
    avg:{label:"Damage (average with CRI Rate)", goal:"avg"},
    dmg:{label:"Damage (crit hit)", goal:"dmg"},
    spd:{label:"Speed / support", goal:"lin", w:"support"},
    bruiser:{label:"Bruiser (HP, DEF, SPD)", goal:"lin", w:"bruiser"},
    ehp:{label:"Tank (effective HP)", goal:"ehp"},
    fast:{label:"Speed first", goal:"lin", w:"spd"},
    eff:{label:"Best rune efficiency", goal:"lin", w:"eff"},
  };
  const DEPTHS = [[25,"Fast (25 per slot)"],[45,"Normal (45 per slot)"],[80,"Thorough (80 per slot)"],[150,"Deep (150 per slot)"]];
  const MAINS = {2:[2,4,6,8,1,3,5], 4:[2,4,6,9,10,1,3,5], 6:[2,4,6,11,12,1,3,5]};
  let S = lsGet("runenwerk.teams", null);
  if(!S || S.v!==1 || typeof S.c!=="object") S = {v:1, cur:"gk", c:{}};
  // saved teams (like saved builds in the Optimizer): snapshots {id, cid, name, units, leader, cfg, ref, builds, at}, shown above the editor.
  // Opening one loads it into the editor of its content; "Save" updates it, "Save as new" keeps both. Runes stay shared between teams.
  if(!Array.isArray(S.saved)) S.saved = [];
  const clone = x => JSON.parse(JSON.stringify(x));
  let DUN = null;              // data/dungeons.json
  const R = {};                // results of the last run per content: {vars:[{[unit]: {b, st:"new"|"kept"|"none"|"empty", proven}}], sel}
  const curRes = () => { const r=R[rk()]; return r ? (r.vars[r.sel]||r.vars[0]||{}) : {}; };
  const resOf = (cid, t) => { const r=R[rk(cid,t)]; return r ? (r.vars[r.sel]||r.vars[0]||{}) : {}; };
  let menuOpen = "";           // group whose dropdown is open
  const openCfg = new Set();   // monsters whose settings stay open across re-renders
  const pickSel = new Set();   // monsters picked for "Optimize selected" (re-optimize only them, the rest of the team keeps its runes)
  let job = null, running = false, cancelled = false, adding = false, pickQ = "", pickI = 0;
  const save = () => lsSet("runenwerk.teams", S);
  const content = () => CONTENTS.find(c=>c.id===S.cur) || CONTENTS[0];
  function cstate(id){
    const c = S.c[id] || (S.c[id] = {});
    if(!Array.isArray(c.teams) || !c.teams.length) c.teams = [emptyTeam()];
    for(const t of c.teams) if(!t.id) t.id = newId();
    const cc = CONTENTS.find(x=>x.id===id);
    if(cc && c.teams.length>maxTeams(cc)) c.teams.length = maxTeams(cc);
    if(!(c.ti>=0 && c.ti<c.teams.length)) c.ti = 0;
    if(!c.builds || typeof c.builds!=="object") c.builds = {};
    c.opts = {only12:true, mainLocks:false, artOpt:false, depth:80, lead:true, ...(c.opts||{})};
    return c;
  }
  const team = () => { const c=cstate(S.cur); return c.teams[c.ti]; };
  const multi = () => maxTeams(content())>1;
  const rk = (cid=S.cur, t=null) => cid+":"+(t||cstate(cid).teams[cstate(cid).ti]).id;   // key of a team's run results in R
  const teamLabel = (c, st, t) => (t.name||"").trim() || (maxTeams(c)>1 ? `${c.short} team ${st.teams.indexOf(t)+1}` : `${c.short} team`);
  // all monsters of a content (every team) and the team a monster is in
  const contentUnits = cid => { const st=S.c[cid]; return new Set(((st&&st.teams)||[]).flatMap(t=>t.units)); };
  const teamOfUnit = (cid, uid) => ((S.c[cid]&&S.c[cid].teams)||[]).find(t=>t.units.includes(uid)) || null;
  const units = () => team().units.map(id=>unitById.get(id)).filter(Boolean);
  const cfgOf = uid => { const t=team(); const c=t.cfg[uid] || (t.cfg[uid]={});
    if(!ROLES[c.role]) c.role="avg"; if(!Array.isArray(c.sets)) c.sets=[0,0,0]; while(c.sets.length<3) c.sets.push(0); if(!Array.isArray(c.altA)) c.altA=[]; if(!c.mains) c.mains={2:0,4:0,6:0};
    if(!Array.isArray(c.mins)) c.mins=new Array(8).fill(null); if(!Array.isArray(c.maxs)) c.maxs=new Array(8).fill(null); return c; };
  // rune id -> other teams that use it (shown on rune cards): other teams of this content (locked or just optimized),
  // saved teams, and unsaved locked teams of other contents. Teams with a team lock are marked.
  const idsOf = (b, artifact) => artifact ? (b.arts||[]) : b.ids;
  function lockedElsewhere(rid, artifact){
    const out=[], me=team(), cur=content(), st0=cstate(S.cur), shown=new Set();
    const hasL=(bs,us)=>us.some(id=>bs[id]&&idsOf(bs[id],artifact).includes(rid));
    const add=(n,x)=>out.push(x?n+" (team lock)":n);
    for(const t of st0.teams){ if(t===me) continue; if(t.savedId) shown.add(t.savedId);
      const r=resOf(S.cur,t); if(t.units.some(id=>{ const b=st0.builds[id]||(r[id]&&r[id].b); return b&&idsOf(b,artifact).includes(rid); })) add(teamLabel(cur,st0,t),t.excl); }
    for(const t of S.saved) if(t.id!==me.savedId && !shown.has(t.id) && Object.values(t.builds||{}).some(b=>idsOf(b,artifact).includes(rid))) add(t.name,t.excl);
    for(const c of CONTENTS){ if(c.id===S.cur) continue; const st=S.c[c.id]; if(!st||!st.builds||!st.teams) continue;
      for(const t of st.teams) if(!t.savedId && hasL(st.builds,t.units)) add(teamLabel(c,st,t),t.excl); }
    return out;
  }
  // runes / artifacts the given team must not use: the other teams of its content (locked builds and shown results),
  // and every rune of a team with a team lock, in any content, saved or not
  function reservedFor(cid, me){
    const r=new Set(), a=new Set(), take=b=>{ b.ids.forEach(id=>r.add(id)); (b.arts||[]).forEach(id=>id>0&&a.add(id)); };
    const st0=cstate(cid);
    for(const t of st0.teams){ if(t===me) continue; const res=resOf(cid,t);
      for(const id of t.units){ const b=st0.builds[id]||(res[id]&&res[id].b); if(b) take(b); } }
    for(const c of CONTENTS){ if(c.id===cid) continue; const st=S.c[c.id]; if(!st||!st.builds||!st.teams) continue;
      for(const t of st.teams) if(t.excl) for(const id of t.units) if(st.builds[id]) take(st.builds[id]); }
    for(const t of S.saved) if(t.excl && t.id!==me.savedId && !st0.teams.some(x=>x!==me&&x.savedId===t.id)) Object.values(t.builds||{}).forEach(take);
    return {r, a};
  }
  // fastest enemy and highest RES in the whole dungeon (all waves): the team should outspeed and out-ACC all of them
  const topOf = cid => { const d=DUN&&DUN.dungeons.find(x=>x.id===cid); if(!d||!d.enemies.length) return null;
    const by=k=>d.enemies.reduce((a,e)=>e[k]>a[k]?e:a); return {fast:by("spd"), res:by("res")}; };
  // the team's leader: chosen with the crown (from the preset's leader on import), else monster #1. Independent of the rune priority.
  const leaderUnit = () => { const t=team(), list=units(); return list.find(u=>u.id===t.leader) || list[0] || null; };
  // in-battle bonus for monster u: leader skill of the leader (General, Dungeon, or its element) + element advantage vs the dungeon
  function bonusFor(u){
    const vec=new Array(8).fill(0), parts=[]; if(!cstate(S.cur).opts.lead) return {vec, parts};
    const L=leaderUnit(), m=L&&MONSTERS.get(L.master), ls=m&&m.leader, k=ls?LEAD_STAT[ls.stat]:undefined;
    if(ls&&k!==undefined&&(ls.area==="General"||ls.area===(content().area||"Dungeon")||(ls.area==="Element"&&ls.element===ELEM[u.el]))){
      const base=[u.base.hp,u.base.atk,u.base.def,u.base.spd][k];
      vec[k]+= k<4 ? base*ls.amount/100 : ls.amount;
      parts.push(`Leader (${L.name}): ${VL[k]} +${ls.amount}%`);
    }
    if(content().el&&BEATS[u.el]===content().el){ vec[4]+=15; parts.push(`${ELEM[u.el]} vs ${ELEM[content().el]}: CRI Rate +15%`); }
    return {vec, parts};
  }
  const withBonus = (v, bv, sign=1) => { const x=Float64Array.from(v); for(let k=0;k<8;k++) x[k]+=sign*(bv[k]||0); x.dm=v.dm; x.red=v.red; return x; };
  // Shown stats and the min / max fields are "sheet" stats like the in-game monster screen (no leader skill, no element bonus).
  // The search itself runs on in-battle stats (the worker gets the bonus added to the base), so the min / max limits are shifted by the bonus.
  const bossOf = (cid, wave) => { const d=DUN&&DUN.dungeons.find(x=>x.id===cid); return d ? d.enemies.find(e=>e.boss&&(!wave||e.wave===wave)&&(wave||e.wave===4)) || null : null; };

  /* ---------- rendering ---------- */
  function render(){
    if(!$("v-team")) return;
    renderSaved(); renderContent(); renderBoss(); renderTeam(); renderOpts();
  }
  function renderSaved(){
    const el=$("tbSaved"); if(!el) return; const L=S.saved.filter(t=>CONTENTS.some(c=>c.id===t.cid)), cur=team().savedId;
    el.hidden=!L.length;
    el.innerHTML = L.length ? `<span class="lbl">Saved teams</span><div class="tbsvlist">${L.map(t=>{ const c=CONTENTS.find(x=>x.id===t.cid);
      return `<span class="savedwrap"><button type="button" class="tbsv${t.id===cur&&t.cid===S.cur?" on":""}" data-open="${t.id}" title="Open ${esc(t.name)} (${esc(c.name)})"><span class="tbsvtxt"><strong>${esc(t.name)}</strong><span class="note">${esc(c.short)}</span></span><span class="tbppics">${t.units.map(id=>{ const u=unitById.get(id); return u?`<span title="${esc(u.name)}">${tinyPortrait(u)}</span>`:""; }).join("")}</span></button><button type="button" class="savedx" data-delsv="${t.id}" title="Delete the saved team ${esc(t.name)}" aria-label="Delete saved team: ${esc(t.name)}">×</button></span>`; }).join("")}</div>` : "";
  }
  // builds of the team as it stands: locked builds first, else the result of the shown variant
  function teamBuilds(){ const st=cstate(S.cur), r=curRes(), out={};
    for(const id of team().units){ const b=st.builds[id] || (r[id]&&r[id].b); if(b) out[id]=packBuild(b); } return out; }
  const packBuild = b => ({ids:b.ids.slice(), arts:(b.arts||[]).slice(), relic:b.relic||0, v:Array.from(b.v), sets:b.sets.slice(), dm:b.dm||0, red:b.red||0, bonus:(b.bonus||new Array(8).fill(0)).slice(), at:b.at||Date.now()});
  function saveTeam(asNew){
    const t=team(), c=content(); if(!t.units.length) return;
    const name=(t.name||"").trim() || `${c.short} team ${S.saved.filter(x=>x.cid===c.id).length+1}`;
    let s=!asNew&&S.saved.find(x=>x.id===t.savedId);
    if(!s){ s={id:newId(), cid:c.id}; S.saved.push(s); }
    Object.assign(s, {name, units:t.units.slice(), leader:t.leader||0, cfg:clone(t.cfg), ref:clone(t.ref), builds:teamBuilds(), excl:!!t.excl, at:Date.now()});
    // the saved team's builds become this team's locks, so what you see is what was saved (other teams of the content keep theirs)
    const st=cstate(S.cur); for(const id of t.units) delete st.builds[id]; Object.assign(st.builds, clone(s.builds)); delete R[rk()];
    t.savedId=s.id; t.name=name; save(); render();
    $("tbStatus").textContent=`Saved as “${name}”. Start a new team with “New team”; the saved team stays at the top.`;
  }
  function openSaved(id){
    const s=S.saved.find(x=>x.id===id); if(!s||running) return;
    S.cur=s.cid; const st=cstate(s.cid), c=content();
    // already open in a team tab: reload it there; else the shown team if it is empty, else a new team tab (Siege / WGW) if there is room
    let i=st.teams.findIndex(t=>t.savedId===s.id);
    if(i<0) i = !st.teams[st.ti].units.length||st.teams.length>=maxTeams(c) ? st.ti : st.teams.push(emptyTeam())-1;
    const old=st.teams[i]; for(const id of old.units) delete st.builds[id]; delete R[rk(s.cid,old)];
    // a monster can be in only one team of a content
    const taken=new Set(st.teams.filter((t,j)=>j!==i).flatMap(t=>t.units)), us=s.units.filter(x=>!taken.has(x)), skipped=s.units.length-us.length;
    st.teams[i]={id:old.id, units:us, cfg:clone(s.cfg), ref:clone(s.ref||{}), from:"", leader:s.leader, name:s.name, savedId:s.id, excl:!!s.excl};
    for(const x of us) if(s.builds[x]) st.builds[x]=clone(s.builds[x]);
    st.ti=i; adding=false; save(); render();
    $("tbStatus").textContent=`Opened “${s.name}”. Change it and press Save to update it, or Save as new.${skipped?` ${skipped} monster${skipped===1?" is":"s are"} already in another ${c.short} team and ${skipped===1?"was":"were"} left out.`:""}`;
  }
  function deleteSaved(id){
    const sv=S.saved.find(x=>x.id===id); if(sv&&!sure(`Delete the saved team “${sv.name}”?`)) return;
    S.saved=S.saved.filter(x=>x.id!==id);
    for(const c of Object.values(S.c)) for(const t of (c.teams||[])) if(t.savedId===id) delete t.savedId;
    save(); render();
  }
  // top level: Cairos Dungeon, Arena, World Guild War, Siege Battle; a group with several contents opens a dropdown
  function counts(c){ const st=S.c[c.id], us=[...contentUnits(c.id)].filter(id=>unitById.has(id)), n=us.length, l=st&&st.builds?us.filter(id=>st.builds[id]).length:0;
    return n?` <span class="tbn">${l}/${n}</span>`:""; }
  function renderContent(){
    const cur=content();
    $("tbContent").innerHTML = GROUPS.map(g=>{ const items=CONTENTS.filter(c=>c.grp===g.id), on=cur.grp===g.id;
      if(items.length===1) return `<button type="button" class="chip" data-c="${items[0].id}" aria-pressed="${on}">${esc(g.name)}${counts(items[0])}</button>`;
      const open=menuOpen===g.id;
      return `<div class="tbgrp"><button type="button" class="chip tbgbtn" data-g="${g.id}" aria-pressed="${on}" aria-haspopup="true" aria-expanded="${open}">${esc(g.name)}${on?`<span class="tbgcur"> · ${esc(cur.name)}</span>`:""}<svg class="tbcaret" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
        ${open?`<div class="tbmenu" role="menu">${items.map(c=>`<button type="button" role="menuitemradio" class="tbmitem" data-c="${c.id}" aria-checked="${c.id===S.cur}">${esc(c.name)}${counts(c)}</button>`).join("")}</div>`:""}</div>`; }).join("");
  }
  function enemyRow(e){ return `<tr class="${e.boss?"tbboss":""}"><td class="num">${e.wave}</td><td>${esc(e.name)}${e.boss?' <span class="pill">Boss</span>':""}</td><td class="num">${fmt(e.hp)}</td><td class="num">${fmt(e.atk)}</td><td class="num">${fmt(e.def)}</td><td class="num">${e.spd}</td><td class="num">${e.res}%</td><td class="num">${e.acc}%</td><td class="num">${e.cr}%</td></tr>`; }
  function renderBoss(){
    const el=$("tbBoss"), d=DUN&&DUN.dungeons.find(x=>x.id===S.cur), c=content();
    if(c.pvp){ el.innerHTML=`<div class="tbbosses"><div class="tbbcard"><span class="lbl">${esc(c.name)} · ${maxOf(c)} monsters</span><strong>No fixed enemy</strong><span class="note">Leader skills count when they work everywhere, in ${c.area==="Arena"?"the Arena":"guild content (Guild leader skills)"} or for the monster's element. There is no element bonus because the enemy team changes. Set SPD and ACC limits yourself.</span><span class="note">${maxTeams(c)>1?`Build up to ${maxTeams(c)} teams at once: they never share a rune or a monster. Runes locked here stay free for your dungeon and Arena teams unless you reserve them for the team.`:"A rune is used only once in this team; runes locked here stay free for your dungeon teams and other PvP teams unless you reserve them for the team."}</span></div></div>`; return; }
    if(!d){ el.innerHTML=`<p class="note">Enemy stats are not available.</p>`; return; }
    const b4=bossOf(S.cur,4), b2=bossOf(S.cur,2);
    const card=(b,lbl)=>b?`<div class="tbbcard"><span class="lbl">${lbl}</span><strong>${esc(b.name)}</strong><span class="note">HP ${fmt(b.hp)} · ATK ${fmt(b.atk)} · DEF ${fmt(b.def)} · SPD ${b.spd} · RES ${b.res}% · ACC ${b.acc}%</span><span class="note">Your debuffs always land at least 85% of the time when your ACC ≥ ${Math.max(0,b.res-15)}%.</span></div>`:"";
    const t=topOf(S.cur), tcard=t?`<div class="tbbcard tbtop2"><span class="lbl">Whole dungeon · all waves</span><strong>SPD ${t.fast.spd} · RES ${t.res.res}%</strong><span class="note">Fastest: ${esc(t.fast.name)} (wave ${t.fast.wave}, SPD ${t.fast.spd}). Highest RES: ${esc(t.res.name)} (wave ${t.res.wave}, ${t.res.res}%).</span><span class="note">To move before every enemy you need SPD ≥ ${t.fast.spd+1}; for debuffs to land 85% on every enemy, ACC ≥ ${Math.max(0,t.res.res-15)}%.</span></div>`:"";
    el.innerHTML = `<div class="tbbosses">${tcard}${card(b4,"Final boss · wave 4")}${card(b2,"Mid boss · wave 2")}</div>
      <details class="tbwaves"><summary class="note">All enemies by wave (${esc(DUN.mode)})</summary><div class="tablebox"><table><thead><tr><th class="num">Wave</th><th>Enemy</th><th class="num">HP</th><th class="num">ATK</th><th class="num">DEF</th><th class="num">SPD</th><th class="num">RES</th><th class="num">ACC</th><th class="num">CRI Rate</th></tr></thead><tbody>${d.enemies.map(enemyRow).join("")}</tbody></table></div><p class="note">Same enemies in one wave are listed once.</p></details>`;
  }
  // set choices: at most 6 pieces in total (one 4-set + one 2-set, or three 2-sets); options that don't fit with the other fields are disabled.
  // Set A can hold alternatives ("Fatal or Rage"): every alternative is searched and the best build wins.
  const pcs = id => +id ? (SETS[id]||[0,0])[1] : 0;
  const aPieces = c => Math.max(0, ...[c.sets[0], ...c.altA].map(pcs));
  function setOpts(sel, other, none){ return `<option value="0">${none||"– any –"}</option>`+Object.entries(SETS).filter(([,v])=>v[1]>0).sort((a,b)=>a[1][0].localeCompare(b[1][0])).map(([k,v])=>{ const bad=v[1]+other>6&&+k!==+sel; return `<option value="${k}"${+k===+sel?" selected":""}${bad?" disabled":""}>${esc(v[0])} (${v[1]})${bad?" · too many pieces":""}</option>`; }).join(""); }
  function setVariants(c){
    const A=[...new Set([c.sets[0], ...c.altA].map(Number).filter(Boolean))], out=[];
    for(const a of (A.length?A:[0])){ const v=[a, +c.sets[1], +c.sets[2]].filter(Boolean); if(v.reduce((x,y)=>x+pcs(y),0)<=6) out.push(v); }
    return out.length?out:[[+c.sets[1], +c.sets[2]].filter(Boolean)];
  }
  function cfgSummary(c){
    const A=[c.sets[0], ...c.altA].filter(Boolean).map(setName), sets=[A.join(" or "), ...c.sets.slice(1).filter(Boolean).map(setName)].filter(Boolean), lim=[];
    VL.forEach((l,i)=>{ const a=c.mins[i], b=c.maxs[i]; if(a!=null&&b!=null) lim.push(`${l} ${a}–${b}`); else if(a!=null) lim.push(`${l} ≥ ${a}`); else if(b!=null) lim.push(`${l} ≤ ${b}`); });
    return [ROLES[c.role].label, sets.length?sets.join(" + "):"any sets", ...lim].join(" · ");
  }
  // dungeon hints as sheet values: what you need in battle minus the leader / element bonus
  function hintVals(u){ const tp=topOf(S.cur), bv=bonusFor(u).vec; if(!tp) return {spd:0, acc:0};
    return {spd:Math.max(0,Math.ceil(tp.fast.spd+1-bv[3])), acc:Math.max(0,Math.ceil(tp.res.res-15-bv[7]))}; }
  // limits that can never be met: a max below what the monster has with no runes but the required set bonuses
  function blockedLimits(u, c){
    const v=baseVec(u,{},true); for(const sid of (c.altA.filter(Boolean).length?c.sets.slice(1):c.sets).filter(Boolean)) { const sb=setBonusVec(+sid,u.base); for(let k=0;k<8;k++) v[k]+=sb[k]; }
    const out=[]; VL.forEach((l,k)=>{ if(c.maxs[k]!=null&&v[k]>+c.maxs[k]) out.push(`${l} max ${c.maxs[k]} is below ${fmt(v[k])}, what ${u.name} has without runes plus the chosen set bonuses`); });
    return out;
  }
  // in-game "Suggested" tab (from the Runenwerk SWEX plugin): shown per monster, applied only with its button
  const P0 = x => Math.round(x*100)+"%";
  function suggHtml(u){
    const v=Sugg.view(u.master);
    if(!v) return `<div class="tbing"><span class="note">No in-game suggestion for ${esc(u.name)} yet. Open its Suggested tab in the game while SW Exporter runs with the <a href="swex-plugin/RunenwerkSuggested.js" download>Runenwerk plugin</a>, then load <code>runenwerk-suggested.json</code> here.</span></div>`;
    const sets=v.sets.slice(0,3).map(x=>`${x.ids.map(setName).join(" + ")} ${P0(x.p)}`).join(" · ");
    const mains=[2,4,6].map(sl=>`Slot ${sl}: ${v.mains[sl].slice(0,2).map(x=>`${esc(STATN[x.t]||"?")} ${P0(x.p)}`).join(", ")||"–"}`).join(" · ");
    const subs=v.subs.slice(0,5).map(x=>esc(STATN[x.t]||"?")).join(", ");
    const age=Math.floor((Date.now()-v.at)/864e5);
    return `<div class="tbing"><div class="tbingtxt"><span class="lbl">In-game suggested${age>0?` · ${age} day${age===1?"":"s"} old`:""}</span><span class="note"><b>Sets</b> ${esc(sets)}</span><span class="note"><b>Main stats</b> ${mains}</span><span class="note"><b>Popular substats</b> ${subs}</span></div><button type="button" class="btn" data-usesugg="1" title="Set A / B / C from the most popular set combo (similar combos as “or”) and slot 2 / 4 / 6 from the main stat most players use">Use in-game suggestion</button></div>`;
  }
  // most popular combo -> Set A (its 4-piece set, else the first 2-piece) and B / C; combos that differ only in Set A become "or";
  // a slot gets the main stat at least 60% of players use, else stays "any"
  function applySugg(u){
    const v=Sugg.view(u.master); if(!v||!v.sets.length) return false; const c=cfgOf(u.id);
    const split=ids=>{ const four=ids.find(x=>pcs(x)===4), rest=ids.slice(); if(four) rest.splice(rest.indexOf(four),1); const a=four||rest.shift()||0; return [a, rest[0]||0, rest[1]||0]; };
    const best=split(v.sets[0].ids); c.sets=best; c.altA=[];
    for(const x of v.sets.slice(1,4)){ if(x.p<v.sets[0].p*0.25) break; const o=split(x.ids);
      if(o[0]&&o[0]!==best[0]&&o[1]===best[1]&&o[2]===best[2]&&pcs(o[0])===pcs(best[0])&&!c.altA.includes(o[0])) c.altA.push(o[0]); }
    for(const sl of [2,4,6]){ const t=v.mains[sl][0]; c.mains[sl] = t&&t.p>=0.6&&MAINS[sl].includes(t.t) ? t.t : 0; }
    return true;
  }
  function cfgHtml(u, c){
    const b4=bossOf(S.cur,4), mm=VK.map((k,i)=>`<div class="field mmfield"><label>${VL[i]}</label><div class="mmrow"><input data-f="min" data-i="${i}" type="number" step="1" min="0" placeholder="min" aria-label="${VL[i]} minimum" value="${c.mins[i]??""}"><span aria-hidden="true">–</span><input data-f="max" data-i="${i}" type="number" step="1" min="0" placeholder="max" aria-label="${VL[i]} maximum" value="${c.maxs[i]??""}"></div></div>`).join("");
    const mains=[2,4,6].map(s=>`<div class="field"><label>Slot ${s}</label><select data-f="main" data-s="${s}"><option value="0">any</option>${MAINS[s].map(t=>`<option value="${t}"${+c.mains[s]===t?" selected":""}>${esc(STATN[t])}</option>`).join("")}</select></div>`).join("");
    const tp=topOf(S.cur), hv=hintVals(u), hints=tp?`<div class="tbhints"><span class="note">Whole dungeon:</span><button type="button" class="linkbtn" data-hint="spd">min SPD ${hv.spd} (in battle faster than every enemy, ${esc(tp.fast.name)} ${tp.fast.spd})</button><button type="button" class="linkbtn" data-hint="acc">min ACC ${hv.acc}% (highest RES ${tp.res.res}%)</button><span class="note">Leader skill and element bonus already taken off, tower bonus not counted.</span></div>`:"";
    return `<div class="tbcfg">
      <div class="tbrow"><div class="field"><label>Goal</label><select data-f="role">${Object.entries(ROLES).map(([k,r])=>`<option value="${k}"${c.role===k?" selected":""}>${esc(r.label)}</option>`).join("")}</select></div>
        <div class="field"><label>Set A</label><select data-f="set" data-i="0">${setOpts(c.sets[0],pcs(c.sets[1])+pcs(c.sets[2]))}</select></div>
        ${c.altA.map((x,j)=>`<div class="field"><label>or</label><select data-f="alt" data-i="${j}">${setOpts(x,pcs(c.sets[1])+pcs(c.sets[2]),"– remove –")}</select></div>`).join("")}
        ${+c.sets[0]?`<button type="button" class="linkbtn tbaddalt" data-addalt="1" title="Search other sets for Set A too, e.g. Fatal or Rage; the best build wins">+ or</button>`:""}
        <div class="field"><label>Set B</label><select data-f="set" data-i="1">${setOpts(c.sets[1],aPieces(c)+pcs(c.sets[2]))}</select></div>
        <div class="field" title="For three 2-piece sets, e.g. Fight + Fight + Fight: pick the same set in A, B and C"><label>Set C</label><select data-f="set" data-i="2">${setOpts(c.sets[2],aPieces(c)+pcs(c.sets[1]))}</select></div>
        ${mains}
        <label class="check"><input type="checkbox" data-f="nb"${c.noBroken?" checked":""}> no broken sets</label></div>
      <div class="statgrid mmgrid tbmm">${mm}</div>${hints}
      ${suggHtml(u)}
      <div class="tbsug"><button type="button" class="btn" data-suggest="1" title="Fill the goal and min / max from the monster's skills, its job in the team and the runes still free for it">Suggest limits</button>${c.sug?`<span class="note">Suggested: ${esc(c.sug.why.join(" · "))}</span>`:`<span class="note">Uses the skills, the job in the team and your free runes. Nothing leaves your browser.</span>`}</div></div>`;
  }
  const btn=(act,on,label,icon,dis)=>`<button type="button" class="bact${on?" on":""}" data-act="${act}" aria-pressed="${!!on}" title="${esc(label)}" aria-label="${esc(label)}"${dis?" disabled":""}><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></button>`;
  const ICON_REDO='<path d="M12 5V2L7 6l5 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z"/>', ICON_CROWN='<path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5z"/>', ICON_UP='<path d="M12 5l7 8h-5v6h-4v-6H5z"/>', ICON_DOWN='<path d="M12 19l-7-8h5V5h4v6h5z"/>', ICON_X='<path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4L12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z"/>';
  function refRunes(u){ const ids=team().ref[u.id]; return ids ? ids.map(id=>runeById.get(id)).filter(Boolean).sort((a,b)=>a.slot-b.slot) : u.runes; }
  function runeCard(r, u){
    const else_=lockedElsewhere(r.id,false);
    return `<div class="rcard${r.unit!==u.id?" moved":""}"><span><strong>${r.slot}</strong> · ${esc(setName(r.set))} · ${esc(mainTxt(r))}</span><span class="note">${r.subs.map(s=>esc(STATN[s.t])+" "+(s.v+s.grind)).join(", ")}</span><span class="from">${r.unit===u.id?"already equipped":"from: "+esc(runeLoc(r))} · ${pct(r.eff)}%${else_.length?` · <span class="tbalso">also in ${esc(else_.join(", "))}</span>`:""}</span></div>`;
  }
  function metricCells(v, ref, ap, refAp, u){
    const a=metricsOf(v,GENERIC_DMG,ap), b=ref?metricsOf(ref,GENERIC_DMG,refAp):null, boss=bossOf(S.cur,4);
    const cell=(label,x,y,title)=>{ const d=y!=null?x-y:0, ds=y!=null&&Math.round(d)!==0?`<span class="${d>0?"up":"down"}"> ${d>0?"+":""}${fmt(d)}</span>`:"";
      return `<div class="stat metric" title="${esc(title)}"><b>${label}</b>${fmt(x)}${ds}</div>`; };
    const vsDef = boss ? 1000/DEF_K(boss.def) : 1;
    const cells=[cell("Avg DMG",a.avg,b&&b.avg,"Average damage with your CRI Rate: ATK × (1 + CRI Dmg), before enemy DEF"), cell("E.HP",a.ehp,b&&b.ehp,"Effective HP: HP × (1142 + 3.572 × DEF) / 1000")];
    if(boss) cells.push(cell("Avg DMG vs boss",a.avg*vsDef,b?b.avg*vsDef:null,`Average damage after the wave 4 boss's DEF ${fmt(boss.def)} (ATK × 1, no skill multiplier)`));
    const tp=topOf(S.cur);
    if(tp){ const R0=tp.res.res, res=Math.max(15,R0-Math.min(v[7],100)), rb=ref?Math.max(15,R0-Math.min(ref[7],100)):null, d=rb!=null?res-rb:0, F=tp.fast.spd;
      cells.push(`<div class="stat metric" title="Chance the enemy with the highest RES in this dungeon (${esc(tp.res.name)}, ${R0}%) resists your debuffs: RES − your ACC, at least 15%"><b>Max resist</b>${fmt(res)}%${rb!=null&&d!==0?`<span class="${d<0?"up":"down"}"> ${d>0?"+":""}${fmt(d)}</span>`:""}</div>`);
      cells.push(`<div class="stat metric" title="Your SPD compared with the fastest enemy in this dungeon (${esc(tp.fast.name)}, wave ${tp.fast.wave}, SPD ${F}), without leader skill and tower bonus"><b>SPD vs fastest</b>${v[3]>F?`<span class="up">faster</span>`:`<span class="down">slower</span>`} <span class="note">${v[3]-F>0?"+":""}${fmt(v[3]-F)}</span></div>`); }
    return `<div class="statline metrics tbmetrics">${cells.join("")}</div>`;
  }
  function slotHtml(u, i, n){
    const c=cfgOf(u.id), st=cstate(S.cur), locked=st.builds[u.id], res=curRes()[u.id];
    const b = locked || (res&&res.b) || null;
    const bn=bonusFor(u), ref=refRunes(u), curS=statsOf(u,ref,{}), cur=withBonus(curS,bn.vec), refFrom=team().ref[u.id]?"preset build":"current build";
    const curAp=withRel(artsAp(equippedIds(u),GENERIC_DMG),cur);
    let body="";
    if(b){
      const rs=b.ids.map(id=>runeById.get(id)).filter(Boolean).sort((x,y)=>x.slot-y.slot), moved=rs.filter(r=>r.unit!==u.id).length;
      const tag = locked ? `<span class="tbtag lk">Locked for ${esc(content().short)}</span>` : `<span class="tbtag">New</span>`;
      body = `<div class="tbres">${tag}<span class="note">${b.sets.map(setName).join(" + ")||"no sets"} · avg. eff. ${pct(avgEff(rs))}% · ${moved?moved+(moved===1?" rune changes":" runes change"):"no changes"} · compared with the ${refFrom}${rs.length<b.ids.length?` · ${b.ids.length-rs.length} rune(s) no longer in your data`:""}${res&&!locked&&res.proven===false?" · time limit reached, best found":""}</span></div>
        <div class="statline">${statCells(withBonus(b.v,b.bonus||bn.vec,-1),curS)}</div>${metricCells(b.v,cur,withRel(artsAp(b.arts||[],GENERIC_DMG),b),curAp,u)}
        <div class="runelist">${rs.map(r=>runeCard(r,u)).join("")}</div>${b.arts&&(b.arts.some(Boolean)||b.relic)?artRow(b.arts,u,b.relic||0,b,false):""}`;
    } else if(res&&(res.st==="none"||res.st==="empty")){
      const bl=res.st==="none"?blockedLimits(u,c):[];
      body = `<p class="note tbfail">${res.st==="empty"?"At least one slot has no free rune that fits. Loosen the main stats or sets.":bl.length?esc(bl.join(". "))+".":"No build meets all limits with the runes left for this monster. Widen a min / max range (narrow ranges like SPD 180–182 are hard to hit exactly) or move the monster up."}</p><div class="statline">${statCells(curS)}</div>`;
    } else {
      body = `<div class="statline">${statCells(curS)}</div>${metricCells(cur,null,curAp,null,u)}<p class="note">${esc(refFrom[0].toUpperCase()+refFrom.slice(1))}. Optimize the team to get a build.</p>`;
    }
    const canPick=!locked&&!!R[rk()], picked=canPick&&pickSel.has(u.id);
    const isL=leaderUnit()===u, acts=`<span class="bacts">${canPick?btn("pick",picked,picked?"Picked for “Optimize selected” (click to unpick)":"Pick for “Optimize selected”: only the picked monsters get new runes, the others keep theirs",ICON_REDO,running):""}${btn("leader",isL,isL?"Leader of this team (its leader skill counts for everyone)":"Make this monster the leader",ICON_CROWN)}${b?btn("lock",!!locked,locked?`Unlock (frees these runes for the rest of the ${content().short} team)`:`Lock this build for ${content().short}`,locked?ICON_LOCK:ICON_UNLOCK):""}${btn("up",false,"Move up (earlier = first pick of runes)",ICON_UP,i===0)}${btn("down",false,"Move down",ICON_DOWN,i===n-1)}${btn("del",false,"Remove from the team",ICON_X)}</span>`;
    return `<article class="build tbslot${locked?" tblocked":""}${picked?" tbpicked":""}" data-u="${u.id}">
      <div class="buildhead"><span class="rank">#${i+1}</span>${unitPortrait(u)}<div class="bhtxt"><strong class="tbname">${esc(u.name)}${leaderUnit()===u?' <span class="tbtag lk">Leader</span>':""}</strong><span class="note tbsum">${esc(cfgSummary(c))}</span></div>${acts}</div>
      ${bn.parts.length?`<p class="note tblead">In battle: ${esc(bn.parts.join(" · "))}. Stats and min / max are shown without it, like the monster screen in the game; the search, damage, SPD and resist checks add it (CRI Rate counts up to 100% in battle).</p>`:""}
      <details class="tbdet" data-u="${u.id}"${!b||openCfg.has(u.id)?" open":""}><summary>Goal, sets &amp; stats</summary>${cfgHtml(u,c)}</details>
      ${body}</article>`;
  }
  // the main stat a monster's goal cares about, to sum up how a variant differs from variant 1
  function keyMetric(u, b){
    const r=cfgOf(u.id).role, m=metricsOf(b.v,GENERIC_DMG,withRel(artsAp(b.arts||[],GENERIC_DMG),b));
    if(r==="avg") return ["Avg DMG",m.avg]; if(r==="dmg") return ["DMG",m.dmg]; if(r==="ehp"||r==="bruiser") return ["E.HP",m.ehp];
    if(r==="spd"||r==="fast") return ["SPD",b.v[3]]; return ["eff.",avgEff(b.ids.map(id=>runeById.get(id)).filter(Boolean))];
  }
  function varLine(j){
    const vs=R[rk()].vars, a=vs[0], z=vs[j], ch=[]; let runes=0;
    for(const u of units()){ const x=a[u.id]&&a[u.id].b, y=z[u.id]&&z[u.id].b; if(!x||!y) continue; runes+=y.ids.length-overlap(y.ids,x.ids);
      const [l,mx]=keyMetric(u,x), [,my]=keyMetric(u,y), d=l==="SPD"?my-mx:(mx?(my-mx)/mx*100:0);
      if(Math.round(d)!==0) ch.push({t:`${u.name} ${l} ${d>0?"+":"−"}${fmt(Math.abs(d))}${l==="SPD"?"":"%"}`, a:Math.abs(d)}); }
    ch.sort((p,q)=>q.a-p.a);
    return `${runes} other rune${runes===1?"":"s"} · ${ch.length?ch.slice(0,3).map(c=>c.t).join(" · "):"same key stats"}`;
  }
  function renderVars(){
    const el=$("tbVars"), r=R[rk()]; if(!el) return;
    if(!r||r.vars.length<2){ el.hidden=true; el.innerHTML=""; return; }
    el.hidden=false;
    el.innerHTML=`<div class="tbvars" role="tablist" aria-label="Team variants">${r.vars.map((v,j)=>`<button type="button" role="tab" class="tbvar${j?"":" best"}" data-var="${j}" aria-selected="${j===r.sel}"><strong>Variant ${j+1}</strong><span class="note">${j?esc(varLine(j)):"Best team"}</span></button>`).join("")}</div>`;
  }
  // Siege / WGW: one tab per team, in the order they pick runes
  function renderTeamTabs(){
    const el=$("tbTeams"), c=content(), all=$("tbRunAll"); if(!el) return;
    if(!multi()){ el.hidden=true; el.innerHTML=""; all.hidden=true; return; }
    const st=cstate(S.cur), dis=running?" disabled":""; el.hidden=false; all.hidden=false; all.disabled=running||!st.teams.some(t=>t.units.length);
    el.innerHTML=`<div class="tbteams" role="tablist" aria-label="${esc(c.short)} teams">${st.teams.map((t,i)=>{ const n=t.units.filter(id=>unitById.has(id)).length, l=t.units.filter(id=>st.builds[id]).length;
      return `<button type="button" role="tab" class="tbteam" data-ti="${i}" aria-selected="${i===st.ti}"${dis}><strong>${esc(teamLabel(c,st,t))}</strong><span class="note">${n}/${maxOf(c)} monsters${l?` · ${l} locked`:""}${t.excl?" · reserved":""}</span><span class="tbppics">${t.units.map(id=>{ const u=unitById.get(id); return u?`<span title="${esc(u.name)}">${tinyPortrait(u)}</span>`:""; }).join("")}</span></button>`; }).join("")}
      ${st.teams.length<maxTeams(c)?`<button type="button" class="tbteam tbteamadd" data-addteam="1"${dis}>+ Add team <span class="note">up to ${maxTeams(c)}</span></button>`:""}</div>
      <p class="note tbteamacts">Team ${st.ti+1} of ${st.teams.length}. A monster can be in one team only, and the teams never share a rune: “Optimize all teams” goes from left to right, so the first team picks first.${st.ti>0?` <button type="button" class="linkbtn" data-moveteam="1"${dis}>Move this team left</button>`:""}${st.teams.length>1?` <button type="button" class="linkbtn" data-delteam="1"${dis}>Remove this team</button>`:""}</p>`;
  }
  function renderTeam(){
    const list=units(), t=team(); renderVars(); renderTeamTabs();
    const sv=S.saved.find(x=>x.id===t.savedId);
    $("tbHead").innerHTML = `<h3>${esc(multi()?teamLabel(content(),cstate(S.cur),t):content().name+" team")}</h3><span class="note">${list.length}/${maxOf(content())} monsters${t.from?` · from ${esc(t.from)}`:""}${sv?` · saved as “${esc(sv.name)}”`:""}</span>
      <div class="tbsave"><input id="tbName" type="text" maxlength="40" placeholder="Team name" aria-label="Team name" value="${esc(t.name||"")}">
      <button type="button" class="btn primary" id="tbSave"${list.length?"":" disabled"} title="${sv?"Update the saved team with the monsters and builds shown":"Save this team with its builds (locked builds, else the shown results); it appears at the top"}">${sv?"Save":"Save team"}</button>
      ${sv?`<button type="button" class="btn" id="tbSaveNew">Save as new</button>`:""}</div>
      <label class="check tbexcl" title="Team lock: the runes and artifacts locked for this team (and of its saved copy) are kept out of every other team, in every content. Without it, runes are shared between contents like the in-game presets."><input type="checkbox" id="tbExcl"${t.excl?" checked":""}> reserve its runes for this team only</label>`;
    $("tbClear").textContent=multi()?"Clear team":"New team";
    $("tbClear").title=multi()?"Empty this team; the other teams and saved teams are kept":"Start an empty team; saved teams are kept";
    $("tbSlots").innerHTML = list.length ? list.map((u,i)=>slotHtml(u,i,list.length)).join("") : `<p class="empty">No monsters yet. Add up to ${maxOf(content())} below or import one of your in-game presets. The first monster gets the best runes first.</p>`;
    $("tbAddBox").hidden = list.length>=maxOf(content());
    renderPresets(); renderPick();
    const st=cstate(S.cur), anyRes=list.some(u=>{ const r=curRes()[u.id]; return r&&r.b&&!st.builds[u.id]; }), anyLock=list.some(u=>st.builds[u.id]);
    $("tbLockAll").disabled=!anyRes; $("tbUnlockAll").disabled=!anyLock; $("tbRun").disabled=running||!list.length;
    for(const id of [...pickSel]) if(!team().units.includes(id)||st.builds[id]) pickSel.delete(id);
    const rs=$("tbRunSel"), hasR=!!R[rk()]&&list.some(u=>!st.builds[u.id]); rs.hidden=!hasR; rs.disabled=running||!pickSel.size;
    rs.textContent=pickSel.size?`Optimize selected (${pickSel.size})`:"Optimize selected";
    $("tbSuggest").disabled=running||!list.some(u=>!st.builds[u.id]);
  }
  function renderOpts(){
    const o=cstate(S.cur).opts;
    $("tbOnly12").checked=o.only12; $("tbLead").checked=o.lead; $("tbMainLocks").checked=o.mainLocks; $("tbArtOpt").checked=o.artOpt;
    $("tbDepth").innerHTML=DEPTHS.map(([v,l])=>`<option value="${v}"${o.depth===v?" selected":""}>${l}</option>`).join("");
    const nO=Object.keys(LOCKS).length;
    renderSuggNote();
    $("tbLockNote").textContent = `Runes locked in other teams stay free here. ${nO} rune${nO===1?" is":"s are"} locked in the Optimizer${o.mainLocks?" and kept out of this team":", ignored here"}.`;
  }
  // which monsters of this content's teams have no in-game suggestion yet
  function renderSuggNote(){
    const el=$("tbSuggNote"); if(!el) return; const us=[...contentUnits(S.cur)].map(id=>unitById.get(id)).filter(Boolean);
    if(!us.length){ el.innerHTML=""; return; }
    const miss=us.filter(u=>!Sugg.get(u.master)), have=us.length-miss.length;
    el.innerHTML = `In-game suggestions: ${have} of ${us.length} monster${us.length===1?"":"s"} in ${multi()?"your "+esc(content().short)+" teams":"this team"}.${miss.length?` Missing: ${miss.map(u=>esc(u.name)).join(", ")}. Open their Suggested tab in the game with the <a href="swex-plugin/RunenwerkSuggested.js" download>Runenwerk SWEX plugin</a> running, then load the file.`:""}`;
  }
  function suggLoaded(n){
    render(); const st=$("tbStatus");
    if(st) st.textContent = n ? `In-game suggestions loaded: ${n} monster${n===1?"":"s"} new or updated, ${Sugg.count()} in total. Use “Use in-game suggestion” on a monster to apply them.` : `No new in-game suggestions in this file (${Sugg.count()} monsters known).`;
    if(typeof showTab==="function"&&$("v-team")&&$("v-team").hidden) showTab("team");
  }
  // monster picker (add to team)
  function renderPick(){
    const box=$("tbPick"); if(!DB||!adding){ box.hidden=true; return; }
    const q=pickQ.trim().toLowerCase(), have=contentUnits(S.cur);
    const L=DB.units.filter(u=>!have.has(u.id) && (!q || u.name.toLowerCase().includes(q) || familyName(MONSTERS.get(u.master)).toLowerCase().includes(q) || (ELEM[u.el]||"").toLowerCase()===q))
      .sort((a,b)=>(q?(a.name.toLowerCase().startsWith(q)?0:1)-(b.name.toLowerCase().startsWith(q)?0:1):0) || (b.runes.length>0)-(a.runes.length>0) || b.stars-a.stars || a.name.localeCompare(b.name)).slice(0,18);
    pickI=Math.min(pickI,Math.max(0,L.length-1));
    box.hidden=false;
    box.innerHTML = L.map((u,i)=>`<button type="button" class="mcard${i===pickI?" active":""}" data-add="${u.id}" tabindex="-1">${unitPortrait(u)}<span class="mtxt"><span class="mname">${esc(u.name)}</span><span class="mmeta">${u.stars}★ · Lv ${u.level}${u.runes.length?` · ${u.runes.length}/6 runes`:""}</span></span></button>`).join("") || `<p class="note mmore">No monster matches.</p>`;
    box._list=L;
  }
  // in-game presets from the export (deck_list). Type 24, slot = dungeon·100 + preset: 1 Giants, 2 Dragons, 3 Necropolis,
  // 4 Spiritual Realm, 5 Steel Fortress, 6 Punisher's Crypt (confirmed by Momo)
  const presetMatch = (d,c) => c.pvp ? d.type===c.ptype : d.type===24&&Math.floor(d.seq/100)===c.deck;
  const presetName = (d,c) => c.ptype===-1 ? "Arena defense" : c.pvp ? `${c.ptype===1?"Arena":"Guild"} deck ${d.seq}` : `${c.short} preset ${d.seq%100}`;
  function renderPresets(){
    const el=$("tbPresets"), decks=DB&&DB.decks;
    if(!DB||DB.demo){ el.innerHTML=`<p class="note">Load your JSON to import your in-game presets.</p>`; return; }
    if(!decks){ el.innerHTML=`<p class="note">Load your JSON again to see your in-game presets here.</p>`; return; }
    const c=content(), likely=d=>presetMatch(d,c);
    const row=d=>`<button type="button" class="tbpreset" data-deck="${d.type}:${d.seq}"><span class="tbptitle">${likely(d)?esc(presetName(d,c)):`Preset ${d.type}-${d.seq}`}</span><span class="tbppics">${d.units.slice(0,6).map(id=>{ const u=unitById.get(id); return u?`<span title="${esc(u.name)}">${tinyPortrait(u)}</span>`:""; }).join("")}</span><span class="note">${d.units.map(id=>esc((unitById.get(id)||{}).name||"?")).join(", ")}</span></button>`;
    const a=decks.filter(likely), b=decks.filter(d=>!likely(d));
    el.innerHTML = (a.length?`<p class="note">Probably your ${esc(c.name)} presets:</p><div class="tbplist">${a.map(row).join("")}</div>`:`<p class="note">No preset found that looks like ${esc(c.name)}.</p>`)
      + (b.length?`<details><summary class="note">All other presets (${b.length})</summary><div class="tbplist">${b.map(row).join("")}</div></details>`:"");
  }

  /* ---------- actions ---------- */
  function addUnit(id){ const t=team(); if(t.units.length>=maxOf(content())||contentUnits(S.cur).has(+id)) return; t.units.push(+id); cfgOf(+id); save(); pickQ=""; $("tbSearch").value=""; renderTeam(); renderContent(); if(t.units.length<maxOf(content())) $("tbSearch").focus(); }
  function importDeck(key){
    const [ty,sq]=key.split(":").map(Number), d=(DB.decks||[]).find(x=>x.type===ty&&x.seq===sq); if(!d) return;
    const t=team(), c=content(), st=cstate(S.cur), other=new Set(st.teams.filter(x=>x!==t).flatMap(x=>x.units));
    const ids=d.units.filter((id,i,a)=>a.indexOf(id)===i&&!other.has(id)).slice(0,maxOf(c));
    for(const id of t.units) delete st.builds[id];
    t.units=ids; t.leader=d.leader&&ids.includes(d.leader)?d.leader:ids[0]||0; t.ref={}; for(const id of ids){ cfgOf(id); if(d.equip[id]&&d.equip[id].r.length) t.ref[id]=d.equip[id].r.slice(); }
    t.from=presetMatch(d,c)?presetName(d,c):`preset ${d.type}-${d.seq}`;
    delete R[rk()]; save(); renderTeam(); renderContent();
    $("tbPresetBox").open=false;
  }
  function lockBuild(uid, b){ const st=cstate(S.cur); st.builds[uid]={ids:b.ids.slice(), arts:(b.arts||[]).slice(), relic:b.relic||0, v:Array.from(b.v), sets:b.sets.slice(), dm:b.dm||0, red:b.red||0, bonus:(b.bonus||new Array(8).fill(0)).slice(), at:Date.now()}; }
  function onSlotClick(e){
    const art=e.target.closest(".tbslot"); if(!art) return; const uid=+art.dataset.u, t=team(), st=cstate(S.cur);
    if(e.target.closest("[data-usesugg]")){ const u=unitById.get(uid); if(u&&applySugg(u)){ openCfg.add(uid); delete R[rk()]; save(); renderTeam(); $("tbStatus").textContent=`In-game suggestion used for ${u.name}: sets and slot 2 / 4 / 6 are set. Min / max are unchanged.`; } return; }
    if(e.target.closest("[data-suggest]")){ const u=unitById.get(uid); if(u&&!st.builds[uid]) suggest([u]); else $("tbStatus").textContent="Unlock this monster first to get new limits."; return; }
    if(e.target.closest("[data-addalt]")){ const c=cfgOf(uid); c.altA.push(0); openCfg.add(uid); save(); renderTeam(); return; }
    const h=e.target.closest("[data-hint]");
    if(h){ const tp=topOf(S.cur), c=cfgOf(uid); if(!tp) return;
      const hv=hintVals(unitById.get(uid)); if(h.dataset.hint==="acc") c.mins[7]=hv.acc; else c.mins[3]=hv.spd; save(); renderTeam(); return; }
    const bt=e.target.closest(".bact"); if(!bt) return;
    const i=t.units.indexOf(uid), act=bt.dataset.act;
    if(act==="up"&&i>0){ [t.units[i-1],t.units[i]]=[t.units[i],t.units[i-1]]; }
    else if(act==="down"&&i<t.units.length-1){ [t.units[i+1],t.units[i]]=[t.units[i],t.units[i+1]]; }
    else if(act==="pick"){ if(running) return; if(pickSel.has(uid)) pickSel.delete(uid); else pickSel.add(uid); }
    else if(act==="leader"){ t.leader=uid; delete R[rk()]; }
    else if(act==="del"){ t.units.splice(i,1); delete st.builds[uid]; delete t.ref[uid]; if(R[rk()]) R[rk()].vars.forEach(v=>delete v[uid]); }
    else if(act==="lock"){ if(st.builds[uid]) delete st.builds[uid]; else { const r=curRes()[uid]; if(r&&r.b){ lockBuild(uid,r.b); pickSel.delete(uid); } } }
    save(); renderTeam(); renderContent();
  }
  function onCfg(e){
    const f=e.target.dataset.f; if(!f) return; const art=e.target.closest(".tbslot"); if(!art) return;
    const c=cfgOf(+art.dataset.u), v=e.target.value, num=v===""?null:+v;
    if(f==="set"||f==="alt"){ if(f==="set") c.sets[+e.target.dataset.i]=+v; else { if(+v) c.altA[+e.target.dataset.i]=+v; else c.altA.splice(+e.target.dataset.i,1); }
      if(!+c.sets[0]) c.altA=[]; save(); openCfg.add(+art.dataset.u); renderTeam(); return; }
    if(f==="role") c.role=v; else if(f==="main") c.mains[e.target.dataset.s]=+v;
    else if(f==="nb") c.noBroken=e.target.checked; else if(f==="min"){ c.mins[+e.target.dataset.i]=num; delete c.sug; } else if(f==="max"){ c.maxs[+e.target.dataset.i]=num; delete c.sug; }
    save(); art.querySelector(".tbsum").textContent=cfgSummary(c);
  }
  // one monster's search options; blocked runes / artifacts: picked earlier in this run, locked for another monster of this content,
  // and (when ticked) locked in the Optimizer for another monster
  function optionsFor(u, takenR, takenA, ext){
    const c=cfgOf(u.id), o=cstate(S.cur).opts, role=ROLES[c.role], st=cstate(S.cur), p=role.w?PRESETS[role.w]:null;
    const mine=new Set(), mineA=new Set();
    const cu=contentUnits(S.cur);
    for(const [k,b] of Object.entries(st.builds)){ if(+k===u.id||!cu.has(+k)) continue; b.ids.forEach(id=>mine.add(id)); (b.arts||[]).forEach(id=>id>0&&mineA.add(id)); }
    const mains={}; for(const s of [2,4,6]) if(+c.mains[s]) mains[s]=[+c.mains[s]];
    const bonus=bonusFor(u).vec;
    return {sets:c.sets.filter(Boolean).map(Number), noBroken:!!c.noBroken, mains, mins:c.mins.map((x,k)=>x==null?null:+x+bonus[k]), maxs:c.maxs.map((x,k)=>x==null?null:+x+bonus[k]),
      weights:VK.map(k=>p?p[k]:0), wEff:p?p.eff:0, others:true, invOnly:false, stoOnly:false, useLocked:false, only12:o.only12, depth:o.depth, dominated:true, sim15:false,
      topK:1, towers:{}, bonus, goal:role.goal, artOpt:o.artOpt, artE:"any", artA:"any", artR:"any", timeLimit:15000,
      runeBlocked:id=>takenR.has(id)||mine.has(id)||ext.r.has(id)||(o.mainLocks&&!!LOCKS[id]&&+LOCKS[id]!==u.id),
      artBlocked:id=>takenA.has(id)||mineA.has(id)||ext.a.has(id)||(o.mainLocks&&!!ALOCKS[id]&&+ALOCKS[id]!==u.id)};
  }
  /* ---------- suggested limits ("Suggest limits") ----------
     Worked out locally, no outside data: (1) the monster's skills (what they scale with, debuffs, buffs / heals for allies),
     (2) its job in the team (supports move first, damage dealers after them), (3) the runes still free for it: per stat the best
     sum this pool could give, then a quick search checks that all limits together can be met and loosens them until they can. */
  const PVP_ACC = 45;          // Siege / WGW / Arena: ACC goal for debuffers when the enemy is unknown (vs. 100% RES that is a 55% resist chance)
  // effects that make a monster a controller (ACC worth it): DEF / ATK SPD down, provoke, sleep, freeze, stun, silence, oblivion,
  // buff block, ATB down, strip, steal, cooltime up, seal
  const CONTROL = new Set([20,21,22,24,25,27,28,30,32,33,37,42,44,112]);
  const ALLY_FX = new Set([17,34,35,36,43,52,53]);  // ATB up, cleanse, heal, revive, cooltime down, buff duration up, debuff duration down
  const ROLE_JOB = {spd:"support", fast:"support", bruiser:"tank", ehp:"tank", dmg:"atk"};
  // what the monster is for: from the goal you picked (anything but the default), else the in-game suggested main stats, else its skills
  function skillProfile(u){
    const m=MONSTERS.get(u.master), P={atk:0, hp:0, def:0, spd:0, ctrl:0, ally:false, passAlly:false, dmg:false, arch:(m&&m.archetype)||"", src:"skills"};
    const E=new Map((EFFECTS||[]).map(e=>[e.id,e]));
    for(const sid of (m&&m.skills)||[]){ const sk=SKILLS_BY_ID.get(sid); if(!sk) continue;
      for(const k of sk.scalesWith||[]){ if(k==="ATK") P.atk++; else if(k==="MAX HP") P.hp++; else if(k==="DEF") P.def++; else if(k==="SPD"||k==="Relative SPD") P.spd++; }
      if(sk.multiplier&&sk.hits>0) P.dmg=true;
      let ctl=false, ally=false;
      for(const [id,self] of sk.fx||[]){ const e=E.get(id), t=e&&e.type;
        if(!self && (t==="Debuff"&&CONTROL.has(id) || CONTROL.has(id))) ctl=true;
        if(!self && (t==="Buff"||ALLY_FX.has(id))) ally=true; }
      if(/allies|ally/i.test(sk.description||"") && /recover|heal|attack bar|cooltime|remove.*harmful/i.test(sk.description||"")) ally=true;
      // passives: auras like Leo's speed limit are not resisted, so they never ask for ACC
      if(sk.passive){ if(ally) P.passAlly=true; } else if(ctl) P.ctrl++;
      if(ally) P.ally=true;
    }
    const top=Math.max(P.atk,P.hp,P.def), sv=Sugg.view(u.master), c=cfgOf(u.id);
    if(ROLE_JOB[c.role]){ P.job=ROLE_JOB[c.role]; P.src="goal"; }
    else if(sv&&sv.mains[4][0]&&sv.mains[6][0]){ const m2=(sv.mains[2][0]||{}).t, m4=sv.mains[4][0].t, m6=sv.mains[6][0].t;
      P.job = (m4===9||m4===10)&&(m6===4||m6===3) ? "atk" : m6===6&&P.def ? "tank" : m2===8 ? "support" : "tank"; P.src="in-game"; }
    else P.job = P.arch==="Support"&&(P.passAlly||P.atk<=P.hp+P.def+1) || (!P.dmg&&P.ally) ? "support" : top===0 ? (P.arch==="Attack"?"atk":"support") : P.atk===top ? "atk" : "tank";
    // ACC: controllers (supports / tanks with one control skill, damage dealers with two), or when players often roll ACC on it
    const accTop = sv ? sv.subs.slice(0,4).some(x=>x.t===12) : false;
    P.acc = accTop || (P.job==="atk" ? P.ctrl>=2 : P.ctrl>=1);
    P.accWhy = accTop ? "players often use ACC on it" : "control skills";
    return P;
  }
  // best sheet value per stat with the free runes: base + best rune of each slot for that stat + best set bonus for it
  function statCeil(u, opt){
    const base=Array.from(baseVec(u,{},false)), best=[1,2,3,4,5,6].map(()=>new Array(8).fill(0));
    for(const r of DB.runes){ if(!runeSrcOk(r,u,opt)||(opt.only12&&r.level<12)) continue; if(opt.mains[r.slot]&&!opt.mains[r.slot].includes(r.main[0])) continue;
      const v=runeVec(r,u.base), b=best[r.slot-1]; for(let k=0;k<8;k++) if(v[k]>b[k]) b[k]=v[k]; }
    const setMax=new Array(8).fill(0); for(const k of Object.keys(SETS)){ if(!(SETS[k][1]>0)) continue; const v=setBonusVec(+k,u.base); for(let i=0;i<8;i++) setMax[i]=Math.max(setMax[i],v[i]); }
    return base.map((x,k)=>({base:x, top:x+best.reduce((a,b)=>a+b[k],0)+setMax[k]}));
  }
  // first guess for one monster: {role, mins, maxs, why[]}
  function guessLimits(u, P, ceil, spdCap){
    const c=content(), bv=bonusFor(u).vec, mins=new Array(8).fill(null), maxs=new Array(8).fill(null), why=[];
    const at=(k,f)=>Math.floor(ceil[k].base+(ceil[k].top-ceil[k].base)*f), cap=(k,v)=>Math.min(v,at(k,0.85));
    const role = P.job==="support" ? "spd" : P.job==="tank" ? "bruiser" : "avg";
    // SPD: supports first (high share of what the runes allow), damage dealers and bruisers after them
    const fs = P.job==="support" ? 0.8 : P.spd ? 0.75 : P.job==="tank" ? 0.55 : 0.6;
    let spd=at(3,fs); const tp=topOf(S.cur);
    if(tp&&P.job==="support"){ const need=Math.max(0,Math.ceil(tp.fast.spd+1-bv[3])); if(need<=at(3,0.9)) { spd=Math.max(spd,need); } }
    if(spdCap&&P.job!=="support"&&spd>=spdCap){ spd=Math.max(Math.floor(ceil[3].base), spdCap-15); maxs[3]=spdCap-1; why.push(`SPD at most ${spdCap-1}, so the support moves first`); }
    if(P.src!=="skills") why.push(`job: ${P.job==="atk"?"damage dealer":P.job==="tank"?"bruiser / tank":"support"} (from ${P.src==="goal"?"the goal you picked":"the in-game suggested main stats"})`);
    mins[3]=spd; why.push(`SPD ≥ ${spd} (${P.job==="support"?"support, moves early":P.spd?"skills scale with SPD":"after the supports"})`);
    // ACC for debuffs
    if(P.acc){ const want = tp ? Math.max(0,Math.ceil(tp.res.res-15-bv[7])) : c.pvp ? PVP_ACC : 0;
      if(want>0){ const a=cap(7,want); mins[7]=a; why.push(`ACC ≥ ${a}% (${P.accWhy}${tp?`, ${tp.res.name} has ${tp.res.res}% RES`:", enemy RES often 100%"}${a<want?`, your runes allow about ${a}`:""})`); } }
    // CRI Rate for ATK damage dealers: 100% in battle, leader skill / element bonus counted
    if(P.job==="atk"){ const want=Math.max(0,Math.ceil(100-bv[4])), a=cap(4,want); mins[4]=a; why.push(`CRI Rate ≥ ${a}% (${a<want?"as much as your runes allow":"100% in battle"})`); }
    // HP / DEF for HP / DEF scalers and tanks
    if(P.job==="tank"||P.hp||P.def){ for(const [k,n,on] of [[0,"HP",P.hp||P.job==="tank"],[2,"DEF",P.def||P.job==="tank"]]) if(on){ const v=at(k,0.55); mins[k]=v; why.push(`${n} ≥ ${fmt(v)} (${P[n.toLowerCase()]?"skills scale with "+n:"survives longer"})`); } }
    if(P.job==="support"){ const r=at(6,0.4); if(r>ceil[6].base+10){ mins[6]=Math.min(r,100); why.push(`RES ≥ ${Math.min(r,100)}% (support should not get stunned)`); } }
    return {role, mins, maxs, why};
  }
  // loosen every min by 15% of what the runes add, a few times, until a quick search finds a build; returns the build or null
  async function fitLimits(u, g, takenR, takenA, ext, onStep){
    const c=cfgOf(u.id), keep={role:c.role, mins:c.mins.slice(), maxs:c.maxs.slice()};
    c.role=g.role; let found=null, tries=0, ceil=null;
    for(; tries<5 && !cancelled; tries++){
      c.mins=g.mins.slice(); c.maxs=g.maxs.slice();
      const opt=optionsFor(u,takenR,takenA,ext); opt.depth=25; opt.timeLimit=5000; opt.topK=1;
      ceil=ceil||statCeil(u,opt);
      let pool=[];
      for(const sv of setVariants(c)){ const {msg, cands}=buildJob(u,{...opt, sets:sv},GENERIC_DMG); if(cands.some(x=>x.length===0)) continue;
        job=runJob(msg,{}); const out=await job.promise; job=null; if(out.cancelled) break; pool.push(...out.top); }
      pool.sort((x,y)=>y.sc-x.sc); if(pool[0]){ found=pool[0]; break; }
      if(onStep) onStep(tries+1);
      g.mins=g.mins.map((x,k)=>x==null?null:Math.floor(x-(Math.max(0,x-ceil[k].base))*0.15));
      if(tries===3) g.maxs=new Array(8).fill(null);
    }
    if(!found){ c.role=keep.role; c.mins=keep.mins; c.maxs=keep.maxs; return null; }
    if(tries) g.why.push(`all mins lowered ${tries}× so the free runes reach them together (numbers above are before that)`);
    c.sug={why:g.why.slice(), at:Date.now()};
    return found;
  }
  // suggest limits for the given monsters of the shown team, in team order; runes found for earlier monsters are kept out for later ones
  async function suggest(list){
    if(running||!list.length) return; if(!MONSTERS.size||!SKILLS_BY_ID.size){ $("tbStatus").textContent="Skill data is not loaded yet, try again in a moment."; return; }
    const set=list.filter(u=>cfgOf(u.id).mins.some(x=>x!=null)||cfgOf(u.id).maxs.some(x=>x!=null));
    if(set.length&&!sure(`Replace the goal and min / max limits of ${set.map(u=>u.name).join(", ")} with suggestions?`)) return;
    running=true; cancelled=false; $("tbRun").disabled=true; $("tbRunAll").disabled=true; $("tbSuggest").disabled=true; $("tbStop").disabled=false; renderTeamTabs();
    const me=team(), st=cstate(S.cur), ext=reservedFor(S.cur,me), takenR=new Set(), takenA=new Set(), status=$("tbStatus"), prog=$("tbProg"); prog.style.width="0";
    const all=units(), todo=new Set(list.map(u=>u.id)); let n=0, ok=0, spdCap=0;
    // locked monsters and monsters not asked for keep their runes (locked build, or the shown result)
    const r0=curRes(); for(const u of all) if(!todo.has(u.id)){ const b=st.builds[u.id]||(r0[u.id]&&r0[u.id].b); if(b){ b.ids.forEach(id=>takenR.add(id)); (b.arts||[]).forEach(id=>id>0&&takenA.add(id)); } }
    // supports first, so the damage dealers can be kept slower than them
    const prof=new Map(all.map(u=>[u.id,skillProfile(u)])), order=all.filter(u=>todo.has(u.id)).sort((a,b)=>(prof.get(b.id).job==="support")-(prof.get(a.id).job==="support"));
    for(const u of all){ const c=cfgOf(u.id); if(!todo.has(u.id)&&prof.get(u.id).job==="support"&&c.mins[3]!=null) spdCap=Math.max(spdCap,+c.mins[3]); }
    for(const u of order){ if(cancelled) break;
      status.textContent=`Suggesting limits · ${u.name} (${n+1} of ${order.length}) …`;
      const P=prof.get(u.id), opt=optionsFor(u,takenR,takenA,ext), g=guessLimits(u,P,statCeil(u,opt),P.job==="support"?0:spdCap);
      const b=await fitLimits(u,g,takenR,takenA,ext,t=>{ status.textContent=`Suggesting limits · ${u.name} · loosening (${t}) …`; });
      if(b){ ok++; b.ids.forEach(id=>takenR.add(id)); (b.arts||[]).forEach(id=>id>0&&takenA.add(id)); if(P.job==="support") spdCap=Math.max(spdCap,+cfgOf(u.id).mins[3]||0); openCfg.add(u.id); }
      n++; prog.style.width=(n/order.length*100)+"%"; delete R[rk()]; save(); renderTeam();
    }
    running=false; $("tbStop").disabled=true; save(); render();
    status.textContent=(cancelled?"Cancelled. ":"")+`Suggested limits for ${ok} of ${order.length} monster${order.length===1?"":"s"}${ok<n?" (for the others no build was found even with loose limits; their limits are unchanged)":""}. They come from the skills, the job in the team and the runes still free${multi()?" after the other teams":""}. Check them in “Goal, sets & stats”, then optimize.`;
  }
  const overlap = (a,b) => { const m=new Set(b); let n=0; for(const x of a) if(m.has(x)) n++; return n; };
  const sameBuild = (x,y) => x&&y&&x.b&&y.b ? overlap(x.b.ids,y.b.ids)===x.b.ids.length&&x.b.ids.length===y.b.ids.length : !(x&&x.b)&&!(y&&y.b);
  // Up to VARS team variants. Variant 1 is the plain sequential run. In variants 2 and 3 every monster takes the best build that differs
  // in at least 2 runes from its build in each earlier variant (or the least similar one if none does); the rest follows from what is left.
  // o.inner: part of "Optimize all teams" (o.tag labels it, o.p0 / o.pw place it on the progress bar, o.vars = 1)
  async function runTeam(o={}){
    if(running&&!o.inner) return; const list=units(); if(!list.length) return null;
    // o.only: "Optimize selected" re-runs only these monsters inside the shown variant; every other monster keeps its build there
    // (locked or shown result) and its runes stay taken. Cancelled: the variant is put back as it was.
    const only=o.only&&R[rk()]?o.only:null, cid=S.cur, st=cstate(cid), me=team(), ext=reservedFor(cid,me);
    const RR = only ? R[rk(cid,me)] : (R[rk(cid,me)]={vars:[], sel:0}), before = only ? (RR.vars[RR.sel]||{}) : null;
    if(!o.inner){ running=true; cancelled=false; $("tbRun").disabled=true; $("tbRunAll").disabled=true; $("tbRunSel").disabled=true; $("tbStop").disabled=false; renderTeamTabs(); renderTeam(); }
    const status=$("tbStatus"), prog=$("tbProg"), p0=o.p0||0, pw=o.pw||1, tag=o.tag||""; if(!o.inner) prog.style.width="0";
    const t0=performance.now();
    const todo=list.filter(u=>!st.builds[u.id]&&(!only||only.has(u.id))), nV=only?1:todo.length?(o.vars||VARS):1;
    for(let vi=0; vi<nV && !cancelled; vi++){
      const res={}, takenR=new Set(), takenA=new Set(); let done=true;
      // locked monsters keep their build in every variant; their runes are already blocked for the others
      for(const u of list){ const b=st.builds[u.id]; if(b) res[u.id]={b, st:"kept"}; }
      if(only){ for(const u of list) if(!st.builds[u.id]&&!only.has(u.id)&&before[u.id]){ const x=res[u.id]=before[u.id]; if(x.b){ x.b.ids.forEach(id=>takenR.add(id)); (x.b.arts||[]).forEach(id=>id>0&&takenA.add(id)); } }
        RR.vars[RR.sel]=res; }
      else RR.vars.push(res);
      let k=0;
      for(const u of list){
        if(cancelled){ done=false; break; }
        if(st.builds[u.id]||(only&&!only.has(u.id))) continue;
        const step=k++;
        const opt=optionsFor(u,takenR,takenA,ext), sv=setVariants(cfgOf(u.id)); if(vi) opt.topK=30;
        const pool=[]; let proven=true, allEmpty=true;
        for(let si=0; si<sv.length && !cancelled; si++){
          const {msg, cands}=buildJob(u, {...opt, sets:sv[si]}, GENERIC_DMG);
          const label=`${tag}${nV>1?`Variant ${vi+1} of ${nV} · `:""}Monster ${step+1} of ${todo.length} · ${u.name}${sv.length>1?` · ${sv[si].map(setName).join(" + ")||"any sets"} (${si+1}/${sv.length})`:""}`;
          status.textContent=label+" …";
          if(cands.some(c=>c.length===0)) continue;
          job=runJob(msg,{onProgress:(p,v)=>{ prog.style.width=((p0+pw*(vi*todo.length+step+(si+p)/sv.length)/(nV*todo.length))*100)+"%"; status.textContent=`${label} · ${fmt(v)} builds checked`; }});
          const out=await job.promise; job=null;
          if(out.cancelled) break;
          if(!out.empty) allEmpty=false;
          if(!out.proven) proven=false;
          pool.push(...out.top);
        }
        if(cancelled){ done=false; break; }
        pool.sort((x,y)=>y.sc-x.sc);
        const prev=RR.vars.slice(0,vi).map(r=>r[u.id]&&r[u.id].b).filter(Boolean), sim=x=>prev.length?Math.max(...prev.map(p=>overlap(x.ids,p.ids))):0;
        let b=pool.find(x=>sim(x)<=4) || pool.slice().sort((x,y)=>sim(x)-sim(y)||y.sc-x.sc)[0] || null;
        if(b){ b.bonus=opt.bonus.slice(); res[u.id]={b, st:"new", proven}; b.ids.forEach(id=>takenR.add(id)); (b.arts||[]).forEach(id=>id>0&&takenA.add(id)); }
        else res[u.id]={st:allEmpty?"empty":"none"};
        if(S.cur===cid&&vi===0) renderTeam();
      }
      // an unfinished extra variant, or one that is the same team as an earlier one, is dropped
      if(vi>0 && (!done || RR.vars.slice(0,vi).some(r=>list.every(u=>sameBuild(r[u.id],res[u.id]))))) RR.vars.pop();
      if(S.cur===cid) renderTeam();
    }
    if(only&&cancelled) RR.vars[RR.sel]=before;
    const secs=((performance.now()-t0)/1000).toFixed(1), r0=RR.vars[0]||{}, ok=list.filter(u=>r0[u.id]&&r0[u.id].b).length, nv=RR.vars.length;
    if(o.inner) return {ok, n:list.length};
    running=false; $("tbStop").disabled=true; prog.style.width=cancelled?prog.style.width:"100%";
    if(only){ const rv=RR.vars[RR.sel]||{}, got=todo.filter(u=>rv[u.id]&&rv[u.id].b).length; if(!cancelled) pickSel.clear();
      status.textContent = cancelled ? "Cancelled. The team is unchanged." : `${got} of ${todo.length} selected monster${todo.length===1?"":"s"} got a new build (${secs}s)${nv>1?` in variant ${RR.sel+1}`:""}. The other monsters kept their runes, so none of them was reused. Lock the builds you like.`;
    } else status.textContent = cancelled ? (nv>1?`Cancelled. ${nv} variants are ready.`:"Cancelled.") : !todo.length ? "Every monster in this team is locked. Unlock one to optimize it again." : `${ok} of ${list.length} monsters have a build${nv>1?`, ${nv} team variants`:""} (${secs}s). Lock the builds you like: their runes stay reserved for this ${content().short} team only.`;
    if(S.cur===cid) renderTeam(); renderContent(); renderTeamTabs();
    return {ok, n:list.length};
  }
  // Siege / WGW: optimize every team of the content in tab order. Team 1 picks first, each later team gets the best of what is left,
  // so no rune is used twice. One variant per team (variants need a run of a single team).
  async function runAll(){
    if(running) return; const cid=S.cur, st=cstate(cid), c=content(), idx=st.teams.map((t,i)=>i).filter(i=>st.teams[i].units.some(id=>unitById.has(id)));
    if(!idx.length) return; const back=st.ti;
    running=true; cancelled=false; $("tbRun").disabled=true; $("tbRunAll").disabled=true; $("tbStop").disabled=false; $("tbProg").style.width="0";
    // results of every team in this content are recomputed, so old ones must not block runes
    for(const t of st.teams) delete R[rk(cid,t)];
    const t0=performance.now(), sum=[];
    for(let j=0; j<idx.length && !cancelled; j++){
      st.ti=idx[j]; render(); const t=st.teams[idx[j]];
      const r=await runTeam({inner:true, vars:1, tag:`Team ${j+1} of ${idx.length} (${teamLabel(c,st,t)}) · `, p0:j/idx.length, pw:1/idx.length});
      if(r) sum.push(`${teamLabel(c,st,t)} ${r.ok}/${r.n}`);
    }
    running=false; st.ti=cancelled?st.ti:back; $("tbStop").disabled=true; if(!cancelled) $("tbProg").style.width="100%";
    save(); render();
    $("tbStatus").textContent = (cancelled?"Cancelled. ":"")+`Monsters with a build: ${sum.join(" · ")} (${((performance.now()-t0)/1000).toFixed(1)}s). No rune is used in two of these teams. Lock the builds you like.`;
  }
  function stop(){ cancelled=true; if(job) job.cancel(); }

  /* ---------- wiring ---------- */
  function wire(){
    $("tbContent").addEventListener("click",e=>{
      const g=e.target.closest("[data-g]"); if(g){ menuOpen=menuOpen===g.dataset.g?"":g.dataset.g; renderContent(); return; }
      const b=e.target.closest("[data-c]"); if(!b) return; menuOpen="";
      if(running){ renderContent(); return; }
      S.cur=b.dataset.c; save(); adding=false; render(); });
    document.addEventListener("click",e=>{ if(menuOpen&&!e.target.closest(".tbgrp")){ menuOpen=""; renderContent(); } });
    document.addEventListener("keydown",e=>{ if(e.key==="Escape"&&menuOpen){ menuOpen=""; renderContent(); } });
    $("tbVars").addEventListener("click",e=>{ const b=e.target.closest("[data-var]"), r=R[rk()]; if(!b||!r) return; r.sel=+b.dataset.var; renderTeam(); });
    $("tbSlots").addEventListener("click",onSlotClick);
    $("tbSlots").addEventListener("change",onCfg);
    $("tbSlots").addEventListener("input",e=>{ if(e.target.type==="number") onCfg(e); });
    $("tbSlots").addEventListener("toggle",e=>{ const d=e.target; if(!d.classList||!d.classList.contains("tbdet")) return; if(d.open) openCfg.add(+d.dataset.u); else openCfg.delete(+d.dataset.u); },true);
    const s=$("tbSearch");
    s.addEventListener("focus",()=>{ adding=true; renderPick(); });
    s.addEventListener("input",()=>{ pickQ=s.value; pickI=0; adding=true; renderPick(); });
    s.addEventListener("keydown",e=>{ const L=$("tbPick")._list||[];
      if(e.key==="ArrowDown"||e.key==="ArrowUp"){ e.preventDefault(); pickI=Math.max(0,Math.min(L.length-1,pickI+(e.key==="ArrowDown"?1:-1))); renderPick(); }
      else if(e.key==="Enter"){ e.preventDefault(); if(L[pickI]) addUnit(L[pickI].id); }
      else if(e.key==="Escape"){ adding=false; renderPick(); } });
    s.addEventListener("blur",()=>setTimeout(()=>{ if(document.activeElement!==s){ adding=false; renderPick(); } },150));
    $("tbPick").addEventListener("mousedown",e=>e.preventDefault());
    $("tbPick").addEventListener("click",e=>{ const c=e.target.closest("[data-add]"); if(c) addUnit(c.dataset.add); });
    // the preset list opens below the button towards the side with room, so it never runs off the screen or under the sidebar
    $("tbPresetBox").addEventListener("toggle",e=>{ const d=e.currentTarget; if(!d.open) return; const pop=$("tbPresets"), r=d.getBoundingClientRect();
      d.classList.toggle("flip", r.left+Math.min(560,innerWidth-32)>document.documentElement.clientWidth-16 && r.right-pop.offsetWidth>=16); });
    $("tbPresets").addEventListener("click",e=>{ const b=e.target.closest("[data-deck]"); if(b&&!running) importDeck(b.dataset.deck); });
    $("tbRun").addEventListener("click",()=>runTeam());
    $("tbRunSel").addEventListener("click",()=>{ const st=cstate(S.cur), sel=new Set(units().filter(u=>pickSel.has(u.id)&&!st.builds[u.id]).map(u=>u.id)); if(sel.size) runTeam({only:sel}); });
    $("tbStop").addEventListener("click",stop);
    $("tbLockAll").addEventListener("click",()=>{ const r=curRes(); for(const u of units()){ const x=r[u.id]; if(x&&x.b&&!cstate(S.cur).builds[u.id]) lockBuild(u.id,x.b); } save(); renderTeam(); renderContent(); });
    $("tbUnlockAll").addEventListener("click",()=>{ const st=cstate(S.cur); if(team().units.some(id=>st.builds[id])&&!sure("Unlock the runes of this team? Its locked builds are removed.")) return; for(const id of team().units) delete st.builds[id]; save(); renderTeam(); renderContent(); });
    $("tbClear").addEventListener("click",()=>{ if(running) return; const st=cstate(S.cur), t0=team(); if(t0.units.length&&!t0.savedId&&!sure(multi()?"Clear this team? Its monsters and locks are removed; the other teams stay. Use Save first to keep it.":"Start a new team? This unsaved team and its locks are cleared. Use Save first to keep it.")) return;
      for(const id of t0.units) delete st.builds[id]; delete R[rk()]; st.teams[st.ti]=emptyTeam(); save(); render(); });
    $("tbRunAll").addEventListener("click",runAll);
    $("suggIn").addEventListener("change",e=>{ for(const f of e.target.files) loadFile(f); e.target.value=""; });
    $("tbSuggest").addEventListener("click",()=>{ const st=cstate(S.cur); suggest(units().filter(u=>!st.builds[u.id])); });
    $("tbTeams").addEventListener("click",e=>{ if(running) return; const st=cstate(S.cur), c=content();
      const tb=e.target.closest("[data-ti]"); if(tb){ st.ti=+tb.dataset.ti; adding=false; save(); render(); return; }
      if(e.target.closest("[data-addteam]")){ if(st.teams.length<maxTeams(c)){ st.teams.push(emptyTeam()); st.ti=st.teams.length-1; adding=false; save(); render(); $("tbSearch").focus(); } return; }
      if(e.target.closest("[data-moveteam]")&&st.ti>0){ const i=st.ti; [st.teams[i-1],st.teams[i]]=[st.teams[i],st.teams[i-1]]; st.ti=i-1; save(); render(); return; }
      if(e.target.closest("[data-delteam]")&&st.teams.length>1){ const t=team(); if(t.units.length&&!sure(`Remove ${teamLabel(c,st,t)}? Its monsters and locks are removed${t.savedId?"; the saved copy stays at the top":""}.`)) return;
        for(const id of t.units) delete st.builds[id]; delete R[rk()]; st.teams.splice(st.ti,1); st.ti=Math.max(0,st.ti-1); save(); render(); } });
    $("tbHead").addEventListener("click",e=>{ if(running) return; if(e.target.id==="tbSave") saveTeam(false); else if(e.target.id==="tbSaveNew") saveTeam(true); });
    $("tbHead").addEventListener("input",e=>{ if(e.target.id==="tbName"){ team().name=e.target.value; save(); renderTeamTabs(); } });
    $("tbHead").addEventListener("change",e=>{ if(e.target.id==="tbExcl"){ team().excl=e.target.checked; save(); renderTeamTabs(); renderTeam(); } });
    $("tbSaved").addEventListener("click",e=>{ const x=e.target.closest("[data-delsv]"); if(x){ deleteSaved(x.dataset.delsv); return; } const b=e.target.closest("[data-open]"); if(b) openSaved(b.dataset.open); });
    const opt=(id,k,f)=>$(id).addEventListener("change",e=>{ cstate(S.cur).opts[k]=f(e.target); save(); renderOpts(); });
    opt("tbOnly12","only12",t=>t.checked); $("tbLead").addEventListener("change",e=>{ cstate(S.cur).opts.lead=e.target.checked; save(); renderOpts(); renderTeam(); }); opt("tbMainLocks","mainLocks",t=>t.checked); opt("tbArtOpt","artOpt",t=>t.checked); opt("tbDepth","depth",t=>+t.value);
  }
  async function loadDungeons(){ try{ const r=await fetch("data/dungeons.json",{cache:"no-cache"}); if(r.ok){ DUN=await r.json(); render(); } }catch(e){ DUN=null; } }
  if($("v-team")){ wire(); loadDungeons(); }
  return {refresh:render, contents:CONTENTS, suggLoaded};
})();
window.TeamBuilder = TeamBuilder;
