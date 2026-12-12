# The Heart of a Man

Website and registration for The Heart of a Man, a men's retreat in Bonn, February 19–21, 2027.

- Site: https://nathanvanderpool.github.io/HeartOfAMan/
- Pages: `index.html`, `thanks.html` (after payment), `terms.html`, `privacy.html`, `impressum.html`
- Photos are in `images/`, fonts are self-hosted in `fonts/` (no Google Fonts).
- Registrations land in Airtable: **People** base → **Heart of a Man 2027** table.

## How registration works

1. Someone fills in the form on the page and clicks **Register and pay**.
2. The worker in `worker/` saves a row in Airtable with Status **Pending payment** and opens a Stripe checkout for €380 (through January 15) or €450 (after).
3. When Stripe confirms the payment, the row turns **Paid**. If the person closes the checkout, it turns **Abandoned** after 30 minutes.
4. Men who registered without an invitation get **Fit call needed** ticked. Tick **Fit call done** after you've talked.

The worker counts Paid places plus checkouts opened in the last 35 minutes, and closes the form at 12.

## One-time setup of the worker

You need the Cloudflare account that runs `agapic-tickets`, with `wrangler` logged in on your computer.

```bash
cd worker
npx wrangler deploy
npx wrangler secret put STRIPE_SECRET_KEY      # the same live sk_live_ key as agapic-tickets
npx wrangler secret put AIRTABLE_TOKEN         # a token with read/write access to the People base
```

Then in Stripe (live mode): **Developers → Webhooks → Add endpoint**

- URL: `https://heart-of-a-man.agapic.workers.dev/api/stripe-webhook`
- Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`

Copy its signing secret (`whsec_…`) and run:

```bash
npx wrangler secret put STRIPE_WEBHOOK_SECRET
```

If the worker ends up at a different address, change `API_BASE` in `register.js` and `thanks.html`.

## Everyday changes

- Close registration by hand: set `REGISTRATION_OPEN = "false"` in `worker/wrangler.toml` and run `npx wrangler deploy`.
- Refunds: Stripe dashboard → Payments → the payment → Refund. Then set the row's Status to **Refunded** in Airtable, so the place opens again.
- Venue: once it's confirmed, update the **Where** box in `index.html` and the line in `terms.html`.
