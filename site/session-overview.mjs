// Private, per-sign-in projection for the owner overview. No async work, external
// input, session bearer, transcript, provider evidence, or storage capability.
const statuses = new Set(['open','blocked','done']);
const text = (s,n) => typeof s==='string' && s.length<=n;
const date = s => s==='' || (typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s+'T00:00:00Z')) && new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s);

function taskView(t) {
  if (!t || !/^task-[1-9][0-9]{0,4}$/.test(t.id) || typeof t.id!=='string' || !text(t.title,160) || !t.title ||
      !text(t.owner,80) || !t.owner || !text(t.doneWhen,1000) || !t.doneWhen || !text(t.nextAction,300) ||
      !date(t.dueDate) || !statuses.has(t.status) || (t.handoff!==null &&
      (!t.handoff || t.status==='done' || t.handoff.from!==t.owner || !text(t.handoff.to,80) || !t.handoff.to))) return null;
  return Object.freeze({id:t.id,title:t.title,owner:t.owner,doneWhen:t.doneWhen,nextAction:t.nextAction,
    dueDate:t.dueDate,status:t.status,hasEvidenceLink:typeof t.evidenceUrl==='string'&&t.evidenceUrl.length>0,handoff:t.handoff ? Object.freeze({to:t.handoff.to}) : null});
}

function meetingView(m) {
  if(!m || !text(m.title,120) || !m.title || !text(m.summary,1600) || !m.summary) return null;
  return Object.freeze({title:m.title,summary:m.summary});
}

export function createSessionOverview() {
  let current = Object.freeze({tasks:Object.freeze([]),meeting:null});
  return Object.freeze({
    read:()=>current,
    replace(expected,{tasks,meeting}={}) {
      if(!current || current!==expected || !Array.isArray(tasks) || tasks.length>200) return null;
      const views=tasks.map(taskView);
      const brief=meeting==null ? null : meetingView(meeting);
      if(views.some(v=>!v) || new Set(views.map(v=>v.id)).size!==views.length || (meeting!=null && !brief)) return null;
      current=Object.freeze({tasks:Object.freeze(views),meeting:brief});
      return current;
    },
    end(){current=null;},
  });
}
