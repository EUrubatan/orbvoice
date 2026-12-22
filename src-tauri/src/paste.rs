use arboard::Clipboard;
#[cfg(target_os = "windows")]
use std::thread;
use std::time::Duration;

#[cfg(target_os = "windows")]
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL,
};

/// Devolve o foco à janela que estava ativa antes da gravação. Sem isso o
/// Ctrl+V simulado pode acabar dentro do próprio Open Voice Shell (por
/// exemplo quando a gravação foi iniciada clicando na UI em vez do atalho
/// global), colando em lugar nenhum visível.
#[cfg(target_os = "windows")]
fn restore_focus(target_hwnd: isize) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow,
    };

    if target_hwnd == 0 {
        return;
    }
    let target = target_hwnd as HWND;

    unsafe {
        if GetForegroundWindow() == target {
            return;
        }

        let current_thread = GetCurrentThreadId();
        let target_thread = GetWindowThreadProcessId(target, std::ptr::null_mut());

        let attached = target_thread != 0 && target_thread != current_thread
            && AttachThreadInput(current_thread, target_thread, 1) != 0;

        SetForegroundWindow(target);
        BringWindowToTop(target);

        if attached {
            AttachThreadInput(current_thread, target_thread, 0);
        }

        // Dá tempo do gerenciador de janelas do Windows efetivar a troca de
        // foco antes do SendInput sair.
        thread::sleep(Duration::from_millis(40));
    }
}

#[cfg(not(target_os = "windows"))]
fn restore_focus(_target_hwnd: isize) {}

// O bloqueio inclui a escrita e o envio da tecla. Uma segunda colagem
// durante os 300 ms herda o original somente se a primeira ainda é dona do texto.
struct Restore {
    inserted: String,
    original: String,
}

static PENDING: tokio::sync::Mutex<Option<std::sync::Arc<Restore>>> =
    tokio::sync::Mutex::const_new(None);

fn previous_text(current: Option<String>, pending: Option<&Restore>) -> Option<String> {
    match pending {
        Some(old) if current.as_ref() == Some(&old.inserted) => Some(old.original.clone()),
        _ => current,
    }
}

pub async fn copy_only(text: String) -> Result<(), String> {
    let mut pending = PENDING.lock().await;
    tokio::task::spawn_blocking(move || Clipboard::new()?.set_text(text))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    *pending = None;
    Ok(())
}

pub async fn insert_text_flow(text: &str, target_hwnd: isize) -> Result<(), String> {
    if text.is_empty() {
        return Ok(());
    }

    let mut pending = PENDING.lock().await;
    let owned = text.to_string();
    let (_clipboard, current) = tokio::task::spawn_blocking(move || {
        restore_focus(target_hwnd);
        let mut clipboard = Clipboard::new().map_err(|e| e.to_string())?;
        let current = clipboard.get_text().ok();
        clipboard.set_text(owned).map_err(|e| e.to_string())?;
        Ok::<_, String>((clipboard, current))
    })
    .await
    .map_err(|e| e.to_string())??;

    let original = previous_text(current, pending.take().as_deref());
    tokio::time::sleep(Duration::from_millis(30)).await;
    // Se falhar, o texto fica disponível para Ctrl+V manual.
    simulate_paste().await?;

    if let Some(original) = original.filter(|s| s != text) {
        let entry = std::sync::Arc::new(Restore { inserted: text.to_owned(), original });
        *pending = Some(entry.clone());
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            let mut pending = PENDING.lock().await;
            if !pending.as_ref().is_some_and(|old| std::sync::Arc::ptr_eq(old, &entry)) {
                return;
            }
            *pending = None;
            let _ = tokio::task::spawn_blocking(move || {
                if let Ok(mut cb) = Clipboard::new() {
                    if cb.get_text().ok().as_ref() == Some(&entry.inserted) {
                        let _ = cb.set_text(entry.original.clone());
                    }
                }
            }).await;
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colagens_seguidas_preservam_o_original() {
        let first = Restore { inserted: "ditado".into(), original: "anterior".into() };
        assert_eq!(previous_text(Some("ditado".into()), Some(&first)).as_deref(), Some("anterior"));
        assert_eq!(previous_text(Some("outra cópia".into()), Some(&first)).as_deref(), Some("outra cópia"));
        assert_eq!(previous_text(None, Some(&first)), None);
    }
}

#[cfg(target_os = "windows")]
#[inline]
fn make_key_input(vk: u16, key_up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: if key_up { KEYEVENTF_KEYUP } else { 0 },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

#[cfg(target_os = "windows")]
async fn simulate_paste() -> Result<(), String> {
    unsafe {
        let vk_v = 0x56; // Código virtual para 'V'
        
        let inputs = [
            make_key_input(VK_CONTROL, false), // Ctrl Down
            make_key_input(vk_v, false),       // V Down
            make_key_input(vk_v, true),        // V Up
            make_key_input(VK_CONTROL, true),  // Ctrl Up
        ];

        let sent = SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        );

        if sent == inputs.len() as u32 {
            Ok(())
        } else {
            Err("Falha ao enviar evento de teclado via Win32 SendInput".to_string())
        }
    }
}

#[cfg(target_os = "macos")]
async fn simulate_paste() -> Result<(), String> {
    use enigo::{Direction, Enigo, Key, Keyboard, Settings};

    if let Ok(mut enigo) = Enigo::new(&Settings::default()) {
        enigo.key(Key::Meta, Direction::Press).map_err(|e| e.to_string())?;
        let sent = enigo.key(Key::Unicode('v'), Direction::Click);
        let released = enigo.key(Key::Meta, Direction::Release);
        return sent.and(released).map_err(|e| e.to_string());
    }
    Err("macOS keyboard unavailable".into())
}

// GNOME/Mutter recusa XTest silencioso: toda tecla simulada por um app sem
// sessão de portal abre o prompt "Área de trabalho remota" — no KWin isso não
// acontecia. O portal.rs abaixo pede essa permissão pela via oficial UMA vez
// (com PersistMode::ExplicitlyRevoked) e guarda o token para as próximas
// chamadas não pedirem de novo. Se o portal não existir (WM sem
// xdg-desktop-portal) ou a chamada falhar, cai no caminho antigo.
// No GNOME o Xwayland roda com `-enable-ei-portal`: cada conexão X que usa
// XTest vira um pedido "Área de trabalho remota" no portal, sem token para
// lembrar. A sessão própria do portal (RemoteDesktop via ashpd) tem token de
// restauração guardado em ~/.config/orbvoice e, com o app id fixado pelo
// Registry (ver shortcuts.rs), só pergunta na primeira vez. Por isso ela vem
// primeiro; o XTest fica de reserva, com UMA conexão X por processo (o Handy
// faz assim) para no máximo um pedido por execução.
#[cfg(target_os = "linux")]
async fn simulate_paste() -> Result<(), String> {
    let xtest_first = std::env::var_os("ORB_PASTE_XTEST_FIRST").is_some();
    if xtest_first && simulate_paste_xtest() {
        return Ok(());
    }
    match portal::simulate_paste().await {
        Ok(()) => {
            eprintln!("[paste] Ctrl+V enviado pelo portal RemoteDesktop");
            return Ok(());
        }
        Err(e) => eprintln!("[paste] portal RemoteDesktop falhou: {e}"),
    }
    if !xtest_first && simulate_paste_xtest() {
        return Ok(());
    }
    tokio::task::spawn_blocking(simulate_paste_legacy)
        .await
        .map_err(|e| e.to_string())?
}

/// Ctrl+V por XTest (enigo/x11rb), reaproveitando a mesma conexão X enquanto
/// o processo viver. Só conta como sucesso se houver DISPLAY e as três teclas
/// forem aceitas.
#[cfg(target_os = "linux")]
fn simulate_paste_xtest() -> bool {
    use enigo::{Direction, Enigo, Key, Keyboard, Settings};
    use std::sync::Mutex;
    static ENIGO: Mutex<Option<Enigo>> = Mutex::new(None);

    if std::env::var_os("DISPLAY").is_none() {
        return false;
    }
    let Ok(mut guard) = ENIGO.lock() else {
        return false;
    };
    if guard.is_none() {
        match Enigo::new(&Settings::default()) {
            Ok(e) => *guard = Some(e),
            Err(e) => {
                eprintln!("[paste] XTest indisponível (enigo): {e}");
                return false;
            }
        }
    }
    let enigo = guard.as_mut().expect("preenchido acima");
    let steps = [
        enigo.key(Key::Control, Direction::Press),
        enigo.key(Key::Unicode('v'), Direction::Click),
        enigo.key(Key::Control, Direction::Release),
    ];
    let ok = steps.iter().all(|r| r.is_ok());
    if ok {
        eprintln!("[paste] Ctrl+V enviado por XTest");
    } else {
        eprintln!(
            "[paste] XTest falhou: {:?}",
            steps.iter().filter_map(|r| r.as_ref().err()).collect::<Vec<_>>()
        );
        *guard = None;
    }
    ok
}

#[cfg(target_os = "linux")]
fn simulate_paste_legacy() -> Result<(), String> {
    // Fallback no Wayland se disponível (wtype / ydotool)
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        if let Ok(status) = std::process::Command::new("wtype")
            .args(["-M", "ctrl", "-k", "v", "-m", "ctrl"])
            .status()
        {
            if status.success() {
                return Ok(());
            }
        }

        if let Ok(status) = std::process::Command::new("ydotool")
            .args(["key", "29:1", "47:1", "47:0", "29:0"])
            .status()
        {
            if status.success() {
                return Ok(());
            }
        }
    }

    // Fallback no X11 / Xwayland se xdotool estiver instalado
    if let Ok(status) = std::process::Command::new("xdotool")
        .args(["key", "--clearmodifiers", "ctrl+v"])
        .status()
    {
        if status.success() {
            return Ok(());
        }
    }

    Err("Nenhum método de colagem disponível. Use Ctrl+V para colar.".into())
}

#[cfg(target_os = "linux")]
mod portal {
    use ashpd::desktop::remote_desktop::{DeviceType, KeyState, RemoteDesktop, SelectDevicesOptions};
    use ashpd::desktop::{PersistMode, Session};

    // X11 keysyms: Control_L e a letra 'v' (ASCII minúsculo == keysym).
    const KEYSYM_CTRL_L: i32 = 0xffe3;
    const KEYSYM_V: i32 = 0x0076;

    struct OpenSession {
        proxy: RemoteDesktop,
        session: Session<RemoteDesktop>,
    }


    /// O token de restauração vive em `~/.config/orbvoice/`. Não é segredo (só
    /// identifica a sessão já autorizada para este app), mas precisa sobreviver
    /// a reinícios para a permissão parar de ser pedida de novo — e por isso não
    /// pode ficar ao lado do executável: num pacote instalado em /usr/bin a
    /// pasta é somente leitura, a escrita falha calada e o diálogo do portal
    /// volta a cada colagem.
    fn config_dir() -> std::path::PathBuf {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(std::path::PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".config")))
            .unwrap_or_else(|| std::path::PathBuf::from(".config"))
            .join("orbvoice")
    }

    fn token_path() -> std::path::PathBuf {
        config_dir().join("remote_desktop_token")
    }

    /// Caminho antigo, ao lado do executável. Só é lido: quem já autorizou uma
    /// vez não deve ver o diálogo de novo por causa da mudança de lugar.
    fn legacy_token_path() -> Option<std::path::PathBuf> {
        std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|dir| dir.join(".remote_desktop_token")))
    }

    fn read_token_file(path: &std::path::Path) -> Option<String> {
        std::fs::read_to_string(path)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    }

    fn read_saved_token() -> Option<String> {
        read_token_file(&token_path())
            .or_else(|| legacy_token_path().as_deref().and_then(read_token_file))
    }

    fn write_saved_token(token: &str) {
        let path = token_path();
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, token);
    }

    async fn open_session() -> Result<OpenSession, String> {
        // O Registry tem de ser a primeira chamada ao portal nesta conexão.
        // Se o atalho já registrou, isto retorna na hora.
        let _ = crate::shortcuts::ensure_host_app_registered().await;
        let proxy = RemoteDesktop::new().await.map_err(|e| e.to_string())?;
        let session = proxy
            .create_session(Default::default())
            .await
            .map_err(|e| e.to_string())?;

        let saved_token = read_saved_token();
        let mut options = SelectDevicesOptions::default()
            .set_devices(ashpd::enumflags2::BitFlags::from(DeviceType::Keyboard))
            .set_persist_mode(PersistMode::ExplicitlyRevoked);
        if let Some(token) = saved_token.as_deref() {
            options = options.set_restore_token(token);
        }
        proxy
            .select_devices(&session, options)
            .await
            .map_err(|e| e.to_string())?;

        let response = proxy
            .start(&session, None, Default::default())
            .await
            .map_err(|e| e.to_string())?
            .response()
            .map_err(|e| e.to_string())?;

        if let Some(new_token) = response.restore_token() {
            write_saved_token(new_token);
        }

        Ok(OpenSession { proxy, session })
    }

    pub async fn simulate_paste() -> Result<(), String> {
        // Uma sessão por colagem, fechada logo em seguida: enquanto uma sessão
        // RemoteDesktop existe o GNOME mostra o ícone de "área de trabalho
        // remota" na barra superior. Abrir de novo usa o token salvo, sem
        // diálogo.

        let open = open_session().await?;
        let send = |keysym: i32, state: KeyState| {
            open.proxy
                .notify_keyboard_keysym(&open.session, keysym, state, Default::default())
        };
        let result = async {
            send(KEYSYM_CTRL_L, KeyState::Pressed).await?;
            send(KEYSYM_V, KeyState::Pressed).await?;
            send(KEYSYM_V, KeyState::Released).await?;
            send(KEYSYM_CTRL_L, KeyState::Released).await
        }
        .await;

        // Sem espera fixa aqui: cada `notify_keyboard_keysym` acima só volta
        // depois de o compositor responder, e a resposta do mutter chega
        // depois de a tecla entrar na fila de entrada dele. O Close vai pela
        // mesma conexão D-Bus, na ordem, e o mutter solta o teclado virtual
        // pela mesma fila — as teclas já enfileiradas seguem em frente.
        if let Err(e) = open.session.close().await {
            eprintln!("[paste] fechar sessão do portal falhou: {e}");
        }

        result.map_err(|e| e.to_string())
    }
}
