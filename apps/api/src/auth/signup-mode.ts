/**
 * Who may make an account, from ALLOW_SIGNUP. `approval`: anyone may ask, and the server's owner decides.
 * Anything else that isn't "true" or empty closes sign-up, so a slip in the setting never opens a server.
 */
export function signupMode(): 'open' | 'approval' | 'closed' {
  const set = (process.env.ALLOW_SIGNUP ?? '').trim().toLowerCase();
  if (set === '' || set === 'true') return 'open';
  return set === 'approval' ? 'approval' : 'closed';
}
