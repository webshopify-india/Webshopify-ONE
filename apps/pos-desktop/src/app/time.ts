const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Day and time in India, whatever the PC is set to: 31-12-2026, 18:05. */
export const indianTime = (iso: string) => format.format(new Date(iso)).replace(/\//g, '-');
