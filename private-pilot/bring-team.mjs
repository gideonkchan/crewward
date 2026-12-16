const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const opaque = '[A-Za-z0-9_-]{16,128}';
const links = Object.freeze({
  codex_cloud: {origin:'https://chatgpt.com', path:new RegExp('^/codex/cloud/tasks/(?:task_'+opaque+'|'+uuid+')$')},
  claude_code: {origin:'https://claude.ai', path:new RegExp('^/code/(?:session_'+opaque+'|'+uuid+')$')},
});
const labels = {codex_cloud:'Codex Cloud', claude_code:'Claude Code'};
const text = (val, max) => {
  if (typeof val !== 'string' || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(val)) return null;
  const clean = val.trim();
  return clean && clean.length <= max ? clean : null;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

function linkedReceipt(provider, raw) {
  const rule = Object.hasOwn(links, provider) ? links[provider] : null;
  const value = text(raw, 240);
  if (!rule || !value || !value.startsWith(rule.origin + '/')) return null;
  try {
    const url = new URL(value);
    if (url.origin !== rule.origin || url.username || url.password || !rule.path.test(url.pathname) ||
        url.href !== value || value !== url.origin + url.pathname) return null;
    return {provider,url:url.href,state:'operator_linked'};
  } catch { return null; }
}

export function validateBringTeam(input = {}) {
  const invalid = (error) => ({ok:false,error});
  if (!input || typeof input !== 'object') return invalid('Enter a job, owner, and backup.');
  const job = text(input.job, 100), owner = text(input.owner, 80), backup = text(input.backup, 80);
  if (!job || !owner || !backup) return invalid('Enter a job, owner, and backup within the length limits.');
  if (owner.toLocaleLowerCase('en-US') === backup.toLocaleLowerCase('en-US')) return invalid('Choose a backup different from the owner.');
  const provider = input.provider ?? '', runUrl = input.runUrl ?? '';
  if (provider === '' && runUrl === '') return {ok:true,value:{job,owner,backup,receipt:null}};
  const receipt = linkedReceipt(provider, runUrl);
  if (!receipt) return invalid('Choose a provider and use its direct HTTPS run link without tracking parameters. Do not use a public share link.');
  return {ok:true,value:{job,owner,backup,receipt}};
}

export function renderBringTeam({record,error,version,csrfToken} = {}) {
  const receipt = linkedReceipt(record?.receipt?.provider, record?.receipt?.url);
  const input = (id, label, max, value) => '<p><label for="bring-' + id + '">' + label + '</label><br>'
      + '<input id="bring-' + id + '" name="' + id + '" type="text" required maxlength="' + max + '" value="' + esc(value) + '"></p>';
  return '<section aria-labelledby="bring-team-heading"><h2 id="bring-team-heading">Bring your team</h2>'
    + '<p>Keep your existing tools and schedules. Name one job and who covers it.</p>'
    + (error ? '<p role="alert">' + esc(error) + '</p>' : '')
    + (receipt ? '<p><a href="' + esc(receipt.url) + '" rel="noreferrer">Open ' + labels[receipt.provider] + ' run</a> · Operator-linked, not verified.</p>' : '')
    + '<form method="post" action="/onboarding/bring-team">'
    + (Number.isSafeInteger(version) && version >= 0 ? '<input type="hidden" name="version" value="' + version + '">' : '')
    + (csrfToken ? '<input type="hidden" name="csrf" value="' + esc(csrfToken) + '">' : '')
    + input('job','Existing job',100,record?.job) + input('owner','Current owner',80,record?.owner)
    + input('backup','Backup owner',80,record?.backup)
    + '<fieldset><legend>Link an existing agent run (optional)</legend><p id="bring-run-hint">This records a direct link you already have. It does not connect the account or verify the run.</p>'
    + '<p><label for="bring-provider">Provider</label><br><select id="bring-provider" name="provider"><option value="">None</option>'
    + Object.entries(labels).map(([id,label]) => '<option value="' + id + '"' + (receipt?.provider === id ? ' selected' : '') + '>' + label + '</option>').join('')
    + '</select></p><p><label for="bring-run">Direct run link</label><br><input type="url" id="bring-run" name="runUrl" maxlength="240" aria-describedby="bring-run-hint" value="' + esc(receipt?.url) + '"></p>'
    + '</fieldset><p><button type="submit">Save existing job</button></p></form></section>';
}
