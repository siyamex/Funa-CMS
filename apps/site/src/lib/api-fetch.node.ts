/** On Node or Bun, the API is reached over HTTP at `API_URL`. */
export const apiFetch = (input: URL, init: RequestInit): Promise<Response> => fetch(input, init)
