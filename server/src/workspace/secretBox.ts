export interface SecretBox {
  readonly kind: 'dpapi' | 'plain';
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

export function createPlainSecretBox(): SecretBox {
  return {
    kind: 'plain',
    encrypt(plaintext: string): string {
      return `plain:${Buffer.from(plaintext, 'utf8').toString('base64')}`;
    },
    decrypt(ciphertext: string): string {
      if (ciphertext.startsWith('plain:')) {
        return Buffer.from(ciphertext.slice('plain:'.length), 'base64').toString('utf8');
      }
      return ciphertext;
    },
  };
}
