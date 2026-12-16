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
    await p.click(".to-solo");
    await p.click('.count-pick[data-count="2"]');
    await p.click('.level-pick[data-level="expert"]');
    await p.click(".solo-start");
    await p.waitForSelector(".lobby .solo-lobby");
    check((await p.$$(".player")).length === 3, "自分とCPU2人が待合室にいる");
    await p.click(".start");
    await p.waitForSelector(".intro");
    check((await p.$$(".my-orders .order")).length === 2, "注文書が2枚見える");
    check((await p.$$(".my-orders .commission")).length === 3, "みんなの依頼書が3枚見える");
    check((await p.$$(".players .hint-chip")).length === 3, "全員の注文書の手がかり(ねらい)が名札に見える");
    check((await p.$$(".players .ability-chip")).length === 3, "全員の特技が名札に見える");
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
        await p.waitForSelector(".bidding .lot.pickable");
        // 初めての入札では「1品を選んで金貨を伏せる」の札が出て、「わかった」で次の「贋作と鑑定」の札に替わる
        check((await p.$(".howto[data-howto=bid]")) !== null, "初めての入札で選び方の札が出る");
        await shot(p, "00-bidding-howto");
        await p.click(".howto-ok");
        check((await p.$(".howto[data-howto=bid]")) === null, "「わかった」で札が閉じる");
        check((await p.$(".howto[data-howto=appraise]")) !== null, "続けて鑑定の札が出る");
        await p.click(".howto-ok");
        // 品を選ぶまでは封をできず、見送りだけ選べる
        check((await p.$(".bidding .seal")) === null && (await p.$(".bidding .pass")) !== null, "品を選ぶ前は見送りだけ");
        await p.click(`.lot.pickable[data-i="2"] .lot-head`);
        check((await p.$(`.lot.selected[data-i="2"]`)) !== null, "クリックした品が選ばれる");
        check((await p.inputValue(".bid-input")) === "1", "選ぶと金貨1枚から始まる");
        await p.click(".step.plus");
        check((await p.inputValue(".bid-input")) === "2", "＋ボタンで金貨が1枚上がる");
        await shot(p, "00-bidding");
        // 別の品を選び直せる(金貨の枚数はそのまま)
        await p.click(`.lot.pickable[data-i="0"] .lot-head`);
        check((await p.$(`.lot.selected[data-i="0"]`)) !== null && (await p.$$(".lot.selected")).length === 1, "選び直すと1品だけが選ばれる");
        check((await p.inputValue(".bid-input")) === "2", "選び直しても金貨の枚数は残る");
      }
      // 奇数ラウンドは1品目に札、偶数ラウンドは見送り
      await bidAndSeal(p, r % 2 ? 0 : null, 2);
      await p.waitForSelector(".reveal", { timeout: 15000 });
      if (r === 1) {
        check((await p.$$(".reveal .lot-result .bidders")).length === 3, "公開で品ごとに札を出した人が並ぶ");
        await shot(p, "01-reveal");
      }
      await p.click(".ready-btn");
    }
    check(true, "CPUと8ラウンドの入札と公開を終えた");
    await p.waitForSelector(".finale", { timeout: 15000 });
    check((await p.$$(".score-row")).length === 3, "結末に3人の得点が出る");
    await shot(p, "02-finale");
    // 再読み込みしても1人モードの設定が残っている
    await p.click(".leave");
    await p.waitForSelector(".title");
    await p.click(".to-solo");
    check((await p.getAttribute(".level-pick.on", "data-level")) === "expert", "1人モードの強さの選択が残る");
    check((await p.getAttribute(".count-pick.on", "data-count")) === "2", "1人モードの人数の選択が残る");
    check(errs.length === 0, `画面のエラーなし ${errs.join(" / ")}`);
  } finally {
    await browser.close();
  }
}
