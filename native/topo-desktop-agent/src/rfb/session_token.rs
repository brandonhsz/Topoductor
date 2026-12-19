//! The secret Topo writes before any RFB byte, so only Topo's own stream can reach the desktop.

/// 16 random bytes as hex; Topo sends exactly these characters first on the connection.
pub const TOKEN_LEN: usize = 32;

pub fn generate_token() -> Result<String, String> {
    let mut bytes = [0u8; TOKEN_LEN / 2];
    getrandom::getrandom(&mut bytes).map_err(|error| error.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Compares without early exit so timing does not leak how many bytes matched.
pub fn tokens_match(expected: &str, received: &[u8; TOKEN_LEN]) -> bool {
    expected.len() == TOKEN_LEN
        && expected
            .bytes()
            .zip(received)
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_token_is_lowercase_hex() {
        let token = generate_token().unwrap();
        assert_eq!(token.len(), TOKEN_LEN);
        assert!(token
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    }

    #[test]
    fn only_the_exact_token_matches() {
        let token = generate_token().unwrap();
        let mut received = [0u8; TOKEN_LEN];
        received.copy_from_slice(token.as_bytes());
        assert!(tokens_match(&token, &received));
        received[TOKEN_LEN - 1] ^= 1;
        assert!(!tokens_match(&token, &received));
    }
}
