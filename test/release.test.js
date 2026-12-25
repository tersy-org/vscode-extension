// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {exec,scratch}=require('../src/toolchain');

test('dispatch version is validated and confined to the packaging checkout',async t=>{
  const tmp=await scratch();
  t.after(()=>tmp.clean());
  const source=await fs.readFile('package.json','utf8');
  const manifest=path.join(tmp.dir,'package.json');
  const output=path.join(tmp.dir,'outputs');
  await fs.writeFile(manifest,source);
  const run=version=>exec(process.execPath,[path.resolve('.github/version.js')],{
    cwd:tmp.dir,env:{...process.env,GITHUB_OUTPUT:output,REQUESTED_VERSION:version}
  });
  const pkg=JSON.parse(source);
  assert.equal(pkg.publisher,'Tersy');
  assert.equal(pkg.license,'Apache-2.0');
  await run('');
  for (const bad of ['v2.0.0','1.02.0','1.2','1.2.3-beta','1.2.3\nother=1'])
    await assert.rejects(run(bad),/Enter a version/);
  await run('1.2.3');
  assert.equal(await fs.readFile(output,'utf8'),'version='+pkg.version+'\nversion=1.2.3\n');
  assert.equal(JSON.parse(await fs.readFile(manifest,'utf8')).version,'1.2.3');
  await fs.writeFile(manifest,JSON.stringify({...pkg,publisher:'wrong'}));
  await assert.rejects(run('1.2.4'),/Unexpected Marketplace identifier/);
  assert.equal(await fs.readFile('package.json','utf8'),source);
});
