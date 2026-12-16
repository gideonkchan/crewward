export function isAdminPath(pathname) {
  return /\/(?:admin|sign-in)\/?$/.test(pathname);
}

export function mountAdminEntry(doc, page) {
  if (!isAdminPath(page.pathname)) return false;
  const entry = doc.getElementById('cw-admin-entry');
  if (!entry) return false;
  const home = entry.content.querySelector('[data-admin-back]');
  home.href = new URL(page.pathname.replace(/(?:admin|sign-in)\/?$/, ''), page.origin).href;
  doc.documentElement.classList.add('cw-admin-page');
  doc.title = 'CrewWard | Sign in';
  doc.body.replaceChildren(entry.content.cloneNode(true));
  return true;
}

if (typeof document !== 'undefined') mountAdminEntry(document, location);
