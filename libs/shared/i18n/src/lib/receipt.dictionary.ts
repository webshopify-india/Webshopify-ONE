import type { Dictionaries } from './translate';

/**
 * The printed receipt. The kind of document stays in English beside the Tamil, since the rules name it so, and the
 * sentence for a composition taxpayer is the rule's own (CGST Rules, 5(1)(f)).
 */
const composition = 'composition taxable person, not eligible to collect tax on supplies';

export const receiptDictionaries: Dictionaries = {
  ta: {
    test: 'சோதனை - இது பில் அல்ல', copy: 'நகல் (COPY)', original: 'வாங்குபவருக்கான அசல் (ORIGINAL FOR RECIPIENT)', composition,
    'title.I': 'வரி விலைப்பட்டியல் / TAX INVOICE', 'title.B': 'வழங்கல் பட்டியல் / BILL OF SUPPLY', 'title.M': 'வரி விலை மற்றும் வழங்கல் பட்டியல் / INVOICE-CUM-BILL OF SUPPLY', 'title.S': 'ரொக்க ரசீது / CASH MEMO',
    'title.C': 'கிரெடிட் நோட் / CREDIT NOTE', numberC: 'கிரெடிட் நோட் எண்: {number}', against: 'எந்த பில்லுக்கு: {number}, {date}', refunded: 'திருப்பிக் கொடுத்தது:', reason: 'காரணம்: {reason}',
    'title.R': 'பணம் பெற்ற ரசீது / PAYMENT RECEIPT', numberR: 'ரசீது எண்: {number}', account: 'வாடிக்கையாளர்: {name}', owed: 'மொத்தக் கடன் நிலுவை', advance: 'கடையிடம் உள்ள முன்பணம்', received: 'பெற்றது',
    'sheet.item': 'பொருள்', 'sheet.qty': 'அளவு', 'sheet.price': 'விலை', 'sheet.priceWithTax': 'விலை (வரி உட்பட)', 'sheet.tax': 'வரி', 'sheet.amount': 'தொகை', 'sheet.buyer': 'வாங்குபவர்', 'sheet.number': 'எண்', 'sheet.date': 'தேதி', 'sheet.against': 'எந்த பில்லுக்கு', 'sheet.reason': 'காரணம்', 'sheet.place': 'வழங்கும் இடம் (Place of supply)', 'sheet.duplicate': 'போக்குவரத்துக்கான நகல் (DUPLICATE FOR TRANSPORTER)', 'sheet.triplicate': 'விற்பவருக்கான நகல் (TRIPLICATE FOR SUPPLIER)',
    phone: 'தொலைபேசி: {phone}', state: 'மாநிலம்: {state} ({code})', place: 'வழங்கும் இடம் (Place of supply): {state} ({code})', number: 'பில் எண்: {number}', date: 'தேதி: {date}', counter: 'கவுண்டர்: {counter}', to: 'வாங்குபவர்:',
    items: 'பொருட்கள்: {count}', taxable: 'வரிக்கு உட்பட்ட மதிப்பு', exempt: 'வரி இல்லாத பொருட்களின் மதிப்பு', cess: 'செஸ்', value: 'மதிப்பு', discount: 'தள்ளுபடி', discountAll: 'இதில் மொத்த தள்ளுபடி', roundOff: 'ரவுண்டு ஆஃப்', total: 'மொத்தம்', rate: 'வரி',
    cash: 'ரொக்கம்', upi: 'UPI', card: 'கார்டு', kadan: 'கடன்', given: 'கொடுத்தது', change: 'மீதி', included: 'விலைகளில் வரி சேர்ந்துள்ளது.', reverse: 'எதிர்முறை வரி (Reverse charge): இல்லை', sign: '{shop} சார்பாக, கையொப்பம்:', thanks: 'நன்றி, மீண்டும் வருக',
    'page.title': 'பிரிண்டர் சோதனை', 'page.paper': 'தாள் அகலம்', 'page.edges': 'மேலே உள்ள << மற்றும் >> குறிகள் முழுமையாகத் தெரிந்தால் தாள் அகலம் சரி.', 'page.cut': 'கத்தி உள்ள பிரிண்டர் இதற்குக் கீழே தாளை வெட்டும்.',
  },
  en: {
    test: 'TEST - NOT A BILL', copy: 'COPY', original: 'ORIGINAL FOR RECIPIENT', composition,
    'title.I': 'TAX INVOICE', 'title.B': 'BILL OF SUPPLY', 'title.M': 'INVOICE-CUM-BILL OF SUPPLY', 'title.S': 'CASH MEMO',
    'title.C': 'CREDIT NOTE', numberC: 'Credit note no: {number}', against: 'For bill: {number} of {date}', refunded: 'Given back:', reason: 'Reason: {reason}',
    'title.R': 'PAYMENT RECEIPT', numberR: 'Receipt no: {number}', account: 'Customer: {name}', owed: 'Kadan owed in all', advance: 'Advance with the shop', received: 'Received',
    'sheet.item': 'Item', 'sheet.qty': 'Quantity', 'sheet.price': 'Price', 'sheet.priceWithTax': 'Price with tax', 'sheet.tax': 'Tax', 'sheet.amount': 'Amount', 'sheet.buyer': 'Buyer', 'sheet.number': 'Number', 'sheet.date': 'Date', 'sheet.against': 'For bill', 'sheet.reason': 'Reason', 'sheet.place': 'Place of supply', 'sheet.duplicate': 'DUPLICATE FOR TRANSPORTER', 'sheet.triplicate': 'TRIPLICATE FOR SUPPLIER',
    phone: 'Phone: {phone}', state: 'State: {state} ({code})', place: 'Place of supply: {state} ({code})', number: 'Bill no: {number}', date: 'Date: {date}', counter: 'Counter: {counter}', to: 'Buyer:',
    items: 'Items: {count}', taxable: 'Taxable value', exempt: 'Value of goods without tax', cess: 'Cess', value: 'Value', discount: 'Discount', discountAll: 'Discount given in all', roundOff: 'Round-off', total: 'TOTAL', rate: 'Tax',
    cash: 'Cash', upi: 'UPI', card: 'Card', kadan: 'Credit (kadan)', given: 'Given', change: 'Change', included: 'Prices include the tax.', reverse: 'Reverse charge: No', sign: 'For {shop}, signature:', thanks: 'Thank you, come again',
    'page.title': 'PRINTER TEST', 'page.paper': 'Paper width', 'page.edges': 'If the marks << and >> above are whole, the paper width is right.', 'page.cut': 'A printer with a knife cuts the paper below this.',
  },
};
