'use strict';
const path = require('node:path');
const { slashed } = require('./paths');
const { oneLine } = require('./one-line');

const NO_SKILL = 'No skill shares a word with the query.';
const SKILL_LABEL = 'Skill: ';
const FOLDER_LABEL = 'Skill folder: ';
const INSIDE_LABEL = 'Narrower skills inside this one:';
const TREE_INTRO = 'Below is the tree of skills stored inside other skills\' folders. Each line is a folder inside the '
  + 'folder above it. To load a skill, pass load_skill the path down to its line, for example ';

function searchText(results) {
  const text = results.flatMap(({ name, skills }) => {
    const byText = new Map();
    for (const skill of skills) {
      const description = oneLine(skill.description);
      const shared = byText.get(description) ?? { description, folders: [] };
      shared.folders.push(`  ${skill.shown}`);
      byText.set(description, shared);
    }
    return [name, ...[...byText.values()].flatMap(({ description, folders }) => [...folders, `  ${description}`])];
  }).join('\n');
  return text || NO_SKILL;
}

function loadText({ folder, shown, instructions, inside }) {
  const text = `${SKILL_LABEL}${shown}\n${FOLDER_LABEL}${slashed(folder)}\n\n${instructions}`;
  return inside.length === 0 ? text : `${text.trimEnd()}\n\n${INSIDE_LABEL}\n${searchText(inside)}`;
}

function instructionsText(base, roots, limit = Infinity) {
  if (roots.length === 0) return base;
  const [{ label, nodes: [top] }] = roots;
  const head = `${base}\n\n${TREE_INTRO}${[label, slashed(top.rel), slashed(top.children[0].rel)].filter(Boolean).join('/')}.\n\n`;
  let deepest = 1;
  for (const { nodes } of roots) for (const node of nodes) deepest = Math.max(deepest, depthOf(node));
  for (let depth = deepest; depth >= 1; depth--) {
    const text = head + treeLines(roots, depth).join('\n');
    if (text.length <= limit) return text;
  }
  const end = 'Further folders are not shown; search_skills finds their skills.';
  const headers = new Set(roots.filter(({ nodes }) => !nodes.some((node) => node.rel === '')).map(({ label }) => label));
  const kept = [];
  let size = head.length + end.length;
  for (const line of treeLines(roots, 1)) {
    if (size + line.length + 1 > limit) break;
    kept.push(line);
    size += line.length + 1;
  }
  while (kept.length > 0 && headers.has(kept.at(-1))) kept.pop();
  return head + [...kept, end].join('\n');
}

const depthOf = (node) => 1 + node.children.reduce((deepest, child) => Math.max(deepest, depthOf(child)), 0);

function treeLines(roots, depth) {
  const lines = [];
  const add = (node, level, indent, folder, place = folder) => {
    const name = node.skill.name === path.basename(place) ? '' : ` (skill ${node.skill.name})`;
    const count = level < depth ? 0 : node.children.length;
    const cut = count > 0 ? ` (${count} more skill${count === 1 ? '' : 's'} inside; load it to list them)` : '';
    lines.push(`${'  '.repeat(indent)}${slashed(folder)}${name}${cut}`);
    if (level < depth) for (const child of node.children) add(child, level + 1, indent + 1, child.rel);
  };
  for (const { root, label, nodes } of roots) {
    const rootSkill = nodes.find((node) => node.rel === '');
    if (rootSkill) add(rootSkill, 1, 0, label, root ?? label);
    else lines.push(label);
    for (const node of nodes.filter((n) => n !== rootSkill)) add(node, 1, 1, node.rel);
  }
  return lines;
}

function searchedNames(text) {
  if (text === NO_SKILL) return [];
  const lines = text.split('\n');
  return lines.some((line) => line.startsWith('  ')) ? lines.filter((line) => line && !line.startsWith(' ')) : null;
}

function loadedFolder(text) {
  const [skill, folder] = text.split('\n');
  return skill?.startsWith(SKILL_LABEL) && folder?.startsWith(FOLDER_LABEL) ? folder.slice(FOLDER_LABEL.length) : null;
}

module.exports = { instructionsText, loadText, loadedFolder, searchText, searchedNames };
