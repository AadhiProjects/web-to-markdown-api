const BLOCKED_HOSTS = [
  "localhost",
  "metadata.google.internal",
  "metadata.internal",
  "0.0.0.0",
  "127.0.0.1",
  "::1",
]

const PRIVATE_PREFIXES = [
  "10.", "172.16.", "172.17.", "172.18.", "172.19.",
  "172.20.", "172.21.", "172.22.", "172.23.", "172.24.",
  "172.25.", "172.26.", "172.27.", "172.28.", "172.29.",
  "172.30.", "172.31.", "192.168.", "127.", "169.254.",
]

const BLOCKED_PORTS = [21, 22, 23, 25, 53, 110, 135, 139, 143, 445, 3306, 3389, 5432, 5900, 6379, 8080]

export function isPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  if (BLOCKED_HOSTS.includes(lower)) return true
  if (lower.endsWith(".local") || lower.endsWith(".internal") || lower.endsWith(".localhost")) return true
  for (const prefix of PRIVATE_PREFIXES) {
    if (lower.startsWith(prefix)) return true
  }
  if (lower.startsWith("fc") || lower.startsWith("fd")) {
    if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true
  }
  return false
}

export function validateUrl(input: string): { valid: boolean; url: string; error?: string } {
  if (!input || input.length > 8192) {
    return { valid: false, url: input, error: "URL too long (max 8192 chars)" }
  }
  if (!input.startsWith("http://") && !input.startsWith("https://")) {
    return { valid: false, url: input, error: "URL must start with http:// or https://" }
  }
  try {
    const parsed = new URL(input)
    if (parsed.hostname.length < 1) {
      return { valid: false, url: input, error: "Invalid hostname" }
    }
    if (parsed.username || parsed.password) {
      return { valid: false, url: input, error: "URL must not contain credentials" }
    }
    if (isPrivateHost(parsed.hostname)) {
      return { valid: false, url: input, error: "Private/internal IP addresses are blocked" }
    }
    if (parsed.port) {
      const portNum = parseInt(parsed.port, 10)
      if (BLOCKED_PORTS.includes(portNum)) {
        return { valid: false, url: input, error: "Port " + parsed.port + " is blocked" }
      }
    }
    return { valid: true, url: parsed.toString() }
  } catch {
    return { valid: false, url: input, error: "Invalid URL format" }
  }
}

export function checkNoIndex(html: string): boolean {
  const patterns = [
    /<meta\s+name=["']robots["']\s+content=["'][^"']*noindex[^"']*["']/i,
    /<meta\s+content=["'][^"']*noindex[^"']*["']\s+name=["']robots["']/i,
    /<meta\s+name=["']robots["']\s+content=["'][^"']*none["']/i,
    /X-Robots-Tag:\s*noindex/i,
  ]
  return patterns.some((p) => p.test(html))
}

export async function fetchWithTimeout(url: string, timeoutMs = 10000): Promise<Response> {
  const validation = validateUrl(url)
  if (!validation.valid) throw new Error(validation.error || "Invalid URL")
  const parsed = new URL(url)
  if (isPrivateHost(parsed.hostname)) throw new Error("Private/internal IP blocked")
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "ReplyFast-Markdown/1.0 (+https://replyfast.co.uk)",
        "Accept": "text/markdown, text/html, application/xhtml+xml, application/xml;q=0.9, */*;q=0.8",
      },
      redirect: "follow",
    })
    return response
  } finally {
    clearTimeout(timeoutId)
  }
}
