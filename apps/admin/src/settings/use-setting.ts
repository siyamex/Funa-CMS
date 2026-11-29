import { type SettingsKey, type SettingsValue, settingsSchemas } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiRequestError, call, describeError } from '../api'
import { useAdmin } from '../context'

/** One core setting: its current value, and a save that checks it first with the server's own rules. */
export function useSetting<K extends SettingsKey>(key: K) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ['setting', key],
    queryFn: async () =>
      (await call(api.client.api.settings[':key'].$get({ param: { key } })))
        .value as SettingsValue<K>,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const save = async (value: SettingsValue<K>): Promise<boolean> => {
    setError(null)
    setSaved(false)
    const checked = settingsSchemas[key].safeParse(value)
    if (!checked.success) {
      setError(
        checked.error.issues
          .map((issue) => `${issue.path.join('.') || 'value'}: ${issue.message}`)
          .join('; '),
      )
      return false
    }
    setSaving(true)
    try {
      await call(
        api.client.api.settings[':key'].$put({ param: { key }, json: { value: checked.data } }),
      )
      queryClient.setQueryData(['setting', key], checked.data)
      // The site's title, language and direction show throughout the admin.
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      setSaved(true)
      return true
    } catch (failure) {
      const details =
        failure instanceof ApiRequestError && Array.isArray(failure.details)
          ? (failure.details as { path: string; message: string }[])
              .map((issue) => `${issue.path || 'value'}: ${issue.message}`)
              .join('; ')
          : null
      setError(details ? `${describeError(failure)}: ${details}` : describeError(failure))
      return false
    } finally {
      setSaving(false)
    }
  }

  return { ...query, save, saving, error, saved }
}
