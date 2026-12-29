import {createTestAClient,mountTestAPanel} from './claude-test-a.mjs';
import {mountPrivateDesk} from '../site/private-desk.mjs';

// Separate Access-protected standalone entry. It is not imported by the
// Midas static preview or its password/mailbox entry point.
export function mountStandaloneEntry(doc,page,{fetcher=globalThis.fetch,mountDesk=mountPrivateDesk,newRequestId,storage,buildId}={}){
  if(!/^\/admin\/?$/u.test(page?.pathname??''))return null;
  const host=doc.querySelector('[data-standalone-workspace]');
  if(!host)return null;
  const status=host.querySelector('[data-standalone-status]'),desk=host.querySelector('[data-standalone-desk]');
  const verify=host.querySelector('[data-standalone-check]'),close=host.querySelector('[data-standalone-close]');
  if(!status||!desk||!verify||!close)return null;
  const client=createTestAClient(page.origin,fetcher);
  let active=false,ended=false,pending=false,generation=0,disposeDesk,agent;
  function end(message='Workspace closed locally. Your Cloudflare Access sign-in may still be active.'){
    if(ended)return;ended=true;active=false;generation++;pending=false;client?.end();
    try{agent?.restore();}finally{try{disposeDesk?.();}finally{
      agent=disposeDesk=undefined;desk.replaceChildren();desk.hidden=true;
      verify.hidden=close.hidden=true;verify.disabled=close.disabled=true;status.textContent=message;
    }}
    verify.removeEventListener('click',check);close.removeEventListener('click',closeWorkspace);
    doc.defaultView?.removeEventListener('pagehide',closeWorkspace);
  }
  function closeWorkspace(){end();}
  function denied({uncertain=false}={}){
    end('Owner access was not verified or has expired. Sign in again through Cloudflare Access using your owner email and the one-time code.'+
      (uncertain?' Your earlier question may have arrived. After signing in again in this tab, check launch status and do not resend it.':' If you already sent a question, check its launch status after signing in. If sign-in still fails, check the Access setup.'));
    const signIn=doc.createElement('a');signIn.href='/admin';signIn.textContent='Sign in again';status.append(signIn);
  }
  async function check(){
    if(ended||pending||active||!client)return;
    pending=true;verify.disabled=true;status.textContent='Checking owner access…';const ticket=++generation;
    let result;
    try{result=await client.check();}catch{}
    if(ended||ticket!==generation)return;
    pending=false;
    if(result?.kind==='denied'||result?.kind==='access-redirect'){denied();return;}
    if(result?.kind!=='status'){
      status.textContent='Owner access and Test A are not verified. Check access again or sign in again through Cloudflare Access with your owner email and one-time code.';
      verify.hidden=false;verify.disabled=false;return;
    }
    active=true;verify.hidden=true;close.hidden=false;desk.hidden=false;
    const canUseSession=()=>active&&!ended;
    let tabStorage;try{tabStorage=storage??doc.defaultView?.sessionStorage;}catch{}
    agent=mountTestAPanel(doc,client,result.state,{canUseSession,onDenied:denied,newRequestId,storage:tabStorage,buildId});
    try{disposeDesk=mountDesk(desk,doc,{canUseSession,agentPanels:agent?[agent]:[],agentChatLayout:true,onEndSession:closeWorkspace});}
    catch{end('The workspace could not open. Reopen CrewWard to retry.');return;}
    status.textContent=agent?'Owner access verified. Open Workspace menu, then Talk to an agent → Claude (Test A).':
      'Owner access verified. Claude Test A is not available in this workspace.';
  }
  verify.addEventListener('click',check);close.addEventListener('click',closeWorkspace);
  doc.defaultView?.addEventListener('pagehide',closeWorkspace);
  const ready=client?check():Promise.resolve();
  if(!client)status.textContent='Standalone workspace requires its HTTPS host.';
  return Object.freeze({end,check,ready});
}
if(typeof document!=='undefined'&&typeof location!=='undefined')mountStandaloneEntry(document,location);
