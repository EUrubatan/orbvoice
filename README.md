<p align="center">
  <img src="src-tauri/icons/orbvoice-windows.png" width="88" height="88" alt="OrbVoice logo">
</p>

<h1 align="center">OrbVoice</h1>

<p align="center">
  Multilingual voice dictation for any text field, with a floating orb and a global shortcut.
</p>

<p align="center">
  <a href="https://github.com/EUrubatan/orbvoice/releases/latest"><strong>Download OrbVoice</strong></a>
  ·
  <a href="#getting-started">Getting started</a>
  ·
  <a href="#privacy">Privacy</a>
  ·
  <a href="README.pt-BR.md">Português (Brasil)</a>
</p>

## Downloads

Choose the installer for your operating system on the [releases page](https://github.com/EUrubatan/orbvoice/releases).

| Operating system | Installer | Architecture |
| --- | --- | --- |
| Windows 10 and 11 | `*-setup.exe` | x64 |
| Linux | `.deb` for Debian and Ubuntu, `.rpm` for Fedora and derivatives | x64 |
| macOS 10.15+ | Universal `.dmg` | Apple Silicon and Intel |

Windows uses WebView2. Automatic pasting works in windows running at the same privilege level as OrbVoice. On Linux, support for the global shortcut and automatic pasting depends on your desktop environment. The Windows and macOS installers are distributed independently without a developer signature or notarization. On macOS, allow microphone access and grant OrbVoice permission under **Privacy & Security → Accessibility** for automatic pasting.

## Getting started

On Windows, choose your interface language in the installer. On macOS and Linux, the language picker opens the first time you launch OrbVoice. You can change the language anytime under **Connection → Interface language**. Available languages are Brazilian Portuguese, English, Spanish, French, German, and Simplified Chinese.

1. Under **Connection**, choose **Local AI** or **Groq**. For Groq, save a key from the [Groq console](https://console.groq.com/keys).
2. In **Dictation**, choose a microphone and allow access. **Chat** keeps the spoken language. **Code** translates speech into English with local Whisper or uses GPT-OSS on Groq to create an English coding prompt.
3. Press **Alt + V**, speak, and press the shortcut again. When automatic pasting is available, OrbVoice inserts the text in the active field.

Under **Preferences → Dictation language**, leave detection on automatic or choose Portuguese, English, Spanish, French, German, or Chinese. Add terms and examples under **Dictionary**. Search, copy or reinsert your last 50 dictations under **History**.

## Local Whisper

Open **Connection → Local AI**, choose a model and click **Download and use**, then **Go to dictation**. [whisper.cpp](https://github.com/ggml-org/whisper.cpp) runs on the CPU. Model downloads are optional and separate from the installer.

| Model | Size | File |
| --- | ---: | --- |
| Tiny · lightest | 32 MB | `ggml-tiny-q5_1.bin` |
| Base · balanced | 60 MB | `ggml-base-q5_1.bin` |
| Small · more accurate | 190 MB | `ggml-small-q5_1.bin` |

For offline installation, transfer the exact file listed above from [Hugging Face](https://huggingface.co/ggerganov/whisper.cpp/tree/main), select the corresponding model and click **Import .bin**. OrbVoice checks the size and SHA-256 before storing a copy in its app data directory. **Remove** deletes only the installed copy.

## Privacy

With **Local AI**, audio and dictionary entries stay on the device. After installation, dictation works offline without an API key. If a local request fails, OrbVoice keeps the local setting.

With **Groq**, OrbVoice sends audio, dictionary terms and examples to Groq for transcription. In Code mode, it also sends the transcript to Groq for refinement. Your API key authenticates these requests and is stored locally in plain text. Model availability and limits depend on your Groq account. [Groq privacy policy](https://groq.com/privacy-policy/)

Your dictation history stays on your device and can be cleared from the dashboard. Automatic pasting uses the system clipboard.

## Development

Install Node.js 24, stable Rust, CMake, a C/C++ compiler, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system. Install LLVM with libclang to generate Whisper bindings (included in Xcode on macOS). On Windows, use the Rust MSVC toolchain and set `LIBCLANG_PATH` to the LLVM `bin` directory. On Linux x64, you can use the bundled bindings by setting `WHISPER_DONT_GENERATE_BINDINGS=1` before building.

```sh
npm ci --ignore-scripts
npm run tauri:dev
npm run tauri:build
```

Installers are saved under `src-tauri/target/release/bundle/`. The [installer workflow](.github/workflows/installers.yml) builds natively on Linux, Windows, and macOS and uploads installers as GitHub Actions artifacts.

Run `node --test tests/*.test.js` and `cargo test --locked --workspace --manifest-path src-tauri/Cargo.toml` to check dictation and the local engine. For Electron development, run `npm run build:local` before `npm start`. Tauri builds include the engine.

## License

[MIT](LICENSE).
