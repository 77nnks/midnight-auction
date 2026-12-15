// 動いている中継サーバーに人数分のボットで接続し、部屋作成から結末まで自動で遊ぶ確認用スクリプト
// 使い方: node server/scripts/smoke.mjs [http://localhost:8787] [人数(2〜4、既定3)]
import assert from "node:assert/strict";

const base = process.argv[2] ?? "http://localhost:8787";
const count = Number(process.argv[3] ?? 3);
// 通信の版はサーバーの /health から受け取る(版が合わないと部屋に入れない)
const { protocol } = await (await fetch(`${base}/health`)).json();
assert.equal(typeof protocol, "number", "/health が通信の版を返していません");

/** 持っている金貨の範囲で、ランダムに3品へ割り振る */
function randomBid(coins, lots) {
  const amounts = lots.map(() => 0);
  let left = Math.floor(Math.random() * (coins + 1));
  while (left > 0) {
    amounts[Math.floor(Math.random() * lots.length)]++;
    left--;
  }
  return amounts;
}

function bot(name, code) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace(/^http/, "ws")}/rooms/${code}/ws`);
    const p = { name, ws, id: null, orders: null, reveals: [], phaseKey: "", appraised: 0 };
    p.done = new Promise((res) => (p.finish = res));
    ws.onopen = () => ws.send(JSON.stringify({ t: "hello", name, protocol }));
    ws.onerror = reject;
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.t === "error") reject(new Error(`[${name}] ${m.message}`));
      if (m.t === "welcome") {
        p.id = m.playerId;
        resolve(p);
      }
      if (m.t === "orders") p.orders = m.orders;
      if (m.t === "secret" && m.appraised.length) p.appraised = Math.max(p.appraised, m.appraised.length);
      if (m.t === "bidResult") assert.ok(m.ok, `[${name}] 入札が断られました: ${m.message}`);
      if (m.t === "room") {
        const ph = m.phase;
        const key = `${ph.kind}:${ph.round ?? ""}`;
        // 準備状態などが変わると同じ画面が再通知される。画面の切り替わりでだけ動く
        if (key === p.phaseKey) return;
        p.phaseKey = key;
        if (ph.kind === "intro" || ph.kind === "reveal") ws.send(JSON.stringify({ t: "ready" }));
        if (ph.kind === "reveal") p.reveals.push(ph.round);
        if (ph.kind === "bidding") {
          // 第1ラウンドは1品目を鑑定してから入札する(結果は本人にだけ届く)
          if (ph.round === 1) ws.send(JSON.stringify({ t: "appraise", round: 1, lot: 0 }));
          const me = m.players.find((x) => x.id === p.id);
          ws.send(JSON.stringify({ t: "bid", round: ph.round, amounts: randomBid(me.coins, ph.lots) }));
        }
      }
      if (m.t === "finale") p.finish(m.result);
    };
  });
}

setTimeout(() => {
  console.error("通信テストがタイムアウトしました");
  process.exit(1);
}, 120_000).unref();

const res = await fetch(`${base}/rooms`, { method: "POST" });
assert.ok(res.ok, `部屋の作成に失敗しました (HTTP ${res.status})`);
const { code } = await res.json();
console.log("部屋コード", code, "/ 人数", count);
const bots = [];
for (let i = 0; i < count; i++) bots.push(await bot(`ボット${i + 1}`, code));
bots[0].ws.send(JSON.stringify({ t: "start" }));
const results = await Promise.all(bots.map((b) => b.done));
for (const b of bots) {
  assert.equal(b.orders?.length, 2, `${b.name} に注文書が2枚届く`);
  assert.deepEqual(b.reveals, [1, 2, 3, 4, 5, 6, 7, 8], `${b.name} が全ラウンドの公開を受け取る`);
  assert.equal(b.appraised, 1, `${b.name} に鑑定の結果が届く`);
}
for (const r of results.slice(1)) assert.deepEqual(r, results[0], "全員に同じ結末が届く");
console.log("最終得点:", results[0].scores.map((s) => `${s.name} ${s.score}点`).join(", "));
for (const b of bots) b.ws.close();
process.exit(0);
