import { describe, expect, it } from "vitest";
import { safePath } from "@/lib/safe-path";

describe("safePath（ログイン後の戻り先）", () => {
  it.each([
    ["/skill-sheet", "/skill-sheet"],
    ["/skill-sheet?anon=1", "/skill-sheet?anon=1"],
    ["/", "/"],
  ])("サイト内のパス（%s）はそのまま通す", (raw, expected) => {
    expect(safePath(raw)).toBe(expected);
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "/\\/evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "/\r/evil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "evil",
    "",
  ])("外へ出る値（%j）は / にする", (raw) => {
    expect(safePath(raw)).toBe("/");
  });

  it("値が無いときは / にする", () => {
    expect(safePath(undefined)).toBe("/");
    expect(safePath(null)).toBe("/");
  });

  it("通した値は、どのサイトを基準に解決しても外へ出ない", () => {
    for (const raw of ["/skill-sheet", "/a/../b", "/a//b", "/%5Cevil.com"]) {
      const resolved = new URL(safePath(raw), "https://example.com");
      expect(resolved.origin).toBe("https://example.com");
    }
  });
});
