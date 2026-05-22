export async function hashKey(input: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(input)
  const hashBuffer = await crypto.subtle.digest("SHA-256", data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return "md:" + hashArray.map((b) => b.toString(16).padStart(2, "0")).join("")
}

export async function hashContent(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer.slice(0))
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("")
}

export async function getCached(kv: KVNamespace, url: string): Promise<string | null> {
  try {
    const key = await hashKey(url)
    return await kv.get(key)
  } catch { return null }
}

export async function setCache(kv: KVNamespace, url: string, data: string, ttlSeconds = 300): Promise<void> {
  try {
    const key = await hashKey(url)
    await kv.put(key, data, { expirationTtl: ttlSeconds })
  } catch {}
}
