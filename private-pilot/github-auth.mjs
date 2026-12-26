import { createHash, randomBytes } from 'node:crypto';

const flow = '__Host-cw-flow', session = '__Host-cw-session';
const random = () => randomBytes(32).toString('base64url');
const cookie = (name, value, seconds) => `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
function readCookie(request, name) {
  const found = (request.headers.get('cookie') ?? '').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));
  const value = found.length===1 ? found[0].slice(name.length+1) : '';
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
const headers = () => new Headers({'cache-control':'no-store','referrer-policy':'no-referrer'});
function redirect(location, cookies=[]) {
  const h=headers(); h.set('location',location);
  for(const c of cookies) h.append('set-cookie',c);
  return new Response(null,{status:303,headers:h});
}
const reject = (status=400) => new Response('Sign-in unavailable',{status,headers:headers()});
export function createGithubAuth({origin,clientId,clientSecret,isMember,fetcher=fetch,now=Date.now}) {
  const u=new URL(origin);
  if(u.protocol!=='https:' || u.origin!==origin || !clientId || !clientSecret || typeof isMember!=='function') throw new Error('Invalid sign-in configuration');
  const pending=new Map(), sessions=new Map();
  const callbackUrl=origin+'/auth/github/callback';
  const sweep=map=>{for(const [key,value] of map) if(value.exp<=now()) map.delete(key);};
  const same=request=>new URL(request.url).origin===origin;
  return {
    start(request) {
      if(!same(request)||request.method!=='GET') return reject();
      sweep(pending);
      if(pending.size>=256) return reject(429);
      const state=random(), verifier=random(), binding=random();
      pending.set(binding,{state,verifier,exp:now()+300_000});
      const dest=new URL('https://github.com/login/oauth/authorize');
      for(const [k,v] of Object.entries({client_id:clientId,redirect_uri:callbackUrl,state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'})) dest.searchParams.set(k,v);
      return redirect(dest.href,[cookie(flow,binding,300)]);
    },
    async callback(request) {
      if(!same(request)||request.method!=='GET') return reject();
      sweep(pending); sweep(sessions);
      const key=readCookie(request,flow), data=pending.get(key);
      const query=new URL(request.url).searchParams;
      const code=query.get('code');
      if(!data || query.getAll('state').length!==1 || query.get('state')!==data.state) return reject();
      pending.delete(key);
      if(query.getAll('code').length!==1 || !code || code.length>1024 || query.has('error')) return reject();
      try {
        const exchange=await fetcher('https://github.com/login/oauth/access_token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,code,redirect_uri:callbackUrl,code_verifier:data.verifier})});
        if(!exchange.ok) return reject(502);
        const {access_token,error,scope}=await exchange.json();
        if(error || typeof access_token!=='string' || !access_token || (scope != null && scope!=='')) return reject(502);
        const identity=await fetcher('https://api.github.com/user',{redirect:'error',signal:AbortSignal.timeout(10_000),headers:{accept:'application/vnd.github+json',authorization:'Bearer '+access_token,'user-agent':'CrewWard-Pilot'}});
        if(!identity.ok) return reject(502);
        const {id,login}=await identity.json();
        if(!Number.isSafeInteger(id)||id<1||typeof login!=='string'||!login||login.length>100 || await isMember(id)!==true) return reject(403);
        sweep(sessions);
        if(sessions.size>=256) return reject(429);
        sessions.delete(readCookie(request,session));
        const token=random(); sessions.set(token,{id,login,exp:now()+28_800_000});
        return redirect('/workspace',[cookie(flow,'',0),cookie(session,token,28_800)]);
      } catch { return reject(502); }
    },
    async authenticate(request) {
      if(!same(request)) return null;
      const key=readCookie(request,session), data=sessions.get(key);
      if(!data) return null;
      try {
        if(data.exp>now() && await isMember(data.id)===true && sessions.get(key)===data && data.exp>now()) return {id:data.id,login:data.login};
      } catch { /* fail closed */ }
      sessions.delete(key); return null;
    },
    logout(request) {
      if(!same(request)||request.method!=='POST'||request.headers.get('origin')!==origin) return reject(403);
      sessions.delete(readCookie(request,session));
      pending.delete(readCookie(request,flow));
      return redirect('/sign-in',[cookie(session,'',0),cookie(flow,'',0)]);
    },
  };
}
