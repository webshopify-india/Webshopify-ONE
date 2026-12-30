import {
  LETTER_HEIGHT_MM,
  canBeSold,
  inEnglish,
  netQuantity,
  netQuantityText,
  netUnitFor,
  netUnitKind,
  packLabelProblems,
  packLabelText,
  packOfItem,
  parsePackDeclarations,
  unitSalePrice,
  type PackDeclarations,
  type PackLabel,
} from './pack-label';

const declarations: PackDeclarations = {
  packerName: 'Murugan Stores',
  packerAddress: '12 Car Street, Madurai, Tamil Nadu 625001',
  careName: 'Murugan Stores',
  careAddress: '',
  carePhone: '9876543210',
  careEmail: 'care@example.com',
};
const label = (over: Partial<PackLabel> = {}): PackLabel => ({ name: 'Camphor', quantity: 0.1, unit: 'kg', mrp: 80, made: '2026-12', bestBefore: '', madeBy: '', declarations, ...over });
const today = '2026-12-30';

describe('the net quantity of a pack (rule 13)', () => {
  it('is said in grams below one kilogram and in kilograms from there', () => {
    expect(netQuantityText(0.5, 'kg')).toBe('500 g');
    expect(netQuantityText(0.25, 'kg')).toBe('250 g');
    expect(netQuantityText(0.001, 'kg')).toBe('1 g');
    expect(netQuantityText(0.999, 'kg')).toBe('999 g');
    expect(netQuantityText(1, 'kg')).toBe('1 kg');
    expect(netQuantityText(1.5, 'kg')).toBe('1.5 kg');
    expect(netQuantityText(2.25, 'kg')).toBe('2.25 kg');
    expect(netQuantityText(2.5, 'g')).toBe('2.5 g');
    expect(netQuantityText(999, 'g')).toBe('999 g');
    expect(netQuantityText(1000, 'g')).toBe('1 kg');
    expect(netQuantityText(1250, 'g')).toBe('1.25 kg');
  });

  it('is said in millilitres and litres, centimetres and metres, in the same way', () => {
    expect(netQuantityText(0.75, 'L')).toBe('750 ml');
    expect(netQuantityText(1, 'L')).toBe('1 L');
    expect(netQuantityText(2, 'L')).toBe('2 L');
    expect(netQuantityText(500, 'ml')).toBe('500 ml');
    expect(netQuantityText(1500, 'ml')).toBe('1.5 L');
    expect(netQuantityText(0.5, 'm')).toBe('50 cm');
    expect(netQuantityText(99, 'cm')).toBe('99 cm');
    expect(netQuantityText(150, 'cm')).toBe('1.5 m');
    expect(netQuantityText(1.5, 'm')).toBe('1.5 m');
  });

  it('is a whole number and a word for what is sold by number', () => {
    expect(netQuantityText(6, 'piece')).toBe('6 PIECES');
    expect(netQuantityText(1, 'piece')).toBe('1 PIECE');
    expect(netQuantityText(2, 'pair')).toBe('2 PAIRS');
    expect(netQuantityText(1, 'pair')).toBe('1 PAIR');
    expect(netQuantityText(1, 'set')).toBe('1 SET');
    expect(netQuantityText(3, 'unit')).toBe('3 UNITS');
    expect(netQuantityText(0.5, 'piece')).toBeNull();
    expect(netQuantityText(2.5, 'set')).toBeNull();
  });

  it('keeps the symbols of the units as the International System writes them, and words in capitals', () => {
    expect(netQuantity(0.1, 'kg')).toEqual({ amount: '100', unit: 'g', symbol: true });
    expect(netQuantity(2, 'L')).toEqual({ amount: '2', unit: 'L', symbol: true });
    expect(netQuantity(6, 'piece')).toEqual({ amount: '6', unit: 'PIECES', symbol: false });
  });

  it('is not said of nothing', () => {
    expect(netQuantityText(0, 'kg')).toBeNull();
    expect(netQuantityText(-1, 'kg')).toBeNull();
    expect(netQuantityText(Number.NaN, 'kg')).toBeNull();
    expect(netQuantityText(Number.POSITIVE_INFINITY, 'kg')).toBeNull();
    // Less than a thousandth of a gram is nothing a shop's scale weighs.
    expect(netQuantityText(0.0000001, 'kg')).toBeNull();
  });

  it('starts from the unit the item is sold in', () => {
    expect([netUnitFor('KG'), netUnitFor('g'), netUnitFor('L'), netUnitFor('ML'), netUnitFor('M')]).toEqual(['kg', 'g', 'L', 'ml', 'm']);
    // A dozen is twelve pieces: no number called the dozen goes on a pack (rule 13(4)).
    expect([netUnitFor('PCS'), netUnitFor('DOZ'), netUnitFor('PKT'), netUnitFor('BOX'), netUnitFor('ROLL')]).toEqual(['piece', 'piece', 'unit', 'unit', 'unit']);
    expect([netUnitKind('g'), netUnitKind('L'), netUnitKind('cm'), netUnitKind('pair')]).toEqual(['weight', 'volume', 'length', 'number']);
  });
});

describe('how much of the item one pack is', () => {
  const kg = { unitCode: 'KG', decimals: 3 };
  const g = { unitCode: 'G', decimals: 0 };
  const litre = { unitCode: 'L', decimals: 3 };
  const metre = { unitCode: 'M', decimals: 2 };
  const piece = { unitCode: 'PCS', decimals: 0 };
  const dozen = { unitCode: 'DOZ', decimals: 0 };

  it('is the quantity in the unit the item is sold in, where the two measure the same thing', () => {
    expect(packOfItem(100, 'g', kg)).toBe(0.1);
    expect(packOfItem(0.25, 'kg', { unitCode: 'kg', decimals: 3 })).toBe(0.25);
    expect(packOfItem(1, 'kg', kg)).toBe(1);
    expect(packOfItem(2, 'kg', g)).toBe(2000);
    expect(packOfItem(750, 'ml', litre)).toBe(0.75);
    expect(packOfItem(50, 'cm', metre)).toBe(0.5);
    expect(packOfItem(1, 'cm', metre)).toBe(0.01);
  });

  it('is one where the item is itself the pack', () => {
    // A piece that holds 1 kg, a packet that holds 20 pieces, a bag, a box: each is one of the item.
    expect(packOfItem(1, 'kg', piece)).toBe(1);
    expect(packOfItem(500, 'ml', piece)).toBe(1);
    expect(packOfItem(100, 'g', { unitCode: 'PKT', decimals: 0 })).toBe(1);
    expect(packOfItem(20, 'piece', { unitCode: 'PKT', decimals: 0 })).toBe(1);
    expect(packOfItem(12, 'piece', { unitCode: 'BOX', decimals: 0 })).toBe(1);
    expect(packOfItem(5, 'kg', { unitCode: 'BAG', decimals: 0 })).toBe(1);
  });

  it('is that many where both are counted; pieces and units are the same count', () => {
    expect(packOfItem(6, 'piece', piece)).toBe(6);
    expect(packOfItem(6, 'unit', piece)).toBe(6);
    expect(packOfItem(24, 'piece', dozen)).toBe(2);
    expect(packOfItem(1, 'pair', piece)).toBe(1);
    expect(packOfItem(1, 'set', piece)).toBe(1);
  });

  it('is not guessed where it does not follow', () => {
    // Grams of an item sold by the litre; a count of an item sold by weight; a weight of an item sold by the dozen.
    expect(packOfItem(910, 'g', litre)).toBeNull();
    expect(packOfItem(6, 'piece', kg)).toBeNull();
    expect(packOfItem(500, 'g', dozen)).toBeNull();
    // Two pairs may be two of the item, four of it, or one; so may a pair of what is sold by the dozen.
    expect(packOfItem(2, 'pair', piece)).toBeNull();
    expect(packOfItem(3, 'set', piece)).toBeNull();
    expect(packOfItem(1, 'pair', dozen)).toBeNull();
    // Finer than the item is sold: half a gram of what is sold to the gram, seven pieces of what is sold by the dozen.
    expect(packOfItem(0.5, 'g', kg)).toBeNull();
    expect(packOfItem(2.5, 'g', g)).toBeNull();
    expect(packOfItem(0.5, 'cm', metre)).toBeNull();
    expect(packOfItem(7, 'piece', dozen)).toBeNull();
    // A unit this does not know, and no quantity at all.
    expect(packOfItem(1, 'piece', { unitCode: 'ROLL', decimals: 0 })).toBeNull();
    expect(packOfItem(0, 'g', kg)).toBeNull();
    expect(packOfItem(Number.NaN, 'kg', piece)).toBeNull();
  });

  it('can be sold only above nought and as finely as the item is', () => {
    expect([canBeSold(0.1, 3), canBeSold(0.125, 3), canBeSold(1, 0), canBeSold(0.07, 2)]).toEqual([true, true, true, true]);
    expect([canBeSold(0.0005, 3), canBeSold(1.5, 0), canBeSold(0, 3), canBeSold(-1, 0), canBeSold(Number.NaN, 0), canBeSold(Number.POSITIVE_INFINITY, 0)]).toEqual([false, false, false, false, false, false]);
  });
});

describe('the unit sale price (rule 6(11))', () => {
  it('is per gram below one kilogram and per kilogram above it, to two decimals', () => {
    expect(unitSalePrice(45, 0.5, 'kg')).toEqual({ price: 0.09, per: 'g', symbol: true });
    expect(unitSalePrice(10, 0.5, 'kg')).toEqual({ price: 0.02, per: 'g', symbol: true });
    expect(unitSalePrice(120, 2, 'kg')).toEqual({ price: 60, per: 'kg', symbol: true });
    expect(unitSalePrice(95, 1.5, 'kg')).toEqual({ price: 63.33, per: 'kg', symbol: true });
    expect(unitSalePrice(45, 500, 'g')).toEqual({ price: 0.09, per: 'g', symbol: true });
    // Twelve and a half paise is rounded up to thirteen, not down.
    expect(unitSalePrice(1, 0.008, 'kg')).toEqual({ price: 0.13, per: 'g', symbol: true });
  });

  it('is per millilitre or litre, per centimetre or metre, and per number', () => {
    expect(unitSalePrice(33, 0.75, 'L')).toEqual({ price: 0.04, per: 'ml', symbol: true });
    expect(unitSalePrice(340, 2, 'L')).toEqual({ price: 170, per: 'L', symbol: true });
    expect(unitSalePrice(40, 0.5, 'm')).toEqual({ price: 0.8, per: 'cm', symbol: true });
    expect(unitSalePrice(150, 2.5, 'm')).toEqual({ price: 60, per: 'm', symbol: true });
    expect(unitSalePrice(30, 6, 'piece')).toEqual({ price: 5, per: 'PIECE', symbol: false });
    expect(unitSalePrice(120, 2, 'pair')).toEqual({ price: 60, per: 'PAIR', symbol: false });
  });

  it('is not asked for where the price of the pack is the unit sale price', () => {
    expect(unitSalePrice(62.5, 1, 'kg')).toBeNull();
    expect(unitSalePrice(62.5, 1000, 'g')).toBeNull();
    expect(unitSalePrice(175, 1, 'L')).toBeNull();
    expect(unitSalePrice(120, 1, 'm')).toBeNull();
    expect(unitSalePrice(120, 100, 'cm')).toBeNull();
    expect(unitSalePrice(30, 1, 'piece')).toBeNull();
    expect(unitSalePrice(5, 1, 'g')).toBeNull();
  });

  it('is not worked out of nothing', () => {
    expect(unitSalePrice(0, 0.5, 'kg')).toBeNull();
    expect(unitSalePrice(45, 0, 'kg')).toBeNull();
    expect(unitSalePrice(45, 0.5, 'piece')).toBeNull();
    expect(unitSalePrice(Number.NaN, 0.5, 'kg')).toBeNull();
  });
});

describe('the least height of letters (rule 7, table I)', () => {
  it('grows with the side of the pack that faces the buyer', () => {
    expect(LETTER_HEIGHT_MM).toEqual({ upTo50: 1, upTo100: 1.5, upTo500: 2.5, upTo2500: 4, above2500: 6 });
  });
});

describe('the language of a declaration (rule 9(4))', () => {
  it('is English on this label; Tamil may stand beside it and not in its place', () => {
    expect(inEnglish('Camphor')).toBe(true);
    expect(inEnglish('கற்பூரம் (Camphor)')).toBe(true);
    expect(inEnglish('கற்பூரம்')).toBe(false);
    // The rule allows Hindi as well. The label does not print it as a declaration: its letters are not the ones measured.
    expect(inEnglish('कपूर')).toBe(false);
    expect(inEnglish('कपूर (Camphor)')).toBe(true);
    expect(inEnglish('12345')).toBe(false);
  });
});

describe('what the shop declares once (rules 6(1)(a), 6(2), 10)', () => {
  const fields = (v: unknown) => parsePackDeclarations(v).errors.map((e) => `${e.field} ${e.code}`);

  it('is taken whole, with spaces tidied', () => {
    expect(parsePackDeclarations({ ...declarations, packerAddress: ' 12 Car Street,\n Madurai,  Tamil Nadu 625001 ' })).toEqual({ value: declarations, errors: [] });
    expect(fields({ ...declarations, careAddress: '4 East Street, Madurai 625001', carePhone: '+91 98765 43210' })).toEqual([]);
    // As people write them: a landline with its STD code in brackets, a toll-free number, a PIN code in two halves.
    for (const phone of ['0452-234 5678', '(0452) 234 5678', '+91 (0452) 2345678', '1800 123 4567', '98765 43210']) expect(fields({ ...declarations, carePhone: phone }), phone).toEqual([]);
    for (const address of ['12 Car Street, Madurai, Tamil Nadu 625 001', '12 Car Street, Madurai - 625001.', '625001 Madurai, Tamil Nadu, 12 Car Street']) expect(fields({ ...declarations, packerAddress: address }), address).toEqual([]);
    expect(parsePackDeclarations({ ...declarations, careAddress: null }).value.careAddress).toBe('');
  });

  it('is refused part by part: each is asked for, in English, the address with its PIN code, a telephone number and an e-mail address that are one', () => {
    expect(fields({}).sort()).toEqual(['careEmail REQUIRED', 'careName REQUIRED', 'carePhone REQUIRED', 'packerAddress REQUIRED', 'packerName REQUIRED']);
    expect(fields(null)).toHaveLength(5);
    expect(fields('Murugan Stores')).toHaveLength(5);
    expect(fields({ ...declarations, packerName: '   ' })).toEqual(['packerName REQUIRED']);
    expect(fields({ ...declarations, packerName: 'x'.repeat(121) })).toEqual(['packerName REQUIRED']);
    expect(fields({ ...declarations, packerName: 'x'.repeat(120) })).toEqual([]);
    expect(fields({ ...declarations, packerName: 'முருகன் ஸ்டோர்ஸ்' })).toEqual(['packerName ENGLISH_NEEDED']);
    expect(fields({ ...declarations, careName: 'முருகன்' })).toEqual(['careName ENGLISH_NEEDED']);
    expect(fields({ ...declarations, packerName: 'मुरुगन स्टोर्स' })).toEqual(['packerName ENGLISH_NEEDED']);
    expect(fields({ ...declarations, packerAddress: '12 கார் தெரு, மதுரை 625001' })).toEqual(['packerAddress ENGLISH_NEEDED']);
    expect(fields({ ...declarations, packerAddress: '12 Car Street, Madurai, Tamil Nadu' })).toEqual(['packerAddress PIN_NEEDED']);
    expect(fields({ ...declarations, packerAddress: '12 Car Street, Madurai 62500' })).toEqual(['packerAddress PIN_NEEDED']);
    for (const address of ['12 Car Street, Madurai 6250011', '12 Car Street, Madurai 625 0011', '12 Car Street, Madurai 062500', '12 Car Street, Madurai 625 - 001']) expect(fields({ ...declarations, packerAddress: address }), address).toEqual(['packerAddress PIN_NEEDED']);
    expect(fields({ ...declarations, careAddress: 42 })).toEqual(['careAddress REQUIRED']);
    expect(fields({ ...declarations, careAddress: '4 East Street, Madurai' })).toEqual(['careAddress PIN_NEEDED']);
    expect(fields({ ...declarations, careAddress: '4 கிழக்கு தெரு 625001' })).toEqual(['careAddress ENGLISH_NEEDED']);
    // A landline without its STD code cannot be called from elsewhere.
    for (const phone of ['12345', 'phone', '98765x43210', '+', '98 76', '2345678', '234 5678', '1234567890123456', '98765 4321O']) expect(fields({ ...declarations, carePhone: phone }), phone).toEqual(['carePhone PHONE_FORMAT']);
    for (const email of ['care', 'care@', 'care@example', '@example.com', 'care @example.com']) expect(fields({ ...declarations, careEmail: email }), email).toEqual(['careEmail EMAIL_FORMAT']);
  });
});

describe('a pack label', () => {
  it('says its declarations in English, in capitals, declaration by declaration', () => {
    expect(packLabelText(label(), today)).toEqual({
      name: 'CAMPHOR',
      net: { amount: '100', unit: 'g', symbol: true },
      mrp: 'MRP ₹80.00 (INCLUSIVE OF ALL TAXES)',
      unitPrice: { text: 'UNIT SALE PRICE: ₹0.80 PER', per: 'g', symbol: true },
      made: 'MFD.: 12/2026',
      bestBefore: null,
      madeBy: null,
      packedBy: 'PACKED BY: MURUGAN STORES, 12 CAR STREET, MADURAI, TAMIL NADU 625001',
      care: 'CONSUMER CARE: MURUGAN STORES, AT THE ADDRESS ABOVE, PHONE: 9876543210, E-MAIL: CARE@EXAMPLE.COM',
    });
  });

  it('names the maker where the shop only packed, a date for what does not keep, and another address for complaints', () => {
    const said = packLabelText(
      label({ name: ' washing  soda ', quantity: 1, mrp: 62.5, made: '2026-11', bestBefore: '2027-06-30', madeBy: 'Kaveri Chemicals, 4 Salt Road, Tuticorin, Tamil Nadu 628001', declarations: { ...declarations, careAddress: '4 East Street, Madurai 625001' } }),
      today,
    );
    expect(said?.name).toBe('WASHING SODA');
    expect(said?.net).toEqual({ amount: '1', unit: 'kg', symbol: true });
    expect(said?.mrp).toBe('MRP ₹62.50 (INCLUSIVE OF ALL TAXES)');
    // Exactly one kilogram: the price of the pack is the unit sale price, and no second line says it again.
    expect(said?.unitPrice).toBeNull();
    expect(said?.made).toBe('MFD.: 11/2026');
    expect(said?.bestBefore).toBe('BEST BEFORE: 30/06/2027');
    expect(said?.madeBy).toBe('MANUFACTURED BY: KAVERI CHEMICALS, 4 SALT ROAD, TUTICORIN, TAMIL NADU 628001');
    expect(said?.care).toBe('CONSUMER CARE: MURUGAN STORES, 4 EAST STREET, MADURAI 625001, PHONE: 9876543210, E-MAIL: CARE@EXAMPLE.COM');
    expect(packLabelText(label({ quantity: 6, unit: 'piece', mrp: 30 }), today)?.unitPrice).toEqual({ text: 'UNIT SALE PRICE: ₹5.00 PER', per: 'PIECE', symbol: false });
  });

  it('has no small letter in it but the symbol of a unit', () => {
    const said = packLabelText(label({ madeBy: 'Kaveri Chemicals, 4 Salt Road, Tuticorin 628001', bestBefore: '2027-06-30' }), today);
    const words = [said?.name, said?.mrp, said?.unitPrice?.text, said?.made, said?.bestBefore, said?.madeBy, said?.packedBy, said?.care].join(' ');
    expect(words).not.toMatch(/[a-z]/);
    expect(said?.net.unit).toBe('g');
  });

  it('is not printed while anything the rules ask for is missing or cannot be true', () => {
    expect(packLabelProblems(label(), today)).toEqual([]);
    expect(packLabelProblems(label({ bestBefore: '2026-12-30' }), today)).toEqual([]);
    expect(packLabelProblems(label({ made: '2026-01' }), today)).toEqual([]);
    expect(packLabelProblems(label({ name: '  ' }), today)).toEqual(['NAME_NEEDED']);
    // The name of what is in the pack is a declaration: Tamil alone will not do.
    expect(packLabelProblems(label({ name: 'கற்பூரம்' }), today)).toEqual(['NAME_NOT_ENGLISH']);
    expect(packLabelProblems(label({ quantity: 0 }), today)).toEqual(['QUANTITY_NEEDED']);
    expect(packLabelProblems(label({ quantity: Number.NaN }), today)).toEqual(['QUANTITY_NEEDED']);
    expect(packLabelProblems(label({ quantity: 0.0000001 }), today)).toEqual(['QUANTITY_NEEDED']);
    // Nothing typed yet is asked for as a quantity, also for what is sold by number; half a piece is another matter.
    expect(packLabelProblems(label({ quantity: 0, unit: 'piece' }), today)).toEqual(['QUANTITY_NEEDED']);
    expect(packLabelProblems(label({ quantity: Number.NaN, unit: 'set' }), today)).toEqual(['QUANTITY_NEEDED']);
    expect(packLabelProblems(label({ quantity: 0.5, unit: 'piece' }), today)).toEqual(['NUMBER_NOT_WHOLE']);
    expect(packLabelProblems(label({ mrp: 0 }), today)).toEqual(['MRP_NEEDED']);
    expect(packLabelProblems(label({ mrp: Number.NaN }), today)).toEqual(['MRP_NEEDED']);
    // 99.999 would be printed as 100.00: another price than the one typed.
    expect(packLabelProblems(label({ mrp: 99.999 }), today)).toEqual(['MRP_NEEDED']);
    expect(packLabelProblems(label({ mrp: 99.95 }), today)).toEqual([]);
    expect(packLabelProblems(label({ made: '' }), today)).toEqual(['MADE_NEEDED']);
    expect(packLabelProblems(label({ made: '2026-13' }), today)).toEqual(['MADE_NEEDED']);
    expect(packLabelProblems(label({ made: '12/2026' }), today)).toEqual(['MADE_NEEDED']);
    // Nothing is made next month, and nothing is sold that was best before yesterday.
    expect(packLabelProblems(label({ made: '2027-01' }), today)).toEqual(['MADE_IN_FUTURE']);
    expect(packLabelProblems(label({ bestBefore: '2026-12-29' }), today)).toEqual(['BEST_BEFORE_PAST']);
    expect(packLabelProblems(label({ bestBefore: 'June' }), today)).toEqual(['BEST_BEFORE_PAST']);
    expect(packLabelProblems(label({ madeBy: 'காவேரி கெமிக்கல்ஸ்' }), today)).toEqual(['MADE_BY_NOT_ENGLISH']);
    expect(packLabelProblems(label({ declarations: null }), today)).toEqual(['DECLARATIONS_NEEDED']);
    expect(packLabelProblems(label({ declarations: { ...declarations, careEmail: 'care' } }), today)).toEqual(['DECLARATIONS_NEEDED']);
    expect(packLabelProblems(label({ name: '', quantity: 0, mrp: 0, made: '', declarations: null }), today)).toEqual(['NAME_NEEDED', 'QUANTITY_NEEDED', 'MRP_NEEDED', 'MADE_NEEDED', 'DECLARATIONS_NEEDED']);
  });

  it('has no words at all while it has a problem', () => {
    expect(packLabelText(label({ declarations: null }), today)).toBeNull();
    expect(packLabelText(label({ made: '' }), today)).toBeNull();
    expect(packLabelText(label({ quantity: 0.5, unit: 'set' }), today)).toBeNull();
    expect(packLabelText(label({ name: 'கற்பூரம்' }), today)).toBeNull();
  });
});
