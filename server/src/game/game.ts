// 1部屋分の進行(待合室 → 開幕 → 競り×8(趣向の公開と入札 → 公開) → 結末)。
// 通信には触らず GameIO 経由で送るので、テストでは時間と乱数を差し替えて動かせる。
import {
  ABILITY_KINDS,
  APPRAISALS_PER_GAME,
  APPRAISER_EXTRA,
  WEALTHY_EXTRA,
  type AbilityKind,
  GRAND_BONUS,
  BANTO_ID,
  ITEM_KINDS,
  type ClientMsg,
  type Commission,
  type FinaleResult,
  type ItemKind,
  type Order,
  type Phase,
  type PlayerInfo,
  type RevealResult,
  type ServerMsg,
  type TwistKind,
} from "../../../shared/src/protocol";
import { countItems, dealCommissions, dealOrders, makeDeck, meetsNeeds, scoreHand, type Piece } from "./orders";
import { randInt, shuffle, type Rng } from "./rng";
import { CENTERPIECE_LOT, VEILED_LOT, settleRound, twistSchedule } from "./twists";

export interface GameIO {
  send(playerId: string, msg: ServerMsg): void;
  now(): number;
  setTimer(ms: number, fn: () => void): () => void; // 戻り値で取り消し
  rng: Rng;
  newId(): string;
}

/** 時間・金貨などの数字(試作で調整する仮の値) */
export interface Rules {
  introMs: number;
  biddingMs: number;
  revealMs: number; // 公開のあと話す時間。全員が「次へ」を押せば早く進む
  rounds: number;
  lotsPerRound: number;
  startCoins: number;
  incomePerRound: number;
  bantoMaxBid: number; // 2人のときの番頭の入札の上限
  twists: boolean; // 毎ラウンドの趣向を使うか(false なら毎回「静かな夜」)
  abilities: boolean; // 古物商ごとの特技を配るか
  appraisals: number; // 1試合で使える鑑定の回数
}

export const DEFAULT_RULES: Rules = {
  introMs: 30_000,
  biddingMs: 30_000,
  revealMs: 20_000,
  rounds: 8,
  lotsPerRound: 3,
  startCoins: 15,
  incomePerRound: 2,
  bantoMaxBid: 5,
  twists: true,
  abilities: true,
  appraisals: APPRAISALS_PER_GAME,
};

export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;

interface Player {
  id: string;
  name: string;
  connected: boolean;
  joinedAt: number;
  coins: number;
  items: ItemKind[];
  fakes: boolean[]; // items と同じ並びで、贋作かどうか(本人にだけ送る)
  orders: Order[];
  grandPoints: number; // 最後の大競りのボーナス
  hint: ItemKind | null; // 注文書の手がかり(全員に公開)
  ability: AbilityKind | null; // 特技(全員に公開)
  appraisalsLeft: number;
  appraised: { lot: number; fake: boolean }[]; // 今のラウンドで鑑定した品
}

/**
 * 品ごとに最高額の人が落札する。最高額が同額なら流れる(誰も払わない)。全員0枚でも流れる。
 * bids は入札者ごとの、品の数だけの入札額。
 */
export function resolveLots(bids: Record<string, number[]>, lotCount: number): RevealResult {
  const lots = Array<ItemKind>(lotCount).fill(ITEM_KINDS[0]);
  return settleRound({ twist: "quiet", lots, bids, playerIds: Object.keys(bids), drawExtra: () => null });
}

/**
 * 入札が正しい形か。正しくなければ理由を返す。
 * 札を出せるのは1品だけ。lot が null なら見送り(amount は見ない)、品を選んだら1枚以上
 */
export function validateBid(lot: unknown, amount: unknown, lotCount: number, coins: number): string | null {
  if (lot === null) return null;
  if (!Number.isInteger(lot) || (lot as number) < 0 || (lot as number) >= lotCount) return "入札する品が正しくありません";
  if (!Number.isInteger(amount) || (amount as number) < 1) return "金貨は1枚以上にしてください";
  if ((amount as number) > coins) return `持っている金貨(${coins}枚)を超えています`;
  return null;
}

/** 注文書の手がかり: 本人の注文書に書かれた品の種類から1つ選ぶ */
export function pickHint(rng: Rng, orders: readonly Order[]): ItemKind | null {
  const kinds = [...new Set(orders.flatMap((o) => Object.keys(o.needs) as ItemKind[]))];
  return kinds.length ? kinds[randInt(rng, 0, kinds.length - 1)] : null;
}

/** 1品への札を、品ごとの入札額の並びにする(見送りは全部0) */
export function bidToAmounts(lot: number | null, amount: number, lotCount: number): number[] {
  return Array.from({ length: lotCount }, (_, i) => (i === lot ? amount : 0));
}

export class Game {
  private players: Player[] = [];
  private phase: Phase = { kind: "lobby" };
  private cancelTimer: (() => void) | null = null;
  private deck: Piece[] = [];
  private twists: TwistKind[] = [];
  private commissions: Commission[] = [];
  private lots: Piece[] = []; // 今のラウンドの出品(覆いの品の中身と真贋はここにだけある)
  private bids = new Map<string, number[]>();
  private ready = new Set<string>();
  private finale: FinaleResult | null = null;

  constructor(
    readonly code: string,
    private io: GameIO,
    private rules: Rules = DEFAULT_RULES,
  ) {}

  // --- 参加と退出 ---

  /** 参加する。戻り値はプレイヤーID、または断る理由 */
  join(name: string, playerId?: string): string | { error: string } {
    const known = playerId ? this.players.find((p) => p.id === playerId) : undefined;
    if (known) {
      known.connected = true;
      this.broadcastRoom();
      return known.id;
    }
    if (this.phase.kind !== "lobby") return { error: "この部屋はもう始まっています" };
    if (this.players.length >= MAX_PLAYERS) return { error: `この部屋は満員です(${MAX_PLAYERS}人まで)` };
    const clean = name.trim().slice(0, 12) || "古物商";
    const p: Player = { id: this.io.newId(), name: clean, connected: true, joinedAt: this.io.now(), coins: 0, items: [], fakes: [], orders: [], grandPoints: 0, hint: null, ability: null, appraisalsLeft: 0, appraised: [] };
    this.players.push(p);
    this.broadcastRoom();
    return p.id;
  }

  leave(playerId: string) {
    const p = this.players.find((x) => x.id === playerId);
    if (!p) return;
    if (this.phase.kind === "lobby") this.players = this.players.filter((x) => x !== p);
    else p.connected = false;
    this.broadcastRoom();
    this.maybeAdvanceEarly();
  }

  /** 再接続した人に、今の状態と自分だけの情報を送り直す */
  resendState(playerId: string) {
    const p = this.players.find((x) => x.id === playerId);
    if (!p) return;
    this.io.send(p.id, { t: "welcome", playerId: p.id, roomCode: this.code });
    this.io.send(p.id, this.roomMsg());
    if (p.orders.length) {
      this.io.send(p.id, { t: "orders", orders: p.orders });
      this.sendSecret(p);
    }
    if (this.finale) this.io.send(p.id, { t: "finale", result: this.finale });
  }

  handle(playerId: string, msg: ClientMsg) {
    const p = this.players.find((x) => x.id === playerId);
    if (!p) return;
    switch (msg.t) {
      case "start":
        if (this.phase.kind === "lobby" && this.host()?.id === p.id && this.players.length >= MIN_PLAYERS) this.start();
        return;
      case "bid":
        return this.onBid(p, msg.round, msg.lot, msg.amount);
      case "appraise":
        return this.onAppraise(p, msg.round, msg.lot);
      case "ready":
        if (this.phase.kind === "intro" || this.phase.kind === "reveal") {
          this.ready.add(p.id);
          this.broadcastRoom();
          this.maybeAdvanceEarly();
        }
        return;
      case "rematch":
        if (this.phase.kind === "finale" && this.host()?.id === p.id) this.backToLobby();
        return;
    }
  }

  // --- 進行 ---

  private host(): Player | undefined {
    return [...this.players].filter((p) => p.connected).sort((a, b) => a.joinedAt - b.joinedAt)[0];
  }

  private setPhase(phase: Phase, durationMs: number | null, next: (() => void) | null) {
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.phase = phase;
    this.ready.clear();
    if (durationMs !== null && next) this.cancelTimer = this.io.setTimer(durationMs, next);
    this.broadcastRoom();
  }

  private start() {
    const rng = this.io.rng;
    this.deck = makeDeck(rng);
    this.twists = this.rules.twists ? twistSchedule(rng, this.rules.rounds) : Array<TwistKind>(this.rules.rounds).fill("quiet");
    // 最終ラウンドは大競り(1品だけ、落札で結末にボーナス)。金貨を残すか使い切るかの山場にする
    if (this.rules.twists && this.rules.rounds > 1) this.twists[this.rules.rounds - 1] = "grand";
    const hands = dealOrders(rng, this.players.length);
    this.commissions = dealCommissions(rng);
    this.finale = null;
    const abilities = this.rules.abilities ? shuffle(rng, ABILITY_KINDS) : [];
    this.players.forEach((p, i) => {
      p.ability = abilities[i] ?? null;
      p.coins = this.rules.startCoins + (p.ability === "wealthy" ? WEALTHY_EXTRA : 0);
      p.items = [];
      p.fakes = [];
      p.orders = hands[i];
      p.grandPoints = 0;
      p.hint = pickHint(rng, p.orders);
      p.appraisalsLeft = this.rules.appraisals + (p.ability === "appraiser" ? APPRAISER_EXTRA : 0);
      p.appraised = [];
      this.io.send(p.id, { t: "orders", orders: p.orders });
      this.sendSecret(p);
    });
    this.setPhase({ kind: "intro", endsAt: this.io.now() + this.rules.introMs }, this.rules.introMs, () => this.startRound(1));
  }

  private startRound(round: number) {
    const twist = this.twists[round - 1] ?? "quiet";
    this.lots = this.deck.splice(0, twist === "grand" ? 1 : this.rules.lotsPerRound);
    this.bids.clear();
    for (const p of this.players) {
      p.appraised = [];
      this.sendSecret(p);
    }
    // 覆いの品は中身を送らない
    const shown = this.lots.map((piece, i) => (twist === "veiled" && i === VEILED_LOT ? null : piece.kind));
    const endsAt = this.io.now() + this.rules.biddingMs;
    this.setPhase({ kind: "bidding", round, totalRounds: this.rules.rounds, twist, lots: shown, endsAt }, this.rules.biddingMs, () =>
      this.reveal(),
    );
  }

  private onBid(p: Player, round: number, lot: number | null, amount: number) {
    const ph = this.phase;
    if (ph.kind !== "bidding" || ph.round !== round) return;
    if (this.bids.has(p.id)) return this.io.send(p.id, { t: "bidResult", ok: false, message: "もう封をしています" });
    const err = validateBid(lot, amount, ph.lots.length, p.coins);
    if (err) return this.io.send(p.id, { t: "bidResult", ok: false, message: err });
    this.bids.set(p.id, bidToAmounts(lot, amount, ph.lots.length));
    this.io.send(p.id, { t: "bidResult", ok: true });
    this.broadcastRoom();
    this.maybeAdvanceEarly();
  }

  /** 鑑定: 封をする前に、見えている品を1つ選んで真贋を本人にだけ知らせる */
  private onAppraise(p: Player, round: number, lot: number) {
    const ph = this.phase;
    if (ph.kind !== "bidding" || ph.round !== round) return;
    const fail = (message: string) => this.io.send(p.id, { t: "bidResult", ok: false, message });
    if (this.bids.has(p.id)) return fail("封をしたあとは鑑定できません");
    if (!Number.isInteger(lot) || lot < 0 || lot >= ph.lots.length) return fail("鑑定する品が正しくありません");
    if (ph.lots[lot] === null) return fail("覆いの品は鑑定できません");
    if (p.appraised.some((a) => a.lot === lot)) return fail("この品はもう鑑定しました");
    if (p.appraisalsLeft <= 0) return fail("鑑定はもう使い切りました");
    p.appraisalsLeft--;
    p.appraised.push({ lot, fake: this.lots[lot].fake });
    this.sendSecret(p);
  }

  private sendSecret(p: Player) {
    this.io.send(p.id, { t: "secret", appraisalsLeft: p.appraisalsLeft, appraised: [...p.appraised], fakeItems: [...p.fakes] });
  }

  /** 全員が封をした・全員が「次へ」を押したら、時間を待たずに進める(切断中の人は待たない) */
  private maybeAdvanceEarly() {
    const active = this.players.filter((p) => p.connected);
    if (active.length === 0) return;
    if (this.phase.kind === "bidding" && active.every((p) => this.bids.has(p.id))) this.reveal();
    else if (this.phase.kind === "intro" && active.every((p) => this.ready.has(p.id))) this.startRound(1);
    else if (this.phase.kind === "reveal" && active.every((p) => this.ready.has(p.id))) this.afterReveal();
  }

  private reveal() {
    const ph = this.phase;
    if (ph.kind !== "bidding") return;
    const bids: Record<string, number[]> = {};
    // 封をしなかった人は見送り
    const lots = this.lots.map((piece) => piece.kind);
    for (const p of this.players) bids[p.id] = this.bids.get(p.id) ?? lots.map(() => 0);
    // 2人のときの番頭は、どれか1品に1〜上限枚の札を出す
    if (this.players.length === 2)
      bids[BANTO_ID] = bidToAmounts(randInt(this.io.rng, 0, lots.length - 1), randInt(this.io.rng, 1, this.rules.bantoMaxBid), lots.length);
    let extra: Piece | null = null;
    const result = settleRound({
      twist: ph.twist,
      lots,
      bids,
      playerIds: this.players.map((p) => p.id),
      drawExtra: (kind) => {
        const at = this.deck.findIndex((piece) => piece.kind === kind);
        if (at < 0) return null;
        extra = this.deck.splice(at, 1)[0];
        return extra.kind;
      },
    });
    // 手に入れた品の真贋。settleRound は品の順に、目玉のおまけをその品のすぐ後ろに入れる
    const gainedFakes = new Map<string, boolean[]>(this.players.map((p) => [p.id, []]));
    result.winners.forEach((w, i) => {
      const list = w ? gainedFakes.get(w) : undefined;
      if (!list) return; // 流れた、または番頭が落札(市場から消える)
      list.push(this.lots[i].fake);
      if (ph.twist === "centerpiece" && i === CENTERPIECE_LOT && extra) list.push(extra.fake);
    });
    // 値切り上手: 2枚以上払って落札した品ごとに1枚戻る
    result.refunds = Object.fromEntries(this.players.map((p) => [p.id, 0]));
    result.winners.forEach((w, i) => {
      const p = this.players.find((x) => x.id === w);
      if (p?.ability === "haggler" && result.bids[p.id][i] >= 2) result.refunds[p.id]++;
    });
    for (const p of this.players) {
      p.coins += result.refunds[p.id] - result.paid[p.id] + result.shares[p.id] + result.bonus[p.id] + this.rules.incomePerRound;
      p.items.push(...result.gained[p.id]);
      p.fakes.push(...gainedFakes.get(p.id)!);
      result.appraisedBy[p.id] = p.appraised.map((a) => a.lot);
      if (ph.twist === "grand" && result.winners.includes(p.id)) p.grandPoints += GRAND_BONUS;
    }
    // みんなの依頼書: まだ誰も達成していないものを、このラウンドでそろった人(全員)が達成する
    for (const c of this.commissions) {
      if (c.winners.length) continue;
      const done = this.players.filter((p) => meetsNeeds(c.needs, p.items)).map((p) => p.id);
      if (done.length) {
        c.winners = done;
        c.round = ph.round;
      }
    }
    const endsAt = this.io.now() + this.rules.revealMs;
    this.setPhase(
      { kind: "reveal", round: ph.round, totalRounds: ph.totalRounds, twist: ph.twist, lots, result, endsAt },
      this.rules.revealMs,
      () => this.afterReveal(),
    );
    // 手に入れた品の真贋は落札者にだけ知らせる
    for (const p of this.players) this.sendSecret(p);
  }

  private afterReveal() {
    const ph = this.phase;
    if (ph.kind !== "reveal") return;
    if (ph.round < this.rules.rounds) this.startRound(ph.round + 1);
    else this.finish();
  }

  private finish() {
    const scores = this.players
      .map((p) => {
        const hand = scoreHand(
          p.orders,
          p.items.filter((_, i) => !p.fakes[i]),
          p.coins,
        );
        const commissionPoints = this.commissions.filter((c) => c.winners.includes(p.id)).reduce((s, c) => s + c.points, 0);
        return {
          playerId: p.id,
          name: p.name,
          orders: p.orders,
          fakes: p.items.filter((_, i) => p.fakes[i]),
          ...hand,
          commissionPoints,
          grandPoints: p.grandPoints,
          abilityPoints: p.ability === "collector" ? hand.leftoverItems : 0,
          score: hand.score + commissionPoints + p.grandPoints + (p.ability === "collector" ? hand.leftoverItems : 0),
        };
      })
      .sort((a, b) => b.score - a.score || b.coins - a.coins);
    this.finale = { scores };
    this.setPhase({ kind: "finale" }, null, null);
    for (const p of this.players) this.io.send(p.id, { t: "finale", result: this.finale });
  }

  private backToLobby() {
    this.players = this.players.filter((p) => p.connected);
    for (const p of this.players) {
      p.coins = 0;
      p.items = [];
      p.fakes = [];
      p.orders = [];
      p.grandPoints = 0;
      p.hint = null;
      p.ability = null;
      p.appraisalsLeft = 0;
      p.appraised = [];
    }
    this.finale = null;
    this.commissions = [];
    this.setPhase({ kind: "lobby" }, null, null);
  }

  // --- 送信 ---

  private roomMsg(): ServerMsg {
    const host = this.host();
    const players: PlayerInfo[] = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      connected: p.connected,
      isHost: p === host,
      coins: p.coins,
      items: p.items,
      hint: p.hint,
      ability: p.ability,
    }));
    // 覆いの品は公開まで山に残っている扱いにする(残り数から中身がわからないように)
    const hidden = this.phase.kind === "bidding" && this.phase.twist === "veiled" ? [this.lots[VEILED_LOT]] : [];
    const deckLeft = countItems([...this.deck, ...hidden].map((piece) => piece.kind));
    return {
      t: "room",
      players,
      phase: this.phase,
      sealedIds: this.phase.kind === "bidding" ? [...this.bids.keys()] : [],
      readyIds: [...this.ready],
      deckLeft: Object.fromEntries(ITEM_KINDS.map((k) => [k, deckLeft[k]])) as Record<ItemKind, number>,
      commissions: this.commissions.map((c) => ({ ...c, winners: [...c.winners] })),
      serverTime: this.io.now(),
    };
  }

  private broadcastRoom() {
    const msg = this.roomMsg();
    for (const p of this.players) this.io.send(p.id, msg);
  }
}
