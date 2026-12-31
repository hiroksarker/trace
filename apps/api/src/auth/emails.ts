import type { Queryable } from '../db/db.service.js';

/** True when this server can send email. The notifier sends it; the API only queues it. */
export const mailOn = () => !!process.env.SMTP_URL;

export interface Email {
  subject: string;
  body: string;
}

/** The address people open Trace at. */
export const siteUrl = () => (process.env.PUBLIC_URL ?? 'http://localhost:8080').replace(/\/+$/, '');

/** The token goes after the #, which browsers never send to a server, so it lands in no access log. */
const linkTo = (token: string) => `${siteUrl()}/#invite=${token}`;

/** Names come from people, so they stay on one line. */
export const line = (s: string) => s.replace(/\s+/g, ' ').trim();

export const inviteEmail = (name: string, from: string, workspace: string, token: string): Email => ({
  subject: `${line(from)} invited you to ${line(workspace)} on Trace`,
  body: `Hi ${line(name)},

${line(from)} invited you to the workspace "${line(workspace)}" on Trace, for planning work and testing it.

Choose a password and get started: ${linkTo(token)}

The link works once, for 7 days. If you weren't expecting this, you can ignore it.
`,
});

export const resetEmail = (name: string, token: string): Email => ({
  subject: 'Set a new Trace password',
  body: `Hi ${line(name)},

Someone asked for a new password for your Trace account. Set it here: ${linkTo(token)}

The link works once, for 24 hours. If it wasn't you, ignore this email; your password stays as it is.
`,
});

export async function queueEmail(db: Queryable, to: string, email: Email, expiresAt: Date | string) {
  await db.query('INSERT INTO account_emails (to_email, subject, body, expires_at) VALUES ($1, $2, $3, $4)', [
    to, email.subject, email.body, expiresAt,
  ]);
}
