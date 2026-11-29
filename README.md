# Runenwerk

Kostenloser Rune-Optimizer für **Summoners War: Sky Arena**. Lade die JSON-Datei aus dem [SW Exporter](https://github.com/Xzandro/sw-exporter) und Runenwerk zeigt dir:

- **Übersicht**: Effizienz-Verteilung, Sets, Speed-Substats, beste Runen
- **Runen**: alle Runen mit Effizienz und Max-Effizienz, filterbar
- **Monster**: Endwerte mit Runen; ein Klick zeigt Bild, Leader Skill und Skills (inkl. deiner Skill-Stufen)
- **Bestiary**: alle Monster durchsuchen, nach Element, Sternen, Typ, Erweckung, Quelle, Besitz, Buffs/Debuffs, Skill-Eigenschaften und Leader Skill filtern
- **Optimizer**: beste 6 Runen je Monster nach Sets, Hauptwerten, Mindestwerten und Gewichtung

Die Datei wird **nur im Browser** gelesen und nirgendwohin hochgeladen. Login-Token, Session-Keys, Gerätedaten, Freundes- und Gildenlisten werden beim Einlesen verworfen.

## Aufbau

| Pfad | Inhalt |
|---|---|
| `index.html`, `assets/` | die Seite (reines HTML/CSS/JS, kein Build nötig) |
| `assets/optimizer.worker.js` | Optimizer (Branch-and-Bound im Web Worker) |
| `assets/bestiary.js` | Bestiary-Reiter (Suche und Filter) |
| `data/monsters.json`, `data/skills.json`, `data/effects.json`, `data/meta.json` | Monster-, Skill- und Effekt-Daten von SWARFARM |
| `data/names-fallback.json` | Monsternamen als Rückfall, falls die SWARFARM-Daten fehlen |
| `images/monsters/`, `images/skills/`, `images/buffs/` | Icons aus dem SWARFARM-Projekt |
| `scripts/sync-swarfarm.mjs` | holt Daten und fehlende Icons von SWARFARM |
| `.github/workflows/sync-swarfarm.yml` | führt den Abgleich jeden Montag aus (oder per Hand unter *Actions*) |
| `.github/workflows/pages.yml` | veröffentlicht die Seite auf GitHub Pages |

## Lokal starten

```bash
python3 -m http.server 8000   # dann http://localhost:8000 öffnen
node scripts/sync-swarfarm.mjs   # Daten + Bilder holen (Node 20+)
node scripts/sync-swarfarm.mjs --no-images   # nur Daten
```

Die Seite muss über einen Webserver laufen (nicht per Doppelklick), weil sie `data/*.json` und den Web Worker nachlädt.

## Datenquellen und Rechte

- Monster- und Skill-Daten: [SWARFARM-API](https://swarfarm.com/api/v2/). Die API ist frei, aber mengenbegrenzt; der Abgleich läuft deshalb nur einmal pro Woche und lädt nur fehlende Bilder.
- Icons: aus dem [SWARFARM-Repository](https://github.com/swarfarm/swarfarm) (Code unter Apache-2.0), sonst von swarfarm.com.
- Rückfall-Namen und Effizienz-Formel: [SW Exporter](https://github.com/Xzandro/sw-exporter).
- Summoners War, Monsternamen, Bilder und Spieltexte sind Eigentum von **Com2uS**. Runenwerk ist ein inoffizielles, nicht kommerzielles Fan-Tool und steht in keiner Verbindung zu Com2uS.

Der Code von Runenwerk steht unter der [MIT-Lizenz](LICENSE). Sie gilt nicht für Spieldaten und Bilder.
