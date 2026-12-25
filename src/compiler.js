// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const {createHash} = require('node:crypto');
const {exec} = require('./toolchain');

const repo = 'tersy-org/tersy';
const runs = 'https://api.github.com/repos/'+repo+'/actions/workflows/native.yml/runs?branch=main&event=workflow_dispatch&status=success&per_page=1';
const releases = 'https://api.github.com/repos/'+repo+'/releases?per_page=30';
const versionTag = /^v\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/;
const maxBytes = 32*1024*1024;
const sha = data => createHash('sha256').update(data).digest('hex');

function platform(os=process.platform,arch=process.arch) {
  const target = {'linux-x64':'linux-amd64','darwin-arm64':'darwin-arm64','win32-x64':'windows-amd64'}[os+'-'+arch];
  if (!target) throw new Error('No Tersy workflow build for '+os+' '+arch+'. Set tersy.compilerPath to a local compiler.');
  const folder='tersy-'+target;
  const name=os==='win32'?'tersy.exe':os==='linux'?'stage3':'tersy';
  return {target,name,archive:folder+(os==='win32'?'.zip':'.tar.gz'),member:folder+'/'+name};
}

async function download(url,limit=maxBytes) {
  const response=await fetch(url,{
    headers:{'User-Agent':'tersy-vscode','Accept':url.startsWith('https://api.github.com/')?'application/vnd.github+json':'application/octet-stream'},
    signal:AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error('GitHub returned HTTP '+response.status),{status:response.status});
  }
  const chunks=[];
  let bytes=0;
  for await (const chunk of response.body) {
    bytes+=chunk.length;
    if (bytes>limit) throw new Error('Oversized Tersy download.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function artifact(run,dir,archive) {
  // GitHub restricts raw artifact downloads. Let gh handle its own credentials.
  try {
    await exec('gh',['run','download',String(run.id),'--repo','github.com/'+repo,
      '--name','tested-packages','--dir',dir],{cwd:dir,timeout:60000,windowsHide:true});
  } catch {
    throw new Error('The build has no public package. To download its Actions artifact, run gh auth login first.');
  }
  return Promise.all(['SHA256SUMS',archive].map(name=>fs.readFile(path.join(dir,name))));
}

async function install(dir,spec,tag,checksums,data) {
  const line=checksums.toString().split(/\r?\n/).find(s=>s.slice(66)===spec.archive);
  if (!line || !/^[a-f0-9]{64} [ *]/.test(line) || line.slice(0,64)!==sha(data))
    throw new Error('Tersy archive checksum verification failed.');
  const archive=path.join(dir,'verified-'+spec.archive);
  await fs.writeFile(archive,data,{flag:'wx'});
  // Stream only the expected native executable. No archive paths get extracted.
  const {stdout}=await exec('tar',['-xOf',archive,spec.member],
    {encoding:'buffer',maxBuffer:maxBytes,timeout:15000,windowsHide:true,cwd:dir});
  if (!stdout.length) throw new Error('Missing compiler in workflow package.');
  const file=path.join(dir,spec.name);
  await fs.writeFile(file,stdout,{mode:0o700,flag:'wx'});
  const sample=path.join(dir,'verify.ty');
  await fs.writeFile(sample,'fn main()\n    print(42)\nend\n',{flag:'wx'});
  await exec(file,['check',sample],{cwd:dir,timeout:10000,windowsHide:true});
  return {file,tag,digest:sha(stdout)};
}

async function latest(get,spec) {
  // Both publishing workflows attach the same platform archives. A test-only
  // run is a fallback for new repositories without a published package.
  const available=JSON.parse((await get(releases,4*1024*1024)).toString());
  const release=available.filter(r=>!r.draft && versionTag.test(r.tag_name) &&
    [spec.archive,'SHA256SUMS'].every(name=>r.assets?.some(a=>a.name===name)))
    .sort((a,b)=>Date.parse(b.published_at)-Date.parse(a.published_at))[0];
  if (release) return {tag:release.tag_name};
  const run=JSON.parse((await get(runs,2*1024*1024)).toString()).workflow_runs?.[0];
  if (!run || run.conclusion!=='success' || run.head_branch!=='main' || run.event!=='workflow_dispatch' ||
      !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt))
    throw new Error('No Tersy release or successful manual main build was found.');
  return {tag:'debug-'+run.id+'-'+run.run_attempt,run};
}

function manager(root, {get=download, fallback=artifact, notify=()=>{}, now=Date.now}={}) {
  let pending, nextCheck=0, current;
  async function resolve(force) {
    const spec=platform();
    const cache=path.join(root,'compilers',spec.target);
    await fs.mkdir(cache,{recursive:true});
    const manifest=path.join(cache,'current.json');
    if (!current) {
      try {
        const meta=JSON.parse(await fs.readFile(manifest,'utf8'));
        const file=path.join(cache,meta.name);
        if ((versionTag.test(meta.tag) || /^debug-\d+-\d+$/.test(meta.tag)) && meta.name===meta.tag+'-'+meta.digest+'-'+spec.name &&
            /^[0-9a-f]{64}$/.test(meta.digest) && sha(await fs.readFile(file))===meta.digest)
          current={...meta,file};
      } catch { /* Missing or incomplete cache. Fetch a verified build. */ }
    }
    if (current && !force && now()<nextCheck && await fs.stat(current.file).catch(()=>null)) return current;
    let temp;
    try {
      const {tag,run}=await latest(get,spec);
      if (current?.tag!==tag || force || !await fs.stat(current.file).catch(()=>null)) {
        const base='https://github.com/'+repo+'/releases/download/'+tag+'/';
        temp=await fs.mkdtemp(path.join(cache,'.install-'));
        const pair=run ? await fallback(run,temp,spec.archive)
          : [await get(base+'SHA256SUMS',16384),await get(base+spec.archive)];
        const build=await install(temp,spec,tag,...pair);
        const name=tag+'-'+build.digest+'-'+spec.name;
        const file=path.join(cache,name);
        const meta={name,tag,digest:build.digest};
        if (await fs.readFile(file).then(b=>sha(b)!==build.digest,()=>true))
          await fs.rename(build.file,file);
        const staged=path.join(temp,'current.json');
        await fs.writeFile(staged,JSON.stringify(meta));
        await fs.rename(staged,manifest);
        current={...meta,file};
      }
      nextCheck=now()+15*60*1000;
      return current;
    } catch (e) {
      const message='Tersy compiler update failed. '+e.message;
      if (force || !current || await fs.readFile(current.file).then(b=>sha(b)!==current.digest,()=>true))
        throw new Error(message+' Set tersy.compilerPath to use a local compiler.');
      nextCheck=now()+60000;
      notify(message+' Using cached '+current.tag+'.');
      return current;
    } finally {
      if (temp) await fs.rm(temp,{recursive:true,force:true,maxRetries:3});
    }
  }
  return (force=false)=>{
    if (!pending) pending=resolve(force).finally(()=>{pending=undefined;});
    return pending;
  };
}

module.exports={platform,manager};
