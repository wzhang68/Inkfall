export function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | null)?.code ?? ''
}

const MESSAGES: Record<string, string> = {
  ENOENT: '文件或文件夹不存在',
  EACCES: '没有访问权限',
  EPERM: '没有访问权限，或文件已被锁定',
  EROFS: '磁盘是只读的',
  ENOSPC: '磁盘空间不足',
  EISDIR: '这是一个文件夹',
  ENOTDIR: '路径中的某一项不是文件夹',
  ENAMETOOLONG: '名称太长'
}

export function errorMessage(error: unknown): string {
  return MESSAGES[errorCode(error)] ?? (error instanceof Error ? error.message : String(error))
}

export function fail<E extends string>(error: E, message: string): { ok: false; error: E; message: string } {
  return { ok: false, error, message }
}

export function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value }
}
