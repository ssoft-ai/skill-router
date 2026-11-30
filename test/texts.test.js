'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { searchText } = require('../src/texts');

test('lists the copies of a name in their order, a copy sharing an earlier description under it', () => {
  const copy = (folder, description) => ({ path: path.join(folder, 'review', 'SKILL.md'), description, shown: `<${folder}>/review` });
  const results = [{ name: 'review', skills: [copy('user', 'same text'), copy('project', 'own text'), copy('plugin', 'same text'), copy('plugin2', 'same text')] }];
  assert.strictEqual(searchText(results), [
    'review',
    '  <user>/review', '  <plugin>/review', '  <plugin2>/review', '  same text',
    '  <project>/review', '  own text',
  ].join('\n'));
});
