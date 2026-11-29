#!/usr/bin/env node
'use strict';
const os = require('node:os');
const { parseArguments } = require('./src/arguments');
const { serveStdio } = require('./src/mcp');
const { createRouter } = require('./src/router');

let parsed;
try {
  parsed = parseArguments(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`skill-router: ${error.message}\n`);
  process.exit(2);
}

serveStdio(createRouter({
  ...parsed,
  env: process.env,
  home: os.homedir(),
  cwd: process.cwd(),
  pluginRoot: __dirname,
}));
