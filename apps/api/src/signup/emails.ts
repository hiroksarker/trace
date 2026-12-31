import { type Email, line, siteUrl } from '../auth/emails.js';

/** Goes to an address a stranger typed, so it holds nothing they wrote. */
export const verifyEmail = (token: string): Email => ({
  subject: 'Confirm your email for Trace',
  body: `Hi,

Confirm that this email is yours and go on with your Trace account: ${siteUrl()}/#signup=${token}

The link works once, for 24 hours. If you didn't sign up, ignore this email and nothing happens.
`,
});

export const haveAccountEmail = (): Email => ({
  subject: 'You already have a Trace account',
  body: `Hi,

Someone signed up to Trace with this email, but it has an account already. Sign in here: ${siteUrl()}

Can't get in? Choose "Forgot your password?" there. If you were invited, use the link in the invitation. If it wasn't you, ignore this email.
`,
});

export const askedEmail = (who: { name: string; email: string }, workspace: string, note: string): Email => ({
  subject: `${line(who.name)} asks for access to Trace`,
  body: `${line(who.name)} (${who.email}) asks for a workspace called "${line(workspace)}".
${note ? `\nThey wrote: ${line(note)}\n` : ''}
They can't use Trace until you approve. Decide under Settings, Access requests: ${siteUrl()}
`,
});

export const approvedEmail = (name: string, workspace: string): Email => ({
  subject: 'You can use Trace now',
  body: `Hi ${line(name)},

Your request was approved, and your workspace "${line(workspace)}" is ready. Sign in here: ${siteUrl()}
`,
});

export const refusedEmail = (name: string): Email => ({
  subject: 'Your request for Trace',
  body: `Hi ${line(name)},

Your request for access to Trace was not approved.
`,
});
