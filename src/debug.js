// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const {spawn} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const {compile,scratch,exec} = require('./toolchain');

// Each probe opens the pipe for reading and sleeps until the debugger
// closes its writer. No polling inside the program, no replay of user I/O.
class Gate {
  constructor(dir,id) {
    this.path = process.platform === 'win32' ? '\\\\.\\pipe\\'+id : path.join(dir,'pause');
  }
  async start() {
    if (process.platform !== 'win32') return exec('mkfifo',[this.path]);
    this.server = net.createServer(socket => {
      socket.on('error',()=>{});
      this.socket = socket;
      if (this.ready) this.release();
    });
    await new Promise((ok,fail) => this.server.once('error',fail).listen(this.path,ok));
  }
  release() {
    if (this.closed) return;
    if (this.server) {
      this.ready = !this.socket;
      this.socket?.end();
      this.socket = null;
      return;
    }
    const flags = fs.constants.O_WRONLY | fs.constants.O_NONBLOCK;
    try {
      fs.closeSync(fs.openSync(this.path,flags));
    } catch (e) {
      if (e.code !== 'ENXIO') throw e;
      // The marker can arrive just before the child opens the read end.
      this.retry = setTimeout(()=>this.release(),2);
    }
  }
  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.socket?.destroy();
    this.server?.close();
  }
}

function instrument(model,tag,pipe,locals) {
  const points = new Map(), output = [];
  const quote = value => value.replace(/["\\{}]/g,'\\$&');
  const helper = 'probe'+tag;
  const exit = 'print("'+tag+'-")';
  const starts = new Map(model.functions.map(f=>[f.line,f]));
  const ends = new Set(model.functions.map(f=>f.end));
  for (const [i,line] of model.lines.entries()) {
    const point = model.statements.get(i);
    if (ends.has(i)) output.push(exit);
    if (point) {
      const values = locals ? model.visible(i).filter(s=>s.block && ['int','str','bool'].includes(s.type)) : [];
      points.set(i+1,{name:point.frame.symbol.name, values});
      const data = values.map(v=>tag+'v{'+v.name+'}').join('');
      output.push('print("'+tag+'@'+(i+1)+data+tag+';")', helper+'()');
      if (/^(return|fail)\b/.test(point.code)) output.push(exit);
    }
    output.push(line);
    if (starts.has(i)) output.push('print("'+tag+'+'+starts.get(i).symbol.name+'")');
  }
  output.push('fn '+helper+'()', '    fixed signal = read_file("'+quote(pipe)+'") else ""', 'end');
  return {source:output.join('\n'),points};
}

class Session {
  constructor(options,send) {
    this.options = options;
    this.send = send;
    this.seq = 1;
    this.breaks = new Set();
    this.frames = [];
    this.controller = new AbortController();
    this.tag = 'ty'+randomBytes(12).toString('hex');
  }
  emit(event,body={}) { this.send({seq:this.seq++,type:'event',event,body}); }
  output(output,category='console') { this.emit('output',{output,category}); }
  get source() { return {path:this.options.program,name:path.basename(this.options.program)}; }

  handleMessage(request) {
    const {command,arguments:a={}} = request;
    const respond = (body={},error) => this.send({seq:this.seq++,type:'response',request_seq:request.seq,
      command,body,success:!error,message:error});
    try {
      switch (command) {
        case 'initialize':
          respond({supportsConfigurationDoneRequest:true,supportsTerminateRequest:true,supportsEvaluateForHovers:true});
          this.emit('initialized');
          return;
        case 'launch':
          this.launch = a;
          this.options.noDebug ||= !!a.noDebug;
          respond();
          break;
        case 'configurationDone':
          this.configured = true;
          respond();
          break;
        case 'setBreakpoints': {
          const same = path.resolve(a.source.path || '') === path.resolve(this.options.program);
          if (same) this.breaks.clear();
          const breakpoints = (a.breakpoints || []).map(({line})=>{
            const verified = same && !this.options.noDebug && this.options.model.statements.has(line-1);
            if (verified) this.breaks.add(line);
            return {line,verified,message:verified ? undefined : 'Choose an executable statement in the entry file.'};
          });
          return respond({breakpoints});
        }
        case 'threads': return respond({threads:[{id:1,name:'Tersy'}]});
        case 'stackTrace': {
          const frames = this.frames.slice().reverse().map((f,i)=>({
            id:i+1,name:f.name,source:this.source,line:f.line,column:1
          }));
          return respond({stackFrames:frames,totalFrames:frames.length});
        }
        case 'scopes': return respond({scopes:[{name:'Locals',variablesReference:a.frameId,expensive:false}]});
        case 'variables': return respond({variables:this.frames.at(-a.variablesReference)?.variables || []});
        case 'evaluate': {
          const variable = this.frames.at(-(a.frameId||1))?.variables.find(v=>v.name===a.expression.trim());
          return variable ? respond({result:variable.value,type:variable.type,variablesReference:0})
            : respond({},'Only visible scalar names are available.');
        }
        case 'pause': this.pause = true; return respond();
        case 'next': case 'stepIn': case 'stepOut': case 'continue':
          if (!this.stopped) return respond({},'The program is not paused.');
          this.mode = command;
          this.depth = this.frames.length;
          this.stopped = false;
          respond({allThreadsContinued:true});
          this.emit('continued',{threadId:1,allThreadsContinued:true});
          return this.gate.release();
        case 'terminate': case 'disconnect': respond(); return this.dispose();
        default: return respond({},'Unsupported request '+command);
      }
      if (this.launch && this.configured && !this.started && !this.cancelled) {
        this.started = true;
        this.run().catch(e=>{ if (!this.cancelled) this.output(e.message+'\n','stderr'); this.finish(1); });
      }
    } catch (e) { respond({},e.message); }
  }

  onLine(line) {
    const tag = this.tag;
    if (this.partial !== undefined) line = this.partial + '\n' + line;
    if (!line.startsWith(tag)) return this.output(line+'\n','stdout');
    const data = line.slice(tag.length);
    if (data.startsWith('+')) {
      this.frames.push({name:data.slice(1),line:1,variables:[]});
      return;
    }
    if (data === '-') { this.frames.pop(); return; }
    if (!line.endsWith(tag+';')) { this.partial=line; return; }
    this.partial = undefined;
    const [num,...values] = data.slice(1,-tag.length-1).split(tag+'v');
    const n = Number(num), point = this.points.get(n);
    if (!point) return this.gate.release();
    while (this.frames.length && this.frames.at(-1).name !== point.name) this.frames.pop();
    if (!this.frames.length) this.frames.push({name:point.name});
    Object.assign(this.frames.at(-1),{line:n, variables:point.values.map((s,i)=>({
      name:s.name,type:s.type,value:s.type==='str'?JSON.stringify(values[i]):values[i],variablesReference:0
    }))});
    const depth = this.frames.length;
    const step = this.mode==='stepIn' || this.mode==='next' && depth<=this.depth ||
      this.mode==='stepOut' && depth<this.depth;
    const reason = this.breaks.has(n) ? 'breakpoint' : this.pause ? 'pause' :
      this.entry ? 'entry' : step ? 'step' : '';
    this.entry = false;
    if (!reason) return this.gate.release();
    this.stopped = true;
    this.pause = false;
    this.emit('stopped',{reason,threadId:1,allThreadsStopped:true});
  }

  async run() {
    const {model,program,noDebug} = this.options;
    this.entry = this.launch.stopOnEntry;
    this.temp = await scratch();
    const opts = {...this.options,signal:this.controller.signal};
    if (noDebug) await compile(opts,program,this.temp.exe);
    else {
      await compile(opts,program);
      if (model.lines.some(l=>/^\s*(parallel\b|for\b.*\bparallel\s*(#.*)?$)/.test(l)))
        throw new Error('Parallel code requires Run File. The debugger supports sequential entry files.');
      this.gate = new Gate(this.temp.dir,this.tag);
      await this.gate.start();
      // Keep relative imports valid. Never overwrite the original file.
      const copy = path.join(path.dirname(program),'.'+this.tag+'.ty');
      const handle = await fs.promises.open(copy,'wx',0o600);
      try {
        for (const locals of [true,false]) {
          const data = instrument(model,this.tag,this.gate.path,locals);
          this.points = data.points;
          await handle.truncate(0);
          await handle.write(data.source,0,'utf8');
          try { await compile(opts,copy,this.temp.exe); break; }
          catch (error) {
            if (!locals || this.cancelled) throw error;
            this.output('Retrying without local variable inspection.\n');
          }
        }
      } finally {
        await handle.close();
        await fs.promises.unlink(copy);
      }
    }
    if (this.cancelled) return this.finish(0);
    this.child = spawn(this.temp.exe,this.options.args,{cwd:opts.cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});
    this.child.stderr.setEncoding('utf8').on('data',s=>this.output(s,'stderr'));
    let buffer = '';
    this.child.stdout.setEncoding('utf8').on('data',s=>{
      if (noDebug) return this.output(s,'stdout');
      const lines = (buffer+s).split('\n');
      buffer=lines.pop();
      for (const l of lines) this.onLine(l);
    });
    this.child.on('error',e=>this.output(e.message+'\n','stderr'));
    this.child.once('close',code=>{
      if (buffer) this.output(buffer,'stdout');
      this.finish(code ?? 1);
    });
  }
  async finish(code) {
    if (this.ended) return;
    this.ended = true;
    this.gate?.close();
    await this.temp?.clean().catch(e=>this.output(e.message+'\n','stderr'));
    this.emit('exited',{exitCode:code});
    this.emit('terminated');
  }
  dispose() {
    this.cancelled = true;
    this.controller.abort();
    this.child?.kill();
    if (!this.started) this.finish(0);
  }
}
module.exports = {Session,instrument};
