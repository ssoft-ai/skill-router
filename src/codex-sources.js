'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { enabledCodexPlugins } = require('./codex-config');
const { readJson } = require('./claude-settings');
const { existingRealPath, foldersUpToRepositoryRoot, samePath } = require('./paths');

const SESSION_CAPABILITIES = ['codex/sandbox-state-meta', 'codex/sandbox-state'];
const PLUGIN_MANIFEST_FOLDERS = ['.codex-plugin', '.claude-plugin', '.cursor-plugin'];
const AGENT_PLUGIN_SCHEMA = 'https://agent-plugins.org/';
const LOCAL_VERSION = 'local';
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function codexRoots({ codexHome, home, sessionFolder, platform = process.platform, env = process.env }) {
  const chain = sessionFolder ? foldersUpToRepositoryRoot(sessionFolder) : [];
  return [
    ...chain.map((dir) => ({ folder: path.join(dir, '.codex', 'skills'), source: 'codex-project', scope: 'project' })),
    { folder: path.join(codexHome, 'skills'), source: 'codex-user', scope: 'user' },
    { folder: path.join(home, '.agents', 'skills'), source: 'codex-user', scope: 'user' },
    { folder: path.join(codexHome, 'skills', '.system'), source: 'codex-system', scope: 'common' },
    { folder: adminSkillsFolder(platform, env), source: 'codex-admin', scope: 'common' },
    ...codexPluginRoots(codexHome),
    ...[...chain].reverse().map((dir) => ({ folder: path.join(dir, '.agents', 'skills'), source: 'codex-repo', scope: 'project' })),
  ];
}

function adminSkillsFolder(platform, env) {
  if (platform === 'win32') return path.win32.join(env.ProgramData || 'C:\\ProgramData', 'OpenAI', 'Codex', 'skills');
  return path.posix.join('/etc/codex', 'skills');
}

function codexPluginRoots(codexHome) {
  return enabledCodexPlugins(codexHome).flatMap((id) => {
    const at = id.lastIndexOf('@');
    if (at <= 0) return [];
    const base = path.join(codexHome, 'plugins', 'cache', id.slice(at + 1), id.slice(0, at));
    const version = activeVersion(base);
    if (!version) return [];
    return pluginSkillFolders(path.join(base, version)).map((folder) => ({ folder, source: `codex-plugin:${id}`, scope: 'user' }));
  });
}

function activeVersion(base) {
  let versions;
  try {
    versions = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
  } catch {
    return undefined;
  }
  if (versions.includes(LOCAL_VERSION)) return LOCAL_VERSION;
  return versions.sort(compareVersions).at(-1);
}

function compareVersions(left, right) {
  const a = left.match(SEMVER);
  const b = right.match(SEMVER);
  if (!a || !b) return left < right ? -1 : left > right ? 1 : 0;
  for (let n = 1; n <= 3; n++) if (Number(a[n]) !== Number(b[n])) return Number(a[n]) - Number(b[n]);
  return comparePrerelease(a[4], b[4]);
}

function comparePrerelease(left, right) {
  if (left === right) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  const a = left.split('.');
  const b = right.split('.');
  for (let n = 0; n < Math.max(a.length, b.length); n++) {
    if (a[n] === undefined) return -1;
    if (b[n] === undefined) return 1;
    const numeric = [a[n], b[n]].map((part) => /^\d+$/.test(part));
    if (numeric[0] && numeric[1] && Number(a[n]) !== Number(b[n])) return Number(a[n]) - Number(b[n]);
    if (numeric[0] !== numeric[1]) return numeric[0] ? -1 : 1;
    if (a[n] !== b[n]) return a[n] < b[n] ? -1 : 1;
  }
  return 0;
}

function pluginSkillFolders(root) {
  const agentPlugin = readJson(path.join(root, 'plugin.json'));
  const manifest = typeof agentPlugin?.$schema === 'string' && agentPlugin.$schema.startsWith(AGENT_PLUGIN_SCHEMA)
    ? agentPlugin
    : PLUGIN_MANIFEST_FOLDERS.map((folder) => readJson(path.join(root, folder, 'plugin.json'))).find(Boolean);
  if (!manifest) return [];
  const declared = [manifest.skills ?? 'skills'].flat().filter((folder) => typeof folder === 'string');
  return declared.map((folder) => path.resolve(root, folder));
}

function sessionFolderOf(meta) {
  for (const capability of SESSION_CAPABILITIES) {
    const uri = meta?.[capability]?.sandboxCwd;
    if (typeof uri !== 'string') continue;
    try {
      return fileURLToPath(uri);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function codexHomeOf({ env, home, pluginRoot }) {
  const expected = env.CODEX_HOME || path.join(home, '.codex');
  const installed = installHomeOf(path.resolve(pluginRoot));
  const real = (folder) => existingRealPath(folder) ?? path.resolve(folder);
  return samePath(real(installed), real(expected)) ? { home: expected } : { mismatch: { installed, expected } };
}

function installHomeOf(pluginRoot) {
  const up = (levels) => Array.from({ length: levels }).reduce((folder) => path.dirname(folder), pluginRoot);
  return path.basename(up(3)) === 'cache' && path.basename(up(4)) === 'plugins' ? up(5) : pluginRoot;
}

module.exports = { SESSION_CAPABILITIES, codexHomeOf, codexRoots, sessionFolderOf };
