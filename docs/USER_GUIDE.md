# ResolveAI — User Guide

## Getting started

1. **Create an account** (Register tab) — verify your email if your project
   requires it, or continue with Google where enabled.
2. **Create a workspace** in onboarding: name your business. You become its
   owner; a free-trial plan (100 AI messages) is attached automatically.
3. **Create an AI agent** — name it and (optionally) set provider/model/tone
   in Bot Settings. The AI provider key itself is configured by your
   deployment admin, never in the browser.
4. **Add knowledge** (Knowledge → Add source): paste text, add a FAQ, upload
   PDF/DOCX/TXT/MD/CSV (≤10 MB), or give a public https page URL. Sources are
   chunked and indexed; the AI answers **only** from them.
5. **Test** in Chatbot Playground: ask questions from your knowledge (expect
   cited, grounded answers) and something outside it (expect escalation).
6. **Customize + embed** (Widget): bot name, welcome message, color, theme,
   logo, suggested questions, allowed domains. Copy the install snippet onto
   your site before `</body>`.
7. **Subscribe** (Billing) when you outgrow the trial: hosted checkout, then
   manage/cancel anytime in the billing portal.

## Day-to-day

- **Inbox** — every conversation (widget, playground, manual). Reply as staff,
  assign to a team member, escalate, resolve. Customer-visible replies are the
  ones you send here.
- **Tickets** — the human queue created automatically on escalation (or by AI
  when it cannot ground an answer, or when a customer asks for a human).
  Change status/priority/assignee and add internal notes (staff-only).
- **Team** — invite members by email (choose owner/admin/agent/analyst/viewer),
  change roles, remove members. The last owner can never be demoted/removed.
  Invite tokens are shown once in the dashboard if email delivery isn't
  configured; share them with the invitee, who accepts while signed in with
  the invited email.
- **Analytics** — resolution rate, groundedness, CSAT, first-response time,
  channel mix, most-used knowledge, token usage and estimated AI cost for the
  current period; CSV export available.
- **Bot Settings** — name, welcome/fallback messages, tone, working-hours
  label, and the groundedness escalation threshold (lower = AI answers more,
  higher = humans sooner).
- **Integrations** — website widget and REST API keys / outbound webhooks are
  ready; other adapters show exactly which credentials are missing.
- **Profile & Security** — change password, export all workspace data (JSON),
  delete your account.

## Roles at a glance

| | Owner | Admin | Agent | Analyst | Viewer |
|---|---|---|---|---|---|
| Reply to customers | ✓ | ✓ | ✓ | – | – |
| Tickets | ✓ | ✓ | ✓ | read | – |
| Knowledge/agents/settings | ✓ | ✓ | read | read | read |
| Analytics | ✓ | ✓ | – | ✓ | – |
| Billing | ✓ | read | – | – | – |
| Members, widget, integrations | ✓ | ✓ | – | – | – |
| Delete workspace / export | ✓ | export only | – | – | – |

## Troubleshooting

- *"AI provider is not configured"* — your deployment admin must set an AI
  provider key (see DEPLOYMENT_GUIDE). ResolveAI never fakes answers.
- *AI escalates everything* — add more/better knowledge, check sources are
  "Live", or lower the groundedness threshold in Bot Settings.
- *Widget doesn't load on our site* — check the domain is in Widget →
  Allowed domains, the snippet key matches the current one (keys can rotate),
  and the site is https.
- *Checkout succeeded but plan didn't change* — wait a few seconds for the
  payment webhook, then refresh Billing; if it persists, contact support with
  your checkout session id (plan state never updates from the browser alone).
- *Usage limit reached* — upgrade the plan (Billing) or wait for the next
  period; AI answers pause rather than silently overcharging.
