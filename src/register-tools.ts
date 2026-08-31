import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { NoteApiError, NoteClient } from "./note-client.js";
import { textToNoteHtml } from "./text-to-html.js";

/**
 * note投稿用のMCPツール群を McpServer に登録する。
 *
 * stdio版（src/index.ts、ローカル/Docker実行用）と Cloudflare Workers版
 * （src/worker.ts、常時稼働のリモート実行用）の両方から呼ばれる共通実装。
 * トランスポート（stdio / Streamable HTTP）が変わってもツールの中身は
 * 1箇所にしかないようにするため、ここに集約している。
 */
export function registerNoteTools(server: McpServer, client: NoteClient): void {
  async function saveDraftContent(id: string, title: string, body: string) {
    const { html, length } = textToNoteHtml(body);
    return client.saveDraft(id, { title, body: html, bodyLength: length });
  }

  server.tool(
    "note_create_draft",
    "note.comに新しい下書き記事を作成する。公開はされない（下書きのまま保存される）。" +
      "本文はプレーンテキスト、または簡易Markdown（**太字**、[文字](URL)）を1行1段落として渡す。" +
      "tags を指定した場合はタグ付けも試みるが、note.com側のAPI仕様が未確認のため失敗することがある" +
      "（その場合も記事自体の作成は成功する）。",
    {
      title: z.string().min(1).describe("記事のタイトル"),
      body: z.string().min(1).describe("記事の本文。改行区切りで段落になる。簡易Markdown対応"),
      tags: z.array(z.string()).optional().describe("設定したいタグ（省略可・動作未保証の実験的機能）"),
    },
    async ({ title, body, tags }) => {
      try {
        const id = await client.createDraftNote();
        await saveDraftContent(id, title, body);

        const notes: string[] = [`下書きを作成しました（ID: ${id}）。note.comの下書き一覧から確認してください。`];

        if (tags && tags.length > 0) {
          const tagResult = await client.updateHashtags(id, tags);
          notes.push(
            tagResult.ok
              ? `タグも設定しました: ${tags.join(", ")}`
              : `タグ設定は失敗しました（実験的機能・未確認のAPIのため）。記事本体の作成は成功しています。詳細: ${JSON.stringify(tagResult.attempts)}`,
          );
        }

        return textResult(notes.join("\n"));
      } catch (err) {
        return errorResult(describeError(err));
      }
    },
  );

  server.tool(
    "note_update_draft",
    "既存の下書き記事（IDで指定）のタイトル・本文を上書き保存する。公開状態は変更しない。",
    {
      id: z.string().min(1).describe("note_create_draft で取得した note ID"),
      title: z.string().min(1).describe("記事のタイトル"),
      body: z.string().min(1).describe("記事の本文。改行区切りで段落になる。簡易Markdown対応"),
      tags: z.array(z.string()).optional().describe("設定したいタグ（省略可・動作未保証の実験的機能）"),
    },
    async ({ id, title, body, tags }) => {
      try {
        await saveDraftContent(id, title, body);
        const notes: string[] = [`下書き（ID: ${id}）を更新しました。`];

        if (tags && tags.length > 0) {
          const tagResult = await client.updateHashtags(id, tags);
          notes.push(
            tagResult.ok
              ? `タグも更新しました: ${tags.join(", ")}`
              : `タグ設定は失敗しました（実験的機能・未確認のAPIのため）。本文の更新は成功しています。詳細: ${JSON.stringify(tagResult.attempts)}`,
          );
        }

        return textResult(notes.join("\n"));
      } catch (err) {
        return errorResult(describeError(err));
      }
    },
  );

  server.tool(
    "note_get_draft",
    "下書き記事の現在の内容を取得する（動作確認・デバッグ用）。note.com側のAPI仕様が未確認のため、" +
      "取得自体が失敗する可能性がある実験的機能。",
    {
      id: z.string().min(1).describe("note ID"),
    },
    async ({ id }) => {
      const result = await client.getDraft(id);
      return result.ok
        ? textResult(JSON.stringify(result.raw, null, 2))
        : errorResult(`取得に失敗しました (status ${result.status})。実験的機能のため未対応の可能性があります。\n${JSON.stringify(result.raw)}`);
    },
  );

  server.tool(
    "note_publish_draft",
    "下書き記事を公開する。【不可逆・対外公開を伴う操作】記事が誰でも閲覧可能な状態になる。" +
      "note.com側の公開APIは未確認のため動作未保証の実験的機能。confirm:true を指定しない限り実行されない。",
    {
      id: z.string().min(1).describe("note ID"),
      confirm: z.boolean().default(false).describe("true を指定した場合のみ実際に公開を実行する"),
    },
    async ({ id, confirm }) => {
      if (!confirm) {
        return errorResult(
          "公開は取り消せない操作です（記事が一般公開されます）。実行する場合はユーザーに確認の上、confirm:true を指定して再実行してください。",
        );
      }
      const result = await client.publishDraft(id);
      return result.ok
        ? textResult(`下書き（ID: ${id}）を公開しました。note.comで実際に公開されているか確認してください。`)
        : errorResult(
            `公開に失敗しました。note.com側の公開APIが未確認のための実験的機能です。ブラウザのDevTools（Networkタブ）で実際のリクエストを確認し、note-client.ts の publishDraft の候補エンドポイントを更新してください。\n試行結果: ${JSON.stringify(result.attempts, null, 2)}`,
          );
    },
  );
}

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function errorResult(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true as const };
}

function describeError(err: unknown): string {
  if (err instanceof NoteApiError) {
    return `note.com APIエラー (status ${err.status}): ${err.message}\n${err.bodyText.slice(0, 500)}`;
  }
  return err instanceof Error ? err.message : String(err);
}
