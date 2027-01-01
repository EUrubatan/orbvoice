pub mod groq;
pub mod paste;
#[cfg(target_os = "linux")]
pub mod shortcuts;

use base64::prelude::*;
use groq::{CodeModel, DictationLanguage, GroqClient, GroqError, TranscriptionModel};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Deserialize)]
pub struct VoiceProcessRequest {
    pub api_key: String,
    pub mode: String,
    pub audio_base64: String,
    pub dictionary: Vec<String>,
    #[serde(default)]
    pub dictionary_examples: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub transcription_model: TranscriptionModel,
    #[serde(default)]
    pub dictation_language: DictationLanguage,
    #[serde(default)]
    pub code_model: CodeModel,
}

#[derive(Serialize)]
pub struct ProcessResult {
    pub raw: String,
    pub final_output: String,
    pub mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refinement_error: Option<GroqError>,
    pub whisper_ms: u64,
    pub refine_ms: Option<u64>,
}

#[derive(Serialize, Deserialize)]
pub struct LatencyResult {
    pub latency_ms: u64,
    pub status: String,
}

/// Onde o orbe recolhido deve voltar a pousar, em coordenadas físicas.
/// `clamped` marca que a última expansão precisou empurrar a janela para dentro
/// da tela; nesse caso o recolhimento restaura a âncora original em vez de
/// adotar a posição empurrada, senão o orbe caminharia para a esquerda a cada
/// ciclo de hover perto da borda.
#[derive(Default)]
pub struct OrbAnchor {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub clamped: bool,
    /// Se a janela já estava em modo orbe na chamada anterior. Vindo do
    /// dashboard a posição atual é a da janela grande e centralizada, que não
    /// pode virar âncora — senão o orbe reaparece no meio da tela.
    pub in_orb: bool,
}

pub struct AppState {
    pub groq: Arc<GroqClient>,
    pub orb: Mutex<OrbAnchor>,
    /// HWND (Windows) da janela que estava em primeiro plano quando a
    /// gravação começou — para onde o texto deve voltar a ser colado.
    pub target_window: Mutex<isize>,
}

// ---------------------------------------------------------------------------
// Configuração persistida em disco (config.json)
// ---------------------------------------------------------------------------

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("config.json"))
        .map_err(|err| format!("Falha ao localizar a pasta de configuração: {err}"))
}

fn legacy_config_path() -> Option<PathBuf> {
    let cwd_candidate = cfg!(debug_assertions)
        .then(|| std::env::current_dir().ok().map(|dir| dir.join("config.json")))
        .flatten();
    let exe_candidate = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("config.json")));
    cwd_candidate.into_iter().chain(exe_candidate).find(|path| path.is_file())
}

#[tauri::command]
fn installer_language() -> Option<String> {
    #[cfg(windows)]
    {
        let exe = std::env::current_exe().ok()?;
        let language = std::fs::read_to_string(exe.parent()?.join("installer-language")).ok()?;
        Some(language.trim().to_string())
    }
    #[cfg(not(windows))]
    None
}

#[tauri::command]
fn load_config(app: AppHandle) -> Result<serde_json::Value, String> {
    let mut path = config_path(&app)?;
    if !path.exists() {
        let Some(legacy_path) = legacy_config_path() else {
            return Ok(serde_json::json!({}));
        };
        path = legacy_path;
    }
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| format!("Falha ao ler {}: {}", path.display(), e))?;
    serde_json::from_str(&raw).map_err(|e| format!("config.json inválido: {}", e))
}

#[tauri::command]
fn save_config(app: AppHandle, config: serde_json::Value) -> Result<(), String> {
    use std::io::Write;

    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    std::fs::create_dir_all(&dir)
        .map_err(|err| format!("Falha ao criar a pasta de configuração: {err}"))?;
    let path = config_path(&app)?;
    let pretty = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Falha ao serializar configuração: {}", e))?;

    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(&path).and_then(|mut file| file.write_all(pretty.as_bytes()))
        .map_err(|e| format!("Falha ao gravar {}: {}", path.display(), e))
}

// ---------------------------------------------------------------------------
// Janela
// ---------------------------------------------------------------------------

#[tauri::command]
fn minimize_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.minimize().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Fechada na bandeja ou minimizada: nos dois casos não há nada na tela.
#[tauri::command]
fn is_window_hidden(app: AppHandle) -> Result<bool, String> {
    let window = app.get_webview_window("main").ok_or("Janela indisponível")?;
    Ok(!window.is_visible().map_err(|e| e.to_string())?
        || window.is_minimized().map_err(|e| e.to_string())?)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Dashboard: janela normal, centralizada, com barra de tarefas e sem always-on-top.
#[tauri::command]
async fn resize_window(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    width: f64,
    height: f64,
    always_on_top: bool,
    dpr: Option<f64>,
) -> Result<(), String> {
    let window = match app.get_webview_window("main") {
        Some(w) => w,
        None => return Ok(()),
    };

    window.set_resizable(true).map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    window.set_focusable(true).map_err(|e| e.to_string())?;
    window.set_skip_taskbar(false).map_err(|e| e.to_string())?;
    let _ = window.set_shadow(true);
    // Mesma conta do set_orb_bounds: o zoom de texto do GNOME entra no
    // devicePixelRatio da página, e a janela precisa crescer junto para o
    // dashboard não sair cortado.
    let scale = window.scale_factor().unwrap_or(1.0);
    let page_scale = dpr.filter(|d| d.is_finite() && *d > 0.0).unwrap_or(scale);
    let to_phys = |v: f64| (v * page_scale).round() as u32;
    let _ = window.set_min_size(Some(tauri::PhysicalSize::new(to_phys(820.0), to_phys(560.0))));
    // set_orb_bounds prende a janela GTK em 64x64 via size_request para vencer o
    // mínimo natural do WebKit; sem soltar aqui, o dashboard herda esse piso.
    // GTK não é thread-safe e este comando roda numa thread do tokio: a
    // chamada vai para a thread principal, na mesma fila dos set_size abaixo.
    #[cfg(target_os = "linux")]
    {
        let w = window.clone();
        let _ = window.run_on_main_thread(move || {
            use gtk::prelude::*;
            if let Ok(gtk_win) = w.gtk_window() {
                gtk_win.set_size_request(-1, -1);
            }
        });
    }
    window
        .set_size(tauri::PhysicalSize::new(to_phys(width), to_phys(height)))
        .map_err(|e| e.to_string())?;
    window
        .set_always_on_top(always_on_top)
        .map_err(|e| e.to_string())?;
    window.center().map_err(|e| e.to_string())?;
    let _ = window.show();
    let _ = window.set_focus();

    // A janela deixou de ser o orbe: a próxima volta deve pousar na âncora
    // guardada, não onde o dashboard estava.
    if let Ok(mut anchor) = state.orb.lock() {
        anchor.in_orb = false;
    }
    Ok(())
}

/// Orbe flutuante. Recolhido, pousa na âncora salva (ou no canto inferior
/// direito na primeira vez). Expandido, cresce para a direita mantendo a borda
/// esquerda fixa, de modo que o orbe não salta sob o cursor.
#[tauri::command]
async fn set_orb_bounds(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    width: f64,
    height: f64,
    expanded: bool,
    dpr: Option<f64>,
) -> Result<(), String> {
    let window = match app.get_webview_window("main") {
        Some(w) => w,
        None => return Ok(()),
    };

    // O show() do Tauri ativa a janela no Windows. Guardar quem tem o foco
    // permite devolvê-lo no fim, e o usuário segue digitando onde estava.
    #[cfg(windows)]
    let previous_foreground =
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } as isize;

    // set_resizable(false) NÃO pode vir antes do set_size: no GTK uma janela
    // não-redimensionável ignora gtk_window_resize() e fica presa no tamanho
    // que tinha (900x620 do dashboard, encolhido só até o mínimo natural dos
    // widgets) — era isso que sobrava como quadrado em volta do orbe.
    window.set_resizable(true).map_err(|e| e.to_string())?;
    // Barra de tarefas, sombra e tamanho mínimo só mudam na volta do painel;
    // repetir a cada hover eram idas à thread principal que atrasavam o resize
    // que a animação da cápsula está esperando.
    let leaving_dashboard = state.orb.lock().map(|a| !a.in_orb).unwrap_or(true);
    if leaving_dashboard {
        // Minimizada, a janela ignora o tamanho e a posição do orbe.
        if window.is_minimized().unwrap_or(false) {
            window.unminimize().map_err(|e| e.to_string())?;
        }
        // O clique no microfone deve deixar o editor com o foco do teclado.
        #[cfg(target_os = "linux")]
        window.set_focusable(false).map_err(|e| e.to_string())?;
        window.set_skip_taskbar(true).map_err(|e| e.to_string())?;
        let _ = window.set_shadow(false);
        // None aqui não zera o mínimo: sem um pedido explícito o GTK cai no
        // mínimo natural do WebKitWebView, que é 200x200 — o tamanho exato do
        // quadrado que sobrava em volta do orbe de 48px.
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(1.0_f64, 1.0_f64)));
    }

    let scale = window.scale_factor().unwrap_or(1.0);
    // O WebKitGTK aplica o "text-scaling-factor" do GNOME como zoom da página:
    // com 1,13 a janela de 64px vira um viewport de 56 CSS px e o orbe de 48px
    // é espremido (ficava oval e com o anel cortado; a cápsula de 300px não
    // cabia e escondia os botões). Quem sabe o zoom real é a página, via
    // devicePixelRatio — ele já inclui a escala do monitor.
    let page_scale = dpr.filter(|d| d.is_finite() && *d > 0.0).unwrap_or(scale);
    let phys_w = (width * page_scale).round() as i32;
    let phys_h = (height * page_scale).round() as i32;

    // Área do monitor atual, incluindo sua origem — sem isso a matemática
    // quebra em qualquer setup com mais de uma tela.
    let (mon_x, mon_y, mon_w, mon_h) = match window.current_monitor() {
        Ok(Some(monitor)) => {
            let pos = monitor.position();
            let size = monitor.size();
            (pos.x, pos.y, size.width as i32, size.height as i32)
        }
        _ => (0, 0, 1920, 1080),
    };

    let margin = (24.0 * scale).round() as i32;
    let min_x = mon_x + margin;
    let max_x = mon_x + mon_w - phys_w - margin;
    // Escopado à parte: o MutexGuard não é Send, e sobra código depois deste
    // bloco que atravessa um `.await` — se o guard ainda estivesse léxicamente
    // vivo ali (mesmo só dropado à mão), o compilador rejeita o future gerado
    // para este comando por não ser Send.
    #[allow(unused_variables)]
    let (target_x, target_y, coming_from_dashboard);
    {
        let mut anchor = state.orb.lock().map_err(|_| "estado do orbe travado")?;
        let first_placement = anchor.x.is_none() || anchor.y.is_none();
        // set_shadow(false) sozinho não convence o DWM a soltar a sombra que o
        // dashboard ligou — só um hide/show força o Windows a redesenhar o
        // frame sem ela. Só faz isso na borda dashboard -> orbe, senão pisca a
        // cada expandir/recolher.
        //
        // O mesmo vale no Linux por outro motivo: o widget WebKitGTK guarda o
        // buffer pintado com o tamanho antigo (900x620 do dashboard) e só
        // repinta a área nova como transparente de forma assíncrona — sem
        // forçar a recriação da superfície, sobra um retângulo com o fundo
        // opaco do GTK atrás do orbe até algo mais disparar o repaint.
        coming_from_dashboard = !anchor.in_orb;

        let default_x = (mon_x + (mon_w * 3) / 4 - phys_w / 2).clamp(min_x, max_x.max(min_x));
        let default_y = (mon_y + mon_h - phys_h - margin).max(mon_y);

        target_x = if expanded {
            let base = anchor.x.unwrap_or(default_x);
            if base > max_x {
                anchor.clamped = true;
                max_x.max(min_x)
            } else {
                anchor.clamped = false;
                base
            }
        } else {
            // Ao recolher, restaura o X onde o usuário ancorou
            let resolved = if first_placement {
                default_x
            } else {
                anchor.x.unwrap_or(default_x)
            };
            anchor.clamped = false;
            anchor.x = Some(resolved);
            resolved
        };

        target_y = if first_placement {
            anchor.y = Some(default_y);
            default_y
        } else {
            anchor.y.unwrap_or(default_y)
        };

        anchor.in_orb = true;
    }

    window
        .set_size(tauri::PhysicalSize::new(
            phys_w.max(1) as u32,
            phys_h.max(1) as u32,
        ))
        .map_err(|e| e.to_string())?;
    window
        .set_position(tauri::PhysicalPosition::new(target_x, target_y))
        .map_err(|e| e.to_string())?;
    // O mínimo natural do widget WebKit ainda vence gtk_window_resize(); só um
    // size_request explícito na janela GTK derruba esse piso.
    // Na thread principal: GTK não é thread-safe, e este comando roda numa
    // thread do tokio. A fila é a mesma dos set_size/set_position acima, então
    // a ordem se mantém.
    #[cfg(target_os = "linux")]
    {
        let w = window.clone();
        // O Tauri recebe pixels físicos, o GTK recebe unidades lógicas.
        // O DPR já inclui a escala do monitor e o zoom do texto.
        let req = tauri::PhysicalSize::new(phys_w, phys_h).to_logical::<i32>(scale);
        let (req_w, req_h) = (req.width.max(1), req.height.max(1));
        let _ = window.run_on_main_thread(move || {
            use gtk::prelude::*;
            if let Ok(gtk_win) = w.gtk_window() {
                gtk_win.set_size_request(req_w, req_h);
                gtk_win.resize(req_w, req_h);
            }
        });
    }

    // Só agora: com o tamanho já aplicado, congelar impede o usuário de
    // arrastar a borda do orbe sem desfazer o resize acima.
    window.set_resizable(false).map_err(|e| e.to_string())?;

    // set_background_color no setup só vale para o buffer com que a webview
    // nasce — cada set_size (expandir/recolher o orbe) expõe área nova que o
    // WebKitGTK preenche de novo com o cinza opaco padrão do tema até o CSS
    // repintar. Reafirmar aqui, a cada chamada, é o que evita a moldura
    // quadrada durante o hover, não só na primeira exibição.
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::WebViewExt;
        let _ = window.with_webview(|webview| {
            webview
                .inner()
                .set_background_color(&gdk::RGBA::new(0.0, 0.0, 0.0, 0.0));
        });
    }

    // ORB_DEBUG_GEOM=1 imprime a geometria pedida e a que o compositor de fato
    // assentou 700ms depois — no Wayland inner_size() logo após o set_size
    // ainda devolve o tamanho antigo, então medir só na hora engana.
    if std::env::var("ORB_DEBUG_GEOM").is_ok() {
        eprintln!(
            "[geom] pedido={}x{} scale={} inner={:?}",
            phys_w,
            phys_h,
            scale,
            window.inner_size().ok()
        );
        let w2 = window.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(700)).await;
            eprintln!("[geom+700ms] inner={:?}", w2.inner_size().ok());
        });
    }

    // Precisa vir por último: set_size/set_position no Windows podem derrubar
    // o topmost — reafirmando depois é o que garante o orbe na frente da
    // barra de tarefas.
    #[cfg(windows)]
    if coming_from_dashboard {
        let _ = window.hide();
        let _ = window.set_shadow(false);
        let _ = window.show();
    }
    #[cfg(target_os = "linux")]
    if coming_from_dashboard {
        let _ = window.hide();
        // hide()/set_size() só ficam pendentes no laço de eventos do GTK — sem
        // ceder a vez a ele antes do show(), a superfície Wayland é mapeada com
        // o tamanho/fundo antigos por 1-2 frames e só depois assenta no orbe
        // transparente. 80ms é inaudível para quem está olhando, mas dá folga
        // mesmo quando a main thread do GTK está ocupada com outra coisa (ex.:
        // uma chamada D-Bus do portal de colagem rodando ao mesmo tempo).
        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        let _ = window.show();
    }

    // No X11, o window manager só aplica o hint "above" (_NET_WM_STATE_ABOVE)
    // depois que a janela está mapeada — chamado antes do show(), o hide()
    // deste resize deixava o pedido de always-on-top sem efeito e o orbe
    // voltava a nascer atrás do terminal. show() precisa vir primeiro.
    // No Linux isso só é preciso depois do hide() da volta do painel; num
    // hover comum a janela continua mapeada e acima, e reempilhar a cada
    // expandir/recolher só gerava trabalho para o compositor. No Windows o
    // set_size/set_position pode derrubar o topmost, então vale sempre.
    if coming_from_dashboard || cfg!(windows) {
        let _ = window.show();
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
    }

    #[cfg(windows)]
    if coming_from_dashboard {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetForegroundWindow};
        let own = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        if previous_foreground != 0 && previous_foreground != own {
            // Mesma fila do show() acima, para rodar só depois dele. Se o
            // usuário já foi para outra janela, a escolha dele prevalece.
            window
                .run_on_main_thread(move || unsafe {
                    if GetForegroundWindow() as isize == own {
                        SetForegroundWindow(previous_foreground as _);
                    }
                })
                .map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}

/// Manda mensagens da página para o stderr do processo. Vale também no build
/// de release: sem isto, uma falha do frontend (transcrição que não volta, orbe
/// que não recolhe) não deixa rastro nenhum no log e só é vista na tela.
#[tauri::command]
fn debug_log(msg: String) {
    eprintln!("[page] {msg}");
}

#[tauri::command]
async fn register_global_hotkey(
    app: AppHandle,
    hotkey: String,
    description: Option<String>,
) -> Result<&'static str, String> {
    use std::str::FromStr;
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

    #[cfg(target_os = "linux")]
    let description = description.unwrap_or_else(|| "Iniciar e parar o ditado".to_string());
    #[cfg(not(target_os = "linux"))]
    let _ = description;

    let hotkey_str = hotkey.trim();
    if let Ok(shortcut) = Shortcut::from_str(hotkey_str) {
        let _ = app.global_shortcut().unregister_all();
        let app_handle = app.clone();
        let reg = app
            .global_shortcut()
            .on_shortcut(shortcut, move |_app, _sc, event| {
                match event.state() {
                    tauri_plugin_global_shortcut::ShortcutState::Pressed => {
                        eprintln!("[hotkey] disparou (pressed)");
                        let _ = app_handle.emit("hotkey-down", ());
                    }
                    tauri_plugin_global_shortcut::ShortcutState::Released => {
                        let _ = app_handle.emit("hotkey-up", ());
                    }
                }
            });
        if let Err(e) = &reg {
            eprintln!("[hotkey] registro de '{}' FALHOU: {}", hotkey_str, e);
        } else {
            eprintln!("[hotkey] '{}' registrado no plugin", hotkey_str);
        }

        // No Wayland o registro acima é aceito e nunca dispara; o portal é que
        // entrega a tecla. Rodam os dois: quem estiver no X11 usa o plugin.
        #[cfg(target_os = "linux")]
        if shortcuts::prefer_gnome_keybinding() {
            // GNOME: o diálogo de aprovação do portal (gnome-control-center-
            // global-shortcuts-provider 50.4) cai com SEGV e o atalho quase
            // nunca chega. A tecla personalizada do GNOME chama o binário com
            // --hotkey e o single-instance repassa para cá — sem portal.
            // gsettings são processos externos: fora das threads do tokio, que
            // o resize do orbe e a transcrição compartilham.
            let owned = hotkey_str.to_string();
            let name = format!("OrbVoice — {description}");
            let installed = tauri::async_runtime::spawn_blocking(move || {
                shortcuts::install_gnome_keybinding(&owned, &name)
            })
            .await
            .unwrap_or_else(|e| Err(e.to_string()));
            match installed {
                Ok(()) => {
                    eprintln!("[hotkey] '{}' instalado como tecla personalizada do GNOME", hotkey_str);
                    return Ok("gnome-toggle");
                }
                Err(e) => eprintln!("[hotkey] tecla personalizada do GNOME falhou: {e}"),
            }
        }
        #[cfg(target_os = "linux")]
        {
            // Daqui em diante o atalho vai pelo portal: uma tecla do GNOME
            // deixada para trás (de um registro anterior ou de um que falhou
            // no meio) continuaria chamando o binário com o atalho antigo.
            let removed = tauri::async_runtime::spawn_blocking(shortcuts::remove_gnome_keybinding)
                .await
                .unwrap_or_else(|e| Err(e.to_string()));
            if let Err(e) = removed {
                eprintln!("[hotkey] remover a tecla personalizada do GNOME falhou: {e}");
            }
            static PORTAL_TASK: std::sync::OnceLock<
                Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
            > = std::sync::OnceLock::new();
            let slot = PORTAL_TASK.get_or_init(|| Mutex::new(None));
            if let Ok(mut guard) = slot.lock() {
                if let Some(previous) = guard.take() {
                    previous.abort();
                }
                let app_for_portal = app.clone();
                let hotkey_for_portal = hotkey_str.to_string();
                *guard = Some(tauri::async_runtime::spawn(async move {
                    if let Err(e) = shortcuts::listen(app_for_portal, hotkey_for_portal, description).await {
                        eprintln!("[hotkey] portal GlobalShortcuts indisponível: {e}");
                    }
                }));
            }
        }

        return Ok(if reg.is_ok() { "registered" } else { "failed" });
    }
    eprintln!("[hotkey] '{}' não é uma combinação reconhecida", hotkey_str);
    Ok("failed")
}

#[tauri::command]
async fn set_recording_cancel_hotkey(app: AppHandle, active: bool) -> Result<bool, String> {
    use std::str::FromStr;
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

    if let Ok(esc) = Shortcut::from_str("Escape") {
        if active {
            let app_handle = app.clone();
            let reg = app
                .global_shortcut()
                .on_shortcut(esc, move |_app, _sc, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let _ = app_handle.emit("cancel-recording", ());
                    }
                });
            return Ok(reg.is_ok());
        } else {
            let _ = app.global_shortcut().unregister(esc);
            return Ok(true);
        }
    }
    Ok(false)
}

#[tauri::command]
fn save_orb_position(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Option<(i32, i32)>, String> {
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(pos) = window.outer_position() {
            if let Ok(mut anchor) = state.orb.lock() {
                // Com o painel aberto a posição é a da janela grande: virar
                // âncora faria o orbe voltar no canto do painel.
                if !anchor.in_orb {
                    return Ok(None);
                }
                anchor.x = Some(pos.x);
                anchor.y = Some(pos.y);
                anchor.clamped = false;
            }
            return Ok(Some((pos.x, pos.y)));
        }
    }
    Ok(None)
}

#[cfg(windows)]
#[tauri::command]
async fn drag_orb_windows(app: AppHandle) -> Result<Option<(i32, i32)>, String> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, ReleaseCapture, VK_LBUTTON, VK_RBUTTON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetSystemMetrics, SendMessageW, HTCAPTION, SM_SWAPBUTTON, WM_NCLBUTTONDOWN,
    };

    let window = app
        .get_webview_window("main")
        .ok_or("Janela do orbe indisponível.")?;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let (send, receive) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let result = (|| {
                let in_orb = app.state::<AppState>().orb.lock().map_err(|e| e.to_string())?.in_orb;
                if !in_orb {
                    return Ok(None);
                }

                unsafe {
                    let primary_button = if GetSystemMetrics(SM_SWAPBUTTON) == 0 {
                        VK_LBUTTON
                    } else {
                        VK_RBUTTON
                    };
                    if GetAsyncKeyState(i32::from(primary_button)) >= 0 {
                        return Ok(None);
                    }
                    let mut cursor = POINT { x: 0, y: 0 };
                    if GetCursorPos(&mut cursor) == 0 {
                        return Err(std::io::Error::last_os_error().to_string());
                    }
                    let coords = u32::from(cursor.x as u16) | (u32::from(cursor.y as u16) << 16);
                    let _ = ReleaseCapture();
                    // A mensagem síncrona só retorna depois do arrasto nativo.
                    SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION as usize, coords as isize);
                }

                save_orb_position(app.clone(), app.state())
            })();
            let _ = send.send(result);
        })
        .map_err(|e| e.to_string())?;
    receive.await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn set_orb_anchor_coords(state: tauri::State<'_, AppState>, x: i32, y: i32) -> Result<(), String> {
    if let Ok(mut anchor) = state.orb.lock() {
        anchor.x = Some(x);
        anchor.y = Some(y);
    }
    Ok(())
}

#[tauri::command]
async fn local_whisper(
    app: AppHandle,
    request: orb_whisper::Request,
) -> Result<serde_json::Value, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("models");
    let source = if matches!(request, orb_whisper::Request::Import { .. }) {
        rfd::AsyncFileDialog::new()
            .add_filter("Whisper GGML", &["bin"])
            .pick_file()
            .await
            .map(|file| file.path().to_owned())
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        orb_whisper::run(&dir, request, source.as_deref(), |percent| {
            let _ = app.emit("model-progress", percent);
        })
    })
    .await
    .map_err(|e| format!("Falha no motor local. {e}"))?
}

#[tauri::command]
async fn process_audio_groq(
    state: tauri::State<'_, AppState>,
    request: VoiceProcessRequest,
) -> Result<ProcessResult, GroqError> {
    if request.api_key.trim().is_empty() {
        return Err(GroqError::new("configureKey"));
    }

    let audio_bytes = BASE64_STANDARD
        .decode(&request.audio_base64)
        .map_err(|e| GroqError::with_source("groqInvalidAudio", e))?;

    // 1. Transcrição com o Whisper selecionado
    let start = std::time::Instant::now();
    let raw_text = state
        .groq
        .transcribe_audio(
            &request.api_key,
            request.transcription_model,
            request.dictation_language,
            audio_bytes,
            &request.dictionary,
            &request.dictionary_examples,
        )
        .await?;

    let whisper_ms = start.elapsed().as_millis() as u64;
    if raw_text.is_empty() {
        return Ok(ProcessResult {
            raw: "".to_string(),
            final_output: "".to_string(),
            mode: request.mode,
            refinement_error: None,
            whisper_ms,
            refine_ms: None,
        });
    }

    // 2. Refinamento em Code Mode com vocabulário protegido
    let refine_start = std::time::Instant::now();
    let (final_output, refinement_error) = if request.mode == "code" {
        match state
            .groq
            .refine_prompt_for_code(
                &request.api_key,
                request.code_model,
                &raw_text,
                &request.dictionary,
            )
            .await
        {
            Ok(refined) => (refined, None),
            Err(error) => (raw_text.clone(), Some(error)),
        }
    } else {
        (raw_text.clone(), None)
    };

    Ok(ProcessResult {
        raw: raw_text,
        final_output,
        whisper_ms,
        refine_ms: (request.mode == "code").then(|| refine_start.elapsed().as_millis() as u64),
        mode: request.mode,
        refinement_error,
    })
}

#[tauri::command]
async fn test_groq_latency(
    state: tauri::State<'_, AppState>,
    api_key: String,
    transcription_model: Option<TranscriptionModel>,
    dictation_language: Option<DictationLanguage>,
) -> Result<LatencyResult, GroqError> {
    let (latency, _transcription) = state
        .groq
        .test_audio_latency(
            &api_key,
            transcription_model.unwrap_or_default(),
            dictation_language.unwrap_or_default(),
        )
        .await?;
    Ok(LatencyResult {
        latency_ms: latency as u64,
        status: "OK".to_string(),
    })
}

/// Chamado no instante em que a gravação começa: guarda qual janela deve
/// receber o texto ao final, antes que qualquer clique na UI do Open Voice
/// Shell mude o foco do Windows.
#[tauri::command]
fn capture_target_window(app: AppHandle, state: tauri::State<'_, AppState>) -> Result<isize, String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

        let own_hwnd = app
            .get_webview_window("main")
            .and_then(|w| w.hwnd().ok())
            .map(|h| h.0 as isize)
            .unwrap_or(0);

        let foreground = unsafe { GetForegroundWindow() } as isize;

        if let Ok(mut target) = state.target_window.lock() {
            // Se o foco já estava na própria janela do app (ex.: usuário
            // clicou no botão de gravar), não há uma janela externa válida
            // para restaurar — mantém a última alvo conhecida.
            if foreground != 0 && foreground != own_hwnd {
                *target = foreground;
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = app;
    let target = state.target_window.lock().map_err(|_| "Janela de destino indisponível")?;
    Ok(*target)
}

#[tauri::command]
async fn copy_text(text: String) -> Result<(), String> {
    paste::copy_only(text).await
}

#[tauri::command]
async fn insert_text_flow(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    text: String,
    target_window: Option<isize>,
) -> Result<&'static str, String> {
    let target = target_window.unwrap_or_else(|| state.target_window.lock().map(|g| *g).unwrap_or(0));
    #[cfg(not(target_os = "linux"))]
    let _ = app;
    #[cfg(target_os = "linux")]
    if app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(true)) {
        // O painel está em foco. Ctrl+V aqui poderia atingir um campo do próprio app.
        paste::copy_only(text).await?;
        return Ok("copied");
    }
    paste::insert_text_flow(&text, target).await?;
    Ok("sent")
}

// ---------------------------------------------------------------------------
// Bandeja do sistema
// ---------------------------------------------------------------------------

/// Sem resposta do app, a WebView2 mostra a própria pergunta de microfone.
/// A página é só a do OrbVoice, e o microfone só abre quando o usuário grava;
/// o bloqueio nas configurações de privacidade do Windows continua valendo.
#[cfg(windows)]
fn allow_own_microphone(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::{take_pwstr, PermissionRequestedEventHandler};

    window.with_webview(|webview| {
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            let mut uri = windows::core::PWSTR::null();
            unsafe {
                args.PermissionKind(&mut kind)?;
                args.Uri(&mut uri)?;
                let own_page = take_pwstr(uri).starts_with("http://tauri.localhost/");
                if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE && own_page {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                }
            }
            Ok(())
        }));
        let mut token = 0;
        let added = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.add_PermissionRequested(&handler, &mut token))
        };
        if let Err(e) = added {
            eprintln!("[mic] resposta automática de permissão indisponível: {e}");
        }
    })
}

fn reveal_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = window.set_always_on_top(true);
    }
}

struct TrayItems {
    open: tauri::menu::MenuItem<tauri::Wry>,
    orb: tauri::menu::MenuItem<tauri::Wry>,
    quit: tauri::menu::MenuItem<tauri::Wry>,
}

#[tauri::command]
fn set_tray_labels(
    items: tauri::State<'_, TrayItems>,
    open: String,
    orb: String,
    quit: String,
) -> tauri::Result<()> {
    items.open.set_text(open)?;
    items.orb.set_text(orb)?;
    items.quit.set_text(quit)
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let open_item = MenuItem::with_id(app, "open", "Abrir painel", true, None::<&str>)?;
    let orb_item = MenuItem::with_id(app, "orb", "Modo orbe", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &orb_item, &separator, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("OrbVoice")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                reveal_window(app);
                let _ = app.emit("tray-action", "dashboard");
            }
            "orb" => {
                reveal_window(app);
                let _ = app.emit("tray-action", "orb");
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                reveal_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    app.manage(TrayItems {
        open: open_item,
        orb: orb_item,
        quit: quit_item,
    });
    Ok(())
}

/// Versão do WebKitGTK carregado em tempo de execução (não a do build): é a
/// biblioteca do sistema que decide como a janela transparente é pintada.
#[cfg(target_os = "linux")]
fn webkit_runtime_version() -> (u32, u32) {
    extern "C" {
        fn webkit_get_major_version() -> std::os::raw::c_uint;
        fn webkit_get_minor_version() -> std::os::raw::c_uint;
    }
    // SAFETY: só leem constantes da libwebkit2gtk, sem estado nem argumentos.
    unsafe { (webkit_get_major_version(), webkit_get_minor_version()) }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // WebKitGTK 2.52 no Wayland entrega o buffer da janela sem alfa quando o
    // renderizador DMABUF está ativo: a janela transparente do orbe aparece
    // como um quadrado cinza de 64x64 em volta do círculo. Desligar o caminho
    // DMABUF devolve a transparência. Só afeta o Linux, e respeita quem já
    // tiver definido a variável por fora.
    //
    // A partir do 2.54 é o contrário: o DMABUF já entrega o alfa, e o caminho
    // sem composição passou a não repintar a área nova quando a janela cresce.
    // O orbe expandia para 357px e só os 72px antigos apareciam; o painel abria
    // sem a barra lateral e sem o título. Por isso o desvio vale só abaixo do
    // 2.54 (medido em 2.54.1, GNOME 51, Wayland).
    #[cfg(target_os = "linux")]
    if webkit_runtime_version() < (2, 54) {
        for var in ["WEBKIT_DISABLE_COMPOSITING_MODE", "WEBKIT_DISABLE_DMABUF_RENDERER"] {
            if std::env::var_os(var).is_none() {
                std::env::set_var(var, "1");
            }
        }
    }

    let groq_client = Arc::new(GroqClient::new());

    if let Err(e) = tauri::Builder::default()
        // Precisa ser o primeiro plugin: se uma segunda cópia do app for
        // aberta (ex.: duplo clique de novo sem perceber que já tinha uma
        // rodando na bandeja), este callback roda na instância já aberta e
        // ela só volta ao topo — nunca ficam duas instâncias disputando o
        // mesmo atalho global e o mesmo microfone.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // O atalho personalizado do GNOME (ver shortcuts.rs) roda o
            // binário com --hotkey; a instância viva recebe os argumentos aqui.
            // `mod shortcuts` só existe no Linux: sem o cfg o build de Windows
            // quebra.
            #[cfg(target_os = "linux")]
            if argv.iter().any(|a| a == shortcuts::HOTKEY_ARG) {
                eprintln!("[hotkey] tecla do GNOME disparou (--hotkey)");
                let _ = app.emit("hotkey-toggle", ());
                return;
            }
            #[cfg(not(target_os = "linux"))]
            let _ = &argv;
            reveal_window(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(AppState {
            groq: groq_client,
            orb: Mutex::new(OrbAnchor::default()),
            target_window: Mutex::new(0),
        })
        .setup(|app| {
            build_tray(app.handle())?;
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(windows)]
                allow_own_microphone(&window)?;

                // O GTK desenha as decorações do lado do cliente (CSD) DENTRO da
                // superfície da janela: mesmo com `decorations: false`, o node
                // `decoration` mantém uma sombra e a margem que a acomoda. Numa
                // janela transparente essa sombra vira o retângulo translúcido de
                // ~200x180 em volta do orbe de 48px. `set_shadow(false)` do Tauri
                // não resolve — no Linux ele é no-op. Zerar via CSS provider é o
                // único caminho, e precisa valer para a tela inteira porque o node
                // `decoration` não pertence ao widget da webview.
                #[cfg(target_os = "linux")]
                {
                    use gtk::prelude::*;
                    let provider = gtk::CssProvider::new();
                    // Seletor deliberadamente estreito: `window` puro também
                    // casaria com os popups do app (o menu da bandeja), e deixar
                    // o fundo deles transparente torna o menu ilegível.
                    let _ = provider.load_from_data(
                        // O estado :backdrop precisa das mesmas regras. Sem ele
                        // a janela volta ao fundo do tema assim que perde o foco
                        // — era o quadrado que aparecia justo ao clicar em outra
                        // janela, e sumia ao voltar para o orbe.
                        // Sem exigir `.csd`: com `decorations: false` o GTK nem
                        // sempre põe essa classe, e aí o tema (`.background:backdrop
                        // { background-color: ... }`) vencia — o fundo virava
                        // opaco assim que a janela perdia o foco.
                        b"window.background:not(.popup), \
                          window.background:not(.popup):backdrop, \
                          window.background:not(.popup) decoration, \
                          window.background:not(.popup) decoration:backdrop { \
                            box-shadow: none; \
                            margin: 0; \
                            border: none; \
                            background-color: transparent; \
                            background-image: none; \
                          }",
                    );
                    if std::env::var("ORB_DEBUG_GEOM").is_ok() {
                        let composited = gdk::Screen::default()
                            .map(|sc| sc.is_composited());
                        let depth = window
                            .gtk_window()
                            .ok()
                            .and_then(|w| w.visual())
                            .map(|v| v.depth());
                        eprintln!("[gfx] composited={:?} visual_depth={:?}", composited, depth);
                    }

                    // Sem app_paintable a GtkWindow pinta o fundo do tema por
                    // baixo do webview: o webview fica transparente, e o que
                    // aparece no lugar é o cinza claro do GTK, em forma de
                    // quadrado do tamanho da janela. Com ele ligado, o GTK deixa
                    // de pintar e só sobra o que o CSS da página desenhar.
                    if let Ok(gtk_win) = window.gtk_window() {
                        gtk_win.set_app_paintable(true);

                        // O GTK recalcula a "região opaca" da superfície a cada
                        // mudança de estado (foco/backdrop) e de tamanho, a partir
                        // do fundo do tema. Se ele concluir que a janela é opaca,
                        // o Mutter para de compor o que está atrás e o buffer
                        // transparente vira um quadrado cinza. Zerar a região
                        // sempre que o GTK a recalcula mantém a silhueta redonda.
                        fn clear_opaque_region<W: IsA<gtk::Widget>>(w: &W) {
                            if let Some(gdk_win) = w.window() {
                                gdk_win.set_opaque_region(None);
                            }
                        }
                        gtk_win.connect_state_flags_changed(|w, _| clear_opaque_region(w));
                        gtk_win.connect_style_updated(|w| clear_opaque_region(w));
                        gtk_win.connect_size_allocate(|w, _| clear_opaque_region(w));
                        gtk_win.connect_realize(|w| clear_opaque_region(w));
                        gtk_win.connect_map(|w| clear_opaque_region(w));
                        clear_opaque_region(&gtk_win);

                        // ORB_DEBUG_GEOM=1: a cada troca de foco imprime as
                        // classes CSS da janela e a cor de fundo calculada de
                        // cada widget da árvore, no estado normal e :backdrop.
                        if std::env::var_os("ORB_DEBUG_GEOM").is_some() {
                            fn dump(label: &str, w: &gtk::Widget) {
                                let ctx = w.style_context();
                                let color = |state: gtk::StateFlags| {
                                    ctx.style_property_for_state("background-color", state)
                                        .get::<gdk::RGBA>()
                                        .map(|c| c.to_string())
                                        .unwrap_or_else(|_| "?".into())
                                };
                                let normal = color(gtk::StateFlags::NORMAL);
                                let back = color(gtk::StateFlags::BACKDROP);
                                eprintln!(
                                    "[style] {label}: tipo={} classes={:?} paintable={} bg={normal} bg:backdrop={back}",
                                    w.type_().name(),
                                    ctx.list_classes(),
                                    w.is_app_paintable(),
                                );
                            }
                            fn walk(w: &gtk::Widget, depth: usize) {
                                dump(&format!("{}{}", "  ".repeat(depth), w.widget_name()), w);
                                if let Some(c) = w.downcast_ref::<gtk::Container>() {
                                    for child in c.children() {
                                        walk(&child, depth + 1);
                                    }
                                }
                            }
                            gtk_win.connect_state_flags_changed(|w, _| {
                                eprintln!("[style] estado={:?}", w.state_flags());
                                walk(w.upcast_ref(), 0);
                            });
                        }
                    }

                    if let Some(screen) = gdk::Screen::default() {
                        gtk::StyleContext::add_provider_for_screen(
                            &screen,
                            &provider,
                            gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
                        );
                    }
                }

                #[cfg(target_os = "linux")]
                {
                    use webkit2gtk::{PermissionRequestExt, SettingsExt, WebViewExt};
                    let _ = window.with_webview(|webview| {
                        let wv = webview.inner();
                        // O widget WebKitGTK nasce com fundo opaco (cinza claro do
                        // GTK); sem isso, a área que a janela expõe ao redimensionar
                        // o orbe pisca essa cor em vez de deixar ver o que está atrás
                        // da janela, até o CSS `background: transparent` repintar.
                        wv.set_background_color(&gdk::RGBA::new(0.0, 0.0, 0.0, 0.0));
                        if let Some(settings) = wv.settings() {
                            settings.set_enable_webrtc(true);
                            settings.set_enable_media_stream(true);
                        }
                        wv.connect_permission_request(|_, request| {
                            request.allow();
                            true
                        });
                    });

                    // O Mutter (GNOME) não mantém "always on top" de forma
                    // confiável para clientes Wayland nativos: o orbe some atrás
                    // de qualquer janela que ganhe foco depois dele. Reforçar a
                    // cada perda de foco — só quando ainda está em modo orbe,
                    // senão prende o dashboard no topo também.
                    let app_handle = app.handle().clone();
                    window.on_window_event(move |event| {
                        if let tauri::WindowEvent::Focused(false) = event {
                            let state = app_handle.state::<AppState>();
                            let in_orb = state.orb.lock().map(|a| a.in_orb).unwrap_or(false);
                            if in_orb {
                                if std::env::var_os("ORB_NO_TOPMOST_REFRESH").is_some() {
                                    return;
                                }
                                if let Some(w) = app_handle.get_webview_window("main") {
                                    let _ = w.set_always_on_top(true);
                                    // Reafirmar o topo faz o Mutter recompor a
                                    // superfície, e o WebKitGTK volta a entregar
                                    // o buffer com o cinza opaco do tema: o
                                    // quadrado aparecia exatamente ao clicar em
                                    // outra janela. Repintar o fundo como
                                    // transparente logo depois é o que segura a
                                    // silhueta do orbe.
                                    let _ = w.with_webview(|webview| {
                                        webview.inner().set_background_color(
                                            &gdk::RGBA::new(0.0, 0.0, 0.0, 0.0),
                                        );
                                    });
                                }
                            }
                        }
                    });
                }

                // Não mostra aqui: a janela nasce em 900x620 (tamanho do
                // dashboard) e só o front-end sabe, depois de ler o config.json,
                // se deve virar orbe ou dashboard. Mostrar antes disso pisca um
                // retângulo grande no meio da tela por uma fração de segundo.
                // set_orb_bounds/resize_window chamam show() quando a geometria
                // certa já está aplicada.

                // Só em build de debug: ORB_DEBUG_SCRIPT="expandOrb()" roda o
                // JS dado dentro da página depois de ORB_DEBUG_SCRIPT_DELAY_MS
                // (padrão 3000). Serve para reproduzir hover/expandir/recolher
                // e a troca dashboard<->orbe num teste automatizado, sem mouse.
                #[cfg(debug_assertions)]
                if let Ok(script) = std::env::var("ORB_DEBUG_SCRIPT") {
                    let delay: u64 = std::env::var("ORB_DEBUG_SCRIPT_DELAY_MS")
                        .ok()
                        .and_then(|v| v.parse().ok())
                        .unwrap_or(3000);
                    let w = window.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
                        eprintln!("[debug] eval: {script}");
                        if let Err(e) = w.eval(&script) {
                            eprintln!("[debug] eval falhou: {e}");
                        }
                        tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
                        eprintln!(
                            "[debug] janela pos={:?} tam={:?}",
                            w.outer_position().ok(),
                            w.outer_size().ok()
                        );
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            copy_text,
            insert_text_flow,
            capture_target_window,
            resize_window,
            set_orb_bounds,
            #[cfg(windows)]
            drag_orb_windows,
            save_orb_position,
            set_orb_anchor_coords,
            minimize_window,
            hide_to_tray,
            is_window_hidden,
            quit_app,
            load_config,
            save_config,
            installer_language,
            set_tray_labels,
            register_global_hotkey,
            set_recording_cancel_hotkey,
            local_whisper,
            process_audio_groq,
            test_groq_latency,
            debug_log
        ])
        .run(tauri::generate_context!())
    {
        let msg = format!("Fatal error running OrbVoice: {}", e);
        let _ = std::fs::write("tauri_error.log", &msg);
        eprintln!("{}", msg);
    }
}
