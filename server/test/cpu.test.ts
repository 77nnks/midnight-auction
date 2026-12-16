import { describe, expect, it } from "vitest";
import type { ItemKind, Order, PlayerInfo, ServerMsg } from "../../shared/src/protocol";
import { chooseAppraisal, decideBid, itemValues, rivalsCollect, type BidView, type CpuLevel } from "../src/game/cpu";
import { DEFAULT_RULES } from "../src/game/game";
import { ORDER_POOL } from "../src/game/orders";
import { seededRng } from "../src/game/rng";
import { startSolo } from "../src/game/solo";

const order = (id: string) => ORDER_POOL.find((o) => o.id === id)!;
const player = (id: string, coins: number, items: ItemKind[] = [], hint: ItemKind | null = null): PlayerInfo => ({ id, name: id, connected: true, isHost: false, coins, items, hint, ability: null });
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

describe("CPU の大競り", () => {
  it("最後の大競りでは、注文書に要らない品でも見送らずに金貨を使う", () => {
    const v = view({ lots: ["mask"], twist: "grand", round: 8, totalRounds: 8 });
    for (const level of ["dealer", "expert"] as CpuLevel[]) {
      const b = decideBid(v, level, seededRng(3));
      expect(b.lot).toBe(0);
      expect(b.amount).toBeGreaterThan(1);
    }
  });

  it("最後の大競りの品を鑑定で贋作とわかっても、大競りの点のために札を出す", () => {
    const v = view({ lots: ["portrait"], twist: "grand", round: 8, totalRounds: 8, appraised: [{ lot: 0, fake: true }] });
    for (const level of ["novice", "dealer", "expert"] as CpuLevel[]) {
      const b = decideBid(v, level, seededRng(5));
      expect(b.lot).toBe(0);
      expect(b.amount).toBeGreaterThan(0);
    }
  });
});

describe("CPU の読み", () => {
  it("ほかの人の注文書の手がかりは、相手が集めている品として数える", () => {
    expect(rivalsCollect([player("a", 10, [], "perfume")]).has("perfume")).toBe(true);
    expect(rivalsCollect([player("a", 0, [], "perfume")]).has("perfume")).toBe(false); // 金貨が無ければ競ってこない
  });
});

describe("CPU の品の値打ち", () => {
  it("まだ誰も達成していないみんなの依頼書に要る品は値打ちが上がる(達成済みなら上がらない)", () => {
    const c = { id: "dancer", name: "踊り子の楽屋", needs: { mask: 1, perfume: 1 }, points: 5, winners: [] as string[], round: null };
    const [, mask] = itemValues(view({ commissions: [c] }));
    expect(mask).toBeCloseTo(1 + 5 / 2);
    const [, maskDone] = itemValues(view({ commissions: [{ ...c, winners: ["a"], round: 1 }] }));
    expect(maskDone).toBe(1);
  });
  it("鑑定で贋作とわかった品でも、依頼書の分の値打ちは残る", () => {
    const c = { id: "dancer", name: "踊り子の楽屋", needs: { mask: 1, perfume: 1 }, points: 5, winners: [] as string[], round: null };
    const [, fakeMask, fakePortrait] = itemValues(view({ commissions: [c], appraised: [{ lot: 1, fake: true }, { lot: 2, fake: true }] }));
    expect(fakeMask).toBeCloseTo(5 / 2);
    expect(fakePortrait).toBe(0);
  });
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
  it("どの強さでも、札は1品だけで、1枚以上・持っている金貨以内(または見送り)", () => {
    const rng = seededRng(11);
    for (const level of levels)
      for (let coins = 0; coins <= 30; coins += 3)
        for (let round = 1; round <= 8; round++) {
          const b = decideBid(view({ me: player("me", coins), round }), level, rng);
          if (b.lot === null) continue;
          expect([0, 1, 2]).toContain(b.lot);
          expect(Number.isInteger(b.amount)).toBe(true);
          expect(b.amount).toBeGreaterThanOrEqual(1);
          expect(b.amount).toBeLessThanOrEqual(coins);
        }
  });
  it("金貨が無ければ見送る", () => {
    for (const level of levels) expect(decideBid(view({ me: player("me", 0) }), level, seededRng(1)).lot).toBeNull();
  });
  it("見習いは注文書に要らない品には入札しない", () => {
    const rng = seededRng(2);
    for (let i = 0; i < 20; i++) expect(decideBid(view(), "novice", rng).lot).not.toBe(1);
    for (let i = 0; i < 20; i++) expect(decideBid(view({ lots: ["mask", "mask", "perfume"] }), "novice", rng).lot).toBeNull();
  });
  it("注文書に要る品があれば、たいていそれを選ぶ", () => {
    let picked = 0;
    for (let s = 0; s < 30; s++) if (decideBid(view(), "dealer", seededRng(s)).lot !== 1) picked++;
    expect(picked).toBeGreaterThanOrEqual(27);
  });
  it("目利きは、相手が集めている品に入るときは古物商より高く出す", () => {
    const v = view({ lots: ["mask", "mask", "portrait"], others: [player("a", 15, ["portrait", "portrait"])] });
    let expert = 0;
    let dealer = 0;
    for (let s = 0; s < 50; s++) {
      const e = decideBid(v, "expert", seededRng(s));
      const d = decideBid(v, "dealer", seededRng(s));
      if (e.lot === 2) expert += e.amount;
      if (d.lot === 2) dealer += d.amount;
    }
    expect(expert).toBeGreaterThan(dealer);
  });
  it("目利きは、値打ちが近ければ相手とかぶらない品に回る", () => {
    // 時計(時計職人)と肖像画(収集家)はどちらも要る。相手は肖像画を集めている
    const v = view({ others: [player("a", 15, ["portrait", "portrait"])] });
    let avoid = 0;
    for (let s = 0; s < 40; s++) if (decideBid(v, "expert", seededRng(s)).lot === 0) avoid++;
    expect(avoid).toBeGreaterThan(20);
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
      if (ph.kind === "bidding" && !lastRoom().sealedIds.includes(solo.humanId)) solo.send({ t: "bid", round: ph.round, lot: null, amount: 0 });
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
});

describe("CPU と鑑定", () => {
  it("鑑定で贋作とわかった品には入札しない", () => {
    for (let seed = 1; seed <= 20; seed++) {
      for (const level of ["novice", "dealer", "expert"] as CpuLevel[]) {
        const bid = decideBid(view({ appraised: [{ lot: 2, fake: true }] }), level, seededRng(seed));
        expect(bid.lot).not.toBe(2);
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
