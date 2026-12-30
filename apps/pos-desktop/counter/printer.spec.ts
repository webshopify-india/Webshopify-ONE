import { describe, expect, it } from 'vitest';
import { isAddress } from './printer';

describe('the address of a printer as the settings screen may give it', () => {
  it('takes four numbers or a name on the network, with a port or without, and a printer of Windows by its name', () => {
    for (const good of ['tcp:192.168.1.50', 'tcp:192.168.1.50:9100', 'tcp:printer', 'tcp:till-2.shop.lan:9101', 'queue:EPSON TM-T82X Receipt', 'queue:\\\\till2\\ரசீது']) expect(isAddress(good), good).toBe(true);
  });

  it('refuses what is none: a barcode scanned into the field, a file, half an address', () => {
    for (const bad of ['', 'tcp:', 'tcp:8901030895494', 'tcp:192.168.1', 'tcp:192.168.1.256', 'tcp:192.168.1.50:0', 'tcp:192.168.1.50:70000', 'tcp:a b', 'tcp:-x', 'file:/etc/passwd', 'queue:', 'queue:a\nb', 'usb:1']) expect(isAddress(bad), bad).toBe(false);
  });
});
