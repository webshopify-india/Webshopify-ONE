//! The page of a shop's website (ADR-049): one document of plain HTML, no script, no file to fetch besides its own pictures,
//! so that it is read at once on a slow phone and nothing a shop writes can run. Everything that comes from a shop goes
//! through `escaped` or `json`.

use crate::details::Details;
use crate::order_page::{Good, Goods};
use crate::page::{Ask, Item, Lang, Picture};
use crate::text::{escaped as esc, rupees_of};
use base64::{Engine, prelude::BASE64_STANDARD};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// An item as the page needs it. Amounts are paise.
pub struct PageItem {
    /// Of its variant; for an order.
    pub id: String,
    pub name: String,
    pub name_ta: Option<String>,
    pub group: Option<String>,
    pub group_ta: Option<String>,
    pub unit: String,
    pub unit_ta: Option<String>,
    /// Of its unit: none for pieces.
    pub decimals: i32,
    pub price: i64,
    pub mrp: Option<i64>,
    /// The key of its first picture.
    pub key: Option<String>,
    /// The picture itself, in the preview.
    pub carried: Option<String>,
}

pub struct Photo {
    pub small: String,
    pub large: Option<String>,
    pub width: i32,
    pub height: i32,
}

pub struct Input<'a> {
    pub site: &'a Details,
    pub items: &'a [PageItem],
    /// The shop takes orders on its website now.
    pub orders: bool,
    pub photo: Option<Photo>,
    pub lang: Lang,
    /// https://murugan.example.in, without a slash at the end; none in the owner's preview.
    pub origin: Option<&'a str>,
    /// Search engines may list it.
    pub listed: bool,
    /// Monday is 0.
    pub today: usize,
}

struct Words {
    days: [&'static str; 7],
    hours: &'static str,
    closed: &'static str,
    today: &'static str,
    place: &'static str,
    call: &'static str,
    whatsapp: &'static str,
    hello: &'static str,
    order: &'static str,
    ask: &'static str,
    items: &'static str,
    other: &'static str,
    taxes: &'static str,
    skip: &'static str,
    to_other: &'static str,
    about: &'static str,
    report: &'static str,
    missing: &'static str,
    missing_text: &'static str,
}

const TA: Words = Words {
    days: ["திங்கள்", "செவ்வாய்", "புதன்", "வியாழன்", "வெள்ளி", "சனி", "ஞாயிறு"],
    hours: "திறக்கும் நேரம்",
    closed: "விடுமுறை",
    today: "இன்று",
    place: "முகவரி",
    call: "அழைக்க",
    whatsapp: "WhatsApp-இல் கேளுங்கள்",
    hello: "வணக்கம், உங்கள் இணையதளத்தைப் பார்த்தேன்.",
    order: "ஆர்டர் செய்ய",
    ask: "வணக்கம், இந்தப் பொருளைப் பற்றிக் கேட்க விரும்புகிறேன்:",
    items: "பொருட்கள்",
    other: "மற்றவை",
    taxes: "விலைகளில் எல்லா வரிகளும் அடங்கும்.",
    skip: "பொருட்களுக்குச் செல்ல",
    to_other: "English",
    about: "கடையைப் பற்றி",
    report: "இந்த இணையதளத்தைப் பற்றிப் புகார்",
    missing: "இந்த முகவரியில் இணையதளம் இல்லை",
    missing_text: "முகவரியைச் சரிபார்க்கவும்.",
};
const EN: Words = Words {
    days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    hours: "Opening hours",
    closed: "Closed",
    today: "Today",
    place: "Address",
    call: "Call",
    whatsapp: "Ask on WhatsApp",
    hello: "Hello, I saw your website.",
    order: "Order",
    ask: "Hello, I would like to ask about this item:",
    items: "Items",
    other: "Other",
    taxes: "Prices include all taxes.",
    skip: "Skip to the items",
    to_other: "தமிழ்",
    about: "About this shop",
    report: "Report this website",
    missing: "There is no website at this address",
    missing_text: "Please check the address.",
};

fn words(lang: Lang) -> &'static Words {
    if lang == Lang::Ta { &TA } else { &EN }
}

const STYLE: &str = r#"*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:17px/1.6 system-ui,"Noto Sans Tamil","Nirmala UI",sans-serif;color:#16211f;background:#fff;overflow-wrap:anywhere}
a{color:#0b5f58}a:focus-visible{outline:3px solid #0b5f58;outline-offset:3px}
.in{max-width:960px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-9999px}.skip:focus{left:8px;top:8px;background:#fff;padding:8px 12px;z-index:1}
.top{text-align:right;padding-top:12px}.top a{display:inline-block;padding:10px 4px;min-height:44px}
header{background:#eef6f4;padding-bottom:36px}
h1{font-size:clamp(30px,7vw,48px);line-height:1.25;margin:12px 0 8px}h2{font-size:24px;line-height:1.35;margin:0 0 12px}h3{font-size:18px;margin:28px 0 4px}
.lines{white-space:pre-line;margin:0}.about{max-width:60ch}.acts{display:flex;flex-wrap:wrap;gap:12px;margin-top:22px}
.act{display:inline-flex;align-items:center;min-height:48px;padding:8px 20px;border-radius:8px;font-weight:600;text-decoration:none;border:2px solid #0b5f58}.act.main{background:#0b5f58;color:#fff}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:32px;padding-top:36px;padding-bottom:36px}
table{border-collapse:collapse;width:100%}.hours th{font-weight:400;text-align:left;padding:5px 12px 5px 0}.hours td{text-align:right;white-space:nowrap;padding:5px 0;font-variant-numeric:tabular-nums}.hours .now *{font-weight:700}
.items{border-top:1px solid #d5dfdd;padding-top:36px;padding-bottom:56px}
ul{list-style:none;margin:0;padding:0}li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 16px;padding:11px 0;border-bottom:1px solid #e5ecea}
li img{width:72px;height:72px;object-fit:contain;flex:0 0 auto;background:#f6f9f8;border-radius:6px}li .n{flex:1 1 8em}.own{display:flex;align-items:flex-start;gap:16px;flex:1 1 8em;min-height:44px}li .price{margin-left:auto}.photo{display:block;width:100%;height:auto;max-height:440px;object-fit:cover;border-radius:10px;margin-top:28px}
.price{text-align:right;white-space:nowrap;font-weight:600;font-variant-numeric:tabular-nums}.price small{display:block;font-weight:400}small,.note{color:#52605d;font-size:15px}.note{margin:12px 0 0}
@media(min-width:760px){ul{columns:2;column-gap:48px}li{break-inside:avoid}}
footer{border-top:1px solid #d5dfdd;padding-top:12px;padding-bottom:28px;font-size:15px}footer a{display:inline-block;padding:10px 0}
@media print{footer,.acts,.top{display:none}}"#;

/// The one style the page's policy lets through, named by its content. Nothing else may load, run or be sent.
pub static POLICY: LazyLock<String> = LazyLock::new(|| {
    format!("default-src 'none'; style-src 'sha256-{}'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", BASE64_STANDARD.encode(Sha256::digest(STYLE)))
});

/// Structured data inside a script element: no character that could end the element.
fn json(value: &impl serde::Serialize) -> String {
    let text = serde_json::to_string(value).unwrap_or_default();
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '<' | '>' | '&' | '\u{2028}' | '\u{2029}' => out.push_str(&format!("\\u{:04x}", c as u32)),
            _ => out.push(c),
        }
    }
    out
}

/// A part of an address, as browsers' `encodeURIComponent` writes it.
pub fn in_address(text: &str) -> String {
    let mut out = String::new();
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { out.push(b as char) } else { out.push_str(&format!("%{b:02X}")) }
    }
    out
}

fn clock(time: &str, lang: Lang) -> String {
    let (h, m) = time.split_once(':').unwrap_or(("0", "00"));
    let h: u32 = h.parse().unwrap_or(0);
    let short = format!("{}:{m}", if h % 12 == 0 { 12 } else { h % 12 });
    if lang == Lang::En {
        return format!("{short} {}", if h < 12 { "am" } else { "pm" });
    }
    let part = match h {
        0..=3 => "இரவு",
        4..=11 => "காலை",
        12..=15 => "பிற்பகல்",
        16..=18 => "மாலை",
        _ => "இரவு",
    };
    format!("{part} {short}")
}

/// Monday is 0, by the calendar of India. The first day of 1970 was a Thursday.
pub fn day_in_india(now: SystemTime) -> usize {
    let seconds = now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()) + 330 * 60;
    ((seconds / 86_400 + 3) % 7) as usize
}

/// One address for each language: the site's own first language at the root.
pub fn path_of(site: &Details, lang: Lang) -> String {
    if lang.code() == site.lang { "/".into() } else { format!("/{}", lang.code()) }
}

fn shell(lang: Lang, head: &str, body: &str) -> String {
    format!(
        "<!doctype html>\n<html lang=\"{}\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<meta name=\"color-scheme\" content=\"light\">\n<link rel=\"icon\" href=\"data:,\">\n{head}\n<style>{STYLE}</style>\n</head>\n<body>\n{body}\n</body>\n</html>\n",
        lang.code()
    )
}

/// What is there in the language asked for, or in the other one.
fn pick<'a>(lang: Lang, en: Option<&'a str>, ta: Option<&'a str>) -> Option<&'a str> {
    if lang == Lang::Ta { ta.or(en) } else { en.or(ta) }
}

fn either<'a>(lang: Lang, en: &'a str, ta: Option<&'a str>) -> &'a str {
    if lang == Lang::Ta { ta.unwrap_or(en) } else { en }
}

/// One line for search results: as much of it as they show, and no broken word at the end.
fn in_short(text: &str) -> String {
    let mut line = String::new();
    let mut gap = false;
    for c in text.chars() {
        let space = c.is_whitespace() || c == '\u{feff}';
        if !(space && gap) {
            line.push(if space { ' ' } else { c });
        }
        gap = space;
    }
    if line.encode_utf16().count() <= 155 {
        return line;
    }
    let mut left = 154;
    let cut: String = line
        .chars()
        .take_while(|c| {
            let fits = c.len_utf16() <= left;
            left = left.saturating_sub(if fits { c.len_utf16() } else { left });
            fits
        })
        .collect();
    format!("{}…", cut.rfind(' ').map_or(&*cut, |at| &cut[..at]))
}

#[derive(serde::Serialize)]
struct Store<'a> {
    #[serde(rename = "@context")]
    context: &'static str,
    #[serde(rename = "@type")]
    kind: &'static str,
    name: &'a str,
    url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    address: Option<Postal>,
    #[serde(skip_serializing_if = "Option::is_none")]
    telephone: Option<&'a str>,
    #[serde(rename = "openingHoursSpecification")]
    hours: Vec<Opening<'a>>,
}

#[derive(serde::Serialize)]
struct Postal {
    #[serde(rename = "@type")]
    kind: &'static str,
    #[serde(rename = "streetAddress")]
    street: String,
    #[serde(rename = "addressCountry")]
    country: &'static str,
}

#[derive(serde::Serialize)]
struct Opening<'a> {
    #[serde(rename = "@type")]
    kind: &'static str,
    #[serde(rename = "dayOfWeek")]
    day: String,
    opens: &'a str,
    closes: &'a str,
}

pub fn site_page(input: &Input) -> String {
    let Input { site, items, lang, origin, .. } = *input;
    let w = words(lang);
    let other = if lang == Lang::Ta { Lang::En } else { Lang::Ta };
    let name = either(lang, &site.name, site.name_ta.as_deref());
    let about = pick(lang, site.about.as_deref(), site.about_ta.as_deref());
    let address = pick(lang, site.address.as_deref(), site.address_ta.as_deref());
    let note = pick(lang, site.hours_note.as_deref(), site.hours_note_ta.as_deref());

    let mut groups: Vec<(&str, Vec<&PageItem>)> = Vec::new();
    for item in items {
        let key = pick(lang, item.group.as_deref(), item.group_ta.as_deref()).unwrap_or(w.other);
        match groups.iter_mut().find(|(name, _)| *name == key) {
            Some((_, list)) => list.push(item),
            None => groups.push((key, vec![item])),
        }
    }

    let description = in_short(&about.map_or_else(|| [Some(name), address].into_iter().flatten().collect::<Vec<_>>().join(", "), str::to_owned));
    let place = address.and_then(|a| a.split('\n').next_back()).map(str::trim).filter(|p| !p.is_empty() && p.encode_utf16().count() <= 40);
    let title = place.map_or_else(|| name.to_owned(), |p| format!("{name} – {p}"));
    let large = input.photo.as_ref().and_then(|p| p.large.as_deref());

    let mut head = vec![format!("<title>{}</title>", esc(&title)), format!("<meta name=\"description\" content=\"{}\">", esc(&description))];
    if !input.listed {
        head.push("<meta name=\"robots\" content=\"noindex, nofollow\">".into());
    }
    if let Some(origin) = origin {
        let url = |l: Lang| esc(&format!("{origin}{}", path_of(site, l)));
        let first = Lang::of(&site.lang).unwrap_or(Lang::Ta);
        head.extend([
            format!("<link rel=\"canonical\" href=\"{}\">", url(lang)),
            format!("<link rel=\"alternate\" hreflang=\"ta-IN\" href=\"{}\">", url(Lang::Ta)),
            format!("<link rel=\"alternate\" hreflang=\"en-IN\" href=\"{}\">", url(Lang::En)),
            format!("<link rel=\"alternate\" hreflang=\"x-default\" href=\"{}\">", url(first)),
            "<meta property=\"og:type\" content=\"website\">".into(),
            format!("<meta property=\"og:title\" content=\"{}\">", esc(&title)),
            format!("<meta property=\"og:description\" content=\"{}\">", esc(&description)),
            format!("<meta property=\"og:url\" content=\"{}\">", url(lang)),
            format!("<meta property=\"og:locale\" content=\"{}_IN\">", lang.code()),
        ]);
        if let (Some(large), Some(p)) = (large, &input.photo) {
            head.extend([
                format!("<meta property=\"og:image\" content=\"{}\">", esc(&format!("{origin}{large}"))),
                format!("<meta property=\"og:image:width\" content=\"{}\">", p.width),
                format!("<meta property=\"og:image:height\" content=\"{}\">", p.height),
                format!("<meta property=\"og:image:alt\" content=\"{}\">", esc(name)),
            ]);
        }
        let store = Store {
            context: "https://schema.org",
            kind: "Store",
            name,
            url: format!("{origin}{}", path_of(site, lang)),
            image: large.map(|l| format!("{origin}{l}")),
            description: about,
            address: address.map(|a| Postal { kind: "PostalAddress", street: a.replace('\n', ", "), country: "IN" }),
            telephone: site.phone.as_deref(),
            hours: site.hours.iter().enumerate().filter_map(|(i, h)| h.as_ref().map(|h| Opening { kind: "OpeningHoursSpecification", day: format!("https://schema.org/{}", EN.days[i % 7]), opens: &h.open, closes: &h.close })).collect(),
        };
        head.push(format!("<script type=\"application/ld+json\">{}</script>", json(&store)));
    }

    let order = if input.orders && !items.is_empty() { format!("<a class=\"act main\" href=\"/{}/order\" rel=\"nofollow\">{}</a>", lang.code(), w.order) } else { String::new() };
    let whatsapp = asking(site, w.hello).map_or(String::new(), |href| format!("<a class=\"{}\" href=\"{href}\" rel=\"noopener\">{}</a>", if order.is_empty() { "act main" } else { "act" }, w.whatsapp));
    let call = site.phone.as_ref().map_or(String::new(), |p| {
        let digits: String = p.chars().filter(|c| c.is_ascii_digit() || *c == '+').collect();
        format!("<a class=\"act\" href=\"tel:{}\">{}: {}</a>", esc(&digits), w.call, esc(p))
    });
    let row = |i: &PageItem| {
        let (amount, mrp) = priced(site, i, lang);
        let price = amount.map_or(String::new(), |a| format!("<span class=\"price\">{}{}</span>", esc(&a), mrp.map_or(String::new(), |m| format!("<small>{}</small>", esc(&m)))));
        let src = i.carried.clone().or_else(|| i.key.as_ref().filter(|_| origin.is_some()).map(|k| format!("/p/{k}-s.webp")));
        // The name stands beside it: to a screen reader the picture says nothing more.
        let shown = src.map_or(String::new(), |s| format!("<img src=\"{}\" alt=\"\" width=\"72\" height=\"72\" loading=\"lazy\" decoding=\"async\">", esc(&s)));
        let text = format!("{shown}<span class=\"n\">{}</span>", esc(either(lang, &i.name, i.name_ta.as_deref())));
        // With a picture it has a page of its own, named by that picture.
        let whole = match &i.key {
            Some(key) if origin.is_some() => format!("<a class=\"own\" href=\"/{}/item/{key}\">{text}</a>", lang.code()),
            _ => text,
        };
        format!("<li>{whole}{price}</li>")
    };
    let photo = input.photo.as_ref().map_or(String::new(), |p| {
        let small = esc(&p.small);
        let set = p.large.as_ref().map_or(String::new(), |l| format!(" srcset=\"{small} 640w, {} 1280w\" sizes=\"(min-width: 960px) 920px, 100vw\"", esc(l)));
        format!("<img class=\"photo\" src=\"{small}\"{set} alt=\"{}\" width=\"{}\" height=\"{}\" fetchpriority=\"high\">\n", esc(name), p.width, p.height)
    });
    // A single nameless group needs no heading of its own.
    let named = groups.len() > 1 || groups.first().is_none_or(|(g, _)| *g != w.other);

    let mut body = String::new();
    if !items.is_empty() {
        body.push_str(&format!("<a class=\"skip\" href=\"#items\">{}</a>\n", w.skip));
    }
    let back = if origin.is_some() { path_of(site, other) } else { "#".into() };
    body.push_str(&format!("<header><div class=\"in\">\n<div class=\"top\"><a href=\"{back}\" lang=\"{0}\" hreflang=\"{0}\">{1}</a></div>\n<h1>{2}</h1>\n", other.code(), w.to_other, esc(name)));
    if let Some(a) = about {
        body.push_str(&format!("<p class=\"lines about\">{}</p>\n", esc(a)));
    }
    if !(order.is_empty() && whatsapp.is_empty() && call.is_empty()) {
        body.push_str(&format!("<div class=\"acts\">{order}{whatsapp}{call}</div>\n"));
    }
    body.push_str(&format!("{photo}</div></header>\n<main>\n<div class=\"in facts\">\n<section><h2>{}</h2><table class=\"hours\"><tbody>", w.hours));
    for (i, h) in site.hours.iter().enumerate() {
        let now = i == input.today;
        let open = h.as_ref().map_or_else(|| w.closed.to_owned(), |h| format!("{} – {}", clock(&h.open, lang), clock(&h.close, lang)));
        body.push_str(&format!("<tr{}><th scope=\"row\">{}{}</th><td>{open}</td></tr>", if now { " class=\"now\"" } else { "" }, w.days[i % 7], if now { format!(" ({})", w.today) } else { String::new() }));
    }
    body.push_str("</tbody></table>");
    if let Some(n) = note {
        body.push_str(&format!("<p class=\"note\">{}</p>", esc(n)));
    }
    body.push_str("</section>\n");
    if let Some(a) = address {
        body.push_str(&format!("<section><h2>{}</h2><p class=\"lines\">{}</p></section>\n", w.place, esc(a)));
    }
    body.push_str("</div>\n");
    if !items.is_empty() {
        body.push_str(&format!("<section class=\"in items\" id=\"items\"><h2>{}</h2>", w.items));
        if site.show_prices {
            body.push_str(&format!("<p class=\"note\">{}</p>", w.taxes));
        }
        for (g, list) in &groups {
            if named {
                body.push_str(&format!("<h3>{}</h3>", esc(g)));
            }
            body.push_str("<ul>");
            body.extend(list.iter().map(|i| row(i)));
            body.push_str("</ul>");
        }
        body.push_str("</section>\n");
    }
    let report = if origin.is_some() { format!("/{}/report", lang.code()) } else { "#".into() };
    let about = if origin.is_some() { format!("/{}/about", lang.code()) } else { "#".into() };
    body.push_str(&format!("</main>\n<footer class=\"in\"><a href=\"{about}\">{}</a> · <a href=\"{report}\" rel=\"nofollow\">{}</a></footer>", w.about, w.report));
    shell(lang, &head.join("\n"), &body)
}

/// The price as it is said everywhere on the site, and the MRP where it is above; none where the shop shows none.
fn priced(site: &Details, i: &PageItem, lang: Lang) -> (Option<String>, Option<String>) {
    if !site.show_prices {
        return (None, None);
    }
    (Some(format!("{} / {}", rupees_of(i.price), either(lang, &i.unit, i.unit_ta.as_deref()))), i.mrp.filter(|m| *m > i.price).map(|m| format!("MRP {}", rupees_of(m))))
}

fn asking(site: &Details, words: &str) -> Option<String> {
    site.whatsapp.as_ref().map(|n| format!("https://wa.me/91{}?text={}", esc(n), in_address(words)))
}

/// An item for a page of its own (ADR-054).
pub fn item_page(site: &Details, i: &PageItem, lang: Lang, pictures: Vec<Picture>) -> Item {
    let w = words(lang);
    let name = either(lang, &i.name, i.name_ta.as_deref()).to_owned();
    let (price, mrp) = priced(site, i, lang);
    Item {
        lang,
        shop: either(lang, &site.name, site.name_ta.as_deref()).to_owned(),
        price,
        mrp,
        taxes: site.show_prices.then(|| w.taxes.to_owned()),
        ask: asking(site, &format!("{} {name}", w.ask)).map(|href| Ask { href, label: w.whatsapp.to_owned() }),
        back: path_of(site, lang),
        name,
        pictures,
    }
}

/// What can be ordered (ADR-055).
pub fn goods(site: &Details, items: &[PageItem], lang: Lang) -> Goods {
    Goods {
        shop: either(lang, &site.name, site.name_ta.as_deref()).to_owned(),
        back: path_of(site, lang),
        items: items
            .iter()
            .map(|i| Good {
                id: i.id.clone(),
                name: either(lang, &i.name, i.name_ta.as_deref()).to_owned(),
                group: (if lang == Lang::Ta { i.group_ta.as_deref() } else { None }).or(i.group.as_deref()).unwrap_or(words(lang).other).to_owned(),
                price: priced(site, i, lang).0,
                unit: either(lang, &i.unit, i.unit_ta.as_deref()).to_owned(),
                step: if i.decimals > 0 { "0.05" } else { "1" },
            })
            .collect(),
    }
}

/// For an address without a site: the same words whether it never was one, was taken down or belongs to an ended demo.
pub fn missing() -> String {
    let part = |lang: Lang, h: &str| format!("<section class=\"in\" lang=\"{}\"><{h}>{}</{h}><p>{}</p></section>", lang.code(), words(lang).missing, words(lang).missing_text);
    shell(Lang::Ta, &format!("<title>{}</title>\n<meta name=\"robots\" content=\"noindex, nofollow\">", TA.missing), &format!("{}\n{}", part(Lang::Ta, "h1"), part(Lang::En, "h2")))
}

/// A site not to be listed says so on its page; a search engine has to be let in to read that.
pub fn robots(origin: &str, listed: bool) -> String {
    format!("User-agent: *\nAllow: /\n{}", if listed { format!("Sitemap: {origin}/sitemap.xml\n") } else { String::new() })
}

pub fn sitemap(origin: &str, site: &Details) -> String {
    let url = |l: Lang| esc(&format!("{origin}{}", path_of(site, l)));
    let links: String = [Lang::Ta, Lang::En].map(|l| format!("<xhtml:link rel=\"alternate\" hreflang=\"{}-IN\" href=\"{}\"/>", l.code(), url(l))).concat();
    let urls: String = [Lang::Ta, Lang::En].map(|l| format!("<url><loc>{}</loc>{links}</url>", url(l))).concat();
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\" xmlns:xhtml=\"http://www.w3.org/1999/xhtml\">{urls}</urlset>\n")
}
