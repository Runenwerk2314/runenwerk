// Runenwerk plugin for SW Exporter (SWEX).
// Collects the in-game "Suggested" rune data (popular sets, slot 2/4/6 main stats, substats) of every monster whose
// Suggested tab you open in the game, into ONE file: runenwerk-suggested.json in the SWEX files folder.
// Load that file in Runenwerk (Team Building tab, "Load suggested data"). It is read only in your browser.
// The plugin only listens: it never sends anything to the game server. Nothing about your account is saved:
// only the monster id and the popularity counts the game shows to everyone.
// Install: copy this file into the "plugins" folder inside the SWEX files folder and restart SW Exporter.
const fs = require('fs');
const path = require('path');

const FILE = 'runenwerk-suggested.json';
const list = (a, keys) => (Array.isArray(a) ? a : []).map((x) => keys.map((k) => x[k]));

module.exports = {
  defaultConfig: { enabled: true },
  defaultConfigDetails: {},
  pluginName: 'RunenwerkSuggested',
  pluginDescription: 'Collects the in-game Suggested rune data (sets, slot 2/4/6, substats) for Runenwerk. Listens only, saves no account data.',
  init(proxy, config) {
    proxy.on('apiCommand', (req, resp) => {
      if (!config.Config.Plugins[this.pluginName].enabled) return;
      if (!req || req.command !== 'getUnitStatsRuneInfo' || !resp || resp.ret_code !== 0) return;
      const id = Number(req.unit_master_id);
      if (!id) return;
      const file = path.join(config.Config.App.filesPath, FILE);
      let data = { runenwerk: 'suggested', v: 1, units: {} };
      try {
        const old = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (old && old.runenwerk === 'suggested' && old.units) data = old;
      } catch (e) { /* first run */ }
      data.units[id] = {
        at: Date.now(),
        type: Number(req.request_type) || 0,
        sets: list(resp.runeset, ['set_list', 'count']),          // [[set ids], count]
        mains: list(resp.primary_effect, ['slot_id', 'effect_id', 'count']),   // [slot, stat, count]
        subs: list(resp.secondary_effect, ['slot_id', 'effect_id', 'count']),  // [slot, stat, count]
      };
      fs.writeFileSync(file, JSON.stringify(data));
      proxy.log({ type: 'success', source: 'plugin', name: this.pluginName, message: `Suggested runes saved for monster ${id} (${Object.keys(data.units).length} monsters in ${FILE})` });
    });
  },
};
