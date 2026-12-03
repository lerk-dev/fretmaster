use tauri::{AppHandle, State};
use crate::audio::{AudioDeviceInfo, AudioLevelInfo, device, preprocessor};
use crate::audio::pipeline::AppState;

#[tauri::command]
pub async fn get_audio_devices() -> Result<Vec<AudioDeviceInfo>, String> {
    Ok(device::list_input_devices())
}

#[tauri::command]
pub async fn get_default_audio_device() -> Result<Option<AudioDeviceInfo>, String> {
    Ok(device::get_default_input_device())
}

#[tauri::command]
pub async fn start_audio_capture(
    state: State<'_, AppState>,
    device_name: Option<String>,
) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.start_capture(device_name, None)
}

#[tauri::command]
pub async fn start_audio_capture_with_sample_rate(
    state: State<'_, AppState>,
    device_name: Option<String>,
    sample_rate: Option<u32>,
) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.start_capture(device_name, sample_rate)
}

/// 按指定后端启动采集。
/// backend 取值：`wasapi_shared`（默认）| `wasapi_exclusive` | `asio`
#[tauri::command]
pub async fn start_audio_capture_with_backend(
    state: State<'_, AppState>,
    device_name: Option<String>,
    sample_rate: Option<u32>,
    backend: String,
) -> Result<(), String> {
    let backend = match backend.as_str() {
        "wasapi_shared" | "" => crate::audio::capture::AudioBackend::WasapiShared,
        "wasapi_exclusive" => crate::audio::capture::AudioBackend::WasapiExclusive,
        "asio" => crate::audio::capture::AudioBackend::Asio,
        other => return Err(format!("未知音频后端: {}", other)),
    };
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.start_capture_with_backend(device_name, sample_rate, backend)
}

#[tauri::command]
pub async fn stop_audio_capture(state: State<'_, AppState>) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.stop_capture();
    Ok(())
}

#[tauri::command]
pub async fn is_capturing(state: State<'_, AppState>) -> Result<bool, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.is_capturing())
}

/// 音高检测 —— **CPU 密集 + 长时间持锁**（YIN over 4096 samples，全程持有 pipeline 锁）。
///
/// 🚨 刻意不用 `async fn`：Tauri 的 async 命令跑在 **tokio worker** 上，而这里同步持锁跑
/// 完整 YIN，会把运行时 worker 占住 —— 前端 20Hz 轮询时其它命令（含窗口/设置类）都会被拖慢
/// （P3-15）。`#[tauri::command(async)]` + **同步** fn 的语义正好相反：把它丢到阻塞线程池执行，
/// 不占 tokio worker。前端 `invoke('detect_pitch')` 的调用方式完全不变。
#[tauri::command(async)]
pub fn detect_pitch(state: State<'_, AppState>) -> Result<Option<crate::audio::PitchResult>, String> {
    let mut pipeline = state.inner().pipeline.lock();
    Ok(pipeline.detect_pitch())
}

#[tauri::command]
pub async fn get_sample_rate(state: State<'_, AppState>) -> Result<u32, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_capture().get_sample_rate())
}

#[tauri::command]
pub async fn set_sample_rate(
    state: State<'_, AppState>,
    sample_rate: u32,
) -> Result<(), String> {
    const VALID_SAMPLE_RATES: [u32; 4] = [44100, 48000, 96000, 192000];
    if !VALID_SAMPLE_RATES.contains(&sample_rate) {
        return Err(format!("Invalid sample rate: {}. Valid rates: {:?}", sample_rate, VALID_SAMPLE_RATES));
    }
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.get_capture_mut().set_sample_rate(sample_rate).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_supported_sample_rates(state: State<'_, AppState>) -> Result<Vec<u32>, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_capture().get_supported_sample_rates())
}

#[tauri::command]
pub async fn get_buffer_size(state: State<'_, AppState>) -> Result<usize, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_capture().get_buffer_size())
}

#[tauri::command]
pub async fn clear_buffer(state: State<'_, AppState>) -> Result<(), String> {
    let pipeline = state.inner().pipeline.lock();
    pipeline.get_capture().clear_buffer();
    Ok(())
}

#[tauri::command]
pub async fn set_pitch_threshold(
    state: State<'_, AppState>,
    threshold: f32,
) -> Result<(), String> {
    if threshold.is_nan() || threshold.is_infinite() || threshold < 0.05 || threshold > 0.5 {
        return Err(format!("Invalid pitch threshold: {}. Must be between 0.05 and 0.5", threshold));
    }
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.get_detector_mut().set_threshold(threshold);
    Ok(())
}

/// 设置音高检测的分析窗（采样点数）。由前端按乐器下发，口径与 Web 端
/// `lib/pitch-detection.ts` 的 `resolveAnalysisWindowSize` 一致。
#[tauri::command]
pub async fn set_analysis_window(
    state: State<'_, AppState>,
    size: usize,
) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.set_analysis_window(size)
}

#[tauri::command]
pub async fn get_audio_level(state: State<'_, AppState>) -> Result<AudioLevelInfo, String> {
    let mut pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_audio_level())
}

#[tauri::command]
pub async fn set_gain(
    state: State<'_, AppState>,
    gain: f32,
) -> Result<(), String> {
    if gain.is_nan() || gain.is_infinite() || gain < 0.0 || gain > 10.0 {
        return Err(format!("Invalid gain: {}. Must be between 0.0 and 10.0", gain));
    }
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.get_capture_mut().set_gain(gain);
    Ok(())
}

#[tauri::command]
pub async fn get_gain(state: State<'_, AppState>) -> Result<f32, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_capture().get_gain())
}

#[tauri::command]
pub async fn calibrate(
    state: State<'_, AppState>,
    reference_frequency: f32,
    detected_frequency: f32,
) -> Result<f32, String> {
    if reference_frequency.is_nan() || reference_frequency.is_infinite() || reference_frequency <= 0.0 {
        return Err(format!("Invalid reference frequency: {}", reference_frequency));
    }
    if detected_frequency.is_nan() || detected_frequency.is_infinite() || detected_frequency <= 0.0 {
        return Err(format!("Invalid detected frequency: {}", detected_frequency));
    }
    let mut pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_capture_mut().calibrate(reference_frequency, detected_frequency))
}

#[tauri::command]
pub async fn set_calibration_offset(
    state: State<'_, AppState>,
    offset: f32,
) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.get_capture_mut().set_calibration_offset(offset);
    Ok(())
}

#[tauri::command]
pub async fn get_calibration_offset(state: State<'_, AppState>) -> Result<f32, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_capture().get_calibration_offset())
}

#[tauri::command]
pub async fn get_latency_ms(state: State<'_, AppState>) -> Result<f32, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_capture().get_latency_ms())
}

#[tauri::command]
pub async fn get_buffer_frame_size(state: State<'_, AppState>) -> Result<usize, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_capture().get_buffer_frame_size())
}

#[tauri::command]
pub async fn set_preprocessor_config(
    state: State<'_, AppState>,
    config: preprocessor::AudioPreprocessorConfig,
) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.get_preprocessor_mut().set_config(config);
    Ok(())
}

#[tauri::command]
pub async fn get_noise_estimate(state: State<'_, AppState>) -> Result<preprocessor::NoiseEstimate, String> {
    let mut pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_noise_estimate())
}

#[tauri::command]
pub async fn reset_preprocessor(state: State<'_, AppState>) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.get_preprocessor_mut().reset();
    Ok(())
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AudioStatus {
    pub is_capturing: bool,
    pub latency_ms: f32,
    pub buffer_size: usize,
    pub sample_rate: u32,
    /// 实际生效的后端：wasapi_shared / wasapi_exclusive / asio
    pub backend: String,
}

#[tauri::command]
pub async fn get_audio_status(state: State<'_, AppState>) -> Result<AudioStatus, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(AudioStatus {
        is_capturing: pipeline.is_capturing(),
        latency_ms: pipeline.get_capture().get_latency_ms(),
        // 「Buffer」状态字段语义 = 当前**配置的**缓冲帧数（用户设置 / 起流实际值）。
        // ⚠️ 别换回 get_buffer_size()：那返回的是环形缓冲的实时样本数（另一个量），
        // debug 面板显示「Buffer」时会给出与设置页无关的漂移值。
        buffer_size: pipeline.get_capture().get_buffer_frame_size(),
        sample_rate: pipeline.get_capture().get_sample_rate(),
        backend: pipeline.get_capture().get_backend().as_str().to_string(),
    })
}

#[tauri::command]
pub async fn set_buffer_size(
    state: State<'_, AppState>,
    size: usize,
) -> Result<(), String> {
    const VALID_BUFFER_SIZES: [usize; 5] = [256, 512, 1024, 2048, 4096];
    if !VALID_BUFFER_SIZES.contains(&size) {
        return Err(format!("Invalid buffer size: {}. Valid sizes: {:?}", size, VALID_BUFFER_SIZES));
    }
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.get_capture_mut().set_buffer_size(size).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_noise_suppression(
    state: State<'_, AppState>,
    level: f32,
) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.get_preprocessor_mut().set_noise_suppression_level(level);
    Ok(())
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct FilterConfig {
    pub high_pass: Option<bool>,
    pub low_pass: Option<bool>,
    pub notch50: Option<bool>,
    pub notch60: Option<bool>,
}

#[tauri::command]
pub async fn set_audio_filters(
    state: State<'_, AppState>,
    filters: FilterConfig,
) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    let pp = pipeline.get_preprocessor_mut();

    if let Some(enabled) = filters.high_pass {
        pp.set_high_pass_filter(enabled);
    }
    if let Some(enabled) = filters.low_pass {
        pp.set_low_pass_filter(enabled);
    }
    if let Some(enabled) = filters.notch50 {
        pp.set_notch_filter_50hz(enabled);
    }
    if let Some(enabled) = filters.notch60 {
        pp.set_notch_filter_60hz(enabled);
    }

    Ok(())
}

#[tauri::command]
pub async fn start_device_monitor(
    app: AppHandle,
    state: State<'_, AppState>,
    interval_ms: Option<u64>,
) -> Result<(), String> {
    let mut monitor = state.inner().device_monitor.lock();
    let interval = interval_ms.unwrap_or(1500);
    monitor.start(app, interval);
    log::info!("Device monitor started with interval {}ms", interval);
    Ok(())
}

/// 常驻启动设备监控（热插拔检测的唯一入口）。
///
/// 与 `start_device_monitor` 的区别：**不可被 `stop_device_monitor` 停掉**。
/// 由 `.setup()` 在进程启动时调用一次，使「插拔声卡」这类系统级事件
/// 不依赖任何 UI 组件是否挂载（2026-10-11：设置抽屉一关就漏报的根因）。
#[tauri::command]
pub async fn ensure_device_monitor(
    app: AppHandle,
    state: State<'_, AppState>,
    interval_ms: Option<u64>,
) -> Result<bool, String> {
    let mut monitor = state.inner().device_monitor.lock();
    let interval = interval_ms.unwrap_or(1500);
    let was_running = monitor.is_running();
    monitor.start_resident(app, interval);
    log::info!(
        "Device monitor ensured (resident), interval {}ms, already_running={}",
        interval,
        was_running
    );
    Ok(was_running)
}

#[tauri::command]
pub async fn stop_device_monitor(
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut monitor = state.inner().device_monitor.lock();
    monitor.stop();
    log::info!("Device monitor stopped");
    Ok(())
}

#[tauri::command]
pub async fn is_device_monitor_running(
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let monitor = state.inner().device_monitor.lock();
    Ok(monitor.is_running())
}

#[tauri::command]
pub async fn start_pitch_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    interval_ms: Option<u64>,
) -> Result<(), String> {
    let interval = interval_ms.unwrap_or(50);
    let pipeline = state.inner().pipeline.clone();
    // start 内部会先 stop+join 旧线程，因此 stop → start 的紧邻调用不会留下双检测线程。
    let mut stream = state.inner().pitch_stream.lock();
    stream.start(app, pipeline, interval);
    Ok(())
}

#[tauri::command]
pub async fn stop_pitch_stream(
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut stream = state.inner().pitch_stream.lock();
    stream.stop();
    Ok(())
}

#[tauri::command]
pub async fn is_pitch_stream_running(
    state: State<'_, AppState>,
) -> Result<bool, String> {
    Ok(state.inner().pitch_stream.lock().is_running())
}

#[tauri::command]
pub async fn set_agc_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    let mut pipeline = state.inner().pipeline.lock();
    pipeline.set_agc_enabled(enabled);
    Ok(())
}

#[tauri::command]
pub async fn is_agc_enabled(
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.is_agc_enabled())
}

#[tauri::command]
pub async fn get_agc_gain(
    state: State<'_, AppState>,
) -> Result<f32, String> {
    let pipeline = state.inner().pipeline.lock();
    Ok(pipeline.get_agc_gain())
}
