/**
 * Words of a page in any of the site's languages (pure). `\W` only knows Latin
 * letters without accents: it dropped every Arabic word and cut "réponse" in two.
 */
const STOP = new Set((
  'the and but for with from was are were been being have has had does did will would could should may might shall can that this these those its you she they your his her our their what which who when where how not yes all any some more most other than then into about over also just one use via per '
  + 'les des une est sont pour dans avec sur par pas plus que qui aux ces ses son vos nos votre notre vous nous elle ils leur leurs tout tous toute toutes comme mais sans être avoir fait cette entre chez dès '
  + 'bir ile için veya gibi daha çok kadar olan olarak her hem değil var yok ise ama ancak sizin bizim onun şu göre sonra önce tüm '
  + 'من في على إلى الى عن مع هذا هذه ذلك تلك التي الذي الذين كل أو او أن ان إن لا ما لم لن هو هي هم كما بعد قبل عند حتى قد ثم أي اي بين غير لك لكل منذ كان كانت يمكن دون'
).split(' '))
const ARABIC = /[\u0600-\u06ff]/

/** Lower-case words: letters and digits of any script, short ones and stop words left out. */
export function contentWords(text: string): string[] {
  return (text || '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)
    // Arabic words are written without short vowels, so three letters are already a word.
    .filter(w => w.length > (ARABIC.test(w) ? 2 : 3) && !/^\p{N}+$/u.test(w) && !STOP.has(w))
}

/** Share of each of the most used words, in percent. */
export function keywordDensity(text: string, topN = 20): Record<string, number> {
  const words = contentWords(text)
  const freq = new Map<string, number>()
  for (const w of words) freq.set(w, (freq.get(w) || 0) + 1)
  return Object.fromEntries(Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, topN)
    .map(([w, n]) => [w, parseFloat((n / words.length * 100).toFixed(2))]))
}

/** On every page of this site, so they say nothing about a page's subject. */
const EVERYWHERE = new Set(['whatsapp', 'واتساب', 'wabek', 'blog', 'مدونة', 'المدونة', 'business', 'page', 'pages'])
const bare = (w: string) => (ARABIC.test(w) && w.length > 4 ? w.replace(/^(?:وال|بال|لل|ال)/, '') : w)

/** The words that name a page's subject, from its names and keywords in every language. */
export function topicWords(texts: string[]): Set<string> {
  return new Set(texts.flatMap(contentWords).filter(w => !EVERYWHERE.has(w)).map(bare))
}

/** True when one of a page's most used words is about the other page's subject. */
export const mentionsTopic = (keywords: string[], topic: Set<string>) => keywords.some(k => !EVERYWHERE.has(k) && topic.has(bare(k)))
