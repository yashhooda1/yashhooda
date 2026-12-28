// api/stripe-webhook.js
// ══════════════════════════════════════════════════════════════════════════════
// STRIPE WEBHOOK — Turns Pro on, keeps it on through renewals, turns it off
// Webhook URL to set in Stripe Dashboard:
//   https://yashhooda.ai/api/stripe-webhook
// Events (Dec 28, 2026, renewing plans):
//   checkout.session.completed     → Pro on until the first period ends
//   invoice.paid                   → Pro moved to the new period's end (each renewal)
//   customer.subscription.updated  → Pro off if the plan is unpaid or ended
//   customer.subscription.deleted  → Pro off
// A plan cancelled from the billing portal stays on until its paid period ends,
// then Stripe sends customer.subscription.deleted.
// ══════════════════════════════════════════════════════════════════════════════

import Stripe from 'stripe';
import { notifyEvent } from '../lib/alerts.js';
// Dec 28, 2026: this used to import activatePremium as well, which lib/usageLimit.js
// never exported. ES modules refuse to load with a missing named import, so every
// webhook call failed before it ran and paid buyers never got Pro. Premium is read
// by account email only (lib/usageLimit.js, auth/me, auth/login), so email is all
// this needs to set.
import {
    activatePremiumByEmail,
    activatePremiumUntil,
    deactivatePremium,
    saveStripeCustomer,
} from '../lib/usageLimit.js';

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

    try {
        await handleEvent(event);
    } catch (err) {
        // A 500 makes Stripe retry the event later.
        console.error(`[STRIPE WEBHOOK] ${event.type} failed:`, err.message);
        return res.status(500).json({ error: 'handler_failed' });
    }

    return res.status(200).json({ received: true });
}

const lower = (v) => (typeof v === 'string' && v ? v.toLowerCase().trim() : null);
const uniq  = (list) => [...new Set(list.filter(Boolean))];

// The subscription's metadata, wherever this API version puts it.
function invoiceSubscriptionMeta(invoice) {
    return invoice.subscription_details?.metadata
        || invoice.parent?.subscription_details?.metadata
        || {};
}

async function handleEvent(event) {
    const obj = event.data.object;

    if (event.type === 'checkout.session.completed') {
        const plan   = obj.metadata?.plan;
        const months = parseInt(obj.metadata?.months || '1', 10);

        // Only a paid session unlocks Pro.
        if (obj.payment_status !== 'paid') {
            console.warn(`[STRIPE] Checkout completed but not paid (status: ${obj.payment_status}) — plan: ${plan}`);
            return;
        }

        // The signed-in account the buyer paid from, plus the email typed at Stripe
        // (the same address in most cases). Both work on any device once signed in.
        const emails = uniq([lower(obj.metadata?.accountEmail), lower(obj.customer_details?.email)]);
        if (!emails.length) { console.warn('[STRIPE] Paid checkout had no email — premium not activated'); return; }

        for (const e of emails) {
            // invoice.paid sets the exact period end; this covers the gap until it arrives.
            await activatePremiumByEmail(e, months);
            if (obj.customer) await saveStripeCustomer(e, obj.customer);
        }
        console.log(`[STRIPE] Checkout paid — plan: ${plan} | months: ${months} | emails: ${emails.length}`);
        await notifyEvent({ kind: 'billing', title: 'New HoodaAgents payment', body: `Someone bought the ${plan || 'Pro'} plan${obj.amount_total ? ` ($${(obj.amount_total / 100).toFixed(2)})` : ''}.`, tags: 'moneybag' });
        return;
    }

    if (event.type === 'invoice.paid') {
        const meta = invoiceSubscriptionMeta(obj);
        if (!meta.plan) return; // not a HoodaAgents plan
        const emails = uniq([lower(meta.accountEmail), lower(obj.customer_email)]);
        const periodEnd = Math.max(0, ...(obj.lines?.data || []).map(l => l.period?.end || 0));
        for (const e of emails) {
            await activatePremiumUntil(e, periodEnd || null);
            if (obj.customer) await saveStripeCustomer(e, obj.customer);
        }
        console.log(`[STRIPE] Invoice paid (${obj.billing_reason}) — plan: ${meta.plan} | until: ${periodEnd}`);
        if (obj.billing_reason === 'subscription_cycle') await notifyEvent({ kind: 'billing', title: 'HoodaAgents plan renewed', body: `A ${meta.plan} plan renewed${obj.amount_paid ? ` ($${(obj.amount_paid / 100).toFixed(2)})` : ''}.`, tags: 'moneybag' });
        return;
    }

    if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
        const meta = obj.metadata || {};
        if (!meta.plan) return; // not a HoodaAgents plan
        const ended = event.type === 'customer.subscription.deleted'
            || ['canceled', 'unpaid', 'incomplete_expired'].includes(obj.status);
        if (!ended) return; // still active, or cancelled but paid up to the period end
        const email = lower(meta.accountEmail);
        if (email) await deactivatePremium(email);
        console.log(`[STRIPE] Subscription ended (${obj.status}) — plan: ${meta.plan} | Pro turned off`);
        await notifyEvent({ kind: 'billing', title: 'HoodaAgents plan ended', body: `A ${meta.plan} plan ended (${obj.status}).` });
    }
}
