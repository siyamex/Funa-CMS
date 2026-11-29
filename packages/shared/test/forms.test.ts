import { describe, expect, test } from 'bun:test'
import {
  type AstNode,
  checkSubmission,
  formDefinitionOf,
  formsIn,
  MAX_FORM_FIELDS,
  MAX_SHORT_ANSWER,
  newFormKey,
} from '../src'

const field = (name: string, kind: string, extra: Record<string, unknown> = {}): AstNode => ({
  type: 'formField',
  attrs: { name, kind, label: `The ${name}`, ...extra },
})
const form = (...content: AstNode[]): AstNode => ({
  type: 'form',
  attrs: { formId: 'abcdefghij012345', name: 'Contact' },
  content,
})
const definition = (...content: AstNode[]) => {
  const found = formDefinitionOf(form(...content))
  if (!found) throw new Error('No form')
  return found
}
const sent = (entries: Record<string, string | string[]>) =>
  new Map(
    Object.entries(entries).map(([name, value]) => [name, Array.isArray(value) ? value : [value]]),
  )

describe('a form’s definition', () => {
  test('keeps usable fields only: named once, of a known kind, choices where needed', () => {
    const found = definition(
      field('name', 'text', { required: true }),
      field('name', 'email'),
      field('Bad name', 'text'),
      field('colour', 'colour'),
      field('topic', 'select', { options: [' Sales ', 'Sales', '', 'Help', 7] }),
      field('empty', 'radio', { options: [] }),
      { type: 'paragraph' },
    )
    expect(found.fields.map((each) => each.name)).toEqual(['name', 'topic'])
    expect(found.fields[1]?.options).toEqual(['Sales', 'Help'])
    expect(found.submitLabel).toBe('Send')
    expect(found.successMessage).toContain('Thank you')
  })

  test('is null for anything that isn’t a form, or has no proper id', () => {
    expect(formDefinitionOf({ type: 'paragraph' })).toBeNull()
    expect(formDefinitionOf({ type: 'form', attrs: { formId: 'short' } })).toBeNull()
  })

  test('stops at the limit, and is found anywhere in a page', () => {
    const many = Array.from({ length: MAX_FORM_FIELDS + 5 }, (_, n) => field(`field${n}`, 'text'))
    expect(definition(...many).fields).toHaveLength(MAX_FORM_FIELDS)
    const nested = {
      type: 'section',
      content: [{ type: 'column', content: [form(field('name', 'text'))] }],
    }
    expect(formsIn([nested]).map((each) => each.id)).toEqual(['abcdefghij012345'])
  })

  test('new keys are of the right shape, and a field’s starts with a letter', () => {
    for (let n = 0; n < 50; n += 1) {
      expect(newFormKey(16)).toMatch(/^[a-z][a-z0-9]{15}$/)
      expect(newFormKey(10)).toMatch(/^[a-z][a-z0-9]{9}$/)
    }
  })
})

describe('checking what was sent', () => {
  const contact = definition(
    field('who', 'text', { required: true }),
    field('mail', 'email', { required: true }),
    field('phone', 'phone'),
    field('count', 'number'),
    field('day', 'date'),
    field('topic', 'select', { options: ['Sales', 'Help'] }),
    field('size', 'radio', { options: ['S', 'M'] }),
    field('extras', 'checkboxes', { options: ['Gift wrap', 'Card'] }),
    field('agree', 'checkbox', { required: true }),
    field('note', 'textarea'),
    field('photo', 'file'),
  )

  test('keeps good answers, labelled as asked, and leaves out what wasn’t asked', () => {
    const { answers, errors } = checkSubmission(
      contact,
      sent({
        who: ' Ada ',
        mail: 'ada@example.com',
        phone: '+44 20 7946 0000',
        count: '-2.5',
        day: '2026-02-28',
        topic: 'Help',
        size: 'M',
        extras: ['Card', 'Gift wrap', 'Card'],
        agree: 'yes',
        note: 'Line one\nLine two',
        sneaky: 'not asked',
      }),
      [{ field: 'photo', name: 'me.png', size: 1000, type: 'image/png' }],
    )
    expect(errors).toEqual({})
    expect(answers.map((answer) => [answer.name, answer.value])).toEqual([
      ['who', 'Ada'],
      ['mail', 'ada@example.com'],
      ['phone', '+44 20 7946 0000'],
      ['count', '-2.5'],
      ['day', '2026-02-28'],
      ['topic', 'Help'],
      ['size', 'M'],
      ['extras', ['Card', 'Gift wrap']],
      ['agree', 'Yes'],
      ['note', 'Line one\nLine two'],
      ['photo', 'me.png'],
    ])
    expect(answers[0]?.label).toBe('The who')
  })

  test('says what’s wrong with each answer that needs another look', () => {
    const { errors } = checkSubmission(
      contact,
      sent({
        who: '   ',
        mail: 'not an address',
        phone: 'call me',
        count: '1e9',
        day: '2026-02-30',
        topic: 'Something else',
        size: ['S', 'M'],
        extras: ['Gift wrap', 'Balloons'],
        note: 'x'.repeat(5001),
      }),
      [{ field: 'photo', name: 'run.exe', size: 1000, type: null }],
    )
    expect(Object.keys(errors).sort()).toEqual(
      [
        'agree',
        'count',
        'day',
        'extras',
        'mail',
        'note',
        'phone',
        'photo',
        'size',
        'topic',
        'who',
      ].sort(),
    )
    expect(errors['who']).toBe('This one is needed.')
    expect(errors['photo']).toContain('PDF')
  })

  test('short answers have a limit, and files have a size and a count', () => {
    const one = definition(field('who', 'text'), field('first', 'file'), field('second', 'file'))
    expect(
      checkSubmission(one, sent({ who: 'x'.repeat(MAX_SHORT_ANSWER + 1) }), []).errors['who'],
    ).toContain('under')
    const big = checkSubmission(one, sent({}), [
      { field: 'first', name: 'big.pdf', size: 11 * 1024 * 1024, type: 'application/pdf' },
    ])
    expect(big.errors['first']).toContain('10 MB')
    const two = checkSubmission(one, sent({}), [
      { field: 'first', name: 'a.pdf', size: 1, type: 'application/pdf' },
      { field: 'first', name: 'b.pdf', size: 1, type: 'application/pdf' },
    ])
    expect(two.errors['first']).toBe('Choose one file.')
  })
})
