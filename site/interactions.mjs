// No storage, external fetches, or writes. All controls operate on the rendered replay.
export function rowMatches(row, filters) {
  return (!filters.workflow || row.workflow === filters.workflow)
    && (!filters.owner || row.owner === filters.owner)
    && (!filters.status || row.status === filters.status)
    && (!filters.away || row.decision || row.status === 'Needs attention' || row.status === 'Visibility gap');
}

export function handoffNote({asOf, away, decisions, followups}) {
  const lines = values => values.length ? values.map(x => '- ' + x).join('\n') : 'None in this view.';
  return [
    'CrewWard | Sample handoff (fictional data)',
    'Snapshot: ' + asOf,
    'View: ' + (away ? 'Founder away' : 'Operations'),
    'Only visible decisions and follow-ups are included. This is not approval or proof of delivery.',
    '', 'Founder decisions', lines(decisions), '',
    'Operator follow-ups and visibility gaps', lines(followups), ''
  ].join('\n');
}

export function mount(doc) {
  const byId = id => doc.getElementById(id);
  const controls = doc.querySelector('[data-controls]');
  if (!controls) return;
  const selects = ['workflow', 'owner', 'status'].map(k => byId('filter-' + k));
  const away = byId('away-mode');
  const rows = [...doc.querySelectorAll('[data-row]')];
  const sections = ['decisions','attention','proof','other'].map(byId);
  const matches = () => ({
    workflow: selects[0].value, owner: selects[1].value, status: selects[2].value, away: away.checked
  });
  const activeOwner = row => away.checked ? row.dataset.awayOwner : row.dataset.owner;
  const updateOwners = () => {
    const ownerSelect = selects[1];
    const old = ownerSelect.value;
    const choices = [...new Set(rows.map(activeOwner))].sort();
    ownerSelect.length = 1;
    for (const label of choices) {
      const option = doc.createElement('option');
      option.textContent = label;
      ownerSelect.append(option);
    }
    ownerSelect.value = choices.includes(old) ? old : '';
  };
  const refresh = () => {
    updateOwners();
    const filters = matches();
    for (const row of rows) {
      const owner = activeOwner(row);
      row.querySelector('[data-route]').textContent = owner;
      row.hidden = !rowMatches({...row.dataset, owner, decision: row.hasAttribute('data-decision')}, filters);
    }
    for (const section of sections) {
      const visible = !!section.querySelector('[data-row]:not([hidden])');
      section.hidden = !visible;
      const metric = doc.querySelector('.metrics a[href="#' + section.id + '"]');
      if (metric) metric.hidden = !visible;
    }
    const runs = rows.filter(r => !r.hidden && !r.hasAttribute('data-decision')).length;
    const decisions = rows.filter(r => !r.hidden && r.hasAttribute('data-decision')).length;
    byId('away-note').hidden = !filters.away;
    byId('filter-empty').hidden = runs + decisions !== 0;
    byId('filter-count').textContent = `Showing ${runs} ${runs === 1 ? 'run' : 'runs'} and ${decisions} founder ${decisions === 1 ? 'decision' : 'decisions'}.`;
  };
  controls.addEventListener('change', refresh);
  byId('clear-filters').addEventListener('click', () => {
    for (const field of selects) field.value = '';
    away.checked = false;
    refresh();
  });
  const panel = byId('handoff-panel');
  const output = byId('handoff-text');
  const prepare = byId('prepare-handoff');
  const download = byId('download-handoff');
  const writeHandoff = () => {
    const visible = section => Array.from(byId(section).querySelectorAll('[data-row]:not([hidden])'));
    output.value = handoffNote({
      asOf: doc.querySelector('.snapshot time').dateTime, away: away.checked,
      decisions: visible('decisions').map(r => [...r.querySelectorAll('h3,p')].map(el => el.textContent).join(' | ')),
      followups: visible('attention').map(r => `${r.dataset.workflow} | ${r.querySelector('time').dateTime} | ${r.querySelector('.state').textContent} | Next: ${activeOwner(r)}`)
    });
  };
  // A sandboxed preview can still show and select text without clipboard
  // permissions or navigation. Only offer the file action in a top-level tab.
  const view = doc.defaultView;
  const embedded = view != null && view.self !== view.top;
  download.hidden = embedded;
  prepare.addEventListener('click', () => {
    writeHandoff();
    panel.hidden = false;
    prepare.setAttribute('aria-expanded', 'true');
    output.focus();
  });
  byId('select-handoff').addEventListener('click', () => {
    output.focus();
    output.select();
  });
  controls.addEventListener('change', () => {
    if (!panel.hidden) writeHandoff();
  });
  byId('clear-filters').addEventListener('click', () => {
    if (!panel.hidden) writeHandoff();
  });
  download.addEventListener('click', () => {
    if (embedded || panel.hidden) return;
    const url = URL.createObjectURL(new Blob([output.value], {type: 'text/plain;charset=utf-8'}));
    const link = doc.createElement('a');
    link.href = url;
    link.download = 'CrewWard-sample-handoff.txt';
    doc.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  refresh();
  controls.hidden = false;
}

if (typeof document !== 'undefined') mount(document);

// Evidence links are the owner’s explicit choice to reveal a source turn.
export function mountMeetingLinks(doc) {
  const transcript = doc.getElementById('meeting-transcript');
  if (!transcript) return;
  for (const link of doc.querySelectorAll('[data-meet-turn], .view-nav a, .bar-tools a[href="#meetings"]')) {
    link.addEventListener('click', event => {
      const fragment = link.getAttribute('href')?.slice(1);
      const target = doc.getElementById(fragment);
      if (!target) return;
      // Midas may supply a base URL to its preview iframe. Keep local
      // navigation inside the rendered document instead of following it.
      event.preventDefault();
      if (link.hasAttribute('data-meet-turn')) transcript.open = true;
      target.scrollIntoView({block:'start'});
      target.focus({preventScroll:true});
    });
  }
}

if (typeof document !== 'undefined') mountMeetingLinks(document);
