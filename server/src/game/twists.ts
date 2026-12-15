// 毎ラウンドの趣向(その夜だけの特別なきまり)と、趣向を入れた1ラウンドの精算。
// 通信や時間には触らない純粋な関数だけを置き、テストで直接確かめられるようにしている。
import {
  PATRON_GIFT,
  RESERVE_MIN,
  type ItemKind,
  type RevealResult,
  type TwistKind,
} from "../../../shared/src/protocol";
import { shuffle, type Rng } from "./rng";

/** 第2ラウンド以降にめくる趣向の山(静かな夜も1枚混ぜて、毎回なにか起きるとは限らないようにする) */
export const TWIST_DECK: readonly TwistKind[] = ["centerpiece", "secondPrice", "allPay", "reserve", "veiled", "patron", "quiet"];

/** 目玉の一品・全員払い・覆いの品がかかる品の位置 */
export const CENTERPIECE_LOT = 0;
export const ALLPAY_LOT = 2;
export const VEILED_LOT = 2;

/** ラウンドごとの趣向の並び。第1ラウンドは静かな夜(まず普通の競りを覚える)、以降は山を切って順に使う */
export function twistSchedule(rng: Rng, rounds: number): TwistKind[] {
  const out: TwistKind[] = ["quiet"];
  let deck: TwistKind[] = [];
  while (out.length < rounds) {
    if (!deck.length) deck = shuffle(rng, TWIST_DECK);
    out.push(deck.shift()!);
  }
  return out.slice(0, rounds);
}

/** 入札額のうち、落札の比べ合いで数える額(最低値の札の夜は小さい額を数えない) */
export function countedBid(amount: number, twist: TwistKind): number {
  if (twist === "reserve" && amount < RESERVE_MIN) return 0;
  return amount;
}

export interface SettleInput {
  twist: TwistKind;
  lots: ItemKind[];
  /** 入札した人(番頭を含む)ごとの入札額 */
  bids: Record<string, number[]>;
  /** 品を手にできるプレイヤー(番頭を除く)の ID */
  playerIds: string[];
  /** 目玉の一品のおまけを山から引く。山に無ければ null */
  drawExtra: (kind: ItemKind) => ItemKind | null;
}

/**
 * 1ラウンドの精算。品ごとに数える額の最高の人が落札する。最高額が同額なら流れる(誰も払わない)。
 * 趣向に応じて、払う額・もらえる品・祝儀を決める。番頭が落札した品は市場から消える。
 */
export function settleRound(inp: SettleInput): RevealResult {
  const { twist, lots, bids, playerIds } = inp;
  const winners: (string | null)[] = [];
  const tied: boolean[] = [];
  const paid: Record<string, number> = Object.fromEntries(playerIds.map((id) => [id, 0]));
  const gained: Record<string, ItemKind[]> = Object.fromEntries(playerIds.map((id) => [id, [] as ItemKind[]]));
  const bonus: Record<string, number> = Object.fromEntries(playerIds.map((id) => [id, 0]));

  lots.forEach((kind, i) => {
    const counted = Object.entries(bids).map(([id, a]) => ({ id, amount: countedBid(a[i] ?? 0, twist) }));
    const top = Math.max(0, ...counted.map((c) => c.amount));
    const who = top > 0 ? counted.filter((c) => c.amount === top).map((c) => c.id) : [];
    const winner = who.length === 1 ? who[0] : null;
    winners.push(winner);
    tied.push(who.length > 1);

    if (twist === "allPay" && i === ALLPAY_LOT) {
      // 全員払い: 落札できたかどうかに関わらず、入札した額を払う
      for (const id of playerIds) paid[id] += bids[id]?.[i] ?? 0;
    } else if (winner && winner in paid) {
      if (twist === "secondPrice") {
        const second = Math.max(0, ...counted.filter((c) => c.id !== winner).map((c) => c.amount));
        paid[winner] += Math.max(1, second);
      } else {
        paid[winner] += bids[winner][i];
      }
    }
    if (winner && winner in gained) {
      gained[winner].push(kind);
      if (twist === "centerpiece" && i === CENTERPIECE_LOT) {
        const extra = inp.drawExtra(kind);
        if (extra) gained[winner].push(extra);
      }
    }
  });

  if (twist === "patron") for (const id of playerIds) if (gained[id].length === 0) bonus[id] = PATRON_GIFT;
  const appraisedBy: Record<string, number[]> = Object.fromEntries(playerIds.map((id) => [id, [] as number[]]));
  return { bids, winners, tied, paid, gained, bonus, appraisedBy };
}
