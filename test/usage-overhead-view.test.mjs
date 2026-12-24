import test from 'node:test';
import assert from 'node:assert/strict';
import {measureUsagePair,describeUsagePair,mountUsageOverheadView} from '../site/usage-overhead-view.mjs';
const d={scenario:'A',profile:'A',cycle:'A',start:0,end:10,before:100000,after:101000,sent:10,matched:10,resends:0,receipt:true,isolated:true,stable:true};
const c={...d,start:10,end:20,before:101000,after:102030};
const pair=(direct={},crew={},other={})=>({metric:'tokens',step:1,direct:{...d,...direct},crew:{...c,...crew},...other});
test('same matched experiment shows observed illustrative estimate, conservative range and no confidence claim',()=>{
 const r=measureUsagePair(pair());assert.deepEqual(r,{state:'measured',target:5,estimatePercent:3,lowerPercent:2,upperPercent:4,relation:'compatible',order:'Direct first',matchedPerRun:10});assert.match(describeUsagePair(r),/Repeat with opposite order/);
});
test('5% threshold uses exact bounds, not a rounded point estimate',()=>{
 assert.equal(measureUsagePair(pair({}, {after:102050})).relation,'unresolved');
 assert.equal(measureUsagePair(pair({}, {after:102060})).relation,'above');
 assert.equal(measureUsagePair(pair({}, {after:102000})).estimatePercent,0);
 assert.equal(measureUsagePair(pair({}, {after:101900})).estimatePercent,-10);
});
test('mismatched scenarios, models, cycles, counts and incomplete receipts are never attributed',()=>{
 for(const override of [{scenario:'B'},{profile:'B'},{cycle:'B'},{sent:11},{matched:9},{resends:1},{receipt:false},{isolated:false},{stable:false}])
   assert.equal(measureUsagePair(pair({},override)).state,'unknown');
});
test('zero, overlap, reset, reversed meter, smaller-than-resolution, bad reading and invalid shape are unknown',()=>{
 for(const input of [pair({sent:0,matched:0},{sent:0,matched:0}),pair({}, {start:9}),pair({}, {before:99999}),pair({}, {after:100000}),pair({after:100001},{before:100001,after:100002}),pair({}, {before:101000.5}),pair({end:0}),pair({}, {after:NaN}),pair({}, {after:Infinity}),pair({}, {arbitrary:'secret'}),pair({}, {}, {step:0}),pair({}, {}, {metric:'unknown'})])
   assert.equal(measureUsagePair(input).state,'unknown');
});
test('manual usage points, remaining direction and reverse experiment order',()=>{
 const r=measureUsagePair(pair({before:70,after:50,start:10,end:20},{before:90,after:70.2,start:0,end:10},{metric:'remaining-pp',step:0.1}));
 assert.equal(r.state,'measured');assert.equal(r.order,'CrewWard first');assert.equal(r.estimatePercent,-1);assert.equal(r.relation,'compatible');
});
test('coarse account meter cannot claim the target when uncertainty is large',()=>{
 const r=measureUsagePair(pair({before:100,after:90},{before:90,after:80},{metric:'remaining-pp',step:1}));
 assert.equal(r.state,'measured');assert.equal(r.estimatePercent,0);assert.equal(r.relation,'unresolved');assert.ok(r.lowerPercent<0&&r.upperPercent>5);
});
class El{
 constructor(tag){this.tagName=tag;this.children=[];this.attrs={};this.handlers={};this.value='';this.checked=false;}
 set textContent(s){this._text=s;this.firstChild=s?{nodeType:3,data:s}:null;}get textContent(){return this.firstChild?.data||'';}
 append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
 setAttribute(k,v){this.attrs[k]=v;}
 addEventListener(k,h){this.handlers[k]=h;} removeEventListener(k,h){assert.equal(this.handlers[k],h);delete this.handlers[k];}
 remove(){this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}
 all(tag){return [this,...this.children.flatMap(n=>n.all(tag))].filter(n=>n.tagName===tag);}
}
test('entry renders accessible labels, updates result from actual form, reset/disposal clear retained nodes and stale handlers',()=>{
 const root=new El('root'),doc={createElement:t=>new El(t)};const view=mountUsageOverheadView(root,doc);
 const form=root.all('form')[0],selects=root.all('select'),inputs=root.all('input'),buttons=root.all('button');
 const live=root.all('p').find(n=>n.attrs.role==='status');
 assert.equal(live.attrs['aria-live'],'polite');assert.equal(root.all('legend').length,2);
 assert.equal(root.all('label').length,selects.length+inputs.length+root.all('textarea').length);
 selects.forEach((s,i)=>s.value=i===0?'tokens':i===1?'1':'A');
 let ix=0;for(const arm of [d,c]){
   for(const k of ['start','end','before','after','sent','matched','resends'])inputs[ix++].value=String(arm[k]);
   for(let j=0;j<3;j++)inputs[ix++].checked=true;
 }
 const submit=form.handlers.submit;submit({preventDefault(){}});assert.match(live.textContent,/about 3%/);
 const oldResult=live.firstChild;form.handlers.input();assert.match(live.textContent,/changed/);assert.equal(oldResult.data,'');submit({preventDefault(){}});
 const previous=live.firstChild;buttons[1].handlers.click();assert.equal(previous.data,'');assert.ok(inputs.every(n=>n.value===''&&!n.checked));assert.ok(selects.every(n=>n.value===''));
 selects[0].value='tokens';const stale=form.handlers.submit;view.dispose();assert.equal(root.children.length,0);assert.equal(live.textContent,'');assert.equal(form.handlers.submit,undefined);
 stale({preventDefault(){}});assert.equal(live.textContent,'');view.dispose();
});
