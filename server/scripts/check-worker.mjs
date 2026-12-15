// Wrangler の構造化出力と公開中の Worker を照合。古い版の 200 応答は成功にしない。
import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const name = "midnight-auction";

export function deployment(output) {
  const records = output.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  const deploy = records.findLast((entry) => entry.type === "deploy");
  const url = deploy?.targets?.find((target) => /^https:\/\/midnight-auction\.[a-z0-9-]+\.workers\.dev$/.test(target));
  if (deploy?.worker_name !== name || !url || !deploy.version_id) {
    throw new Error("Wrangler の出力から公開先とバージョンを確認できません");
  }
  return { url, version: deploy.version_id };
}

export async function checkHealth({ url, version }) {
  const response = await fetch(`${url}/health`, { redirect: "error", signal: AbortSignal.timeout(8000) });
  if (response.status !== 200) throw new Error(`/health が HTTP ${response.status} を返しました`);
  const body = await response.json();
  if (body.ok !== true || body.name !== name || body.version !== version) {
    throw new Error(`/health の応答が一致しません（期待した版 ${version}、応答 ${body.version ?? "不明"}）`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = deployment(readFileSync(process.argv[2], "utf8"));
  console.log(`確認先 ${target.url}/health`);
  for (let attempt = 1; ; attempt++) {
    try {
      await checkHealth(target);
      break;
    } catch (error) {
      if (attempt === 6) throw error;
      console.warn(`${attempt}回目の確認に失敗。5秒後に再試行します。`, error.message);
      await delay(5000);
    }
  }
  const result = `中継サーバー ${target.url} で公開した版 ${target.version} の応答を確認しました。\n`;
  console.log(result);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, result);
}
