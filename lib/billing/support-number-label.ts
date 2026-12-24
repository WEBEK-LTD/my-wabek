// How a support number is shown to a customer: its country in their language and
// the digits in groups. Only countries where WABEK is likely to have a support
// line are named; any other number is shown without a country.
const COUNTRIES: [prefix: string, region: string, groups: number[]][] = [
  ['971', 'AE', [2, 3, 4]], ['966', 'SA', [2, 3, 4]], ['965', 'KW', [4, 4]], ['974', 'QA', [4, 4]],
  ['973', 'BH', [4, 4]], ['968', 'OM', [4, 4]], ['962', 'JO', [1, 4, 4]], ['212', 'MA', [3, 3, 3]],
  ['20', 'EG', [3, 3, 4]], ['44', 'GB', [4, 6]], ['90', 'TR', [3, 3, 2, 2]], ['33', 'FR', [1, 2, 2, 2, 2]],
]

export function supportNumberLabel(digits: string, lang: string): { country: string; shown: string } {
  const hit = COUNTRIES.find(([p, , g]) => digits.startsWith(p) && digits.length === p.length + g.reduce((a, b) => a + b, 0))
  if (!hit) return { country: '', shown: `+${digits}` }
  const [prefix, region, groups] = hit
  let at = prefix.length
  const shown = [`+${prefix}`, ...groups.map(n => digits.slice(at, (at += n)))].join(' ')
  let country = ''
  try { country = new Intl.DisplayNames([lang], { type: 'region' }).of(region) || '' } catch { /* an old browser: the number alone */ }
  return { country, shown }
}
