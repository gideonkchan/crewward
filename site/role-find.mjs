import {PROVIDERS,CAPABILITIES,AVAILABILITY,roleKey} from './role-labels.mjs';

// Local roster projection only. Categories are recorded by the operator,
// never verified against the providers, permissions or live sessions.
export function projectRoleFinder(roles,{query='',provider='',capability='',availability=''}={}){
 const needle=typeof query==='string'?roleKey(query.slice(0,80).trim()):'';
 // Fail closed on forged options rather than showing unrelated results.
 const valid=(!provider||PROVIDERS.includes(provider))&&(!capability||Object.hasOwn(CAPABILITIES,capability))&&(!availability||Object.hasOwn(AVAILABILITY,availability));
 const rows=[],totals={unknown:0,'manual-available':0,'setup-needed':0,unavailable:0};
 for(const [id,role] of roles){
  if(Object.hasOwn(totals,role.availability))totals[role.availability]++;
  else totals.unknown++;
  if(valid&&(!needle||[role.name,role.team].some(label=>typeof label==='string'&&roleKey(label).includes(needle)))&&
   (!provider||role.provider===provider)&&(!capability||role.capability===capability)&&(!availability||role.availability===availability))rows.push([id,role]);
 }
 return {rows,totals};
}
