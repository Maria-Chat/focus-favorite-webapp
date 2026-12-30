# Focus Favorite Webapp — Agent Instructions

## Language & Communication
- Always communicate with the user in **Thai** (ภาษาไทย).

## Required Reading Before Starting Work
Before making code, schema, or infrastructure changes, read these three core documents:
1. `docs/PROJECT_CONTEXT.md` — Master architecture, stack, pipeline, and standing orders.
2. `docs/HANDOFF_RESOURCE_SAFETY.md` — Disk/memory guardrails, VPS/PM2 operations, deploy steps, and incident history.
3. `docs/KNOWN_ISSUES.md` — Architectural gotchas and hard "DO NOT" rules.

Read feature specs when working on those areas:
- Map View search & clustering: `docs/MAPVIEW_SEARCH_SPEC.md`, `docs/MAPVIEW_MULTI_ITEMS_SPEC.md`
- AI Queue Monitor & Sandbox removal: `docs/AI_QUEUE_MONITOR_AND_SANDBOX_REMOVAL_SPEC.md`

## Project Snapshot
- **App:** Saved Content Manager ("Second Brain" for YouTube, TikTok, Facebook) built with Next.js 14 (App Router), Supabase (`pgvector`), Inngest (`process-saved-item`), Gemini (`gemini-3.8-flash`, `gemini-embedding-2`), OpenAI Whisper (`whisper-1`), and `yt-dlp`.
- **Production URL:** `https://72-62-254-106.sslip.io` (direct port fallback: `http://72.62.254.106:3000`)
- **VPS:** `root@72.62.254.106` (`/root/focus-favorite-webapp`), managed by `pm2` (`focus-web` :3000, `focus-worker` :8288).
- **Live queue check:** `curl -s https://72-62-254-106.sslip.io/api/queue-status` or `node --env-file=.env.local check_status_now.mjs`.

## Hard Guardrails (DO NOT Violate)
1. **Disk safety (`yt-dlp`):** Never run `killall -9` on `yt-dlp` and never revert to `bin/yt-dlp_macos` as primary (leaks `_MEI*` temp dirs). Check `df -h /` before long tasks; keep logs bounded.
2. **AI Circuit Breaker & Queue safety:** Never remove the Gemini `402` 10-minute pause circuit breaker or the `if (item.status === 'completed') return;` guard in `src/lib/inngest/functions.ts`. Keep `.order('id')` with `.range()` on retry queries.
3. **Data safety:** Keep `DELETE /api/ingest` permanently locked (`403 Forbidden`) and do not re-enable `DevSandbox`.
4. **TikTok / YouTube / Geocoding / Map View rules:** Follow all "DO NOT" rules in `docs/KNOWN_ISSUES.md` (no official TikTok iframe, no height-based YouTube scroll end detection, never geocode placeholder names like `"ไม่พบชื่อสถานที่"`/`"Unknown"`, never force-select `allLocations[0]` on Map View load).
5. **Supabase Free Tier:** VPS cron (`/root/supabase-keepalive.sh`, `0 2,14 * * *`) keeps Supabase awake. If Supabase ever shows `0 Saved` + `ENOTFOUND`, check if it is paused before touching schema/data; during restore, transient `521` and `404 PGRST205` are normal for 1–5 minutes.
6. **Secrets:** Never commit `.env.local`, API keys, or tokens.

## Standing Order (Auto-Update Docs)
After completing any new feature, major bug fix, or operational/infrastructure change, evaluate what changed and **automatically update the relevant files in `docs/`** (`PROJECT_CONTEXT.md`, `HANDOFF_RESOURCE_SAFETY.md`, `KNOWN_ISSUES.md`, or specs) before reporting the final summary to the user.
