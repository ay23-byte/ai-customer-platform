/* ResolveAI marketing site behaviour — plain script, no dependencies. */
(function () {
  'use strict';

  /* Point Login / Register / trial buttons at the deployed application.
     Default "/" works when the marketing site and app share a domain
     (the app's login screen is its root gate). If the app lives elsewhere,
     change this one value — see marketing/README.md. */
  var APP_URL = '/';
  document.querySelectorAll('[data-app-link]').forEach(function (el) {
    el.setAttribute('href', APP_URL);
  });

  /* Mobile navigation */
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.querySelector('.main-nav');
  var headerInner = document.querySelector('.site-header .container');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      headerInner.classList.toggle('nav-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () {
        nav.classList.remove('open');
        headerInner.classList.remove('nav-open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  /* Scroll reveal (disabled under prefers-reduced-motion via CSS) */
  var revealEls = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && revealEls.length) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
      });
    }, { threshold: 0.12 });
    revealEls.forEach(function (el) { io.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add('in'); });
  }

  /* ---------- Interactive sample-data demo ----------
     Clearly labelled demonstration: pre-written sample answers matched by
     keyword. NOT connected to a live AI model or backend. */
  var SAMPLE_BOTS = {
    store: {
      name: 'Nimbus Outfitters', initials: 'NO', tagline: 'Sample e-commerce store',
      greeting: 'Hi! I\'m the Nimbus Outfitters sample assistant. Ask me about refunds, shipping or exchanges.',
      chips: ['What is your refund policy?', 'How long does shipping take?', 'Can I exchange a size?'],
      answers: [
        { keys: ['refund', 'return'], text: 'You can return unused items within 30 days with your receipt for a full refund. Sample answer — in the real product this text comes from your uploaded policy document.', cite: 'Sample source: Returns & exchanges policy' },
        { keys: ['ship', 'delivery', 'long'], text: 'Sample orders ship within 2 business days and typically arrive in 3–5 business days. (Sample data for demonstration.)', cite: 'Sample source: Shipping information' },
        { keys: ['exchange', 'size', 'swap'], text: 'Yes — size exchanges are free within 30 days. Start one from your orders page and we\'ll email you a prepaid label. (Sample data.)', cite: 'Sample source: Returns & exchanges policy' },
      ],
      fallback: 'That\'s outside my sample knowledge, so in the real product I would escalate this conversation to a human agent with the full context attached. (Sample behaviour.)',
    },
    saas: {
      name: 'FlowDesk Support', initials: 'FD', tagline: 'Sample SaaS product',
      greeting: 'Hello! I\'m the FlowDesk sample assistant. Ask me about password resets, billing seats or SSO.',
      chips: ['How do I reset my password?', 'Do you support SSO?', 'How are seats billed?'],
      answers: [
        { keys: ['password', 'reset', 'locked'], text: 'Use "Forgot password" on the sign-in page — we\'ll email you a secure reset link valid for 30 minutes. (Sample data for demonstration.)', cite: 'Sample source: Account access guide' },
        { keys: ['sso', 'saml', 'okta'], text: 'SSO with SAML and Google Workspace is available on the Professional plan and above. (Sample data.)', cite: 'Sample source: Security & integrations' },
        { keys: ['seat', 'bill', 'price', 'cost', 'plan'], text: 'Seats are billed per active member, prorated monthly. You can add seats any time from Billing settings. (Sample data.)', cite: 'Sample source: Billing FAQ' },
      ],
      fallback: 'I don\'t have a sample answer for that, so in the real product I would open a ticket for the support team and keep this conversation attached. (Sample behaviour.)',
    },
  };

  var messagesEl = document.getElementById('demo-messages');
  var form = document.getElementById('demo-form');
  var input = document.getElementById('demo-input');
  var chipsEl = document.getElementById('demo-chips');
  var currentBot = 'store';

  function addBubble(text, who, cite) {
    var div = document.createElement('div');
    div.className = 'bubble ' + who;
    div.textContent = text;
    if (cite) {
      var c = document.createElement('span');
      c.className = 'cite';
      c.textContent = cite;
      div.appendChild(c);
    }
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return div;
  }

  function answerFor(q) {
    var bot = SAMPLE_BOTS[currentBot];
    var lower = q.toLowerCase();
    for (var i = 0; i < bot.answers.length; i++) {
      var a = bot.answers[i];
      if (a.keys.some(function (k) { return lower.includes(k); })) return a;
    }
    return { text: bot.fallback, cite: 'Sample behaviour: human escalation' };
  }

  function ask(question) {
    var q = question.trim();
    if (!q) return;
    addBubble(q, 'user');
    var typing = addBubble('', 'bot');
    typing.innerHTML = '<span class="typing" aria-label="Assistant is typing"><i></i><i></i><i></i></span>';
    var wait = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 60 : 700;
    window.setTimeout(function () {
      var a = answerFor(q);
      typing.remove();
      addBubble(a.text, 'bot', a.cite);
    }, wait);
  }

  function resetDemo(key) {
    currentBot = key;
    var bot = SAMPLE_BOTS[key];
    document.getElementById('demo-bot-name').textContent = bot.name;
    document.getElementById('demo-bot-tagline').textContent = bot.tagline;
    document.getElementById('demo-bot-initials').textContent = bot.initials;
    messagesEl.innerHTML = '';
    addBubble(bot.greeting, 'bot');
    chipsEl.innerHTML = '';
    bot.chips.forEach(function (chip) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = chip;
      b.addEventListener('click', function () { ask(chip); });
      chipsEl.appendChild(b);
    });
    document.querySelectorAll('.demo-tab').forEach(function (t) {
      t.setAttribute('aria-selected', t.dataset.bot === key ? 'true' : 'false');
    });
  }

  if (form && messagesEl) {
    document.querySelectorAll('.demo-tab').forEach(function (t) {
      t.addEventListener('click', function () { resetDemo(t.dataset.bot); });
    });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      ask(input.value);
      input.value = '';
      input.focus();
    });
    resetDemo('store');
  }

  /* Contact form: composes a pre-filled email (no backend on static hosting). */
  var contactForm = document.getElementById('contact-form');
  if (contactForm) {
    contactForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var name = document.getElementById('contact-name').value.trim();
      var email = document.getElementById('contact-email').value.trim();
      var msg = document.getElementById('contact-message').value.trim();
      var subject = encodeURIComponent('ResolveAI enquiry from ' + (name || 'website'));
      var body = encodeURIComponent(msg + '\n\n— ' + name + ' <' + email + '>');
      window.location.href = 'mailto:hello@example.com?subject=' + subject + '&body=' + body;
      document.getElementById('contact-status').textContent =
        'Your email app should open with the message pre-filled. If it doesn\'t, write to the address in the footer.';
    });
  }

  document.getElementById('year').textContent = String(new Date().getFullYear());
})();
