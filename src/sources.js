'use strict';
const path = require('node:path');
const { claudeCodeRoots, createNestedWalk, loadedPlugins, walkNestedSkillFolders } = require('./claude-code-sources');
const { configDirOf, projectDirOf } = require('./claude-settings');

function resolveRoots({ agent, folders, env, home, cwd, session = { roots: [], meta: {}, nested: [] } }) {
  if (folders.length > 0) return folders.map((folder) => ({ folder: path.resolve(cwd, folder), source: 'configured' }));
  if (agent === 'claude-code') {
    return claudeCodeRoots({
      configDir: configDirOf(env, home),
      claudeStateFile: env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(home, '.claude.json'),
      projectDir: projectDirOf(env, cwd),
      sessionRoots: session.roots,
      nestedFolders: session.nested ?? [],
      home,
    });
  }
  return [];
}

function nestedWalkFor({ agent, folders, env, cwd, log }) {
  if (agent !== 'claude-code' || folders.length > 0) return null;
  return createNestedWalk({ projectDir: projectDirOf(env, cwd), dataDir: env.SKILL_ROUTER_DATA_DIR, log });
}

module.exports = { claudeCodeRoots, loadedPlugins, nestedWalkFor, resolveRoots, walkNestedSkillFolders };
