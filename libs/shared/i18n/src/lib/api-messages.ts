import type { Lang } from './translate';

/**
 * What the API says about a field, in Tamil. The API answers in English; the applications look its sentence up here, so
 * that a Tamil screen says it in Tamil. The key is the API's own sentence, with {0}, {1} for what is filled in.
 * `apps/api/src/app/api-messages.spec.ts` reads the API's source and fails while a field error has no line here:
 * a new or changed sentence there needs one here.
 */
const TAMIL: Record<string, string> = {
  // ---- general
  Required: 'இது தேவை.',
  'Required, up to {0} characters': 'இது தேவை; {0} எழுத்துகளுக்குள்.',
  'Words, up to {0} characters': 'சொற்களில், {0} எழுத்துகளுக்குள்.',
  'A mobile number of ten digits': 'பத்து இலக்க மொபைல் எண்.',
  'What it was for, from the list': 'எதற்காக என்று பட்டியலில் தேர்ந்தெடுங்கள்.',
  'What it was for, in words': 'எதற்காக என்று சொற்களில் எழுதுங்கள்.',
  'One of the three answers': 'மூன்று பதில்களில் ஒன்று.',
  'A month that has begun, as 2026-12': 'தொடங்கிவிட்ட மாதம், 2026-12 போல.',
  'One month, or three from January, April, July or October': 'ஒரு மாதம், அல்லது ஜனவரி, ஏப்ரல், ஜூலை, அக்டோபரிலிருந்து மூன்று மாதங்கள்.',
  'Not a GSTIN': 'இது GSTIN அல்ல.',
  'Rupees, not below zero': 'ரூபாயில், பூஜ்ஜியத்துக்குக் குறையாமல்.',
  Rupees: 'ரூபாயில், இரண்டு தசம இடம் வரை.',
  'Rupees, not zero': 'ரூபாயில், பூஜ்ஜியம் அல்லாத தொகை.',
  'A UUID, made by whoever records the customer': 'வாடிக்கையாளருக்கான அடையாள எண் இல்லை.',
  'A UUID, made by whoever records it': 'பதிவுக்கான அடையாள எண் இல்லை.',
  'A day, today or earlier': 'இன்று அல்லது அதற்கு முந்தைய நாள்.',
  'Cash, UPI, card, bank or cheque': 'ரொக்கம், UPI, கார்டு, வங்கி அல்லது காசோலை.',
  'The reason, in words': 'காரணத்தைச் சொற்களில் எழுதுங்கள்.',
  'Up to {0} characters': '{0} எழுத்துகளுக்குள் இருக்க வேண்டும்.',
  '1 to 40 characters': '1 முதல் 40 எழுத்துகள் வரை.',
  'YYYY-MM-DD': 'சரியான தேதியை இடுங்கள் (ஆண்டு-மாதம்-நாள்).',
  'Today or earlier': 'இன்றைய தேதி அல்லது அதற்கு முந்தையது.',
  'A date, today or earlier': 'இன்றைய தேதி அல்லது அதற்கு முந்தைய தேதி வேண்டும்.',
  'yes or no': 'yes அல்லது no என்று இருக்க வேண்டும்.',
  'true or false': 'ஆம் அல்லது இல்லை என்று இருக்க வேண்டும்.',
  'ta or en': 'தமிழ் அல்லது ஆங்கிலம்.',
  'active or inactive': 'செயலில் உள்ளது அல்லது இல்லை என்று இருக்க வேண்டும்.',
  'active or suspended': 'செயலில் உள்ளது அல்லது நிறுத்தப்பட்டது என்று இருக்க வேண்டும்.',
  'One of {0}': 'இவற்றில் ஒன்று: {0}.',
  'More than zero': 'பூஜ்யத்தை விட அதிகமாக இருக்க வேண்டும்.',
  'A number': 'ஓர் எண் வேண்டும்.',
  'A number, zero or more': 'பூஜ்யம் அல்லது அதற்கு மேற்பட்ட எண் வேண்டும்.',
  'Say why, in 3 to 300 characters': 'காரணத்தை எழுதுங்கள் (3 முதல் 300 எழுத்துகள்).',
  'Nothing to change': 'மாற்ற எதுவும் இல்லை.',
  'This cannot be changed here': 'இதை இங்கே மாற்ற முடியாது.',
  // ---- the shop's website
  'Small Latin letters, digits and single hyphens, 3 to 40 in all': 'சிறிய ஆங்கில எழுத்துகள், எண்கள், ஒற்றை இணைப்புக்குறி (-); மொத்தம் 3 முதல் 40 வரை.',
  'This address is kept for the platform': 'இந்த முகவரியை எடுக்க முடியாது. வேறொன்றைத் தேர்ந்தெடுங்கள்.',
  'A phone number, in digits': 'தொலைபேசி எண்ணை இலக்கங்களில் எழுதுங்கள்.',
  'An e-mail address': 'மின்னஞ்சல் முகவரியைச் சரியாக எழுதுங்கள்.',
  '1 to 1000 characters': '1 முதல் 1000 எழுத்துகள் வரை.',
  'Seven days, Monday first': 'ஏழு நாட்களின் நேரமும் வேண்டும்.',
  'Opening before closing, both on the same day': 'திறக்கும் நேரம் மூடும் நேரத்துக்கு முன் இருக்க வேண்டும்; இரண்டும் அதே நாளில்.',
  // ---- money and quantity
  'Rupees, zero or more': 'ரூபாயில், பூஜ்யம் அல்லது அதற்கு மேல்.',
  'Rupees, zero or more, at most four decimals': 'ரூபாயில், பூஜ்யம் அல்லது அதற்கு மேல்; நான்கு தசம இடம் வரை.',
  'Rupees, more than zero, at most two decimals': 'ரூபாயில், பூஜ்யத்தை விட அதிகம்; இரண்டு தசம இடம் வரை.',
  'Rupees, not zero, at most two decimals; a minus sign lowers what is owed': 'ரூபாயில், பூஜ்யம் அல்லாத தொகை; இரண்டு தசம இடம் வரை. கழித்தல் குறி இட்டால் பாக்கி குறையும்.',
  'Rupees with at most two decimals': 'ரூபாயில், இரண்டு தசம இடம் வரை.',
  'Rupees with up to two decimals': 'ரூபாயில், இரண்டு தசம இடம் வரை.',
  'Required, rupees with up to two decimals': 'இது தேவை: ரூபாயில், இரண்டு தசம இடம் வரை.',
  'Between -1.00 and 1.00': '-1.00 முதல் 1.00 வரை.',
  'A whole number, more than zero': 'பூஜ்யத்தை விட அதிகமான முழு எண் வேண்டும்.',
  'More than zero, up to {0} decimals': 'பூஜ்யத்தை விட அதிகம்; {0} தசம இடம் வரை.',
  'Whole numbers only for this unit': 'இந்த அலகுக்கு முழு எண் மட்டுமே.',
  'A whole number for this unit': 'இந்த அலகுக்கு முழு எண் வேண்டும்.',
  'Up to {0} decimals for this unit': 'இந்த அலகுக்கு {0} தசம இடம் வரை மட்டுமே.',
  'Up to {0} decimals': '{0} தசம இடம் வரை மட்டுமே.',
  'Whole number': 'முழு எண் வேண்டும்.',
  'Not a usable number': 'இந்த எண்ணைப் பயன்படுத்த முடியாது.',
  'Quantity must be a number': 'அளவு ஓர் எண்ணாக இருக்க வேண்டும்.',
  'Opening stock must be more than zero': 'ஆரம்ப ஸ்டாக் பூஜ்யத்தை விட அதிகமாக இருக்க வேண்டும்.',
  'Wastage must be more than zero': 'சேதம் பூஜ்யத்தை விட அதிகமாக இருக்க வேண்டும்.',
  'A count cannot be negative': 'எண்ணிக்கை பூஜ்யத்துக்குக் கீழே இருக்க முடியாது.',
  'No change': 'மாற்றம் எதுவும் இல்லை.',
  'Reason must be one of {0}': 'காரணம் இவற்றில் ஒன்றாக இருக்க வேண்டும்: {0}.',
  'A number: the on-hand figure the entry was decided on': 'பதிவு செய்யும்போது பார்த்த ஸ்டாக் அளவு வேண்டும். பக்கத்தைப் புதுப்பித்து மீண்டும் முயலுங்கள்.',
  // ---- the shop, its branches, people and counters
  'Not a valid GSTIN': 'இது சரியான GSTIN அல்ல.',
  'Required for registered and composition businesses': 'GST பதிவு அல்லது காம்போசிஷன் உள்ள தொழிலுக்கு இது தேவை.',
  'Must match the first two digits of the GSTIN': 'GSTIN-இன் முதல் இரண்டு இலக்கங்களுடன் பொருந்த வேண்டும்.',
  'Two-digit GST State code': 'இரண்டு இலக்க GST மாநிலக் குறியீடு வேண்டும்.',
  'One of regular, composition, unregistered': 'வழக்கமான GST, காம்போசிஷன், அல்லது பதிவு இல்லை: இவற்றில் ஒன்று.',
  'An address with line1, line2, city and pincode': 'தெரு, ஊர், பின்கோடு கொண்ட முகவரி வேண்டும்.',
  'Six digits': 'ஆறு இலக்கங்கள் வேண்டும்.',
  'Fourteen digits, as printed on the licence or registration': 'உரிமத்தில் அச்சிட்டுள்ளபடி பதினான்கு இலக்கங்கள்.',
  'Two or three letters or digits, for example AN or AN2': 'இரண்டு அல்லது மூன்று ஆங்கில எழுத்துகள் அல்லது இலக்கங்கள், எ.கா. AN, AN2.',
  'In use, or the beginning of one in use, at another branch': 'வேறொரு கிளை இதைப் பயன்படுத்துகிறது, அல்லது அதன் முன்னெழுத்து இப்படித் தொடங்குகிறது.',
  "A branch is in the shop's own State ({0}); a place in another State needs its own GST registration and its own account here": 'கிளை கடையின் மாநிலத்திலேயே ({0}) இருக்க வேண்டும்; வேறு மாநிலத்தில் உள்ள இடத்துக்குத் தனி GST பதிவும் இங்கே தனிக் கணக்கும் வேண்டும்.',
  'Ten-digit Indian mobile number': '10 இலக்க இந்திய மொபைல் எண் வேண்டும்.',
  'owner, manager, cashier, accountant or staff': 'உரிமையாளர், மேலாளர், காசாளர், கணக்காளர் அல்லது பணியாளர்: இவற்றில் ஒன்று.',
  'List of branch ids; empty means all branches': 'கிளைகளைத் தேர்ந்தெடுங்கள்; எதுவும் தேர்ந்தெடுக்காவிட்டால் எல்லாக் கிளைகளும்.',
  'Unknown branch in this organisation': 'இந்தக் கடையில் அப்படி ஒரு கிளை இல்லை.',
  'One or two letters or digits, for example T1': 'ஒன்று அல்லது இரண்டு ஆங்கில எழுத்துகள் அல்லது இலக்கங்கள், எ.கா. T1.',
  'Branch id (UUID) is required': 'கிளையைத் தேர்ந்தெடுங்கள்.',
  'Branch id (UUID)': 'கிளையைத் தேர்ந்தெடுங்கள்.',
  'monthly or annual': 'மாதம் அல்லது ஆண்டு.',
  'succeeded or failed': 'வெற்றி அல்லது தோல்வி.',
  // ---- items and the import file
  '4, 6 or 8 digits': '4, 6 அல்லது 8 இலக்கங்கள்.',
  '4 to 32 letters or digits': '4 முதல் 32 ஆங்கில எழுத்துகள் அல்லது இலக்கங்கள்.',
  'EAN-13 check digit does not match': 'பார்கோடு எண் சரியில்லை: கடைசி (சரிபார்ப்பு) இலக்கம் பொருந்தவில்லை.',
  'Letters, digits, . _ / - up to 40': 'ஆங்கில எழுத்துகள், இலக்கங்கள், . _ / - மட்டும்; 40 வரை.',
  'Above MRP': 'விற்பனை விலை MRP-ஐ விட அதிகம்.',
  "Above the item's MRP of {0}": 'விற்பனை விலை இந்தப் பொருளின் MRP-ஐ (₹{0}) விட அதிகம்.',
  'Already on item {0}': 'இந்தப் பார்கோடு {0} என்ற பொருளுக்கு ஏற்கனவே உள்ளது.',
  'Repeated in the file (row {0})': 'கோப்பில் ஏற்கனவே உள்ளது (வரிசை {0}).',
  'Required (for example GST5, GST18, NIL, EXEMPT)': 'இது தேவை (எ.கா. GST5, GST18, NIL, EXEMPT).',
  'Unknown tax class {0}; known: {1}': '{0} என்ற வரி வகை இல்லை. உள்ளவை: {1}.',
  'Unknown unit {0}; known: {1}': '{0} என்ற அலகு இல்லை. உள்ளவை: {1}.',
  'Variant id (UUID) is required': 'பொருளைத் தேர்ந்தெடுங்கள்.',
  'A category id (UUID), or nothing for every item': 'ஒரு வகையைத் தேர்ந்தெடுங்கள்; எல்லாப் பொருட்களுக்கும் என்றால் காலியாக விடுங்கள்.',
  'Product not found': 'இந்தப் பொருள் கிடைக்கவில்லை.',
  'Choose an item': 'பொருளைத் தேர்ந்தெடுங்கள்.',
  'Choose an item of this shop': 'இந்தக் கடையின் பொருளைத் தேர்ந்தெடுங்கள்.',
  // ---- barcodes
  'A code of 1 to 64 characters': '1 முதல் 64 எழுத்துகள் கொண்ட குறியீடு வேண்டும்.',
  'A whole number from 1, "next" or null': '1 அல்லது அதற்கு மேற்பட்ட முழு எண் வேண்டும்.',
  "Up to {0}: the shop's barcodes have room for no more digits": '{0} வரை மட்டுமே: கடையின் பார்கோடில் இதற்கு மேல் இடமில்லை.',
  '04, 02 or 20 to 29: the prefixes kept for numbers a shop gives its own items': '04, 02 அல்லது 20 முதல் 29 வரை: கடை தன் பொருட்களுக்குக் கொடுக்கும் எண்களுக்கானவை.',
  '02 or 20 to 29, or empty when the shop has no such barcodes': '02 அல்லது 20 முதல் 29 வரை; எடை பார்கோடு இல்லையென்றால் காலியாக விடுங்கள்.',
  'Not the prefix of the item numbers: a scanner could not tell the two apart': 'பொருள் எண்களின் முன்னொட்டையே தர முடியாது: ஸ்கேனரால் இரண்டையும் பிரித்தறிய முடியாது.',
  '4, 5 or 6': '4, 5 அல்லது 6.',
  'Leaves four or five digits for the value: 5 or 4 digits with a verifier, 6 or 5 without': 'எடை அல்லது விலைக்கு நான்கு அல்லது ஐந்து இலக்கங்கள் மீதமிருக்க வேண்டும்: சரிபார்ப்பு இலக்கத்துடன் 5 அல்லது 4, இல்லாமல் 6 அல்லது 5.',
  'weight or price': 'எடை அல்லது விலை.',
  '0, 1 or 2': '0, 1 அல்லது 2.',
  '0, 1, 2 or 3': '0, 1, 2 அல்லது 3.',
  // ---- batches
  'A batch id (UUID), or "none" for stock without a batch': 'பேட்சைத் தேர்ந்தெடுங்கள், அல்லது பேட்ச் இல்லாத ஸ்டாக் என்று சொல்லுங்கள்.',
  'Either batchId or batch, not both': 'ஏற்கனவே உள்ள பேட்ச் அல்லது புதிய பேட்ச்: ஒன்றை மட்டும் சொல்லுங்கள்.',
  'An object with batchNo and, if known, expiryDate and mfgDate': 'பேட்ச் எண் வேண்டும்; தெரிந்தால் காலாவதி, தயாரித்த தேதிகளும்.',
  'An object with batchNo and, if known, expiryDate, mfgDate and mrp': 'பேட்ச் எண் வேண்டும்; தெரிந்தால் காலாவதி, தயாரித்த தேதி, MRP ஆகியவையும்.',
  'A batch is recorded when it comes in or is counted; to take stock out, name an existing batch': 'பொருள் வரும்போதோ எண்ணும்போதோதான் புதிய பேட்ச் பதிவாகும்; ஸ்டாக்கை எடுக்க, ஏற்கனவே உள்ள பேட்சைச் சொல்லுங்கள்.',
  'Before the date of manufacture': 'காலாவதி தேதி தயாரித்த தேதிக்கு முந்தையதாக உள்ளது.',
  'Dates belong to a batch: enter its number': 'தேதிகள் ஒரு பேட்சுக்கு உரியவை: பேட்ச் எண்ணை இடுங்கள்.',
  'This item is kept by batch: enter the batch number': 'இந்தப் பொருள் பேட்ச் வாரியாக வைக்கப்படுகிறது: பேட்ச் எண்ணை இடுங்கள்.',
  'This item is kept by batch: name the batch': 'இந்தப் பொருள் பேட்ச் வாரியாக வைக்கப்படுகிறது: எந்த பேட்ச் என்று சொல்லுங்கள்.',
  'This item is not kept by batch: it is counted as a whole': 'இந்தப் பொருள் பேட்ச் வாரியாக வைக்கப்படவில்லை: மொத்தமாக எண்ணுங்கள்.',
  'Batch {0} of this item is already recorded with other dates': 'இந்தப் பொருளின் {0} பேட்ச் வேறு தேதிகளுடன் ஏற்கனவே பதிவாகியுள்ளது.',
  'That batch does not belong to this item': 'அந்த பேட்ச் இந்தப் பொருளுடையது அல்ல.',
  'A whole number of days from 0 to 730': '0 முதல் 730 வரை முழு நாட்கள்.',
  // ---- suppliers and purchases
  "The number on the supplier's bill, up to 40 characters": 'சப்ளையர் பில்லில் உள்ள எண்ணை இடுங்கள் (40 எழுத்துகளுக்குள்).',
  'Choose a supplier': 'சப்ளையரைத் தேர்ந்தெடுங்கள்.',
  'Supplier id (UUID)': 'சப்ளையரைத் தேர்ந்தெடுங்கள்.',
  'Bill id (UUID)': 'பில்லைத் தேர்ந்தெடுங்கள்.',
  'This supplier is inactive': 'இந்த சப்ளையர் செயலில் இல்லை.',
  'This supplier has no GSTIN, so the bill cannot carry GST': 'இந்த சப்ளையருக்கு GSTIN இல்லை; எனவே பில்லில் GST இருக்க முடியாது.',
  'Required for a registered or composition supplier': 'GST பதிவு அல்லது காம்போசிஷன் உள்ள சப்ளையருக்கு இது தேவை.',
  'Digits, 6 to 20 characters': 'இலக்கங்கள், 6 முதல் 20 வரை.',
  'Whole days, 0 to 365': 'முழு நாட்கள், 0 முதல் 365 வரை.',
  'gst or none': 'GST உண்டு அல்லது இல்லை.',
  'Not a bill of this supplier': 'இது இந்த சப்ளையரின் பில் அல்ல.',
  'Not a line of this bill': 'இந்த வரி இந்தப் பில்லில் இல்லை.',
  'At least one item': 'குறைந்தது ஒரு பொருளாவது வேண்டும்.',
  'At least one line': 'குறைந்தது ஒரு வரியாவது வேண்டும்.',
  'The same line twice': 'ஒரே வரி இரண்டு முறை உள்ளது.',
  'At most {0} items on one bill': 'ஒரு பில்லில் {0} பொருட்கள் வரை மட்டுமே.',
  'At most {0} can be returned': '{0} வரை மட்டுமே திருப்பி அனுப்ப முடியும்.',
  'A date from the bill date to today': 'பில் தேதி முதல் இன்று வரை உள்ள தேதி வேண்டும்.',
  'No GST rate is recorded for this item on {0}': 'இந்தப் பொருளுக்கு {0} அன்று GST விகிதம் பதிவாகவில்லை.',
  'The discount is more than the line': 'தள்ளுபடி அந்த வரியின் தொகையை விட அதிகம்.',
  // ---- transfers
  'Choose the branch the goods go to': 'பொருள் போகும் கிளையைத் தேர்ந்தெடுங்கள்.',
  'Goods are sent to another branch': 'பொருளை வேறொரு கிளைக்குத்தான் அனுப்ப முடியும்.',
  'At most {0} items on one transfer': 'ஒரு மாற்றத்தில் {0} பொருட்கள் வரை மட்டுமே.',
  'This item is on the transfer already': 'இந்தப் பொருள் ஏற்கனவே இந்த மாற்றத்தில் உள்ளது.',
  'Less arrived than was sent: say why, in 3 to 300 characters': 'அனுப்பியதை விடக் குறைவாக வந்துள்ளது: காரணத்தை எழுதுங்கள் (3 முதல் 300 எழுத்துகள்).',
  'Say what arrived of every line': 'ஒவ்வொரு வரியிலும் எவ்வளவு வந்தது என்று சொல்லுங்கள்.',
  'This line is not on the transfer': 'இந்த வரி இந்த மாற்றத்தில் இல்லை.',
  'This line is answered twice': 'இந்த வரிக்கு இரண்டு முறை பதில் உள்ளது.',
  'More decimals than this unit allows': 'இந்த அலகு அனுமதிப்பதை விட அதிகத் தசம இடங்கள்.',
  'More than was sent cannot arrive': 'அனுப்பியதை விட அதிகமாக வர முடியாது.',
};

/** The names of fields as the API writes them. A summary at the top of a page names the field; at the field itself it is not needed. */
const FIELDS: Record<string, { ta: string; en: string }> = {
  address: { ta: 'முகவரி', en: 'Address' },
  amount: { ta: 'தொகை', en: 'Amount' },
  barcode: { ta: 'பார்கோடு', en: 'Barcode' },
  batch: { ta: 'பேட்ச்', en: 'Batch' },
  batchId: { ta: 'பேட்ச்', en: 'Batch' },
  batchNo: { ta: 'பேட்ச் எண்', en: 'Batch number' },
  billDate: { ta: 'பில் தேதி', en: 'Bill date' },
  branchId: { ta: 'கிளை', en: 'Branch' },
  branchScope: { ta: 'கிளைகள்', en: 'Branches' },
  code: { ta: 'குறியீடு', en: 'Code' },
  costPrice: { ta: 'வாங்கிய விலை', en: 'Cost price' },
  cost_price: { ta: 'வாங்கிய விலை', en: 'Cost price' },
  countedQty: { ta: 'எண்ணிய அளவு', en: 'Counted quantity' },
  date: { ta: 'தேதி', en: 'Date' },
  discount: { ta: 'தள்ளுபடி', en: 'Discount' },
  expectedOnHand: { ta: 'ஸ்டாக்', en: 'Stock' },
  expiryDate: { ta: 'காலாவதி தேதி', en: 'Expiry date' },
  gstin: { ta: 'GSTIN', en: 'GSTIN' },
  hsn: { ta: 'HSN', en: 'HSN' },
  is_loose: { ta: 'சில்லறையாக விற்பது', en: 'Sold loose' },
  mfgDate: { ta: 'தயாரித்த தேதி', en: 'Date of manufacture' },
  mrp: { ta: 'MRP', en: 'MRP' },
  name: { ta: 'பெயர்', en: 'Name' },
  nameTa: { ta: 'தமிழ்ப் பெயர்', en: 'Tamil name' },
  name_ta: { ta: 'தமிழ்ப் பெயர்', en: 'Tamil name' },
  note: { ta: 'குறிப்பு', en: 'Note' },
  phone: { ta: 'மொபைல் எண்', en: 'Mobile number' },
  pincode: { ta: 'பின்கோடு', en: 'PIN code' },
  qty: { ta: 'அளவு', en: 'Quantity' },
  qtyReceived: { ta: 'வந்த அளவு', en: 'Quantity received' },
  quantity: { ta: 'அளவு', en: 'Quantity' },
  reason: { ta: 'காரணம்', en: 'Reason' },
  reorder_level: { ta: 'மறு ஆர்டர் அளவு', en: 'Reorder level' },
  role: { ta: 'பொறுப்பு', en: 'Role' },
  selling_price: { ta: 'விற்பனை விலை', en: 'Selling price' },
  sku: { ta: 'SKU', en: 'SKU' },
  slug: { ta: 'தள முகவரி', en: 'Address of the site' },
  status: { ta: 'நிலை', en: 'Status' },
  tax_class: { ta: 'வரி வகை', en: 'Tax class' },
  track_batches: { ta: 'பேட்ச் வாரியாக', en: 'Kept by batch' },
  unit: { ta: 'அலகு', en: 'Unit' },
  unitCost: { ta: 'வாங்கிய விலை', en: 'Cost price' },
  variantId: { ta: 'பொருள்', en: 'Item' },
};

const SENTENCES = new Map(Object.entries(TAMIL));
const NAMES = new Map(Object.entries(FIELDS));
const PATTERNS = Object.entries(TAMIL)
  .filter(([english]) => english.includes('{0}'))
  .map(([english, tamil]) => ({ test: new RegExp(`^${english.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.+?)')}$`), tamil }));

/** One of the API's sentences in the reader's language, or null when this does not know it. English is the API's own. */
export function apiMessage(lang: Lang, message: string): string | null {
  if (lang === 'en') return message;
  const plain = SENTENCES.get(message);
  if (plain) return plain;
  for (const { test, tamil } of PATTERNS) {
    const found = test.exec(message);
    if (found) return tamil.replace(/\{(\d)\}/g, (_, n: string) => found[Number(n) + 1]);
  }
  return null;
}

/** A field by name in the reader's language: `lines.1.qty` is "Line 2, Quantity". A name this does not know stays as it is. */
export function apiField(lang: Lang, field: string): string {
  const line = /^lines\.(\d+)\./.exec(field);
  const last = field.slice(field.lastIndexOf('.') + 1);
  const name = NAMES.get(last)?.[lang] ?? last;
  return line ? `${lang === 'ta' ? 'வரி' : 'Line'} ${Number(line[1]) + 1}, ${name}` : name;
}
