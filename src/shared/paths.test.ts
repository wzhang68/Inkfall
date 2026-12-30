import { expect, it } from 'vitest'
import { baseName, dirName, isInside } from './paths'
import { assetUrl } from './types'

it('takes Windows and POSIX paths apart', () => {
  expect(baseName('C:\\笔记\\a b.md')).toBe('a b.md')
  expect(dirName('C:\\笔记\\a.md')).toBe('C:\\笔记')
  expect(dirName('C:\\a.md')).toBe('C:\\')
  expect(dirName('\\\\nas\\docs\\a.md')).toBe('\\\\nas\\docs')
  expect(baseName('/x/a\\b.md')).toBe('a\\b.md')
  expect(dirName('/a.md')).toBe('/')
})

it('compares whole segments', () => {
  expect(isInside('C:\\n\\a.md', 'C:\\n')).toBe(true)
  expect(isInside('C:\\notes\\a.md', 'C:\\n')).toBe(false)
  expect(isInside('C:\\a.md', 'C:\\')).toBe(true)
  expect(isInside('/a.md', '/')).toBe(true)
})

it('builds asset URLs', () => {
  expect(assetUrl('C:\\图\\a.png')).toBe('md-asset://local/C%3A/%E5%9B%BE/a.png')
  expect(assetUrl('\\\\nas\\docs\\a.png')).toBe('md-asset://local//nas/docs/a.png')
  expect(assetUrl('/x/a\\b.png')).toBe('md-asset://local/x/a%5Cb.png')
})
