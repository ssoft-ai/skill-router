'use strict';

const AGENTS = ['claude-code', 'codex'];

function parseArguments(argv) {
  if (argv[0] !== '--agent') return { agent: undefined, folders: argv };
  const agent = argv[1] ?? '';
  if (!AGENTS.includes(agent)) throw new Error(`unknown agent: ${agent}`);
  return { agent, folders: argv.slice(2) };
}

module.exports = { AGENTS, parseArguments };
