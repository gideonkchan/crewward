import { build } from 'vite';
import { generateStandaloneAssetModule } from './generate-claude-test-a-assets.mjs';
import { open, rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url));
const configFile=fileURLToPath(new URL('../vite.standalone.config.mjs',import.meta.url));
const target=fileURLToPath(new URL('../server/claude-test-a-assets.generated.mjs',import.meta.url));
if(process.argv.length!==2)throw Error('No arguments accepted for fixed standalone Worker build.');
await build({root,configFile});
const code=generateStandaloneAssetModule();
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
