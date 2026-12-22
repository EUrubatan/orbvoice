//! Mesmo motor offline no Tauri e no processo auxiliar do Electron.
mod prompt;
pub use prompt::transcription_prompt;

use base64::prelude::*;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use std::time::{Duration, Instant};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

struct Model {
    id: &'static str,
    size: u64,
    sha256: &'static str,
}

// Arquivos multilíngues do repositório ggerganov/whisper.cpp no Hugging Face.
// Downloads e importações usam os mesmos tamanhos e hashes dos objetos LFS.
const MODELS: &[Model] = &[
    Model {
        id: "tiny",
        size: 32_152_673,
        sha256: "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7",
    },
    Model {
        id: "base",
        size: 59_707_625,
        sha256: "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
    },
    Model {
        id: "small",
        size: 190_085_487,
        sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    },
];

impl Model {
    fn file(&self) -> String {
        format!("ggml-{}-q5_1.bin", self.id)
    }

    fn installed(&self, dir: &Path) -> bool {
        dir.join(self.file())
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() == self.size)
    }

    fn install(
        &self,
        dir: &Path,
        mut input: impl Read,
        progress: impl Fn(u64),
    ) -> Result<(), String> {
        fs::create_dir_all(dir).map_err(io_error)?;
        let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(io_error)?;
        let mut hash = Sha256::new();
        let mut total = 0;
        let mut percent = 0;
        let mut buf = [0; 65536];
        loop {
            let n = input.read(&mut buf).map_err(io_error)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > self.size {
                break;
            }
            hash.update(&buf[..n]);
            tmp.write_all(&buf[..n]).map_err(io_error)?;
            let next = total * 100 / self.size;
            if next != percent {
                percent = next;
                progress(percent);
            }
        }
        if total != self.size || format!("{:x}", hash.finalize()) != self.sha256 {
            return Err(format!(
                "Arquivo incompatível ou incompleto. Use {}.",
                self.file()
            ));
        }
        tmp.persist(dir.join(self.file()))
            .map_err(|e| io_error(e.error))?;
        Ok(())
    }
}

fn io_error(e: std::io::Error) -> String {
    format!("Não foi possível ler ou salvar o modelo. {e}")
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Request {
    List,
    Download {
        model: String,
    },
    Import {
        model: String,
    },
    Remove {
        model: String,
    },
    Transcribe {
        model: String,
        mode: String,
        audio_base64: String,
        #[serde(default)]
        dictation_language: Option<String>,
        dictionary: Vec<String>,
        #[serde(default)]
        dictionary_examples: HashMap<String, String>,
    },
}

fn model_by_id(id: &str) -> Result<&'static Model, String> {
    MODELS
        .iter()
        .find(|m| m.id == id)
        .ok_or_else(|| "Modelo desconhecido.".into())
}

// Apenas o processo nativo escolhe o diretório e o arquivo de importação.
pub fn run(
    dir: &Path,
    request: Request,
    source: Option<&Path>,
    progress: impl Fn(u64),
) -> Result<Value, String> {
    match request {
        Request::List => (),
        Request::Download { model } => {
            let model = model_by_id(&model)?;
            let url = format!(
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{}",
                model.file()
            );
            let response = reqwest::blocking::Client::builder()
                .https_only(true)
                .connect_timeout(Duration::from_secs(20))
                .timeout(Duration::from_secs(900))
                .build()
                .and_then(|client| client.get(url).send())
                .and_then(|res| res.error_for_status())
                .map_err(|e| format!("Falha no download do Hugging Face. {}", e.without_url()))?;
            model.install(dir, response, progress)?;
        }
        Request::Import { model } => {
            let model = model_by_id(&model)?;
            let Some(source) = source else {
                return Ok(Value::Null);
            };
            let file = File::open(source).map_err(io_error)?;
            model.install(dir, file, progress)?;
        }
        Request::Remove { model } => {
            let path = dir.join(model_by_id(&model)?.file());
            if path.exists() {
                fs::remove_file(path).map_err(io_error)?;
            }
        }
        Request::Transcribe {
            model,
            mode,
            audio_base64,
            dictation_language,
            dictionary,
            dictionary_examples,
        } => {
            let start = Instant::now();
            let model = model_by_id(&model)?;
            if !model.installed(dir) {
                return Err("Modelo ausente. Baixe ou importe em Conexão.".into());
            }
            let audio = BASE64_STANDARD
                .decode(audio_base64)
                .map_err(|_| "Áudio inválido.")?;
            let samples = pcm(&audio)?;
            let prompt = transcription_prompt(&dictionary, &dictionary_examples);
            let translate = mode == "code";
            let language = match dictation_language.as_deref() {
                Some(code @ ("pt" | "en" | "es" | "fr" | "de" | "zh")) => Some(code),
                _ => None,
            };
            let text = recognize(
                &dir.join(model.file()),
                &samples,
                &prompt,
                translate,
                language,
            )?;
            // A tradução direta não fornece as palavras originais para medir a velocidade.
            return Ok(json!({
                "raw": if translate { "" } else { &text }, "final_output": text,
                "mode": mode, "whisper_ms": start.elapsed().as_millis()
            }));
        }
    }
    Ok(Value::Array(
        MODELS
            .iter()
            .map(|m| {
                json!({
                    "id": m.id, "file": m.file(), "size": m.size, "installed": m.installed(dir)
                })
            })
            .collect(),
    ))
}

fn pcm(audio: &[u8]) -> Result<Vec<f32>, String> {
    let reader = hound::WavReader::new(audio).map_err(|_| "WAV inválido.")?;
    let spec = reader.spec();
    if spec.channels != 1
        || spec.sample_rate != 16000
        || spec.bits_per_sample != 16
        || spec.sample_format != hound::SampleFormat::Int
        || reader.len() == 0
    {
        return Err("O Whisper local precisa de WAV mono PCM de 16 bits a 16 kHz.".into());
    }
    reader
        .into_samples::<i16>()
        .map(|s| {
            s.map(|x| x as f32 / 32768.0)
                .map_err(|_| "WAV incompleto.".into())
        })
        .collect()
}

fn recognize(
    path: &Path,
    samples: &[f32],
    prompt: &str,
    translate: bool,
    language: Option<&str>,
) -> Result<String, String> {
    // O log padrão de depuração do whisper.cpp inclui trechos do ditado.
    whisper_rs::install_logging_hooks();
    let mut context = WhisperContextParameters::default();
    context.use_gpu(false);
    let ctx = WhisperContext::new_with_params(path, context)
        .map_err(|_| "Não foi possível carregar o modelo. Instale-o novamente em Conexão.")?;
    let mut state = ctx
        .create_state()
        .map_err(|e| format!("Falha ao iniciar o Whisper. {e}"))?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_language(language);
    params.set_translate(translate);
    params.set_temperature_inc(0.0);
    params.set_n_threads(std::thread::available_parallelism().map_or(1, |n| n.get().min(4)) as i32);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_suppress_nst(true);
    if !prompt.is_empty() {
        params.set_initial_prompt(&prompt.replace('\0', ""));
    }
    state
        .full(params, samples)
        .map_err(|e| format!("Falha no Whisper local. {e}"))?;
    Ok(state
        .as_iter()
        .map(|seg| seg.to_string())
        .collect::<String>()
        .trim()
        .to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn install_checks_content_before_replacing_an_existing_model() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let model = Model {
            id: "test",
            size: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        };
        let percent = std::cell::Cell::new(0);
        model.install(dir, &b"abc"[..], |p| percent.set(p)).unwrap();
        assert_eq!(percent.get(), 100);
        assert!(model.installed(dir));
        for data in ["ab", "abcde", "abd"] {
            assert!(model.install(dir, data.as_bytes(), |_| {}).is_err());
            assert_eq!(fs::read(dir.join(model.file())).unwrap(), b"abc");
            assert_eq!(dir.read_dir().unwrap().count(), 1);
        }
    }

    #[test]
    fn accepts_only_catalog_models_and_handles_canceled_import() {
        let dir = tempfile::tempdir().unwrap();
        let invoke = |request| run(dir.path(), request, None, |_| {});
        assert!(invoke(Request::Remove {
            model: "../config".into()
        })
        .is_err());
        assert!(invoke(Request::Import {
            model: "base".into()
        })
        .unwrap()
        .is_null());
        let list = invoke(Request::List).unwrap();
        assert_eq!(list[0]["installed"], false);
        assert!(!list[0]["file"].as_str().unwrap().contains(".en."));
        assert!(dir.path().read_dir().unwrap().next().is_none());
    }

    #[test]
    fn validates_pcm_before_inference() {
        assert!(pcm(b"broken").is_err());
        let mut wav = include_bytes!("../../../test_tone.wav").to_vec();
        let samples = pcm(&wav).unwrap();
        assert_eq!(samples.len(), 32000);
        assert!(samples.iter().all(|s| s.abs() <= 1.0));
        wav[24..28].copy_from_slice(&48000_u32.to_le_bytes());
        assert!(pcm(&wav).is_err());
    }
}
