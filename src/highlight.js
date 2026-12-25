// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';

const grammar = require('../syntaxes/tersy.tmLanguage.json');
const colors = {
  keyword: ['#3a55c4','#8fa8ff'],
  function: ['#7a5c00','#f2dc8c'],
  string: ['#0b6e75','#7fd1d8'],
  number: ['#a03a66','#f0b7c8'],
  comment: ['#636979','#7e8494'],
  type: ['#70439a','#c9aff5'],
  namespace: ['#435987','#aabff5'],
  property: ['#176684','#8ccce9'],
  parameter: ['#8c4522','#efb78e'],
  operator: ['#754388','#d6aeeb'],
  punctuation: ['#585e6b','#a6adbb'],
  variable: ['#1d1d1f','#dcdcdc'],
  escape: ['#a03a66','#f0b7c8']
};
const roles = {
  'keyword.control':'keyword','constant.language':'keyword','storage.type':'type',
  'constant.numeric.integer':'number','constant.other':'number','entity.name.function':'function',
  'entity.name.namespace':'namespace','entity.name.type':'type','keyword.operator':'operator',
  'variable.parameter':'parameter','variable.other.property':'property','variable.other':'variable',
  'comment.line.number-sign':'comment','punctuation':'punctuation'
};
const rules = grammar.repository.code.patterns.filter(r=>r.match).map(r=>({
  regex:new RegExp(r.match,'y'),kind:roles[r.name.replace(/\.tersy$/,'')]
}));

// Keep declared names recognizable even when their capitalization is unconventional.
const documents=new WeakMap();
function namesFor(doc) {
  const cached=documents.get(doc);
  if (cached && cached.version===doc.version) return cached.names;
  const names=new Map();
  for (const match of doc.getText().matchAll(/^\s*(?:pub\s+)?(?:(type|fn)\s+([A-Za-z_]\w*)|use\s+(\w+)\s+as\s+(\w+))/gm)) {
    if (match[4]) names.set(match[4],'namespace');
    else names.set(match[2],match[1]==='type'?'type':'function');
  }
  documents.set(doc,{version:doc.version,names});
  return names;
}

function scan(line,emit,names) {
  let index=0, quoted=false, nested=0;
  while (index<line.length) {
    const start=index;
    if (quoted) {
      const c=line[index++];
      if (c==='\\') {
        if (index<line.length) index++;
        emit('escape',start,index);
      } else if (c==='{') {
        nested++;
        quoted=false;
        emit('operator',start,index);
      } else {
        if (c==='"') quoted=false;
        else while (index<line.length && !/["\\{]/.test(line[index])) index++;
        emit('string',start,index);
      }
    } else if (line[index]==='"') {
      quoted=true;
      emit('string',start,++index);
    } else if (nested && line[index]==='}') {
      nested--;
      quoted=true;
      emit('operator',start,++index);
    } else if (/\s/.test(line[index])) index++;
    else {
      for (const {regex,kind} of rules) {
        regex.lastIndex=index;
        if (!regex.test(line)) continue;
        index=regex.lastIndex;
        const named=names?.get(line.slice(start,index));
        emit(named && kind!=='property' && line[start-1]!=='.' ? named : kind,start,index);
        break;
      }
      if (index===start) index++;
    }
  }
}

function register(vscode,add) {
  const {window,workspace,ColorThemeKind,Range}=vscode;
  const styles=Object.entries(colors).map(([name,[light,dark]])=>{
    const style=window.createTextEditorDecorationType({light:{color:light},dark:{color:dark}});
    add(style);
    return [name,style];
  });
  const marked=new Set();
  function paint() {
    const visible=window.visibleTextEditors;
    for (const editor of marked) if (!visible.includes(editor)) marked.delete(editor);
    const kind=window.activeColorTheme.kind;
    for (const editor of visible) {
      const doc=editor.document;
      if (doc.languageId!=='tersy' || (kind!==ColorThemeKind.Light && kind!==ColorThemeKind.Dark)) {
        if (marked.delete(editor)) for (const [,style] of styles) editor.setDecorations(style,[]);
        continue;
      }
      marked.add(editor);
      const names=namesFor(doc);
      const ranges=Object.fromEntries(styles.map(([name])=>[name,[]]));
      // Only scan visible lines plus a small buffer for scrolling.
      let next=0;
      for (const view of editor.visibleRanges) {
        const end=Math.min(doc.lineCount,view.end.line+21);
        for (let i=Math.max(next,view.start.line-20); i<end; i++) {
          scan(doc.lineAt(i).text,(name,a,b)=>ranges[name].push(new Range(i,a,i,b)),names);
        }
        next=end;
      }
      for (const [name,style] of styles) editor.setDecorations(style,ranges[name]);
    }
  }
  let timer;
  function refresh() {
    if (!timer) timer=setTimeout(()=>{timer=undefined;paint();},35);
  }
  add(window.onDidChangeVisibleTextEditors(refresh));
  add(window.onDidChangeTextEditorVisibleRanges(e=>{if(e.textEditor.document.languageId==='tersy') refresh();}));
  add(window.onDidChangeActiveColorTheme(refresh));
  add(workspace.onDidChangeTextDocument(e=>{if(e.document.languageId==='tersy') refresh();}));
  add(workspace.onDidOpenTextDocument(refresh));
  add({dispose(){clearTimeout(timer);marked.clear();}});
  paint();
}
module.exports={register,scan,colors,namesFor};
