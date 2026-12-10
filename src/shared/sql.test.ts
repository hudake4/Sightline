import { describe, expect, it } from 'vitest'
import { parseSqlKey, sqlAliases, sqlBaseName, sqlKey, sqlRef, sqlResultName, sqlTables, SQL_DEFAULT_NAME, SQL_NAME_MAX } from './sql'

describe('sqlBaseName', () => {
  it('lowercases and joins words with underscores, without the extension', () => {
    expect(sqlBaseName('Retail Orders 2023.csv')).toBe('retail_orders_2023')
    expect(sqlBaseName('book.xlsx / Q1 Sales')).toBe('book_q1_sales')
    expect(sqlBaseName('orders + products (left join)')).toBe('orders_products_left_join')
  })

  it('never gives a name that starts with a digit or underscore, or looks like an internal table', () => {
    expect(sqlBaseName('2023.csv')).toBe('d_2023')
    expect(sqlBaseName('_x.csv')).toBe('x')
    expect(sqlBaseName('t_12.csv')).toBe('d_t_12')
    expect(sqlBaseName('t_12_calc.csv')).toBe('d_t_12_calc')
  })

  it('has something for a name without letters or digits, and keeps names short', () => {
    expect(sqlBaseName('???.csv')).toBe('data')
    expect(sqlBaseName('x'.repeat(300) + '.csv').length).toBeLessThanOrEqual(60)
  })

  it('keeps letters of other alphabets', () => {
    expect(sqlBaseName('données été.csv')).toBe('données_été')
  })
})

describe('sqlAliases', () => {
  it('numbers clashes in load order, whatever order the list is in', () => {
    const list = [
      { id: 'ds10', name: 'Sales.csv' },
      { id: 'ds2', name: 'sales.parquet' },
      { id: 'ds3', name: 'SALES.tsv' }
    ]
    const forward = sqlAliases(list)
    const backward = sqlAliases([...list].reverse())
    expect(forward.get('ds2')).toBe('sales')
    expect(forward.get('ds3')).toBe('sales_2')
    expect(forward.get('ds10')).toBe('sales_3')
    expect([...backward].sort()).toEqual([...forward].sort())
  })

  it('does not hand out a name that a numbered clash already took', () => {
    const aliases = sqlAliases([
      { id: 'ds1', name: 'a.csv' },
      { id: 'ds2', name: 'a.csv' },
      { id: 'ds3', name: 'a_2.csv' }
    ])
    expect(new Set(aliases.values()).size).toBe(3)
  })
})

describe('sqlRef', () => {
  it('leaves plain names alone and quotes everything else', () => {
    expect(sqlRef('orders')).toBe('orders')
    expect(sqlRef('Orders')).toBe('"Orders"')
    expect(sqlRef('order date')).toBe('"order date"')
    expect(sqlRef('select')).toBe('"select"')
    expect(sqlRef('say "hi"')).toBe('"say ""hi"""')
    expect(sqlRef('1st')).toBe('"1st"')
  })
})

describe('sqlTables', () => {
  it('lists the columns a query can use, without the codes of text columns', () => {
    const [t] = sqlTables([
      {
        id: 'ds1',
        name: 'orders.csv',
        columns: [
          { name: 'region', type: 'VARCHAR', kind: 'text' },
          { name: 'region #', type: 'INTEGER', kind: 'numeric', coded: { source: 'region', labels: ['East'] } },
          { name: 'sales', type: 'DOUBLE', kind: 'numeric' }
        ]
      }
    ])
    expect(t.alias).toBe('orders')
    expect(t.ref).toBe('orders')
    expect(t.columns.map((c) => c.name)).toEqual(['region', 'sales'])
  })
})

describe('sqlKey', () => {
  it('round-trips the name and query, whatever they hold', () => {
    const query = "SELECT 'a:b' -- c\n,\"d\""
    const key = sqlKey('My: result', query)
    expect(parseSqlKey(key)).toEqual({ name: 'My: result', query })
    expect(sqlKey('My: result', query)).toBe(key)
    expect(sqlKey('Other', query)).not.toBe(key)
  })

  it('does not take other keys for its own', () => {
    expect(parseSqlKey('C:/data/orders.csv')).toBeNull()
    expect(parseSqlKey('join:{}')).toBeNull()
    expect(parseSqlKey('sql:not json')).toBeNull()
    expect(parseSqlKey('sql:{"name":1,"query":"x"}')).toBeNull()
  })
})

describe('sqlResultName', () => {
  it('tidies whitespace, limits the length and falls back to a default', () => {
    expect(sqlResultName('  By   region\n ')).toBe('By region')
    expect(sqlResultName('')).toBe(SQL_DEFAULT_NAME)
    expect(sqlResultName(undefined)).toBe(SQL_DEFAULT_NAME)
    expect(sqlResultName(42)).toBe(SQL_DEFAULT_NAME)
    expect(sqlResultName('x'.repeat(500)).length).toBe(SQL_NAME_MAX)
  })
})
