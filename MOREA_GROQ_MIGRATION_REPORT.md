# MOREA — GroqCloud Migration Report (Phase 3)

**Date:** 2026-12-04  
**Project:** `C:\GitHub\Projects\morea`  
**Status:** Implementation + simulated verification complete — **not deployed, not committed**  
**Live Groq API verified in this session:** **No** (`GROQ_API_KEY` absent from local `.env.local` / process env)

---

## Summary

Morea now uses **GroqCloud exclusively** for live literacy-module generation. There is **no** Mistral runtime call, SDK, env var, or provider fallback. When Groq is unavailable or output fails validation, the existing **static curriculum fallback** still returns HTTP 200 with `source: "fallback"`.

---

## Files changed

| File | Change |
|------|--------|
| `api/_lib/llm.js` | **Added** — Groq-only `chatCompletionJSON` helper |
| `api/generate-module.js` | **Replaced** Mistral fetch with Groq helper; stricter 4-section validation; `source: "groq"` |
| `privacy.html` | GroqCloud disclosure; removed EU-Mistral claim |
| `README.md` | Stack / flow wording → GroqCloud |
| `PRODUCT.md` | Stack constraint → GroqCloud |
| `CLAUDE.md` | Agent stack note → GroqCloud |
| `.env.example` | **Added** — `GROQ_API_KEY`, `GROQ_MODEL` (no secrets) |
| `package.json` | Script `test:groq` |
| `scripts/test-groq-migration.js` | **Added** — unit + mocked provider + optional live |
| `MOREA_GROQ_MIGRATION_PLAN.md` | Marked Phase 3 done + deviations |
| `MOREA_GROQ_MIGRATION_REPORT.md` | **This file** |

**Unchanged (intentional):** `js/inventory.js` still lists “Mistral / Le Chat” as a **user AI-tool inventory option** (Article 4 survey), not a provider integration.

---

## Architecture

### Before

```
js/module.js → POST /api/generate-module
  → process.env.MISTRAL_API_KEY
  → https://api.mistral.ai/v1/chat/completions  (mistral-small-latest)
  → source: "mistral" | "fallback"
```

### After

```
js/module.js → POST /api/generate-module   (same client contract)
  → api/_lib/llm.js
       GROQ_API_KEY + GROQ_MODEL (default openai/gpt-oss-20b)
       POST https://api.groq.com/openai/v1/chat/completions
       response_format: { type: "json_object" }
       AbortController timeout (default 25s)
       ≤1 retry on 429 / 5xx
  → validate title + exactly 4 sections
  → source: "groq" | "fallback"
```

Browser never receives or uses `GROQ_API_KEY`.

---

## Final model and environment variables

| Variable | Required | Default / notes |
|----------|----------|-----------------|
| `GROQ_API_KEY` | For live generation | Missing → static fallback |
| `GROQ_MODEL` | Optional | `openai/gpt-oss-20b` |
| `GROQ_TIMEOUT_MS` | Optional | `25000` (clamped 3000–60000) |

**Removed from runtime/code:** `MISTRAL_API_KEY`, `MISTRAL_MODEL`, `api.mistral.ai`, any Mistral SDK.

**Response `source` values:** `"groq"` | `"fallback"` (client may still set `"error"` on network failure to the serverless function).

---

## Validation and fallback

1. Parse assistant content as JSON.
2. Require non-empty string `title`.
3. Require `sections.length === 4`.
4. Each section requires non-empty string `heading` and `body`.
5. On missing key, provider error, timeout, parse failure, or schema failure → track-adjusted static curriculum with `source: "fallback"` (HTTP 200).

HTTP behavior for the app route is unchanged: successful handler responses for generation remain **200** with a usable module object.

---

## Privacy wording

**Removed:** “All AI processing uses the Mistral AI API (EU-based provider).” and an absolute “not used for AI model training” claim tied to that framing.

**Now:** Server-side GroqCloud for live modules; static curriculum when generation is unavailable; no marketing sale/share by the prototype; Groq handling follows Groq’s terms — **no** EU-only or training guarantees claimed.

---

## Tests executed

Command: `npm run test:groq` → `node scripts/test-groq-migration.js`

| Test | Result |
|------|--------|
| Validate title + 4 sections | PASS (simulated) |
| Reject 3 sections | PASS |
| Reject invalid JSON | PASS |
| Reject empty heading | PASS |
| Missing `GROQ_API_KEY` → fallback | PASS |
| HTTP 429 → at most one retry (2 attempts) | PASS (mocked fetch) |
| HTTP 5xx → at most one retry | PASS (mocked) |
| HTTP 400 → no retry | PASS (mocked) |
| Auth/API error → fallback | PASS (mocked 401) |
| Wrong section count from model → fallback | PASS (mocked) |
| Valid mock Groq payload → `source: "groq"` | PASS (mocked) |
| Timeout → `LlmError` code `timeout` | PASS (mocked) |
| Client JS has no keys / provider URLs | PASS |
| **Live Groq request** | **SKIPPED** — no local `GROQ_API_KEY` |

**Passed: 13 · Failed: 0 · Live verified: false**

---

## Final Mistral dependency scan

Searched project (excluding migration docs, inventory tool label, and the test harness pattern string):

- Zero `MISTRAL_API_KEY` / `MISTRAL_MODEL` references in runtime code
- Zero `api.mistral.ai` calls
- Zero `@mistralai` / SDK dependencies in `package.json`
- Zero `source: "mistral"` in runtime
- Privacy no longer claims Mistral / EU-hosted inference

**Allowed residual mentions:**

- `MOREA_GROQ_MIGRATION_*.md` (historical migration docs)
- `js/inventory.js` tool checkbox “Mistral / Le Chat” (user-facing inventory of tools staff may use — not Morea’s LLM provider)

---

## Deviations from Phase 2 plan

Phase 3 authorization **superseded** dual-read / Mistral retention:

| Phase 2 proposal | Implemented |
|------------------|-------------|
| Groq + Mistral `auto` resolve | **Groq only** |
| Keep `MISTRAL_API_KEY` in code until acceptance | **Removed from code** |
| `LLM_PROVIDER` flag | **Not added** |
| `json_object` first | **Done** (no `json_schema`) |
| `source: "groq"` | **Done** |

---

## Manual actions before / after deploy (not done here)

1. Add `GROQ_API_KEY` (and optional `GROQ_MODEL=openai/gpt-oss-20b`) to Vercel project for **morea-pack**.
2. Redeploy Morea when you approve deploy.
3. Smoke live: open `/module.html` flow or `npm run test:groq` with `GROQ_API_KEY` in local env — confirm `source: "groq"`.
4. After acceptance, **manually remove** leftover `MISTRAL_API_KEY` from Vercel (agent did not touch Vercel env).
5. Commit / push only when you explicitly approve (not done).
6. `.env.example` is gitignored by `.env*` — force-add if you want it tracked: `git add -f .env.example`.

---

## Rollback (post-deploy)

Code no longer supports Mistral. Rollback options:

1. **Git revert** of this migration commit (when committed), redeploy; restore `MISTRAL_API_KEY` on Vercel if reverting to old code.
2. Or unset `GROQ_API_KEY` on Vercel → app stays up on **static fallback** only (no live generation).

---

*Phase 3 complete for implementation + reporting. Awaiting approval to commit, deploy, and remove Vercel `MISTRAL_API_KEY`.*
