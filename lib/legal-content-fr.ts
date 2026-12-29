// French legal documents (see lib/legal-content.ts).
import type { LegalContent } from './legal-content'

const APPLE_EULA = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/'
const COMPANY = 'WEBEK LTD, 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, Royaume-Uni (société n° 16326894)'

export const privacyFr: LegalContent = {
  title: 'Politique de confidentialité',
  eyebrow: 'Document juridique',
  intro: 'Comment WEBEK LTD collecte, utilise, partage et protège les données personnelles lorsque vous utilisez WABEK — le site, le tableau de bord, l’API et les applications mobiles.',
  rights: 'Tous droits réservés.',
  sections: [
    { h: 'Qui sommes-nous', blocks: [
      { p: 'WABEK est exploité par **WEBEK LTD**, société immatriculée en Angleterre et au pays de Galles (n° 16326894), 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, Royaume-Uni (« nous »).' },
      { p: 'Nous sommes **responsable du traitement** de vos données personnelles en tant que client (votre compte, votre facturation, votre utilisation). Pour les contacts, messages et autres contenus que vous gérez via WABEK, c’est vous le responsable du traitement ; nous les traitons pour votre compte et selon vos instructions.' },
      { p: 'Questions et demandes : **privacy@waabek.com**.' },
    ] },
    { h: 'Informations que nous collectons', blocks: [
      { h3: 'Informations de compte' },
      { ul: [
        'Votre nom et votre adresse e-mail, ainsi que le nom de votre entreprise, votre langue et votre fuseau horaire si vous les ajoutez.',
        'Votre mot de passe, conservé uniquement sous forme de hachage à sens unique (bcrypt). Nous ne le voyons jamais.',
        'Votre numéro WhatsApp si vous l’ajoutez (pour recevoir des codes de connexion).',
      ] },
      { h3: 'Connexion avec Google, Facebook ou GitHub' },
      { p: 'Si vous vous connectez avec l’un de ces fournisseurs, la connexion passe par Supabase Auth et nous recevons votre nom, votre adresse e-mail (telle que vérifiée par le fournisseur) et le lien de votre photo de profil. Nous ne recevons ni votre mot de passe chez le fournisseur ni d’accès au reste de ce compte.' },
      { h3: 'Données de sécurité et d’utilisation' },
      { ul: [
        'Adresse IP, type de navigateur et d’appareil, heures et méthode de connexion.',
        'Les appareils que vous choisissez d’approuver pendant 30 jours, identifiés par une valeur aléatoire conservée sous forme hachée.',
        'Les codes de vérification, conservés hachés et valables quelques minutes.',
        'Les journaux des actions effectuées dans votre compte, les erreurs et l’utilisation de l’API (requêtes et nombre de messages).',
      ] },
      { h3: 'Contenu que vous gérez (données client)' },
      { p: 'Les contacts que vous importez ou ajoutez, les messages envoyés et reçus, les campagnes, les flux de chatbot et d’automatisation, les réponses rapides, les fichiers que vous téléversez et les informations nécessaires pour connecter vos numéros WhatsApp. Ces données vous appartiennent ; nous ne les traitons que pour fournir le service.' },
      { h3: 'Paiements' },
      { ul: [
        '**Site web :** les paiements sont traités par Stripe. Nous conservons votre identifiant client Stripe, la marque de la carte, ses 4 derniers chiffres et sa date d’expiration (pour l’affichage uniquement) et vos factures. Nous ne voyons ni ne conservons jamais le numéro complet de la carte.',
        '**Application iOS :** les abonnements sont achetés via l’App Store d’Apple. Apple traite le paiement ; nous recevons et conservons les informations de transaction signées qu’Apple nous envoie (produit, identifiants de transaction, dates d’achat, de renouvellement et d’expiration, statut de l’essai) afin d’activer votre formule. Nous ne recevons pas vos informations de paiement.',
        '**Application Android :** les abonnements sont achetés via Google Play. Google traite le paiement ; nous recevons et conservons les informations d’achat que Google nous envoie (produit, jeton d’achat, numéro de commande, dates d’achat, de renouvellement et d’expiration, statut de l’essai) afin d’activer votre formule. Nous ne recevons pas vos informations de paiement.',
      ] },
      { h3: 'Application mobile' },
      { p: 'Si vous autorisez les notifications, nous conservons le jeton de notification de votre appareil (Apple Push Notification service sur iOS, Firebase Cloud Messaging sur Android), sa plateforme et vos préférences de notification, afin de vous prévenir des nouveaux messages et de l’état de vos numéros.' },
      { ul: [
        '**Position (visites sur le terrain) :** si votre équipe utilise les visites sur le terrain et que vous autorisez l’accès à la position, l’application lit votre position précise une fois lorsque vous enregistrez votre arrivée et une fois lorsque vous enregistrez votre départ. Elle est envoyée à WABEK par une connexion chiffrée et enregistrée avec la visite ; elle peut aussi être enregistrée comme position du client si aucune n’est connue. Les responsables de votre compte WABEK peuvent la voir. Nous ne suivons pas votre position en arrière-plan, ne l’utilisons pas pour la publicité, ne la vendons pas et ne la partageons pas avec d’autres entreprises. Vous pouvez refuser l’accès à la position et enregistrer quand même votre arrivée ; la visite est alors enregistrée sans position.',
        '**Appareil photo, photos et fichiers :** seules les photos que vous prenez et les photos, vidéos et fichiers que vous choisissez sont envoyés, par exemple dans une conversation ou avec une visite.',
      ] },
      { h3: 'Support' },
      { p: 'Les messages et pièces jointes que vous envoyez à notre équipe de support.' },
    ] },
    { h: 'Comment nous utilisons vos informations', blocks: [
      { ul: [
        'Fournir le service : votre compte, l’envoi et la réception de messages, les campagnes, l’automatisation et l’API (exécution de notre contrat avec vous).',
        'Protéger les comptes : vérification de l’e-mail, codes de connexion, appareils de confiance, limites de requêtes, prévention de la fraude et des abus (notre intérêt légitime et notre contrat).',
        'Vous facturer, gérer les abonnements et tenir notre comptabilité (contrat et obligation légale).',
        'Répondre aux demandes de support et envoyer des messages de service, comme les alertes de sécurité et les avis de facturation (contrat).',
        'Comprendre et améliorer le produit (intérêt légitime), et mesurer l’audience de notre site public lorsque vous l’acceptez (consentement).',
        'Vous envoyer des nouvelles du produit, sauf si vous vous désabonnez (intérêt légitime ou consentement). Vous pouvez vous désabonner à tout moment.',
        'Respecter la loi et répondre aux demandes légales (obligation légale).',
      ] },
      { note: '**Nous ne vendons pas de données personnelles**, y compris les données de vos contacts, et nous n’utilisons pas votre contenu à des fins publicitaires.' },
    ] },
    { h: 'Fonctionnalités d’IA', blocks: [
      { p: 'Lorsque vous utilisez les fonctionnalités d’IA (réponses intelligentes, assistant IA ou étapes IA d’un chatbot, par exemple), le texte nécessaire à la tâche — la conversation, vos instructions et les connaissances que vous ajoutez — est envoyé au fournisseur d’IA configuré pour la plateforme : **DeepSeek** par défaut, ou **OpenAI** lorsqu’il est sélectionné. Le fournisseur traite le texte pour générer la réponse selon les conditions de son API. Ces fonctionnalités sont facultatives et vous pouvez les désactiver.' },
    ] },
    { h: 'Avec qui nous partageons les données', blocks: [
      { p: 'Nous ne partageons des données personnelles qu’avec des prestataires qui nous aident à faire fonctionner WABEK, liés par des contrats qui encadrent leur utilisation, et seulement dans la mesure nécessaire :' },
      { ul: [
        '**Supabase** — hébergement de la base de données et connexion.',
        '**Netlify** — hébergement du site et de l’API ; le service qui maintient connectés les numéros WhatsApp Web fonctionne sur notre propre serveur.',
        '**Meta / WhatsApp** — acheminement des messages via la plateforme WhatsApp Business (Cloud API) ou les appareils connectés WhatsApp.',
        '**Stripe** — paiements sur le site ; **Apple** — abonnements App Store ; **Google** — abonnements Google Play.',
        '**Google, Meta (Facebook) et GitHub** — uniquement si vous choisissez de vous connecter avec eux.',
        '**Apple Push Notification service et Firebase Cloud Messaging de Google** — notifications de l’application.',
        '**Notre fournisseur d’envoi d’e-mails (SMTP)** — codes de vérification, réinitialisations de mot de passe et messages de service.',
        '**DeepSeek et OpenAI** — fonctionnalités d’IA, comme décrit ci-dessus.',
        '**Upstash** — compteurs temporaires de limitation des requêtes qui protègent la connexion et l’API.',
        '**Google Analytics / Tag Manager, Meta Pixel, Hotjar et Microsoft Clarity** — uniquement sur notre site public, uniquement s’ils sont activés et, lorsque le bandeau cookies s’affiche, uniquement après votre consentement.',
        '**Autorités** — lorsque la loi l’exige ou pour protéger des droits et la sécurité.',
        '**Un acquéreur ou successeur** — en cas de vente ou de fusion de l’activité, conformément à la présente politique.',
      ] },
    ] },
    { h: 'Transferts hors du Royaume-Uni', blocks: [
      { p: 'Certains prestataires traitent des données hors du Royaume-Uni, par exemple dans l’Union européenne, aux États-Unis ou, pour DeepSeek, en Chine. Lorsque le droit britannique l’exige, nous nous appuyons sur des décisions d’adéquation ou sur des garanties appropriées comme l’accord britannique de transfert international de données (IDTA) ou l’addendum britannique aux clauses contractuelles types de l’UE.' },
    ] },
    { h: 'Cookies et technologies similaires', blocks: [
      { p: 'Le tableau de bord et l’application n’utilisent que les cookies nécessaires à leur fonctionnement :' },
      { ul: [
        '**wabek_token** — maintient votre session (HttpOnly, 7 jours).',
        '**wabek_device** — mémorise un appareil que vous avez choisi d’approuver (HttpOnly, 30 jours ; seulement si vous cochez « Faire confiance à cet appareil »).',
        '**wabek_oauth** — protège une connexion Google, Facebook ou GitHub en cours (HttpOnly, 10 minutes).',
        '**wabek_lang** et le stockage local — votre langue, le thème et des préférences similaires.',
      ] },
      { p: 'Sur notre site public, l’exploitant peut activer des outils d’analyse et de publicité (Google Analytics 4, Google Tag Manager, Meta Pixel, Hotjar, Microsoft Clarity), qui déposent leurs propres cookies. Lorsque le bandeau cookies s’affiche, ils ne se chargent qu’après votre accord et vous pouvez les refuser. Votre choix est enregistré dans votre navigateur (wabek_consent). Si vous ouvrez le lien d’un partenaire, nous déposons aussi **wabek_aff** (HttpOnly, 60 jours par défaut), qui lui attribue votre inscription.' },
    ] },
    { h: 'Durée de conservation', blocks: [
      { ul: [
        'Données de compte et données client : tant que votre compte est ouvert.',
        'Après la suppression de votre compte : il est désactivé immédiatement, puis notre équipe supprime vos données, généralement sous 30 jours.',
        'Codes de vérification et liens de réinitialisation : de quelques minutes à une heure. Appareils de confiance : 30 jours.',
        'Journaux de sécurité et d’activité : le temps nécessaire pour protéger le service, puis supprimés.',
        'Factures et pièces comptables : la durée imposée par le droit britannique (généralement 6 ans).',
      ] },
    ] },
    { h: 'Vos droits', blocks: [
      { p: 'En vertu du droit britannique de la protection des données, vous pouvez demander l’accès à vos données personnelles, leur rectification, leur effacement ou une copie, limiter notre utilisation ou vous y opposer, et retirer votre consentement à tout moment.' },
      { ul: [
        '**Rectification :** modifiez votre profil dans les Paramètres.',
        '**Copie :** exportez vos contacts depuis la page Contacts (CSV). Pour une copie d’autres données, écrivez à privacy@waabek.com.',
        '**Suppression :** supprimez votre compte dans l’application (Compte → Supprimer le compte) ou sur le site (Settings → Security → Delete account). Seul le propriétaire du compte peut le faire. Le compte est désactivé immédiatement et toutes les sessions sont fermées ; notre équipe annule ensuite la facturation du site et supprime vos données, généralement sous 30 jours.',
        '**Les abonnements App Store** ne sont pas annulés par la suppression du compte ou de l’application. Annulez-les dans Réglages iPhone → [votre nom] → Abonnements.',
      ] },
      { p: 'Nous répondons aux demandes dans un délai d’un mois. Vous pouvez aussi déposer une plainte auprès de l’Information Commissioner’s Office du Royaume-Uni ([ico.org.uk](https://ico.org.uk)).' },
    ] },
    { h: 'Sécurité', blocks: [
      { ul: [
        'Connexions chiffrées (HTTPS/TLS) pour tout le trafic.',
        'Données hébergées chez Supabase, chiffrées au repos.',
        'Mots de passe hachés avec bcrypt ; codes de vérification, liens de réinitialisation et liens de connexion conservés uniquement sous forme hachée.',
        'Vérification de l’e-mail, double authentification par WhatsApp ou e-mail, et appareils de confiance que vous contrôlez.',
        'Accès aux données client réservé au personnel qui en a besoin pour exploiter et assister le service.',
      ] },
      { p: 'Aucun système n’est parfaitement sûr. Utilisez un mot de passe robuste, activez la double authentification et signalez tout accès suspect à **security@waabek.com**.' },
    ] },
    { h: 'Enfants', blocks: [
      { p: 'WABEK est un service destiné aux entreprises et ne s’adresse pas aux personnes de moins de 18 ans. Nous ne collectons pas sciemment de données concernant des enfants.' },
    ] },
    { h: 'Modifications de cette politique', blocks: [
      { p: 'Nous pouvons mettre à jour cette politique. En cas de changement important, nous vous préviendrons par e-mail ou dans l’application avant son entrée en vigueur. La date en haut de la page indique la dernière version.' },
    ] },
    { h: 'Nous contacter', blocks: [
      { ul: [
        '**Confidentialité :** privacy@waabek.com',
        '**Société :** ' + COMPANY,
      ] },
    ] },
  ],
}

export const termsFr: LegalContent = {
  title: 'Conditions d’utilisation',
  eyebrow: 'Document juridique',
  intro: 'Ces conditions constituent l’accord entre vous et WEBEK LTD pour l’utilisation de WABEK. Veuillez les lire attentivement.',
  rights: 'Tous droits réservés.',
  sections: [
    { h: 'Qui sommes-nous et acceptation des conditions', blocks: [
      { p: 'WABEK (le « Service » : le site, le tableau de bord, l’API et les applications mobiles) est fourni par **WEBEK LTD**, société immatriculée en Angleterre et au pays de Galles (n° 16326894), 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, Royaume-Uni (« nous »).' },
      { p: 'En créant un compte ou en utilisant le Service, vous acceptez ces conditions, notre [Politique de confidentialité](/legal/privacy) et notre [Politique de remboursement](/legal/refund). Si vous utilisez le Service pour une entreprise, vous confirmez être autorisé à accepter ces conditions en son nom. Vous devez avoir au moins 18 ans.' },
    ] },
    { h: 'Le Service', blocks: [
      { p: 'WABEK est une plateforme de gestion de WhatsApp pour les entreprises. Selon votre formule, elle vous permet de :' },
      { ul: [
        'connecter des numéros WhatsApp et partager une boîte de réception d’équipe ;',
        'envoyer des campagnes, des réponses rapides et des messages automatisés, et créer des chatbots ;',
        'utiliser des réponses assistées par l’IA ;',
        'utiliser l’API, les webhooks et les intégrations (Wix, WordPress, WHMCS, Zapier et autres) ;',
        'consulter des statistiques et des rapports.',
      ] },
      { p: 'Les fonctionnalités et les limites dépendent de votre formule et peuvent évoluer avec le produit.' },
    ] },
    { h: 'Votre compte', blocks: [
      { ul: [
        'Fournissez des informations exactes et vérifiez votre adresse e-mail.',
        'Gardez votre mot de passe et vos codes de vérification confidentiels, et activez la double authentification.',
        'Vous êtes responsable de l’activité de votre compte, y compris celle des membres de votre équipe et de vos clés API.',
        'Signalez-nous immédiatement tout accès non autorisé à security@waabek.com.',
      ] },
    ] },
    { h: 'Utilisation acceptable', blocks: [
      { p: 'Vous ne devez pas utiliser le Service pour :' },
      { ul: [
        'envoyer du spam ou des messages à des personnes qui n’ont pas accepté de les recevoir, ou ignorer les demandes de désinscription ;',
        'enfreindre les politiques WhatsApp de Meta ou toute loi, notamment en matière de protection des données et de marketing ;',
        'envoyer des contenus nuisibles, trompeurs, illicites ou contrefaisants ;',
        'usurper l’identité de quelqu’un ou induire en erreur sur votre identité ;',
        'attaquer, sonder ou surcharger le Service ou contourner ses protections ;',
        'revendre le Service sans accord de revendeur avec nous.',
      ] },
      { p: 'Nous pouvons suspendre les comptes ou numéros qui enfreignent ces règles et signaler à Meta les abus liés à WhatsApp.' },
    ] },
    { h: 'WhatsApp et Meta', blocks: [
      { p: 'Votre utilisation de WhatsApp est également soumise aux conditions et politiques de Meta, dont la politique WhatsApp Business. Il vous appartient d’obtenir le consentement des destinataires, de respecter les désinscriptions et d’utiliser des modèles approuvés lorsque c’est requis.' },
      { p: 'Les numéros connectés via la plateforme WhatsApp Business (Cloud API) utilisent l’API officielle de Meta. Les numéros connectés via WhatsApp Web utilisent la fonction d’appareils connectés ; WhatsApp peut restreindre ou bannir les numéros qu’il juge abusifs. Meta et WhatsApp décident des numéros, des modèles, des notes de qualité et des bannissements ; nous ne sommes pas responsables de leurs décisions.' },
    ] },
    { h: 'Vos données', blocks: [
      { p: 'Vos contacts, messages et autres contenus vous appartiennent. Vous nous autorisez à les héberger et à les traiter uniquement pour fournir le Service. Vous êtes responsable du traitement de ces données et nous les traitons pour votre compte, comme l’explique notre [Politique de confidentialité](/legal/privacy).' },
    ] },
    { h: 'Formules, facturation et renouvellement (site web)', blocks: [
      { ul: [
        'Les formules achetées sur le site sont payables d’avance, mensuellement ou annuellement, via Stripe.',
        'Les abonnements se renouvellent automatiquement à la fin de chaque période jusqu’à leur annulation. Vous pouvez annuler à tout moment depuis la page Facturation ; vous gardez l’accès jusqu’à la fin de la période payée et n’êtes plus débité.',
        'Une montée en gamme prend effet immédiatement ; une rétrogradation prend effet à la fin de la période en cours.',
        'Les nouveaux comptes peuvent bénéficier d’un essai gratuit des fonctionnalités payantes, sans carte. À la fin de l’essai, le compte passe automatiquement à la formule gratuite, sauf si vous vous abonnez ; rien n’est débité.',
        'Nous vous informerons de toute modification de prix au moins 30 jours avant qu’elle ne s’applique à vous.',
        'Les prix peuvent être soumis à des taxes. Les remboursements sont régis par notre [Politique de remboursement](/legal/refund).',
      ] },
    ] },
    { h: 'Abonnements intégrés (iOS)', blocks: [
      { p: 'Les abonnements achetés dans l’application WABEK pour iPhone et iPad sont vendus via l’App Store d’Apple :' },
      { ul: [
        'Le paiement est débité sur votre compte Apple ID à la confirmation de l’achat ou, si vous commencez par un essai gratuit, à la fin de l’essai.',
        'L’abonnement se renouvelle automatiquement pour la même durée et au même prix, sauf si le renouvellement automatique est désactivé au moins 24 heures avant la fin de la période en cours. Le renouvellement est débité sur votre Apple ID dans les 24 heures précédant la fin de la période en cours.',
        'Vous pouvez gérer ou annuler l’abonnement dans les réglages de votre compte App Store (Réglages → [votre nom] → Abonnements) après l’achat. Supprimer l’application ou votre compte WABEK ne l’annule pas.',
        'Les nouveaux abonnés peuvent se voir proposer un **essai gratuit de 3 jours**. Toute partie inutilisée de l’essai est perdue lors de l’achat d’un abonnement.',
        'Les remboursements des achats App Store sont gérés par Apple selon ses politiques ; demandez-les sur [reportaproblem.apple.com](https://reportaproblem.apple.com). Nous ne pouvons pas rembourser les achats App Store.',
        'Les prix sont affichés dans l’application, dans votre devise locale, avant l’achat.',
      ] },
      { p: 'Votre utilisation de l’application iOS est également régie par le [Contrat de licence d’utilisateur final standard d’Apple](' + APPLE_EULA + '), en plus des présentes conditions. Apple n’est pas responsable de l’application ni de son contenu et n’a aucune obligation d’en assurer le support.' },
    ] },
    { h: 'Disponibilité et support', blocks: [
      { p: 'Nous nous efforçons de garder WABEK disponible et annonçons les maintenances planifiées à l’avance lorsque c’est possible ; l’état actuel est publié sur [waabek.com/status](/status). Nous ne garantissons pas un service ininterrompu ou sans erreur et n’accordons pas de crédits de service pour les interruptions.' },
    ] },
    { h: 'Propriété intellectuelle', blocks: [
      { p: 'WABEK, son logiciel, son design et sa marque appartiennent à WEBEK LTD. Nous vous accordons un droit limité, non exclusif et non transférable d’utiliser le Service selon votre formule, comme précisé dans la [Licence du logiciel](/legal/license). Nous pouvons utiliser les retours que vous nous envoyez pour améliorer le Service.' },
    ] },
    { h: 'Suspension et résiliation', blocks: [
      { ul: [
        'Vous pouvez supprimer votre compte à tout moment sur le site (Settings → Security) ou dans l’application (Compte → Supprimer le compte).',
        'Nous pouvons suspendre ou fermer les comptes qui enfreignent ces conditions, mettent autrui en danger ou ne paient pas, avec un préavis lorsque c’est raisonnable.',
        'Après la fermeture, vos données sont supprimées comme indiqué dans la Politique de confidentialité, généralement sous 30 jours. Exportez d’abord vos contacts si vous en avez besoin.',
        'Un abonnement App Store doit être annulé dans les réglages de votre Apple ID.',
      ] },
    ] },
    { h: 'Exclusions et limitation de responsabilité', blocks: [
      { p: 'Le Service est fourni « en l’état ». Nous ne sommes pas responsables du contenu des messages que vous envoyez, des actions de Meta ou de WhatsApp, ni des pertes indirectes ou consécutives, y compris la perte de bénéfices, de revenus, de données ou d’activité.' },
      { p: 'Notre responsabilité totale pour toute réclamation liée au Service est limitée aux frais que vous nous avez payés au cours des trois mois précédant la réclamation.' },
      { p: 'Rien dans ces conditions ne limite la responsabilité en cas de décès ou de dommage corporel causé par négligence, de fraude, ou toute responsabilité qui ne peut légalement être limitée, ni vos droits légaux de consommateur.' },
    ] },
    { h: 'Modifications des conditions', blocks: [
      { p: 'Nous pouvons mettre à jour ces conditions. Nous vous informerons des changements importants par e-mail ou dans l’application au moins 30 jours avant leur entrée en vigueur. Si vous continuez à utiliser le Service ensuite, les nouvelles conditions s’appliquent.' },
    ] },
    { h: 'Droit applicable et litiges', blocks: [
      { p: 'Ces conditions et tout litige s’y rapportant sont régis par le droit de **l’Angleterre et du pays de Galles**, et les tribunaux d’Angleterre et du pays de Galles ont compétence exclusive. Si vous êtes un consommateur résidant en Écosse ou en Irlande du Nord, vous pouvez aussi saisir vos tribunaux locaux.' },
      { p: 'Contactez-nous d’abord à **legal@waabek.com** ; nous chercherons à résoudre tout problème sous 30 jours.' },
    ] },
    { h: 'Contact', blocks: [
      { ul: [
        '**Juridique :** legal@waabek.com · **Facturation :** billing@waabek.com · **Sécurité :** security@waabek.com',
        '**Société :** ' + COMPANY,
      ] },
    ] },
  ],
}

export const refundFr: LegalContent = {
  title: 'Politique de remboursement',
  eyebrow: 'Document juridique',
  intro: 'Comment fonctionnent l’annulation et le remboursement pour les formules achetées sur le site (Stripe) et dans l’application iOS (App Store).',
  rights: 'Tous droits réservés.',
  sections: [
    { h: 'En bref', blocks: [
      { table: { head: ['Achat', 'Remboursement', 'Comment'], rows: [
        ['Site — formule mensuelle', 'Non remboursable après la date de facturation, sauf cas ci-dessous', 'Écrire à billing@waabek.com'],
        ['Site — formule annuelle', 'Remboursement au prorata dans les 14 jours suivant le paiement, sous conditions ci-dessous', 'Écrire à billing@waabek.com'],
        ['Essai gratuit sur le site', 'Sans carte, sans débit : le compte passe à la formule gratuite à la fin', '—'],
        ['Application iOS (App Store)', 'Géré par Apple selon ses politiques', 'reportaproblem.apple.com'],
      ] } },
    ] },
    { h: 'Annulation', blocks: [
      { ul: [
        '**Site :** annulez à tout moment depuis la page Facturation. Vous gardez votre formule jusqu’à la fin de la période payée et n’êtes plus débité.',
        '**Application iOS :** annulez dans Réglages iPhone → [votre nom] → Abonnements au moins 24 heures avant la fin de la période en cours pour éviter le débit suivant. Supprimer l’application ou votre compte WABEK n’annule pas un abonnement App Store.',
      ] },
    ] },
    { h: 'Formules mensuelles (site)', blocks: [
      { p: 'Les paiements mensuels ne sont pas remboursables après la date de facturation. Nous remboursons ou créditons la période concernée si :' },
      { ul: [
        'un problème technique de notre côté vous a empêché d’utiliser le service payant pendant plus de 72 heures consécutives ;',
        'vous avez été débité deux fois pour la même période par erreur ;',
        'vous vous êtes abonné par erreur, nous l’avez signalé dans les 48 heures suivant le débit et n’avez pas utilisé les fonctionnalités payantes.',
      ] },
    ] },
    { h: 'Formules annuelles (site)', blocks: [
      { p: 'Vous pouvez demander un remboursement au prorata dans les 14 jours suivant un paiement annuel si :' },
      { ul: [
        'vous avez envoyé moins de 100 messages pendant cette période ;',
        'et le compte n’a pas été suspendu pour violation des Conditions d’utilisation.',
      ] },
      { p: 'Montant remboursé = montant payé × (mois complets non utilisés ÷ 12).' },
    ] },
    { h: 'Essais gratuits', blocks: [
      { ul: [
        '**Site :** les nouveaux comptes peuvent essayer gratuitement les fonctionnalités payantes, sans carte. Rien n’est débité ni renouvelé : à la fin de l’essai, le compte passe à la formule gratuite sauf si vous vous abonnez.',
        '**Application iOS :** les nouveaux abonnés peuvent se voir proposer un essai gratuit de 3 jours. Sauf annulation au moins 24 heures avant la fin de l’essai, l’abonnement démarre et votre Apple ID est débité. Toute partie inutilisée de l’essai est perdue lors de l’achat d’un abonnement.',
      ] },
    ] },
    { h: 'Achats App Store (iOS)', blocks: [
      { p: 'Les abonnements achetés dans l’application iOS sont facturés par Apple, et seul Apple peut les rembourser. Demandez un remboursement sur [reportaproblem.apple.com](https://reportaproblem.apple.com) ou depuis l’e-mail de reçu. Apple statue sur les remboursements selon ses politiques ; nous ne pouvons pas rembourser les achats App Store.' },
    ] },
    { h: 'Demander un remboursement (site)', blocks: [
      { p: 'Écrivez à **billing@waabek.com** en indiquant :' },
      { ul: [
        'l’adresse e-mail de votre compte WABEK ;',
        'la formule et la date du paiement ;',
        'le numéro de facture (Facturation → Gérer la facturation) ou les 4 derniers chiffres de la carte débitée ;',
        'le motif de la demande.',
      ] },
      { p: 'Nous répondons sous 3 jours ouvrés. Les remboursements acceptés sont versés sur le moyen de paiement d’origine, généralement sous 5 à 10 jours ouvrés.' },
    ] },
    { h: 'Vos droits légaux', blocks: [
      { p: 'Cette politique n’affecte pas les droits que vous tenez de la loi, notamment les droits des consommateurs lorsqu’ils s’appliquent. Elle est émise par WEBEK LTD (société n° 16326894), Londres, Royaume-Uni, et fait partie de nos [Conditions d’utilisation](/legal/terms).' },
    ] },
  ],
}
