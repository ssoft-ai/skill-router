'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { claudeCodeRoots, resolveRoots, walkNestedSkillFolders } = require('../src/sources');
const { managedSkillsFolder } = require('../src/claude-settings');
const { buildIndex } = require('../src/index');
const { enable, installPlugin, writeJson } = require('../test-support/plugins');

let dir;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-router-sources-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('searches the skills folder of a user plugin and the paths its manifest adds', () => {
  const configDir = path.join(dir, 'user-plugin', 'config');
  const installPath = installPlugin(configDir, 'catalog@example', { scope: 'user' }, { skills: ['./extra/'] });
  const roots = claudeCodeRoots({ configDir, projectDir: path.join(dir, 'p') });
  const plugin = roots.filter((r) => r.source === 'plugin:catalog@example').map((r) => r.folder);
  assert.deepStrictEqual(plugin, [path.join(installPath, 'skills'), path.join(installPath, 'extra')]);
});

test('searches a project plugin only in the project it was installed for', () => {
  const configDir = path.join(dir, 'project-plugin', 'config');
  const projectDir = path.join(dir, 'project-plugin', 'here');
  fs.mkdirSync(projectDir, { recursive: true });
  installPlugin(configDir, 'mine@m', { scope: 'project', projectPath: projectDir });
  installPlugin(configDir, 'theirs@m', { scope: 'project', projectPath: path.join(dir, 'project-plugin', 'there') });
  const roots = claudeCodeRoots({ configDir, projectDir });
  const sources = roots.map((r) => r.source).filter((s) => s.startsWith('plugin:'));
  assert.deepStrictEqual(sources, ['plugin:mine@m']);
});

test('searches a plugin only where the settings nearest the project enable it', () => {
  const configDir = path.join(dir, 'enabled', 'config');
  const projectDir = path.join(dir, 'enabled', 'project');
  for (const id of ['absent@m', 'project-on@m', 'local-off@m']) installPlugin(configDir, id, { scope: 'user' });
  const userSettings = JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'));
  delete userSettings.enabledPlugins['absent@m'];
  userSettings.enabledPlugins['project-on@m'] = false;
  writeJson(path.join(configDir, 'settings.json'), userSettings);
  enable(path.join(projectDir, '.claude', 'settings.json'), 'project-on@m', true);
  enable(path.join(projectDir, '.claude', 'settings.local.json'), 'local-off@m', false);
  const roots = claudeCodeRoots({ configDir, projectDir });
  const sources = [...new Set(roots.map((r) => r.source).filter((s) => s.startsWith('plugin:')))];
  assert.deepStrictEqual(sources, ['plugin:project-on@m']);
});

test('searches a plugin only when every plugin it depends on loads, down the chain', () => {
  const configDir = path.join(dir, 'dependencies', 'config');
  const projectDir = path.join(dir, 'dependencies', 'project');
  installPlugin(configDir, 'base@m', { scope: 'user' });
  installPlugin(configDir, 'needs-base@m', { scope: 'user' }, { dependencies: ['base'] });
  installPlugin(configDir, 'off@m', { scope: 'user' });
  installPlugin(configDir, 'needs-off@m', { scope: 'user' }, { dependencies: [{ name: 'off', marketplace: 'm' }] });
  installPlugin(configDir, 'chain@m', { scope: 'user' }, { dependencies: ['needs-off@m@^1.0'] });
  installPlugin(configDir, 'needs-missing@m', { scope: 'user' }, { dependencies: ['missing@other'] });
  enable(path.join(configDir, 'settings.json'), 'off@m', false);
  const roots = claudeCodeRoots({ configDir, projectDir });
  const sources = [...new Set(roots.map((r) => r.source).filter((s) => s.startsWith('plugin:')))];
  assert.deepStrictEqual(sources, ['plugin:base@m', 'plugin:needs-base@m']);
});

test('skips a malformed plugin entry and keeps the other folders', () => {
  const configDir = path.join(dir, 'malformed', 'config');
  const good = installPlugin(configDir, 'good@m', { scope: 'user' });
  installPlugin(configDir, 'bad-manifest@m', { scope: 'user' }, { skills: { not: 'a path' } });
  const registry = JSON.parse(fs.readFileSync(path.join(configDir, 'plugins', 'installed_plugins.json'), 'utf8'));
  registry.plugins['object@m'] = { installPath: good, scope: 'user' };
  registry.plugins['null@m'] = null;
  registry.plugins['no-path@m'] = [{ scope: 'user' }];
  writeJson(path.join(configDir, 'plugins', 'installed_plugins.json'), registry);
  for (const id of ['object@m', 'null@m', 'no-path@m']) enable(path.join(configDir, 'settings.json'), id, true);
  const roots = claudeCodeRoots({ configDir, projectDir: path.join(dir, 'p') });
  assert.deepStrictEqual(
    roots.filter((r) => r.source.startsWith('plugin:')).map((r) => r.source),
    ['plugin:good@m', 'plugin:bad-manifest@m'],
  );
  assert.ok(roots.some((r) => r.source === 'claude-user'));
});

test("searches the user's and the project's Claude Code skill folders", () => {
  const configDir = path.join(dir, 'claude', 'config');
  const projectDir = path.join(dir, 'claude', 'project');
  const managedDir = path.join(dir, 'claude', 'managed');
  const roots = claudeCodeRoots({ configDir, projectDir, managedDir });
  assert.deepStrictEqual(roots.filter((r) => r.source.startsWith('claude-')), [
    { folder: managedDir, source: 'claude-managed', scope: 'common' },
    { folder: path.join(configDir, 'skills'), source: 'claude-user', scope: 'user', excluded: [path.join(configDir, 'skills', 'synced')], hiddenBy: ['common'] },
    { folder: path.join(projectDir, '.claude', 'skills'), source: 'claude-project', scope: 'project', hiddenBy: ['common', 'user'] },
  ]);
});

test('gives each Claude Code root the scope Claude Code loads it in', () => {
  const base = path.join(dir, 'claude-scopes');
  const configDir = path.join(base, 'config');
  const projectDir = path.join(base, 'project');
  const added = path.join(base, 'added');
  const below = path.join(projectDir, 'pkg', '.claude', 'skills');
  for (const d of [projectDir, added]) fs.mkdirSync(d, { recursive: true });
  installPlugin(configDir, 'mine@m', { scope: 'user' });
  installPlugin(configDir, 'ours@m', { scope: 'project', projectPath: projectDir });
  writeJson(path.join(configDir, '.claude.json'), { oauthAccount: { organizationUuid: 'org-1', accountUuid: 'acc-1' } });
  const roots = claudeCodeRoots({ configDir, claudeStateFile: path.join(configDir, '.claude.json'), projectDir,
    managedDir: path.join(base, 'managed'), sessionRoots: [added], nestedFolders: [below] });
  const scopes = Object.fromEntries(roots.map((r) => [r.source, r.scope]));
  assert.deepStrictEqual(scopes, {
    'claude-managed': 'common',
    'claude-user': 'user',
    'claude-synced': 'user',
    'claude-project': 'project',
    'claude-nested': 'project',
    'claude-added': 'project',
    'plugin:mine@m': 'user',
    'plugin:ours@m': 'project',
  });
});

test('a user skill hides a project skill of the same name, and a plugin skill stands beside both', () => {
  const base = path.join(dir, 'claude-precedence');
  const configDir = path.join(base, 'config');
  const projectDir = path.join(base, 'project');
  const plugin = installPlugin(configDir, 'tools@m', { scope: 'user' });
  const skills = [
    [path.join(configDir, 'skills'), 'review', 'user review'],
    [path.join(projectDir, '.claude', 'skills'), 'review', 'project review'],
    [path.join(plugin, 'skills'), 'review', 'plugin review'],
    [path.join(plugin, 'skills'), 'deploy', 'plugin deploy'],
    [path.join(projectDir, '.claude', 'skills'), 'deploy', 'project deploy'],
  ];
  for (const [folder, name, text] of skills) {
    fs.mkdirSync(path.join(folder, name), { recursive: true });
    fs.writeFileSync(path.join(folder, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${text}\n---\n`);
  }
  const index = buildIndex(claudeCodeRoots({ configDir, projectDir, managedDir: path.join(base, 'managed') }));
  assert.deepStrictEqual(index.skills.map((s) => s.description).sort(), ['plugin deploy', 'plugin review', 'project deploy', 'user review']);
});

test('reads no Codex folder for Claude Code', () => {
  const env = { CODEX_HOME: path.join(dir, 'no-codex', 'cx') };
  const roots = resolveRoots({ agent: 'claude-code', folders: [], env, home: path.join(dir, 'no-codex', 'home'), cwd: path.join(dir, 'no-codex', 'cwd') });
  const foreign = roots.filter((r) => r.source.startsWith('codex') || /[\\/]\.(codex|agents)[\\/]/.test(r.folder));
  assert.deepStrictEqual(foreign, []);
});

test('reads .claude/skills of every folder from the launch folder up to the repository root', () => {
  const repo = path.join(dir, 'claude-walk', 'repo');
  const launch = path.join(repo, 'a', 'b');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(launch, { recursive: true });
  const folders = claudeCodeRoots({ configDir: path.join(dir, 'none'), projectDir: launch }).filter((r) => r.source === 'claude-project').map((r) => r.folder);
  assert.deepStrictEqual(folders, [launch, path.join(repo, 'a'), repo].map((d) => path.join(d, '.claude', 'skills')));
});

test('reads .claude/skills below the launch folder, skipping node_modules and dot folders', async () => {
  const launch = path.join(dir, 'claude-below');
  for (const sub of ['pkg/api', 'pkg/web/deep', 'node_modules/lib', '.hidden/x']) fs.mkdirSync(path.join(launch, sub, '.claude', 'skills'), { recursive: true });
  fs.mkdirSync(path.join(launch, '.claude', 'skills'), { recursive: true });
  assert.deepStrictEqual((await walkNestedSkillFolders(launch)).sort(),
    ['pkg/api', 'pkg/web/deep'].map((sub) => path.join(launch, sub, '.claude', 'skills')).sort());
});

test('reads .claude/skills at any depth below the launch folder', async () => {
  const launch = path.join(dir, 'claude-deep');
  const deep = path.join(launch, 'a', 'b', 'c', 'd', 'e', 'f');
  fs.mkdirSync(path.join(deep, '.claude', 'skills'), { recursive: true });
  assert.deepStrictEqual(await walkNestedSkillFolders(launch), [path.join(deep, '.claude', 'skills')]);
});

test('stops the walk below the launch folder after the most entries it is given', async () => {
  const launch = path.join(dir, 'claude-capped');
  for (let n = 0; n < 5; n++) fs.mkdirSync(path.join(launch, `p${n}`, '.claude', 'skills'), { recursive: true });
  assert.strictEqual((await walkNestedSkillFolders(launch, { maxEntries: 8 })).length, 3);
});

const { createNestedWalk } = require('../src/claude-code-sources');
const { nestedWalkFor } = require('../src/sources');

function countingWalk() {
  const walk = () => {
    walk.calls++;
    return new Promise(() => {});
  };
  walk.calls = 0;
  return walk;
}

test('walks below the launch folder again once per new stamp, whatever date the stamp file carries', async () => {
  const data = path.join(dir, 'stamp-dates');
  const stampFile = path.join(data, 'skill-routes.stamp');
  fs.mkdirSync(data, { recursive: true });
  const walk = countingWalk();
  const nested = createNestedWalk({ projectDir: data, dataDir: data, walk });
  const future = new Date(Date.now() + 3600000);
  fs.writeFileSync(stampFile, 'first\n');
  fs.utimesSync(stampFile, future, future);
  for (let n = 0; n < 3; n++) nested.folders();
  fs.writeFileSync(stampFile, 'second\n');
  fs.utimesSync(stampFile, future, future);
  nested.folders();
  nested.folders();
  assert.strictEqual(walk.calls, 3);
});

test('walks below the launch folder again when the stamp is written while a walk runs', () => {
  const data = path.join(dir, 'stamp-during');
  fs.mkdirSync(data, { recursive: true });
  const walk = countingWalk();
  const nested = createNestedWalk({ projectDir: data, dataDir: data, walk });
  fs.writeFileSync(path.join(data, 'skill-routes.stamp'), 'during\n');
  nested.folders();
  assert.strictEqual(walk.calls, 2);
});

test('takes a stamp left from an earlier session as already walked', () => {
  const data = path.join(dir, 'stamp-earlier');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'skill-routes.stamp'), 'earlier\n');
  const walk = countingWalk();
  const nested = createNestedWalk({ projectDir: data, dataDir: data, walk });
  nested.folders();
  assert.strictEqual(walk.calls, 1);
});

test('names on standard error a walk below the launch folder that stops at its most entries', async () => {
  const launch = path.join(dir, 'walk-capped-log');
  for (let n = 0; n < 5; n++) fs.mkdirSync(path.join(launch, `p${n}`), { recursive: true });
  const lines = [];
  for (const maxEntries of [3, 6]) await createNestedWalk({ projectDir: launch, maxEntries, log: (line) => lines.push(line) }).folders();
  assert.deepStrictEqual(lines, [`skill-router: the walk below ${launch} stopped after 3 entries\n`]);
});

test('names on standard error a walk below the launch folder that fails, and returns no folder', async () => {
  const lines = [];
  const walk = () => Promise.reject(new Error('disk gone'));
  const folders = await createNestedWalk({ projectDir: 'launch', walk, log: (line) => lines.push(line) }).folders();
  assert.deepStrictEqual([folders, lines], [[], ['skill-router: the walk below launch failed: disk gone\n']]);
});

test('walks below the launch folder only for Claude Code with no folders given', () => {
  const env = { CLAUDE_PROJECT_DIR: path.join(dir, 'none') };
  const walks = [['codex', []], ['claude-code', [dir]], ['claude-code', []]]
    .map(([agent, folders]) => nestedWalkFor({ agent, folders, env, cwd: dir }) !== null);
  assert.deepStrictEqual(walks, [false, false, true]);
});

test('reads .claude/skills of each root folder once, unless additionalDirectories lists it', () => {
  const base = path.join(dir, 'claude-added');
  const configDir = path.join(base, 'config');
  const projectDir = path.join(base, 'project');
  const added = path.join(base, 'added');
  const granted = path.join(base, 'granted');
  for (const d of [projectDir, added, granted]) fs.mkdirSync(d, { recursive: true });
  writeJson(path.join(configDir, 'settings.json'), { permissions: { additionalDirectories: [granted] } });
  const roots = claudeCodeRoots({ configDir, projectDir, sessionRoots: [projectDir, added, `${added}${path.sep}`, granted] });
  assert.deepStrictEqual(roots.filter((r) => r.source === 'claude-added').map((r) => r.folder), [path.join(fs.realpathSync.native(added), '.claude', 'skills')]);
});

test('a managed skill hides a user skill of the same name', () => {
  const base = path.join(dir, 'claude-managed');
  const configDir = path.join(base, 'config');
  const managedDir = path.join(base, 'managed');
  for (const [folder, text] of [[path.join(managedDir, 'review'), 'managed'], [path.join(configDir, 'skills', 'review'), 'user']]) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'SKILL.md'), `---\nname: review\ndescription: ${text}\n---\n`);
  }
  const index = buildIndex(claudeCodeRoots({ configDir, projectDir: path.join(base, 'p'), managedDir }));
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['managed']);
});

test('takes the managed skills folder of each platform', () => {
  assert.deepStrictEqual(['win32', 'darwin', 'linux'].map(managedSkillsFolder), [
    'C:\\Program Files\\ClaudeCode\\.claude\\skills',
    '/Library/Application Support/ClaudeCode/.claude/skills',
    '/etc/claude-code/.claude/skills',
  ]);
});

test('searches only the configured folders when some are given', () => {
  const roots = resolveRoots({ folders: ['a', 'b'], env: {}, home: dir, cwd: dir });
  assert.deepStrictEqual(roots, [
    { folder: path.resolve(dir, 'a'), source: 'configured' },
    { folder: path.resolve(dir, 'b'), source: 'configured' },
  ]);
});

const claudeFolders = (roots) => roots.filter((r) => ['claude-user', 'claude-project'].includes(r.source)).map((r) => r.folder);

test('takes the Claude Code configuration and project folders from the environment first', () => {
  const env = { CLAUDE_CONFIG_DIR: path.join(dir, 'cc'), CODEX_HOME: path.join(dir, 'cx'), CLAUDE_PROJECT_DIR: path.join(dir, 'pr') };
  const roots = resolveRoots({ agent: 'claude-code', folders: [], env, home: path.join(dir, 'home'), cwd: path.join(dir, 'cwd') });
  assert.deepStrictEqual(claudeFolders(roots), [path.join(dir, 'cc', 'skills'), path.join(dir, 'pr', '.claude', 'skills')]);
});

test('falls back to the home and working folders when the environment names none', () => {
  const home = path.join(dir, 'home');
  const cwd = path.join(dir, 'cwd');
  const roots = resolveRoots({ agent: 'claude-code', folders: [], env: {}, home, cwd });
  assert.deepStrictEqual(claudeFolders(roots), [path.join(home, '.claude', 'skills'), path.join(cwd, '.claude', 'skills')]);
});

test("lists Claude Code's managed folder first, then the user's, the project's and last the plugins'", () => {
  const configDir = path.join(dir, 'order', 'config');
  const projectDir = path.join(dir, 'order', 'project');
  installPlugin(configDir, 'tools@m', {});
  writeJson(path.join(configDir, '.claude.json'), { oauthAccount: { organizationUuid: 'org-1', accountUuid: 'acc-1' } });
  const roots = claudeCodeRoots({ configDir, claudeStateFile: path.join(configDir, '.claude.json'), projectDir });
  const sources = roots.map((r) => r.source).filter((source, n, all) => all.indexOf(source) === n);
  assert.deepStrictEqual(sources, ['claude-managed', 'claude-user', 'claude-synced', 'claude-project', 'plugin:tools@m']);
});

const account = { organizationUuid: 'org-1', accountUuid: 'acc-2' };

test('searches the claude.ai skills synced for the account Claude Code is signed in to, after the user skills', () => {
  const home = path.join(dir, 'synced', 'home');
  const configDir = path.join(dir, 'synced', 'config');
  writeJson(path.join(configDir, '.claude.json'), { oauthAccount: account });
  writeJson(path.join(home, '.claude.json'), { oauthAccount: { organizationUuid: 'org-9', accountUuid: 'acc-9' } });
  const syncedOf = (env) => resolveRoots({ agent: 'claude-code', folders: [], env, home, cwd: path.join(dir, 'synced', 'cwd') })
    .filter((r) => r.source.startsWith('claude-user') || r.source === 'claude-synced').map((r) => r.folder);
  assert.deepStrictEqual([syncedOf({ CLAUDE_CONFIG_DIR: configDir }), syncedOf({})], [
    [path.join(configDir, 'skills'), path.join(configDir, 'skills', 'synced', 'org-1_acc-2')],
    [path.join(home, '.claude', 'skills'), path.join(home, '.claude', 'skills', 'synced', 'org-9_acc-9')],
  ]);
});

test('searches no synced folder when the account Claude Code is signed in to is missing or names no plain folder', () => {
  const states = [{ userID: 'local' }, { oauthAccount: { organizationUuid: '..', accountUuid: '..' } }, { oauthAccount: { organizationUuid: 'org-1' } }];
  const synced = states.map((state, n) => {
    const configDir = path.join(dir, 'unsigned', String(n));
    writeJson(path.join(configDir, '.claude.json'), state);
    const roots = resolveRoots({ agent: 'claude-code', folders: [], env: { CLAUDE_CONFIG_DIR: configDir }, home: path.join(dir, 'unsigned', 'home'), cwd: dir });
    return roots.filter((r) => r.source === 'claude-synced');
  });
  assert.deepStrictEqual(synced, [[], [], []]);
});

test('compares a root folder and a granted folder by their real paths', () => {
  const base = path.join(dir, 'claude-real');
  const configDir = path.join(base, 'config');
  const granted = path.join(base, 'granted');
  const grantedLink = path.join(base, 'granted-link');
  const added = path.join(base, 'added');
  const addedLink = path.join(base, 'added-link');
  for (const d of [granted, added, path.join(base, 'p')]) fs.mkdirSync(d, { recursive: true });
  fs.symlinkSync(granted, grantedLink, 'junction');
  fs.symlinkSync(added, addedLink, 'junction');
  writeJson(path.join(configDir, 'settings.json'), { permissions: { additionalDirectories: [grantedLink] } });
  const roots = claudeCodeRoots({ configDir, projectDir: path.join(base, 'p'), sessionRoots: [granted, added, addedLink] });
  assert.deepStrictEqual(roots.filter((r) => r.source === 'claude-added').map((r) => r.folder), [path.join(fs.realpathSync.native(added), '.claude', 'skills')]);
});
