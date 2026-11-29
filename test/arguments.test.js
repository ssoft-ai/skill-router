'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { parseArguments } = require('../src/arguments');

test('takes the agent the plugin names and the folders after it', () => {
  assert.deepStrictEqual(parseArguments(['--agent', 'claude-code', 'a', 'b']), { agent: 'claude-code', folders: ['a', 'b'] });
});

test('takes folders alone when no agent is named', () => {
  assert.deepStrictEqual(parseArguments(['a']), { agent: undefined, folders: ['a'] });
});

test('rejects an agent it does not know and a missing agent name', () => {
  assert.throws(() => parseArguments(['--agent', 'cursor']), /unknown agent: cursor/);
  assert.throws(() => parseArguments(['--agent']), /unknown agent: /);
});
