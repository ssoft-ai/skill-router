'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { existingRealPath, foldersUpToRepositoryRoot, pathKey, slashed } = require('./paths');

const SKILL_HOLDERS = ['.claude', '.codex', '.agents', '.cursor', '.gemini', '.github', '.opencode'];
const DEFAULT_MAX_ENTRIES = 200000;
const STAMP_FILE = 'skill-routes.stamp';
const WALK_CONCURRENCY = 16;

const skillFoldersIn = (dir) => SKILL_HOLDERS.map((holder) => path.join(dir, holder, 'skills'));

const folderKey = (folder) => pathKey(existingRealPath(folder) ?? path.resolve(folder));

function outsideInstances(folders, instanceHomes = []) {
  const homes = instanceHomes.map(folderKey);
  return folders.filter((folder) => {
    const key = folderKey(folder);
    return !homes.some((home) => key === home || key.startsWith(`${home}${path.sep}`));
  });
}

function projectRoots({ projectDir, nestedFolders = [], instanceHomes = [] }) {
  if (!projectDir) return [];
  const folders = [...foldersUpToRepositoryRoot(projectDir).flatMap(skillFoldersIn), ...nestedFolders];
  return outsideInstances(folders, instanceHomes).map((folder) => ({ folder, source: 'project', tag: '<project>', base: projectDir }));
}

function namedTags(kind, folders) {
  const names = folders.map((folder) => path.basename(folder));
  return folders.map((folder, n) => `<${kind} ${names.filter((name) => name === names[n]).length > 1 ? slashed(folder) : names[n]}>`);
}

const sharedUserRoots = (home) => (home ? [{ folder: path.join(home, '.agents', 'skills'), source: 'user-shared', tag: '<user-shared>' }] : []);

async function walkNestedSkillFolders(projectDir, { maxEntries = DEFAULT_MAX_ENTRIES, onLimit = () => {} } = {}) {
  const start = path.resolve(projectDir);
  const holders = [];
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
          if (SKILL_HOLDERS.includes(entry.name) && batch[k] !== start && (entry.isDirectory() || entry.isSymbolicLink())) holders.push(path.join(batch[k], entry.name));
          if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') next.push(path.join(batch[k], entry.name));
        }
      });
    }
    level = next;
  }
  if (stopped) onLimit(maxEntries);
  const parents = new Map([...new Set(holders.map((folder) => path.dirname(folder)))].map((parent, n) => [parent, n]));
  const rank = (folder) => parents.get(path.dirname(folder)) * SKILL_HOLDERS.length + SKILL_HOLDERS.indexOf(path.basename(folder));
  const skills = [...holders].sort((a, b) => rank(a) - rank(b)).map((folder) => path.join(folder, 'skills'));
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

function createNestedWalks({ dataDir, walk = walkNestedSkillFolders, maxEntries, log = () => {} }) {
  const walks = new Map();
  return {
    folders(projectDir) {
      const key = pathKey(path.resolve(projectDir));
      if (!walks.has(key)) walks.set(key, createNestedWalk({ projectDir, dataDir, walk, maxEntries, log }));
      return walks.get(key).folders();
    },
  };
}

module.exports = { STAMP_FILE, namedTags, createNestedWalk, createNestedWalks, projectRoots, sharedUserRoots, outsideInstances, skillFoldersIn, walkNestedSkillFolders };
