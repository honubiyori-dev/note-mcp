/**
 * note.com のエディタが保存する本文HTMLの形式に、プレーンテキスト（簡易Markdown可）を変換する。
 *
 * note.com は公式にHTML仕様を公開していない。ここでの実装は、参考記事
 * (https://note.com/satokenx/n/n8427a09deec0) が実際に動作確認した「1行=1つの<p>タグ、
 * id/name属性にUUID」という構造をそのまま踏襲している。
 *
 * 対応している簡易Markdown（保証はしない。note側の仕様変更やエディタの実際の出力と
 * ズレる可能性がある）:
 *   - **太字** -> <strong>太字</strong>
 *   - [表示文字](URL) -> <a href="URL">表示文字</a>
 *
 * 見出し(#)・箇条書き(-)・番号付きリストなど、上記以外のMarkdown記法は変換せず、
 * そのままの文字列がエスケープされて出力される。
 */
export function textToNoteHtml(text: string): { html: string; length: number } {
  const paragraphs = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const html = paragraphs
    .map((line) => {
      // Node(18.5+)・Cloudflare Workers のどちらもグローバルの Web Crypto API を持つため、
      // node:crypto への依存を避けてランタイム非依存にしている。
      const id = crypto.randomUUID();
      const formatted = applyInlineFormatting(escapeHtml(line));
      return `<p name="${id}" id="${id}">${formatted}</p>`;
    })
    .join("");

  // note側の文字数カウントに合わせ、Markdown記法やHTMLタグを含まない
  // 「見た目上のテキスト」の文字数を合計する。
  const length = paragraphs.reduce((sum, line) => sum + stripInlineMarkup(line).length, 0);

  return { html, length };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// escapeHtml() 済みの文字列に対して適用する前提（**や[]()自体はエスケープの影響を受けない）。
function applyInlineFormatting(escaped: string): string {
  let result = escaped.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  result = result.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return result;
}

// 文字数カウント用に、簡易Markdown記法だけを取り除いた素のテキストを返す。
function stripInlineMarkup(line: string): string {
  return line
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}
