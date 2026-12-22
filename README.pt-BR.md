<p align="center">
  <img src="src-tauri/icons/orbvoice-windows.png" width="88" height="88" alt="Logo do OrbVoice">
</p>

<h1 align="center">OrbVoice</h1>

<p align="center">
  Ditado em vários idiomas para qualquer campo de texto, com um orbe flutuante e atalho global.
</p>

<p align="center">
  <a href="https://github.com/EUrubatan/orbvoice/releases/latest"><strong>Baixar o OrbVoice</strong></a>
  ·
  <a href="#primeiros-passos">Primeiros passos</a>
  ·
  <a href="#privacidade">Privacidade</a>
  ·
  <a href="README.md">English</a>
</p>

## Downloads

Abra a [página de releases](https://github.com/EUrubatan/orbvoice/releases) e escolha o instalador do seu sistema.

| Sistema | Instalador | Arquitetura |
| --- | --- | --- |
| Windows 10 e 11 | `*-setup.exe` | x64 |
| Linux | `.deb` para Debian e Ubuntu, `.rpm` para Fedora e derivados | x64 |
| macOS 10.15+ | `.dmg` universal | Apple Silicon e Intel |

O Windows usa o WebView2. A colagem automática funciona em janelas com o mesmo nível de privilégio do OrbVoice. No Linux, a disponibilidade do atalho global e da colagem depende do ambiente gráfico. Os instaladores para Windows e macOS são de distribuição independente, sem assinatura de desenvolvedor ou notarização. No macOS, permita acesso ao microfone e, para colagem automática, ao OrbVoice em **Privacidade e Segurança → Acessibilidade**.

## Primeiros passos

No Windows, escolha o idioma ao abrir o instalador. No macOS e no Linux, o seletor aparece na primeira abertura do OrbVoice. Para trocar depois, abra **Conexão → Idioma da interface**. Os idiomas disponíveis são português do Brasil, inglês, espanhol, francês, alemão e chinês simplificado.

1. Em **Conexão**, escolha **IA local** ou **Groq**. Para usar a Groq, salve uma chave do [console da Groq](https://console.groq.com/keys).
2. Em **Ditado**, escolha o microfone e permita o acesso. **Chat** mantém o idioma da fala. **Code** traduz para inglês no Whisper local ou produz um prompt técnico em inglês com GPT-OSS na Groq.
3. Pressione **Alt + V**, fale e pressione novamente. O OrbVoice insere o texto no campo em foco quando a colagem automática está disponível.

Em **Preferências → Idioma do ditado**, use a detecção automática ou escolha português, inglês, espanhol, francês, alemão ou chinês. Em **Dicionário**, cadastre termos com exemplos. **Histórico** permite buscar, copiar e reinserir os últimos 50 ditados.

## Whisper local

Em **Conexão → IA local**, escolha um modelo e clique em **Baixar e usar**. Depois, clique em **Ir para Ditado**. O [whisper.cpp](https://github.com/ggml-org/whisper.cpp) roda na CPU. Os arquivos são opcionais e ficam fora do instalador.

| Modelo | Tamanho | Arquivo |
| --- | ---: | --- |
| Tiny · mais leve | 32 MB | `ggml-tiny-q5_1.bin` |
| Base · equilibrado | 60 MB | `ggml-base-q5_1.bin` |
| Small · maior precisão | 190 MB | `ggml-small-q5_1.bin` |

Para instalar sem internet, transfira o arquivo da tabela do [Hugging Face](https://huggingface.co/ggerganov/whisper.cpp/tree/main) e escolha **Importar .bin** no modelo correspondente. O OrbVoice verifica o tamanho e o SHA-256 antes de salvar uma cópia na pasta de dados do aplicativo. **Remover** apaga apenas a cópia instalada.

## Privacidade

Com a **IA local**, o áudio e o dicionário permanecem no computador. Depois de instalar o modelo, o ditado funciona sem internet ou chave. Se houver falha, o OrbVoice mantém a escolha local.

Com a **Groq**, o OrbVoice envia o áudio, os termos e os exemplos do dicionário à Groq para transcrição. No modo Code, também envia o texto transcrito para refinamento. A chave da API autentica essas solicitações e fica salva localmente em texto simples. A disponibilidade dos modelos e os limites dependem da sua conta Groq. [Política de privacidade da Groq](https://groq.com/privacy-policy/)

O histórico é armazenado no dispositivo e pode ser apagado no painel. A colagem automática usa a área de transferência do sistema.

## Desenvolvimento

Instale o Node.js 24, o Rust estável, CMake, um compilador C/C++ e os [pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/) do seu sistema. Instale o LLVM com libclang para gerar as interfaces do Whisper (incluído no Xcode no macOS). No Windows, use a toolchain Rust MSVC e aponte `LIBCLANG_PATH` para a pasta `bin` do LLVM. No Linux x64, você pode usar as interfaces pré-geradas definindo `WHISPER_DONT_GENERATE_BINDINGS=1` antes da compilação.

```sh
npm ci --ignore-scripts
npm run tauri:dev
npm run tauri:build
```

Os instaladores ficam em `src-tauri/target/release/bundle/`. O [workflow de instaladores](.github/workflows/installers.yml) compila nativamente em Linux, Windows e macOS e disponibiliza os arquivos como artefatos do GitHub Actions.

Execute `node --test tests/*.test.js` e `cargo test --locked --workspace --manifest-path src-tauri/Cargo.toml` para verificar o ditado e o motor local. Para o Electron em desenvolvimento, execute `npm run build:local` antes de `npm start`. O Tauri já inclui o motor.

## Licença

[MIT](LICENSE).
