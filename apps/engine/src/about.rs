//! About a shop, as the law asks it of a website that takes orders (ADR-061): who sells, who hears complaints, what can be
//! brought back; and a complaint with a number, a copy and an answer.

use crate::details::Details;
use crate::gallery::{away_as, is_uuid, refused, who};
use crate::goods::note;
use crate::order::{fresh, hash, is_token};
use crate::page::{self, Lang, shell, shell_with};
use crate::site::{self, Visit};
use crate::text::{self, escaped};
use crate::web::{Parts, away, html};
use crate::{Failed, api, db};
use axum::Json;
use axum::extract::{Form, Path, RawQuery, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

const MANAGE: &str = "sites.site.manage";
/// Open ones of one shop, and from one number: beyond it somebody plays.
const OPEN_MOST: i64 = 100;
const OF_ONE_NUMBER: i64 = 3;

fn missing() -> Response {
    html(StatusCode::NOT_FOUND, page::missing())
}

fn of(lang: Lang, en: Option<&String>, ta: Option<&String>) -> String {
    (if lang == Lang::Ta { ta.or(en) } else { en.or(ta) }).cloned().unwrap_or_default()
}

fn shop_name(d: &Details, lang: Lang) -> String {
    of(lang, Some(&d.name), d.name_ta.as_ref())
}

/// What is said of the shop; what the owner has not written is left out.
fn about_page(d: &Details, lang: Lang, back: &str) -> String {
    let title = lang.say("கடையைப் பற்றி", "About this shop");
    let row = |label: &str, text: &str| if text.is_empty() { String::new() } else { format!("<section><h2>{label}</h2><p class=\"lines\">{}</p></section>\n", escaped(text)) };
    let some = |t: &Option<String>| t.clone().unwrap_or_default();
    let call = |p: &str| format!("<a href=\"tel:{}\">{}</a>", p.chars().filter(|c| c.is_ascii_digit() || *c == '+').collect::<String>(), escaped(p));
    let contact: Vec<String> = [d.phone.as_deref().map(call), d.email.as_ref().map(|e| format!("<a href=\"mailto:{0}\">{0}</a>", escaped(e)))].into_iter().flatten().collect();
    let contact = if contact.is_empty() { String::new() } else { format!("<section><h2>{}</h2><p>{}</p></section>\n", lang.say("தொடர்பு", "Contact"), contact.join("<br>")) };
    let officer = match (&d.officer_name, &d.officer_phone) {
        (Some(name), Some(phone)) => {
            let role = d.officer_role.as_ref().map_or(String::new(), |r| format!(", {}", escaped(r)));
            format!(
                "<section><h2>{}</h2><p>{}{role}<br>{}</p>\n<p>{}</p>\n<p><a class=\"b\" href=\"/{}/complaint\" rel=\"nofollow\">{}</a></p></section>\n",
                lang.say("புகார்களைக் கேட்பவர்", "Who hears complaints"),
                escaped(name),
                call(phone),
                lang.say("48 மணி நேரத்துக்குள் புகார் பார்க்கப்படும்; ஒரு மாதத்துக்குள் பதில் வரும்.", "A complaint is looked at within 48 hours and answered within a month."),
                lang.code(),
                lang.say("புகார் எழுத", "Write a complaint"),
            )
        }
        _ => String::new(),
    };
    let body = [
        row(lang.say("சட்டப்படியான பெயர்", "Legal name"), &some(&d.legal_name)),
        row(lang.say("முகவரி", "Address"), &of(lang, d.address.as_ref(), d.address_ta.as_ref())),
        row(lang.say("மற்றக் கிளைகள்", "Other branches"), &some(&d.branches)),
        contact,
        row(lang.say("FSSAI உரிமம் அல்லது பதிவு எண்", "FSSAI licence or registration number"), &some(&d.fssai)),
        row(lang.say("திருப்பிக் கொடுப்பது, பணம் திரும்பப் பெறுவது, மாற்றுவது", "Returns, refunds and exchange"), &of(lang, d.returns.as_ref(), d.returns_ta.as_ref())),
        officer,
    ]
    .concat();
    shell(
        lang,
        &format!("{title} – {}", shop_name(d, lang)),
        &format!("<p><a href=\"{}\">← {}</a></p>\n<h1>{title}</h1>\n{body}<p class=\"h\">{}</p>", escaped(back), escaped(&shop_name(d, lang)), lang.say("இந்த இணையதளம் Webshopify One-இல் செய்யப்பட்டது. விற்பவர் கடை; Webshopify அல்ல.", "This website is made with Webshopify One. The shop sells; Webshopify does not.")),
    )
}

pub async fn show(State(parts): State<Parts>, Path(code): Path<String>, headers: HeaderMap) -> Response {
    let Some(lang) = Lang::of(&code) else { return missing() };
    match visit(&parts, &headers).await {
        Ok(Some(v)) => html(StatusCode::OK, about_page(&v.site, lang, &crate::site_page::path_of(&v.site, lang))),
        Ok(None) => missing(),
        Err(why) => away(why),
    }
}

async fn visit(parts: &Parts, headers: &HeaderMap) -> Result<Option<Visit>, Failed> {
    site::visit(parts, headers, &mut parts.pool.get().await?).await
}

// ---- a complaint --------------------------------------------------------------------------

#[derive(serde::Deserialize, Default)]
#[serde(default)]
pub struct Sent {
    once: String,
    message: String,
    order: String,
    name: String,
    phone: String,
    /// Nobody sees this field. A program that fills in everything does.
    website: String,
}

fn form(d: &Details, lang: Lang, sent: &Sent, wrong: &str) -> String {
    let title = lang.say("கடைக்குப் புகார்", "A complaint to the shop");
    let text = match wrong {
        "MESSAGE" => lang.say("என்ன நடந்தது என்று எழுதுங்கள், 1,000 எழுத்துகளுக்குள்.", "Write what has happened, in up to 1,000 letters."),
        "ORDER" => lang.say("ஆர்டர் எண் ஓர் எண்ணாக இருக்க வேண்டும். தெரியாவிட்டால் காலியாக விடுங்கள்.", "The number of the order is a number. Leave it empty if you do not know it."),
        "NAME" => lang.say("உங்கள் பெயரை எழுதுங்கள் (80 எழுத்துகள் வரை).", "Write your name, up to 80 letters."),
        "PHONE" => lang.say("பத்து இலக்க மொபைல் எண்ணை எழுதுங்கள்.", "Write a mobile number of ten digits."),
        "BUSY" => lang.say("உங்கள் எண்ணில் ஏற்கெனவே மூன்று புகார்கள் நிலுவையில் உள்ளன, அல்லது கடையில் நிறையப் புகார்கள் காத்திருக்கின்றன. கடையை அழையுங்கள்.", "Three complaints from your number are still open, or many are waiting at the shop. Please call the shop."),
        _ => "",
    };
    let alert = if text.is_empty() { String::new() } else { format!("<p class=\"e\" role=\"alert\">{text}</p>\n") };
    let field = |id: &str, label: &str, more: &str, value: &str| format!("<div class=\"f\"><label class=\"l\" for=\"{id}\">{label}</label><input class=\"t\" id=\"{id}\" name=\"{id}\" value=\"{}\" {more}></div>\n", escaped(value));
    shell(
        lang,
        &format!("{title} – {}", shop_name(d, lang)),
        &format!(
            "<p><a href=\"/{code}/about\">← {}</a></p>\n<h1>{title}</h1>\n<p><strong>{}</strong></p>\n{alert}<form method=\"post\" action=\"/{code}/complaint\">\n<input type=\"hidden\" name=\"once\" value=\"{}\">\n<div class=\"f\"><label class=\"l\" for=\"message\">{}</label><textarea id=\"message\" name=\"message\" rows=\"6\" maxlength=\"1000\" required>{}</textarea></div>\n{}{}{}<p class=\"h\">{}</p>\n<div class=\"x\" aria-hidden=\"true\"><label for=\"w\">Website</label><input id=\"w\" name=\"website\" tabindex=\"-1\" autocomplete=\"off\"></div>\n<button>{}</button>\n</form>",
            lang.say("கடையைப் பற்றி", "About this shop"),
            escaped(&shop_name(d, lang)),
            escaped(&sent.once),
            lang.say("என்ன நடந்தது?", "What has happened?"),
            escaped(&sent.message),
            field("order", lang.say("ஆர்டர் எண் (தெரிந்தால்)", "Number of the order, if you know it"), "inputmode=\"numeric\" maxlength=\"9\"", &sent.order),
            field("name", lang.say("உங்கள் பெயர்", "Your name"), "required maxlength=\"80\" autocomplete=\"name\"", &sent.name),
            field("phone", lang.say("மொபைல் எண்", "Mobile number"), "required type=\"tel\" inputmode=\"tel\" maxlength=\"16\" autocomplete=\"tel\"", &sent.phone),
            lang.say("இது கடைக்கு மட்டும் போகும். பதில் வந்து 180 நாட்களில் உங்கள் பெயர், எண், எழுதியது எல்லாம் அழிக்கப்படும்.", "This goes to the shop only. Your name, number and words are deleted 180 days after the answer."),
            lang.say("புகாரை அனுப்பு", "Send the complaint"),
            code = lang.code(),
        ),
    )
}

/// A shop that has said who hears complaints; without that there is nobody to send one to.
async fn hearing(parts: &Parts, headers: &HeaderMap) -> Result<Option<Visit>, Failed> {
    Ok(visit(parts, headers).await?.filter(|v| v.site.officer_name.is_some() && v.site.officer_phone.is_some()))
}

pub async fn ask(State(parts): State<Parts>, Path(code): Path<String>, headers: HeaderMap) -> Response {
    let Some(lang) = Lang::of(&code) else { return missing() };
    let work = async {
        let Some(v) = hearing(&parts, &headers).await? else { return Ok(missing()) };
        let sent = Sent { once: fresh(&parts).await?, ..Sent::default() };
        Ok(html(StatusCode::OK, form(&v.site, lang, &sent, "")))
    };
    work.await.unwrap_or_else(away)
}

pub async fn take(State(parts): State<Parts>, Path(code): Path<String>, headers: HeaderMap, Form(mut sent): Form<Sent>) -> Response {
    let Some(lang) = Lang::of(&code) else { return missing() };
    let work = async {
        let Some(v) = hearing(&parts, &headers).await? else { return Ok(missing()) };
        if !is_token(&sent.once) {
            sent.once = fresh(&parts).await?;
            return Ok(html(StatusCode::BAD_REQUEST, form(&v.site, lang, &sent, "")));
        }
        let there = || (StatusCode::SEE_OTHER, [(header::LOCATION, format!("/{code}/complaint/{}", sent.once))]).into_response();
        // A program that fills in everything is led on, to a page that is not there.
        if !sent.website.is_empty() {
            return Ok(there());
        }
        let wrong = |why: &str| Ok(html(StatusCode::BAD_REQUEST, form(&v.site, lang, &sent, why)));
        let Some(message) = text::words(&sent.message, 1000, true).filter(|m| !m.is_empty()) else { return wrong("MESSAGE") };
        let order: Option<i32> = match sent.order.trim() {
            "" => None,
            n => match n.parse().ok().filter(|n| *n > 0) {
                Some(n) => Some(n),
                None => return wrong("ORDER"),
            },
        };
        let Some(name) = text::words(&sent.name, 80, false).filter(|n| !n.is_empty()) else { return wrong("NAME") };
        let Some(phone) = text::mobile(&sent.phone) else { return wrong("PHONE") };
        let mut client = parts.pool.get().await?;
        let tx = db::begin(&mut client, &v.org, "").await?;
        tx.execute("SELECT pg_advisory_xact_lock(hashtextextended('site-complaint:' || $1, 0))", &[&v.org]).await?;
        let token = hash(&sent.once);
        // Sent twice by an impatient finger it is still one.
        if tx.query_opt("SELECT 1 FROM sites.complaint WHERE token_hash = $1", &[&token]).await?.is_some() {
            return Ok(there());
        }
        let open = tx.query_one("SELECT count(*), count(*) FILTER (WHERE phone = $1) FROM sites.complaint WHERE closed_at IS NULL", &[&phone]).await?;
        if open.get::<_, i64>(0) >= OPEN_MOST || open.get::<_, i64>(1) >= OF_ONE_NUMBER {
            return wrong("BUSY");
        }
        tx.execute(
            "INSERT INTO sites.complaint (org_id, number, token_hash, lang, order_number, name, phone, message) VALUES ($1::text::uuid, (SELECT coalesce(max(number), 0) + 1 FROM sites.complaint), $2, $3, $4, $5, $6, $7)",
            &[&v.org, &token, &lang.code(), &order, &name, &phone, &message],
        )
        .await?;
        tx.commit().await?;
        Ok::<_, Failed>(there())
    };
    work.await.unwrap_or_else(away)
}

/// How a complaint stands, with a copy of it, for whoever has its address: their words, and neither name nor number.
pub async fn standing(State(parts): State<Parts>, Path((code, token)): Path<(String, String)>, headers: HeaderMap) -> Response {
    let (Some(lang), true) = (Lang::of(&code), is_token(&token)) else { return missing() };
    let work = async {
        let Some(v) = visit(&parts, &headers).await? else { return Ok(missing()) };
        let mut client = parts.pool.get().await?;
        let tx = db::begin(&mut client, &v.org, "").await?;
        let day = |of: &str| format!("to_char({of} AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY')");
        let asked = format!("SELECT number, message, order_number, answer, seen_at IS NOT NULL, {}, {} FROM sites.complaint WHERE token_hash = $1", day("created_at"), day("closed_at"));
        let Some(r) = tx.query_opt(&asked, &[&hash(&token)]).await? else { return Ok(missing()) };
        let (answer, seen): (Option<String>, bool) = (r.get(3), r.get(4));
        let (state, told) = match (&answer, seen) {
            (Some(_), _) => (lang.say("பதில் வந்தது", "Answered"), ""),
            (None, true) => (lang.say("கடை பார்த்துவிட்டது", "Seen by the shop"), lang.say("அனுப்பிய நாளிலிருந்து ஒரு மாதத்துக்குள் பதில் இங்கே வரும்.", "The answer comes here within a month of the day it was sent.")),
            (None, false) => (lang.say("அனுப்பப்பட்டது", "Sent"), lang.say("48 மணி நேரத்துக்குள் கடை பார்க்கும்.", "The shop looks at it within 48 hours.")),
        };
        let title = format!("{} {}", lang.say("புகார்", "Complaint"), r.get::<_, i32>(0));
        let part = |label: &str, text: &str| format!("<section><h2>{label}</h2><p class=\"lines\">{}</p></section>\n", escaped(text));
        let order = r.get::<_, Option<i32>>(2).map_or(String::new(), |n| format!("<p>{} {n}</p>\n", lang.say("ஆர்டர்", "Order")));
        let answer = answer.map_or(String::new(), |a| part(&format!("{} ({})", lang.say("கடையின் பதில்", "The shop's answer"), r.get::<_, Option<String>>(6).unwrap_or_default()), &a));
        let words: Option<String> = r.get(1);
        let copy = words.map_or(String::new(), |m| part(&format!("{} ({})", lang.say("நீங்கள் எழுதியது", "What you wrote"), r.get::<_, String>(5)), &m));
        Ok::<_, Failed>(html(
            StatusCode::OK,
            shell_with(
                lang,
                &format!("{title} – {}", shop_name(&v.site, lang)),
                "",
                &format!(
                    "<h1>{title}</h1>\n<p><strong>{}</strong></p>\n<p class=\"state\" role=\"status\">{state}</p>\n<p>{told}</p>\n{answer}{copy}{order}<p class=\"h\">{}</p>\n<p><a href=\"/{}/about\">{}</a></p>",
                    escaped(&shop_name(&v.site, lang)),
                    lang.say("இந்தப் பக்கத்துக்கு மீண்டும் வர, முகவரியைச் சேமித்து வையுங்கள். தேசிய நுகர்வோர் உதவி எண்: 1915.", "Keep the address of this page to come back to it. National Consumer Helpline: 1915."),
                    lang.code(),
                    lang.say("கடையைப் பற்றி", "About this shop"),
                ),
            ),
        ))
    };
    work.await.unwrap_or_else(away)
}

// ---- the shop's side ------------------------------------------------------------------------

fn sorry(why: Failed) -> Response {
    away_as(why, "complaints", "AWAY", "This does not work right now")
}

/// `?closed=1`: those that are answered, the last hundred; otherwise those that are not, the oldest first.
pub async fn list(State(parts): State<Parts>, RawQuery(query): RawQuery, headers: HeaderMap) -> Response {
    match who(&parts, Method::GET, MANAGE, &headers).await {
        Ok(who) => read(&parts, &who, query.as_deref() == Some("closed=1")).await.unwrap_or_else(sorry),
        Err(no) => no,
    }
}

async fn read(parts: &Parts, who: &api::Who, closed: bool) -> Result<Response, Failed> {
    let mut client = parts.pool.get().await?;
    let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
    let at = |of: &str| format!("to_char(({of}) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')");
    let of = format!(
        "SELECT jsonb_build_object('id', id, 'number', number, 'order', order_number, 'name', name, 'phone', phone, 'message', message, 'answer', answer, 'createdAt', {}, 'seenAt', {}, 'closedAt', {}, 'seeBy', {}, 'answerBy', {},
            'late', closed_at IS NULL AND now() > CASE WHEN seen_at IS NULL THEN created_at + interval '48 hours' ELSE created_at + interval '1 month' END)::text
         FROM sites.complaint WHERE (closed_at IS NOT NULL) = $1 ORDER BY CASE WHEN $1 THEN -number ELSE number END LIMIT 100",
        at("created_at"),
        at("seen_at"),
        at("closed_at"),
        at("created_at + interval '48 hours'"),
        at("created_at + interval '1 month'")
    );
    let all = tx.query(&of, &[&closed]).await?.iter().map(|r| serde_json::from_str::<Value>(r.get(0))).collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!({ "complaints": all })).into_response())
}

#[derive(serde::Deserialize)]
pub struct Answer {
    #[serde(default)]
    answer: String,
}

pub async fn seen(state: State<Parts>, Path(id): Path<String>, headers: HeaderMap) -> Response {
    change(state, id, headers, None).await
}

/// An answer ends it. Whoever complained reads it on the page they were given.
pub async fn answer(state: State<Parts>, Path(id): Path<String>, headers: HeaderMap, Json(body): Json<Answer>) -> Response {
    change(state, id, headers, Some(body.answer)).await
}

async fn change(State(parts): State<Parts>, id: String, headers: HeaderMap, said: Option<String>) -> Response {
    let who = match who(&parts, Method::POST, MANAGE, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    let none = || refused(StatusCode::NOT_FOUND, "COMPLAINT_NOT_FOUND", "Complaint not found");
    if !is_uuid(&id) {
        return none();
    }
    let said = match said.map(|s| text::words(&s, 1000, true).filter(|a| !a.is_empty())) {
        Some(None) => return (StatusCode::BAD_REQUEST, Json(json!({ "statusCode": 400, "message": "Validation failed", "errors": [{ "field": "answer", "message": "1 to 1000 characters" }] }))).into_response(),
        said => said.flatten(),
    };
    let work = async {
        let mut client = parts.pool.get().await?;
        let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
        let Some(now) = tx.query_opt("SELECT closed_at IS NOT NULL, seen_at IS NOT NULL, number FROM sites.complaint WHERE id = $1::text::uuid FOR UPDATE", &[&id]).await? else { return Ok(none()) };
        if now.get(0) {
            return Ok(refused(StatusCode::CONFLICT, "COMPLAINT_ANSWERED", "This complaint is answered already"));
        }
        if said.is_some() || !now.get::<_, bool>(1) {
            tx.execute("UPDATE sites.complaint SET seen_at = coalesce(seen_at, now()), answer = $2, closed_at = CASE WHEN $2::text IS NOT NULL THEN now() END WHERE id = $1::text::uuid", &[&id, &said]).await?;
            note(&tx, &who, "site_complaint", &id, if said.is_some() { "answered" } else { "seen" }, None, json!({ "number": now.get::<_, i32>(2) })).await?;
        }
        tx.commit().await?;
        read(&parts, &who, false).await
    };
    work.await.unwrap_or_else(sorry)
}
