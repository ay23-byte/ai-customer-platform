# Website Widget Installation Guide (Phase 05)

The embeddable chat widget (`public/widget.js`) talks to your deployment
with a **scoped public key** — safe to publish in page HTML. It grants no
admin access: the server resolves the key to one workspace+agent, checks
the request Origin against the widget's domain allowlist, and
rate-limits per widget+IP.

## Install (any site)

1. Dashboard → Integrations (or the widget settings) → copy the widget
   public key (`rw_pub_…`).
2. Add before `</body>`:

```html
<script src="https://YOUR-DEPLOY/widget.js"
        data-resolveai-key="rw_pub_…"
        async></script>
```

Optional attributes: `data-resolveai-api="https://YOUR-DEPLOY"` when the
script is served from a different origin than the API.

## Install (WordPress)

Use the bundled plugin (`integrations/wordpress/resolveai-widget.php`):
upload as a plugin, activate, then **Settings → ResolveAI Chat** — set
the public key and optionally the API base URL. A `[resolveai_chat]`
shortcode embeds it inline. See `integrations/wordpress/README.md`.
(No WordPress credentials are ever sent to ResolveAI for the widget; the
separate content-sync connector uses an Application Password only for
reading posts into knowledge.)

## Configuration (dashboard widget settings)

| Setting | Effect |
|---|---|
| **Enabled (kill-switch)** | When off, the widget renders nothing at all (`enabled: false` in public config; the embed honors it immediately) |
| **Launcher position** | `right` (default) or `left` corner |
| **Allowed domains** | Origin allowlist enforced server-side on config + chat (subdomains included). Empty = unrestricted (documented risk; still rate-limited) |
| Branding | Bot name, logo, primary color, theme (light/dark/auto) |
| Welcome message | First bot bubble |
| Suggested questions | Clickable starter chips (max 4 shown) |
| Show sources | Citation titles appended to answers |

Public config is served at `GET /api/widget?key=rw_pub_…` (rate-limited,
origin-checked) and includes `enabled` and `launcher_position` — the
embed applies both without a page reload trick.

## Visitor identity & continuity

- A random `visitor_id` persists in `localStorage`; continuing a
  conversation requires the same visitor id (a stolen conversation id
  alone is not enough).
- Optional **name/email** fields render above the message box. They
  persist locally and are sent as `customer_name` / `customer_email` with
  chat turns so the inbox shows who is writing. Leaving them blank sends
  nothing (server defaults to “Website Visitor”).
- Draft text is preserved if a send fails (press send again to retry);
  `Escape` closes the panel; the launcher exposes `aria-expanded`.

## Behavior notes

- Responses stream (SSE) with verified citations; an interrupted stream
  is shown as an error, never as a partial “final” answer.
- “Talk to a human” sets `human_requested`, escalating to a ticket +
  human queue state.
- The widget is Shadow-DOM isolated: host CSS cannot break it and its CSS
  cannot leak out.
- Human-request keywords and tone come from the bound AI agent settings.

## Troubleshooting

| Symptom | Check |
|---|---|
| Widget invisible | Kill-switch off, or wrong public key (404 in network tab) |
| 403 `domain_not_allowed` | Add your site domain to Allowed domains |
| Chat works, no lead name/email | Fields are optional-prefilled from localStorage; ensure JS storage isn't blocked |
| Position wrong | Settings → Launcher position; hard-refresh (config is fetched per load) |
