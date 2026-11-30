# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Robbit Akademiyasi — a live quiz platform (Quizizz/Kahoot style) for the Uzbek-language education market. Teachers upload a PDF → Claude AI generates questions → students join a live game via a 6-digit PIN. UI text and code comments are in Uzbek; keep that convention.

## ⚠️ IKKI CLAUDE AKKAUNT KOORDINATSIYASI (MUHIM — avval o'qing)

Bu loyihada **ikkita Claude akkaunti** parallel ishlaydi. Bir-birovining ishini buzmaslik
va **bir xil funksiyani ikki marta yozmaslik** uchun:

- **Ish boshlashdan oldin har doim:** `git fetch origin && git log --oneline -15 origin/master`.
  Sherik allaqachon qilgan bo'lishi mumkin (bir marta admin paneli ikki akkauntda ham
  yozilib, to'qnashuv bo'lgan). Lokal commit qilishdan oldin `origin/master` bilan
  taqqoslang; mumkin bo'lsa fast-forward `git merge --ff-only origin/master`.
- **Deploy = GitHub Actions** (`.github/workflows/deploy.yml`), `master` ga push → avtomatik.
  **Bu ishlaydi** (oxirgi tuzatish: `e30b439`). Deploy mexanizmini o'zboshimchalik bilan
  almashtirmang — foydalanuvchidan so'rang.
- **Baza = serverdagi LOKAL PostgreSQL 16**, yangi serverda **port 5432** (eski serverda
  5435 edi). Deploy `SHOW port` bilan portni avtomatik
  aniqlaydi va Prisma'ni **unix socket** (`?host=/var/run/postgresql`) + `local ... trust`
  orqali ulaydi (parolsiz, port-agnostik). **Neon ishlatilmaydi.**
- **Admin tizimi:** `ADMIN_EMAILS` (env) dagilar = admin va himoyalangan (panelda huquqini
  olib bo'lmaydi): `teamlead.robbit@gmail.com`, `ilkhomjon2001@gmail.com`. Har qanday admin
  `/users` sahifasi (`routes/admin.ts`) orqali boshqalarga `isAdmin` beradi/oladi va
  `accessOverride` bilan ustoz kirish huquqini boshqaradi. Grant qilingan admin login'da
  **o'chmaydi** (`auth.ts`: `isAdmin = isAdminEmail || teacher.isAdmin`).
- **Admin akkaunt:** `teamlead.robbit@gmail.com` / parol `Robbit2026!` (GitHub secret
  `ADMIN_PASSWORD` + serverda seed qilingan). Parolni o'zgartirish: serverda
  `cd /root/apps/robbit-quiz && set -a && . ./.env && set +a && node prisma/seed-admin.mjs '<email>' '<parol>'` (DB ga tegmaydi).
- **`deploy-direct.ps1`** (repo ildizida, `.gitignore` da) — Posh-SSH orqali qo'lda to'g'ridan
  serverga deploy qiluvchi **ixtiyoriy zaxira** usul (PuTTY shart emas). Ichida maxfiy
  ma'lumotlar bor — **commit qilmang**. Asosiy usul baribir GitHub Actions.
- Server: `root@169.58.130.201` (Robbit'ning umumiy yangi serveri) · App: `/root/apps/robbit-quiz`
  · Domen: `robbitquiz.uz` (DNS: Eskiz, ns1/ns2.eskiz.uz)
  · **systemd** `robbit-quiz` (PM2 EMAS; bitta protsess — game state in-memory).
    Loglar: `journalctl -u robbit-quiz`. Port 4000, ufw faqat docker tarmog'iga ochiq.
  · **TLS = Caddy** (`coach-caddy-1` konteyneri, `/opt/coach/deploy/Caddyfile`) — nginx emas.
    Caddyfile bind-mount: `sed -i` bilan tahrirlamang (inode o'zgaradi, konteyner ko'rmaydi).
  · **2026-10-26: yana ko'chirildi** — eski `167.86.86.68` dan server egasi 25-oktabr kechasi
    robbit-quiz'ni olib tashladi (nginx, sertifikat, baza; zaxirasi u yerda
    `/root/backups/removed-apps-20261026/robbit-quiz/`). Baza shu dump'dan tiklandi.
    Eski serverga endi deploy QILINMAYDI.
  · **2026-07-14: server ko'chirildi** — eski `157.173.114.153` butunlay o'chdi (SSH/HTTP javob
    bermaydi), yangi IP `167.86.86.68`, GitHub secret `SERVER_HOST` yangilangan. Eski IP'ga
    deploy urinishlari exit 255 (SSH ulanmaydi) bilan yiqiladi.
  · **Eslatma:** eski serverda boshqa loyihalar ham bor edi (zakovat-quiz, xodim-plus, unitedepc) —
    shu sabab robbit PostgreSQL'i 5432 emas 5435 da edi. Deploy portni `SHOW port` bilan
    avtomatik aniqlaydi, shuning uchun yangi serverda ham o'z-o'zidan to'g'ri ishlaydi.

### 🛑 MA'LUMOT XAVFSIZLIGI (deploy ma'lumotni O'CHIRMASLIGI kerak)
- **Prodда HECH QACHON** `prisma migrate dev` yoki `prisma migrate reset` ishlatmang —
  ular drift bo'lsa **butun bazani o'chiradi**. Faqat `prisma migrate deploy` (forward-only,
  ma'lumotni saqlaydi). Lokal dev uchun `npm run prisma:migrate`, prod uchun `prisma:deploy`.
- **Avtomatik backup:** deploy har safar migratsiyadan OLDIN `pg_dump` oladi →
  `/root/backups/robbit_quiz_<TS>.sql` (oxirgi 30 ta saqlanadi).
  Tiklash: `sudo -u postgres psql robbit_quiz < /root/backups/<FAYL>.sql`.
- Yangi migratsiya **faqat additiv** bo'lsin (`ADD COLUMN`, yangi jadval). Ustun/jadval
  o'chirish ma'lumot yo'qotadi — ehtiyot bo'ling.
- Tarixiy eslatma: dastlabki quizlar 5432→5435 klaster ko'chirishda bir marta yo'qolgan
  (o'shanda backup yo'q edi). Endi backup bor — takrorlanmaydi.

## Commands

Backend (`cd backend`):
```bash
npm run dev              # tsx watch src/index.ts → http://localhost:4000
npm run build            # tsc → dist/
npm start                # node dist/index.js (production)
npx prisma migrate dev   # create/apply migration after editing schema.prisma
npx prisma generate      # regenerate client after schema change
npx prisma studio        # DB browser
```

Frontend (`cd frontend`):
```bash
npm run dev              # vite → http://localhost:5173 (host:true, open on LAN)
npm run build            # tsc -b && vite build → dist/
npm run preview          # serve built output
```

Deploy: `.\deploy-quiz.ps1` from repo root — builds both, bundles `backend/dist` + `frontend/dist` (as `public/`) + prisma + `.env.production`, ships a tarball over SSH, runs `prisma migrate deploy`, and (re)starts PM2 app `robbit-quiz`. There is no test suite and no linter configured.

## Architecture

Two-package repo: `backend/` (Express + Socket.io + Prisma) and `frontend/` (React + Vite + Tailwind). No root workspace — install/run each separately.

**Dev vs. prod topology.** In dev the frontend runs on :5173 and Vite proxies `/api` and `/uploads` to the backend on :4000; the socket client (`frontend/src/socket.ts`) connects to `hostname:4000` directly. In production a single Express process serves the built frontend as static files from `../public` with an SPA fallback (see `backend/src/index.ts`), so everything is same-origin on one port. Frontend code therefore always calls relative `/api/...` paths.

**Live game state is in-memory, not in the DB.** `backend/src/socket/game.ts` holds all running games in a module-level `Map<pin, GameState>`. This is the single largest and most important file. Consequences:
- Production runs **one** process (systemd `robbit-quiz`; `ecosystem.config.cjs` is a leftover from the PM2 days) — do not scale to multiple instances or cluster mode; game state would split across processes.
- Only completed games are persisted, via `GameRecord` / `GamePlayerRecord`, for the reports feature.
- Socket events follow a `host:*` / `player:*` / `test:*` naming convention (e.g. `host:create`, `host:start`, `host:next`, `player:join`, `player:answer`, `test:answer`). Host disconnect has a grace timer so the host can refresh the page mid-game without ending it.

**Two game modes** (`GameState.mode`):
- `LIVE` — host-driven; everyone sees the same question, host advances slides, real-time leaderboard, time-based scoring (correct = 500–1000 pts by speed).
- `TEST` — self-paced; each player walks through `questionIndices` at their own speed (`TestRunner.tsx` on the client), scored as percent correct.

**Slides are a universal, polymorphic unit.** A `Slide` has `kind` = `CONTENT | QUESTION` and, for questions, a `type` (SINGLE, MULTIPLE, TRUE_FALSE, DROPDOWN, POLL, OPEN, FILL_BLANK, MATCH, REORDER). The type-specific payload lives in `data`, **stored as a JSON string** in SQLite and parsed/serialized at the route boundary (`routes/quizzes.ts` `parseSlide`/`buildSlideCreate`). The shape of `data` per type is defined in `frontend/src/types.ts` (`SlideData`) — treat that as the contract. When adding a question type you must touch: `types.ts`, the editor (`QuizEditor.tsx`), the live/test renderers (`buildSlide`/`correctSummary`/answer-scoring in `game.ts`, plus `TestRunner.tsx`), and possibly the importers.

**Quiz update replaces slides wholesale.** `PUT /api/quizzes/:id` does `deleteMany` then re-`create`s all slides from the request, reassigning `order` by array index. Slide IDs are not stable across saves — don't rely on them client-side after a save.

**Mavjud quizni o'zgartirish — FAQAT `lib/quizWrite.ts` `writeQuiz()` orqali.** U bitta tranzaksiyada `Quiz.version` ni tekshiradi/oshiradi (eski versiya → `VersionConflictError`, REST'da 409) va oldingi holatni `QuizRevision` ga yozadi (oxirgi 20 ta, muharrirdagi "Tarix" tugmasi). Muharrir, MCP va tarixdan tiklash shu yo'ldan o'tadi; to'g'ridan `prisma.slide.*` bilan mavjud quizga yozish versiya va tarixni chetlab o'tadi — qilmang.

**MCP server (Claude connector'i)** — `backend/src/mcp/`, `MCP_ENABLED=true` bo'lsa `/mcp`, `/oauth/*`, `/.well-known/oauth-*`. OAuth 2.1 (PKCE, DCR, refresh rotation), tokenlar faqat hash. Scope'lar: `quiz:read`, `quiz:write` (o'chirish ATAYLAB yo'q — faqat platformada). Yozuvchi tool'lar ikki bosqichli: taklif (`McpPendingAction`, hech narsa saqlanmaydi) → foydalanuvchi suhbatda rozi bo'lsa `confirm_action`. MCP kirishi `lib/slideValidate.ts` da qat'iy tekshiriladi — yangi savol turi qo'shilsa u yerni ham yangilang (va `lib/slideItems.ts` — variant/juftlik/element amallari, turni almashtirish). `itemId` ("opt-2", "pair-0"...) bazada saqlanmaydi: u o'ringa va `quizVersion` ga bog'langan, versiya tekshiruvi eski id bilan yozishni oldini oladi. Darslar katalogi (4 ta ro'yxat: LessonPlan, NewCurriculumLesson, Workshop, ExtraLesson) — `lib/lessons.ts`; MCP faqat quizi YO'Q darsga biriktiradi (almashtirish — platformada). Rasm yuklash: `create_image_upload` imzolangan 30 daqiqalik havola beradi (`mcp/upload.ts`, `POST /mcp-upload/:token`, fayl turi mazmunidan tekshiriladi). `pageImageUrl` — PDF import bilan bir xil to'liq ekranli sahifa slaydi (`{title, body:"", imageUrl}`). Kanva slayddagi rasmni almashtirish — `update_slide` `elements[{id,url}]` yoki `replace_slide_image` (url faqat serverdagi `/uploads/` PNG/JPEG/WebP, `lib/uploadedImage.ts`); `find_image_usages` — rasm qaysi slaydlarda. MCP xatolari `[KOD] matn` ko'rinishida. Kompyuterdagi ilovalar (Claude Code) uchun loopback redirect — prod'da `MCP_ALLOW_LOOPBACK=true`. Testlar: `cd backend && npm test` (alohida `*_test` bazada).

**Question ingestion has two paths:**
- PDF → AI: `routes/pdf.ts` → `services/claude.ts`. Uses the Anthropic SDK with model `claude-opus-4-8` and a forced tool call (`tool_choice` on `save_questions`) to get structured JSON back. The PDF is sent as a base64 `document` content block.
- Excel import: `routes/excel.ts` maps a Quizizz/Wayground export template to internal `QType`s. Returns parsed slides to the client (not persisted directly).

**Auth.** Teacher-only auth via JWT (`backend/src/auth.ts`, 7-day tokens). `requireAuth` middleware guards `/api/quizzes` and friends; token stored in localStorage as `robbit_token` and attached by `frontend/src/api.ts`. Google OAuth (`/api/auth/google`) verifies a Google credential and upserts a `Teacher` (password optional). Frontend auth state lives in `frontend/src/auth.tsx` (`useAuth`), and protected routes use the `Protected` wrapper in `App.tsx`. Students joining a game are **not** authenticated — they go through Socket.io and the public route.

**ESM note.** Backend is `"type": "module"` TypeScript; intra-project imports use explicit `.js` extensions (e.g. `import { config } from "./config.js"`) even though the source is `.ts`. Keep that.

## Config

Backend env (`backend/.env`, see `.env.example`): `PORT`, `DATABASE_URL` (SQLite file in dev, Postgres URL in prod — change the `provider` in `schema.prisma` for prod), `JWT_SECRET`, `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_ID`. `NODE_ENV=production` flips on static-serving + same-origin behavior.

## Offline zaxira (backup) ZIP formati

Admin `/backup` sahifasidan butun bazani ZIP qilib oladi (`routes/backup.ts` +
`pages/Backup.tsx`). **Agar foydalanuvchi shunday ZIP bersa — bu o'sha zaxira:**

- `manifest.json` — `format: "robbit-quiz-backup"`, versiya, sana, yozuvlar soni
- `data/backup.json` — ASOSIY MANBA: teachers (parol hash'lari bilan — maxfiy!), folders,
  quizzes (ichida slides[], `data` object holatida — DB'da esa JSON-string), lessonPlans,
  guideSections, roster, gameRecords(+players). Prisma modellariga birma-bir mos.
- `uploads/` — slayd rasmlari (slide data ichida `/uploads/<fayl>` ko'rinishida ishora qilinadi;
  serverda `backend/uploads/` ga ko'chiriladi)
- `pdf/` — slaydlarning odam o'qiydigan PDF ko'rinishi (tiklashda ISHLATILMAYDI)

**Tiklash:** `/backup` sahifasiga ZIP'ni yuklash yoki `POST /api/backup/restore`
(multipart `file`, admin JWT). Restore faqat YO'Q yozuvlarni yaratadi (id bo'yicha),
mavjudlarga tegmaydi — idempotent, dublikat qilmaydi. Qo'lda tiklash kerak bo'lsa
`data/backup.json` ni o'qib Prisma orqali joylang.

## Design system

`DESIGN.md` defines the "Nihol Learning" brand: child-friendly, large touch targets (min 48px), rounded corners everywhere, Quicksand (headings) + Nunito Sans (body), pastel palette (blue primary / mint secondary / yellow tertiary). Tokens are wired into `frontend/tailwind.config.js` and `index.css`. Follow it for any new UI.
