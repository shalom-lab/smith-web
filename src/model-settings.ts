import { failure, success, type Result } from "smith-agent-harness"

export const DEFAULT_ENDPOINT = "https://api.openai.com/v1"
const DEFAULT_MODEL = "gpt-4.1-mini"
const configSlot = "openai-smith-web-config"
const defaultKeySlot = "openai-smith-web-key"

interface ModelSettings { endpoint: string; modelName: string }
export interface WebSettings extends ModelSettings { hasKey: boolean }
export interface WebSettingsInput extends ModelSettings { apiKey?: string }

function normalizeEndpoint(input: string): Result<string> {
  try {
    const url = new URL(input.trim())
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
      return failure("模型服务地址需要使用 HTTPS。本机服务可以使用 HTTP。")
    if (url.username || url.password || url.search || url.hash)
      return failure("请输入 API 根地址，移除用户名、密码、查询参数和片段。")
    return success(url.href.replace(/\/+$/, ""))
  } catch { return failure("请输入有效的 API 根地址。") }
}

// A key can only be read for the exact endpoint where it was saved, including its path.
function keySlot(endpoint: string) {
  return endpoint === DEFAULT_ENDPOINT ? defaultKeySlot : defaultKeySlot + ":" + encodeURIComponent(endpoint)
}

export class BrowserModelSettings {
  constructor(private readonly storage: Storage) {}

  private config(): ModelSettings {
    const input: unknown = JSON.parse(this.storage.getItem(configSlot) ?? "null")
    if (input === null) return { endpoint: DEFAULT_ENDPOINT, modelName: DEFAULT_MODEL }
    if (typeof input === "object" && "endpoint" in input && typeof input.endpoint === "string" &&
        "modelName" in input && typeof input.modelName === "string" && input.modelName.trim()) {
      const endpoint = normalizeEndpoint(input.endpoint)
      if (endpoint.ok) return { endpoint: endpoint.data, modelName: input.modelName.trim() }
    }
    throw new Error("浏览器保存的模型设置无效，请重新保存。")
  }

  read(): WebSettings {
    try {
      const config = this.config()
      return { ...config, hasKey: Boolean(this.key(config.endpoint)) }
    } catch { return { endpoint: DEFAULT_ENDPOINT, modelName: DEFAULT_MODEL, hasKey: false } }
  }

  key(endpoint: string) { return this.storage.getItem(keySlot(endpoint))?.trim() || undefined }

  save(input: WebSettingsInput): Result<void> {
    const endpoint = normalizeEndpoint(input.endpoint)
    if (!endpoint.ok) return endpoint
    const modelName = input.modelName.trim()
    if (!modelName) return failure("请填写模型名称。")
    const key = input.apiKey?.trim()
    if (key && !/^[\x21-\x7e]+$/.test(key)) return failure("API Key 包含空格或无效字符。")
    try {
      let previous: ModelSettings | undefined
      try { previous = this.config() } catch { /* Allow replacing a corrupt preference. */ }
      if (previous && previous.endpoint !== endpoint.data && !key && !this.key(endpoint.data))
        return failure("更换服务地址时，请填写该服务的 API Key。")
      if (key) this.storage.setItem(keySlot(endpoint.data), key)
      this.storage.setItem(configSlot, JSON.stringify({ endpoint: endpoint.data, modelName }))
      return success(undefined)
    } catch { return failure("无法保存模型设置，请检查浏览器的站点存储权限。") }
  }

  clearKey(): Result<void> {
    try {
      this.storage.removeItem(keySlot(this.config().endpoint))
      return success(undefined)
    } catch { return failure("无法清除当前服务的 API Key。") }
  }
}
