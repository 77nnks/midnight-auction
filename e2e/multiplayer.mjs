// 2人で部屋を作り、8ラウンド入札して結末まで進める(2人なので番頭も入札する)。
import { openBrowser, newPlayer, shooter, check, URL, bidAndSeal } from "./lib.mjs";

export async function run() {
  const browser = await openBrowser();
  const errs = [];
  const shot = shooter("multi");
  try {
    const A = await newPlayer(browser, errs, "A");
    const B = await newPlayer(browser, errs, "B");
    await A.goto(URL);
    await B.goto(URL);
    await A.fill(".name", "古物商A");
    await A.click(".create");
    await A.waitForSelector(".big-code");
    const code = (await A.textContent(".big-code")).trim();
    check(/^[A-Z]{4}$/.test(code), `部屋コードが4文字 (${code})`);
    await B.fill(".name", "古物商B");
    await B.fill(".code", code);
    await B.click(".join");
    await B.waitForSelector(".lobby");
    await A.waitForFunction(() => document.querySelectorAll(".player").length === 2);
    await shot(A, "01-lobby");
    await A.click(".start");
    await A.waitForSelector(".intro");
    await B.waitForSelector(".intro");
    check((await A.$$(".my-orders .order")).length === 2, "注文書が2枚見える");
    await shot(A, "02-intro");
    await A.click(".ready-btn");
    await B.click(".ready-btn");
    for (let r = 1; r <= 8; r++) {
      await A.waitForSelector(".bidding");
      if (r === 1) {
        check((await A.textContent(".bidding .twist")).includes("静かな夜"), "第1ラウンドの趣向は静かな夜");
      } else {
        check((await A.$(".bidding .twist")) !== null, `第${r}ラウンドの趣向が出る`);
      }
      if (r === 1) {
        // 持っている金貨を超える入札は断られる
        await A.fill(".bid-input >> nth=0", "99");
        await A.click(".bidding .seal");
        await A.waitForSelector(".bidding .error");
        check(true, "金貨を超える入札は断られる");
        // 品名をクリックしても鑑定は使われない(入札欄に移るだけ)
        await B.click(".lot >> nth=2", { position: { x: 4, y: 4 } });
        check((await B.textContent(".appraisals-left")).includes("残り3回"), "品名のクリックでは鑑定が減らない");
        // 1品目を鑑定すると、結果が自分にだけ出て回数が減る
        await A.click(".appraise >> nth=0");
        await A.waitForSelector(".appraisal-result");
        check((await A.textContent(".appraisals-left")).includes("残り2回"), "鑑定すると残りが2回になる");
        check((await B.$(".appraisal-result")) === null, "鑑定の結果はほかの人には出ない");
      }
      await bidAndSeal(A, [1, 0, 0]);
      await bidAndSeal(B, [0, 1, 0]);
      await A.waitForSelector(".reveal");
      await B.waitForSelector(".reveal");
      if (r === 1) {
        check((await B.$(".reveal .appraised-mark")) !== null, "公開の表に誰が鑑定したかが出る");
        await shot(A, "03-reveal");
      }
      await A.click(".ready-btn");
      await B.click(".ready-btn");
    }
    check(true, "8ラウンドの入札と公開を終えた");
    await A.waitForSelector(".finale");
    await B.waitForSelector(".finale");
    check((await A.$$(".score-row")).length === 2, "結末に2人の得点が出る");
    check((await A.$$(".finale .fakes")).length === 2, "結末で全員の贋作が公開される");
    await shot(A, "04-finale");
    await A.click(".rematch");
    await A.waitForSelector(".lobby");
    check(true, "部屋主が待合室に戻せる");
    check(errs.length === 0, `画面のエラーなし ${errs.join(" / ")}`);
  } finally {
    await browser.close();
  }
}
