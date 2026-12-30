import { t } from '@shared/i18n'

export function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | null)?.code ?? ''
}

const KNOWN = ['ENOENT', 'EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EISDIR', 'ENOTDIR', 'ENAMETOOLONG'] as const

export function errorMessage(error: unknown): string {
  const known = KNOWN.find((code) => code === errorCode(error))
  if (known) return t(`io.${known}`)
  return error instanceof Error ? error.message : String(error)
}

export function fail<E extends string>(error: E, message: string): { ok: false; error: E; message: string } {
  return { ok: false, error, message }
}

export function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value }
}
