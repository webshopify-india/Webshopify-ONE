//! What may be said of an item, and how a file says it (ADR-059): the rules of `libs/domain/catalogue/src/lib/import.ts`, by
//! which a browser shows its preview. Both are held to the same cases, `import.cases.json` beside it. Money is in paise and
//! quantities are in thousandths here.

use serde::de::{Deserialize, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde_json::Value;
use std::collections::HashMap;

/// What was sent, in the order it was sent: where a file has two columns of one meaning, the first is read.
#[derive(Default, Debug, Clone)]
pub struct Sent(pub Vec<(String, Value)>);

impl Sent {
    pub fn get(&self, name: &str) -> Option<&Value> {
        self.0.iter().find(|(n, _)| n == name).map(|(_, v)| v)
    }

    /// As words, with what is null left out, as one left out of the file.
    pub fn words(self) -> Words {
        self.0.into_iter().filter(|(_, v)| !v.is_null()).map(|(n, v)| (n, said(&v))).collect()
    }
}

impl<'de> Deserialize<'de> for Sent {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        struct Read;
        impl<'de> Visitor<'de> for Read {
            type Value = Sent;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("an object")
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Sent, M::Error> {
                let (mut sent, mut at) = (Vec::<(String, Value)>::new(), HashMap::<String, usize>::new());
                while let Some((name, value)) = map.next_entry::<String, Value>()? {
                    match at.get(&name) {
                        Some(&i) => sent[i].1 = value,
                        None => {
                            at.insert(name.clone(), sent.len());
                            sent.push((name, value));
                        }
                    }
                }
                Ok(Sent(sent))
            }
            fn visit_seq<S: SeqAccess<'de>>(self, mut list: S) -> Result<Sent, S::Error> {
                while list.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Sent::default())
            }
        }
        from.deserialize_any(Read)
    }
}

pub type Words = Vec<(String, String)>;

/// A value as the words somebody would have typed for it.
pub fn said(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::Bool(yes) => if *yes { "yes" } else { "no" }.into(),
        Value::String(s) => s.clone(),
        Value::Number(n) => match n.as_f64() {
            // Written out, these would be read as something they are not.
            Some(f) if f != 0.0 && !(1e-6..1e21).contains(&f.abs()) => format!("{f:e}"),
            Some(f) if !n.is_i64() && !n.is_u64() => f.to_string(),
            _ => n.to_string(),
        },
        Value::Array(list) => list.iter().map(said).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// What counts as a blank where a browser reads.
fn blank(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

pub fn trim(s: &str) -> &str {
    s.trim_matches(blank)
}

/// The length as a browser counts it.
pub fn length(s: &str) -> usize {
    s.encode_utf16().count()
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Fault {
    pub row: usize,
    pub field: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<&'static str>,
}

impl Fault {
    pub fn above_mrp(row: usize, mrp: i64) -> Self {
        Self { row, field: "selling_price", message: format!("Above the item's MRP of {}", money(mrp)), code: Some("ABOVE_MRP") }
    }
}

/// Paise as rupees with two decimals.
pub fn money(paise: i64) -> String {
    format!("{}.{:02}", paise / 100, paise % 100)
}

/// A unit or a tax class there is: its code in capitals, its id, and for a unit its decimals.
pub struct Known {
    pub code: String,
    pub id: String,
    pub decimals: i32,
}

pub struct Refs {
    pub units: Vec<Known>,
    pub classes: Vec<Known>,
}

/// Of two with one code the later one counts.
pub fn find<'a>(all: &'a [Known], code: &str) -> Option<&'a Known> {
    all.iter().rev().find(|k| k.code == code)
}

fn codes(all: &[Known]) -> String {
    let mut codes: Vec<&str> = vec![];
    for k in all {
        if !codes.contains(&&*k.code) {
            codes.push(&k.code);
        }
    }
    codes.join(", ")
}

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub row: usize,
    pub sku: Option<String>,
    pub name: String,
    pub name_ta: Option<String>,
    pub category: Option<String>,
    pub unit: String,
    pub hsn: Option<String>,
    pub class: String,
    pub mrp: Option<i64>,
    pub price: i64,
    pub cost: Option<i64>,
    pub barcode: Option<String>,
    pub loose: bool,
    pub reorder: Option<i64>,
    /// Left out when the file does not say: an item already in the shop then keeps what it has.
    pub batches: Option<bool>,
}

/// The column a heading stands for.
fn column(heading: &str) -> Option<&'static str> {
    Some(match heading {
        "sku" | "code" | "item_code" => "sku",
        "name" | "item" | "item_name" | "product" | "product_name" | "name_english" | "english_name" => "name",
        "name_ta" | "name_tamil" | "tamil_name" | "tamil" | "பெயர்" => "name_ta",
        "category" | "group" => "category",
        "unit" | "uom" => "unit",
        "hsn" | "hsn_code" | "hsn_sac" => "hsn",
        "tax_class" | "tax" | "gst" | "gst_rate" => "tax_class",
        "mrp" => "mrp",
        "selling_price" | "price" | "sale_price" | "rate" => "selling_price",
        "cost_price" | "cost" | "purchase_price" => "cost_price",
        "barcode" | "ean" => "barcode",
        "is_loose" | "loose" => "is_loose",
        "reorder_level" | "reorder" | "min_stock" => "reorder_level",
        "track_batches" | "by_batch" | "batches" | "batch_tracking" => "track_batches",
        _ => return None,
    })
}

/// Digits with up to `most` decimals after a point, as a whole number of the smallest part. Ten digits before the point at
/// most: the database holds no more.
fn decimal(s: &str, most: usize, scale: u32) -> Option<i64> {
    let (whole, part) = s.split_once('.').map_or((s, None), |(w, p)| (w, Some(p)));
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || part.is_some_and(|p| !digits(p) || p.len() > most) || whole.trim_start_matches('0').len() > 10 {
        return None;
    }
    let part = part.map_or(0, |p| p.parse::<i64>().unwrap_or(0) * 10i64.pow(scale - p.len() as u32));
    Some(whole.parse::<i64>().ok()? * 10i64.pow(scale) + part)
}

fn rupees(s: &str) -> Option<i64> {
    decimal(&s.chars().filter(|c| !matches!(c, '₹' | ',') && !blank(*c)).collect::<String>(), 2, 2)
}

/// "5", "5%", "gst5", "GST 18", "nil", "exempt": GST5, GST18, NIL, EXEMPT.
fn tax_class(s: &str) -> Option<String> {
    let v: String = trim(s).to_uppercase().chars().filter(|c| !blank(*c)).collect();
    match &*v {
        "" => return None,
        "NIL" | "0" | "0%" | "GST0" => return Some("NIL".into()),
        "EXEMPT" | "EXEMPTED" => return Some("EXEMPT".into()),
        _ => {}
    }
    let rate = v.strip_prefix("GST").unwrap_or(&v);
    let rate = rate.strip_suffix('%').unwrap_or(rate);
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let is_rate = rate.split_once('.').map_or(digits(rate), |(w, p)| digits(w) && digits(p));
    Some(if is_rate { format!("GST{}", rate.replace('.', "_")) } else { v })
}

/// Thirteen digits whose last is the check digit of GS1.
pub fn is_ean13(code: &str) -> bool {
    if code.len() != 13 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let sum: u32 = code.bytes().take(12).enumerate().map(|(i, b)| u32::from(b - b'0') * if i % 2 == 0 { 1 } else { 3 }).sum();
    (10 - sum % 10) % 10 == u32::from(code.as_bytes()[12] - b'0')
}

/// What kind of code it is, for the barcode's own row.
pub fn kind(code: &str) -> &'static str {
    match code.len() {
        13 if is_ean13(code) => "ean",
        12 if code.bytes().all(|b| b.is_ascii_digit()) => "upc",
        _ => "internal",
    }
}

fn yes_or_no(s: &str) -> Option<bool> {
    match s {
        "yes" | "y" | "true" | "1" | "ஆம்" => Some(true),
        "no" | "n" | "false" | "0" | "இல்லை" => Some(false),
        _ => None,
    }
}

/// The rows that are right, and every fault of the others. Rows are counted from 1, without the heading.
pub fn read(sent: &[Words], refs: &Refs) -> (Vec<Row>, Vec<Fault>) {
    // The first heading of each meaning, over all rows: rows of a file share theirs, others need not.
    let mut headings: HashMap<&'static str, &str> = HashMap::new();
    for (heading, _) in sent.iter().flatten() {
        if let Some(column) = column(heading) {
            headings.entry(column).or_insert(heading);
        }
    }
    let (mut rows, mut faults) = (vec![], vec![]);
    let (mut skus, mut barcodes) = (HashMap::<String, usize>::new(), HashMap::<String, usize>::new());
    for (i, words) in sent.iter().enumerate() {
        let row = i + 1;
        let before = faults.len();
        let get = |column: &str| headings.get(column).and_then(|h| words.iter().find(|(n, _)| n == h)).map_or("", |(_, v)| trim(v));
        let some = |s: &str| (!s.is_empty()).then(|| s.to_owned());
        let mut fail = |field: &'static str, message: String| faults.push(Fault { row, field, message, code: None });
        let unspaced = |s: &str| s.chars().filter(|c| !blank(*c)).collect::<String>();

        let name = get("name").to_owned();
        if name.is_empty() {
            fail("name", "Required".into());
        } else if length(&name) > 120 {
            fail("name", "Up to 120 characters".into());
        }
        let name_ta = some(get("name_ta"));
        if name_ta.as_deref().is_some_and(|n| length(n) > 120) {
            fail("name_ta", "Up to 120 characters".into());
        }

        let sku = some(get("sku"));
        if let Some(sku) = &sku {
            let same = sku.to_uppercase();
            if sku.len() > 40 || !sku.bytes().all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b)) {
                fail("sku", "Letters, digits, . _ / - up to 40".into());
            } else if let Some(first) = skus.get(&same) {
                fail("sku", format!("Repeated in the file (row {first})"));
            } else {
                skus.insert(same, row);
            }
        }

        let unit = some(&get("unit").to_uppercase()).unwrap_or_else(|| "PCS".into());
        let decimals = find(&refs.units, &unit).map(|u| u.decimals);
        if decimals.is_none() {
            fail("unit", format!("Unknown unit {unit}; known: {}", codes(&refs.units)));
        }
        let class = tax_class(get("tax_class"));
        match &class {
            None => fail("tax_class", "Required (for example GST5, GST18, NIL, EXEMPT)".into()),
            Some(class) if find(&refs.classes, class).is_none() => fail("tax_class", format!("Unknown tax class {class}; known: {}", codes(&refs.classes))),
            Some(_) => {}
        }
        let hsn = some(&unspaced(get("hsn")));
        if hsn.as_deref().is_some_and(|h| !matches!(h.len(), 4 | 6 | 8) || !h.bytes().all(|b| b.is_ascii_digit())) {
            fail("hsn", "4, 6 or 8 digits".into());
        }

        let price = rupees(get("selling_price"));
        if price.is_none() {
            fail("selling_price", "Required, rupees with up to two decimals".into());
        }
        let mut optional = |field: &'static str| {
            let typed = get(field);
            let read = rupees(typed);
            if read.is_none() && !typed.is_empty() {
                fail(field, "Rupees with up to two decimals".into());
            }
            read
        };
        let (mrp, cost) = (optional("mrp"), optional("cost_price"));
        // No retail dealer may sell a packed commodity above the price on it (Legal Metrology (Packaged Commodities) Rules, 18(2)).
        if price.zip(mrp).is_some_and(|(price, mrp)| price > mrp) {
            faults.push(Fault { row, field: "selling_price", message: "Above MRP".into(), code: Some("ABOVE_MRP") });
        }
        let mut fail = |field: &'static str, message: String| faults.push(Fault { row, field, message, code: None });

        let barcode = some(&unspaced(get("barcode")));
        if let Some(code) = &barcode {
            if !(4..=32).contains(&code.len()) || !code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
                fail("barcode", "4 to 32 letters or digits".into());
            } else if code.len() == 13 && code.bytes().all(|b| b.is_ascii_digit()) && !is_ean13(code) {
                fail("barcode", "EAN-13 check digit does not match".into());
            } else if let Some(first) = barcodes.get(code) {
                fail("barcode", format!("Repeated in the file (row {first})"));
            } else {
                barcodes.insert(code.clone(), row);
            }
        }

        let typed = get("is_loose").to_lowercase();
        let loose = match &*typed {
            "loose" => true,
            "" | "packed" => false,
            other => yes_or_no(other).unwrap_or_else(|| {
                fail("is_loose", "yes or no".into());
                false
            }),
        };

        let typed = get("reorder_level");
        let decimals = decimals.unwrap_or(3);
        let reorder = decimal(typed, decimals.max(1) as usize, 3).filter(|milli| decimals > 0 || milli % 1000 == 0);
        if reorder.is_none() && !typed.is_empty() {
            fail("reorder_level", if decimals == 0 { "Whole number".into() } else { format!("Up to {decimals} decimals") });
        }

        let typed = get("track_batches").to_lowercase();
        let batches = yes_or_no(&typed);
        if batches.is_none() && !typed.is_empty() {
            fail("track_batches", "yes or no".into());
        }

        if faults.len() == before
            && let (Some(class), Some(price)) = (class, price)
        {
            rows.push(Row { row, sku, name, name_ta, category: some(get("category")), unit, hsn, class, mrp, price, cost, barcode, loose, reorder, batches });
        }
    }
    (rows, faults)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The very cases the browser's rules are held to, with what these gave for them.
    #[test]
    fn reads_a_file_as_the_browser_does() {
        #[derive(serde::Deserialize)]
        struct Case {
            rows: Vec<Sent>,
            read: Vec<Value>,
            faults: Value,
        }
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../../libs/domain/catalogue/src/lib/import.cases.json")).unwrap();
        let known = |code: &str, decimals| Known { code: code.into(), id: String::new(), decimals };
        let refs = Refs { units: vec![known("PCS", 0), known("KG", 3), known("BAG", 1)], classes: ["NIL", "EXEMPT", "GST5", "GST18", "GST0_25"].map(|c| known(c, 0)).into() };
        assert!(cases.len() > 50);
        for case in cases {
            let words: Vec<Words> = case.rows.iter().cloned().map(Sent::words).collect();
            let (rows, faults) = read(&words, &refs);
            assert_eq!(serde_json::to_value(faults).unwrap(), case.faults, "{:?}", case.rows);
            let rows: Vec<Value> = rows
                .into_iter()
                .map(|r| {
                    let mut told = serde_json::json!({ "row": r.row, "sku": r.sku, "name": r.name, "nameTa": r.name_ta, "category": r.category, "unitCode": r.unit, "hsnCode": r.hsn, "taxClassCode": r.class, "mrp": r.mrp, "sellingPrice": r.price, "costPrice": r.cost, "barcode": r.barcode, "isLoose": r.loose, "reorderLevel": r.reorder, "trackBatches": r.batches });
                    told.as_object_mut().unwrap().retain(|_, v| !v.is_null());
                    told
                })
                .collect();
            assert_eq!(rows, case.read, "{:?}", case.rows);
        }
    }

    #[test]
    fn says_a_number_as_it_would_be_typed() {
        for (sent, says) in [("62.5", "62.5"), ("5.0", "5"), ("37", "37"), ("true", "yes"), ("\"a\"", "a"), ("[1,null,\"b\"]", "1,,b"), ("{}", "[object Object]")] {
            assert_eq!(said(&serde_json::from_str(sent).unwrap()), says);
        }
        for sent in ["1e21", "1e-7"] {
            assert!(said(&serde_json::from_str(sent).unwrap()).contains('e'));
        }
    }

    #[test]
    fn takes_no_more_than_the_database_holds() {
        assert_eq!([rupees("9999999999.99"), rupees("10000000000"), rupees("0000000000001")], [Some(999_999_999_999), None, Some(100)]);
    }
}
