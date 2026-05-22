const LIMITS = {
  url: { base: 500, cpu_weight: 1 },
  file: { base: 100, cpu_weight: 5 },
}

const DAILY_CPU_BUDGET = 1_000_000
const AVG_CPU_PER_UNIT = 70 // ms per CPU weight unit

function hashIP(ip: string): string {
  let hash = 0
  for (let i = 0; i < ip.length; i++) {
    const char = ip.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash = hash & hash
  }
  return Math.abs(hash).toString(36)
}

function getResetAt(): { iso: string; ttl: number } {
  const now = new Date()
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0))
  const ttl = Math.ceil((reset.getTime() - now.getTime()) / 1000) + 3600
  return { iso: reset.toISOString(), ttl }
}

async function getKV(key: string, kv: KVNamespace): Promise<any | null> {
  try {
    const raw = await kv.get(key)
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

async function putKV(key: string, val: any, ttl: number, kv: KVNamespace) {
  try { await kv.put(key, JSON.stringify(val), { expirationTtl: ttl }) } catch {}
}

export async function checkLimit(
  kv: KVNamespace,
  clientIP: string,
  type: "url" | "file",
): Promise<{ allowed: boolean; reason?: string; remaining?: number; resetAt?: string }> {
  const prefix = hashIP(clientIP)
  const cfg = LIMITS[type]
  const { iso: resetAt, ttl } = getResetAt()

  // Check request count
  const countKey = `rate:${type}:${prefix}`
  const countData = await getKV(countKey, kv)
  const count = countData?.count ?? 0
  const countValid = countData?.reset_at ? new Date(countData.reset_at) > new Date() : false

  if (countValid && count >= cfg.base) {
    return { allowed: false, reason: "rate_limit", remaining: 0, resetAt: countData.reset_at }
  }

  // Check CPU budget (estimated)
  const cpuKey = `cpu:${prefix}`
  const cpuData = await getKV(cpuKey, kv)
  const cpuUsed = cpuData?.cpu ?? 0
  const cpuValid = cpuData?.reset_at ? new Date(cpuData.reset_at) > new Date() : false
  const estimatedCost = cfg.cpu_weight * AVG_CPU_PER_UNIT

  if (cpuValid && cpuUsed + estimatedCost > DAILY_CPU_BUDGET) {
    return { allowed: false, reason: "cpu_budget", remaining: 0, resetAt: cpuData.reset_at }
  }

  const newCount = countValid ? count + 1 : 1
  const newCpu = cpuValid ? cpuUsed + estimatedCost : estimatedCost

  // Increment counters
  await putKV(countKey, { count: newCount, reset_at: resetAt }, ttl, kv)
  await putKV(cpuKey, { cpu: newCpu, estimated: estimatedCost, reset_at: resetAt }, ttl, kv)

  return { allowed: true, remaining: cfg.base - newCount, resetAt }
}

export async function reportActualCpu(
  kv: KVNamespace,
  clientIP: string,
  actualCpuMs: number,
) {
  const prefix = hashIP(clientIP)
  const { iso: resetAt, ttl } = getResetAt()
  const cpuKey = `cpu:${prefix}`
  const cpuData = await getKV(cpuKey, kv)
  const cpuValid = cpuData?.reset_at ? new Date(cpuData.reset_at) > new Date() : false
  const newCpu = cpuValid ? (cpuData.cpu - (cpuData.estimated || 0) + actualCpuMs) : actualCpuMs
  await putKV(cpuKey, { cpu: newCpu, estimated: 0, reset_at: resetAt }, ttl, kv)
}

// Legacy wrappers for backward compat
export async function checkUrlRateLimit(kv: KVNamespace, clientIP: string) {
  const result = await checkLimit(kv, clientIP, "url")
  return { allowed: result.allowed, reason: result.reason, remaining: result.remaining ?? 500, resetAt: result.resetAt ?? "" }
}

export async function checkFileRateLimit(kv: KVNamespace, clientIP: string) {
  const result = await checkLimit(kv, clientIP, "file")
  return { allowed: result.allowed, reason: result.reason, remaining: result.remaining ?? 100, resetAt: result.resetAt ?? "" }
}
