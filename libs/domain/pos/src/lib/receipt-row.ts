/** A receipt as rows, before anything is known of the printer. Whoever prints it breaks what is too wide; nothing is cut off. */
export type ReceiptRow =
  | { kind: 'text'; text: string; align?: 'left' | 'centre'; bold?: boolean; big?: boolean }
  /** Words that stay whole on the left, a figure on the right of the last line. */
  | { kind: 'pair'; left: string[]; right: string; bold?: boolean; big?: boolean }
  /** Figures under headings; where the paper is too narrow for them, each figure on a line of its own with its heading. */
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'rule' }
  | { kind: 'space' };
