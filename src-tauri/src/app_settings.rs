use crate::{
    durable_json_store::{DurableJsonStore, StorageRecoveryNotices},
    model::{normalized_routes_with_legacy, FaderCurvePoint, MidiDeviceRoute},
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::PathBuf};

const DEFAULT_ACCENT_COLOR: &str = "#5aa7ff";
const DEFAULT_COLOR_TEMPERATURE: f64 = 50.0;
const DEFAULT_CORNER_RADIUS: f64 = 4.0;
const DEFAULT_EFFECT_INTENSITY: f64 = 30.0;
const DEFAULT_SURFACE_CONTRAST: f64 = 50.0;
const DEFAULT_ICON_GLOW: f64 = 50.0;
const DEFAULT_TRANSPARENCY: f64 = 30.0;
const DEFAULT_FONT_FAMILY: &str = "bahnschrift";
const DEFAULT_FONT_SIZE: f64 = 14.0;
const DEFAULT_TEXT_RENDERING: &str = "auto";
pub const CURRENT_STARTUP_REGISTRATION_VERSION: u32 = 2;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct VirtualAudioSettings {
    pub enabled: bool,
    pub input_device_id: Option<String>,
    pub follow_default_input: bool,
    pub microphone_gain_db: f32,
    pub soundboard_gain_db: f32,
}

impl Default for VirtualAudioSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            input_device_id: None,
            follow_default_input: true,
            microphone_gain_db: 0.0,
            soundboard_gain_db: -6.0,
        }
    }
}

impl VirtualAudioSettings {
    pub fn normalized(&self) -> Self {
        let finite_or = |value: f32, fallback: f32| {
            if value.is_finite() {
                value
            } else {
                fallback
            }
        };
        Self {
            enabled: self.enabled,
            input_device_id: if self.follow_default_input {
                None
            } else {
                self.input_device_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_string)
            },
            follow_default_input: self.follow_default_input,
            microphone_gain_db: finite_or(self.microphone_gain_db, 0.0).clamp(-24.0, 24.0),
            soundboard_gain_db: finite_or(self.soundboard_gain_db, -6.0).clamp(-24.0, 12.0),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MidiDeviceInventoryConsent {
    #[default]
    Unknown,
    Enabled,
    Disabled,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct AppearanceTheme {
    pub id: String,
    pub name: String,
    pub scheme: String,
    pub base_preset_id: String,
    pub accent_color: String,
    pub color_temperature: f64,
    pub corner_radius: f64,
    pub animations: bool,
    pub background_effects: bool,
    pub effect_intensity: f64,
    pub surface_contrast: f64,
    pub icon_glow: f64,
    pub transparency: f64,
    pub font_family: String,
    pub font_size: f64,
    pub text_rendering: String,
    pub tokens: BTreeMap<String, String>,
}

impl Default for AppearanceTheme {
    fn default() -> Self {
        Self {
            id: "custom-theme".to_string(),
            name: "Custom Theme".to_string(),
            scheme: "dark".to_string(),
            base_preset_id: "dark".to_string(),
            accent_color: DEFAULT_ACCENT_COLOR.to_string(),
            color_temperature: DEFAULT_COLOR_TEMPERATURE,
            corner_radius: DEFAULT_CORNER_RADIUS,
            animations: true,
            background_effects: true,
            effect_intensity: DEFAULT_EFFECT_INTENSITY,
            surface_contrast: DEFAULT_SURFACE_CONTRAST,
            icon_glow: DEFAULT_ICON_GLOW,
            transparency: DEFAULT_TRANSPARENCY,
            font_family: DEFAULT_FONT_FAMILY.to_string(),
            font_size: DEFAULT_FONT_SIZE,
            text_rendering: DEFAULT_TEXT_RENDERING.to_string(),
            tokens: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct AppAppearanceSettings {
    pub active_theme_id: String,
    pub accent_color: String,
    pub color_temperature: f64,
    pub corner_radius: f64,
    pub animations: bool,
    pub background_effects: bool,
    pub effect_intensity: f64,
    pub surface_contrast: f64,
    pub icon_glow: f64,
    pub transparency: f64,
    pub font_family: String,
    pub font_size: f64,
    pub text_rendering: String,
    pub tokens: BTreeMap<String, String>,
    pub custom_themes: Vec<AppearanceTheme>,
}

impl Default for AppAppearanceSettings {
    fn default() -> Self {
        Self {
            active_theme_id: "system".to_string(),
            accent_color: DEFAULT_ACCENT_COLOR.to_string(),
            color_temperature: DEFAULT_COLOR_TEMPERATURE,
            corner_radius: DEFAULT_CORNER_RADIUS,
            animations: true,
            background_effects: true,
            effect_intensity: DEFAULT_EFFECT_INTENSITY,
            surface_contrast: DEFAULT_SURFACE_CONTRAST,
            icon_glow: DEFAULT_ICON_GLOW,
            transparency: DEFAULT_TRANSPARENCY,
            font_family: DEFAULT_FONT_FAMILY.to_string(),
            font_size: DEFAULT_FONT_SIZE,
            text_rendering: DEFAULT_TEXT_RENDERING.to_string(),
            tokens: BTreeMap::new(),
            custom_themes: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct FaderCurvePreset {
    pub id: String,
    pub name: String,
    pub points: Vec<FaderCurvePoint>,
}

impl Default for FaderCurvePreset {
    fn default() -> Self {
        Self {
            id: "curve-preset".to_string(),
            name: "Custom Curve".to_string(),
            points: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub start_with_windows: bool,
    #[serde(default)]
    pub startup_registration_version: u32,
    pub start_in_tray: bool,
    pub minimize_to_tray: bool,
    pub exit_to_tray: bool,
    pub ui_theme: String,
    pub midi_input_device_id: Option<String>,
    pub midi_output_device_id: Option<String>,
    pub midi_input_device_name: Option<String>,
    pub midi_output_device_name: Option<String>,
    pub midi_device_routes: Vec<MidiDeviceRoute>,
    pub active_profile_name: Option<String>,
    pub compact_bindings: bool,
    pub auto_check_updates: bool,
    pub language: String,
    pub appearance: AppAppearanceSettings,
    pub virtual_audio: VirtualAudioSettings,
    pub fader_curve_presets: Vec<FaderCurvePreset>,
    pub midi_device_inventory_consent: MidiDeviceInventoryConsent,
    pub midi_device_inventory_notice_version: u32,
    pub midi_device_inventory_last_sent_hash: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            start_with_windows: false,
            startup_registration_version: CURRENT_STARTUP_REGISTRATION_VERSION,
            start_in_tray: false,
            minimize_to_tray: false,
            exit_to_tray: false,
            ui_theme: "system".to_string(),
            midi_input_device_id: None,
            midi_output_device_id: None,
            midi_input_device_name: None,
            midi_output_device_name: None,
            midi_device_routes: Vec::new(),
            active_profile_name: None,
            compact_bindings: false,
            auto_check_updates: true,
            language: "en".to_string(),
            appearance: AppAppearanceSettings::default(),
            virtual_audio: VirtualAudioSettings::default(),
            fader_curve_presets: Vec::new(),
            midi_device_inventory_consent: MidiDeviceInventoryConsent::Unknown,
            midi_device_inventory_notice_version: 0,
            midi_device_inventory_last_sent_hash: None,
        }
    }
}

impl AppSettings {
    pub fn normalized_midi_routes(&self) -> Vec<MidiDeviceRoute> {
        normalized_routes_with_legacy(
            &self.midi_device_routes,
            self.midi_input_device_id.clone(),
            self.midi_output_device_id.clone(),
            self.midi_input_device_name.clone(),
            self.midi_output_device_name.clone(),
        )
    }
}

type Result<T> = anyhow::Result<T>;

#[derive(Clone)]
pub struct AppSettingsStore {
    storage: DurableJsonStore,
}

impl AppSettingsStore {
    pub(crate) fn with_recovery_notices(
        config_dir: PathBuf,
        recovery_notices: StorageRecoveryNotices,
    ) -> Self {
        let path = config_dir.join("app_settings.json");
        Self {
            storage: DurableJsonStore::new(path, "app_settings", recovery_notices),
        }
    }

    pub fn load(&self) -> Result<AppSettings> {
        self.storage.load_or_default()
    }

    pub fn save(&self, settings: &AppSettings) -> Result<()> {
        self.storage.save(settings)
    }

    pub fn clear(&self) -> Result<()> {
        self.storage.clear()
    }
}
