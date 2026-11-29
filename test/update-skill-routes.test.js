'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '..', 'scripts', 'update-skill-routes.js');

test('writes the stamp the router walks again by, creating the data folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-router-stamp-'));
  try {
    const data = path.join(dir, 'data');
    const run = spawnSync(process.execPath, [script, data], { encoding: 'utf8' });
    assert.deepStrictEqual([run.status, fs.existsSync(path.join(data, 'skill-routes.stamp'))], [0, true]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the Claude Code command runs the script on the plugin data folder without asking', () => {
  const command = fs.readFileSync(path.join(__dirname, '..', 'commands', 'update-skill-routes.md'), 'utf8');
  assert.deepStrictEqual([
    command.includes('!`node "${CLAUDE_PLUGIN_ROOT}/scripts/update-skill-routes.js" "${CLAUDE_PLUGIN_DATA}"`'),
    /^allowed-tools: Bash\(node:\*\)$/m.test(command),
  ], [true, true]);
});

test('exits with status 2 when it is given no data folder', () => {
  const run = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.deepStrictEqual([run.status, run.stderr], [2, 'update-skill-routes: no data folder given\n']);
});
