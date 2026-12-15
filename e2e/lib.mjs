// ブラウザ自動プレイの共通部分。
// 前提: 中継サーバー(npm run dev:server, 8787)とクライアント(npm run dev:client, 1420)が起動していること。
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const URL = process.env.E2E_URL || "http://localhost:1420/";
export const SHOTDIR = process.env.SHOTDIR || "e2e/out";
mkdirSync(SHOTDIR, { recursive: true });

/** ブラウザを開く。CHROME_PATH があればそれを使う。WebGL はソフトウェア描画(SwiftShader)でも動くようにする */
export async function openBrowser() {
  const opts = { args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] };
  if (process.env.CHROME_PATH) opts.executablePath = process.env.CHROME_PATH;
  return chromium.launch(opts);
}

/** 別々の人として新しいページを作る。画面上のエラーは errs に集める */
export async function newPlayer(browser, errs, label) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errs.push(`[${label}] ${e.message}`));
  p.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    // 存在しない部屋に入ろうとした確認などで出る通信エラーは想定内
    if (/WebSocket|Failed to load resource/.test(t)) return;
    errs.push(`[${label}] ${t}`);
  });
  return p;
}

export function shooter(prefix) {
  return (p, name) => p.screenshot({ path: join(SHOTDIR, `${prefix}-${name}.png`) });
}

export function check(cond, msg) {
  if (!cond) throw new Error(`確認に失敗: ${msg}`);
  console.log(`  ✓ ${msg}`);
}

/** 入札画面で、3品への入札額を入れて封をする */
export async function bidAndSeal(p, amounts) {
  await p.waitForSelector(".bidding .seal");
  for (let i = 0; i < amounts.length; i++) await p.fill(`.bid-input >> nth=${i}`, String(amounts[i]));
  await p.click(".bidding .seal");
  await p.waitForSelector(".bidding .sealed, .reveal", { timeout: 10000 });
}
