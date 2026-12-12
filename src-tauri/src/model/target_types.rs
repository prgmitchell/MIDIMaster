use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize)]
pub enum BindingTarget {
    Master,
    Focus,
    MonitorBrightness {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        monitor_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display_name: Option<String>,
    },
    Session {
        session_id: String,
    },
    Application {
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display_name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        icon_data: Option<String>,
    },
    Device {
        device_id: String,
    },
    /// Generic integration target.
    ///
    /// This is the stable extensibility point for third-party integration plugins.
    ///
    /// Notes:
    /// - `integration_id` should be a stable string (e.g. "obs", "wavelink").
    /// - `kind` is an integration-defined discriminator for the `data` shape.
    /// - `data` is integration-defined JSON.
    Integration {
        integration_id: String,
        kind: String,
        #[serde(default)]
        data: serde_json::Value,
    },
    MediaControl,
    CaptureControl,
    Hotkey,
    OpenApplication,
    AutoHotkeyScript,
    Profile {
        name: String,
    },
    Macro,
    Soundboard,
    #[default]
    Unset,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BindingTargetFeedbackSource {
    Sessions,
    FocusedSession,
    Device,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum IntegrationButtonKind {
    Stateful,
    Momentary,
}

impl BindingTarget {
    // Dispatch, plugin events and hardware feedback must agree on the same edge.
    pub fn integration_button_kind(&self) -> Option<IntegrationButtonKind> {
        use IntegrationButtonKind::*;
        let Self::Integration {
            integration_id,
            kind,
            data,
        } = self
        else {
            return None;
        };
        if let Some(action) = data.get("action_kind").and_then(|value| value.as_str()) {
            if action.eq_ignore_ascii_case("stateful") {
                return Some(Stateful);
            }
            if action.eq_ignore_ascii_case("momentary") {
                return Some(Momentary);
            }
        }
        // Older OBS profiles predate explicit action metadata.
        if !integration_id.eq_ignore_ascii_case("obs") {
            return None;
        }
        if kind.eq_ignore_ascii_case("action") {
            let toggle = data
                .get("action")
                .and_then(|v| v.as_str())
                .is_some_and(|s| s.starts_with("Toggle"));
            return Some(if toggle { Stateful } else { Momentary });
        }
        (kind.eq_ignore_ascii_case("scene") || kind.eq_ignore_ascii_case("media"))
            .then_some(Momentary)
    }

    pub fn feedback_source(&self) -> BindingTargetFeedbackSource {
        match self {
            Self::Master | Self::Session { .. } | Self::Application { .. } => {
                BindingTargetFeedbackSource::Sessions
            }
            Self::Focus => BindingTargetFeedbackSource::FocusedSession,
            Self::Device { .. } => BindingTargetFeedbackSource::Device,
            _ => BindingTargetFeedbackSource::None,
        }
    }

    pub fn supports_volume(&self) -> bool {
        self.supports_mute() || matches!(self, Self::MonitorBrightness { .. })
    }

    pub fn supports_mute(&self) -> bool {
        self.feedback_source() != BindingTargetFeedbackSource::None
            || matches!(self, Self::Integration { .. })
    }
}

impl PartialEq for BindingTarget {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (BindingTarget::Master, BindingTarget::Master)
            | (BindingTarget::Focus, BindingTarget::Focus)
            | (BindingTarget::MediaControl, BindingTarget::MediaControl)
            | (BindingTarget::CaptureControl, BindingTarget::CaptureControl)
            | (BindingTarget::Hotkey, BindingTarget::Hotkey)
            | (BindingTarget::OpenApplication, BindingTarget::OpenApplication)
            | (BindingTarget::AutoHotkeyScript, BindingTarget::AutoHotkeyScript)
            | (BindingTarget::Macro, BindingTarget::Macro)
            | (BindingTarget::Soundboard, BindingTarget::Soundboard)
            | (BindingTarget::Unset, BindingTarget::Unset) => true,
            (
                BindingTarget::Session { session_id: a },
                BindingTarget::Session { session_id: b },
            ) => a == b,
            (
                BindingTarget::Application { name: a, .. },
                BindingTarget::Application { name: b, .. },
            ) => a.eq_ignore_ascii_case(b),
            (BindingTarget::Device { device_id: a }, BindingTarget::Device { device_id: b }) => {
                a == b
            }
            (
                BindingTarget::MonitorBrightness { monitor_id: a, .. },
                BindingTarget::MonitorBrightness { monitor_id: b, .. },
            ) => a == b,
            (BindingTarget::Profile { name: a }, BindingTarget::Profile { name: b }) => a == b,
            (
                BindingTarget::Integration {
                    integration_id: a_id,
                    kind: a_kind,
                    data: a_data,
                },
                BindingTarget::Integration {
                    integration_id: b_id,
                    kind: b_kind,
                    data: b_data,
                },
            ) => a_id == b_id && a_kind == b_kind && a_data == b_data,
            _ => false,
        }
    }
}

// Backward-compatible deserialization for legacy enum variants.
//
// Older profiles stored OBS/WaveLink targets as dedicated enum variants.
// We now collapse those into `BindingTarget::Integration` so new profiles remain
// forward-compatible with the runtime plugin system.
impl<'de> Deserialize<'de> for BindingTarget {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let v = serde_json::Value::deserialize(deserializer)?;
        binding_target_from_value(v).map_err(serde::de::Error::custom)
    }
}

fn binding_target_from_value(v: serde_json::Value) -> Result<BindingTarget, String> {
    use serde_json::{json, Value};
    use BindingTarget as Target;
    // Native enum strings and single-key objects share their unit variants.
    let (tag, payload) = match &v {
        Value::Null => return Ok(Target::Unset),
        Value::String(tag) => (tag.as_str(), &Value::Null),
        Value::Object(map) if map.contains_key("integration_id") && map.contains_key("kind") => {
            ("Integration", &v)
        }
        Value::Object(map) if map.len() == 1 => {
            let (tag, payload) = map.iter().next().unwrap();
            (tag.as_str(), payload)
        }
        Value::Object(_) => return Err("BindingTarget must be a single-key object".into()),
        _ => return Err("BindingTarget must be a string or object".into()),
    };

    let string = |key: &str| payload.get(key).and_then(Value::as_str);
    let trimmed = |key: &str| {
        string(key)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let required = |variant: &str, field: &str| {
        string(field)
            .map(str::to_owned)
            .ok_or_else(|| format!("{variant}.{field} missing"))
    };
    let integration = |id: &str, kind: &str, data| Target::Integration {
        integration_id: id.to_owned(),
        kind: kind.to_owned(),
        data,
    };
    Ok(match tag {
        "Master" => Target::Master,
        "Focus" => Target::Focus,
        "MonitorBrightness" => Target::MonitorBrightness {
            monitor_id: trimmed("monitor_id"),
            display_name: trimmed("display_name"),
        },
        "MediaControl" => Target::MediaControl,
        "CaptureControl" => Target::CaptureControl,
        "Hotkey" => Target::Hotkey,
        "OpenApplication" => Target::OpenApplication,
        "AutoHotkeyScript" => Target::AutoHotkeyScript,
        "Macro" => Target::Macro,
        "Soundboard" => Target::Soundboard,
        "Unset" => Target::Unset,
        _ if v.is_string() => return Err(format!("Unknown BindingTarget string: {tag}")),
        "Session" => Target::Session {
            session_id: required(tag, "session_id")?,
        },
        "Device" => Target::Device {
            device_id: required(tag, "device_id")?,
        },
        "Profile" => Target::Profile {
            name: required(tag, "name")?,
        },
        "Application" => Target::Application {
            name: required(tag, "name")?,
            display_name: string("display_name").map(str::to_owned),
            icon_data: string("icon_data").map(str::to_owned),
        },
        "Integration" => Target::Integration {
            integration_id: required(tag, "integration_id")?,
            kind: required(tag, "kind")?,
            data: payload.get("data").cloned().unwrap_or(Value::Null),
        },
        // Preserve the original names in validation errors for legacy aliases.
        "Obs" | "obs" => integration("obs", "action", json!({"action":required("Obs","action")?})),
        "ObsInput" | "obsInput" | "obs_input" => integration(
            "obs",
            "input",
            json!({"input_name":required("ObsInput","input_name")?}),
        ),
        "ObsScene" | "obsScene" | "obs_scene" => integration(
            "obs",
            "scene",
            json!({"scene_name":required("ObsScene","scene_name")?}),
        ),
        "ObsSource" | "obsSource" | "obs_source" => {
            let scene = required("ObsSource", "scene_name")?;
            integration(
                "obs",
                "source",
                json!({"scene_name": scene,"source_name":required("ObsSource","source_name")?}),
            )
        }
        "ObsMedia" | "obsMedia" | "obs_media" => {
            let source = required("ObsMedia", "source_name")?;
            integration(
                "obs",
                "media",
                json!({"source_name":source,"action":required("ObsMedia","action")?}),
            )
        }
        "WaveLink" | "wavelink" | "waveLink" => integration(
            "wavelink",
            "endpoint",
            json!({"identifier": string("identifier").unwrap_or_default(), "mixer_id":string("mixer_id").unwrap_or_default()}),
        ),
        _ => return Err(format!("Unknown BindingTarget variant: {tag}")),
    })
}
