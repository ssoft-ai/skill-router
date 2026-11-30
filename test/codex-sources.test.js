'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { codexHomeOf, codexRoots, sessionFolderOf } = require('../src/codex-sources');
const { enabledCodexPlugins } = require('../src/codex-config');
const { installCodexPlugin } = require('../test-support/codex');

let dir;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-router-codex-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const foldersOf = (roots, source) => roots.filter((r) => r.source === source).map((r) => r.folder);
const holdersOf = (d) => ['.claude', '.codex', '.agents', '.cursor', '.gemini', '.github', '.opencode'].map((h) => path.join(d, h, 'skills'));

test('reads every agent\'s project skill folders from the session folder up to the repository root', () => {
  const repo = path.join(dir, 'walk', 'repo');
  const session = path.join(repo, 'a', 'b');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(session, { recursive: true });
  const roots = codexRoots({ codexHome: path.join(dir, 'walk', 'home', '.codex'), home: path.join(dir, 'walk', 'home'), sessionFolder: session });
  const chain = [session, path.join(repo, 'a'), repo];
  assert.deepStrictEqual(foldersOf(roots, 'project'), chain.flatMap(holdersOf));
});

test('reads the admin folder, the user skills, the skills Codex ships and ~/.agents/skills', () => {
  const home = path.join(dir, 'user', 'home');
  const codexHome = path.join(home, '.codex');
  const roots = codexRoots({ codexHome, home, platform: 'linux', env: {} });
  assert.deepStrictEqual(roots.map((r) => [r.source, r.folder]), [
    ['codex-admin', '/etc/codex/skills'],
    ['codex-user', path.join(codexHome, 'skills')],
    ['codex-system', path.join(codexHome, 'skills', '.system')],
    ['user-shared', path.join(home, '.agents', 'skills')],
  ]);
});

test('takes the Windows admin folder from ProgramData', () => {
  const roots = codexRoots({ codexHome: path.join(dir, 'w'), home: dir, platform: 'win32', env: { ProgramData: 'D:\\PD' } });
  assert.deepStrictEqual(foldersOf(roots, 'codex-admin'), ['D:\\PD\\OpenAI\\Codex\\skills']);
});

test('reads the skills of an enabled Codex plugin and not of a disabled one', () => {
  const codexHome = path.join(dir, 'plugins', '.codex');
  const on = installCodexPlugin(codexHome, 'on@m', { manifest: { skills: './more/' } });
  installCodexPlugin(codexHome, 'off@m', { enabled: false });
  const roots = codexRoots({ codexHome, home: dir });
  assert.deepStrictEqual([foldersOf(roots, 'codex-plugin:on@m'), foldersOf(roots, 'codex-plugin:off@m')], [[path.join(on, 'more')], []]);
});

test('takes a plugin table without an enabled line as enabled', () => {
  const codexHome = path.join(dir, 'implicit', '.codex');
  installCodexPlugin(codexHome, 'quiet@m', { enabled: undefined });
  assert.deepStrictEqual(enabledCodexPlugins(codexHome), ['quiet@m']);
});

test('reads a plugin by the manifest Codex picks, its local version first, then the highest', () => {
  const codexHome = path.join(dir, 'versions', '.codex');
  const claude = installCodexPlugin(codexHome, 'cc@m', { manifestFolder: '.claude-plugin' });
  installCodexPlugin(codexHome, 'v@m', { version: '1.2.0' });
  const highest = installCodexPlugin(codexHome, 'v@m', { version: '1.10.0' });
  installCodexPlugin(codexHome, 'l@m', { version: 'xyz123' });
  const local = installCodexPlugin(codexHome, 'l@m', { version: 'local' });
  const roots = codexRoots({ codexHome, home: dir });
  assert.deepStrictEqual(['cc@m', 'v@m', 'l@m'].map((id) => foldersOf(roots, `codex-plugin:${id}`)),
    [[path.join(claude, 'skills')], [path.join(highest, 'skills')], [path.join(local, 'skills')]]);
});

test('takes the session folder from sandboxCwd under either capability name', () => {
  const folder = path.join(dir, 'session');
  const uri = pathToFileURL(folder).href;
  assert.deepStrictEqual([
    sessionFolderOf({ 'codex/sandbox-state-meta': { sandboxCwd: uri } }),
    sessionFolderOf({ 'codex/sandbox-state': { sandboxCwd: uri } }),
    sessionFolderOf({}),
    sessionFolderOf({ 'codex/sandbox-state-meta': { sandboxCwd: 'not a uri' } }),
  ], [folder, folder, undefined, undefined]);
});

test('takes the Codex home from the install path when it agrees with CODEX_HOME', () => {
  const home = path.join(dir, 'agree', 'home');
  const codexHome = path.join(home, '.codex');
  const pluginRoot = path.join(codexHome, 'plugins', 'cache', 'm', 'skill-router', '1.0.0');
  fs.mkdirSync(pluginRoot, { recursive: true });
  assert.deepStrictEqual([codexHomeOf({ env: {}, home, pluginRoot }), codexHomeOf({ env: { CODEX_HOME: codexHome }, home: dir, pluginRoot })],
    [{ home: codexHome }, { home: codexHome }]);
});

test('names both folders when the install path and the Codex home disagree', () => {
  const pluginRoot = path.join(dir, 'disagree', 'other', 'plugins', 'cache', 'm', 'skill-router', '1.0.0');
  fs.mkdirSync(pluginRoot, { recursive: true });
  const home = path.join(dir, 'disagree', 'home');
  assert.deepStrictEqual(codexHomeOf({ env: {}, home, pluginRoot }),
    { mismatch: { installed: path.join(dir, 'disagree', 'other'), expected: path.join(home, '.codex') } });
});

test('names the plugin folder as installed when it lies outside a Codex plugin cache', () => {
  const pluginRoot = path.join(dir, 'clone', 'skill-router');
  fs.mkdirSync(pluginRoot, { recursive: true });
  const home = path.join(dir, 'clone', 'home');
  assert.deepStrictEqual(codexHomeOf({ env: {}, home, pluginRoot }), { mismatch: { installed: pluginRoot, expected: path.join(home, '.codex') } });
});

test('accepts a symlinked CODEX_HOME that resolves to the install home', () => {
  const real = path.join(dir, 'linked', 'real');
  const pluginRoot = path.join(real, 'plugins', 'cache', 'm', 'skill-router', '1.0.0');
  fs.mkdirSync(pluginRoot, { recursive: true });
  const link = path.join(dir, 'linked', 'link');
  fs.symlinkSync(real, link, 'junction');
  assert.deepStrictEqual(codexHomeOf({ env: { CODEX_HOME: link }, home: dir, pluginRoot }), { home: link });
});


test('orders the Codex roots admin, user, system, ~/.agents, project, plugins', () => {
  const repo = path.join(dir, 'order', 'repo');
  const codexHome = path.join(dir, 'order', 'home', '.codex');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  installCodexPlugin(codexHome, 'tools@m');
  const roots = codexRoots({ codexHome, home: path.join(dir, 'order', 'home'), sessionFolder: repo, platform: 'linux', env: {} });
  assert.deepStrictEqual(roots.map((r) => r.source), [
    'codex-admin', 'codex-user', 'codex-system', 'user-shared', 'project', 'project', 'project', 'project', 'project', 'project', 'project', 'codex-plugin:tools@m',
  ]);
});

