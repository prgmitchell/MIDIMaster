use crate::ws_bridge::get_wavelink_ws_port;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{
        client::IntoClientRequest, http::HeaderValue, protocol::WebSocketConfig, Message,
    },
};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WaveLinkSound {
    id: String,
    friendly_name: Option<String>,
}

#[derive(Deserialize)]
struct SoundLibrary {
    sounds: Vec<WaveLinkSound>,
}

#[derive(Deserialize)]
struct Response {
    id: Option<u64>,
    result: Option<SoundLibrary>,
}

/// getSounds embeds artwork for every pad. Read it on a short-lived local
/// connection so a large library cannot disconnect the live mixer, and only
/// send the two picker fields across the WebView bridge.
#[tauri::command]
pub async fn get_wavelink_sounds() -> Result<Vec<WaveLinkSound>, String> {
    #[cfg(feature = "perf-audit")]
    if crate::perf_audit::network_is_offline() {
        return Err("Network disabled by the local performance audit".into());
    }
    let port = get_wavelink_ws_port()?.ok_or("Wave Link is unavailable")?;
    tokio::time::timeout(Duration::from_secs(10), read_sounds(port))
        .await
        .map_err(|_| "Wave Link sound list timed out".to_string())?
}

async fn read_sounds(port: u16) -> Result<Vec<WaveLinkSound>, String> {
    let mut request = format!("ws://127.0.0.1:{port}")
        .into_client_request()
        .map_err(|e| e.to_string())?;
    request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("streamdeck://"));
    const MAX_LIBRARY_BYTES: usize = 64 * 1024 * 1024;
    let config = WebSocketConfig {
        max_message_size: Some(MAX_LIBRARY_BYTES),
        max_frame_size: Some(MAX_LIBRARY_BYTES),
        ..Default::default()
    };
    let (mut socket, _) = connect_async_with_config(request, Some(config), false)
        .await
        .map_err(|e| e.to_string())?;
    socket
        .send(Message::Text(
            r#"{"jsonrpc":"2.0","method":"getSounds","id":1}"#.into(),
        ))
        .await
        .map_err(|e| e.to_string())?;
    while let Some(message) = socket.next().await {
        if let Message::Text(text) = message.map_err(|e| e.to_string())? {
            let response: Response = serde_json::from_str(&text).map_err(|e| e.to_string())?;
            if response.id == Some(1) {
                let _ = socket.close(None).await;
                return response
                    .result
                    .map(|result| result.sounds)
                    .ok_or_else(|| "Wave Link sound list is unavailable".into());
            }
        }
    }
    Err("Wave Link disconnected before returning its sound list".into())
}
