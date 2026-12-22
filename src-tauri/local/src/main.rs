// Auxiliar do Electron. Um pedido por processo, sem arquivos de áudio temporários.
use serde_json::json;
use std::path::PathBuf;

fn main() -> Result<(), String> {
    let mut args = std::env::args_os().skip(1).map(PathBuf::from);
    let dir = args.next().ok_or("Falta o diretório dos modelos.")?;
    let request = serde_json::from_reader(std::io::stdin()).map_err(|e| e.to_string())?;
    let result = orb_whisper::run(&dir, request, args.next().as_deref(), |percent| {
        println!("{}", json!({ "percent": percent }));
    });
    println!(
        "{}",
        match result {
            Ok(data) => json!({ "data": data }),
            Err(error) => json!({ "error": error }),
        }
    );
    Ok(())
}
