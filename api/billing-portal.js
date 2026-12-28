// api/billing-portal.js
// ══════════════════════════════════════════════════════════════════════════════
// BILLING PORTAL (Dec 28, 2026) — sends a signed-in member to Stripe's own
// billing page, where they can cancel a renewing plan or update their card.
// Needs the Customer portal turned on in the Stripe Dashboard
// (Settings → Billing → Customer portal), with cancellation allowed.
// POST → { url }
// ══════════════════════════════════════════════════════════════════════════════

import Stripe from 'stripe';
import { gate } from '../lib/gateway.js';
import { getStripeCustomer, saveStripeCustomer } from '../lib/usageLimit.js';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

export default async function handler(req, res) {
    const g = await gate(req, res, { endpoint: 'billing-portal', methods: ['POST'], auth: 'user', terms: false }); // cancelling always works
    if (!g.ok) return;

    const email = g.user?.email?.toLowerCase().trim();
    if (!email) return res.status(401).json({ error: 'login_required', message: 'Please sign in first.' });

    try {
        let customer = await getStripeCustomer(email);
        if (!customer) {
            // Paid before this mapping existed: look the customer up by email.
            const found = await stripe.customers.list({ email, limit: 1 });
            customer = found.data[0]?.id || null;
            if (customer) await saveStripeCustomer(email, customer);
        }
        if (!customer) {
            return res.status(404).json({ error: 'no_billing', message: 'No paid plan was found for this account.' });
        }

        const session = await stripe.billingPortal.sessions.create({
            customer,
            return_url: 'https://yashhooda.ai/',
        });
        return res.status(200).json({ url: session.url });
    } catch (err) {
        console.error('[BILLING PORTAL] Error:', err.message);
        return res.status(500).json({ error: 'portal_failed', message: 'Could not open billing. Please try again.' });
    }
}
