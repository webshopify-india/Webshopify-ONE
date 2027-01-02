//! What a shop sold and bought in a period, in the tables of FORM GSTR-1 and GSTR-3B (ADR-038, ADR-039, ADR-060; rule 59(4)
//! of the CGST Rules and the manuals of the GST portal, read 2026-12-31: RC-106, RC-107). Documents in, tables out, in paise.
//! Credit notes count with a minus where the form asks for net figures, and stand by themselves where it lists them.

use std::collections::HashMap;

/// Taxable value, IGST, CGST, SGST, cess.
pub type Tax = [i64; 5];

pub fn add(to: &mut Tax, more: &Tax, sign: i64) {
    for (to, more) in to.iter_mut().zip(more) {
        *to += sign * more;
    }
}

pub fn sums<'a>(rows: impl Iterator<Item = &'a Tax>) -> Tax {
    rows.fold([0; 5], |mut all, row| {
        add(&mut all, row, 1);
        all
    })
}

#[derive(serde::Deserialize, Clone, Debug)]
pub struct Line {
    pub hsn: Option<String>,
    pub unit: String,
    pub milli: i64,
    /// In hundredths of a percent.
    pub rate: i64,
    /// At 0%: exempt by notification, and not merely nil rated.
    pub exempt: bool,
    pub total: i64,
    pub tax: Tax,
}

/// The bill a credit note lowers.
#[derive(serde::Deserialize, Clone, Debug)]
pub struct Against {
    pub number: String,
    pub date: String,
    pub total: i64,
}

#[derive(serde::Deserialize, Clone, Debug)]
pub struct Doc {
    pub kind: String,
    pub number: String,
    /// YYYY-MM-DD.
    pub date: String,
    pub terminal: String,
    pub year: String,
    pub sequence: i64,
    pub gstin: Option<String>,
    pub buyer: Option<String>,
    /// The State the goods went to, where that is not the shop's own.
    pub place: Option<String>,
    pub mode: String,
    pub shop_gstin: Option<String>,
    pub shop_state: String,
    pub test: bool,
    pub total: i64,
    pub round_off: i64,
    pub tax: Tax,
    pub against: Option<Against>,
    #[serde(default)]
    pub lines: Vec<Line>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DocRow {
    pub gstin: Option<String>,
    pub buyer: Option<String>,
    pub number: String,
    pub date: String,
    pub value: i64,
    pub place: String,
    pub rate: i64,
    pub against: Option<(String, String)>,
    pub tax: Tax,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlaceRow {
    pub place: String,
    pub inter: bool,
    pub rate: i64,
    pub tax: Tax,
}

#[derive(Clone, Debug, PartialEq)]
pub struct NilRow {
    pub inter: bool,
    pub registered: bool,
    pub nil: i64,
    pub exempt: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct HsnRow {
    pub registered: bool,
    pub hsn: Option<String>,
    pub uqc: &'static str,
    pub rate: i64,
    pub milli: i64,
    pub value: i64,
    pub tax: Tax,
}

#[derive(Default, Debug)]
pub struct Gstr1 {
    pub b2b: Vec<DocRow>,
    pub b2cl: Vec<DocRow>,
    pub b2cs: Vec<PlaceRow>,
    pub cdnr: Vec<DocRow>,
    pub cdnur: Vec<DocRow>,
    pub nil: Vec<NilRow>,
    pub hsn: Vec<HsnRow>,
}

/// Above this value a sale to another State is listed bill by bill also where the buyer has no GSTIN: rule 59(4)(a)(ii).
fn large_above(date: &str) -> i64 {
    if date >= "2024-08-01" { 1_00_000_00 } else { 2_50_000_00 }
}

/// Our units in the codes the portals take (einvoice1.gst.gov.in/Others/MasterCodes); whatever a shop named itself is OTH.
fn uqc(unit: &str) -> &'static str {
    match &*unit.to_uppercase() {
        "PCS" => "PCS",
        "KG" => "KGS",
        "G" => "GMS",
        "L" => "LTR",
        "ML" => "MLT",
        "PKT" => "PAC",
        "BOX" => "BOX",
        "DOZ" => "DOZ",
        "M" => "MTR",
        "BAG" => "BAG",
        _ => "OTH",
    }
}

pub fn gstr1<'a>(docs: impl Iterator<Item = &'a Doc>) -> Gstr1 {
    let mut out = Gstr1::default();
    let (mut places, mut nils, mut hsns) = (HashMap::new(), HashMap::new(), HashMap::new());
    for d in docs {
        let sign = if d.against.is_some() { -1 } else { 1 };
        let (registered, inter) = (d.gstin.is_some(), d.place.is_some());
        let place = d.place.as_ref().unwrap_or(&d.shop_state);
        // A credit note goes where the bill it lowers went.
        let (date, total) = d.against.as_ref().map_or((&d.date, d.total), |a| (&a.date, a.total));
        let large = !registered && inter && total > large_above(date);
        let mut rates: Vec<DocRow> = vec![];
        for l in &d.lines {
            if l.rate == 0 {
                let at = *nils.entry((inter, registered)).or_insert_with(|| {
                    out.nil.push(NilRow { inter, registered, nil: 0, exempt: 0 });
                    out.nil.len() - 1
                });
                *(if l.exempt { &mut out.nil[at].exempt } else { &mut out.nil[at].nil }) += sign * l.tax[0];
            } else if registered || large {
                match rates.iter_mut().find(|r| r.rate == l.rate) {
                    Some(row) => add(&mut row.tax, &l.tax, 1),
                    None => rates.push(DocRow {
                        gstin: d.gstin.clone(),
                        buyer: d.buyer.clone(),
                        number: d.number.clone(),
                        date: d.date.clone(),
                        value: d.total,
                        place: place.clone(),
                        rate: l.rate,
                        against: d.against.as_ref().map(|a| (a.number.clone(), a.date.clone())),
                        tax: l.tax,
                    }),
                }
            } else {
                let at = *places.entry((place.clone(), l.rate)).or_insert_with(|| {
                    out.b2cs.push(PlaceRow { place: place.clone(), inter, rate: l.rate, tax: [0; 5] });
                    out.b2cs.len() - 1
                });
                add(&mut out.b2cs[at].tax, &l.tax, sign);
            }
            let uqc = uqc(&l.unit);
            let at = *hsns.entry((registered, l.hsn.clone(), uqc, l.rate)).or_insert_with(|| {
                out.hsn.push(HsnRow { registered, hsn: l.hsn.clone(), uqc, rate: l.rate, milli: 0, value: 0, tax: [0; 5] });
                out.hsn.len() - 1
            });
            let h = &mut out.hsn[at];
            add(&mut h.tax, &l.tax, sign);
            h.milli += sign * l.milli;
            h.value += sign * l.total;
        }
        match (registered, d.against.is_some()) {
            (true, false) => &mut out.b2b,
            (true, true) => &mut out.cdnr,
            (false, false) => &mut out.b2cl,
            (false, true) => &mut out.cdnur,
        }
        .extend(rates);
    }
    for table in [&mut out.b2b, &mut out.b2cl, &mut out.cdnr, &mut out.cdnur] {
        table.sort_by(|a, b| (&a.gstin, &a.date, &a.number, a.rate).cmp(&(&b.gstin, &b.date, &b.number, b.rate)));
    }
    out.b2cs.sort_by(|a, b| (a.inter, &a.place, a.rate).cmp(&(b.inter, &b.place, b.rate)));
    out.nil.sort_by_key(|r| (!r.inter, !r.registered));
    out.hsn.sort_by(|a, b| (!a.registered, &a.hsn, a.rate, a.uqc).cmp(&(!b.registered, &b.hsn, b.rate, b.uqc)));
    out
}

/// A supplier's bill, or goods that went back to one.
#[derive(serde::Deserialize, Clone, Debug)]
pub struct Bought {
    pub back: bool,
    pub date: String,
    pub number: Option<String>,
    pub against: Option<String>,
    pub supplier: String,
    /// The supplier's; without one there is no credit (section 16(2)(a) of the CGST Act).
    pub gstin: Option<String>,
    pub state: String,
    pub inter: bool,
    /// Of the value, what bore no tax: goods at 0%, or a whole bill of supply.
    pub untaxed: i64,
    pub round_off: i64,
    pub total: i64,
    pub tax: Tax,
}

/// The summary of FORM GSTR-3B as far as a shop's own books can say it. The portal fills the sales side from GSTR-1 and the
/// credit from GSTR-2B: these figures are there to be compared with it. A month with more returns than sales is negative
/// here, where the portal writes zero.
#[derive(Debug, PartialEq)]
pub struct Gstr3b {
    /// 3.1(a)
    pub outward: Tax,
    /// 3.1(c)
    pub untaxed: i64,
    /// 3.2: to buyers without a GSTIN in other States: the State, the value, the IGST.
    pub inter: Vec<(String, i64, i64)>,
    /// 4(A)(5), before anything that has to be given up.
    pub credit: Tax,
    /// 5: bought without tax from suppliers with a GSTIN, from other States and from our own.
    pub inward_untaxed: [i64; 2],
}

pub fn gstr3b(sales: &Gstr1, inward: &[Bought]) -> Gstr3b {
    let mut outward = [0; 5];
    for (sign, rows) in [(1, &sales.b2b), (1, &sales.b2cl), (-1, &sales.cdnr), (-1, &sales.cdnur)] {
        rows.iter().for_each(|r| add(&mut outward, &r.tax, sign));
    }
    sales.b2cs.iter().for_each(|r| add(&mut outward, &r.tax, 1));
    let mut inter = std::collections::BTreeMap::<&str, (i64, i64)>::new();
    let mut put = |sign: i64, place, tax: &Tax| {
        let p = inter.entry(place).or_default();
        p.0 += sign * tax[0];
        p.1 += sign * tax[1];
    };
    sales.b2cl.iter().for_each(|r| put(1, &r.place, &r.tax));
    sales.b2cs.iter().filter(|r| r.inter).for_each(|r| put(1, &r.place, &r.tax));
    sales.cdnur.iter().for_each(|r| put(-1, &r.place, &r.tax));
    let (mut credit, mut inward_untaxed) = ([0; 5], [0; 2]);
    for d in inward.iter().filter(|d| d.gstin.is_some()) {
        let sign = if d.back { -1 } else { 1 };
        add(&mut credit, &d.tax, sign);
        credit[0] -= sign * d.untaxed;
        inward_untaxed[usize::from(!d.inter)] += sign * d.untaxed;
    }
    Gstr3b { outward, untaxed: sales.nil.iter().map(|r| r.nil + r.exempt).sum(), inter: inter.into_iter().map(|(place, (value, igst))| (place.to_owned(), value, igst)).collect(), credit, inward_untaxed }
}

/// The States and Union Territories by their GST code (RC-101), as `libs/shared/tax/src/lib/states.ts` has them for the
/// screens and the counter; a test compares the two.
const STATES: [(&str, &str); 36] = [
    ("01", "Jammu and Kashmir"), ("02", "Himachal Pradesh"), ("03", "Punjab"), ("04", "Chandigarh"), ("05", "Uttarakhand"), ("06", "Haryana"), ("07", "Delhi"), ("08", "Rajasthan"), ("09", "Uttar Pradesh"),
    ("10", "Bihar"), ("11", "Sikkim"), ("12", "Arunachal Pradesh"), ("13", "Nagaland"), ("14", "Manipur"), ("15", "Mizoram"), ("16", "Tripura"), ("17", "Meghalaya"), ("18", "Assam"), ("19", "West Bengal"),
    ("20", "Jharkhand"), ("21", "Odisha"), ("22", "Chhattisgarh"), ("23", "Madhya Pradesh"), ("24", "Gujarat"), ("26", "Dadra and Nagar Haveli and Daman and Diu"), ("27", "Maharashtra"), ("29", "Karnataka"),
    ("30", "Goa"), ("31", "Lakshadweep"), ("32", "Kerala"), ("33", "Tamil Nadu"), ("34", "Puducherry"), ("35", "Andaman and Nicobar"), ("36", "Telangana"), ("37", "Andhra Pradesh"), ("38", "Ladakh"),
];

pub fn state_name(code: &str) -> &'static str {
    STATES.iter().find(|(c, _)| *c == code).map_or("", |(_, name)| name)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAKH: i64 = 1_00_000_00;

    fn line(taxable: i64, rate: i64, inter: bool) -> Line {
        let half = (taxable * rate + 10_000) / 20_000;
        let tax = if inter { [taxable, half * 2, 0, 0, 0] } else { [taxable, 0, half, half, 0] };
        Line { hsn: Some("1512".into()), unit: "PCS".into(), milli: 1_000, rate, exempt: false, total: taxable + half * 2, tax }
    }

    fn doc(number: &str, lines: Vec<Line>) -> Doc {
        Doc {
            kind: "I".into(), number: number.into(), date: "2026-12-10".into(), terminal: String::new(), year: String::new(), sequence: 1, gstin: None, buyer: None, place: None, mode: "regular".into(), shop_gstin: None, shop_state: "33".into(), test: false,
            total: lines.iter().map(|l| l.total).sum(), round_off: 0, tax: [0; 5], against: None, lines,
        }
    }

    fn firm(d: Doc) -> Doc {
        Doc { gstin: Some("33AAAAA0000A1Z0".into()), ..d }
    }

    fn to(place: &str, d: Doc) -> Doc {
        Doc { place: Some(place.into()), ..d }
    }

    fn back(of: &Doc, number: &str, lines: Vec<Line>) -> Doc {
        Doc { gstin: of.gstin.clone(), place: of.place.clone(), against: Some(Against { number: of.number.clone(), date: of.date.clone(), total: of.total }), ..doc(number, lines) }
    }

    #[test]
    fn a_bill_to_a_business_is_listed_once_per_rate_and_goods_without_tax_go_to_table_8() {
        let free = Line { exempt: true, ..line(300, 0, false) };
        let t = gstr1([firm(doc("A", vec![line(10_000, 1_800, false), line(5_000, 500, false), line(2_000, 1_800, false), line(700, 0, false), free]))].iter());
        assert_eq!(t.b2b.iter().map(|r| (r.rate, r.tax, &*r.place)).collect::<Vec<_>>(), [(500, [5_000, 0, 125, 125, 0], "33"), (1_800, [12_000, 0, 1_080, 1_080, 0], "33")]);
        assert_eq!(t.nil, [NilRow { inter: false, registered: true, nil: 700, exempt: 300 }]);
        assert!(t.b2cs.is_empty() && t.b2cl.is_empty() && t.cdnr.is_empty() && t.cdnur.is_empty());
    }

    #[test]
    fn a_sale_to_another_state_is_listed_by_itself_only_above_one_lakh() {
        let at = |total, date: &str| {
            let t = gstr1([Doc { total, date: date.into(), ..to("32", doc("A", vec![line(1_000, 1_800, true)])) }].iter());
            (t.b2cl.len(), t.b2cs.len())
        };
        assert_eq!([at(LAKH, "2026-12-10"), at(LAKH + 1, "2026-12-10"), at(LAKH + 1, "2024-07-31"), at(LAKH * 5 / 2 + 1, "2024-07-31"), at(LAKH + 1, "2024-08-01")], [(0, 1), (1, 0), (0, 1), (1, 0), (1, 0)]);
        // Within the State it is never listed, however large.
        assert!(gstr1([doc("A", vec![line(5 * LAKH, 1_800, false)])].iter()).b2cl.is_empty());
    }

    #[test]
    fn a_return_is_taken_off_table_7_and_listed_where_its_bill_was_listed() {
        let (small, known, large) = (doc("S", vec![line(10_000, 1_800, false)]), firm(doc("F", vec![line(10_000, 1_800, false)])), to("32", doc("L", vec![line(LAKH, 1_800, true)])));
        let notes = [back(&small, "C1", vec![line(4_000, 1_800, false)]), back(&known, "C2", vec![line(1_000, 1_800, false)]), back(&large, "C3", vec![line(2_000, 1_800, true)])];
        let t = gstr1([small, known, large].iter().chain(&notes));
        assert_eq!(t.b2cs, [PlaceRow { place: "33".into(), inter: false, rate: 1_800, tax: [6_000, 0, 540, 540, 0] }]);
        let told = |rows: &[DocRow]| rows.iter().map(|r| (r.number.clone(), r.tax[0], r.against.clone().unwrap().0)).collect::<Vec<_>>();
        assert_eq!((told(&t.cdnr), told(&t.cdnur)), (vec![("C2".into(), 1_000, "F".into())], vec![("C3".into(), 2_000, "L".into())]));
    }

    /// Table 12 with tables 4, 5, 7, 8 and 9B, for buyers with and without a GSTIN, as the portal compares them.
    #[test]
    fn the_tables_add_up_over_three_hundred_made_up_months() {
        let mut seed = 7i64;
        let mut pick = |n: i64| {
            seed = seed * 48_271 % 2_147_483_647;
            seed % n
        };
        for _ in 0..300 {
            let mut docs = vec![];
            for i in 0..1 + pick(12) {
                let inter = pick(3) == 0;
                let lines: Vec<Line> = (0..1 + pick(4))
                    .map(|_| {
                        let most = if pick(4) == 0 { 2 * LAKH } else { 90_000 };
                        let made = line(1 + pick(most), [0, 500, 1_800, 4_000][pick(4) as usize], inter);
                        Line { hsn: [None, Some("1512"), Some("0902")][pick(3) as usize].map(Into::into), unit: ["KG", "PCS", "X"][pick(3) as usize].into(), exempt: pick(2) == 0, ..made }
                    })
                    .collect();
                let mut d = doc(&format!("B{i}"), lines);
                if pick(3) == 0 {
                    d = firm(d);
                }
                if inter {
                    d = to("32", d);
                }
                if pick(3) == 0 {
                    docs.push(back(&d, &format!("C{i}"), d.lines[..1].to_vec()));
                }
                docs.push(d);
            }
            let t = gstr1(docs.iter());
            for registered in [true, false] {
                let mut net = if registered { sums(t.b2b.iter().map(|r| &r.tax)) } else { sums(t.b2cl.iter().map(|r| &r.tax).chain(t.b2cs.iter().map(|r| &r.tax))) };
                add(&mut net, &sums(if registered { &t.cdnr } else { &t.cdnur }.iter().map(|r| &r.tax)), -1);
                net[0] += t.nil.iter().filter(|n| n.registered == registered).map(|n| n.nil + n.exempt).sum::<i64>();
                assert_eq!(sums(t.hsn.iter().filter(|h| h.registered == registered).map(|h| &h.tax)), net);
            }
            let signed: i64 = docs.iter().flat_map(|d| d.lines.iter().map(|l| if d.against.is_some() { -l.total } else { l.total })).sum();
            assert_eq!(t.hsn.iter().map(|h| h.value).sum::<i64>(), signed);
        }
    }

    #[test]
    fn the_summary_takes_sales_from_the_tables_and_names_other_states() {
        let (known, small) = (firm(doc("A", vec![line(10_000, 1_800, false), line(500, 0, false)])), doc("B", vec![line(20_000, 1_800, false)]));
        let notes = [back(&known, "C", vec![line(1_000, 1_800, false)]), back(&small, "D", vec![line(2_000, 1_800, false)])];
        let s = gstr3b(&gstr1([known, small].iter().chain(&notes)), &[]);
        assert_eq!((s.outward, s.untaxed, s.inter), ([27_000, 0, 2_430, 2_430, 0], 500, vec![]));
        let large = to("32", doc("L", vec![line(2 * LAKH, 1_800, true)]));
        let note = back(&large, "N", vec![line(1_00_000, 1_800, true)]);
        let s = gstr3b(&gstr1([large, to("32", doc("S", vec![line(10_000, 1_800, true)])), to("29", doc("K", vec![line(1_000, 1_800, true)])), firm(to("32", doc("F", vec![line(7_000, 1_800, true)]))), note].iter()), &[]);
        assert_eq!(s.inter, [("29".into(), 1_000, 180), ("32".into(), 1_99_10_000, 35_83_800)]);
    }

    #[test]
    fn only_tax_of_suppliers_with_a_gstin_is_credit_less_what_went_back() {
        let bought = |taxable, half| Bought { back: false, date: String::new(), number: None, against: None, supplier: String::new(), gstin: Some("33AABCB1234D1Z9".into()), state: "33".into(), inter: false, untaxed: 0, round_off: 0, total: 0, tax: [taxable, 0, half, half, 0] };
        let all = [
            bought(10_000, 900), Bought { untaxed: 1_000, ..bought(5_000, 100) }, Bought { back: true, ..bought(2_000, 180) }, Bought { inter: true, tax: [3_000, 540, 0, 0, 0], ..bought(0, 0) },
            Bought { inter: true, untaxed: 4_000, ..bought(4_000, 0) }, Bought { gstin: None, ..bought(9_000, 810) }, Bought { gstin: None, untaxed: 500, ..bought(500, 0) },
        ];
        let s = gstr3b(&Gstr1::default(), &all);
        assert_eq!((s.credit, s.inward_untaxed), ([15_000, 540, 820, 820, 0], [4_000, 1_000]));
    }

    #[test]
    fn units_and_states_are_named_as_everywhere_else() {
        assert_eq!(["KG", "pcs", "L", "PKT", "ROLL"].map(uqc), ["KGS", "PCS", "LTR", "PAC", "OTH"]);
        let theirs = include_str!("../../../libs/shared/tax/src/lib/states.ts");
        let pairs = regex::Regex::new(r"'(\d\d)': '([^']+)'").unwrap();
        let theirs: Vec<(&str, &str)> = pairs.captures_iter(theirs).map(|c| (c.get(1).unwrap().as_str(), c.get(2).unwrap().as_str())).collect();
        assert_eq!(theirs, STATES);
    }
}
