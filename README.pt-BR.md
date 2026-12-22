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
| macOS | `.dmg` universal | Apple Silicon e Intel |

O Windows usa o WebView2. A colagem automática funciona em janelas com o mesmo nível de privilégio do OrbVoice. No Linux, a disponibilidade do atalho global e da colagem depende do ambiente gráfico. Os instaladores para Windows e macOS são de distribuição independente, sem assinatura de desenvolvedor ou notarização. No macOS, permita acesso ao microfone e, para colagem automática, ao OrbVoice em **Privacidade e Segurança → Acessibilidade**.

## Primeiros passos

No Windows, escolha o idioma ao abrir o instalador. No macOS e no Linux, o seletor aparece na primeira abertura do OrbVoice. Para trocar depois, abra **Conexão → Idioma da interface**. Os idiomas disponíveis são português do Brasil, inglês, espanhol, francês, alemão e chinês simplificado.

1. Crie sua chave no [console da Groq](https://console.groq.com/keys).
2. No painel do OrbVoice, abra **Conexão**, salve a chave e permita o acesso ao microfone.
3. Pressione **Alt + V**, fale e pressione o atalho novamente. O OrbVoice insere o texto no campo em foco quando a colagem automática está disponível.

- **Chat** usa o Whisper para transcrever sua fala no idioma falado.
- **Code** usa GPT-OSS para transformar a transcrição em um prompt técnico em inglês.
- Em **Ditado e atalhos → Idioma do ditado**, use a detecção automática ou escolha português, inglês, espanhol, francês, alemão ou chinês. Essa configuração é independente do idioma da interface.
- O painel permite escolher os modelos, configurar um atalho de pressionar e segurar, adicionar termos ao dicionário e buscar ou copiar transcrições do histórico.

## Privacidade

Ao encerrar a gravação, o OrbVoice envia o áudio e os termos do dicionário técnico à Groq para transcrição. No modo Code, também envia o texto transcrito para refinamento. A chave da API autentica essas solicitações e fica salva localmente em texto simples. A disponibilidade dos modelos e os limites dependem da sua conta Groq. [Política de privacidade da Groq](https://groq.com/privacy-policy/)

O histórico é armazenado no dispositivo e pode ser apagado no painel. A colagem automática usa a área de transferência do sistema.

## Desenvolvimento

Instale o Node.js 24, o Rust estável e os [pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/) do seu sistema. No Windows, use a toolchain Rust MSVC.

```sh
npm ci --ignore-scripts
npm run tauri:dev
npm run tauri:build
```

Os instaladores ficam em `src-tauri/target/release/bundle/`. O [workflow de instaladores](.github/workflows/installers.yml) compila nativamente em Linux, Windows e macOS e disponibiliza os arquivos como artefatos do GitHub Actions.

## Licença

[MIT](LICENSE).
