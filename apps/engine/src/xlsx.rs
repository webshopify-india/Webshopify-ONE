//! A workbook for Excel: Office Open XML with nothing in it but text, numbers and four formats (ADR-038).

use flate2::{Compression, Crc, write::DeflateEncoder};
use std::io::Write;

/// An amount is in paise and written as rupees with two decimals; a quantity in thousandths, with three.
#[derive(Clone, Debug)]
pub enum Cell {
    Empty,
    Text(String),
    Number(f64),
    Paise(i64),
    Milli(i64),
}

impl From<&str> for Cell {
    fn from(s: &str) -> Self {
        Self::Text(s.into())
    }
}
impl From<String> for Cell {
    fn from(s: String) -> Self {
        Self::Text(s)
    }
}
impl<T: Into<Cell>> From<Option<T>> for Cell {
    fn from(some: Option<T>) -> Self {
        some.map_or(Self::Empty, Into::into)
    }
}

pub struct Sheet {
    /// At most 31 characters, none of : \ / ? * [ ]
    pub name: String,
    /// Lines above the table: what it is, and what to know about it.
    pub notes: Vec<String>,
    pub columns: Vec<(String, u32)>,
    pub rows: Vec<Vec<Cell>>,
}

/// A column of the usual width.
pub fn col(title: &str) -> (String, u32) {
    wide(title, 14)
}

pub fn wide(title: &str, width: u32) -> (String, u32) {
    (title.into(), width)
}

fn xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' | '\n' | '\r' => out.push(c),
            '\u{fffe}' | '\u{ffff}' => {}
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

fn column(i: usize) -> String {
    let last = char::from(b'A' + (i % 26) as u8);
    if i < 26 { last.into() } else { format!("{}{last}", column(i / 26 - 1)) }
}

/// The point is moved, so that no figure passes through a fraction a computer cannot hold.
fn point(n: i64, places: u32) -> String {
    let (size, whole) = (n.unsigned_abs(), 10u64.pow(places));
    format!("{}{}.{:0w$}", if n < 0 { "-" } else { "" }, size / whole, size % whole, w = places as usize)
}

fn cell(value: &Cell, at: &str, style: &str) -> String {
    match value {
        Cell::Empty => String::new(),
        Cell::Number(n) => format!(r#"<c r="{at}"><v>{n}</v></c>"#),
        // Text is text, also where it begins with = or +: Excel works nothing out from it.
        Cell::Text(s) => format!(r#"<c r="{at}" t="inlineStr"{style}><is><t xml:space="preserve">{}</t></is></c>"#, xml(s)),
        Cell::Paise(n) => format!(r#"<c r="{at}" s="2"><v>{}</v></c>"#, point(*n, 2)),
        Cell::Milli(n) => format!(r#"<c r="{at}" s="3"><v>{}</v></c>"#, point(*n, 3)),
    }
}

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG: &str = "http://schemas.openxmlformats.org/package/2006";

fn sheet(s: &Sheet) -> String {
    let top = s.notes.len() + 1;
    let row = |n: usize, cells: &[Cell], style: &str| {
        let cells: String = cells.iter().enumerate().map(|(i, c)| cell(c, &format!("{}{n}", column(i)), style)).collect();
        format!(r#"<row r="{n}">{cells}</row>"#)
    };
    let cols: String = s.columns.iter().enumerate().map(|(i, (_, width))| format!(r#"<col min="{0}" max="{0}" width="{width}" customWidth="1"/>"#, i + 1)).collect();
    let notes: String = s.notes.iter().enumerate().map(|(i, n)| row(i + 1, &[n.as_str().into()], "")).collect();
    let titles: Vec<Cell> = s.columns.iter().map(|(t, _)| t.as_str().into()).collect();
    let rows: String = s.rows.iter().enumerate().map(|(n, r)| row(top + 1 + n, r, "")).collect();
    format!(
        r#"{HEAD}<worksheet xmlns="{MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="{top}" topLeftCell="A{}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>{cols}</cols><sheetData>{notes}{}{rows}</sheetData></worksheet>"#,
        top + 1,
        row(top, &titles, r#" s="1""#)
    )
}

const STYLES: &str = r#"<numFmts count="2"><numFmt numFmtId="164" formatCode="0.00"/><numFmt numFmtId="165" formatCode="0.000"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>"#;

pub fn workbook(sheets: &[Sheet]) -> std::io::Result<Vec<u8>> {
    let each = |f: &dyn Fn(usize, &Sheet) -> String| sheets.iter().enumerate().map(|(i, s)| f(i + 1, s)).collect::<String>();
    let kind = "application/vnd.openxmlformats";
    let mut files = vec![
        (
            "[Content_Types].xml".to_owned(),
            format!(
                r#"{HEAD}<Types xmlns="{PKG}/content-types"><Default Extension="rels" ContentType="{kind}-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{kind}-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="{kind}-officedocument.spreadsheetml.styles+xml"/>{}</Types>"#,
                each(&|i, _| format!(r#"<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="{kind}-officedocument.spreadsheetml.worksheet+xml"/>"#))
            ),
        ),
        ("_rels/.rels".into(), format!(r#"{HEAD}<Relationships xmlns="{PKG}/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#)),
        (
            "xl/workbook.xml".into(),
            format!(r#"{HEAD}<workbook xmlns="{MAIN}" xmlns:r="{REL}"><sheets>{}</sheets></workbook>"#, each(&|i, s| format!(r#"<sheet name="{}" sheetId="{i}" r:id="rId{i}"/>"#, xml(&s.name)))),
        ),
        (
            "xl/_rels/workbook.xml.rels".into(),
            format!(
                r#"{HEAD}<Relationships xmlns="{PKG}/relationships">{}<Relationship Id="rId{}" Type="{REL}/styles" Target="styles.xml"/></Relationships>"#,
                each(&|i, _| format!(r#"<Relationship Id="rId{i}" Type="{REL}/worksheet" Target="worksheets/sheet{i}.xml"/>"#)),
                sheets.len() + 1
            ),
        ),
        ("xl/styles.xml".into(), format!(r#"{HEAD}<styleSheet xmlns="{MAIN}">{STYLES}"#)),
    ];
    files.extend(sheets.iter().enumerate().map(|(i, s)| (format!("xl/worksheets/sheet{}.xml", i + 1), sheet(s))));
    zip(&files)
}

fn zip(files: &[(String, String)]) -> std::io::Result<Vec<u8>> {
    let (mut out, mut index) = (vec![], vec![]);
    for (name, text) in files {
        let mut crc = Crc::new();
        crc.update(text.as_bytes());
        let mut packed = DeflateEncoder::new(vec![], Compression::default());
        packed.write_all(text.as_bytes())?;
        let packed = packed.finish()?;
        // What both records share: version, UTF-8 names, deflate, 1 January 1980, checksum, sizes, length of the name, no extra.
        let mut common = vec![];
        for n in [20u16, 0x0800, 8, 0, 0x21] {
            common.extend(n.to_le_bytes());
        }
        for n in [crc.sum(), packed.len() as u32, text.len() as u32] {
            common.extend(n.to_le_bytes());
        }
        common.extend((name.len() as u16).to_le_bytes());
        common.extend([0, 0]);
        index.extend([0x50, 0x4b, 1, 2, 20, 0]);
        index.extend(&common);
        index.extend([0; 10]);
        index.extend((out.len() as u32).to_le_bytes());
        index.extend(name.as_bytes());
        out.extend([0x50, 0x4b, 3, 4]);
        out.extend(common);
        out.extend(name.as_bytes());
        out.extend(packed);
    }
    let (at, count) = (out.len() as u32, (files.len() as u16).to_le_bytes());
    let long = (index.len() as u32).to_le_bytes();
    out.extend(index);
    out.extend([0x50, 0x4b, 5, 6, 0, 0, 0, 0]);
    out.extend(count);
    out.extend(count);
    out.extend(long);
    out.extend(at.to_le_bytes());
    out.extend([0, 0]);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_figures_by_moving_the_point_and_names_columns() {
        assert_eq!([point(5, 2), point(-5, 2), point(123_456, 2), point(-1_250, 3), point(0, 2)], ["0.05", "-0.05", "1234.56", "-1.250", "0.00"]);
        assert_eq!([0, 25, 26, 51, 52, 701, 702].map(column), ["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
    }

    #[test]
    fn what_a_person_wrote_stays_text() {
        let made = cell(&"=1+1 <b>\u{1}\u{fffe}\"&".into(), "A1", "");
        assert_eq!(made, r#"<c r="A1" t="inlineStr"><is><t xml:space="preserve">=1+1 &lt;b&gt;&quot;&amp;</t></is></c>"#);
        assert_eq!(cell(&Cell::Number(0.25), "B2", ""), r#"<c r="B2"><v>0.25</v></c>"#);
    }
}
