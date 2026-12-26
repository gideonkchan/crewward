const PRODUCTION = 'https://www.midasapp.ai';
const STAGING = 'https://staging.midasapp.ai';
const SITE_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const MANAGED_STAGING_SITE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.midaslab-staging\.app$/;
const EXACT_SITE_DATA = /^\/api\/site-data\/[A-Za-z0-9_-]{8,64}$/;

export function selectMidasBuild({enabled, issuer, stageSite, stageKey, pageOrigin} = {}) {
  if (issuer === STAGING) {
    // Published staging sites have their own managed DNS suffix. Never accept a
    // production hostname or fall back to production, even for password-only sign-in.
    if (enabled !== 'true' || typeof stageSite !== 'string' || stageSite.trim() !== stageSite ||
        !MANAGED_STAGING_SITE.test(stageSite) || stageSite !== pageOrigin ||
        typeof stageKey !== 'string' || stageKey.trim() !== stageKey || !SITE_KEY.test(stageKey)) return undefined;
    return Object.freeze({origin:STAGING, stageEndpoint:STAGING+'/api/site-data/'+stageKey});
  }
  if ((issuer === undefined || issuer === PRODUCTION) && stageSite === undefined && stageKey === undefined)
    return Object.freeze({origin:PRODUCTION});
}

export const midasBuild = selectMidasBuild({
  enabled: import.meta.env?.VITE_CREWWARD_OWNER_MAILBOX,
  issuer: import.meta.env?.VITE_CREWWARD_MIDAS_ORIGIN,
  stageSite: import.meta.env?.VITE_CREWWARD_STAGING_SITE_ORIGIN,
  stageKey: import.meta.env?.VITE_CREWWARD_STAGING_SITE_KEY,
  pageOrigin: globalThis.location?.origin,
});

export function trustedStaffSessionUrl(meta) {
  const build = midasBuild;
  if (!build || typeof meta !== 'string' || meta.trim() !== meta) return null;
  if (build.stageEndpoint) return meta === build.stageEndpoint ? meta+'/session' : null;
  const path = meta.slice(PRODUCTION.length);
  return build.origin === PRODUCTION && meta.startsWith(PRODUCTION+'/') && EXACT_SITE_DATA.test(path) ? meta+'/session' : null;
}

let currentStaff, currentPair, staffEpoch = 0;
export function forgetMidasStaff() {staffEpoch++;currentStaff=currentPair=undefined;}
export function beginMidasStaffCheck() {forgetMidasStaff();return staffEpoch;}
async function digest(token) {
  if (typeof token !== 'string' || !token || !globalThis.crypto?.subtle) return;
  const value=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  return Array.from(new Uint8Array(value),x=>x.toString(16).padStart(2,'0')).join('');
}

// Instance-local provenance for both issuers. Retain only transient digests, not credentials.
export async function rememberMidasStaff(endpoint,bearer,expiresInSeconds,epoch=beginMidasStaffCheck()) {
  if (!trustedStaffSessionUrl(endpoint) || epoch !== staffEpoch) return false;
  const fingerprint=await digest(bearer);
  if (!fingerprint || epoch !== staffEpoch) return false;
  currentStaff={endpoint,fingerprint,expiresAt:Date.now()+expiresInSeconds*1000};
  currentPair=undefined;
  return true;
}

export async function hasMidasStaff(endpoint,bearer) {
  if (!trustedStaffSessionUrl(endpoint)) return false;
  const staff=currentStaff;
  const fingerprint=await digest(bearer);
  return Boolean(staff&&staff===currentStaff&&staff.expiresAt>Date.now()&&staff.endpoint===endpoint&&staff.fingerprint===fingerprint);
}

export async function rememberMidasProof(endpoint,bearer,receipt) {
  const staff=currentStaff;
  if (!(await hasMidasStaff(endpoint,bearer))) return false;
  const fingerprint=await digest(receipt?.proof);
  if (!fingerprint || !staff || staff!==currentStaff || receipt.expiresAt<=Date.now()) return false;
  currentPair={fingerprint,expiresAt:Math.min(receipt.expiresAt,staff.expiresAt),staff};
  return true;
}

export async function hasMidasProof(endpoint,bearer,proof) {
  const pair=currentPair;
  if (!pair || !(await hasMidasStaff(endpoint,bearer))) return false;
  return (await digest(proof))===pair.fingerprint && pair===currentPair && pair.staff===currentStaff && pair.expiresAt>Date.now();
}
