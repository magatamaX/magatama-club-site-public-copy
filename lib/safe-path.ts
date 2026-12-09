/**
 * オープンリダイレクト対策。ログイン後の戻り先として、サイト内のパスだけを通す。
 *
 * 先頭が "/" かどうかだけでは足りない。ブラウザと URL の仕様は、"\" を "/" と同じに扱い、
 * タブや改行を取り除いてから解釈するので、"/\evil.com" や "/<タブ>/evil.com" は
 * "//evil.com"（外部のサイト）として解決される。
 * そこで、実際に URL として解決し、行き先がこのサイトのままであることを確かめる。
 */
const BASE = "http://internal.invalid";
// "\" と制御文字（タブ・改行を含む）は、戻り先のパスに現れる理由がない
const SUSPICIOUS = /[\\\u0000-\u001f\u007f]/;

export function safePath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || SUSPICIOUS.test(raw)) return "/";
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return "/";
  }
  if (url.origin !== BASE) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
