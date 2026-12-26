# Product Demonstration Video — Production Package (Phase 08.14)

**Status: video generation PENDING** (no browser/screen-recording capability
in the authoring sandbox). This package is shoot-ready: script, shot list,
captions, narration draft, editing timeline and recording instructions.
Nothing below may be recorded until the functionality shown is executed
for real (seeded demo or staging); simulated-data moments are labelled.

- **Runtime target:** 90–150 seconds
- **Format:** 1920×1080, 30fps, captioned (burned-in + SRT sidecar)
- **Prereqs:** disposable staging (or local) instance with
  `supabase/demo/seed-demo.sql` applied; demo owner signed in; widget
  snippet pasted on a local test page; browser at 1440×900+.

## Shot list & script (≈2:00)

| # | Time | Visual | Narration / on-screen text |
|---|---|---|---|
| 1 | 0:00–0:08 | Title card: ResolveAI logo, "AI support, grounded in your knowledge" | "Meet ResolveAI — a support agent trained on your own documents." |
| 2 | 0:08–0:20 | Dashboard of seeded demo workspace (labelled [DEMO] visible) | "Conversations, escalations and knowledge health at a glance. This is the fictional demo workspace." |
| 3 | 0:20–0:32 | AI Agents → open agent settings | "Configure tone, instructions and escalation threshold per agent." |
| 4 | 0:32–0:45 | Knowledge Base → demo sources + upload drop area | "Add PDFs, docs or website pages. Indexing is background-safe — failures never break live answers." |
| 5 | 0:45–1:00 | Playground: ask returns question → cited answer streams | "Answers cite their sources, visibly." |
| 6 | 1:00–1:12 | Playground: ask about levitating boots → escalation notice + ticket link | "No grounded source? It escalates to a human instead of guessing." |
| 7 | 1:12–1:25 | Inbox: assign → human reply → resolve; Tickets view | "Your team replies in-thread; the ticket carries the full context." |
| 8 | 1:25–1:35 | Test web page: widget opens, branded, answers shipping question | "One script tag embeds it anywhere. (Demo answers use sample data.)" |
| 9 | 1:35–1:45 | Analytics + Integrations cards (statuses as configured) | "Usage, quality signals and integrations — statuses always tell the truth." |
| 10 | 1:45–1:55 | Architecture diagram (handover) → Docker/Vercel logos as text | "React app, Node API, PostgreSQL with pgvector. Deploy serverless, in Docker, or standalone." |
| 11 | 1:55–2:05 | Closing card: "Source code + docs + tests — ready for handover review" | "A complete, documented, tested product. Pre-revenue, honestly presented." |

## Narration draft (read verbatim; ≈150 words/min → ~280 words)

Full text: shots 1–11 narration above, concatenated. Record dry, −16 LUFS.

## Captions

SRT mirroring the narration column verbatim, plus persistent lower-third on
shots 2–9: "Demo workspace — sample data, simulated answers where shown."

## Editing timeline

Hard cuts on action; 200ms fades between sections; cursor highlight ring;
zoom 150% on citation + escalation moments; no stock footage, no fake logos,
no testimonials; end card holds 3s for checksum/URL overlay added by owner.

## Recording instructions

1. Fresh browser profile, 1440×900, OS notifications off, demo seeded via
   `docs/DEMO.md`.
2. Rehearse once with a second operator watching for accidental real-data
   surfaces (there must be none).
3. Capture per-shot files named `shot-01-title.mp4` … `shot-11-close.mp4`;
   deliver raw + edited + `.srt`.
4. Verify every claim on screen matches `docs/PRODUCT_SPECIFICATION.md`
   status split before publishing anywhere.
