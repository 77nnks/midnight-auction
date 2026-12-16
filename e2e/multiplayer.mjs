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
    await A.click(".to-online");
    await A.click(".create");
    await A.waitForSelector(".big-code");
    const code = (await A.textContent(".big-code")).trim();
    check(/^[A-Z]{4}$/.test(code), `部屋コードが4文字 (${code})`);
    await B.fill(".name", "古物商B");
    await B.click(".to-online");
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
      } else if (r === 8) {
        check((await A.textContent(".bidding .twist")).includes("大競り") && (await A.$$(".bidding .lot")).length === 1, "最終ラウンドは大競りで1品だけ");
      } else {
        check((await A.$(".bidding .twist")) !== null, `第${r}ラウンドの趣向が出る`);
      }
      if (r === 1) {
        // 持っている金貨を超える入札は断られる
        await A.click(`.lot.pickable[data-i="0"] .lot-head`);
        await A.fill(".bid-input", "99");
        await A.click(".bidding .seal");
        await A.waitForSelector(".bidding .error");
        check(true, "金貨を超える入札は断られる");
        // 品をクリックしても鑑定は使われない(選ぶだけ)。回数は特技(鑑定士)で変わるので、始めの数から比べる
        const left = async (p) => Number((await p.textContent(".appraisals-left")).match(/あと(\d+)回/)[1]);
        const a0 = await left(A);
        const b0 = await left(B);
        await B.click(".lot >> nth=2", { position: { x: 4, y: 4 } });
        check((await B.$(`.lot.selected[data-i="2"]`)) !== null, "品のクリックで品が選ばれる");
        check((await left(B)) === b0, "品のクリックでは鑑定が減らない");
        // 1品目を鑑定すると、結果が自分にだけ出て回数が減る
        await A.click(".appraise >> nth=0");
        await A.waitForSelector(".appraisal-result");
        check((await left(A)) === a0 - 1, "鑑定すると残りが1回減る");
        check((await B.$(".appraisal-result")) === null, "鑑定の結果はほかの人には出ない");
      }
      // 第1ラウンドは同じ品に入って A が競り勝つ。以降は別々の品
      await bidAndSeal(A, 0, r === 1 ? 3 : 1);
      await bidAndSeal(B, r === 1 || r === 8 ? 0 : 1, r === 1 ? 2 : 1);
      await A.waitForSelector(".reveal");
      await B.waitForSelector(".reveal");
      if (r === 1) {
        check((await B.$(".reveal .appraised-by")) !== null, "公開で誰が鑑定したかが出る");
        check((await B.$(".reveal .bidders li.lose.me")) !== null, "競り負けた札が見える");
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
