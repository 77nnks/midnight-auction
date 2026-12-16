// 遊び方の札と、情報の多い画面をページに分ける部品(kaito-masquerade の howto / pager の作りにならう)。
// 札は「その端末で初めて出会ったとき」だけ大きく出し、「わかった」で小さな帯に戻る。いつでも「遊び方」で見直せる。
// 絵は ChatGPT の画像生成で作ったもの(docs/CREDITS.md)。
import type { TwistKind } from "../../shared/src/protocol";

export type HowToKind = "bid" | "appraise" | "tie" | "fake" | Exclude<TwistKind, "quiet">;

export interface HowTo {
  title: string;
  img: string;
  goal: string; // ひとことで何か
  tip: string; // コツ
}

export const HOWTO: Record<HowToKind, HowTo> = {
  bid: {
    title: "1品を選んで、金貨を伏せる",
    img: "/art/step-bid.jpg",
    goal: "3品から欲しい品を1つだけ選び、出す金貨を決めて封をします。",
    tip: "かぶらなければ言い値で買える。人気の品は高く、穴場は安く。",
  },
  appraise: {
    title: "贋作と鑑定",
    img: "/art/fake.png",
    goal: "山には贋作が混ざっています。贋作は0点。",
    tip: "「鑑定する」で、その品の真贋が自分にだけわかります(1試合3回)。",
  },
  tie: {
    title: "同額は流れる",
    img: "/art/passed.png",
    goal: "最高額が同じだと、品は流れて誰も払いません。",
    tip: "同じ品を狙う人がいそうなら、1枚上乗せ。",
  },
  fake: {
    title: "贋作をつかんだ",
    img: "/art/fake.png",
    goal: "落札した品が贋作でした。点にはなりません。",
    tip: "贋作はあなたにしか見えません。結末まで黙っておけます。",
  },
  centerpiece: {
    title: "目玉の一品",
    img: "/art/twist-centerpiece.jpg",
    goal: "1品目を落札すると、同じ品がもう1点もらえます。",
    tip: "注文書に要る品なら、いつもより強気に。",
  },
  veiled: {
    title: "覆いの品",
    img: "/art/twist-veiled.jpg",
    goal: "3品目は公開まで中身がわかりません。",
    tip: "山の残りの数から、出そうな品を読みましょう。",
  },
  grand: {
    title: "最後の大競り",
    img: "/art/twist-grand.jpg",
    goal: "最終ラウンドは1品だけ。落札すると、結末で+5点。",
    tip: "残った金貨は3枚で1点。ここで使い切るか、残すか。",
  },
  patron: {
    title: "後援者の祝儀",
    img: "/art/twist-patron.jpg",
    goal: "何も落札しなかった人は、金貨+3枚。",
    tip: "「今回は見送る」で、次の夜に備えるのも手。",
  },
};

/** 今夜の趣向の帯に出す、ひとことの説明 */
export const TWIST_SHORT: Record<TwistKind, string> = {
  quiet: "特別なきまりなし",
  centerpiece: "1品目は2点もらえる",
  veiled: "3品目は公開まで秘密",
  patron: "何も取らなければ金貨+3",
  grand: "1品だけ。落札で+5点",
};

const SEEN_KEY = "ma.howtoSeen";

function seen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

/** この端末で、まだ見ていない札か */
export function needsHowTo(kind: HowToKind): boolean {
  return !seen().has(kind);
}

export function markHowToSeen(kind: HowToKind) {
  const s = seen();
  s.add(kind);
  localStorage.setItem(SEEN_KEY, JSON.stringify([...s]));
}

/** 遊び方の札(画面の中に出す。操作は止めない)。「わかった」で data-howto の札を閉じる */
export function howToCard(kind: HowToKind): string {
  const h = HOWTO[kind];
  return `<div class="howto" data-howto="${kind}">
    <img class="howto-img" src="${h.img}" alt="">
    <div class="howto-text"><span class="howto-en">HOW TO PLAY</span><b class="howto-title">${h.title}</b>
      <p class="howto-goal">${h.goal}</p><p class="howto-tip"><i>コツ</i>${h.tip}</p></div>
    <button class="howto-ok" type="button" data-howto="${kind}">わかった</button>
  </div>`;
}

export interface Page {
  label: string;
  body: string;
}

/** ページ送り。上に見出しの札、下に「戻る / 次へ」。key ごとに今のページを覚える */
export function pagerHtml(key: string, pages: Page[], cur: number): string {
  const i = Math.max(0, Math.min(cur, pages.length - 1));
  const next = pages[i + 1];
  return `<div class="pager" data-pager="${key}">
    <div class="pager-tabs">${pages
      .map((p, j) => `<button type="button" class="pager-tab${j === i ? " on" : ""}${j < i ? " seen" : ""}" data-page="${j}"><span class="pager-no">${j + 1}</span>${p.label}</button>`)
      .join("")}</div>
    <div class="pager-body page-in">${pages[i].body}</div>
    <div class="pager-nav">
      <button type="button" class="pager-prev" data-page="${i - 1}"${i === 0 ? ` style="visibility:hidden"` : ""}>◀ 戻る</button>
      ${next ? `<button type="button" class="pager-next" data-page="${i + 1}">次へ: ${next.label} ▶</button>` : ""}
    </div>
  </div>`;
}
