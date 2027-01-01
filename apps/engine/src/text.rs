//! What comes from outside, made harmless or refused. The rules for addresses are those of the API (`site-input.ts`); the
//! tests of both hold the same examples.

/// The domain shop websites live under; the placeholder of the tile's file counts as none.
pub fn zone(setting: Option<&str>) -> Option<String> {
    let zone = setting?.trim().to_ascii_lowercase();
    let part = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && !p.starts_with('-') && !p.ends_with('-');
    let parts: Vec<&str> = zone.split('.').collect();
    let last = parts.last()?;
    (parts.len() >= 2 && parts.iter().all(|p| part(p)) && last.len() >= 2 && last.bytes().all(|b| b.is_ascii_lowercase()) && *last != "invalid").then_some(zone)
}

pub fn is_slug(s: &str) -> bool {
    (3..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && !s.starts_with('-') && !s.ends_with('-') && !s.contains("--")
}

/// The shop a visitor's host names, when it is one label under the zone; none for every other host.
pub fn slug_of_host(host: &str, zone: Option<&str>) -> Option<String> {
    let host = host.to_ascii_lowercase();
    let name = host.split_once(':').map_or(host.as_str(), |(n, port)| if port.bytes().all(|b| b.is_ascii_digit()) { n } else { "" });
    let slug = name.strip_suffix('.').unwrap_or(name).strip_suffix(zone?)?.strip_suffix('.')?;
    is_slug(slug).then(|| slug.to_owned())
}

/// Words without control characters or marks that turn the direction of writing; line breaks stay where `lines` says so.
/// None when it is longer than `most` letters.
pub fn words(text: &str, most: usize, lines: bool) -> Option<String> {
    let plain: String = text
        .replace("\r\n", "\n")
        .chars()
        .map(|c| if (c.is_control() && !(lines && c == '\n')) || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}') { ' ' } else { c })
        .collect();
    let plain = plain.trim();
    (plain.chars().count() <= most).then(|| plain.to_owned())
}

/// Ten digits of an Indian mobile number, however they were written.
pub fn mobile(text: &str) -> Option<String> {
    let plain: String = text.chars().filter(|c| !matches!(c, ' ' | '-')).collect();
    let ten = plain.strip_prefix("+91").or_else(|| plain.strip_prefix("91").filter(|r| r.len() == 10)).or_else(|| plain.strip_prefix('0')).unwrap_or(&plain);
    (ten.len() == 10 && ten.bytes().all(|b| b.is_ascii_digit()) && ten.as_bytes()[0] >= b'6').then(|| ten.to_owned())
}

/// "1234567.50" as ₹12,34,567.50; whole rupees without paise, as on the shop's list.
pub fn rupees(amount: &str) -> String {
    let (whole, paise) = amount.split_once('.').unwrap_or((amount, "00"));
    let (front, last) = whole.split_at(whole.len().saturating_sub(3));
    let mut out = String::from("₹");
    for (i, c) in front.chars().enumerate() {
        out.push(c);
        if (front.len() - i) % 2 == 1 {
            out.push(',');
        }
    }
    out.push_str(last);
    if paise != "00" {
        out.push('.');
        out.push_str(paise);
    }
    out
}

pub fn rupees_of(paise: i64) -> String {
    rupees(&money(paise))
}

/// Paise as the database writes an amount.
pub fn money(paise: i64) -> String {
    format!("{}.{:02}", paise / 100, paise % 100)
}

pub fn escaped(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' | '<' | '>' | '"' | '\'' => out.push_str(&format!("&#{};", c as u32)),
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_shop_in_a_host_under_the_zone_and_in_no_other() {
        assert_eq!(slug_of_host("Murugan.Sites.test:443", Some("sites.test")).as_deref(), Some("murugan"));
        for h in ["sites.test", "a.b.sites.test", "murugan.sites.test.evil.in", "muruganxsites.test", "one.webshopify.in", "", "murugan.sites.test:x"] {
            assert_eq!(slug_of_host(h, Some("sites.test")), None, "{h}");
        }
        assert_eq!(slug_of_host("murugan.sites.test", None), None);
    }

    #[test]
    fn knows_an_address_and_a_zone() {
        for s in ["murugan-stores", "abc", "a1b"] {
            assert!(is_slug(s), "{s}");
        }
        for s in ["ab", "-abc", "abc-", "a--b", "a.b", "Abc", "முருகன்"] {
            assert!(!is_slug(s), "{s}");
        }
        assert_eq!(zone(Some(" Sites.Test ")).as_deref(), Some("sites.test"));
        for z in [None, Some(""), Some("sites.invalid"), Some("a b.in"), Some("in"), Some("x..in")] {
            assert_eq!(zone(z), None, "{z:?}");
        }
    }

    #[test]
    fn reads_a_mobile_number() {
        for n in ["9876543210", "+91 98765-43210", "919876543210", "09876543210"] {
            assert_eq!(mobile(n).as_deref(), Some("9876543210"), "{n}");
        }
        for n in ["", "12345", "5876543210", "98765432101", "98765x3210", "௯876543210"] {
            assert_eq!(mobile(n), None, "{n}");
        }
    }

    #[test]
    fn writes_rupees() {
        for (a, b) in [("0.00", "₹0"), ("62.50", "₹62.50"), ("999.00", "₹999"), ("1234.00", "₹1,234"), ("1234567.05", "₹12,34,567.05"), ("100000.00", "₹1,00,000")] {
            assert_eq!(rupees(a), b);
        }
    }

    #[test]
    fn cleans_and_escapes() {
        assert_eq!(words(" a\u{202e}b\x1b[31m\r\nc ", 100, true).as_deref(), Some("a b [31m\nc"));
        assert_eq!(words("a\nb", 100, false).as_deref(), Some("a b"));
        assert_eq!(words("அஆஇ", 3, false).as_deref(), Some("அஆஇ"));
        assert_eq!(words("abcd", 3, false), None);
        assert_eq!(escaped("<b>\"'&"), "&#60;b&#62;&#34;&#39;&#38;");
    }
}
