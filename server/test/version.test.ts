import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "../../shared/src/protocol";
import { checkProtocol } from "../src/game/version";

describe("通信の版の照合", () => {
  it("同じ版なら通す", () => {
    expect(checkProtocol(PROTOCOL_VERSION)).toBeNull();
  });
  it("版を送らない古いアプリには、アプリの更新を促す", () => {
    expect(checkProtocol(undefined)?.update).toBe("app");
    expect(checkProtocol("1")?.update).toBe("app");
  });
  it("古い版のアプリには、アプリの更新を促す", () => {
    expect(checkProtocol(PROTOCOL_VERSION - 1)?.update).toBe("app");
  });
  it("サーバーより新しいアプリには、サーバーの更新待ちを伝える", () => {
    expect(checkProtocol(PROTOCOL_VERSION + 1)?.update).toBe("server");
  });
});
