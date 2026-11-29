'use strict';
const fs = require('node:fs');
const path = require('node:path');

function writeSkill(folder, name, description) {
  fs.mkdirSync(path.join(folder, name), { recursive: true });
  fs.writeFileSync(path.join(folder, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n`);
}

function installCodexPlugin(codexHome, id, { manifestFolder = '.codex-plugin', manifest = {}, version = '1.0.0', enabled = true } = {}) {
  const [name, marketplace] = id.split('@');
  const root = path.join(codexHome, 'plugins', 'cache', marketplace, name, version);
  fs.mkdirSync(path.join(root, manifestFolder), { recursive: true });
  fs.writeFileSync(path.join(root, manifestFolder, 'plugin.json'), JSON.stringify({ name, version, ...manifest }));
  const enabledLine = enabled === undefined ? '' : `enabled = ${enabled}\n`;
  fs.appendFileSync(path.join(codexHome, 'config.toml'), `\n[plugins."${id}"]\n${enabledLine}`);
  return root;
}

module.exports = { installCodexPlugin, writeSkill };
