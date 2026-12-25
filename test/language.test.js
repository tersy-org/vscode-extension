// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {analyze,callAt,split,keywords} = require('../src/language');
const {parseDiagnostic} = require('../src/toolchain');

test('aliases, scope boundaries, parameters, receiver calls and fields',()=>{
  const text = [
    'use math as m','type Job','  id:int','end','fn start(j:Job)','end',
    'fn main()','    fixed job = Job(1)','    if true','        def queue = List[Job]()',
    '        queue.add(job)','    end','    print(m.square(job.id))','end'
  ].join('\n');
  const model=analyze(text,'main.ty');
  const names=(line,name)=>model.candidates(line,name).map(s=>s.name);
  assert(names(10,'queue').includes('add'));
  assert(!names(12).includes('queue'));
  assert(names(12,'job').includes('id'));
  assert(names(12,'job').includes('start'));
  assert(names(12,'m').includes('sqrt'));
  assert(!names(12).includes('j'));
  assert.equal(model.candidates(12,'job').find(v=>v.name==='id').line,2);
});
test('public import navigation and signature information',()=>{
  const lib=analyze('pub fn get(data:Map[str,int], key:str) -> int\n return data[key]\nend','lib.ty');
  const model=analyze('fn main()\nend','main.ty',lib.symbols.filter(s=>s.public));
  const symbol=model.candidates(1).find(s=>s.name==='get');
  assert.equal(symbol.file,'lib.ty');
  assert.deepEqual(symbol.args,['data:Map[str,int]','key:str']);
  assert.deepEqual(callAt('foo(math.min(2,7), "a,b", '),{name:'foo',index:2,receiver:undefined});
  assert.deepEqual(callAt('print(m.min(7,'),{name:'min',index:1,receiver:'m'});
  assert.deepEqual(split('List[int], Map[str, List[int]]'),['List[int]','Map[str, List[int]]']);
});
test('diagnostic paths and line conversion',()=>{
  assert.equal(parseDiagnostic('no compiler'),null);
  assert.deepEqual(parseDiagnostic('C:\\hello world\\entry.ty:8: Try an int\n'),
    {file:'C:\\hello world\\entry.ty',line:7,message:'Try an int'});
});
test('grammar and scoped colors cover Tersy tokens',()=>{
  const grammar=require('../syntaxes/tersy.tmLanguage.json');
  const rules=grammar.repository.code.patterns;
  for (const word of keywords) assert(rules.some(r=>r.match && new RegExp('^(?:'+r.match+')$').test(word)),word);
  const {colors,scan}=require('../src/highlight');
  const css='../site/docs/assets/style.css';
  if (fs.existsSync(css)) {
    const source=fs.readFileSync(css,'utf8');
    for (const [kind,[light,dark]] of Object.entries(colors).filter(([key])=>["keyword","function","string","number","comment"].includes(key))) {
      assert(source.includes('--'+kind+': '+light));
      assert(source.includes('--'+kind+': '+dark));
    }
  }
  const line='def? x = "cost: {square(21)}" # test';
  const tokens=[];
  scan(line,(name,a,b)=>tokens.push([name,line.slice(a,b)]));
  assert.deepEqual(tokens.map(([kind])=>kind),['keyword','variable','operator','string','string','operator',
    'function','punctuation','number','punctuation','operator','string','comment']);
  assert.equal(tokens.map(([,text])=>text).join(''),'def?x="cost: {square(21)}"# test');
});
test('Tersy-only colors leave other editors and theme selections alone',()=>{
  const {register}=require('../src/highlight');
  const manifest=require('../package.json');
  assert(!manifest.contributes.themes && !manifest.contributes.iconThemes);
  for (const icon of [manifest.icon,...Object.values(manifest.contributes.languages[0].icon)])
    assert(fs.existsSync(require('node:path').join(__dirname,'..',icon)));
  const painted=[];
  const doc={getText:()=>'print(123)',languageId:'tersy',lineCount:1,lineAt:()=>({text:'print(123)'})};
  const editor={document:doc,visibleRanges:[{start:{line:0},end:{line:0}}],
    setDecorations(style,ranges){if(ranges.length)painted.push(style);}};
  const other={document:{languageId:'python'},setDecorations(){assert.fail('other editor');}};
  const noop=()=>{};
  register({ColorThemeKind:{Light:1,Dark:2},Range:class{},
    window:{visibleTextEditors:[editor,other],activeColorTheme:{kind:2},createTextEditorDecorationType:o=>o,
      onDidChangeVisibleTextEditors:noop,onDidChangeTextEditorVisibleRanges:noop,onDidChangeActiveColorTheme:noop},
    workspace:{onDidChangeTextDocument:noop,onDidOpenTextDocument:noop}},noop);
  assert.deepEqual(painted.map(s=>s.dark.color),['#f2dc8c','#f0b7c8','#a6adbb']);
});
test('record types, aliases, optional generics, operators, escapes and interpolation',()=>{
  const {scan,colors,namesFor}=require('../src/highlight');
  const names=namesFor({getText:()=> 'type data\nend\nuse math as m\nfn format[T](pair:Map[str,T?]) -> str'});
  function check(line) {
    const tokens=[];
    scan(line,(kind,a,b)=>{assert(colors[kind]);tokens.push([line.slice(a,b),kind]);},names);
    assert.equal(tokens.map(t=>t[0]).join('').replace(/\s/g,''),line.replace(/\s/g,''));
    return Object.fromEntries(tokens);
  }
  const header=check('fn format[T](pair:Map[str,T?]) -> data');
  assert.equal(header.pair,'parameter');
  assert.equal(header.data,'type');
  assert.equal(header['->'],'operator');
  assert.equal(header['?'],'operator');
  const body=check('print("x\\n{m.min(item.price, LIMIT)} \\{ #literal") #comment');
  assert.equal(body['\\n'],'escape');
  assert.equal(body.m,'namespace');
  assert.equal(body.min,'function');
  assert.equal(body.price,'property');
  assert.equal(body.LIMIT,'number');
  assert.equal(body['#comment'],'comment');
  assert.equal(body[' #literal'],'string');
});
