"use strict";
/* Bestiary: alle Monster aus den SWARFARM-Daten durchsuchen und filtern.
   Nutzt Globals aus app.js: MONSTERS, SKILLS_BY_ID, EFFECTS, DB, esc, imgTag, skillsBlock, leaderText, dlg, ELEM. */
const Bestiary = (() => {
  const EL_ORDER = [1, 2, 3, 4, 5];
  const ARCH = [["Attack", "Angriff"], ["Defense", "Verteidigung"], ["HP", "HP"], ["Support", "Support"], ["Material", "Material"]];
  const LEADER_STATS = [["Attack Power", "ATK"], ["Defense", "DEF"], ["HP", "HP"], ["Attack Speed", "SPD"], ["Critical Rate", "Krit-Rate"], ["Critical DMG", "Krit-Schaden"], ["Resistance", "RES"], ["Accuracy", "ACC"]];
  const LEADER_AREAS = [["General", "Überall"], ["Arena", "Arena"], ["Guild", "Gilde"], ["Dungeon", "Dungeon"], ["Element", "Element"]];
  // Kurzlisten für häufig gesuchte Effekte ohne eigenes Icon
  const ENEMY_FX = [["Remove Buff", "Buffs entfernen"], ["Steal Buff", "Buffs stehlen"], ["Anti-Revive", "Keine Wiederbelebung"], ["Absorb ATB", "ATB absorbieren"], ["Decrease ATB", "ATB senken"], ["Increase Cooltime", "Abklingzeit +"], ["Destroy HP", "Max-HP zerstören"], ["Detonate Bomb", "Bomben zünden"]];
  const TEAM_FX = [["Additional Turn", "Extra-Zug"], ["Increase ATB", "ATB erhöhen"], ["Reduce Cooltime", "Abklingzeit −"], ["Heal", "Heilung"], ["Revive", "Wiederbeleben"], ["Cleanse", "Debuffs entfernen"], ["Decrease Damage", "Schaden reduzieren"], ["Ignore DEF", "DEF ignorieren"], ["Guaranteed Critical Hit", "Garantierter Krit"], ["Ally Attack", "Gemeinsamer Angriff"]];

  const F = {
    q: "", match: "all",
    el: new Set(), stars: new Set(), arch: new Set(), awaken: "max", source: "all", owned: "all",
    fx: new Set(), slot: "any", target: "any", cdOn: false, cd: 4, hitsOn: false, hits: 3, scales: "",
    lstat: new Set(), larea: new Set(),
  };
  let pool = [], familyNames = new Map(), effectByName = new Map(), ready = false, owned = new Set();

  function build() {
    const all = [...MONSTERS.values()].filter((m) => m.obtainable && !m.homunculus && m.element >= 1 && m.element <= 5);
    // Familienname = Name der unerweckten Form, damit „Lapis“ auch „Magical Archer“ findet
    familyNames = new Map();
    for (const m of all) {
      const k = m.family;
      if (!familyNames.has(k)) familyNames.set(k, new Set());
      familyNames.get(k).add(m.name.toLowerCase());
    }
    // höchste Erweckung je Familie und Element
    const maxAw = new Map();
    for (const m of all) { const k = m.family + ":" + m.element; maxAw.set(k, Math.max(maxAw.get(k) ?? -1, m.awaken)); }
    pool = all.map((m) => ({ m, isMax: m.awaken === maxAw.get(m.family + ":" + m.element), skills: m.skills.map((id) => SKILLS_BY_ID.get(id)).filter(Boolean) }));
    effectByName = new Map(EFFECTS.map((e) => [e.name, e]));
    ready = true;
  }

  /* ---------- Filter-Oberfläche ---------- */
  const chip = (group, val, label, extra = "") => `<button type="button" class="chip bchip" data-g="${group}" data-v="${esc(val)}" aria-pressed="false" ${extra}>${label}</button>`;
  function fxChip(name, label, icon) {
    const img = icon ? `<img src="images/buffs/${encodeURIComponent(icon)}" alt="" onerror="this.parentNode.classList.remove('hasicon');this.remove()">` : "";
    return `<button type="button" class="chip bchip fxchip${icon ? " hasicon" : ""}" data-g="fx" data-v="${esc(name)}" aria-pressed="false" title="${esc(name)}">${img}<span>${esc(label || name)}</span></button>`;
  }
  function renderFilters() {
    const usedFx = new Set(); for (const p of pool) for (const s of p.skills) for (const n of s.effects) usedFx.add(n);
    const fxList = EFFECTS.length ? EFFECTS.filter((e) => usedFx.has(e.name)) : [...usedFx].sort().map((n) => ({ name: n, type: "Neutral", icon: "" }));
    const debuffs = fxList.filter((e) => e.type === "Debuff"), buffs = fxList.filter((e) => e.type === "Buff");
    const curated = new Set([...ENEMY_FX, ...TEAM_FX].map((x) => x[0]));
    const rest = fxList.filter((e) => e.type !== "Debuff" && e.type !== "Buff" && !curated.has(e.name));
    const scales = new Set(); for (const p of pool) for (const s of p.skills) for (const x of s.scalesWith || []) scales.add(x);
    const hasSources = pool.some((p) => Array.isArray(p.m.sources));
    const el = document.getElementById("bFilters");
    el.innerHTML = `
      <div class="brow">
        <div class="chips">${EL_ORDER.map((e) => chip("el", e, `<span class="el el${e}"></span>${ELEM[e]}`)).join("")}</div>
        <div class="chips">${[1, 2, 3, 4, 5].map((s) => chip("stars", s, s + "★")).join("")}</div>
        <div class="chips">${ARCH.map(([v, l]) => chip("arch", v, l)).join("")}</div>
      </div>
      <div class="brow">
        <div class="chips seg" data-radio="awaken">${[["max", "Höchste Stufe"], ["0", "Unerweckt"], ["1", "Erweckt"], ["2", "2. Erweckung"]].map(([v, l]) => chip("awaken", v, l)).join("")}</div>
        <div class="chips seg" data-radio="source">${[["all", "Alle Quellen"], ["hoh", "Hall of Heroes"], ["farm", "Farmbar"], ["summon", "Beschwörung"]].map(([v, l]) => chip("source", v, l, hasSources ? "" : "disabled")).join("")}</div>
        <div class="chips seg" data-radio="owned">${[["all", "Alle"], ["owned", "In meiner Box"], ["missing", "Fehlt mir"]].map(([v, l]) => chip("owned", v, l)).join("")}</div>
      </div>
      ${hasSources ? "" : `<p class="note">Quellen-Filter ist nach dem nächsten Daten-Abgleich verfügbar.</p>`}
      <div class="bsec">
        <div class="blbl"><span class="dot bad"></span>Debuffs</div><div class="chips">${debuffs.map((e) => fxChip(e.name, null, e.icon)).join("") || `<span class="note">Nach dem nächsten Daten-Abgleich verfügbar.</span>`}</div>
        <div class="blbl"><span class="dot bad"></span>Gegen Gegner</div><div class="chips">${ENEMY_FX.filter(([n]) => usedFx.has(n)).map(([n, l]) => fxChip(n, l, "")).join("")}</div>
        <div class="blbl"><span class="dot good"></span>Buffs</div><div class="chips">${buffs.map((e) => fxChip(e.name, null, e.icon)).join("") || `<span class="note">Nach dem nächsten Daten-Abgleich verfügbar.</span>`}</div>
        <div class="blbl"><span class="dot good"></span>Fürs Team</div><div class="chips">${TEAM_FX.filter(([n]) => usedFx.has(n)).map(([n, l]) => fxChip(n, l, "")).join("")}</div>
        <div class="blbl">Weitere</div><details><summary class="note">${rest.length} weitere Effekte</summary><div class="chips" style="margin-top:6px">${rest.map((e) => fxChip(e.name, null, "")).join("")}</div></details>
      </div>
      <div class="bsec">
        <div class="blbl"><span class="dot info"></span>Skill</div>
        <div class="brow tight">
          <div class="chips seg" data-radio="slot">${[["any", "Jeder Skill"], ["1", "S1"], ["2", "S2"], ["3", "S3"], ["4", "S4"]].map(([v, l]) => chip("slot", v, l)).join("")}</div>
          <div class="chips seg" data-radio="target">${[["any", "Jedes Ziel"], ["aoe", "Flächenangriff"], ["single", "Einzelziel"]].map(([v, l]) => chip("target", v, l)).join("")}</div>
          <label class="check"><input type="checkbox" id="bCdOn"> Abklingzeit ≤ <input type="number" id="bCd" min="1" max="9" value="4" aria-label="Abklingzeit höchstens"></label>
          <label class="check"><input type="checkbox" id="bHitsOn"> Treffer ≥ <input type="number" id="bHits" min="1" max="12" value="3" aria-label="Treffer mindestens"></label>
          <select id="bScales" aria-label="Skaliert mit"><option value="">Skaliert mit …</option>${[...scales].sort().map((x) => `<option>${esc(x)}</option>`).join("")}</select>
        </div>
        <div class="blbl"><span class="dot info"></span>Leader</div>
        <div class="brow tight">
          <div class="chips">${LEADER_STATS.map(([v, l]) => chip("lstat", v, l)).join("")}</div>
          <div class="chips">${LEADER_AREAS.map(([v, l]) => chip("larea", v, l)).join("")}</div>
        </div>
      </div>`;
    syncChips();
  }
  function syncChips() {
    document.querySelectorAll("#bFilters .bchip").forEach((b) => {
      const g = b.dataset.g, v = b.dataset.v, cur = F[g];
      const on = cur instanceof Set ? cur.has(["el", "stars"].includes(g) ? +v : v) : String(cur) === v;
      b.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("#bMatch .chip").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === F.match)));
  }

  /* ---------- Filterlogik ---------- */
  function skillOk(s) {
    if (F.slot !== "any" && s.slot !== +F.slot) return false;
    if (F.target === "aoe" && !s.aoe) return false;
    if (F.target === "single" && s.aoe) return false;
    if (F.cdOn && (s.cooltime || 1) > F.cd) return false;
    if (F.hitsOn && (s.hits || 0) < F.hits) return false;
    if (F.scales && !(s.scalesWith || []).includes(F.scales)) return false;
    return true;
  }
  const skillFilterActive = () => F.slot !== "any" || F.target !== "any" || F.cdOn || F.hitsOn || !!F.scales;
  function matches(p) {
    const m = p.m;
    if (F.el.size && !F.el.has(m.element)) return false;
    if (F.stars.size && !F.stars.has(m.natStars)) return false;
    if (F.arch.size && !F.arch.has(m.archetype)) return false;
    if (F.awaken === "max" ? !p.isMax : m.awaken !== +F.awaken) return false;
    if (F.owned !== "all") { const has = owned.has(m.id); if ((F.owned === "owned") !== has) return false; }
    if (F.source !== "all" && Array.isArray(m.sources)) {
      const src = m.sources.join(" | ").toLowerCase();
      if (F.source === "hoh" && !src.includes("hall of heroes")) return false;
      if (F.source === "farm" && !m.farmable) return false;
      if (F.source === "summon" && !/scroll|summon|stone/.test(src)) return false;
    }
    if (F.lstat.size || F.larea.size) {
      const l = m.leader; if (!l) return false;
      if (F.lstat.size && !F.lstat.has(l.stat)) return false;
      if (F.larea.size && !F.larea.has(l.area)) return false;
    }
    if (F.q) {
      const q = F.q;
      const fam = familyNames.get(m.family);
      if (!m.name.toLowerCase().includes(q) && !(fam && [...fam].some((n) => n.includes(q)))) return false;
    }
    const sk = p.skills.filter(skillOk);
    if (skillFilterActive() && !sk.length) return false;
    if (F.fx.size) {
      const have = new Set(); for (const s of sk) for (const n of s.effects) have.add(n);
      const want = [...F.fx];
      if (F.match === "all" ? !want.every((n) => have.has(n)) : !want.some((n) => have.has(n))) return false;
    }
    return true;
  }

  /* ---------- Raster ---------- */
  function render() {
    if (!ready) return;
    const list = pool.filter(matches);
    const by = new Map(EL_ORDER.map((e) => [e, []]));
    for (const p of list) by.get(p.m.element).push(p);
    for (const arr of by.values()) arr.sort((a, b) => b.m.natStars - a.m.natStars || a.m.name.localeCompare(b.m.name));
    document.getElementById("bSummary").innerHTML = `<strong>${list.length.toLocaleString("de-DE")}</strong> Monster ${EL_ORDER.map((e) => `<span class="bcount"><span class="el el${e}"></span>${by.get(e).length}</span>`).join("")}`;
    const out = [];
    for (const e of EL_ORDER) {
      const arr = by.get(e); if (!arr.length) continue;
      let lastStar = null, tiles = "";
      for (const p of arr) {
        if (p.m.natStars !== lastStar) { lastStar = p.m.natStars; tiles += `<div class="bstar">${"★".repeat(lastStar)}</div>`; }
        tiles += `<button type="button" class="btile${owned.has(p.m.id) ? " own" : ""}" data-id="${p.m.id}" title="${esc(p.m.name)}">
          <span class="bimg">${imgTag("monsters", p.m.image, "", "")}</span><span class="bname">${esc(p.m.name)}</span></button>`;
      }
      out.push(`<section class="bgroup"><h3><span class="el el${e}"></span>${ELEM[e]} <span class="note">${arr.length}</span></h3><div class="bgrid">${tiles}</div></section>`);
    }
    document.getElementById("bGrid").innerHTML = out.join("") || `<div class="empty">Kein Monster passt zu diesen Filtern.</div>`;
  }

  /* ---------- Detail ---------- */
  function show(id) {
    const m = MONSTERS.get(+id); if (!m) return;
    const skills = m.skills.map((sid) => ({ s: SKILLS_BY_ID.get(sid), lv: null })).filter((x) => x.s).sort((a, b) => a.s.slot - b.s.slot);
    const ls = leaderText(m.leader), b = m.base || {};
    const stats = [["HP", b.hp], ["ATK", b.atk], ["DEF", b.def], ["SPD", b.spd], ["KR", b.cr, "%"], ["KS", b.cd, "%"], ["RES", b.res, "%"], ["ACC", b.acc, "%"]];
    const unit = DB && DB.units.find((u) => u.master === m.id);
    document.getElementById("monBody").innerHTML = `
      <div class="mhead">
        ${imgTag("monsters", m.image, m.name, "mimg")}
        <div class="mtitle">
          <h2 id="monTitle"><span class="el el${m.element}"></span>${esc(m.name)}</h2>
          <p class="note">${esc(ELEM[m.element] || "")} · natürlich ${m.natStars}★ · ${esc(m.archetype || "")} · ${["unerweckt", "erweckt", "2. Erweckung"][m.awaken] || ""}${owned.has(m.id) ? " · in deiner Box" : ""}</p>
          ${ls ? `<p><span class="pill">Leader</span> ${esc(ls)}</p>` : ""}
          ${Array.isArray(m.sources) && m.sources.length ? `<p class="note">Quelle: ${m.sources.map(esc).join(", ")}</p>` : ""}
        </div>
      </div>
      <div><h3>Grundwerte (Max-Level, ohne Runen)</h3>
        <div class="statline">${stats.map(([l, v, u]) => `<div class="stat"><b>${l}</b>${v == null ? "–" : Number(v).toLocaleString("de-DE") + (u || "")}</div>`).join("")}</div>
      </div>
      ${skillsBlock(skills)}
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${unit ? `<button class="btn primary" type="button" id="monOpt">Im Optimizer öffnen</button>` : ""}
        <button class="btn" type="button" id="monClose2">Schließen</button>
      </div>`;
    if (unit) document.getElementById("monOpt").onclick = () => { dlg.close(); openUnit(unit.id); };
    document.getElementById("monClose2").onclick = () => dlg.close();
    dlg.showModal();
  }

  /* ---------- Verdrahtung ---------- */
  function wire() {
    const root = document.getElementById("v-bestiary");
    root.addEventListener("click", (e) => {
      const t = e.target.closest(".btile"); if (t) { show(t.dataset.id); return; }
      const b = e.target.closest(".bchip"); if (b && !b.disabled) {
        const g = b.dataset.g, raw = b.dataset.v;
        if (F[g] instanceof Set) { const v = ["el", "stars"].includes(g) ? +raw : raw; F[g].has(v) ? F[g].delete(v) : F[g].add(v); }
        else F[g] = raw;
        syncChips(); render(); return;
      }
      const mm = e.target.closest("#bMatch .chip"); if (mm) { F.match = mm.dataset.v; syncChips(); render(); return; }
    });
    root.addEventListener("input", (e) => {
      const id = e.target.id;
      if (id === "bSearch") F.q = e.target.value.trim().toLowerCase();
      else if (id === "bCdOn") F.cdOn = e.target.checked;
      else if (id === "bCd") F.cd = +e.target.value || 1;
      else if (id === "bHitsOn") F.hitsOn = e.target.checked;
      else if (id === "bHits") F.hits = +e.target.value || 1;
      else if (id === "bScales") F.scales = e.target.value;
      else return;
      render();
    });
    document.getElementById("bClear").addEventListener("click", () => {
      Object.assign(F, { q: "", match: "all", awaken: "max", source: "all", owned: "all", slot: "any", target: "any", cdOn: false, cd: 4, hitsOn: false, hits: 3, scales: "" });
      for (const k of ["el", "stars", "arch", "fx", "lstat", "larea"]) F[k].clear();
      document.getElementById("bSearch").value = "";
      renderFilters(); render();
    });
  }

  function init() {
    if (ready) return;
    if (!MONSTERS.size) { document.getElementById("bGrid").innerHTML = `<div class="empty">Die Monster-Daten von SWARFARM sind noch nicht geladen.</div>`; return; }
    build(); renderFilters(); wire(); render();
  }
  function refreshOwned() {
    owned = new Set(DB && !DB.demo ? DB.units.map((u) => u.master) : []);
    init(); render();
  }
  return { init, refreshOwned, show };
})();
window.Bestiary = Bestiary;
