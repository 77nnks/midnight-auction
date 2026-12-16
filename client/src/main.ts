// 画面の切り替えと各画面。操作はすべて DOM、3D の舞台(stage.ts)は後ろで見せるだけ。
import "./style.css";
import { ABILITY_INFO, ABILITY_KINDS, BANTO_ID, ITEM_KINDS, ITEM_LABEL, TWIST_INFO, type TwistKind, type ClientMsg, type Commission, type FinaleResult, type ItemKind, type Order, type ServerMsg } from "../../shared/src/protocol";
import { APP_BUILD, Connection, createRoom, forgetLastRoom, getServerUrl, lastRoom, prepareRejoin, setServerUrl } from "./net";
import { getQuality, setQuality, type Quality } from "./prefs";
import { createStage, type Mood, type Person } from "./stage";
import { HOWTO, TWIST_SHORT, howToCard, markHowToSeen, needsHowTo, pagerHtml, type HowToKind } from "./howto";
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
  showHelp: false,
  titleView: "menu" as "menu" | "online" | "solo" | "guide", // タイトルの中のどの画面か
  phaseShownAt: 0, // 段階が変わった時刻(登場の動きは変わった直後の描画だけで出す)
  pages: {} as Record<string, number>, // ページ送りの画面ごとの今のページ
  // 入札の入力中の値(ほかの人が封をして画面が描き直されても消えないように)。pick は選んだ品の位置
  pick: null as number | null,
  amount: 1,
};

const app = document.getElementById("app")!;
app.innerHTML = `<div class="stage-wrap"></div><div class="ui"></div>`;
const stageWrap = app.querySelector<HTMLElement>(".stage-wrap")!;
const ui = app.querySelector<HTMLElement>(".ui")!;
const stage = createStage(stageWrap);

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** 品のアイコン(ChatGPTで作った絵。読み込めないときは名前だけ見える) */
function icon(kind: ItemKind, cls = "icon"): string {
  return `<img class="${cls}" src="/icons/${kind}.png" alt="" draggable="false">`;
}

/** 画面用の小さな記号(金貨・封・ルーペ・注文書) */
function uiIcon(name: "coin" | "seal" | "loupe" | "scroll"): string {
  return `<img class="ui-icon" src="/icons/ui-${name}.png" alt="" draggable="false">`;
}

/** 自分の落札品のうち真作だけを種類ごとに数える(贋作は注文書に使えない) */
function myRealCounts(): Record<ItemKind, number> {
  const me = state.room?.players.find((p) => p.id === state.playerId);
  const c = Object.fromEntries(ITEM_KINDS.map((k) => [k, 0])) as Record<ItemKind, number>;
  me?.items.forEach((k, i) => {
    if (!state.secret?.fakeItems[i]) c[k]++;
  });
  return c;
}

/**
 * 注文書ごとのそろい具合。重なる品は先の注文書から順に割り当てる(手持ちを注文書ごとに使い回さない)。
 * 得点の計算は結末でいちばん得な組み合わせを選ぶので、ここは目安の見せ方。
 */
function orderProgress(): { order: Order; parts: { k: ItemKind; n: number; got: number }[] }[] {
  const left = myRealCounts();
  return state.orders.map((order) => ({
    order,
    parts: (Object.entries(order.needs) as [ItemKind, number][]).map(([k, n]) => {
      const got = Math.min(n, left[k]);
      left[k] -= got;
      return { k, n, got };
    }),
  }));
}

/** 注文書を仕上げるのにまだ足りない種類(入札中の品に「注文書に必要」と出すため) */
function stillNeeded(): Set<ItemKind> {
  const out = new Set<ItemKind>();
  for (const { parts } of orderProgress()) for (const x of parts) if (x.got < x.n) out.add(x.k);
  return out;
}

function needsText(o: Order): string {
  return (Object.entries(o.needs) as [ItemKind, number][]).map(([k, n]) => `${ITEM_LABEL[k]}×${n}`).join("、");
}

function secondsLeft(endsAt: number): number {
  return Math.max(0, Math.ceil((endsAt - (Date.now() + state.clockOffset)) / 1000));
}

function nameOf(id: string): string {
  if (id === BANTO_ID) return "番頭";
  return state.room?.players.find((p) => p.id === id)?.name ?? "?";
}

// --- タイトル ---

/** 名前のサイコロ用の古物商らしい名前 */
const RANDOM_NAMES = ["月影屋", "黒猫堂", "銀の鍵", "夜鳴き屋", "古時計", "灯り屋", "紅玉堂", "霧の番頭", "金の秤", "宵宮屋", "鴉の目", "古地図屋"];

const LEVEL_NOTE: Record<CpuLevel, string> = { novice: "のんびり競る", dealer: "注文書をねらう", expert: "読み合い上手" };

function titleSide(): string {
  const v = state.titleView;
  const lr = lastRoom();
  if (v === "online") {
    return `<div class="title-menu">
      <p class="lead">友達と同じ部屋に入って競ります。通話しながらがおすすめ。</p>
      <img class="menu-art" src="/art/online.png" alt="" onerror="this.remove()">
      <button class="create primary big">部屋を作る<small>コードを友達に送る</small></button>
      <div class="join-row"><input class="code" maxlength="4" placeholder="コード4文字"><button class="join">参加する</button></div>
      <details class="server-box"><summary>サーバー設定</summary><div class="row"><input class="server-url" value="${esc(getServerUrl())}"><button class="server-save">保存</button></div></details>
      <button class="to-menu back">← もどる</button>
    </div>`;
  }
  if (v === "solo") {
    const p = soloPrefs();
    return `<div class="title-menu">
      <p class="lead">CPUのライバルと競ります。まずはここで練習を。</p>
      <h3>ライバルの強さ</h3>
      <div class="level-picks">${(Object.keys(CPU_LEVEL_LABEL) as CpuLevel[])
        .map((l) => `<button class="level-pick${p.level === l ? " on" : ""}" data-level="${l}"><img src="/art/cpu-${l}.png" alt="" onerror="this.remove()"><b>${CPU_LEVEL_LABEL[l]}</b><small>${LEVEL_NOTE[l]}</small></button>`)
        .join("")}</div>
      <h3>ライバルの人数</h3>
      <div class="count-picks">${[1, 2, 3].map((n) => `<button class="count-pick${p.count === n ? " on" : ""}" data-count="${n}">${n}人</button>`).join("")}</div>
      <button class="solo-start primary big">競りをはじめる</button>
      <button class="to-menu back">← もどる</button>
    </div>`;
  }
  return `<div class="title-menu">
    ${lr ? `<button class="resume primary big">続きに戻る<small>部屋 ${esc(lr.code)}</small></button>` : ""}
    <button class="to-guide big">はじめての方へ<small>1分でわかる遊び方</small></button>
    <button class="to-online${lr ? "" : " primary"} big">みんなで遊ぶ<small>オンライン ・ 2〜4人</small></button>
    <button class="to-solo big">1人で遊ぶ<small>CPUと対戦 ・ 練習に</small></button>
    <div class="title-items"><span>今夜の品</span>${ITEM_KINDS.map((k) => icon(k)).join("")}</div>
  </div>`;
}

const GUIDE: { img: string; title: string; text: string }[] = [
  { img: "/art/step-orders.jpg", title: "注文書の品を集める", text: "自分だけの注文書が2枚。書かれた品をそろえると大きな点になる。" },
  { img: "/art/step-bid.jpg", title: "1品選んで金貨を伏せる", text: "毎回3品が出る。ほしい1品を選び、金貨を伏せて封をする。" },
  { img: "/art/step-reveal.jpg", title: "一斉に公開", text: "選んだ人が1人なら言い値で買える。かぶったら高いほうが落札。負けた人は払わず、落札者の金貨を分けてもらえる。" },
  { img: "/art/fake.png", title: "贋作に気をつける", text: "各種類に1点ずつ贋作がまじる。鑑定(1試合3回)で自分だけ真贋がわかる。" },
  { img: "/icons/ui-scroll.png", title: "8回で決着", text: "そろった注文書・余った品・残った金貨の合計で、いちばん点の高い人の勝ち。" },
];

function renderGuide() {
  ui.innerHTML = `
    <div class="panel title guide">
      <div class="phase-head"><h2>はじめての方へ</h2><button class="to-menu back">← もどる</button></div>
      <ol class="guide-cards">${GUIDE.map((g, i) => `<li><span class="guide-no">${i + 1}</span><img src="${g.img}" alt=""><b>${g.title}</b><p>${g.text}</p></li>`).join("")}</ol>
      <div class="guide-foot"><button class="guide-solo primary big">1人で練習してみる</button><button class="guide-online">みんなで遊ぶへ</button></div>
    </div>`;
}

function renderTitle() {
  if (state.titleView === "guide") {
    renderGuide();
    bindTitleNav();
    return;
  }
  const q = getQuality();
  ui.innerHTML = `
    <div class="panel title">
      <div class="title-hero">
        <img class="title-bg" src="/art/title.jpg" alt="">
        <div class="title-words">
          <p class="title-en">MIDNIGHT AUCTION</p>
          <h1>闇の競り市</h1>
          <p class="sub">伏せて競る、読み合いの競り市</p>
          <p class="title-tags"><span>2〜4人</span><span>約10分</span><span>1人でも</span></p>
        </div>
      </div>
      <div class="title-side">
        <label class="name-row"><span>あなたの名前</span><span class="row"><input class="name" maxlength="12" value="${esc(localStorage.getItem("ma.name") ?? "")}" placeholder="古物商"><button class="dice" title="名前をおまかせ">🎲</button></span></label>
        ${state.error ? `<p class="error">${esc(state.error)}</p>` : ""}
        ${titleSide()}
        <div class="title-foot"><label>画質 <select class="quality"><option value="high"${q === "high" ? " selected" : ""}>高</option><option value="low"${q === "low" ? " selected" : ""}>低(軽い)</option></select></label><span class="build">版 ${esc(APP_BUILD)}</span></div>
        ${stage ? "" : `<p class="note">この環境では3D表示が使えないため、画面だけで遊びます。</p>`}
      </div>
    </div>`;
  bindTitleNav();
  const nameInput = ui.querySelector<HTMLInputElement>(".name")!;
  const name = () => {
    localStorage.setItem("ma.name", nameInput.value.trim());
    return nameInput.value.trim() || "古物商";
  };
  nameInput.addEventListener("change", name);
  ui.querySelector(".dice")!.addEventListener("click", () => {
    const others = RANDOM_NAMES.filter((n) => n !== nameInput.value);
    nameInput.value = others[Math.floor(Math.random() * others.length)];
    name();
  });
  ui.querySelector(".resume")?.addEventListener("click", () => {
    const lr = lastRoom();
    if (!lr) return render();
    prepareRejoin(lr.code, lr.playerId);
    enterRoom(lr.code, name());
  });
  ui.querySelector(".create")?.addEventListener("click", async () => {
    try {
      const code = await createRoom();
      enterRoom(code, name());
    } catch (e) {
      state.error = (e as Error).message;
      render();
    }
  });
  const join = () => {
    const code = ui.querySelector<HTMLInputElement>(".code")!.value.trim().toUpperCase();
    if (/^[A-Z]{4}$/.test(code)) enterRoom(code, name());
    else {
      state.error = "部屋コードは英字4文字です";
      render();
    }
  };
  ui.querySelector(".join")?.addEventListener("click", join);
  ui.querySelector(".code")?.addEventListener("keydown", (ev) => {
    if ((ev as KeyboardEvent).key === "Enter") join();
  });
  ui.querySelector(".server-save")?.addEventListener("click", () => {
    setServerUrl(ui.querySelector<HTMLInputElement>(".server-url")!.value.trim());
    render();
  });
  ui.querySelectorAll<HTMLButtonElement>(".level-pick").forEach((b) =>
    b.addEventListener("click", () => {
      saveSoloPrefs({ ...soloPrefs(), level: b.dataset.level as CpuLevel });
      render();
    }),
  );
  ui.querySelectorAll<HTMLButtonElement>(".count-pick").forEach((b) =>
    b.addEventListener("click", () => {
      saveSoloPrefs({ ...soloPrefs(), count: Number(b.dataset.count) });
      render();
    }),
  );
  ui.querySelector(".solo-start")?.addEventListener("click", () => {
    const { count, level } = soloPrefs();
    enterSolo(name(), Array<CpuLevel>(count).fill(level));
  });
  ui.querySelector<HTMLSelectElement>(".quality")!.addEventListener("change", (ev) => {
    const v = (ev.target as HTMLSelectElement).value as Quality;
    setQuality(v);
    stage?.setQuality(v);
  });
}

/** タイトルの中の画面切り替え(メニュー・みんなで・1人で・はじめての方へ) */
function bindTitleNav() {
  const go = (sel: string, view: typeof state.titleView) =>
    ui.querySelectorAll(sel).forEach((b) =>
      b.addEventListener("click", () => {
        state.titleView = view;
        state.error = "";
        render();
      }),
    );
  go(".to-menu", "menu");
  go(".to-guide", "guide");
  go(".to-online, .guide-online", "online");
  go(".to-solo, .guide-solo", "solo");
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

function saveSoloPrefs(p: { count: number; level: CpuLevel }) {
  localStorage.setItem("ma.solo", JSON.stringify(p));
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
  // 入れなかった・切れたときは、理由と一緒にコードを入れ直せる画面へ戻す
  state.titleView = state.error ? (state.code === "1人" ? "solo" : "online") : "menu";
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

/** 持ち物を種類ごとにまとめたアイコン(自分の贋作には印を付ける。贋作は本人にしか見えない) */
function itemChips(p: { id: string; items: ItemKind[] }): string {
  if (!p.items.length) return `<span class="items empty">まだ何も持っていません</span>`;
  const mine = p.id === state.playerId;
  const groups = new Map<string, { kind: ItemKind; fake: boolean; n: number }>();
  p.items.forEach((k, i) => {
    const fake = mine && !!state.secret?.fakeItems[i];
    const key = `${k}:${fake}`;
    const g = groups.get(key) ?? { kind: k, fake, n: 0 };
    g.n++;
    groups.set(key, g);
  });
  return `<span class="items">${[...groups.values()]
    .map(
      (g) =>
        `<span class="chip${g.fake ? " my-fake" : ""}" title="${ITEM_LABEL[g.kind]}${g.fake ? "(贋作。あなたにだけ見えています)" : ""}">${icon(g.kind)}${g.n > 1 ? `×${g.n}` : ""}${g.fake ? `<s>贋</s>` : ""}</span>`,
    )
    .join("")}</span>`;
}

function playersBar(room: Room): string {
  const ph = room.phase;
  return `<div class="players">${room.players
    .map((p) => {
      const sealed = room.sealedIds.includes(p.id);
      const ready = room.readyIds.includes(p.id);
      const status =
        ph.kind === "bidding"
          ? sealed
            ? `<span class="tag done">封をした</span>`
            : `<span class="tag wait">考え中</span>`
          : (ph.kind === "intro" || ph.kind === "reveal") && ready
            ? `<span class="tag done">OK</span>`
            : "";
      return `<div class="player${p.id === state.playerId ? " me" : ""}${p.connected ? "" : " off"}">
        <div class="player-head"><b>${p.isHost ? "👑 " : ""}${esc(p.name)}${p.id === state.playerId ? "(あなた)" : ""}</b>${p.ability ? `<span class="ability-chip" title="特技 ${ABILITY_INFO[p.ability].name}: ${ABILITY_INFO[p.ability].text}">${ABILITY_INFO[p.ability].icon}${ABILITY_INFO[p.ability].name}</span>` : ""}${status}</div>
        <div class="player-body"><span class="coins" title="持っている金貨">${uiIcon("coin")}${p.coins}</span>${p.hint ? `<span class="hint-chip" title="注文書の手がかり: ${ITEM_LABEL[p.hint]}を集めている(全員に公開)">ねらい${icon(p.hint)}</span>` : ""}${itemChips(p)}</div>
      </div>`;
    })
    .join("")}</div>`;
}

/** みんなの依頼書ごとの、自分のそろい具合(贋作も種類として数える) */
function commissionProgress(c: Commission): { k: ItemKind; got: boolean }[] {
  const me = state.room?.players.find((p) => p.id === state.playerId);
  const have = new Set(me?.items ?? []);
  return (Object.keys(c.needs) as ItemKind[]).map((k) => ({ k, got: have.has(k) }));
}

/** まだ誰も達成していない依頼書のうち、自分が持っていない種類(入札中の品に印を付けるため) */
function commissionNeeded(): Set<ItemKind> {
  const out = new Set<ItemKind>();
  for (const c of state.room?.commissions ?? []) if (!c.winners.length) for (const x of commissionProgress(c)) if (!x.got) out.add(x.k);
  return out;
}

function commissionsPanel(): string {
  const cs = state.room?.commissions ?? [];
  if (!cs.length) return "";
  const rows = cs.map((c) => {
    const parts = commissionProgress(c);
    const mine = c.winners.includes(state.playerId ?? "");
    const left = parts.filter((x) => !x.got).length;
    const st = c.winners.length
      ? mine
        ? "✔ あなたが達成!"
        : `${c.winners.map((id) => esc(nameOf(id))).join("、")}が達成`
      : `あと${left}種類 ・ 早い者勝ち`;
    return `<div class="commission${c.winners.length ? (mine ? " won" : " closed") : ""}">
      <div class="order-head"><b>${esc(c.name)}</b><span class="pts">+${c.points}点</span></div>
      <div class="order-needs">${parts.map((x) => `<span class="need${x.got ? " got" : ""}" title="${ITEM_LABEL[x.k]}">${icon(x.k)}</span>`).join("")}</div>
      <div class="order-state">${st}</div>
    </div>`;
  });
  return `<h3>${uiIcon("scroll")}みんなの依頼書 <small>👀全員に見える</small></h3>${rows.join("")}`;
}

/** 自分の注文書と、そろい具合。重なる品は先の注文書から順に割り当てて見せる(得点の計算は結末でいちばん得な組み合わせを選ぶ) */
function ordersPanel(): string {
  if (!state.orders.length) return "";
  const rows = orderProgress().map(({ order: o, parts }) => {
    const done = parts.every((x) => x.got >= x.n);
    const missing = parts.reduce((s, x) => s + (x.n - x.got), 0);
    return `<div class="order${done ? " complete" : ""}">
      <div class="order-head"><b>${esc(o.name)}</b><span class="pts">${o.points}点</span></div>
      <div class="order-needs">${parts
        .map((x) =>
          Array.from({ length: x.n }, (_, j) => `<span class="need${j < x.got ? " got" : ""}" title="${ITEM_LABEL[x.k]}">${icon(x.k)}</span>`).join(""),
        )
        .join("")}</div>
      <div class="order-state">${done ? "✔ そろった!" : `あと${missing}点`}</div>
    </div>`;
  });
  const myHint = state.room?.players.find((p) => p.id === state.playerId)?.hint;
  const myAbility = state.room?.players.find((p) => p.id === state.playerId)?.ability;
  return `<div class="my-orders">${commissionsPanel()}<h3>${uiIcon("scroll")}あなたの注文書 <small>🔒自分だけ</small></h3>${rows.join("")}
    ${myAbility ? `<p class="my-ability">${ABILITY_INFO[myAbility].icon}あなたの特技 <b>${ABILITY_INFO[myAbility].name}</b>: ${ABILITY_INFO[myAbility].text}</p>` : ""}
    ${myHint ? `<p class="my-hint">👀 みんなに見えている手がかり: ${icon(myHint)}${ITEM_LABEL[myHint]}</p>` : ""}
    <p class="score-hint" title="得点 = そろった注文書の点 + 達成した依頼書の点 + 余った品1つ1点 + 金貨3枚で1点">${uiIcon("scroll")}の点 + 余った品×1 + ${uiIcon("coin")}3枚=1点</p></div>`;
}

function twistBanner(twist: TwistKind): string {
  const t = TWIST_INFO[twist];
  return `<div class="twist twist-${twist}" title="${t.text}"><img class="twist-art" src="/art/twist-${twist}.jpg" alt=""><div><small>今夜の趣向</small><b>${t.name}</b><span>${TWIST_SHORT[twist]}</span></div></div>`;
}

/** 札を出すなら1枚だけ(同時にいくつも出すと読まれない) */
function firstHowTo(kinds: (HowToKind | null)[]): string {
  const k = kinds.find((x): x is HowToKind => !!x && needsHowTo(x));
  return k ? howToCard(k) : "";
}

function pager(key: string, pages: { label: string; body: string }[]): string {
  return pagerHtml(key, pages, state.pages[key] ?? 0);
}

function stepsHtml(): string {
  return `<ol class="steps">
    <li><img src="/art/step-orders.jpg" alt=""><b>① 注文書の品を集める</b></li>
    <li><img src="/art/step-bid.jpg" alt=""><b>② 3品から1つ選び、金貨を伏せる</b></li>
    <li><img src="/art/step-reveal.jpg" alt=""><b>③ 一斉公開。かぶったら高いほうが落札</b></li>
  </ol>`;
}

function rulePages(): { label: string; body: string }[] {
  const twists = (["centerpiece", "veiled", "patron", "grand"] as const).map(
    (k) => `<figure class="rule-card"><img src="${HOWTO[k].img}" alt=""><figcaption><b>${HOWTO[k].title}</b><span>${HOWTO[k].goal}</span></figcaption></figure>`,
  );
  return [
    { label: "流れ", body: `${stepsHtml()}<p class="page-note">負けたら払わず、落札者の金貨を山分け ・ 1人だけなら言い値で買える ・ 同額は流れる ・ 全8回、毎回 ${uiIcon("coin")}+2枚</p>` },
    {
      label: "得点",
      body: `<div class="score-rule">
        <div>${uiIcon("scroll")}<b>そろった注文書</b><span>書かれた点</span></div>
        <div>👀<b>達成した依頼書</b><span>+5〜8点</span></div>
        <div>👑<b>最後の大競り</b><span>+5点</span></div>
        <div><span class="icons">${icon("watch")}${icon("mask")}</span><b>余った品</b><span>1つ1点</span></div>
        <div>${uiIcon("coin")}<b>残った金貨</b><span>3枚で1点</span></div>
      </div>`,
    },
    {
      label: "依頼書",
      body: `<div class="rule-pair"><figure class="rule-card wide"><img src="/art/commission.jpg" alt=""><figcaption><b>みんなの依頼書</b><span>全員に見える3枚。書かれた種類を最初にそろえた人が +5〜8点</span></figcaption></figure>
        ${(state.room?.commissions ?? []).length ? `<div class="commission-list">${state.room!.commissions.map((c) => `<div class="commission"><div class="order-head"><b>${esc(c.name)}</b><span class="pts">+${c.points}点</span></div><div class="order-needs">${(Object.keys(c.needs) as ItemKind[]).map((k) => `<span class="need got">${icon(k)}</span>`).join("")}</div></div>`).join("")}</div>` : ""}</div>
        <p class="page-note">同じラウンドにそろえば全員もらえる ・ 贋作でも種類がそろえばよい ・ 品は手元に残る</p>`,
    },
    {
      label: "手がかり",
      body: `<div class="rule-pair"><figure class="rule-card"><img src="/art/step-orders.jpg" alt=""><figcaption><b>注文書の手がかり</b><span>各自の注文書の品が1種類だけ、全員に見える</span></figcaption></figure></div>
        <p class="page-note">上の名札の「ねらい」が手がかり ・ 相手の本命に競りかけるか、避けて安く買うか</p>`,
    },
    {
      label: "特技",
      body: `<div class="ability-list">${ABILITY_KINDS.map((k) => {
        const mine = state.room?.players.find((p) => p.id === state.playerId)?.ability === k;
        return `<div class="ability-card${mine ? " mine" : ""}"><span class="ability-icon">${ABILITY_INFO[k].icon}</span><b>${ABILITY_INFO[k].name}${mine ? "(あなた)" : ""}</b><span>${ABILITY_INFO[k].text}</span></div>`;
      }).join("")}</div>
        <p class="page-note">開幕で1人に1つずつ。だれが何の特技かは名札でわかる</p>`,
    },
    {
      label: "贋作",
      body: `<div class="rule-pair"><figure class="rule-card"><img src="/art/real.png" alt=""><figcaption><b>真作</b><span>点になる</span></figcaption></figure>
        <figure class="rule-card"><img src="/art/fake.png" alt=""><figcaption><b>贋作</b><span>0点。各種類に1点ずつ</span></figcaption></figure></div>
        <p class="page-note">${uiIcon("loupe")}「鑑定する」で真贋が自分にだけわかる(1試合3回)</p>`,
    },
    { label: "趣向", body: `<div class="rule-cards">${twists.join("")}</div><p class="page-note">2回目から、毎回1つ。その夜だけきまりが変わる。最終回は必ず大競り</p>` },
  ];
}

function helpOverlay(): string {
  return `<div class="help-overlay"><div class="panel help">
    <div class="phase-head"><h2>遊び方</h2><button class="help-close">閉じる</button></div>
    ${pager("help", rulePages())}
  </div></div>`;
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
      ${
        state.code === "1人"
          ? `<p class="solo-lobby">1人モード: CPUの古物商と競ります。${room.players.length === 2 ? "2人なので番頭(NPC)も入札に加わります。" : ""}</p>`
          : `<p>友達にこの部屋コードを伝えてください</p><div class="big-code">${esc(state.code)}</div>
      <p>2〜4人で遊べます(いま${room.players.length}人)。2人のときは番頭(NPC)も入札に加わります。</p>`
      }
      ${me?.isHost ? `<button class="start primary"${canStart ? "" : " disabled"}>競りを始める</button>${canStart ? "" : `<span class="hint">もう1人そろうと始められます</span>`}` : `<p>部屋主が始めるのを待っています</p>`}
    </div>`;
  } else if (ph.kind === "intro") {
    body = `<div class="panel intro">
      <div class="phase-head"><h2>開幕</h2><span class="timer" data-ends="${ph.endsAt}">${secondsLeft(ph.endsAt)}秒</span></div>
      ${pager("intro", rulePages())}
      <div class="actions"><button class="ready-btn primary"${room.readyIds.includes(state.playerId ?? "") ? " disabled" : ""}>準備OK</button><span class="hint">右上の「遊び方」でいつでも見直せます</span></div>
    </div>`;
  } else if (ph.kind === "bidding") {
    const sealed = room.sealedIds.includes(state.playerId ?? "");
    const needed = stillNeeded();
    const forCommission = commissionNeeded();
    const waiting = room.players.filter((p) => !room.sealedIds.includes(p.id)).length;
    const coins = me?.coins ?? 0;
    const pick = state.pick;
    const pickKind = pick === null ? undefined : ph.lots[pick];
    state.amount = Math.max(1, Math.min(coins, state.amount));
    body = `<div class="panel bidding">
      <div class="phase-head"><h2>第${ph.round}/${ph.totalRounds}ラウンド</h2><span class="timer big" data-ends="${ph.endsAt}">${secondsLeft(ph.endsAt)}秒</span></div>
      ${twistBanner(ph.twist)}
      ${firstHowTo(["bid", ph.twist === "quiet" ? null : ph.twist, "appraise"])}
      <p class="bid-goal"><b>① 欲しい品を1つ選ぶ</b><span>②</span><b>${uiIcon("coin")}金貨を決めて封</b></p>
      <div class="lots${ph.lots.length === 1 ? " single" : ""}">${ph.lots
        .map(
          (k, i) => `<div class="lot pickable${k ? "" : " veiled"}${k && needed.has(k) ? " needed" : ""}${pick === i ? " selected" : ""}${sealed ? " locked" : ""}" data-i="${i}" role="button" tabindex="0" aria-pressed="${pick === i}">
            <div class="lot-head">${k ? icon(k, "lot-icon") : `<span class="lot-icon veil">？</span>`}<span class="lot-name"><b>${k ? ITEM_LABEL[k] : "覆いの品"}</b><small>${k ? `山の残り ${room.deckLeft[k]}` : "中身は公開まで不明"}</small></span></div>
            <div class="badges">${k && needed.has(k) ? `<em class="need-badge">注文書に必要</em>` : ""}${k && forCommission.has(k) ? `<em class="need-badge commission-badge">依頼書に必要</em>` : ""}${k ? rivalBadge(room, k) : ""}${lotNote(ph.twist, i)}</div>
            ${appraiseControl(k, i, sealed)}
            ${pick === i ? `<span class="pick-mark">${sealed ? `${uiIcon("seal")}${state.amount}枚で封` : "✔ これにする"}</span>` : ""}
          </div>`,
        )
        .join("")}</div>
      <div class="bid-foot">
        <span class="appraisals-left" title="品を選んで鑑定すると、真作か贋作かが自分にだけわかります">${uiIcon("loupe")}鑑定 あと${state.secret?.appraisalsLeft ?? 0}回</span>
        ${
          sealed
            ? `<p class="sealed">${uiIcon("seal")}${pick === null ? "見送りました" : "封をしました"}。あと${waiting}人を待っています。</p>`
            : pick === null
              ? `<span class="pick-hint">↑ 品をクリックして選ぶ</span><button class="pass" type="button">今回は見送る</button>`
              : `<span class="bid-on">${pickKind ? icon(pickKind) : `<span class="mini-veil">？</span>`}に</span>
                 <div class="stepper"><button class="step minus" type="button" data-d="-1">−</button><input class="bid-input" type="number" min="1" max="${coins}" value="${state.amount}"><button class="step plus" type="button" data-d="1">＋</button></div>
                 <span class="sum">枚 <small>(持ち ${coins}枚)</small></span>
                 <button class="seal primary">封をする</button>`
        }
      </div>
      ${sealed ? "" : `<p class="bid-rule">かぶった品は高いほうが落札。負けた人は落札者の金貨を山分け。1人だけなら言い値で買える</p>`}
      ${state.bidError ? `<p class="error">${esc(state.bidError)}</p>` : ""}
    </div>`;
  } else if (ph.kind === "reveal") {
    const r = ph.result;
    const bidders = Object.keys(r.bids);
    const mine = state.playerId ?? "";
    const passedIds = bidders.filter((id) => r.bids[id].every((a) => a === 0));
    const gained = r.gained[mine] ?? [];
    // 自分の落札品は持ち物の末尾に足されている。真贋は本人にだけ届く
    const myItems = me?.items ?? [];
    const gotFake = gained.length > 0 && myItems.slice(myItems.length - gained.length).some((_, j) => state.secret?.fakeItems[myItems.length - gained.length + j]);
    const mySummary = [
      gained.length ? `<span class="gain">${gained.map((k) => icon(k)).join("")}を手に入れた</span>` : "",
      r.paid[mine] ? `<span class="pay">${uiIcon("coin")}−${r.paid[mine]}</span>` : "",
      r.refunds[mine] ? `<span class="bonus">値切り ${uiIcon("coin")}+${r.refunds[mine]}</span>` : "",
      r.shares[mine] ? `<span class="bonus">競り負けの分け前 ${uiIcon("coin")}+${r.shares[mine]}</span>` : "",
      r.bonus[mine] ? `<span class="bonus">祝儀 ${uiIcon("coin")}+${r.bonus[mine]}</span>` : "",
      gotFake ? `<span class="fake-note">…でも贋作だった</span>` : "",
    ].join("");
    body = `<div class="panel reveal">
      <div class="phase-head"><h2>第${ph.round}/${ph.totalRounds}ラウンド 公開</h2><span class="timer" data-ends="${ph.endsAt}">${secondsLeft(ph.endsAt)}秒</span></div>
      ${twistBanner(ph.twist)}
      ${firstHowTo([gotFake ? "fake" : null, r.tied.some(Boolean) ? "tie" : null])}
      <div class="lot-results${ph.lots.length === 1 ? " single" : ""}">${ph.lots
        .map((k, i) => {
          const w = r.winners[i];
          const cls = w === mine ? "mine" : w ? "sold" : "passed";
          // この品に札を出した人(高い順)。かぶった品だけが競りになったことが見てわかるように並べる
          const onLot = bidders.filter((id) => r.bids[id][i] > 0).sort((a, b) => r.bids[b][i] - r.bids[a][i]);
          const whoAppraised = bidders.filter((id) => r.appraisedBy[id]?.includes(i));
          return `<div class="lot-result ${cls}${onLot.length > 1 ? " contested" : ""}">
            <div class="lot-result-head">${icon(k, "lot-icon")}<img class="stamp" src="/art/${w ? "sold" : "passed"}.png" alt="">
              <div><b>${ITEM_LABEL[k]}</b>${lotNote(ph.twist, i)}<span>${w ? `${w === mine ? "あなた" : esc(nameOf(w))}が落札` : r.tied[i] ? "同額で流れた" : "札なし"}</span></div></div>
            <ul class="bidders">${
              onLot.length
                ? onLot
                    .map(
                      (id) =>
                        `<li class="${id === w ? "win" : "lose"}${id === mine ? " me" : ""}"><span>${id === mine ? "あなた" : esc(nameOf(id))}</span><b>${uiIcon("coin")}${r.bids[id][i]}</b></li>`,
                    )
                    .join("")
                : `<li class="none">だれも選ばなかった</li>`
            }</ul>
            ${whoAppraised.length ? `<small class="appraised-by">${uiIcon("loupe")}鑑定: ${whoAppraised.map((id) => (id === mine ? "あなた" : esc(nameOf(id)))).join("、")}</small>` : ""}
          </div>`;
        })
        .join("")}</div>
      ${room.commissions
        .filter((c) => c.round === ph.round)
        .map((c) => `<p class="commission-done">🎉 依頼書「${esc(c.name)}」を${c.winners.map((id) => (id === mine ? "あなた" : esc(nameOf(id)))).join("と")}が達成!<b>+${c.points}点</b></p>`)
        .join("")}
      <p class="my-result">${mySummary || (passedIds.includes(mine) ? "今回は見送りました" : "今回は競り負けました(金貨は払いません)")}</p>
      ${passedIds.length ? `<p class="passers">見送り: ${passedIds.map((id) => (id === mine ? "あなた" : esc(nameOf(id)))).join("、")}</p>` : ""}
      <div class="actions"><button class="ready-btn primary"${room.readyIds.includes(state.playerId ?? "") ? " disabled" : ""}>次へ</button></div>
    </div>`;
  } else if (ph.kind === "finale" && state.finale) {
    const scores = state.finale.scores;
    const top = Math.max(1, ...scores.map((s) => s.score));
    const rank = scores
      .map((s, i) => {
        const coinPts = Math.floor(s.coins / 3);
        const seg = (n: number, cls: string) => (n > 0 ? `<span class="seg ${cls}" style="width:${(n / top) * 100}%"></span>` : "");
        return `<div class="score-row${s.playerId === state.playerId ? " me" : ""}${i === 0 ? " first" : ""}">
          ${i === 0 ? `<span class="trophy">🏆</span>` : `<span class="rank-no">${i + 1}</span>`}
          <div class="score-main">
            <div class="score-head"><b>${esc(s.name)}${s.playerId === state.playerId ? "(あなた)" : ""}</b><b class="score">${s.score}点</b></div>
            <div class="score-bar">${seg(s.orderPoints, "orders")}${seg(s.commissionPoints, "commissions")}${seg(s.grandPoints, "grand")}${seg(s.abilityPoints, "ability")}${seg(s.leftoverItems, "items")}${seg(coinPts, "coins")}</div>
            <small class="breakdown"><i class="dot orders"></i>注文書 ${s.orderPoints} <i class="dot commissions"></i>依頼書 ${s.commissionPoints} ${s.grandPoints ? `<i class="dot grand"></i>大競り ${s.grandPoints} ` : ""}${s.abilityPoints ? `<i class="dot ability"></i>特技 ${s.abilityPoints} ` : ""}<i class="dot items"></i>余った品 ${s.leftoverItems} <i class="dot coins"></i>金貨 ${coinPts}</small>
            <div class="fakes">贋作: ${s.fakes.length ? s.fakes.map((k) => icon(k)).join("") : "なし"}</div>
          </div>
        </div>`;
      })
      .join("");
    const answers = scores
      .map(
        (s) => `<div class="answer"><b>${esc(s.name)}</b>${s.orders
          .map(
            (o) =>
              `<div class="${s.completed.includes(o.id) ? "ok" : "ng"}">${s.completed.includes(o.id) ? "✔" : "✘"} ${esc(o.name)} <span class="needs">${(Object.entries(o.needs) as [ItemKind, number][])
                .map(([k, n]) => icon(k).repeat(n))
                .join("")}</span> ${o.points}点</div>`,
          )
          .join("")}</div>`,
      )
      .join("");
    body = `<div class="panel finale"><h2>結末</h2>
      ${pager("finale", [
        { label: "順位", body: rank },
        { label: "注文書の答え合わせ", body: `<div class="answers">${answers}</div>` },
      ])}
      ${me?.isHost ? `<div class="actions"><button class="rematch primary">もう一度(待合室へ)</button></div>` : ""}
    </div>`;
  }
  const side = ph.kind !== "lobby" && ph.kind !== "finale" ? ordersPanel() : "";
  const fresh = Date.now() - state.phaseShownAt < 300;
  ui.classList.toggle("fresh", fresh);
  ui.innerHTML = `<div class="top"><span class="room-name">${state.code === "1人" ? "1人モード" : `部屋 ${esc(state.code)}`}</span><span class="top-btns"><button class="help-btn">遊び方</button><button class="leave">退出</button></span></div>${playersBar(room)}<div class="main-area">${body}${side}</div>${state.showHelp ? helpOverlay() : ""}`;

  ui.querySelector(".leave")?.addEventListener("click", leaveRoom);
  bindHelp();
  bindPagers();
  ui.querySelector(".start")?.addEventListener("click", () => state.conn?.send({ t: "start" }));
  ui.querySelector(".ready-btn")?.addEventListener("click", () => state.conn?.send({ t: "ready" }));
  ui.querySelector(".rematch")?.addEventListener("click", () => state.conn?.send({ t: "rematch" }));
  bindBidding(room);
}

/** 入札の画面: 品を選ぶ、金貨の枚数、鑑定、封・見送り */
function bindBidding(room: Room) {
  const ph = room.phase;
  if (ph.kind !== "bidding") return;
  const coins = room.players.find((p) => p.id === state.playerId)?.coins ?? 0;
  const sealed = room.sealedIds.includes(state.playerId ?? "");
  const choose = (el: HTMLElement) => {
    if (sealed) return;
    const i = Number(el.dataset.i);
    state.pick = state.pick === i ? null : i;
    state.bidError = "";
    render();
    ui.querySelector<HTMLInputElement>(".bid-input")?.focus();
  };
  ui.querySelectorAll<HTMLElement>(".lot.pickable").forEach((el) => {
    el.addEventListener("click", (ev) => {
      if ((ev.target as HTMLElement).closest(".appraise")) return;
      choose(el);
    });
    el.addEventListener("keydown", (ev) => {
      if (ev.target !== el) return; // 中の「鑑定する」ボタンのキー操作は、そのボタンに任せる
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        choose(el);
      }
    });
  });
  const input = ui.querySelector<HTMLInputElement>(".bid-input");
  input?.addEventListener("input", () => {
    state.amount = Math.max(0, Math.floor(Number(input.value) || 0));
  });
  ui.querySelectorAll<HTMLButtonElement>(".step").forEach((b) =>
    b.addEventListener("click", () => {
      if (!input) return;
      const v = Math.max(1, Math.min(coins, (Number(input.value) || 0) + Number(b.dataset.d)));
      input.value = String(v);
      state.amount = v;
    }),
  );
  ui.querySelectorAll<HTMLButtonElement>(".appraise").forEach((b) =>
    b.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      b.disabled = true;
      state.conn?.send({ t: "appraise", round: ph.round, lot: Number(b.dataset.i) });
    }),
  );
  ui.querySelector(".seal")?.addEventListener("click", () => {
    if (state.pick === null) return;
    const amount = Math.floor(Number(input?.value) || 0);
    state.amount = amount;
    state.conn?.send({ t: "bid", round: ph.round, lot: state.pick, amount });
  });
  ui.querySelector(".pass")?.addEventListener("click", () => {
    state.pick = null;
    state.conn?.send({ t: "bid", round: ph.round, lot: null, amount: 0 });
  });
}

/** ページ送りの札・戻る/次へと、遊び方の札の「わかった」 */
function bindPagers() {
  ui.querySelectorAll<HTMLElement>(".pager").forEach((pg) =>
    pg.querySelectorAll<HTMLButtonElement>("[data-page]").forEach((b) =>
      b.addEventListener("click", () => {
        state.pages[pg.dataset.pager!] = Number(b.dataset.page);
        render();
      }),
    ),
  );
  ui.querySelectorAll<HTMLButtonElement>(".howto-ok").forEach((b) =>
    b.addEventListener("click", () => {
      markHowToSeen(b.dataset.howto as HowToKind);
      render();
    }),
  );
}

function bindHelp() {
  ui.querySelector(".help-btn")?.addEventListener("click", () => {
    state.showHelp = true;
    render();
  });
  ui.querySelector(".help-close")?.addEventListener("click", () => {
    state.showHelp = false;
    render();
  });
}

/** 入札中の品ごとの鑑定ボタン、または鑑定の結果 */
function appraiseControl(kind: ItemKind | null, i: number, sealed: boolean): string {
  const done = state.secret?.appraised.find((a) => a.lot === i);
  if (done) return `<span class="appraisal-result ${done.fake ? "fake" : "real"}">${done.fake ? "鑑定: 贋作(点にならない)" : "鑑定: 真作"}</span>`;
  if (!kind || sealed || (state.secret?.appraisalsLeft ?? 0) <= 0) return "";
  return `<button class="appraise" data-i="${i}" type="button">${uiIcon("loupe")}鑑定する</button>`;
}

/** ほかの人の注文書の手がかりと同じ品に「〇〇のねらい」と付ける(競りになりやすい) */
function rivalBadge(room: Room, k: ItemKind): string {
  const who = room.players.filter((p) => p.id !== state.playerId && p.hint === k);
  return who.length ? `<em class="rival-badge">${who.map((p) => esc(p.name)).join("・")}のねらい</em>` : "";
}

/** 趣向がかかる品に付ける小さな印 */
function lotNote(twist: TwistKind, i: number): string {
  if (twist === "centerpiece" && i === 0) return `<em class="lot-note">⭐ 目玉: 2点もらえる</em>`;
  if (twist === "veiled" && i === 2) return `<em class="lot-note">🎁 覆いの品</em>`;
  if (twist === "grand") return `<em class="lot-note">👑 大競り: 落札で+5点</em>`;
  return "";
}

/** 段階が変わったときだけ舞台を動かす(準備状態の再通知では動かさない) */
function syncStage(room: Room) {
  const ph = room.phase;
  const key = `${ph.kind}:${"round" in ph ? ph.round : ""}`;
  if (key === state.lastStageKey) return;
  state.lastStageKey = key;
  state.phaseShownAt = Date.now();
  if (ph.kind === "bidding") {
    state.pick = null;
    state.amount = 1;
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
