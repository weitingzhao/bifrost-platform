import { describe, expect, it } from 'vitest'
import type { RegisterLaw } from '@/api/lawRegister'
import { lawClauses, lawTitle, lawsByLevel } from '../lawBookModel'

// Design log 2026-12-01: a law was shown as one unbroken block of text; it reads as a title and its clauses.

describe('law book', () => {
  const text = '法的框架。 一、法源：只有名录算。 二、分层：0 道、1 根本法。 三、法条的样子：写清层级。'

  it('takes the title before the first clause', () => {
    expect(lawTitle(text)).toBe('法的框架')
    expect(lawTitle('能撤就不批；下面是细则')).toBe('能撤就不批')
  })

  it('splits the body into its numbered clauses', () => {
    expect(lawClauses(text).map(c => c.mark)).toEqual(['一', '二', '三'])
    expect(lawClauses(text)[1].text).toBe('分层：0 道、1 根本法。')
  })

  it('keeps a law without clauses as one paragraph after its title', () => {
    expect(lawClauses('只认系统产的数。看得见才算。')).toEqual([{ mark: null, text: '看得见才算。' }])
  })

  it('groups laws in force by level and leaves out empty levels', () => {
    const law = (law: string, level?: number): RegisterLaw => ({ law, version: 1, op: 'add', text: 't', status: '', source: '', at: '', state: '现行', ...(level != null ? { frame: { level } } : {}) })
    const groups = lawsByLevel([law('1', 2), law('2', 0), law('3')], [{ level: 0, name: '道', meaning: '' }, { level: 1, name: '根本法', meaning: '' }, { level: 2, name: '基本法', meaning: '' }])
    expect(groups.map(g => [g.level, g.laws.map(l => l.law)])).toEqual([[0, ['2']], [2, ['1']], [null, ['3']]])
  })
})
