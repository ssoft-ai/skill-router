'use strict';
const path = require('node:path');
const { parseSkillFile } = require('./frontmatter');
const { buildIndex, readSkillText } = require('./index');
const { existingRealPath, pathKey, samePath } = require('./paths');
const { search } = require('./search');

function createTools({ roots, home }) {
  const cache = new Map();
  const currentIndex = () => buildIndex(roots(), { cache });
  const realHome = home ? existingRealPath(home) ?? path.resolve(home) : null;

  function skillByTrailingNames(index, requested) {
    const names = requested.split(/[\\/]+/).filter(Boolean);
    if (names.length === 0 || (names.length === 1 && pathKey(names[0]) === pathKey('SKILL.md'))) return undefined;
    const endsWithNames = (target) => pathKey(target).endsWith(pathKey(path.sep + names.join(path.sep)));
    const found = index.skills.filter((s) => endsWithNames(s.folder) || endsWithNames(s.path));
    if (found.length > 1) {
      const folders = found.map((s) => index.shownFolderOf(s.path)).join(', ');
      throw new Error(`several installed skills are at this path: ${requested}; pass one of ${folders}`);
    }
    return found[0];
  }

  const givenPath = (requested) => (realHome && /^~[\\/]/.test(requested) ? path.join(realHome, requested.slice(2)) : requested);

  function taggedPaths(index, requested) {
    const tagged = index.tagBases().filter(({ tag }) => requested === tag || (requested.startsWith(tag) && /[\\/]/.test(requested[tag.length])));
    if (tagged.length === 0) return /^<[^\\/]*>/.test(requested) ? [] : null;
    return tagged.map((root) => path.resolve(root.base, requested.slice(root.tag.length + 1)));
  }

  function searchSkills({ query, limit }) {
    const index = currentIndex();
    return search(index.skills, query, { limit })
      .map(({ name, skills }) => ({ name, skills: skills.map((skill) => ({ ...skill, shown: index.shownFolderOf(skill.path) })) }));
  }

  function loadSkill({ path: requested }) {
    if (typeof requested !== 'string' || requested === '') throw new Error(`no installed skill at this path: ${requested}`);
    const index = currentIndex();
    const tagged = taggedPaths(index, requested);
    const given = givenPath(requested);
    const relative = !tagged && !path.isAbsolute(given);
    const spellings = (tagged ?? [given]).flatMap(indexedSpellings);
    const skill = (relative && skillByTrailingNames(index, requested)) || index.skills
      .find((s) => spellings.some((spelling) => samePath(s.path, spelling) || samePath(s.folder, spelling)));
    const content = skill && readSkillText(skill.path);
    if (typeof content !== 'string') throw new Error(`no installed skill at this path: ${requested}`);
    return {
      folder: skill.folder,
      shown: index.shownFolderOf(skill.path),
      instructions: parseSkillFile(content).body.replace(/^\uFEFF/, '').replace(/^\s*\n/, ''),
      inside: byName(index.nearestInside(skill.path)),
    };
  }

  const skillTree = () => currentIndex().tree();

  return { searchSkills, loadSkill, skillTree };
}

function byName(found) {
  const groups = new Map();
  for (const { name, path: file, description, shown } of found) {
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ path: file, description, shown });
  }
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, named]) => ({ name, skills: named }));
}

function indexedSpellings(requested) {
  if (typeof requested !== 'string' || requested === '') return [];
  const absolute = path.resolve(requested);
  const folder = existingRealPath(path.dirname(absolute));
  return [existingRealPath(absolute), folder && path.join(folder, path.basename(absolute))].filter(Boolean);
}

module.exports = { createTools };
