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
  var sponsorSel = document.getElementById('sponsor');
  var sponsorOther = document.getElementById('sponsorOther');
  var sponsorOtherWrap = document.getElementById('sponsorOtherWrap');
  function giftAmount() {
    if (!sponsorSel) return 0;
    if (sponsorSel.value === 'other') {
      var v = Math.round(Number(sponsorOther.value));
      return isFinite(v) && v > 0 ? Math.min(v, 1000) : 0;
    }
    return Number(sponsorSel.value) || 0;
  }
  function setPriceLabel(p) { btn.textContent = 'Register and pay €' + (p + giftAmount()); }
  setPriceLabel(price);
  if (sponsorSel) sponsorSel.addEventListener('change', function () {
    sponsorOtherWrap.hidden = sponsorSel.value !== 'other';
    if (!sponsorOtherWrap.hidden) sponsorOther.focus();
    setPriceLabel(price);
  });
  if (sponsorOther) sponsorOther.addEventListener('input', function () { setPriceLabel(price); });

  // Early bird: count down in the last three weeks, then show the regular price only.
  var daysLeft = Math.ceil((EARLY_BIRD_END - Date.now()) / 86400000);
  if (daysLeft > 0 && daysLeft <= 21) {
    var ebText = daysLeft === 1 ? 'Early bird ends tomorrow night.' : 'Early bird ends in ' + daysLeft + ' days.';
    document.querySelectorAll('[data-earlybird]').forEach(function (el) { el.textContent = ebText; el.hidden = false; });
  } else if (daysLeft <= 0) {
    document.querySelectorAll('[data-price-line]').forEach(function (el) { el.textContent = '€450'; });
  }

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
      sponsor: giftAmount(),
      via: VIA[via] ? via : '',
      terms: form.terms.checked,
      website: form.website.value
    };
    if (!d.name || !d.email || !d.phone || !d.invitedBy) { say('Please fill in your name, email, phone, and who invited you.', true); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) { say('Please check your email address.', true); return; }
    if (!d.drawing || !d.support) { say('Please answer the two short questions about you.', true); return; }
    if (sponsorSel && sponsorSel.value === 'other' && d.sponsor > 0 && d.sponsor < 5) { say('Please enter at least €5, or choose "Not this time".', true); return; }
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

  // "Tell me about the next one" form
  var iform = document.getElementById('interest');
  if (iform) {
    var imsg = document.getElementById('imsg'), ibtn = document.getElementById('isubmit');
    iform.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = { name: iform.name.value.trim(), email: iform.email.value.trim(), city: iform.city.value.trim(),
                consent: iform.consent.checked, website: iform.website.value, via: VIA[via] ? via : '' };
      function isay(t, err) { imsg.textContent = t; imsg.className = 'form-msg' + (err ? ' err' : ''); }
      if (!d.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) { isay('Please fill in your name and a valid email.', true); return; }
      if (!d.consent) { isay('Please tick the box so we may write to you.', true); return; }
      ibtn.disabled = true; isay('Sending…');
      fetch(API_BASE + '/api/interest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (res.ok) { iform.reset(); isay("Thank you. We'll write to you when the next one is planned."); ibtn.disabled = false; return; }
          ibtn.disabled = false; isay((res.j && res.j.error) || 'Something went wrong. Please try again.', true);
        })
        .catch(function () { ibtn.disabled = false; isay('We could not reach the server. Please try again in a minute.', true); });
    });
  }

  // Sanctuary player
  var audio = document.getElementById('chant'), player = document.querySelector('.player');
  if (audio && player) {
    var scrub = document.getElementById('scrub'), tCur = document.getElementById('tCur'), tDur = document.getElementById('tDur');
    var fmt = function (t) { if (!isFinite(t) || t < 0) t = 0; var m = Math.floor(t / 60), s2 = Math.floor(t % 60); return m + ':' + (s2 < 10 ? '0' : '') + s2; };
    document.getElementById('playBtn').addEventListener('click', function () {
      if (audio.paused) { Promise.resolve(audio.play()).then(function () { player.classList.add('playing'); }).catch(function () { player.classList.remove('playing'); }); }
      else { audio.pause(); player.classList.remove('playing'); }
    });
    audio.addEventListener('ended', function () { player.classList.remove('playing'); scrub.value = 0; tCur.textContent = '0:00'; });
    audio.addEventListener('timeupdate', function () { tCur.textContent = fmt(audio.currentTime); if (audio.duration) scrub.value = Math.round(audio.currentTime / audio.duration * 1000); });
    audio.addEventListener('loadedmetadata', function () { tDur.textContent = fmt(audio.duration); });
    scrub.addEventListener('input', function () { if (audio.duration) audio.currentTime = scrub.value / 1000 * audio.duration; });
  }
})();
