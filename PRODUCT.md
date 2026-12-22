# Product

<!-- impeccable:product-schema 1 -->

## Platform

desktop (Windows, macOS, Linux)

## Users
- **Desenvolvedores e Engenheiros de Software**: Profissionais que utilizam IDEs e editores (VS Code, Cursor, Windsurf, Claude Code, terminais) e desejam transformar comandos de voz rápidos em código e instruções técnicas em inglês com máxima precisão e zero fricção.
- **Criadores e Usuários de Produtividade Geral**: Usuários em ambiente desktop que buscam ditar mensagens, e-mails, notas e comandos conversacionais em português natural diretamente em qualquer aplicação ativa, sem custo de licenças proprietárias.

## Product Purpose
O **Open Voice Shell** é um instrumento de voz flutuante ultra-rápido, gratuito e 100% open-source para desktop. Usa o Whisper Large v3 na Groq para ditado no sistema operacional e o GPT-OSS 120B para transformar comandos falados em português em instruções técnicas em inglês.

## Positioning
Alternativa open-source, de latência ultrabaixa e com custo zero (via API gratuita da Groq) a soluções proprietárias de mercado. Diferencia-se por:
1. **Modo Code Especializado**: Ditar em português (*"cria uma rota de checkout no express com validação zod"*) e receber a instrução técnica exata refinada em inglês pronta na área de transferência e colada no app ativo.
2. **Dicionário Técnico Protegido** orienta o Whisper e o GPT-OSS a preservar termos como TypeScript, MCP, Supabase, React, Rust, Electron e nomes de bibliotecas.
3. **Privacidade e Controle**: Execução leve, sem telemetria invasiva ou assinaturas pagas.

## Operating Context
- **Ambiente de Trabalho**: Desktop multitarefa nativo com suporte completo a Windows, macOS e Linux.
- **Fluxo de Interação**:
  - Atalho global de teclado (`Alt + V`, `Ctrl + Espaço`, `F8`, `F9`) configurável em modo *Toggle* ou *Push-to-Talk*.
  - Mini pill flutuante com glassmorphism fosco e visualizador de áudio em tempo real sobreposto às janelas ativas.
  - Inserção automática de texto diretamente na aplicação em foco com restauração segura da área de transferência original.
  - Dashboard completo em 3 abas essenciais para diagnóstico de API, métricas de produtividade (WPM dinâmico, palavras ditadas), testes de microfone (VU meter por GPU) e gestão de histórico pesquisável com filtros.

## Capabilities and Constraints
- **Capacidades Confirmadas**:
  - Captura de áudio mono PCM WAV a 16kHz via Web Audio API e cpal nativo.
  - Transcrição ultra-rápida via Groq API (`whisper-large-v3`).
  - Refinamento semântico e tradução técnica via Groq (`openai/gpt-oss-120b`) preservando vocabulário protegido.
  - Inserção de texto sub-milissegundo via APIs nativas de kernel (Win32 SendInput no Windows, CGEvent no macOS, uinput no Linux).
  - Gerenciamento de dicionário customizado persistido localmente.
  - Suporte a múltiplos dispositivos de entrada de microfone e medição em tempo real.
- **Restrições Técnicas**:
  - Requer conexão com a internet e chave de API válida da Groq Console.
  - Arquitetura dual: Execução desktop nativa via Tauri v2 + Rust e runtime Electron baseline.

## Brand Commitments
- **Nome do Projeto**: Open Voice Shell
- **Licença**: MIT (100% software livre e comunitário)
- **Tom de Voz**: Técnico, direto, ágil e focado na produtividade do desenvolvedor e usuário avançado.
- **Identidade Visual**: Obsidian & Amber — Grafite profundo (`#0c0d11`, `#101217`, `#151720`) com acentos em Electric Amber (`#f59e0b` para Code Mode), Slate Indigo (`#6366f1` para Chat Mode) e Coral Carmine (`#f43f5e` para Gravação).

## Evidence on Hand
- A versão distribuída usa Tauri, com o backend Rust em [src-tauri](src-tauri/) e a interface em [src](src/).
- O [README](README.md) traz instalação e uso. O [documento de design](DESIGN.md) descreve a interface.

## Product Principles
1. **Latência é o Recurso Principal**: A resposta entre terminar a fala e o texto aparecer na tela deve ser praticamente imperceptível (< 350ms).
2. **Zero Fricção no Fluxo de Trabalho**: O usuário não deve precisar trocar de janela ou clicar com o mouse; o atalho global e a auto-inserção no app em foco conduzem a experiência.
3. **Precisão Técnica Rigorosa**: Nomes de bibliotecas, variáveis, sintaxes e caminhos de arquivo nunca devem ser corrompidos ou alucinados na transcrição.
4. **Liberdade e Transparência Open-Source**: Sem lock-in, sem custos ocultos e com controle total dos dados e chaves pelo próprio usuário.

## Accessibility & Inclusion
- Suporte a controle total por teclado (atalhos globais e navegação).
- Indicadores visuais claros de status de gravação (animações pulsantes, VU meter e visualizador de espectro sonoro) para feedback sensorial imediato.
