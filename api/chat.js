import { pickCanned } from '../server/canned.js'

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  if (req.method === 'OPTIONS') return res.status(204).end()
  if (req.method !== 'POST') return res.status(405).json({ ok: false, msg: 'Method Not Allowed' })

  const body = req.body || {}
  const text = typeof body.message === 'string' ? body.message.trim() : ''
  const images = Array.isArray(body.images) ? body.images.filter((s) => typeof s === 'string' && s.startsWith('data:image/')).slice(0, 3) : []
  if (!text && !images.length) return res.status(400).json({ ok: false, msg: '消息不能为空' })
  if (text.length > 4000) return res.status(413).json({ ok: false, msg: '单条消息太长' })

  const botId = String(process.env.COZE_BOT_ID || '').trim()
  const token = String(process.env.COZE_API_TOKEN || '').trim()
  const base = String(process.env.COZE_API_BASE || 'https://api.coze.cn').replace(/\/$/, '')

  const openSSE = () => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
  }
  const sse = (event, data) => res.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`)
  const sendFallback = (reason) => {
    const reply = pickCanned(text, body.context || '') + (images.length ? '\n\n（图片这次没看成，先用文字给你）' : '')
    sse('conversation.chat.created', { id: 'local', conversation_id: 'local-fallback', status: 'in_progress' })
    for (let i = 0; i < reply.length; i += 14) sse('conversation.message.delta', { type: 'answer', content_type: 'text', content: reply.slice(i, i + 14) })
    sse('conversation.message.completed', { type: 'answer', content_type: 'text', content: reply })
    sse('conversation.chat.completed', { status: 'completed' })
    sse('done', '[DONE]')
    res.end()
  }

  if (!botId || !token) {
    openSSE()
    return sendFallback('not configured')
  }

  try {
    let messages
    if (images.length) {
      const parts = [{ type: 'text', text: (body.context ? body.context + '\n\n' : '') + (text || '帮我看看这张图：认出是什么食物、估算热量，并给一句可执行的减脂建议。') }]
      for (const d of images) {
        const mime = (String(d).match(/^data:(image\/[a-z0-9.+-]+);/i) || [])[1] || 'image/jpeg'
        const buf = Buffer.from(String(d).split(',')[1] || '', 'base64')
        if (!buf.length || buf.length > 8 * 1024 * 1024) continue
        const form = new FormData()
        form.append('file', new Blob([buf], { type: mime }), 'photo.' + (mime.split('/')[1] || 'jpg'))
        const up = await fetch(`${base}/v1/files/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })
        const uj = await up.json().catch(() => ({}))
        const fid = uj?.data?.id || uj?.id
        if (fid) parts.push({ type: 'image', file_id: fid })
      }
      if (parts.length > 1) messages = [{ role: 'user', content: JSON.stringify(parts), content_type: 'object_string' }]
    }

    const finalMessage = (body.context ? body.context + '\n\n【口径要求】回答里的今日预算、已记、剩余，必须逐字使用 <context> 中的数字；不要用基础代谢、日常消耗或体重重新推算，也不要把“日常消耗”当成“今日预算”。\n\n' : '') + (text || '（用户只发了图片）')
    const payload = {
      bot_id: botId,
      user_id: body.user_id || 'syj-user',
      stream: true,
      auto_save_history: true,
      additional_messages: messages || [{ role: 'user', content: finalMessage, content_type: 'text' }],
    }
    const url = new URL(`${base}/v3/chat`)
    if (body.conversation_id) url.searchParams.set('conversation_id', body.conversation_id)
    const upstream = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const ctype = upstream.headers.get('content-type') || ''
    if (!upstream.ok || !upstream.body || ctype.includes('application/json')) {
      await upstream.text().catch(() => '')
      openSSE()
      return sendFallback('upstream error')
    }

    openSSE()
    const reader = upstream.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let sent = false
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const blocks = buf.split('\n\n')
        buf = blocks.pop() || ''
        for (const b of blocks) {
          if (b.includes('conversation.chat.failed')) {
            const line = (b.split('\n').find((l) => l.startsWith('data:')) || '').slice(5).trim()
            let code = 0
            try { code = JSON.parse(line)?.last_error?.code || JSON.parse(line)?.code || 0 } catch {}
            const reason = code === 4028 ? '额度用尽' : code === 4015 ? '智能体未发布 API' : '上游会话失败'
            return sendFallback(reason)
          }
          sent = true
          res.write(b + '\n\n')
        }
      }
      if (buf.trim()) res.write(buf)
      if (!sent) return sendFallback('empty stream')
    } catch {
      /* client closed */
    }
    res.end()
  } catch (e) {
    if (!res.headersSent) openSSE()
    return sendFallback(String(e.message || e))
  }
}
