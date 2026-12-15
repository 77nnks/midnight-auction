// 1部屋分の進行(待合室 → 開幕 → 競り×8(趣向の公開と入札 → 公開) → 結末)。
// 通信には触らず GameIO 経由で送るので、テストでは時間と乱数を差し替えて動かせる。
import {
  BANTO_ID,
  ITEM_KINDS,
  type ClientMsg,
  type FinaleResult,
  type ItemKind,
  type Order,
  type Phase,
  type PlayerInfo,
  type RevealResult,
  type ServerMsg,
  type TwistKind,
} from "../../../shared/src/protocol";
import { countItems, dealOrders, makeDeck, scoreHand } from "./orders";
import { randInt, type Rng } from "./rng";
import { VEILED_LOT, settleRound, twistSchedule } from "./twists";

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
  orders: Order[];
}

/**
 * 品ごとに最高額の人が落札する。最高額が同額なら流れる(誰も払わない)。全員0枚でも流れる。
 * bids は入札者ごとの、品の数だけの入札額。
 */
export function resolveLots(bids: Record<string, number[]>, lotCount: number): RevealResult {
  const lots = Array<ItemKind>(lotCount).fill(ITEM_KINDS[0]);
  return settleRound({ twist: "quiet", lots, bids, playerIds: Object.keys(bids), drawExtra: () => null });
}

/** 入札が正しい形か。正しくなければ理由を返す */
export function validateBid(amounts: unknown, lotCount: number, coins: number): string | null {
  if (!Array.isArray(amounts) || amounts.length !== lotCount) return "入札の形が正しくありません";
  if (!amounts.every((a) => Number.isInteger(a) && a >= 0)) return "入札は0枚以上の整数にしてください";
  const sum = amounts.reduce((s: number, a: number) => s + a, 0);
  if (sum > coins) return `持っている金貨(${coins}枚)を超えています`;
  return null;
}

export class Game {
  private players: Player[] = [];
  private phase: Phase = { kind: "lobby" };
  private cancelTimer: (() => void) | null = null;
  private deck: ItemKind[] = [];
  private twists: TwistKind[] = [];
  private lots: ItemKind[] = []; // 今のラウンドの出品(覆いの品の中身もここにだけある)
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
    const p: Player = { id: this.io.newId(), name: clean, connected: true, joinedAt: this.io.now(), coins: 0, items: [], orders: [] };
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
    if (p.orders.length) this.io.send(p.id, { t: "orders", orders: p.orders });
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
        return this.onBid(p, msg.round, msg.amounts);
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
    const hands = dealOrders(rng, this.players.length);
    this.finale = null;
    this.players.forEach((p, i) => {
      p.coins = this.rules.startCoins;
      p.items = [];
      p.orders = hands[i];
      this.io.send(p.id, { t: "orders", orders: p.orders });
    });
    this.setPhase({ kind: "intro", endsAt: this.io.now() + this.rules.introMs }, this.rules.introMs, () => this.startRound(1));
  }

  private startRound(round: number) {
    this.lots = this.deck.splice(0, this.rules.lotsPerRound);
    this.bids.clear();
    const twist = this.twists[round - 1] ?? "quiet";
    // 覆いの品は中身を送らない
    const shown = this.lots.map((k, i) => (twist === "veiled" && i === VEILED_LOT ? null : k));
    const endsAt = this.io.now() + this.rules.biddingMs;
    this.setPhase({ kind: "bidding", round, totalRounds: this.rules.rounds, twist, lots: shown, endsAt }, this.rules.biddingMs, () =>
      this.reveal(),
    );
  }

  private onBid(p: Player, round: number, amounts: number[]) {
    const ph = this.phase;
    if (ph.kind !== "bidding" || ph.round !== round) return;
    if (this.bids.has(p.id)) return this.io.send(p.id, { t: "bidResult", ok: false, message: "もう封をしています" });
    const err = validateBid(amounts, ph.lots.length, p.coins);
    if (err) return this.io.send(p.id, { t: "bidResult", ok: false, message: err });
    this.bids.set(p.id, [...amounts]);
    this.io.send(p.id, { t: "bidResult", ok: true });
    this.broadcastRoom();
    this.maybeAdvanceEarly();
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
    // 封をしなかった人は全部0枚
    const lots = this.lots;
    for (const p of this.players) bids[p.id] = this.bids.get(p.id) ?? lots.map(() => 0);
    if (this.players.length === 2) bids[BANTO_ID] = lots.map(() => randInt(this.io.rng, 0, this.rules.bantoMaxBid));
    const result = settleRound({
      twist: ph.twist,
      lots,
      bids,
      playerIds: this.players.map((p) => p.id),
      drawExtra: (kind) => {
        const at = this.deck.indexOf(kind);
        return at < 0 ? null : this.deck.splice(at, 1)[0];
      },
    });
    // 番頭が落札した品・流れた品は市場から消える
    for (const p of this.players) {
      p.coins += -result.paid[p.id] + result.bonus[p.id] + this.rules.incomePerRound;
      p.items.push(...result.gained[p.id]);
    }
    const endsAt = this.io.now() + this.rules.revealMs;
    this.setPhase(
      { kind: "reveal", round: ph.round, totalRounds: ph.totalRounds, twist: ph.twist, lots, result, endsAt },
      this.rules.revealMs,
      () => this.afterReveal(),
    );
  }

  private afterReveal() {
    const ph = this.phase;
    if (ph.kind !== "reveal") return;
    if (ph.round < this.rules.rounds) this.startRound(ph.round + 1);
    else this.finish();
  }

  private finish() {
    const scores = this.players
      .map((p) => ({ playerId: p.id, name: p.name, orders: p.orders, ...scoreHand(p.orders, p.items, p.coins) }))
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
      p.orders = [];
    }
    this.finale = null;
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
    }));
    // 覆いの品は公開まで山に残っている扱いにする(残り数から中身がわからないように)
    const hidden = this.phase.kind === "bidding" && this.phase.twist === "veiled" ? [this.lots[VEILED_LOT]] : [];
    const deckLeft = countItems([...this.deck, ...hidden]);
    return {
      t: "room",
      players,
      phase: this.phase,
      sealedIds: this.phase.kind === "bidding" ? [...this.bids.keys()] : [],
      readyIds: [...this.ready],
      deckLeft: Object.fromEntries(ITEM_KINDS.map((k) => [k, deckLeft[k]])) as Record<ItemKind, number>,
      serverTime: this.io.now(),
    };
  }

  private broadcastRoom() {
    const msg = this.roomMsg();
    for (const p of this.players) this.io.send(p.id, msg);
  }
}
