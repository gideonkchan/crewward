import {PROVIDERS,MAX_ROLES,CAPABILITIES,AVAILABILITY,cleanImportedRole,roleKey} from './role-labels.mjs';

export const maxRosterBackupBytes=128*1024;
const keys=['name','provider','team','manager','backup','capability','availability'];
const fail=code=>({ok:false,code});
const exact=(obj,fields)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
 Object.keys(obj).length===fields.length&&fields.every(key=>Object.hasOwn(obj,key));
const bounded=text=>typeof text==='string'&&text.length<=maxRosterBackupBytes&&new TextEncoder().encode(text).byteLength<=maxRosterBackupBytes;
const label=value=>typeof value==='string'&&value!==''&&cleanImportedRole(value)===value;

// JSON.parse accepts duplicate object keys. Scan only syntactically valid JSON
// and reject ambiguous duplicates, including escaped key spellings.
function duplicateKeys(text){
 const stack=[];
 for(let i=0;i<text.length;i++){
  const ch=text[i];
  if(ch==='"'){
   const start=i;
   for(i++;i<text.length;i++){if(text[i]==='\\'){i++;continue;}if(text[i]==='"')break;}
   const top=stack.at(-1);
   if(top?.object&&top.key){
    const value=JSON.parse(text.slice(start,i+1));
    if(top.seen.has(value))return true;
    top.seen.add(value);top.key=false;
   }
  } else if(ch==='{')stack.push({object:true,key:true,seen:new Set()});
  else if(ch==='[')stack.push({object:false});
  else if(ch==='}'||ch===']')stack.pop();
  else if(ch===','&&stack.at(-1)?.object)stack.at(-1).key=true;
 }
 return false;
}

export function validateRosterSnapshot(snapshot){
 if(!exact(snapshot,['schema','kind','roles'])||snapshot.schema!==1||snapshot.kind!=='crewward-role-roster'||!Array.isArray(snapshot.roles))
  return fail('invalid-schema');
 if(snapshot.roles.length===0||snapshot.roles.length>MAX_ROLES)return fail('invalid-count');
 const normalized=new Set(),byName=new Map();
 for(const row of snapshot.roles){
  if(!exact(row,keys)||!label(row.name)||!PROVIDERS.includes(row.provider)||
    !(row.team===''||label(row.team))||typeof row.capability!=='string'||!Object.hasOwn(CAPABILITIES,row.capability)||
    typeof row.availability!=='string'||!Object.hasOwn(AVAILABILITY,row.availability))return fail('invalid-role');
  if(normalized.has(roleKey(row.name)))return fail('duplicate-label');
  normalized.add(roleKey(row.name));byName.set(row.name,row);
 }
 for(const row of snapshot.roles){
  // Exact snapshot labels only, no matching guessed identities or normalized aliases.
  for(const ref of [row.manager,row.backup])
   if(ref!==null&&(typeof ref!=='string'||ref===row.name||!byName.has(ref)))return fail('invalid-reference');
 }
 for(const row of snapshot.roles){
  const seen=new Set([row.name]);
  for(let manager=row.manager;manager!==null;manager=byName.get(manager).manager){
   if(seen.has(manager))return fail('manager-cycle');
   seen.add(manager);
  }
 }
 return {ok:true,roles:snapshot.roles.map(row=>Object.fromEntries(keys.map(key=>[key,row[key]])))};
}
export function decodeRosterBackup(text){
 if(typeof text!=='string')return fail('invalid-json');
 if(!bounded(text))return fail('oversize');
 try{
  const snapshot=JSON.parse(text);
  if(duplicateKeys(text))return fail('duplicate-key');
  return validateRosterSnapshot(snapshot);
 }catch{return fail('invalid-json');}
}
export function encodeRosterBackup(roles){
 if(!(roles instanceof Map)||!roles.size||roles.size>MAX_ROLES)return fail('invalid-count');
 const records=[];
 for(const role of roles.values()){
  const reference=id=>id===null?null:roles.get(id)?.name;
  records.push({name:role.name,provider:role.provider,team:role.team,
   manager:reference(role.managerId),backup:reference(role.backupId),capability:role.capability,availability:role.availability});
 }
 const snapshot={schema:1,kind:'crewward-role-roster',roles:records};
 const result=validateRosterSnapshot(snapshot);
 if(!result.ok)return result;
 const text=JSON.stringify(snapshot,null,2);
 if(!bounded(text))return fail('oversize');
 return {ok:true,text,count:records.length};
}
