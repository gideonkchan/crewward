export const PROVIDERS=Object.freeze(['Codex','Claude','Other']);
export const MAX_ROLES=100;
// Common host suffixes and any domain followed by a path. Do not treat every
// dotted role abbreviation (e.g. QA.Review) as a link. This is a conservative
// screen for recognizable links, not a comprehensive URL or secret detector.
const knownHost=/\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|app|co|hk|dev|edu|gov|mil|int|info|biz|xyz|me|us|uk|ca|au|jp|de|fr|cn|tw|sg|cloud|tech|online|site|store|name|link|live|work|page|services|test|invalid|local|localhost)\b/i;
const domainPath=/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\s*\//i;
export function cleanRole(raw){
 if(typeof raw!=='string')return '';
 const name=raw.trim(),normalized=name.normalize('NFKC');
 // A short role label, never a credential, URL, contact address or instruction.
 // A slash may separate ordinary role words, not start a URL/path or stand alone.
 if(name.length===0||name.length>80||!/[\p{L}\p{N}]/u.test(name)||
  !/^[\p{L}\p{N}\p{M} ._&()\[\]'\/\-]+$/u.test(name)||
  /(?:^|[\s._(\[\/])(?:www\.|sk-|ghp_|github_pat_|xox[baprs]-)/i.test(normalized)||
  knownHost.test(normalized)||domainPath.test(normalized))return '';
 const segments=name.split('/');
 if(segments.length>1){
  for(const segment of segments)if(!/[\p{L}\p{N}]/u.test(segment))return '';
  for(let i=1;i<segments.length;i++){
   if(!/[\p{L}\p{N}\p{M})\]]$/u.test(segments[i-1].trimEnd())||
      !/^[\p{L}\p{N}\p{M}(\[]/u.test(segments[i].trimStart()))return '';
  }
 }
 return name;
}
export const roleKey=name=>name.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').replace(/\s*\/\s*/gu,'/');

// Pasted rows have an extra conservative known-credential screen. This does
// not certify arbitrary role labels as non-sensitive; operator review required.
export function cleanImportedRole(raw){
 const label=cleanRole(raw);
 if(!label)return '';
 const normalized=label.normalize('NFKC');
 if(/(?:^|[\s._(\[\/])(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16})/i.test(normalized)||
  /\bBearer\s+[A-Za-z0-9_-]{8,}/i.test(normalized))return '';
 return label;
}

export const CAPABILITIES=Object.freeze({'unknown':'Not recorded / unknown','build':'Build / code','review':'Review / QA',
 'research':'Research / exploration','coordination':'Coordination / planning','content':'Content / marketing','other':'Other recorded capability'});
export const AVAILABILITY=Object.freeze({'unknown':'Not recorded / unknown','manual-available':'Your notes say an existing provider session is available',
 'setup-needed':'Your notes say setup is needed','unavailable':'Your notes say unavailable'});
