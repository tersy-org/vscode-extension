// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';

const fs = require('node:fs');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
if (pkg.publisher !== 'Tersy' || pkg.name !== 'tersy' || pkg.license !== 'Apache-2.0')
  throw new Error('Unexpected Marketplace identifier or license');

const version = process.env.REQUESTED_VERSION?.trim() || pkg.version;
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
    version.split('.').some(part => !Number.isSafeInteger(Number(part))))
  throw new Error('Enter a version such as 0.2.1 without a v prefix.');

if (version !== pkg.version) {
  // A dispatch override is local to this checkout. Never push a version commit.
  pkg.version = version;
  fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
}
fs.appendFileSync(process.env.GITHUB_OUTPUT, 'version=' + version + '\n');
console.log('Packaging ' + pkg.publisher + '.' + pkg.name + ' ' + version);
