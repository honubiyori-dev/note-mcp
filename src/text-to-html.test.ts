import assert from "node:assert/strict";
import { textToNoteHtml } from "./text-to-html.js";

// 複数行プレーンテキスト -> <p>タグの列に変換されること
{
  const { html, length } = textToNoteHtml("1行目\n\n2行目\n3行目");
  const pCount = (html.match(/<p /g) ?? []).length;
  assert.equal(pCount, 3, "空行を除いた行数ぶんの<p>タグが生成されること");
  assert.match(html, /<p name="[0-9a-f-]{36}" id="[0-9a-f-]{36}">1行目<\/p>/);
  assert.equal(length, "1行目".length + "2行目".length + "3行目".length);
}

// HTMLエスケープされること
{
  const { html } = textToNoteHtml('<script>alert("x")</script>');
  assert.ok(!html.includes("<script>"), "生の<script>タグが出力に残らないこと");
  assert.match(html, /&lt;script&gt;/);
}

// 簡易Markdown（太字・リンク）が変換されること
{
  const { html, length } = textToNoteHtml("これは**太字**です。[note](https://note.com)も見てね");
  assert.match(html, /<strong>太字<\/strong>/);
  assert.match(html, /<a href="https:\/\/note\.com" target="_blank" rel="noopener noreferrer">note<\/a>/);
  // 文字数カウントはMarkdown記法を除いた見た目上の文字数であること
  assert.equal(length, "これは太字です。noteも見てね".length);
}

// id属性とname属性が同じUUIDになっていること（記事の実装仕様どおり）
{
  const { html } = textToNoteHtml("テスト行");
  const match = html.match(/<p name="([0-9a-f-]{36})" id="([0-9a-f-]{36})">/);
  assert.ok(match, "id/name属性がUUID形式で出力されること");
  assert.equal(match?.[1], match?.[2], "nameとidが同一のUUIDであること");
}

console.log("text-to-html: all assertions passed");
