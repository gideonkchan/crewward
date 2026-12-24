import test from 'node:test';
import assert from 'node:assert/strict';
import {createMeetingBackup,parseMeetingBackup,MAX_MEETING_BACKUP_CHARS,MAX_MEETING_BACKUP_RECORDS} from '../site/meeting-portability.mjs';
import {mountPrivateMeetings} from '../site/private-meetings.mjs';

const note=(i=1,over={})=>({title:'Synthetic meeting '+i,summary:'Summary '+i+'\nSecond line',decisions:'Decision '+i,recap:'Private recap '+i,transcript:'Private transcript '+i,...over});
const notes=[note(),note(2)];
test('selected backup defaults to summary and decisions; separately opts into sensitive notes in exact order',()=>{
 const preview=createMeetingBackup(notes);assert.equal(preview.ok,true);assert.equal(preview.count,2);assert.equal(preview.recaps,0);assert.equal(preview.transcripts,0);
 assert.doesNotMatch(preview.text,/Private recap|Private transcript|taskId|approval|meetingNumber/);
 const restored=parseMeetingBackup(preview.text);assert.deepEqual(restored.records,notes.map(({title,summary,decisions})=>({title,summary,decisions})));
 const recap=createMeetingBackup([note()],{includeRecap:true});assert.match(recap.text,/Private recap/);assert.doesNotMatch(recap.text,/Private transcript/);
 const transcript=createMeetingBackup([note()],{includeTranscript:true});assert.match(transcript.text,/Private transcript/);assert.doesNotMatch(transcript.text,/Private recap/);
 const complete=createMeetingBackup(notes,{includeRecap:true,includeTranscript:true});assert.deepEqual(parseMeetingBackup(complete.text).records,notes);
 assert.deepEqual(parseMeetingBackup(complete.text.replace(/\n/gu,'\r\n')).records,notes);
 assert.equal(parseMeetingBackup(JSON.stringify(JSON.parse(complete.text))).ok,true);
});
test('strict bounded schema rejects malformed, duplicate, stale-shape and nonportable text without echo',()=>{
 const good=createMeetingBackup(notes).text;
 for(const input of [
  good.replace('"schema": 1','"schema": 9, "schema": 1'),
  good.replace('"title": "Synthetic meeting 1"','"title": "SENTINEL", "title": "Synthetic meeting 1"'),
  good.replace('"records":','"taskId":"SENTINEL","records":'),
  good.replace('"summary":','"approval":"SENTINEL","summary":'),
  good.replace('"Synthetic meeting 1"','{"toString": null}'),
  good.replace('"Synthetic meeting 1"','"bad\\u0000title"'),
  'x'.repeat(MAX_MEETING_BACKUP_CHARS+1),'null','[]','{}'
 ]){
   const r=parseMeetingBackup(input);assert.equal(r.ok,false);assert.doesNotMatch(JSON.stringify(r),/SENTINEL/);
 }
 assert.equal(createMeetingBackup([note(),note(1,{recap:'Different recap'})]).code,'duplicate');
 assert.equal(createMeetingBackup([note(1,{title:'a\nb'})]).code,'invalid');
 assert.equal(createMeetingBackup([note(1,{summary:'x'.repeat(1601)})]).code,'invalid');
 assert.equal(createMeetingBackup([note(1,{transcript:'x'.repeat(24001)})],{includeTranscript:true}).code,'invalid');
 assert.equal(createMeetingBackup([note(1,{transcript:'x'.repeat(24001)})]).ok,true,'omitted sensitive material not copied');
 assert.equal(createMeetingBackup([note(),{...note(2),taskId:'SENTINEL'}]).code,'invalid');
 assert.equal(createMeetingBackup(Array(1)).code,'invalid');
 assert.equal(createMeetingBackup([]).code,'size');
 assert.equal(createMeetingBackup(Array.from({length:21},(_,i)=>note(i))).code,'size');
});
test('20 maximum-sized real notes fit the declared budget; all content remains unmodified',()=>{
 const full=Array.from({length:MAX_MEETING_BACKUP_RECORDS},(_,i)=>note(i,{summary:'"'.repeat(1600),decisions:'\\'.repeat(2200),recap:'"'.repeat(6500),transcript:'\\'.repeat(24000)}));
 const result=createMeetingBackup(full,{includeRecap:true,includeTranscript:true});assert.equal(result.ok,true);assert.ok(result.text.length<=MAX_MEETING_BACKUP_CHARS);
 assert.deepEqual(parseMeetingBackup(result.text).records,full);
});
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.handlers=new Map();this.style={};this.value='';this.checked=false;this.hidden=false;this.firstChild=null;}
 get childElementCount(){return this.children.length;}
 set textContent(v){for(const c of this.children)c.parent=null;this.children=[];this.firstChild=v?{nodeType:3,data:String(v)}:null;}
 get textContent(){return (this.firstChild?.data??'')+this.children.map(c=>c.textContent).join('');}
 get childNodes(){return [...(this.firstChild?[this.firstChild]:[]),...this.children];}
 append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
 prepend(n){n.parent=this;this.children.unshift(n);}
 replaceChildren(...nodes){for(const c of this.children)c.parent=null;this.children=[];this.firstChild=null;this.append(...nodes);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}
 setAttribute(){}
 addEventListener(k,f){const l=this.handlers.get(k)??[];l.push(f);this.handlers.set(k,l);}
 removeEventListener(k,f){this.handlers.set(k,(this.handlers.get(k)??[]).filter(x=>x!==f));}
 dispatch(k){for(const f of this.handlers.get(k)??[])f({preventDefault(){}});}
 focus(){this.focused=true;}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea'){n.value='';n.checked=false;}}
 set innerHTML(_){throw Error('untrusted markup');}
}
const walk=n=>[n,...n.children.flatMap(walk)],named=(r,name)=>walk(r).find(n=>n.name===name),button=(r,text)=>walk(r).find(n=>n.tag==='button'&&n.textContent===text),articles=r=>walk(r).filter(n=>n.tag==='article'),choices=r=>walk(r).filter(n=>n.name==='meeting-backup-choice');
function fixture(){
 const root=new Node('main'),doc={createElement:t=>new Node(t)};let latest;
 const dispose=mountPrivateMeetings(root,doc,x=>{latest=x;});
 const form=walk(root).find(n=>n.tag==='form');
 return {root,dispose,form,get latest(){return latest;},record(data){for(const [k,v] of Object.entries(data))named(form,k).value=v;form.dispatch('submit');}};
}
test('actual meeting entry explicitly selects notes; preview invalidates on changes and all retained text/drafts scrub',()=>{
 const f=fixture(),r=f.root;f.record(note());f.record(note(2));
 const output=named(r,'meeting-backup-output'),prepare=button(r,'Review meeting backup');
 assert.equal(prepare.disabled,true);assert.equal(output.value,'');
 const c=choices(r);c[0].checked=true;c[0].dispatch('change');prepare.dispatch('click');
 assert.equal(parseMeetingBackup(output.value).count,1);assert.match(output.value,/Synthetic meeting 1/);assert.doesNotMatch(output.value,/Synthetic meeting 2|Private recap|Private transcript/);
 const recap=named(r,'meeting-backup-include-recap');recap.checked=true;recap.dispatch('change');assert.equal(output.value,'');prepare.dispatch('click');
 assert.match(output.value,/Private recap 1/);assert.doesNotMatch(output.value,/Private transcript/);
 const label=c[0].parent.children.find(n=>n.tag==='span').firstChild,stale=c[0].handlers.get('change')[0];
 f.record(note(3));assert.equal(output.value,'');assert.equal(label.data,'');assert.equal(c[0].checked,false);assert.equal(c[0].disabled,true);
 stale();assert.equal(prepare.disabled,true);assert.equal(choices(r).length,3);
 choices(r)[0].checked=true;choices(r)[0].dispatch('change');prepare.dispatch('click');
 const articleTitle=articles(r)[0].children[0].firstChild;named(f.form,'transcript').value='Unsubmitted private draft';
 f.dispose();assert.equal(output.value,'');assert.equal(articleTitle.data,'');assert.equal(named(f.form,'transcript').value,'');assert.equal(r.children.length,0);stale();
});
test('restore is review-only, empty-session, stale-safe, and restores new records without old link metadata',()=>{
 const f=fixture(),r=f.root,input=named(r,'meeting-backup-input'),review=button(r,'Review meeting restore'),confirm=button(r,'Restore reviewed meeting notes');
 const packet=createMeetingBackup(notes,{includeRecap:true}).text;
 input.value=packet;input.dispatch('input');review.dispatch('click');assert.equal(confirm.disabled,false);assert.equal(articles(r).length,0);
 const previewTitle=walk(r).find(n=>n.tag==='strong'&&n.textContent.includes('Record 1')).firstChild;
 input.value=packet+'\n';confirm.dispatch('click');assert.equal(confirm.disabled,true);assert.equal(previewTitle.data,'');assert.equal(articles(r).length,0);
 input.value=packet;review.dispatch('click');named(f.form,'title').value='Unsaved meeting';confirm.dispatch('click');assert.equal(articles(r).length,0);assert.equal(named(f.form,'title').value,'Unsaved meeting');
 review.dispatch('click');assert.equal(confirm.disabled,true);named(f.form,'title').value='';
 review.dispatch('click');confirm.dispatch('click');assert.equal(input.value,'');assert.equal(input.disabled,true);assert.equal(articles(r).length,2);
 assert.equal(articles(r)[0].children[0].textContent,'Synthetic meeting 2');assert.equal(f.latest.title,'Synthetic meeting 2');
 assert.match(articles(r)[0].textContent,/Restored notes · source unverified/);assert.match(articles(r)[0].textContent,/Private recap 2/);assert.doesNotMatch(articles(r)[0].textContent,/Private transcript/);
 input.value=packet;review.dispatch('click');confirm.dispatch('click');assert.equal(articles(r).length,2);
 f.dispose();
});
test('retained restore preview and pasted input scrub on disposal; detached action cannot restore',()=>{
 const f=fixture(),r=f.root,input=named(r,'meeting-backup-input'),review=button(r,'Review meeting restore'),confirm=button(r,'Restore reviewed meeting notes');
 input.value=createMeetingBackup(notes,{includeTranscript:true}).text;review.dispatch('click');
 const text=walk(r).find(n=>n.tag==='p'&&n.textContent.includes('Executive summary: Summary 1')).firstChild;
 const stale=confirm.handlers.get('click')[0];f.dispose();assert.equal(text.data,'');assert.equal(input.value,'');assert.equal(confirm.disabled,true);stale();assert.equal(r.children.length,0);
});

test('closing the backup panel clears sensitive preview and choices; a newly recorded meeting invalidates a pending restore',()=>{
 const f=fixture(),r=f.root,input=named(r,'meeting-backup-input'),review=button(r,'Review meeting restore'),confirm=button(r,'Restore reviewed meeting notes');
 const packet=createMeetingBackup(notes).text;input.value=packet;review.dispatch('click');assert.equal(confirm.disabled,false);
 const reviewText=walk(r).find(n=>n.tag==='strong'&&n.textContent.includes('Record 1')).firstChild;
 f.record(note(3));assert.equal(input.value,'');assert.equal(reviewText.data,'');assert.equal(confirm.disabled,true);assert.equal(articles(r).length,1);
 const output=named(r,'meeting-backup-output');choices(r)[0].checked=true;choices(r)[0].dispatch('change');
 named(r,'meeting-backup-include-transcript').checked=true;named(r,'meeting-backup-include-transcript').dispatch('change');
 button(r,'Review meeting backup').dispatch('click');assert.match(output.value,/Private transcript 3/);
 const panel=walk(r).find(n=>n.className==='cw-meeting-portability');panel.open=false;panel.dispatch('toggle');
 assert.equal(output.value,'');assert.equal(choices(r)[0].checked,false);assert.equal(named(r,'meeting-backup-include-transcript').checked,false);
 f.dispose();
});
