'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));

test('the Codex manifest starts the server for Codex in the plugin folder', () => {
  assert.deepStrictEqual(read('.codex-plugin/plugin.json').mcpServers['skill-router'],
    { command: 'node', args: ['./server.js', '--agent', 'codex'], cwd: '.', env_vars: ['CODEX_HOME'] });
});

test('every manifest carries the package version and name', () => {
  const { name, version } = read('package.json');
  const manifests = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json'].map(read);
  assert.deepStrictEqual(manifests.map((m) => [m.name, m.version]), [[name, version], [name, version]]);
});
