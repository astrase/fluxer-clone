import { Client, GatewayDispatchEvents } from "@discordjs/core";
import { REST } from "@discordjs/rest";
import { WebSocketManager } from "@discordjs/ws";
import { randomFillSync } from "node:crypto";

const token = process.env.FLUXER_BOT_TOKEN;
if (!token) {
  console.error("FLUXER_BOT_TOKEN is not set. See README.md");
  process.exit(1);
}

const rest = new REST({ api: "https://api.fluxer.app", version: "1" }).setToken(token);
const gateway = new WebSocketManager({ token, intents: 0, rest, version: "1" });
const client = new Client({ rest, gateway });

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3IPanc8OLDQitxAAAAAElFTkSuQmCC";
const pngBuffer = Buffer.from(PNG_BASE64, "base64");

client.once(GatewayDispatchEvents.Ready, ({ data }) => {
  console.log(`READY: logged in as ${data.user.username} (id=${data.user.id})`);
});

async function tryBig(api, channelId, mb) {
  const size = mb * 1024 * 1024;
  const buf = Buffer.alloc(size);
  randomFillSync(buf);
  try {
    await api.channels.createMessage(channelId, {
      content: `big file test: ${mb} MB`,
      files: [{ name: `test-${mb}mb.bin`, data: buf, contentType: "application/octet-stream" }],
    });
    console.log(`BIG ${mb}MB: OK`);
    return true;
  } catch (err) {
    const msg = err?.rawError?.message ?? err?.message ?? String(err);
    const code = err?.status ?? err?.code ?? "?";
    console.error(`BIG ${mb}MB: FAILED status=${code} message=${msg}`);
    await api.channels
      .createMessage(channelId, { content: `big file test ${mb} MB: FAILED (status=${code}) ${msg}` })
      .catch(() => {});
    return false;
  }
}

client.on(GatewayDispatchEvents.MessageCreate, async ({ api, data }) => {
  console.log(
    `MSG guild=${data.guild_id ?? "DM"} channel=${data.channel_id} author=${data.author?.username} content=${data.content}`
  );
  if (data.author?.bot) return;
  const content = data.content.trim();

  if (content === "!ping") {
    await api.channels.createMessage(data.channel_id, { content: "pong (Fluxer PoC OK)" });
    console.log("Replied to !ping");
  }

  if (content === "!file") {
    try {
      await api.channels.createMessage(data.channel_id, {
        content: "attachment test from Fluxer PoC",
        files: [
          { name: "test-image.png", data: pngBuffer, contentType: "image/png" },
          {
            name: "test-note.txt",
            data: Buffer.from("Fluxer attachment upload test\n", "utf8"),
            contentType: "text/plain",
          },
        ],
      });
      console.log("Attachment upload OK");
    } catch (err) {
      console.error("Attachment upload FAILED:", err);
    }
  }

  if (content === "!big") {
    await api.channels.createMessage(data.channel_id, {
      content: "big file tests starting: 8MB -> 20MB -> 50MB",
    });
    for (const mb of [8, 20, 50]) {
      const ok = await tryBig(api, data.channel_id, mb);
      if (!ok) break;
    }
    await api.channels.createMessage(data.channel_id, { content: "big file tests done (see bot console)" });
  }
});

await gateway.connect();
console.log("Gateway connecting...");
