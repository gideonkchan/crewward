import test from 'node:test';
import assert from 'node:assert/strict';
import {createUsageBackup,parseUsageBackup,mountUsageLedgerPortability,MAX_USAGE_BACKUP_CHARS} from '../site/usage-ledger-portability.mjs';
import {analyzeUsageSeries} from '../site/usage-measurement.mjs';

const common={scenario:'A',profile:'A',cycle:'A',sent:10,matched:10,resends:0,receipt:true,isolated:true,stable:true};
function pair(i=0,reverse=false,failed=false){
  const start=i*20,reading=100000+i*2030;
  const early={...common,start,end:start+10,before:reading,after:reading+(reverse?1030:1000)};
  const late={...common,start:start+10,end:start+20,before:early.after,after:reading+2030};
  return {metric:'tokens',step:1,direct:reverse?late:early,crew:{...(reverse?early:late),receipt:!failed}};
}
const pairs=[pair(),pair(1,true),pair(2,false,true)];
test('exact round-trip preserves eligibility, manually reported readings and failed trials without verdict metadata',()=>{
 const backup=createUsageBackup(pairs);assert.equal(backup.ok,true);assert.equal(backup.count,3);
 assert.doesNotMatch(backup.text,/verdict|estimatePercent|provider|account|timestamp/);
 const restored=parseUsageBackup(backup.text);assert.equal(restored.ok,true);assert.deepEqual(restored.pairs,pairs);
 assert.deepEqual(restored.report,analyzeUsageSeries(pairs));assert.equal(restored.report.eligiblePairs,2);
 assert.equal(restored.report.verdict,'compatible');assert.equal(restored.report.rows[2].eligible,false);
 assert.equal(parseUsageBackup(backup.text.replace(/\n/gu,'\r\n')).ok,true);
 assert.equal(parseUsageBackup(JSON.stringify(JSON.parse(backup.text))).ok,true);
 assert.equal(createUsageBackup(Array.from({length:16},(_,i)=>pair(i,i%2===1))).ok,true);
});
test('rejects duplicate keys, duplicate pairs, unexpected metadata, wrong cohort and oversized input without echo',()=>{
 const backup=createUsageBackup(pairs).text;
 for(const raw of [
  backup.replace('"schema": 1','"schema": 9, "schema": 1'),
  backup.replace('"cycle": "A"','"cycle": "B", "cycle": "A"'),
  backup.replace('"kind":','"secret": "SENTINEL", "kind":'),
  backup.replace('"tokens"','"EXTRA_NO_ECHO"'),
  backup.replace('"tokens"','{"toString": null}'),
  backup.replace('"tokens"','["tokens"]'),
  backup.replace('"schema": 1','"schema": 1.0'),
  'x'.repeat(MAX_USAGE_BACKUP_CHARS+1), '{}','null','[]'
 ]){
  const r=parseUsageBackup(raw);assert.equal(r.ok,false);assert.doesNotMatch(JSON.stringify(r),/SENTINEL|EXTRA_NO_ECHO/);
 }
 const dup={...pair(),direct:Object.fromEntries(Object.entries(pair().direct).reverse())};
 assert.equal(createUsageBackup([pair(),dup]).code,'duplicate');
 assert.equal(createUsageBackup([pair(),{...pair(1),direct:{...pair(1).direct,scenario:'B'}}]).code,'cohort');
 assert.equal(createUsageBackup([pair(),{...pair(1),direct:{...pair(1).direct,private:'SENTINEL'}}]).code,'invalid');
 assert.equal(createUsageBackup([]).code,'size');
 assert.equal(createUsageBackup(Array(1)).code,'invalid');
 assert.equal(createUsageBackup([{...pair(),metric:['tokens']}]).code,'invalid');
 assert.equal(createUsageBackup(Array.from({length:17},(_,i)=>pair(i))).code,'size');
});
test('overlap and meter reversal are reevaluated and excluded; not silently deleted or promoted',()=>{
 const overlap=pair(1,true);overlap.crew.start=15;
 const b=createUsageBackup([pair(),overlap]);assert.equal(b.ok,true);
 const r=parseUsageBackup(b.text);assert.equal(r.report.eligiblePairs,0);assert.equal(r.report.recordedPairs,2);
 assert.ok(r.report.rows.every(x=>x.exclusions.some(y=>y.includes('Overlapping windows'))));
});
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.handlers=new Map();this.style={};this.value='';this.checked=false;this.hidden=false;}
 set textContent(v){this.firstChild=v?{nodeType:3,data:String(v)}:null;}
 get textContent(){return (this.firstChild?.data??'')+this.children.map(c=>c.textContent).join('');}
 append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(){}
 addEventListener(k,f){const l=this.handlers.get(k)??[];l.push(f);this.handlers.set(k,l);}
 removeEventListener(k,f){this.handlers.set(k,(this.handlers.get(k)??[]).filter(x=>x!==f));}
 dispatch(k){for(const f of this.handlers.get(k)??[])f({preventDefault(){}});}
 focus(){this.focused=true;}
}
const walk=n=>[n,...n.children.flatMap(walk)],named=(r,name)=>walk(r).find(n=>n.name===name),button=(r,text)=>walk(r).find(n=>n.tag==='button'&&n.textContent===text);
const fixture=()=>{
 const root=new Node('root'),doc={createElement:t=>new Node(t)};
 let ledger=[],restores=0;
 const view=mountUsageLedgerPortability(root,doc,{readPairs:()=>ledger,onRestore(p){if(ledger.length)return false;ledger=p;restores++;view.invalidate();return true;}});
 return {root,view,get ledger(){return ledger;},get restores(){return restores;},replace(p){ledger=p;view.invalidate();}};
};
test('review then attest then restore; stale staged input, duplicates and nonempty ledger do not mutate data',()=>{
 const f=fixture(),r=f.root,input=named(r,'usage-backup-input'),attested=named(r,'usage-backup-attested'),confirm=button(r,'Restore reviewed backup'),review=button(r,'Review backup import'),output=named(r,'usage-backup-output');
 const backup=createUsageBackup(pairs).text;
 input.value=backup;input.dispatch('input');review.dispatch('click');assert.equal(confirm.disabled,true);
 assert.match(r.textContent,/2 of 3 recorded pairs eligible/);assert.equal(f.ledger.length,0);
 attested.checked=true;attested.dispatch('change');assert.equal(confirm.disabled,false);
 input.value=backup+'\n';confirm.dispatch('click');assert.equal(f.ledger.length,0);assert.equal(confirm.disabled,true);
 input.value=backup;review.dispatch('click');attested.checked=true;attested.dispatch('change');confirm.dispatch('click');
 assert.deepEqual(f.ledger,pairs);assert.equal(f.restores,1);assert.equal(input.value,'');assert.equal(input.disabled,true);
 button(r,'Review usage backup').dispatch('click');assert.equal(output.value,backup);assert.equal(output.focused,true);
 input.value=backup;review.dispatch('click');attested.checked=true;attested.dispatch('change');confirm.dispatch('click');assert.equal(f.restores,1);
 f.replace([]);assert.equal(output.value,'');assert.equal(input.disabled,false);assert.equal(input.value,'');
});
test('ledger mutation invalidates export and reviewed import; disposal scrubs retained text, values and stale actions',()=>{
 const f=fixture(),r=f.root,input=named(r,'usage-backup-input'),output=named(r,'usage-backup-output'),attested=named(r,'usage-backup-attested'),confirm=button(r,'Restore reviewed backup'),review=button(r,'Review backup import');
 const backup=createUsageBackup(pairs).text;
 input.value=backup;review.dispatch('click');attested.checked=true;attested.dispatch('change');
 f.replace([pair()]);assert.equal(confirm.disabled,true);assert.equal(input.value,'');
 button(r,'Review usage backup').dispatch('click');assert.ok(output.value);
 f.replace([]);assert.equal(output.value,'');
 input.value=backup;review.dispatch('click');attested.checked=true;attested.dispatch('change');
 const report=walk(r).find(n=>n.tag==='p'&&n.textContent.includes('eligible')),oldReport=report.firstChild;
 const stale=confirm.handlers.get('click')[0];f.view.dispose();
 assert.equal(input.value,'');assert.equal(output.value,'');assert.equal(oldReport.data,'');assert.equal(attested.checked,false);assert.equal(confirm.disabled,true);
 stale();assert.equal(f.restores,0);assert.equal(r.children.length,0);
});
