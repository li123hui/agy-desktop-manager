#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agy_data;

use agy_data::{
    get_projects_and_sessions, get_session_transcript, is_valid_conversation_id, AppSettings,
    ProjectsResponse, TranscriptResponse,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};

fn settings_file_path(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let _ = fs::create_dir_all(&dir);
    dir.join("settings.json")
}

fn read_settings(app: &AppHandle) -> AppSettings {
    let path = settings_file_path(app);
    if let Ok(text) = fs::read_to_string(path) {
        if let Ok(parsed) = serde_json::from_str::<AppSettings>(&text) {
            return AppSettings {
                close_action: if parsed.close_action == "exit" {
                    "exit".to_string()
                } else {
                    "tray".to_string()
                },
            };
        }
    }
    AppSettings::default()
}

fn write_settings(app: &AppHandle, close_action: &str) -> Result<AppSettings, String> {
    let settings = AppSettings {
        close_action: if close_action == "exit" {
            "exit".to_string()
        } else {
            "tray".to_string()
        },
    };
    let path = settings_file_path(app);
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())?;
    Ok(settings)
}

fn assert_valid_dir(project_path: &str) -> Result<(), String> {
    let p = Path::new(project_path);
    if project_path.trim().is_empty() {
        return Err("项目路径不能为空".to_string());
    }
    if !p.exists() {
        return Err(format!("目录不存在: {project_path}"));
    }
    if !p.is_dir() {
        return Err(format!("路径不是文件夹: {project_path}"));
    }
    Ok(())
}

#[tauri::command]
fn get_projects(query: String) -> ProjectsResponse {
    get_projects_and_sessions(&query)
}

#[tauri::command]
fn get_transcript(id: String) -> Result<TranscriptResponse, String> {
    get_session_transcript(&id)
}

#[tauri::command]
fn get_settings(app: AppHandle) -> AppSettings {
    read_settings(&app)
}

#[tauri::command]
fn save_settings(app: AppHandle, close_action: String) -> Result<AppSettings, String> {
    write_settings(&app, &close_action)
}

#[tauri::command]
fn launch_continue(project_path: String, conversation_id: String) -> Result<(), String> {
    assert_valid_dir(&project_path)?;
    if !is_valid_conversation_id(&conversation_id) {
        return Err("无效的会话 ID".to_string());
    }
    let agy_cmd = format!("agy -r {conversation_id}");
    Command::new("wt.exe")
        .args(["-d", &project_path, "pwsh", "-NoExit", "-Command", &agy_cmd])
        .spawn()
        .map_err(|e| format!("无法启动 Windows Terminal: {e}"))?;
    Ok(())
}

#[tauri::command]
fn launch_new(project_path: String) -> Result<(), String> {
    assert_valid_dir(&project_path)?;
    Command::new("wt.exe")
        .args(["-d", &project_path, "pwsh", "-NoExit", "-Command", "agy"])
        .spawn()
        .map_err(|e| format!("无法启动 Windows Terminal: {e}"))?;
    Ok(())
}

#[tauri::command]
fn open_explorer(project_path: String) -> Result<(), String> {
    assert_valid_dir(&project_path)?;
    Command::new("explorer.exe")
        .arg(&project_path)
        .spawn()
        .map_err(|e| format!("无法打开资源管理器: {e}"))?;
    Ok(())
}

#[tauri::command]
fn window_minimize(window: tauri::WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::WebviewWindow) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
fn window_close_action(app: AppHandle, window: tauri::WebviewWindow) {
    let settings = read_settings(&app);
    if settings.close_action == "exit" {
        app.exit(0);
    } else {
        let _ = window.hide();
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_projects,
            get_transcript,
            get_settings,
            save_settings,
            launch_continue,
            launch_new,
            open_explorer,
            window_minimize,
            window_toggle_maximize,
            window_close_action,
        ])
        .setup(|app| {
            let show_i = MenuItem::with_id(app, "show", "打开主界面", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出（彻底关闭）", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Antigravity CLI 会话管理器")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let settings = read_settings(window.app_handle());
                if settings.close_action == "tray" {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    window.app_handle().exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
