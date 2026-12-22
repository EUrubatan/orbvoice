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
| macOS | Universal `.dmg` | Apple Silicon and Intel |

Windows uses WebView2. Automatic pasting works in windows running at the same privilege level as OrbVoice. On Linux, support for the global shortcut and automatic pasting depends on your desktop environment. The Windows and macOS installers are distributed independently without a developer signature or notarization. On macOS, allow microphone access and grant OrbVoice permission under **Privacy & Security → Accessibility** for automatic pasting.

## Getting started

On Windows, choose your interface language in the installer. On macOS and Linux, the language picker opens the first time you launch OrbVoice. You can change the language anytime under **Connection → Interface language**. Available languages are Brazilian Portuguese, English, Spanish, French, German, and Simplified Chinese.

1. Create an API key in the [Groq console](https://console.groq.com/keys).
2. Open **Connection** in the OrbVoice dashboard, save your key, and allow microphone access.
3. Press **Alt + V**, speak, and press the shortcut again. When automatic pasting is available, OrbVoice inserts the text in the active field.

- **Chat** uses Whisper to transcribe your speech in the language you speak.
- **Code** uses GPT-OSS to turn the transcription into a technical prompt in English.
- In **Dictation and shortcuts → Dictation language**, leave detection on automatic or choose Portuguese, English, Spanish, French, German, or Chinese. This setting is independent of the interface language.
- The dashboard lets you select models, set a push-to-talk shortcut, add terms to the technical dictionary, and search or copy past transcriptions.

## Privacy

When you stop recording, OrbVoice sends the audio and your technical dictionary terms to Groq for transcription. In Code mode, it also sends the transcript to Groq for refinement. Your API key authenticates these requests and is stored locally in plain text. Model availability and limits depend on your Groq account. [Groq privacy policy](https://groq.com/privacy-policy/)

Your dictation history stays on your device and can be cleared from the dashboard. Automatic pasting uses the system clipboard.

## Development

Install Node.js 24, stable Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system. On Windows, use the Rust MSVC toolchain.

```sh
npm ci --ignore-scripts
npm run tauri:dev
npm run tauri:build
```

Installers are saved under `src-tauri/target/release/bundle/`. The [installer workflow](.github/workflows/installers.yml) builds natively on Linux, Windows, and macOS and uploads installers as GitHub Actions artifacts.

## License

[MIT](LICENSE).
