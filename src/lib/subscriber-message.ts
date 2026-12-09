// Builds the Private Handle message sent to every subscriber when an edition
// is published (see src/app/api/notify-subscribers/route.ts).
//
// The text MUST be deterministic for a given edition: the gateway treats a
// repeated requestId with identical content as a replay (nothing is re-sent),
// so never put the current time or anything random in it.
//
// Two formats: editions before PHOTO_MESSAGES_FROM get the original plain text
// (buildSubscriberMessage, unchanged so their re-runs stay exact replays);
// editions from it on get Markdown with the story photos attached
// (buildPhotoMessage).

import type { Edition, Story } from "@/lib/editions";
import { SITE_URL } from "@/lib/site";

/** Gateway limit for message text (sending.md §2.2). */
export const MAX_TEXT_BYTES = 16_384;
/** Gateway limit for a thread subject (sending.md §2.3). */
const MAX_SUBJECT_CHARS = 200;

/** Gateway limits for attachments on one message (sending.md §2.4). */
export const MAX_FILES = 10;
export const MAX_FILES_BYTES = 1_048_576;

/**
 * First edition sent as Markdown with story photos: an edition id, compared
 * with edition ids (which sort by publish time), so midnight of a day, e.g.
 * "2026-12-12-0000", means "the first edition published that day". Every
 * earlier edition keeps the plain-text message,
 * byte for byte, so re-runs for it stay harmless replays. null = no edition
 * gets photos yet. Agreed with the gateway side before it is set: see
 * docs/specs/gateway-photos-every-customer.md (§6.4).
 */
export const PHOTO_MESSAGES_FROM: string | null = "2026-12-09-0000";

export type MessageFile = { fileName: string; fileData: string };
/** A photo attached to the message (for logs and dry runs: no bytes). */
export type AttachedPhoto = { storyId: string; fileName: string; bytes: number };

export type SubscriberMessage = {
  /** Batch request id, derived from the edition so retries never double-send. */
  requestId: string;
  subject: string;
  text: string;
  /** "markdown" is sent to the gateway as format; "text" sends no format (plain). */
  format: "text" | "markdown";
  /** Attachments, in attachment:N order (empty for plain-text messages). */
  files: MessageFile[];
  photos: AttachedPhoto[];
  /** Which fallback was needed to fit the size limit ("full" = nothing dropped). */
  detail: "full" | "short-summaries" | "headlines" | "headlines-no-links" | "truncated";
};

export function editionUrl(edition: Edition): string {
  return `${SITE_URL}/editions/${edition.id}`;
}

/** Gateway request id: 1–64 chars of A–Z a–z 0–9 _ - (api-basics.md §6). */
export function requestIdFor(edition: Edition): string {
  return `edition-${edition.id}`;
}

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

function shorten(s: string, max: number): string {
  const flat = s.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/, "")}…`;
}

type Detail = Exclude<SubscriberMessage["detail"], "truncated">;

function storyBlock(story: Story, n: number, detail: Detail): string {
  const lines = [`${n}. ${story.headline}`];
  if (detail === "full") lines.push(story.summary.trim());
  if (detail === "short-summaries") lines.push(shorten(story.summary, 240));
  lines.push(
    detail === "headlines-no-links"
      ? `(${story.sourceName})`
      : `${story.sourceName}: ${story.sourceUrl}`,
  );
  return lines.join("\n");
}

function render(edition: Edition, detail: Detail): string {
  const head = [edition.title];
  if (edition.subtitle) head.push(edition.subtitle);
  const blocks = edition.stories.map((s, i) => storyBlock(s, i + 1, detail));
  return [head.join("\n"), ...blocks, `Read the full edition: ${editionUrl(edition)}`].join(
    "\n\n",
  );
}

/** Every story in the edition, in homepage order, shortened only if needed to fit. */
export function buildSubscriberMessage(edition: Edition): SubscriberMessage {
  const base = {
    requestId: requestIdFor(edition),
    subject: shorten(edition.title, MAX_SUBJECT_CHARS),
    format: "text" as const,
    files: [],
    photos: [],
  };
  const tiers: Detail[] = ["full", "short-summaries", "headlines", "headlines-no-links"];
  for (const detail of tiers) {
    const text = render(edition, detail);
    if (bytes(text) <= MAX_TEXT_BYTES) return { ...base, text, detail };
  }
  // Last resort (only possible with ~50 very long headlines): cut at a
  // character boundary and keep the edition link.
  const tail = `\n\n…\n\nRead the full edition: ${editionUrl(edition)}`;
  let chars = Array.from(render(edition, "headlines-no-links")); // code points, not UTF-16 units
  while (bytes(chars.join("")) + bytes(tail) > MAX_TEXT_BYTES) chars = chars.slice(0, -64);
  const text = chars.join("");
  return { ...base, text: text + tail, detail: "truncated" };
}

// ---------------------------------------------------------------------------
// Markdown message with story photos (editions from PHOTO_MESSAGES_FROM on).
//
// The gateway draws ![alt](attachment:N "caption") with file N of the message's
// files; it never fetches pictures from the web, so each photo travels in the
// message. Up to MAX_FILES photos and MAX_FILES_BYTES in all, in homepage
// order; stories past that are sent as text only.
// ---------------------------------------------------------------------------

/**
 * The first edition that gets the photo message. NOTIFY_PHOTO_MESSAGES_FROM
 * overrides the constant for local tests and test gateways only ("off" = no
 * edition gets photos): it is ignored in Vercel Production, where the
 * reviewed constant decides.
 */
export function photoMessagesFrom(): string | null {
  const override = process.env.NOTIFY_PHOTO_MESSAGES_FROM?.trim();
  if (override && process.env.VERCEL_ENV !== "production") return override === "off" ? null : override;
  return PHOTO_MESSAGES_FROM;
}

/** Edition ids sort by publish time (YYYY-MM-DD-HHMM, Mountain Time). */
export function usesPhotoMessage(edition: Edition, from = photoMessagesFrom()): boolean {
  return from !== null && edition.id >= from;
}

/** Thrown when a story photo can't be read; the message is not sent. */
export class PhotoReadError extends Error {
  readonly fileName: string;
  constructor(fileName: string, cause: unknown) {
    super(`Cannot read photo ${fileName}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.fileName = fileName;
  }
}

/**
 * Escape text for Markdown so it shows exactly as written: emphasis, links,
 * code, HTML, entities, headings, quotes and list markers. Also the advice of
 * the gateway guide (sending.md §2.2.1).
 */
export function escapeMarkdown(s: string): string {
  return s
    .replace(/[\\`*_[\]<>|~#]/g, "\\$&")
    .replace(/&(?=#?[a-z0-9]+;)/gi, "\\&")
    .split("\n")
    .map((line) =>
      line
        .replace(/^(\s*)([-+=>])/, "$1\\$2")
        .replace(/^(\s*\d{1,9})([.)])/, "$1\\$2"),
    )
    .join("\n");
}

/** A link title ("..."): only backslash, quote and entities are special there. */
function escapeTitle(s: string): string {
  return s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\"]/g, "\\$&")
    .replace(/&(?=#?[a-z0-9]+;)/gi, "\\&");
}

/** Link destinations end at ")" or whitespace, so encode those. */
function linkUrl(url: string): string {
  return url.replace(/[()<>\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

type Selected = { files: MessageFile[]; photos: AttachedPhoto[]; index: Map<number, number> };

/** Photos of the first `count` stories, in order, within the gateway's limits. */
function selectPhotos(edition: Edition, readPhoto: (file: string) => Buffer, count: number): Selected {
  const sel: Selected = { files: [], photos: [], index: new Map() };
  let total = 0;
  edition.stories.slice(0, count).forEach((story, i) => {
    if (!story.image || sel.files.length >= MAX_FILES) return;
    let data: Buffer;
    try {
      data = readPhoto(story.image.file);
    } catch (err) {
      throw new PhotoReadError(story.image.file, err);
    }
    if (total + data.length > MAX_FILES_BYTES) return;
    total += data.length;
    sel.index.set(i, sel.files.length);
    sel.files.push({ fileName: story.image.file, fileData: data.toString("base64") });
    sel.photos.push({ storyId: story.id, fileName: story.image.file, bytes: data.length });
  });
  return sel;
}

function markdownStory(story: Story, n: number, detail: Detail, attachment?: number): string {
  const parts = [`## ${n}. ${escapeMarkdown(flat(story.headline))}`];
  if (story.image && attachment !== undefined) {
    const { alt, caption, credit } = story.image;
    const title = `Photo: ${caption ? `${flat(caption)} ` : ""}${flat(credit)}`;
    parts.push(`![${escapeMarkdown(flat(alt))}](attachment:${attachment} "${escapeTitle(title)}")`);
  }
  if (detail === "full") parts.push(escapeMarkdown(story.summary.trim()));
  if (detail === "short-summaries") parts.push(escapeMarkdown(shorten(story.summary, 240)));
  parts.push(
    detail === "headlines-no-links"
      ? `\\(${escapeMarkdown(flat(story.sourceName))}\\)`
      : `Source: [${escapeMarkdown(flat(story.sourceName))}](${linkUrl(story.sourceUrl)})`,
  );
  return parts.join("\n\n");
}

function renderMarkdown(edition: Edition, detail: Detail, sel: Selected, count: number): string {
  const head = [`# ${escapeMarkdown(flat(edition.title))}`];
  if (edition.subtitle) head.push(escapeMarkdown(flat(edition.subtitle)));
  const blocks = edition.stories
    .slice(0, count)
    .map((s, i) => markdownStory(s, i + 1, detail, sel.index.get(i)));
  const more = edition.stories.length - count;
  const tail = [
    ...(more > 0 ? [`…and ${more} more ${more === 1 ? "story" : "stories"}.`] : []),
    `[Read the full edition](${linkUrl(editionUrl(edition))})`,
  ];
  return [...head, ...blocks, ...tail].join("\n\n");
}

/**
 * Every story in homepage order as Markdown, each with its photo attached when
 * it has one (within MAX_FILES / MAX_FILES_BYTES). Shortened like the plain
 * message if the text would exceed MAX_TEXT_BYTES. Deterministic: the same
 * edition and photo files always give the same text and files.
 */
export function buildPhotoMessage(
  edition: Edition,
  readPhoto: (file: string) => Buffer,
): SubscriberMessage {
  const base = {
    requestId: requestIdFor(edition),
    subject: shorten(edition.title, MAX_SUBJECT_CHARS),
    format: "markdown" as const,
  };
  const all = edition.stories.length;
  const sel = selectPhotos(edition, readPhoto, all);
  const tiers: Detail[] = ["full", "short-summaries", "headlines", "headlines-no-links"];
  for (const detail of tiers) {
    const text = renderMarkdown(edition, detail, sel, all);
    if (bytes(text) <= MAX_TEXT_BYTES) return { ...base, text, files: sel.files, photos: sel.photos, detail };
  }
  // Last resort (only possible with ~50 very long headlines): drop whole
  // stories from the end, and their photos with them.
  for (let count = all - 1; count >= 1; count--) {
    const part = selectPhotos(edition, readPhoto, count);
    const text = renderMarkdown(edition, "headlines-no-links", part, count);
    if (bytes(text) <= MAX_TEXT_BYTES) {
      return { ...base, text, files: part.files, photos: part.photos, detail: "truncated" };
    }
  }
  throw new Error("Edition title too long for a subscriber message");
}
