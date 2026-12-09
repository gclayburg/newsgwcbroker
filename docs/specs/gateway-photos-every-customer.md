# Spec: story photos in the every-subscriber news message

| | |
|---|---|
| Status | **Draft.** Open for discussion in this spec's pull request |
| Requested by | news.gwcbroker.com (repository `gclayburg/newsgwcbroker`) |
| Needs a change in | Private Handle Gateway (`POST /api/owner-message-batches`) |
| Then changes | this site's subscriber notification (`src/lib/subscriber-message.ts`, `src/app/api/notify-subscribers/route.ts`) |

## 1. Background: how editions reach subscribers today

1. Every morning (about 06:05 Mountain Time) a new edition is merged to `main`. Vercel deploys it.
2. The *Notify subscribers* GitHub Action sees the successful `Vercel` commit status. It calls this site's `POST /api/notify-subscribers`.
3. That route makes **one** gateway call:

   ```json
   POST {GATEWAY_URL}/api/owner-message-batches
   {
     "requestId": "edition-2026-12-08-0608",
     "everyCustomer": {
       "text": "<plain text: title, subtitle, every story's headline, summary, source and link>",
       "thread": { "subject": "Morning Briefing — December 8, 2026", "kind": "edition" },
       "deliveryDeadlineSeconds": 172800
     }
   }
   ```

4. The message is **plain text only**. The website shows a photo beside most stories, but subscribers don't see any of them.

## 2. Problem

We want each story's photo in the subscriber message, placed with its story. The gateway guide describes everything we need except one point:

- `"format": "markdown"` works in `everyCustomer` (sending guide §2.2.1).
- Pictures come only from attachments (`files`), placed with `![alt](attachment:N "caption")`. Remote image URLs are never fetched.
- **`files` is refused inside `everyCustomer`:** "There is no file attachment on an every-customer message." (sending guide §3).

The documented workaround is to send `items` batches. We would page through `GET /api/scim/v2/Users?filter=active eq true`, then send one item per subscriber, each carrying its own copy of the photos. We'd rather not build that:

- **Every subscriber gets a full copy.** About 250 KB of base64 per item means about 80 items per request under the 32 MiB body limit, so several batch requests per edition.
- **The send-once guard gets harder.** It is now one request id per edition (`edition-<id>`). It would become per-item ids, plus extra checks so a code-only deploy can't re-send an edition.
- **`/analytics` would need rework.** It reads one batch by request id, and would have to add up several batches.
- **It handles subscriber aliases.** The site never has to touch them today.

## 3. Request

**Allow `files` in an `everyCustomer` batch,** with the same meaning and limits as in a single owner message. Proposed request:

```json
POST {GATEWAY_URL}/api/owner-message-batches
{
  "requestId": "edition-2026-12-09-0605",
  "everyCustomer": {
    "format": "markdown",
    "text": "# Morning Briefing — December 9, 2026\n\n## 1. Headline one\n\n![Alt text](attachment:0 \"photo caption. Photographer/Outlet.\")\n\nSummary in our own words.\n\n[Reuters](https://www.reuters.com/...)\n\n## 2. Headline two (no photo)\n\n...",
    "files": [
      { "fileName": "2026-12-09-story-one.webp", "fileData": "<base64>" },
      { "fileName": "2026-12-09-story-three.webp", "fileData": "<base64>" }
    ],
    "thread": { "subject": "Morning Briefing — December 9, 2026", "kind": "edition" },
    "deliveryDeadlineSeconds": 172800
  }
}
```

The behavior we'd expect (please confirm or correct each point):

1. **Limits:** the same as for a single message: 1–10 files, decoded total at most 1 MiB by default. Exceeding them returns `400`/`413` and nothing is stored.
2. **Placement:** `attachment:N` places file `N`, the same as in a single message. Files the text doesn't place are drawn below the text.
3. **Idempotency:** `files` is part of the batch content. The same `requestId` with the same content is a `200` replay. Different content is a `409 request_id_conflict`, and nothing is sent.
4. **Batch lookup is unchanged:** `GET /api/owner-message-batches?requestId=…` returns the same view. A per-message view lists file names and sizes, as today.
5. **Pacing:** the current rate is fine for us.
6. **Storage:** up to the gateway. Storing the files once per batch instead of once per subscriber would be our preference, but it isn't required.

If a different design suits the gateway better, for example uploading a file once and referencing it by id, that's fine. Please describe the contract and we will build to it.

## 4. Our numbers

Measured from all 28 editions published so far (2026-11 to 2026-12-08):

| | Typical | Maximum seen | Hard limit on our side |
|---|---|---|---|
| Stories per edition | 10 | 10 | 50 (schema) |
| Photos per edition | 3–8 | 10 | We will send at most 10 |
| One photo | 5–50 KB | 74 KB | 150 KB, WebP, 600 px wide, ≤ 900 px tall |
| All photos in an edition | 124 KB average | 285 KB | We will keep the total ≤ 1 MiB |
| Message text (plain today) | about 8 KB | 9.7 KB | 16,384 bytes (gateway limit); longer text is shortened as today |

Photos are already resized and stripped of camera and location metadata before they are committed. If an edition has more than 10 photos, or more than 1 MiB of them, the extra stories are sent as text only, in homepage order.

## 5. Must not break

- An `everyCustomer` batch **without** `files` must behave exactly as today, so the change is backward compatible.
- Request-id replay and conflict behavior (§3, point 3). The site relies on it to send each edition at most once.
- `GET /api/owner-message-batches?requestId=…` and the batch `counts` and `items` fields, which `/analytics` reads.
- Notifications and conversation lists still show plain text, with pictures as alt text.

## 6. Changes on the news site (after the gateway ships)

1. `src/lib/subscriber-message.ts`:
   - Render Markdown, escaping every headline, summary and source.
   - Put the photo with its story, with the caption and credit as the picture caption.
   - Pick the files within the 10-file and 1 MiB limits.
   - Keep the existing size tiers so the text stays within 16 KB. The output must stay deterministic: no time stamps or random values.
2. `src/app/api/notify-subscribers/route.ts`:
   - Send `format` and `files`.
   - Read the photos from the deployment, which needs `public/news-images` included in the function bundle.
   - Dry runs return the text and the file names and sizes, not the bytes.
3. `AGENTS.md` (*Subscriber notifications*): describe the new message.
4. **Switching over can't double-send.** For an edition already sent as plain text, the new content conflicts with the stored batch. The route reports `already-sent-content-changed`, and nothing is sent. The first edition with photos is the first one published after the change is deployed.

## 7. Test plan

1. **Gateway:**
   - Deploy the change on a non-production gateway instance, with a test domain and test subscribers.
   - Check `400`/`413` for 11 files and for more than 1 MiB.
   - Check `200` on replay and `409` on changed content.
2. **Rendering:** send one Markdown message with 2–3 WebP attachments to a test subscriber. Check that photos appear in place in each Private Handle app (desktop, mobile), and that notifications fall back to alt text.
3. **News site:**
   - Run unit tests of the message builder covering escaping, the file limits and determinism.
   - Run a dry run against a local mock gateway.
   - Run one real send from a preview build to the **test** gateway domain only.
4. **Production:**
   - Only after both sides are deployed.
   - The next morning edition is the first real send.
   - Verify it with `/analytics` and by viewing the message as a subscriber.

No test may send to the production `news.gwcbroker.com` domain before step 4.

## 8. Rollout

1. The gateway ships the change to production. It is backward compatible, so nothing changes for the site yet.
2. The gateway side confirms in the pull request thread: the date it went live, the final contract and limits, and anything that differs from §3.
3. The news site change is finished, reviewed and merged by the repository owner. It is deployed **after** that morning's notification, so the next morning edition is the first with photos.
4. The next morning: check `/analytics`, and view the message as a subscriber.

**Rollback:** revert the news site change. The gateway change can stay, since messages without files are unaffected.

## 9. Open questions for the gateway side

1. Is `files` in `everyCustomer` acceptable, or do you prefer another design (§3)?
2. Is the production gateway (`register.privatehandle.com`) on the same version as the guide at `demo1.privatehandle.com/docs/gateway/`? Is `"format": "markdown"` already live in production?
3. Which Private Handle apps show Markdown and inline attachment images today? What does an older app show?
4. Is there a test instance and test domain the news site can use for steps 1–3 of the test plan?
5. Do any limits change for an every-customer message with files: pacing, the 10,000-recipient cap, request-id retention, or storage time?

## 10. How we coordinate

- **This spec's pull request is the shared thread.** The news site side is watching it and is notified of every comment and review.
- **Decisions** are recorded by editing this file in the same pull request, so the spec always shows the current agreement.
- **The repository is public.** Never post API keys, secrets, `NOTIFY_SECRET`, subscriber aliases or other subscriber data in the thread.
- **Approvals stay with the owners.** Merging and deploying each side, and any send to real subscribers, need the owner's approval on that side.
