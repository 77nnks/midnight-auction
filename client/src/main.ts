// 画面の切り替えと各画面。操作はすべて DOM、3D の舞台(stage.ts)は後ろで見せるだけ。
import "./style.css";
import { BANTO_ID, ITEM_LABEL, RESERVE_MIN, TWIST_INFO, type TwistKind, type ClientMsg, type FinaleResult, type ItemKind, type Order, type ServerMsg } from "../../shared/src/protocol";
import { APP_BUILD, Connection, createRoom, forgetLastRoom } from "./net";
import { getQuality, setQuality, type Quality } from "./prefs";
import { createStage, type Mood, type Person } from "./stage";
import { startSolo } from "../../server/src/game/solo";
import { CPU_LEVEL_LABEL, type CpuLevel } from "../../server/src/game/cpu";

/** 中継サーバーへの接続と、1人モード(手元で動かす)の共通の形 */
interface Conn {
  send(msg: ClientMsg): void;
  close(): void;
}

type Room = Extract<ServerMsg, { t: "room" }>;

const state = {
  screen: "title" as "title" | "room",
  conn: null as Conn | null,
  playerId: null as string | null,
  code: "",
  room: null as Room | null,
  orders: [] as Order[],
  secret: null as Extract<ServerMsg, { t: "secret" }> | null, // 自分だけの真贋の情報
  finale: null as FinaleResult | null,
  clockOffset: 0,
  error: "",
  bidError: "",
  lastStageKey: "",
  draft: [0, 0, 0] as number[], // 入札の入力中の値(ほかの人が封をして画面が描き直されても消えないように)
};

const app = document.getElementById("app")!;
app.innerHTML = `<div class="stage-wrap"></div><div class="ui"></div>`;
const stageWrap = app.querySelector<HTMLElement>(".stage-wrap")!;
const ui = app.querySelector<HTMLElement>(".ui")!;
const stage = createStage(stageWrap);

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function needsText(o: Order): string {
  return (Object.entries(o.needs) as [ItemKind, number][]).map(([k, n]) => `${ITEM_LABEL[k]}×${n}`).join("、");
}

function secondsLeft(endsAt: number): number {
  return Math.max(0, Math.ceil((endsAt - (Date.now() + state.clockOffset)) / 1000));
}

function twistBanner(twist: TwistKind): string {
  const t = TWIST_INFO[twist];
  return `<div class="twist twist-${twist}"><b>今夜の趣向: ${t.name}</b><span>${t.text}</span></div>`;
}

function nameOf(id: string): string {
  if (id === BANTO_ID) return "番頭";
  return state.room?.players.find((p) => p.id === id)?.name ?? "?";
}

// --- タイトル ---

function renderTitle() {
  const q = getQuality();
  ui.innerHTML = `
    <div class="panel title">
      <h1>闇の競り市</h1>
      <p class="sub">秘密の注文書を胸に、同時に入札する読み合いのパーティゲーム(試作)</p>
      <label>名前 <input class="name" maxlength="12" value="${esc(localStorage.getItem("ma.name") ?? "")}" placeholder="古物商"></label>
      <div class="row"><button class="create">競り市を開く(部屋を作る)</button></div>
      <div class="row"><input class="code" maxlength="4" placeholder="部屋コード"><button class="join">参加する</button></div>
      <div class="row solo-row">
        <select class="solo-count">${[1, 2, 3].map((n) => `<option value="${n}"${soloPrefs().count === n ? " selected" : ""}>ライバル${n}人</option>`).join("")}</select>
        <select class="solo-level">${(Object.keys(CPU_LEVEL_LABEL) as CpuLevel[]).map((l) => `<option value="${l}"${soloPrefs().level === l ? " selected" : ""}>${CPU_LEVEL_LABEL[l]}</option>`).join("")}</select>
        <button class="solo-start">1人で遊ぶ(CPUと対戦)</button>
      </div>
      <label>画質 <select class="quality"><option value="high"${q === "high" ? " selected" : ""}>高</option><option value="low"${q === "low" ? " selected" : ""}>低(軽い)</option></select></label>
      ${stage ? "" : `<p class="note">この環境では3D表示が使えないため、画面だけで遊びます。</p>`}
      ${state.error ? `<p class="error">${esc(state.error)}</p>` : ""}
      <p class="build">版 ${esc(APP_BUILD)}</p>
    </div>`;
  const nameInput = ui.querySelector<HTMLInputElement>(".name")!;
  const name = () => {
    localStorage.setItem("ma.name", nameInput.value.trim());
    return nameInput.value.trim() || "古物商";
  };
  ui.querySelector(".create")!.addEventListener("click", async () => {
    try {
      const code = await createRoom();
      enterRoom(code, name());
    } catch (e) {
      state.error = (e as Error).message;
      render();
    }
  });
  ui.querySelector(".join")!.addEventListener("click", () => {
    const code = ui.querySelector<HTMLInputElement>(".code")!.value.trim().toUpperCase();
    if (/^[A-Z]{4}$/.test(code)) enterRoom(code, name());
  });
  ui.querySelector(".solo-start")!.addEventListener("click", () => {
    const count = Number(ui.querySelector<HTMLSelectElement>(".solo-count")!.value);
    const level = ui.querySelector<HTMLSelectElement>(".solo-level")!.value as CpuLevel;
    localStorage.setItem("ma.solo", JSON.stringify({ count, level }));
    enterSolo(name(), Array<CpuLevel>(count).fill(level));
  });
  ui.querySelector<HTMLSelectElement>(".quality")!.addEventListener("change", (ev) => {
    const v = (ev.target as HTMLSelectElement).value as Quality;
    setQuality(v);
    stage?.setQuality(v);
  });
}

function enterRoom(code: string, name: string) {
  state.code = code;
  state.error = "";
  state.screen = "room";
  const conn = new Connection(code, name, onMessage, (s) => {
    if (s === "lost") {
      state.error = "接続が切れました";
      leaveRoom();
    }
  });
  state.conn = conn;
  conn.connect();
  render();
}

function soloPrefs(): { count: number; level: CpuLevel } {
  try {
    const s = JSON.parse(localStorage.getItem("ma.solo") ?? "{}");
    return { count: [1, 2, 3].includes(s.count) ? s.count : 2, level: s.level in CPU_LEVEL_LABEL ? s.level : "dealer" };
  } catch {
    return { count: 2, level: "dealer" };
  }
}

/** 1人モード: 中継サーバーを使わず、手元で Game と CPU を動かす */
function enterSolo(name: string, cpus: CpuLevel[]) {
  state.code = "1人";
  state.error = "";
  state.screen = "room";
  let n = 0;
  const solo = startSolo({
    humanName: name,
    cpus,
    onHuman: onMessage,
    now: () => Date.now(),
    setTimer: (ms, fn) => {
      const h = setTimeout(fn, ms);
      return () => clearTimeout(h);
    },
    rng: Math.random,
    newId: () => `local-${++n}`,
  });
  state.conn = { send: solo.send, close: solo.stop };
  render();
}

function leaveRoom() {
  state.conn?.close();
  state.conn = null;
  state.room = null;
  state.orders = [];
  state.secret = null;
  state.finale = null;
  state.screen = "title";
  forgetLastRoom();
  stage?.clear();
  stage?.setPeople([]);
  render();
}

function onMessage(msg: ServerMsg) {
  switch (msg.t) {
    case "welcome":
      state.playerId = msg.playerId;
      return;
    case "room":
      state.room = msg;
      state.clockOffset = msg.serverTime - Date.now();
      if (msg.phase.kind !== "bidding") state.bidError = "";
      break;
    case "orders":
      state.orders = msg.orders;
      break;
    case "secret":
      state.secret = msg;
      break;
    case "bidResult":
      state.bidError = msg.ok ? "" : (msg.message ?? "入札できませんでした");
      break;
    case "finale":
      state.finale = msg.result;
      break;
    case "error":
      state.error = msg.message;
      leaveRoom();
      return;
  }
  render();
}

// --- 部屋の中 ---

function playersBar(room: Room): string {
  return `<div class="players">${room.players
    .map((p) => {
      const sealed = room.sealedIds.includes(p.id);
      const ready = room.readyIds.includes(p.id);
      return `<div class="player${p.id === state.playerId ? " me" : ""}${p.connected ? "" : " off"}">
        <b>${p.isHost ? "👑 " : ""}${esc(p.name)}</b>
        <span class="coins">金貨 ${p.coins}</span>
        <span class="items">${
          p.items
            .map((k, i) => (p.id === state.playerId && state.secret?.fakeItems[i] ? `<s class="my-fake" title="贋作(あなたにだけ見えています)">${ITEM_LABEL[k]}</s>` : ITEM_LABEL[k]))
            .join("・") || "—"
        }</span>
        ${sealed ? `<span class="tag">封</span>` : ""}${ready ? `<span class="tag">OK</span>` : ""}
      </div>`;
    })
    .join("")}</div>`;
}

function ordersPanel(): string {
  if (!state.orders.length) return "";
  return `<div class="my-orders"><h3>あなたの注文書(自分だけに見えています)</h3>${state.orders
    .map((o) => `<div class="order"><b>${esc(o.name)}</b> ${needsText(o)} → <b>${o.points}点</b></div>`)
    .join("")}</div>`;
}

function renderRoom() {
  const room = state.room;
  if (!room) {
    ui.innerHTML = `<div class="panel">部屋 ${esc(state.code)} に接続しています…</div>`;
    return;
  }
  const me = room.players.find((p) => p.id === state.playerId);
  const ph = room.phase;
  syncStage(room);
  syncAvatars(room);
  let body = "";
  if (ph.kind === "lobby") {
    const canStart = me?.isHost && room.players.length >= 2;
    body = `<div class="panel lobby">
      ${state.code === "1人" ? `<p class="solo-lobby">1人モード: CPUの古物商と競ります。${room.players.length === 2 ? "2人なので番頭(NPC)も入札に加わります。" : ""}</p>` : `<p>部屋コード</p><div class="big-code">${esc(state.code)}</div>
      <p>2〜4人で遊べます。2人のときは番頭(NPC)も入札に加わります。</p>`}
      ${me?.isHost ? `<button class="start"${canStart ? "" : " disabled"}>競りを始める</button>` : `<p>部屋主が始めるのを待っています</p>`}
    </div>`;
  } else if (ph.kind === "intro") {
    body = `<div class="panel intro">
      <h2>開幕</h2>
      <p>毎ラウンド3品が出品されます。持っている金貨を好きに割り振って「封をする」と、全員の入札が同時に公開されます。</p>
      <p>いちばん高い人が落札して払います。<b>最高額が同額なら流れて、誰も払いません。</b>全8ラウンド、毎ラウンド金貨+2枚。</p>
      <p>山には各種類1点ずつ<b>贋作</b>が混ざっています。贋作は注文書にも余り物にもならず、落札した本人にだけ明かされます。入札中に品を選んで<b>鑑定</b>すると、真贋が自分にだけわかります(1試合3回)。</p>
      <p>第2ラウンドからは毎回「今夜の趣向」が1つ明かされ、その夜だけきまりが変わります(次点払い・全員払い・覆いの品 など)。</p>
      <p>得点 = 仕上がった注文書の点 + 使わなかった品1つ1点 + 残った金貨3枚で1点</p>
      <button class="ready-btn"${room.readyIds.includes(state.playerId ?? "") ? " disabled" : ""}>準備OK</button>
      <span class="timer" data-ends="${ph.endsAt}">${secondsLeft(ph.endsAt)}秒</span>
    </div>`;
  } else if (ph.kind === "bidding") {
    const sealed = room.sealedIds.includes(state.playerId ?? "");
    body = `<div class="panel bidding">
      <h2>第${ph.round}/${ph.totalRounds}ラウンド 入札 <span class="timer" data-ends="${ph.endsAt}">${secondsLeft(ph.endsAt)}秒</span></h2>
      ${twistBanner(ph.twist)}
      <div class="lots">${ph.lots
        .map(
          (k, i) => `<label class="lot${k ? "" : " veiled"}" for="bid-${i}">${k ? `${ITEM_LABEL[k]}<small>(山の残り ${room.deckLeft[k]})</small>` : `覆いの品<small>(中身は公開まで不明)</small>`}${lotNote(ph.twist, i)}
            ${appraiseControl(k, i, sealed)}
            <input class="bid-input" id="bid-${i}" type="number" min="0" max="${me?.coins ?? 0}" value="${state.draft[i] ?? 0}" data-i="${i}"${sealed ? " disabled" : ""}></label>`,
        )
        .join("")}</div>
      <p class="appraisals-left">鑑定 残り${state.secret?.appraisalsLeft ?? 0}回</p>
      ${sealed ? `<p class="sealed">封をしました。ほかの人を待っています。</p>` : `<button class="seal">封をする</button> <span class="sum"></span>`}
      ${state.bidError ? `<p class="error">${esc(state.bidError)}</p>` : ""}
    </div>`;
  } else if (ph.kind === "reveal") {
    const r = ph.result;
    const bidders = Object.keys(r.bids);
    const voidBid = (a: number) => ph.twist === "reserve" && a > 0 && a < RESERVE_MIN;
    const notes = room.players
      .filter((p) => (r.paid[p.id] ?? 0) > 0 || (r.gained[p.id]?.length ?? 0) > 0 || (r.bonus[p.id] ?? 0) > 0)
      .map((p) => {
        const parts = [];
        if (r.gained[p.id]?.length) parts.push(`${r.gained[p.id].map((k) => ITEM_LABEL[k]).join("・")}を手に入れた`);
        if (r.paid[p.id]) parts.push(`金貨${r.paid[p.id]}枚を払った`);
        if (r.bonus[p.id]) parts.push(`祝儀で金貨+${r.bonus[p.id]}枚`);
        return `<li class="settle-note">${esc(p.name)}: ${parts.join("、")}</li>`;
      })
      .join("");
    body = `<div class="panel reveal">
      <h2>第${ph.round}ラウンド 公開</h2>
      ${twistBanner(ph.twist)}
      <table><tr><th></th>${ph.lots.map((k, i) => `<th>${ITEM_LABEL[k]}${lotNote(ph.twist, i)}</th>`).join("")}</tr>
      ${bidders
        .map(
          (id) =>
            `<tr><td>${esc(nameOf(id))}</td>${r.bids[id]
              .map(
                (a, i) =>
                  `<td class="${r.winners[i] === id ? "win" : ""}${voidBid(a) ? " void" : ""}">${a}${r.appraisedBy[id]?.includes(i) ? `<span class="appraised-mark" title="鑑定した">鑑</span>` : ""}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("")}
      <tr class="result"><td>結果</td>${r.winners
        .map((w, i) => `<td>${w ? `${esc(nameOf(w))}が落札` : r.tied[i] ? "同額で流れた" : "流れた"}</td>`)
        .join("")}</tr></table>
      ${notes ? `<ul class="settle">${notes}</ul>` : ""}
      <button class="ready-btn"${room.readyIds.includes(state.playerId ?? "") ? " disabled" : ""}>次へ</button>
      <span class="timer" data-ends="${ph.endsAt}">${secondsLeft(ph.endsAt)}秒</span>
    </div>`;
  } else if (ph.kind === "finale" && state.finale) {
    body = `<div class="panel finale"><h2>結末</h2>${state.finale.scores
      .map(
        (s, i) => `<div class="score-row"><b>${i + 1}位 ${esc(s.name)} ${s.score}点</b>
          <small>注文書 ${s.orderPoints}点 / 余った品 ${s.leftoverItems}点 / 金貨 ${s.coins}枚</small>
          <div class="fakes">贋作: ${s.fakes.length ? s.fakes.map((k) => ITEM_LABEL[k]).join("・") : "なし"}</div>
          <div>${s.orders.map((o) => `${s.completed.includes(o.id) ? "✔" : "✘"} ${esc(o.name)}(${needsText(o)})`).join("<br>")}</div></div>`,
      )
      .join("")}
      ${me?.isHost ? `<button class="rematch">もう一度(待合室へ)</button>` : ""}
    </div>`;
  }
  ui.innerHTML = `<div class="top"><span>${state.code === "1人" ? "1人モード" : `部屋 ${esc(state.code)}`}</span><button class="leave">退出</button></div>${playersBar(room)}${body}${ph.kind !== "lobby" && ph.kind !== "finale" ? ordersPanel() : ""}`;

  ui.querySelector(".leave")?.addEventListener("click", leaveRoom);
  ui.querySelector(".start")?.addEventListener("click", () => state.conn?.send({ t: "start" }));
  ui.querySelector(".ready-btn")?.addEventListener("click", () => state.conn?.send({ t: "ready" }));
  ui.querySelector(".rematch")?.addEventListener("click", () => state.conn?.send({ t: "rematch" }));
  const inputs = [...ui.querySelectorAll<HTMLInputElement>(".bid-input")];
  const sum = ui.querySelector(".sum");
  const updateSum = () => sum && (sum.textContent = `合計 ${inputs.reduce((s, x) => s + (Number(x.value) || 0), 0)} / ${me?.coins ?? 0}枚`);
  inputs.forEach((x, i) =>
    x.addEventListener("input", () => {
      state.draft[i] = Math.max(0, Math.floor(Number(x.value) || 0));
      updateSum();
    }),
  );
  updateSum();
  ui.querySelectorAll<HTMLButtonElement>(".appraise").forEach((b) =>
    b.addEventListener("click", (ev) => {
      ev.preventDefault(); // label の中なので入力欄に移らないように
      if (ph.kind !== "bidding") return;
      b.disabled = true;
      state.conn?.send({ t: "appraise", round: ph.round, lot: Number(b.dataset.i) });
    }),
  );
  ui.querySelector(".seal")?.addEventListener("click", () => {
    if (ph.kind !== "bidding") return;
    state.conn?.send({ t: "bid", round: ph.round, amounts: inputs.map((x) => Math.max(0, Math.floor(Number(x.value) || 0))) });
  });
}

/** 入札中の品ごとの鑑定ボタン、または鑑定の結果 */
function appraiseControl(kind: ItemKind | null, i: number, sealed: boolean): string {
  const done = state.secret?.appraised.find((a) => a.lot === i);
  if (done) return `<span class="appraisal-result ${done.fake ? "fake" : "real"}">${done.fake ? "鑑定: 贋作" : "鑑定: 真作"}</span>`;
  if (!kind || sealed || (state.secret?.appraisalsLeft ?? 0) <= 0) return "";
  return `<button class="appraise" data-i="${i}" type="button">鑑定する</button>`;
}

/** 趣向がかかる品に付ける小さな印 */
function lotNote(twist: TwistKind, i: number): string {
  if (twist === "centerpiece" && i === 0) return `<em class="lot-note">目玉(2点)</em>`;
  if (twist === "allPay" && i === 2) return `<em class="lot-note">全員払い</em>`;
  return "";
}

/** 段階が変わったときだけ舞台を動かす(準備状態の再通知では動かさない) */
function syncStage(room: Room) {
  const ph = room.phase;
  const key = `${ph.kind}:${"round" in ph ? ph.round : ""}`;
  if (key === state.lastStageKey) return;
  state.lastStageKey = key;
  if (ph.kind === "bidding") {
    state.draft = ph.lots.map(() => 0);
    stage?.showLots(ph.lots);
  }
  else if (ph.kind === "reveal") stage?.showReveal(ph.lots, ph.result.winners.map((w) => w !== null && w !== BANTO_ID));
  else stage?.clear();
}

/** 奥のひな壇の人と身ぶり。位置は動かさず、公開されている状態だけを見せる(入札額などの秘密は使わない) */
function syncAvatars(room: Room) {
  if (!stage) return;
  const ph = room.phase;
  const people: Person[] = room.players.map((p, i) => ({ id: p.id, name: p.name, seat: i, connected: p.connected, isMe: p.id === state.playerId }));
  if (room.players.length === 2 && ph.kind !== "lobby") people.push({ id: BANTO_ID, name: "番頭", seat: -1, connected: true, isMe: false });
  stage.setPeople(people);
  const moods: Record<string, Mood> = {};
  if (ph.kind === "bidding") for (const id of room.sealedIds) moods[id] = "sealed";
  else if (ph.kind === "reveal") {
    for (const p of people) moods[p.id] = ph.result.winners.includes(p.id) ? "won" : "lost";
  } else if (ph.kind === "finale" && state.finale?.scores[0]) moods[state.finale.scores[0].playerId] = "champion";
  stage.setMoods(moods);
}

function render() {
  if (state.screen === "title") renderTitle();
  else renderRoom();
}

// 入力中の値を消さないよう、残り時間は数字だけ書き換える
setInterval(() => {
  for (const el of ui.querySelectorAll<HTMLElement>(".timer")) el.textContent = `${secondsLeft(Number(el.dataset.ends))}秒`;
}, 250);

render();
