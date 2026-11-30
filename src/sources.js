'use strict';
const path = require('node:path');
const { claudeCodeRoots, loadedPlugins } = require('./claude-code-sources');
const { configDirOf, managedSkillsFolder, projectDirOf } = require('./claude-settings');
const { adminSkillsFolder, codexRoots, sessionFolderOf } = require('./codex-sources');
const { createNestedWalks, namedTags, walkNestedSkillFolders } = require('./project-sources');

const codexHomeIn = (env, home) => env.CODEX_HOME || path.join(home, '.codex');

function instanceHomesOf(env, home) {
  return [
    path.dirname(path.dirname(managedSkillsFolder())),
    configDirOf(env, home),
    path.dirname(adminSkillsFolder(process.platform, env)),
    codexHomeIn(env, home),
    ...[['.copilot'], ['.cursor'], ['.gemini'], ['.config', 'opencode']].map((parts) => path.join(home, ...parts)),
  ];
}

function resolveRoots({ agent, folders, env, home, cwd, session = { roots: [], meta: {}, nested: [] } }) {
  if (folders.length > 0) {
    const resolved = folders.map((folder) => path.resolve(cwd, folder));
    const tags = namedTags('folder', resolved);
    return resolved.map((folder, n) => ({ folder, source: 'configured', tag: tags[n] }));
  }
  const instanceHomes = instanceHomesOf(env, home);
  if (agent === 'claude-code') {
    return claudeCodeRoots({
      configDir: configDirOf(env, home),
      claudeStateFile: env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(home, '.claude.json'),
      projectDir: projectDirOf(env, cwd),
      sessionRoots: session.roots,
      nestedFolders: session.nested ?? [],
      instanceHomes,
      home,
    });
  }
  if (agent === 'codex') {
    return codexRoots({ codexHome: codexHomeIn(env, home), home, sessionFolder: sessionFolderOf(session.meta), nestedFolders: session.nested ?? [], instanceHomes, env });
  }
  return [];
}

function nestedWalksFor({ agent, folders, env, log }) {
  if (!agent || folders.length > 0) return null;
  return createNestedWalks({ dataDir: env.SKILL_ROUTER_DATA_DIR, log });
}

function launchFolderOf({ agent, env, cwd, meta }) {
  return agent === 'codex' ? sessionFolderOf(meta) : projectDirOf(env, cwd);
}

module.exports = { claudeCodeRoots, codexRoots, launchFolderOf, loadedPlugins, nestedWalksFor, resolveRoots, walkNestedSkillFolders };
