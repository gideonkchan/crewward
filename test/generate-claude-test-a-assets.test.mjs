import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {generateStandaloneAssetModule,createFixedDistReader} from '../tools/generate-claude-test-a-assets.mjs';

const htmlPath='/standalone/index.html',jsPath='/assets/index-Abcd1234.js',cssPath='/assets/index-Zyxw5678.css';
const jsName=jsPath.slice(8),cssName=cssPath.slice(8);
const html='<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><script type="module" crossorigin src="'+jsPath+'"></script><link rel="stylesheet" crossorigin href="'+cssPath+'"></head><body><main data-standalone-workspace><p data-standalone-status>Owner access has not been verified.</p><button data-standalone-check hidden>Check access</button><button data-standalone-close hidden>Close workspace</button><section data-standalone-desk hidden></section></main></body></html>\n';
const js='const tag="CrewWard · 測試";\nconsole.log(tag);\n// \u2028 \u2029\n';
const css='.cw{color:white}\n';
function fixture(overrides={}){
  const files=new Map([[htmlPath,Buffer.from(html)],[jsPath,Buffer.from(js)],[cssPath,Buffer.from(css)]]);
  for(const [path,data] of Object.entries(overrides))data===null?files.delete(path):files.set(path,typeof data==='string'?Buffer.from(data):data);
  return {files,reader:{list(dir){
    if(dir==='')return ['standalone','assets'];
    if(dir==='standalone')return ['index.html'];
    if(dir==='assets')return [...files.keys()].filter(p=>p.startsWith('/assets/')).map(p=>p.slice(8)).reverse();
    throw Error('unexpected path');
  },read(path){if(!files.has(path))throw Error('missing fixture');return files.get(path);}}};
}
function rejected(reader,reason){assert.throws(()=>generateStandaloneAssetModule(reader),reason);}
test('fixed entry and hashed JS/CSS produce deterministic exact manifests and UTF8 entries',async()=>{
  const f=fixture(),a=generateStandaloneAssetModule(f.reader),b=generateStandaloneAssetModule(f.reader);
  assert.equal(a,b);
  const {reviewedManifest,entries}=await import('data:text/javascript;base64,'+Buffer.from(a).toString('base64'));
  assert.deepEqual(reviewedManifest.map(x=>x.path),[jsPath,cssPath,htmlPath]);
  assert.deepEqual(reviewedManifest.map(x=>x.mime),['application/javascript','text/css','text/html; charset=utf-8']);
  assert.ok(Object.isFrozen(reviewedManifest)&&Object.isFrozen(entries));
  for(let i=0;i<entries.length;i++){
    const {path,bytes}=entries[i],original=f.files.get(path),record=reviewedManifest[i];
    assert.equal(record.path,path);assert.equal(record.size,original.length);assert.ok(bytes instanceof Uint8Array);
    assert.deepEqual(Buffer.from(bytes),original);
    assert.equal(record.sha256,createHash('sha256').update(original).digest('hex'));
  }
});
test('unexpected/missing/duplicate files and directories fail closed',()=>{
  for(const extra of ['/assets/leaked.js.map','/assets/font-Abcd1234.woff2','/assets/secret-Abcd1234.js','/assets/../index-Zyxw5678.css','/assets/INDEX-Abcd1234.JS',jsPath+'\n',jsPath+'\r',jsPath+'\u2028',jsPath+'\u2029']){
    const f=fixture({[extra]:'not allowed'});rejected(f.reader,/unexpected directory entries/);
  }
  rejected(fixture({[cssPath]:null}).reader,/unexpected directory entries/);
  for(const dir of ['','standalone','assets']){
    const f=fixture(),list=f.reader.list;f.reader.list=d=>d===dir?[...list(d),list(d)[0]]:list(d);
    rejected(f.reader,/unexpected directory entries/);
  }
  for(const [dir,extra] of [['','.vite'],['standalone','other.html'],['assets','source-Abcd1234.js']]){
    const f=fixture(),list=f.reader.list;f.reader.list=d=>d===dir?[...list(d),extra]:list(d);
    rejected(f.reader,/unexpected directory entries/);
  }
});
test('only literal hashed module and stylesheet references from exact HTML accepted',()=>{
  for(const bad of [
    html.replace(jsPath,'/assets/index.js'),html.replace(jsPath,'https://evil.invalid'+jsPath),
    html.replace(jsPath,'/assets/../index-Abcd1234.js'),html.replace(jsPath,'/assets/index-Abcd1234.js?x=1'),
    html.replace(jsPath,'/assets/index-Abcd1234.JS'),html.replace(jsPath,jsPath+'\n'),html.replace(jsPath,jsPath+'\r'),html.replace(jsPath,jsPath+'\u2028'),html.replace(jsPath,jsPath+'\u2029'),html.replace('type="module"','type="text/javascript"'),
    html.replace('</script>','console.log(1)</script>'),html.replace('</head>','<script>inline()</script></head>'),
    html.replace('</head>','<link rel="stylesheet" href="'+cssPath+'"></head>'),
    html.replace('</head>','<base href="https://evil.invalid"></head>'),
    html.replace('</head>','<meta onclick="evil()"></head>'),
    html.replace('</body>','<a href="https://evil.invalid">external</a></body>'),
    html.replace('data-standalone-check','data-other-check'),
    html.replace('data-standalone-check','data-standalone-check data-standalone-check'),
    html.replace('crossorigin src','src="'+jsPath+'" src'),html.replace('</html>',''),
  ]){
    rejected(fixture({[htmlPath]:bad}).reader,/Invalid standalone asset bundle/);
  }
  // Build output may omit crossorigin or use anonymous; attribute order is irrelevant.
  assert.ok(generateStandaloneAssetModule(fixture({[htmlPath]:html.replaceAll(' crossorigin','')}).reader));
  assert.ok(generateStandaloneAssetModule(fixture({[htmlPath]:html.replaceAll('crossorigin','crossorigin="anonymous"')}).reader));
});
test('UTF8, control bytes, source maps, malformed text and individual byte cap fail closed',()=>{
  for(const [path,value] of [[jsPath,Buffer.from([0xc0,0x80])],[jsPath,'\uFEFF'+js],[jsPath,'let a=1;\0'],
    [jsPath,'// sourceMappingURL=source.js.map'],[jsPath,'<!doctype html>bad'],[jsPath,'   '],[cssPath,'not a style'],
    [cssPath,'/* sourceMappingURL=source.css.map */ .ok{}'],[htmlPath,'\uFEFF'+html],[jsPath,Buffer.alloc(2*1024*1024+1,32)]]){
    rejected(fixture({[path]:value}).reader,/Invalid standalone asset bundle/);
  }
});
test('directory changes during collection reject instead of emitting partial manifest',()=>{
  const f=fixture(),list=f.reader.list;let n=0;
  f.reader.list=d=>d==='assets'&&++n===2?[...list(d),'extra-Abcd1234.js']:list(d);
  rejected(f.reader,/unexpected directory entries/);
});

// Fake filesystem exercises the actual fixed-root reader, including checks
// against no-follow opens and pre/open/post-read identity. No files written.
function fakeFs(mode='normal'){
  const root='/canonical-private-repo/dist-standalone';
  const files=new Map([[root+'/standalone/index.html',Buffer.from(html)],[root+jsPath,Buffer.from(js)],[root+cssPath,Buffer.from(css)]]);
  const dirs=new Set([root,root+'/standalone',root+'/assets']);
  const ids=new Map([...files.keys()].map((p,i)=>[p,i+10]));
  const openFiles=new Map(),opens=[],closed=[];
  let nextFd=30,stats=0;
  function fileStat(path,change=false){
    const size=files.get(path).length+(change?1:0);
    return {size,nlink:mode==='hardlink'&&path===root+jsPath?2:1,dev:1,ino:ids.get(path)+(change?1:0),mtimeMs:17,ctimeMs:19,
      isSymbolicLink:()=>mode==='file-symlink'&&path===root+jsPath,isFile:()=>true,isDirectory:()=>false};
  }
  const api={
    realpathSync(path){
      if(!path.startsWith('/canonical-private-repo'))return '/canonical-private-repo';
      if(mode==='escape'&&path===root+jsPath)return '/elsewhere/source.js';
      return path;
    },
    lstatSync(path){
      if(dirs.has(path))return {isSymbolicLink:()=>mode==='root-symlink'&&path===root||mode==='dir-symlink'&&path===root+'/assets',
        isFile:()=>false,isDirectory:()=>true};
      if(!files.has(path))throw Error('bad fixture path');
      return fileStat(path,mode==='replaced-after'&&path===root+jsPath&&stats>3);
    },
    readdirSync(path){
      if(path===root)return ['standalone','assets'];
      if(path===root+'/standalone')return ['index.html'];
      if(path===root+'/assets')return [jsName,cssName];
      throw Error('bad fixture directory');
    },
    openSync(path,flags){
      assert.equal(flags&constants.O_NOFOLLOW,constants.O_NOFOLLOW);
      assert.equal(flags&constants.O_ACCMODE,constants.O_RDONLY&constants.O_ACCMODE);
      if(!files.has(path))throw Error('bad fixture file');const fd=nextFd++;opens.push(path);openFiles.set(fd,{path,pos:0});return fd;
    },
    fstatSync(fd){const opened=openFiles.get(fd);stats++;return fileStat(opened.path,mode==='changed-before-open'&&opened.path===root+jsPath);},
    readSync(fd,buffer,offset,len,position){
      assert.equal(position,null);const file=openFiles.get(fd),bytes=files.get(file.path);
      if(mode==='growth'&&file.path===root+jsPath){buffer.fill(32,offset,offset+len);return len;}
      const count=Math.min(len,bytes.length-file.pos);if(count===0)return 0;
      bytes.copy(buffer,offset,file.pos,file.pos+count);file.pos+=count;return count;
    },
    closeSync(fd){closed.push(fd);openFiles.delete(fd);}
  };
  return {api,opens,closed,openFiles};
}
test('fixed filesystem reader opens only reviewed output assets and always closes descriptors',()=>{
  const f=fakeFs(),reader=createFixedDistReader(f.api);
  assert.ok(generateStandaloneAssetModule(reader));
  assert.deepEqual(f.opens.sort(),['/canonical-private-repo/dist-standalone'+jsPath,'/canonical-private-repo/dist-standalone'+cssPath,'/canonical-private-repo/dist-standalone'+htmlPath].sort());
  assert.equal(f.closed.length,3);assert.equal(f.openFiles.size,0);
  for(const path of ['../.env','/assets/../secret.js','/assets/source.js','/standalone/other.html','/vite.config.mjs']){
    assert.throws(()=>reader.read(path),/unexpected asset path/);
  }
  assert.throws(()=>reader.list('../'),/unexpected directory path/);
});
test('symlink, path escape, hardlink and changing built-file identity/size refuse safely',()=>{
  for(const mode of ['root-symlink','dir-symlink','file-symlink','escape','hardlink','changed-before-open','growth','replaced-after']){
    const f=fakeFs(mode);rejected(createFixedDistReader(f.api),/Invalid standalone asset bundle/);
    assert.equal(f.openFiles.size,0);
    if(['file-symlink','escape','hardlink'].includes(mode))assert.ok(!f.opens.some(path=>path.endsWith(jsPath)));
  }
});
