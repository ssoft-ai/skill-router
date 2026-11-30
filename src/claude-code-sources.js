'use strict';
const path = require('node:path');
const { additionalDirectoriesOf, managedSkillsFolder, readJson, settingsFilesByPrecedence } = require('./claude-settings');
const { existingRealPath, pathKey, samePath, slashed } = require('./paths');
const { namedTags, outsideInstances, projectRoots, sharedUserRoots, skillFoldersIn } = require('./project-sources');

function claudeCodeRoots({ configDir, claudeStateFile, projectDir, sessionRoots = [], nestedFolders = [], instanceHomes = [], managedDir = managedSkillsFolder(), home }) {
  const syncedFolder = path.join(configDir, 'skills', 'synced');
  const granted = additionalDirectoriesOf(configDir, projectDir, home);
  return [
    { folder: managedDir, source: 'claude-managed', tag: '<managed>' },
    { folder: path.join(configDir, 'skills'), source: 'claude-user', tag: '<user>', excluded: [syncedFolder] },
    ...syncedAccountRoots(syncedFolder, claudeStateFile),
    ...sharedUserRoots(home),
    ...projectRoots({ projectDir, nestedFolders, instanceHomes }),
    ...addedRoots(addedFolders(sessionRoots, projectDir, granted), instanceHomes),
    ...pluginRoots(configDir, projectDir),
  ];
}

function addedRoots(folders, instanceHomes) {
  const tags = namedTags('added', folders);
  return folders.flatMap((dir, n) => outsideInstances(skillFoldersIn(dir), instanceHomes)
    .map((folder) => ({ folder, source: 'claude-added', tag: tags[n], base: dir })));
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
  return [{ folder: path.join(syncedFolder, ids.join('_')), source: 'claude-synced', tag: '<account>' }];
}

function pluginRoots(configDir, projectDir) {
  const roots = [];
  for (const [id, manifests] of loadedPlugins(configDir, projectDir)) {
    const folders = new Set(manifests.map(({ install }) => pathKey(existingRealPath(install.installPath) ?? path.resolve(install.installPath))));
    const tagOf = (install) => `<plugin ${folders.size > 1 ? slashed(install.installPath) : id}>`;
    for (const { install, manifest } of manifests) {
      const declared = [manifest.skills ?? []].flat().filter((folder) => typeof folder === 'string');
      for (const folder of ['skills', ...declared]) {
        roots.push({ folder: path.resolve(install.installPath, folder), source: `plugin:${id}`, tag: tagOf(install), base: install.installPath });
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

module.exports = { claudeCodeRoots, loadedPlugins };
