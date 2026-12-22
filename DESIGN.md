---
name: Open Voice Shell
description: Ultra-fast developer voice-to-code floating pill and system dashboard
colors:
  primary: "#f59e0b"
  primary-hover: "#fbbf24"
  secondary: "#6366f1"
  secondary-hover: "#818cf8"
  status-rec: "#f43f5e"
  status-success: "#10b981"
  status-success-text: "#34d399"
  status-success-text-soft: "#6ee7b7"
  scrim-1: "rgba(0, 0, 0, 0.25)"
  scrim-2: "rgba(0, 0, 0, 0.40)"
  scrim-3: "rgba(0, 0, 0, 0.55)"
  neutral-bg: "#0c0d11"
  neutral-sidebar: "#101217"
  neutral-card: "#151720"
  neutral-card-hover: "#1a1d28"
  neutral-input: "#090a0e"
  neutral-text: "#f8fafc"
  neutral-muted: "#94a3b8"
  border: "rgba(255, 255, 255, 0.08)"
  border-focus: "#f59e0b"
typography:
  metric:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "24px"
    fontWeight: 680
    lineHeight: 1.1
    letterSpacing: "-0.6px"
  caption:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  micro:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "10px"
    fontWeight: 750
    lineHeight: 1.2
    letterSpacing: "0.5px"
  headline:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.2px"
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "normal"
  label:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.5px"
rounded:
  sm: "6px"
  md: "10px"
  lg: "14px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "14px"
  lg: "20px"
  xl: "28px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.neutral-bg}"
    rounded: "{rounded.sm}"
    padding: "10px 18px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.neutral-bg}"
    rounded: "{rounded.sm}"
    padding: "10px 18px"
  card:
    backgroundColor: "{colors.neutral-card}"
    rounded: "{rounded.lg}"
    padding: "18px 20px"
---

# Design System: Open Voice Shell

## Overview

**Creative North Star: "The Kinetic Forge"**

Open Voice Shell is an ultra-fast, precision audio instrument designed for developers and power users. Rejecting generic AI tropes and neon cyber clichés, the interface uses deep obsidian substrates, warm electric amber accents for compilation/code energy, slate indigo for conversational fluidity, and tactile frosted glass surfaces.

The visual density is high-precision and scannable. Micro-interactions communicate tactile feedback in milliseconds, reassuring the user of immediate response without dominating visual real estate.

**Key Characteristics:**
- Deep obsidian and satin graphite neutral surfaces with subtle specular highlights.
- Electric Amber (`#f59e0b`) as the primary code action driver and Slate Indigo (`#6366f1`) for chat modes.
- High-fidelity frosted acrylic floating pill with crisp neutral drop-shadows.
- Zero neon haze or blurry colored glows; purposeful state illumination only.

## Colors

The palette balances warm compiler heat with quiet obsidian stability.

### Primary
- **Electric Amber** (`#f59e0b`): The energetic focus color for Code Mode, primary actions, active hotkeys, and prompt translation triggers.
- **Amber Bright** (`#fbbf24`): Hover and high-emphasis accent on interactive elements.

### Secondary
- **Slate Indigo** (`#6366f1`): Distinct mode identifier for natural conversational Chat Mode.
- **Soft Periwinkle** (`#a5b4fc`): Secondary chat badges and informative subtitles.

### Tertiary & Status
- **Coral Carmine** (`#f43f5e`): High-urgency recording indicator and cancel actions.
- **Emerald Mint** (`#10b981`): Validation success, API connection confirmation, and high-WPM metric highlights.

### Neutral
- **Obsidian Main** (`#0c0d11`): Base application canvas.
- **Obsidian Sidebar** (`#101217`): Elevated panel and lateral navigation backdrop.
- **Obsidian Card** (`#151720`): Card container background.
- **Pure Ice Text** (`#f8fafc`): Primary readable text.
- **Slate Secondary** (`#94a3b8`): Subtitles, helper text, and secondary labels.
- **Slate Muted** (`#64748b`): Tertiary captions and disabled states.

### Named Rules
**The Purposeful Accent Rule.** Never paint static surfaces with full-bleed accent colors. Accents denote active execution, modes (Amber = Code, Indigo = Chat), or critical recording states.

## Typography

**Primary Font:** `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`
**Mono/Key Font:** `Consolas, Menlo, Monaco, "Courier New", monospace`

**Character:** Clean, rapid, dense typography with tight kerning for developer scanning.

### Hierarchy
- **Metric** (680, 24px, line-height 1.1, letter-spacing -0.6px, tabular numerals): Productivity counters only.
- **Headline** (680, 18px, line-height 1.2, letter-spacing -0.25px): Section headers and window brands.
- **Title / Group Heading** (650, 14px, line-height 1.3): Container titles.
- **Body** (400–550, 13px, line-height 1.45): Row labels, dictation feedback, history entries.
- **Caption** (400, 12px, line-height 1.5): Row hints, group notes, helper text.
- **Label / Badge** (700, 11px, letter-spacing 0.45px, uppercase): Mode indicators, metric labels, metadata tags.
- **Micro** (750, 10px, letter-spacing 0.5px, uppercase): Only the mode toggle inside the 48px orb, where 11px does not fit the capsule budget.

## Layout

The architecture splits into two symbiotic modes:
1. **Orbe Flutuante**: Um círculo de 48px ancorado no canto inferior direito, sem decoração de janela e sem sombra do DWM — a silhueta é só o círculo. Ao pairar o ponteiro, expande para uma cápsula de 300x48 com onda, estado, alternador de modo e acesso ao painel; a janela do SO acompanha a largura. Arrasta de qualquer ponto: o gesto vira arrasto só depois de 4px de deslocamento, abaixo disso continua sendo clique.
2. **Dashboard de Configurações (900x620px)**: Estrutura em 2 colunas com navegação lateral de 196px dividida em 3 abas de alto foco. As seções são grupos de linhas separadas por fios de 1px, não cards empilhados:
   - **🎙️ Ditado & Atalhos**: Painel unificado de voz (gravação teste, seleção de modo Code/Chat, atalhos globais, microfone e dicionário técnico).
   - **📜 Histórico & Métricas**: Métricas de produtividade superiores (Palavras, WPM, Sessões) e feed de histórico com busca em tempo real e filtros de modo.
   - **⚙️ Conexão & Sistema**: Chave de API da Groq, teste de latência sintético e tabela de diagnóstico de ambiente.

## Elevation & Depth

Surfaces rely on tonal layering and frosted glass depth rather than exaggerated blur halos.

### Shadow Vocabulary
- **Surface Elevation** (`box-shadow: 0 4px 20px rgba(0, 0, 0, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.04)`): Applied to cards to separate them from the obsidian canvas.
- **Floating Pill Depth** (`box-shadow: 0 20px 48px -8px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(255, 255, 255, 0.06), inset 0 1px 1px 0 rgba(255, 255, 255, 0.14)`): Anchors the floating pill above desktop applications.
- **Button Click Elevation** (`box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3)`): Tactile button press depth.

### Named Rules
**The Specular Edge Rule.** Every elevated card or floating pill includes an ultra-fine `inset 0 1px 0 rgba(255,255,255,0.08)` to catch ambient light and define edges without thick contrasting outlines.

## Shapes

- **Micro Radii (6px)**: Buttons, form inputs, badges, and diagnostic table items.
- **Container Radii (10px - 14px)**: Cards, visualizer boxes, and sidebar navigation items.
- **Full Pill Radii (9999px)**: Floating overlay, microphone triggers, mode switches, and protected dictionary tags.

## Components

### Microphone Trigger (Main & Pill)
- **Shape:** Pill circular (44px pill / 50px dashboard).
- **Resting:** Subtle translucid gradient `linear-gradient(135deg, rgba(255,255,255,0.12), rgba(255,255,255,0.03))` with neutral border.
- **Recording State:** Solid Coral Carmine (`#f43f5e`) with a crisp 3px ring indicator and gentle breathing pulse.

### Audio Waveform Visualizers
- **Rendering:** Live 16kHz FFT frequency bars rendered dynamically on Canvas.
- **Palette:** Vertical gradient from Electric Amber (`#f59e0b` -> `#fde68a`) during Code Mode, and Indigo (`#6366f1` -> `#a5b4fc`) during Chat Mode.

### Mode Toggle Switch
- **Shape:** Embedded pill capsule with dark recessed background (`rgba(0, 0, 0, 0.5)`).
- **Code Active:** Solid Amber (`#f59e0b`) background with dark contrast text (`#0c0d11`).
- **Chat Active:** Solid Indigo (`#6366f1`) background with crisp white text (`#ffffff`).

### History Feed & Filter Toolbar
- **Search Bar:** Input de texto rápido integrado com filtragem em tempo real.
- **Filtros por Modo:** Botões segmentados (Todos, Code, Chat) com iluminação âmbar ativa.
- **Card de Ditado:** Horário, badge semântico, texto refinado e botão *"📋 Inserir Novamente"*.

## Do's and Don'ts

### Do:
- **Do** maintain the Electric Amber accent for code-mode actions and prompt refinements.
- **Do** use `transform: scaleX(...)` on VU meters and audio level indicators to preserve 60fps GPU acceleration without layout thrashing.
- **Do** preserve the frosted glass backdrop (`backdrop-filter: blur(28px) saturate(180%)`) on floating overlay surfaces.

### Don't:
- **Don't** use diffuse colored neon halos (glow slop) on dark backgrounds.
- **Don't** mix unharmonious high-saturation primary colors across the same mode.
- **Don't** animate `width`, `height`, or `margin` during real-time microphone visualization.
