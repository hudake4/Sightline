// Generates sample-data/products.csv, a lookup table that joins to retail-orders.csv on `product`.
// "Storage" is left out (orders with no product match) and two products were never ordered, so every
// join type gives a different result. `category` also exists in retail-orders.csv (a name collision),
// and `product_code` is numeric, so joining it to the text `product` column shows the type-mismatch error.
import { writeFileSync } from 'node:fs'

const rows = [
  ['product', 'product_code', 'category', 'brand', 'supplier', 'unit_cost', 'launch_date'],
  ['Phone', 1001, 'Technology', 'Lumen', 'Northwind Devices', 310, '2019-09-12'],
  ['Laptop', 1002, 'Technology', 'Lumen', 'Northwind Devices', 640, '2018-05-03'],
  ['Monitor', 1003, 'Technology', 'Clearview', 'Pacific Displays', 180, '2017-11-20'],
  ['Accessory', 1004, 'Technology', 'Clearview', 'Pacific Displays', 22, '2016-02-08'],
  ['Chair', 2001, 'Furniture', 'Oakline', 'Harbor Furnishings', 95, '2015-06-30'],
  ['Desk', 2002, 'Furniture', 'Oakline', 'Harbor Furnishings', 210, '2015-06-30'],
  ['Bookcase', 2003, 'Furniture', 'Timberly', 'Harbor Furnishings', 140, '2018-01-15'],
  ['Table', 2004, 'Furniture', 'Timberly', 'Summit Woodworks', 260, '2020-03-02'],
  ['Paper', 3001, 'Office Supplies', 'Penwick', 'Summit Office Co', 4, '2014-01-01'],
  ['Binder', 3002, 'Office Supplies', 'Penwick', 'Summit Office Co', 3, '2014-01-01'],
  ['Pen', 3003, 'Office Supplies', 'Inkwell', 'Summit Office Co', 1.5, '2016-08-22'],
  ['Tablet', 1005, 'Technology', 'Lumen', 'Northwind Devices', 290, '2023-04-18'],
  ['Whiteboard', 3004, 'Office Supplies', 'Inkwell', 'Summit Office Co', 45, '2023-09-05']
]
writeFileSync(new URL('../sample-data/products.csv', import.meta.url), rows.map((r) => r.join(',')).join('\n'))
console.log(`wrote ${rows.length - 1} products`)
