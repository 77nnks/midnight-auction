// 1人モード: ライバル2人(目利き)と8ラウンド競って結末まで進める。中継サーバーは使わない。
import { openBrowser, newPlayer, shooter, check, URL, bidAndSeal } from "./lib.mjs";

export async function run() {
  const browser = await openBrowser();
  const errs = [];
  const shot = shooter("solo");
  try {
    const p = await newPlayer(browser, errs, "solo");
    await p.goto(URL);
    await p.fill(".name", "ひとり");
    await p.selectOption(".solo-count", "2");
    await p.selectOption(".solo-level", "expert");
    await p.click(".solo-start");
    await p.waitForSelector(".lobby .solo-lobby");
    check((await p.$$(".player")).length === 3, "自分とCPU2人が待合室にいる");
    await p.click(".start");
    await p.waitForSelector(".intro");
    check((await p.$$(".my-orders .order")).length === 2, "注文書が2枚見える");
    check((await p.$$(".my-orders .need")).length >= 4, "注文書に必要な品が1つずつ枠で見える");
    // 遊び方はいつでも開いて閉じられる
    await p.click(".help-btn");
    await p.waitForSelector(".help-overlay");
    await p.click(".help-close");
    check((await p.$(".help-overlay")) === null, "遊び方を開いて閉じられる");
    await p.click(".ready-btn");
    for (let r = 1; r <= 8; r++) {
      await p.waitForSelector(".bidding", { timeout: 15000 });
      if (r === 1) {
        // ＋ボタンで入札額を上げると、残りの金貨が減って見える
        await p.waitForSelector(".bidding .seal");
        // 初めての入札では「贋作と鑑定」の札が出て、「わかった」で閉じる
        check((await p.$(".howto[data-howto=appraise]")) !== null, "初めての入札で鑑定の札が出る");
        await p.click(".howto-ok");
        check((await p.$(".howto[data-howto=appraise]")) === null, "「わかった」で札が閉じる");
        await p.click(".step.plus >> nth=2");
        check((await p.inputValue(".bid-input >> nth=2")) === "1", "＋ボタンで入札額が1枚上がる");
        check((await p.textContent(".sum")).includes("残り 14枚"), "残りの金貨が出る");
        await shot(p, "00-bidding");
      }
      await bidAndSeal(p, [1, 1, 0]);
      await p.waitForSelector(".reveal", { timeout: 15000 });
      if (r === 1) await shot(p, "01-reveal");
      await p.click(".ready-btn");
    }
    check(true, "CPUと8ラウンドの入札と公開を終えた");
    await p.waitForSelector(".finale", { timeout: 15000 });
    check((await p.$$(".score-row")).length === 3, "結末に3人の得点が出る");
    await shot(p, "02-finale");
    // 再読み込みしても1人モードの設定が残っている
    await p.click(".leave");
    await p.waitForSelector(".title");
    check((await p.inputValue(".solo-level")) === "expert", "1人モードの強さの選択が残る");
    check(errs.length === 0, `画面のエラーなし ${errs.join(" / ")}`);
  } finally {
    await browser.close();
  }
}
