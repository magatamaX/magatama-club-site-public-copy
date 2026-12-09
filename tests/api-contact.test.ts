import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/contact/route";
import { assessContact, parseContactInput } from "@/lib/contact";
import {
  AUTO_REPLY_DAILY_MAX,
  RATE_MAX,
  resetContactLimits,
} from "@/lib/contact-limits";

const BASE = "https://example.com";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const RESEND = "https://api.resend.com/emails";

const VALID = {
  type: "work",
  name: "山田 太郎",
  company: "株式会社サンプル",
  email: "taro@example.com",
  message: "業務システムの開発について、ご相談したいことがあります。",
  website: "",
  turnstileToken: "token-ok",
};

type SentMail = {
  from: string;
  to: string[];
  reply_to: string;
  subject: string;
  text: string;
};

let sent: SentMail[];
let turnstileOk: boolean;
let resendStatus: number;
let fetchMock: ReturnType<typeof vi.fn>;

function contactReq(
  body: unknown,
  ip = "203.0.113.10",
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`${BASE}/api/contact`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...headers,
    },
  });
}

beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.CONTACT_TO = "owner@example.com";
  process.env.CONTACT_FROM = "contact@example.com";
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site-key";
  process.env.TURNSTILE_SECRET_KEY = "secret-key";
  resetContactLimits();
  sent = [];
  turnstileOk = true;
  resendStatus = 200;

  fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u === SITEVERIFY) {
      return Response.json({ success: turnstileOk });
    }
    if (u === RESEND) {
      if (resendStatus !== 200) {
        return new Response("{}", { status: resendStatus });
      }
      sent.push(JSON.parse(String(init?.body)) as SentMail);
      return Response.json({ id: "mail_1" });
    }
    throw new Error(`想定していない宛先への通信: ${u}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/contact 正常な送信", () => {
  it("通知と自動返信の2通を送る", async () => {
    const res = await POST(contactReq(VALID));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, lead: true });
    expect(sent).toHaveLength(2);

    const [notify, reply] = sent;
    expect(notify.to).toEqual(["owner@example.com"]);
    expect(notify.from).toBe("magatama.club <contact@example.com>");
    expect(notify.reply_to).toBe("taro@example.com");
    expect(notify.subject).toBe(
      "【お問い合わせ：お仕事のご依頼・ご相談】山田 太郎 様",
    );
    expect(notify.text).toContain(VALID.message);
    expect(notify.text).toContain("株式会社サンプル");

    expect(reply.to).toEqual(["taro@example.com"]);
    expect(reply.reply_to).toBe("owner@example.com");
    expect(reply.subject).toBe("お問い合わせを受け付けました（magatama.club）");
  });

  it("自動返信には、入力された内容を載せない（踏み台にされないため）", async () => {
    await POST(contactReq(VALID));
    const reply = sent[1];
    expect(reply.text).not.toContain(VALID.name);
    expect(reply.text).not.toContain(VALID.company);
    expect(reply.text).not.toContain(VALID.message);
  });

  it("Turnstile の確認に、シークレットキーとトークンと送信元を渡す", async () => {
    await POST(contactReq(VALID, "198.51.100.7"));
    const call = fetchMock.mock.calls.find((c) => String(c[0]) === SITEVERIFY)!;
    const body = call[1]!.body as URLSearchParams;
    expect(body.get("secret")).toBe("secret-key");
    expect(body.get("response")).toBe("token-ok");
    expect(body.get("remoteip")).toBe("198.51.100.7");
  });

  it("Resend には API キーを Bearer で渡す", async () => {
    await POST(contactReq(VALID));
    const call = fetchMock.mock.calls.find((c) => String(c[0]) === RESEND)!;
    expect((call[1]!.headers as Record<string, string>).Authorization).toBe(
      "Bearer re_test",
    );
  });
});

describe("POST /api/contact 入力の検証", () => {
  it.each([
    ["type", { type: "" }],
    ["type", { type: "unknown" }],
    ["name", { name: "  " }],
    ["name", { name: "あ".repeat(101) }],
    ["name", { name: "山田\n太郎" }],
    ["company", { company: "あ".repeat(101) }],
    ["email", { email: "" }],
    ["email", { email: "not-an-email" }],
    ["email", { email: "a@b.com\nBcc: x@example.com" }],
    ["message", { message: "" }],
    ["message", { message: "あ".repeat(5001) }],
  ])("%s が不正なら 400 で、何も送らない", async (field, override) => {
    const res = await POST(contactReq({ ...VALID, ...override }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("invalid");
    expect(json.fields[field]).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("会社名は空でもよい", async () => {
    const res = await POST(contactReq({ ...VALID, company: "" }));
    expect(res.status).toBe(200);
    expect(sent[0].text).toContain("会社名: （未入力）");
  });

  it("JSON でない本文は 400", async () => {
    const res = await POST(contactReq("not json"));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("大きすぎる本文は 413", async () => {
    const res = await POST(
      contactReq({ ...VALID, message: "あ".repeat(40000) }),
    );
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/contact 機械的な送信", () => {
  it("ハニーポットに値があれば、成功を返して何も送らない（lead も返さない）", async () => {
    const res = await POST(
      contactReq({ ...VALID, website: "https://spam.example" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Turnstile の確認に通らなければ 400 で、メールは送らない", async () => {
    turnstileOk = false;
    const res = await POST(contactReq(VALID));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("verification_failed");
    expect(sent).toHaveLength(0);
  });

  it("トークンが無ければ、Cloudflare に問い合わせずに 400", async () => {
    const res = await POST(contactReq({ ...VALID, turnstileToken: "" }));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Cloudflare との通信に失敗したら、通さない", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network"));
    const res = await POST(contactReq(VALID));
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("同じ送信元から続けて送ると、上限を超えた分は 429", async () => {
    for (let i = 0; i < RATE_MAX; i++) {
      expect((await POST(contactReq(VALID))).status).toBe(200);
    }
    const res = await POST(contactReq(VALID));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("rate_limited");
    // 別の送信元は影響を受けない
    expect((await POST(contactReq(VALID, "203.0.113.99"))).status).toBe(200);
  });
});

describe("POST /api/contact 疑わしい内容", () => {
  it("件名に【要確認】をつけて通知だけを送り、自動返信は送らない", async () => {
    const res = await POST(
      contactReq({
        ...VALID,
        type: "other",
        message:
          "Hello, we offer SEO services and backlink packages. Visit https://a.example",
      }),
    );
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(
      "【要確認】【お問い合わせ：その他】山田 太郎 様",
    );
    expect(sent[0].text).toContain("要確認とした理由");
    expect(sent[0].text).toContain("自動返信: 送っていない");
  });
});

describe("POST /api/contact 自動返信の1日の上限", () => {
  it("上限を超えたら、その日は通知だけを送る", async () => {
    // 回数制限に掛からないよう、送信元を変えながら送る
    for (let i = 0; i < AUTO_REPLY_DAILY_MAX; i++) {
      await POST(contactReq(VALID, `10.0.0.${i}`));
    }
    expect(sent).toHaveLength(AUTO_REPLY_DAILY_MAX * 2);

    sent = [];
    const res = await POST(contactReq(VALID, "10.0.1.1"));
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(["owner@example.com"]);
    expect(sent[0].text).toContain("自動返信: 送っていない");
  });
});

describe("POST /api/contact 送信の失敗と設定", () => {
  it("Resend が通知を断ったら 502（無料枠の上限に達した日など）", async () => {
    resendStatus = 429;
    const res = await POST(contactReq(VALID));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("send_failed");
  });

  it("自動返信だけが失敗しても、利用者には成功を返す", async () => {
    let calls = 0;
    fetchMock.mockImplementation(async (url: string | URL) => {
      if (String(url) === SITEVERIFY) return Response.json({ success: true });
      calls += 1;
      return calls === 1
        ? Response.json({ id: "mail_1" })
        : new Response("{}", { status: 500 });
    });
    const res = await POST(contactReq(VALID));
    expect(res.status).toBe(200);
    expect(calls).toBe(2);
  });

  it.each([
    "RESEND_API_KEY",
    "CONTACT_TO",
    "CONTACT_FROM",
    "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    "TURNSTILE_SECRET_KEY",
  ])("%s が未設定なら 503 で、何も送らない", async (name) => {
    delete process.env[name];
    const res = await POST(contactReq(VALID));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("個人情報をログに出さない", async () => {
    await POST(contactReq(VALID));
    const logged = vi.mocked(console.log).mock.calls.flat().join(" ");
    expect(logged).not.toContain(VALID.email);
    expect(logged).not.toContain(VALID.name);
  });
});

describe("入力の整形", () => {
  it("前後の空白を落とし、本文の改行コードを揃える", () => {
    const r = parseContactInput({
      ...VALID,
      name: "  山田 太郎  ",
      message: "1行目\r\n2行目\r3行目",
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.name).toBe("山田 太郎");
      expect(r.data.message).toBe("1行目\n2行目\n3行目");
    }
  });
});

describe("疑わしさの判定", () => {
  const base = {
    type: "work" as const,
    name: "山田 太郎",
    company: "",
    email: "taro@example.com",
    message: "",
  };

  it("ふつうの依頼は、疑わしいとしない", () => {
    const r = assessContact({
      ...base,
      message:
        "React と TypeScript での業務システム開発について、ご相談させてください。詳細は https://example.com/job をご覧ください。",
    });
    expect(r.suspicious).toBe(false);
  });

  it("エージェントからの案件の紹介は、疑わしいとしない", () => {
    const r = assessContact({
      ...base,
      type: "referral",
      message:
        "フリーランスエンジニア向けの案件をご紹介しております。Next.js の案件で、ぜひご提案させていただきたくご連絡しました。",
    });
    expect(r.suspicious).toBe(false);
  });

  it("日本語が含まれない本文は、疑わしいとする", () => {
    expect(
      assessContact({ ...base, message: "Hello, I have a question." })
        .suspicious,
    ).toBe(true);
  });

  it("URL が3つ以上あれば、疑わしいとする", () => {
    const r = assessContact({
      ...base,
      message:
        "こちらをご覧ください。https://a.example https://b.example https://c.example",
    });
    expect(r.suspicious).toBe(true);
  });

  it("売り込みの言い回しが重なれば、疑わしいとする", () => {
    const r = assessContact({
      ...base,
      message:
        "貴社のホームページを拝見しました。SEO対策と集客のご支援について、無料相談を承っております。",
    });
    expect(r.suspicious).toBe(true);
    expect(r.reasons.join()).toContain("SEO対策");
  });

  it("売り込みの言い回しが1つだけなら、疑わしいとしない", () => {
    const r = assessContact({
      ...base,
      message: "集客用のサイトの開発を、お願いできないかと考えています。",
    });
    expect(r.suspicious).toBe(false);
  });
});
