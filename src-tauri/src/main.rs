#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use fretmaster::AppState;
use tauri::Manager;

fn main() {
    #[cfg(target_os = "windows")]
    {
        std::env::set_var("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF0B0F14");
    }
    env_logger::init();
    
    tauri::Builder::default()
        // 🚨 单实例插件必须**第一个**注册（Tauri 文档要求：它要在其它插件初始化前
        //    判断「已有实例在跑」并立即退出）。2026-10-31 审计第 10 项。
        //
        // 为什么非要有它：双击两次图标是 Windows 上的常规操作，而两个实例会
        //   ① 各自持有音频采集（后启动的那个把设备抢走，前一个的音高从此冻结）；
        //   ② 争同一个 SQLite —— 即使加了 busy_timeout，两次落库也会互相等/超时，
        //      用户看到的是「这条记录没了」。
        // 第二实例的行为不是报错弹窗，而是把已有窗口提到前台（用户预期就是「打开它」）。
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AppState::default())
        .setup(|app| {
            #[cfg(target_os = "windows")]
            {
                use tauri::webview::Color;
                
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_background_color(Some(Color(11, 15, 20, 255)));
                }
            }

            // 🚨 设备热插拔监控**常驻启动**（2026-10-11）。
            //
            // 此前只在 `WindowsAudioSettings` 挂载时懒启动，而该组件挂在 Radix
            // `SheetContent` 下、抽屉一关子树即卸载 ⇒ 其 cleanup 会把监控停掉，
            // 于是「关掉设置后插拔声卡」永远不触发任何事件。
            // 设备接入/移除属于系统级事件，不该依赖某个 UI 组件是否打开，
            // 所以在进程启动时就起（`ensure_device_monitor` 标记为 resident，
            // 前端后续的 stop 请求会被忽略）。
            {
                use tauri::Manager as _;
                let state = app.state::<AppState>();
                let monitor = state.inner().device_monitor.clone();
                let handle = app.handle().clone();
                // 锁只在这一小段持有（`start_resident` 内部仅 spawn 线程后立即返回，
                // 不会阻塞 UI 线程等待设备枚举）。
                monitor.lock().start_resident(handle, 1500);
                log::info!("Device monitor started resident at startup (interval 1500ms)");
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Audio commands
            fretmaster::commands::get_audio_devices,
            fretmaster::commands::get_default_audio_device,
            fretmaster::commands::start_audio_capture,
            fretmaster::commands::start_audio_capture_with_sample_rate,
            fretmaster::commands::start_audio_capture_with_backend,
            fretmaster::commands::stop_audio_capture,
            fretmaster::commands::is_capturing,
            fretmaster::commands::detect_pitch,
            fretmaster::commands::get_sample_rate,
            fretmaster::commands::set_sample_rate,
            fretmaster::commands::get_supported_sample_rates,
            fretmaster::commands::get_buffer_size,
            fretmaster::commands::clear_buffer,
            fretmaster::commands::set_pitch_threshold,
            fretmaster::commands::set_analysis_window,
            fretmaster::commands::get_audio_level,
            fretmaster::commands::set_gain,
            fretmaster::commands::get_gain,
            fretmaster::commands::calibrate,
            fretmaster::commands::set_calibration_offset,
            fretmaster::commands::get_calibration_offset,
            fretmaster::commands::get_latency_ms,
            fretmaster::commands::get_buffer_frame_size,
            fretmaster::commands::set_preprocessor_config,
            fretmaster::commands::get_noise_estimate,
            fretmaster::commands::reset_preprocessor,
            // 新增音频命令
            fretmaster::commands::get_audio_status,
            fretmaster::commands::set_buffer_size,
            fretmaster::commands::set_noise_suppression,
            fretmaster::commands::set_audio_filters,
            // Device monitor commands
            fretmaster::commands::start_device_monitor,
            fretmaster::commands::ensure_device_monitor,
            fretmaster::commands::stop_device_monitor,
            fretmaster::commands::is_device_monitor_running,
            // Pitch stream commands
            fretmaster::commands::start_pitch_stream,
            fretmaster::commands::stop_pitch_stream,
            fretmaster::commands::is_pitch_stream_running,
            // AGC commands
            fretmaster::commands::set_agc_enabled,
            fretmaster::commands::is_agc_enabled,
            fretmaster::commands::get_agc_gain,
            // Database commands
            fretmaster::commands::save_practice_stats,
            fretmaster::commands::get_all_practice_stats,
            fretmaster::commands::get_recent_practice_stats,
            fretmaster::commands::get_practice_stats_summary,
            fretmaster::commands::get_stats_by_exercise_type,
            fretmaster::commands::delete_practice_stat,
            fretmaster::commands::clear_all_practice_stats,
            // Position stats commands
            fretmaster::commands::upsert_position_stats,
            fretmaster::commands::get_position_stats,
            fretmaster::commands::clear_position_stats,
            // Window commands
            fretmaster::commands::minimize_window,
            fretmaster::commands::maximize_window,
            fretmaster::commands::close_window,
            fretmaster::commands::is_window_maximized,
            fretmaster::commands::start_dragging,
            fretmaster::commands::set_fullscreen,
            fretmaster::commands::is_fullscreen,
            fretmaster::commands::set_true_fullscreen,
            fretmaster::commands::is_true_fullscreen,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
