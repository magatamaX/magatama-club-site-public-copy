"use client";

import { useEffect, useState } from "react";

/**
 * クリックで子要素をモーダル拡大表示するラッパー
 * （参画タイムラインSVGなど、画面では小さすぎる図版用。印刷には影響しない）
 */
export function Zoomable({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden"; // 背面スクロールを止める
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <>
      <div
        className="zoomable"
        role="button"
        tabIndex={0}
        aria-label="タイムラインを拡大表示"
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") setOpen(true);
        }}
      >
        {children}
        <span className="zoomable-hint">🔍 クリックで拡大</span>
      </div>
      {open && (
        <div className="zoom-overlay" onClick={() => setOpen(false)}>
          <div className="zoom-panel" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="zoom-close"
              aria-label="閉じる"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
            <div className="zoom-body">{children}</div>
          </div>
        </div>
      )}
    </>
  );
}
