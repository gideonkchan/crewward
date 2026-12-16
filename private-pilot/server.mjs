import {createServer} from 'node:http';
import {open} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {createGithubAuth} from './github-auth.mjs';
import {createGithubEvidenceSource} from './github-source.mjs';
import {createWorkspaceApp} from './workspace.mjs';

const {CREWWARD_ORIGIN: origin, CREWWARD_OAUTH_CLIENT_ID: clientId,
  CREWWARD_OAUTH_CLIENT_SECRET: clientSecret, CREWWARD_MEMBERS_FILE: membersFile,
  CREWWARD_GITHUB_TOKEN: token} = process.env;
if (!origin || !membersFile || !isAbsolute(membersFile) || !clientId || !clientSecret) {
  console.error('Private workspace requires HTTPS origin, OAuth app settings and an absolute membership file.');
  process.exit(2);
}
async function isMember(id) {
  let handle;
  try {
    // A separate file, not the public build or an environment-derived client setting. Fail closed on any read error.
    handle = await open(membersFile,'r');
    const {size,isFile} = await handle.stat();
    if (!isFile() || size > 8192) return false;
    const bytes = Buffer.alloc(8193);
    const {bytesRead} = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead > 8192) return false;
    const data = JSON.parse(bytes.subarray(0,bytesRead).toString('utf8'));
    return Array.isArray(data) && data.length <= 100
      && data.every((v) => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v))
      && data.includes(String(id));
  } catch { return false; } finally { await handle?.close().catch(() => {}); }
}
const auth = createGithubAuth({origin,clientId,clientSecret,isMember});
const app = createWorkspaceApp({origin,auth,readEvidence:createGithubEvidenceSource({token})});
const server = createServer({requestTimeout:15000,headersTimeout:5000,maxHeaderSize:8192}, async (req,res) => {
  try {
    if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//') || !['GET','POST'].includes(req.method)) {
      res.writeHead(400,{'cache-control':'no-store'}).end(); return;
    }
    // Construct the URL from a trusted configured origin, never Host or a forwarding header.
    const request = new Request(origin + req.url,{method:req.method,headers:req.headers});
    const answer = await app(request);
    const headers = Object.fromEntries(answer.headers);
    if (answer.headers.getSetCookie().length) headers['set-cookie'] = answer.headers.getSetCookie();
    res.writeHead(answer.status,headers);
    res.end(Buffer.from(await answer.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(503,{'cache-control':'no-store'});
    res.end('Workspace unavailable');
  }
});
const port = Number(process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) process.exit(2);
server.listen(port, '127.0.0.1', () => console.info('Private workspace listening behind local HTTPS proxy.'));
