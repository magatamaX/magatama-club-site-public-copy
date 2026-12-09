import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  // tsconfig は Next 用に jsx: "preserve" なので、テスト実行時のJSX変換はここで行う
  // （経歴書ページをレンダリングして匿名モードの実名漏れを検査するために必要）
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
