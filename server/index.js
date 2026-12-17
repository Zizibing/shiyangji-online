import express from 'express'
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createKb, kbContext, kbFallback } from './kb.js'
import { pickCanned } from './canned.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')
const DATA_DIR = path.join(ROOT, 'data')
const CONFIG_FILE = path.join(DATA_DIR, 'config.json')
/* 本地规则库：默认关闭，需要时用 KB_ENABLED=1 打开 */
const KB_ENABLED = String(process.env.KB_ENABLED || '0') === '1'
const kb = KB_ENABLED ? createKb(path.join(DATA_DIR, 'kb')) : null

const PORT = Number(process.env.PORT || 3001)
const ADMIN_KEY = (process.env.ADMIN_KEY || 'shiyangji-admin').trim()
const DEFAULT_BASE = (process.env.COZE_API_BASE || 'https://api.coze.cn').replace(/\/$/, '')

/* ============ 配置：data/config.json 优先，其次环境变量 ============ */
function readFileConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
  } catch {
    return {}
  }
}

function getConfig() {
  const f = readFileConfig()
  return {
    botId: String(f.botId || process.env.COZE_BOT_ID || '').trim(),
    token: String(f.token || process.env.COZE_API_TOKEN || '').trim(),
    apiBase: String(f.apiBase || DEFAULT_BASE).replace(/\/$/, ''),
    assistantName: String(f.assistantName || '苗苗管家'),
    enabled: f.enabled !== false,
    promptStyle: String(f.promptStyle || 'json'),
  }
}

function writeConfig(patch) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const cur = readFileConfig()
  const next = { ...cur }
  for (const k of ['botId', 'token', 'apiBase', 'assistantName', 'enabled', 'promptStyle']) {
    if (patch[k] !== undefined) next[k] = patch[k]
  }
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8')
  return next
}

const isLive = (c) => !!(c.enabled && c.botId && c.token)

const app = express()
app.use(express.json({ limit: '12mb' }))

/* ============ 跨域：手机 App（WebView）与公网页面调用同一套接口 ============ */
app.use('/api', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*')
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

/* ============ 限流：每 IP 每分钟 40 次 ============ */
const hits = new Map()
function rateLimit(req, res, next) {
  const ip = req.ip || 'unknown'
  const now = Date.now()
  const rec = hits.get(ip) || { count: 0, reset: now + 60_000 }
  if (now > rec.reset) {
    rec.count = 0
    rec.reset = now + 60_000
  }
  rec.count += 1
  hits.set(ip, rec)
  if (rec.count > 40) return res.status(429).json({ ok: false, msg: '请求太频繁，歇一会儿再来' })
  next()
}

/* ============ 公网演示入口：二维码 ============ */
function readPublicUrl() {
  try {
    return fs.readFileSync(path.join(DATA_DIR, 'public-url.txt'), 'utf8').trim()
  } catch {
    return ''
  }
}

app.get('/api/public-url', (_req, res) => {
  res.json({ url: readPublicUrl() })
})

/** 供前端 canvas 合成二维码（卡片带扫码入口） */
app.get('/api/qr.svg', async (req, res) => {
  const text = String(req.query.text || readPublicUrl() || '').slice(0, 400)
  if (!text) return res.status(400).end()
  try {
    const QR = await import('qrcode')
    const svg = await QR.toString(text, {
      type: 'svg',
      margin: 0,
      errorCorrectionLevel: 'M',
      color: { dark: '#2d2a26ff', light: '#00000000' },
    })
    res.set('Content-Type', 'image/svg+xml; charset=utf-8')
    res.set('Access-Control-Allow-Origin', '*')
    res.set('Cache-Control', 'no-store')
    res.send(svg)
  } catch {
    res.status(500).end()
  }
})

app.get('/qr', async (_req, res) => {
  const url = readPublicUrl()
  if (!url) {
    res.set('Content-Type', 'text/html; charset=utf-8')
    return res.send(
      '<meta charset="utf-8"><div style="font-family:system-ui;padding:28px;line-height:1.8">还没有生成公网地址。<br>在项目目录运行 <code>scripts\\tunnel.ps1</code> 后再刷新。</div>'
    )
  }
  let svg = ''
  try {
    const QR = await import('qrcode')
    svg = await QR.toString(url, {
      type: 'svg',
      margin: 1,
      width: 250,
      color: { dark: '#2d2a26', light: '#ffffff' },
    })
  } catch {
    svg = '<p>二维码生成失败，请直接使用链接</p>'
  }
  res.set('Content-Type', 'text/html; charset=utf-8')
  res.send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>食养记 · 手机扫码体验</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    background:linear-gradient(160deg,#fafaf7,#eaf3e0);font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#2d2a26}
  .card{background:#fff;border-radius:24px;padding:30px 32px 26px;box-shadow:0 18px 48px rgba(60,80,40,.12);
    text-align:center;max-width:90vw}
  .logo{width:56px;height:56px;border-radius:16px;margin:0 auto 12px;
    background:linear-gradient(150deg,#7cb342,#558b2f);display:flex;align-items:center;justify-content:center;
    color:#fff;font-weight:800;font-size:20px}
  h1{font-size:19px;margin:0 0 4px}
  p{font-size:13px;color:#6b6a66;margin:0 0 16px;line-height:1.7}
  .qr{padding:10px;border:1px solid #efece6;border-radius:16px;display:inline-block}
  .url{margin-top:14px;font-size:12px;color:#558b2f;word-break:break-all;line-height:1.6}
  .tip{margin-top:14px;font-size:12px;color:#9a988f}
</style></head><body>
<div class="card">
  <div class="logo">食</div>
  <h1>手机扫码体验</h1>
  <p>用手机相机扫一扫，打开就能用<br>同一局域网或蜂窝网络都可以</p>
  <div class="qr">${svg}</div>
  <div class="url">${url}</div>
  <div class="tip">如果页面打不开，说明电脑上的服务或隧道已经停止</div>
</div></body></html>`)
})

/* ============ 公开配置：只暴露「是否已配置」 ============ */
app.get('/api/config', (_req, res) => {
  const c = getConfig()
  res.json({ configured: isLive(c), assistantName: c.assistantName })
})

/* ============ 后台：读写配置（x-admin-key） ============ */
function requireAdmin(req, res, next) {
  const key = String(req.headers['x-admin-key'] || req.query.key || '')
  if (!key || key !== ADMIN_KEY) return res.status(401).json({ ok: false, msg: '管理密钥不正确' })
  next()
}

app.get('/api/admin/config', requireAdmin, (_req, res) => {
  const c = getConfig()
  res.json({
    ok: true,
    botId: c.botId,
    apiBase: c.apiBase,
    assistantName: c.assistantName,
    enabled: c.enabled,
    live: isLive(c),
    hasToken: !!c.token,
    tokenTail: c.token ? c.token.slice(-4) : '',
  })
})

app.post('/api/admin/config', requireAdmin, (req, res) => {
  const b = req.body || {}
  const patch = {}
  if (typeof b.botId === 'string') patch.botId = b.botId.trim()
  if (typeof b.token === 'string' && b.token.trim()) patch.token = b.token.trim()
  if (b.clearToken === true) patch.token = ''
  if (typeof b.apiBase === 'string' && b.apiBase.trim()) patch.apiBase = b.apiBase.trim()
  if (typeof b.assistantName === 'string' && b.assistantName.trim()) patch.assistantName = b.assistantName.trim()
  if (typeof b.enabled === 'boolean') patch.enabled = b.enabled
  if (typeof b.promptStyle === 'string') patch.promptStyle = b.promptStyle

  if (patch.botId && !/^[0-9]{6,}$/.test(patch.botId)) {
    return res.status(400).json({ ok: false, msg: 'bot_id 是一串数字（开发页 URL 里 bot/ 后面那段）' })
  }
  if (patch.apiBase && !/^https?:\/\//.test(patch.apiBase)) {
    return res.status(400).json({ ok: false, msg: '接口地址必须以 http(s):// 开头' })
  }
  writeConfig(patch)
  const c = getConfig()
  res.json({ ok: true, live: isLive(c), assistantName: c.assistantName })
})

app.get('/api/health', (_req, res) => {
  const c = getConfig()
  res.json({ ok: true, mode: isLive(c) ? 'live' : 'demo', base: c.apiBase, bot: c.botId ? '已配置' : '未配置' })
})

/* ============ SSE 工具 ============ */
function openSSE(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders?.()
}
const sse = (res, event, data) =>
  res.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`)

/* 云端这一轮没答上来时的兜底：不碰知识库，用内置固定话术给一份通用建议 */
function sendLocalAnswer(res, question, hits, reason, note = '', ctx = '') {
  const text = KB_ENABLED
    ? kbFallback(question, hits, reason) + (note ? `\n\n${note}` : '')
    : pickCanned(question, ctx) + (note ? `\n\n${note}` : '')
  for (let i = 0; i < text.length; i += 14) {
    sse(res, 'conversation.message.delta', { type: 'answer', content_type: 'text', content: text.slice(i, i + 14) })
  }
  sse(res, 'conversation.message.completed', { type: 'answer', content_type: 'text', content: text })
}

/* 规则库检索预览（KB_ENABLED=0 时不可用） */
app.get('/api/kb/search', (req, res) => {
  if (!KB_ENABLED) return res.json({ ok: false, enabled: false, msg: '本地规则库已关闭' })
  const q = String(req.query.q || '').trim()
  if (!q) return res.json({ ok: false, msg: '缺少 q' })
  res.json({ ok: true, size: kb.size, chunks: kb.chunks, hits: kb.search(q, Number(req.query.k) || 4) })
})

/* ============ 组装扣子请求 ============ */
function withContext(ctx, message) {
  if (!ctx) return message
  return `${ctx}\n\n【口径要求】回答里的今日预算、已记、剩余，必须逐字使用 <context> 中的数字；不要用基础代谢、日常消耗或体重重新推算，也不要把“日常消耗”当成“今日预算”。\n\n${message}`
}

async function cozeChat({ cfg, userId, message, conversationId, messages, stream = true }) {
  const url = new URL(`${cfg.apiBase}/v3/chat`)
  if (conversationId) url.searchParams.set('conversation_id', conversationId)
  return fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bot_id: cfg.botId,
      user_id: userId || 'syj-user',
      stream,
      auto_save_history: true,
      additional_messages: messages || [{ role: 'user', content: message, content_type: 'text' }],
    }),
  })
}

function hintForStatus(status) {
  if (status === 401 || status === 403) return '令牌无效或权限不足，请在后台重新生成一个个人访问令牌'
  if (status === 404) return 'bot_id 不对，或智能体还没发布到 Agent as API 渠道'
  if (status === 429) return '扣子侧限流，稍后再试'
  return '上游返回异常'
}

/** 扣子业务错误码 → 中文可执行提示 */
function cozeErrorHint(code) {
  if (code === 4015) return '智能体还没发布到「Agent as API」渠道：回扣子空间 → 发布 → 勾选 API → 点右上角「发布」'
  if (code === 4101) return '令牌缺少「文件上传 uploadFile」权限：到 pats 页重建令牌，勾选文件上传后重新粘贴'
  if (code === 4002) return 'bot_id 不存在，检查是不是开发页 URL 里 bot/ 后面那串数字'
  if (code === 4010 || code === 4013 || code === 4100) return '个人访问令牌无效或已过期，请在后台重新生成'
  if (code === 4028) return '扣子账号的调用额度已用完：等额度刷新（免费额度按周期重置），或在扣子后台升级套餐后重试'
  if (code === 4290 || code === 429) return '扣子侧限流或额度用尽，稍后再试'
  return ''
}

/* ============ 对话：SSE 转发 ============ */
async function streamMock(res, text, imageCount = 0) {
  const { mockChatReply } = await import('./mock.mjs').catch(() => ({ mockChatReply: null }))
  let reply =
    (mockChatReply && mockChatReply(text)) ||
    `（演示模式）后台还没配置智能体凭证，这里只能回占位内容。你问的是：「${text}」`
  if (imageCount) {
    reply = `（演示模式：这 ${imageCount} 张图我这边看不到，接入智能体并发布 API 渠道后才能识图）\n\n${reply}`
  }
  sse(res, 'conversation.chat.created', { id: 'mock', conversation_id: 'demo-conversation', status: 'in_progress' })
  for (let i = 0; i < reply.length; i += 6) {
    if (res.writableEnded) return
    sse(res, 'conversation.message.delta', { type: 'answer', content_type: 'text', content: reply.slice(i, i + 6) })
    await new Promise((r) => setTimeout(r, 30))
  }
  sse(res, 'conversation.message.completed', { type: 'answer', content_type: 'text', content: reply })
  sse(res, 'conversation.chat.completed', { status: 'completed' })
  sse(res, 'done', '[DONE]')
  res.end()
}

app.post('/api/chat', rateLimit, async (req, res) => {
  const text = typeof req.body?.message === 'string' ? req.body.message.trim() : ''
  const images = Array.isArray(req.body?.images)
    ? req.body.images.filter((s) => typeof s === 'string' && s.startsWith('data:image/')).slice(0, 3)
    : []
  if (!text && !images.length) return res.status(400).json({ ok: false, msg: '消息不能为空' })
  if (text.length > 4000) return res.status(413).json({ ok: false, msg: '单条消息太长' })

  const cfg = getConfig()
  if (!isLive(cfg)) return streamMock(res, text, images.length)

  // 本地规则库检索（默认关闭，不接入用户自己的知识库）
  const hits = KB_ENABLED && text ? kb.search(text, 3) : []
  const kbBlock = KB_ENABLED ? kbContext(hits) : ''
  const withKb = (s) => (kbBlock ? `${s}\n\n${kbBlock}` : s)

  let messages
  if (images.length) {
    try {
      const parts = [
        {
          type: 'text',
          text: withKb(
            withContext(
              req.body?.context,
              text || '帮我看看这张图：认出是什么食物、估算热量，并给一句可执行的减脂建议。'
            )
          ),
        },
      ]
      for (const d of images) {
        const mime = (String(d).match(/^data:(image\/[a-z0-9.+-]+);/i) || [])[1] || 'image/jpeg'
        const base64 = String(d).split(',')[1] || ''
        const buffer = Buffer.from(base64, 'base64')
        if (!buffer.length) throw new Error('图片内容为空')
        if (buffer.length > 8 * 1024 * 1024) throw new Error('图片太大了，压缩后再试')
        const fileId = await uploadImage(cfg, buffer, mime)
        if (!fileId) throw new Error('图片上传后没拿到 file_id')
        parts.push({ type: 'image', file_id: fileId })
      }
      messages = [{ role: 'user', content: JSON.stringify(parts), content_type: 'object_string' }]
    } catch (e) {
      const raw = String(e.message || e)
      const friendly = /4101/.test(raw)
        ? '图片发不出去：个人访问令牌缺少「文件上传 uploadFile」权限。去 coze.cn/open/oauth/pats 重建令牌并勾上「文件上传」，再把新令牌填进后台。'
        : `图片处理失败：${raw}`
      openSSE(res)
      sse(res, 'proxy.error', { msg: friendly, code: /4101/.test(raw) ? 4101 : 0 })
      return res.end()
    }
  }

  let upstream
  try {
    upstream = await cozeChat({
      cfg,
      userId: req.body?.user_id || 'syj-user',
      message: withKb(withContext(req.body?.context, text || '（用户只发了图片）')),
      conversationId: req.body?.conversation_id || '',
      messages,
    })
  } catch (e) {
    openSSE(res)
    sendLocalAnswer(res, text, hits, '连不上扣子服务', images.length ? '（图片这次没看成，先用文字给你）' : '', req.body?.context || '')
    return res.end()
  }
  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => '')
    let code = 0
    try {
      const j = JSON.parse(detail)
      code = j.code || 0
    } catch {
      /* 非 JSON */
    }
    openSSE(res)
    sendLocalAnswer(
      res,
      text,
      hits,
      cozeErrorHint(code) || hintForStatus(upstream.status),
      images.length ? '（图片这次没看成，先用文字给你）' : '',
      req.body?.context || ''
    )
    return res.end()
  }

  // 扣子偶尔以 200 返回 JSON 错误体（尤其是 stream=true 时），必须先识别，否则前端会读成空回复
  const ctype = upstream.headers.get('content-type') || ''
  if (ctype.includes('application/json')) {
    const detail = await upstream.text().catch(() => '')
    let code = 0
    let note = detail
    try {
      const j = JSON.parse(detail)
      code = j.code || 0
      note = j.msg || detail
    } catch {
      /* 非 JSON */
    }
    openSSE(res)
    sendLocalAnswer(res, text, hits, cozeErrorHint(code) || '上游返回异常', '', req.body?.context || '')
    return res.end()
  }

  openSSE(res)
  const reader = upstream.body.getReader()
  const decoder = new TextDecoder()
  res.on('close', () => reader.cancel().catch(() => {}))
  let passthru = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      passthru += decoder.decode(value, { stream: true })
      const blocks = passthru.split('\n\n')
      passthru = blocks.pop() || ''
      for (const b of blocks) {
        // 上游会话失败（额度用尽 / 未发布 / 令牌问题）会以 chat.failed 事件下发，转成明确的中文提示
        if (b.includes('conversation.chat.failed')) {
          const dataLine = (b.split('\n').find((l) => l.startsWith('data:')) || '').slice(5).trim()
          let code = 0
          let msg = '上游会话执行失败'
          try {
            const j = JSON.parse(dataLine)
            code = (j.last_error && j.last_error.code) || j.code || 0
            msg = (j.last_error && j.last_error.msg) || msg
          } catch {
            /* 解析失败就用默认文案 */
          }
          sendLocalAnswer(res, text, hits, cozeErrorHint(code) || msg, images.length ? '（图片这次没看成，先用文字给你）' : '', req.body?.context || '')
          continue
        }
        res.write(b + '\n\n')
      }
    }
    if (passthru.trim()) res.write(passthru)
  } catch {
    /* 客户端断开 */
  }
  res.end()
})

/* ============ AI 饮食估算：要求结构化 JSON，服务端二次校验 ============ */
const EST_PROMPT = `你是饮食热量估算助手。请严格按下面的 JSON 结构输出，不要输出任何解释文字、不要用 markdown 代码块：
{"items":[{"name":"菜品名","kcal":整数,"kcal_low":整数,"kcal_high":整数,"protein_g":数字,"fat_g":数字,"carb_g":数字,"portion_assumption":"份量假设","confidence":0到1的小数}]}
规则：1) kcal_low 与 kcal_high 必须约为 kcal 的 0.8 倍与 1.2 倍；2) 至少 1 项、最多 5 项；3) 份量假设写清「一碗150g」这类具体量；4) 不确定时把 confidence 降到 0.5 以下，不要编造精确值。`

function extractJson(text) {
  const cleaned = String(text).replace(/```json/gi, '').replace(/```/g, '')
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return null
  }
}

function normalizeItems(obj) {
  if (!obj || !Array.isArray(obj.items)) return []
  return obj.items
    .filter((i) => i && typeof i.name === 'string' && Number(i.kcal) > 0)
    .slice(0, 5)
    .map((i) => {
      const kcal = Math.round(Number(i.kcal))
      return {
        name: String(i.name).slice(0, 40),
        kcal,
        kcalLow: Math.round(Number(i.kcal_low) || kcal * 0.8),
        kcalHigh: Math.round(Number(i.kcal_high) || kcal * 1.2),
        protein: round1(Number(i.protein_g) || 0),
        fat: round1(Number(i.fat_g) || 0),
        carb: round1(Number(i.carb_g) || 0),
        portion: String(i.portion_assumption || '按常见份量估算').slice(0, 80),
        confidence: Math.max(0.1, Math.min(1, Number(i.confidence) || 0.7)),
      }
    })
}
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10

async function uploadImage(cfg, buffer, mime) {
  const form = new FormData()
  const ext = (mime || 'image/jpeg').split('/')[1] || 'jpg'
  form.append('file', new Blob([buffer], { type: mime || 'image/jpeg' }), `photo.${ext}`)
  const res = await fetch(`${cfg.apiBase}/v1/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}` },
    body: form,
  })
  if (!res.ok) throw new Error(`上传图片失败 ${res.status}`)
  const data = await res.json()
  if (data && typeof data.code === 'number' && data.code !== 0) {
    throw new Error(`上传失败 ${data.code}：${data.msg || '未知原因'}`)
  }
  return data?.data?.id || data?.id
}

app.post('/api/estimate', rateLimit, async (req, res) => {
  const cfg = getConfig()
  const { mode, text, imageData } = req.body || {}
  if (!isLive(cfg)) return res.json({ ok: false, demo: true })

  try {
    let messages
    if (mode === 'photo' && imageData) {
      const base64 = String(imageData).split(',')[1] || ''
      const buffer = Buffer.from(base64, 'base64')
      if (buffer.length > 8 * 1024 * 1024) return res.json({ ok: false, msg: '图片太大了，压缩后再试' })
      const fileId = await uploadImage(cfg, buffer, 'image/jpeg')
      if (!fileId) return res.json({ ok: false, msg: '图片上传后没拿到 file_id' })
      // 图文必须放在同一条 object_string 消息里，拆成两条会让模型只读到文字
      messages = [
        {
          role: 'user',
          content: JSON.stringify([
            { type: 'image', file_id: fileId },
            { type: 'text', text: EST_PROMPT + '\n请识别这张餐盘照片里的食物并估算。' },
          ]),
          content_type: 'object_string',
        },
      ]
    } else {
      messages = [{ role: 'user', content: EST_PROMPT + '\n\n用户描述：' + String(text || ''), content_type: 'text' }]
    }

    const upstream = await cozeChat({ cfg, userId: 'syj-estimate', messages, stream: true })
    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text().catch(() => '')
      return res.json({ ok: false, msg: `扣子接口 ${upstream.status}：${hintForStatus(upstream.status)}`, detail: detail.slice(0, 200) })
    }

    // 读流，累积 answer 文本
    const reader = upstream.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let full = ''
    let finalAnswer = ''
    let failHint = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const events = buf.split('\n\n')
      buf = events.pop() || ''
      for (const evt of events) {
        const evtName = (evt.split('\n').find((l) => l.startsWith('event:')) || '').slice(6).trim()
        const line = evt.split('\n').find((l) => l.startsWith('data:'))
        if (!line) continue
        const raw = line.slice(5).trim()
        if (raw === '[DONE]') continue
        try {
          const j = JSON.parse(raw)
          if (evtName.includes('failed') && j.last_error && j.last_error.code) {
            failHint = cozeErrorHint(j.last_error.code) || String(j.last_error.msg || '上游会话执行失败')
            continue
          }
          if (j.type !== 'answer' || typeof j.content !== 'string') continue
          if (evtName.includes('completed')) {
            // completed 事件带的是整段答案，用它覆盖增量拼接结果，避免同一段答案被拼两遍
            finalAnswer = j.content
          } else if (evtName.includes('delta')) {
            full += j.content
          } else {
            full += j.content
          }
        } catch {
          /* 忽略非 JSON 行 */
        }
      }
    }

    if (failHint) return res.json({ ok: false, msg: failHint })
    const answerText = finalAnswer || full
    const parsed = extractJson(answerText)
    const items = normalizeItems(parsed)
    if (!items.length) return res.json({ ok: false, raw: answerText.slice(0, 1200), msg: '智能体没有返回可用的结构化结果' })
    return res.json({ ok: true, items })
  } catch (e) {
    return res.json({ ok: false, msg: String(e.message || e) })
  }
})

/* ============ 静态资源 ============ */
const distDir = path.join(ROOT, 'dist')
app.use(express.static(distDir, { index: 'index.html', extensions: ['html'] }))
app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(distDir, 'index.html')))

app.listen(PORT, '0.0.0.0', () => {
  const c = getConfig()
  console.log(`食养记演示服务  http://localhost:${PORT}`)
  console.log(`后台 API 配置    http://localhost:${PORT}/admin.html  （管理密钥 ${ADMIN_KEY}）`)
  console.log(isLive(c) ? `已接入 ${c.apiBase}  bot=${c.botId}` : '当前为演示模式（本地知识库）')
})
