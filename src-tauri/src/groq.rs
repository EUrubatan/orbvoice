use reqwest::multipart::{Form, Part};
use reqwest::{Client, Response, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Instant;

#[derive(Debug, Serialize)]
pub struct GroqError {
    key: &'static str,
    status: Option<u16>,
    seconds: Option<u64>,
}

impl GroqError {
    pub fn new(key: &'static str) -> Self {
        Self {
            key,
            status: None,
            seconds: None,
        }
    }

    pub fn with_source(key: &'static str, source: impl std::fmt::Display) -> Self {
        eprintln!("[groq] {key}: {source}");
        Self::new(key)
    }
}

#[derive(Clone, Copy, Default, Deserialize)]
pub enum TranscriptionModel {
    #[default]
    #[serde(rename = "whisper-large-v3")]
    WhisperLargeV3,
    #[serde(rename = "whisper-large-v3-turbo")]
    WhisperLargeV3Turbo,
}

impl TranscriptionModel {
    fn id(self) -> &'static str {
        match self {
            Self::WhisperLargeV3 => "whisper-large-v3",
            Self::WhisperLargeV3Turbo => "whisper-large-v3-turbo",
        }
    }
}

#[derive(Clone, Copy, Default, Deserialize)]
pub enum DictationLanguage {
    #[default]
    #[serde(rename = "auto")]
    Automatic,
    #[serde(rename = "pt")]
    Portuguese,
    #[serde(rename = "en")]
    English,
    #[serde(rename = "es")]
    Spanish,
    #[serde(rename = "fr")]
    French,
    #[serde(rename = "de")]
    German,
    #[serde(rename = "zh")]
    Chinese,
}

impl DictationLanguage {
    fn code(self) -> Option<&'static str> {
        match self {
            Self::Automatic => None,
            Self::Portuguese => Some("pt"),
            Self::English => Some("en"),
            Self::Spanish => Some("es"),
            Self::French => Some("fr"),
            Self::German => Some("de"),
            Self::Chinese => Some("zh"),
        }
    }
}

#[derive(Clone, Copy, Default, Deserialize)]
pub enum CodeModel {
    #[default]
    #[serde(rename = "openai/gpt-oss-120b")]
    GptOss120B,
    #[serde(rename = "openai/gpt-oss-20b")]
    GptOss20B,
}

impl CodeModel {
    fn id(self) -> &'static str {
        match self {
            Self::GptOss120B => "openai/gpt-oss-120b",
            Self::GptOss20B => "openai/gpt-oss-20b",
        }
    }
}

pub struct GroqClient {
    client: Client,
}

impl GroqClient {
    pub fn new() -> Self {
        Self {
            client: Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .build()
                .unwrap_or_default(),
        }
    }

    /// Transcreve áudio WAV com o modelo Whisper selecionado.
    pub async fn transcribe_audio(
        &self,
        api_key: &str,
        model: TranscriptionModel,
        language: DictationLanguage,
        audio_wav_bytes: Vec<u8>,
        custom_dictionary: &[String],
        examples: &std::collections::HashMap<String, String>,
    ) -> Result<String, GroqError> {
        let part = Part::bytes(audio_wav_bytes)
            .file_name("audio.wav")
            .mime_str("audio/wav")
            .map_err(|e| GroqError::with_source("groqInvalidAudio", e))?;

        let mut form = Form::new()
            .part("file", part)
            .text("model", model.id())
            .text("response_format", "verbose_json");

        if let Some(code) = language.code() {
            form = form.text("language", code);
        }
        if !custom_dictionary.is_empty() {
            form = form.text("prompt", orb_whisper::transcription_prompt(custom_dictionary, examples));
        }

        let res = self
            .client
            .post("https://api.groq.com/openai/v1/audio/transcriptions")
            .bearer_auth(api_key.trim())
            .multipart(form)
            .send()
            .await
            .map_err(network_error)?;

        let json_body: Value = check_response(res)?
            .json()
            .await
            .map_err(|e| GroqError::with_source("groqInvalidResponse", e))?;

        read_transcript(&json_body)
    }

    /// Refina o texto transcrito em um prompt técnico em inglês no modo Code.
    pub async fn refine_prompt_for_code(
        &self,
        api_key: &str,
        model: CodeModel,
        raw_text: &str,
        custom_dictionary: &[String],
    ) -> Result<String, GroqError> {
        let system_prompt = format!(
            "Rewrite the dictated text as a concise technical prompt in English for a coding assistant. \
             Preserve the user's intent, identifiers, and technical terms: {}. \
             Output only the rewritten prompt, without solving the task, adding details, or using Markdown.",
            custom_dictionary.join(", ")
        );

        let payload = serde_json::json!({
            "model": model.id(),
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": raw_text }
            ],
            "temperature": 0.2,
            "max_completion_tokens": 2048,
            "reasoning_effort": "low",
            "include_reasoning": false
        });

        let res = self
            .client
            .post("https://api.groq.com/openai/v1/chat/completions")
            .bearer_auth(api_key.trim())
            .json(&payload)
            .send()
            .await
            .map_err(network_error)?;

        let json_body: Value = check_response(res)?
            .json()
            .await
            .map_err(|e| GroqError::with_source("groqInvalidResponse", e))?;

        read_refined_text(&json_body)
    }

    /// Teste sintético de latência
    pub async fn test_audio_latency(
        &self,
        api_key: &str,
        model: TranscriptionModel,
        language: DictationLanguage,
    ) -> Result<(u128, String), GroqError> {
        let start = Instant::now();

        // Gera 0.5s de tom senoidal sintético PCM WAV 16kHz
        let header_and_samples = generate_synthetic_wav(8000);

        let transcription = self
            .transcribe_audio(api_key, model, language, header_and_samples, &[], &Default::default())
            .await?;

        let elapsed_ms = start.elapsed().as_millis();
        Ok((elapsed_ms, transcription))
    }
}

fn read_transcript(body: &Value) -> Result<String, GroqError> {
    if let Some(segments) = body["segments"].as_array() {
        return Ok(segments
            .iter()
            .filter(|segment| {
                let no_speech = segment["no_speech_prob"].as_f64().unwrap_or_default();
                let log_prob = segment["avg_logprob"].as_f64().unwrap_or_default();
                let compression = segment["compression_ratio"].as_f64().unwrap_or_default();
                let likely_noise = no_speech > 0.9;
                let uncertain = log_prob < -0.8 && (no_speech > 0.6 || compression > 2.4);
                !likely_noise && !uncertain
            })
            .filter_map(|segment| segment["text"].as_str())
            .collect::<String>()
            .trim()
            .to_owned());
    }

    body["text"]
        .as_str()
        .map(str::trim)
        .map(str::to_owned)
        .ok_or_else(|| GroqError::new("groqInvalidResponse"))
}

fn read_refined_text(body: &Value) -> Result<String, GroqError> {
    let choice = &body["choices"][0];
    if choice["finish_reason"] == "length" {
        return Err(GroqError::new("groqTruncated"));
    }

    choice["message"]["content"]
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| GroqError::new("groqEmptyCode"))
}

fn network_error(error: reqwest::Error) -> GroqError {
    let key = if error.is_timeout() { "groqTimeout" } else { "groqNetwork" };
    GroqError::with_source(key, error)
}

fn check_response(response: Response) -> Result<Response, GroqError> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }

    let seconds = if status == StatusCode::TOO_MANY_REQUESTS {
        response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
    } else {
        None
    };
    let key = match status {
        StatusCode::UNAUTHORIZED => "groqUnauthorized",
        StatusCode::FORBIDDEN => "groqForbidden",
        StatusCode::PAYLOAD_TOO_LARGE => "groqTooLarge",
        StatusCode::TOO_MANY_REQUESTS if seconds.is_some() => "groqRetryAfter",
        StatusCode::TOO_MANY_REQUESTS => "groqRateLimit",
        status if status.is_server_error() => "groqUnavailable",
        _ => "groqRejected",
    };
    Err(GroqError {
        key,
        seconds,
        status: Some(status.as_u16()),
    })
}

fn generate_synthetic_wav(num_samples: usize) -> Vec<u8> {
    let mut buffer = Vec::new();
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 16000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    {
        let mut writer = hound::WavWriter::new(std::io::Cursor::new(&mut buffer), spec).unwrap();
        for t in 0..num_samples {
            let sample = (0.1
                * (2.0 * std::f32::consts::PI * 440.0 * (t as f32) / 16000.0).sin()
                * 32767.0) as i16;
            writer.write_sample(sample).unwrap();
        }
        writer.finalize().unwrap();
    }
    buffer
}

#[cfg(test)]
mod tests {
    use super::{read_refined_text, read_transcript, DictationLanguage};
    use serde_json::json;

    #[test]
    fn dictation_settings_use_whisper_language_codes() {
        assert!(DictationLanguage::default().code().is_none());
        for code in ["pt", "en", "es", "fr", "de", "zh"] {
            let language: DictationLanguage = serde_json::from_value(json!(code)).unwrap();
            assert_eq!(language.code(), Some(code));
        }
        let automatic: DictationLanguage = serde_json::from_value(json!("auto")).unwrap();
        assert!(automatic.code().is_none());
    }

    #[test]
    fn transcript_preserves_whisper_spacing_in_multiple_languages() {
        let english = json!({ "segments": [{ "text": " Open" }, { "text": " the file." }] });
        let chinese = json!({ "segments": [{ "text": "请打开" }, { "text": "设置。" }] });
        assert_eq!(read_transcript(&english).unwrap(), "Open the file.");
        assert_eq!(read_transcript(&chinese).unwrap(), "请打开设置。");
    }

    #[test]
    fn transcript_keeps_confident_speech_and_rejects_noise() {
        let response = json!({
            "text": "TypeScript. Inscreva-se no canal. Obrigado, obrigado.",
            "segments": [
                { "text": " TypeScript. ", "avg_logprob": -0.2, "no_speech_prob": 0.7 },
                { "text": "Inscreva-se no canal.", "avg_logprob": -0.4, "no_speech_prob": 0.95 },
                { "text": "Obrigado, obrigado.", "avg_logprob": -1.2, "compression_ratio": 2.7 }
            ]
        });

        assert_eq!(read_transcript(&response).unwrap(), "TypeScript.");
        assert_eq!(
            read_transcript(&json!({ "text": "Do not use this", "segments": [] })).unwrap(),
            ""
        );
        assert_eq!(
            read_transcript(&json!({ "text": " Rust " })).unwrap(),
            "Rust"
        );
    }

    #[test]
    fn code_mode_rejects_empty_or_truncated_output() {
        let response = |content, reason| json!({ "choices": [{ "message": { "content": content }, "finish_reason": reason }] });

        assert!(read_refined_text(&response(" ", "stop")).is_err());
        assert!(read_refined_text(&response("Partial output", "length")).is_err());
        assert_eq!(
            read_refined_text(&response(" Create a Rust crate. ", "stop")).unwrap(),
            "Create a Rust crate."
        );
    }
}
