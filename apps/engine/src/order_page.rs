//! The pages on which a visitor orders (ADR-055): what, then a look at it with name and number, then how it stands.

use crate::page::{Lang, shell, shell_with};
use crate::text::escaped;
use std::collections::HashMap;

/// What can be ordered, in the words of one language.
pub struct Goods {
    pub shop: String,
    pub back: String,
    pub items: Vec<Good>,
}

pub struct Good {
    pub id: String,
    pub name: String,
    pub group: String,
    /// As on the list; none where the shop shows no prices.
    pub price: Option<String>,
    pub unit: String,
    /// "1", or "0.05" for what is weighed.
    pub step: &'static str,
}

/// Quantities made into an order.
pub struct Priced {
    pub shop: String,
    pub problem: Option<&'static str>,
    pub lines: Vec<Line>,
    pub total: String,
    pub shown_total: Option<String>,
}

pub struct Line {
    pub id: String,
    pub name: String,
    pub name_ta: Option<String>,
    pub unit: String,
    pub unit_ta: Option<String>,
    pub qty: String,
    pub price: String,
    pub total: String,
    /// For the shopper, in their language.
    pub shown: Shown,
}

pub struct Shown {
    pub name: String,
    pub qty: String,
    pub total: Option<String>,
}

#[derive(Default)]
pub struct Person<'a> {
    pub name: &'a str,
    pub phone: &'a str,
    pub note: &'a str,
}

fn alert(text: &str) -> String {
    if text.is_empty() { String::new() } else { format!("<p class=\"e\" role=\"alert\">{text}</p>\n") }
}

pub fn problem(lang: Lang, code: &str) -> &'static str {
    match code {
        "EMPTY" => lang.say("ஒரு பொருளுக்காவது அளவை எழுதுங்கள்.", "Write a quantity for at least one item."),
        "QTY" => lang.say("ஓர் அளவு சரியில்லை. 999 வரை எழுதலாம்; எண்ணிக்கையில் விற்கும் பொருளுக்கு முழு எண் மட்டும்.", "A quantity is not right. Up to 999, and whole numbers for what is sold by the piece."),
        "MANY" => lang.say("ஓர் ஆர்டரில் 50 பொருட்கள் வரை.", "Up to 50 items in one order."),
        "GONE" => lang.say("நீங்கள் தேர்ந்தெடுத்த ஒரு பொருள் இப்போது இல்லை. கீழே உள்ளதைச் சரிபார்க்கவும்.", "An item you chose is not offered any more. Please check what is below."),
        "NAME" => lang.say("உங்கள் பெயரை எழுதுங்கள் (80 எழுத்துகள் வரை).", "Write your name, up to 80 letters."),
        "PHONE" => lang.say("பத்து இலக்க மொபைல் எண்ணை எழுதுங்கள்.", "Write a mobile number of ten digits."),
        "NOTE" => lang.say("குறிப்பு 300 எழுத்துகள் வரை.", "A note of up to 300 letters."),
        "BUSY" => lang.say("கடையில் இப்போது நிறைய ஆர்டர்கள் காத்திருக்கின்றன, அல்லது உங்கள் எண்ணில் ஏற்கெனவே மூன்று ஆர்டர்கள் உள்ளன. கடையை அழையுங்கள்.", "Many orders are waiting at the shop, or there are three from your number already. Please call the shop."),
        _ => "",
    }
}

/// Who sells and what can be brought back, before anything is sent (ADR-061).
fn about(lang: Lang) -> String {
    format!("<p class=\"h\"><a href=\"/{}/about\">{}</a></p>", lang.code(), lang.say("கடையைப் பற்றி: விற்பவர், திருப்பிக் கொடுப்பது, புகார்கள்", "About this shop: who sells, returns, complaints"))
}

/// Everything that can be ordered, with what was written before.
pub fn choose(goods: &Goods, lang: Lang, wanted: &HashMap<String, String>, wrong: &str) -> String {
    let title = lang.say("ஆர்டர் செய்ய", "Order");
    let mut groups: Vec<(&str, Vec<&Good>)> = Vec::new();
    for g in &goods.items {
        match groups.last_mut() {
            Some((name, list)) if *name == g.group => list.push(g),
            _ => groups.push((&g.group, vec![g])),
        }
    }
    // A short list lies open; of a long one the groups that were chosen from.
    let short = goods.items.len() <= 30;
    let list: String = groups
        .iter()
        .map(|(name, items)| {
            let open = short || items.iter().any(|i| wanted.contains_key(&i.id));
            let rows: String = items
                .iter()
                .map(|i| {
                    let detail = i.price.as_deref().unwrap_or(&i.unit);
                    format!(
                        "<div class=\"g\"><label class=\"n\" for=\"q{id}\">{}<small>{}</small></label><input class=\"t\" id=\"q{id}\" name=\"q.{id}\" type=\"number\" inputmode=\"decimal\" min=\"0\" max=\"999\" step=\"{}\" value=\"{}\"></div>\n",
                        escaped(&i.name),
                        escaped(detail),
                        i.step,
                        escaped(wanted.get(&i.id).map_or("", String::as_str)),
                        id = escaped(&i.id),
                    )
                })
                .collect();
            format!("<details{}><summary>{}</summary>\n{rows}</details>\n", if open { " open" } else { "" }, escaped(name))
        })
        .collect();
    let intro = lang.say("அளவை எழுதுங்கள். கடையில் வந்து வாங்கி, அங்கேயே பணம் கொடுக்கலாம். வீட்டுக்கு அனுப்புவது இல்லை.", "Write how much you want. You fetch it at the shop and pay there. There is no delivery.");
    let about = about(lang);
    let form = if list.is_empty() {
        format!("<p>{}</p>", lang.say("இப்போது எதுவும் இல்லை.", "There is nothing to order right now."))
    } else {
        format!("<form method=\"post\" action=\"/{}/order\">\n{list}<div class=\"go\"><button name=\"step\" value=\"look\">{}</button></div>\n</form>", lang.code(), lang.say("தொடர்க", "Continue"))
    };
    shell(lang, &format!("{title} – {}", goods.shop), &format!("<p><a href=\"{}\">← {}</a></p>\n<h1>{title}</h1>\n<p>{intro}</p>\n{}{form}\n{about}", escaped(&goods.back), escaped(&goods.shop), alert(wrong)))
}

fn lines_of<'a>(lines: impl Iterator<Item = (&'a str, &'a str, Option<&'a str>)>) -> String {
    lines.map(|(name, qty, total)| format!("<div class=\"g\"><span class=\"n\">{}<small>{}</small></span><span>{}</span></div>\n", escaped(name), escaped(qty), escaped(total.unwrap_or("")))).collect()
}

fn sum(lang: Lang, total: Option<&str>) -> String {
    match total {
        Some(t) => format!("<div class=\"sum\"><span>{}</span><span>{}</span></div>\n<p class=\"h\">{}</p>\n", lang.say("மொத்தம்", "Total"), escaped(t), lang.say("எல்லா வரிகளும் அடங்கும். எடை போட்டு விற்கும் பொருட்களின் தொகை கடையில் சற்று மாறலாம்.", "All taxes included. For goods that are weighed the amount at the shop can differ a little.")),
        None => format!("<p class=\"h\">{}</p>\n", lang.say("விலையைக் கடை சொல்லும்.", "The shop will tell you the price.")),
    }
}

/// What it comes to, and who orders. `once` names this order: sent twice, it is still one.
pub fn look(priced: &Priced, lang: Lang, once: &str, person: &Person, wrong: &str) -> String {
    let title = lang.say("ஆர்டரைச் சரிபார்க்கவும்", "Check your order");
    let hidden: String = priced.lines.iter().map(|l| format!("<input type=\"hidden\" name=\"q.{}\" value=\"{}\">\n", escaped(&l.id), escaped(&l.qty))).collect();
    let field = |id: &str, label: &str, more: &str, value: &str| format!("<div class=\"f\"><label class=\"l\" for=\"{id}\">{label}</label><input class=\"t\" id=\"{id}\" name=\"{id}\" value=\"{}\" {more}></div>\n", escaped(value));
    shell(
        lang,
        &format!("{title} – {}", priced.shop),
        &format!(
            "<h1>{title}</h1>\n<p><strong>{}</strong></p>\n{}{}{}<form method=\"post\" action=\"/{}/order\">\n{hidden}<input type=\"hidden\" name=\"once\" value=\"{}\">\n{}{}{}<p class=\"h\">{}</p>\n<div class=\"x\" aria-hidden=\"true\"><label for=\"w\">Website</label><input id=\"w\" name=\"website\" tabindex=\"-1\" autocomplete=\"off\"></div>\n<p><button name=\"step\" value=\"send\">{}</button></p>\n<p><button class=\"second\" name=\"step\" value=\"change\" formnovalidate>{}</button></p>\n</form>",
            escaped(&priced.shop),
            alert(wrong),
            lines_of(priced.lines.iter().map(|l| (&*l.shown.name, &*l.shown.qty, l.shown.total.as_deref()))),
            sum(lang, priced.shown_total.as_deref()) + &about(lang),
            lang.code(),
            escaped(once),
            field("name", lang.say("உங்கள் பெயர்", "Your name"), "required maxlength=\"80\" autocomplete=\"name\"", person.name),
            field("phone", lang.say("மொபைல் எண்", "Mobile number"), "required type=\"tel\" inputmode=\"tel\" maxlength=\"16\" autocomplete=\"tel\"", person.phone),
            field("note", lang.say("குறிப்பு (விரும்பினால்): எப்போது வருவீர்கள்?", "Note, if you like: when will you come?"), "maxlength=\"300\"", person.note),
            lang.say("பெயரும் எண்ணும் இந்த ஆர்டருக்காக மட்டும் கடைக்குப் போகும். ஆர்டர் முடிந்து 30 நாட்களில் அழிக்கப்படும்.", "Your name and number go to the shop for this order only. They are deleted 30 days after it is finished."),
            lang.say("ஆர்டரை அனுப்பு", "Send the order"),
            lang.say("மாற்று", "Change"),
        ),
    )
}

/// An order as the shopper sees it. Neither their name nor their number: whoever has the address may see this.
pub struct Standing {
    pub shop: String,
    pub number: i32,
    pub status: String,
    pub total: Option<String>,
    pub lines: Vec<(String, String, Option<String>)>,
}

pub fn standing(s: &Standing, lang: Lang, token: &str) -> String {
    let (state, text) = match s.status.as_str() {
        "new" => (lang.say("அனுப்பப்பட்டது", "Sent"), lang.say("கடை இன்னும் பார்க்கவில்லை. இந்தப் பக்கம் தானாகப் புதுப்பிக்கப்படும்.", "The shop has not looked at it yet. This page follows by itself.")),
        "accepted" => (lang.say("கடை ஏற்றுக்கொண்டது", "Taken by the shop"), lang.say("தயாரானதும் இங்கே தெரியும்.", "You will see here when it is ready.")),
        "ready" => (lang.say("தயார்! வந்து வாங்கிக்கொள்ளலாம்", "Ready! You can fetch it"), lang.say("கடையில் ஆர்டர் எண்ணைச் சொல்லுங்கள்.", "Say the number of the order at the shop.")),
        "done" => (lang.say("முடிந்தது", "Finished"), lang.say("நன்றி!", "Thank you!")),
        "declined" => (lang.say("கடையால் இந்த ஆர்டரை எடுக்க முடியவில்லை", "The shop cannot take this order"), lang.say("விவரத்துக்குக் கடையை அழையுங்கள்.", "Call the shop to ask why.")),
        _ => (lang.say("நீங்கள் ரத்து செய்துவிட்டீர்கள்", "You have cancelled it"), ""),
    };
    let open = matches!(s.status.as_str(), "new" | "accepted" | "ready");
    let cancel = if s.status == "new" { format!("<form method=\"post\" action=\"/{}/order/{token}\"><button class=\"second\" name=\"step\" value=\"cancel\">{}</button></form>\n", lang.code(), lang.say("ரத்து செய்", "Cancel the order")) } else { String::new() };
    let title = format!("{} {}", lang.say("ஆர்டர்", "Order"), s.number);
    let keep = if open { format!("<p class=\"h\">{}</p>\n", lang.say("இந்தப் பக்கத்தை மூடினால் மீண்டும் வர, முகவரியைச் சேமித்து வையுங்கள்.", "Keep the address of this page to come back to it.")) } else { String::new() };
    shell_with(
        lang,
        &format!("{title} – {}", s.shop),
        if open { "<meta http-equiv=\"refresh\" content=\"60\">\n" } else { "" },
        &format!(
            "<h1>{title}</h1>\n<p><strong>{}</strong></p>\n<p class=\"state\" role=\"status\">{state}</p>\n<p>{text}</p>\n{}{}{keep}{cancel}<p><a href=\"/\">{}</a></p>",
            escaped(&s.shop),
            lines_of(s.lines.iter().map(|(n, q, t)| (&**n, &**q, t.as_deref()))),
            s.total.as_deref().map_or(String::new(), |t| sum(lang, Some(t))),
            lang.say("கடையின் இணையதளத்துக்கு", "To the shop's website"),
        ),
    )
}
