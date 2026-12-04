// SPDX-License-Identifier: 0BSD
use crate::session::{presenter, session, ApiResult, Audience};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Serialize)]
pub(crate) struct OutputScreen {
    id: String,
    label: String,
}

fn monitor_id(monitor: &tauri::Monitor) -> String {
    format!(
        "{}@{},{}",
        monitor.name().map(String::as_str).unwrap_or(""),
        monitor.position().x,
        monitor.position().y
    )
}

#[tauri::command]
pub(crate) fn output_screens(window: WebviewWindow) -> ApiResult<Vec<OutputScreen>> {
    presenter(&window)?;
    let screens = window.available_monitors().map_err(|e| e.to_string())?;
    Ok(screens
        .iter()
        .enumerate()
        .map(|(index, monitor)| OutputScreen {
            id: monitor_id(monitor),
            label: format!(
                "{} · {} · {} × {}",
                index + 1,
                monitor.name().map(String::as_str).unwrap_or("Display"),
                monitor.size().width,
                monitor.size().height
            ),
        })
        .collect())
}

#[tauri::command]
pub(crate) fn move_audience(
    app: AppHandle,
    window: WebviewWindow,
    screen: Option<String>,
) -> ApiResult<()> {
    presenter(&window)?;
    if let Some(audience) = app.get_webview_window("audience") {
        place_audience(&window, &audience, screen.as_deref())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn audience_state(app: AppHandle) -> ApiResult<Audience> {
    Ok(session(&app)?.audience.clone())
}

#[tauri::command]
pub(crate) fn set_audience_page(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    page: usize,
    black: bool,
    split: bool,
) -> ApiResult<()> {
    presenter(&window)?;
    let next = {
        let mut state = session(&app)?;
        let deck = state
            .active
            .as_ref()
            .filter(|d| d.document.handle.id == id)
            .ok_or("The presentation is closed.")?;
        if page == 0 || page > deck.baseline.pages.len() {
            return Err("Invalid page number.".into());
        }
        state.audience = Audience {
            id: Some(id),
            page,
            black,
            split,
            revision: state.audience.revision + 1,
        };
        state.audience.clone()
    };
    app.emit_to("audience", "audience-state", next)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn open_audience(
    app: AppHandle,
    window: WebviewWindow,
    screen: Option<String>,
) -> ApiResult<()> {
    presenter(&window)?;
    if let Some(audience) = app.get_webview_window("audience") {
        return audience.show().map_err(|e| e.to_string());
    }
    let mut builder = WebviewWindowBuilder::new(
        &app,
        "audience",
        WebviewUrl::App("index.html?view=audience".into()),
    )
    .title("BeamerTrack · Presentation")
    .inner_size(960.0, 540.0)
    .background_color(tauri::webview::Color(0, 0, 0, 255))
    .visible(false)
    .disable_drag_drop_handler();
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone()).map_err(|e| e.to_string())?;
    }
    let audience = builder.build().map_err(|e| e.to_string())?;
    if let Err(e) = place_audience(&window, &audience, screen.as_deref()) {
        let _ = audience.destroy();
        return Err(e);
    }
    app.emit_to("main", "audience-open", true)
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "linux"))]
fn place_audience(
    main: &WebviewWindow,
    audience: &WebviewWindow,
    screen: Option<&str>,
) -> ApiResult<()> {
    let current = main.current_monitor().map_err(|e| e.to_string())?;
    let screens = main.available_monitors().map_err(|e| e.to_string())?;
    let target = screens
        .iter()
        .find(|m| screen == Some(monitor_id(m).as_str()))
        .or_else(|| {
            screens.iter().find(|m| {
                current
                    .as_ref()
                    .is_some_and(|c| c.position() != m.position())
            })
        });
    audience.set_fullscreen(false).map_err(|e| e.to_string())?;
    if let Some(target) = target {
        audience
            .set_position(*target.position())
            .map_err(|e| e.to_string())?;
        audience.set_fullscreen(true).map_err(|e| e.to_string())?;
    }
    audience.show().map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
fn place_audience(
    main: &WebviewWindow,
    audience: &WebviewWindow,
    screen: Option<&str>,
) -> ApiResult<()> {
    use gtk::prelude::{GtkWindowExt, WidgetExt};
    // Wayland compositors ignore absolute window positions. GTK accepts the
    // target monitor as part of the compositor's fullscreen request.
    let selected = match screen {
        Some(id) => main
            .available_monitors()
            .map_err(|e| e.to_string())?
            .iter()
            .position(|m| monitor_id(m) == id),
        None => None,
    };
    let main = main.clone();
    let target = audience.clone();
    audience
        .run_on_main_thread(move || {
            if let (Ok(presenter), Ok(audience)) = (main.gtk_window(), target.gtk_window()) {
                let display = presenter.display();
                let current = presenter
                    .window()
                    .and_then(|w| display.monitor_at_window(&w));
                let index = selected
                    .map(|i| i as i32)
                    .filter(|i| *i < display.n_monitors())
                    .or_else(|| {
                        (0..display.n_monitors()).find(|&i| {
                            display
                                .monitor(i)
                                .zip(current.as_ref())
                                .is_some_and(|(m, c)| &m != c)
                        })
                    });
                audience.unfullscreen();
                if let (Some(index), Some(screen)) = (index, WidgetExt::screen(&audience)) {
                    audience.fullscreen_on_monitor(&screen, index);
                }
            }
            let _ = target.show();
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn close_audience(app: AppHandle, window: WebviewWindow) -> ApiResult<()> {
    presenter(&window)?;
    if let Some(audience) = app.get_webview_window("audience") {
        audience.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}
