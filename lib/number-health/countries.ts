// Recipient country from a phone number (E.164 calling code), with a default
// time zone and Meta's pricing market. Pure (browser + server).
//
// Countries with several time zones get their most populous one (US →
// New York, BR → São Paulo, RU → Moscow, AU → Sydney, ID → Jakarta, MX →
// Mexico City). NANP (+1) numbers are read as US.

import { isHiddenNumber, waUserId } from '../channels/types'

type Region = 'NA' | 'LATAM' | 'WE' | 'CEE' | 'AF' | 'ME' | 'APAC'
type Row = [code: string, iso2: string, tz: string, region: Region]

const ROWS: Row[] = [
  ['1', 'US', 'America/New_York', 'NA'],
  ['7', 'RU', 'Europe/Moscow', 'CEE'], ['76', 'KZ', 'Asia/Almaty', 'CEE'], ['77', 'KZ', 'Asia/Almaty', 'CEE'],
  ['20', 'EG', 'Africa/Cairo', 'AF'], ['27', 'ZA', 'Africa/Johannesburg', 'AF'],
  ['30', 'GR', 'Europe/Athens', 'WE'], ['31', 'NL', 'Europe/Amsterdam', 'WE'], ['32', 'BE', 'Europe/Brussels', 'WE'],
  ['33', 'FR', 'Europe/Paris', 'WE'], ['34', 'ES', 'Europe/Madrid', 'WE'], ['36', 'HU', 'Europe/Budapest', 'CEE'],
  ['39', 'IT', 'Europe/Rome', 'WE'], ['40', 'RO', 'Europe/Bucharest', 'CEE'], ['41', 'CH', 'Europe/Zurich', 'WE'],
  ['43', 'AT', 'Europe/Vienna', 'WE'], ['44', 'GB', 'Europe/London', 'WE'], ['45', 'DK', 'Europe/Copenhagen', 'WE'],
  ['46', 'SE', 'Europe/Stockholm', 'WE'], ['47', 'NO', 'Europe/Oslo', 'WE'], ['48', 'PL', 'Europe/Warsaw', 'CEE'],
  ['49', 'DE', 'Europe/Berlin', 'WE'],
  ['51', 'PE', 'America/Lima', 'LATAM'], ['52', 'MX', 'America/Mexico_City', 'LATAM'], ['53', 'CU', 'America/Havana', 'LATAM'],
  ['54', 'AR', 'America/Argentina/Buenos_Aires', 'LATAM'], ['55', 'BR', 'America/Sao_Paulo', 'LATAM'],
  ['56', 'CL', 'America/Santiago', 'LATAM'], ['57', 'CO', 'America/Bogota', 'LATAM'], ['58', 'VE', 'America/Caracas', 'LATAM'],
  ['60', 'MY', 'Asia/Kuala_Lumpur', 'APAC'], ['61', 'AU', 'Australia/Sydney', 'APAC'], ['62', 'ID', 'Asia/Jakarta', 'APAC'],
  ['63', 'PH', 'Asia/Manila', 'APAC'], ['64', 'NZ', 'Pacific/Auckland', 'APAC'], ['65', 'SG', 'Asia/Singapore', 'APAC'],
  ['66', 'TH', 'Asia/Bangkok', 'APAC'], ['81', 'JP', 'Asia/Tokyo', 'APAC'], ['82', 'KR', 'Asia/Seoul', 'APAC'],
  ['84', 'VN', 'Asia/Ho_Chi_Minh', 'APAC'], ['86', 'CN', 'Asia/Shanghai', 'APAC'],
  ['90', 'TR', 'Europe/Istanbul', 'CEE'], ['91', 'IN', 'Asia/Kolkata', 'APAC'], ['92', 'PK', 'Asia/Karachi', 'APAC'],
  ['93', 'AF', 'Asia/Kabul', 'APAC'], ['94', 'LK', 'Asia/Colombo', 'APAC'], ['95', 'MM', 'Asia/Yangon', 'APAC'],
  ['98', 'IR', 'Asia/Tehran', 'ME'],
  ['211', 'SS', 'Africa/Juba', 'AF'], ['212', 'MA', 'Africa/Casablanca', 'AF'], ['213', 'DZ', 'Africa/Algiers', 'AF'],
  ['216', 'TN', 'Africa/Tunis', 'AF'], ['218', 'LY', 'Africa/Tripoli', 'AF'], ['220', 'GM', 'Africa/Banjul', 'AF'],
  ['221', 'SN', 'Africa/Dakar', 'AF'], ['222', 'MR', 'Africa/Nouakchott', 'AF'], ['223', 'ML', 'Africa/Bamako', 'AF'],
  ['224', 'GN', 'Africa/Conakry', 'AF'], ['225', 'CI', 'Africa/Abidjan', 'AF'], ['226', 'BF', 'Africa/Ouagadougou', 'AF'],
  ['227', 'NE', 'Africa/Niamey', 'AF'], ['228', 'TG', 'Africa/Lome', 'AF'], ['229', 'BJ', 'Africa/Porto-Novo', 'AF'],
  ['230', 'MU', 'Indian/Mauritius', 'AF'], ['231', 'LR', 'Africa/Monrovia', 'AF'], ['232', 'SL', 'Africa/Freetown', 'AF'],
  ['233', 'GH', 'Africa/Accra', 'AF'], ['234', 'NG', 'Africa/Lagos', 'AF'], ['235', 'TD', 'Africa/Ndjamena', 'AF'],
  ['236', 'CF', 'Africa/Bangui', 'AF'], ['237', 'CM', 'Africa/Douala', 'AF'], ['241', 'GA', 'Africa/Libreville', 'AF'],
  ['242', 'CG', 'Africa/Brazzaville', 'AF'], ['243', 'CD', 'Africa/Kinshasa', 'AF'], ['244', 'AO', 'Africa/Luanda', 'AF'],
  ['249', 'SD', 'Africa/Khartoum', 'AF'], ['250', 'RW', 'Africa/Kigali', 'AF'], ['251', 'ET', 'Africa/Addis_Ababa', 'AF'],
  ['252', 'SO', 'Africa/Mogadishu', 'AF'], ['253', 'DJ', 'Africa/Djibouti', 'AF'], ['254', 'KE', 'Africa/Nairobi', 'AF'],
  ['255', 'TZ', 'Africa/Dar_es_Salaam', 'AF'], ['256', 'UG', 'Africa/Kampala', 'AF'], ['257', 'BI', 'Africa/Bujumbura', 'AF'],
  ['258', 'MZ', 'Africa/Maputo', 'AF'], ['260', 'ZM', 'Africa/Lusaka', 'AF'], ['261', 'MG', 'Indian/Antananarivo', 'AF'],
  ['263', 'ZW', 'Africa/Harare', 'AF'], ['264', 'NA', 'Africa/Windhoek', 'AF'], ['265', 'MW', 'Africa/Blantyre', 'AF'],
  ['266', 'LS', 'Africa/Maseru', 'AF'], ['267', 'BW', 'Africa/Gaborone', 'AF'], ['268', 'SZ', 'Africa/Mbabane', 'AF'],
  ['269', 'KM', 'Indian/Comoro', 'AF'],
  ['351', 'PT', 'Europe/Lisbon', 'WE'], ['352', 'LU', 'Europe/Luxembourg', 'WE'], ['353', 'IE', 'Europe/Dublin', 'WE'],
  ['354', 'IS', 'Atlantic/Reykjavik', 'WE'], ['355', 'AL', 'Europe/Tirane', 'CEE'], ['356', 'MT', 'Europe/Malta', 'WE'],
  ['357', 'CY', 'Asia/Nicosia', 'WE'], ['358', 'FI', 'Europe/Helsinki', 'WE'], ['359', 'BG', 'Europe/Sofia', 'CEE'],
  ['370', 'LT', 'Europe/Vilnius', 'CEE'], ['371', 'LV', 'Europe/Riga', 'CEE'], ['372', 'EE', 'Europe/Tallinn', 'CEE'],
  ['373', 'MD', 'Europe/Chisinau', 'CEE'], ['374', 'AM', 'Asia/Yerevan', 'CEE'], ['375', 'BY', 'Europe/Minsk', 'CEE'],
  ['376', 'AD', 'Europe/Andorra', 'WE'], ['377', 'MC', 'Europe/Monaco', 'WE'], ['380', 'UA', 'Europe/Kyiv', 'CEE'],
  ['381', 'RS', 'Europe/Belgrade', 'CEE'], ['382', 'ME', 'Europe/Podgorica', 'CEE'], ['383', 'XK', 'Europe/Belgrade', 'CEE'],
  ['385', 'HR', 'Europe/Zagreb', 'CEE'], ['386', 'SI', 'Europe/Ljubljana', 'CEE'], ['387', 'BA', 'Europe/Sarajevo', 'CEE'],
  ['389', 'MK', 'Europe/Skopje', 'CEE'], ['420', 'CZ', 'Europe/Prague', 'CEE'], ['421', 'SK', 'Europe/Bratislava', 'CEE'],
  ['423', 'LI', 'Europe/Vaduz', 'WE'],
  ['501', 'BZ', 'America/Belize', 'LATAM'], ['502', 'GT', 'America/Guatemala', 'LATAM'], ['503', 'SV', 'America/El_Salvador', 'LATAM'],
  ['504', 'HN', 'America/Tegucigalpa', 'LATAM'], ['505', 'NI', 'America/Managua', 'LATAM'], ['506', 'CR', 'America/Costa_Rica', 'LATAM'],
  ['507', 'PA', 'America/Panama', 'LATAM'], ['509', 'HT', 'America/Port-au-Prince', 'LATAM'], ['591', 'BO', 'America/La_Paz', 'LATAM'],
  ['592', 'GY', 'America/Guyana', 'LATAM'], ['593', 'EC', 'America/Guayaquil', 'LATAM'], ['595', 'PY', 'America/Asuncion', 'LATAM'],
  ['597', 'SR', 'America/Paramaribo', 'LATAM'], ['598', 'UY', 'America/Montevideo', 'LATAM'],
  ['673', 'BN', 'Asia/Brunei', 'APAC'], ['852', 'HK', 'Asia/Hong_Kong', 'APAC'], ['853', 'MO', 'Asia/Macau', 'APAC'],
  ['855', 'KH', 'Asia/Phnom_Penh', 'APAC'], ['856', 'LA', 'Asia/Vientiane', 'APAC'], ['880', 'BD', 'Asia/Dhaka', 'APAC'],
  ['886', 'TW', 'Asia/Taipei', 'APAC'], ['960', 'MV', 'Indian/Maldives', 'APAC'], ['961', 'LB', 'Asia/Beirut', 'ME'],
  ['962', 'JO', 'Asia/Amman', 'ME'], ['963', 'SY', 'Asia/Damascus', 'ME'], ['964', 'IQ', 'Asia/Baghdad', 'ME'],
  ['965', 'KW', 'Asia/Kuwait', 'ME'], ['966', 'SA', 'Asia/Riyadh', 'ME'], ['967', 'YE', 'Asia/Aden', 'ME'],
  ['968', 'OM', 'Asia/Muscat', 'ME'], ['970', 'PS', 'Asia/Gaza', 'ME'], ['971', 'AE', 'Asia/Dubai', 'ME'],
  ['972', 'IL', 'Asia/Jerusalem', 'ME'], ['973', 'BH', 'Asia/Bahrain', 'ME'], ['974', 'QA', 'Asia/Qatar', 'ME'],
  ['976', 'MN', 'Asia/Ulaanbaatar', 'APAC'], ['977', 'NP', 'Asia/Kathmandu', 'APAC'], ['992', 'TJ', 'Asia/Dushanbe', 'APAC'],
  ['993', 'TM', 'Asia/Ashgabat', 'APAC'], ['994', 'AZ', 'Asia/Baku', 'CEE'], ['995', 'GE', 'Asia/Tbilisi', 'CEE'],
  ['996', 'KG', 'Asia/Bishkek', 'APAC'], ['998', 'UZ', 'Asia/Tashkent', 'APAC'],
]

const BY_CODE = new Map(ROWS.map(r => [r[0], r]))

/** Meta pricing markets with their own rate (the rest fall into a regional "Rest of …" market). */
export const NAMED_MARKETS = [
  'AR', 'BR', 'CL', 'CO', 'EG', 'FR', 'DE', 'IN', 'ID', 'IL', 'IT', 'MY', 'MX', 'NL', 'NG', 'PK', 'PE', 'RU',
  'SA', 'ZA', 'ES', 'TR', 'AE', 'GB',
] as const
export const REGIONAL_MARKETS = [
  'NORTH_AMERICA', 'REST_OF_AFRICA', 'REST_OF_ASIA_PACIFIC', 'REST_OF_CEE', 'REST_OF_LATAM',
  'REST_OF_MIDDLE_EAST', 'REST_OF_WESTERN_EUROPE', 'OTHER',
] as const
export const ALL_MARKETS: string[] = [...NAMED_MARKETS, ...REGIONAL_MARKETS]

const REGION_MARKET: Record<Region, string> = {
  NA: 'NORTH_AMERICA', LATAM: 'REST_OF_LATAM', WE: 'REST_OF_WESTERN_EUROPE', CEE: 'REST_OF_CEE',
  AF: 'REST_OF_AFRICA', ME: 'REST_OF_MIDDLE_EAST', APAC: 'REST_OF_ASIA_PACIFIC',
}

export interface PhoneCountry { iso2: string; tz: string; market: string; code: string }

export function digitsOnly(phone: unknown): string {
  return String(phone || '').split('@')[0].replace(/\D/g, '')
}

function countryOf([code, iso2, tz, region]: (typeof ROWS)[number]): PhoneCountry {
  return { iso2, tz, market: (NAMED_MARKETS as readonly string[]).includes(iso2) ? iso2 : REGION_MARKET[region], code }
}

/** Longest calling-code match (up to 3 digits). null when unknown. */
export function countryOfPhone(phone: unknown): PhoneCountry | null {
  // A hidden number has no calling code. Meta's own id starts with the country ("TR.1234…@lid").
  if (isHiddenNumber(phone)) {
    const row = ROWS.find(r => r[1] === waUserId(phone)?.slice(0, 2))
    return row ? countryOf(row) : null
  }
  const d = digitsOnly(phone)
  if (d.length < 7) return null
  for (let len = 3; len >= 1; len--) {
    const row = BY_CODE.get(d.slice(0, len))
    if (row) return countryOf(row)
  }
  return null
}

export function marketOfPhone(phone: unknown): string {
  return countryOfPhone(phone)?.market || 'OTHER'
}

/** Countries where Ramadan mode applies by default (Muslim-majority populations). */
export const RAMADAN_COUNTRIES = new Set([
  'EG', 'MA', 'DZ', 'TN', 'LY', 'SD', 'MR', 'SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'YE', 'JO', 'IQ', 'SY', 'LB', 'PS',
  'TR', 'PK', 'BD', 'ID', 'MY', 'BN', 'AF', 'IR', 'AZ', 'KZ', 'UZ', 'TJ', 'TM', 'KG', 'SN', 'ML', 'NE', 'GM', 'GN',
  'SO', 'DJ', 'KM', 'MV', 'AL', 'XK', 'TD', 'BF', 'SL',
])

/** Calling codes with their country, for pickers (Kazakhstan shares 7 with Russia). */
export const CALLING_CODES = ROWS.filter(r => r[0] !== '76' && r[0] !== '77').map(([code, iso2]) => ({ code, iso2 }))

/** ISO-2 codes we know, for pickers. */
export const KNOWN_COUNTRIES: string[] = Array.from(new Set(ROWS.map(r => r[1]))).sort()
