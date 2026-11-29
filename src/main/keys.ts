/**
 * API keys for optional recommendation sources, encrypted with Electron's
 * safeStorage (Windows DPAPI) before they touch the database. Keys never go
 * back to the renderer — it only learns whether one is set.
 */
import { safeStorage } from 'electron'
import type { LibraryDb } from './db'
import type { KeyStore } from './recs/service'
import type { KeyName } from './recs/sources'

export class SafeKeyStore implements KeyStore {
  constructor(private db: LibraryDb) {}

  get(name: KeyName): string | null {
    const blob = this.db.getSecret(name)
    if (!blob || !safeStorage.isEncryptionAvailable()) return null
    try {
      return safeStorage.decryptString(Buffer.from(blob))
    } catch {
      return null
    }
  }

  has(name: KeyName): boolean {
    return Boolean(this.db.getSecret(name))
  }

  set(name: KeyName, value: string | null): void {
    if (!value) {
      this.db.setSecret(name, null)
      return
    }
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable, so the key was not saved.')
    this.db.setSecret(name, new Uint8Array(safeStorage.encryptString(value)))
  }
}
