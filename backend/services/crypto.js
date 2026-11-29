// Formål: symmetrisk kryptering af følsomme felter i databasen med AES-256-GCM
// (læringsmål c: kryptografi). Bruges til nøgleboksens dørkode på bookinger.
//
// Hvorfor AES-256-GCM?
// - 256-bit symmetrisk nøgle (DATA_ENCRYPTION_KEY, 64 hex-tegn i .env).
// - Ny, tilfældig 96-bit IV (nonce) for hver kryptering, så samme dørkode giver
//   forskellig chiffertekst hver gang.
// - GCM er "authenticated encryption": en 128-bit auth-tag opdager straks, hvis
//   nogen har manipuleret en enkelt bit i den krypterede værdi i databasen.

const crypto = require('crypto');
const { config } = require('../config');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const KEY_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

// Returnerer true, hvis en gyldig 32-byte (64 hex-tegn) nøgle er sat i .env.
function isEncryptionConfigured() {
  return typeof config.dataEncryptionKey === 'string' && KEY_HEX_PATTERN.test(config.dataEncryptionKey);
}

// Henter nøglen som 32-byte Buffer eller kaster en tydelig fejl.
function getEncryptionKey() {
  if (!isEncryptionConfigured()) {
    throw new Error('DATA_ENCRYPTION_KEY mangler eller skal være præcis 64 hex-tegn (32 bytes) i .env');
  }
  return Buffer.from(config.dataEncryptionKey, 'hex');
}

// Krypterer klartekst med AES-256-GCM og returnerer "ivHex:authTagHex:cipherHex".
function encryptText(plainText) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

// Dekrypterer en "ivHex:authTagHex:cipherHex"-streng og verificerer auth-tag.
function decryptText(payload) {
  if (typeof payload !== 'string') {
    return null;
  }
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Ugyldigt krypteret format');
  }

  const key = getEncryptionKey();
  const iv = Buffer.from(parts[0], 'hex');
  const authTag = Buffer.from(parts[1], 'hex');
  const ciphertext = Buffer.from(parts[2], 'hex');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

// Genererer en kryptografisk sikker 6-cifret kode til nøgleboksen (100000-999999).
function generateDoorCode() {
  return String(crypto.randomInt(100000, 1000000));
}

module.exports = {
  isEncryptionConfigured,
  encryptText,
  decryptText,
  generateDoorCode,
};
