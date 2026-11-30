'use strict';
const fs = require('node:fs');
const path = require('node:path');

function existingRealPath(p) {
  if (typeof p !== 'string' || p === '') return null;
  try {
    return fs.realpathSync.native(path.resolve(p));
  } catch {
    return null;
  }
}

const pathKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

const slashed = (p) => p.split(path.sep).join('/');

function samePath(a, b) {
  return pathKey(a) === pathKey(b);
}

function foldersUpToRepositoryRoot(start) {
  const folders = [];
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    folders.push(dir);
    if (fs.existsSync(path.join(dir, '.git'))) return folders;
    if (path.dirname(dir) === dir) return [path.resolve(start)];
  }
}

module.exports = { existingRealPath, foldersUpToRepositoryRoot, pathKey, samePath, slashed };
