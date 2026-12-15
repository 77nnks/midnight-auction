// ゲームの中身はすべて TypeScript 側にあり、Rust 側はウィンドウを開くことと、自動更新の仕組みを載せるだけ
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
