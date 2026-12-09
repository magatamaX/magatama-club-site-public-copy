"use client";

/**
 * 印刷・PDF保存ボタン（フローティング）
 * ページ自体がA4印刷用にスタイル済みのため、ブラウザの印刷機能で
 * 常に最新内容のPDFを各自で保存できる（PDFファイルの二重管理を排除）
 */
export function PrintButton() {
  return (
    <button
      type="button"
      className="fab fab-primary"
      onClick={() => window.print()}
    >
      🖨 印刷・PDF保存
    </button>
  );
}
