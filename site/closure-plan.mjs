// A string for an operator to review and copy. Never sends or verifies anything.
export function formatClosurePlan(task,{date,time,unscheduled=false}={}) {
  const plain=value=>typeof value==='string'&&!/[\u202a-\u202e\u2066-\u2069]/u.test(value)?
    value.replace(/\s+/gu,' ').trim():'';
  const owner=plain(task?.owner), criterion=plain(task?.doneWhen);
  if(!owner||!criterion||owner.length>80||criterion.length>1000||unscheduled===true) return null;
  if(typeof date!=='string'||typeof time!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
      date.startsWith('0000')||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const instant=new Date(date+'T'+time+':00Z');
  if(!Number.isFinite(instant.getTime())||instant.toISOString().slice(0,10)!==date) return null;
  const when=date+' '+time+' UTC';
  return 'Owner: '+owner+'\nPLAN: '+criterion+' · '+when;
}
