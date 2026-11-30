'use strict';
const { SESSION_CAPABILITIES, codexHomeOf, sessionFolderOf } = require('./codex-sources');
const { createMcpServer } = require('./mcp');
const { launchFolderOf, nestedWalksFor, resolveRoots } = require('./sources');
const { instructionsText, loadText, searchText } = require('./texts');
const { createTools } = require('./tools');
const { version } = require('../package.json');

const MAX_LIMIT = 20;
const PROJECT_NOT_SEARCHED = 'Project skills were not searched: Codex did not pass the session\'s folder.';

const INSTRUCTIONS = 'Before you read the project, call search_skills to find the installed skills for the task. The '
  + 'search compares words, not meaning. For each result that fits the task, call load_skill with its folder and follow '
  + 'the instructions it returns.';

const SEARCH_DEFINITION = {
  name: 'search_skills',
  description: 'Call this tool when a task starts or changes, with the task in a few English words. It returns the '
    + 'installed skills whose name, description or instructions share the most words with the query, best match first, '
    + 'each with its folder and description.',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'The task in a few English words, even for a request in another language: what is done to what, '
          + 'naming the language and the kind of file, as a task on the tests of a Python module names "Python" and '
          + '"test".',
      },
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: 'The most names to return; 10 when omitted.' },
    },
    required: ['query'],
  },
  annotations: { readOnlyHint: true },
};

const LOAD_DEFINITION = {
  name: 'load_skill',
  description: 'Returns a found skill\'s instructions, its folder, which the files they name are read from, and '
    + 'the skills stored inside that folder.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'A folder search_skills or load_skill returned.' } },
    required: ['path'],
  },
  annotations: { readOnlyHint: true },
};

function validSearchArguments({ query, limit }) {
  if (typeof query !== 'string' || query.trim() === '') throw new Error('query must name the task in words');
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_LIMIT)) {
    throw new Error(`limit must be a whole number from 1 to ${MAX_LIMIT}`);
  }
  return { query, limit };
}

function instructionsWithTree(tools, limit) {
  try {
    return instructionsText(INSTRUCTIONS, tools.skillTree(), tools.shownPath, limit);
  } catch (error) {
    process.stderr.write(`skill-router: the instructions go without the tree of nested skills: ${error.message}\n`);
    return INSTRUCTIONS;
  }
}

function createRouter({ agent, folders, env, home, cwd, pluginRoot, log = (line) => process.stderr.write(line) }) {
  if (!agent && folders.length === 0) return switchedOff('no agent named and no skill folders given', log);
  const codexHome = agent === 'codex' && folders.length === 0 ? codexHomeOf({ env, home, pluginRoot }) : undefined;
  if (codexHome?.mismatch) {
    return switchedOff(`installed in ${codexHome.mismatch.installed}, while Codex's home is ${codexHome.mismatch.expected}`, log);
  }
  const underCodex = codexHome !== undefined;
  const nestedWalks = nestedWalksFor({ agent, folders, env, log });
  const startedIn = nestedWalks && launchFolderOf({ agent, env, cwd, meta: {} });
  if (startedIn) nestedWalks.folders(startedIn);
  let session = { roots: [], meta: {}, nested: [] };
  const tools = createTools({ roots: () => resolveRoots({ agent, folders, env, home, cwd, session }), home });
  const withSession = (answer) => (args, current) => {
    if (!agent) return answer(args);
    const launch = nestedWalks && launchFolderOf({ agent, env, cwd, meta: current.meta });
    return Promise.all([current.roots(), launch ? nestedWalks.folders(launch) : []]).then(([roots, nested]) => {
      session = { roots, meta: current.meta, nested };
      return answer(args);
    });
  };
  const searched = (args) => {
    const text = searchText(tools.searchSkills(validSearchArguments(args)), tools.shortFolder);
    return underCodex && !sessionFolderOf(session.meta) ? `${text}\n${PROJECT_NOT_SEARCHED}` : text;
  };
  return createMcpServer({
    name: 'skill-router',
    version,
    instructions: instructionsWithTree(tools, Number(env.SKILL_ROUTER_INSTRUCTIONS_LIMIT) || undefined),
    capabilities: underCodex ? { experimental: Object.fromEntries(SESSION_CAPABILITIES.map((name) => [name, {}])) } : {},
    tools: [
      {
        definition: SEARCH_DEFINITION,
        handler: withSession(searched),
      },
      {
        definition: LOAD_DEFINITION,
        handler: withSession((args) => loadText(tools.loadSkill(args), tools.shownPath, tools.shortFolder)),
      },
    ],
  });
}

function switchedOff(reason, log) {
  log(`skill-router: switched off: ${reason}\n`);
  return createMcpServer({ name: 'skill-router', version, tools: [] });
}

module.exports = { createRouter };
