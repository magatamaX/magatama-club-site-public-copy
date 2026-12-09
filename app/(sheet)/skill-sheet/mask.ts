/**
 * 匿名（秘匿）モードの置換定義。
 *
 * 第三者に渡すとき、顧客名・プロダクト名・個人情報を伏せるために使う。
 * **実名は必ずこのテーブルを経由して出力すること**（page.tsx の `n()` ヘルパー）。
 * ベタ書きが残ると匿名モードで実名が漏れるため、tests/mask.test.ts が
 * レンダリング結果を検査して落とす。
 *
 * 【公開用のコピーについて】
 * ここに並んでいるのは架空のサンプルで、実在の会社ではない。運用中のリポジトリでは、
 * 左側に顧客の正式名称が、右側に「業種＋規模」の言い換えが入る。
 * 生年月日の月日も仮の値にしている。
 */
export const MASK: Record<string, string> = {
  株式会社サンプルA: "天文機材の会社（サンプル）",
  サンプルB株式会社: "園芸用品の会社（サンプル）",
  サンプルC合同会社: "図書館システムの会社（サンプル）",
};

/** 匿名モードで伏せる連絡先（表示自体を落とす） */
export const CONTACT_EMAIL = "tomohiro.hizaki@magatama.club";
export const GITHUB_URL = "https://github.com/magatamaX";
export const GITHUB_LABEL = "github.com/magatamaX";

/** 生年月日。実名版では年齢と一緒に表示し、匿名モードでは年齢だけを出す（月日は仮の値） */
export const BIRTH = { year: 1985, month: 1, day: 1 };
export const BIRTH_LABEL = `${BIRTH.year}年${BIRTH.month}月${BIRTH.day}日`;

/**
 * 検査用：匿名モードの出力に現れてはいけない語。
 * MASK のキー（正式名称）だけでなく、**文中で使われる略記やプロダクト名も含める**。
 * tests/mask.test.ts がレンダリング結果を走査し、1つでも残っていれば失敗する。
 */
export const REAL_NAMES = [
  ...Object.keys(MASK),
  // 略記
  "サンプルA",
  "サンプルB",
  "サンプルC",
  // プロダクト名
  "サンプルスター",
  // 個人情報（氏名は、漢字とローマ字の両方）
  "日崎",
  "Hizaki",
  CONTACT_EMAIL,
  GITHUB_LABEL,
  "magatamaX",
  BIRTH_LABEL,
];
