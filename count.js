// Count all messages in a Discord channel (read-only, posts nothing)
// Env: DISCORD_BOT_TOKEN, DISCORD_SOURCE_CHANNEL_ID
const TOKEN = process.env.DISCORD_BOT_TOKEN;
const CH = process.env.DISCORD_SOURCE_CHANNEL_ID;
if (!TOKEN || !CH) {
  console.error("Missing env: DISCORD_BOT_TOKEN / DISCORD_SOURCE_CHANNEL_ID");
  process.exit(1);
}

let total = 0;
let withFiles = 0;
let before = undefined;
for (;;) {
  const url = new URL(`https://discord.com/api/v10/channels/${CH}/messages`);
  url.searchParams.set("limit", "100");
  if (before) url.searchParams.set("before", before);
  const res = await fetch(url, { headers: { Authorization: `Bot ${TOKEN}` } });
  if (!res.ok) {
    console.error(`Failed: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  const batch = await res.json();
  if (!batch.length) break;
  total += batch.length;
  withFiles += batch.filter((m) => (m.attachments ?? []).length > 0).length;
  before = batch[batch.length - 1].id;
  process.stdout.write(`\r counted: ${total}`);
  if (batch.length < 100) break;
}
console.log(`\nTOTAL messages: ${total} (with attachments: ${withFiles})`);
