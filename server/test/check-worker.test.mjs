import { afterEach, expect, it, vi } from "vitest";
import { checkHealth, deployment } from "../scripts/check-worker.mjs";

const name = "midnight-auction";
const url = "https://midnight-auction.example.workers.dev";
const version = "new-version";
const record = { type: "deploy", worker_name: name, targets: [url], version_id: version };
const healthy = { ok: true, name, version };

afterEach(() => vi.unstubAllGlobals());

it("Wrangler の出力から公開先とバージョンを取得する", () => {
  const output = [{ type: "other" }, record].map((r) => JSON.stringify(r)).join("\n");
  expect(deployment(output)).toEqual({ url, version });
});

it.each([{}, { ...record, targets: [] }, { ...record, version_id: "" }, { ...record, worker_name: "other" }])(
  "公開結果が不完全なら確認を始めない %j", (entry) => {
    expect(() => deployment(JSON.stringify(entry))).toThrow();
  },
);

it("公開した Worker と同じ版の応答を確認する", async () => {
  const request = vi.fn().mockResolvedValue(Response.json(healthy));
  vi.stubGlobal("fetch", request);
  await checkHealth({ url, version });
  expect(request).toHaveBeenCalledWith(`${url}/health`, expect.objectContaining({ redirect: "error" }));
});

it.each([
  [503, healthy],
  [200, { ...healthy, ok: false }],
  [200, { ...healthy, name: "other" }],
  [200, { ...healthy, version: "old-version" }],
  [200, { ok: true, name }],
])("異常な応答や古い版は失敗にする HTTP %i %j", async (status, body) => {
  vi.stubGlobal("fetch", async () => Response.json(body, { status }));
  await expect(checkHealth({ url, version })).rejects.toThrow();
});
