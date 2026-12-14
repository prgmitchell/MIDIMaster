#[path = "../../scripts/perf/native_support.rs"]
mod support;

use midimaster::model::SoundboardMapping;
use midimaster::perf_bench::prepare_soundboard_source;
use rodio::{Decoder, Source};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;
use std::time::Duration;

fn write_synthetic_wav(path: &Path, rate: u32, channels: u16, bits: u16, seconds: u32) -> File {
    let format = if bits == 32 { 3_u16 } else { 1_u16 };
    let frame_bytes = channels * (bits / 8);
    let byte_rate = rate * u32::from(frame_bytes);
    let data_length = seconds * byte_rate;
    let mut file = File::create(path).expect("create synthetic WAV");
    file.write_all(b"RIFF").unwrap();
    file.write_all(&(data_length + 36).to_le_bytes()).unwrap();
    file.write_all(b"WAVEfmt ").unwrap();
    file.write_all(&16_u32.to_le_bytes()).unwrap();
    file.write_all(&format.to_le_bytes()).unwrap();
    file.write_all(&channels.to_le_bytes()).unwrap();
    file.write_all(&rate.to_le_bytes()).unwrap();
    file.write_all(&byte_rate.to_le_bytes()).unwrap();
    file.write_all(&frame_bytes.to_le_bytes()).unwrap();
    file.write_all(&bits.to_le_bytes()).unwrap();
    file.write_all(b"data").unwrap();
    file.write_all(&data_length.to_le_bytes()).unwrap();
    file.set_len(u64::from(data_length) + 44).unwrap();
    file
}

// Silence cannot expose a shifted trim or swapped channels. Compare every
// sample with the sequential decoder outside the timed section.
fn check_trims(path: &Path, mapping: &mut SoundboardMapping) {
    for (rate, channels, bits) in [(44_100, 1, 16), (48_000, 2, 24), (96_000, 2, 32)] {
        let seconds = if rate == 44_100 { 301 } else { 2 };
        let mut file = BufWriter::new(write_synthetic_wav(path, rate, channels, bits, seconds));
        for index in 0..seconds * rate * u32::from(channels) {
            let sample = index.wrapping_mul(2_654_435_761) as i32;
            match bits {
                16 => file.write_all(&sample.to_le_bytes()[2..]),
                24 => file.write_all(&sample.to_le_bytes()[1..]),
                _ => file.write_all(&(sample as f32 / i32::MAX as f32).to_le_bytes()),
            }
            .unwrap();
        }
        file.flush().unwrap();
        drop(file);
        let end = u64::from(seconds) * 1000;
        for start in [0, 1, 47, 48, 49, 997, 30_000, 300_007, end - 17] {
            if start >= end {
                continue;
            }
            mapping.trim_start_ms = start;
            mapping.trim_end_ms = (start + 100 < end).then_some(start + 100);
            let actual = prepare_soundboard_source(mapping).expect("prepare trimmed WAV");
            let expected = Decoder::try_from(File::open(path).unwrap())
                .unwrap()
                .skip_duration(Duration::from_millis(start))
                .take_duration(Duration::from_millis(
                    mapping.trim_end_ms.unwrap_or(end) - start,
                ));
            assert_eq!(actual.channels(), expected.channels());
            assert_eq!(actual.sample_rate(), expected.sample_rate());
            assert_eq!(actual.total_duration(), expected.total_duration());
            assert!(
                actual.map(f32::to_bits).eq(expected.map(f32::to_bits)),
                "trim mismatch at {rate} Hz, {channels} channels, {bits} bits, {start} ms"
            );
        }
    }
}

fn main() {
    let path = std::env::temp_dir().join(format!(
        "midimaster-audio-bench-{}.wav",
        uuid::Uuid::new_v4()
    ));
    let mut mapping = SoundboardMapping {
        path: path.to_string_lossy().into_owned(),
        display: "Synthetic WAV".into(),
        trim_start_ms: 0,
        trim_end_ms: None,
        volume: 1.0,
        speed: 1.0,
        output_device_id: None,
        output_device_display: None,
        send_to_monitor: true,
        send_to_virtual_mic: false,
    };
    check_trims(&path, &mut mapping);
    write_synthetic_wav(&path, 48_000, 2, 16, 310);
    for start_ms in [0, 30_000, 300_000] {
        mapping.trim_start_ms = start_ms;
        mapping.trim_end_ms = Some(start_ms + 1000);
        let mut result = support::measure("soundboard.prepare_actual_source", 15, 0, || {
            let mut source =
                prepare_soundboard_source(std::hint::black_box(&mapping)).expect("prepare WAV");
            assert_eq!(source.next(), Some(0.0));
        });
        result["trim_start_ms"] = serde_json::json!(start_ms);
        result["file_bytes"] = serde_json::json!(59_520_044_u64);
        result["format"] =
            serde_json::json!("WAV PCM16 stereo48kHz, generated silence, warm OS file cache");
        result["scope"] = serde_json::json!(
            "actual path validation/open/decoder/trim/first sample/drop; no device or playback"
        );
        println!("{result}");
    }
    std::fs::remove_file(path).expect("remove generated WAV");
}
