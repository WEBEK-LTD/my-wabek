import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accessFromPlan } from '../plan'
import { mapWooProduct, mapWixProduct } from '../mappers'

test('plan gating: closed by default, 0 = unlimited only when commerce is on', () => {
  assert.deepEqual(accessFromPlan(null), { commerce: false, priceLists: false, maxProducts: 0, maxOrdersMonth: 0 })
  assert.deepEqual(accessFromPlan({ allow_commerce: false, allow_price_lists: true, max_products: 50 }), { commerce: false, priceLists: false, maxProducts: 0, maxOrdersMonth: 0 })
  assert.deepEqual(accessFromPlan({ allow_commerce: true, max_products: 1000, max_orders_month: 0 }), { commerce: true, priceLists: false, maxProducts: 1000, maxOrdersMonth: -1 })
  assert.deepEqual(accessFromPlan({ allow_commerce: true, allow_price_lists: true, max_products: -1, max_orders_month: -1 }), { commerce: true, priceLists: true, maxProducts: -1, maxOrdersMonth: -1 })
  assert.equal(accessFromPlan({ allow_commerce: null }).commerce, false)
})

test('WooCommerce product mapping', () => {
  const p = mapWooProduct({
    id: 51, name: 'Mug', sku: 'MUG-1', price: '45', regular_price: '60', sale_price: '45', status: 'publish',
    short_description: '<p>Nice &amp; big</p>', images: [{ src: 'https://shop.example/mug.jpg' }], permalink: 'https://shop.example/mug',
    manage_stock: true, stock_quantity: 3, categories: [{ name: 'Kitchen' }],
  }, 'EGP')
  assert.equal(p.external_id, '51')
  assert.equal(p.price, 45)
  assert.equal(p.compare_at_price, 60)
  assert.equal(p.description, 'Nice & big')
  assert.equal(p.track_inventory, true)
  assert.equal(p.stock_qty, 3)
  const out = mapWooProduct({ id: 2, name: 'X', price: '10', status: 'publish', manage_stock: false, stock_status: 'outofstock' }, 'EGP')
  assert.equal(out.track_inventory, true)
  assert.equal(out.stock_qty, 0)
})

test('Wix product mapping', () => {
  const p = mapWixProduct({
    id: 'abc', name: 'Shirt', sku: 'S1', visible: true, priceData: { currency: 'AED', price: 100, discountedPrice: 80 },
    media: { mainMedia: { image: { url: 'https://static.wixstatic.com/x.jpg' } } }, productPageUrl: { base: 'https://site.com/', path: '/product-page/shirt' },
    stock: { trackInventory: false, inStock: true },
  }, 'USD')
  assert.equal(p.currency, 'AED')
  assert.equal(p.price, 80)
  assert.equal(p.compare_at_price, 100)
  assert.equal(p.product_url, 'https://site.com/product-page/shirt')
  assert.equal(p.track_inventory, false)
})
