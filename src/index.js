'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseSkillFile } = require('./frontmatter');
const { existingRealPath, pathKey, samePath, slashed } = require('./paths');
const { oneLine } = require('./one-line');

const SKILL_FILE = 'SKILL.md';
const DEFAULT_MAX_ENTRIES = 200000;
const MAX_SKILL_BYTES = 1024 * 1024;

function buildIndex(roots, { maxEntries = DEFAULT_MAX_ENTRIES, cache = new Map() } = {}) {
  const visited = new Set();
  const indexed = new Map();
  const take = (found, { source, place: rootPlace, rank, tag, base }) => {
    for (const { file, stat, place } of found) {
      if (indexed.has(file)) continue;
      const skill = cachedSkill(file, source, cache, stat);
      if (!skill) continue;
      indexed.set(file, { skill, root: rootPlace, rank, tag, base, key: pathKey(file), place: path.dirname(place) });
    }
  };
  const walks = [];
  for (const [rank, { folder, source, excluded = [], tag, base }] of roots.entries()) {
    const real = existingRealPath(folder);
    if (!real) continue;
    const skipped = excluded.map(existingRealPath).filter(Boolean);
    const place = tag ? path.resolve(folder) : real;
    const tagged = tag ? { tag, base: path.resolve(base ?? folder) } : {};
    const walk = { visited, entriesLeft: maxEntries, skipped, links: [], root: { source, real, place, rank, ...tagged } };
    take(walkRealFolder(real, walk, place), walk.root);
    walks.push(walk);
  }
  const links = [];
  for (const walk of walks) {
    for (let n = 0; n < walk.links.length; n++) {
      const { link, place } = walk.links[n];
      const { found, target } = followLink(link, walk, place);
      take(found, walk.root);
      if (target) links.push({ at: pathKey(link), into: pathKey(path.join(target, path.sep)), rank: walk.root.rank });
    }
  }
  rankByLinks(indexed.values(), links);
  for (const file of cache.keys()) if (!indexed.has(file)) cache.delete(file);
  const listed = [...indexed.values()].sort((a, b) => a.rank - b.rank);
  const skills = listed.map(({ skill }) => skill);
  const atPlace = new Map(listed.map((entry) => [entry.place, entry]));
  const held = new Set();
  const heldBy = new Map();
  for (const entry of listed) {
    for (let up = path.dirname(entry.place); up !== entry.place && up.length >= entry.root.length; up = path.dirname(up)) {
      const above = atPlace.get(up);
      if (above) {
        held.add(entry.skill);
        if (!heldBy.has(above.skill)) heldBy.set(above.skill, []);
        heldBy.get(above.skill).push(entry);
        break;
      }
      if (path.dirname(up) === up) break;
    }
  }

  const nearestInside = (file) => (heldBy.get(indexed.get(file)?.skill) ?? [])
    .map((entry) => ({ ...entry.skill, path: path.join(entry.place, path.basename(entry.skill.path)), shown: shownOf(entry) }));

  const shownFolderOf = (file) => {
    const entry = indexed.get(file);
    return entry ? shownOf(entry) : null;
  };

  const tagBases = () => walks.map((walk) => walk.root).filter((root) => root.tag);

  function tree() {
    const nodeOf = (entry, from) => ({
      skill: entry.skill,
      rel: path.relative(from, entry.place),
      children: (heldBy.get(entry.skill) ?? []).map((below) => nodeOf(below, entry.place)).sort(byRel),
    });
    const roots = [];
    for (const entry of listed) {
      if (held.has(entry.skill) || !heldBy.has(entry.skill)) continue;
      const last = roots.find((r) => r.root === entry.root) ?? roots[roots.push({ root: entry.root, label: shownOf(entry, entry.root), nodes: [] }) - 1];
      last.nodes.push(nodeOf(entry, entry.root));
    }
    for (const root of roots) root.nodes.sort(byRel);
    return roots;
  }

  return { skills, nearestInside, shownFolderOf, tagBases, tree };
}

function cachedSkill(file, source, cache, knownStat) {
  let stat = knownStat;
  try {
    stat ??= fs.statSync(file);
  } catch {
    return null;
  }
  if (stat.size > MAX_SKILL_BYTES) {
    cache.delete(file);
    return null;
  }
  const entry = cache.get(file);
  if (entry && entry.source === source && entry.mtimeMs === stat.mtimeMs && entry.size === stat.size) return entry.skill;
  const skill = readSkill(file, source, stat.size);
  if (skill) cache.set(file, { source, mtimeMs: stat.mtimeMs, size: stat.size, skill });
  else cache.delete(file);
  return skill;
}

function rankByLinks(entries, links) {
  const reaches = (link, key) => key.startsWith(link.into)
    && !key.slice(link.into.length).split(/[\\/]/).slice(0, -1).some(isServiceFolderName);
  for (let changed = true; changed;) {
    changed = false;
    for (const link of links) {
      for (const via of links) {
        if (via.rank < link.rank && reaches(via, link.at)) {
          link.rank = via.rank;
          changed = true;
        }
      }
    }
  }
  for (const entry of entries) for (const link of links) if (link.rank < entry.rank && reaches(link, entry.key)) entry.rank = link.rank;
}

function shownOf(entry, folder = entry.place) {
  const rel = entry.tag && path.relative(entry.base, folder);
  if (!entry.tag || path.isAbsolute(rel)) return slashed(folder);
  return rel ? `${entry.tag}/${slashed(rel)}` : entry.tag;
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byRel = (a, b) => compare(a.rel, b.rel);

function walkRealFolder(real, walk, logical) {
  if (walk.visited.has(real)) return [];
  walk.visited.add(real);
  let entries;
  try {
    entries = fs.readdirSync(real, { withFileTypes: true }).sort((a, b) => compare(a.name, b.name));
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    if (walk.entriesLeft-- <= 0) break;
    const entryPath = path.join(real, entry.name);
    const entryPlace = path.join(logical, entry.name);
    if (isServiceFolderName(entry.name) || walk.skipped.some((skipped) => samePath(skipped, entryPath))) continue;
    if (entry.isDirectory()) for (const skill of walkRealFolder(entryPath, walk, entryPlace)) found.push(skill);
    else if (entry.isSymbolicLink()) walk.links.push({ link: entryPath, place: entryPlace });
    else if (entry.name === SKILL_FILE && entry.isFile()) found.push({ file: entryPath, place: entryPlace });
  }
  return found;
}

const isServiceFolderName = (name) => name.startsWith('.') || name === 'node_modules';

function followLink(link, walk, place) {
  let stat;
  try {
    stat = fs.statSync(link);
  } catch {
    return { found: [] };
  }
  if (!stat.isDirectory()) return { found: path.basename(link) === SKILL_FILE && stat.isFile() ? [{ file: link, stat, place }] : [] };
  const target = existingRealPath(link);
  return target ? { found: walkRealFolder(target, walk, place), target } : { found: [] };
}

const text = (value) => (typeof value === 'string' ? value : '');

function readAtMost(file, limit, expectedSize) {
  const fd = fs.openSync(file, 'r');
  try {
    let buffer = Buffer.allocUnsafe(Math.min(expectedSize ?? limit, limit) + 1);
    let length = 0;
    for (;;) {
      const read = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (read === 0) break;
      length += read;
      if (length > limit) return null;
      if (length === buffer.length) buffer = Buffer.concat([buffer, Buffer.allocUnsafe(Math.min(length, limit + 1 - length))]);
    }
    return buffer.toString('utf8', 0, length);
  } finally {
    fs.closeSync(fd);
  }
}

const readSkillText = (file, expectedSize) => readAtMost(file, MAX_SKILL_BYTES, expectedSize);

const firstLineOf = (body) => (body.split('\n').find((line) => line.trim()) ?? '').replace(/^\s*#+/, '').trim();

function readSkill(file, source, size) {
  let data;
  let body;
  try {
    const content = readSkillText(file, size);
    if (content === null) return null;
    ({ data, body } = parseSkillFile(content));
  } catch {
    return null;
  }
  return {
    name: oneLine(text(data?.name)) || oneLine(path.basename(path.dirname(file))),
    description: text(data?.description) || firstLineOf(body),
    body,
    path: file,
    folder: path.dirname(file),
    source,
  };
}

module.exports = { buildIndex, readSkill, readSkillText };
