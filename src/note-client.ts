const NOTE_BASE_URL = "https://note.com";
const SESSION_COOKIE_NAME = "_note_session_v5";

export interface DraftContent {
  title: string;
  body: string;
  bodyLength: number;
}

export interface DraftResult {
  id: string;
  url?: string;
  raw: unknown;
}

export interface ExperimentalResult {
  ok: boolean;
  /** どの候補エンドポイントが試され、それぞれどう応答したか。ok:false の際のデバッグ用。 */
  attempts: Array<{ method: string; path: string; status?: number; note: string }>;
}

export class NoteApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** レスポンスボディ（デバッグ用）。Cookie等の秘密情報は含まれない。 */
    public readonly bodyText: string,
  ) {
    super(message);
    this.name = "NoteApiError";
  }
}

/**
 * note.com の非公式内部APIを叩くHTTPクライアント。
 *
 * 参考記事 (https://note.com/satokenx/n/n8427a09deec0) で動作確認済みのエンドポイントのみ
 * `createDraftNote` / `saveDraft` として確定実装している。公開・タグ付けは note.com が
 * 公式に情報を出していないため未確認で、`publishDraft` / `updateHashtags` は複数の候補
 * エンドポイントを試す実験的な実装（EXPERIMENTAL_* として上部にまとめてあり、実際の
 * ブラウザのNetworkタブで確認した内容に合わせて差し替えやすくしている）。
 */
export class NoteClient {
  constructor(private readonly sessionCookie: string) {
    if (!sessionCookie) {
      throw new Error(
        "NOTE_SESSION_COOKIE が設定されていません。.env に note.com のセッションCookieを設定してください。",
      );
    }
  }

  private headers(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
      // note.com のブラウザ操作を模してリクエストする。Cookie値そのものはここにしか現れず、
      // ログや例外メッセージには一切含めない。
      Cookie: `${SESSION_COOKIE_NAME}=${this.sessionCookie}`,
    };
  }

  private async request(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown; text: string }> {
    const res = await fetch(`${NOTE_BASE_URL}${path}`, {
      method,
      headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      // JSONで返らない場合（HTMLのログイン画面が返るなど）はテキストのまま扱う
    }
    return { status: res.status, json, text };
  }

  /** 新規の空note（下書き）を作成し、以後の draft_save で使うIDを取得する。（確認済み） */
  async createDraftNote(): Promise<string> {
    const { status, json, text } = await this.request("POST", "/api/v1/text_notes");
    if (status < 200 || status >= 300) {
      throw new NoteApiError(`下書きの新規作成に失敗しました (status ${status})`, status, text);
    }
    const id = extractNoteId(json);
    if (!id) {
      throw new NoteApiError(
        "下書きは作成されましたが、レスポンスからnote IDを特定できませんでした。note.com側のレスポンス形式が変わった可能性があります。",
        status,
        text,
      );
    }
    return id;
  }

  /** タイトル・本文を下書き保存する。（確認済み） */
  async saveDraft(id: string, content: DraftContent): Promise<unknown> {
    const { status, json, text } = await this.request("POST", `/api/v1/text_notes/draft_save?id=${encodeURIComponent(id)}`, {
      name: content.title,
      body: content.body,
      body_length: content.bodyLength,
      index: false,
      is_lead_form: false,
    });
    if (status < 200 || status >= 300) {
      throw new NoteApiError(`下書きの保存に失敗しました (status ${status})`, status, text);
    }
    return json ?? text;
  }

  /** 下書きの現在の内容を取得する。（未確認・実験的。動作確認・デバッグ用の補助機能） */
  async getDraft(id: string): Promise<{ ok: boolean; status: number; raw: unknown }> {
    const { status, json, text } = await this.request("GET", `/api/v1/text_notes/${encodeURIComponent(id)}`);
    return { ok: status >= 200 && status < 300, status, raw: json ?? text };
  }

  /**
   * 下書きを公開する。（未確認・実験的）
   * note.com は公開ボタンのAPIを公開しておらず、参考記事でも特定できなかった部分。
   * 複数の候補エンドポイントを順に試し、すべて失敗した場合は各試行の結果を返す。
   * 実際のブラウザのNetworkタブで正しいリクエストが分かった場合は、この配列を
   * 差し替えることで対応できる。
   */
  async publishDraft(id: string): Promise<ExperimentalResult> {
    const candidates: Array<{ method: string; path: string; body?: unknown }> = [
      { method: "POST", path: `/api/v1/text_notes/${encodeURIComponent(id)}/publish`, body: {} },
      {
        method: "PUT",
        path: `/api/v1/text_notes/${encodeURIComponent(id)}/publish_setting`,
        body: { price: 0, hashtags: [] },
      },
    ];
    return this.tryCandidates(candidates);
  }

  /**
   * 下書きにタグを設定する。（未確認・実験的）
   * 失敗しても下書き本体の作成・更新自体は成功させたいため、呼び出し側では例外にせず
   * ExperimentalResult をそのまま報告する運用にすること。
   */
  async updateHashtags(id: string, tags: string[]): Promise<ExperimentalResult> {
    const candidates: Array<{ method: string; path: string; body?: unknown }> = [
      { method: "POST", path: `/api/v1/text_notes/${encodeURIComponent(id)}/hashtags/bulk_update`, body: { hashtags: tags } },
      { method: "PUT", path: `/api/v1/text_notes/${encodeURIComponent(id)}/hashtags`, body: { hashtag_names: tags } },
    ];
    return this.tryCandidates(candidates);
  }

  private async tryCandidates(
    candidates: Array<{ method: string; path: string; body?: unknown }>,
  ): Promise<ExperimentalResult> {
    const attempts: ExperimentalResult["attempts"] = [];
    for (const c of candidates) {
      try {
        const { status, text } = await this.request(c.method, c.path, c.body);
        if (status >= 200 && status < 300) {
          attempts.push({ method: c.method, path: c.path, status, note: "成功" });
          return { ok: true, attempts };
        }
        attempts.push({ method: c.method, path: c.path, status, note: `失敗: ${text.slice(0, 300)}` });
      } catch (err) {
        attempts.push({ method: c.method, path: c.path, note: `例外: ${err instanceof Error ? err.message : String(err)}` });
      }
    }
    return { ok: false, attempts };
  }
}

function extractNoteId(json: unknown): string | undefined {
  if (typeof json !== "object" || json === null) return undefined;
  const obj = json as Record<string, unknown>;
  const data = typeof obj.data === "object" && obj.data !== null ? (obj.data as Record<string, unknown>) : obj;
  const candidate = data.id ?? data.key ?? obj.id ?? obj.key;
  return candidate === undefined || candidate === null ? undefined : String(candidate);
}
