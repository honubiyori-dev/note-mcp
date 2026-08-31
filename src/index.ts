import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { NoteClient } from "./note-client.js";
import { registerNoteTools } from "./register-tools.js";

// stdio版エントリーポイント（ローカル実行・Docker実行用）。
// PCが起動している間しか使えない代わりに、セットアップが最も簡単。
// 常時稼働させたい場合は src/worker.ts（Cloudflare Workers版）を使う。README参照。

const sessionCookie = process.env.NOTE_SESSION_COOKIE ?? "";
const client = new NoteClient(sessionCookie);

const server = new McpServer({
  name: "note-mcp",
  version: "0.1.0",
});

registerNoteTools(server, client);

const transport = new StdioServerTransport();
await server.connect(transport);
