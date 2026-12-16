// Private workspace sign-in UI. No provider data or browser-side credentials.
const notices = Object.freeze({
  retry: ['Sign-in wasn’t completed', 'The request may have expired or been cancelled. Start a new sign-in below.'],
  invite: ['This account couldn’t be admitted', 'Try the GitHub account you were invited with. If you still can’t get in, ask the workspace owner to check your invitation.'],
  busy: ['Sign-in is busy', 'Wait a moment, then try again.'],
  unavailable: ['Sign-in is temporarily unavailable', 'Try again in a moment. If it keeps happening, let the workspace owner know.'],
});

export const signInStyles = '.signin__lead{color:#cae0f2;font-size:1.075rem;margin:1rem 0 1.5rem}.signin .cta{display:block;box-sizing:border-box;text-align:center;width:100%;min-height:48px;text-decoration:none}.signin__notice{border:1px solid #d8ad69;border-left-width:4px;padding:.7rem .9rem;border-radius:.5rem;margin:1rem 0}.signin__notice strong{display:block}.signin__notice p{margin:.25rem 0 0}.signin__help{border-top:1px solid #405572;margin-top:1.4rem;padding-top:1rem}.signin__help p{margin:.4rem 0}.signin__privacy{color:#cae0f2;font-size:.925rem}';

export function renderSignIn({available, notice} = {}) {
  const selected = available && Object.hasOwn(notices, notice) ? notices[notice] : null;
  const warning = selected
    ? '<div class="signin__notice" role="alert"><strong>' + selected[0] + '</strong><p>' + selected[1] + '</p></div>'
    : '';
  return '<div class="signin"><p class="signin__lead">Sign in with the GitHub account you were invited with to open your private CrewWard workspace.</p>'
    + warning
    + (available
      ? '<p><a class="cta" href="/auth/github/start">' + (selected ? 'Try GitHub sign-in again' : 'Continue with GitHub') + '</a></p>'
      : '<div class="signin__notice" role="alert"><strong>Sign-in isn’t set up yet</strong><p>The workspace owner needs to finish setup before anyone can sign in. Check back later.</p></div>')
    + '<div class="signin__help"><p><strong>Need an invitation?</strong> Contact your workspace owner.</p>'
    + '<p class="signin__privacy">Sign-in verifies your GitHub identity. CrewWard never asks for your GitHub password, and signing in doesn’t grant repository access.</p></div></div>';
}

// Preserve successful redirects and cookies verbatim. Never echo callback URLs,
// provider errors, codes, or tokens in a recovery redirect.
export function recoverSignIn(response) {
  if (response.status >= 200 && response.status < 400) return response;
  const notice = response.status === 400 ? 'retry'
    : response.status === 403 ? 'invite'
    : response.status === 429 ? 'busy' : 'unavailable';
  return new Response(null, {status: 303, headers: {location: '/sign-in?notice=' + notice}});
}

