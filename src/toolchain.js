// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const exec = promisify(execFile);

function sourcePath(file) {
  // The Tersy module loader uses forward slashes even on Windows.
  return file.split(path.sep).join('/');
}
function parseDiagnostic(text) {
  const match = text.trim().match(/^(.+?\.ty):(\d+):\s*([^\n]+)/m);
  return match && {file:match[1], line:Math.max(0,Number(match[2])-1), message:match[3]};
}
async function compile(options, file, output) {
  const args = output ? ['build',sourcePath(file),output] : ['check',sourcePath(file)];
  try {
    await exec(options.compiler,args,{cwd:options.cwd,signal:options.signal,timeout:60000,windowsHide:true});
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Could not start Tersy. Check tersy.compilerPath and the working directory.');
    throw new Error(error.stderr?.trim() || error.message);
  }
}
async function scratch() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'tersy-vscode-'));
  return {dir, exe:path.join(dir,process.platform === 'win32' ? 'program.exe' : 'program'),
    clean: () => fs.rm(dir,{recursive:true,force:true,maxRetries:3})};
}
module.exports = {compile,parseDiagnostic,scratch,exec};
