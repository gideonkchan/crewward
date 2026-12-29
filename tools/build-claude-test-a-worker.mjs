import { build } from 'vite';
import { generateStandaloneAssetModule } from './generate-claude-test-a-assets.mjs';
import { open, rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { computeBuildIdentity, buildInputs } from './claude-test-a-build-identity.mjs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url));
const configFile=fileURLToPath(new URL('../vite.standalone.config.mjs',import.meta.url));
const target=fileURLToPath(new URL('../server/claude-test-a-assets.generated.mjs',import.meta.url));
if(process.argv.length!==2)throw Error('No arguments accepted for fixed standalone Worker build.');
const buildId=computeBuildIdentity();
const canonicalRoot=resolve(root),allowed=new Set(buildInputs.map(path=>resolve(root,path)));
// Refuse a newly imported project file until its canonical inputs are reviewed.
const inputGuard={name:'crewward-reviewed-build-inputs',generateBundle(){
  for(const id of this.getModuleIds()){
    if(id.startsWith('\0'))continue; // Vite/Rollup virtual helpers, locked dependencies.
    const path=id.split('?')[0];
    if(!allowed.has(path)&&!path.startsWith(canonicalRoot+'/node_modules/'))
      throw Error('Unreviewed standalone build input: '+path);
  }
}};
await build({root,configFile,define:{__CREWWARD_BUILD_ID__:JSON.stringify(buildId)},plugins:[inputGuard]});
if(computeBuildIdentity()!==buildId)throw Error('Build inputs changed during compilation.');
const code=generateStandaloneAssetModule(undefined,buildId);
const scratch=target+'.'+randomUUID()+'.tmp';
let fd;
try{
  fd=await open(scratch,'wx',0o600);
  await fd.writeFile(code,'utf8');
  await fd.close();fd=undefined;
  await rename(scratch,target);
}finally{
  if(fd)await fd.close();
  await rm(scratch,{force:true});
}
