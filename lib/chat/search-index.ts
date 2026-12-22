/**
 * リポジトリに置いた索引（index.generated.json）を読む（AI チャット、Issue #59）。
 * ファイルの形と検索は index-file.ts。
 */
import { toSearchIndex, type IndexFile, type SearchIndex } from "./index-file";
import indexFile from "./index.generated.json";

let cached: SearchIndex | null = null;

/** 索引を、検索できる形で返す（1回だけ組み立てて、使い回す） */
export function loadSearchIndex(): SearchIndex {
  cached ??= toSearchIndex(indexFile as IndexFile);
  return cached;
}
