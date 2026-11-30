'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildIndex } = require('../src/index');

let dir;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-router-index-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function writeSkill(folder, name, description = `Use for ${name}.`) {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'SKILL.md');
  fs.writeFileSync(file, `---\nname: ${name}\ndescription: ${description}\n---\n\nBody of ${name}.\n`);
  return fs.realpathSync.native(file);
}

test('holds every SKILL.md under a folder, at any depth', () => {
  const root = path.join(dir, 'depth');
  const top = writeSkill(path.join(root, 'top'), 'top');
  const deep = writeSkill(path.join(root, 'top', 'mid', 'deep'), 'deep');
  const index = buildIndex([{ folder: root, source: 'test' }]);
  assert.deepStrictEqual(
    index.skills.map((s) => [s.name, s.path]).sort(),
    [['deep', deep], ['top', top]],
  );
});

test('holds the instructions of a skill, the text below its frontmatter', () => {
  writeSkill(path.join(dir, 'body', 'notes'), 'notes');
  const index = buildIndex([{ folder: path.join(dir, 'body'), source: 'test' }]);
  assert.deepStrictEqual(index.skills.map((s) => s.body), ['\nBody of notes.\n']);
});

function rewriteKeepingTime(file, text, mtime) {
  fs.writeFileSync(file, text);
  fs.utimesSync(file, mtime, mtime);
}

test('reads no SKILL.md again whose time and size are unchanged since the previous index', () => {
  const file = writeSkill(path.join(dir, 'cached', 'notes'), 'notes', 'Use for aaaa.');
  const mtime = new Date(2026, 0, 1);
  fs.utimesSync(file, mtime, mtime);
  const cache = new Map();
  buildIndex([{ folder: path.join(dir, 'cached'), source: 'test' }], { cache });
  rewriteKeepingTime(file, fs.readFileSync(file, 'utf8').replace('aaaa', 'bbbb'), mtime);
  const index = buildIndex([{ folder: path.join(dir, 'cached'), source: 'test' }], { cache });
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['Use for aaaa.']);
});

test('reads a SKILL.md again once its time changed', () => {
  const file = writeSkill(path.join(dir, 'changed', 'notes'), 'notes', 'Use for aaaa.');
  const { mtime } = fs.statSync(file);
  const cache = new Map();
  buildIndex([{ folder: path.join(dir, 'changed'), source: 'test' }], { cache });
  rewriteKeepingTime(file, fs.readFileSync(file, 'utf8').replace('aaaa', 'bbbb'), new Date(mtime.getTime() + 2000));
  const index = buildIndex([{ folder: path.join(dir, 'changed'), source: 'test' }], { cache });
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['Use for bbbb.']);
});

test('reads a SKILL.md again once its size changed at the same time', () => {
  const file = writeSkill(path.join(dir, 'resized', 'notes'), 'notes', 'Use for aaaa.');
  const mtime = new Date(2026, 0, 1);
  fs.utimesSync(file, mtime, mtime);
  const cache = new Map();
  buildIndex([{ folder: path.join(dir, 'resized'), source: 'test' }], { cache });
  rewriteKeepingTime(file, fs.readFileSync(file, 'utf8').replace('aaaa', 'aaaa bbbb'), mtime);
  const index = buildIndex([{ folder: path.join(dir, 'resized'), source: 'test' }], { cache });
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['Use for aaaa bbbb.']);
});

test('gives a cached skill the source of the folder it is found under now', () => {
  writeSkill(path.join(dir, 'moved-source', 'notes'), 'notes');
  const cache = new Map();
  buildIndex([{ folder: path.join(dir, 'moved-source'), source: 'first' }], { cache });
  const index = buildIndex([{ folder: path.join(dir, 'moved-source'), source: 'second' }], { cache });
  assert.deepStrictEqual(index.skills.map((s) => s.source), ['second']);
});

test('leaves out a SKILL.md larger than 1 MiB and keeps one of exactly 1 MiB', () => {
  const root = path.join(dir, 'size-limit');
  const write = (name, size) => {
    const head = `---\nname: ${name}\ndescription: Use for ${name}.\n---\n`;
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'SKILL.md'), head + 'x'.repeat(size - head.length));
  };
  write('fits', 1024 * 1024);
  write('over', 1024 * 1024 + 1);
  assert.deepStrictEqual(buildIndex([{ folder: root, source: 'test' }]).skills.map((s) => s.name), ['fits']);
});

test('leaves out a SKILL.md that grew beyond 1 MiB after its size was read', (t) => {
  const root = path.join(dir, 'grown');
  const file = writeSkill(path.join(root, 'grown'), 'grown');
  const statSync = fs.statSync;
  t.mock.method(fs, 'statSync', (target, ...rest) => {
    const stat = statSync(target, ...rest);
    if (path.basename(String(target)) === 'SKILL.md') fs.appendFileSync(file, 'x'.repeat(1024 * 1024));
    return stat;
  });
  assert.deepStrictEqual(buildIndex([{ folder: root, source: 'test' }]).skills, []);
});

test('reads the whole of a SKILL.md that grew within 1 MiB after its size was read', (t) => {
  const root = path.join(dir, 'grown-within');
  const file = writeSkill(path.join(root, 'grown'), 'grown');
  const added = 'Added text. '.repeat(1000);
  const statSync = fs.statSync;
  t.mock.method(fs, 'statSync', (target, ...rest) => {
    const stat = statSync(target, ...rest);
    if (path.basename(String(target)) === 'SKILL.md') fs.appendFileSync(file, added);
    return stat;
  });
  const [skill] = buildIndex([{ folder: root, source: 'test' }]).skills;
  assert.ok(skill.body.endsWith(added));
});

test('drops a skill whose SKILL.md was removed since the previous index', () => {
  const file = writeSkill(path.join(dir, 'removed', 'notes'), 'notes');
  const cache = new Map();
  buildIndex([{ folder: path.join(dir, 'removed'), source: 'test' }], { cache });
  fs.rmSync(file);
  const index = buildIndex([{ folder: path.join(dir, 'removed'), source: 'test' }], { cache });
  assert.deepStrictEqual([index.skills, [...cache.keys()]], [[], []]);
});

test('keeps two skills of the same name, each under its path', () => {
  const one = writeSkill(path.join(dir, 'same', 'a', 'planning'), 'planning');
  const two = writeSkill(path.join(dir, 'same', 'b', 'planning'), 'planning');
  const index = buildIndex([
    { folder: path.join(dir, 'same', 'a'), source: 'first' },
    { folder: path.join(dir, 'same', 'b'), source: 'second' },
  ]);
  assert.deepStrictEqual(
    index.skills.map((s) => [s.name, s.path, s.source]),
    [['planning', one, 'first'], ['planning', two, 'second']],
  );
});

test('keeps every skill sharing a name, in the order of its roots', () => {
  const user = writeSkill(path.join(dir, 'same-name', 'user', 'review'), 'review');
  const project = writeSkill(path.join(dir, 'same-name', 'project', 'review'), 'review');
  const index = buildIndex([
    { folder: path.join(dir, 'same-name', 'user'), source: 'claude-user' },
    { folder: path.join(dir, 'same-name', 'project'), source: 'claude-project' },
  ]);
  assert.deepStrictEqual(index.skills.map((s) => s.path), [user, project]);
});

test('lists a skill once when two configured folders overlap', () => {
  const file = writeSkill(path.join(dir, 'overlap', 'inner', 'only'), 'only');
  const index = buildIndex([
    { folder: path.join(dir, 'overlap'), source: 'outer' },
    { folder: path.join(dir, 'overlap', 'inner'), source: 'inner' },
  ]);
  assert.deepStrictEqual(index.skills.map((s) => [s.path, s.source]), [[file, 'outer']]);
});

test('reaches a skill beside a folder many chains of links lead into, within the budget', () => {
  const root = path.join(dir, 'link-fan');
  const depth = 12;
  for (let level = 0; level <= depth; level++) fs.mkdirSync(path.join(root, 'store', `l${level}`), { recursive: true });
  for (let level = 0; level < depth; level++) {
    for (const name of ['x', 'y']) fs.symlinkSync(path.join(root, 'store', `l${level + 1}`), path.join(root, 'store', `l${level}`, name), 'junction');
  }
  fs.symlinkSync(path.join(root, 'store', 'l0'), path.join(root, 'aa-fan'), 'junction');
  const last = writeSkill(path.join(root, 'zz-last'), 'zz-last');
  const { skills } = buildIndex([{ folder: root, source: 'test' }], { maxEntries: 1000 });
  assert.deepStrictEqual(skills.map((s) => s.path), [last]);
});

test('walks a folder configured twice alike once', (t) => {
  const root = path.join(dir, 'twice');
  writeSkill(path.join(root, 'only'), 'only');
  const readdirSync = fs.readdirSync;
  const read = [];
  t.mock.method(fs, 'readdirSync', (folder, ...rest) => {
    read.push(String(folder));
    return readdirSync(folder, ...rest);
  });
  const { skills } = buildIndex([{ folder: root, source: 'plugin' }, { folder: root, source: 'plugin' }]);
  assert.deepStrictEqual([skills.length, read.length], [1, 2]);
});

test('follows a linked folder and stops where a link leads back into a folder the walk is inside', () => {
  const root = path.join(dir, 'links');
  const own = writeSkill(path.join(root, 'own'), 'own');
  const linked = writeSkill(path.join(dir, 'elsewhere', 'linked'), 'linked');
  fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(root, 'to-elsewhere'), 'junction');
  fs.symlinkSync(root, path.join(root, 'own', 'back-to-root'), 'junction');
  const index = buildIndex([{ folder: root, source: 'test' }]);
  assert.deepStrictEqual(index.skills.map((s) => s.path).sort(), [linked, own].sort());
});

test('resolves the real path of a configured folder and of a link only', (t) => {
  const root = path.join(dir, 'real-paths');
  writeSkill(path.join(root, 'a', 'b', 'deep'), 'deep');
  writeSkill(path.join(root, 'flat'), 'flat');
  writeSkill(path.join(dir, 'real-paths-elsewhere', 'linked'), 'linked');
  fs.symlinkSync(path.join(dir, 'real-paths-elsewhere'), path.join(root, 'to-elsewhere'), 'junction');
  const native = fs.realpathSync.native;
  const resolved = t.mock.fn((...args) => native(...args));
  t.mock.method(fs.realpathSync, 'native', resolved);
  const { skills } = buildIndex([{ folder: root, source: 'test' }]);
  assert.deepStrictEqual([skills.length, resolved.mock.callCount()], [3, 2]);
});

test('reads the status of each SKILL.md once', (t) => {
  const root = path.join(dir, 'one-stat');
  writeSkill(path.join(root, 'a', 'deep'), 'deep');
  writeSkill(path.join(root, 'flat'), 'flat');
  const statSync = fs.statSync;
  const read = [];
  t.mock.method(fs, 'statSync', (file, ...rest) => {
    read.push(path.basename(String(file)));
    return statSync(file, ...rest);
  });
  buildIndex([{ folder: root, source: 'test' }]);
  assert.deepStrictEqual(read, ['SKILL.md', 'SKILL.md']);
});

test('takes the folder name and an empty description when the frontmatter gives no text for them', () => {
  const root = path.join(dir, 'odd-values');
  fs.mkdirSync(path.join(root, 'listed'), { recursive: true });
  fs.writeFileSync(path.join(root, 'listed', 'SKILL.md'), '---\nname: [a, b]\ndescription:\n  key: value\n---\n');
  const [skill] = buildIndex([{ folder: root, source: 'test' }]).skills;
  assert.deepStrictEqual([skill.name, skill.description], ['listed', '']);
});

test('takes as the name of a skill without one its folder name on one line, each run of space read as one', () => {
  const root = path.join(dir, 'spaced-folder');
  fs.mkdirSync(path.join(root, 'my  notes'), { recursive: true });
  fs.writeFileSync(path.join(root, 'my  notes', 'SKILL.md'), '---\ndescription: Notes.\n---\n');
  assert.deepStrictEqual(buildIndex([{ folder: root, source: 'test' }]).skills.map((s) => s.name), ['my notes']);
});

test('describes a skill without a description by the first line of its instructions, heading marks dropped, as Claude Code lists it', () => {
  const root = path.join(dir, 'no-description');
  fs.mkdirSync(path.join(root, 'nodesc'), { recursive: true });
  fs.writeFileSync(path.join(root, 'nodesc', 'SKILL.md'), '---\nname: nodesc\n---\n\nRuns the probe.\nSecond line.\n');
  fs.mkdirSync(path.join(root, 'bare'), { recursive: true });
  fs.writeFileSync(path.join(root, 'bare', 'SKILL.md'), '# Bare probe\n\nRuns the bare probe.\n');
  const described = buildIndex([{ folder: root, source: 'test' }]).skills.map((s) => [s.name, s.description]).sort();
  assert.deepStrictEqual(described, [['bare', 'Bare probe'], ['nodesc', 'Runs the probe.']]);
});

test('indexes the other skills when one SKILL.md entry is a broken link', () => {
  const root = path.join(dir, 'broken');
  const good = writeSkill(path.join(root, 'good'), 'good');
  fs.mkdirSync(path.join(root, 'bad'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'gone'));
  fs.symlinkSync(path.join(dir, 'gone'), path.join(root, 'bad', 'SKILL.md'), 'junction');
  fs.rmdirSync(path.join(dir, 'gone'));
  assert.deepStrictEqual(buildIndex([{ folder: root, source: 'test' }]).skills.map((s) => s.path), [good]);
});

test('indexes each SKILL.md link to one file as a skill of the folder holding the link', (t) => {
  const root = path.join(dir, 'file-links');
  const shared = path.join(dir, 'store', 'shared.md');
  fs.mkdirSync(path.dirname(shared), { recursive: true });
  fs.writeFileSync(shared, '---\ndescription: Shared instructions.\n---\n\nBody.\n');
  try {
    for (const name of ['foo', 'bar']) {
      fs.mkdirSync(path.join(root, name), { recursive: true });
      fs.symlinkSync(shared, path.join(root, name, 'SKILL.md'), 'file');
    }
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('this account may not create file links');
    throw error;
  }
  const real = fs.realpathSync.native(root);
  const skills = buildIndex([{ folder: root, source: 'test' }]).skills.map((s) => [s.name, s.path, s.folder]);
  assert.deepStrictEqual(skills.sort(), ['bar', 'foo'].map((name) => [name, path.join(real, name, 'SKILL.md'), path.join(real, name)]));
});

test('stops walking after the stated number of folder entries', () => {
  const root = path.join(dir, 'wide');
  for (let n = 0; n < 30; n++) writeSkill(path.join(root, `s${String(n).padStart(2, '0')}`), `s${n}`);
  const { skills } = buildIndex([{ folder: root, source: 'test' }], { maxEntries: 10 });
  assert.ok(skills.length > 0 && skills.length < 30, `indexed ${skills.length}`);
});

test('gives each configured folder its own budget of entries', () => {
  const big = path.join(dir, 'budget', 'big');
  for (let n = 0; n < 20; n++) writeSkill(path.join(big, `b${String(n).padStart(2, '0')}`), `b${n}`);
  const small = writeSkill(path.join(dir, 'budget', 'small', 'only'), 'only');
  const { skills } = buildIndex([{ folder: big, source: 'big' }, { folder: path.join(dir, 'budget', 'small'), source: 'small' }], { maxEntries: 10 });
  assert.ok(skills.some((s) => s.path === small));
});

test('leaves a folder a link leads back into before spending the budget on it', () => {
  const root = path.join(dir, 'loop-budget');
  fs.mkdirSync(root, { recursive: true });
  fs.symlinkSync(root, path.join(root, 'a-loop'), 'junction');
  const last = writeSkill(path.join(root, 'z-skill'), 'z-skill');
  const { skills } = buildIndex([{ folder: root, source: 'test' }], { maxEntries: 6 });
  assert.deepStrictEqual(skills.map((s) => s.path), [last]);
});

test('leaves out the .git folder of a skill repository', () => {
  const root = path.join(dir, 'with-git');
  const kept = writeSkill(path.join(root, 'kept'), 'kept');
  writeSkill(path.join(root, '.git', 'stray'), 'stray');
  assert.deepStrictEqual(buildIndex([{ folder: root, source: 'test' }]).skills.map((s) => s.path), [kept]);
});

test('leaves out every folder whose name starts with a dot and every node_modules folder', () => {
  const root = path.join(dir, 'service');
  const kept = writeSkill(path.join(root, 'kept'), 'kept');
  writeSkill(path.join(root, '.trash', '1791476929054', 'removed'), 'removed');
  writeSkill(path.join(root, '.hidden'), 'hidden');
  writeSkill(path.join(root, 'kept', 'scripts', 'node_modules', 'package'), 'package');
  assert.deepStrictEqual(buildIndex([{ folder: root, source: 'test' }]).skills.map((s) => s.path), [kept]);
});

test('leaves out the folders a configured folder excludes, though another configured folder lies inside them', () => {
  const root = path.join(dir, 'excluding');
  const kept = writeSkill(path.join(root, 'kept'), 'kept');
  const synced = path.join(root, 'synced');
  writeSkill(path.join(synced, 'other-account', 'docx'), 'docx');
  const current = writeSkill(path.join(synced, 'this-account', 'pdf'), 'pdf');
  const roots = [{ folder: root, source: 'user', excluded: [synced] }, { folder: path.join(synced, 'this-account'), source: 'synced' }];
  assert.deepStrictEqual(buildIndex(roots).skills.map((s) => s.path), [kept, current]);
});

test('follows a link another configured folder holds into the folder one configured folder excludes', () => {
  const user = path.join(dir, 'linked-excluded', 'user');
  const synced = path.join(user, 'synced');
  const docx = writeSkill(path.join(synced, 'other-account', 'docx'), 'docx');
  const project = path.join(dir, 'linked-excluded', 'project');
  fs.mkdirSync(project, { recursive: true });
  fs.symlinkSync(path.join(synced, 'other-account'), path.join(project, 'shared'), 'junction');
  const roots = [{ folder: user, source: 'user', excluded: [synced] }, { folder: project, source: 'project' }];
  assert.deepStrictEqual(buildIndex(roots).skills.map((s) => [s.path, s.source]), [[docx, 'project']]);
});

test('skips a configured folder that does not exist', () => {
  const index = buildIndex([{ folder: path.join(dir, 'missing'), source: 'test' }]);
  assert.deepStrictEqual(index.skills, []);
});

test('keeps a skill linked into an earlier root before a same-name skill stored in a later root', () => {
  const store = path.join(dir, 'linked-rank', 'store');
  const user = path.join(dir, 'linked-rank', 'user');
  writeSkill(path.join(store, 'deploy'), 'deploy', 'user deploy');
  writeSkill(path.join(dir, 'linked-rank', 'project', 'deploy'), 'deploy', 'project deploy');
  fs.mkdirSync(user, { recursive: true });
  fs.symlinkSync(path.join(store, 'deploy'), path.join(user, 'deploy'), 'junction');
  const index = buildIndex([
    { folder: user, source: 'claude-user' },
    { folder: path.join(dir, 'linked-rank', 'project'), source: 'claude-project' },
  ]);
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['user deploy', 'project deploy']);
});

test('gives a skill linked from an earlier root into a later one the earlier root\'s place', () => {
  const base = path.join(dir, 'linked-into-later');
  const user = path.join(base, 'user');
  const project = path.join(base, 'project');
  writeSkill(path.join(project, 'deploy'), 'deploy', 'project deploy');
  writeSkill(path.join(base, 'synced', 'deploy'), 'deploy', 'synced deploy');
  fs.mkdirSync(user, { recursive: true });
  fs.symlinkSync(path.join(project, 'deploy'), path.join(user, 'deploy'), 'junction');
  const index = buildIndex([
    { folder: user, source: 'claude-user' },
    { folder: path.join(base, 'synced'), source: 'claude-synced' },
    { folder: project, source: 'claude-project' },
  ]);
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['project deploy', 'synced deploy']);
});

test('gives a skill reached through a chain of links the place of the first root the chain starts in', () => {
  const base = path.join(dir, 'linked-chain');
  writeSkill(path.join(base, 'store', 'deploy'), 'deploy', 'store deploy');
  writeSkill(path.join(base, 'synced', 'deploy'), 'deploy', 'synced deploy');
  fs.mkdirSync(path.join(base, 'project', 'team'), { recursive: true });
  fs.mkdirSync(path.join(base, 'user'), { recursive: true });
  fs.symlinkSync(path.join(base, 'store', 'deploy'), path.join(base, 'project', 'team', 'deploy'), 'junction');
  fs.symlinkSync(path.join(base, 'project', 'team'), path.join(base, 'user', 'team'), 'junction');
  const index = buildIndex(['user', 'synced', 'project'].map((name) => ({ folder: path.join(base, name), source: name })));
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['store deploy', 'synced deploy']);
});

test('gives a SKILL.md linked inside a linked folder the place of the root linking to the folder', (t) => {
  const base = path.join(dir, 'linked-file-chain');
  writeSkill(path.join(base, 'store', 'deploy'), 'deploy', 'store deploy');
  writeSkill(path.join(base, 'synced', 'deploy'), 'deploy', 'synced deploy');
  fs.mkdirSync(path.join(base, 'project', 'team', 'deploy'), { recursive: true });
  fs.mkdirSync(path.join(base, 'user'), { recursive: true });
  try {
    fs.symlinkSync(path.join(base, 'store', 'deploy', 'SKILL.md'), path.join(base, 'project', 'team', 'deploy', 'SKILL.md'), 'file');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('this account may not create file links');
    throw error;
  }
  fs.symlinkSync(path.join(base, 'project', 'team'), path.join(base, 'user', 'team'), 'junction');
  const index = buildIndex(['user', 'synced', 'project'].map((name) => ({ folder: path.join(base, name), source: name })));
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['store deploy', 'synced deploy']);
});

test('leaves the place of a skill in a dot folder below a link target to its own root', () => {
  const base = path.join(dir, 'linked-above-root');
  const repo = path.join(base, 'repo');
  writeSkill(path.join(repo, '.claude', 'skills', 'deploy'), 'deploy', 'project deploy');
  writeSkill(path.join(base, 'synced', 'deploy'), 'deploy', 'synced deploy');
  fs.mkdirSync(path.join(base, 'user'), { recursive: true });
  fs.symlinkSync(repo, path.join(base, 'user', 'repo'), 'junction');
  const index = buildIndex([
    { folder: path.join(base, 'user'), source: 'user' },
    { folder: path.join(base, 'synced'), source: 'synced' },
    { folder: path.join(repo, '.claude', 'skills'), source: 'project' },
  ]);
  assert.deepStrictEqual(index.skills.map((s) => s.description), ['synced deploy', 'project deploy']);
});
