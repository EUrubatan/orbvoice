//! Atalho global no Wayland.
//!
//! O plugin global-shortcut do Tauri usa XGrabKey, que só enxerga teclas
//! entregues a clientes X. Numa sessão Wayland com terminais nativos (Ghostty,
//! Foot, Alacritty em modo wayland) o atalho é registrado com sucesso e nunca
//! dispara — foi exatamente o que o log mostrou. O caminho oficial é o portal
//! org.freedesktop.portal.GlobalShortcuts: o compositor é quem escuta a tecla e
//! avisa o app por D-Bus.
//!
//! O registro pelo plugin continua acontecendo em paralelo: no X11 e no Windows
//! ele é o que funciona, e lá este módulo nem é compilado.

use ashpd::desktop::global_shortcuts::{GlobalShortcuts, NewShortcut};
use futures_util::StreamExt;
use tauri::{AppHandle, Emitter};

/// App id que o portal usa para guardar permissões. Tem de bater com o nome do
/// arquivo .desktop (`com.orbvoice.app.desktop`), senão o GNOME não acha o
/// nome e o ícone para mostrar no diálogo de atalhos.
pub const APP_ID: &str = "com.orbvoice.app";

/// Argumento com que o atalho personalizado do GNOME relança o binário. A
/// instância viva o recebe pelo plugin single-instance e dispara o ditado.
pub const HOTKEY_ARG: &str = "--hotkey";

/// Caminho da tecla personalizada no gsettings (media-keys).
const GNOME_KEYBINDING_PATH: &str =
    "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/orbvoice/";

/// No GNOME o portal GlobalShortcuts depende de um diálogo do
/// gnome-control-center que cai com SEGV (50.4); a tecla personalizada do
/// próprio GNOME é o caminho confiável. Em outros desktops (KDE etc.) o portal
/// funciona bem e continua sendo usado.
pub fn prefer_gnome_keybinding() -> bool {
    if std::env::var_os("ORB_FORCE_PORTAL_HOTKEY").is_some() {
        return false;
    }
    std::env::var("XDG_CURRENT_DESKTOP")
        .map(|d| d.to_ascii_lowercase().contains("gnome"))
        .unwrap_or(false)
        && which_gsettings().is_some()
}

fn which_gsettings() -> Option<std::path::PathBuf> {
    std::env::var_os("PATH").and_then(|path| {
        std::env::split_paths(&path)
            .map(|dir| dir.join("gsettings"))
            .find(|candidate| candidate.is_file())
    })
}

/// Modificador reconhecido numa parte do atalho ("Ctrl", "Shift", ...).
#[derive(Clone, Copy)]
enum Modifier {
    Control,
    Shift,
    Alt,
    Super,
}

fn parse_modifier(part: &str) -> Option<Modifier> {
    match part.to_ascii_lowercase().as_str() {
        "ctrl" | "control" => Some(Modifier::Control),
        "shift" => Some(Modifier::Shift),
        "alt" | "option" => Some(Modifier::Alt),
        "super" | "meta" | "cmd" | "command" | "win" => Some(Modifier::Super),
        _ => None,
    }
}

/// Converte o nome de tecla que o front-end manda (`e.key` em maiúsculas:
/// "SPACE", "F8", "V", "ARROWUP", ",") para o nome de keysym X11/GDK que o
/// GNOME e o portal esperam ("space", "F8", "v", "Up", "comma").
///
/// Keysym diferencia maiúscula de minúscula: "f8" não existe, e a UI dizia
/// "registrado" enquanto a tecla nunca disparava. Letras saem em minúscula
/// (é o keysym da tecla sem Shift); o que não está na tabela é devolvido
/// como veio.
fn keysym_name(part: &str) -> String {
    let lower = part.to_ascii_lowercase();
    let fixed = match lower.as_str() {
        "space" | " " => "space",
        "enter" | "return" => "Return",
        "escape" | "esc" => "Escape",
        "tab" => "Tab",
        "backspace" => "BackSpace",
        "delete" | "del" => "Delete",
        "insert" | "ins" => "Insert",
        "home" => "Home",
        "end" => "End",
        "pageup" => "Page_Up",
        "pagedown" => "Page_Down",
        "arrowup" | "up" => "Up",
        "arrowdown" | "down" => "Down",
        "arrowleft" | "left" => "Left",
        "arrowright" | "right" => "Right",
        "capslock" => "Caps_Lock",
        "numlock" => "Num_Lock",
        "scrolllock" => "Scroll_Lock",
        "printscreen" | "print" => "Print",
        "pause" => "Pause",
        "contextmenu" | "menu" => "Menu",
        "comma" | "," => "comma",
        "period" | "." => "period",
        "minus" | "-" => "minus",
        "equal" | "=" => "equal",
        "plus" => "plus",
        "slash" | "/" => "slash",
        "backslash" | "\\" => "backslash",
        "semicolon" | ";" => "semicolon",
        "quote" | "'" => "apostrophe",
        "backquote" | "`" => "grave",
        "bracketleft" | "[" => "bracketleft",
        "bracketright" | "]" => "bracketright",
        _ => "",
    };
    if !fixed.is_empty() {
        return fixed.to_string();
    }
    // F1..F35: a letra F é maiúscula no keysym.
    if let Some(num) = lower.strip_prefix('f') {
        if !num.is_empty() && num.chars().all(|c| c.is_ascii_digit()) {
            return format!("F{num}");
        }
    }
    // Numpad0..Numpad9 do front-end viram KP_0..KP_9.
    if let Some(num) = lower.strip_prefix("numpad") {
        if num.len() == 1 && num.chars().all(|c| c.is_ascii_digit()) {
            return format!("KP_{num}");
        }
    }
    // Letra ou dígito solto: keysym da tecla sem Shift é a minúscula.
    if lower.chars().count() == 1 {
        return lower;
    }
    part.to_string()
}

/// Separa "Ctrl+Space" em (modificadores, tecla principal). A tecla é
/// `None` quando só há modificadores.
fn split_hotkey(hotkey: &str) -> (Vec<Modifier>, Option<String>) {
    let mut mods = Vec::new();
    let mut key = None;
    for part in hotkey.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        match parse_modifier(part) {
            Some(m) => mods.push(m),
            None => key = Some(keysym_name(part)),
        }
    }
    (mods, key)
}

/// Converte "Ctrl+Space" para o formato de tecla do GNOME ("<Control>space").
/// Só os modificadores são normalizados; o nome da tecla segue a caixa do
/// keysym (ver `keysym_name`).
fn to_gnome_binding(hotkey: &str) -> String {
    let (mods, key) = split_hotkey(hotkey);
    let mut out = String::new();
    for m in mods {
        out.push_str(match m {
            Modifier::Control => "<Control>",
            Modifier::Shift => "<Shift>",
            Modifier::Alt => "<Alt>",
            Modifier::Super => "<Super>",
        });
    }
    out.push_str(key.as_deref().unwrap_or(""));
    out
}

/// Cita um caminho para o gnome-settings-daemon, que divide o comando da
/// tecla no estilo shell: sem aspas, um caminho com espaço vira dois
/// argumentos. Aspas simples com o escape `'\''` valem para qualquer byte.
fn shell_quote(path: &std::path::Path) -> String {
    let raw = path.to_string_lossy();
    format!("'{}'", raw.replace('\'', "'\\''"))
}

/// Embrulha um texto como literal de string do GVariant, para `gsettings set`.
/// Sem isso, um valor que começa com aspa simples (o caminho citado do
/// binário) é lido como literal e o ` --hotkey` que sobra vira "expected end
/// of input" — a tecla do GNOME nunca era gravada.
fn gvariant_string(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

fn gsettings(args: &[&str]) -> Result<String, String> {
    let gs = which_gsettings().ok_or("gsettings não encontrado")?;
    let out = std::process::Command::new(gs)
        .args(args)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Registra (ou atualiza) a tecla personalizada do GNOME que chama este
/// binário com --hotkey. Idempotente: pode ser chamada a cada arranque e a
/// cada troca de atalho nas configurações.
pub fn install_gnome_keybinding(hotkey: &str, name: &str) -> Result<(), String> {
    let binding = to_gnome_binding(hotkey);
    if binding.is_empty() || binding.ends_with('>') {
        return Err(format!("'{hotkey}' não tem uma tecla principal"));
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let command = format!("{} {}", shell_quote(&exe), HOTKEY_ARG);

    // Lista de caminhos ativos: acrescenta o nosso se ainda não estiver lá.
    let mut paths = read_keybinding_list()?;
    let listed = paths.iter().any(|p| p == GNOME_KEYBINDING_PATH);

    let schema = custom_keybinding_schema();
    // Roda a cada arranque: se a tecla e o comando gravados já são estes, não
    // reescreve nada. Cada gravação no dconf faz o gnome-settings-daemon
    // soltar e capturar as teclas de novo.
    if listed && keybinding_matches(&schema, &binding, &command) {
        let value = gvariant_string(name);
        if !gsettings(&["get", &schema, "name"]).is_ok_and(|current| current.trim() == value) {
            gsettings(&["set", &schema, "name", &value])?;
        }
        return Ok(());
    }
    if !listed {
        paths.push(GNOME_KEYBINDING_PATH.to_string());
        write_keybinding_list(&paths)?;
    }
    let written = gsettings(&["set", &schema, "name", &gvariant_string(name)])
        .and_then(|_| gsettings(&["set", &schema, "command", &gvariant_string(&command)]))
        .and_then(|_| gsettings(&["set", &schema, "binding", &binding]));
    if let Err(e) = written {
        // Não deixar uma entrada pela metade (sem comando ou com a tecla
        // antiga) na lista do GNOME: o chamador vai cair no portal.
        if let Err(cleanup) = remove_gnome_keybinding() {
            eprintln!("[hotkey] limpar a tecla do GNOME após a falha também falhou: {cleanup}");
        }
        return Err(e);
    }
    Ok(())
}

/// Compara a tecla e o comando gravados com os esperados. Na dúvida (leitura
/// falhou, formato diferente) responde `false` e o chamador regrava.
fn keybinding_matches(schema: &str, binding: &str, command: &str) -> bool {
    let unquote = |v: String| v.trim().trim_matches('\'').to_string();
    let same_binding = gsettings(&["get", schema, "binding"])
        .map(|v| unquote(v) == binding)
        .unwrap_or(false);
    if !same_binding {
        return false;
    }
    gsettings(&["get", schema, "command"])
        .map(|v| {
            let v = v.trim();
            v == gvariant_string(command) || v == format!("'{command}'")
        })
        .unwrap_or(false)
}

fn custom_keybinding_schema() -> String {
    format!(
        "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:{GNOME_KEYBINDING_PATH}"
    )
}

/// Lê a lista `custom-keybindings` do GNOME já separada em caminhos.
fn read_keybinding_list() -> Result<Vec<String>, String> {
    let list = gsettings(&[
        "get",
        "org.gnome.settings-daemon.plugins.media-keys",
        "custom-keybindings",
    ])?;
    Ok(list
        .trim_start_matches("@as ")
        .trim_matches(|c| c == '[' || c == ']')
        .split(',')
        .map(|p| p.trim().trim_matches('\'').to_string())
        .filter(|p| !p.is_empty())
        .collect())
}

fn write_keybinding_list(paths: &[String]) -> Result<(), String> {
    let value = format!(
        "[{}]",
        paths
            .iter()
            .map(|p| format!("'{p}'"))
            .collect::<Vec<_>>()
            .join(", ")
    );
    gsettings(&[
        "set",
        "org.gnome.settings-daemon.plugins.media-keys",
        "custom-keybindings",
        &value,
    ])
    .map(|_| ())
}

/// Tira a tecla personalizada do GNOME: sai da lista de caminhos ativos e as
/// chaves (name, command, binding) são zeradas. Idempotente; sem gsettings
/// ou sem a entrada, não faz nada.
pub fn remove_gnome_keybinding() -> Result<(), String> {
    if which_gsettings().is_none() {
        return Ok(());
    }
    let paths = read_keybinding_list()?;
    if paths.iter().any(|p| p == GNOME_KEYBINDING_PATH) {
        let rest: Vec<String> = paths
            .into_iter()
            .filter(|p| p != GNOME_KEYBINDING_PATH)
            .collect();
        write_keybinding_list(&rest)?;
        eprintln!("[hotkey] tecla personalizada do GNOME removida");
    }
    gsettings(&["reset-recursively", &custom_keybinding_schema()]).map(|_| ())
}

static HOST_APP: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();

/// Apresenta o processo ao portal como `com.orbvoice.app`.
///
/// Fora de sandbox (Flatpak/Snap) o xdg-desktop-portal não sabe quem somos, e
/// o GlobalShortcuts recusa com "An app id is required" — era o que o log
/// mostrava. O portal Registry (xdg-desktop-portal >= 1.20) existe justamente
/// para o app de host se identificar. Precisa ser a PRIMEIRA chamada feita ao
/// portal nesta conexão D-Bus, por isso é uma OnceCell que todo módulo que
/// fala com o portal (atalho, colagem) espera antes de seguir.
///
/// Só o sucesso fica memoizado: uma falha transitória (portal ainda subindo)
/// é tentada de novo na próxima chamada, em vez de desligar o portal até o
/// app reiniciar.
pub async fn ensure_host_app_registered() -> Result<(), String> {
    HOST_APP
        .get_or_try_init(|| async {
            let app_id = ashpd::AppID::try_from(APP_ID).map_err(|e| e.to_string())?;
            match ashpd::register_host_app(app_id).await {
                Ok(()) => {
                    eprintln!("[portal] registrado como {APP_ID}");
                    Ok(())
                }
                Err(e) => {
                    eprintln!("[portal] registro como {APP_ID} falhou: {e}");
                    Err(e.to_string())
                }
            }
        })
        .await
        .map(|_| ())
}

/// Identificador do atalho dentro da sessão do portal. O compositor usa isso
/// para saber qual atalho disparou, e o GNOME o guarda entre reinícios.
const SHORTCUT_ID: &str = "toggle-dictation";

/// Converte "Ctrl+Space" para o formato da especificação XDG shortcuts
/// ("CTRL+space"): modificadores em maiúsculas e a tecla com o nome de
/// keysym do xkb, que diferencia caixa ("F8", "space", "Return").
fn to_xdg_trigger(hotkey: &str) -> String {
    let (mods, key) = split_hotkey(hotkey);
    let mut parts: Vec<String> = mods
        .into_iter()
        .map(|m| match m {
            Modifier::Control => "CTRL",
            Modifier::Shift => "SHIFT",
            Modifier::Alt => "ALT",
            Modifier::Super => "LOGO",
        }
        .to_string())
        .collect();
    if let Some(key) = key {
        parts.push(key);
    }
    parts.join("+")
}

/// Mantém a sessão do portal viva e repassa os disparos como os mesmos eventos
/// que o plugin emite, para o front-end não precisar saber de onde vieram.
///
/// Só retorna quando a sessão morre; o chamador roda isto numa task própria.
pub async fn listen(app: AppHandle, hotkey: String, description: String) -> Result<(), String> {
    let trigger = to_xdg_trigger(&hotkey);
    // Sem isso o portal costuma responder NotAllowed ("An app id is
    // required"), mas não é fatal: um portal antigo, sem Registry, ainda pode
    // aceitar o atalho. Segue em frente e deixa o BindShortcuts decidir.
    if let Err(e) = ensure_host_app_registered().await {
        eprintln!("[hotkey] seguindo sem registro no portal Registry: {e}");
    }
    let proxy = GlobalShortcuts::new().await.map_err(|e| e.to_string())?;
    let session = proxy
        .create_session(Default::default())
        .await
        .map_err(|e| e.to_string())?;

    // O GNOME guarda o que já foi concedido a este app id. Pedir de novo a cada
    // arranque faz o portal cancelar a requisição inteira ("didn't succeed with
    // no information") e o app fica sem atalho nenhum. Só chama BindShortcuts
    // quando ListShortcuts não devolve o nosso id.
    let already_bound = match proxy.list_shortcuts(&session, Default::default()).await {
        Ok(request) => match request.response() {
            Ok(list) => {
                eprintln!("[hotkey] portal ListShortcuts: {:?}", list.shortcuts());
                list.shortcuts().iter().any(|s| s.id() == SHORTCUT_ID)
            }
            Err(e) => {
                eprintln!("[hotkey] portal ListShortcuts falhou: {e}");
                false
            }
        },
        Err(e) => {
            eprintln!("[hotkey] portal ListShortcuts indisponível: {e}");
            false
        }
    };

    if already_bound {
        eprintln!("[hotkey] portal já tinha o atalho concedido, reaproveitando");
    } else {
        // O diálogo de aprovação do GNOME (gnome-control-center-global-
        // shortcuts-provider) aprova sozinho o que já está salvo e em seguida
        // cai com SEGV ao fechar a janela (GNOME 50.4). A resposta chega ou
        // não dependendo de quem ganha a corrida — por isso o bind tenta de
        // novo algumas vezes antes de desistir.
        let mut last_err = String::new();
        let mut bound = false;
        for attempt in 1..=4u32 {
            let shortcut = NewShortcut::new(SHORTCUT_ID, description.as_str())
                .preferred_trigger(&*trigger);
            let result = match proxy
                .bind_shortcuts(&session, &[shortcut], None, Default::default())
                .await
            {
                Ok(request) => request.response().map(|_| ()).map_err(|e| e.to_string()),
                Err(e) => Err(e.to_string()),
            };
            match result {
                Ok(()) => {
                    bound = true;
                    break;
                }
                Err(e) => {
                    eprintln!("[hotkey] portal BindShortcuts tentativa {attempt} falhou: {e}");
                    last_err = e;
                    tokio::time::sleep(std::time::Duration::from_millis(400 * attempt as u64))
                        .await;
                }
            }
        }
        if !bound {
            return Err(last_err);
        }

        eprintln!("[hotkey] portal concedeu o atalho, gatilho preferido '{trigger}'");
    }

    eprintln!("[hotkey] portal GlobalShortcuts ligado");

    let mut activated = proxy.receive_activated().await.map_err(|e| e.to_string())?;
    let mut deactivated = proxy
        .receive_deactivated()
        .await
        .map_err(|e| e.to_string())?;

    loop {
        tokio::select! {
            event = activated.next() => match event {
                Some(e) if e.shortcut_id() == SHORTCUT_ID => {
                    eprintln!("[hotkey] portal disparou (pressed)");
                    let _ = app.emit("hotkey-down", ());
                }
                Some(_) => {}
                None => break,
            },
            event = deactivated.next() => match event {
                Some(e) if e.shortcut_id() == SHORTCUT_ID => {
                    let _ = app.emit("hotkey-up", ());
                }
                Some(_) => {}
                None => break,
            },
        }
    }

    eprintln!("[hotkey] sessão do portal encerrada");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tecla_principal_mantem_a_caixa_do_keysym() {
        assert_eq!(to_gnome_binding("Ctrl+Space"), "<Control>space");
        assert_eq!(to_gnome_binding("Ctrl+SPACE"), "<Control>space");
        assert_eq!(to_gnome_binding("F8"), "F8");
        assert_eq!(to_gnome_binding("Alt+f8"), "<Alt>F8");
        assert_eq!(to_gnome_binding("Alt+V"), "<Alt>v");
        assert_eq!(to_gnome_binding("Ctrl+Shift+ENTER"), "<Control><Shift>Return");
        assert_eq!(to_gnome_binding("Super+ARROWUP"), "<Super>Up");
        assert_eq!(to_gnome_binding("Ctrl+,"), "<Control>comma");
        assert_eq!(to_gnome_binding("Ctrl+Shift"), "<Control><Shift>");
    }

    #[test]
    fn gatilho_xdg_segue_a_mesma_tabela() {
        assert_eq!(to_xdg_trigger("Ctrl+Space"), "CTRL+space");
        assert_eq!(to_xdg_trigger("Super+F8"), "LOGO+F8");
        assert_eq!(to_xdg_trigger("Alt+V"), "ALT+v");
    }

    #[test]
    fn caminho_com_espaco_e_aspas_vai_citado() {
        let p = std::path::Path::new("/opt/Orb Voice/it's/orbvoice");
        assert_eq!(shell_quote(p), "'/opt/Orb Voice/it'\\''s/orbvoice'");
        assert_eq!(
            gvariant_string(&format!("{} --hotkey", shell_quote(p))),
            "\"'/opt/Orb Voice/it'\\\\''s/orbvoice' --hotkey\""
        );
        assert_eq!(gvariant_string(r#"a"b\c"#), r#""a\"b\\c""#);
    }
}
