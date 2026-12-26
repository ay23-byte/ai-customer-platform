# ResolveAI User Guide

Everything below is live functionality backed by your workspace data — no
sample numbers. (The **Demo Workspace** page is the one exception: it is
clearly labelled synthetic data for evaluation and never touches your real
workspace.)

## Getting around

- **Sidebar** (left): Dashboard, AI Agents, Knowledge Base, Playground,
  Inbox & Escalations, Tickets, Analytics, Team Management, Widget
  Settings, Integrations, Billing & Usage, Bot Settings, Profile &
  Security, Demo Workspace. On desktop the sidebar collapses to an icon
  rail (button at the bottom; your choice is remembered). On mobile use
  the ☰ button for the drawer.
- **URLs are shareable**: every page and focused record has a URL
  (e.g. `?view=inbox&conv=…`). Back/Forward and reload work everywhere.
- **Search** (top, or `Ctrl+K`): searches conversations, knowledge,
  tickets and invoices in *this* workspace. Arrow keys + Enter to jump;
  Esc to close.
- **🔔 Notifications**: escalated conversations and open tickets that
  need attention. Click one to open that exact record.
- **Account menu** (avatar, top-right): your identity, workspace + role,
  Profile & Security, Notification preferences, Billing, Sign out.

## Dashboard

Greeting, period selector (7/30/90 days), and real metrics: conversations,
AI-resolved, escalations, open tickets, average first response, resolution
rate, CSAT (only once visitors rate — otherwise it honestly says no ratings
yet), knowledge sources/chunks. Charts have hover details and a
"data as a table" toggle. Recent conversations open directly in the Inbox.
The **Getting started / Quick actions** cards link to the real flows.

## Inbox & Escalations

- Filter by status chips, search, priority, channel, assignee; sort by
  recent/newest/oldest; paginate at the bottom.
- Click a conversation: thread on the left/center, customer details +
  assignment + priority + linked tickets on the right. On mobile it's
  list → conversation → details.
- **Reply**: type and press Enter (Shift+Enter = new line). If sending
  fails, you'll see an error and **your text stays put** with a Retry
  button — nothing is marked sent unless the server confirmed it.
- AI messages show groundedness and source citations (click a citation to
  open that knowledge source). Escalated conversations are badged.

## Tickets

- **New ticket**: title (required), description, status (Open → Pending →
  In progress → Resolved → Closed), priority, assignee, optional linked
  conversation ID.
- Click a ticket for details: rename, status/priority/assignee changes,
  **internal notes** (staff-only; your note text is preserved if saving
  fails), and "Open linked conversation".
- Deleting a ticket needs confirmation and the workspace-owner permission;
  the server enforces this and errors are shown, not hidden.

## AI Agents (Team Management → AI Agents)

Create/edit agents: name, job title, system instructions, welcome and
fallback messages, tone, language, escalation threshold (how grounded an
answer must be before a human takes over), AI provider/model (leave
"Server default" unless your operator configured alternatives — credentials
never live in the browser), and status (online/away/offline). The ▶ button
opens the Playground to test. Delete asks for confirmation.

## Knowledge Base

- **Add source**: paste text, FAQ, a website URL, or drag & drop a file
  (PDF/DOCX/TXT/MD/CSV, max 10MB) — invalid files are rejected with a
  message before upload; the server re-checks.
- If identical content already exists you'll get a "duplicate" message
  with a jump-link to the existing source; your form stays open.
- Badges tell the truth: **Live/Paused**, **Embedded · ready**,
  **Keyword-only retrieval** (no embedding provider configured),
  **Processing…**, or **Indexing failed** (with the error text).
- Edit/Retrain, Re-index, Pause/Activate, Preview, Delete (confirmed).
  Chunk counts, AI-use counts and dates are shown per source.

## Playground

Pick an agent (or workspace default), ask questions as a customer would.
Answers stream in with citations and a groundedness score (a retrieval
heuristic — not an accuracy promise). Error bubbles classify the problem
(provider not configured, usage limit, network) with **Retry**; **Stop**
cancels an in-flight answer. Escalations explain why (no matching
knowledge vs low groundedness) and link to the created ticket/conversation.
Copy any answer with the Copy button. `New session` resets the thread.

## Widget Settings

- Edit bot name, welcome message, primary color, theme (auto/light/dark),
  logo URL (https), suggested questions (max 6), allowed domains
  (strongly recommended — empty means any site), launcher position
  (bottom-right/bottom-left), and the **enabled kill-switch**.
- The **live preview** mirrors exactly what visitors get; toggle
  desktop/mobile frames. It doesn't send messages — test live answers in
  the Playground.
- **Save**, or **Reset to defaults**. Copy the install snippet, paste it
  before `</body>` on your site. **Rotate key** invalidates old embeds
  immediately (you'll be warned first).

## Analytics

Period selector (7/30/90), KPIs (AI messages, escalations, tokens,
estimated cost, first response, groundedness, resolution rate), daily
volume chart with data table, all-time status breakdown, channel
distribution, and recent escalations (click to open in Inbox).
**Export CSV** downloads the daily series. CSAT appears only after real
ratings exist.

## Integrations

Grouped by truthful state: **Available & verified** (website widget,
REST API, webhooks), **Not configured** (email — needs operator SMTP),
**Not implemented** (Shopify/WordPress/WooCommerce/Slack/WhatsApp —
planned Phase 05 connectors). Create REST API keys and outbound webhooks
below; secrets are shown **once** with a copy button — save them
immediately. Webhook **Ping** reports the real HTTP status from your
endpoint.

## Team Management

Invite by email + role (the one-time token is shown because email delivery
depends on server SMTP — the page says so plainly). Change roles, remove
members, cancel pending invites, transfer ownership (owner only, audited),
or leave the workspace — all behind confirmation dialogs. Your own role
can't be changed by yourself.

## Billing & Usage

Current plan/status, AI-message allowance vs usage with remaining count,
plan cards, and read-only invoice history (synced only from verified
payment-provider webhooks — this page never invents billing data). If
payments aren't configured on this server, checkout buttons explain that
instead of pretending. Portal/checkout are hosted by the payment provider.

## Bot Settings & Profile

- **Bot Settings**: workspace-wide bot name, welcome/fallback messages,
  tone, working-hours label, escalation threshold — with a live preview.
  Save failures are shown as failures (your edits are not applied).
  Workspace archive/delete live here too; deletion requires typing the
  workspace name.
- **Profile & Security**: display name, avatar URL, notification
  preferences (email notifications, weekly digest — stored on your
  profile), password change, sign out, JSON data export (owner/admin),
  and account deletion (email-typed confirmation).

## Demo Workspace

Synthetic sample conversations/tickets/knowledge for evaluation only.
Nothing there is connected to your workspace or saved anywhere.
