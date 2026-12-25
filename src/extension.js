// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';
const vscode = require('vscode');
const path = require('node:path');
const {analyze,callAt,keywords,libraries,split} = require('./language');
const {compile,parseDiagnostic} = require('./toolchain');
const {manager} = require('./compiler');
const {Session} = require('./debug');

const selector = {language:'tersy',scheme:'file'};
const config = uri => vscode.workspace.getConfiguration('tersy',uri);
const {workspace,window,languages,debug} = vscode;

function trusted() {
  if (!workspace.isTrusted) throw new Error('Trust this workspace before running Tersy.');
}
async function options(uri,managed,launch={}) {
  trusted();
  if (uri.scheme !== 'file' || !uri.fsPath.endsWith('.ty')) throw new Error('Select a local .ty file.');
  const folder = workspace.getWorkspaceFolder(uri);
  const base = folder?.uri.fsPath || path.dirname(uri.fsPath);
  const settings = config(uri);
  let compiler = settings.get('compilerPath','').trim().replaceAll('${workspaceFolder}',base);
  if (/[\\/]/.test(compiler)) compiler = path.resolve(base,compiler);
  if (!compiler) compiler=(await managed()).file;
  const args = launch.args ?? settings.get('args',[]);
  if (!Array.isArray(args) || args.some(a=>typeof a!=='string')) throw new Error('Use an array of strings for args.');
  return {program:uri.fsPath,compiler,cwd:path.resolve(base,launch.cwd || '.'),args};
}
async function active() {
  trusted();
  const doc = window.activeTextEditor?.document;
  if (!doc || doc.languageId!=='tersy') throw new Error('Open a Tersy program first.');
  if (doc.isUntitled || doc.isDirty) {
    if (!await doc.save()) throw new Error('Save the program first.');
  }
  return window.activeTextEditor.document;
}

async function modelFor(doc) {
  const text = doc.getText(), imported = [];
  if (workspace.isTrusted) {
    const uses = text.matchAll(/^\s*use\s+"(\.[^"\n]+)"\s*:\s*([^\n#]+)/gm);
    for (const [,relative,items] of uses) {
      const file = path.resolve(path.dirname(doc.fileName),relative.endsWith('.ty') ? relative : relative+'.ty');
      const uri = vscode.Uri.file(file);
      if (!workspace.getWorkspaceFolder(uri)) continue;
      try {
        const open = workspace.textDocuments.find(d=>d.fileName===file);
        const source = open?.getText() ?? Buffer.from(await workspace.fs.readFile(uri)).toString();
        const names = split(items);
        imported.push(...analyze(source,file).symbols.filter(s=>s.public && names.includes(s.name)));
      } catch { /* Missing imports are reported by tersy check. */ }
    }
  }
  return analyze(text,doc.fileName,imported);
}
const kind = {type:'Struct',function:'Function',module:'Module',field:'Field',variable:'Variable',constant:'Constant',parameter:'Variable'};
function location(s) {
  return new vscode.Location(vscode.Uri.file(s.file),new vscode.Position(s.line,0));
}
async function symbolAt(doc,pos) {
  const range = doc.getWordRangeAtPosition(pos,/[A-Za-z_]\w*/);
  if (!range) return;
  const before = doc.lineAt(pos).text.slice(0,range.start.character);
  const receiver = before.match(/(\w+)\.$/)?.[1];
  const model = await modelFor(doc);
  return model.candidates(pos.line,receiver).find(s=>s.name===doc.getText(range));
}
function registerLanguage(add) {
  add(languages.registerCompletionItemProvider(selector,{
    async provideCompletionItems(doc,pos) {
      const prefix = doc.lineAt(pos).text.slice(0,pos.character);
      const receiver = prefix.match(/(\w+)\.\w*$/)?.[1];
      const model = await modelFor(doc), seen = new Set(), results = [];
      const items = model.candidates(pos.line,receiver);
      if (!receiver) {
        items.push(...keywords.map(name=>({name,kind:'keyword'})));
        if (/^\s*use\s+\w*$/.test(prefix)) items.push(...Object.keys(libraries).map(name=>({name,kind:'module'})));
      }
      for (const s of items) {
        if (seen.has(s.name)) continue;
        seen.add(s.name);
        const item = new vscode.CompletionItem(s.name,vscode.CompletionItemKind[kind[s.kind] || 'Keyword']);
        item.detail=s.label;
        item.documentation=s.doc;
        if (s.kind==='function' && !/^\w*\s*[(\[]/.test(doc.lineAt(pos).text.slice(pos.character))) {
          item.insertText=new vscode.SnippetString().appendText(s.name+'(');
          if (s.args.length) item.insertText.appendTabstop(1);
          item.insertText.appendText(')');
          if (s.args.length) item.command={command:'editor.action.triggerParameterHints',title:'Parameter hints'};
        }
        results.push(item);
      }
      return results;
    }
  },'.'));
  add(languages.registerHoverProvider(selector,{
    async provideHover(doc,pos) {
      const s=await symbolAt(doc,pos);
      if (!s) return;
      const md=new vscode.MarkdownString().appendCodeblock(s.label,'tersy');
      if (s.doc) md.appendText(s.doc);
      return new vscode.Hover(md);
    }
  }));
  add(languages.registerDefinitionProvider(selector,{
    async provideDefinition(doc,pos) {
      const s=await symbolAt(doc,pos);
      if (s?.file) return location(s);
    }
  }));
  add(languages.registerSignatureHelpProvider(selector,{
    async provideSignatureHelp(doc,pos) {
      const prefix=doc.getText(new vscode.Range(Math.max(0,pos.line-15),0,pos.line,pos.character));
      const call=callAt(prefix);
      if (!call) return;
      const s=(await modelFor(doc)).candidates(pos.line,call.receiver).find(v=>v.name===call.name);
      if (!s?.args) return;
      const info=new vscode.SignatureInformation(s.kind==='type'?s.name+'('+s.args.join(', ')+')':s.label,s.doc);
      info.parameters=s.args.map(p=>new vscode.ParameterInformation(p));
      const help=new vscode.SignatureHelp();
      help.signatures=[info];
      help.activeParameter=Math.max(0,Math.min(call.index,s.args.length-1));
      help.activeSignature=0;
      return help;
    }
  },'(',','));
  add(languages.registerDocumentSymbolProvider(selector,{
    provideDocumentSymbols(doc) {
      return analyze(doc.getText(),doc.fileName).symbols.filter(s=>!s.block && s.file).map(s=>{
        const start=doc.lineAt(s.line).range;
        const end=doc.lineAt(Math.min(s.body?.end ?? s.line,doc.lineCount-1)).range.end;
        return new vscode.DocumentSymbol(s.name,s.label,vscode.SymbolKind[kind[s.kind]],
          new vscode.Range(start.start,end),start);
      });
    }
  }));
}

function activate(context) {
  const add=disposable=>context.subscriptions.push(disposable);
  const fetchBuild = manager(context.globalStorageUri.fsPath,{notify:message=>window.showWarningMessage(message)});
  const managed = (force=false)=>window.withProgress({
    location:vscode.ProgressLocation.Window,title:'Tersy: Checking workflow build'
  },()=>fetchBuild(force));
  const diagnostics=languages.createDiagnosticCollection('tersy');
  const pending=new Map(), sessions=new Set();
  add(diagnostics);
  add({dispose(){ for (const c of pending.values()) c.abort(); for (const session of sessions) session.dispose(); }});
  registerLanguage(add);
  require('./highlight').register(vscode,add);

  async function check(doc,manual) {
    const uri=doc.uri, key=uri.toString(), version=doc.version;
    pending.get(key)?.abort();
    const controller=new AbortController();
    pending.set(key,controller);
    diagnostics.delete(uri);
    try {
      await compile({...await options(uri,managed),signal:controller.signal},doc.fileName);
      if (manual && !controller.signal.aborted) window.setStatusBarMessage('Tersy check passed',3000);
    } catch (e) {
      if (controller.signal.aborted || doc.version!==version) return;
      const error=parseDiagnostic(e.message);
      if (!error) { window.showErrorMessage(e.message); return; }
      const line=doc.lineAt(Math.min(error.line,doc.lineCount-1));
      const diagnostic=new vscode.Diagnostic(line.range,error.message,vscode.DiagnosticSeverity.Error);
      diagnostic.source='Tersy';
      diagnostics.set(uri,[diagnostic]);
      if (manual) window.showErrorMessage(error.message);
    } finally {
      if (pending.get(key)===controller) pending.delete(key);
    }
  }
  add(workspace.onDidSaveTextDocument(doc=>{
    if (workspace.isTrusted && languages.match(selector,doc) && config(doc.uri).get('checkOnSave',true))
      return check(doc,false);
  }));
  add(workspace.onDidCloseTextDocument(doc=>{
    pending.get(doc.uri.toString())?.abort();
    diagnostics.delete(doc.uri);
  }));

  const command=(name,fn)=>add(vscode.commands.registerCommand('tersy.'+name,async()=>{
    try { await fn(); } catch(e) { window.showErrorMessage(e.message); }
  }));
  command('updateCompiler',async()=>{
    trusted();
    const build=await managed(true);
    window.showInformationMessage('Installed Tersy '+build.tag+'. Clear tersy.compilerPath to use the managed compiler.');
  });
  command('docs',()=>vscode.env.openExternal(vscode.Uri.parse('https://tersy.org/docs/')));
  command('check',async()=>check(await active(),true));
  async function launch(noDebug) {
    const doc=await active();
    return debug.startDebugging(workspace.getWorkspaceFolder(doc.uri),
      {type:'tersy',request:'launch',name:'Tersy: '+path.basename(doc.fileName),program:doc.fileName,noDebug},{noDebug});
  }
  command('run',()=>launch(true));
  command('debug',()=>launch(false));
  add(debug.registerDebugConfigurationProvider('tersy',{
    resolveDebugConfiguration(folder,cfg) {
      if (!cfg.type && window.activeTextEditor?.document.languageId==='tersy')
        return {name:'Tersy: Current File',type:'tersy',request:'launch',program:'${file}'};
      return cfg;
    },
    async resolveDebugConfigurationWithSubstitutedVariables(folder,cfg) {
      trusted();
      if (!cfg.program) throw new Error('Select a Tersy entry file.');
      cfg.program=path.resolve(folder?.uri.fsPath || path.dirname(cfg.program),cfg.program);
      const doc=await workspace.openTextDocument(vscode.Uri.file(cfg.program));
      if (doc.isDirty && !await doc.save()) return undefined;
      return cfg;
    }
  }));
  add(debug.registerDebugAdapterDescriptorFactory('tersy',{
    async createDebugAdapterDescriptor(session) {
      const cfg=session.configuration,uri=vscode.Uri.file(cfg.program);
      const doc=await workspace.openTextDocument(uri);
      const data={...await options(uri,managed,cfg),noDebug:!!cfg.noDebug,model:analyze(doc.getText(),doc.fileName)};
      const events=new vscode.EventEmitter();
      const adapter=new Session(data,message=>events.fire(message));
      sessions.add(adapter);
      return new vscode.DebugAdapterInlineImplementation({
        onDidSendMessage:events.event,
        handleMessage:m=>adapter.handleMessage(m),
        dispose(){sessions.delete(adapter);adapter.dispose();events.dispose();}
      });
    }
  }));
}
module.exports={activate};
