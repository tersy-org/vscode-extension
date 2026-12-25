// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {manager,platform}=require('../src/compiler');
const {scratch,exec}=require('../src/toolchain');

test('choose the workflow archive and native executable for each target',()=>{
  assert.equal(platform('win32','x64').member,'tersy-windows-amd64/tersy.exe');
  assert.equal(platform('win32','x64').archive,'tersy-windows-amd64.zip');
  assert.equal(platform('linux','x64').member,'tersy-linux-amd64/stage3');
  assert.equal(platform('darwin','arm64').member,'tersy-darwin-arm64/tersy');
  assert.throws(()=>platform('linux','arm64'),/compilerPath/);
});

const linux = {skip:process.platform!=='linux'||process.arch!=='x64'};
async function fixture(t) {
  const temp=await scratch();
  t.after(()=>temp.clean());
  const spec=platform();
  const file=path.join(temp.dir,spec.member);
  await fs.mkdir(path.dirname(file));
  const binary=process.env.TERSY_NATIVE || path.resolve('../tersy-source/bootstrap/linux-amd64');
  await fs.copyFile(binary,file);
  await exec('tar',['-czf',spec.archive,path.dirname(spec.member)],{cwd:temp.dir});
  const data=await fs.readFile(path.join(temp.dir,spec.archive));
  const sums=Buffer.from(createHash('sha256').update(data).digest('hex')+'  '+spec.archive+'\n');
  const run={id:1234,run_attempt:2,event:'workflow_dispatch',head_branch:'main',conclusion:'success'};
  const calls=[];
  const get=async url=>{
    calls.push(url);
    if(url.includes('/releases?')) return Buffer.from(JSON.stringify(run.unpublished ? [] : [
      {tag_name:'v0.1.0',published_at:'2025-01-01',assets:[{name:spec.archive},{name:'SHA256SUMS'}]},
      {tag_name:'v1.0.'+run.id,published_at:'2026-01-01',assets:[{name:spec.archive},{name:'SHA256SUMS'}]},
      {tag_name:'v1.0.9999',published_at:'2026-02-01',assets:[]}
    ]));
    if(url.includes('/native.yml/runs?')) {
      assert(url.includes('status=success'));
      assert(url.includes('branch=main'));
      return Buffer.from(JSON.stringify({workflow_runs:[run]}));
    }
    assert(url.startsWith('https://github.com/tersy-org/tersy/releases/download/v1.0.'+run.id+'/'));
    if(url.endsWith('/SHA256SUMS'))return sums;
    assert(url.endsWith('/'+spec.archive));
    return data;
  };
  return {root:temp.dir,sums,data,run,get,calls};
}

test('install once across requests, execute native compiler, keep a verified offline cache',linux,async t=>{
  const {root,get,calls,run}=await fixture(t);
  let clock=0;
  const resolve=manager(root,{get,now:()=>clock});
  const [a,b]=await Promise.all([resolve(),resolve()]);
  assert.equal(a.file,b.file);
  assert.equal(a.tag,'v1.0.1234');
  await resolve();
  assert.equal(calls.length,3);
  const program=path.join(root,'example.ty'),out=path.join(root,'example');
  await fs.writeFile(program,'fn main()\n    print(6*7)\nend\n');
  await exec(a.file,['build',program,out]);
  assert.equal((await exec(out)).stdout,'42\n');
  run.id++;
  clock=20*60*1000;
  const fresh=await resolve();
  assert.equal(fresh.tag,'v1.0.1235');
  const offline=async()=>{throw new Error('offline');};
  const warnings=[];
  const cached=manager(root,{get:offline,notify:s=>warnings.push(s)});
  assert.equal((await cached()).file,fresh.file);
  assert.match(warnings[0],/offline/);
  await fs.writeFile(fresh.file,'changed');
  await assert.rejects(manager(root,{get:offline})(),/offline/);
});

test('reject a bad checksum before installing or replacing a cached build',linux,async t=>{
  const {root,get,run,data}=await fixture(t);
  const before=await manager(root,{get})();
  data[0]^=1;
  run.id++;
  await assert.rejects(manager(root,{get})(true),/checksum/);
  assert.equal((await manager(root,{get})()).file,before.file);
});

test('missing public release uses tested-packages from the exact successful run',linux,async t=>{
  const {root,get,run,sums,data}=await fixture(t);
  run.unpublished=true;
  const fallback=async (chosen,dir,archive)=>{
    assert.deepEqual(chosen,run);
    assert.equal(archive,platform().archive);
    return [sums,data];
  };
  const build=await manager(root,{get,fallback})();
  assert.equal(build.tag,'debug-1234-2');
  run.event='pull_request';
  await assert.rejects(manager(root,{get,fallback})(true),/No Tersy release/);
});
