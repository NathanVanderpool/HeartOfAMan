// The Heart of a Man — registration worker (Cloudflare Workers).
//
// POST /api/register        saves the registration in Airtable, then opens a Stripe Checkout page
// POST /api/stripe-webhook  Stripe tells us a payment succeeded, failed or expired; we update Airtable
// GET  /api/status          is registration open, how many places are left, and the current price
// GET  /api/session?id=...  a few safe details for the thank-you page
// POST /api/interest        "tell me about the next one" sign-ups, saved in a separate Airtable table
//
// Secrets (set with `wrangler secret put`): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, AIRTABLE_TOKEN
// Plain settings live in wrangler.toml.

const EVENT_NAME = 'The Heart of a Man · Bonn · February 19–21, 2027';
const HOLD_MINUTES = 35; // an unpaid checkout holds a place this long (Stripe sessions expire after 30)

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin') || '';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env, origin) });

    try {
      if (url.pathname === '/api/stripe-webhook' && request.method === 'POST') return await webhook(request, env);
      if (url.pathname === '/api/register' && request.method === 'POST') return json(await register(request, env), cors(env, origin));
      if (url.pathname === '/api/status' && request.method === 'GET') return json(await status(env), cors(env, origin));
      if (url.pathname === '/api/session' && request.method === 'GET') return json(await sessionInfo(url, env), cors(env, origin));
      if (url.pathname === '/api/interest' && request.method === 'POST') return json(await interest(request, env), cors(env, origin));
      return new Response('Not found', { status: 404 });
    } catch (err) {
      if (!(err && err.public)) console.error(err && err.stack || err);
      const body = err && err.public ? { error: err.message, ...(err.extra || {}) } : { error: 'Something went wrong on our side. Please try again, or write to nathanvanderpoolphd@gmail.com.' };
      return json(body, cors(env, origin), err && err.status || 500);
    }
  }
};

// ---------- pricing and places ----------

function currentPrice(env, now = Date.now()) {
  const early = now < Date.parse(env.EARLY_BIRD_ENDS); // e.g. 2027-01-16T00:00:00+01:00
  return early
    ? { tier: 'Early bird', euros: Number(env.PRICE_EARLY) }
    : { tier: 'Regular', euros: Number(env.PRICE_REGULAR) };
}

async function placesTaken(env) {
  // Paid places, bank debits still clearing (pending with a payment reference), and checkouts opened in the last 35 minutes.
  const formula = `OR({Status}='Paid',AND({Status}='Pending payment',OR({Payment reference}!='',DATETIME_DIFF(NOW(),{Registered at},'minutes')<${HOLD_MINUTES})))`;
  let count = 0, offset;
  do {
    const q = new URLSearchParams({ filterByFormula: formula, pageSize: '100' });
    q.append('fields[]', 'Status');
    if (offset) q.set('offset', offset);
    const r = await airtable(env, 'GET', `?${q}`);
    count += r.records.length;
    offset = r.offset;
  } while (offset);
  return count;
}

async function status(env) {
  const capacity = Number(env.CAPACITY);
  const taken = await placesTaken(env);
  const p = currentPrice(env);
  const closed = env.REGISTRATION_OPEN === 'false' || Date.now() > Date.parse(env.REGISTRATION_CLOSES);
  return { open: !closed && taken < capacity, placesLeft: Math.max(0, capacity - taken), price: p.euros, tier: p.tier };
}

// ---------- registration ----------

const INVITED = ['Nathan', 'James', 'Gabriel', 'Someone else', 'No invitation'];
const SUPPORT = ['No', 'In therapy or counseling', 'Going through something hard', 'Rather talk in person'];
const VIA = ['nathan', 'james', 'gabriel'];

async function register(request, env) {
  let d;
  try { d = await request.json(); } catch { throw publicError('Please fill in the form again.', 400); }

  // Bots fill in the hidden "website" field. Pretend all is well and do nothing.
  if (d.website) return { ok: true };

  const name = clean(d.name, 120), email = clean(d.email, 200).toLowerCase(), phone = clean(d.phone, 40);
  const invitedBy = INVITED.includes(d.invitedBy) ? d.invitedBy : '';
  const invitedName = clean(d.invitedName, 120), note = clean(d.note, 2000, true);
  const drawing = clean(d.drawing, 3000, true), body = clean(d.body, 2000, true);
  const support = SUPPORT.includes(d.support) ? d.support : '';
  const sponsorRaw = Math.round(Number(d.sponsor) || 0);
  const sponsor = sponsorRaw >= 5 && sponsorRaw <= 1000 ? sponsorRaw : 0; // preset or own amount, €5 to €1,000
  const via = VIA.includes(String(d.via || '').toLowerCase()) ? String(d.via).toLowerCase() : '';
  if (!name || !phone || !invitedBy) throw publicError('Please fill in your name, phone, and who invited you.', 400);
  if (!drawing || !support) throw publicError('Please answer the two short questions about you.', 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw publicError('Please check your email address.', 400);
  if (d.terms !== true) throw publicError('Please confirm you have read the terms.', 400);

  const s = await status(env);
  if (!s.open) throw publicError('All twelve places are taken.', 409, { soldOut: true });

  const price = currentPrice(env);
  const fitCall = invitedBy === 'No invitation';

  const rec = await airtable(env, 'POST', '', {
    typecast: true,
    records: [{ fields: {
      'Name': name,
      'Email': email,
      'Phone': phone,
      'Invited by': invitedBy,
      'Invited by (name)': invitedBy === 'Someone else' ? invitedName : '',
      'Fit call needed': fitCall,
      'Price tier': price.tier,
      'Amount (EUR)': price.euros,
      "What's drawing you": drawing,
      'Support right now': support,
      'Body and movement': body,
      'Sponsor gift (EUR)': sponsor || null,
      'Came via link': via,
      'Anything we should know': note,
      'Agreed to terms': true,
      'Registered at': new Date().toISOString(),
      'Status': 'Pending payment'
    } }]
  });
  const recordId = rec.records[0].id;

  const site = env.SITE_URL.replace(/\/$/, '');
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('submit_type', 'book');
  form.set('locale', 'en');
  form.set('customer_email', email);
  form.set('client_reference_id', recordId);
  form.set('metadata[record_id]', recordId);
  form.set('metadata[event]', 'heart-of-a-man-2027');
  form.set('metadata[sponsor]', String(sponsor));
  form.set('payment_intent_data[description]', `${EVENT_NAME} · ${price.tier} · ${name}`);
  form.set('payment_intent_data[metadata][record_id]', recordId);
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'eur');
  form.set('line_items[0][price_data][unit_amount]', String(price.euros * 100));
  form.set('line_items[0][price_data][product_data][name]', 'The Heart of a Man · one place');
  form.set('line_items[0][price_data][product_data][description]', `Men's retreat weekend in Bonn, February 19–21, 2027 (${price.tier.toLowerCase()} price)`);
  if (sponsor) {
    form.set('line_items[1][quantity]', '1');
    form.set('line_items[1][price_data][currency]', 'eur');
    form.set('line_items[1][price_data][unit_amount]', String(sponsor * 100));
    form.set('line_items[1][price_data][product_data][name]', 'Help another man come');
    form.set('line_items[1][price_data][product_data][description]', 'Toward a place for a man who could not otherwise afford it');
  }
  form.set('success_url', `${site}/thanks.html?session_id={CHECKOUT_SESSION_ID}`);
  form.set('cancel_url', `${site}/#register`);
  form.set('expires_at', String(Math.floor(Date.now() / 1000) + 30 * 60));

  const session = await stripe(env, 'POST', '/v1/checkout/sessions', form);
  await airtable(env, 'PATCH', '', { typecast: true, records: [{ id: recordId, fields: { 'Stripe session': session.id } }] });
  return { url: session.url };
}

// ---------- Stripe webhook ----------

async function webhook(request, env) {
  const body = await request.text();
  const ok = await verifyStripe(body, request.headers.get('stripe-signature') || '', env.STRIPE_WEBHOOK_SECRET);
  if (!ok) return new Response('Bad signature', { status: 400 });

  const event = JSON.parse(body);
  const s = event.data && event.data.object;
  const recordId = s && s.metadata && s.metadata.record_id;
  if (!recordId || (s.metadata.event !== 'heart-of-a-man-2027')) return new Response('ignored', { status: 200 });

  const gift = Number(s.metadata.sponsor || 0);
  const placeAmount = s.amount_total != null ? (s.amount_total - gift * 100) / 100 : null;
  let fields = null;
  switch (event.type) {
    case 'checkout.session.completed':
      fields = s.payment_status === 'paid'
        ? { 'Status': 'Paid', 'Amount (EUR)': placeAmount, 'Payment reference': s.payment_intent || s.id }
        : { 'Status': 'Pending payment', 'Payment reference': s.payment_intent || s.id }; // SEPA: still clearing, place stays held
      break;
    case 'checkout.session.async_payment_succeeded':
      fields = { 'Status': 'Paid', 'Amount (EUR)': placeAmount, 'Payment reference': s.payment_intent || s.id };
      break;
    case 'checkout.session.async_payment_failed':
      fields = { 'Status': 'Payment failed' };
      break;
    case 'checkout.session.expired':
      fields = { 'Status': 'Abandoned' };
      break;
  }
  if (fields) await airtable(env, 'PATCH', '', { typecast: true, records: [{ id: recordId, fields }] });
  return new Response('ok', { status: 200 });
}

async function verifyStripe(payload, header, secret) {
  const parts = Object.fromEntries(header.split(',').map(kv => kv.split('=')).filter(p => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
  const sigs = header.split(',').map(s => s.trim()).filter(s => s.startsWith('v1=')).map(s => s.slice(3));
  const t = parts.t;
  if (!t || !sigs.length || !secret) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  return sigs.some(sig => timingSafeEqual(sig, hex));
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ---------- next-round interest ----------

async function interest(request, env) {
  let d;
  try { d = await request.json(); } catch { throw publicError('Please fill in the form again.', 400); }
  if (d.website) return { ok: true };
  const name = clean(d.name, 120), email = clean(d.email, 200).toLowerCase(), city = clean(d.city, 120);
  const via = VIA.includes(String(d.via || '').toLowerCase()) ? String(d.via).toLowerCase() : '';
  if (!name) throw publicError('Please tell us your name.', 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw publicError('Please check your email address.', 400);
  if (d.consent !== true) throw publicError('Please tick the box so we may write to you.', 400);
  await airtable(env, 'POST', '', { typecast: true, records: [{ fields: {
    'Name': name, 'Email': email, 'City': city, 'Came via link': via, 'Signed up at': new Date().toISOString()
  } }] }, env.INTEREST_TABLE);
  return { ok: true };
}

// ---------- thank-you page ----------

async function sessionInfo(url, env) {
  const id = url.searchParams.get('id') || '';
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) return { ok: false };
  const s = await stripe(env, 'GET', `/v1/checkout/sessions/${id}`);
  if (!s || !s.metadata || s.metadata.event !== 'heart-of-a-man-2027') return { ok: false };
  let fitCall = false;
  try {
    const r = await airtable(env, 'GET', `/${s.metadata.record_id}`);
    fitCall = !!(r.fields && r.fields['Fit call needed']);
  } catch {}
  const full = (s.customer_details && s.customer_details.name) || '';
  return { ok: true, firstName: full.split(' ')[0] || '', paymentStatus: s.payment_status, fitCall };
}

// ---------- helpers ----------

async function airtable(env, method, path, body, table) {
  const r = await fetch(`https://api.airtable.com/v0/${env.AIRTABLE_BASE}/${table || env.AIRTABLE_TABLE}${path}`, {
    method,
    headers: { 'authorization': `Bearer ${env.AIRTABLE_TOKEN}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Airtable ${r.status}: ${JSON.stringify(j)}`);
  return j;
}

async function stripe(env, method, path, form) {
  const r = await fetch(`https://api.stripe.com${path}`, {
    method,
    headers: { 'authorization': `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: form ? form.toString() : undefined
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Stripe ${r.status}: ${JSON.stringify(j.error || j)}`);
  return j;
}

function clean(v, max, multiline) {
  if (typeof v !== 'string') return '';
  let s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  if (!multiline) s = s.replace(/\s+/g, ' ');
  return s.trim().slice(0, max);
}

function publicError(message, status, extra) {
  const e = new Error(message); e.public = true; e.status = status; e.extra = extra; return e;
}

function cors(env, origin) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'vary': 'origin' };
  if (allowed.includes(origin)) h['access-control-allow-origin'] = origin;
  return h;
}

function json(obj, headers = {}, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
}
