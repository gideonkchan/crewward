// LOCAL ACCEPTANCE ONLY. Build separate exact production and local-test bundles.
// No deploy, credential access, fake auth in production, or external network.
import { createRequire } from 'node:module';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// The bundler belongs to the local test's own lock, never to the application's.
const { build } = createRequire(new URL('../local-test/package.json',import.meta.url))('esbuild');
if(process.argv.length!==2)throw Error('No path arguments accepted.');
const root=fileURLToPath(new URL('../',import.meta.url));
const dir=fileURLToPath(new URL('../.crewward-test/',import.meta.url));
const prod=fileURLToPath(new URL('../.crewward-test/claude-test-a-worker.mjs',import.meta.url));
const local=fileURLToPath(new URL('../.crewward-test/claude-test-a-local-worker.mjs',import.meta.url));
const common={absWorkingDir:root,bundle:true,format:'esm',platform:'neutral',target:'es2022',external:['cloudflare:workers'],sourcemap:false,logLevel:'warning',metafile:true};
await mkdir(dir,{recursive:true});
const p=await build({...common,entryPoints:['server/claude-test-a-entry.mjs'],outfile:prod});
const fixtureInputs=Object.keys(p.metafile.inputs).filter(path=>/^(?:local-test|test)\//.test(path));
if(fixtureInputs.length)throw Error('Production bundle contains a test fixture');
const bytes=(await stat(prod)).size;
const text=await readFile(prod,'utf8');
if(/SYNTHETIC-NO-NETWORK|SYNTHETIC-NOT-A-SECRET|__local-fixture|inspectLocalLedger|TEST_A_LOCAL_ONLY/.test(text))throw Error('Production bundle contains a synthetic auth/test marker');
await build({...common,entryPoints:['local-test/claude-test-a-local-worker.mjs'],outfile:local});
console.log(JSON.stringify({productionBytes:bytes,localBytes:(await stat(local)).size,fixtureInputs:0}));
