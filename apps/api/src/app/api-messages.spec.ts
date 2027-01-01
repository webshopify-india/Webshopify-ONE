import { apiField, apiMessage } from '@webshopify-one/i18n';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/**
 * Every sentence the API can put at a field has its Tamil (ISS-052, WSO-049). The sentences are read out of the source
 * itself, so a new one without Tamil fails here and not on a shopkeeper's screen.
 */
const root = path.resolve(__dirname, '../../../..');
const files = ['apps/api/src', 'libs/domain'].flatMap((dir) =>
  readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.includes('node_modules'))
    .map((f) => path.join(dir, f)),
);

/** The sentences an expression can come to: a text, a text with parts filled in, or either side of a condition. Null for anything else. */
function sentences(e: ts.Expression): string[] | null {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isTemplateExpression(e)) return [e.head.text + e.templateSpans.map((s) => `7${s.literal.text}`).join('')];
  if (ts.isParenthesizedExpression(e)) return sentences(e.expression);
  if (ts.isConditionalExpression(e)) {
    const [a, b] = [sentences(e.whenTrue), sentences(e.whenFalse)];
    return a && b ? [...a, ...b] : null;
  }
  return null;
}

function read() {
  const said = new Map<string, string>();
  const unread: string[] = [];
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
    const keep = (e: ts.Expression) => {
      const found = sentences(e);
      if (found) for (const s of found) said.set(s, file);
      return found !== null;
    };
    const at = (n: ts.Node) => `${file}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    /** Texts held in a constant of that name in the same file. */
    const constants = (name: string) => {
      let any = false;
      const look = (n: ts.Node): void => {
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer && keep(n.initializer)) any = true;
        ts.forEachChild(n, look);
      };
      look(source);
      return any;
    };
    const firstOfEach = (name: string) => {
      let any = false;
      const look = (n: ts.Node): void => {
        if (ts.isVariableDeclaration(n) && n.name.getText() === name && n.initializer && ts.isObjectLiteralExpression(n.initializer)) {
          any = n.initializer.properties.every((p) => ts.isPropertyAssignment(p) && ts.isArrayLiteralExpression(p.initializer) && keep(p.initializer.elements[0]));
        }
        ts.forEachChild(n, look);
      };
      look(source);
      return any;
    };
    const visit = (n: ts.Node): void => {
      if (ts.isObjectLiteralExpression(n)) {
        const part = (name: string) => n.properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === name);
        const [field, message] = [part('field'), part('message')];
        if (field && message) {
          // A table of [sentence, code] kept in a constant: said[fault][0].
          const table = ts.isPropertyAssignment(message) && ts.isElementAccessExpression(message.initializer) && ts.isElementAccessExpression(message.initializer.expression) ? message.initializer.expression.expression.getText() : null;
          const ok = table ? firstOfEach(table) : ts.isPropertyAssignment(message) ? keep(message.initializer) : ts.isShorthandPropertyAssignment(message) && constants('message');
          if (!ok) unread.push(at(n));
        }
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'fail') {
        const text = n.arguments[1] ?? n.arguments[0];
        if (!keep(text)) unread.push(at(n));
      }
      // What a stock entry is refused for is worded in the inventory library and passed on by the API.
      if (file.endsWith('lib/adjustment.ts') && ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === 'message') keep(n.initializer);
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  // The engine is written in Rust (ADR-056): there an error at a field is `wrong("field", "message")`, or the message from `format!`.
  const engine = 'apps/engine/src/details.rs';
  for (const [, text] of readFileSync(path.join(root, engine), 'utf8').matchAll(/\bwrong\((?:"[^"]*"|format!\("[^"]*"\)|field), (?:format!\()?"([^"]*)"/g)) said.set((text as string).replace(/\{[^}]*\}/g, '7'), engine);
  // Items and stock (ADR-058, ADR-059): `fail("field", "message")`, `invalid("field", "message")`, or a fault with its `message:`.
  for (const name of ['rows', 'goods', 'stock']) {
    const file = `apps/engine/src/${name}.rs`;
    const text = readFileSync(path.join(root, file), 'utf8').split('#[cfg(test)]')[0];
    for (const [, sentence] of text.matchAll(/(?:\b(?:fail|invalid)\((?:"[^"]*"|field), &?|\bfield: "[^"]*", message: )(?:format!\()?"([^"]+)"/g)) said.set((sentence as string).replace(/\{[^}]*\}/g, '7'), file);
  }
  return { said, unread };
}

describe('what the API says at a field', () => {
  const { said, unread } = read();

  it('is in Tamil as well, every sentence of it', () => {
    // The reading itself works: it finds what is known to be there, by each of the ways a sentence is written.
    expect(said.size).toBeGreaterThan(120);
    for (const known of ['Not a valid GSTIN', 'More than zero, up to 7 decimals', 'This item is not kept by batch: it is counted as a whole', 'Wastage must be more than zero', 'Repeated in the file (row 7)', 'Small Latin letters, digits and single hyphens, 3 to 40 in all', 'Opening before closing, both on the same day', 'Whole number', "Above the item's MRP of 7"]) expect([...said.keys()], known).toContain(known);
    const missing = [...said].filter(([s]) => !/[\u0B80-\u0BFF]/.test(apiMessage('ta', s) ?? '')).map(([s, file]) => `${file}: ${s}`);
    expect(missing, 'field errors without Tamil in libs/shared/i18n/src/lib/api-messages.ts').toEqual([]);
  });

  it('is written where this can read it, but for the places that only pass a sentence on', () => {
    const passing = unread.map((u) => u.replace(/:\d+$/, '')).sort();
    expect(passing, unread.join(', ')).toEqual([
      'apps/api/src/app/inventory/inventory.service.ts',
      // `fail` itself, both ways it writes an error down, and the two amounts whose sentence `optionalMoney` words.
      ...Array(4).fill('libs/domain/catalogue/src/lib/import.ts'),
    ]);
  });

  it('keeps what is filled in, and stays as it is in English', () => {
    expect(apiMessage('ta', 'Up to 120 characters')).toBe('120 எழுத்துகளுக்குள் இருக்க வேண்டும்.');
    expect(apiMessage('ta', 'Unknown unit CRATE; known: PCS, KG')).toBe('CRATE என்ற அலகு இல்லை. உள்ளவை: PCS, KG.');
    expect(apiMessage('ta', "Above the item's MRP of 150.00")).toContain('₹150.00');
    // The nearer sentence is not taken for the other.
    expect(apiMessage('ta', 'Up to 3 decimals for this unit')).toBe('இந்த அலகுக்கு 3 தசம இடம் வரை மட்டுமே.');
    expect(apiMessage('ta', 'Up to 3 decimals')).toBe('3 தசம இடம் வரை மட்டுமே.');
    expect(apiMessage('en', 'Up to 120 characters')).toBe('Up to 120 characters');
    for (const unknown of ['Something new', '', 'constructor']) expect(apiMessage('ta', unknown), unknown).toBeNull();
  });

  it('names the field and the line', () => {
    expect([apiField('ta', 'lines.1.qty'), apiField('en', 'lines.1.qty')]).toEqual(['வரி 2, அளவு', 'Line 2, Quantity']);
    expect([apiField('ta', 'batch.expiryDate'), apiField('en', 'address.pincode'), apiField('en', 'somethingNew')]).toEqual(['காலாவதி தேதி', 'PIN code', 'somethingNew']);
  });
});
