#[cfg(not(debug_assertions))]
use tauri::Manager;

/// 翻譯記憶的本地檔
mod tm;

// 外掛（src/plugins/<名稱> 在才有，見 build.rs）
#[cfg(verso_ai)]
#[path = "plugins/ai/mod.rs"]
mod ai;
#[cfg(verso_cloud)]
#[path = "plugins/cloud/mod.rs"]
mod cloud;

/// 主程式的指令，加上這次編進來的外掛的指令
macro_rules! handlers {
    ($($extra:path),*) => { tauri::generate_handler![list_fonts, move_to_trash, install_kind, app_dir, open_url, open_search, hide_path, tm::tm_load, tm::tm_apply, tm::tm_hist, tm::tm_export, tm::tm_read $(, $extra)*] };
}

/// 列出電腦已安裝的字形（字體設定用），去掉重複並排序
#[tauri::command]
fn list_fonts() -> Vec<String> {
    let mut names = font_kit::source::SystemSource::new()
        .all_families()
        .unwrap_or_default();
    names.retain(|n| !n.trim().is_empty() && !n.starts_with('@'));
    names.sort_by_key(|n| n.to_lowercase());
    names.dedup();
    names
}

/// 把檔案或資料夾移到資源回收筒
#[tauri::command]
fn move_to_trash(path: String) -> Result<(), String> {
    trash::delete(&path).map_err(|e| e.to_string())
}

/// 這個 Verso 是安裝版還是攜帶版：安裝版的 exe 旁邊有解除安裝程式
#[tauri::command]
fn install_kind() -> String {
    let installed = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("uninstall.exe").exists()))
        .unwrap_or(false);
    if installed { "installed".into() } else { "portable".into() }
}

/// 主程式所在的資料夾（介面語言包放在這裡的 lang 資料夾）
#[tauri::command]
fn app_dir() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    exe.parent().map(|d| d.to_string_lossy().into_owned()).ok_or_else(|| "找不到主程式資料夾".into())
}

/// 可以打開的網址：只有這幾個，一字不差
const ALLOWED_URLS: &[&str] = &["https://github.com/HolySheepp/Verso/releases/latest"];

/// 用預設瀏覽器打開網址（攜帶版打開下載頁用）
#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    // 團隊檔案（Google 試算表）的連結也可以打開：只允許固定格式，ID 只能是英數字、底線、連字號
    let sheet = url.strip_prefix("https://docs.google.com/spreadsheets/d/").and_then(|x| x.strip_suffix("/edit"))
        .is_some_and(|id| id.len() >= 20 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'));
    if !sheet && !ALLOWED_URLS.contains(&url.as_str()) {
        return Err("不允許的網址".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// 快速搜尋：用預設瀏覽器打開 Google 搜尋（網址在這裡組，只會是 Google 搜尋）
#[tauri::command]
fn open_search(app: tauri::AppHandle, q: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let q: String = q.chars().take(2000).collect();
    let mut enc = String::new();
    for b in q.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => enc.push(*b as char),
            b' ' => enc.push('+'),
            _ => enc.push_str(&format!("%{:02X}", b)),
        }
    }
    app.opener().open_url(format!("https://www.google.com/search?q={}", enc), None::<&str>).map_err(|e| e.to_string())
}

/// 把資料夾設成隱藏（暫存復原資料夾用）
#[tauri::command]
fn hide_path(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("attrib")
            .args(["+h", &path])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // 只能開一個 Verso：再開一次時，把已開的視窗還原並帶到最上層。
    // 只限發布版：測試版（啟動Verso.bat，開發模式）跟發布版可以同時開
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(w) = app.webview_windows().values().next() {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }));
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(verso_ai)]
    let builder = builder.manage(ai::Ai::default());
    #[cfg(verso_cloud)]
    let builder = builder.manage(cloud::Cloud::default());
    #[cfg(all(verso_ai, verso_cloud))]
    let builder = builder.invoke_handler(handlers![ai::ai_server_start, ai::ai_reply, ai::ai_run, ai::ai_stop, ai::ai_read_text, cloud::cloud_login, cloud::cloud_builtin, cloud::cloud_status, cloud::cloud_logout, cloud::cloud_api]);
    #[cfg(all(verso_ai, not(verso_cloud)))]
    let builder = builder.invoke_handler(handlers![ai::ai_server_start, ai::ai_reply, ai::ai_run, ai::ai_stop, ai::ai_read_text]);
    #[cfg(all(not(verso_ai), verso_cloud))]
    let builder = builder.invoke_handler(handlers![cloud::cloud_login, cloud::cloud_builtin, cloud::cloud_status, cloud::cloud_logout, cloud::cloud_api]);
    #[cfg(all(not(verso_ai), not(verso_cloud)))]
    let builder = builder.invoke_handler(handlers![]);
    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
