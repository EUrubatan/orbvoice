use std::collections::HashMap;

// O Whisper lê o prompt como texto anterior ao áudio. Dê prioridade aos
// exemplos e aos termos mais recentes, sem enviar frases ao tradutor.
pub fn transcription_prompt(words: &[String], examples: &HashMap<String, String>) -> String {
    // Aproximação para ditado técnico em português, sem embutir o tokenizador
    // no aplicativo. A Groq aceita até 224 tokens, não 224 palavras.
    const BUDGET_BYTES: usize = 224 * 2;
    let mut remaining = BUDGET_BYTES;
    let mut phrases = Vec::new();
    let mut terms = Vec::new();
    for word in words
        .iter()
        .rev()
        .map(|w| w.trim())
        .filter(|w| !w.is_empty())
    {
        if let Some(example) = examples.get(word) {
            let phrase = example.trim();
            if phrase.contains(word) && phrase.len() + 2 <= remaining {
                remaining -= phrase.len() + 2;
                phrases.push(phrase);
                continue;
            }
        }
        terms.push(word);
    }
    let mut prompt = String::new();
    for word in terms {
        if word.len() + 2 <= remaining {
            remaining -= word.len() + 2;
            if !prompt.is_empty() {
                prompt.push_str(", ");
            }
            prompt.push_str(word);
        }
    }
    if !prompt.is_empty() {
        prompt.push('.');
    }
    for phrase in phrases.into_iter().rev() {
        if !prompt.is_empty() {
            prompt.push(' ');
        }
        prompt.push_str(phrase);
        if !phrase.ends_with(['.', '!', '?']) {
            prompt.push('.');
        }
    }
    prompt
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn examples_only_for_active_terms_with_the_requested_spelling() {
        let words = ["Ágata".into(), "Zeta".into()];
        let examples = HashMap::from([
            ("Ágata".into(), "Abri o Ágata".into()),
            ("Zeta".into(), "Projeto zeta.".into()),
            ("Outro".into(), "Usei Outro.".into()),
        ]);
        assert_eq!(
            transcription_prompt(&words, &examples),
            "Zeta. Abri o Ágata."
        );
        assert!(transcription_prompt(&[], &examples).is_empty());
    }

    #[test]
    fn long_dictionary_prioritizes_examples_and_recent_whole_terms() {
        let mut words = vec!["Órbita".into()];
        words.extend((0..200).map(|i| format!("termo{i}")));
        let examples = HashMap::from([("Órbita".into(), "Já viu o Órbita?".into())]);
        let prompt = transcription_prompt(&words, &examples);
        assert!(prompt.len() <= 448);
        assert!(prompt.contains("termo199"));
        assert!(!prompt.contains("termo0,"));
        assert!(prompt.ends_with("Já viu o Órbita?"));
    }
}
