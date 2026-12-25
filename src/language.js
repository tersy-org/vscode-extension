// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
'use strict';

const keywords = 'use as type pub fn end def def? fixed if else for in parallel break continue and or not while return is try fail unsafe take empty true false int str bool List Map'.split(' ');
const fn = (name, args, type, doc) => ({
  kind: 'function', name, type, doc, args: split(args),
  label: name + '(' + args + ')' + (type ? ' -> ' + type : '')
});
const builtins = [
  fn('print','value: int | bool | str','','Write a value and a newline.'),
  fn('len','value: str | List | Map','int','Count bytes in text or live collection entries.'),
  fn('parse_int','text: str','int','Read a signed decimal integer. Handle failure with try or else.'),
  fn('to_str','n: int','str','Convert an integer to decimal text.'),
  fn('args','','List[str]','Program arguments excluding the executable name.'),
  fn('read_file','path: str','str','Read a whole file. Handle failure with try or else.'),
  fn('write_file','path: str, text: str','','Create or replace a file. Handle failure with try or else.'),
  fn('copy','value: T','T','Copy an owned tree. External looks keep their original targets.'),
  fn('take','place: T','T','Move an object out of its owning place.')
];
const pick = (...names) => builtins.filter(f => names.includes(f.name));
const libraries = {
  math: [
    fn('abs','n: int','int','Absolute value. The minimum integer overflows.'),
    fn('min','a: int, b: int','int','Return the smaller integer.'),
    fn('max','a: int, b: int','int','Return the larger integer.'),
    fn('square','n: int','int','Multiply n by itself with overflow checks.'),
    fn('sqrt','n: int','int','Integer square root rounded down. Fails for a negative input.')
  ],
  strings: [...pick('len','parse_int','to_str'), fn('slice','text: str, start: int, stop: int','str','Byte range from start up to but excluding stop. Invalid bounds fail.')],
  files: pick('read_file','write_file'), os: pick('args')
};

// Ignore separators inside strings, generic arguments and nested calls.
function split(text) {
  if (!text.trim()) return [];
  let depth = 0, start = 0;
  const parts = [];
  for (const match of mask(text).matchAll(/[()[\],]/g)) {
    if (match[0] === ',') {
      if (!depth) { parts.push(text.slice(start,match.index).trim()); start = match.index + 1; }
    } else depth += '(['.includes(match[0]) ? 1 : -1;
  }
  return [...parts, text.slice(start).trim()];
}
function mask(text) {
  return text.replace(/"(?:\\.|[^"\\])*"?|#.*/g, s => ' '.repeat(s.length));
}

function infer(expr, lookup) {
  expr = expr.trim().replace(/^try\s+/, '');
  if (/^"/.test(expr)) return 'str';
  if (/^(true|false)\b/.test(expr)) return 'bool';
  if (/^-?\d+/.test(expr)) return 'int';
  if (expr.startsWith('[')) return 'List[' + infer(expr.slice(1),lookup) + ']';
  const m = expr.match(/^(\w+)(?:\.(\w+))?(\[.*?\])?\s*(\()?/);
  if (!m) return '';
  const [,name,member,params,call] = m;
  if (call && ['List','Map'].includes(name)) return name + (params || '');
  const source = lookup(name);
  if (member) {
    if (member === 'copy') return source?.type;
    return members(source,lookup).find(s => s.name === member)?.type || '';
  }
  if (params && !call) return element(source?.type);
  if (source?.kind === 'type') return name + (params || '');
  if (name === 'copy' || name === 'take') return infer(expr.slice(m[0].length),lookup);
  return source?.type || '';
}
function element(type) {
  return split(type?.match(/^(?:List|Map)\[(.*)\]$/)?.[1] || '').pop() || '';
}
function members(source,lookup) {
  if (!source) return [];
  if (source.members) return [...source.members];
  const type = source.type || '';
  const result = [];
  if (/^(str$|List\[|Map\[)/.test(type)) result.push(fn('len','','int',builtins[1].doc));
  if (type.startsWith('List[')) result.push(fn('add','value: '+element(type),'','Append one item.'));
  if (/^(List|Map)\[/.test(type)) {
    const key = type.startsWith('Map') ? 'key: '+split(type.slice(4,-1))[0] : 'value: '+element(type);
    result.push(fn('has',key,'bool','Check membership.'),fn('remove',key,'','Remove the first match or the named key.'));
  }
  if (type && !/^(int|str|bool)$/.test(type)) {
    result.push(fn('copy','',type,builtins[7].doc));
    result.push(...(lookup(type.split(/[?\[]/)[0])?.fields || []));
  }
  return result;
}

function analyze(text, file, imports = []) {
  const lines = text.split(/\r?\n/);
  const symbols = [...imports], blocks = [], statements = new Map(), functions = [];
  const visible = line => symbols.filter(s => !s.block || (s.line < line && s.block.end >= line)).reverse();
  function lookup(name,line) {
    return visible(line).find(s => s.name === name) || builtins.find(s => s.name === name);
  }
  const add = (name,kind,line,type,block,extra={}) => {
    const item = { name,kind,line,file,type,block,label:name+(type ? ': '+type : ''),...extra };
    symbols.push(item);
    return item;
  };
  const open = (kind,line) => {
    const b = {kind,line,end:lines.length};
    blocks.push(b);
    return b;
  };
  let depth = 0;
  for (let i=0; i<lines.length; i++) {
    const raw = lines[i].trim(), code = mask(raw).trim();
    if (!code) continue;
    const continued = depth > 0;
    for (const c of code) depth += c === '(' ? 1 : c === ')' ? -1 : 0;
    if (continued) continue;
    let m;
    if (/^end\b/.test(code)) {
      if (blocks.length) blocks.pop().end = i;
      continue;
    }
    if (/^else\b/.test(code)) {
      if (blocks.length) blocks.pop().end = i;
      open('if',i);
      continue;
    }
    if ((m = raw.match(/^use\s+(\w+)(?:\s+as\s+(\w+)|\s*:\s*([^#]+))?/))) {
      const lib = Object.hasOwn(libraries,m[1]) && libraries[m[1]];
      if (lib && m[3]) symbols.push(...lib.filter(s => split(m[3]).includes(s.name)));
      else if (lib) add(m[2] || m[1],'module',i,'',null,{members:lib});
      continue;
    }
    if ((m = code.match(/^(pub\s+)?(fn|type)\s+(\w+)(?:\[[^\]]+\])?/))) {
      const block = open(m[2],i);
      const params = split(code.match(/\((.*)\)/)?.[1] || '');
      block.symbol = add(m[3],m[2] === 'fn' ? 'function' : 'type',i,
        code.split('->')[1]?.trim() || '',null,{label:code,args:params,fields:[],public:!!m[1],body:block});
      if (m[2] === 'fn') functions.push(block);
      for (const arg of params) {
        const [name,type] = arg.split(':').map(s=>s.trim());
        if (name && type) add(name,'parameter',i,type,block);
      }
      continue;
    }
    const owner = blocks.at(-1), find = name => lookup(name,i);
    if (owner?.kind === 'type') {
      if ((m = code.match(/^(\w+)\s*:\s*(.+)/))) {
        owner.symbol.fields.push({kind:'field',name:m[1],type:m[2],file,line:i,label:code});
        owner.symbol.args.push(code);
      }
      continue;
    }
    const frame = blocks.find(b=>b.kind==='fn');
    if (frame && !blocks.some(b => b.kind==='parallel')) statements.set(i,{frame,code});
    if ((m = raw.match(/^(pub\s+)?(fixed|def\??)\s+(\w+)\s*=\s*(.+)/))) {
      const scope = owner?.kind === 'parallel' ? blocks.at(-2) : owner;
      add(m[3],m[2]==='fixed'?'constant':'variable',i,m[2]==='def?'?'':infer(m[4],find),scope,
        {public:!!m[1],expr:m[4]});
    }
    if (/^if\b|^while\b|^unsafe\b|^parallel\b/.test(code)) open(code.split(/\s/)[0],i);
    else if ((m = code.match(/^for\s+(\w+)\s+in\s+(.+)/))) {
      const b = open(/\bparallel$/.test(code)?'parallel':'for',i);
      add(m[1],'variable',i,element(infer(m[2],find)),b);
    } else if ((m = code.match(/\belse\s+(\w+)$/)) && !['true','false','empty'].includes(m[1])) {
      add(m[1],'variable',i,'str',open('handler',i));
    }
  }
  function candidates(line,receiver) {
    const find = name => lookup(name,line);
    if (!receiver) return [...visible(line),...builtins];
    const obj = find(receiver);
    const list = members(obj,find);
    for (const s of visible(line)) {
      if (s.kind==='function' && s.args[0]?.split(':')[1]?.trim() === obj?.type && obj?.type)
        list.push({...s,args:s.args.slice(1)});
    }
    return list;
  }
  return {file,lines,symbols,functions,statements,visible,candidates};
}

function callAt(prefix) {
  const s = mask(prefix);
  let depth = 0;
  for (let i=s.length-1;i>=0;i--) {
    if (s[i]===')') depth++;
    if (s[i]==='(') {
      if (depth>0) { depth--; continue; }
      const m = s.slice(0,i).match(/(?:(\w+)\.)?(\w+)(?:\[[\w,\s\[\]?]+\])?\s*$/);
      return m && {receiver:m[1],name:m[2],index:Math.max(0,split(prefix.slice(i+1)).length-1)};
    }
  }
}
module.exports = {analyze,keywords,builtins,libraries,callAt,split,mask};
