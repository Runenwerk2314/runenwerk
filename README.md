# Runenwerk

Free rune optimizer for **Summoners War: Sky Arena**. Load the JSON file from the [SW Exporter](https://github.com/Xzandro/sw-exporter) and Runenwerk shows you:

- **Overview**: account dashboard from your export: profile, resources, Nat 5★ collection, World Arena / Arena / guild records, rune and artifact verdicts (keep, gem, power-up, sell) with an adjustable keep line, set quality, Cairos rune and artifact pool scores (own D–S grades) and a "farm next" hint
- **Runes**: every rune with efficiency and max efficiency, filterable
- **Monsters**: final stats with runes; a click shows portrait, leader skill and skills (including your skill levels)
- **Bestiary**: search every monster and filter by element, stars, type, awakening, source, owned/missing, buffs/debuffs, skill properties and leader skill
- **Team Building**: rune a whole team in one go: Cairos Dungeon (Giant's Keep, Dragon's Lair, Necropolis, Steel Fortress, Punisher's Crypt, Spiritual Realm; up to 5 monsters), Arena offense / defense (4) and World Guild War / Siege Battle (3). Each run gives up to 3 team variants that use clearly different runes. Save teams with their runes: saved teams are shown at the top and can be opened, updated or saved as new. Monsters are optimized in priority order (monster 1 gets first pick). A rune is used once per team; runes locked for one team stay free for the other teams, like the in-game presets, unless the team reserves them (team lock). Siege Battle and World Guild War hold up to 5 teams at once: a monster can be in only one of them, and "Optimize all teams" runs them in order so no rune is used twice. Import a team from your in-game presets, see the Abyss Hard boss stats (`data/dungeons.json`) and how each build does against the wave 4 boss
- **In-game suggested runes**: the SWEX plugin `swex-plugin/RunenwerkSuggested.js` collects the game's Suggested tab (popular set combos, slot 2/4/6 main stats, substats) of each monster you open there into `runenwerk-suggested.json`. It only listens and saves no account data. Load the file in Team Building: each monster shows the suggestion, and "Use in-game suggestion" sets its sets and slot 2/4/6 (nothing is applied automatically). A note lists the team monsters that still have no suggestion.
- **Suggest limits**: per monster or for the whole team, fills goal and min / max (SPD, ACC, CRI Rate, HP / DEF, RES) from the skills, the job in the team (in-game suggested main stats help here) and the runes still free after earlier monsters and teams; a quick search loosens them until they can all be met.
- **Optimizer**: the best 6 runes per monster based on sets, main stats, min. / max. stats and weights, optionally with the best element and archetype artifact and relic for your damage skill

The file is read **only in your browser** and never uploaded. Login tokens, session keys, device data, friend and guild lists are discarded on import.

## Layout

| Path | Contents |
|---|---|
| `index.html`, `assets/` | the site (plain HTML/CSS/JS, no build step) |
| `assets/optimizer.worker.js` | optimizer (branch and bound in a Web Worker) |
| `assets/bestiary.js` | Bestiary tab (search and filters) |
| `data/monsters.json`, `data/skills.json`, `data/effects.json`, `data/meta.json` | monster, skill and effect data from SWARFARM |
| `data/names-fallback.json` | fallback monster names in case the SWARFARM data is missing |
| `images/monsters/`, `images/skills/`, `images/buffs/` | icons from the SWARFARM project |
| `scripts/sync-swarfarm.mjs` | fetches data and missing icons from SWARFARM |
| `.github/workflows/sync-swarfarm.yml` | runs the sync every Monday (or manually under *Actions*) |
| `.github/workflows/pages.yml` | publishes the site on GitHub Pages |

## Run locally

```bash
python3 -m http.server 8000   # then open http://localhost:8000
node scripts/sync-swarfarm.mjs   # fetch data + images (Node 20+)
node scripts/sync-swarfarm.mjs --no-images   # data only
```

The site has to run on a web server (not by double-clicking), because it loads `data/*.json` and the Web Worker.

## Data sources and rights

- Monster and skill data: [SWARFARM API](https://swarfarm.com/api/v2/). The API is free but rate limited, so the sync runs only once a week and downloads only missing images.
- Icons: from the [SWARFARM repository](https://github.com/swarfarm/swarfarm) (code under Apache-2.0), otherwise from swarfarm.com.
- Fallback names and efficiency formula: [SW Exporter](https://github.com/Xzandro/sw-exporter).
- Summoners War, monster names, images and game texts are the property of **Com2uS**. Runenwerk is an unofficial, non-commercial fan tool and is not affiliated with Com2uS.

Runenwerk's code is under the [MIT license](LICENSE). It does not cover game data and images.
