// Registration form for The Heart of a Man.
// It sends the form to the small Cloudflare worker in /worker, which saves the row in Airtable
// and opens a Stripe checkout. Change API_BASE if the worker lives at a different address.
(function () {
  // Give the floating top bar a thin line once the page is scrolled.
  var bar = document.querySelector('.topbar');
  if (bar) { var onScroll = function () { bar.classList.toggle('scrolled', window.scrollY > 8); }; window.addEventListener('scroll', onScroll, { passive: true }); onScroll(); }

  var API_BASE = 'https://heart-of-a-man.agapic.workers.dev';

  var form = document.getElementById('reg');
  var btn = document.getElementById('submit');
  var msg = document.getElementById('msg');
  var invitedBy = document.getElementById('invitedBy');
  var invitedNameWrap = document.getElementById('invitedNameWrap');
  var callNote = document.getElementById('callNote');
  var soldout = document.getElementById('soldout');
  if (!form) return;

  // Early bird runs until the end of January 15, 2027, Berlin time. The worker decides the real price.
  var EARLY_BIRD_END = Date.parse('2027-01-16T00:00:00+01:00');
  var price = Date.now() < EARLY_BIRD_END ? 380 : 450;
  function setPriceLabel(p) { btn.textContent = 'Register and pay €' + p; }
  setPriceLabel(price);

  // Show "only X places left" once four or fewer remain.
  function showPlacesLeft(n) {
    var text = n === 1 ? 'Only 1 place left.' : 'Only ' + n + ' places left.';
    document.querySelectorAll('[data-places]').forEach(function (el) { el.textContent = text; el.hidden = false; });
  }

  fetch(API_BASE + '/api/status').then(function (r) { return r.json(); }).then(function (s) {
    if (s && typeof s.price === 'number') { price = s.price; setPriceLabel(price); }
    if (s && s.open === false) { form.hidden = true; soldout.hidden = false; return; }
    if (s && typeof s.placesLeft === 'number' && s.placesLeft > 0 && s.placesLeft <= 4) showPlacesLeft(s.placesLeft);
  }).catch(function () { /* keep the form usable if the status check fails */ });

  // Personal links: ?via=nathan, ?via=james or ?via=gabriel fills in "Who invited you?".
  var via = (new URLSearchParams(location.search).get('via') || '').toLowerCase();
  var VIA = { nathan: 'Nathan', james: 'James', gabriel: 'Gabriel' };
  if (VIA[via]) invitedBy.value = VIA[via];

  invitedBy.addEventListener('change', function () {
    invitedNameWrap.hidden = invitedBy.value !== 'Someone else';
    callNote.hidden = invitedBy.value !== 'No invitation';
  });

  function say(text, isError) {
    msg.textContent = text;
    msg.className = 'form-msg' + (isError ? ' err' : '');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var d = {
      name: form.name.value.trim(),
      email: form.email.value.trim(),
      phone: form.phone.value.trim(),
      invitedBy: invitedBy.value,
      invitedName: form.invitedName.value.trim(),
      note: form.note.value.trim(),
      drawing: form.drawing.value.trim(),
      support: form.support.value,
      body: form.body.value.trim(),
      terms: form.terms.checked,
      website: form.website.value
    };
    if (!d.name || !d.email || !d.phone || !d.invitedBy) { say('Please fill in your name, email, phone, and who invited you.', true); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) { say('Please check your email address.', true); return; }
    if (!d.drawing || !d.support) { say('Please answer the two short questions about you.', true); return; }
    if (!d.terms) { say('Please tick the box to confirm you have read the terms.', true); return; }

    btn.disabled = true;
    say('Taking you to the payment page…');
    fetch(API_BASE + '/api/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(d)
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (res.ok && res.j.url) { window.location.href = res.j.url; return; }
        if (res.j && res.j.soldOut) { form.hidden = true; soldout.hidden = false; return; }
        btn.disabled = false;
        say((res.j && res.j.error) || 'Something went wrong. Please try again, or write to nathanvanderpoolphd@gmail.com.', true);
      })
      .catch(function () {
        btn.disabled = false;
        say('We could not reach the registration server. Please try again in a minute, or write to nathanvanderpoolphd@gmail.com.', true);
      });
  });
})();
