export function adminContent(home) {
  return `<main class="cw-admin" data-admin-panel><p class="cw-admin-kicker">CrewWard · Private pilot</p><h1>Sign in to CrewWard</h1>
  <p data-admin-help>Enter the administrator password set for this site in Midas.</p>
  <form data-admin-form>
    <label for="cw-admin-code">Administrator password</label>
    <input id="cw-admin-code" data-admin-code type="password" autocomplete="current-password" required disabled>
    <button data-admin-submit type="submit" disabled>Sign in</button>
  </form>
  <p data-admin-status role="status" aria-live="polite">Sign-in is not available. The site owner must configure it in Midas on the published site.</p>
  <button type="button" data-admin-end hidden>End this session</button>
  <section class="cw-desk" data-private-desk hidden aria-label="CrewWard operations desk"></section>
  <p><a data-admin-back href="${home}">Back to the public preview</a></p></main>`;
}
