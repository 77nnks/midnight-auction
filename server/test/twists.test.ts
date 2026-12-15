import { describe, expect, it } from "vitest";
import { PATRON_GIFT, type ItemKind, type TwistKind } from "../../shared/src/protocol";
import { TWIST_DECK, settleRound, twistSchedule } from "../src/game/twists";
import { seededRng } from "../src/game/rng";

const lots: ItemKind[] = ["watch", "mask", "candle"];

function settle(twist: TwistKind, bids: Record<string, number[]>, deck: ItemKind[] = ["watch", "mask"]) {
  const players = Object.keys(bids).filter((id) => id !== "banto");
  return settleRound({
    twist,
    lots,
    bids,
    playerIds: players,
    drawExtra: (k) => {
      const i = deck.indexOf(k);
      return i < 0 ? null : deck.splice(i, 1)[0];
    },
  });
}

describe("趣向の並び", () => {
  it("第1ラウンドは静かな夜。以降の7ラウンドで山の趣向がそれぞれ1回ずつ出る", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const s = twistSchedule(seededRng(seed), 8);
      expect(s).toHaveLength(8);
      expect(s[0]).toBe("quiet");
      expect([...s.slice(1)].sort()).toEqual([...TWIST_DECK].sort());
    }
  });
  it("ラウンドが山より多くても足りなくならない", () => {
    expect(twistSchedule(seededRng(1), 12)).toHaveLength(12);
  });
});

describe("趣向ごとの精算", () => {
  it("静かな夜: 最高額の人が自分の額を払う。同額は流れて誰も払わない", () => {
    const r = settle("quiet", { a: [3, 2, 0], b: [1, 2, 0] });
    expect(r.winners).toEqual(["a", null, null]);
    expect(r.paid).toEqual({ a: 3, b: 0 });
    expect(r.gained).toEqual({ a: ["watch"], b: [] });
  });
  it("目玉の一品: 1品目の落札者は山から同じ品をもう1点もらう。山に無ければ1点だけ", () => {
    const deck: ItemKind[] = ["mask", "watch"];
    const r = settle("centerpiece", { a: [4, 0, 0], b: [1, 2, 0] }, deck);
    expect(r.gained).toEqual({ a: ["watch", "watch"], b: ["mask"] });
    expect(deck).toEqual(["mask"]); // おまけは山から抜かれる
    const r2 = settle("centerpiece", { a: [4, 0, 0], b: [0, 0, 0] }, []);
    expect(r2.gained.a).toEqual(["watch"]);
  });
  it("次点払い: 2番目に高い額を払う(最低1枚)。番頭の額も2番目に数える", () => {
    const r = settle("secondPrice", { a: [7, 4, 0], b: [2, 0, 0], banto: [0, 3, 0] });
    expect(r.winners).toEqual(["a", "a", null]);
    expect(r.paid.a).toBe(2 + 3);
    const r2 = settle("secondPrice", { a: [5, 0, 0], b: [0, 0, 0] });
    expect(r2.paid.a).toBe(1);
  });
  it("全員払い: 3品目は負けた人も、同額で流れても入札額を払う。ほかの品はふつう", () => {
    const r = settle("allPay", { a: [2, 0, 4], b: [0, 0, 3] });
    expect(r.winners[2]).toBe("a");
    expect(r.paid).toEqual({ a: 2 + 4, b: 3 });
    const tie = settle("allPay", { a: [0, 0, 3], b: [0, 0, 3] });
    expect(tie.winners[2]).toBeNull();
    expect(tie.paid).toEqual({ a: 3, b: 3 });
  });
  it("最低値の札: 3枚未満の入札は数えず、払わない", () => {
    const r = settle("reserve", { a: [2, 3, 5], b: [1, 2, 5] });
    expect(r.winners).toEqual([null, "a", null]);
    expect(r.tied).toEqual([false, false, true]);
    expect(r.paid).toEqual({ a: 3, b: 0 });
  });
  it("後援者の祝儀: 何も落札しなかった人だけ金貨をもらう", () => {
    const r = settle("patron", { a: [3, 0, 0], b: [0, 0, 0], c: [1, 0, 0] });
    expect(r.bonus).toEqual({ a: 0, b: PATRON_GIFT, c: PATRON_GIFT });
  });
  it("どの趣向でも、払う額は自分の入札の合計を超えない", () => {
    const rng = seededRng(5);
    for (const twist of TWIST_DECK) {
      for (let n = 0; n < 50; n++) {
        const bids = { a: lots.map(() => Math.floor(rng() * 6)), b: lots.map(() => Math.floor(rng() * 6)), banto: lots.map(() => Math.floor(rng() * 6)) };
        const r = settle(twist, bids, ["watch"]);
        for (const id of ["a", "b"]) expect(r.paid[id]).toBeLessThanOrEqual(bids[id as "a" | "b"].reduce((s, x) => s + x, 0));
      }
    }
  });
});
