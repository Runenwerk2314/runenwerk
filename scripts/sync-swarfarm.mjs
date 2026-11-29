#!/usr/bin/env node
// Holt Monster- und Skill-Daten von der SWARFARM-API und speichert sie als JSON in data/.
// Lädt fehlende Monster- und Skill-Icons nach images/ (zuerst aus dem SWARFARM-GitHub-Repo, sonst von swarfarm.com).
// Node 20+, keine Abhängigkeiten. Aufruf: node scripts/sync-swarfarm.mjs [--no-images]
//
// Umgebungsvariablen (für Tests):
//   SWARFARM_API   Basis-URL der API      (Standard: https://swarfarm.com/api/v2)
//   SWARFARM_IMG   Basis-URL der Bilder   (Standard: https://swarfarm.com/static/herders/images)
//   SWARFARM_RAW   Bilder im GitHub-Repo  (Standard: https://raw.githubusercontent.com/swarfarm/swarfarm/master/herders/static/herders/images)
//   OUT_DIR        Zielordner             (Standard: Repo-Wurzel)

import { mkdir, writeFile, readFile, access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const API = process.env.SWARFARM_API || "https://swarfarm.com/api/v2";
const IMG = process.env.SWARFARM_IMG || "https://swarfarm.com/static/herders/images";
const RAW = process.env.SWARFARM_RAW || "https://raw.githubusercontent.com/swarfarm/swarfarm/master/herders/static/herders/images";
const ROOT = resolve(process.env.OUT_DIR || join(dirname(fileURLToPath(import.meta.url)), ".."));
const WITH_IMAGES = !process.argv.includes("--no-images");
const UA = "Runenwerk-Sync (community rune optimizer; +https://github.com/Runenwerk2314/runenwerk)";
const PAUSE_MS = Number(process.env.SYNC_PAUSE_MS ?? 250);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, tries = 4) {
  for (let i = 1; ; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (res.ok) return res.json();
    if (i >= tries || (res.status < 500 && res.status !== 429)) throw new Error(`${res.status} ${res.statusText} für ${url}`);
    const wait = Number(res.headers.get("retry-after")) * 1000 || 2000 * i;
    console.warn(`  ${res.status} – neuer Versuch in ${wait / 1000}s`);
    await sleep(wait);
  }
}

async function getAll(path) {
  let url = `${API}/${path}/?format=json&page_size=500`;
  const all = [];
  while (url) {
    const page = await getJson(url);
    all.push(...page.results);
    url = page.next;
    if (url) await sleep(PAUSE_MS);
  }
  return all;
}

const ELEMENT = { Water: 1, Fire: 2, Wind: 3, Light: 4, Dark: 5, Pure: 6 };

function compactMonster(m) {
  const ls = m.leader_skill;
  return {
    id: m.com2us_id,
    family: m.family_id,
    name: m.name,
    element: ELEMENT[m.element] || 0,
    archetype: m.archetype,
    natStars: m.natural_stars,
    baseStars: m.base_stars,
    awaken: m.awaken_level,
    obtainable: m.obtainable,
    homunculus: m.homunculus,
    image: m.image_filename || "",
    leader: ls ? { stat: ls.attribute, amount: ls.amount, area: ls.area, element: ls.element || null } : null,
    skills: m.skills || [],
    sources: (m.source || []).map((x) => x.name),
    farmable: (m.source || []).some((x) => x.farmable_source),
    fusionFood: !!m.fusion_food,
    skillUps: m.skill_ups_to_max,
    base: { hp: m.max_lvl_hp, atk: m.max_lvl_attack, def: m.max_lvl_defense, spd: m.speed, cr: m.crit_rate, cd: m.crit_damage, res: m.resistance, acc: m.accuracy },
  };
}

function compactSkill(s) {
  return {
    id: s.id,
    com2usId: s.com2us_id,
    name: s.name,
    description: s.description,
    slot: s.slot,
    cooltime: s.cooltime,
    hits: s.hits,
    passive: s.passive,
    aoe: s.aoe,
    maxLevel: s.max_level,
    levels: s.level_progress_description || [],
    multiplier: s.multiplier_formula || "",
    scalesWith: s.scales_with || [],
    icon: s.icon_filename || "",
    effects: (s.effects || []).map((e) => e.effect && e.effect.name).filter(Boolean),
    // [Effekt-ID, auf sich selbst, Flächeneffekt, Einzelziel]
    fx: (s.effects || []).filter((e) => e.effect).map((e) => [e.effect.id, e.self_effect ? 1 : 0, e.aoe ? 1 : 0, e.single_target ? 1 : 0]),
  };
}

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

async function download(folder, file) {
  const target = join(ROOT, "images", folder, file);
  if (await exists(target)) return "skip";
  for (const base of [RAW, IMG]) {
    const res = await fetch(`${base}/${folder}/${encodeURIComponent(file)}`, { headers: { "User-Agent": UA } });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      await writeFile(target, buf);
      return base === RAW ? "github" : "swarfarm";
    }
    if (base === IMG) await sleep(PAUSE_MS);
  }
  return "missing";
}

async function syncImages(folder, files) {
  await mkdir(join(ROOT, "images", folder), { recursive: true });
  const stats = { skip: 0, github: 0, swarfarm: 0, missing: 0 };
  const missing = [];
  for (const f of files) {
    const r = await download(folder, f);
    stats[r]++;
    if (r === "missing") missing.push(f);
  }
  console.log(`  images/${folder}: ${stats.skip} vorhanden, ${stats.github + stats.swarfarm} neu (${stats.github} GitHub, ${stats.swarfarm} swarfarm.com), ${stats.missing} nicht gefunden`);
  if (missing.length) console.log(`    nicht gefunden: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? " …" : ""}`);
}

async function writeJson(file, data) {
  const path = join(ROOT, "data", file);
  const text = JSON.stringify(data);
  let old = null;
  try { old = await readFile(path, "utf8"); } catch {}
  if (old === text) { console.log(`  data/${file}: unverändert`); return false; }
  await writeFile(path, text);
  console.log(`  data/${file}: ${(text.length / 1024).toFixed(0)} KB geschrieben`);
  return true;
}

async function main() {
  await mkdir(join(ROOT, "data"), { recursive: true });
  console.log("Lade Monster …");
  const monsters = (await getAll("monsters")).filter((m) => m.com2us_id).map(compactMonster);
  console.log(`  ${monsters.length} Monster`);
  console.log("Lade Skills …");
  const skills = (await getAll("skills")).map(compactSkill);
  console.log(`  ${skills.length} Skills`);
  const MIN = Number(process.env.SYNC_MIN ?? 1000);
  if (monsters.length < MIN || skills.length < MIN) throw new Error("Zu wenige Datensätze – Abbruch, damit keine kaputten Daten gespeichert werden.");

  console.log("Lade Skill-Effekte …");
  const effects = (await getAll("skill-effects")).map((e) => ({ id: e.id, name: e.name, buff: !!e.is_buff, type: e.type, icon: e.icon_filename || "" }));
  console.log(`  ${effects.length} Effekte`);
  effects.sort((a, b) => a.id - b.id);

  monsters.sort((a, b) => a.id - b.id);
  skills.sort((a, b) => a.id - b.id);
  const changed = (await writeJson("monsters.json", monsters)) | (await writeJson("skills.json", skills)) | (await writeJson("effects.json", effects));

  if (WITH_IMAGES) {
    console.log("Lade Bilder …");
    // nur Monster, die man besitzen kann, und deren Skills
    const owned = monsters.filter((m) => m.obtainable || m.homunculus);
    const skillIds = new Set(owned.flatMap((m) => m.skills));
    await syncImages("monsters", [...new Set(owned.map((m) => m.image).filter(Boolean))]);
    await syncImages("buffs", [...new Set(effects.map((e) => e.icon).filter(Boolean))]);
    await syncImages("skills", [...new Set(skills.filter((s) => skillIds.has(s.id)).map((s) => s.icon).filter(Boolean))]);
  }
  if (changed || !(await exists(join(ROOT, "data", "meta.json")))) await writeJson("meta.json", { source: "SWARFARM (swarfarm.com)", syncedAt: new Date().toISOString().slice(0, 10), monsters: monsters.length, skills: skills.length });
  console.log("Fertig.");
}

main().catch((err) => { console.error(err.message || err); process.exit(1); });
