'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { additionalDirectoriesOf, managedSkillsFolder, readJson, settingsFilesByPrecedence } = require('./claude-settings');
const { existingRealPath, foldersUpToRepositoryRoot, pathKey, samePath } = require('./paths');

const DEFAULT_MAX_ENTRIES = 200000;
const STAMP_FILE = 'skill-routes.stamp';
const WALK_CONCURRENCY = 16;
const USER = { scope: 'user', hiddenBy: ['common'] };
const PROJECT = { scope: 'project', hiddenBy: ['common', 'user'] };

function claudeCodeRoots({ configDir, claudeStateFile, projectDir, sessionRoots = [], nestedFolders = [], managedDir = managedSkillsFolder(), home }) {
  const syncedFolder = path.join(configDir, 'skills', 'synced');
  const granted = additionalDirectoriesOf(configDir, projectDir, home);
  return [
    { folder: managedDir, source: 'claude-managed', scope: 'common' },
    { folder: path.join(configDir, 'skills'), source: 'claude-user', scope: USER.scope, excluded: [syncedFolder], hiddenBy: USER.hiddenBy },
    ...syncedAccountRoots(syncedFolder, claudeStateFile),
    ...foldersUpToRepositoryRoot(projectDir).map((dir) => ({ folder: path.join(dir, '.claude', 'skills'), source: 'claude-project', ...PROJECT })),
    ...nestedFolders.map((folder) => ({ folder, source: 'claude-nested', ...PROJECT })),
    ...addedFolders(sessionRoots, projectDir, granted).map((dir) => ({ folder: path.join(dir, '.claude', 'skills'), source: 'claude-added', ...PROJECT })),
    ...pluginRoots(configDir, projectDir),
  ];
}

async function walkNestedSkillFolders(projectDir, { maxEntries = DEFAULT_MAX_ENTRIES, onLimit = () => {} } = {}) {
  const start = path.resolve(projectDir);
  const claudeFolders = [];
  let entriesLeft = maxEntries;
  let stopped = false;
  let level = [start];
  while (level.length > 0 && !stopped) {
    const next = [];
    for (let i = 0; i < level.length && !stopped; i += WALK_CONCURRENCY) {
      if (entriesLeft <= 0) {
        stopped = true;
        break;
      }
      const batch = level.slice(i, i + WALK_CONCURRENCY);
      const listings = await Promise.all(batch.map((folder) => fs.promises.readdir(folder, { withFileTypes: true }).catch(() => [])));
      listings.forEach((entries, k) => {
        for (const entry of entries) {
          if (entriesLeft <= 0) {
            stopped = true;
            return;
          }
          entriesLeft--;
          if (entry.name === '.claude' && batch[k] !== start && (entry.isDirectory() || entry.isSymbolicLink())) claudeFolders.push(path.join(batch[k], entry.name));
          if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') next.push(path.join(batch[k], entry.name));
        }
      });
    }
    level = next;
  }
  if (stopped) onLimit(maxEntries);
  const skills = claudeFolders.map((folder) => path.join(folder, 'skills'));
  const present = await Promise.all(skills.map(isFolder));
  return skills.filter((_, n) => present[n]);
}

const isFolder = (folder) => fs.promises.stat(folder).then((stat) => stat.isDirectory(), () => false);

function createNestedWalk({ projectDir, dataDir, walk = walkNestedSkillFolders, maxEntries, log = () => {} }) {
  const stampFile = dataDir ? path.join(dataDir, STAMP_FILE) : null;
  const onLimit = (entries) => log(`skill-router: the walk below ${projectDir} stopped after ${entries} entries\n`);
  let walkedStamp;
  let folders;
  const start = () => {
    walkedStamp = stampOf(stampFile);
    folders = walk(projectDir, { maxEntries, onLimit }).catch((error) => {
      log(`skill-router: the walk below ${projectDir} failed: ${error.message}\n`);
      return [];
    });
  };
  start();
  return {
    folders() {
      if (stampOf(stampFile) !== walkedStamp) start();
      return folders;
    },
  };
}

function stampOf(file) {
  if (!file) return null;
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function addedFolders(sessionRoots, projectDir, granted) {
  const keyOf = (folder) => pathKey(existingRealPath(folder) ?? path.resolve(folder));
  const skipped = new Set([projectDir, ...granted].map(keyOf));
  const seen = new Set();
  return sessionRoots.filter((folder) => {
    const key = keyOf(folder);
    if (skipped.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((folder) => existingRealPath(folder) ?? path.resolve(folder));
}

function syncedAccountRoots(syncedFolder, claudeStateFile) {
  const account = claudeStateFile && readJson(claudeStateFile)?.oauthAccount;
  const ids = [account?.organizationUuid, account?.accountUuid];
  if (!ids.every((id) => typeof id === 'string' && /^[0-9A-Za-z-]+$/.test(id))) return [];
  return [{ folder: path.join(syncedFolder, ids.join('_')), source: 'claude-synced', ...USER }];
}

function pluginRoots(configDir, projectDir) {
  const roots = [];
  for (const [id, manifests] of loadedPlugins(configDir, projectDir)) {
    for (const { install, manifest } of manifests) {
      const declared = [manifest.skills ?? []].flat().filter((folder) => typeof folder === 'string');
      for (const folder of ['skills', ...declared]) {
        roots.push({ folder: path.resolve(install.installPath, folder), source: `plugin:${id}`, scope: typeof install.projectPath === 'string' ? 'project' : 'user', namespaced: true });
      }
    }
  }
  return roots;
}

function loadedPlugins(configDir, projectDir, read = readJson) {
  const registry = read(path.join(configDir, 'plugins', 'installed_plugins.json'));
  const enabled = enabledPlugins(configDir, projectDir, read);
  const installed = new Map();
  for (const [id, installs] of Object.entries(registry?.plugins ?? {})) {
    if (enabled[id] !== true || !Array.isArray(installs)) continue;
    const active = installs.filter((install) => typeof install?.installPath === 'string'
      && (typeof install.projectPath !== 'string' || isProject(install.projectPath, projectDir)));
    if (active.length === 0) continue;
    const manifests = active.map((install) => ({
      install,
      manifest: read(path.join(install.installPath, '.claude-plugin', 'plugin.json')) ?? {},
    }));
    installed.set(id, manifests);
  }
  const loads = loadingPlugins(installed);
  return new Map([...installed].filter(([id]) => loads(id)));
}

function loadingPlugins(installed) {
  const verdicts = new Map();
  const loads = (id) => {
    if (!verdicts.has(id)) {
      verdicts.set(id, true);
      const manifests = installed.get(id);
      verdicts.set(id, Boolean(manifests) && manifests.every(({ manifest }) => (
        [manifest.dependencies ?? []].flat().every((dependency) => loads(dependencyId(dependency, id))))));
    }
    return verdicts.get(id);
  };
  return loads;
}

function dependencyId(dependency, dependentId) {
  const marketplace = dependentId.split('@')[1];
  if (dependency && typeof dependency === 'object') {
    return `${dependency.name}@${dependency.marketplace ?? marketplace}`;
  }
  const name = String(dependency).replace(/@\^[^@]*$/, '');
  return name.includes('@') ? name : `${name}@${marketplace}`;
}

function enabledPlugins(configDir, projectDir, read) {
  const settingsFiles = settingsFilesByPrecedence(configDir, projectDir);
  return Object.assign({}, ...settingsFiles.map((file) => read(file)?.enabledPlugins ?? {}));
}

function isProject(installedFor, projectDir) {
  const canonical = (p) => existingRealPath(p) ?? path.resolve(p);
  return samePath(canonical(installedFor), canonical(projectDir));
}

module.exports = { STAMP_FILE, claudeCodeRoots, createNestedWalk, loadedPlugins, walkNestedSkillFolders };
