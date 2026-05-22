import { validateUrl } from "./fetch-safe"
import { getCached, setCache } from "./cache"
import { estimateTokens, generateFilenameSuggestion } from "./metadata"

export interface ConversionMetadata {
  tokens: number
  cached: boolean
  time_ms: number
  source_url: string
  filename_suggestion: string
}

export interface ConversionResult {
  success: boolean
  markdown?: string
  tokens?: {
    original: number
    markdown: number
    saved: number
    percentage_saved: number
  }
  error?: string
  metadata?: ConversionMetadata
}

function fallbackParser(html: string): string {
  let md = html
  md = md.replace(/<head[^>]*>[\s\S]*?<\/head>/gi, "")
  md = md.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
  md = md.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
  md = md.replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, "")
  md = md.replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, "")
  md = md.replace(/<hr\s*\/?>/gi, "\n\n---\n\n")
  md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, (_: string, c: string) => "# " + stripTags(c).trim() + "\n\n")
  md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, (_: string, c: string) => "## " + stripTags(c).trim() + "\n\n")
  md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, (_: string, c: string) => "### " + stripTags(c).trim() + "\n\n")
  md = md.replace(/<p[^>]*>(.*?)<\/p>/gi, (_: string, c: string) => stripTags(c).trim() + "\n\n")
  md = md.replace(/<blockquote[^>]*>(.*?)<\/blockquote>/gis, (_: string, c: string) => {
    const lines = c.split("\n")
    return lines.map((l: string) => "> " + stripTags(l).trim()).join("\n") + "\n\n"
  })
  md = md.replace(/<pre[^>]*>(.*?)<\/pre>/gis, (_: string, c: string) => "```\n" + stripTags(c) + "\n```\n\n")
  md = md.replace(/<code[^>]*>(.*?)<\/code>/gi, (_: string, c: string) => "`" + stripTags(c) + "`")
  md = md.replace(/<strong[^>]*>(.*?)<\/strong>/gi, (_: string, c: string) => "**" + stripTags(c) + "**")
  md = md.replace(/<b[^>]*>(.*?)<\/b>/gi, (_: string, c: string) => "**" + stripTags(c) + "**")
  md = md.replace(/<em[^>]*>(.*?)<\/em>/gi, (_: string, c: string) => "*" + stripTags(c) + "*")
  md = md.replace(/<i[^>]*>(.*?)<\/i>/gi, (_: string, c: string) => "*" + stripTags(c) + "*")
  md = md.replace(/<a\s+[^>]*href=["']([^"']*)["'][^>]*>(.*?)<\/a>/gi, (_: string, url: string, text: string) => {
    return "[" + stripTags(text).trim() + "](" + url + ")"
  })
  md = md.replace(/<img\s+[^>]*src=["']([^"']*)["'][^>]*>/gi, (_: string, src: string) => {
    const altMatch = _.match(/alt=["']([^"']*)["']/i)
    const alt = altMatch ? altMatch[1] : ""
    return "![" + alt + "](" + src + ")"
  })
  let olCounter = 0
  md = md.replace(/<ol[^>]*>(.*?)<\/ol>/gis, (_: string, c: string) => {
    olCounter = 0
    return c.replace(/<li[^>]*>(.*?)<\/li>/gi, (__: string, item: string) => {
      olCounter++
      return olCounter + ". " + stripTags(item).trim() + "\n"
    }) + "\n"
  })
  md = md.replace(/<ul[^>]*>(.*?)<\/ul>/gis, (_: string, c: string) => {
    return c.replace(/<li[^>]*>(.*?)<\/li>/gi, (__: string, item: string) => "- " + stripTags(item).trim() + "\n") + "\n"
  })
  md = md.replace(/<br\s*\/?>/gi, "\n")
  md = md.replace(/<[^>]+>/g, "")
  md = decodeEntities(md)
  md = md.replace(/\n{3,}/g, "\n\n")
  md = md.replace(/[ \t]+/g, " ")
  return md.trim()
}

function stripTags(text: string): string {
  return text.replace(/<[^>]+>/g, "").trim()
}

function decodeEntities(text: string): string {
  const entities: Record<string, string> = {
    "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"",
    "&#39;": "'", "&#x27;": "'", "&#x2F;": "/", "&#x60;": "`",
    "&#xA0;": " ", "&nbsp;": " ",
  }
  let result = text
  for (const [entity, char] of Object.entries(entities)) {
    result = result.replace(new RegExp(entity, "g"), char)
  }
  result = result.replace(/&#(\d+);/g, (_: string, code: string) => String.fromCharCode(parseInt(code, 10)))
  result = result.replace(/&#x([0-9a-fA-F]+);/g, (_: string, code: string) => String.fromCharCode(parseInt(code, 16)))
  return result
}

function cleanMarkdown(md: string): string {
  let cleaned = md
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n")
  cleaned = cleaned.replace(/\[([^\]]*)\]\(\)/g, "$1")
  cleaned = cleaned.replace(/\[\]\(([^)]*)\)/g, "")
  return cleaned.trim()
}

export async function convertUrl(
  url: string,
  env: any,
  clientIP: string
): Promise<ConversionResult> {
  const validation = validateUrl(url)
  if (!validation.valid) {
    return { success: false, error: validation.error || "Invalid URL" }
  }

  const startTime = Date.now()

  // Check cache first
  const cachedRaw = await getCached(env.KV, validation.url)
  if (cachedRaw) {
    try {
      const cached = JSON.parse(cachedRaw)
      return {
        success: true,
        markdown: cached.markdown || "",
        tokens: cached.tokens || null,
        metadata: {
          tokens: cached.markdown ? estimateTokens(cached.markdown) : 0,
          cached: true,
          time_ms: Date.now() - startTime,
          source_url: validation.url,
          filename_suggestion: generateFilenameSuggestion(validation.url),
        },
      }
    } catch {}
  }

  let markdown: string | null = null
  let originalHtml: string | null = null

  // Tier 1: Native — check if URL returns markdown directly
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 10000)
    try {
      const response = await fetch(validation.url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "ReplyFast-Markdown/1.0 (+https://replyfast.co.uk)",
          "Accept": "text/markdown, text/html, application/xhtml+xml, */*;q=0.8",
        },
        redirect: "follow",
      })
      if (response.ok) {
        const contentType = response.headers.get("content-type") || ""
        const body = await response.text()
        if (contentType.includes("text/markdown")) {
          markdown = body
        } else if (contentType.includes("text/html") || contentType.includes("application/xhtml")) {
          originalHtml = body
        } else if (contentType.includes("text/plain")) {
          markdown = body
        } else {
          return { success: false, error: "URL does not return HTML or Markdown content" }
        }
      } else {
        return { success: false, error: "Failed to fetch URL: HTTP " + response.status }
      }
    } finally {
      clearTimeout(timeoutId)
    }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Failed to fetch URL" }
  }

  // Convert HTML to Markdown
  if (!markdown && originalHtml) {
    markdown = fallbackParser(originalHtml)
  }

  if (!markdown) {
    return { success: false, error: "All conversion tiers failed" }
  }

  markdown = cleanMarkdown(markdown)

  // Calculate token savings
  const htmlSize = originalHtml ? originalHtml.length : 0
  const originalTokens = htmlSize > 0 ? Math.ceil(htmlSize / 4) : 0
  const mdTokens = estimateTokens(markdown)
  const saved = Math.max(0, originalTokens - mdTokens)
  const percentage = originalTokens > 0 ? Math.round((saved / originalTokens) * 100) : 0
  const tokens = {
    original: originalTokens,
    markdown: mdTokens,
    saved,
    percentage_saved: percentage,
  }

  const duration = Date.now() - startTime

  // Cache the result
  const cacheData = JSON.stringify({ markdown, tokens, source_url: validation.url })
  await setCache(env.KV, validation.url, cacheData, 300)

  return {
    success: true,
    markdown,
    tokens,
    metadata: {
      tokens: mdTokens,
      cached: false,
      time_ms: duration,
      source_url: validation.url,
      filename_suggestion: generateFilenameSuggestion(validation.url),
    },
  }
}
