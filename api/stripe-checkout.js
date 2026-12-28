// api/stripe-checkout.js
// ══════════════════════════════════════════════════════════════════════════════
// STRIPE CHECKOUT — Creates a subscription checkout for premium access
// Plans (Dec 28, 2026: renewing Stripe subscriptions, cancel any time):
//   - pro:       $20 every month    — unlimited messages
//   - supporter: $50 every 3 months — unlimited messages + supporter status
// The upgrade popup in index.html shows these same prices; keep the two in step.
// Prices are created inline (price_data with recurring), so no Stripe dashboard
// Price objects are needed. Cancelling goes through /api/billing-portal.
//
// Buyers must be signed in. Pro is tied to their account email, which goes to
// Stripe in metadata.accountEmail on both the session and the subscription, so
// renewals and cancellations find the right account in /api/stripe-webhook.
// ══════════════════════════════════════════════════════════════════════════════

import Stripe from 'stripe';
import { getAuthUser } from '../lib/auth.js';
import { getStripeCustomer } from '../lib/usageLimit.js';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const PLANS = {
    pro: {
        name:        'Pro — Unlimited AI Chat',
        description: 'Unlimited access to Yash\'s AI Assistant across all models, renews monthly',
        price:       2000,  // $20.00 in cents, charged every month
        months:      1,
    },
    supporter: {
        name:        'Supporter — Unlimited, billed every 3 months',
        description: 'Unlimited access + supporter status on yashhooda.ai, renews every 3 months',
        price:       5000,  // $50.00 in cents, charged every 3 months
        months:      3,
    },
};

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin',  'https://yashhooda.ai');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST')   return res.status(405).json({ error: 'Method not allowed' });

    const { plan, sessionId } = req.body;

    if (!plan || !PLANS[plan]) {
        return res.status(400).json({ error: 'Invalid plan. Choose: pro or supporter' });
    }
    if (!sessionId) {
        return res.status(400).json({ error: 'sessionId is required' });
    }

    const selectedPlan = PLANS[plan];

    // A renewing plan has to belong to an account, so buyers must be signed in.
    let accountEmail = null;
    try {
        const authUser = getAuthUser(req);
        if (authUser?.email && typeof authUser.email === 'string') {
            accountEmail = authUser.email.toLowerCase().trim();
        }
    } catch { /* no JWT_SECRET or bad token: treat as signed out */ }
    if (!accountEmail) {
        return res.status(401).json({ error: 'login_required', message: 'Please sign in to upgrade.' });
    }

    // Reuse their Stripe customer if they've paid before, so the billing portal shows every plan.
    const existingCustomer = await getStripeCustomer(accountEmail);
    const meta = { plan, months: selectedPlan.months.toString(), accountEmail };

    try {
        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            line_items: [{
                price_data: {
                    currency:     'usd',
                    product_data: {
                        name:        selectedPlan.name,
                        description: selectedPlan.description,
                        images:      ['https://yashhooda.ai/images/og-image.png'],
                    },
                    unit_amount: selectedPlan.price,
                    recurring:   { interval: 'month', interval_count: selectedPlan.months },
                },
                quantity: 1,
            }],
            mode:     'subscription',
            ...(existingCustomer ? { customer: existingCustomer } : { customer_email: accountEmail }),
            metadata:          { sessionId, ...meta },
            subscription_data: { metadata: meta },
            success_url: `https://yashhooda.ai/?payment=success&plan=${plan}`,
            cancel_url:  `https://yashhooda.ai/?payment=cancelled`,
        });

        return res.status(200).json({ url: session.url });

    } catch (err) {
        console.error('[STRIPE] Checkout error:', err);
        return res.status(500).json({ error: 'Failed to create checkout session' });
    }
}
