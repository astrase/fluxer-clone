// Discord -> Fluxer clone v1.5
// - 1 channel, latest N messages, oldest first
// - Resumable via clone-state.json (per-message, per-chunk)
// - Attachments over the per-post byte budget are split across follow-up posts
// Pure Node.js (fetch built-in). No npm packages needed.
// Env: DISCORD_BOT_TOKEN, FLUXER_BOT_TOKEN, DISCORD_SOURCE_CHANNEL_ID,
//      FLUXER_TARGET_CHANNEL_ID, CLONE_LIMIT (default 100)
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const DISCORD_TOKEN = process.env.DISCORD_BOT_TOKEN;
const FLUXER_TOKEN = process.env.FLUXER_BOT_TOKEN;
const SRC = process.env.DISCORD_SOURCE_CHANNEL_ID;
const DST = process.env.FLUXER_TARGET_CHANNEL_ID;
const LIMIT = Number(process.env.CLONE_LIMIT ?? 100);
const MAX_FILE = 20 * 1024 * 1024; // measured: single 20MB file OK, 50MB = 413
const POST_BUDGET = 18 * 1024 * 1024; // total bytes of attachments per Fluxer post
const STATE_FILE = "clone-state.json";
const DELAY_MS = 1200;

for (const [name, v] of Object.entries({
  DISCORD_BOT_TOKEN: DISCORD_TOKEN,
  FLUXER_BOT_TOKEN: FLUXER_TOKEN,
  DISCORD_SOURCE_CHANNEL_ID: SRC,
  FLUXER_TARGET_CHANNEL_ID: DST,
})) {
  if (!v) {
    console.error(`Missing env: ${name}`);
    process.exit(1);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let state = { done: {} };
if (existsSync(STATE_FILE)) {
  try {
    state = JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {}
}
const saveState = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

async function discordFetchHistory() {
  const all = [];
  let before = undefined;
  while (all.length < LIMIT) {
    const n = Math.min(100, LIMIT - all.length);
    const url = new URL(`https://discord.com/api/v10/channels/${SRC}/messages`);
    url.searchParams.set("limit", String(n));
    if (before) url.searchParams.set("before", before);
    const res = await fetch(url, { headers: { Authorization: `Bot ${DISCORD_TOKEN}` } });
    if (!res.ok) throw new Error(`Discord history failed: ${res.status} ${await res.text()}`);
    const batch = await res.json();
    if (!batch.length) break;
    all.push(...batch);
    before = batch[batch.length - 1].id;
    if (batch.length < n) break;
  }
  return all.reverse(); // oldest first
}

async function fluxerPostOnce({ content, files }) {
  let res;
  if (files && files.length) {
    const form = new FormData();
    form.set("payload_json", JSON.stringify({ content: content || undefined, flags: 4 }));
    files.forEach((f, i) => {
      form.append(`files[${i}]`, new Blob([f.buffer], { type: f.contentType || "application/octet-stream" }), f.name);
    });
    res = await fetch(`https://api.fluxer.app/v1/channels/${DST}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${FLUXER_TOKEN}` },
      body: form,
    });
  } else {
    res = await fetch(`https://api.fluxer.app/v1/channels/${DST}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${FLUXER_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ content: content || undefined, flags: 4 }),
    });
  }
  if (res.status === 429) {
    const body = await res.json().catch(() => ({}));
    const wait = Math.ceil((body.retry_after ?? 5) * 1000);
    console.log(`Rate limited. Waiting ${wait}ms`);
    await sleep(wait);
    throw new Error("RATE_LIMIT_RETRY"); // nothing was posted, safe to retry once
  }
  if (!res.ok) throw new Error(`Fluxer post failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function fluxerPost(args) {
  try {
    return await fluxerPostOnce(args);
  } catch (e) {
    if (e.message === "RATE_LIMIT_RETRY") return fluxerPostOnce(args);
    throw e;
  }
}

const messages = await discordFetchHistory();
console.log(`Fetched ${messages.length} messages from Discord channel ${SRC}`);

let posted = 0;
for (const m of messages) {
  const prev = state.done[m.id];
  if (typeof prev === "string" || typeof prev === "number") {
    console.log(`skip (already cloned): ${m.id}`);
    continue;
  }

  // Download attachments (skip oversize ones, note their links instead)
  let content = m.content ?? "";
  const files = [];
  const notes = [];
  for (const a of m.attachments ?? []) {
    if (a.size <= MAX_FILE) {
      const r = await fetch(a.url);
      if (r.ok) {
        files.push({
          name: a.filename,
          buffer: Buffer.from(await r.arrayBuffer()),
          contentType: a.content_type,
        });
      } else {
        notes.push(`(attachment fetch failed: ${a.filename} ${a.url})`);
      }
    } else {
      notes.push(`(too large for Fluxer, original file: ${a.filename} ${Math.round(a.size / 1024 / 1024)}MB ${a.url})`);
    }
  }
  if (notes.length) content = [content, ...notes].filter(Boolean).join("\n");
  let body = content;
  if (body.length > 1900) body = body.slice(0, 1900) + "\n...(truncated)";

  // Split attachments into posts of at most POST_BUDGET bytes each
  const groups = [];
  let cur = [];
  let curBytes = 0;
  for (const f of files) {
    if (cur.length && curBytes + f.buffer.length > POST_BUDGET) {
      groups.push(cur);
      cur = [];
      curBytes = 0;
    }
    cur.push(f);
    curBytes += f.buffer.length;
  }
  if (cur.length || groups.length === 0) groups.push(cur);

  const startChunk = prev?.chunksDone ?? 0;
  const ids = prev?.ids ?? [];
  if (startChunk > 0) console.log(`resume message ${m.id} from chunk ${startChunk + 1}/${groups.length}`);

  for (let i = startChunk; i < groups.length; i++) {
    let result;
    try {
      result = await fluxerPost({ content: i === 0 ? body : "", files: groups[i] });
    } catch (e) {
      console.error(`STOP at Discord message ${m.id} chunk ${i + 1}/${groups.length}: ${e.message}`);
      state.done[m.id] = { ids, chunksDone: i, totalChunks: groups.length };
      saveState();
      process.exit(2);
    }
    ids.push(result.id);
    state.done[m.id] = { ids: [...ids], chunksDone: i + 1, totalChunks: groups.length };
    saveState();
    console.log(`cloned chunk ${i + 1}/${groups.length}: discord=${m.id} -> fluxer=${result.id}`);
    await sleep(DELAY_MS);
  }
  posted++;
}
console.log(`DONE. Messages processed this run: ${posted} / total fetched: ${messages.length}`);
