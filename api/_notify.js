// ══════════════════════════════════════════════════════
// AGENT FAILURE NOTIFIER
// Sends email via Resend + push via ntfy (lib/alerts.js)
// Called from any API route on catch(err)
// ══════════════════════════════════════════════════════

import { sendEmail, notifyEvent } from '../lib/alerts.js';

export async function notifyFailure({ route, model, error, userMessage, sessionId }) {
  const ts        = new Date().toISOString();
  const subject   = `[ALERT] yashhooda1.vercel.app — ${route} failed`;
  const shortErr  = String(error?.message || error || 'Unknown error').slice(0, 300);
  const shortMsg  = String(userMessage || '').slice(0, 200);
  const body      = [
    `Route:      ${route}`,
    `Model:      ${model || 'N/A'}`,
    `Error:      ${shortErr}`,
    `Message:    ${shortMsg || '(none)'}`,
    `Session:    ${sessionId || 'anonymous'}`,
    `Timestamp:  ${ts}`,
    ``,
    `Check Vercel logs: https://vercel.com/dashboard`,
  ].join('\n');

  // ── Fire both in parallel, never throw ──
  // Dec 28, 2026: senders moved to lib/alerts.js. Email goes to ALERT_EMAIL (set in Vercel,
  // no longer written in the code). Push needs NTFY_TOPIC: the old default topic
  // 'yash-agent-alerts' was public, so anyone who subscribed to it saw visitors' messages.
  // The push now carries the route and error only; the visitor's message stays in the email.
  await Promise.allSettled([
    sendEmail({ subject, text: body }),
    notifyEvent({ kind: 'failure', title: subject, body: `${route} failed (${model || 'N/A'}): ${shortErr.slice(0, 150)}`, priority: 'high', tags: 'warning' }),
  ]);
}
