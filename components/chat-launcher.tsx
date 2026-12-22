"use client";

import { useEffect, useRef, useState } from "react";
import { ChatPanel } from "@/components/chat-panel";

/**
 * AI チャットの入口（Issue #59）。画面の右下に、いつも浮かせておくアイコン。
 * 押すと、アイコンの位置から伸びるように、チャットの枠が開く。
 * - 閉じ方: 枠の閉じるボタン、アイコンをもう一度押す、Esc キー
 * - 枠の中身（Turnstile の部品を含む）は、初めて開いたときに作る。ページを開いただけの人には、読み込まない
 * - 狭い画面では、枠を画面いっぱいに近い大きさで開き、そのあいだアイコンは隠す
 * - OS の「視差効果を減らす」の設定のときは、開閉の動きを止める
 */

const PANEL_ID = "chat-panel";

// 位置と大きさ。狭い画面では、ほぼ画面いっぱい。広い画面では、アイコンの上に、決まった大きさで出す
const SHELL =
  "fixed bottom-3 left-3 right-3 top-3 z-40 flex origin-bottom-right flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-[0_18px_50px_-12px_rgba(22,32,58,0.35)] transition-[scale,opacity] motion-reduce:transition-none md:bottom-24 md:left-auto md:right-6 md:top-auto md:h-[min(620px,calc(100dvh-8rem))] md:w-[400px] print:hidden";
// 開くときは、少し行き過ぎてから戻る（伸びるように見せる）。閉じるときは、短く
const SHELL_OPEN =
  "scale-100 opacity-100 duration-300 ease-[cubic-bezier(0.34,1.3,0.64,1)]";
const SHELL_CLOSED =
  "pointer-events-none scale-0 opacity-0 duration-200 ease-in";

export function ChatLauncher({ siteKey }: { siteKey: string }) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    // 閉じたら、操作の位置をアイコンに戻す
    if (wasOpen.current && !open) {
      buttonRef.current?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // かな漢字変換を取り消す Esc では、閉じない
      if (e.key === "Escape" && !e.isComposing) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <div
        id={PANEL_ID}
        role="dialog"
        aria-label="経歴について質問する"
        inert={!open}
        className={`${SHELL} ${open ? SHELL_OPEN : SHELL_CLOSED}`}
      >
        {used && (
          <ChatPanel
            siteKey={siteKey}
            open={open}
            onClose={() => setOpen(false)}
          />
        )}
      </div>

      <button
        ref={buttonRef}
        type="button"
        aria-label={open ? "チャットを閉じる" : "経歴について AI に質問する"}
        aria-expanded={open}
        aria-controls={PANEL_ID}
        title={open ? "閉じる" : "経歴について AI に質問する"}
        onClick={() => {
          setUsed(true);
          setOpen((now) => !now);
        }}
        className={`fixed bottom-4 right-4 z-40 h-14 w-14 items-center justify-center rounded-full bg-accent text-white shadow-lg transition hover:-translate-y-px hover:bg-accent-dark hover:shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:bottom-6 md:right-6 print:hidden ${open ? "hidden md:flex" : "flex"}`}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-6.5 w-6.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {open ? (
            <path d="M6 6l12 12M18 6L6 18" />
          ) : (
            <>
              <path d="M6.5 3.5h11A2.5 2.5 0 0 1 20 6v7.5a2.5 2.5 0 0 1-2.5 2.5h-6l-4 3.4V16h-1A2.5 2.5 0 0 1 4 13.5V6a2.5 2.5 0 0 1 2.5-2.5Z" />
              <path
                d="M8.6 9.8h.01M12 9.8h.01M15.4 9.8h.01"
                strokeWidth="2.4"
              />
            </>
          )}
        </svg>
      </button>
    </>
  );
}
