import test from 'node:test';
import assert from 'node:assert/strict';
import {mountMeetingAgenda,prepareAgenda} from '../site/meeting-agenda.mjs';
import {mountPrivateDesk} from '../site/private-desk.mjs';
class E {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';this.hidden=false;this.textContent='';}
 append(...xs){for(const x of xs){x.parent=this;this.children.push(x);}}
 prepend(x){x.parent=this;this.children.unshift(x);}
 replaceChildren(...xs){this.children=[];this.append(...xs);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,f){(this.events[k]??=[]).push(f);}
 removeEventListener(k,f){this.events[k]=(this.events[k]??[]).filter(x=>x!==f);}
 focus(){this.focused=true;}
 select(){this.selected=true;}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea')n.value='';}
 dispatch(k,event={}){for(const f of this.events[k]??[])f({preventDefault(){},...event});}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,k,v)=>walk(r).find(n=>n[k]===v);
const doc=()=>{const d=new E('doc');d.createElement=t=>new E(t);return d;};
const t=(id,title,status='open',version=1)=>({id,title,status,version,owner:'PRIVATE OWNER',doneWhen:'PRIVATE CONDITION',evidenceUrl:'https://private.test/secret',nextAction:'PRIVATE NEXT'});
const control=(r,name)=>find(r,'textContent',name);
function pick(r,id,adding=true){
 const choice=find(r,'name','agenda-task');choice.value=id;choice.dispatch('change');
 control(r,adding?'Add chosen topic':'Remove chosen topic').dispatch('click',{detail:0});
}
const fixture=()=>{const root=new E('main'),api=mountMeetingAgenda(root,doc());return {root,api,choice:find(root,'name','agenda-task'),out:find(root,'name','agenda-draft')};};
test('explicit selection and preparation includes only chosen titles/state, no private details',()=>{
 const {root,api,choice,out}=fixture();api.render([t('task-1','<b>Open topic</b>'),t('task-2','Waiting topic','blocked'),t('task-3','DONE SECRET','done')]);
 assert.equal(choice.value,'');assert.equal(out.value,'');assert.equal(control(root,'Prepare agenda draft').disabled,true);
 assert.ok(!walk(root).some(n=>n.textContent?.includes('DONE SECRET')));
 control(root,'Prepare agenda draft').dispatch('click');assert.equal(out.value,'');
 pick(root,'task-2');assert.equal(out.value,'');
 control(root,'Prepare agenda draft').dispatch('click');
 assert.match(out.value,/NOT SENT OR ACCEPTED/);assert.match(out.value,/Waiting topic — Waiting \(operator recorded\)/);
 assert.doesNotMatch(out.value,/Open topic|PRIVATE|private\.test|DONE SECRET/);
 control(root,'Select agenda text').dispatch('click');assert.ok(out.selected);
 pick(root,'task-1');assert.equal(out.value,'');control(root,'Prepare agenda draft').dispatch('click');
 assert.match(out.value,/<b>Open topic<\/b>/);assert.equal(walk(root).some(n=>n.tag==='b'),false);
 pick(root,'task-2',false);assert.equal(out.value,'');control(root,'Prepare agenda draft').dispatch('click');
 assert.doesNotMatch(out.value,/Waiting topic/);
});
test('changed selected versions invalidate prepared text; unrelated records do not',()=>{
 const {root,api,out,choice}=fixture();api.render([t('task-1','First'),t('task-2','Second')]);
 pick(root,'task-1');control(root,'Prepare agenda draft').dispatch('click');
 const draft=out.value;const oldOption=choice.children.find(n=>n.value==='task-1');
 const oldRow=control(root,'First — Open (operator recorded)');
 api.render([t('task-1','First'),t('task-2','Changed','blocked',2)]);
 assert.equal(out.value,draft);assert.equal(oldOption.textContent,'');assert.equal(oldOption.value,'');assert.equal(oldRow.textContent,'');
 api.render([t('task-1','First','blocked',2),t('task-2','Changed','blocked',2)]);
 assert.equal(out.value,'');assert.equal(control(root,'Prepare agenda draft').disabled,true);
 pick(root,'task-1');control(root,'Prepare agenda draft').dispatch('click');assert.match(out.value,/Waiting/);
 api.render([t('task-1','First','done',3)]);assert.equal(out.value,'');assert.equal(choice.disabled,true);
});
test('agenda is bounded, duplicate-safe, and disposal scrubs retained nodes and blocks stale actions',()=>{
 const {root,api,out,choice}=fixture();api.render(Array.from({length:13},(_,i)=>t('task-'+i,'Topic '+i)));
 for(let i=0;i<13;i++)pick(root,'task-'+i);
 assert.ok(control(root,'12 of 12 agenda topics selected.'));pick(root,'task-0');
 control(root,'Prepare agenda draft').dispatch('click');assert.equal((out.value.match(/operator recorded\)/g)||[]).length,12);
 const option=choice.children.find(n=>n.value==='task-0'),row=control(root,'Topic 0 — Open (operator recorded)');
 api.dispose();assert.equal(out.value,'');assert.equal(option.textContent,'');assert.equal(option.value,'');assert.equal(row.textContent,'');
 api.render([t('late','Late private')]);choice.value='late';control(root,'Add chosen topic').dispatch('click');control(root,'Prepare agenda draft').dispatch('click');assert.equal(out.value,'');
});
test('real desk uses current inbox tasks, never auto-copies recorded meeting text, and ends cleanly',()=>{
 const root=new E('main'),close=mountPrivateDesk(root,doc());control(root,'Bring your team').dispatch('click');
 const get=name=>find(root,'name',name);
 get('title').value='Task title';get('owner').value='Private owner';get('doneWhen').value='Private condition';get('title').parent.parent.dispatch('submit');
 control(root,'Agents’ Meeting').dispatch('click');
 const titleInputs=walk(root).filter(n=>n.name==='title');assert.equal(titleInputs.length,2);
 titleInputs[1].value='Private meeting title';get('summary').value='Private summary';get('transcript').value='Private transcript';
 get('summary').parent.parent.parent.dispatch('submit');
 assert.equal(get('agenda-draft').value,'');
 pick(root,'task-1');control(root,'Prepare agenda draft').dispatch('click');
 const output=get('agenda-draft');assert.match(output.value,/Task title/);assert.doesNotMatch(output.value,/Private owner|Private condition|Private summary|Private transcript|Private meeting title/);
 close();assert.equal(output.value,'');assert.equal(root.children.length,0);
});

test('long near-identical titles are fully previewed before Add, without exposing private fields; preview is cleared on end',()=>{
 const {root,api,choice,out}=fixture();
 const prefix='Quarterly release readiness validation '+('A'.repeat(70))+' — Hall ';
 const preview=find(root,'id','cw-agenda-choice-preview');
 api.render([t('choice-a',prefix+'A'),t('choice-b',prefix+'B','blocked')]);
 assert.equal(choice['aria-describedby'],preview.id);
 assert.equal(preview.textContent,'No topic chosen.');assert.equal(out.value,'');
 choice.value='choice-a';choice.dispatch('input');
 assert.equal(preview.textContent,'Chosen title: '+prefix+'A — Open (operator recorded)');
 assert.doesNotMatch(preview.textContent,/PRIVATE|private\.test/);
 choice.value='choice-b';choice.dispatch('change');
 assert.equal(preview.textContent,'Chosen title: '+prefix+'B — Waiting (operator recorded)');
 assert.equal(out.value,'');assert.ok(control(root,'0 of 12 agenda topics selected.'));
 // Explicit add resets preview; no draft created automatically.
 control(root,'Add chosen topic').dispatch('click',{detail:0});
 assert.equal(preview.textContent,'No topic chosen.');assert.equal(out.value,'');
 // A chosen but unadded topic that disappears is cleared.
 choice.value='choice-a';choice.dispatch('change');api.render([t('choice-b',prefix+'B','blocked')]);
 assert.equal(preview.textContent,'No topic chosen.');assert.equal(choice.value,'');
 choice.value='choice-b';choice.dispatch('change');api.dispose();assert.equal(preview.textContent,'');
 choice.value='choice-b';choice.dispatch('input');assert.equal(preview.textContent,'');assert.equal(out.value,'');
});
