# Devil's Desktop — Improvement Plan

## Project Context
- **App**: Electron-based AI chat client with MCP support
- **Stack**: Electron 45, Node.js, Supabase (PostgreSQL + pgvector), multiple LLM providers
- **Current Version**: v45 (devils-desktop-v45)

---

## Phase 0: Critical Bug Fixes (Immediate - Unblocks Everything)

### Issues to Fix
| # | File | Issue | Fix |
|---|------|-------|-----|
| 1 | `main.js:262-269` | `flattenTools()` returns `[]` | Iterate `mcpClients` and return actual tools from running servers |
| 2 | `renderer/index.html:156` | `step-counter` element missing | Add `<span id="step-counter"></span>` to chat header |
| 3 | `renderer/app.js:1861-1970` | 3× duplicate function definitions | Consolidate `pickEndpoint`, `connectEndpoint`, `setModel` |
| 4 | Multiple files | Silent `catch(() => {})` error swallowing | Replace with user-visible toast notifications |

### Acceptance Criteria
- [ ] MCP tools appear in sidebar Tools panel when servers running
- [ ] Step counter shows current step / limit during task execution
- [ ] No duplicate function definitions in app.js
- [ ] Errors show toast notifications instead of failing silently

---

## Phase 1: TypeScript Migration with Vite (3-5 days)

### Goals
- Full TypeScript coverage (main, preload, renderer)
- Vite for renderer: HMR, optimized builds, TS support
- Shared types for IPC (`ddApi`), config, messages, MCP tools
- Strict TS config, ESLint + Prettier integration

### Structure
```
devils-desktop-v45/
├── src/
│   ├── main/           # Main process (TS)
│   │   ├── index.ts    # Entry point
│   │   ├── config.ts   # Config management
│   │   ├── providers.ts # LLM provider abstraction
│   │   ├── mcp.ts      # MCP client management
│   │   ├── tasks.ts    # Task runner + scheduler
│   │   ├── supabase.ts # Supabase client + operations
│   │   └── ipc.ts      # IPC handlers
│   ├── preload/        # Preload script (TS)
│   │   └── index.ts
│   ├── renderer/       # Renderer process (TS + Vite)
│   │   ├── main.ts     # Entry point
│   │   ├── App.svelte  # Or vanilla TS modules
│   │   ├── api.ts      # ddApi typed wrapper
│   │   ├── components/ # UI components
│   │   ├── stores/     # State management
│   │   └── types/      # Shared types
│   └── shared/         # Shared types/constants
│       ├── ipc.ts
│       ├── config.ts
│       └── providers.ts
├── vite.config.ts
├── tsconfig.json
├── tsconfig.main.json
├── tsconfig.preload.json
└── package.json        # Updated scripts
```

### Migration Steps
1. Add Vite, TypeScript, @types/electron, @types/node
2. Create tsconfig.json (project references for main/preload/renderer)
3. Convert `supabase.js` → `supabase.ts` (shared)
4. Convert `main.js` → modular `src/main/*.ts`
5. Convert `preload.js` → `src/preload/index.ts`
6. Set up Vite for renderer, convert `app.js` → modular `src/renderer/*.ts`
7. Update `package.json` scripts: `dev`, `build`, `typecheck`, `lint`
8. Verify Electron loads correctly with Vite dev server

---

## Phase 2: Robust Error Handling & Resilience (2-3 days)

### LLM Provider Resilience
- Retry with exponential backoff (max 3 retries)
- Provider fallback chain: user-configurable priority + "auto" (latency-based)
- Per-request timeout (configurable, default 60s)
- Structured error codes: `AUTH_FAILED`, `RATE_LIMITED`, `MODEL_UNAVAILABLE`, `NETWORK_ERROR`

### MCP Tool Execution
- Per-tool timeout (default 30s, configurable per server)
- Structured error response with error code
- Retry UI in chat: "Retry tool" button on tool-result errors
- Godmod/Accountable mode respected during retries

### Supabase / Cloud Sync
- Connection state indicator in UI (connected/syncing/offline/error)
- Offline queue for mutations (conversations, messages, tasks)
- Background sync when connection restored
- Conflict resolution: last-write-wins with timestamp

### Global Error Boundary
- Renderer: catch unhandled promise rejections, show toast
- Main: log to audit + show notification for critical errors
- Error reporting: opt-in telemetry (local file, user can review)

---

## Phase 3: Testing Infrastructure (3-4 days)

### Stack
- **Vitest**: Unit + integration tests (Node environment)
- **Playwright**: E2E tests (Electron app)
- **GitHub Actions**: CI pipeline

### Test Structure
```
tests/
├── unit/
│   ├── config.test.ts           # Config load/save/merge
│   ├── providers.test.ts        # Provider catalog, message formatting
│   ├── supabase.test.ts         # Supabase client, RLS queries
│   └── mcp.test.ts              # Tool flattening, name sanitization
├── integration/
│   ├── ipc.test.ts              # IPC handlers (main process)
│   ├── task-runner.test.ts      # ReAct loop, tool execution
│   └── scheduled-tasks.test.ts  # Due task detection, marking
└── e2e/
    ├── app-launch.spec.ts       # App starts, loads settings
    ├── auth-flow.spec.ts        # Supabase OTP sign-in
    ├── chat-flow.spec.ts        # Send message, receive stream
    ├── mcp-tools.spec.ts        # Start server, list tools, call tool
    └── settings.spec.ts         # Save settings, validate MCP JSON
```

### CI Pipeline (`.github/workflows/ci.yml`)
```yaml
- lint (eslint)
- typecheck (tsc --noEmit)
- test:unit (vitest run)
- test:integration (vitest run --config vitest.integration.config.ts)
- build (vite build + electron-builder)
- test:e2e (playwright test)
```

---

## Phase 4: Document Intelligence (RAG) (3-4 days)

### Scope: PDF + Docx + CSV + MD + TXT

### Architecture
```
File Upload (renderer)
    │
    ▼
Main Process: File Processor
    ├── PDF: pdf-parse (text) + pdfjs-dist (fallback)
    ├── Docx: mammoth
    ├── CSV: csv-parse (streaming for large files)
    ├── MD/TXT: native fs.readFile
    │
    ▼
Chunking Strategy
    ├── Semantic: by headings/sections (markdown-aware)
    ├── Fixed-size: 1000 tokens, 200 overlap (tiktoken)
    │
    ▼
Embeddings
    ├── Local: Ollama (nomic-embed-text, bge-m3)
    ├── Cloud: NVIDIA (nvidia/embed-qa-4), OpenAI (text-embedding-3-small)
    │
    ▼
Vector Store: Supabase pgvector
    ├── Table: document_chunks (id, doc_id, chunk_index, content, embedding, metadata)
    ├── Index: HNSW on embedding
    ├── RLS: user_id = auth.uid()
    │
    ▼
Retrieval (at query time)
    ├── Embed query → vector search (top-k=5)
    ├── Rerank: cross-encoder (optional, local)
    ├── Inject into system prompt as context
    │
    ▼
Response Generation
    ├── Citations: [doc_name, chunk_index] links
    ├── Source chips in UI (click to view chunk)
```

### UI Integration
- Home screen: "Long-document QA" card → file picker
- Chat input: attach button (📎) supports documents
- Message rendering: source chips with preview on hover
- Settings: embedding provider/model, chunk size, top-k

### Database Migration (Supabase)
```sql
-- Enable pgvector
CREATE EXTENSION IF NOT EXISTS vector;

-- Documents table
CREATE TABLE documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) DEFAULT auth.uid(),
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing', -- processing, ready, error
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Chunks table
CREATE TABLE document_chunks (
  id BIGSERIAL PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) DEFAULT auth.uid(),
  chunk_index INT NOT NULL,
  content TEXT NOT NULL,
  embedding VECTOR(1024), -- dimension depends on model
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX ON document_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON document_chunks (user_id, document_id);

-- RLS
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "documents_own" ON documents FOR ALL TO authenticated
  USING (auth.uid() = user_id);
CREATE POLICY "chunks_own" ON document_chunks FOR ALL TO authenticated
  USING (auth.uid() = user_id);
```

---

## Phase 5: Conversation Search (1-2 days)

### Local (Immediate)
- Fuse.js index over `chatItems` (title + message content)
- Search input in History screen (already exists in HTML)
- Real-time filtering as user types

### Cloud (Supabase)
- `pg_trgm` extension for fuzzy search on `messages.payload->>'text'`
- Or: `to_tsvector` + `websearch_to_tsquery` for full-text search
- RPC function: `search_conversations(user_id, query, limit)`

---

## Phase 6: Provider Health & Fallback (2-3 days)

### Health Checks
- Background check every 5 min (configurable)
- Endpoint: `/models` or `/v1/models` (lightweight)
- Track: latency (p50, p95), error rate, last success
- Cache results, invalidate on manual "Test connection"

### Fallback Chain
```json
{
  "fallback": {
    "mode": "auto", // "auto" | "manual" | "none"
    "priority": ["nvidia", "openrouter", "groq", "together"],
    "maxRetriesPerProvider": 1
  }
}
```
- On failure: try next provider in chain
- Preserve conversation context across fallback
- Notify user: "Switched to Groq due to NVIDIA error"

---

## Phase 7: Settings Validation UX (1-2 days)

### MCP Config Validation
- JSON Schema (Zod/Ajv) for MCP server config
- Inline field errors on blur/change
- "Test connection" button per server (starts server, lists tools, stops)

### Provider Config
- API key format validation (prefix check: `sk-`, `nvapi-`, etc.)
- Model autocomplete from catalog
- Base URL validation (must be valid URL, trailing slash handled)

### Supabase Config
- URL format: `https://*.supabase.co`
- Anon key: JWT format check (3 parts, base64url)
- "Test connection" runs `auth.getSession()`

---

## Product Direction: Pro/Team Tiers (Confirmed Real)

### Current UI Indicators
- Upgrade modal with Free/Pro/Team plans
- "Devils Hosted" model tab (managed inference)
- Cloud sync gated behind sign-in
- MCP connectors UI (separate from local MCP servers)

### Implementation Roadmap
| Tier | Features |
|------|----------|
| **Free** | Local MCP, BYO keys, local conversations, 10x/Godmod modes |
| **Pro** | Cloud sync, Devils Hosted models, file upload/RAG, scheduled tasks, audit cloud |
| **Team** | Shared workspaces, admin console, SSO, usage analytics, priority support |

### Technical Requirements
- License key validation (local + server verify)
- Feature flags per tier
- Workspace data model (org_id on all tables)
- Billing integration (Stripe)

---

## Implementation Order

```
Phase 0 (Bug Fixes) → Phase 1 (TS + Vite) → Phase 3 (Testing)
                              ↓
                    Phase 2 (Error Handling) ← parallel
                              ↓
                    Phase 4 (Document RAG) → Phase 5 (Search)
                              ↓
                    Phase 6 (Provider Fallback) → Phase 7 (Settings UX)
                              ↓
                    Pro/Team Features (ongoing)
```

---

## Dependencies to Add

### Phase 0
- None (pure fixes)

### Phase 1
- `vite`, `@vitejs/plugin-react` (or vanilla)
- `typescript`, `@types/electron`, `@types/node`
- `eslint`, `prettier`, `@typescript-eslint/*`
- `electron-builder` (for packaging)

### Phase 2
- `p-retry` or custom retry logic
- `axios`/`ky` for HTTP with interceptors (optional, fetch is fine)

### Phase 3
- `vitest`, `@vitest/coverage-v8`
- `playwright`, `@playwright/test`
- `@playwright/experimental-ct-electron` (component testing)

### Phase 4
- `pdf-parse`, `pdfjs-dist`
- `mammoth`
- `csv-parse`
- `tiktoken` (token counting)
- `pgvector` (Supabase extension, already in schema)

### Phase 6
- `node-cron` or `setInterval` (already used for tasks)

---

## Success Metrics

| Metric | Target |
|--------|--------|
| TypeScript coverage | 100% (no `any` in production code) |
| Unit test coverage | >80% on core logic |
| E2E critical paths | 100% (auth, chat, MCP, settings) |
| Build time | <60s (Vite) |
| App startup | <3s cold, <1s warm |
| Document processing | <10s for 50-page PDF |
| Search latency | <200ms local, <500ms cloud |