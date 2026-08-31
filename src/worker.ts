import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { NoteClient } from "./note-client.js";
import { registerNoteTools } from "./register-tools.js";

// Cloudflare Workers版エントリーポイント（常時稼働のリモート実行用）。
// stdio版（src/index.ts）と違い、PCの起動状態に関係なく、スケジュール実行された
// クラウドエージェントからも呼び出せる。デプロイ手順は README「常時稼働させたい場合」を参照。

export interface Env {
  NOTE_SESSION_COOKIE: string;
  MCP_ACCESS_TOKEN: string;
  NOTE_MCP: DurableObjectNamespace;
}

export class NoteMcpAgent extends McpAgent<Env, Record<string, never>, Record<string, never>> {
  server = new McpServer({
    name: "note-mcp",
    version: "0.1.0",
  });

  initialState = {};

  async init() {
    const client = new NoteClient(this.env.NOTE_SESSION_COOKIE);
    registerNoteTools(this.server, client);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("note-mcp is running. MCP endpoint: /mcp (要Authorization: Bearer <token>)", {
        status: 200,
      });
    }

    if (url.pathname.startsWith("/mcp")) {
      if (!isAuthorized(request, env)) {
        return new Response("Unauthorized", { status: 401 });
      }
      return NoteMcpAgent.serve("/mcp", { binding: "NOTE_MCP" }).fetch(request, env, ctx);
    }

    return new Response("Not found", { status: 404 });
  },
};

// 外部から誰でも叩けてしまわないよう、Cloudflare Secrets(MCP_ACCESS_TOKEN)と一致する
// Bearerトークンを必須にする。note.comのセッションCookieそのものより先に露出しうる
// 「入口の鍵」なので、タイミング攻撃を避けるため定数時間で比較する。
function isAuthorized(request: Request, env: Env): boolean {
  const header = request.headers.get("Authorization") ?? "";
  const expected = `Bearer ${env.MCP_ACCESS_TOKEN}`;
  return constantTimeEqual(header, expected);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
