const fragment=location.hash;
history.replaceState(null,'',location.pathname);
const fields=new URLSearchParams(fragment.slice(1)), code=fields.get('code'), c=fields.get('c');
if(fields.size===2&&/^[A-Za-z0-9_-]{43}$/.test(code??'')&&/^[a-f0-9]{64}$/.test(c??'')&&typeof BroadcastChannel==='function'){
 const channel=new BroadcastChannel('midas-crewward-pairing-v1:'+c);
 channel.postMessage({code,c});channel.close();
 document.body.textContent='To continue, return to the CrewWard tab that opened this window.';
 window.close();
}else document.body.textContent='No pairing result received. Return to CrewWard to start again.';
