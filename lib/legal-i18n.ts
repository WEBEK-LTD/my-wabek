// Legal pages: shared "last updated" date and the texts of the documents that
// are not in lib/legal-content.ts (license, accessibility, /legal index).

/** One date for every legal document and the /legal index. Change it whenever a document changes. */
export const LEGAL_UPDATED = '2026-12-09'

const UPDATED_LABEL: Record<string, string> = { en: 'Last updated', ar: 'آخر تحديث', fr: 'Dernière mise à jour', tr: 'Son güncelleme' }
const DATE_LOCALE: Record<string, string> = { en: 'en-GB', ar: 'ar', fr: 'fr-FR', tr: 'tr-TR' }

/** LEGAL_UPDATED as a long date in the visitor's language, e.g. "9 December 2026". */
export function legalUpdatedDate(lang: string): string {
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE[lang] || 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(LEGAL_UPDATED + 'T00:00:00Z'))
  } catch { return LEGAL_UPDATED }
}

/** "Last updated: 9 December 2026" in the visitor's language. */
export function legalUpdatedLabel(lang: string): string {
  return `${UPDATED_LABEL[lang] || UPDATED_LABEL.en}${lang === 'fr' ? '\u00a0:' : ':'} ${legalUpdatedDate(lang)}`
}

// ─────────────────────────────────────────────────────────────────────────────
// Legal documents shown on /legal/* (text moved out of the pages).
// Every entry has English and Arabic; French and Turkish where the documents
// exist in those languages. A missing language falls back to English, never Arabic.
// ─────────────────────────────────────────────────────────────────────────────

export type LegalText = { en: string; ar: string; fr?: string; tr?: string }
export type LegalList = { en: string[]; ar: string[]; fr?: string[]; tr?: string[] }
export interface LegalDoc { text: Record<string, LegalText>; lists: Record<string, LegalList>; toc?: LegalList }
export type LegalDocId = 'license' | 'accessibility' | 'index'

function pickLang<T>(v: { en: T; ar: T; fr?: T; tr?: T } | undefined, lang: string): T | undefined {
  if (!v) return undefined
  const own = (v as Record<string, T | undefined>)[lang]
  return own !== undefined ? own : v.en
}

/** Text of a legal document in the visitor's language (English fallback). */
export function legalText(doc: LegalDocId, lang: string, key: string): string {
  return pickLang(legalDocs[doc]?.text[key], lang) ?? key
}
/** Bullet list of a legal document in the visitor's language (English fallback). */
export function legalList(doc: LegalDocId, lang: string, key: string): string[] {
  return pickLang(legalDocs[doc]?.lists[key], lang) ?? []
}
/** Original "Table of contents" labels of a document, if it had one. */
export function legalToc(doc: LegalDocId, lang: string): string[] | undefined {
  return pickLang(legalDocs[doc]?.toc, lang)
}

export const legalDocs: Record<LegalDocId, LegalDoc> = {
  license: {
    text: {
      t1: { en: "Software License", ar: "رخصة البرنامج", fr: "Licence du logiciel", tr: "Yazılım Lisansı" },
      t2: { en: "Proprietary Software", ar: "برنامج مملوك", fr: "Logiciel propriétaire", tr: "Tescilli Yazılım" },
      t3: { en: "WABEK is proprietary software owned by WEBEK LTD. Read this license carefully before using the software.", ar: "WABEK برنامج مملوك لـ WEBEK LTD. اقرأ هذه الرخصة بعناية قبل استخدام البرنامج.", fr: "WABEK est un logiciel propriétaire appartenant à WEBEK LTD. Lisez attentivement cette licence avant d'utiliser le logiciel.", tr: "WABEK, WEBEK LTD'ye ait tescilli bir yazılımdır. Yazılımı kullanmadan önce bu lisansı dikkatlice okuyun." },
      t5: { en: "WABEK is entirely owned by", ar: "WABEK مملوكة بالكامل لـ", fr: "WABEK est entièrement détenu par", tr: "WABEK tamamen şuna aittir" },
      t6: { en: "All intellectual, commercial, and legal rights reserved", ar: "جميع الحقوق الفكرية والتجارية والقانونية محفوظة", fr: "Tous les droits intellectuels, commerciaux et juridiques réservés", tr: "Tüm fikri, ticari ve yasal haklar saklıdır" },
      t7: { en: "1. Grant of License", ar: "١. منح الرخصة", fr: "1. Octroi de licence", tr: "1. Lisans Verilmesi" },
      t8: { en: "Subject to your active subscription, WEBEK LTD grants you a license that is:", ar: "وفقاً لاشتراكك النشط، تمنحك WEBEK LTD رخصة:", fr: "Sous réserve de votre abonnement actif, WEBEK LTD vous accorde une licence qui est :", tr: "Aktif aboneliğinize tabi olarak WEBEK LTD size şu lisansı verir:" },
      t9: { en: "2. Restrictions", ar: "٢. القيود الصريحة", fr: "2. Restrictions explicites", tr: "2. Kısıtlamalar" },
      t10: { en: "The following are expressly prohibited without prior written permission from WEBEK LTD:", ar: "يُحظر صراحةً ما يلي دون إذن خطي مسبق من WEBEK LTD:", fr: "Les actions suivantes sont expressément interdites sans autorisation écrite préalable de WEBEK LTD :", tr: "Aşağıdakiler WEBEK LTD'den önceden yazılı izin olmaksızın açıkça yasaktır:" },
      t11: { en: "Violating these restrictions exposes you to legal liability and may result in legal action by WEBEK LTD.", ar: "انتهاك هذه القيود يعرضك للمساءلة القانونية وقد يؤدي إلى إجراءات قانونية من WEBEK LTD.", fr: "La violation de ces restrictions vous expose à des poursuites judiciaires par WEBEK LTD.", tr: "Bu kısıtlamaların ihlali WEBEK LTD tarafından yasal işlem başlatılmasına yol açabilir." },
      t12: { en: "3. Intellectual Property", ar: "٣. الملكية الفكرية", fr: "3. Propriété intellectuelle", tr: "3. Fikri Mülkiyet" },
      t13: { en: "All intellectual property rights in WABEK are entirely owned by WEBEK LTD, including:", ar: "جميع حقوق الملكية الفكرية في WABEK مملوكة بالكامل لـ WEBEK LTD، وتشمل:", fr: "Tous les droits de propriété intellectuelle sur WABEK appartiennent entièrement à WEBEK LTD, notamment :", tr: "WABEK'deki tüm fikri mülkiyet hakları WEBEK LTD'ye tamamen aittir:" },
      t14: { en: "4. User Data", ar: "٤. بيانات المستخدم", fr: "4. Données utilisateur", tr: "4. Kullanıcı Verileri" },
      t15: { en: "The data you create and import into WABEK belongs to you. You grant us a limited license to process this data solely to provide the service. You can export your data at any time. Upon account termination, your data is deleted within 30 days.", ar: "البيانات التي تنشئها وتستوردها في WABEK تخصك أنت. تمنحنا رخصة محدودة لمعالجة هذه البيانات لغرض تقديم الخدمة فقط. يمكنك تصدير بياناتك في أي وقت. عند إنهاء الحساب، تُحذف بياناتك خلال 30 يوماً.", fr: "Les données que vous créez dans WABEK vous appartiennent. Vous nous accordez une licence limitée pour les traiter dans le seul but de fournir le service. Exportez vos données à tout moment. Elles sont supprimées dans les 30 jours suivant la résiliation.", tr: "WABEK'e aktardığınız veriler size aittir. Yalnızca hizmet sunmak için bu verileri işlememiz için sınırlı lisans verirsiniz. Verilerinizi istediğiniz zaman dışa aktarabilirsiniz. Hesap feshinde 30 gün içinde silinir." },
      t16: { en: "5. Reseller Program", ar: "٥. برنامج الموزعين", fr: "5. Programme revendeurs", tr: "5. Bayi Programı" },
      t17: { en: "Organizations wishing to resell WABEK or offer it under their own brand (White Label) can apply for an official reseller license. Contact:", ar: "المؤسسات الراغبة في إعادة بيع WABEK أو تقديمه تحت علامتها (White Label) يمكنها التقدم لرخصة موزع. تواصل مع:", fr: "Les organisations souhaitant revendre WABEK sous leur marque peuvent demander une licence revendeur. Contactez :", tr: "WABEK'i kendi markası altında yeniden satmak isteyen kuruluşlar bayi lisansı başvurusunda bulunabilir. İletişim:" },
      t18: { en: "Resellers get: custom domain and logo, independent pricing, unified dashboard, direct support from WEBEK LTD, and early access to new features.", ar: "يحصل الموزعون على: نطاق وشعار مخصص، تسعير مستقل، لوحة تحكم موحدة، دعم مباشر من WEBEK LTD، ووصول مبكر للميزات.", fr: "Les revendeurs bénéficient : domaine et logo personnalisés, tarification indépendante, tableau de bord unifié, support direct WEBEK LTD, et accès anticipé aux nouvelles fonctionnalités.", tr: "Bayiler şunlara sahip olur: özel domain ve logo, bağımsız fiyatlandırma, birleşik panel, WEBEK LTD'den doğrudan destek ve yeni özelliklere erken erişim." },
      t19: { en: "6. License Termination", ar: "٦. إنهاء الرخصة", fr: "6. Résiliation de la licence", tr: "6. Lisans Feshi" },
      t20: { en: "This license terminates automatically and immediately if:", ar: "تنتهي هذه الرخصة تلقائياً وفوراً إذا:", fr: "Cette licence se termine automatiquement et immédiatement si :", tr: "Bu lisans otomatik olarak ve derhal sona erer:" },
      t21: { en: "Proprietary software. All rights reserved.", ar: "برنامج مملوك. جميع الحقوق محفوظة.", fr: "Logiciel propriétaire. Tous droits réservés.", tr: "Tescilli yazılım. Tüm haklar saklıdır." },
      t22: { en: "Unauthorized use is prohibited and subject to legal prosecution.", ar: "الاستخدام غير المصرح به محظور ويخضع للملاحقة القانونية.", fr: "Toute utilisation non autorisée est interdite et passible de poursuites judiciaires.", tr: "Yetkisiz kullanım yasaktır ve yasal kovuşturmaya konu olabilir." },
    },
    lists: {
      l1: {
        en: ["Limited: restricted to what is expressly permitted", "Non-exclusive: similar licenses may be granted to others", "Non-transferable: you cannot transfer it to a third party", "Revocable: terminated upon violation of the Terms", "Personal: for your internal business use only"],
        ar: ["محدودة: تقتصر على ما هو مسموح به صراحةً", "غير حصرية: يمكن منح رخص مماثلة لآخرين", "غير قابلة للتحويل: لا يمكنك نقلها", "قابلة للإلغاء: تنتهي عند انتهاك الشروط", "شخصية: للاستخدام الداخلي لعملك فقط"],
        fr: ["Limitée : restreinte à ce qui est expressément autorisé", "Non exclusive : des licences similaires peuvent être accordées à d'autres", "Non transférable : vous ne pouvez pas la transférer", "Révocable : annulée en cas de violation", "Personnelle : pour votre usage interne uniquement"],
        tr: ["Sınırlı: Açıkça izin verilenlerle kısıtlı", "Münhasır olmayan: Benzer lisanslar başkalarına da verilebilir", "Devredilemez: Üçüncü tarafa devredemezsiniz", "İptal edilebilir: Şart ihlalinde iptal edilir", "Kişisel: Yalnızca dahili iş kullanımı için"],
      },
      l2: {
        en: ["Copying, distributing, or transmitting the software", "Reverse engineering or attempting to extract the source code", "Creating derivative products or services", "Selling or reselling the software", "Removing or modifying any proprietary notices", "Using the software to build a direct competing product", "Directly accessing databases bypassing the official API"],
        ar: ["نسخ البرنامج أو توزيعه أو نقله", "الهندسة العكسية أو محاولة استخراج الكود المصدري", "إنشاء منتجات أو خدمات مشتقة", "بيع أو إعادة بيع البرنامج", "إزالة أو تعديل أي علامات ملكية أو حقوق نشر", "استخدام البرنامج لبناء منتج منافس مباشر", "الوصول المباشر لقواعد البيانات متجاوزاً API الرسمي"],
        fr: ["Copier, distribuer ou transmettre le logiciel", "Procéder à une ingénierie inverse ou tenter d'extraire le code source", "Créer des produits ou services dérivés", "Vendre ou revendre le logiciel", "Supprimer ou modifier les mentions de propriété", "Utiliser le logiciel pour créer un produit concurrent", "Accéder directement aux bases de données en contournant l'API officielle"],
        tr: ["Yazılımı kopyalamak, dağıtmak veya iletmek", "Tersine mühendislik uygulamak veya kaynak kodu çıkarmak", "Türev ürünler veya hizmetler oluşturmak", "Yazılımı satmak veya yeniden satmak", "Mülkiyet bildirimlerini kaldırmak veya değiştirmek", "Rakip ürün oluşturmak için yazılımı kullanmak", "Resmi API'yi atlatarak veritabanlarına doğrudan erişmek"],
      },
      l3: {
        en: ["Source code, databases, and algorithms", "Design, interface, and visual experience", "Documentation, guides, and educational content", "Trademarks, logos, and product names", "Trade secrets and proprietary know-how"],
        ar: ["الكود المصدري وقواعد البيانات والخوارزميات", "التصميم والواجهة والتجربة البصرية", "الوثائق والأدلة والمحتوى التعليمي", "العلامات التجارية والشعارات وأسماء المنتجات", "الأسرار التجارية والمعرفة الخاصة"],
        fr: ["Code source, bases de données et algorithmes", "Design, interface et expérience visuelle", "Documentation, guides et contenu éducatif", "Marques déposées, logos et noms de produits", "Secrets commerciaux et savoir-faire propriétaire"],
        tr: ["Kaynak kodu, veritabanları ve algoritmalar", "Tasarım, arayüz ve görsel deneyim", "Belgeler, kılavuzlar ve eğitim içeriği", "Ticari markalar, logolar ve ürün adları", "Ticari sırlar ve tescilli bilgi birikimi"],
      },
      l4: {
        en: ["Your subscription expires or is cancelled without renewal", "Violation of any of the restrictions mentioned", "Termination of your account for violating Terms of Service", "Transfer of your company ownership to a third party"],
        ar: ["انتهاء أو إلغاء اشتراكك دون تجديد", "انتهاك أي من القيود المذكورة", "إنهاء حسابك بسبب انتهاك شروط الخدمة", "انتقال ملكية شركتك لطرف ثالث"],
        fr: ["Votre abonnement expire ou est annulé sans renouvellement", "Violation de l'une des restrictions", "Résiliation de votre compte pour violation des conditions", "Transfert de propriété de votre entreprise à un tiers"],
        tr: ["Aboneliğiniz yenilenmeden sona erer veya iptal edilir", "Kısıtlamalardan herhangi birinin ihlali", "Şart ihlali nedeniyle hesabınızın feshi", "Şirket mülkiyetinin üçüncü tarafa devri"],
      },
    },
  },
  accessibility: {
    text: {
      head_title: { en: "Accessibility Statement — {brand}", ar: "بيان إمكانية الوصول — {brand}", fr: "Déclaration d'accessibilité — {brand}", tr: "Erişilebilirlik Bildirimi — {brand}" },
      title: { en: "Accessibility Statement", ar: "بيان إمكانية الوصول", fr: "Déclaration d'accessibilité", tr: "Erişilebilirlik Bildirimi" },
      s1_h: { en: "Our Commitment", ar: "التزامنا", fr: "Notre engagement", tr: "Taahhüdümüz" },
      s1_p: { en: "{brand} is committed to ensuring digital accessibility for people with disabilities. We continually improve the user experience for everyone and apply relevant accessibility standards.", ar: "تلتزم {brand} بضمان إمكانية الوصول الرقمي للأشخاص ذوي الإعاقة، ونعمل باستمرار على تحسين تجربة الاستخدام للجميع وتطبيق معايير إمكانية الوصول ذات الصلة.", fr: "{brand} s'engage à garantir l'accessibilité numérique pour les personnes en situation de handicap. Nous améliorons continuellement l'expérience de tous et appliquons les normes d'accessibilité pertinentes.", tr: "{brand}, engelli kişiler için dijital erişilebilirliği sağlamayı taahhüt eder. Herkes için kullanıcı deneyimini sürekli iyileştirir ve ilgili erişilebilirlik standartlarını uygularız." },
      s2_h: { en: "Conformance Status", ar: "حالة المطابقة", fr: "État de conformité", tr: "Uygunluk durumu" },
      s2_p1_a: { en: "We aim to conform to the ", ar: "نسعى إلى مطابقة ", fr: "Nous visons la conformité aux ", tr: "Şu yönergelere uymayı hedefliyoruz: " },
      s2_p1_b: { en: "Web Content Accessibility Guidelines (WCAG) 2.1", ar: "إرشادات إمكانية الوصول إلى محتوى الويب (WCAG) 2.1", fr: "Règles pour l'accessibilité des contenus Web (WCAG) 2.1", tr: "Web İçeriği Erişilebilirlik Yönergeleri (WCAG) 2.1" },
      s2_p1_c: { en: " at Level AA. These guidelines define requirements for designers and developers to improve accessibility for people with disabilities.", ar: " على المستوى AA، وهي إرشادات تحدّد متطلبات يلتزم بها المصممون والمطوّرون لتحسين إمكانية الوصول للأشخاص ذوي الإعاقة.", fr: " au niveau AA. Ces règles définissent les exigences que les concepteurs et développeurs suivent pour améliorer l'accessibilité pour les personnes en situation de handicap.", tr: ", AA düzeyi. Bu yönergeler, tasarımcıların ve geliştiricilerin engelli kişiler için erişilebilirliği artırmak üzere uyduğu gereksinimleri tanımlar." },
      s2_p2: { en: "Our current implementation includes:", ar: "يتضمن تطبيقنا الحالي ما يلي:", fr: "Notre mise en œuvre actuelle comprend :", tr: "Mevcut uygulamamız şunları içerir:" },
      s3_h: { en: "Known Limitations", ar: "القيود المعروفة", fr: "Limites connues", tr: "Bilinen sınırlamalar" },
      s3_p: { en: "We are aware of the following areas currently being improved:", ar: "ندرك وجود الجوانب التالية التي نعمل حاليًا على تحسينها:", fr: "Nous travaillons actuellement à améliorer les points suivants :", tr: "Şu anda iyileştirmekte olduğumuz alanlar:" },
      s4_h: { en: "Technical Specifications", ar: "المواصفات التقنية", fr: "Spécifications techniques", tr: "Teknik özellikler" },
      s4_p: { en: "Accessibility relies on the following technologies:", ar: "تعتمد إمكانية الوصول على التقنيات التالية:", fr: "L'accessibilité repose sur les technologies suivantes :", tr: "Erişilebilirlik şu teknolojilere dayanır:" },
      s5_h: { en: "Assistive Technology Compatibility", ar: "التوافق مع التقنيات المساعدة", fr: "Compatibilité avec les technologies d'assistance", tr: "Yardımcı teknolojilerle uyumluluk" },
      s5_p: { en: "The platform is designed to be compatible with:", ar: "صُمّمت المنصة لتكون متوافقة مع:", fr: "La plateforme est conçue pour être compatible avec :", tr: "Platform şunlarla uyumlu olacak şekilde tasarlanmıştır:" },
      s6_h: { en: "Feedback & Contact", ar: "الملاحظات والتواصل", fr: "Retours et contact", tr: "Geri bildirim ve iletişim" },
      s6_p1: { en: "We welcome feedback on the accessibility of {brand}. If you encounter barriers or have suggestions for improvement, please contact us:", ar: "نرحّب بملاحظاتكم حول إمكانية الوصول إلى {brand}. إذا واجهتم أي عوائق أو كانت لديكم اقتراحات للتحسين، فيُرجى التواصل معنا:", fr: "Vos retours sur l'accessibilité de {brand} sont les bienvenus. Si vous rencontrez un obstacle ou avez des suggestions d'amélioration, contactez-nous :", tr: "{brand} erişilebilirliğine ilişkin geri bildirimlerinizi bekliyoruz. Bir engelle karşılaşırsanız veya iyileştirme önerileriniz varsa bize ulaşın:" },
      s6_email_l: { en: "Email:", ar: "البريد الإلكتروني:", fr: "E-mail :", tr: "E-posta:" },
      s6_time_l: { en: "Response time:", ar: "مدة الرد:", fr: "Délai de réponse :", tr: "Yanıt süresi:" },
      s6_time: { en: "We aim to respond within 3 business days", ar: "نسعى إلى الرد خلال 3 أيام عمل", fr: "Nous visons une réponse sous 3 jours ouvrés", tr: "3 iş günü içinde yanıt vermeyi hedefliyoruz" },
      s6_p2: { en: "We take accessibility feedback seriously and will work to resolve any issues reported.", ar: "نأخذ ملاحظات إمكانية الوصول بجدية، وسنعمل على حل أي مشكلة يُبلَّغ عنها.", fr: "Nous prenons les retours sur l'accessibilité au sérieux et travaillerons à résoudre tout problème signalé.", tr: "Erişilebilirlik geri bildirimlerini ciddiye alır ve bildirilen her sorunu çözmek için çalışırız." },
      s7_h: { en: "Formal Complaints", ar: "الشكاوى الرسمية", fr: "Réclamations officielles", tr: "Resmî şikâyetler" },
      s7_p: { en: "If you are not satisfied with our response, you may contact the relevant national accessibility authority or equality body in your country.", ar: "إذا لم تكن راضيًا عن ردّنا، فيمكنك التواصل مع الجهة الوطنية المختصة بإمكانية الوصول أو هيئة المساواة في بلدك.", fr: "Si notre réponse ne vous satisfait pas, vous pouvez contacter l'autorité nationale compétente en matière d'accessibilité ou l'organisme pour l'égalité de votre pays.", tr: "Yanıtımızdan memnun kalmazsanız ülkenizdeki ilgili ulusal erişilebilirlik kurumuna veya eşitlik kuruluşuna başvurabilirsiniz." },
    },
    lists: {
      s2: {
        en: ["Sufficient color contrast ratios throughout the interface", "Keyboard navigation support for all interactive elements", "Descriptive labels for form inputs and buttons", "Responsive design supporting zoom up to 400%", "Screen reader compatible markup (ARIA labels where applicable)", "Focus indicators on interactive elements", "Consistent navigation across pages"],
        ar: ["نسب تباين ألوان كافية في جميع أنحاء الواجهة", "دعم التنقل بلوحة المفاتيح لجميع العناصر التفاعلية", "تسميات وصفية لحقول النماذج والأزرار", "تصميم متجاوب يدعم التكبير حتى 400%", "ترميز متوافق مع قارئات الشاشة (تسميات ARIA حيثما ينطبق ذلك)", "مؤشرات تركيز على العناصر التفاعلية", "تنقل متسق عبر الصفحات"],
        fr: ["Contrastes de couleurs suffisants dans toute l'interface", "Navigation au clavier pour tous les éléments interactifs", "Libellés descriptifs pour les champs de formulaire et les boutons", "Design adaptatif prenant en charge un zoom jusqu'à 400 %", "Balisage compatible avec les lecteurs d'écran (libellés ARIA le cas échéant)", "Indicateurs de focus sur les éléments interactifs", "Navigation cohérente d'une page à l'autre"],
        tr: ["Arayüz genelinde yeterli renk kontrastı", "Tüm etkileşimli öğeler için klavyeyle gezinme desteği", "Form alanları ve düğmeler için açıklayıcı etiketler", "%400'e kadar yakınlaştırmayı destekleyen duyarlı tasarım", "Ekran okuyucularla uyumlu işaretleme (uygun yerlerde ARIA etiketleri)", "Etkileşimli öğelerde odak göstergeleri", "Sayfalar arasında tutarlı gezinme"],
      },
      s3: {
        en: ["The visual chatbot flow builder (drag-and-drop canvas) may have limited keyboard accessibility — a text-based alternative is in development", "Some data visualizations (charts) may not have full screen reader support — tabular data alternatives are planned", "Rich text campaign editor accessibility is being enhanced"],
        ar: ["قد تكون إمكانية الوصول بلوحة المفاتيح محدودة في منشئ تدفقات روبوت المحادثة المرئي (لوحة السحب والإفلات)، ويجري تطوير بديل نصي", "قد لا تحظى بعض التمثيلات المرئية للبيانات (الرسوم البيانية) بدعم كامل من قارئات الشاشة، ونخطط لتوفير بدائل في صورة جداول", "يجري تحسين إمكانية الوصول في محرر النصوص المنسّقة للحملات"],
        fr: ["Le constructeur visuel de flux de chatbot (canevas glisser-déposer) peut offrir une accessibilité au clavier limitée — une alternative textuelle est en cours de développement", "Certaines visualisations de données (graphiques) peuvent ne pas être entièrement prises en charge par les lecteurs d'écran — des alternatives sous forme de tableaux sont prévues", "L'accessibilité de l'éditeur de texte enrichi des campagnes est en cours d'amélioration"],
        tr: ["Görsel sohbet botu akış oluşturucusunun (sürükle-bırak tuval) klavye erişilebilirliği sınırlı olabilir — metin tabanlı bir alternatif geliştiriliyor", "Bazı veri görselleştirmeleri (grafikler) ekran okuyucular tarafından tam desteklenmeyebilir — tablo biçiminde alternatifler planlanıyor", "Kampanya zengin metin düzenleyicisinin erişilebilirliği iyileştiriliyor"],
      },
      s4: {
        en: ["HTML5 semantic markup", "CSS (with high contrast support)", "JavaScript (progressive enhancement where possible)", "WAI-ARIA roles and properties"],
        ar: ["ترميز HTML5 الدلالي", "CSS (مع دعم التباين العالي)", "JavaScript (مع التحسين التدريجي حيثما أمكن)", "أدوار وخصائص WAI-ARIA"],
        fr: ["Balisage sémantique HTML5", "CSS (avec prise en charge du contraste élevé)", "JavaScript (amélioration progressive lorsque c'est possible)", "Rôles et propriétés WAI-ARIA"],
        tr: ["HTML5 anlamsal işaretleme", "CSS (yüksek kontrast desteğiyle)", "JavaScript (mümkün olduğunda aşamalı geliştirme)", "WAI-ARIA rolleri ve özellikleri"],
      },
      s5: {
        en: ["Screen readers (NVDA, JAWS, VoiceOver)", "Browser zoom and text scaling", "Keyboard-only navigation", "High contrast browser modes", "Speech recognition software"],
        ar: ["قارئات الشاشة (NVDA وJAWS وVoiceOver)", "تكبير المتصفح وتغيير حجم النص", "التنقل باستخدام لوحة المفاتيح فقط", "أوضاع التباين العالي في المتصفحات", "برامج التعرّف على الكلام"],
        fr: ["Lecteurs d'écran (NVDA, JAWS, VoiceOver)", "Zoom du navigateur et agrandissement du texte", "Navigation au clavier uniquement", "Modes de contraste élevé des navigateurs", "Logiciels de reconnaissance vocale"],
        tr: ["Ekran okuyucular (NVDA, JAWS, VoiceOver)", "Tarayıcı yakınlaştırma ve metin ölçekleme", "Yalnızca klavyeyle gezinme", "Tarayıcıların yüksek kontrast modları", "Konuşma tanıma yazılımları"],
      },
    },
  },
  index: {
    text: {
      title: { en: "Legal", ar: "الوثائق القانونية", fr: "Légal", tr: "Yasal" },
      subtitle: { en: "Our legal documents, policies, and agreements. We believe in full transparency.", ar: "وثائقنا القانونية وسياساتنا واتفاقياتنا. نؤمن بالشفافية الكاملة.", fr: "Nos documents juridiques, politiques et accords. Nous croyons en la transparence totale.", tr: "Hukuki belgelerimiz, politikalarımız ve anlaşmalarımız. Tam şeffaflığa inanıyoruz." },
      updated: { en: "Last updated", ar: "آخر تحديث", fr: "Dernière mise à jour", tr: "Son güncelleme" },
      read_doc: { en: "Read document", ar: "قراءة الوثيقة", fr: "Lire le document", tr: "Belgeyi oku" },
      company: { en: "WEBEK LTD · Company No. 16326894 · 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, United Kingdom", ar: "WEBEK LTD · رقم الشركة: 16326894 · 71-75 شيلتون ستريت، كوفنت غاردن، لندن، WC2H 9JQ، المملكة المتحدة", fr: "WEBEK LTD · Numéro d'entreprise: 16326894 · 71-75 Shelton Street, Covent Garden, Londres, WC2H 9JQ, Royaume-Uni", tr: "WEBEK LTD · Şirket No: 16326894 · 71-75 Shelton Street, Covent Garden, Londra, WC2H 9JQ, Birleşik Krallık" },
      questions: { en: "Questions about our legal documents?", ar: "أسئلة حول وثائقنا القانونية؟", fr: "Des questions sur nos documents juridiques ?", tr: "Hukuki belgelerimiz hakkında sorularınız mı var?" },
      contact_us: { en: "Contact us at", ar: "تواصل معنا على", fr: "Contactez-nous à", tr: "Bize ulaşın" },
      doc1_title: { en: "Privacy Policy", ar: "سياسة الخصوصية", fr: "Politique de confidentialité", tr: "Gizlilik Politikası" },
      doc1_desc: { en: "How we collect, use, store, and protect your personal data. Your privacy matters to us.", ar: "كيف نجمع بياناتك الشخصية ونستخدمها ونخزنها ونحميها. خصوصيتك تهمنا.", fr: "Comment nous collectons, utilisons, stockons et protégeons vos données personnelles.", tr: "Kişisel verilerinizi nasıl topladığımızı, kullandığımızı ve koruduğumuzu açıklar." },
      doc2_title: { en: "Terms of Service", ar: "شروط الخدمة", fr: "Conditions d'utilisation", tr: "Hizmet Şartları" },
      doc2_desc: { en: "The rules and agreements that govern your use of WABEK services. Please read carefully.", ar: "القواعد والاتفاقيات التي تحكم استخدامك لخدمات WABEK. يرجى القراءة بعناية.", fr: "Les règles et accords qui régissent votre utilisation des services WABEK.", tr: "WABEK hizmetlerinin kullanımını yöneten kurallar ve anlaşmalar." },
      doc3_title: { en: "Refund Policy", ar: "سياسة الاسترداد", fr: "Politique de remboursement", tr: "İade Politikası" },
      doc3_desc: { en: "How cancellations and refunds work for plans bought on the website and in the iOS app.", ar: "كيف يتم الإلغاء والاسترداد للباقات المشتراة من الموقع ومن تطبيق iOS.", fr: "Comment fonctionnent l'annulation et le remboursement des formules achetées sur le site et dans l'application iOS.", tr: "Web sitesinden ve iOS uygulamasından satın alınan planlarda iptal ve iadenin nasıl işlediği." },
      doc4_title: { en: "Software License", ar: "رخصة البرنامج", fr: "Licence du logiciel", tr: "Yazılım Lisansı" },
      doc4_desc: { en: "The proprietary software license that governs the use of WABEK platform and its source code.", ar: "رخصة البرنامج المملوك التي تحكم استخدام منصة WABEK وشيفرتها المصدرية.", fr: "La licence logicielle propriétaire qui régit l'utilisation de la plateforme WABEK.", tr: "WABEK platformunun ve kaynak kodunun kullanımını yöneten tescilli yazılım lisansı." },
      doc5_title: { en: "Accessibility Statement", ar: "بيان إمكانية الوصول", fr: "Déclaration d'accessibilité", tr: "Erişilebilirlik Bildirimi" },
      doc5_desc: { en: "Our commitment to making WABEK accessible to all users, regardless of ability or disability.", ar: "التزامنا بجعل WABEK في متناول جميع المستخدمين، بغض النظر عن قدراتهم.", fr: "Notre engagement à rendre WABEK accessible à tous les utilisateurs.", tr: "WABEK'i tüm kullanıcılar için erişilebilir kılma taahhüdümüz." },
    },
    lists: {
    },
  },
}
