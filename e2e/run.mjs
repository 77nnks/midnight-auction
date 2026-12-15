// ブラウザ自動プレイをまとめて実行する。使い方: node e2e/run.mjs [navigation solo multiplayer]
// 画面の保存先は SHOTDIR(既定 e2e/out)。失敗すると終了コード1。
const all = ["navigation", "solo", "multiplayer"];
const names = process.argv.slice(2).length ? process.argv.slice(2) : all;
let failed = 0;
for (const name of names) {
  const t = Date.now();
  console.log(`▶ ${name}`);
  try {
    const mod = await import(`./${name}.mjs`);
    await mod.run();
    console.log(`○ ${name} (${Math.round((Date.now() - t) / 1000)}秒)`);
  } catch (e) {
    failed++;
    console.error(`✗ ${name}: ${e.stack || e}`);
  }
}
process.exit(failed ? 1 : 0);
