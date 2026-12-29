import * as nodeFs from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

// Owner-pilot bundle only. This program reads the fixed Vite output and
// prints a deterministic ESM module after all checks. It has no path argument,
// never reads source/config/env files, and never deploys or contacts a service.
const entryPath='/standalone/index.html';
const assetName=/^[A-Za-z0-9_-]{1,80}-[A-Za-z0-9_-]{8}\.(?:js|css)(?![\s\S])/u;
const maxFileBytes=2*1024*1024;
const maxTotalBytes=16*1024*1024;
const mimes=Object.freeze({html:'text/html; charset=utf-8',js:'application/javascript',css:'text/css'});
const fixedDist=resolve(fileURLToPath(new URL('../dist-standalone/',import.meta.url)));
const fail=reason=>{throw new Error('Invalid standalone asset bundle: '+reason);};
const sameNames=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const exactNames=(value,expected,where)=>{
  if(!Array.isArray(value)||value.some(x=>typeof x!=='string')||new Set(value).size!==value.length||
      !sameNames([...value].sort(),[...expected].sort()))fail('unexpected directory entries in '+where);
};
const isAssetPath=path=>typeof path==='string'&&path.startsWith('/assets/')&&assetName.test(path.slice(8));

function boundedFile(info,where){
  if(!info||info.isSymbolicLink()||!info.isFile()||info.nlink!==1||
      !Number.isSafeInteger(info.size)||info.size<1||info.size>maxFileBytes)fail('not a bounded unlinked regular file: '+where);
}
function sameStat(a,b){
  return a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.nlink===b.nlink&&
    a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
}

// Injection is for deterministic offline tests only; root and allowed paths
// remain fixed by this module. Real files are opened without following links
// and checked against their pre-open and post-read identity and size.
export function createFixedDistReader(fs=nodeFs){
  if(!Number.isInteger(nodeFs.constants.O_NOFOLLOW)||nodeFs.constants.O_NOFOLLOW===0)fail('no no-follow file opens on this platform');
  const parent=fs.realpathSync(dirname(fixedDist));
  const root=join(parent,'dist-standalone');
  function directory(relative){
    if(!['','standalone','assets'].includes(relative))fail('unexpected directory path');
    const check=path=>{
      const stat=fs.lstatSync(path);
      if(stat.isSymbolicLink()||!stat.isDirectory()||fs.realpathSync(path)!==path)fail('unsafe directory path');
      return path;
    };
    check(root);
    return relative?check(join(root,relative)):root;
  }
  function list(relative){
    const entries=fs.readdirSync(directory(relative));
    if(!Array.isArray(entries)||entries.some(name=>typeof name!=='string'||name.includes('/')||name.includes('\\')||name==='.'||name==='..')||
        new Set(entries).size!==entries.length)fail('invalid directory listing');
    return [...entries].sort();
  }
  function read(path){
    if(path!==entryPath&&!isAssetPath(path))fail('unexpected asset path');
    const [,part,name]=path.split('/');
    const absolute=join(directory(part),name);
    const before=fs.lstatSync(absolute);
    boundedFile(before,path);
    if(fs.realpathSync(absolute)!==absolute)fail('asset path escaped its directory');
    let fd;
    try{
      fd=fs.openSync(absolute,nodeFs.constants.O_RDONLY|nodeFs.constants.O_NOFOLLOW);
      const opened=fs.fstatSync(fd);
      boundedFile(opened,path);
      if(!sameStat(before,opened))fail('asset changed before open');
      // Never use an unbounded readFile on a file that can change size.
      const bytes=Buffer.alloc(opened.size+1);
      let count=0;
      while(count<bytes.length){
        const n=fs.readSync(fd,bytes,count,bytes.length-count,null);
        if(!Number.isSafeInteger(n)||n<0||n>bytes.length-count)fail('invalid file read');
        if(n===0)break;
        count+=n;
      }
      if(count!==opened.size)fail('asset changed size while reading');
      const after=fs.fstatSync(fd),final=fs.lstatSync(absolute);
      boundedFile(after,path);boundedFile(final,path);
      if(!sameStat(opened,after)||!sameStat(opened,final)||fs.realpathSync(absolute)!==absolute)
        fail('asset changed during read');
      return bytes.subarray(0,count);
    }finally{if(fd!==undefined)fs.closeSync(fd);}
  }
  return Object.freeze({list,read});
}

function plainAttributes(raw){
  const attributes=new Map();
  let remaining=raw.trim();
  while(remaining){
    const match=/^([A-Za-z][A-Za-z0-9-]*)(?:\s*=\s*"([^"<>]*)")?(?=\s|$)/u.exec(remaining);
    if(!match)fail('malformed generated asset tag');
    const name=match[1].toLowerCase();
    if(attributes.has(name))fail('repeated asset tag attribute');
    attributes.set(name,match[2]??null);
    remaining=remaining.slice(match[0].length).trimStart();
  }
  return attributes;
}
function crossOriginOk(attrs){return !attrs.has('crossorigin')||[null,'','anonymous'].includes(attrs.get('crossorigin'));}
function assetReferences(html){
  if(!/^<!doctype html>[\s\S]*<\/html>\s*$/iu.test(html))fail('malformed standalone HTML document');
  const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/giu)];
  const links=[...html.matchAll(/<link\b([^>]*)>/giu)];
  if(scripts.length!==1||links.length!==1||scripts[0][2].trim()!=='')fail('expected only generated module and stylesheet');
  const js=plainAttributes(scripts[0][1]),css=plainAttributes(links[0][1]);
  if([...js.keys()].some(k=>!['type','src','crossorigin'].includes(k))||
      js.get('type')!=='module'||!crossOriginOk(js)||
      [...css.keys()].some(k=>!['rel','href','crossorigin'].includes(k))||
      css.get('rel')!=='stylesheet'||!crossOriginOk(css))fail('unexpected generated asset tag');
  const jsPath=js.get('src'),cssPath=css.get('href');
  if(!isAssetPath(jsPath)||!jsPath.endsWith('.js')||!isAssetPath(cssPath)||!cssPath.endsWith('.css'))
    fail('unexpected generated asset reference');
  const remainder=html.replace(scripts[0][0],'').replace(links[0][0],'');
  if(/<\/?(?:script|link|base|iframe|object|embed|style|form)\b|<!--|\b(?:src|href|srcset|action|formaction|poster|on[a-z]+)\s*=/iu.test(remainder))
    fail('unexpected reference or active markup in standalone HTML');
  for(const marker of ['workspace','status','desk','check','close']){
    const matches=[...remainder.matchAll(new RegExp('\\bdata-standalone-'+marker+'(?=[\\s>])','gu'))];
    if(matches.length!==1)fail('missing or repeated standalone entry marker');
  }
  return [jsPath,cssPath].sort();
}

function decoded(bytes,path){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>maxFileBytes)fail('invalid asset bytes');
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{fail('invalid UTF-8 asset');}
  if(!text.trim()||text.startsWith('\ufeff')||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)||
      !Buffer.from(text,'utf8').equals(Buffer.from(bytes)))fail('malformed asset text: '+path);
  if(path!==entryPath&&(/^\s*</u.test(text)||/sourceMappingURL\s*=/u.test(text)))
    fail('unexpected markup or source-map reference in compiled asset');
  if(path.endsWith('.css')&&!/\{[\s\S]*\}/u.test(text))fail('malformed stylesheet');
  return text;
}
const literal=value=>JSON.stringify(value).replace(/\u2028/gu,'\\u2028').replace(/\u2029/gu,'\\u2029');

// Current standalone entry graph is a single Vite module and stylesheet.
// No arbitrary source or binary asset is admitted. If a future reviewed build
// changes its output shape, fail closed; update the contract in review.
export function generateStandaloneAssetModule(reader=createFixedDistReader(),buildId){
  if(buildId!==undefined&&(typeof buildId!=='string'||!/^[a-f0-9]{64}(?![\s\S])/u.test(buildId)))fail('invalid build identity');
  let identityFound=false;
  exactNames(reader.list(''),['assets','standalone'],'output root');
  exactNames(reader.list('standalone'),['index.html'],'standalone');
  const entry=reader.read(entryPath);
  const entryText=decoded(entry,entryPath);
  const assets=assetReferences(entryText),assetNames=assets.map(path=>path.slice(8));
  exactNames(reader.list('assets'),assetNames,'assets');
  const collected=[{path:entryPath,bytes:entry}];
  for(const path of assets)collected.push({path,bytes:reader.read(path)});
  exactNames(reader.list(''),['assets','standalone'],'output root after read');
  exactNames(reader.list('standalone'),['index.html'],'standalone after read');
  exactNames(reader.list('assets'),assetNames,'assets after read');
  let total=0;
  const manifest=[],entries=[];
  for(const {path,bytes} of collected.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)){
    const text=decoded(bytes,path);
    if(path.endsWith('.js')&&buildId!==undefined)identityFound=text.includes(buildId);
    total+=bytes.byteLength;if(total>maxTotalBytes)fail('asset bundle exceeds total byte cap');
    const mime=mimes[path.slice(path.lastIndexOf('.')+1)];
    if(!mime)fail('unexpected asset MIME');
    const sha256=createHash('sha256').update(bytes).digest('hex');
    // The generated expression encodes this exact UTF-8 text. Verify it
    // independently against the original bytes before emitting the module.
    const encoded=new TextEncoder().encode(text);
    if(encoded.byteLength!==bytes.byteLength||createHash('sha256').update(encoded).digest('hex')!==sha256)
      fail('generated asset SHA256 mismatch');
    manifest.push({path,mime,size:bytes.byteLength,sha256});
    entries.push('  {path:'+literal(path)+',bytes:new TextEncoder().encode('+literal(text)+')}');
  }
  if(buildId!==undefined&&!identityFound)fail('compiled page build identity missing');
  return '// Generated from the verified standalone Vite build; do not edit.\n'+
    (buildId===undefined?'':'export const buildId='+literal(buildId)+';\n')+
    'export const reviewedManifest=Object.freeze('+JSON.stringify(manifest,null,2)+'.map(Object.freeze));\n'+
    'export const entries=Object.freeze([\n'+entries.join(',\n')+'\n].map(Object.freeze));\n';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv.length!==2)throw new Error('No path or other arguments are accepted.');
  process.stdout.write(generateStandaloneAssetModule());
}
