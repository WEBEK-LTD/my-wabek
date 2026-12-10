// Provider id → connector module (and its OAuth spec, when it connects through OAuth).
import type { AccountingConnector, CrmConnector, OAuthSpec, ProviderId, ShippingConnector, StoreConnector } from '../types'
import * as salla from './salla'
import * as zid from './zid'
import * as shopify from './shopify'
import * as trendyol from './trendyol'
import * as ikas from './ikas'
import * as aramex from './aramex'
import * as smsa from './smsa'
import * as bosta from './bosta'
import * as yurtici from './yurtici'
import * as mng from './mng'
import * as daftra from './daftra'
import * as qoyod from './qoyod'
import * as xero from './xero'
import * as quickbooks from './quickbooks'
import * as foodics from './foodics'
import * as odoo from './odoo'
import * as zoho_crm from './zoho_crm'

export const STORE_CONNECTORS: Partial<Record<ProviderId, StoreConnector>> = {
  salla: salla.connector, zid: zid.connector, shopify: shopify.connector, trendyol: trendyol.connector, ikas: ikas.connector,
}
export const SHIPPING_CONNECTORS: Partial<Record<ProviderId, ShippingConnector>> = {
  aramex: aramex.connector, smsa: smsa.connector, bosta: bosta.connector, yurtici: yurtici.connector, mng: mng.connector,
}
export const ACCOUNTING_CONNECTORS: Partial<Record<ProviderId, AccountingConnector>> = {
  daftra: daftra.connector, qoyod: qoyod.connector, xero: xero.connector, quickbooks: quickbooks.connector, foodics: foodics.connector,
}
export const CRM_CONNECTORS: Partial<Record<ProviderId, CrmConnector>> = {
  odoo: odoo.connector, zoho_crm: zoho_crm.connector,
}
export const OAUTH_SPECS: Partial<Record<ProviderId, OAuthSpec>> = {
  salla: salla.oauth, zid: zid.oauth, xero: xero.oauth, quickbooks: quickbooks.oauth, foodics: foodics.oauth, zoho_crm: zoho_crm.oauth,
}

export function anyConnector(id: ProviderId) {
  return STORE_CONNECTORS[id] || SHIPPING_CONNECTORS[id] || ACCOUNTING_CONNECTORS[id] || CRM_CONNECTORS[id] || null
}
