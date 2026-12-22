/**
 * Cloudflare Turnstile（人かどうかの確認）の、画面の側の部品の型。
 * お問い合わせフォームと AI チャットの両方が使う。window.turnstile の宣言は1か所にまとめる
 * （2か所で別々に宣言すると、型が食い違う）。
 * https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/
 */

export type TurnstileApi = {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string;
      /** 省くと、訪問者のブラウザの言語（auto） */
      language?: string;
      /** interaction-only: 操作が要るときだけ、部品を見せる */
      appearance?: "always" | "execute" | "interaction-only";
      /** flexible: 幅を、置いた場所に合わせる */
      size?: "normal" | "flexible" | "compact";
      /** トークンの期限（5分）が切れたときに、自動で取り直すか。省くと auto */
      "refresh-expired"?: "auto" | "manual" | "never";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
      /** 訪問者の操作（チェック）が要る状態に入る前・出た後に呼ばれる */
      "before-interactive-callback"?: () => void;
      "after-interactive-callback"?: () => void;
    },
  ) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** 部品のスクリプト。自分で描く（render=explicit） */
export const TURNSTILE_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
