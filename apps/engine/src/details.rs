//! What an owner writes about the shop (`SiteDetails` in the contracts), cleaned or refused.

use crate::text::{is_slug, mobile};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Details {
    pub lang: String,
    pub name: String,
    pub name_ta: Option<String>,
    pub about: Option<String>,
    pub about_ta: Option<String>,
    pub address: Option<String>,
    pub address_ta: Option<String>,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
    /// Monday first; none: closed that day.
    pub hours: Vec<Option<Hours>>,
    pub hours_note: Option<String>,
    pub hours_note_ta: Option<String>,
    pub show_prices: bool,
    // What the law asks of a website that takes orders (ADR-061). Sites from before do not have it.
    pub legal_name: Option<String>,
    pub email: Option<String>,
    /// Addresses of the other branches.
    pub branches: Option<String>,
    pub fssai: Option<String>,
    pub officer_name: Option<String>,
    pub officer_role: Option<String>,
    pub officer_phone: Option<String>,
    pub returns: Option<String>,
    pub returns_ta: Option<String>,
}

impl Details {
    /// What is still to be written before the website may take orders.
    pub fn owed(&self) -> Vec<&'static str> {
        [
            ("legalName", self.legal_name.is_some()),
            ("address", self.address.is_some() || self.address_ta.is_some()),
            ("phone", self.phone.is_some()),
            ("email", self.email.is_some()),
            ("officerName", self.officer_name.is_some()),
            ("officerRole", self.officer_role.is_some()),
            ("officerPhone", self.officer_phone.is_some()),
            ("returns", self.returns.is_some() || self.returns_ta.is_some()),
        ]
        .into_iter()
        .filter_map(|(field, there)| (!there).then_some(field))
        .collect()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Hours {
    pub open: String,
    pub close: String,
}

/// An error at a field. Each message has its Tamil in `libs/shared/i18n`; a test there reads them out of this file.
#[derive(Serialize, Debug, PartialEq)]
pub struct Wrong {
    pub field: String,
    pub message: String,
}

fn wrong(field: impl Into<String>, message: impl Into<String>) -> Wrong {
    Wrong { field: field.into(), message: message.into() }
}

/// As JavaScript measures: what a browser's `maxlength` counts.
fn length(text: &str) -> usize {
    text.encode_utf16().count()
}

pub fn shortened(text: &str, most: usize) -> String {
    let mut left = most;
    text.chars()
        .take_while(|c| {
            let fits = c.len_utf16() <= left;
            left = if fits { left - c.len_utf16() } else { 0 };
            fits
        })
        .collect()
}

fn is_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// Words without control characters; line breaks only where several lines make sense. Direction marks could make an address
/// or a number read as another one.
fn words(value: Option<&Value>, most: usize, lines: bool) -> Result<Option<String>, ()> {
    let text = match value {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) => s.replace("\r\n", "\n").replace('\r', "\n"),
        Some(_) => return Err(()),
    };
    let mut plain = String::with_capacity(text.len());
    let (mut breaks, mut gap) = (0, false);
    for c in text.chars() {
        let c = if (c.is_control() && c != '\n') || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}') { ' ' } else { c };
        if lines {
            breaks = if c == '\n' { breaks + 1 } else { 0 };
            if breaks <= 2 {
                plain.push(c);
            }
        } else {
            if !(is_space(c) && gap) {
                plain.push(if is_space(c) { ' ' } else { c });
            }
            gap = is_space(c);
        }
    }
    let plain = plain.trim_matches(is_space);
    if length(plain) > most { Err(()) } else { Ok((!plain.is_empty()).then(|| plain.to_owned())) }
}

fn is_phone(p: &str) -> bool {
    let b = p.as_bytes();
    (6..=20).contains(&b.len()) && (b[0].is_ascii_digit() || b[0] == b'+') && b[b.len() - 1].is_ascii_digit() && b[1..].iter().all(|c| c.is_ascii_digit() || matches!(c, b' ' | b'-'))
}

fn is_email(e: &str) -> bool {
    let plain = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b".!#$%&'*+/=?^_`{|}~-".contains(&b)) && !s.starts_with('.') && !s.ends_with('.') && !s.contains("..");
    e.split_once('@').is_some_and(|(who, at)| plain(who) && at.contains('.') && at.split('.').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')))
}

fn is_clock(t: &str) -> bool {
    let b = t.as_bytes();
    b.len() == 5 && b[2] == b':' && [0, 1, 3, 4].iter().all(|i| b[*i].is_ascii_digit()) && &t[..2] < "24" && b[3] < b'6'
}

/// What was sent, as far as it can be read, and everything that is wrong with it.
pub fn parse(body: Option<&Value>) -> (Details, Vec<Wrong>) {
    let get = |field: &str| body.and_then(|b| b.get(field));
    let mut errors = Vec::new();
    let text = |errors: &mut Vec<Wrong>, field: &str, most: usize, lines: bool| match words(get(field), most, lines) {
        Ok(t) => t,
        Err(()) => {
            errors.push(wrong(field, format!("Up to {most} characters")));
            None
        }
    };
    let name = text(&mut errors, "name", 80, false);
    if name.is_none() && errors.is_empty() {
        errors.push(wrong("name", "Required"));
    }
    let phone = text(&mut errors, "phone", 20, false);
    if phone.as_deref().is_some_and(|p| !is_phone(p)) {
        errors.push(wrong("phone", "A phone number, in digits"));
    }
    let sent = text(&mut errors, "whatsapp", 20, false);
    let whatsapp = sent.as_deref().and_then(mobile);
    if sent.is_some() && whatsapp.is_none() {
        errors.push(wrong("whatsapp", "A mobile number of ten digits"));
    }
    let officer_phone = text(&mut errors, "officerPhone", 20, false);
    if officer_phone.as_deref().is_some_and(|p| !is_phone(p)) {
        errors.push(wrong("officerPhone", "A phone number, in digits"));
    }
    let email = text(&mut errors, "email", 120, false);
    if email.as_deref().is_some_and(|e| !is_email(e)) {
        errors.push(wrong("email", "An e-mail address"));
    }
    let fssai = text(&mut errors, "fssai", 20, false).map(|f| f.replace(' ', ""));
    if fssai.as_deref().is_some_and(|f| f.len() != 14 || !f.bytes().all(|b| b.is_ascii_digit())) {
        errors.push(wrong("fssai", "Fourteen digits, as printed on the licence or registration"));
    }
    let mut hours = Vec::new();
    match get("hours").and_then(Value::as_array).filter(|d| d.len() == 7) {
        None => errors.push(wrong("hours", "Seven days, Monday first")),
        Some(days) => {
            for (i, day) in days.iter().enumerate() {
                let time = |of: &str| day.get(of).and_then(Value::as_str).filter(|t| is_clock(t)).map(str::to_owned);
                match (day.is_null(), time("open"), time("close")) {
                    (true, ..) => hours.push(None),
                    (_, Some(open), Some(close)) if close > open => hours.push(Some(Hours { open, close })),
                    _ => errors.push(wrong(format!("hours.{i}"), "Opening before closing, both on the same day")),
                }
            }
        }
    }
    let lang = get("lang").and_then(Value::as_str).filter(|l| matches!(*l, "ta" | "en"));
    if lang.is_none() {
        errors.push(wrong("lang", "ta or en"));
    }
    let show_prices = get("showPrices").and_then(Value::as_bool);
    if show_prices.is_none() {
        errors.push(wrong("showPrices", "true or false"));
    }
    let value = Details {
        lang: lang.unwrap_or("ta").to_owned(),
        name: name.unwrap_or_default(),
        name_ta: text(&mut errors, "nameTa", 80, false),
        about: text(&mut errors, "about", 600, true),
        about_ta: text(&mut errors, "aboutTa", 600, true),
        address: text(&mut errors, "address", 300, true),
        address_ta: text(&mut errors, "addressTa", 300, true),
        phone,
        whatsapp,
        hours,
        hours_note: text(&mut errors, "hoursNote", 160, false),
        hours_note_ta: text(&mut errors, "hoursNoteTa", 160, false),
        show_prices: show_prices.unwrap_or(false),
        legal_name: text(&mut errors, "legalName", 120, false),
        email,
        branches: text(&mut errors, "branches", 1000, true),
        fssai,
        officer_name: text(&mut errors, "officerName", 80, false),
        officer_role: text(&mut errors, "officerRole", 80, false),
        officer_phone,
        returns: text(&mut errors, "returns", 600, true),
        returns_ta: text(&mut errors, "returnsTa", 600, true),
    };
    (value, errors)
}

/// Addresses that would pass for the platform's own, or for the machinery of a domain.
const RESERVED: &str = " www api app admin administrator mail email smtp imap pop ftp ns ns1 ns2 dns mx cdn static assets status help support billing account accounts login signin sign-in signup sign-up auth security abuse postmaster hostmaster webmaster root test demo staging shop store one webshopify webshopify-one webshopify-india autodiscover autoconfig ";

pub fn parse_slug(value: &Value) -> Result<String, Wrong> {
    let slug = value.as_str().unwrap_or("").trim_matches(is_space).to_lowercase();
    if !is_slug(&slug) {
        return Err(wrong("slug", "Small Latin letters, digits and single hyphens, 3 to 40 in all"));
    }
    if RESERVED.contains(&format!(" {slug} ")) || slug.contains("webshopify") {
        return Err(wrong("slug", "This address is kept for the platform"));
    }
    Ok(slug)
}

/// A first suggestion from the name in Latin letters; none when there is not enough of it.
pub fn slug_from(name: &str) -> Option<String> {
    let mut made = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            made.push(c);
        } else if !made.ends_with('-') {
            made.push('-');
        }
    }
    made.truncate(40);
    parse_slug(&Value::from(made.trim_matches('-'))).ok()
}
