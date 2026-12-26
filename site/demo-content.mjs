export function demoContent(home) {
  return `<main class="cw-admin cw-demo-open" data-demo-panel>
  <p class="cw-admin-kicker">CrewWard · Public demo</p><h1>CrewWard workspace</h1>
  <p>Try the operations desk without an account. This is a public, local-only demo, not a private or connected workspace. Use fictional entries only. Changes are cleared when you reset, reload or leave this page.</p>
  <p role="status" aria-live="polite" data-demo-status>Opening the demo…</p>
  <button type="button" data-demo-reset>Reset demo</button>
  <section class="cw-desk" data-demo-desk aria-label="CrewWard demo operations desk"></section>
  <p><a data-demo-back href="${home}">Back to the sample dashboard</a></p></main>`;
}
