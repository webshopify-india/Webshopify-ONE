//! Goods a shop may not put on its website (ADR-050). The laws call nearly everything an advertisement, a label or a notice
//! included, so a name with a price is not taken for less. What decides is the HSN code, and for goods whose law knows no
//! exception also the name, as many shops give no code. The sources are RC-109 to RC-114 in the Research-Verification-Log.

use regex::Regex;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

/// By the beginning of the code: tobacco, and since 2022 products with nicotine (2404); electronic cigarettes; pan masala,
/// often with tobacco, and the code does not say; infant food; alcohol, but not vinegar (2209); medicines.
fn by_code(code: &str) -> Option<&'static str> {
    const CODES: [(&str, &str); 12] = [
        ("24", "tobacco"), ("854340", "tobacco"), ("21069020", "tobacco"), ("190110", "infant"),
        ("2203", "alcohol"), ("2204", "alcohol"), ("2205", "alcohol"), ("2206", "alcohol"), ("2207", "alcohol"), ("2208", "alcohol"),
        ("3003", "medicine"), ("3004", "medicine"),
    ];
    CODES.iter().find(|(start, _)| code.starts_with(start)).map(|(_, why)| *why)
}

static BY_NAME: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
    let word = |list: &str| Regex::new(&format!(r"(?i)(?:^|[^\p{{L}}\p{{M}}\p{{N}}])(?:{list})(?:$|[^\p{{L}}\p{{M}}\p{{N}}])")).expect("a fixed pattern");
    // Tamil words take endings; they count from their beginning.
    let stem = |list: &str| Regex::new(&format!(r"(?:^|[^\p{{L}}\p{{M}}])(?:{list})")).expect("a fixed pattern");
    vec![
        (word("(?:e-?)?cigar(?:ette|et|illo)?s?|be{1,2}di(?:e?s)?|bidis?|biris?|tobacco|gut(?:k|kh)a|pan ?masala|paan ?masala|khaini|zarda|snuff|hookah|hukkah?|shisha|vapes?|nicotine|gold flake|marlboro|navy cut|cool lip"), "tobacco"),
        (stem("சிகரெட்|சிகரட்|பீடி|புகையிலை|குட்கா|பான் ?மசாலா|மூக்குப் ?பொடி|ஹூக்கா|சுருட்டு"), "tobacco"),
        // The first six are the examples in BPNI's book on the Act.
        (word("lactogen|nestogen|lactodex|amul ?spray|cerelac|farex|nestum|dexolac|infant (?:formula|milk|food|cereal)|baby (?:food|cereal|milk powder)|(?:feeding|baby|milk) bottles?"), "infant"),
        (stem("பால் ?புட்டி|குழந்தை(?:கள்)? ?(?:உணவு|பால்)|செரலாக்|லாக்டோஜென்"), "infant"),
    ]
});

/// Why an item stays off the website; none when nothing speaks against it. Medicines and alcohol without a code are not recognised.
pub fn kept_off(name: &str, name_ta: Option<&str>, hsn: Option<&str>) -> Option<&'static str> {
    by_code(hsn.unwrap_or("")).or_else(|| {
        let mut names = String::new();
        let mut gap = false;
        for c in name.nfc().chain("\n".chars()).chain(name_ta.unwrap_or("").nfc()) {
            let between = matches!(c, ' ' | '\t' | '_' | '/' | '-');
            if !(between && gap) {
                names.push(if between { ' ' } else { c });
            }
            gap = between;
        }
        BY_NAME.iter().find(|(shape, _)| shape.is_match(&names)).map(|(_, why)| *why)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(name: &str, code: Option<&str>, ta: Option<&str>) -> Option<&'static str> {
        kept_off(name, ta, code)
    }

    #[test]
    fn goes_by_the_code_however_many_digits_it_has() {
        for code in ["2402", "240220", "24022010", "2404", "85434000", "21069020"] {
            assert_eq!((code, of("Item", Some(code), None)), (code, Some("tobacco")));
        }
        assert_eq!(of("Item", Some("19011090"), None), Some("infant"));
        for code in ["2203", "2204", "220830"] {
            assert_eq!((code, of("Item", Some(code), None)), (code, Some("alcohol")));
        }
        assert_eq!((of("Item", Some("3004"), None), of("Item", Some("300390"), None)), (Some("medicine"), Some("medicine")));
    }

    #[test]
    fn goes_by_the_name_where_no_code_helps() {
        for n in ["Cigarettes 10s", "GOLD FLAKE KING", "e-cigarette", "Beedi bundle", "Bidi", "Chewing Tobacco", "Pan-Masala 5 g", "Gutkha", "Gutka", "Snuff 10 g"] {
            assert_eq!((n, of(n, None, None)), (n, Some("tobacco")));
        }
        for n in ["சிகரெட்", "பீடிக்கட்டு", "மெல்லும் புகையிலை", "பான் மசாலா", "மூக்குப்பொடி"] {
            assert_eq!((n, of("Item", None, Some(n))), (n, Some("tobacco")));
        }
        for n in ["Lactogen 1", "Cerelac Wheat", "Feeding Bottle 250 ml", "Baby food"] {
            assert_eq!((n, of(n, None, None)), (n, Some("infant")));
        }
        assert_eq!(of("Item", None, Some("பால் புட்டி")), Some("infant"));
        // A wrong or general code does not let it through.
        assert_eq!(of("Cigarettes", Some("4813"), None), Some("tobacco"));
    }

    #[test]
    fn lets_ordinary_groceries_pass() {
        for (n, code, ta) in [
            ("Toor Dal", Some("0713"), Some("துவரம் பருப்பு")), ("Vinegar", Some("2209"), None), ("Ginger Beer", Some("2202"), None), ("Milk 500 ml", Some("0401"), Some("பால்")), ("Garam Masala", Some("0910"), Some("கரம் மசாலா")),
            ("Water Bottle", Some("3924"), Some("தண்ணீர் பாட்டில்")), ("Baby Soap", Some("3401"), Some("குழந்தை சோப்பு")), ("Betel leaf", Some("1404"), Some("வெற்றிலை")), ("Sugarcane", None, Some("கரும்பு")), ("Malt drink", Some("190190"), None),
            ("Plaster", Some("3005"), None), ("Pan 24 cm", Some("7323"), None), ("Sigar", None, None),
        ] {
            assert_eq!((n, of(n, code, ta)), (n, None));
        }
    }
}
