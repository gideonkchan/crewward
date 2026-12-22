import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {prototypePairOwner,pairingChallenge,channelPrefix} from '../site/owner-pairing-prototype.mjs';

const validCode='A'.repeat(43);
const origin='https://midas.example.test';
const turn=()=>new Promise(r=>setTimeout(r,2));
const wait=async(predicate)=>{for(let n=0;!predicate()&&n<250;n++)await turn();assert.ok(predicate());};
const receiver=readFileSync(new URL('../site/midas-crewward-receiver.html',import.meta.url),'utf8');
const client=({redeem=async()=>({proof:'synthetic fixture only',expiresAt:20_001}),begin=async()=>{}}={})=>{
 const state={now:1,call:[],channels:[],urls:[],updates:[],timers:[]};
 const view={open:url=>{assert.equal(url,'about:blank');return {close(){},location:{replace:url=>state.urls.push(new URL(url))}};},
   BroadcastChannel:class{constructor(name){this.name=name;state.channels.push(this);}close(){this.closed=true;}}};
 const pair=prototypePairOwner({view,midasOrigin:origin,now:()=>state.now,
   update:s=>state.updates.push(s),schedule:f=>state.timers.push(f),cancel:()=>{},
   begin:async args=>{state.call.push(['begin',args]);return begin(args);},
   redeem:async args=>{state.call.push(['redeem',args]);return redeem(args);}});
 return {state,request:signal=>pair({bearer:'synthetic admin fixture',signal})};
};
test('prototype disabled with no explicitly injected adapters',()=>assert.equal(prototypePairOwner(),undefined));
test('domain separation and canonical challenge match server independently',async()=>{
 const nonce='A'.repeat(43);
 assert.equal(await pairingChallenge(nonce),createHash('sha256').update('midas:crewward-pairing-nonce:v1:'+nonce).digest('hex'));
 assert.notEqual(await pairingChallenge(nonce),createHash('sha256').update(nonce).digest('hex'));
});
test('receiver same-origin static SRI and unchanged CSP hash pin first fragment removal; malformed or extra fields are not relayed',()=>{
 const script=readFileSync(new URL('../site/midas-crewward-receiver-Tbu8EV8R.js',import.meta.url),'utf8');
 const hash=createHash('sha256').update(script).digest('base64');
 assert.ok(receiver.includes("script-src 'sha256-"+hash+"'"));
 assert.match(receiver,/name="referrer" content="no-referrer"/);
 assert.ok(receiver.includes('<script src="./assets/midas-crewward-receiver-Tbu8EV8R.js" integrity="sha256-'+hash+'" crossorigin="anonymous" referrerpolicy="no-referrer"></script>'));
 assert.equal((receiver.match(/<script/g)||[]).length,1);
 assert.doesNotMatch(receiver,/<script(?:\s[^>]*)?>[^\s<]/);
 assert.doesNotMatch(script,/fetch\s*\(|XMLHttpRequest|navigator\.sendBeacon|localStorage|sessionStorage|console\./);
 for(const isValid of [true,false]){
   const c='b'.repeat(64), actions=[];
   const query=new URLSearchParams({code:validCode,c});if(!isValid)query.set('proof','never valid');
   vm.runInNewContext(script,{location:{hash:'#'+query,pathname:'/midas-crewward-receiver.html'},
     URLSearchParams,history:{replaceState(){actions.push('clear');}},
     BroadcastChannel:class{constructor(name){assert.deepEqual(actions,['clear']);assert.equal(name,channelPrefix+c);}postMessage(value){assert.deepEqual(Object.keys(value).sort(),['c','code']);assert.equal(value.code,validCode);assert.equal(value.c,c);actions.push('send');}close(){}},
     window:{close(){}},document:{body:{}}});
   assert.deepEqual(actions,isValid?['clear','send']:['clear']);
 }
});
test('explicit challenge window discloses only c; other tab and duplicate ignored',async()=>{
 const {state,request}=client();const job=request();
 await wait(()=>state.urls.length===1);
 const url=state.urls[0], chan=state.channels[0], c=url.searchParams.get('c'), begin=state.call[0][1];
 assert.equal(url.origin,origin);assert.equal(url.pathname,'/crewward/pair');assert.deepEqual([...url.searchParams.keys()],['c']);
 assert.equal(url.hash,'');assert.equal(await pairingChallenge(begin.nonce),c);assert.equal(chan.name,channelPrefix+c);
 assert.ok(!url.href.includes(begin.nonce)&&!url.href.includes(begin.adminBearerSha256)&&!url.href.includes('proof'));
 await chan.onmessage({data:{c:'d'.repeat(64),code:validCode}});
 await chan.onmessage({data:{c,code:validCode,extra:'wrong shape'}});
 assert.equal(state.call.length,1);
 await chan.onmessage({data:{c,code:validCode}});
 assert.equal((await job).proof,'synthetic fixture only');
 await chan.onmessage({data:{c,code:validCode}});
 assert.equal(state.call.length,2);
 assert.equal(state.call[1][1].nonce,begin.nonce);
 assert.equal(state.call[1][1].adminBearerSha256,begin.adminBearerSha256);
});
test('expiry and signout never redeem or send, and restarting uses a new challenge; no draft channel',async()=>{
 const {state,request}=client();
 const expired=request();const denial=assert.rejects(expired,/expired/);
 await wait(()=>state.urls.length===1);
 const first=state.urls[0].searchParams.get('c');state.now=120_001;
 await state.channels[0].onmessage({data:{c:first,code:validCode}});await denial;
 assert.equal(state.call.length,1);
 const controller=new AbortController();
 const restarted=request(controller.signal);const blocked=assert.rejects(restarted,/cancelled/);
 await wait(()=>state.urls.length===2);
 const second=state.urls[1].searchParams.get('c');assert.notEqual(first,second);
 controller.abort();await blocked;
 await state.channels[1].onmessage({data:{c:second,code:validCode}});
 assert.deepEqual(state.call.map(x=>x[0]),['begin','begin']);
 assert.match(state.updates.at(-2),/Confirm workspace/);
});
