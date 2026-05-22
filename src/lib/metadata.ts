export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

export function calcTokenSavings(originalBytes: number, markdown: string) {
  const originalTokens = Math.ceil(originalBytes / 4)
  const mdTokens = estimateTokens(markdown)
  const saved = Math.max(0, originalTokens - mdTokens)
  const percentage = originalTokens > 0 ? Math.round((saved / originalTokens) * 100) : 0
  return {
    original: originalTokens,
    markdown: mdTokens,
    saved,
    percentage_saved: percentage,
  }
}

export function detectContentType(contentType: string | null): string {
  if (!contentType) return "unknown"
  const ct = contentType.toLowerCase()
  if (ct.includes("text/markdown")) return "markdown"
  if (ct.includes("text/html")) return "html"
  if (ct.includes("application/pdf")) return "pdf"
  if (ct.includes("application/json")) return "json"
  if (ct.includes("text/csv")) return "csv"
  if (ct.includes("text/plain")) return "text"
  if (ct.includes("image/")) return "image"
  if (ct.includes("spreadsheet") || ct.includes("excel")) return "spreadsheet"
  if (ct.includes("presentation") || ct.includes("powerpoint")) return "presentation"
  if (ct.includes("word") || ct.includes("document")) return "document"
  return "unknown"
}

export function generateFilenameSuggestion(url: string): string {
  try {
    const urlObj = new URL(url)
    let name = urlObj.hostname + urlObj.pathname.replace(/\//g, "-").replace(/^-|-$/g, "")
    if (!name) name = "webpage"
    return name.replace(/[^a-z0-9\-]/gi, "_").toLowerCase() + ".md"
  } catch {
    return "webpage.md"
  }
}
