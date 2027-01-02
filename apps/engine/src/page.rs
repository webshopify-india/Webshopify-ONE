//! The page on which a visitor reports a shop's website: plain HTML without a script, like the site itself (ADR-049).

use crate::db::Site;
use crate::text::escaped;
use base64::{Engine, prelude::BASE64_STANDARD};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Lang {
    Ta,
    En,
}

impl Lang {
    pub fn of(code: &str) -> Option<Self> {
        match code {
            "ta" => Some(Self::Ta),
            "en" => Some(Self::En),
            _ => None,
        }
    }
    pub fn code(self) -> &'static str {
        if self == Self::Ta { "ta" } else { "en" }
    }
    pub fn say(self, ta: &'static str, en: &'static str) -> &'static str {
        if self == Self::Ta { ta } else { en }
    }
}

/// What can be reported. The codes stand in the database too (migration 0033).
pub const REASONS: [(&str, &str, &str); 5] = [
    ("picture", "என் படம் அல்லது நான் எடுத்த படம் என் அனுமதி இல்லாமல் உள்ளது", "A picture of me, or one I took, is shown without my consent"),
    ("goods", "விற்கவோ விளம்பரப்படுத்தவோ கூடாத பொருள்", "Goods that may not be sold or advertised"),
    ("false", "தவறான தகவல், ஏமாற்று, அல்லது வேறொருவரின் பெயர்", "False information, fraud, or somebody else's name"),
    ("offensive", "புண்படுத்தும் அல்லது ஆபாசமான உள்ளடக்கம்", "Offensive or indecent content"),
    ("other", "வேறு காரணம் (கீழே எழுதுங்கள்)", "Something else (please write below)"),
];

const STYLE: &str = r#"*{box-sizing:border-box}body{margin:0;font:17px/1.6 system-ui,"Noto Sans Tamil","Nirmala UI",sans-serif;color:#16211f;background:#fff;overflow-wrap:anywhere}
main{max-width:640px;margin:0 auto;padding:24px 20px 56px}a{color:#0b5f58}h1{font-size:28px;line-height:1.3;margin:12px 0}
fieldset{border:0;margin:24px 0;padding:0}legend,.l{display:block;font-weight:600;margin-bottom:6px;padding:0}.r{display:flex;gap:12px;align-items:flex-start;padding:10px 0;min-height:44px}.r input{width:20px;height:20px;margin:4px 0 0;flex:0 0 auto}
textarea,.t{display:block;width:100%;font:inherit;padding:10px 12px;border:1px solid #6b7a77;border-radius:8px;background:#fff;color:inherit}.f{margin:20px 0}.h{color:#52605d;font-size:15px;margin:4px 0 0}
button{font:inherit;font-weight:600;min-height:48px;padding:8px 24px;border:0;border-radius:8px;background:#0b5f58;color:#fff}:focus-visible{outline:3px solid #0b5f58;outline-offset:3px}
.e{border-left:4px solid #b3261e;background:#fdf1f0;padding:12px 16px}.x{position:absolute;left:-9999px}
.pics{display:grid;gap:12px;margin:20px 0}.pics img{display:block;width:100%;height:auto;border-radius:10px;background:#f6f9f8}.p{font-size:22px;font-weight:600;margin:4px 0 0}.b{display:inline-flex;align-items:center;min-height:48px;padding:8px 20px;border-radius:8px;background:#0b5f58;color:#fff;font-weight:600;text-decoration:none}
.g{display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;padding:10px 0;border-bottom:1px solid #e5ecea}.g .n{flex:1 1 9em}.g small{display:block;color:#52605d;font-size:15px}.g input{width:96px;text-align:right}.sum{display:flex;justify-content:space-between;gap:16px;font-weight:600;font-size:20px;padding:14px 0}
details{border-bottom:1px solid #d5dfdd}summary{font-weight:600;padding:12px 0;min-height:44px;cursor:pointer}.second{background:#fff;color:#0b5f58;border:2px solid #0b5f58;margin-right:12px}.go{position:sticky;bottom:0;background:#fff;padding:12px 0;border-top:1px solid #d5dfdd}.state{background:#eef6f4;border-radius:10px;padding:16px;font-size:20px;font-weight:600}h2{font-size:20px;line-height:1.35;margin:24px 0 4px}section p{margin:0 0 8px}.lines{white-space:pre-line}"#;

/// The form goes back to where it came from, one style is let through by its content, and nothing else happens.
pub static POLICY: LazyLock<String> = LazyLock::new(|| {
    format!("default-src 'none'; style-src 'sha256-{}'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'", BASE64_STANDARD.encode(Sha256::digest(STYLE)))
});

pub fn shell(lang: Lang, title: &str, body: &str) -> String {
    shell_with(lang, title, "", body)
}

/// `head` is for one more line of ours in the head, never for what somebody wrote.
pub fn shell_with(lang: Lang, title: &str, head: &str, body: &str) -> String {
    format!(
        "<!doctype html>\n<html lang=\"{}\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<meta name=\"robots\" content=\"noindex, nofollow\">\n<link rel=\"icon\" href=\"data:,\">\n<title>{}</title>\n{head}<style>{STYLE}</style>\n</head>\n<body>\n<main>\n{body}\n</main>\n</body>\n</html>\n",
        lang.code(),
        escaped(title)
    )
}

/// What was filled in, shown again when something is missing.
#[derive(Default)]
pub struct Filled<'a> {
    pub reason: &'a str,
    pub message: &'a str,
    pub contact: &'a str,
    pub wrong: Option<Wrong>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Wrong {
    Reason,
    Message,
    TooLong,
}

pub fn form(site: &Site, lang: Lang, filled: &Filled) -> String {
    let say = |ta, en| lang.say(ta, en);
    let shop = match lang {
        Lang::Ta => site.name_ta.as_deref().unwrap_or(&site.name),
        Lang::En => &site.name,
    };
    let other = if lang == Lang::Ta { Lang::En } else { Lang::Ta };
    let title = say("இந்த இணையதளத்தைப் பற்றிப் புகார்", "Report this website");
    let wrong = filled.wrong.map_or(String::new(), |w| {
        let text = match w {
            Wrong::Reason => say("ஒரு காரணத்தைத் தேர்ந்தெடுங்கள்.", "Choose a reason."),
            Wrong::Message => say("என்ன தவறு என்று எழுதுங்கள்.", "Please write what is wrong."),
            Wrong::TooLong => say("மிக நீளமாக உள்ளது: விவரம் 1,000 எழுத்துகள், தொடர்பு 100 எழுத்துகள் வரை.", "Too long: up to 1,000 letters for the details and 100 for the contact."),
        };
        format!("<p class=\"e\" role=\"alert\">{text}</p>\n")
    });
    let reasons: String = REASONS
        .iter()
        .map(|(code, ta, en)| format!("<label class=\"r\"><input type=\"radio\" name=\"reason\" value=\"{code}\" required{}><span>{}</span></label>\n", if *code == filled.reason { " checked" } else { "" }, escaped(say(ta, en))))
        .collect();
    let body = format!(
        "<p><a href=\"/{other_code}/report\" lang=\"{other_code}\" hreflang=\"{other_code}\">{other_name}</a></p>\n<h1>{title}</h1>\n<p><strong>{shop}</strong></p>\n<p>{intro}</p>\n{wrong}<form method=\"post\" action=\"/{code}/report\">\n<fieldset><legend>{why}</legend>\n{reasons}</fieldset>\n<div class=\"f\"><label class=\"l\" for=\"m\">{details}</label><textarea id=\"m\" name=\"message\" rows=\"5\" maxlength=\"1000\">{message}</textarea></div>\n<div class=\"f\"><label class=\"l\" for=\"c\">{contact_label}</label><input class=\"t\" id=\"c\" name=\"contact\" maxlength=\"100\" autocomplete=\"off\" aria-describedby=\"ch\" value=\"{contact}\"><p class=\"h\" id=\"ch\">{contact_help}</p></div>\n<div class=\"x\" aria-hidden=\"true\"><label for=\"w\">Website</label><input id=\"w\" name=\"website\" tabindex=\"-1\" autocomplete=\"off\"></div>\n<button type=\"submit\">{send}</button>\n</form>",
        other_code = other.code(),
        other_name = if other == Lang::Ta { "தமிழ்" } else { "English" },
        shop = escaped(shop),
        intro = say("இந்தப் புகார் Webshopify India-க்கு வரும்; கடைக்குப் போகாது. உடனடி ஆபத்து என்றால் காவல் துறையை அழையுங்கள்.", "Your report goes to Webshopify India, not to the shop. If somebody is in danger, call the police."),
        code = lang.code(),
        why = say("என்ன தவறு?", "What is wrong?"),
        details = say("விவரம்", "Details"),
        message = escaped(filled.message),
        contact_label = say("உங்கள் மின்னஞ்சல் அல்லது தொலைபேசி (விரும்பினால்)", "Your e-mail or phone (if you like)"),
        contact_help = say("கேள்வி இருந்தால் மட்டும் தொடர்புகொள்வோம். புகாரைப் பார்த்து முடித்ததும் இது அழிக்கப்படும்.", "Used only if we have a question, and deleted once your report has been dealt with."),
        contact = escaped(filled.contact),
        send = say("புகாரை அனுப்பு", "Send the report"),
    );
    shell(lang, title, &body)
}

/// An item for a page of its own, in the words of one language. Nothing in it a visitor may not know.
pub struct Item {
    pub lang: Lang,
    pub shop: String,
    pub name: String,
    pub price: Option<String>,
    pub mrp: Option<String>,
    pub taxes: Option<String>,
    pub ask: Option<Ask>,
    pub back: String,
    pub pictures: Vec<Picture>,
}

/// To ask about it by WhatsApp.
pub struct Ask {
    pub href: String,
    pub label: String,
}

pub struct Picture {
    pub small: String,
    pub large: Option<String>,
    pub width: i32,
    pub height: i32,
}

pub fn item(i: &Item) -> String {
    let lang = i.lang;
    let pictures: String = i
        .pictures
        .iter()
        .enumerate()
        .map(|(n, p)| {
            let small = escaped(&p.small);
            let set = p.large.as_ref().map_or(String::new(), |l| format!(" srcset=\"{small} 320w, {} 1280w\" sizes=\"(min-width: 640px) 600px, 100vw\"", escaped(l)));
            // The first is what one came for; the others wait until they are near.
            let when = if n == 0 { "fetchpriority=\"high\"" } else { "loading=\"lazy\"" };
            format!("<img src=\"{small}\"{set} alt=\"{} {}\" width=\"{}\" height=\"{}\" {when}>\n", escaped(&i.name), n + 1, p.width, p.height)
        })
        .collect();
    let line = |class: &str, text: &Option<String>| text.as_ref().map_or(String::new(), |t| format!("<p class=\"{class}\">{}</p>\n", escaped(t)));
    let ask = i.ask.as_ref().map_or(String::new(), |a| format!("<p><a class=\"b\" href=\"{}\" rel=\"noopener\">{}</a></p>\n", escaped(&a.href), escaped(&a.label)));
    shell(
        lang,
        &format!("{} – {}", i.name, i.shop),
        &format!(
            "<p><a href=\"{}\">← {}</a></p>\n<h1>{}</h1>\n{}{}{}<div class=\"pics\">\n{pictures}</div>\n{ask}<p class=\"h\"><a href=\"/{}/report\" rel=\"nofollow\">{}</a></p>",
            escaped(&i.back),
            escaped(&i.shop),
            escaped(&i.name),
            line("p", &i.price),
            line("h", &i.mrp),
            line("h", &i.taxes),
            lang.code(),
            lang.say("இந்த இணையதளத்தைப் பற்றிப் புகார்", "Report this website"),
        ),
    )
}

pub fn sent(lang: Lang) -> String {
    let title = lang.say("நன்றி, புகார் வந்து சேர்ந்தது", "Thank you, your report has arrived");
    let text = lang.say("ஒருவர் இதைப் பார்ப்பார். தவறு இருந்தால் தளம் மூடப்படும்.", "A person will look at it. If something is wrong, the website will be closed.");
    let back = lang.say("கடையின் இணையதளத்துக்குத் திரும்பு", "Back to the shop's website");
    shell(lang, title, &format!("<h1>{title}</h1>\n<p>{text}</p>\n<p><a href=\"/\">{back}</a></p>"))
}

pub fn missing() -> String {
    shell(Lang::Ta, "இந்த முகவரியில் இணையதளம் இல்லை", "<h1>இந்த முகவரியில் இணையதளம் இல்லை</h1>\n<p lang=\"en\">There is no website at this address.</p>")
}

pub fn away() -> String {
    shell(Lang::Ta, "சிறிது நேரம் கழித்து முயற்சியுங்கள்", "<h1>சிறிது நேரம் கழித்து மீண்டும் முயற்சியுங்கள்</h1>\n<p lang=\"en\">This does not work right now. Please try again in a moment.</p>")
}
