import { env } from './env.js'

export type D1QueryResult = {
  results: Record<string, unknown>[]
  meta: Record<string, unknown>
}

async function gateway(
  path: '/query' | '/batch',
  body: unknown,
): Promise<unknown> {
  const res = await fetch(`${env.d1GatewayUrl}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.d1GatewaySecret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    throw new Error(`d1 gateway non-json (${res.status})`)
  }
  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `d1 gateway ${res.status}`
    throw new Error(msg)
  }
  return data
}

export async function d1Query(
  sql: string,
  params: unknown[] = [],
): Promise<D1QueryResult> {
  return (await gateway('/query', { sql, params })) as D1QueryResult
}

export async function d1Batch(
  items: { sql: string; params?: unknown[] }[],
): Promise<D1QueryResult[]> {
  return (await gateway('/batch', items)) as D1QueryResult[]
}
