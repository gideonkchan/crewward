import {renderSignIn, signInStyles} from '../private-pilot/sign-in.mjs';

export function privateSignInUrl(value = '') {
  if (!value) return null;
  if (typeof value !== 'string' || !/^https:\/\/[^/?#]+\/?$/.test(value) || /[\\\s]/.test(value)) throw new Error('Expected an HTTPS origin for CREWWARD_PUBLIC_WORKSPACE_ORIGIN');
  const url = new URL(value);
  if (url.username || url.password || url.protocol !== 'https:') throw new Error('Expected an HTTPS origin for CREWWARD_PUBLIC_WORKSPACE_ORIGIN');
  return new URL('/sign-in', url).href;
}

export function adminContent(url, home) {
  const form = renderSignIn({available: Boolean(url)})
    .replace('href="/auth/github/start"', 'href="' + (url ?? '').replaceAll('&', '&amp;').replaceAll('"', '&quot;') + '" rel="noreferrer"');
  return `<main class="cw-admin"><p class="cw-admin-kicker">CrewWard · Private workspace</p><h1>Sign in to CrewWard</h1>${form}<p><a data-admin-back href="${home}">Back to the public preview</a></p></main>`;
}

export const adminStyles = signInStyles + `
html.cw-admin-page {color-scheme:dark}
html.cw-admin-page body {margin:0;background:#0d1727;color:#f6faff;font:1rem/1.5 system-ui,sans-serif}
.cw-admin {box-sizing:border-box;width:min(calc(100% - 2rem),34rem);padding:clamp(1rem,5vw,2rem);margin:clamp(1rem,8vh,4rem) auto;border:1px solid #405572;border-radius:1rem;background:#15243b}
.cw-admin h1 {font-size:clamp(1.65rem,6vw,2.5rem);line-height:1.1}
.cw-admin .cw-admin-kicker {color:#8cf4e1;font-weight:700;letter-spacing:.06em}
.cw-admin a {color:#9af7e8}
.cw-admin a:focus-visible {outline:3px solid #f6d895;outline-offset:4px}
.cw-admin a.cta {color:#0d1727;background:#9af7e8;border-radius:.5rem;padding:.75rem;font-weight:700}
`;

export function adminDocument(url) {
  return `<!doctype html><html lang="en" class="cw-admin-page"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>CrewWard | Sign in</title><style>${adminStyles}</style></head><body>${adminContent(url,'../')}</body></html>`;
}
