// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    {
        // O protocolo Wayland (xdg-shell) não deixa um cliente escolher sua
        // própria posição na tela nem pedir para ficar sempre acima das
        // outras janelas — isso é decisão exclusiva do compositor, e o
        // Mutter (GNOME) não expõe extensão nenhuma pra isso. Sem XWayland o
        // orbe não tem como se ancorar num canto nem ficar por cima do
        // terminal. set_background_color (lib.rs) cobre o resto do que
        // XWayland deixava capenga (flash cinza ao redimensionar).
        if std::env::var_os("DISPLAY").is_some() && std::env::var_os("GDK_BACKEND").is_none() {
            std::env::set_var("GDK_BACKEND", "x11");
        }
    }

    orbvoice_lib::run();
}
