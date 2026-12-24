/**
 * Blog data for server rendering. The articles (every language) weigh over
 * 200 KB: only this module and the sitemap/SEO Doctor load them, and a page
 * receives just the article it shows, in the language it is rendered in.
 */
import { posts, type BlogPost } from './blog-posts'
import { getPostContent, isFullTranslation, readMinutes } from './blog-translations'
import { SEO_LANGS, type SeoLang } from './seo/config'

/** A post without its text: what cards, lists and the article header need. */
export interface BlogPostMeta extends Pick<BlogPost, 'slug' | 'title' | 'excerpt' | 'date'> {
  image: string | null
  /** Reading time of the text shown in each language (a translated summary is much shorter). */
  minutes: Record<SeoLang, number>
}

export interface BlogArticle {
  /** Language this text was loaded for. */
  lang: SeoLang
  html: string
  /** False when the English original is shown because there is no translation. */
  translated: boolean
}

export interface BlogListProps { posts: BlogPostMeta[] }
export interface BlogPostProps extends BlogListProps {
  slug: string
  article: BlogArticle
  /** Languages with the full article; the other translations are summaries. */
  fullLangs: SeoLang[]
}

export const findPost = (slug: unknown): BlogPost | undefined => posts.find(p => p.slug === slug)

export function blogArticle(post: BlogPost, lang: SeoLang): BlogArticle {
  const translated = getPostContent(post.slug, lang)
  return { lang, html: translated || post.content, translated: !!translated }
}

/** Every post in the order of lib/blog-posts.ts (the title keys go by position). */
export function blogListProps(): BlogListProps {
  return {
    posts: posts.map(p => ({
      slug: p.slug, title: p.title, excerpt: p.excerpt, date: p.date, image: p.image || null,
      minutes: Object.fromEntries(SEO_LANGS.map(l => [l, readMinutes(blogArticle(p, l).html)])) as Record<SeoLang, number>,
    })),
  }
}

export function blogPostProps(post: BlogPost, lang: SeoLang): BlogPostProps {
  return {
    ...blogListProps(),
    slug: post.slug,
    article: blogArticle(post, lang),
    fullLangs: SEO_LANGS.filter(l => isFullTranslation(post.slug, l, post.content)),
  }
}
