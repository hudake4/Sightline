import { describe, expect, it } from 'vitest'
import { filterCommands, matchScore, stepIndex, type Command } from './commands'

const cmd = (id: string, title: string, extra: Partial<Command> = {}): Command => ({ id, title, ...extra })

describe('matchScore', () => {
  it('matches a word anywhere and requires every word of the query', () => {
    expect(matchScore('Save workspace as…', 'save as')).not.toBeNull()
    expect(matchScore('Save workspace', 'save as')).toBeNull()
    expect(matchScore('anything', '')).toBe(0)
  })

  it('ranks the start of the text above the start of a later word above the middle of a word', () => {
    const start = matchScore('Explore', 'exp') as number
    const word = matchScore('Go to Explore', 'exp') as number
    const middle = matchScore('Reexplore', 'exp') as number
    expect(start).toBeGreaterThan(word)
    expect(word).toBeGreaterThan(middle)
  })

  it('falls back to the letters in order, and fails when they are not in order', () => {
    expect(matchScore('Go to data', 'gtd')).not.toBeNull()
    expect(matchScore('Go to data', 'dtg')).toBeNull()
    expect(matchScore('Go to data', 'gtd') as number).toBeLessThan(matchScore('Go to data', 'data') as number)
  })

  it('ignores case', () => {
    expect(matchScore('Open DATA', 'open data')).not.toBeNull()
  })
})

describe('filterCommands', () => {
  const list = [
    cmd('data', 'Data', { group: 'Go to' }),
    cmd('explore', 'Explore', { group: 'Go to' }),
    cmd('open', 'Open data files…', { keys: 'Ctrl+O' }),
    cmd('save', 'Save workspace', { keywords: 'write file' }),
    cmd('saveas', 'Save workspace as…', { keywords: 'write file copy' })
  ]

  it('returns everything in the given order for an empty query', () => {
    expect(filterCommands(list, '').map((c) => c.id)).toEqual(['data', 'explore', 'open', 'save', 'saveas'])
    expect(filterCommands(list, '   ').length).toBe(5)
  })

  it('does not change the list it was given', () => {
    const copy = [...list]
    filterCommands(list, 'save')
    expect(list).toEqual(copy)
  })

  it('narrows the list by title and by group', () => {
    expect(filterCommands(list, 'save').map((c) => c.id)).toEqual(['save', 'saveas'])
    expect(filterCommands(list, 'go to explore').map((c) => c.id)).toEqual(['explore'])
  })

  it('finds a command by its keywords, after the ones that match by title', () => {
    expect(filterCommands(list, 'copy').map((c) => c.id)).toEqual(['saveas'])
    const withTitleHit = [cmd('a', 'Write something', {}), cmd('b', 'Save workspace', { keywords: 'write file' })]
    expect(filterCommands(withTitleHit, 'write').map((c) => c.id)).toEqual(['a', 'b'])
  })

  it('puts the better match first and keeps the given order for equal matches', () => {
    expect(filterCommands(list, 'data').map((c) => c.id)[0]).toBe('data')
    expect(filterCommands([cmd('x', 'Open file'), cmd('y', 'Open folder')], 'open').map((c) => c.id)).toEqual(['x', 'y'])
  })

  it('returns nothing when nothing matches', () => {
    expect(filterCommands(list, 'zzz')).toEqual([])
  })
})

describe('stepIndex', () => {
  it('moves by one and wraps at both ends', () => {
    expect(stepIndex(0, 1, 3)).toBe(1)
    expect(stepIndex(2, 1, 3)).toBe(0)
    expect(stepIndex(0, -1, 3)).toBe(2)
  })

  it('stays at 0 for an empty list', () => {
    expect(stepIndex(0, 1, 0)).toBe(0)
  })
})
