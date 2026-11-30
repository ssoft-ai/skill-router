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

test('a Claude Code router returns a skill of the repository\'s .agents/skills', async () => {
  const repo = path.join(dir, 'agents-folder', 'repo');
  writeSkill(path.join(repo, '.agents', 'skills'), 'tapir-plans', 'Apply when tapir plans are drawn');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: repo }, home: path.join(dir, 'agents-folder', 'home'), cwd: repo });
  assert.strictEqual((await search(router, 'tapir plans drawn')).split('\n')[0], 'tapir-plans');
});

test('a Claude Code router returns skills of .codex/skills in the launch folder, .agents/skills below it and ~/.agents/skills', async () => {
  const base = path.join(dir, 'claude-every-agent');
  const launch = path.join(base, 'launch');
  const home = path.join(base, 'home');
  writeSkill(path.join(launch, '.codex', 'skills'), 'otter-codex', 'Apply when otter canoes are built');
  writeSkill(path.join(launch, 'pkg', '.agents', 'skills'), 'otter-below', 'Apply when otter kayaks are built');
  writeSkill(path.join(home, '.agents', 'skills'), 'otter-shared', 'Apply when otter rafts are built');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home, cwd: launch });
  const found = [];
  for (const word of ['canoes', 'kayaks', 'rafts']) found.push((await search(router, `otter ${word} built`)).split('\n')[0]);
  assert.deepStrictEqual(found, ['otter-codex', 'otter-below', 'otter-shared']);
});

test('a Codex router returns skills of .claude/skills in the session folder and below it', async () => {
  const { home, pluginRoot, session } = codexSetup('codex-every-agent');
  writeSkill(path.join(session, '.claude', 'skills'), 'heron-claude', 'Apply when heron canoes are built');
  writeSkill(path.join(session, 'pkg', '.claude', 'skills'), 'heron-below', 'Apply when heron kayaks are built');
  const router = createRouter({ agent: 'codex', folders: [], env: {}, home, cwd: pluginRoot, pluginRoot });
  const meta = { 'codex/sandbox-state-meta': { sandboxCwd: pathToFileURL(session).href } };
  const found = [];
  for (const word of ['canoes', 'kayaks']) found.push((await searchIn(router, `heron ${word} built`, meta)).split('\n')[0]);
  assert.deepStrictEqual(found, ['heron-claude', 'heron-below']);
});

test('a Claude Code router launched in the home folder returns no skill of the Codex user folder', async () => {
  const home = path.join(dir, 'claude-at-home', 'home');
  writeSkill(path.join(home, '.codex', 'skills'), 'zebra-codexuser', 'Apply when zebra codex users file');
  writeSkill(path.join(home, '.agents', 'skills'), 'zebra-shared', 'Apply when zebra shared users file');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: home }, home, cwd: home });
  const text = await search(router, 'zebra users file');
  assert.deepStrictEqual([text.includes('zebra-codexuser'), text.includes('zebra-shared')], [false, true]);
});

test('a Codex router whose session folder is the home folder returns no skill of the Claude Code user folder', async () => {
  const { home, pluginRoot } = codexSetup('codex-at-home');
  writeSkill(path.join(home, '.claude', 'skills'), 'yak-claudeuser', 'Apply when yak claude users file');
  const router = createRouter({ agent: 'codex', folders: [], env: {}, home, cwd: pluginRoot, pluginRoot });
  const meta = { 'codex/sandbox-state-meta': { sandboxCwd: pathToFileURL(home).href } };
  assert.strictEqual((await searchIn(router, 'yak claude users file', meta)).includes('yak-claudeuser'), false);
});

test('a Codex router walks below each session folder it is given', async () => {
  const { home, pluginRoot, session } = codexSetup('codex-two-sessions');
  const second = path.join(dir, 'codex-two-sessions', 'other');
  writeSkill(path.join(second, 'pkg', '.claude', 'skills'), 'lemur-drills', 'Apply when lemur drills run');
  const router = createRouter({ agent: 'codex', folders: [], env: {}, home, cwd: pluginRoot, pluginRoot });
  const metaOf = (folder) => ({ 'codex/sandbox-state-meta': { sandboxCwd: pathToFileURL(folder).href } });
  await searchIn(router, 'lemur drills run', metaOf(session));
  assert.strictEqual((await searchIn(router, 'lemur drills run', metaOf(second))).split('\n')[0], 'lemur-drills');
});

test('a Claude Code router launched in the Codex home returns no skill of a Codex plugin', async () => {
  const home = path.join(dir, 'claude-in-codex-home', 'home');
  const codexHome = path.join(home, '.codex');
  writeSkill(path.join(codexHome, 'plugins', 'cache', 'm', 'p', '1.0.0', '.agents', 'skills'), 'gnu-plugin', 'Apply when gnu plugin herds graze');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: codexHome }, home, cwd: codexHome });
  assert.strictEqual((await search(router, 'gnu plugin herds graze')).includes('gnu-plugin'), false);
});

test('a Codex router whose session folder is the Claude Code configuration folder returns no skill of a Claude Code plugin', async () => {
  const { home, pluginRoot } = codexSetup('codex-in-claude-home');
  const config = path.join(home, '.claude');
  writeSkill(path.join(config, 'plugins', 'cache', 'm', 'p', '1.0.0', 'tools', '.claude', 'skills'), 'ibex-plugin', 'Apply when ibex plugin flocks climb');
  const router = createRouter({ agent: 'codex', folders: [], env: {}, home, cwd: pluginRoot, pluginRoot });
  const meta = { 'codex/sandbox-state-meta': { sandboxCwd: pathToFileURL(config).href } };
  assert.strictEqual((await searchIn(router, 'ibex plugin flocks climb', meta)).includes('ibex-plugin'), false);
});

test('a Claude Code router returns skills of the Copilot, Cursor, Gemini CLI and OpenCode project folders', async () => {
  const launch = path.join(dir, 'other-tools', 'launch');
  const holders = { '.github': 'copilot', '.cursor': 'cursor', '.gemini': 'gemini', '.opencode': 'opencode' };
  for (const [holder, tool] of Object.entries(holders)) writeSkill(path.join(launch, holder, 'skills'), `puma-${tool}`, `Apply when puma ${tool} jobs ship`);
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home: path.join(dir, 'other-tools', 'home'), cwd: launch });
  const found = [];
  for (const tool of Object.values(holders)) found.push((await search(router, `puma ${tool} jobs ship`)).split('\n')[0]);
  assert.deepStrictEqual(found, Object.values(holders).map((tool) => `puma-${tool}`));
});

test('a Claude Code router launched in the home folder returns no skill of the Cursor or Gemini CLI user folders', async () => {
  const home = path.join(dir, 'other-tools-home', 'home');
  const own = { copilot: ['.copilot'], cursor: ['.cursor'], gemini: ['.gemini'], opencode: ['.config', 'opencode'] };
  for (const [tool, parts] of Object.entries(own)) writeSkill(path.join(home, ...parts, 'skills'), `lynx-${tool}`, `Apply when lynx ${tool} jobs ship`);
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: home }, home, cwd: home });
  const text = await search(router, 'lynx copilot cursor gemini opencode jobs ship');
  assert.deepStrictEqual(Object.keys(own).filter((tool) => text.includes(`lynx-${tool}`)), []);
});

test('a Claude Code router launched inside the Copilot or OpenCode user folder returns no skill held there', async () => {
  const home = path.join(dir, 'inside-tool-home', 'home');
  const found = [];
  for (const [tool, parts] of [['copilot', ['.copilot']], ['opencode', ['.config', 'opencode']]]) {
    const own = path.join(home, ...parts);
    writeSkill(path.join(own, 'installed', 'p', '.github', 'skills'), `mink-${tool}`, `Apply when mink ${tool} jobs ship`);
    const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: own }, home, cwd: own });
    if ((await search(router, `mink ${tool} jobs ship`)).includes(`mink-${tool}`)) found.push(tool);
  }
  assert.deepStrictEqual(found, []);
});

test('a Claude Code router names each copy of a skill by a root tag and the path from it, with / between names', async () => {
  const { router, config, added } = routerWithAddedFolder('tagged-copies');
  writeSkill(path.join(config, 'skills'), 'deploy', 'Apply when gazelle releases ship');
  writeSkill(path.join(added, '.claude', 'skills'), 'deploy', 'Apply when gazelle containers ship to staging');
  const folders = (await search(router, 'gazelle containers staging')).split('\n').filter((line) => /^ {2}</.test(line)).map((line) => line.trim());
  assert.deepStrictEqual(folders, ['<user>/deploy', '<added added>/.claude/skills/deploy']);
});

test('a Claude Code router names shared and project skills by their tags, a folder above the launch folder by ..', async () => {
  const home = path.join(dir, 'tagged-project', 'home');
  const repo = path.join(dir, 'tagged-project', 'repo');
  const launch = path.join(repo, 'sub');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeSkill(path.join(home, '.agents', 'skills'), 'koala-shared', 'Apply when koala shared notes are kept');
  writeSkill(path.join(repo, '.agents', 'skills'), 'koala-root', 'Apply when koala root notes are kept');
  writeSkill(path.join(launch, 'pkg', '.github', 'skills'), 'koala-below', 'Apply when koala below notes are kept');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home, cwd: launch });
  const text = await search(router, 'koala notes kept');
  assert.deepStrictEqual(['<user-shared>/koala-shared', '<project>/../.agents/skills/koala-root', '<project>/pkg/.github/skills/koala-below'].map((shown) => text.includes(`  ${shown}\n`)),
    [true, true, true]);
});

test('a Claude Code router loads a skill by the path it shows and answers with that path and the real folder', async () => {
  const { router, added } = routerWithAddedFolder('tagged-load');
  writeSkill(path.join(added, '.claude', 'skills'), 'tern-maps', 'Apply when tern maps are drawn');
  const answer = await router.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'load_skill', arguments: { path: '<added added>/.claude/skills/tern-maps' } } });
  const real = fs.realpathSync.native(path.join(added, '.claude', 'skills', 'tern-maps')).split(path.sep).join('/');
  assert.deepStrictEqual(answer.result.content[0].text.split('\n').slice(0, 2), ['Skill: <added added>/.claude/skills/tern-maps', `Skill folder: ${real}`]);
});

test('a Claude Code router refuses a path end two skills share, naming the tagged path of each', async () => {
  const { router, config, added } = routerWithAddedFolder('tagged-refusal');
  writeSkill(path.join(config, 'skills'), 'heron', 'Apply when herons nest');
  writeSkill(path.join(added, '.claude', 'skills'), 'heron', 'Apply when herons fly');
  const answer = await router.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'load_skill', arguments: { path: 'heron' } } });
  const text = answer.result.content[0].text;
  assert.deepStrictEqual([answer.result.isError, text.includes('<user>/heron'), text.includes('<added added>/.claude/skills/heron')], [true, true, true]);
});

const { enable, writeJson } = require('../test-support/plugins');

test('a Claude Code router names a skill of a linked project skill folder by the link\'s place', async () => {
  const base = path.join(dir, 'linked-project-root');
  const launch = path.join(base, 'launch');
  writeSkill(path.join(base, 'dotfiles', 'skills'), 'puffin-review', 'Apply when puffin reviews run');
  fs.mkdirSync(path.join(launch, '.claude'), { recursive: true });
  fs.symlinkSync(path.join(base, 'dotfiles', 'skills'), path.join(launch, '.claude', 'skills'), 'junction');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home: path.join(base, 'home'), cwd: launch });
  assert.strictEqual((await search(router, 'puffin reviews run')).split('\n')[1], '  <project>/.claude/skills/puffin-review');
});

test('a Claude Code router names two installs of one plugin apart, and loads each by the path it shows', async () => {
  const base = path.join(dir, 'two-installs');
  const config = path.join(base, 'home', '.claude');
  const launch = path.join(base, 'launch');
  fs.mkdirSync(launch, { recursive: true });
  const installs = [path.join(base, 'user-install'), path.join(base, 'project-install')];
  for (const [n, installPath] of installs.entries()) {
    writeJson(path.join(installPath, '.claude-plugin', 'plugin.json'), { name: 'a' });
    writeSkill(path.join(installPath, 'skills'), 'deploy', `Apply when wren deploys run ${n}`);
  }
  enable(path.join(config, 'settings.json'), 'a@m', true);
  writeJson(path.join(config, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'a@m': [
    { scope: 'user', installPath: installs[0], version: '1.0.0' },
    { scope: 'project', installPath: installs[1], version: '1.0.0', projectPath: launch },
  ] } });
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: launch }, home: path.join(base, 'home'), cwd: launch });
  const shown = (await search(router, 'wren deploys run')).split('\n').filter((line) => /^ {2}</.test(line)).map((line) => line.trim());
  const loaded = [];
  for (const target of shown) {
    const answer = await router.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'load_skill', arguments: { path: target } } });
    loaded.push(answer.result.content[0].text.split('\n')[0]);
  }
  assert.deepStrictEqual([new Set(shown).size, loaded], [2, shown.map((target) => `Skill: ${target}`)]);
});

test('a Claude Code router names a plugin skill by the plugin tag and the path from its install folder', async () => {
  const base = path.join(dir, 'plugin-path');
  const config = path.join(base, 'home', '.claude');
  const launch = path.join(base, 'launch');
  fs.mkdirSync(launch, { recursive: true });
  const installPath = path.join(base, 'install');
  writeJson(path.join(installPath, '.claude-plugin', 'plugin.json'), { name: 'tools' });
  writeSkill(path.join(installPath, 'skills'), 'grebe-builds', 'Apply when grebe builds run');
  enable(path.join(config, 'settings.json'), 'tools@m', true);
  writeJson(path.join(config, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'tools@m': [{ scope: 'user', installPath, version: '1.0.0' }] } });
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: launch }, home: path.join(base, 'home'), cwd: launch });
  assert.strictEqual((await search(router, 'grebe builds run')).split('\n')[1], '  <plugin tools@m>/skills/grebe-builds');
});

test('a Claude Code router names a plugin enabled at two scopes from one install folder by its id', async () => {
  const base = path.join(dir, 'one-install-two-scopes');
  const config = path.join(base, 'home', '.claude');
  const launch = path.join(base, 'launch');
  fs.mkdirSync(launch, { recursive: true });
  const installPath = path.join(base, 'install');
  writeJson(path.join(installPath, '.claude-plugin', 'plugin.json'), { name: 'a' });
  writeSkill(path.join(installPath, 'skills'), 'deploy', 'Apply when shrike deploys run');
  enable(path.join(config, 'settings.json'), 'a@m', true);
  writeJson(path.join(config, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'a@m': [
    { scope: 'user', installPath, version: '1.0.0' },
    { scope: 'project', installPath, version: '1.0.0', projectPath: launch },
  ] } });
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: launch }, home: path.join(base, 'home'), cwd: launch });
  assert.strictEqual((await search(router, 'shrike deploys run')).split('\n')[1], '  <plugin a@m>/skills/deploy');
});

test('a Claude Code router launched in a linked folder loads a skill above it by the .. path it shows', async () => {
  const base = path.join(dir, 'linked-launch');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeSkill(path.join(repo, '.agents', 'skills'), 'heron-maps', 'Apply when heron maps are drawn');
  fs.mkdirSync(path.join(base, 'elsewhere', 'sub'), { recursive: true });
  writeSkill(path.join(base, 'elsewhere', '.agents', 'skills'), 'heron-maps', 'Apply when impostor maps are drawn');
  fs.symlinkSync(path.join(base, 'elsewhere', 'sub'), path.join(repo, 'sub'), 'junction');
  const launch = path.join(repo, 'sub');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home: path.join(base, 'home'), cwd: launch });
  const shown = (await search(router, 'heron maps drawn')).split('\n')[1].trim();
  const answer = await router.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'load_skill', arguments: { path: shown } } });
  assert.deepStrictEqual([shown, answer.result.content[0].text.split('\n')[0]], ['<project>/../.agents/skills/heron-maps', 'Skill: <project>/../.agents/skills/heron-maps']);
});

const { installCodexPlugin } = require('../test-support/codex');
const loadAnswer = async (router, target) => (await router.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call',
  params: { name: 'load_skill', arguments: { path: target } } })).result.content[0].text;
const shownOf = (text) => text.split('\n').filter((line) => /^ {2}</.test(line)).map((line) => line.trim());

test('a Codex router names its skills by the tags of their roots', async () => {
  const { home, codexHome, pluginRoot, session } = codexSetup('codex-tags');
  writeSkill(path.join(codexHome, 'skills', '.system'), 'yak-builtin', 'Apply when yak builtin herds move');
  writeSkill(path.join(home, '.agents', 'skills'), 'yak-shared', 'Apply when yak shared herds move');
  writeSkill(path.join(codexHome, 'skills'), 'yak-user', 'Apply when yak user herds move');
  writeSkill(path.join(session, '.codex', 'skills'), 'yak-project', 'Apply when yak project herds move');
  writeSkill(path.join(installCodexPlugin(codexHome, 'tools@m'), 'skills'), 'yak-plugin', 'Apply when yak plugin herds move');
  const programData = path.join(dir, 'codex-tags', 'programdata');
  writeSkill(path.join(programData, 'OpenAI', 'Codex', 'skills'), 'yak-managed', 'Apply when yak managed herds move');
  const router = createRouter({ agent: 'codex', folders: [], env: { ProgramData: programData }, home, cwd: pluginRoot, pluginRoot });
  const meta = { 'codex/sandbox-state-meta': { sandboxCwd: pathToFileURL(session).href } };
  const shown = shownOf(await searchIn(router, 'yak herds move', meta)).sort();
  const expected = ['<builtin>/yak-builtin', '<user-shared>/yak-shared', '<user>/yak-user', '<project>/.codex/skills/yak-project', '<plugin tools@m>/skills/yak-plugin',
    ...(process.platform === 'win32' ? ['<managed>/yak-managed'] : [])].sort();
  assert.deepStrictEqual(shown, expected);
});

test('a Claude Code router names a skill of the claude.ai account by <account>', async () => {
  const home = path.join(dir, 'account-tag', 'home');
  const config = path.join(home, '.claude');
  const launch = path.join(dir, 'account-tag', 'launch');
  fs.mkdirSync(launch, { recursive: true });
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, '.claude.json'), JSON.stringify({ oauthAccount: { organizationUuid: 'org-1', accountUuid: 'acc-1' } }));
  writeSkill(path.join(config, 'skills', 'synced', 'org-1_acc-1'), 'ibis-notes', 'Apply when ibis notes are kept');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: launch }, home, cwd: launch });
  assert.deepStrictEqual(shownOf(await search(router, 'ibis notes kept')), ['<account>/ibis-notes']);
});

test('a router given folders names their skills by <folder NAME>, by the path where names repeat, and reads no other folder', async () => {
  const base = path.join(dir, 'given-folders');
  const folders = [path.join(base, 'a'), path.join(base, 'x', 'b'), path.join(base, 'y', 'b')];
  for (const [n, folder] of folders.entries()) writeSkill(folder, `rook-${n}`, `Apply when rook ${n} moves`);
  writeSkill(path.join(base, 'home', '.claude', 'skills'), 'rook-home', 'Apply when rook home moves');
  const router = createRouter({ folders, env: {}, home: path.join(base, 'home'), cwd: base });
  const slashed = (folder) => path.resolve(folder).split(path.sep).join('/');
  assert.deepStrictEqual(shownOf(await search(router, 'rook moves')).sort(),
    ['<folder a>/rook-0', `<folder ${slashed(folders[1])}>/rook-1`, `<folder ${slashed(folders[2])}>/rook-2`].sort());
});

test('a Claude Code router loads a tagged path written with the system\'s separator or through .., and refuses a tag no root has', async () => {
  const base = path.join(dir, 'tagged-forms');
  const repo = path.join(base, 'repo');
  const launch = path.join(repo, 'sub');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(launch, { recursive: true });
  writeSkill(path.join(repo, '.agents', 'skills'), 'stork-plans', 'Apply when stork plans are drawn');
  const router = createRouter({ agent: 'claude-code', folders: [], env: { CLAUDE_PROJECT_DIR: launch }, home: path.join(base, 'home'), cwd: launch });
  const firstLine = async (target) => (await loadAnswer(router, target)).split('\n')[0];
  assert.deepStrictEqual([await firstLine('<project>/../.agents/skills/stork-plans'), await firstLine(['<project>', '..', '.agents', 'skills', 'stork-plans'].join(path.sep)), await firstLine('<user>/stork-plans')],
    ['Skill: <project>/../.agents/skills/stork-plans', 'Skill: <project>/../.agents/skills/stork-plans', 'no installed skill at this path: <user>/stork-plans']);
});

test('a router loads every skill of the catalog fixture by the path it shows, each path its own', async () => {
  const root = path.join(dir, 'catalog-paths');
  const catalog = require('./fixtures/catalog/skills.json');
  for (const skill of catalog) writeSkill(path.join(root, path.dirname(path.dirname(skill.path))), path.basename(path.dirname(skill.path)), `Apply when ${skill.name} work is done`);
  const router = createRouter({ folders: [root], env: {}, home: path.join(dir, 'catalog-home'), cwd: dir });
  const folderLine = (text) => text.split('\n')[1];
  const shown = [];
  const mismatched = [];
  for (const skill of catalog) {
    const full = await loadAnswer(router, path.join(root, path.dirname(skill.path)));
    const tagged = full.split('\n')[0].slice('Skill: '.length);
    shown.push(tagged);
    if (folderLine(await loadAnswer(router, tagged)) !== folderLine(full)) mismatched.push(tagged);
  }
  assert.deepStrictEqual([new Set(shown).size, mismatched], [catalog.length, []]);
});
