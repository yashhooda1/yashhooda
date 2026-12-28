// api/stripe-webhook.js
// ══════════════════════════════════════════════════════════════════════════════
// STRIPE WEBHOOK — Activates premium when payment confirmed
// Stores premium against BOTH email (cross-device) and sessionId (current device)
// Webhook URL to set in Stripe Dashboard:
//   https://yashhooda.ai/api/stripe-webhook
// Events: checkout.session.completed
// ══════════════════════════════════════════════════════════════════════════════

import Stripe from 'stripe';
// Dec 28, 2026: this used to import activatePremium as well, which lib/usageLimit.js
// never exported. ES modules refuse to load with a missing named import, so every
// webhook call failed before it ran and paid buyers never got Pro. Premium is read
// by account email only (lib/usageLimit.js, auth/me, auth/login), so email is all
// this needs to set.
import { activatePremiumByEmail } from '../lib/usageLimit.js';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

export const config = {
    api: { bodyParser: false }, // Required for Stripe signature verification
};

async function getRawBody(req) {
    return new Promise((resolve, reject) => {
        let data = '';
        req.on('data', chunk => { data += chunk; });
        req.on('end',  () => resolve(Buffer.from(data)));
        req.on('error', reject);
    });
}

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).end();

    const sig        = req.headers['stripe-signature'];
    const webhookKey = process.env.STRIPE_WEBHOOK_SECRET;

    let event;
    try {
        const rawBody = await getRawBody(req);
        event = stripe.webhooks.constructEvent(rawBody, sig, webhookKey);
    } catch (err) {
        console.error('[STRIPE WEBHOOK] Signature failed:', err.message);
        return res.status(400).json({ error: `Webhook error: ${err.message}` });
    }

    if (event.type === 'checkout.session.completed') {
        const session   = event.data.object;
        const email        = session.customer_details?.email?.toLowerCase().trim();
        const accountEmail = session.metadata?.accountEmail?.toLowerCase().trim();
        const months       = parseInt(session.metadata?.months || '1', 10);
        const plan         = session.metadata?.plan;

        // Only a paid session unlocks Pro.
        if (session.payment_status !== 'paid') {
            console.warn(`[STRIPE] Checkout completed but not paid (status: ${session.payment_status}) — plan: ${plan}`);
            return res.status(200).json({ received: true });
        }

        console.log(`[STRIPE] Payment confirmed — plan: ${plan} | months: ${months}`);

        // The signed-in account the buyer paid from, plus the email typed at Stripe
        // (the same address in most cases). Both work on any device once signed in.
        const emails = [...new Set([accountEmail, email].filter(Boolean))];
        for (const e of emails) {
            await activatePremiumByEmail(e, months);
            console.log(`[STRIPE] Premium activated for email: ${e}`);
        }
        if (!emails.length) console.warn('[STRIPE] Paid checkout had no email — premium not activated');
    }

    return res.status(200).json({ received: true });
}
