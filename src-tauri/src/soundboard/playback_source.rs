use super::{duration_to_ms, validate_audio_path, validated_trim_range, MAX_AUDIO_DURATION_MS};
use crate::model::SoundboardMapping;
use rodio::{source::SeekError, ChannelCount, Decoder, SampleRate, Source};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::time::Duration;

type FileDecoder = Decoder<BufReader<File>>;

// Only seek through uncompressed WAV samples. Other codecs can require decoder
// history before the first audible frame, even when a seek reports success.
fn is_pcm_wave(header: &[u8]) -> bool {
    if !header.starts_with(b"RIFF") || header.get(8..16) != Some(b"WAVEfmt ") {
        return false;
    }
    // WAVE_FORMAT_EXTENSIBLE stores the format tag in the subformat GUID.
    // Let the decoder validate the rest of the header before seeking.
    let tag = match header.get(20..22) {
        Some([0xfe, 0xff]) => header.get(44..46),
        tag => tag,
    };
    matches!(tag, Some([1 | 3, 0])) // PCM or IEEE float
}

pub(crate) fn prepare_playback_source(
    mapping: &SoundboardMapping,
) -> Result<impl Source + Send + 'static, String> {
    prepare(mapping, true)
}

fn prepare(
    mapping: &SoundboardMapping,
    allow_seek: bool,
) -> Result<rodio::source::TakeDuration<TrimmedStart>, String> {
    let path = validate_audio_path(Path::new(&mapping.path))?;
    let file = File::open(path).map_err(|err| format!("Unable to open audio file: {err}"))?;
    let bytes = file
        .metadata()
        .map_err(|err| format!("Unable to read audio file: {err}"))?
        .len();
    let mut reader = BufReader::new(file);
    let can_seek =
        allow_seek && mapping.trim_start_ms != 0 && reader.fill_buf().is_ok_and(is_pcm_wave);
    let mut decoder = Decoder::builder()
        .with_data(reader)
        .with_byte_len(bytes)
        .with_seekable(true)
        .build()
        .map_err(|err| format!("Unsupported or invalid audio file: {err}"))?;
    let duration = decoder
        .total_duration()
        .ok_or_else(|| "Unable to determine the audio duration".to_string())?;
    let duration_ms = duration_to_ms(duration);
    if duration_ms > MAX_AUDIO_DURATION_MS {
        return Err("Audio files must be 10 minutes or shorter".to_string());
    }
    let (start_ms, end_ms) = validated_trim_range(mapping, duration_ms)?;
    let start = Duration::from_millis(start_ms);
    let mut skip = start;
    if can_seek {
        if let Some((position, remainder)) = wave_seek(&decoder, start) {
            if decoder.try_seek(position).is_err() {
                // A failed seek may have moved the cursor. Restart from byte zero.
                return prepare(mapping, false);
            }
            skip = remainder;
        }
    }
    let decoder = decoder.skip_duration(skip).into_inner();
    Ok(TrimmedStart { decoder, start }.take_duration(Duration::from_millis(end_ms - start_ms)))
}

// Rodio's skip_duration subtracts each complete span rounded down to whole
// nanoseconds. Preserve that rounding (notably at 44.1 kHz) and leave the last
// span and partial frame calculation to the original skip_duration.
fn wave_seek(decoder: &FileDecoder, start: Duration) -> Option<(Duration, Duration)> {
    let frames = decoder.current_span_len()? as u64 / u64::from(decoder.channels().get());
    let rate = u64::from(decoder.sample_rate().get());
    let span_ns = frames * 1_000_000_000 / rate;
    let spans = (start.as_nanos() as u64)
        .checked_div(span_ns)?
        .saturating_sub(1);
    if spans == 0 {
        return None;
    }
    // Symphonia floors the timestamp to a frame. Aim inside the first frame
    // of a packet to avoid rounding down into the preceding packet.
    let position = Duration::from_secs_f64(((spans * frames) as f64 + 0.5) / rate as f64);
    Some((position, start - Duration::from_nanos(spans * span_ns)))
}

// Keep duration and any later seeks relative to the full trim, including
// the part we skipped by seeking.
struct TrimmedStart {
    decoder: FileDecoder,
    start: Duration,
}

impl Iterator for TrimmedStart {
    type Item = f32;

    fn next(&mut self) -> Option<f32> {
        self.decoder.next()
    }
}

impl Source for TrimmedStart {
    fn current_span_len(&self) -> Option<usize> {
        self.decoder.current_span_len()
    }

    fn channels(&self) -> ChannelCount {
        self.decoder.channels()
    }

    fn sample_rate(&self) -> SampleRate {
        self.decoder.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        self.decoder
            .total_duration()
            .map(|d| d.saturating_sub(self.start))
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        self.decoder.try_seek(self.start + pos)
    }
}
