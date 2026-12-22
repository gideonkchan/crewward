const schema='crewward-task-plans/v1';
const fields=['title','owner','doneWhen','dueDate','nextAction','status'];
export const maxBackupBytes=2*1024*1024;
const maxBackupRows=200;
const withinByteBound=raw=>raw.length<=maxBackupBytes && new TextEncoder().encode(raw).length<=maxBackupBytes;
const exact=(value,names)=>value&&Object.getPrototypeOf(value)===Object.prototype&&
  Object.keys(value).length===names.length&&names.every(key=>Object.hasOwn(value,key));
export function encodeTaskBackup(tasks){
  const unfinished=tasks.filter(t=>['open','blocked'].includes(t.status));
  if(!unfinished.length||unfinished.length>maxBackupRows)return null;
  const raw=JSON.stringify({schema,tasks:unfinished
    .map(t=>Object.fromEntries(fields.map(key=>[key,t[key]])))},null,2);
  return withinByteBound(raw)?raw:null;
}
export function decodeTaskBackup(raw){
  if(typeof raw!=='string'||!withinByteBound(raw))return null;
  try{
    const value=JSON.parse(raw);
    return exact(value,['schema','tasks'])&&value.schema===schema&&Array.isArray(value.tasks)&&
      value.tasks.length>0&&value.tasks.length<=maxBackupRows&&value.tasks.every(task=>exact(task,fields)&&
      fields.every(key=>typeof task[key]==='string')&&['open','blocked'].includes(task.status))?value.tasks:null;
  }catch{return null;}
}
