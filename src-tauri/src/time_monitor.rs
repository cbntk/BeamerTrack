// SPDX-License-Identifier: 0BSD
use crate::session::{presenter, ApiResult};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[tauri::command]
pub(crate) async fn toggle_time_monitor(
    app: AppHandle,
    window: WebviewWindow,
    close_only: Option<bool>,
) -> ApiResult<bool> {
    presenter(&window)?;
    if let Some(monitor) = app.get_webview_window("monitor") {
        monitor.close().map_err(|e| e.to_string())?;
        return Ok(false);
    }
    if close_only.unwrap_or(false) {
        return Ok(false);
    }
    let mut builder = WebviewWindowBuilder::new(
        &app,
        "monitor",
        WebviewUrl::App("index.html?view=monitor".into()),
    )
    .title("BeamerTrack · Time monitor")
    .inner_size(650.0, 220.0)
    .min_inner_size(470.0, 178.0)
    .always_on_top(true)
    .skip_taskbar(true)
    .disable_drag_drop_handler();
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone()).map_err(|e| e.to_string())?;
    }
    if let (Ok(Some(screen)), Ok(origin)) = (window.current_monitor(), window.outer_position()) {
        let scale = screen.scale_factor();
        let area = screen.work_area();
        let left = f64::from(area.position.x) / scale;
        let top = f64::from(area.position.y) / scale;
        let right = left + f64::from(area.size.width) / scale;
        let bottom = top + f64::from(area.size.height) / scale;
        let x = (f64::from(origin.x) / scale + 26.0).clamp(left, left.max(right - 650.0));
        let y = (f64::from(origin.y) / scale + 54.0).clamp(top, top.max(bottom - 250.0));
        builder = builder.position(x, y);
    }
    builder.build().map_err(|e| e.to_string())?;
    Ok(true)
}
