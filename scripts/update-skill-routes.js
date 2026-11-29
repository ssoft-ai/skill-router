#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { STAMP_FILE } = require('../src/claude-code-sources');

const [dataDir] = process.argv.slice(2);
if (!dataDir) {
  process.stderr.write('update-skill-routes: no data folder given\n');
  process.exit(2);
}
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, STAMP_FILE), `${new Date().toISOString()}\n`);
process.stdout.write('The skill folders below the launch folder will be read again on the next search.\n');
