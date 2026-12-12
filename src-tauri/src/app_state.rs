use crate::app_settings::{AppSettings, AppSettingsStore};
use crate::audio::target_state::target_snapshot;
use crate::audio::AudioBackend;
use crate::bindings::{BindingKey, BindingState};
use crate::device_target::{parse_device_target, DeviceTargetKind};
use crate::durable_json_store::StorageRecoveryNotices;
use crate::feedback;
use crate::midi::MidiManager;
use crate::midi_event_queue::MidiEventQueue;
use crate::model::{self, OsdSettings, Profile};
use crate::profile_snapshot::ProfileSnapshot;
use crate::profile_store::ProfileStore;
use crate::run_logger;
use crate::soundboard::SoundboardService;
use crate::virtual_audio::VirtualAudioRuntime;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;

#[cfg(target_os = "windows")]
use windows::core::PWSTR;
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::CloseHandle;
#[cfg(target_os = "windows")]
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

#[cfg(target_os = "windows")]
pub(crate) fn focused_application_name() -> Option<String> {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return None;
    }

    let mut process_id = 0u32;
    unsafe {
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut process_id));
    }
    if process_id == 0 {
        return None;
    }

    let process_handle =
        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id).ok()? };

    let mut buffer = vec![0u16; 1024];
    let mut length = buffer.len() as u32;
    let ok = unsafe {
        QueryFullProcessImageNameW(
            process_handle,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut length,
        )
        .is_ok()
    };
    let _ = unsafe { CloseHandle(process_handle) };
    if !ok || length == 0 {
        return None;
    }

    let path = String::from_utf16_lossy(&buffer[..length as usize]);
    Path::new(&path)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn focused_application_name() -> Option<String> {
    None
}

pub(crate) struct AppState {
    pub(crate) audio: Box<dyn AudioBackend>,
    pub(crate) audio_feedback: Mutex<crate::audio_feedback::AudioFeedbackState>,
    pub(crate) midi: Mutex<MidiManager>,
    pub(crate) midi_dispatch: Mutex<crate::runtime_midi::MidiDispatch>,
    pub(crate) midi_ready: tokio::sync::Notify,
    pub(crate) midi_event_queue: Mutex<MidiEventQueue>,
    pub(crate) profile_store: ProfileStore,
    pub(crate) app_settings_store: AppSettingsStore,
    pub(crate) active_profile: Mutex<Option<Arc<ProfileSnapshot>>>,
    pub(crate) profile_target_state: Mutex<crate::profile_target_state::Runtime>,
    pub(crate) binding_state: Mutex<HashMap<BindingKey, BindingState>>,
    pub(crate) feedback_values: Mutex<HashMap<BindingKey, f32>>,
    pub(crate) binding_action_values: Mutex<HashMap<BindingKey, f32>>,
    pub(crate) integration_connection_states: Mutex<HashMap<String, bool>>,
    pub(crate) running_macros: Arc<Mutex<std::collections::HashSet<String>>>,
    pub(crate) soundboard: Arc<SoundboardService>,
    pub(crate) virtual_audio: Arc<VirtualAudioRuntime>,
    pub(crate) focus_volume_failure_logs: Mutex<HashMap<String, Instant>>,
    pub(crate) mute_history: Mutex<HashMap<BindingKey, feedback::MuteHistory>>,
    pub(crate) solo: crate::solo::SoloRuntime,
    pub(crate) midi_learning: Mutex<crate::midi_learning::MidiLearning>,
    pub(crate) osd_last_update: Mutex<Option<Instant>>,
    pub(crate) osd_settings: Mutex<OsdSettings>,
    pub(crate) app_settings: Mutex<AppSettings>,
    pub(crate) storage_recovery_notices: StorageRecoveryNotices,
}

impl AppState {
    pub(crate) fn new(
        audio: Box<dyn AudioBackend>,
        profile_store: ProfileStore,
        app_settings_store: AppSettingsStore,
        app_settings: AppSettings,
        storage_recovery_notices: StorageRecoveryNotices,
    ) -> Self {
        let soundboard = Arc::new(SoundboardService::default());
        let soundboard_source = soundboard
            .take_virtual_source()
            .expect("connect the virtual soundboard mixer once");
        let virtual_audio = Arc::new(VirtualAudioRuntime::new(
            app_settings.virtual_audio.clone(),
            soundboard_source,
        ));
        soundboard.set_virtual_routing_enabled(app_settings.virtual_audio.enabled);
        soundboard.set_virtual_bus_gain_db(app_settings.virtual_audio.soundboard_gain_db);
        if app_settings.virtual_audio.enabled {
            if let Err(error) = virtual_audio.apply_settings(app_settings.virtual_audio.clone()) {
                run_logger::warn("virtual_audio", "startup_route_failed", &error);
            }
        }

        Self {
            audio,
            midi: Mutex::new(MidiManager::new()),
            midi_dispatch: Mutex::default(),
            midi_ready: tokio::sync::Notify::new(),
            midi_event_queue: Mutex::new(MidiEventQueue::default()),
            profile_store,
            app_settings_store,
            active_profile: Mutex::new(None),
            profile_target_state: Mutex::new(Default::default()),
            binding_state: Mutex::new(HashMap::new()),
            feedback_values: Mutex::new(HashMap::new()),
            audio_feedback: Mutex::new(Default::default()),
            binding_action_values: Mutex::new(HashMap::new()),
            integration_connection_states: Mutex::new(HashMap::new()),
            running_macros: Arc::new(Mutex::new(std::collections::HashSet::new())),
            soundboard,
            virtual_audio,
            focus_volume_failure_logs: Mutex::new(HashMap::new()),
            mute_history: Mutex::default(),
            solo: crate::solo::SoloRuntime::default(),
            midi_learning: Mutex::new(Default::default()),
            osd_last_update: Mutex::new(None),
            osd_settings: Mutex::new(OsdSettings::default()),
            app_settings: Mutex::new(app_settings),
            storage_recovery_notices,
        }
    }

    /// The caller holds active_profile and has completed the durable write.
    pub(crate) fn publish_profile(
        &self,
        active: &mut Option<Arc<ProfileSnapshot>>,
        profile: Profile,
    ) -> Arc<ProfileSnapshot> {
        let snapshot = Arc::new(ProfileSnapshot::new(profile));
        let mut queue = self
            .midi_event_queue
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        queue.set_profile(Some(snapshot.clone()));
        *active = Some(snapshot.clone());
        snapshot
    }

    /// Release the lock before looking up targets or performing I/O.
    pub(crate) fn active_snapshot(&self) -> Result<Option<Arc<ProfileSnapshot>>, String> {
        Ok(self
            .active_profile
            .lock()
            .map_err(|_| "Lock poisoned")?
            .clone())
    }

    pub(crate) fn active_binding(&self, id: &str) -> Result<Option<model::Binding>, String> {
        Ok(self
            .active_snapshot()?
            .and_then(|profile| profile.binding_by_id(id).cloned()))
    }

    pub(crate) fn set_integration_connection_state(
        &self,
        integration_id: &str,
        connected: bool,
    ) -> bool {
        if let Ok(mut states) = self.integration_connection_states.lock() {
            if states.get(integration_id).copied() == Some(connected) {
                return false;
            }
            states.insert(integration_id.to_string(), connected);
            return true;
        }
        false
    }

    fn binding_target_is_available(&self, target: &model::BindingTarget) -> bool {
        let model::BindingTarget::Integration { integration_id, .. } = target else {
            return true;
        };
        self.integration_connection_states
            .lock()
            .ok()
            .and_then(|states| states.get(integration_id).copied())
            .unwrap_or(true)
    }

    pub(crate) fn binding_has_available_target(&self, binding: &model::Binding) -> bool {
        let targets = binding.normalized_targets_ref();
        !targets
            .iter()
            .any(|target| !matches!(target, model::BindingTarget::Unset))
            || targets.iter().any(|target| {
                !matches!(target, model::BindingTarget::Unset)
                    && self.binding_target_is_available(target)
            })
    }

    pub(crate) fn button_light_feedback_value(
        &self,
        binding: &model::Binding,
        input_active: Option<bool>,
        state_active: Option<bool>,
    ) -> Option<f32> {
        if !binding.feedback_enabled {
            return None;
        }
        if binding.is_button_binding() && !self.binding_has_available_target(binding) {
            return Some(0.0);
        }
        if let Some(value) =
            binding.mapped_button_light_feedback_value_with_availability(|target| {
                self.binding_target_is_available(target)
            })
        {
            return Some(value);
        }
        binding.button_light_feedback_value(input_active, state_active)
    }

    fn clear_focus_volume_failure_log(&self, binding_id: &str) {
        if let Ok(mut logs) = self.focus_volume_failure_logs.lock() {
            logs.remove(binding_id);
        }
    }

    fn should_log_focus_volume_failure(&self, binding_id: &str) -> bool {
        const LOG_THROTTLE: Duration = Duration::from_secs(2);
        let now = Instant::now();
        if let Ok(mut logs) = self.focus_volume_failure_logs.lock() {
            if let Some(last) = logs.get(binding_id) {
                if now.duration_since(*last) < LOG_THROTTLE {
                    return false;
                }
            }
            logs.insert(binding_id.to_string(), now);
            return true;
        }
        true
    }

    pub(crate) fn apply_focus_volume_with_retry(&self, binding_id: &str, volume: f32) -> bool {
        if self.audio.set_focused_session_volume(volume).is_ok() {
            self.clear_focus_volume_failure_log(binding_id);
            return true;
        }

        let fallback_focus = self.audio.focused_session().ok().flatten();
        if let Some(ref session) = fallback_focus {
            if self.audio.set_session_volume(&session.id, volume).is_ok() {
                self.clear_focus_volume_failure_log(binding_id);
                run_logger::info(
                    "bindings",
                    "set_focus_volume_fallback_applied",
                    &format!("binding_id={} session_id={}", binding_id, session.id),
                );
                return true;
            }
        }

        if self.should_log_focus_volume_failure(binding_id) {
            run_logger::error(
                "bindings",
                "set_focus_volume_failed",
                &format!(
                    "binding_id={} error=Focused session not found; fallback_session_present={}",
                    binding_id,
                    fallback_focus.is_some()
                ),
            );
        }
        false
    }

    pub(crate) fn apply_osd_settings(app: &AppHandle, settings: &OsdSettings) {
        crate::osd_window::apply_osd_settings(app, settings);
    }

    pub(crate) fn emit_osd_update(
        app: &AppHandle,
        state: &AppState,
        payload: &serde_json::Value,
        silent: bool,
    ) {
        crate::osd_window::emit_osd_update(app, state, payload, silent);
    }
    pub(crate) fn apply_app_settings(_app: &AppHandle, _settings: &AppSettings) {
        // Reserved for applying non-persistent app settings at runtime.
    }

    pub(crate) fn activity_button_light_input_active(&self, key: &BindingKey) -> bool {
        self.binding_state
            .lock()
            .ok()
            .and_then(|states| states.get(key).map(|state| state.last_value > 0.0))
            .unwrap_or(false)
    }

    pub(crate) fn set_binding_action_value(&self, key: &BindingKey, value: f32) {
        if let Ok(mut values) = self.binding_action_values.lock() {
            values.insert(key.clone(), value.clamp(0.0, 1.0));
        }
    }

    pub(crate) fn binding_action_value(&self, key: &BindingKey) -> Option<f32> {
        self.binding_action_values
            .lock()
            .ok()
            .and_then(|values| values.get(key).copied())
    }

    pub(crate) fn sync_relative_volume_binding_state(&self, binding: &model::Binding, value: f32) {
        if binding.action != model::BindingAction::Volume
            || binding.mode != model::MidiMode::Relative
        {
            return;
        }

        let key = BindingKey::from_binding(binding);
        let normalized = value.clamp(0.0, 1.0);
        if let Ok(mut states) = self.binding_state.lock() {
            let is_note = matches!(key.msg_type, model::MidiMessageType::Note);
            let state = states.entry(key).or_default();
            if !state.user_active(is_note) {
                state.last_value = normalized;
            }
        }
    }

    pub(crate) fn current_target_mute_state(&self, target: &model::BindingTarget) -> Option<bool> {
        use model::BindingTarget as Target;
        let snapshot = match target {
            Target::Master | Target::Session { .. } | Target::Application { .. } => {
                let sessions = self.audio.list_sessions().unwrap_or_default();
                target_snapshot(target, &sessions, None, &[], &[])
            }
            Target::Focus => {
                let focus = self.audio.focused_session().ok().flatten();
                target_snapshot(target, &[], focus.as_ref(), &[], &[])
            }
            Target::Device { device_id } => match parse_device_target(device_id).0 {
                DeviceTargetKind::Playback => {
                    let devices = self.audio.list_playback_devices().unwrap_or_default();
                    target_snapshot(target, &[], None, &devices, &[])
                }
                DeviceTargetKind::Recording => {
                    let devices = self.audio.list_recording_devices().unwrap_or_default();
                    target_snapshot(target, &[], None, &[], &devices)
                }
            },
            Target::Integration { .. } => return None,
            _ => return Some(false),
        };
        if matches!(target, Target::Application { .. }) {
            snapshot.muted
        } else {
            Some(snapshot.muted.unwrap_or(false))
        }
    }

    pub(crate) fn current_binding_toggle_state(
        &self,
        targets: &[model::BindingTarget],
        key: &BindingKey,
    ) -> bool {
        targets
            .first()
            .and_then(|target| self.current_target_mute_state(target))
            .or_else(|| self.binding_action_value(key).map(|value| value > 0.5))
            .unwrap_or(false)
    }

    /// Call under midi_dispatch. A new mapping must not inherit a previous
    /// control's debounce, encoder format, mute edge, value or pending LED.
    pub(crate) fn forget_controls(
        &self,
        dispatch: &mut crate::runtime_midi::MidiDispatch,
        remove: impl Fn(&BindingKey) -> bool,
    ) {
        dispatch.forget(&remove);
        if let Ok(mut queue) = self.midi_event_queue.lock() {
            queue.discard(&remove);
        }
        fn forget<T>(map: &Mutex<HashMap<BindingKey, T>>, remove: &impl Fn(&BindingKey) -> bool) {
            if let Ok(mut values) = map.lock() {
                values.retain(|key, _| !remove(key));
            }
        }
        forget(&self.binding_state, &remove);
        forget(&self.feedback_values, &remove);
        forget(&self.binding_action_values, &remove);
        forget(&self.mute_history, &remove);
    }
}
