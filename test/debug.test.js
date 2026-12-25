// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {Session}=require('../src/debug');
const {analyze}=require('../src/language');
const {compile,parseDiagnostic,scratch}=require('../src/toolchain');
const compiler=process.env.TERSY || (fs.existsSync('../tersy')?path.resolve('../tersy'):'tersy');
const example=[
  'fn square(n:int) -> int','    return n*n','end','fn main()',
  '    def total = 0','    for n in [2,3,4]','        total = total+square(n)',
  '    end','    print("Total: {total}")','end',''
].join('\n');

async function run(t,source,opts={},stop=()=>{}) {
  const temp=await scratch();
  const program=path.join(temp.dir,'hello world.ty');
  fs.writeFileSync(program,source);
  const model=analyze(source,program);
  const output=[], responses=new Map();
  let resolve,reject,id=0,exit;
  const done=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
  function send(command,args={}) {
    const seq=++id;
    session.handleMessage({command,arguments:args,seq});
    assert(responses.get(seq)?.success,command);
    return responses.get(seq).body;
  }
  const session=new Session({compiler,model,cwd:temp.dir,program,args:[],...opts},message=>{
    if (message.type==='response') responses.set(message.request_seq,message);
    if (message.event==='output') output.push(message.body.output);
    if (message.event==='stopped') {
      try {stop(send,message.body);} catch (e) {reject(e);session.dispose();}
    }
    if (message.event==='exited') exit=message.body.exitCode;
    if (message.event==='terminated') resolve();
  });
  const timer=setTimeout(()=>{session.dispose();reject(new Error('timeout '+output.join('')));},8000);
  t.after(async()=>{clearTimeout(timer);session.dispose();await temp.clean();});
  send('initialize');
  send('launch',{stopOnEntry:opts.stopOnEntry});
  const breaks=send('setBreakpoints',{source:{path:program},breakpoints:(opts.lines||[]).map(line=>({line}))});
  send('configurationDone');
  await done;
  assert.equal(fs.readFileSync(program,'utf8'),source);
  assert.deepEqual(fs.readdirSync(temp.dir),['hello world.ty']);
  return {output:output.join(''),exit,breaks};
}

test('live breakpoint, step in, locals, caller, step out and continue',async t=>{
  const events=[];
  const result=await run(t,example,{lines:[7,8]},(send,event)=>{
    const frames=send('stackTrace').stackFrames;
    const frame=frames[0];
    events.push([frame.line,event.reason]);
    if (frame.line===2) {
      assert.equal(frames[1].name,'main');
      assert.equal(send('evaluate',{expression:'n',frameId:1}).result,'2');
      send('stepOut');
    } else {
      const vars=send('variables',{variablesReference:1}).variables;
      assert.equal(vars.find(v=>v.name==='total').value,['0','4','13'][events.length===1?0:events.length-2]);
      send(events.length===1?'stepIn':'continue');
    }
  });
  assert.equal(result.exit,0,result.output);
  assert.equal(result.output,'Total: 29\n');
  assert.deepEqual(result.breaks.breakpoints.map(b=>b.verified),[true,false]);
  assert.deepEqual(events,[[7,'breakpoint'],[2,'step'],[7,'breakpoint'],[7,'breakpoint']]);
});
test('stop on entry, step over, preserve multiline strings',async t=>{
  const lines=[];
  const r=await run(t,'fn main()\n fixed label = "a\\nb"\n print(label)\nend\n',{stopOnEntry:true},(send)=>{
    const line=send('stackTrace').stackFrames[0].line;
    lines.push(line);
    if (line===3) assert.equal(send('evaluate',{expression:'label'}).result,'"a\\nb"');
    send(line===2?'next':'continue');
  });
  assert.equal(r.output,'a\nb\n');
  assert.deepEqual(lines,[2,3]);
});
test('Run File forwards arguments literally and supports parallel code',async t=>{
  const r=await run(t,'fn main()\n fixed input = args()\n parallel\n fixed n = 1\n end\n print(input[0])\nend\n',
    {noDebug:true,args:['a b $HOME']});
  assert.equal(r.output,'a b $HOME\n');
  assert.equal(r.exit,0);
});
test('compiler diagnostics from real source',async t=>{
  const temp=await scratch();
  t.after(()=>temp.clean());
  const file=path.join(temp.dir,'broken.ty');
  fs.writeFileSync(file,'fn main()\n missing()\nend\n');
  await assert.rejects(compile({compiler,cwd:temp.dir},file),e=>parseDiagnostic(e.message)?.line===1);
});
test('terminate a program waiting at a probe',async t=>{
  const r=await run(t,example,{stopOnEntry:true},send=>send('terminate'));
  assert.notEqual(r.exit,0);
});
test('stepping across a call skips its nested statement',async t=>{
  const lines=[];
  const r=await run(t,example,{stopOnEntry:true},send=>{
    const frame=send('stackTrace').stackFrames[0];
    lines.push(frame.line);
    send('next');
  });
  assert.deepEqual(lines,[5,6,7,7,7,9]);
  assert.equal(r.output,'Total: 29\n');
});
test('an ordinary failure reaches the console with the native exit status',async t=>{
  const r=await run(t,'fn main()\n fail "invalid input"\nend\n');
  assert.equal(r.exit,1);
  assert.equal(r.output,'invalid input\n');
});
