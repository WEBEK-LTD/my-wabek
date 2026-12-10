import { useMemo } from 'react'
import { cn } from '@/components/ui'
import { renderKbMarkdown } from '@/lib/crm-support/kb-markdown'
import styles from './KbProse.module.css'

/** Sanitised Markdown body of a knowledge base article. */
export function KbArticleBody({ markdown, className, dir }: { markdown: string; className?: string; dir?: 'rtl' | 'ltr' | 'auto' }) {
  const html = useMemo(() => renderKbMarkdown(markdown), [markdown])
  // html comes from rehype-sanitize (no raw HTML, safe protocols only).
  return <div dir={dir} className={cn(styles.prose, className)} dangerouslySetInnerHTML={{ __html: html }} />
}

export default KbArticleBody
