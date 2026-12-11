// Loads mobile/brands/<WABEK_BRAND>/brand.json for app.config.js (#124).
'use strict'
const fs = require('fs')
const path = require('path')
const { validateBrand } = require('./schema')

function loadBrand(id, root = path.join(__dirname, '..')) {
  if (!/^[A-Z][A-Z0-9_]{2,29}$/.test(id)) throw new Error(`WABEK_BRAND "${id}" is not a brand key`)
  const dir = `./brands/${id}`
  const file = path.join(root, dir, 'brand.json')
  if (!fs.existsSync(file)) throw new Error(`Brand file not found: ${file}`)
  const brand = JSON.parse(fs.readFileSync(file, 'utf8'))
  const errors = validateBrand(brand)
  if (errors.length) throw new Error(`Invalid brand.json (${errors.join(', ')})`)
  if (brand.key !== id) throw new Error(`brand.json key ${brand.key} does not match WABEK_BRAND ${id}`)
  for (const f of [brand.assets.icon, brand.assets.splash]) {
    if (!fs.existsSync(path.join(root, dir, f))) throw new Error(`Brand asset missing: ${dir}/${f}`)
  }
  return { brand, dir }
}

module.exports = { loadBrand }
