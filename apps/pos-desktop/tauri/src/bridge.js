// What Electron's preload does: the counter's questions as `window.counter`, and nothing else.
// Two calls from the window need not arrive in the order they were made. A draft that came after the bill it became
// would bring a sold bill back, so each question waits for the one before. Printing may take seconds and waits for no one.
(() => {
  const ask = (name, args) => window.__TAURI_INTERNALS__.invoke('ask', { name, args });
  let last = Promise.resolve();
  const inTurn = (name) => (...args) => {
    const mine = last.then(() => ask(name, args));
    last = mine.catch(() => undefined);
    return mine;
  };
  const base64 = (bytes) => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    return btoa(text);
  };
  const counter = Object.fromEntries(['state', 'scan', 'search', 'draft', 'save', 'receipt', 'setup', 'usePrinter', 'testPage', 'join', 'refresh', 'copyTo', 'dateIsRight', 'hold', 'held', 'resume', 'unlock', 'lock', 'approve', 'shift', 'openShift', 'moveCash', 'closeShift', 'quickKeys', 'setQuickKeys', 'findBills', 'soldBill', 'askElsewhere', 'giveBack', 'allowKadan', 'findCustomers', 'addCustomer', 'receive', 'sheet', 'printPage', 'savePdf', 'business'].map((name) => [name, inTurn(name)]));
  counter.print = (billId, lang, picture) => ask('print', [billId, lang, picture && base64(picture)]);
  counter.printTest = (lang, picture) => ask('printTest', [lang, picture && base64(picture)]);
  Object.defineProperty(window, 'counter', { value: Object.freeze(counter) });
})();
