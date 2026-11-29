'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function configDirOf(env, home = os.homedir()) {
  return env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
}

function projectDirOf(env, cwd) {
  return env.CLAUDE_PROJECT_DIR || cwd;
}

function settingsFilesByPrecedence(configDir, projectDir) {
  return [
    path.join(configDir, 'settings.json'),
    path.join(projectDir, '.claude', 'settings.json'),
    path.join(projectDir, '.claude', 'settings.local.json'),
  ];
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function cachedJsonReader() {
  const read = new Map();
  return (file) => {
    if (!read.has(file)) read.set(file, readJson(file));
    return read.get(file);
  };
}

const MANAGED_SETTINGS_FOLDERS = {
  win32: 'C:\\Program Files\\ClaudeCode',
  darwin: '/Library/Application Support/ClaudeCode',
};

function managedSkillsFolder(platform = process.platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  return paths.join(MANAGED_SETTINGS_FOLDERS[platform] ?? '/etc/claude-code', '.claude', 'skills');
}

function additionalDirectoriesOf(configDir, projectDir, home = os.homedir(), read = readJson) {
  return settingsFilesByPrecedence(configDir, projectDir).flatMap((file) => {
    const listed = read(file)?.permissions?.additionalDirectories;
    return (Array.isArray(listed) ? listed : []).filter((entry) => typeof entry === 'string' && entry !== '')
      .map((entry) => (/^~[\\/]/.test(entry) ? path.join(home, entry.slice(2)) : path.resolve(projectDir, entry)));
  });
}

module.exports = {
  additionalDirectoriesOf, cachedJsonReader, configDirOf, managedSkillsFolder, projectDirOf, readJson, settingsFilesByPrecedence,
};
