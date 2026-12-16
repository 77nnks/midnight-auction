// 注文書の一覧と、結末の得点計算
import { ITEM_KINDS, type Commission, type ItemKind, type Order } from "../../../shared/src/protocol";
import { shuffle, type Rng } from "./rng";

/** 注文書の一覧(数字は試作で調整する仮の値)。4人に2枚ずつ配れるよう8枚以上 */
export const ORDER_POOL: readonly Order[] = [
  { id: "watchmaker", name: "時計職人の注文", needs: { watch: 2, jewelbox: 1 }, points: 14 },
  { id: "ball", name: "仮面舞踏会の支度", needs: { mask: 2, perfume: 1 }, points: 14 },
  { id: "mansion", name: "館の飾りつけ", needs: { candle: 1, portrait: 1, jewelbox: 1 }, points: 12 },
  { id: "collector", name: "収集家の執着", needs: { portrait: 3 }, points: 18 },
  { id: "dinner", name: "晩餐会の卓", needs: { candle: 2, perfume: 1 }, points: 13 },
  { id: "dowry", name: "花嫁の持参品", needs: { jewelbox: 2, perfume: 1 }, points: 14 },
  { id: "theater", name: "劇場の小道具", needs: { mask: 1, watch: 1, candle: 1 }, points: 12 },
  { id: "gallery", name: "画廊の目玉", needs: { portrait: 2, candle: 1 }, points: 13 },
  { id: "perfumer", name: "調香師の棚", needs: { perfume: 3 }, points: 18 },
  { id: "clocktower", name: "時計塔の修理", needs: { watch: 3 }, points: 18 },
  { id: "masquerade", name: "仮面の収集", needs: { mask: 3 }, points: 18 },
  { id: "treasury", name: "宝物庫の補充", needs: { jewelbox: 2, watch: 1 }, points: 14 },
];

/** みんなの依頼書(2種類で5点、3種類で8点)。試合ごとに2種類のものを2枚、3種類のものを1枚出す */
export const COMMISSION_PAIRS: readonly Omit<Commission, "winners" | "round">[] = [
  { id: "nightwatch", name: "夜警の持ち物", needs: { watch: 1, candle: 1 }, points: 5 },
  { id: "dancer", name: "踊り子の楽屋", needs: { mask: 1, perfume: 1 }, points: 5 },
  { id: "keepsake", name: "貴婦人の形見", needs: { jewelbox: 1, portrait: 1 }, points: 5 },
  { id: "chapel", name: "礼拝堂の飾り", needs: { candle: 1, portrait: 1 }, points: 5 },
  { id: "count", name: "伯爵の遺品", needs: { watch: 1, jewelbox: 1 }, points: 5 },
  { id: "ghost", name: "怪談会の道具", needs: { mask: 1, candle: 1 }, points: 5 },
];
export const COMMISSION_TRIPLES: readonly Omit<Commission, "winners" | "round">[] = [
  { id: "troupe", name: "旅芸人の鞄", needs: { watch: 1, mask: 1, perfume: 1 }, points: 8 },
  { id: "vanity", name: "王妃の化粧台", needs: { jewelbox: 1, candle: 1, perfume: 1 }, points: 8 },
  { id: "detective", name: "探偵の証拠品", needs: { portrait: 1, mask: 1, watch: 1 }, points: 8 },
];

/** みんなの依頼書を3枚選ぶ(2種類×2枚は品が重ならないように) */
export function dealCommissions(rng: Rng): Commission[] {
  const pairs = shuffle(rng, COMMISSION_PAIRS);
  const first = pairs[0];
  const second = pairs.find((c) => Object.keys(c.needs).every((k) => !(k in first.needs)))!;
  const triple = shuffle(rng, COMMISSION_TRIPLES)[0];
  return [first, second, triple].map((c) => ({ ...c, winners: [], round: null }));
}

/** 品の種類が依頼書の分だけそろっているか(贋作も数える) */
export function meetsNeeds(needs: Partial<Record<ItemKind, number>>, items: readonly ItemKind[]): boolean {
  const have = countItems(items);
  return (Object.entries(needs) as [ItemKind, number][]).every(([k, n]) => have[k] >= n);
}

export const ITEMS_PER_KIND = 5;
export const FAKES_PER_KIND = 1;

/** 山の1点。fake は贋作(サーバーだけが知る) */
export interface Piece {
  kind: ItemKind;
  fake: boolean;
}
export const ORDERS_PER_PLAYER = 2;

/** 出品の山(各種類5点、うち1点は贋作)を切って返す */
export function makeDeck(rng: Rng): Piece[] {
  return shuffle(
    rng,
    ITEM_KINDS.flatMap((kind) => Array.from({ length: ITEMS_PER_KIND }, (_, i) => ({ kind, fake: i < FAKES_PER_KIND }))),
  );
}

/** 注文書を人数分、重ならないように配る */
export function dealOrders(rng: Rng, playerCount: number): Order[][] {
  const pool = shuffle(rng, ORDER_POOL);
  return Array.from({ length: playerCount }, (_, i) => pool.slice(i * ORDERS_PER_PLAYER, (i + 1) * ORDERS_PER_PLAYER));
}

export function countItems(items: readonly ItemKind[]): Record<ItemKind, number> {
  const c = Object.fromEntries(ITEM_KINDS.map((k) => [k, 0])) as Record<ItemKind, number>;
  for (const it of items) c[it]++;
  return c;
}

/**
 * 結末の得点。仕上げる注文書の組み合わせ(使う品が重ならないもの)のうち、いちばん得点が高いものを選ぶ。
 * 得点 = 仕上がった注文書の点 + 使わなかった品1つにつき1点 + 残った金貨3枚につき1点
 * items には真作だけを渡す(贋作は注文書にも余り物にもならない)
 */
export function scoreHand(orders: readonly Order[], items: readonly ItemKind[], coins: number) {
  const have = countItems(items);
  let best = { completed: [] as string[], orderPoints: 0, leftoverItems: items.length };
  for (let mask = 0; mask < 1 << orders.length; mask++) {
    const chosen = orders.filter((_, i) => mask & (1 << i));
    const need = countItems([]);
    for (const o of chosen) for (const [k, n] of Object.entries(o.needs) as [ItemKind, number][]) need[k] += n;
    if (ITEM_KINDS.some((k) => need[k] > have[k])) continue;
    const used = ITEM_KINDS.reduce((s, k) => s + need[k], 0);
    const orderPoints = chosen.reduce((s, o) => s + o.points, 0);
    const cand = { completed: chosen.map((o) => o.id), orderPoints, leftoverItems: items.length - used };
    if (cand.orderPoints + cand.leftoverItems > best.orderPoints + best.leftoverItems) best = cand;
  }
  return { ...best, coins, score: best.orderPoints + best.leftoverItems + Math.floor(coins / 3) };
}
