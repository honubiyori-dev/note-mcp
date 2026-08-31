import OAuthProvider, { AuthorizationError, type AuthRequest, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { NoteClient } from "./note-client.js";
import { registerNoteTools } from "./register-tools.js";

// Cloudflare Workers版エントリーポイント（常時稼働のリモート実行用）。
// stdio版（src/index.ts）と違い、PCの起動状態に関係なく、スケジュール実行された
// クラウドエージェントや claude.ai のWeb/モバイルアプリからも呼び出せる。
//
// 認証はOAuth 2.1（Dynamic Client Registration対応）で、@cloudflare/workers-oauth-provider
// が/authorize・/oauth/token・/oauth/register・/.well-known/*を実装する。ログイン画面
// （/authorize）だけ自前で用意し、本人確認は既存のMCP_ACCESS_TOKENをパスワードとして
// 流用する（Claude Codeが単純なBearerヘッダーで直接叩く従来方式は廃止。OAuth経由に統一）。
//
// デプロイ手順は README「常時稼働させたい場合」を参照。

export interface Env {
  NOTE_SESSION_COOKIE: string;
  MCP_ACCESS_TOKEN: string;
  NOTE_MCP: DurableObjectNamespace;
  OAUTH_KV: KVNamespace;
  // @cloudflare/workers-oauth-provider が defaultHandler 呼び出し時に env へ自動で注入する。
  OAUTH_PROVIDER: OAuthHelpers;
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

const defaultHandler = {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("note-mcp is running. MCP endpoint: /mcp (OAuth経由でログインしてください)", {
        status: 200,
      });
    }

    if (url.pathname === "/authorize") {
      return handleAuthorize(request, env);
    }

    return new Response("Not found", { status: 404 });
  },
};

async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  let oauthRequest: AuthRequest;
  try {
    oauthRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (err) {
    if (err instanceof AuthorizationError && err.redirectUri) {
      const redirect = new URL(err.redirectUri);
      redirect.searchParams.set("error", err.code);
      if (err.state) redirect.searchParams.set("state", err.state);
      return Response.redirect(redirect.toString(), 302);
    }
    return new Response(err instanceof Error ? err.message : "invalid request", { status: 400 });
  }

  if (request.method === "GET") {
    return htmlResponse(loginPage());
  }

  const form = await request.formData();
  const password = String(form.get("password") ?? "");

  if (!constantTimeEqual(password, env.MCP_ACCESS_TOKEN)) {
    return htmlResponse(loginPage("パスワードが違います"), 401);
  }

  // 単一ユーザー専用ツールのため userId は固定値。scopeは要求されたものをそのまま許可する
  // （このMCPサーバーはツール単位のスコープ分けをしていないため）。
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: oauthRequest,
    userId: "owner",
    metadata: {},
    scope: oauthRequest.scope,
    props: {},
  });

  return Response.redirect(redirectTo, 302);
}

function loginPage(error?: string): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>note-mcp ログイン</title>
<style>
  body { font-family: system-ui, sans-serif; background: #111; color: #eee; display: flex;
         align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
  form { background: #1c1c1c; padding: 2rem; border-radius: 8px; width: 320px; max-width: 90vw; }
  h1 { font-size: 1.1rem; margin: 0 0 1rem; }
  input { width: 100%; box-sizing: border-box; padding: 0.6rem; margin-bottom: 1rem;
          border-radius: 4px; border: 1px solid #444; background: #000; color: #eee; }
  button { width: 100%; padding: 0.6rem; border-radius: 4px; border: none;
           background: #eee; color: #111; font-weight: bold; cursor: pointer; }
  .error { color: #ff6b6b; font-size: 0.85rem; margin: -0.5rem 0 1rem; }
</style>
</head>
<body>
<form method="post">
  <h1>note-mcp へのアクセスを許可しますか？</h1>
  ${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}
  <input type="password" name="password" placeholder="MCP_ACCESS_TOKEN" autofocus required>
  <button type="submit">許可する</button>
</form>
</body>
</html>`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export default new OAuthProvider<Env>({
  apiRoute: "/mcp",
  apiHandler: NoteMcpAgent.serve("/mcp", { binding: "NOTE_MCP" }),
  defaultHandler,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/oauth/token",
  clientRegistrationEndpoint: "/oauth/register", // claude.aiのDynamic Client Registrationに必要
  scopesSupported: ["mcp"],
});
