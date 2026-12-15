// 1人モード: 人間1人と CPU の古物商で1部屋を作る。中継サーバーを使わず、クライアントの手元で Game を動かす。
// 通信の代わりに、Game が送るメッセージを人間(onHuman)と各 CPU に配る。
import type { ClientMsg, ServerMsg } from "../../../shared/src/protocol";
import { CpuAgent, CPU_LEVEL_LABEL, type CpuLevel } from "./cpu";
import { Game, DEFAULT_RULES, type GameIO, type Rules } from "./game";
import type { Rng } from "./rng";

export interface SoloOptions {
  humanName: string;
  cpus: CpuLevel[]; // 1〜3人
  onHuman: (msg: ServerMsg) => void;
  now: () => number;
  setTimer: (ms: number, fn: () => void) => () => void;
  rng: Rng;
  newId: () => string;
  rules?: Rules;
}

const CPU_NAMES = ["ミラ", "グスタフ", "オルガ"];

export interface SoloGame {
  humanId: string;
  send(msg: ClientMsg): void;
  stop(): void;
}

export function startSolo(o: SoloOptions): SoloGame {
  const agents = new Map<string, CpuAgent>();
  const timers: (() => void)[] = [];
  let humanId = "";
  let stopped = false;
  const later = (ms: number, fn: () => void) => {
    timers.push(o.setTimer(ms, () => !stopped && fn()));
  };
  const io: GameIO = {
    // 受け手の処理の中でさらに送ることがあるので、配るのは次の番にする(順序は保つ)
    send: (pid, msg) => later(0, () => (pid === humanId ? o.onHuman(msg) : agents.get(pid)?.onMessage(msg))),
    now: o.now,
    setTimer: (ms, fn) => {
      const cancel = o.setTimer(ms, () => !stopped && fn());
      timers.push(cancel);
      return cancel;
    },
    rng: o.rng,
    newId: o.newId,
  };
  const game = new Game("SOLO", io, o.rules ?? DEFAULT_RULES);
  humanId = game.join(o.humanName) as string;
  o.cpus.slice(0, 3).forEach((level, i) => {
    const id = game.join(`${CPU_NAMES[i]}(${CPU_LEVEL_LABEL[level]})`) as string;
    agents.set(id, new CpuAgent(id, level, (msg) => game.handle(id, msg), later, o.rng));
  });
  game.resendState(humanId);
  return {
    humanId,
    send: (msg) => game.handle(humanId, msg),
    stop: () => {
      stopped = true;
      timers.forEach((c) => c());
    },
  };
}
