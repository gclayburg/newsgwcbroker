# AGENTS.md

Instructions for automated agents working in this repository. `CLAUDE.md` is a symlink to this file.

- **Publishing agents (Grok Bot / the News365 routine):** read [Publishing news editions](#publishing-news-editions). You only add edition files and their photos.
- **Coding agents:** also read [Developing the site](#developing-the-site).

## Project at a glance

| | |
|---|---|
| Site | https://news.gwcbroker.com |
| Repository | https://github.com/gclayburg/newsgwcbroker (public) |
| Production branch | `main`: every push to `main` is built and deployed by Vercel |
| Framework | Next.js 16 (App Router), TypeScript, Tailwind CSS v4, Node.js 24 |
| News content | `content/news/YYYY-MM-DD-HHMM.json`: one JSON file per edition, named by its publish date and time in Mountain Time |
| Story photos | `public/news-images/<story id>.webp`: WebP, 600 px wide, stored in the repository and served by the site at `/news-images/<file>` |
| Timezone | All edition dates and times are **US Mountain Time (`America/Denver`)** |
| Pages | `/` = latest edition · `/editions` = archive · `/editions/<file name without .json>` = one edition (e.g. `/editions/2026-11-08-0700`) |

There is no database and no publishing API. **Publishing = committing a valid edition file to `main`.** Vercel sees the push, builds the site, and the new edition goes live when that build succeeds.

**The homepage always shows the single latest edition**, meaning the edition with the latest publish date and time. Publishing a new edition replaces the homepage contents. Older editions stay in the repository as the archive.

Each story is shown with its headline (linked to the original article), source, date, category and summary. When a story has an `image`, the photo is shown beside it with its caption and credit underneath. Stories without an image are shown as text only.

**Publishing also messages real people.** After each successful production deployment, a GitHub Action sends every Private Handle subscriber of news.gwcbroker.com one message summarizing every story in the latest edition (see [Subscriber notifications](#subscriber-notifications-private-handle)). Each edition is sent at most once, so an edition that goes live is announced to subscribers, and a later correction is not re-sent.

---

## Publishing news editions

### 1. Editions: usually one a day, sometimes more

- Normally there is **one edition per day**, e.g. a morning edition.
- Later the same day there may be **additional editions**: an update, a breaking-news edition, an evening edition. There may be several.
- **Every edition is a new, separate file** named with its publish date *and* time. Never overwrite or rename an existing edition to publish newer news.
- **Each edition is a complete front page.** The homepage shows only the latest edition, so a later edition must contain **every story that should appear on the homepage**: stories carried over from earlier editions plus new ones, in display order. It is not a list of only what changed.

### 2. Where files go and how they are named

```
content/
  news/
    2026-11-08-0700.json   ← morning edition, 7:00 a.m. MT
    2026-11-08-1530.json   ← later update, 3:30 p.m. MT
    2026-11-08-2015.json   ← evening edition, 8:15 p.m. MT  (latest, so this one shows on the homepage)
    2026-11-09-0700.json
    ...
```

- File name: **`YYYY-MM-DD-HHMM.json`**
  - `YYYY-MM-DD`: the publish date in Mountain Time
  - `HHMM`: the publish time in Mountain Time, **24-hour clock**, hours and minutes, no colon (`0700` = 7:00 a.m., `1530` = 3:30 p.m., `0005` = 12:05 a.m.)
- The file name must match the edition's `publishedAt` timestamp converted to Mountain Time (see below). Example: `publishedAt` `2026-11-08T15:30:00-07:00` → `2026-11-08-1530.json`.
- If a file with that name already exists (two editions in the same minute), wait until the next minute and use the new time. Never overwrite an existing edition.
- Put **nothing else** in `content/news/`: no subfolders, drafts, `.md` files or images (photos go in `public/news-images/`; see step 4). The only other allowed file is `.gitkeep`.

### 3. Which edition is "latest"

The **latest edition is the one with the latest `publishedAt`** timestamp. Its file name is also the latest date and time. That edition is what the homepage shows.

- `publishedAt` must be the actual time you publish. **Never use a future time.** A future timestamp would make the edition "latest" too early and is rejected by validation.
- Two editions may not share the same `publishedAt`.

### 4. File format (schema version 1)

Example file `content/news/2026-11-08-0700.json`:

```json
{
  "schemaVersion": 1,
  "date": "2026-11-08",
  "title": "Morning Briefing — November 8, 2026",
  "subtitle": "Ten leading U.S. and Colorado stories from overnight and the past day.",
  "intro": "Six national stories and four Colorado stories, ranked by prominence and relevance across reputable outlets.",
  "publishedAt": "2026-11-08T07:00:00-07:00",
  "stories": [
    {
      "id": "2026-11-08-fed-holds-rates-steady",
      "headline": "Fed holds rates steady, signals patience into 2027",
      "summary": "The Federal Reserve left its benchmark rate unchanged on Wednesday...",
      "sourceName": "Reuters",
      "sourceUrl": "https://www.reuters.com/markets/us/example-article",
      "category": "Markets",
      "publishedAt": "2026-11-08T06:15:00-07:00",
      "image": {
        "file": "2026-11-08-fed-holds-rates-steady.webp",
        "alt": "The Federal Reserve chair speaks at a podium during a news conference",
        "caption": "the Federal Reserve chair at a news conference in Washington on Nov. 5, 2026.",
        "credit": "Jane Doe/Reuters, via Reuters."
      }
    },
    {
      "id": "2026-11-08-i-70-closure-de-beque",
      "headline": "Semi crash briefly closes eastbound I-70 near De Beque",
      "summary": "A semi hauling a transformer lost its load Saturday afternoon...",
      "sourceName": "KKCO",
      "sourceUrl": "https://www.example.com/kkco/i-70-closure"
    }
  ]
}
```

**Edition fields**

| Field | Required | Type / rule |
|---|---|---|
| `schemaVersion` | yes | The number `1` |
| `date` | yes | `YYYY-MM-DD`, the Mountain Time publish date; **must equal the date in the file name** |
| `title` | yes | Plain text, single line, ≤ 120 chars (e.g. `Morning Briefing — November 8, 2026`, `Afternoon Update — November 8, 2026`) |
| `subtitle` | no | One-line description shown under the title. Plain text, single line, ≤ 300 chars |
| `intro` | no | Short paragraph shown under the date heading (e.g. how stories were chosen, which stories lack photos and why). Plain text, ≤ 1200 chars; line breaks allowed |
| `publishedAt` | yes | When this edition is published: ISO 8601 **with seconds and a UTC offset**. Use the Mountain Time offset: `-07:00` while standard time is in effect (roughly November–March), `-06:00` during daylight saving time (roughly March–November). Converted to Mountain Time, it must match the file name's date and `HHMM`. Must not be in the future. |
| `updatedAt` | no | Same format; set it **only** when correcting an error in an already-published edition (see step 5); must not be earlier than `publishedAt` |
| `stories` | yes | Array of 1–50 story objects, in display order (most important first) |

**Story fields**

| Field | Required | Type / rule |
|---|---|---|
| `id` | yes | Lowercase kebab-case (`a-z`, `0-9`, `-`), ≤ 80 chars, **must start with the date the story first appeared** (`2026-11-08-…`), unique within the edition. **When a story carries over into a later edition, keep the same `id`.** Never change an `id` once published. |
| `headline` | yes | Plain text, single line, ≤ 200 chars |
| `summary` | yes | Plain text, ≤ 800 chars; may contain line breaks; **no HTML, no Markdown** |
| `sourceName` | yes | Publication name, plain text, ≤ 100 chars (e.g. `Reuters`) |
| `sourceUrl` | yes | Full `https://` URL to the original article |
| `category` | no | Plain text, ≤ 40 chars (e.g. `Markets`, `Technology`, `Local`) |
| `publishedAt` | no | When the source published the story; same timestamp format |
| `image` | no | The story's photo; see **Image fields** below. Omit it for a text-only story. |

**Image fields** (inside `image`)

| Field | Required | Type / rule |
|---|---|---|
| `file` | yes | File name of the stored photo in `public/news-images/` (no folder), named after the story: `<story id>.webp`, or `<story id>-2.webp` (`-3`, ...) for a replacement photo. See **Storing photos** below. |
| `alt` | yes | What the photo shows, for screen readers. Plain text, single line, ≤ 300 chars |
| `caption` | no | Describes the photo. Shown as `Photo: <caption> <credit>`, so start lowercase and end with a period (e.g. `supporters at a rally in Denver on Nov. 5, 2026.`). Plain text, ≤ 300 chars |
| `credit` | yes | Photographer and/or agency and outlet, ending with a period (e.g. `Brian Eason, The Colorado Sun.` or `Finn Gomez/Getty Images, via Axios.`). Plain text, ≤ 150 chars |

**Photo rules**

- Use the article's own lead photo, or another photo that genuinely shows the story's subject. Say in `caption` when it is a file photo (e.g. `file photo of ... from July 2026.`).
- **Skip the image** (text-only story) when the photo is blocked, broken, a logo or a generic stock image (e.g. a police light bar). Mention this in `intro` if you like.
- Always credit the photographer/agency and the outlet in `credit`.

**Storing photos**

The site never loads images from news sites. Each photo is **downloaded once, resized, and stored in this repository** as a file in `public/news-images/`. Use the helper, which downloads, converts and names the file correctly:

```bash
npm run news:image -- "<image URL or local file>" <story id>
# e.g.
npm run news:image -- "https://cdn.example.com/photo.jpg" 2026-11-08-fed-holds-rates-steady
```

- It saves `public/news-images/<story id>.webp`: **WebP, 600 px wide** (smaller originals are not enlarged), at most 900 px tall and 150 KB, with camera/location metadata removed. It then prints the `"image"` JSON to put in the story (fill in `alt`, `caption`, `credit`).
- The URL must be the **image file itself** (usually the article's lead image, e.g. its `og:image`), not the article page. If the download fails (blocked, 404, not an image, smaller than 200 px), the helper says why. Then **publish the story without a photo**.
- **Carried-over stories reuse their existing photo file.** Don't download it again. If the helper says the file already exists, just reference it.
- To give a story a **different** photo, run the helper with `--replace`. It saves `<story id>-2.webp` (then `-3`, ...). Point the story's `image.file` at the new name. Never overwrite or delete an existing photo: older editions still use it.
- If you can't run the helper, produce the same result yourself: a WebP file 600 px wide (200–600 px if the original is narrower), ≤ 900 px tall, ≤ 150 KB, saved under the name above. Validation checks all of this.

**Any other field is rejected.** Don't add fields; ask the repository owner to extend the schema instead.

**Content rules**

- Write summaries **in your own words**. Do not paste article text or long quotes. Always link the original in `sourceUrl`.
- Use plain UTF-8 text. Typographic quotes and dashes are fine. No HTML tags, Markdown syntax, emoji-only headlines or tracking parameters in URLs (strip `utm_*`).
- Files must be valid JSON: double quotes, no comments, no trailing commas. Format with 2-space indentation and a final newline.

### 5. New editions vs. corrections

- **New or updated news (any time of day):** create a **new** edition file with the current Mountain Time date and time. Include all stories that should be on the homepage. Carried-over stories keep their `id`, and you may revise their headline or summary.
- **Correcting a mistake in an edition you already published** (a factual error, typo or broken link): edit that edition's file in place and set `updatedAt` to now. Keep `publishedAt` and the file name unchanged. If the edition is still the latest one, the correction appears on the homepage after deployment.
- Never delete or rename edition files.

### 6. What you may change

- ✅ Edition files in `content/news/`.
- ✅ **New** photo files in `public/news-images/` for the stories you publish. Add only; never modify or delete existing photos.
- ❌ Never edit application code, configuration, `package.json`, `package-lock.json`, this file, or anything else. If something outside `content/news/` and `public/news-images/` seems to need a change, stop and report it instead.

### 7. Validate before you commit

From the repository root:

```bash
npm ci                     # first run, or whenever package-lock.json changed
npm run validate:content   # checks every edition file and its photos against the rules above
npm run build              # full production build; also re-runs validation
```

All commands must exit with code 0. `validate:content` prints `✓ <file>` for each good file and lists every problem otherwise, including photos that are missing, the wrong size, or not WebP. (A "Note: ... photos are not used by any edition" line is informational, not an error.) **If any check fails, fix your file and re-run. If you can't fix it, do not commit or push; report the error output.**

Vercel runs the same validation as part of every build. A bad file therefore fails the deployment and **the previous version of the site stays live**. A failed build still counts as a failed publish.

### 8. Commit and push

1. Start from an up-to-date `main`: `git checkout main && git pull --ff-only`
2. Save the new photos (`npm run news:image`), add the new edition file (or correct an existing one), then validate (step 7).
3. Stage only the edition file and the photos you added:
   `git add content/news/2026-11-08-1530.json public/news-images/2026-11-08-*.webp`
   Check with `git status` that nothing else is staged and no new photo is left out.
4. Commit with one of these messages:
   - New edition: `news: publish 2026-11-08 15:30`
   - Correction: `news: fix 2026-11-08 07:00 (<short reason>)`
5. Push straight to `main`: `git push origin main`. If the push is rejected because `main` moved, run `git pull --rebase` and validate again, then push. Never force-push.

#### Owner‑approved automated publisher (PR‑only, content‑only)

This owner‑authorized path supports once‑daily unattended content‑only publishing: an automated publisher prepares a branch and opens a pull request instead of pushing directly to `main`. A conditional automated merge to `main` is permitted only after all gates pass on the exact head commit: the diff matches the strict path allowlist below, content validation and a full build succeed, and all applicable PR checks are green.

- Create a feature branch from `main` and commit only allowed paths:
  - `content/news/<new-file>.json` (a new edition file), and/or
  - `public/news-images/<story-id>*.webp` (new photo files only).
- Do not modify or delete any existing files. Do not change application code, configuration, scripts, workflows, or past editions/photos.
- In the PR, ensure `npm ci`, `npm run validate:content`, and `npm run build` have run successfully on the exact head commit.
- The publishing agent verifies the gates and merges. The owner does not need to send a follow-up to ask for the merge. Vercel does not merge; it deploys after the merge commit is on `main`. This repository does not auto-merge.
  - the diff touches only the allowed paths above;
  - validation and the full build succeed, and every GitHub check on that exact head SHA is green;
  - the head SHA being merged is exactly the reviewed one; no force-push.
- Stay on the task after the pull request is open. As soon as the branch is pushed, watch that head SHA and keep checking its GitHub status until every check is green or one has failed. Do not treat "subscribed to CI, then ended the turn" as waiting: a subscription started after a check has already succeeded does not deliver that success, and the pull request then sits open. Read the status once more in the same turn before stopping for any reason, and merge immediately if it is already green. Preview checks have finished in under a minute; keep checking on that turn for a few minutes before handing the wait off. If you do hand it off, also set a backup check a few minutes later that merges if the checks are green and the pull request is still open.
- Merge that exact head SHA with a merge commit only when the gates above still hold. If a check fails or the diff is wider, do not merge; report why.
- After merge to `main`, Vercel will build and deploy. The edition is not considered published until the production deployment succeeds and `/api/health` and the latest/archive pages show the new edition.

The same PR workflow is available for ongoing once‑daily publishing authorized by the owner. It does not broaden allowed paths or permit editing past editions/photos. This AGENTS.md modification is a setup‑only change; the daily publisher must not edit this file.

### 9. Verify the deployment

A push is **not** published until Vercel has deployed it successfully:

1. Wait for the Vercel check on your commit to finish (typically 1–3 minutes). With the GitHub CLI:
   ```bash
   gh api repos/gclayburg/newsgwcbroker/commits/$(git rev-parse HEAD)/status --jq '.state'
   ```
   `success` means it deployed. `failure` or `error` means it did not. `pending` means the build is still running, so check again shortly.
2. Confirm the site is up: `https://news.gwcbroker.com/api/health` should return HTTP 200 with `{"status":"ok",...}`.
3. Open https://news.gwcbroker.com and confirm it shows **your** edition as the latest: its title appears at the top under a "Latest edition" label, with your headlines and photos. Your edition is also listed first at https://news.gwcbroker.com/editions.
4. The **Notify subscribers** GitHub Action runs automatically after the deployment and messages Private Handle subscribers. You don't need to trigger it. If it fails, mention it in your report; do not re-publish the edition to retry it.

### 10. Reporting

After every run, report one of:

- **Published:** the edition file name (date and time), the number of stories, the commit SHA, and confirmation that the Vercel check succeeded.
- **Failed:** what failed (validation, build, push or deployment), the exact error output, and whether anything was pushed. Never report a failed or unverified run as published.

---

## Developing the site

- `npm run dev` starts the dev server. Other checks: `npm run lint`, `npm run typecheck`, `npm run validate:content`, `npm run build`.
- App code lives in `src/app/`; the health endpoint is `src/app/api/health/route.ts`; the Private Handle subscriber notification is `src/app/api/notify-subscribers/route.ts` (see [Subscriber notifications](#subscriber-notifications-private-handle)).
- `scripts/validate-content.mjs` is the source of truth for the edition schema. Keep it, this file, and any TypeScript types for editions in sync. Bump `schemaVersion` for breaking changes.
- Pages: `src/app/page.tsx` (latest edition), `src/app/editions/page.tsx` (archive), `src/app/editions/[id]/page.tsx` (one edition). Layout in `src/components/edition-view.tsx`; header (Download PDF = print dialog, Copy link, theme toggle) in `src/components/site-chrome.tsx` and `header-actions.tsx`. Editions are loaded by `src/lib/editions.ts`.
- Theme: CSS tokens in `src/app/globals.css`. It follows the OS light/dark setting until the visitor clicks the toggle; that choice is saved in `localStorage("theme")` and applied before paint by an inline script in `layout.tsx`. Use the token colors (`bg-background`, `text-muted`, `border-border`, ...), not Tailwind's `dark:` variant, which ignores the toggle.
- Photos: `image.file` is resolved to `/<NEWS_IMAGES_PATH>/<file>` by `imageUrl()` in `src/lib/editions.ts` (default `news-images`, i.e. `public/news-images/`). They are plain `<img>` tags; files are already sized, so no runtime image optimization is used. Photo rules live in `scripts/lib/news-images.mjs`; conversion (sharp) in `scripts/lib/image-convert.mjs`; the helper is `scripts/prepare-image.mjs` (`npm run news:image`).
- Pages that read `content/news/` must:
  - show the edition with the **greatest `publishedAt`** on the homepage. Compare parsed timestamps, not file names: the name only has minute precision, and Mountain Time repeats the 1 a.m. hour when daylight saving ends;
  - treat each edition as a complete front page (no merging across editions);
  - tolerate an empty folder.

### Subscriber notifications (Private Handle)

Private Handle users who added news.gwcbroker.com receive a message for each new edition, sent through the domain's Private Handle gateway ([Gateway Integration Guide](https://demo1.privatehandle.com/docs/gateway/)).

- **Flow:** Vercel finishes a production deployment and reports it to GitHub as a successful `Vercel` commit status (Vercel does not create GitHub Deployments for this repo). `.github/workflows/notify-subscribers.yml` then runs on `status` (context `Vercel`, state `success`, commit in `main`) and calls `POST https://news.gwcbroker.com/api/notify-subscribers` with `Authorization: Bearer <NOTIFY_SECRET>` and the edition id it expects to be latest. The route (`src/app/api/notify-subscribers/route.ts`) sends one `everyCustomer` batch to the gateway (`POST $GATEWAY_URL/api/owner-message-batches`), and the gateway delivers it to every active subscriber.
- **Message:** built by `src/lib/subscriber-message.ts`: edition title and subtitle, then every story in homepage order (headline, summary, source and link), then a link to the edition page. Summaries are shortened only if the text would exceed the gateway's 16 KB limit. The thread subject is the edition title. It comes in two formats:
  - Editions **before** `PHOTO_MESSAGES_FROM` (a constant in that file; `null` = none yet) get plain text, built exactly as before so their re-runs stay replays.
  - Editions **from** that edition id on get Markdown. Each story's photo is attached and placed with its story (`![alt](attachment:N "Photo: caption credit")`), up to 10 photos and 1 MiB in all, in homepage order. Later stories are text only. All story text is escaped so it shows as written. This needs gateway change PH0402 (`files` in `everyCustomer`); see `docs/specs/gateway-photos-every-customer.md`. The route reads the photos from `public/news-images/`, which `next.config.ts` ships with its function. If one can't be read, it sends nothing and answers `500 photo_unreadable`.
  - Set `PHOTO_MESSAGES_FROM` to a time after the latest published edition, and merge it before the next edition goes out. Midnight of a day (e.g. `"2026-12-12-0000"`) means the first edition published that day. `NOTIFY_PHOTO_MESSAGES_FROM` overrides it for local tests and test gateways only (`off` switches photos off), and is ignored when `VERCEL_ENV=production`. Photo messages start with the first edition of 2026-12-09.
- **At most once per edition:** the gateway batch `requestId` is `edition-<edition id>`, and the gateway sends nothing for a repeated id (`already-sent`). That makes re-runs and code-only deploys harmless. The text must therefore be deterministic: never put the current time or anything random in it. If a corrected edition (or a changed message format) produces different text for the same id, the gateway refuses it, and the route reports `already-sent-content-changed` without sending.
- **Protection:** the route only accepts POST with the bearer secret and refuses everything when `NOTIFY_SECRET` is unset or shorter than 16 characters (the `notify_not_configured` response says which). It refuses to send (dry runs still work) when reading the sandbox. If the deployed site's latest edition differs from the requested `editionId` it sends nothing (`409 edition_mismatch`); the Action retries that a few times while the domain switches over.
- **Delivery stats:** `/analytics` (unlisted, not linked from the site, no login yet, `noindex`) shows live counts for the most recent send: Private Handles sent to, reached, with 2+ devices, refused; device copies delivered, waiting, failed (with failure reasons); and current subscriber totals. It finds the send by its request id with `GET $GATEWAY_URL/api/owner-message-batches?requestId=edition-<id>`, checking the 5 newest editions, so the site stores nothing. It shows counts only, never aliases. Code: `src/app/analytics/page.tsx`, `src/lib/send-stats.ts`. The gateway keeps a batch for 30 days after it completes.
- **Manual run / preview:** GitHub → Actions → *Notify subscribers* → *Run workflow*. "Dry run" (on by default) shows the message without sending it. Tick "preview photos" as well to see the Markdown message with photos for the latest edition, even before `PHOTO_MESSAGES_FROM`. Dry runs list the photos (names and sizes), never their bytes.
- **Configuration** (never commit these values, never use `NEXT_PUBLIC_*`):

  | Where | Name | Value |
  |---|---|---|
  | Vercel env (Production) | `GATEWAY_URL` | `https://register.privatehandle.com/owner/news.gwcbroker.com` |
  | Vercel env (Production) | `GATEWAY_API_KEY` | the gateway's API key (full rights; server-side only) |
  | Vercel env (Production) | `NOTIFY_SECRET` | a random string of 16+ characters, e.g. `openssl rand -hex 32` or a password generator |
  | GitHub repository secret | `NOTIFY_SECRET` | the same value as in Vercel |

- **Automated test:** `npm run build && npm run test:notify` runs the route against a local mock gateway that enforces the batch contract (limits, `attachment:N`, replay and conflict). It covers plain and photo messages, the cutover, and the production guard on the override. `-- --out <dir>` writes the previews. It never contacts a real gateway.
- **Testing locally:** `npm run build`, then start the site with `NOTIFY_SECRET` set and `GATEWAY_URL` pointing at a local mock (plain `http://` is accepted only for `localhost`/`127.0.0.1`), and `POST /api/notify-subscribers` with `{"dryRun":true}` to see the message. Never point a local test at the production gateway unless you mean to message real subscribers.

### Testing locally with the sandbox

Never put test editions in `content/news/` or test photos in `public/news-images/`. Use the sandbox instead. It holds made-up editions in `.sandbox/news/` and their photos in `public/news-images-sandbox/` (both git-ignored). The site reads them when `NEWS_CONTENT_DIR=.sandbox/news` and `NEWS_IMAGES_PATH=news-images-sandbox` are set (the `*:sandbox` scripts do this):

```bash
npm run sandbox:seed      # replace the sandbox with ~4 days of made-up editions (--days N, --seed N)
npm run dev:sandbox       # dev server reading .sandbox/news; header shows a SANDBOX badge
npm run sandbox:publish   # add an edition stamped "now", like Grok Bot would; reload to see it as latest
npm run sandbox:list      # list sandbox editions (★ = latest)
npm run sandbox:clear     # delete the sandbox
npm run build:sandbox     # production build from the sandbox (then npm start); run npm run build afterwards to go back
```

`scripts/sandbox.mjs` refuses to write inside `content/` or `public/news-images/`. Sandbox stories, outlets and towns are fictional, and links go to `example.com`. Photos are downloaded once from the placeholder service picsum.photos (needs internet) and converted with the same code as `npm run news:image`, so they match real photos exactly (600 px WebP). A photo that fails to download makes its story text-only.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
