// Turkish legal documents (see lib/legal-content.ts).
import type { LegalContent } from './legal-content'

const APPLE_EULA = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/'
const COMPANY = 'WEBEK LTD, 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, Birleşik Krallık (şirket no. 16326894)'

export const privacyTr: LegalContent = {
  title: 'Gizlilik Politikası',
  eyebrow: 'Yasal belge',
  intro: 'WABEK’i (web sitesi, panel, API ve mobil uygulamalar) kullandığınızda WEBEK LTD’nin kişisel verileri nasıl topladığı, kullandığı, paylaştığı ve koruduğu.',
  rights: 'Tüm hakları saklıdır.',
  sections: [
    { h: 'Biz kimiz', blocks: [
      { p: 'WABEK, İngiltere ve Galler’de kayıtlı **WEBEK LTD** (şirket no. 16326894), 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, Birleşik Krallık tarafından işletilir ("biz").' },
      { p: 'Müşterimiz olarak kişisel verilerinizin (hesabınız, faturalandırmanız, kullanımınız) **veri sorumlusu** biziz. WABEK üzerinden yönettiğiniz kişiler, mesajlar ve diğer içerikler için veri sorumlusu sizsiniz; bunları sizin adınıza ve talimatlarınıza göre işleriz.' },
      { p: 'Sorular ve talepler: **privacy@waabek.com**.' },
    ] },
    { h: 'Topladığımız bilgiler', blocks: [
      { h3: 'Hesap bilgileri' },
      { ul: [
        'Adınız ve e-posta adresiniz; eklerseniz şirket adınız, diliniz ve saat diliminiz.',
        'Şifreniz; yalnızca tek yönlü bir hash (bcrypt) olarak saklanır. Şifrenizi hiçbir zaman göremeyiz.',
        'Eklerseniz WhatsApp numaranız (giriş kodları almak için).',
      ] },
      { h3: 'Google, Facebook veya GitHub ile giriş' },
      { p: 'Bu sağlayıcılardan biriyle giriş yaparsanız giriş Supabase Auth üzerinden yapılır ve adınızı, e-posta adresinizi (sağlayıcının doğruladığı şekliyle) ve profil fotoğrafı bağlantınızı alırız. Sağlayıcıdaki şifrenizi veya o hesabın geri kalanına erişimi almayız.' },
      { h3: 'Güvenlik ve kullanım verileri' },
      { ul: [
        'IP adresi, tarayıcı ve cihaz türü, giriş zamanları ve giriş yöntemi.',
        '30 gün boyunca güvenmeyi seçtiğiniz cihazlar; hash’lenmiş olarak saklanan rastgele bir değerle tanımlanır.',
        'Doğrulama kodları; hash’lenmiş olarak saklanır ve birkaç dakika geçerlidir.',
        'Hesabınızdaki işlemlerin kayıtları, hatalar ve API kullanımı (istekler ve mesaj sayıları).',
      ] },
      { h3: 'Yönettiğiniz içerik (müşteri verileri)' },
      { p: 'İçe aktardığınız veya eklediğiniz kişiler, gönderilen ve alınan mesajlar, kampanyalar, sohbet botu ve otomasyon akışları, hızlı yanıtlar, yüklediğiniz dosyalar ve WhatsApp numaralarınızı bağlamak için gereken bilgiler. Bu veriler size aittir; yalnızca hizmeti sunmak için işleriz.' },
      { h3: 'Ödemeler' },
      { ul: [
        '**Web sitesi:** ödemeler Stripe tarafından işlenir. Stripe müşteri kimliğinizi, kart markasını, son 4 hanesini ve son kullanma tarihini (yalnızca gösterim için) ve faturalarınızı saklarız. Tam kart numaralarını asla görmeyiz ve saklamayız.',
        '**iOS uygulaması:** abonelikler Apple’ın App Store’u üzerinden satın alınır. Ödemeyi Apple işler; planınızı etkinleştirmek için Apple’ın bize gönderdiği imzalı işlem bilgilerini (ürün, işlem kimlikleri, satın alma, yenileme ve bitiş tarihleri, deneme durumu) alır ve saklarız. Ödeme bilgilerinizi almayız.',
        '**Android uygulaması:** abonelikler Google Play üzerinden satın alınır. Ödemeyi Google işler; planınızı etkinleştirmek için Google’ın bize gönderdiği satın alma bilgilerini (ürün, satın alma token’ı, sipariş numarası, satın alma, yenileme ve bitiş tarihleri, deneme durumu) alır ve saklarız. Ödeme bilgilerinizi almayız.',
      ] },
      { h3: 'Mobil uygulama' },
      { p: 'Bildirimlere izin verirseniz, yeni mesajlar ve numara durumu hakkında sizi bilgilendirmek için cihazınızın bildirim token’ını (iOS’ta Apple Push Notification service, Android’de Firebase Cloud Messaging), platformunu ve bildirim tercihlerinizi saklarız.' },
      { ul: [
        '**Konum (saha ziyaretleri):** ekibiniz saha ziyaretlerini kullanıyorsa ve konum erişimine izin verirseniz, uygulama hassas konumunuzu giriş yaptığınızda bir kez ve çıkış yaptığınızda bir kez okur. Konum WABEK’e şifreli bağlantıyla gönderilir ve ziyaretle birlikte saklanır; müşterinin kayıtlı konumu yoksa müşteri konumu olarak da kaydedilebilir. WABEK hesabınızın yöneticileri konumu görebilir. Konumunuzu arka planda takip etmeyiz, reklam için kullanmayız, satmayız ve başka şirketlerle paylaşmayız. Konum erişimini reddedip yine de giriş yapabilirsiniz; ziyaret bu durumda konumsuz kaydedilir.',
        '**Kamera, fotoğraflar ve dosyalar:** yalnızca çektiğiniz fotoğraflar ve seçtiğiniz fotoğraf, video ve dosyalar yüklenir; örneğin bir sohbette göndermek veya bir ziyarete eklemek için.',
      ] },
      { h3: 'Destek' },
      { p: 'Destek ekibimize gönderdiğiniz mesajlar ve ekler.' },
    ] },
    { h: 'Bilgilerinizi nasıl kullanırız', blocks: [
      { ul: [
        'Hizmeti sunmak: hesabınız, mesaj gönderme ve alma, kampanyalar, otomasyon ve API (sizinle yaptığımız sözleşmenin ifası).',
        'Hesapları korumak: e-posta doğrulama, giriş kodları, güvenilir cihazlar, istek sınırları, dolandırıcılık ve kötüye kullanımın önlenmesi (meşru menfaatimiz ve sözleşmemiz).',
        'Sizi faturalandırmak, abonelikleri yönetmek ve muhasebe kayıtlarını tutmak (sözleşme ve yasal yükümlülük).',
        'Destek taleplerini yanıtlamak ve güvenlik uyarıları, fatura bildirimleri gibi hizmet mesajları göndermek (sözleşme).',
        'Ürünü anlamak ve geliştirmek (meşru menfaat) ve izin verdiğinizde herkese açık sitemizde analiz yapmak (açık rıza).',
        'Aboneliği iptal etmediğiniz sürece ürün haberleri göndermek (meşru menfaat veya açık rıza). İstediğiniz zaman abonelikten çıkabilirsiniz.',
        'Yasalara uymak ve yasal taleplere yanıt vermek (yasal yükümlülük).',
      ] },
      { note: 'Kişilerinizin verileri dahil **kişisel verileri satmayız** ve içeriğinizi reklam için kullanmayız.' },
    ] },
    { h: 'Yapay zekâ özellikleri', blocks: [
      { p: 'Yapay zekâ özelliklerini (akıllı yanıtlar, yapay zekâ asistanı veya sohbet botunun yapay zekâ adımları gibi) kullandığınızda, görev için gereken metin — konuşma, talimatlarınız ve eklediğiniz bilgiler — platform için yapılandırılmış yapay zekâ sağlayıcısına gönderilir: varsayılan olarak **DeepSeek**, seçildiğinde **OpenAI**. Sağlayıcı, yanıtı üretmek için metni kendi API koşullarına göre işler. Bu özellikler isteğe bağlıdır ve kapatılabilir.' },
    ] },
    { h: 'Verileri kimlerle paylaşırız', blocks: [
      { p: 'Kişisel verileri yalnızca WABEK’i işletmemize yardımcı olan, kullanımlarını sınırlayan sözleşmelerle bağlı hizmet sağlayıcılarla ve yalnızca gerektiği ölçüde paylaşırız:' },
      { ul: [
        '**Supabase** — veritabanı barındırma ve giriş.',
        '**Netlify** — web sitesi ve API barındırma; WhatsApp Web numaralarını bağlı tutan hizmet kendi sunucumuzda çalışır.',
        '**Meta / WhatsApp** — mesajların WhatsApp Business Platformu (Cloud API) veya WhatsApp bağlı cihazlar üzerinden iletilmesi.',
        '**Stripe** — web sitesi ödemeleri; **Apple** — App Store abonelikleri; **Google** — Google Play abonelikleri.',
        '**Google, Meta (Facebook) ve GitHub** — yalnızca bunlarla giriş yapmayı seçerseniz.',
        '**Apple Push Notification service ve Google Firebase Cloud Messaging** — uygulama bildirimleri.',
        '**E-posta gönderim sağlayıcımız (SMTP)** — doğrulama kodları, şifre sıfırlama ve hizmet e-postaları.',
        '**DeepSeek ve OpenAI** — yukarıda açıklanan yapay zekâ özellikleri.',
        '**Upstash** — girişi ve API’yi koruyan geçici istek sınırı sayaçları.',
        '**Google Analytics / Tag Manager, Meta Pixel, Hotjar ve Microsoft Clarity** — yalnızca herkese açık sitemizde, yalnızca etkinleştirilmişlerse ve çerez bandı gösterildiğinde yalnızca onayınızdan sonra.',
        '**Resmî makamlar** — yasa gerektirdiğinde veya hakları ve güvenliği korumak için.',
        '**Alıcı veya halef** — işletmenin satışı veya birleşmesi durumunda, bu politikaya uygun olarak.',
      ] },
    ] },
    { h: 'Birleşik Krallık dışına aktarımlar', blocks: [
      { p: 'Bazı sağlayıcılar verileri Birleşik Krallık dışında, örneğin Avrupa Birliği’nde, Amerika Birleşik Devletleri’nde veya DeepSeek için Çin’de işler. Birleşik Krallık hukuku gerektirdiğinde yeterlilik kararlarına veya Birleşik Krallık Uluslararası Veri Aktarım Sözleşmesi (IDTA) ya da AB Standart Sözleşme Maddelerine Birleşik Krallık Eki gibi uygun güvencelere dayanırız.' },
    ] },
    { h: 'Çerezler ve benzeri teknolojiler', blocks: [
      { p: 'Panel ve uygulama yalnızca çalışmaları için gerekli çerezleri kullanır:' },
      { ul: [
        '**wabek_token** — oturumunuzu açık tutar (HttpOnly, 7 gün).',
        '**wabek_device** — güvenmeyi seçtiğiniz cihazı hatırlar (HttpOnly, 30 gün; yalnızca "Bu cihaza güven" seçeneğini işaretlerseniz).',
        '**wabek_oauth** — devam eden bir Google, Facebook veya GitHub girişini korur (HttpOnly, 10 dakika).',
        '**wabek_lang** ve yerel depolama — diliniz, tema ve benzeri tercihler.',
      ] },
      { p: 'Herkese açık sitemizde işletmeci analiz ve reklam araçlarını (Google Analytics 4, Google Tag Manager, Meta Pixel, Hotjar, Microsoft Clarity) etkinleştirebilir; bunlar kendi çerezlerini yerleştirir. Çerez bandı gösterildiğinde yalnızca onayınızdan sonra yüklenir ve reddedebilirsiniz. Seçiminiz tarayıcınızda saklanır (wabek_consent). Bir iş ortağının bağlantısını açarsanız kaydınızı ona yazan **wabek_aff** çerezini de yerleştiririz (HttpOnly, varsayılan 60 gün).' },
    ] },
    { h: 'Saklama süresi', blocks: [
      { ul: [
        'Hesap ve müşteri verileri: hesabınız açık olduğu sürece.',
        'Hesabınızı sildikten sonra: hesap hemen devre dışı bırakılır, ardından ekibimiz verilerinizi genellikle 30 gün içinde siler.',
        'Doğrulama kodları ve sıfırlama bağlantıları: birkaç dakikadan bir saate kadar. Güvenilir cihazlar: 30 gün.',
        'Güvenlik ve etkinlik kayıtları: hizmeti korumak için gerektiği sürece, sonra silinir.',
        'Faturalar ve muhasebe kayıtları: Birleşik Krallık hukukunun gerektirdiği süre (genellikle 6 yıl).',
      ] },
    ] },
    { h: 'Haklarınız', blocks: [
      { p: 'Birleşik Krallık veri koruma hukuku kapsamında kişisel verilerinize erişim, düzeltme, silme veya bir kopyasını isteyebilir, kullanımımızı kısıtlayabilir veya itiraz edebilir ve onayınızı istediğiniz zaman geri çekebilirsiniz.' },
      { ul: [
        '**Düzeltme:** profilinizi Ayarlar’dan düzenleyin.',
        '**Kopya:** kişilerinizi Kişiler sayfasından dışa aktarın (CSV). Diğer verilerin bir kopyası için privacy@waabek.com adresine yazın.',
        '**Silme:** hesabınızı uygulamadan (Hesap → Hesabı sil) veya web sitesinden (Settings → Security → Delete account) silin. Bunu yalnızca hesap sahibi yapabilir. Hesap hemen devre dışı bırakılır ve tüm oturumlar kapatılır; ardından ekibimiz web sitesi faturalandırmasını iptal eder ve verilerinizi genellikle 30 gün içinde siler.',
        '**App Store abonelikleri** hesap veya uygulama silinerek iptal edilmez. iPhone Ayarlar → [adınız] → Abonelikler bölümünden iptal edin.',
      ] },
      { p: 'Taleplere bir ay içinde yanıt veririz. Birleşik Krallık Bilgi Komiserliği’ne ([ico.org.uk](https://ico.org.uk)) şikâyette de bulunabilirsiniz.' },
    ] },
    { h: 'Güvenlik', blocks: [
      { ul: [
        'Tüm trafik için şifreli bağlantılar (HTTPS/TLS).',
        'Supabase’te barındırılan, depolamada şifrelenmiş veriler.',
        'bcrypt ile hash’lenmiş şifreler; doğrulama kodları, sıfırlama bağlantıları ve giriş bağlantıları yalnızca hash’lenmiş olarak saklanır.',
        'E-posta doğrulama, WhatsApp veya e-posta ile iki adımlı doğrulama ve kontrolünüzdeki güvenilir cihazlar.',
        'Müşteri verilerine erişim, hizmeti işletmek ve desteklemek için ihtiyacı olan personelle sınırlıdır.',
      ] },
      { p: 'Hiçbir sistem tamamen güvenli değildir. Güçlü bir şifre kullanın, iki adımlı doğrulamayı açın ve şüpheli erişimleri **security@waabek.com** adresine bildirin.' },
    ] },
    { h: 'Çocuklar', blocks: [
      { p: 'WABEK işletmelere yönelik bir hizmettir ve 18 yaşından küçükler için tasarlanmamıştır. Bilerek çocuklara ait veri toplamayız.' },
    ] },
    { h: 'Bu politikadaki değişiklikler', blocks: [
      { p: 'Bu politikayı güncelleyebiliriz. Önemli değişikliklerden önce sizi e-posta veya uygulama içinden bilgilendiririz. Sayfanın üstündeki tarih en son sürümü gösterir.' },
    ] },
    { h: 'Bize ulaşın', blocks: [
      { ul: [
        '**Gizlilik:** privacy@waabek.com',
        '**Şirket:** ' + COMPANY,
      ] },
    ] },
  ],
}

export const termsTr: LegalContent = {
  title: 'Hizmet Şartları',
  eyebrow: 'Yasal belge',
  intro: 'Bu şartlar, WABEK’in kullanımı için sizinle WEBEK LTD arasındaki sözleşmedir. Lütfen dikkatle okuyun.',
  rights: 'Tüm hakları saklıdır.',
  sections: [
    { h: 'Biz kimiz ve şartların kabulü', blocks: [
      { p: 'WABEK ("Hizmet": web sitesi, panel, API ve mobil uygulamalar), İngiltere ve Galler’de kayıtlı **WEBEK LTD** (şirket no. 16326894), 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, Birleşik Krallık ("biz") tarafından sunulur.' },
      { p: 'Hesap oluşturarak veya Hizmeti kullanarak bu şartları, [Gizlilik Politikamızı](/legal/privacy) ve [İade Politikamızı](/legal/refund) kabul edersiniz. Hizmeti bir şirket için kullanıyorsanız bu şartları onun adına kabul etmeye yetkili olduğunuzu onaylarsınız. En az 18 yaşında olmalısınız.' },
    ] },
    { h: 'Hizmet', blocks: [
      { p: 'WABEK, işletmeler için WhatsApp yönetim platformudur. Planınıza bağlı olarak şunları yapmanızı sağlar:' },
      { ul: [
        'WhatsApp numaralarını bağlamak ve ortak bir ekip gelen kutusu kullanmak;',
        'kampanyalar, hızlı yanıtlar ve otomatik mesajlar göndermek, sohbet botları oluşturmak;',
        'yapay zekâ destekli yanıtlar kullanmak;',
        'API, webhook’lar ve entegrasyonları (Wix, WordPress, WHMCS, Zapier ve diğerleri) kullanmak;',
        'analizleri ve raporları görüntülemek.',
      ] },
      { p: 'Özellikler ve sınırlar planınıza bağlıdır ve ürün geliştikçe değişebilir.' },
    ] },
    { h: 'Hesabınız', blocks: [
      { ul: [
        'Doğru bilgi verin ve e-posta adresinizi doğrulayın.',
        'Şifrenizi ve doğrulama kodlarınızı gizli tutun ve iki adımlı doğrulamayı açın.',
        'Ekip üyeleriniz ve API anahtarlarınız dahil hesabınızdaki etkinlikten siz sorumlusunuz.',
        'Yetkisiz erişimi derhal security@waabek.com adresine bildirin.',
      ] },
    ] },
    { h: 'Kabul edilebilir kullanım', blocks: [
      { p: 'Hizmeti şunlar için kullanamazsınız:' },
      { ul: [
        'spam veya almayı kabul etmemiş kişilere mesaj göndermek ya da abonelikten çıkma taleplerini yok saymak;',
        'Meta’nın WhatsApp politikalarını veya veri koruma ve pazarlama yasaları dahil herhangi bir yasayı ihlal etmek;',
        'zararlı, yanıltıcı, yasa dışı veya hak ihlali içeren içerik göndermek;',
        'başkasının kimliğine bürünmek veya kim olduğunuz konusunda yanıltmak;',
        'Hizmete saldırmak, onu taramak, aşırı yüklemek veya korumalarını aşmak;',
        'bizimle bayilik sözleşmesi olmadan Hizmeti yeniden satmak.',
      ] },
      { p: 'Bu kuralları ihlal eden hesapları veya numaraları askıya alabilir ve WhatsApp ile ilgili kötüye kullanımı Meta’ya bildirebiliriz.' },
    ] },
    { h: 'WhatsApp ve Meta', blocks: [
      { p: 'WhatsApp kullanımınız ayrıca WhatsApp Business Politikası dahil Meta’nın şartlarına ve politikalarına tabidir. Alıcıların onayını almak, abonelikten çıkma taleplerine uymak ve gerektiğinde onaylı şablonlar kullanmak sizin sorumluluğunuzdadır.' },
      { p: 'WhatsApp Business Platformu (Cloud API) üzerinden bağlanan numaralar Meta’nın resmî API’sini kullanır. WhatsApp Web üzerinden bağlanan numaralar bağlı cihazlar özelliğini kullanır; WhatsApp kötüye kullanım saydığı numaraları kısıtlayabilir veya yasaklayabilir. Numaralar, şablonlar, kalite puanları ve yasaklar hakkında Meta ve WhatsApp karar verir; onların kararlarından sorumlu değiliz.' },
    ] },
    { h: 'Verileriniz', blocks: [
      { p: 'Kişileriniz, mesajlarınız ve diğer içerikleriniz size aittir. Bunları yalnızca Hizmeti sunmak için barındırmamıza ve işlememize izin verirsiniz. Bu verilerin sorumlusu sizsiniz ve biz bunları [Gizlilik Politikamızda](/legal/privacy) açıklandığı gibi sizin adınıza işleriz.' },
    ] },
    { h: 'Planlar, faturalandırma ve yenileme (web sitesi)', blocks: [
      { ul: [
        'Web sitesinden satın alınan planlar Stripe üzerinden aylık veya yıllık olarak peşin ödenir.',
        'Abonelikler iptal edilene kadar her dönemin sonunda otomatik olarak yenilenir. Faturalandırma sayfasından istediğiniz zaman iptal edebilirsiniz; ödenen dönemin sonuna kadar erişiminiz sürer ve tekrar ücret alınmaz.',
        'Yükseltmeler hemen geçerli olur; düşürmeler mevcut dönemin sonunda geçerli olur.',
        'Yeni hesaplar, kart gerektirmeden ücretli özelliklerin ücretsiz denemesini alabilir. Deneme bittiğinde, abone olmadığınız sürece hesap otomatik olarak Ücretsiz plana geçer; hiçbir ücret alınmaz.',
        'Fiyat değişikliklerini size uygulanmadan en az 30 gün önce bildiririz.',
        'Fiyatlara vergi eklenebilir. İadeler [İade Politikamıza](/legal/refund) tabidir.',
      ] },
    ] },
    { h: 'Uygulama içi abonelikler (iOS)', blocks: [
      { p: 'iPhone ve iPad için WABEK uygulamasında satın alınan abonelikler Apple’ın App Store’u üzerinden satılır:' },
      { ul: [
        'Ödeme, satın alma onaylandığında veya ücretsiz denemeyle başladıysanız deneme bittiğinde Apple ID hesabınızdan tahsil edilir.',
        'Otomatik yenileme mevcut dönemin bitiminden en az 24 saat önce kapatılmadıkça abonelik aynı süre ve fiyatla otomatik olarak yenilenir. Yenileme ücreti, mevcut dönemin bitiminden önceki 24 saat içinde Apple ID’nizden tahsil edilir.',
        'Satın aldıktan sonra aboneliği App Store hesap ayarlarınızdan (Ayarlar → [adınız] → Abonelikler) yönetebilir veya iptal edebilirsiniz. Uygulamayı veya WABEK hesabınızı silmek aboneliği iptal etmez.',
        'Yeni abonelere **3 günlük ücretsiz deneme** sunulabilir. Denemenin kullanılmayan kısmı, abonelik satın alındığında geçersiz olur.',
        'App Store satın alımlarının iadeleri Apple tarafından kendi politikalarına göre yapılır; iadeyi [reportaproblem.apple.com](https://reportaproblem.apple.com) üzerinden talep edin. App Store satın alımlarını biz iade edemeyiz.',
        'Fiyatlar satın almadan önce uygulamada yerel para biriminizle gösterilir.',
      ] },
      { p: 'iOS uygulamasını kullanımınız bu şartlara ek olarak [Apple’ın Standart Son Kullanıcı Lisans Sözleşmesine](' + APPLE_EULA + ') de tabidir. Apple uygulamadan veya içeriğinden sorumlu değildir ve uygulama için destek sağlama yükümlülüğü yoktur.' },
    ] },
    { h: 'Hizmet sürekliliği ve destek', blocks: [
      { p: 'WABEK’i erişilebilir tutmak için çalışır ve planlı bakımları mümkün olduğunda önceden duyururuz; güncel durum [waabek.com/status](/status) adresindedir. Kesintisiz veya hatasız bir hizmet garanti etmeyiz ve kesintiler için hizmet kredisi vermeyiz.' },
    ] },
    { h: 'Fikrî mülkiyet', blocks: [
      { p: 'WABEK, yazılımı, tasarımı ve markası WEBEK LTD’ye aittir. Size, [Yazılım Lisansı](/legal/license) belgesinde belirtildiği gibi, Hizmeti planınıza göre kullanmanız için sınırlı, münhasır olmayan ve devredilemez bir hak veririz. Gönderdiğiniz geri bildirimleri Hizmeti geliştirmek için kullanabiliriz.' },
    ] },
    { h: 'Askıya alma ve fesih', blocks: [
      { ul: [
        'Hesabınızı istediğiniz zaman web sitesinden (Settings → Security) veya uygulamadan (Hesap → Hesabı sil) silebilirsiniz.',
        'Bu şartları ihlal eden, başkalarını riske atan veya ödeme yapmayan hesapları, makul olduğunda bildirimde bulunarak askıya alabilir veya kapatabiliriz.',
        'Kapatıldıktan sonra verileriniz Gizlilik Politikasında açıklandığı gibi genellikle 30 gün içinde silinir. Gerekirse önce kişilerinizi dışa aktarın.',
        'App Store aboneliği Apple ID ayarlarınızdan iptal edilmelidir.',
      ] },
    ] },
    { h: 'Sorumluluk reddi ve sınırlaması', blocks: [
      { p: 'Hizmet "olduğu gibi" sunulur. Gönderdiğiniz mesajların içeriğinden, Meta veya WhatsApp’ın işlemlerinden ya da kâr, gelir, veri veya iş kaybı dahil dolaylı veya sonuç olarak doğan kayıplardan sorumlu değiliz.' },
      { p: 'Hizmetle ilgili herhangi bir talep için toplam sorumluluğumuz, talepten önceki üç ay içinde bize ödediğiniz ücretlerle sınırlıdır.' },
      { p: 'Bu şartlardaki hiçbir hüküm, ihmalden kaynaklanan ölüm veya yaralanma, dolandırıcılık ya da yasal olarak sınırlandırılamayan herhangi bir sorumluluğu sınırlamaz ve tüketici olarak yasal haklarınızı etkilemez.' },
    ] },
    { h: 'Şartlardaki değişiklikler', blocks: [
      { p: 'Bu şartları güncelleyebiliriz. Önemli değişiklikleri yürürlüğe girmeden en az 30 gün önce e-posta veya uygulama içinden bildiririz. Sonrasında Hizmeti kullanmaya devam ederseniz yeni şartlar geçerli olur.' },
    ] },
    { h: 'Uygulanacak hukuk ve uyuşmazlıklar', blocks: [
      { p: 'Bu şartlar ve bunlarla ilgili her uyuşmazlık **İngiltere ve Galler** hukukuna tabidir ve İngiltere ve Galler mahkemeleri münhasıran yetkilidir. İskoçya veya Kuzey İrlanda’da yaşayan bir tüketiciyseniz kendi yerel mahkemelerinizde de dava açabilirsiniz.' },
      { p: 'Lütfen önce **legal@waabek.com** adresinden bize ulaşın; her sorunu 30 gün içinde çözmeye çalışırız.' },
    ] },
    { h: 'İletişim', blocks: [
      { ul: [
        '**Hukuk:** legal@waabek.com · **Faturalandırma:** billing@waabek.com · **Güvenlik:** security@waabek.com',
        '**Şirket:** ' + COMPANY,
      ] },
    ] },
  ],
}

export const refundTr: LegalContent = {
  title: 'İade Politikası',
  eyebrow: 'Yasal belge',
  intro: 'Web sitesinden (Stripe) ve iOS uygulamasından (App Store) satın alınan planlarda iptal ve iadenin nasıl işlediği.',
  rights: 'Tüm hakları saklıdır.',
  sections: [
    { h: 'Özet', blocks: [
      { table: { head: ['Satın alma', 'İade', 'Nasıl'], rows: [
        ['Web sitesi — aylık plan', 'Fatura tarihinden sonra iade edilmez; aşağıdaki durumlar hariç', 'billing@waabek.com adresine yazın'],
        ['Web sitesi — yıllık plan', 'Ödemeden sonraki 14 gün içinde, aşağıdaki koşullarla orantılı iade', 'billing@waabek.com adresine yazın'],
        ['Web sitesinde ücretsiz deneme', 'Kart yok, ücret yok: sonunda hesap Ücretsiz plana geçer', '—'],
        ['iOS uygulaması (App Store)', 'Apple tarafından kendi politikalarına göre yürütülür', 'reportaproblem.apple.com'],
      ] } },
    ] },
    { h: 'İptal', blocks: [
      { ul: [
        '**Web sitesi:** Faturalandırma sayfasından istediğiniz zaman iptal edin. Ödenen dönemin sonuna kadar planınız sürer ve tekrar ücret alınmaz.',
        '**iOS uygulaması:** bir sonraki ücreti önlemek için mevcut dönemin bitiminden en az 24 saat önce iPhone Ayarlar → [adınız] → Abonelikler bölümünden iptal edin. Uygulamayı veya WABEK hesabınızı silmek App Store aboneliğini iptal etmez.',
      ] },
    ] },
    { h: 'Aylık planlar (web sitesi)', blocks: [
      { p: 'Aylık ödemeler fatura tarihinden sonra iade edilmez. Şu durumlarda etkilenen dönem için iade yapar veya kredi veririz:' },
      { ul: [
        'bizden kaynaklanan teknik bir sorun, ücretli hizmeti 72 saatten uzun süre kesintisiz kullanmanızı engellediyse;',
        'aynı dönem için yanlışlıkla iki kez ücret alındıysa;',
        'yanlışlıkla abone olduysanız, ücretten sonraki 48 saat içinde bize bildirdiyseniz ve ücretli özellikleri kullanmadıysanız.',
      ] },
    ] },
    { h: 'Yıllık planlar (web sitesi)', blocks: [
      { p: 'Yıllık ödemeden sonraki 14 gün içinde şu koşullarla orantılı iade talep edebilirsiniz:' },
      { ul: [
        'bu süre içinde 100’den az mesaj gönderdiyseniz;',
        've hesap Hizmet Şartlarının ihlali nedeniyle askıya alınmadıysa.',
      ] },
      { p: 'İade tutarı = ödenen tutar × (kullanılmayan tam aylar ÷ 12).' },
    ] },
    { h: 'Ücretsiz denemeler', blocks: [
      { ul: [
        '**Web sitesi:** yeni hesaplar ücretli özellikleri kart olmadan ücretsiz deneyebilir. Hiçbir ücret alınmaz ve hiçbir şey yenilenmez: deneme bittiğinde abone olmadığınız sürece hesap Ücretsiz plana geçer.',
        '**iOS uygulaması:** yeni abonelere 3 günlük ücretsiz deneme sunulabilir. Denemenin bitiminden en az 24 saat önce iptal etmezseniz abonelik başlar ve Apple ID’nizden ücret alınır. Denemenin kullanılmayan kısmı, abonelik satın alındığında geçersiz olur.',
      ] },
    ] },
    { h: 'App Store satın alımları (iOS)', blocks: [
      { p: 'iOS uygulamasında satın alınan abonelikleri Apple tahsil eder ve yalnızca Apple iade edebilir. İadeyi [reportaproblem.apple.com](https://reportaproblem.apple.com) üzerinden veya makbuz e-postasından talep edin. Apple iade taleplerini kendi politikalarına göre karara bağlar; App Store satın alımlarını biz iade edemeyiz.' },
    ] },
    { h: 'Web sitesi iadesi nasıl talep edilir', blocks: [
      { p: '**billing@waabek.com** adresine şunlarla yazın:' },
      { ul: [
        'WABEK hesabınızın e-posta adresi;',
        'plan ve ödeme tarihi;',
        'fatura numarası (Faturalandırma → Faturalandırmayı yönet) veya ücret alınan kartın son 4 hanesi;',
        'talebin nedeni.',
      ] },
      { p: '3 iş günü içinde yanıt veririz. Onaylanan iadeler, genellikle 5–10 iş günü içinde orijinal ödeme yöntemine yapılır.' },
    ] },
    { h: 'Yasal haklarınız', blocks: [
      { p: 'Bu politika, geçerli olduğu yerlerde tüketici hakları dahil, yasadan doğan haklarınızı etkilemez. WEBEK LTD (şirket no. 16326894), Londra, Birleşik Krallık tarafından yayımlanır ve [Hizmet Şartlarımızın](/legal/terms) bir parçasıdır.' },
    ] },
  ],
}
