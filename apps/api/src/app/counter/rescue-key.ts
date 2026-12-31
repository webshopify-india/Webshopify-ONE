import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { keyName, spkiOf } from '@webshopify-one/pos/rescue';
import { createPrivateKey, createPublicKey, hkdfSync, type KeyObject } from 'node:crypto';

/** What stands before the 32 bytes of an X25519 key in its usual writing (RFC 8410). */
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');

/**
 * The cloud's key for the second copies of the counters (ADR-028). It follows from AUTH_SECRET, so there is nothing more to
 * keep safe or to lose: whoever restores the cloud with its settings can read every copy made for it.
 */
@Injectable()
export class RescueKey {
  readonly private: KeyObject;
  /** Given to every counter. */
  readonly public: string;
  readonly name: string;

  constructor(config: ConfigService) {
    const seed = Buffer.from(hkdfSync('sha256', config.getOrThrow<string>('AUTH_SECRET'), 'webshopify-one', 'counter-rescue-v1', 32));
    this.private = createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: 'der', type: 'pkcs8' });
    this.public = spkiOf(createPublicKey(this.private));
    this.name = keyName(this.public);
  }
}
