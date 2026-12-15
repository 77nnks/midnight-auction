import { describe, expect, it } from "vitest";
import type { ItemKind, Order, PlayerInfo, ServerMsg } from "../../shared/src/protocol";
import { chooseAppraisal, decideBid, itemValues, type BidView, type CpuLevel } from "../src/game/cpu";
import { DEFAULT_RULES } from "../src/game/game";
import { ORDER_POOL } from "../src/game/orders";
import { seededRng } from "../src/game/rng";
import { startSolo } from "../src/game/solo";

const order = (id: string) => ORDER_POOL.find((o) => o.id === id)!;
const player = (id: string, coins: number, items: ItemKind[] = []): PlayerInfo => ({ id, name: id, connected: true, isHost: false, coins, items });
const fullDeck = { watch: 5, mask: 5, candle: 5, jewelbox: 5, portrait: 5, perfume: 5 };

function view(over: Partial<BidView> = {}): BidView {
  return {
    orders: [order("watchmaker"), order("collector")] as Order[], // 時計2・宝石箱1 / 肖像画3
    me: player("me", 15),
    others: [player("a", 15)],
    lots: ["watch", "mask", "portrait"],
    twist: "quiet",
    deckLeft: fullDeck,
    round: 1,
    totalRounds: 8,
    ...over,
  };
}

describe("CPU の品の値打ち", () => {
  it("注文書に要る品ほど高く、要らない品は1点(余り物)", () => {
    const [watch, mask, portrait] = itemValues(view());
    expect(mask).toBe(1);
    expect(watch).toBeGreaterThan(1);
    expect(portrait).toBeGreaterThan(1);
  });
  it("山と出品を合わせても足りない注文書の品は値打ちに入れない", () => {
    const [, , portrait] = itemValues(view({ deckLeft: { ...fullDeck, portrait: 0 } })); // 肖像画は出品の1点だけ → 3点は集まらない
    expect(portrait).toBe(1);
  });
});

describe("CPU の入札", () => {
  const levels: CpuLevel[] = ["novice", "dealer", "expert"];
  it("どの強さでも、合計は持っている金貨以内で、0以上の整数", () => {
    const rng = seededRng(11);
    for (const level of levels)
      for (let coins = 0; coins <= 30; coins += 3)
        for (let round = 1; round <= 8; round++) {
          const b = decideBid(view({ me: player("me", coins), round }), level, rng);
          expect(b).toHaveLength(3);
          expect(b.every((x) => Number.isInteger(x) && x >= 0)).toBe(true);
          expect(b.reduce((s, x) => s + x, 0)).toBeLessThanOrEqual(coins);
        }
  });
  it("見習いは注文書に要らない品には入札しない", () => {
    const rng = seededRng(2);
    for (let i = 0; i < 20; i++) expect(decideBid(view(), "novice", rng)[1]).toBe(0);
  });
  it("目利きは、相手が集めている品に古物商より高く入札しやすい", () => {
    const v = view({ others: [player("a", 15, ["portrait", "portrait"])] });
    let expert = 0;
    let dealer = 0;
    for (let s = 0; s < 50; s++) {
      expert += decideBid(v, "expert", seededRng(s))[2];
      dealer += decideBid(v, "dealer", seededRng(s))[2];
    }
    expect(expert).toBeGreaterThan(dealer);
  });
});

describe("1人モードの通し", () => {
  function runSolo(cpus: CpuLevel[], seed: number) {
    let now = 0;
    let id = 0;
    const timers: { at: number; fn: () => void; alive: boolean }[] = [];
    const human: ServerMsg[] = [];
    const solo = startSolo({
      humanName: "わたし",
      cpus,
      onHuman: (m) => human.push(m),
      now: () => now,
      setTimer: (ms, fn) => {
        const t = { at: now + ms, fn, alive: true };
        timers.push(t);
        return () => (t.alive = false);
      },
      rng: seededRng(seed),
      newId: () => `p${++id}`,
    });
    const step = (limit: number) => {
      for (let i = 0; i < 100_000; i++) {
        const next = timers.filter((t) => t.alive && t.at <= limit).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        next.alive = false;
        now = next.at;
        next.fn();
      }
      now = Math.max(now, limit);
    };
    const lastRoom = () => [...human].reverse().find((m) => m.t === "room") as Extract<ServerMsg, { t: "room" }>;
    step(now);
    solo.send({ t: "start" });
    // 人間は毎ラウンド何も入札せず、すぐ「次へ」を押す。CPU だけで競りが進むことを確かめる
    for (let guard = 0; guard < 200; guard++) {
      step(now + 1000);
      const ph = lastRoom()?.phase;
      if (!ph || ph.kind === "finale") break;
      if (ph.kind === "intro" || ph.kind === "reveal") solo.send({ t: "ready" });
      if (ph.kind === "bidding" && !lastRoom().sealedIds.includes(solo.humanId)) solo.send({ t: "bid", round: ph.round, amounts: [0, 0, 0] });
    }
    solo.stop();
    return human;
  }

  it.each([
    [["novice"] as CpuLevel[], 1],
    [["dealer", "expert"] as CpuLevel[], 2],
    [["expert", "expert", "dealer"] as CpuLevel[], 3],
  ])("CPU %j でも結末まで進み、CPU が品を落札する", (cpus, seed) => {
    const human = runSolo(cpus, seed);
    const finale = human.find((m) => m.t === "finale");
    expect(finale).toBeTruthy();
    if (finale?.t !== "finale") return;
    expect(finale.result.scores).toHaveLength(cpus.length + 1);
    const reveals = human.filter((m) => m.t === "room" && m.phase.kind === "reveal");
    const rounds = new Set(reveals.map((m) => (m.t === "room" && m.phase.kind === "reveal" ? m.phase.round : 0)));
    expect(rounds.size).toBe(DEFAULT_RULES.rounds);
    // CPU が何かしら落札している(全員0枚のまま終わっていない)
    expect(finale.result.scores.some((s) => s.name !== "わたし" && s.orderPoints + s.leftoverItems > 0)).toBe(true);
  });
});

describe("CPU と趣向", () => {
  it("覆いの品は山の残りの割合で見込む(要る品が多く残るほど高い)", () => {
    const [, , veiled] = itemValues(view({ lots: ["watch", "mask", null] }));
    const [, , richer] = itemValues(view({ lots: ["watch", "mask", null], deckLeft: { ...fullDeck, mask: 0, candle: 0, perfume: 0 } }));
    expect(veiled).toBeGreaterThan(1);
    expect(richer).toBeGreaterThan(veiled);
  });
  it("最低値の札の夜は、数えられない額(1〜2枚)を出さない", () => {
    for (let seed = 1; seed <= 30; seed++) {
      for (const level of ["novice", "dealer", "expert"] as CpuLevel[]) {
        const bids = decideBid(view({ twist: "reserve", me: player("me", 40) }), level, seededRng(seed));
        expect(bids.every((b) => b === 0 || b >= 3)).toBe(true);
      }
    }
  });
  it("最低値の札の夜は、予算で縮めたあとも1〜2枚の入札を残さず、予算も超えない", () => {
    // 金貨15枚・第2ラウンドで、要る品が3つ並ぶと予算で縮んで最低額を割りやすい
    const v = view({ twist: "reserve", lots: ["watch", "watch", "portrait"], round: 2 });
    for (let seed = 1; seed <= 50; seed++) {
      for (const level of ["dealer", "expert"] as CpuLevel[]) {
        const bids = decideBid(v, level, seededRng(seed));
        expect(bids.every((b) => b === 0 || b >= 3)).toBe(true);
        expect(bids.some((b) => b >= 3)).toBe(true);
        expect(bids.reduce((s, b) => s + b, 0)).toBeLessThanOrEqual(15);
      }
    }
  });
  it("全員払いの3品目には、要らない品なら入札しない", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const bids = decideBid(view({ twist: "allPay", lots: ["watch", "portrait", "mask"] }), "dealer", seededRng(seed));
      expect(bids[2]).toBe(0);
    }
  });
});

describe("CPU と鑑定", () => {
  it("鑑定で贋作とわかった品には入札しない", () => {
    for (let seed = 1; seed <= 20; seed++) {
      for (const level of ["novice", "dealer", "expert"] as CpuLevel[]) {
        const bids = decideBid(view({ appraised: [{ lot: 2, fake: true }] }), level, seededRng(seed));
        expect(bids[2]).toBe(0);
      }
    }
  });
  it("贋作とわかっている手持ちは注文書に数えない", () => {
    const real = itemValues(view({ me: player("me", 15, ["portrait", "portrait"]), fakeItems: [false, false] }));
    const fake = itemValues(view({ me: player("me", 15, ["portrait", "portrait"]), fakeItems: [true, true] }));
    // 肖像画2つが本物なら、あと1つで収集家(18点)が仕上がる
    expect(real[2]).toBeGreaterThan(fake[2]);
  });
  it("見習いは鑑定しない。ほかは本命の見えている品を選び、回数が無ければしない", () => {
    expect(chooseAppraisal(view(), "novice", 3, seededRng(1))).toBeNull();
    expect(chooseAppraisal(view(), "expert", 0, seededRng(1))).toBeNull();
    const picks = new Set<number | null>();
    for (let seed = 1; seed <= 30; seed++) picks.add(chooseAppraisal(view({ round: 8 }), "expert", 3, seededRng(seed)));
    // 時計(時計職人)と肖像画(収集家)のどちらかで、要らない仮面(1品目)は選ばない
    expect(picks.has(1)).toBe(false);
    expect([...picks].some((p) => p !== null)).toBe(true);
  });
});
