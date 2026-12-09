#!/usr/bin/env node
// End-to-end test of POST /api/notify-subscribers against a local MOCK gateway.
// Nothing is sent to a real gateway or to real subscribers.
//
//   npm run build            # first: tests the production build
//   npm run test:notify      # or: node scripts/test-notify.mjs [--out <dir>]
//
// The mock enforces the gateway contract the route relies on (owner message
// batches with everyCustomer, including `files` from gateway change PH0402):
// request id format, field allowlist, text and attachment limits, attachment:N
// references, and request-id replay / conflict. --out writes the previewed
// messages (text and photos) to a folder for a human to look at.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = process.argv.includes("--out") ? path.resolve(process.argv[process.argv.indexOf("--out") + 1]) : null;
const SECRET = "test-secret-0123456789abcdef";
const API_KEY = "test-gateway-key";
const MAX_TEXT_BYTES = 16_384;
const MAX_FILES = 10;
const MAX_FILES_BYTES = 1_048_576;

let failures = 0;
function check(ok, what, detail) {
  console.log(`${ok ? "✓" : "✗"} ${what}${!ok && detail !== undefined ? `\n    ${JSON.stringify(detail).slice(0, 600)}` : ""}`);
  if (!ok) failures++;
}

// --- mock gateway -----------------------------------------------------------

function validateBatch(body) {
  const err = (field, error = "invalid_request") => ({ status: 400, body: { error, field } });
  if (typeof body?.requestId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.requestId)) return err("requestId");
  const keys = Object.keys(body).filter((k) => k !== "requestId");
  if (keys.length !== 1 || keys[0] !== "everyCustomer") return err("items");
  const ec = body.everyCustomer;
  const allowed = ["text", "format", "thread", "deliveryDeadlineSeconds", "phapp", "files"];
  for (const k of Object.keys(ec)) if (!allowed.includes(k)) return err(`everyCustomer.${k}`);
  for (const [k, v] of Object.entries(ec)) if (v === null) return err(`everyCustomer.${k}`);
  if (typeof ec.text !== "string" || !ec.text || Buffer.byteLength(ec.text) > MAX_TEXT_BYTES) return err("everyCustomer.text");
  if ("format" in ec && ec.format !== "markdown") return err("everyCustomer.format");
  if (typeof ec.thread?.subject !== "string" || !ec.thread.subject || ec.thread.subject.length > 200) return err("everyCustomer.thread");
  if ("files" in ec) {
    if (!Array.isArray(ec.files) || ec.files.length < 1 || ec.files.length > MAX_FILES) return err("everyCustomer.files");
    let total = 0;
    for (const f of ec.files) {
      if (typeof f.fileName !== "string" || !f.fileName || f.fileName.length > 255) return err("everyCustomer.files");
      if (typeof f.fileData !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.fileData)) return err("everyCustomer.files");
      total += Buffer.from(f.fileData, "base64").length;
    }
    if (total > MAX_FILES_BYTES) return { status: 413, body: { error: "attachment_too_large" } };
  }
  return null;
}

function startMockGateway() {
  const batches = new Map(); // requestId -> { hash, batchId }
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers["x-gateway-api-key"] !== API_KEY) return reply(401, { error: "unauthorized" });
    if (req.method !== "POST" || req.url !== "/api/owner-message-batches") return reply(404, { error: "not_found" });
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return reply(400, { error: "invalid_json" });
    }
    requests.push(body);
    const invalid = validateBatch(body);
    if (invalid) return reply(invalid.status, invalid.body);
    // Content = requestId + everyCustomer, compared by JSON value (key order ignored).
    const canon = (v) =>
      Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
    const hash = createHash("sha256").update(JSON.stringify(canon(body))).digest("hex");
    const seen = batches.get(body.requestId);
    if (seen && seen.hash !== hash) return reply(409, { error: "request_id_conflict" });
    if (seen) return reply(200, { batchId: seen.batchId, requestId: body.requestId, target: "everyCustomer", state: "complete" });
    const batchId = createHash("sha256").update(body.requestId).digest("hex").slice(0, 32);
    batches.set(body.requestId, { hash, batchId });
    reply(202, { batchId, requestId: body.requestId, target: "everyCustomer", state: "in_progress" });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, port: server.address().port, requests, reset: () => (batches.clear(), (requests.length = 0)) }),
    ),
  );
}

// --- the site under test ------------------------------------------------------

async function startSite(gatewayPort, env = {}) {
  const port = 3400 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, [path.join(ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(port)], {
    cwd: ROOT,
    env: {
      ...process.env,
      GATEWAY_URL: `http://127.0.0.1:${gatewayPort}`,
      GATEWAY_API_KEY: API_KEY,
      NOTIFY_SECRET: SECRET,
      VERCEL_ENV: "",
      NOTIFY_PHOTO_MESSAGES_FROM: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${base}/api/health`);
      return { base, stop: () => child.kill(), log: () => log };
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  child.kill();
  throw new Error(`next start did not come up:\n${log}`);
}

async function notify(base, body, auth = SECRET) {
  const res = await fetch(`${base}/api/notify-subscribers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

// --- expectations -----------------------------------------------------------

function latestEdition() {
  const dir = path.join(ROOT, "content/news");
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(f))
    .map((f) => ({ id: f.slice(0, -5), ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];
}

/** The photos the message should carry: in story order, within the limits. */
function expectedPhotos(edition) {
  const out = [];
  let total = 0;
  for (const s of edition.stories) {
    if (!s.image || out.length >= MAX_FILES) continue;
    const size = fs.statSync(path.join(ROOT, "public/news-images", s.image.file)).size;
    if (total + size > MAX_FILES_BYTES) continue;
    total += size;
    out.push({ storyId: s.id, fileName: s.image.file, bytes: size });
  }
  return out;
}

function checkMarkdown(text, edition, photos, label) {
  const refs = [...text.matchAll(/!\[[^\]]*\]\(attachment:(\d+) "[^"]*"\)/g)].map((m) => Number(m[1]));
  check(
    JSON.stringify(refs) === JSON.stringify(photos.map((_, i) => i)),
    `${label}: every photo is placed once, in order (attachment:0..${photos.length - 1})`,
    refs,
  );
  const headings = [...text.matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]));
  check(headings.length === edition.stories.length, `${label}: one heading per story (${edition.stories.length})`, headings);
  check(/^# /.test(text) && text.includes("[Read the full edition](https://news.gwcbroker.com/editions/"), `${label}: title and edition link`);
  check(!/<[a-z]/i.test(text.replace(/\\</g, "")), `${label}: no raw HTML`);
}

// --- run --------------------------------------------------------------------

if (!fs.existsSync(path.join(ROOT, ".next/BUILD_ID"))) {
  console.error("No production build found: run `npm run build` first.");
  process.exit(1);
}
const edition = latestEdition();
const photos = expectedPhotos(edition);
console.log(`Latest edition ${edition.id}: ${edition.stories.length} stories, ${photos.length} photos expected\n`);
const gw = await startMockGateway();

// The reviewed cutover in src/lib/subscriber-message.ts (null = none).
const gate = fs.readFileSync(path.join(ROOT, "src/lib/subscriber-message.ts"), "utf8")
  .match(/export const PHOTO_MESSAGES_FROM: string \| null = (null|"([^"]+)")/);
if (!gate) throw new Error("PHOTO_MESSAGES_FROM not found in src/lib/subscriber-message.ts");
const gateFrom = gate[2] ?? null;

// 1. Before the cutover (photos switched off with the test override): plain
//    text, exactly as before.
let site = await startSite(gw.port, { NOTIFY_PHOTO_MESSAGES_FROM: "off" });
try {
  console.log("Before the first photo edition (photos switched off):");
  let r = await notify(site.base, { dryRun: true }, "wrong-secret-0000000000");
  check(r.status === 401, "wrong secret is refused", r);

  r = await notify(site.base, { editionId: edition.id, dryRun: true });
  check(r.status === 200 && r.body.format === "text" && r.body.photos.length === 0, "dry run: plain text, no photos", r.body.format);
  const plain = r.body.text;
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${edition.id}-plain.txt`), plain);
  }

  r = await notify(site.base, { photos: true });
  check(r.status === 400 && r.body.error === "photos_preview_requires_dry_run", "photos preview without dry run is refused", r);

  r = await notify(site.base, { editionId: edition.id, dryRun: true, photos: true });
  check(r.status === 200 && r.body.format === "markdown", "dry run with photos: Markdown preview", r.body);
  check(JSON.stringify(r.body.photos) === JSON.stringify(photos), "preview attaches the expected photos", r.body.photos);
  check(r.body.textBytes <= MAX_TEXT_BYTES && r.body.photoBytes <= MAX_FILES_BYTES, `preview within limits (${r.body.textBytes} B text, ${r.body.photoBytes} B photos)`);
  check(!("files" in r.body) && !JSON.stringify(r.body).includes("fileData"), "dry run returns no photo bytes");
  checkMarkdown(r.body.text, edition, photos, "preview");
  check(gw.requests.length === 0, "dry runs send nothing to the gateway", gw.requests.length);
  if (OUT) {
    fs.writeFileSync(path.join(OUT, `${edition.id}-photos.md`), r.body.text);
    for (const p of photos) fs.copyFileSync(path.join(ROOT, "public/news-images", p.fileName), path.join(OUT, p.fileName));
  }

  r = await notify(site.base, { editionId: edition.id });
  check(r.status === 202 && r.body.status === "sent", "send: accepted by the gateway", r);
  const sent = gw.requests.at(-1);
  check(
    sent && JSON.stringify(Object.keys(sent.everyCustomer).sort()) === JSON.stringify(["deliveryDeadlineSeconds", "text", "thread"]),
    "plain send carries exactly the fields it always did (no format, no files)",
    sent && Object.keys(sent.everyCustomer),
  );
  check(sent?.everyCustomer.text === plain, "sent text equals the dry run");
  r = await notify(site.base, { editionId: edition.id });
  check(r.status === 200 && r.body.status === "already-sent", "repeat: replay, nothing new sent", r.body);
  r = await notify(site.base, { editionId: "2000-01-01-0000" });
  check(r.status === 409 && r.body.error === "edition_mismatch", "an older edition id is refused", r.body);
} finally {
  site.stop();
}

// 2. After the cutover: Markdown with photos.
site = await startSite(gw.port, { NOTIFY_PHOTO_MESSAGES_FROM: edition.id });
try {
  console.log("\nFrom the first photo edition on (NOTIFY_PHOTO_MESSAGES_FROM = latest edition):");
  let r = await notify(site.base, { editionId: edition.id });
  check(
    r.status === 200 && r.body.status === "already-sent-content-changed",
    "an edition already sent as plain text is NOT re-sent with photos",
    r.body,
  );

  gw.reset();
  r = await notify(site.base, { editionId: edition.id, dryRun: true });
  check(r.status === 200 && r.body.format === "markdown" && r.body.photoMessagesFrom === edition.id, "dry run: Markdown with photos", r.body.format);
  const preview = r.body.text;
  r = await notify(site.base, { editionId: edition.id });
  check(r.status === 202 && r.body.status === "sent", "send with photos: accepted by the gateway", r);
  const sent = gw.requests.at(-1)?.everyCustomer;
  check(sent?.format === "markdown" && sent.text === preview, "sent as Markdown, text equals the dry run");
  check(
    photos.length === 0 ? !("files" in sent) : sent.files?.length === photos.length,
    `carries ${photos.length} files`,
    sent?.files?.map((f) => f.fileName),
  );
  const sameBytes = (sent.files ?? []).every(
    (f, i) => f.fileName === photos[i].fileName && Buffer.from(f.fileData, "base64").equals(fs.readFileSync(path.join(ROOT, "public/news-images", f.fileName))),
  );
  check(sameBytes, "each file is the stored photo, byte for byte");
  r = await notify(site.base, { editionId: edition.id });
  check(r.status === 200 && r.body.status === "already-sent", "repeat: replay (the message is deterministic)", r.body);
} finally {
  site.stop();
}

// 3. The override is ignored in Vercel Production: the reviewed constant decides.
const constantSendsPhotos = gateFrom !== null && edition.id >= gateFrom;
site = await startSite(gw.port, {
  NOTIFY_PHOTO_MESSAGES_FROM: constantSendsPhotos ? "off" : edition.id,
  VERCEL_ENV: "production",
});
try {
  console.log(`\nIn Vercel Production the test override is ignored (PHOTO_MESSAGES_FROM = ${JSON.stringify(gateFrom)}):`);
  const r = await notify(site.base, { editionId: edition.id, dryRun: true });
  const want = constantSendsPhotos ? "markdown" : "text";
  check(
    r.status === 200 && r.body.format === want && r.body.photoMessagesFrom === gateFrom,
    `dry run: ${want} for ${edition.id}, as PHOTO_MESSAGES_FROM decides`,
    r.body.format,
  );
} finally {
  site.stop();
}

gw.server.close();
if (OUT) console.log(`\nPreviews written to ${OUT}`);
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
