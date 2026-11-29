'use strict';
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_TABLE = /^\[\s*plugins\.(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))\s*\]$/;
const ENABLED_LINE = /^enabled\s*=\s*(true|false)$/;

function enabledCodexPlugins(codexHome) {
  let text;
  try {
    text = fs.readFileSync(path.join(codexHome, 'config.toml'), 'utf8');
  } catch {
    return [];
  }
  const enabled = new Map();
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    const table = line.match(PLUGIN_TABLE);
    if (table) {
      current = table[1] ?? table[2] ?? table[3];
      enabled.set(current, true);
    } else if (line.startsWith('[')) {
      current = null;
    } else if (current) {
      const value = line.match(ENABLED_LINE);
      if (value) enabled.set(current, value[1] === 'true');
    }
  }
  return [...enabled].filter(([, on]) => on).map(([id]) => id);
}

module.exports = { enabledCodexPlugins };
