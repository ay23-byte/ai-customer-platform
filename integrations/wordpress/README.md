# ResolveAI WordPress integration

Two pieces, both optional and independent:

1. **Chat widget plugin** (`resolveai-widget.php`) — embeds the ResolveAI
   chat widget on any WordPress page. Install by zipping the file as a
   plugin (WP Admin → Plugins → Add New → Upload), activate, then set
   **Settings → ResolveAI Chat**: the workspace public key
   (`rw_pub_…`, from the ResolveAI dashboard → Integrations → Website
   widget) and optionally your ResolveAI API base URL. A `[resolveai_chat]`
   shortcode is available too. The browser only ever sees the scoped public
   key — never WordPress credentials or service keys.
2. **Content sync connector** — in the ResolveAI dashboard connect
   WordPress with an Application Password (Users → Profile → Application
   Passwords) for a read-only user. Published posts are synced into the
   knowledge base via the WP REST API (`/wp-json/wp/v2/posts`), so the AI
   agent can answer from your site content. Syncs are versioned: a failed
   re-sync never removes previously valid knowledge.

Live verification requires a reachable WordPress site you control — the
connector logic is covered by fixture tests in this repo; nothing here
pretends a live site was verified.
