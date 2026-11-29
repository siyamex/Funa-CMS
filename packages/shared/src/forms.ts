import { z } from 'zod'
import type { AstNode } from './ast'

/**
 * Forms built in the page builder, and what's sent with them. A form's fields are defined where it is,
 * in the page, so what the site accepts is exactly what the page shows: the server reads the published
 * form to check each submission, and nothing else gets through.
 */

export const formFieldKinds = [
  'text',
  'email',
  'phone',
  'textarea',
  'number',
  'date',
  'select',
  'radio',
  'checkbox',
  'checkboxes',
  'file',
] as const
export type FormFieldKind = (typeof formFieldKinds)[number]

/** Kinds that offer a list of choices. */
export const choiceKinds: readonly FormFieldKind[] = ['select', 'radio', 'checkboxes']

export const MAX_FORM_FIELDS = 30
export const MAX_FIELD_OPTIONS = 30
export const MAX_FIELD_LABEL = 200
export const MAX_FIELD_HELP = 300
export const MAX_OPTION_LENGTH = 120
export const MAX_SHORT_ANSWER = 500
export const MAX_LONG_ANSWER = 5000
export const MAX_FORM_NAME = 120
export const MAX_SUCCESS_MESSAGE = 300
/** Per file, and per submission. */
export const MAX_FORM_FILE_BYTES = 10 * 1024 * 1024
export const MAX_FORM_FILES = 5
/** What may be attached: pictures and PDFs, checked by their content, not their name. */
export const formFileTypes = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
] as const

/** The hidden field naming the form a page sends. */
export const FORM_ID_FIELD = 'of_form'
/**
 * The field people never see, and a bot fills in like any other. The page draws it and the server
 * reads it by this one name, so the two can't drift apart.
 */
export const FORM_TRAP_FIELD = 'of_website'

/** A form's id, made when it's added to a page, and kept by it. 16 lower-case letters and digits. */
export const FORM_ID = /^[a-z0-9]{16}$/
/** A field's name within its form. */
export const FIELD_NAME = /^[a-z][a-z0-9]{2,23}$/

export function newFormKey(length: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  let key = ''
  for (const byte of bytes) key += alphabet[byte % alphabet.length]
  // A field's name starts with a letter.
  return /^[a-z]/.test(key) ? key : `f${key.slice(1)}`
}

export interface FormField {
  name: string
  kind: FormFieldKind
  label: string
  required: boolean
  placeholder: string
  help: string
  options: string[]
}

export interface FormDefinition {
  id: string
  name: string
  submitLabel: string
  successMessage: string
  fields: FormField[]
}

type Attrs = Record<string, unknown> | undefined
type Node = AstNode

const text = (attrs: Attrs, key: string, max: number, otherwise = '') => {
  const value = attrs?.[key]
  return typeof value === 'string' ? value.trim().slice(0, max) : otherwise
}

/**
 * A form's definition from its node in a document, with anything unusable left out: fields without a
 * proper name or kind, repeated names, choices beyond the limit. Null for something that isn't a form.
 */
export function formDefinitionOf(node: Node): FormDefinition | null {
  if (node.type !== 'form') return null
  const id = node.attrs?.['formId']
  if (typeof id !== 'string' || !FORM_ID.test(id)) return null
  const seen = new Set<string>()
  const fields: FormField[] = []
  for (const child of node.content ?? []) {
    if (fields.length >= MAX_FORM_FIELDS) break
    if (child.type !== 'formField') continue
    const { attrs } = child
    const name = attrs?.['name']
    const kind = attrs?.['kind']
    if (typeof name !== 'string' || !FIELD_NAME.test(name) || seen.has(name)) continue
    if (typeof kind !== 'string' || !(formFieldKinds as readonly string[]).includes(kind)) continue
    seen.add(name)
    const rawOptions = Array.isArray(attrs?.['options']) ? attrs['options'] : []
    const options = [
      ...new Set(
        rawOptions
          .filter((option): option is string => typeof option === 'string')
          .map((option) => option.trim().slice(0, MAX_OPTION_LENGTH))
          .filter((option) => option !== ''),
      ),
    ].slice(0, MAX_FIELD_OPTIONS)
    // A list of choices with no choices can't be answered.
    if (choiceKinds.includes(kind as FormFieldKind) && options.length === 0) continue
    fields.push({
      name,
      kind: kind as FormFieldKind,
      label: text(attrs, 'label', MAX_FIELD_LABEL) || name,
      required: attrs?.['required'] === true,
      placeholder: text(attrs, 'placeholder', MAX_FIELD_LABEL),
      help: text(attrs, 'help', MAX_FIELD_HELP),
      options,
    })
  }
  return {
    id,
    name: text(node.attrs, 'name', MAX_FORM_NAME) || 'Form',
    submitLabel: text(node.attrs, 'submitLabel', 60) || 'Send',
    successMessage:
      text(node.attrs, 'successMessage', MAX_SUCCESS_MESSAGE) ||
      'Thank you. Your message has been sent.',
    fields,
  }
}

/** Every form in a document, by id, wherever it sits. */
export function formsIn(content: readonly Node[]): FormDefinition[] {
  const found: FormDefinition[] = []
  const visit = (node: Node) => {
    const form = formDefinitionOf(node)
    if (form) found.push(form)
    else for (const child of node.content ?? []) visit(child)
  }
  for (const node of content) visit(node)
  return found
}

/** One answer as kept: the field's label then, so it reads the same if the form changes later. */
export interface FormAnswer {
  name: string
  label: string
  kind: FormFieldKind
  /** One value; several for `checkboxes`; file names for `file`. */
  value: string | string[]
}

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/
const PHONE = /^\+?[0-9 ().-]{5,30}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const NUMBER = /^-?\d{1,15}(?:\.\d{1,6})?$/

/** A file sent with a form, before it's stored: its name, size and type as sniffed from its bytes. */
export interface SentFile {
  field: string
  name: string
  size: number
  type: string | null
}

/**
 * Checks what was sent against the form: required answers, kinds, lengths, and choices that are the
 * form's own. Returns the answers to keep, or a message for each field that's wrong.
 */
export function checkSubmission(
  form: FormDefinition,
  sent: ReadonlyMap<string, string[]>,
  files: readonly SentFile[],
): { answers: FormAnswer[]; errors: Record<string, string> } {
  const answers: FormAnswer[] = []
  const errors: Record<string, string> = {}
  let fileCount = 0
  for (const field of form.fields) {
    const values = (sent.get(field.name) ?? [])
      .map((value) => value.trim())
      .filter((value) => value !== '')
    const first = values[0] ?? ''
    const missing = () => {
      if (field.required) errors[field.name] = 'This one is needed.'
    }
    switch (field.kind) {
      case 'file': {
        const mine = files.filter((file) => file.field === field.name)
        if (mine.length === 0) {
          missing()
          break
        }
        if (mine.length > 1) {
          errors[field.name] = 'Choose one file.'
          break
        }
        const [file] = mine as [SentFile]
        fileCount += 1
        if (file.size > MAX_FORM_FILE_BYTES) {
          errors[field.name] = `Choose a file under ${MAX_FORM_FILE_BYTES / 1024 / 1024} MB.`
        } else if (!file.type || !(formFileTypes as readonly string[]).includes(file.type)) {
          errors[field.name] = 'Choose a picture (JPEG, PNG, WebP or GIF) or a PDF.'
        } else {
          answers.push({ ...pick(field), value: file.name })
        }
        break
      }
      case 'checkboxes': {
        if (values.length === 0) {
          missing()
          break
        }
        const unknown = values.some((value) => !field.options.includes(value))
        if (unknown) errors[field.name] = 'Choose from the options given.'
        else answers.push({ ...pick(field), value: [...new Set(values)] })
        break
      }
      case 'checkbox': {
        if (first === '') {
          missing()
          break
        }
        answers.push({ ...pick(field), value: 'Yes' })
        break
      }
      default: {
        if (first === '') {
          missing()
          break
        }
        if (values.length > 1) {
          errors[field.name] = 'Give one answer.'
          break
        }
        const problem = problemWith(field, first)
        if (problem) errors[field.name] = problem
        else answers.push({ ...pick(field), value: first })
      }
    }
  }
  if (fileCount > MAX_FORM_FILES) errors['_form'] = `Send at most ${MAX_FORM_FILES} files.`
  return { answers, errors }
}

const pick = (field: FormField) => ({ name: field.name, label: field.label, kind: field.kind })

function problemWith(field: FormField, value: string): string | null {
  const max = field.kind === 'textarea' ? MAX_LONG_ANSWER : MAX_SHORT_ANSWER
  if (value.length > max) return `Keep it under ${max} characters.`
  switch (field.kind) {
    case 'email':
      return EMAIL.test(value) ? null : 'Write an email address, such as name@example.com.'
    case 'phone':
      return PHONE.test(value) ? null : 'Write a phone number, with digits and spaces.'
    case 'number':
      return NUMBER.test(value) ? null : 'Write a number.'
    case 'date': {
      if (!DATE.test(value)) return 'Choose a date.'
      const date = new Date(`${value}T00:00:00Z`)
      return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
        ? 'Choose a date.'
        : null
    }
    case 'select':
    case 'radio':
      return field.options.includes(value) ? null : 'Choose from the options given.'
    default:
      return null
  }
}

export const formSubmissionStatuses = ['new', 'read', 'spam'] as const
export type FormSubmissionStatus = (typeof formSubmissionStatuses)[number]

export const formNotifySchema = z.strictObject({
  /** Where each submission is sent as an email notice, or null for none. */
  email: z.email().max(254).nullable(),
})
