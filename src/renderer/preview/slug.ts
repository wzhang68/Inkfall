/** GitHub's heading slugs: lower case, punctuation dropped, spaces to dashes, repeats numbered. */
export class Slugger {
  private readonly used = new Map<string, number>()

  next(text: string): string {
    const base = slugify(text) || 'section'
    let slug = base
    let count = this.used.get(base) ?? 0
    while (this.used.has(slug)) slug = `${base}-${++count}`
    this.used.set(base, count)
    this.used.set(slug, this.used.get(slug) ?? 0)
    return slug
  }
}

export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-')
}
