// タイトル画面: 表示、画質の設定が残ること、存在しない部屋に入ろうとするとタイトルに戻って理由が出ること。
import { openBrowser, newPlayer, shooter, check, URL } from "./lib.mjs";

export async function run() {
  const browser = await openBrowser();
  const errs = [];
  const shot = shooter("nav");
  try {
    const p = await newPlayer(browser, errs, "nav");
    await p.goto(URL);
    await p.waitForSelector(".title h1");
    check((await p.textContent(".title h1")).includes("闇の競り市"), "タイトルが出る");
    await shot(p, "01-title");
    await p.selectOption(".quality", "low");
    await p.reload();
    await p.waitForSelector(".quality");
    check((await p.inputValue(".quality")) === "low", "画質の設定が再読み込み後も残る");
    await p.click(".to-guide");
    check((await p.$$(".guide-cards li")).length === 5, "「はじめての方へ」に手順の札が5枚出る");
    await shot(p, "01b-guide");
    await p.click(".guide-online");
    await p.waitForSelector(".code");
    await p.fill(".code", "ZZZZ");
    await p.click(".join");
    await p.waitForSelector(".title .error", { timeout: 20000 });
    check(true, "存在しない部屋ではタイトルに戻って理由が出る");
    check((await p.$$(".title .code")).length === 1, "戻った画面でそのままコードを入れ直せる");
    await shot(p, "02-no-room");
    check(errs.length === 0, `画面のエラーなし ${errs.join(" / ")}`);
  } finally {
    await browser.close();
  }
}
