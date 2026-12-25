# Cookie Policy — DRAFT

> **DRAFT — REQUIRES REVIEW BY QUALIFIED COUNSEL BEFORE USE.**
> Prepared as a starting draft from the implemented product behaviour
> (see docs/COMMERCIAL_READINESS.md). Do not publish, sign, or rely on this
> text until counsel in the relevant jurisdictions has reviewed it.
> Last reviewed against code: 2026-12-25.

ResolveAI dashboard:
- Authentication session storage (Supabase) — strictly necessary for sign-in.
- `resolveai.workspace_id` in localStorage — remembers your active workspace.
Widget on customer websites (set by the widget script):
- `resolveai.visitor_id` (localStorage) — continuity of your conversation.
- `resolveai.conversation_id` (sessionStorage) — resumes the current chat.
No advertising cookies are set by ResolveAI. Analytics cookies, if added in
future, will be listed here before deployment.
