# MOREA — Mistral → GroqCloud Migration Plan (Pilot)

**Status:** Phase 1–3 complete (inspect + propose + implement). **Not committed / not deployed.** Live Groq call not verified locally (no `GROQ_API_KEY` in env). See `MOREA_GROQ_MIGRATION_REPORT.md`.  
**Date:** 2026-12-04  
**Scope:** `C:\GitHub\Projects\morea` only  
**Phase 3 deviation:** Authorized cutover is **Groq-only** (no Mistral dual-read / runtime fallback). Static curriculum fallback retained.  
**Verified Groq config (user-tested):**

| Item | Value |
|------|--------|
| Endpoint | `https://api.groq.com/openai/v1/chat/completions` |
| Model | `openai/gpt-oss-20b` |
| Auth | `Authorization: Bearer <key>` |
| Env | `GROQ_API_KEY` |

---

## Phase 1 — Inspection

### 1.1 Architecture overview

Morea is plain HTML/JS on Vercel (no build step). The only AI runtime path is:

```
module.html → js/module.js
    POST /api/generate-module  { answers, tier, track }
         ↓
api/generate-module.js
    ├─ no API key → static fallback curriculum (HTTP 200, source: "fallback")
    ├─ key present → chat completions → parse JSON module
    │     success → HTTP 200 { title, sections[], source: "mistral", track }
    │     any error → HTTP 200 fallback (source: "fallback")  ← swallows provider errors
    └─ client stores module in MoreaStore; Evidence Pack records moduleSource
```

There is **no** shared AI service layer today. The Mistral call is inline inside `api/generate-module.js`. No SDK dependency (`package.json` has Neon/auth only).

### 1.2 All Mistral API call sites

| Location | Role | Action in migration |
|----------|------|---------------------|
| `api/generate-module.js` L78–123 | **Only runtime call** to `https://api.mistral.ai/v1/chat/completions` | Replace / abstract |
| `js/inventory.js` | UI checkbox label `"Mistral / Le Chat"` (user tool inventory) | **Leave unchanged** — not an API dependency |
| `README.md`, `PRODUCT.md`, `CLAUDE.md` | Stack docs naming Mistral | Update in implementation docs pass |
| `privacy.html` L42 | “All AI processing uses the Mistral AI API (EU-based provider).” | **Must update** (provider/residency claim) |

### 1.3 Current model identifiers

| Setting | Current value | Notes |
|---------|---------------|-------|
| Model | Hardcoded `mistral-small-latest` | Not env-configurable |
| Temperature | `0.4` | Hardcoded |
| `max_tokens` | **Not set** | Provider default |
| Timeout | **Not set** | Relies on Vercel serverless limit |
| Streaming | **None** | Single non-stream JSON response |

### 1.4 AI service / abstraction layers

**None.** Candidate for a thin pilot interface (Phase 2) so the other eight projects can copy the pattern.

### 1.5 Request and response schemas

**Client → `/api/generate-module` (unchanged contract):**

```json
{
  "answers": { "sector": "<key>", "role": "<string>", "...": "..." },
  "tier": "low|medium|high|...",
  "track": "staff|partner_ops"
}
```

Server derives:
- `sector` from `answers.sector` if present in `data/fallback-curriculum.json`, else `"general"`
- `track` from body/role heuristics (`partner_ops` | `staff`)
- Always builds a track-adjusted **fallback** object first

**App response contract (must preserve):**

```json
{
  "title": "string",
  "sections": [{ "heading": "string", "body": "string" }],
  "source": "mistral|fallback|error",
  "track": "staff|partner_ops"
}
```

Downstream:
- `js/module.js` renders `title` + `sections`; tolerates empty sections on `"error"`
- `js/register.js` stores `literacy.moduleSource` from `module.source` into Evidence Pack

**Provider chat payload (current):**

```json
{
  "model": "mistral-small-latest",
  "response_format": { "type": "json_object" },
  "temperature": 0.4,
  "messages": [
    { "role": "system", "content": "<JSON schema instructions in prose>" },
    { "role": "user", "content": "<sector/role/tier/track prompt>" }
  ]
}
```

**Provider response used:** `choices[0].message.content` → `JSON.parse` → require `title` + non-empty `sections[]`.

### 1.6 JSON / structured-output requirements

- Exactly the object shape `{ title, sections: [{ heading, body }] }`
- Prompt asks for **exactly 4 sections**, 2–4 sentences each
- Validation today is **weak**: only checks `title` exists and `sections` is a non-empty array (does **not** enforce length === 4 or field types on each section)
- Fallback curriculum sectors always ship 4 well-formed sections

**Groq compatibility:** `openai/gpt-oss-20b` supports:
- JSON Object Mode (`response_format: { type: "json_object" }`) — drop-in with current prompt
- JSON Schema Mode with `strict: true` — optional upgrade for stronger guarantees (recommended as a small enhancement in this pilot)

### 1.7 Streaming

**Not used.** Do not add streaming in this migration.

### 1.8 Error handling and retry logic (current)

| Condition | Behavior |
|-----------|----------|
| Missing `MISTRAL_API_KEY` | HTTP 200 + fallback, `source: "fallback"` |
| Non-OK HTTP from provider | `throw` → catch → HTTP 200 fallback |
| Malformed / non-JSON content | catch → HTTP 200 fallback |
| Network failure | catch → HTTP 200 fallback |
| Retries | **None** |
| Status-specific handling (429 / 402 / 5xx) | **None** — all collapsed to fallback |
| Logging | **None** of errors or prompts (catch is silent) |

Client (`js/module.js`): network failure to the serverless function → `{ source: "error", sections: [] }`.

### 1.9 Timeout and token limits

| Setting | Current | Gap vs Phase 3 requirements |
|---------|---------|------------------------------|
| Request timeout | None (Vercel default) | Add AbortController timeout (e.g. 20–25s) |
| `max_tokens` | Unset | Set explicit cap (e.g. 2048) for predictable cost/latency |
| Retries | None | Add **at most one** retry on 429 / transient 5xx; never infinite |

### 1.10 Existing tests

**None** (no `*test*` files, no test script in `package.json`).

Pilot should add a small Node self-check script (synthetic cases) — see Phase 2 / 4.

### 1.11 Deployment environment variables

| Variable | Role today | Notes |
|----------|------------|-------|
| `MISTRAL_API_KEY` | Enables live module generation | Server-only; referenced only in `api/generate-module.js` |
| Neon / auth vars | Unrelated | Out of scope |
| Local `.env.local` | Present | Do not commit; do not print values |

**Vercel:** Production host `morea-pack.vercel.app`. Empty `vercel.json` `{}`. No build step — serverless functions deploy as `/api/*`.

There is **no** `.env.example` in the repo today; recommend adding one during implementation (names only).

### 1.12 Compatibility differences: Mistral → Groq

| Topic | Mistral (current) | Groq (target) | Impact |
|-------|-------------------|---------------|--------|
| Base URL | `https://api.mistral.ai/v1/chat/completions` | `https://api.groq.com/openai/v1/chat/completions` | URL swap |
| Auth | Bearer | Bearer | Compatible |
| Chat schema | OpenAI-shaped | OpenAI-compatible | Compatible |
| Model id | `mistral-small-latest` | `openai/gpt-oss-20b` | Config change |
| JSON mode | `json_object` | `json_object` **and** `json_schema` strict on this model | Keep or upgrade |
| Streaming | N/A | N/A | None |
| Env | `MISTRAL_API_KEY` | `GROQ_API_KEY` | Vercel + local |
| Residency claim | privacy.html says “EU-based” | Groq is **not** the same EU-Mistral claim | **Copy update required** |
| `source` field | `"mistral"` | Should become `"groq"` (or generic `"ai"`) | Evidence Pack `moduleSource` values change for new packs only |
| Error codes | Untyped | Need explicit 429 / 402 / 5xx / timeout handling | Behavior improvement; still degrade to fallback for UX |
| SDK | None | None (keep fetch) | No package.json AI dep |

**Non-issues for this pilot:** No browser key exposure today; no Mistral SDK lock-in; no streaming; response envelope already OpenAI-compatible.

---

## Phase 2 — Proposed migration plan

### 2.1 Design principles

1. **Minimal change** — keep `/api/generate-module` request/response contract and client flow intact.
2. **Thin provider interface** — enough for other projects to copy; no framework, no SDK.
3. **Do not delete Mistral config until acceptance** — keep dual-read / rollback path.
4. **Server-only secrets** — never `GROQ_*` in browser or `NEXT_PUBLIC_*`.
5. **Graceful degradation** — missing key or provider failure still returns fallback curriculum (HTTP 200), matching current UX.
6. **Honest privacy** — update EU/Mistral wording when cutting over.

### 2.2 Target architecture

```
api/generate-module.js          (orchestration, validation, fallback — mostly unchanged)
        ↓
api/_lib/llm.js                 (NEW — provider-independent chatJSON helper)
        ↓
  resolveProvider()
    prefer GROQ_API_KEY → groq
    else MISTRAL_API_KEY → mistral   (rollback / transition)
    else none → caller uses fallback
        ↓
  chatCompletionJSON({ messages, temperature, maxTokens, signal })
```

**Interface sketch (implementation after approval):**

```js
// api/_lib/llm.js
// chatCompletionJSON({ messages, temperature?, maxTokens?, timeoutMs? })
//   → { content: string, provider: "groq"|"mistral", model: string }
// throws LlmError { status?, code: "missing_key"|"timeout"|"rate_limit"|"payment"|"provider"|"parse" }
```

Env (server):

| Variable | Purpose | Default |
|----------|---------|---------|
| `GROQ_API_KEY` | Primary provider | — |
| `GROQ_MODEL` | Configurable model | `openai/gpt-oss-20b` |
| `GROQ_TIMEOUT_MS` | Abort timeout | `25000` |
| `MISTRAL_API_KEY` | **Retained** until acceptance | — |
| `LLM_PROVIDER` | Optional force: `groq` \| `mistral` \| `auto` | `auto` |

`auto` resolution: Groq if `GROQ_API_KEY` set, else Mistral if `MISTRAL_API_KEY` set, else none.

### 2.3 Concrete file changes (proposed)

| File | Change |
|------|--------|
| `api/_lib/llm.js` | **Add** — provider resolve + `chatCompletionJSON` + bounded retry |
| `api/generate-module.js` | Call helper; set `source` to `"groq"` / `"mistral"` / `"fallback"`; keep prompt + fallback |
| `privacy.html` | Replace Mistral EU claim with accurate Groq processing disclosure |
| `README.md`, `PRODUCT.md`, `CLAUDE.md` | Stack lines: Groq + env names |
| `.env.example` | **Add** — `GROQ_API_KEY=`, `GROQ_MODEL=openai/gpt-oss-20b`, comment that `MISTRAL_API_KEY` is legacy rollback |
| `scripts/smoke-generate-module.js` | **Add** — synthetic offline + optional live smoke (no key logging) |
| `js/inventory.js` | **No change** |
| `js/module.js` | **No change** unless `source` display needed (currently not shown in UI) |

### 2.4 Error / retry policy (Phase 3 requirements mapped)

| HTTP / condition | Action |
|------------------|--------|
| Missing credentials | Immediate fallback (`source: "fallback"`) — no throw to client |
| Timeout (AbortController) | No retry → fallback; log status code only (not body/prompts/keys) |
| **429** | Wait once (honor `Retry-After` if present, else ~2s) → **one** retry → else fallback |
| **402** | No retry → fallback; treat as payment/quota |
| **5xx** | **One** retry → else fallback |
| **4xx** (other) | No retry → fallback |
| Invalid JSON / schema | No retry → fallback |
| Logging | `console.error("[llm]", provider, status, code)` only — **never** API keys or prompt text |

Preserve: client always gets HTTP 200 with a usable module object when the serverless function itself succeeds (current product behavior). Optionally add `providerError` boolean in response later — **out of scope** unless requested (would change contract).

### 2.5 Structured output strategy

**Recommended (still minimal):**

1. Keep system prompt schema instructions (already present).
2. Use Groq `response_format: { type: "json_object" }` for parity with Mistral (lowest risk).
3. Optionally enable `json_schema` strict mode for `openai/gpt-oss-20b` in a follow-up if smoke tests show schema drift — **not required for first cut**.

Tighten local validation slightly without changing the external contract:
- Require each section has string `heading` and `body`
- If `sections.length !== 4`, still accept if ≥1 (current), or normalize — prefer **accept ≥1** to avoid false fallbacks

### 2.6 Implementation steps (after approval only)

1. Add `api/_lib/llm.js` with Groq + Mistral backends and `auto` resolve.
2. Wire `api/generate-module.js` to helper; set `source` from provider id.
3. Add `.env.example`; document Vercel env changes (below).
4. Update `privacy.html` + stack docs.
5. Add `scripts/smoke-generate-module.js` (fallback path always; live path if `GROQ_API_KEY` present).
6. Local verify: missing key → fallback; with key → `source: "groq"` and 4 sections.
7. **Stop** for acceptance — do not remove Mistral branch, do not commit/push/deploy without approval.
8. After acceptance: remove Mistral backend + `MISTRAL_API_KEY` from Vercel (separate change).

### 2.7 Required Vercel environment variable changes

| Action | Variable | Environment |
|--------|----------|-------------|
| **Add** | `GROQ_API_KEY` | Production (and Preview if used) |
| **Add (optional)** | `GROQ_MODEL=openai/gpt-oss-20b` | Same |
| **Keep until acceptance** | `MISTRAL_API_KEY` | Rollback |
| **Optional** | `LLM_PROVIDER=groq` | Force Groq even if both keys exist |
| After acceptance | Remove `MISTRAL_API_KEY` | Separate ticket |

No browser / public env vars.

### 2.8 Test plan (Phase 4 — after implementation)

| # | Case | Expected |
|---|------|----------|
| T1 | No `GROQ_API_KEY` / no Mistral | `source: "fallback"`, 4 sections, sector-aware |
| T2 | Valid Groq key + staff track | `source: "groq"`, title + ≥1 sections, valid JSON |
| T3 | Valid Groq key + `partner_ops` | Track partner content / prompt path |
| T4 | Invalid / unknown sector | Falls back to `general` curriculum key |
| T5 | Invalid JSON body / empty body | Still 200 with general/staff fallback |
| T6 | Simulated 429 | Single retry then fallback (unit or stub) |
| T7 | Simulated 402 / 5xx | Fallback; no infinite loop |
| T8 | Missing credentials vs wrong credentials | Fallback; no key in logs |
| T9 | Full UI flow inventory→assess→module→quiz | Module renders; pack stores `moduleSource` |
| T10 | Production-shaped deploy check | `vercel build` / local `vercel dev` if available — no build step breakage |
| T11 | Side-by-side synthetic compare | Same sector/role/tier prompts vs prior Mistral samples (manual quality check) |

### 2.9 Rollback instructions (for post-implement report)

1. Set `LLM_PROVIDER=mistral` **or** remove/unset `GROQ_API_KEY` while keeping `MISTRAL_API_KEY`.
2. Redeploy Morea on Vercel (or revert git commit).
3. Confirm `/api/generate-module` returns `source: "mistral"` or `"fallback"`.
4. Revert `privacy.html` only if the disclosure was already flipped and Mistral is restored long-term.

Until Mistral code is deleted, rollback is **config-only**.

### 2.10 Out of scope

- Other repositories / GRYPS
- Inventory tool list label “Mistral / Le Chat”
- Auth, Neon, quiz, policy, verify flows (except verifying they still work)
- Committing, pushing, or deploying without explicit approval
- Deleting Mistral support before migration acceptance

### 2.11 Complexity and risk

| Item | Rating |
|------|--------|
| Implementation size | **Low** (~1 new small module + thin edit to generate-module + docs) |
| Runtime risk | **Low** — fallback already masks provider failures |
| Compliance/copy risk | **Medium** — privacy.html EU/Mistral claim must change |
| Pilot value | **High** — establishes `api/_lib/llm.js` pattern for the other eight projects |

---

## Deliverables status

| Deliverable | Status |
|-------------|--------|
| `MOREA_GROQ_MIGRATION_PLAN.md` (this file) | **Done** — Phase 1 + 2; updated after Phase 3 |
| `MOREA_GROQ_MIGRATION_REPORT.md` | **Done** |
| Test results | **Done** — 13 simulated PASS; live SKIPPED |
| Changed files list | In report |
| Vercel env changes | Documented; **manual** — add `GROQ_API_KEY`, later remove `MISTRAL_API_KEY` |
| Rollback instructions | In report (git revert or fallback-only) |

---

## Phase 3 completion checklist

- [x] `api/_lib/llm.js` Groq-only helper
- [x] `api/generate-module.js` migrated; `source: "groq"`
- [x] Exactly-four-section validation + static fallback
- [x] Privacy / README / PRODUCT / CLAUDE updated
- [x] `.env.example` with `GROQ_API_KEY` / `GROQ_MODEL`
- [x] `npm run test:groq` harness
- [x] Final scan: no Mistral runtime dependency
- [ ] Live Groq verification (needs local/Vercel key)
- [ ] Commit / push (awaiting approval)
- [ ] Deploy (awaiting approval)
- [ ] Remove Vercel `MISTRAL_API_KEY` (manual after acceptance)

---

## Approval gate (historical)

Phase 3 was authorized with **Groq-only** (not dual-read). `json_object` retained. Awaiting separate approval for commit, deploy, and Vercel env cleanup.
