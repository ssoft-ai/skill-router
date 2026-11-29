'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRouter } = require('../src/router');

let dir;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-router-agent-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function writeSkill(folder, name, description) {
  fs.mkdirSync(path.join(folder, name), { recursive: true });
  fs.writeFileSync(path.join(folder, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n`);
}

const search = async (router, query) => (await router.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call',
  params: { name: 'search_skills', arguments: { query } } })).result.content[0].text;

test('a Claude Code router returns the repository skill and not the Codex skill', async () => {
  const home = path.join(dir, 'home');
  const codexHome = path.join(home, '.codex');
  const repo = path.join(dir, 'repo');
  const launch = path.join(repo, 'sub');
  writeSkill(path.join(codexHome, 'skills'), 'zebra-filing', 'Apply when zebra paperwork is filed');
  writeSkill(path.join(repo, '.claude', 'skills'), 'quokka-builds', 'Apply when quokka builds run');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(launch, { recursive: true });
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CODEX_HOME: codexHome, CLAUDE_PROJECT_DIR: launch }, home, cwd: launch });
  const found = [await search(router, 'zebra paperwork filed'), await search(router, 'quokka builds run')];
  assert.deepStrictEqual([found[0].includes('zebra-filing'), found[1].includes('quokka-builds')], [false, true]);
});

const { pathToFileURL } = require('node:url');

function codexSetup(name) {
  const home = path.join(dir, name, 'home');
  const codexHome = path.join(home, '.codex');
  const pluginRoot = path.join(codexHome, 'plugins', 'cache', 'ssoft-ai', 'skill-router', '1.0.0');
  const repo = path.join(dir, name, 'repo');
  const session = path.join(repo, 'sub');
  fs.mkdirSync(pluginRoot, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(session, { recursive: true });
  writeSkill(path.join(home, '.claude', 'skills'), 'zebra-filing', 'Apply when zebra paperwork is filed');
  writeSkill(path.join(repo, '.agents', 'skills'), 'quokka-builds', 'Apply when quokka builds run');
  writeSkill(path.join(codexHome, 'skills'), 'wombat-notes', 'Apply when wombat notes are kept');
  return { home, codexHome, pluginRoot, session };
}

const searchIn = async (router, query, meta) => (await router.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call',
  params: { name: 'search_skills', arguments: { query }, ...(meta && { _meta: meta }) } })).result.content[0].text;

test('a Codex router returns the project skill of the session folder and no Claude Code skill', async () => {
  const { home, pluginRoot, session } = codexSetup('codex-session');
  const router = createRouter({ agent: 'codex', folders: [], env: {}, home, cwd: pluginRoot, pluginRoot });
  const meta = { 'codex/sandbox-state-meta': { sandboxCwd: pathToFileURL(session).href } };
  const found = [await searchIn(router, 'zebra paperwork filed', meta), await searchIn(router, 'quokka builds run', meta)];
  assert.deepStrictEqual([found[0].includes('zebra-filing'), found[1].includes('quokka-builds')], [false, true]);
});

test('a Codex router without the session folder returns the instance skills and says the project was not searched', async () => {
  const { home, pluginRoot } = codexSetup('codex-no-session');
  const router = createRouter({ agent: 'codex', folders: [], env: {}, home, cwd: pluginRoot, pluginRoot });
  const lines = (await searchIn(router, 'wombat notes kept')).split('\n');
  assert.deepStrictEqual([lines[0], lines.at(-1)], ['wombat-notes', 'Project skills were not searched: Codex did not pass the session\'s folder.']);
});

test('a Codex router switches itself off when its install path and the Codex home disagree', () => {
  const { pluginRoot } = codexSetup('codex-mismatch');
  const other = path.join(dir, 'codex-mismatch', 'elsewhere');
  const logged = [];
  const router = createRouter({ agent: 'codex', folders: [], env: { CODEX_HOME: other }, home: dir, cwd: pluginRoot, pluginRoot, log: (line) => logged.push(line) });
  const { tools } = router.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result;
  const installed = path.dirname(path.dirname(path.dirname(path.dirname(path.dirname(pluginRoot)))));
  assert.deepStrictEqual([tools, logged], [[], [`skill-router: switched off: installed in ${installed}, while Codex's home is ${other}\n`]]);
});

test('advertises the sandbox state capabilities under Codex and not under Claude Code', () => {
  const { home, pluginRoot } = codexSetup('codex-capabilities');
  const capabilitiesOf = (agent) => createRouter({ agent, folders: [], env: {}, home, cwd: pluginRoot, pluginRoot })
    .handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).result.capabilities;
  assert.deepStrictEqual([capabilitiesOf('codex'), capabilitiesOf('claude-code')], [
    { tools: {}, experimental: { 'codex/sandbox-state-meta': {}, 'codex/sandbox-state': {} } },
    { tools: {} },
  ]);
});

test('a Claude Code router returns a skill of a folder the client lists among its roots', async () => {
  const home = path.join(dir, 'roots', 'home');
  const launch = path.join(dir, 'roots', 'launch');
  const added = path.join(dir, 'roots', 'added');
  writeSkill(path.join(added, '.claude', 'skills'), 'emu-tests', 'Apply when emu tests are written');
  fs.mkdirSync(launch, { recursive: true });
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home, cwd: launch });
  const sent = [];
  router.onSend((message) => sent.push(message));
  router.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: { roots: {} } } });
  router.handle({ jsonrpc: '2.0', method: 'notifications/initialized' });
  router.handle({ jsonrpc: '2.0', id: sent[0].id, result: { roots: [{ uri: pathToFileURL(launch).href }, { uri: pathToFileURL(added).href }] } });
  assert.strictEqual((await search(router, 'emu tests written')).split('\n')[0], 'emu-tests');
});

const { spawnSync } = require('node:child_process');
const stamp = (data) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'update-skill-routes.js'), data]);

test('a Claude Code router finds a skill far below the launch folder once the walk started at launch is done', async () => {
  const launch = path.join(dir, 'walk-wait', 'launch');
  writeSkill(path.join(launch, 'a', 'b', 'c', 'd', 'e', '.claude', 'skills'), 'kiwi-deploys', 'Apply when kiwi deploys are run');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home: path.join(dir, 'walk-wait', 'home'), cwd: launch });
  assert.strictEqual((await search(router, 'kiwi deploys run')).split('\n')[0], 'kiwi-deploys');
});

test('a Claude Code router walks below the launch folder again once the stamp changes', async () => {
  const launch = path.join(dir, 'walk-again', 'launch');
  const data = path.join(dir, 'walk-again', 'data');
  fs.mkdirSync(launch, { recursive: true });
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch, SKILL_ROUTER_DATA_DIR: data }, home: path.join(dir, 'walk-again', 'home'), cwd: launch });
  await search(router, 'anything at all');
  writeSkill(path.join(launch, 'pkg', '.claude', 'skills'), 'lynx-audits', 'Apply when lynx audits are made');
  const before = await search(router, 'lynx audits made');
  stamp(data);
  const after = await search(router, 'lynx audits made');
  assert.deepStrictEqual([before.includes('lynx-audits'), after.split('\n')[0]], [false, 'lynx-audits']);
});

test('a Claude Code router loads a skill far below the launch folder right after it starts', async () => {
  const launch = path.join(dir, 'load-wait', 'launch');
  writeSkill(path.join(launch, 'a', 'b', 'c', 'd', 'e', '.claude', 'skills'), 'ibis-reports', 'Apply when ibis reports are written');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home: path.join(dir, 'load-wait', 'home'), cwd: launch });
  const answer = await router.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'load_skill', arguments: { path: 'ibis-reports' } } });
  assert.deepStrictEqual([answer.result.isError ?? false, answer.result.content[0].text.includes('ibis-reports')], [false, true]);
});

test('a Claude Code router leaves the skills below the launch folder out of the tree in its instructions', () => {
  const launch = path.join(dir, 'tree-below', 'launch');
  writeSkill(path.join(launch, '.claude', 'skills'), 'heron-nests', 'Apply when herons nest');
  writeSkill(path.join(launch, '.claude', 'skills', 'heron-nests'), 'heron-chicks', 'Apply when heron chicks hatch');
  writeSkill(path.join(launch, 'pkg', '.claude', 'skills'), 'egret-nests', 'Apply when egrets nest');
  writeSkill(path.join(launch, 'pkg', '.claude', 'skills', 'egret-nests'), 'egret-chicks', 'Apply when egret chicks hatch');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home: path.join(dir, 'tree-below', 'home'), cwd: launch });
  const { instructions } = router.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).result;
  assert.deepStrictEqual([instructions.includes('heron-chicks'), instructions.includes('egret-chicks')], [true, false]);
});

test('the Claude Code plugin hands the server its data folder for the stamp', () => {
  const { mcpServers } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.mcp.json'), 'utf8'));
  assert.strictEqual(mcpServers['skill-router'].env.SKILL_ROUTER_DATA_DIR, '${CLAUDE_PLUGIN_DATA}');
});

function routerWithAddedFolder(name) {
  const home = path.join(dir, name, 'home');
  const config = path.join(home, '.claude');
  const launch = path.join(dir, name, 'launch');
  const added = path.join(dir, name, 'added');
  fs.mkdirSync(launch, { recursive: true });
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: launch }, home, cwd: launch });
  const sent = [];
  router.onSend((message) => sent.push(message));
  router.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: { roots: {} } } });
  router.handle({ jsonrpc: '2.0', method: 'notifications/initialized' });
  router.handle({ jsonrpc: '2.0', id: sent[0].id, result: { roots: [{ uri: pathToFileURL(launch).href }, { uri: pathToFileURL(added).href }] } });
  return { router, config, launch, added };
}

test('a Claude Code router returns a skill of an added folder beside the user skill of its name, the user skill first', async () => {
  const { router, config, added } = routerWithAddedFolder('same-name-added');
  writeSkill(path.join(config, 'skills'), 'deploy', 'Apply when gazelle releases ship');
  writeSkill(path.join(added, '.claude', 'skills'), 'deploy', 'Apply when gazelle containers ship to staging');
  const text = await search(router, 'gazelle containers staging');
  assert.deepStrictEqual([text.includes('releases ship'), text.includes('containers ship to staging'), text.indexOf('releases ship') < text.indexOf('containers ship')], [true, true, true]);
});

test('a Claude Code router returns a project skill beside the user skill of its name, the user skill first', async () => {
  const { router, config, launch } = routerWithAddedFolder('same-name-project');
  writeSkill(path.join(config, 'skills'), 'review', 'Apply when okapi reviews are written');
  writeSkill(path.join(launch, '.claude', 'skills'), 'review', 'Apply when okapi reviews are held in the project');
  const text = await search(router, 'okapi reviews project');
  assert.deepStrictEqual([text.includes('reviews are written'), text.includes('held in the project'), text.indexOf('reviews are written') < text.indexOf('held in the project')], [true, true, true]);
});
