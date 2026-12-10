// Knowledge base Markdown → sanitised HTML (browser and server). Raw HTML in
// the Markdown is not rendered; links and images keep http(s)/mailto/tel only.
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'

const schema = {
  ...defaultSchema,
  clobberPrefix: 'kb-',
  protocols: { ...defaultSchema.protocols, href: ['http', 'https', 'mailto', 'tel'], src: ['https'] },
}

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeSanitize, schema)
  .use(rehypeStringify)

export function renderKbMarkdown(md: string): string {
  try {
    return String(processor.processSync(md || ''))
  } catch {
    return ''
  }
}
