use crate::{model::PlaybackDeviceInfo, model::SessionInfo, AppState};
use tauri::State;

macro_rules! audio_command {
    ($method:ident ($($arg:ident : $ty:ty),*) -> $result:ty, ($($passed:expr),*)) => {
        #[tauri::command]
        pub fn $method(state: State<AppState>, $($arg: $ty),*) -> Result<$result, String> {
            state.audio.$method($($passed),*).map_err(|err| err.to_string())
        }
    };
}

audio_command!(list_sessions() -> Vec<SessionInfo>, ());
audio_command!(focused_session() -> Option<SessionInfo>, ());
audio_command!(list_playback_devices() -> Vec<PlaybackDeviceInfo>, ());
audio_command!(list_recording_devices() -> Vec<PlaybackDeviceInfo>, ());

audio_command!(set_master_volume(volume: f32) -> (), (volume));
audio_command!(
    set_session_volume(session_id: String, volume: f32) -> (),
    (&session_id, volume)
);
audio_command!(
    set_application_volume(name: String, volume: f32) -> (),
    (&name, volume)
);
audio_command!(
    set_device_volume(device_id: String, volume: f32) -> (),
    (&device_id, volume)
);

audio_command!(set_master_mute(muted: bool) -> (), (muted));
audio_command!(
    set_session_mute(session_id: String, muted: bool) -> (),
    (&session_id, muted)
);
audio_command!(
    set_application_mute(name: String, muted: bool) -> (),
    (&name, muted)
);
audio_command!(
    set_device_mute(device_id: String, muted: bool) -> (),
    (&device_id, muted)
);
