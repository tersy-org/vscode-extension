// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {createRequire}=require('node:module');

// Exercise extension registration against the contract used by the extension host.
// Set TERSY_EXTENSION to smoke-test the actual files from a VSIX installation.
test('activation, trust, imports, member suggestions and debug launch',async()=>{
  const base=path.resolve(process.env.TERSY_EXTENSION||'.');
  const manifest=require(path.join(base,'package.json'));
  const entry=path.resolve(base,manifest.main);
  const commands={},providers={};
  const item=class {constructor(label){this.label=label;}};
  const folder={uri:{fsPath:process.cwd()}};
  const uri={scheme:'file',fsPath:path.join(process.cwd(),'main.ty')};
  const doc={fileName:uri.fsPath,uri,languageId:'tersy',
    getText:()=> 'use "./users": User\nfn main()\n    fixed user = User(1)\n    user.\nend\n',
    lineAt:()=>({text:'    user.'})};
  const calls=[];
  const vscode={
    ColorThemeKind:{Light:1,Dark:2},
    workspace:{onDidChangeTextDocument(){},onDidOpenTextDocument(){},isTrusted:false,getWorkspaceFolder:()=>folder,textDocuments:[],getConfiguration:()=>({get:(_key,val)=>val}),
      onDidSaveTextDocument(){},onDidCloseTextDocument(){},openTextDocument:()=>doc,
      fs:{readFile:async()=>Buffer.from('pub type User\n id:int\nend\n')}},
    window:{visibleTextEditors:[],activeColorTheme:{kind:1},createTextEditorDecorationType(){return {};},
      onDidChangeActiveColorTheme(){},onDidChangeVisibleTextEditors(){},onDidChangeTextEditorVisibleRanges(){},
      activeTextEditor:{document:doc},showErrorMessage:msg=>calls.push(msg)},
    Uri:{file:fsPath=>({fsPath,scheme:'file'})},SnippetString:class{appendText(){return this;}appendTabstop(){return this;}},
    CompletionItem:item,CompletionItemKind:{},
    commands:{registerCommand:(id,callback)=>{commands[id]=callback;}},
    languages:{createDiagnosticCollection:()=>({})},
    debug:{registerDebugConfigurationProvider:(_,p)=>{providers.config=p;},
      registerDebugAdapterDescriptorFactory:(_,p)=>{providers.adapter=p;},
      startDebugging:(f,c,options)=>calls.push({c,options})}
  };
  for (const kind of ['CompletionItem','Definition','Hover','SignatureHelp','DocumentSymbol'])
    vscode.languages['register'+kind+'Provider']=(_,provider)=>{providers[kind]=provider;};
  const local=createRequire(entry),extension={exports:{}};
  const load=new Function('require','module',fs.readFileSync(entry,'utf8'));
  load(name=>name==='vscode'?vscode:local(name),extension);
  extension.exports.activate({subscriptions:[],globalStorageUri:folder.uri});
  for (const {command} of manifest.contributes.commands) assert.equal(typeof commands[command],'function');
  assert.equal(typeof providers.adapter.createDebugAdapterDescriptor,'function');
  await commands['tersy.run']();
  assert.match(calls.pop(),/Trust/);
  vscode.workspace.isTrusted=true;
  const items=await providers.CompletionItem.provideCompletionItems(doc,{line:3,character:9});
  assert(items.some(item=>item.label==='id'));
  await commands['tersy.run']();
  assert.equal(calls.pop().options.noDebug,true);
  await commands['tersy.debug']();
  assert.equal(calls.pop().options.noDebug,false);
  assert.equal(providers.config.resolveDebugConfiguration(folder,{}).type,'tersy');
});

test('Check, Run and Debug resolve the same managed executable unless a path is set',async()=>{
  const base=path.resolve(process.env.TERSY_EXTENSION||'.');
  const entry=path.join(base,'src','extension.js');
  const local=createRequire(entry),extension={exports:{}};
  const source=fs.readFileSync(entry,'utf8');
  const uri={scheme:'file',fsPath:path.join(process.cwd(),'main.ty')};
  let override='',requests=0;
  const vscode={workspace:{isTrusted:true,getWorkspaceFolder:()=>null,
    getConfiguration:()=>({get:(key,value)=>key==='compilerPath'?override:value})}};
  const options=new Function('require','module',source+'\nreturn options;')(
    name=>name==='vscode'?vscode:local(name),extension);
  const managed=async()=>{requests++;return {file:'/installed/stage3'};};
  assert.equal((await options(uri,managed)).compiler,'/installed/stage3');
  assert.equal((await options(uri,managed,{args:['x']})).compiler,'/installed/stage3');
  override='./tersy';
  assert.equal((await options(uri,managed)).compiler,path.resolve('tersy'));
  vscode.workspace.isTrusted=false;
  await assert.rejects(options(uri,managed),/Trust/);
  assert.equal(requests,2);
});
