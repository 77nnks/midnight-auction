import { describe, expect, it } from "vitest";
import { APPRAISER_EXTRA, BANTO_ID, GRAND_BONUS, WEALTHY_EXTRA, ITEM_KINDS, type ClientMsg, type ItemKind, type ServerMsg } from "../../shared/src/protocol";
import { DEFAULT_RULES, Game, pickHint, resolveLots, validateBid, type GameIO } from "../src/game/game";
import { COMMISSION_PAIRS, ORDER_POOL, dealCommissions, dealOrders, makeDeck, meetsNeeds, scoreHand } from "../src/game/orders";
import { seededRng } from "../src/game/rng";

/** 時間を手で進められる GameIO */
function fakeIO(seed = 1) {
  let now = 0;
  let id = 0;
  const timers: { at: number; fn: () => void; alive: boolean }[] = [];
  const inbox = new Map<string, ServerMsg[]>();
  const io: GameIO = {
    send: (pid, msg) => inbox.set(pid, [...(inbox.get(pid) ?? []), msg]),
    now: () => now,
    setTimer: (ms, fn) => {
      const t = { at: now + ms, fn, alive: true };
      timers.push(t);
      return () => (t.alive = false);
    },
    rng: seededRng(seed),
    newId: () => `p${++id}`,
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((t) => t.alive && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      next.alive = false;
      now = next.at;
      next.fn();
    }
    now = end;
  };
  const last = <T extends ServerMsg["t"]>(pid: string, t: T) =>
    [...(inbox.get(pid) ?? [])].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined;
  return { io, advance, last, inbox };
}

function setup(n: number, seed = 1) {
  const f = fakeIO(seed);
  // 特技は配らない(金貨・鑑定の回数を決まった数で確かめるため)。特技のテストは別に用意する
  const game = new Game("ABCD", f.io, { ...DEFAULT_RULES, abilities: false });
  const ids = Array.from({ length: n }, (_, i) => game.join(`P${i + 1}`) as string);
  const send = (pid: string, msg: ClientMsg) => game.handle(pid, msg);
  const phase = (pid = ids[0]) => f.last(pid, "room")!.phase;
  return { ...f, game, ids, send, phase };
}

describe("落札の決まり方", () => {
  it("最高額の人が落札する", () => {
    const r = resolveLots({ a: [3, 0, 1], b: [2, 5, 0] }, 3);
    expect(r.winners).toEqual(["a", "b", "a"]);
    expect(r.tied).toEqual([false, false, false]);
  });
  it("最高額が同額なら流れる", () => {
    const r = resolveLots({ a: [4, 1, 0], b: [4, 0, 0], c: [1, 1, 0] }, 3);
    expect(r.winners).toEqual([null, null, null]);
    expect(r.tied).toEqual([true, true, false]);
  });
  it("全員0枚なら流れる(同額扱いにはしない)", () => {
    const r = resolveLots({ a: [0], b: [0] }, 1);
    expect(r.winners).toEqual([null]);
    expect(r.tied).toEqual([false]);
  });
});

describe("入札の確認", () => {
  it("札は1品に1枚以上、持っている金貨まで", () => {
    expect(validateBid(0, 16, 3, 15)).toMatch(/超えています/);
    expect(validateBid(2, 15, 3, 15)).toBeNull();
    expect(validateBid(1, 0, 3, 15)).toMatch(/1枚以上/);
  });
  it("見送り(品を選ばない)はいつでもよい", () => {
    expect(validateBid(null, 0, 3, 0)).toBeNull();
  });
  it("品の位置が違う・負の数・小数・形が違うものは受け付けない", () => {
    expect(validateBid(3, 1, 3, 15)).not.toBeNull();
    expect(validateBid(-1, 1, 3, 15)).not.toBeNull();
    expect(validateBid(0, 1.5, 3, 15)).not.toBeNull();
    expect(validateBid(0, -2, 3, 15)).not.toBeNull();
    expect(validateBid("x", 1, 3, 15)).not.toBeNull();
    expect(validateBid([1, 0, 0], 1, 3, 15)).not.toBeNull();
  });
});

describe("山と注文書", () => {
  it("山は6種類×5点の30点で、各種類1点ずつ贋作が混ざる", () => {
    const deck = makeDeck(seededRng(3));
    expect(deck).toHaveLength(30);
    expect(new Set(deck.map((p) => p.kind)).size).toBe(6);
    const fakes = deck.filter((p) => p.fake).map((p) => p.kind);
    expect([...fakes].sort()).toEqual([...new Set(fakes)].sort());
    expect(fakes).toHaveLength(6);
  });
  it("4人に2枚ずつ、重ならずに配れる", () => {
    const hands = dealOrders(seededRng(5), 4);
    const ids = hands.flat().map((o) => o.id);
    expect(ids).toHaveLength(8);
    expect(new Set(ids).size).toBe(8);
    expect(ORDER_POOL.length).toBeGreaterThanOrEqual(8);
  });
  it("得点: 仕上がった注文書 + 余った品 + 金貨3枚で1点", () => {
    const watch = ORDER_POOL.find((o) => o.id === "watchmaker")!; // 時計2・宝石箱1 → 14点
    const col = ORDER_POOL.find((o) => o.id === "collector")!; // 肖像画3 → 18点
    const s = scoreHand([watch, col], ["watch", "watch", "jewelbox", "portrait", "mask"], 7);
    expect(s.completed).toEqual(["watchmaker"]);
    expect(s.orderPoints).toBe(14);
    expect(s.leftoverItems).toBe(2);
    expect(s.score).toBe(14 + 2 + 2);
  });
  it("品が足りないときは、得点が高くなるほうの注文書を仕上げる", () => {
    const a = { id: "a", name: "A", needs: { watch: 2 }, points: 10 } as const;
    const b = { id: "b", name: "B", needs: { watch: 2, mask: 1 }, points: 16 } as const;
    const s = scoreHand([a, b], ["watch", "watch", "mask"], 0);
    expect(s.completed).toEqual(["b"]);
    expect(s.score).toBe(16);
  });
});

describe("1試合の進行", () => {
  it("1人では始められない。部屋主が2人以上で始めると注文書が本人にだけ届く", () => {
    const one = setup(1);
    one.send(one.ids[0], { t: "start" });
    expect(one.phase().kind).toBe("lobby");

    const g = setup(3);
    g.send(g.ids[1], { t: "start" }); // 部屋主でない
    expect(g.phase().kind).toBe("lobby");
    g.send(g.ids[0], { t: "start" });
    expect(g.phase().kind).toBe("intro");
    const orders = g.ids.map((id) => g.last(id, "orders")!.orders.map((o) => o.id));
    expect(orders.every((o) => o.length === 2)).toBe(true);
    expect(new Set(orders.flat()).size).toBe(6);
    // 全員への状態には注文書が入らない
    expect(JSON.stringify(g.last(g.ids[0], "room"))).not.toContain(orders[1][0]);
  });

  it("全員が封をすると時間を待たずに公開し、落札者が払って品を得る。払った金貨は競り負けた人に入る。毎ラウンド金貨+2", () => {
    const g = setup(3);
    g.send(g.ids[0], { t: "start" });
    g.advance(DEFAULT_RULES.introMs);
    const ph = g.phase();
    expect(ph.kind).toBe("bidding");
    if (ph.kind !== "bidding") return;
    g.send(g.ids[0], { t: "bid", round: 1, lot: 0, amount: 5 });
    expect(g.last(g.ids[0], "room")!.sealedIds).toEqual([g.ids[0]]);
    g.send(g.ids[1], { t: "bid", round: 1, lot: 0, amount: 3 }); // 1品目で競り負ける(払わず、落札者の5枚をもらう)
    g.send(g.ids[2], { t: "bid", round: 1, lot: 2, amount: 1 }); // 3品目は1人だけなので言い値で買える
    const rv = g.phase();
    expect(rv.kind).toBe("reveal");
    if (rv.kind !== "reveal") return;
    expect(rv.result.winners).toEqual([g.ids[0], null, g.ids[2]]);
    const players = g.last(g.ids[0], "room")!.players;
    expect(players.map((p) => p.coins)).toEqual([15 - 5 + 2, 15 + 5 + 2, 15 - 1 + 2]);
    expect(rv.result.shares).toEqual({ [g.ids[0]]: 0, [g.ids[1]]: 5, [g.ids[2]]: 0 });
    expect(players[0].items).toEqual([ph.lots[0]]);
    expect(players[1].items).toEqual([]);
    // 公開の入札額は、選んだ品だけに額が入る
    expect(rv.result.bids[g.ids[1]]).toEqual([3, 0, 0]);
  });

  it("同じ品で最高額が同額なら流れて、誰も払わない", () => {
    const g = setup(3);
    g.send(g.ids[0], { t: "start" });
    g.advance(DEFAULT_RULES.introMs);
    g.send(g.ids[0], { t: "bid", round: 1, lot: 1, amount: 4 });
    g.send(g.ids[1], { t: "bid", round: 1, lot: 1, amount: 4 });
    g.send(g.ids[2], { t: "bid", round: 1, lot: null, amount: 0 });
    const rv = g.phase();
    if (rv.kind !== "reveal") throw new Error(rv.kind);
    expect(rv.result.winners).toEqual([null, null, null]);
    expect(rv.result.tied).toEqual([false, true, false]);
    expect(g.last(g.ids[0], "room")!.players.map((p) => p.coins)).toEqual([17, 17, 17]);
  });

  it("封は一度だけ。金貨を超える・0枚・品の位置が違う入札は断られて、封をしていない扱いのまま", () => {
    const g = setup(2);
    g.send(g.ids[0], { t: "start" });
    g.advance(DEFAULT_RULES.introMs);
    g.send(g.ids[0], { t: "bid", round: 1, lot: 0, amount: 20 });
    expect(g.last(g.ids[0], "bidResult")).toMatchObject({ ok: false });
    g.send(g.ids[0], { t: "bid", round: 1, lot: 0, amount: 0 });
    expect(g.last(g.ids[0], "bidResult")).toMatchObject({ ok: false, message: "金貨は1枚以上にしてください" });
    g.send(g.ids[0], { t: "bid", round: 1, lot: 3, amount: 1 });
    expect(g.last(g.ids[0], "bidResult")).toMatchObject({ ok: false });
    expect(g.last(g.ids[0], "room")!.sealedIds).toEqual([]);
    g.send(g.ids[0], { t: "bid", round: 1, lot: 0, amount: 1 });
    g.send(g.ids[0], { t: "bid", round: 1, lot: 1, amount: 2 });
    expect(g.last(g.ids[0], "bidResult")).toMatchObject({ ok: false, message: "もう封をしています" });
  });

  it("時間切れで封をしていない人は見送り。2人のときは番頭もどれか1品に入札する", () => {
    const g = setup(2, 7);
    g.send(g.ids[0], { t: "start" });
    g.advance(DEFAULT_RULES.introMs);
    g.send(g.ids[0], { t: "bid", round: 1, lot: 0, amount: 1 });
    g.advance(DEFAULT_RULES.biddingMs);
    const rv = g.phase();
    expect(rv.kind).toBe("reveal");
    if (rv.kind !== "reveal") return;
    expect(rv.result.bids[g.ids[1]]).toEqual([0, 0, 0]);
    const banto = rv.result.bids[BANTO_ID];
    expect(banto).toHaveLength(3);
    const placed = banto.filter((b) => b > 0);
    expect(placed).toHaveLength(1);
    expect(placed[0]).toBeLessThanOrEqual(DEFAULT_RULES.bantoMaxBid);
  });

  it("3人以上では番頭は入札しない", () => {
    const g = setup(3);
    g.send(g.ids[0], { t: "start" });
    g.advance(DEFAULT_RULES.introMs + DEFAULT_RULES.biddingMs);
    const rv = g.phase();
    if (rv.kind !== "reveal") throw new Error(rv.kind);
    expect(rv.result.bids[BANTO_ID]).toBeUndefined();
  });

  it("8ラウンド後に結末になり、全員に同じ得点が届く。部屋主は待合室に戻せる", () => {
    const g = setup(2);
    g.send(g.ids[0], { t: "start" });
    for (const id of g.ids) g.send(id, { t: "ready" });
    for (let r = 1; r <= DEFAULT_RULES.rounds; r++) {
      expect(g.phase()).toMatchObject({ kind: "bidding", round: r });
      for (const id of g.ids) g.send(id, { t: "bid", round: r, lot: 0, amount: 1 });
      for (const id of g.ids) g.send(id, { t: "ready" });
    }
    expect(g.phase().kind).toBe("finale");
    const a = g.last(g.ids[0], "finale")!.result;
    expect(g.last(g.ids[1], "finale")!.result).toEqual(a);
    expect(a.scores).toHaveLength(2);
    expect(a.scores[0].score).toBeGreaterThanOrEqual(a.scores[1].score);
    g.send(g.ids[0], { t: "rematch" });
    expect(g.phase().kind).toBe("lobby");
  });

  it("切断した人は待たずに進み、同じIDで戻ると注文書を送り直す。始まった部屋に新しい人は入れない", () => {
    const g = setup(3);
    g.send(g.ids[0], { t: "start" });
    g.advance(DEFAULT_RULES.introMs);
    g.game.leave(g.ids[2]);
    g.send(g.ids[0], { t: "bid", round: 1, lot: null, amount: 0 });
    g.send(g.ids[1], { t: "bid", round: 1, lot: null, amount: 0 });
    expect(g.phase().kind).toBe("reveal");
    expect(g.game.join("新顔")).toEqual({ error: "この部屋はもう始まっています" });
    g.inbox.set(g.ids[2], []);
    expect(g.game.join("P3", g.ids[2])).toBe(g.ids[2]);
    g.game.resendState(g.ids[2]);
    expect(g.last(g.ids[2], "orders")!.orders).toHaveLength(2);
  });
});

describe("趣向の進行", () => {
  it("入札の画面で趣向が全員に公開され、覆いの品は中身も山の残り数も漏れない", () => {
    // 覆いの品が出るまでラウンドを進める
    const g = setup(3, 3);
    g.send(g.ids[0], { t: "start" });
    for (const id of g.ids) g.send(id, { t: "ready" });
    let seen = false;
    for (let r = 1; r <= DEFAULT_RULES.rounds; r++) {
      const ph = g.phase();
      if (ph.kind !== "bidding") throw new Error(ph.kind);
      if (r === 1) expect(ph.twist).toBe("quiet");
      if (ph.twist === "veiled") {
        seen = true;
        expect(ph.lots[2]).toBeNull();
        const room = g.last(g.ids[0], "room")!;
        const total = Object.values(room.deckLeft).reduce((s, n) => s + n, 0);
        // 全員0枚なので目玉のおまけは出ない。山の残り = 30 - これまでの出品 - 見えている2品(覆いの品はまだ山に数える)
        expect(total).toBe(30 - 3 * (r - 1) - 2);
        for (const id of g.ids) g.send(id, { t: "bid", round: r, lot: null, amount: 0 });
        const rv = g.phase();
        if (rv.kind !== "reveal") throw new Error(rv.kind);
        expect(rv.lots[2]).not.toBeNull();
      } else for (const id of g.ids) g.send(id, { t: "bid", round: r, lot: null, amount: 0 });
      for (const id of g.ids) g.send(id, { t: "ready" });
    }
    expect(seen).toBe(true);
  });
  it("趣向を切ると毎回静かな夜になる", () => {
    const f = fakeIO(1);
    const game = new Game("ABCD", f.io, { ...DEFAULT_RULES, twists: false, abilities: false });
    const ids = [game.join("A") as string, game.join("B") as string];
    game.handle(ids[0], { t: "start" });
    for (let r = 1; r <= DEFAULT_RULES.rounds; r++) {
      for (const id of ids) game.handle(id, { t: "ready" });
      const ph = f.last(ids[0], "room")!.phase;
      expect(ph).toMatchObject({ kind: "bidding", twist: "quiet" });
      for (const id of ids) game.handle(id, { t: "bid", round: r, lot: null, amount: 0 });
    }
  });
});

describe("贋作と鑑定", () => {
  /** 第1ラウンドの入札まで進める */
  function toBidding(n = 3, seed = 1) {
    const g = setup(n, seed);
    g.send(g.ids[0], { t: "start" });
    for (const id of g.ids) g.send(id, { t: "ready" });
    return g;
  }

  it("始めると鑑定3回が本人に届き、全員への状態には真贋が入らない", () => {
    const g = toBidding();
    expect(g.last(g.ids[0], "secret")).toMatchObject({ appraisalsLeft: 3, appraised: [], fakeItems: [] });
    expect(JSON.stringify(g.last(g.ids[0], "room"))).not.toContain("fake");
  });

  it("鑑定の結果は本人にだけ届き、ほかの人の秘密は変わらない", () => {
    const g = toBidding();
    const before = g.inbox.get(g.ids[1])!.length;
    g.send(g.ids[0], { t: "appraise", round: 1, lot: 1 });
    const s = g.last(g.ids[0], "secret")!;
    expect(s.appraisalsLeft).toBe(2);
    expect(s.appraised).toHaveLength(1);
    expect(s.appraised[0].lot).toBe(1);
    expect(typeof s.appraised[0].fake).toBe("boolean");
    expect(g.inbox.get(g.ids[1])!.length).toBe(before);
  });

  it("同じ品の二度目・回数切れ・封のあと・範囲外は断られる", () => {
    const g = toBidding();
    const a = g.ids[0];
    g.send(a, { t: "appraise", round: 1, lot: 0 });
    g.send(a, { t: "appraise", round: 1, lot: 0 });
    expect(g.last(a, "bidResult")).toMatchObject({ ok: false, message: "この品はもう鑑定しました" });
    g.send(a, { t: "appraise", round: 1, lot: 5 });
    expect(g.last(a, "bidResult")).toMatchObject({ ok: false });
    g.send(a, { t: "appraise", round: 1, lot: 1 });
    g.send(a, { t: "appraise", round: 1, lot: 2 });
    expect(g.last(a, "secret")!.appraisalsLeft).toBe(0);
    g.send(g.ids[1], { t: "bid", round: 1, lot: null, amount: 0 });
    g.send(g.ids[1], { t: "appraise", round: 1, lot: 0 });
    expect(g.last(g.ids[1], "bidResult")).toMatchObject({ ok: false, message: "封をしたあとは鑑定できません" });
  });

  it("公開の表には誰がどの品を鑑定したかだけが載り、落札者には手に入れた品の真贋が届く", () => {
    const g = toBidding();
    g.send(g.ids[0], { t: "appraise", round: 1, lot: 2 });
    g.send(g.ids[0], { t: "bid", round: 1, lot: 0, amount: 3 });
    g.send(g.ids[1], { t: "bid", round: 1, lot: null, amount: 0 });
    g.send(g.ids[2], { t: "bid", round: 1, lot: null, amount: 0 });
    const rv = g.phase();
    if (rv.kind !== "reveal") throw new Error(rv.kind);
    expect(rv.result.appraisedBy).toEqual({ [g.ids[0]]: [2], [g.ids[1]]: [], [g.ids[2]]: [] });
    expect(g.last(g.ids[0], "secret")!.fakeItems).toHaveLength(1);
    expect(JSON.stringify(g.last(g.ids[1], "room"))).not.toContain("fake");
    // 次のラウンドでは鑑定の記録が空になる
    for (const id of g.ids) g.send(id, { t: "ready" });
    expect(g.last(g.ids[0], "secret")).toMatchObject({ appraisalsLeft: 2, appraised: [] });
  });

  it("贋作は得点にならず、結末で全員に公開される", () => {
    // 毎ラウンド P1 だけが1品目に入札して品を集め、結末の贋作の数を確かめる
    const g = toBidding(2, 4);
    for (let r = 1; r <= DEFAULT_RULES.rounds; r++) {
      g.send(g.ids[0], { t: "bid", round: r, lot: 0, amount: 1 });
      g.send(g.ids[1], { t: "bid", round: r, lot: null, amount: 0 });
      for (const id of g.ids) g.send(id, { t: "ready" });
    }
    const fin = g.last(g.ids[1], "finale")!.result;
    const p1 = fin.scores.find((s) => s.playerId === g.ids[0])!;
    const secret = g.last(g.ids[0], "secret")!;
    const room = g.last(g.ids[0], "room")!;
    const items = room.players.find((p) => p.id === g.ids[0])!.items;
    expect(p1.fakes).toEqual(items.filter((_, i) => secret.fakeItems[i]));
    expect(p1.score).toBe(scoreHand(p1.orders, items.filter((_, i) => !secret.fakeItems[i]), p1.coins).score);
  });
});

describe("古物商ごとの特技", () => {
  function withAbilities(n: number, seed = 1) {
    const f = fakeIO(seed);
    const game = new Game("ABCD", f.io, DEFAULT_RULES);
    const ids = Array.from({ length: n }, (_, i) => game.join(`P${i + 1}`) as string);
    game.handle(ids[0], { t: "start" });
    return { ...f, game, ids };
  }
  it("開幕で1人1つずつ重ならずに配られ、全員に公開される。資産家は金貨+4、鑑定士は鑑定+2", () => {
    for (let seed = 1; seed <= 8; seed++) {
      const g = withAbilities(4, seed);
      const players = g.last(g.ids[3], "room")!.players;
      expect(new Set(players.map((p) => p.ability)).size).toBe(4);
      for (const p of players) {
        expect(p.coins).toBe(DEFAULT_RULES.startCoins + (p.ability === "wealthy" ? WEALTHY_EXTRA : 0));
        expect(g.last(p.id, "secret")!.appraisalsLeft).toBe(DEFAULT_RULES.appraisals + (p.ability === "appraiser" ? APPRAISER_EXTRA : 0));
      }
    }
  });
  it("値切り上手は2枚以上払って落札すると1枚戻る。収集家は余った品が2点", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = withAbilities(4, seed);
      const players = g.last(g.ids[0], "room")!.players;
      const haggler = players.find((p) => p.ability === "haggler")!.id;
      for (const id of g.ids) g.game.handle(id, { t: "ready" });
      g.game.handle(haggler, { t: "bid", round: 1, lot: 0, amount: 3 });
      for (const id of g.ids) if (id !== haggler) g.game.handle(id, { t: "bid", round: 1, lot: null, amount: 0 });
      const ph = g.last(g.ids[0], "room")!.phase;
      if (ph.kind !== "reveal") throw new Error("公開のはず");
      expect(ph.result.refunds[haggler]).toBe(1);
      const start = players.find((p) => p.id === haggler)!.coins;
      expect(g.last(g.ids[0], "room")!.players.find((p) => p.id === haggler)!.coins).toBe(start - 3 + 1 + DEFAULT_RULES.incomePerRound);
      // 残りは全員見送りで結末へ。収集家の特技の点は余った品の数と同じ
      for (const id of g.ids) g.game.handle(id, { t: "ready" });
      for (let r = 2; r <= DEFAULT_RULES.rounds; r++) {
        for (const id of g.ids) g.game.handle(id, { t: "bid", round: r, lot: null, amount: 0 });
        for (const id of g.ids) g.game.handle(id, { t: "ready" });
      }
      for (const s of g.last(g.ids[0], "finale")!.result.scores) {
        const ab = players.find((p) => p.id === s.playerId)!.ability;
        expect(s.abilityPoints).toBe(ab === "collector" ? s.leftoverItems : 0);
        expect(s.score).toBe(s.orderPoints + s.leftoverItems + Math.floor(s.coins / 3) + s.commissionPoints + s.grandPoints + s.abilityPoints);
      }
    }
  });
});

describe("最後の大競り", () => {
  it("最終ラウンドは大競りで1品だけ。落札した人は結末で+5点(趣向を切ると無い)", () => {
    const g = setup(3);
    g.send(g.ids[0], { t: "start" });
    for (const id of g.ids) g.send(id, { t: "ready" });
    for (let r = 1; r <= DEFAULT_RULES.rounds; r++) {
      const ph = g.phase();
      if (ph.kind !== "bidding") throw new Error("入札中のはず");
      expect(ph.twist === "grand").toBe(r === DEFAULT_RULES.rounds);
      expect(ph.lots).toHaveLength(r === DEFAULT_RULES.rounds ? 1 : 3);
      // 大競りは P2 が3枚、P1 が2枚 → P2 が落札
      g.send(g.ids[0], { t: "bid", round: r, lot: 0, amount: r === DEFAULT_RULES.rounds ? 2 : 1 });
      g.send(g.ids[1], { t: "bid", round: r, lot: r === DEFAULT_RULES.rounds ? 0 : null, amount: 3 });
      g.send(g.ids[2], { t: "bid", round: r, lot: null, amount: 0 });
      for (const id of g.ids) g.send(id, { t: "ready" });
    }
    const scores = g.last(g.ids[0], "finale")!.result.scores;
    const of = (id: string) => scores.find((s) => s.playerId === id)!;
    expect(of(g.ids[1]).grandPoints).toBe(GRAND_BONUS);
    expect(of(g.ids[0]).grandPoints).toBe(0);
    for (const s of scores) expect(s.score).toBe(s.orderPoints + s.leftoverItems + Math.floor(s.coins / 3) + s.commissionPoints + s.grandPoints + s.abilityPoints);
  });
});

describe("注文書の手がかり", () => {
  it("開幕で、各自の注文書に書かれた品の種類が1つずつ全員に公開される(待合室では無い)", () => {
    const g = setup(3);
    expect(g.last(g.ids[0], "room")!.players.every((p) => p.hint === null)).toBe(true);
    g.send(g.ids[0], { t: "start" });
    const players = g.last(g.ids[2], "room")!.players;
    g.ids.forEach((id, i) => {
      const kinds = g.last(id, "orders")!.orders.flatMap((o) => Object.keys(o.needs));
      expect(kinds).toContain(players[i].hint);
    });
    g.send(g.ids[0], { t: "ready" });
  });
  it("手がかりは注文書の種類から選ぶ", () => {
    const orders = [ORDER_POOL.find((o) => o.id === "collector")!];
    for (let seed = 1; seed <= 10; seed++) expect(pickHint(seededRng(seed), orders)).toBe("portrait");
    expect(pickHint(seededRng(1), [])).toBeNull();
  });
});

describe("みんなの依頼書", () => {
  it("2種類の依頼書2枚(品が重ならない)と3種類の依頼書1枚を選ぶ", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const cs = dealCommissions(seededRng(seed));
      expect(cs).toHaveLength(3);
      expect(cs.map((c) => Object.keys(c.needs).length)).toEqual([2, 2, 3]);
      const a = Object.keys(cs[0].needs);
      expect(Object.keys(cs[1].needs).some((k) => a.includes(k))).toBe(false);
      expect(cs.every((c) => c.winners.length === 0 && c.round === null)).toBe(true);
    }
  });
  it("種類がそろっているかは贋作も含めて数える", () => {
    expect(meetsNeeds({ watch: 1, candle: 1 }, ["candle", "mask", "watch"])).toBe(true);
    expect(meetsNeeds({ watch: 1, candle: 1 }, ["watch", "watch"])).toBe(false);
  });
  it("始めると全員に公開され、最初にそろえた人(同じラウンドなら全員)が結末で点をもらう", () => {
    const g = setup(3);
    g.send(g.ids[0], { t: "start" });
    const cs = g.last(g.ids[1], "room")!.commissions;
    expect(cs).toHaveLength(3);
    const target = cs[0];
    const [a, b] = Object.keys(target.needs) as ItemKind[];
    const other = (ITEM_KINDS.find((k) => !(k in target.needs)) ?? "mask") as ItemKind;
    // 1回目は a を2点、2回目は b を2点出す(P1 と P2 が1点ずつ取る)
    const piece = (kind: ItemKind) => ({ kind, fake: false });
    (g.game as unknown as { deck: { kind: ItemKind; fake: boolean }[] }).deck = [piece(a), piece(a), piece(other), piece(b), piece(b), piece(other), ...makeDeck(seededRng(9))];
    for (const id of g.ids) g.send(id, { t: "ready" });
    for (const r of [1, 2]) {
      g.send(g.ids[0], { t: "bid", round: r, lot: 0, amount: 1 });
      g.send(g.ids[1], { t: "bid", round: r, lot: 1, amount: 1 });
      g.send(g.ids[2], { t: "bid", round: r, lot: null, amount: 0 });
      const won = g.last(g.ids[2], "room")!.commissions.find((c) => c.id === target.id)!;
      if (r === 1) expect(won.winners).toEqual([]);
      else expect(won).toMatchObject({ winners: [g.ids[0], g.ids[1]], round: 2 });
      for (const id of g.ids) g.send(id, { t: "ready" });
    }
    for (let r = 3; r <= DEFAULT_RULES.rounds; r++) {
      for (const id of g.ids) g.send(id, { t: "bid", round: r, lot: null, amount: 0 });
      for (const id of g.ids) g.send(id, { t: "ready" });
    }
    const scores = g.last(g.ids[0], "finale")!.result.scores;
    const pts = (id: string) => scores.find((s) => s.playerId === id)!;
    expect(pts(g.ids[0]).commissionPoints).toBeGreaterThanOrEqual(target.points);
    expect(pts(g.ids[1]).commissionPoints).toBeGreaterThanOrEqual(target.points);
    expect(pts(g.ids[2]).commissionPoints).toBe(0);
    for (const s of scores) expect(s.score).toBe(s.orderPoints + s.leftoverItems + Math.floor(s.coins / 3) + s.commissionPoints + s.grandPoints + s.abilityPoints);
    expect(COMMISSION_PAIRS.length).toBeGreaterThanOrEqual(4);
  });
});
