export type KbLang = 'en' | 'ar' | 'fr' | 'tr'
export const KB_LANGS: KbLang[] = ['en', 'ar', 'fr', 'tr']

export interface KbCategory { id: string; name: string; sort_order: number }

export interface KbArticle {
  id: string
  title: string
  slug: string
  body: string
  language: KbLang
  tags: string[]
  status: 'draft' | 'published'
  is_public: boolean
  use_for_ai: boolean
  views: number
  ai_uses: number
  category_id: string | null
  created_at: string
  updated_at: string
}

export interface KbListResponse { articles: KbArticle[]; categories: KbCategory[]; limit: number; count: number }

export interface KbSettings {
  kb_ai_enabled: boolean
  kb_public_enabled: boolean
  kb_public_slug: string | null
  kb_public_title: string | null
  public_url: string | null
}

export const langDir = (l: string | null | undefined): 'rtl' | 'ltr' => (l === 'ar' ? 'rtl' : 'ltr')
