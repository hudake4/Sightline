// Generates sample-data/retail-orders.csv (deterministic) so there is something to explore.
import { writeFileSync } from 'node:fs'

let seed = 42
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const pick = (arr, weights) => {
  const total = weights.reduce((a, b) => a + b, 0)
  let r = rand() * total
  for (let i = 0; i < arr.length; i++) if ((r -= weights[i]) < 0) return arr[i]
  return arr[arr.length - 1]
}
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())

const regions = { West: 1.15, East: 1.05, Central: 0.9, South: 0.8 }
const categories = {
  Technology: { items: ['Phone', 'Laptop', 'Monitor', 'Accessory'], price: 420, margin: 0.22 },
  Furniture: { items: ['Chair', 'Desk', 'Bookcase', 'Table'], price: 260, margin: 0.04 },
  'Office Supplies': { items: ['Paper', 'Binder', 'Pen', 'Storage'], price: 35, margin: 0.17 }
}
const segments = ['Consumer', 'Corporate', 'Home Office']
const rows = [['order_id', 'order_date', 'region', 'segment', 'category', 'product', 'quantity', 'discount', 'sales', 'profit', 'ship_days']]
const start = new Date('2022-01-01T00:00:00Z').getTime()
for (let i = 1; i <= 6000; i++) {
  const day = Math.floor(rand() * 1095)
  const growth = 1 + day / 1095 * 0.6
  const date = new Date(start + day * 86400000)
  const region = pick(Object.keys(regions), [3, 3, 2, 2])
  const cat = pick(Object.keys(categories), [3, 2, 5])
  const c = categories[cat]
  const product = c.items[Math.floor(rand() * c.items.length)]
  const quantity = 1 + Math.floor(rand() * 6)
  const discount = pick([0, 0.1, 0.2, 0.3, 0.4], [5, 2, 2, 1, 1])
  const sales = Math.max(2, c.price * Math.exp(gauss() * 0.5) * quantity * regions[region] * growth * (1 - discount))
  const profit = sales * (c.margin - discount * 0.9 + gauss() * 0.05)
  const ship = Math.max(1, Math.round(3 + gauss() * 1.5 + (region === 'South' ? 1.5 : 0)))
  const row = [`ORD-${10000 + i}`, date.toISOString().slice(0, 10), region, pick(segments, [5, 3, 2]), cat, product, quantity, discount, sales.toFixed(2), profit.toFixed(2), rand() < 0.03 ? '' : ship]
  rows.push(row)
  if (rand() < 0.005) rows.push(row) // a few duplicate rows
}
writeFileSync(new URL('../sample-data/retail-orders.csv', import.meta.url), rows.map((r) => r.join(',')).join('\n'))
console.log(`wrote ${rows.length - 1} rows`)
