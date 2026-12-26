const eligible=task=>Boolean(task&&task.status!=='done'&&!task.handoff);
const same=(draft,task)=>eligible(task)&&draft.version===task.version&&draft.owner===task.owner;

// Session memory only. On a rebuild, keep values for the same task revision and
// blank the old controls before their nodes are detached. No event or storage writes.
export function createHandoffDrafts(){
  const saved=new Map(), mounted=new Map();
  let closed=false;

  function wipe(fields){
    fields.recipient.value='';
    fields.note.value='';
  }

  return {
    attach(task, details, recipient, note){
      if(closed||!eligible(task)) return ()=>false;
      const previous=saved.get(task.id);
      if(previous&&same(previous,task)){
        recipient.value=previous.recipient;
        note.value=previous.note;
        details.open=previous.open;
      }
      const fields={version:task.version,owner:task.owner,details,recipient,note};
      mounted.set(task.id,fields);
      return ()=>!closed&&mounted.get(task.id)===fields;
    },

    beforeReplace(tasks){
      if(closed) return;
      const current=new Map(tasks.map(task=>[task.id,task]));
      for(const [id,draft] of saved) if(!same(draft,current.get(id))) saved.delete(id);
      for(const [id,fields] of mounted){
        if(same(fields,current.get(id))){
          const recipient=fields.recipient.value.slice(0,80);
          const note=fields.note.value.slice(0,300);
          if(recipient||note) saved.set(id,{version:fields.version,owner:fields.owner,recipient,note,open:fields.details.open===true});
          else saved.delete(id);
        }
        wipe(fields);
      }
      mounted.clear();
    },

    dispose(){
      closed=true;
      for(const fields of mounted.values()) wipe(fields);
      mounted.clear();
      saved.clear();
    },
  };
}
