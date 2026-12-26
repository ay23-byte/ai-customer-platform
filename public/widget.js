/*
 * ResolveAI embeddable chat widget.
 * Usage: <script src="https://YOUR-DEPLOY/widget.js" data-resolveai-key="rw_pub_..." async></script>
 * - Scoped public key only (no admin credentials, no service keys).
 * - Shadow-DOM UI so host-page CSS cannot break the widget (and vice versa).
 * - Streaming responses when the server supports SSE, JSON fallback otherwise.
 * - Conversation continuity via a visitor id in localStorage.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || script.getAttribute('data-resolveai-loaded') === '1') return;
  script.setAttribute('data-resolveai-loaded', '1');
  var publicKey = script.getAttribute('data-resolveai-key');
  if (!publicKey) { console.warn('[ResolveAI] Missing data-resolveai-key'); return; }
  var apiBase = (script.getAttribute('data-resolveai-api') || new URL(script.src).origin).replace(/\/$/, '');

  var visitorId = null;
  try {
    visitorId = localStorage.getItem('resolveai.visitor_id');
    if (!visitorId) {
      visitorId = (crypto.randomUUID ? crypto.randomUUID() : 'v-' + Date.now() + '-' + Math.random().toString(36).slice(2));
      localStorage.setItem('resolveai.visitor_id', visitorId);
    }
  } catch { visitorId = 'v-' + Date.now(); }
  var conversationId = null;
  try { conversationId = sessionStorage.getItem('resolveai.conversation_id'); } catch { conversationId = null; }
  function saveConversation() { try { if (conversationId) sessionStorage.setItem('resolveai.conversation_id', conversationId); } catch { /* storage unavailable */ } }

  var cfg = { bot_name: 'Support', welcome_message: 'Hi! How can I help you today?', primary_color: '#7c3aed', theme: 'auto', suggested_questions: [], show_sources: true, logo_url: null, launcher_position: 'bottom-right', enabled: true };
  var host = document.createElement('div');
  host.id = 'resolveai-widget-root';
  host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;';
  var shadow = host.attachShadow({ mode: 'open' });

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function mdLite(text) {
    // Escape first, then apply a tiny safe subset: bold, line breaks, links.
    var h = esc(text)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline">$1</a>');
    return h.replace(/\n/g, '<br>');
  }
  function isDark() {
    if (cfg.theme === 'dark') return true;
    if (cfg.theme === 'light') return false;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  var style = document.createElement('style');
  function renderStyle() {
    var dark = isDark();
    var primary = /^#[0-9a-f]{6}$/i.test(cfg.primary_color || '') ? cfg.primary_color : '#7c3aed';
    style.textContent =
      ':host{color-scheme:' + (dark ? 'dark' : 'light') + '}' +
      '.ra-bubble{width:56px;height:56px;border-radius:9999px;border:none;background:' + primary + ';color:#fff;font-size:24px;cursor:pointer;box-shadow:0 10px 25px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center}' +
      '.ra-panel{position:absolute;' + ((cfg.launcher_position === 'left' || cfg.launcher_position === 'bottom-left') ? 'left:0;' : 'right:0;') + 'bottom:72px;width:min(380px,calc(100vw - 40px));height:min(560px,calc(100vh - 120px));border-radius:20px;overflow:hidden;display:none;flex-direction:column;box-shadow:0 25px 60px rgba(0,0,0,.35);background:' + (dark ? '#111827' : '#ffffff') + ';color:' + (dark ? '#f9fafb' : '#111827') + '}' +
      '.ra-panel.open{display:flex}' +
      '.ra-head{background:' + primary + ';color:#fff;padding:14px 16px;display:flex;gap:10px;align-items:center}' +
      '.ra-head img{width:34px;height:34px;border-radius:9999px;object-fit:cover;background:#fff}' +
      '.ra-body{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;background:' + (dark ? '#0b1220' : '#f8fafc') + '}' +
      '.ra-msg{max-width:85%;padding:10px 12px;border-radius:16px;font-size:14px;line-height:1.5;white-space:pre-wrap;word-break:break-word}' +
      '.ra-msg.bot{background:' + (dark ? '#1f2937' : '#ffffff') + ';border:1px solid ' + (dark ? '#374151' : '#e5e7eb') + ';border-bottom-left-radius:4px;align-self:flex-start}' +
      '.ra-msg.user{background:' + primary + ';color:#fff;border-bottom-right-radius:4px;align-self:flex-end}' +
      '.ra-src{font-size:11px;opacity:.65;margin-top:6px;display:block}' +
      '.ra-chips{display:flex;gap:6px;flex-wrap:wrap;padding:0 14px 8px}' +
      '.ra-chip{font-size:12px;border:1px solid ' + (dark ? '#4b5563' : '#d1d5db') + ';border-radius:9999px;padding:6px 10px;background:transparent;color:inherit;cursor:pointer}' +
      '.ra-foot{display:flex;gap:8px;padding:12px;border-top:1px solid ' + (dark ? '#1f2937' : '#e5e7eb') + '}' +
      '.ra-input{flex:1;border-radius:9999px;border:1px solid ' + (dark ? '#374151' : '#d1d5db') + ';padding:10px 14px;font-size:14px;background:' + (dark ? '#111827' : '#fff') + ';color:inherit;outline:none}' +
      '.ra-send{border:none;border-radius:9999px;background:' + primary + ';color:#fff;width:42px;height:42px;cursor:pointer;font-size:16px}' +
      '.ra-human{border:none;background:transparent;color:' + primary + ';font-size:12px;font-weight:600;cursor:pointer;padding:0 14px 10px;text-align:left}' +
      '.ra-lead{display:flex;gap:8px;padding:10px 12px 0}' +
      '.ra-lead input{flex:1;min-width:0;border-radius:9999px;border:1px solid ' + (dark ? '#374151' : '#d1d5db') + ';padding:7px 12px;font-size:12px;background:' + (dark ? '#111827' : '#fff') + ';color:inherit;outline:none}';
  }

  var bubble = document.createElement('button');
  bubble.className = 'ra-bubble';
  bubble.setAttribute('aria-label', 'Open chat');
  bubble.textContent = '\uD83D\uDCAC';

  var panel = document.createElement('section');
  panel.className = 'ra-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Support chat');
  panel.innerHTML =
    '<div class="ra-head">' + (cfg.logo_url ? '<img alt="" src="">' : '') + '<div><div style="font-weight:700;font-size:15px" class="ra-name"></div><div style="font-size:12px;opacity:.85">Typically replies instantly</div></div></div>' +
    '<div class="ra-body" role="log" aria-live="polite"></div>' +
    '<div class="ra-chips"></div>' +
    '<div class="ra-lead"><input class="ra-lead-name" type="text" placeholder="Your name (optional)" aria-label="Your name (optional)" maxlength="200" autocomplete="name"><input class="ra-lead-email" type="email" placeholder="Email (optional)" aria-label="Email (optional)" maxlength="254" autocomplete="email"></div>' +
    '<button class="ra-human" type="button">Talk to a human instead</button>' +
    '<form class="ra-foot"><input class="ra-input" type="text" placeholder="Type your message\u2026" aria-label="Type your message" maxlength="4000"><button class="ra-send" type="submit" aria-label="Send">\u27A4</button></form>';

  shadow.appendChild(style);
  shadow.appendChild(panel);
  shadow.appendChild(bubble);
  document.body.appendChild(host);

  var bodyEl = panel.querySelector('.ra-body');
  var formEl = panel.querySelector('.ra-foot');
  var inputEl = panel.querySelector('.ra-input');
  var chipsEl = panel.querySelector('.ra-chips');
  var humanBtn = panel.querySelector('.ra-human');
  var nameEl = panel.querySelector('.ra-name');
  var leadNameEl = panel.querySelector('.ra-lead-name');
  var leadEmailEl = panel.querySelector('.ra-lead-email');
  var busy = false;
  // WG-02: optional identity, persisted locally and sent with chat turns so
  // the inbox shows who is writing (widget-chat already accepts it).
  try {
    leadNameEl.value = localStorage.getItem('resolveai.customer_name') || '';
    leadEmailEl.value = localStorage.getItem('resolveai.customer_email') || '';
  } catch { /* storage unavailable: identity stays per-session */ }
  function persistLead() {
    try {
      if (leadNameEl.value.trim()) localStorage.setItem('resolveai.customer_name', leadNameEl.value.trim());
      if (leadEmailEl.value.trim()) localStorage.setItem('resolveai.customer_email', leadEmailEl.value.trim());
    } catch { /* ignore */ }
  }
  leadNameEl.addEventListener('change', persistLead);
  leadEmailEl.addEventListener('change', persistLead);

  function addMsg(role, text, citations) {
    var div = document.createElement('div');
    div.className = 'ra-msg ' + role;
    div.innerHTML = mdLite(text);
    if (cfg.show_sources && citations && citations.length) {
      var titles = citations.map(function (c) { return c.title; }).filter(Boolean);
      if (titles.length) { var s = document.createElement('span'); s.className = 'ra-src'; s.textContent = 'Sources: ' + titles.join(' · '); div.appendChild(s); }
    }
    bodyEl.appendChild(div);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    return div;
  }

  function setChips() {
    chipsEl.innerHTML = '';
    (cfg.suggested_questions || []).slice(0, 4).forEach(function (q) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ra-chip'; b.textContent = q;
      b.onclick = function () { send(q); };
      chipsEl.appendChild(b);
    });
  }

  function applyConfig() {
    var leftSide = cfg.launcher_position === 'left' || cfg.launcher_position === 'bottom-left';
    host.style.left = leftSide ? '20px' : '';
    host.style.right = leftSide ? '' : '20px';
    host.style.bottom = '20px';
    // kill-switch: operator disabled the widget -> render nothing at all
    host.style.display = cfg.enabled === false ? 'none' : '';
    renderStyle();
    nameEl.textContent = cfg.bot_name;
    var img = panel.querySelector('.ra-head img');
    if (img && cfg.logo_url) { img.src = cfg.logo_url; }
    bubble.setAttribute('aria-label', 'Chat with ' + cfg.bot_name);
    setChips();
  }

  function setOpen(open) {
    panel.classList.toggle('open', open);
    bubble.setAttribute('aria-expanded', open ? 'true' : 'false');
    bubble.setAttribute('aria-label', open ? 'Close chat' : 'Chat with ' + cfg.bot_name);
    if (open) inputEl.focus();
  }
  bubble.setAttribute('aria-expanded', 'false');
  bubble.addEventListener('click', function () { setOpen(!panel.classList.contains('open')); });
  host.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && panel.classList.contains('open')) { setOpen(false); bubble.focus(); }
  });

  async function send(question, opts) {
    opts = opts || {};
    if (!question.trim() || busy) return;
    busy = true;
    addMsg('user', question);
    var botDiv = addMsg('bot', '\u2026');
    var accumulated = '';
    var renderBot = function () { botDiv.innerHTML = mdLite(accumulated || '\u2026'); bodyEl.scrollTop = bodyEl.scrollHeight; };
    try {
      var payload = {
        public_key: publicKey, question: question, visitor_id: visitorId,
        conversation_id: conversationId, stream: true,
        human_requested: !!opts.human,
      };
      if (leadNameEl.value.trim()) payload.customer_name = leadNameEl.value.trim().slice(0, 200);
      if (leadEmailEl.value.trim()) payload.customer_email = leadEmailEl.value.trim().slice(0, 254);
      var res = await fetch(apiBase + '/api/widget-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(payload),
      });
      var ctype = res.headers.get('content-type') || '';
      if (ctype.indexOf('text/event-stream') >= 0 && res.body) {
        var reader = res.body.getReader();
        var decoder = new TextDecoder();
        var buf = '';
        var donePayload = null;
        for (;;) {
          var chunk = await reader.read();
          if (chunk.done) break;
          buf += decoder.decode(chunk.value, { stream: true });
          var idx;
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            var block = buf.slice(0, idx); buf = buf.slice(idx + 2);
            var line = block.split('\n').filter(function (l) { return l.indexOf('data:') === 0; }).map(function (l) { return l.slice(5).trim(); }).join('\n');
            if (!line || line === '[DONE]') continue;
            var ev = null;
            try { ev = JSON.parse(line); } catch { continue; }
            if (ev.type === 'delta') { accumulated += ev.text; renderBot(); }
            else if (ev.type === 'done') { donePayload = ev; if (ev.answer && !accumulated) accumulated = ev.answer; }
            else if (ev.type === 'error') { throw new Error(ev.error && ev.error.message ? ev.error.message : 'Chat failed'); }
          }
          if (donePayload && donePayload.conversation_id) { conversationId = donePayload.conversation_id; saveConversation(); }
        }
        if (!donePayload) {
          // Stream ended without a done payload (ST-02): the partial text
          // was never confirmed complete — replace it, never present it
          // as the final answer.
          throw new Error('this response was interrupted before it finished. Please ask again.');
        }
        if (donePayload) {
          if (donePayload.answer) accumulated = donePayload.answer;
          if (donePayload.conversation_id) { conversationId = donePayload.conversation_id; saveConversation(); }
          botDiv.innerHTML = mdLite(accumulated);
          if (cfg.show_sources && donePayload.citations && donePayload.citations.length) {
            var titles = donePayload.citations.map(function (c) { return c.title; }).filter(Boolean);
            if (titles.length) { var s = document.createElement('span'); s.className = 'ra-src'; s.textContent = 'Sources: ' + titles.join(' · '); botDiv.appendChild(s); }
          }
          bodyEl.scrollTop = bodyEl.scrollHeight;
        }
      } else {
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error((data.error && data.error.message) || ('Chat failed (' + res.status + ')'));
        if (data.conversation_id) { conversationId = data.conversation_id; saveConversation(); }
        botDiv.innerHTML = mdLite(data.answer || '');
        if (cfg.show_sources && data.citations && data.citations.length) {
          var t2 = data.citations.map(function (c) { return c.title; }).filter(Boolean);
          if (t2.length) { var s2 = document.createElement('span'); s2.className = 'ra-src'; s2.textContent = 'Sources: ' + t2.join(' · '); botDiv.appendChild(s2); }
        }
      }
    } catch (e) {
      botDiv.innerHTML = mdLite('Sorry — ' + (e.message || 'something went wrong') + ' Your message is still in the box — press send to retry, or ask for a human below.');
      return false;
    } finally { busy = false; }
    return true;
  }

  formEl.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = inputEl.value;
    // WG-03: only clear the draft once the turn is confirmed sent.
    send(v).then(function (ok) { if (ok && inputEl.value === v) inputEl.value = ''; });
  });
  humanBtn.addEventListener('click', function () { send('I would like to talk to a human support agent', { human: true }); });

  // Load public config (no credentials involved).
  fetch(apiBase + '/api/widget?key=' + encodeURIComponent(publicKey))
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (d && d.public_key) cfg = Object.assign(cfg, d);
      applyConfig();
      if (cfg.enabled !== false) addMsg('bot', cfg.welcome_message || 'Hi! How can I help you today?');
    })
    .catch(function () {
      applyConfig();
      addMsg('bot', 'Chat is unavailable right now. Please contact us through the site\'s usual channels.');
    });
  applyConfig();
})();
