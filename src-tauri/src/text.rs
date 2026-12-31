/// Returns at most `max_bytes` of `text`, never splitting a multi-byte character.
/// (Slicing mid-character panics, which aborts the whole app in release builds.)
pub fn truncate_utf8(text: &str, max_bytes: usize) -> &str {
    let mut end = text.len().min(max_bytes);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

#[cfg(test)]
mod tests {
    use super::truncate_utf8;

    #[test]
    fn never_splits_a_multibyte_character() {
        // 'a' is 1 byte and each 'é' is 2, so byte 4 falls inside the second 'é'.
        assert_eq!(truncate_utf8("aéé", 4), "aé");
        assert_eq!(truncate_utf8("🦙", 3), "");
    }

    #[test]
    fn keeps_text_within_the_limit_and_cuts_at_exact_boundaries() {
        assert_eq!(truncate_utf8("aéé", 5), "aéé");
        assert_eq!(truncate_utf8("aéé", 3), "aé");
        assert_eq!(truncate_utf8("abc", 100), "abc");
    }
}
