import {createServer} from 'node:http';
import {open} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {createGithubAuth} from './github-auth.mjs';
import {createGithubEvidenceSource} from './github-source.mjs';
import {createWorkspaceApp} from './workspace.mjs';
import {createPilotStore} from './pilot-store.mjs';

const {CREWWARD_ORIGIN: origin, CREWWARD_OAUTH_CLIENT_ID: clientId,
  CREWWARD_OAUTH_CLIENT_SECRET: clientSecret, CREWWARD_MEMBERS_FILE: membersFile,
  CREWWARD_GITHUB_TOKEN: token, CREWWARD_STATE_FILE: stateFile} = process.env;
if (!origin || !membersFile || !isAbsolute(membersFile) || !clientId || !clientSecret) {
  console.error('Private workspace requires HTTPS origin, OAuth app settings and an absolute membership file.');
  process.exit(2);
}
async function members() {
  let handle;
  try {
    // A separate file, not the public build or an environment-derived client setting. Fail closed on any read error.
    handle = await open(membersFile,'r');
    const {size,isFile} = await handle.stat();
    if (!isFile() || size > 8192) return [];
    const bytes = Buffer.alloc(8193);
    const {bytesRead} = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead > 8192) return [];
    const data = JSON.parse(bytes.subarray(0,bytesRead).toString('utf8'));
    if (!Array.isArray(data) || data.length > 100) return [];
    const normalized = data.map(entry => typeof entry === 'string'
      ? {id:entry,label:'Invited GitHub member '+entry} : {id:entry?.id,label:entry?.label});
    if (!normalized.every(({id,label}) => typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id)
      && typeof label === 'string' && label.trim() && label.length <= 100
      && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(label))
      || new Set(normalized.map(x=>x.id)).size !== normalized.length) return [];
    return normalized;
  } catch { return []; } finally { await handle?.close().catch(() => {}); }
}
const isMember = async id => (await members()).some(member => member.id === String(id));
const auth = createGithubAuth({origin,clientId,clientSecret,isMember});
const store = stateFile ? createPilotStore(stateFile) : null;
const app = createWorkspaceApp({origin,auth,readEvidence:createGithubEvidenceSource({token}),store,members,
  whatsappRelayDemo: process.env.CREWWARD_WHATSAPP_RELAY_DEMO === '1'});
const server = createServer({requestTimeout:15000,headersTimeout:5000,maxHeaderSize:8192}, async (req,res) => {
  try {
    if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//') || !['GET','POST'].includes(req.method)) {
      res.writeHead(400,{'cache-control':'no-store'}).end(); return;
    }
    // Construct the URL from a trusted configured origin, never Host or a forwarding header.
    let body;
    if (req.method === 'POST' && ['/workspace/starter','/onboarding/bring-team'].includes(req.url)) {
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 8192) { res.writeHead(413,{'cache-control':'no-store'}).end(); return; }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    const request = new Request(origin + req.url,{method:req.method,headers:req.headers,body});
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
