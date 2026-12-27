// Test-only generic desk slot; actual sidebar behavior is covered independently.
export function createAdminAgentSlots(area) {
  const container=()=>({hidden:true,append(node){if(node.parentNode)node.parentNode.content=undefined;this.content=node;node.parentNode=this;},replaceChildren(){this.content=undefined;}});
  const home=container(),desk=container();home.append(area);let current,slot;
  const mountDesk=(_root,_doc,options)=>{current=options;slot=container();if(options.agentPanels.length)slot.append(options.agentPanels[0].content);return ()=>{current=undefined;slot.hidden=true;};};
  return {home,desk,mountDesk,select(){if(current?.canUseSession()&&current.agentPanels.length)slot.hidden=false;},end(){current?.onEndSession?.();}};
}
