'use strict';
const { createMcpServer } = require('./mcp');
const { nestedWalkFor, resolveRoots } = require('./sources');
const { instructionsText, loadText, searchText } = require('./texts');
const { createTools } = require('./tools');
const { version } = require('../package.json');

const MAX_LIMIT = 20;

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

function createRouter({ agent, folders, env, home, cwd, log = (line) => process.stderr.write(line) }) {
  if (!agent && folders.length === 0) return switchedOff('no agent named and no skill folders given', log);
  const nestedWalk = nestedWalkFor({ agent, folders, env, cwd, log });
  let session = { roots: [], meta: {}, nested: [] };
  const tools = createTools({ roots: () => resolveRoots({ agent, folders, env, home, cwd, session }), home });
  const withSession = (answer) => (args, current) => {
    if (!agent) return answer(args);
    return Promise.all([current.roots(), nestedWalk ? nestedWalk.folders() : []]).then(([roots, nested]) => {
      session = { roots, meta: current.meta, nested };
      return answer(args);
    });
  };
  return createMcpServer({
    name: 'skill-router',
    version,
    instructions: instructionsWithTree(tools, Number(env.SKILL_ROUTER_INSTRUCTIONS_LIMIT) || undefined),
    tools: [
      {
        definition: SEARCH_DEFINITION,
        handler: withSession((args) => searchText(tools.searchSkills(validSearchArguments(args)), tools.shortFolder)),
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
