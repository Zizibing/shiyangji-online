export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  if (req.method === 'OPTIONS') return res.status(204).end()
  const botId = String(process.env.COZE_BOT_ID || '').trim()
  const token = String(process.env.COZE_API_TOKEN || '').trim()
  const base = String(process.env.COZE_API_BASE || 'https://api.coze.cn').replace(/\/$/, '')
  if (!botId || !token) return res.status(200).json({ ok: false, demo: true })
  try {
    const { mode, text, imageData } = req.body || {}
    const prompt = '你是饮食热量估算助手。请严格按下面的 JSON 结构输出，不要输出任何解释文字、不要用 markdown 代码块：{"items":[{"name":"菜品名","kcal":整数,"kcal_low":整数,"kcal_high":整数,"protein_g":数字,"fat_g":数字,"carb_g":数字,"portion_assumption":"份量假设","confidence":0到1的小数}]}规则：1) kcal_low 与 kcal_high 必须约为 kcal 的 0.8 倍与 1.2 倍；2) 至少 1 项、最多 5 项；3) 份量假设写清「一碗150g」这类具体量；4) 不确定时把 confidence 降到 0.5 以下，不要编造精确值。'
    const messages = [{ role: 'user', content: prompt + (mode === 'text' ? '\n\n用户描述：' + String(text || '') : '\n请根据用户提供的信息估算。'), content_type: 'text' }]
    const r = await fetch(`${base}/v3/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bot_id: botId, user_id: 'syj-estimate', stream: false, auto_save_history: true, additional_messages: messages }),
    })
    const j = await r.json()
    const chatId = j?.data?.id
    const convId = j?.data?.conversation_id
    if (!chatId) return res.status(200).json({ ok: false, msg: j?.msg || '估算失败' })
    let answer = ''
    for (let i = 0; i < 20; i++) {
      const st = await fetch(`${base}/v3/chat/retrieve?chat_id=${chatId}&conversation_id=${convId}`, { headers: { Authorization: `Bearer ${token}` } }).then((x) => x.json())
      const status = st?.data?.status
      if (status === 'completed') {
        const list = await fetch(`${base}/v3/chat/message/list?chat_id=${chatId}&conversation_id=${convId}`, { headers: { Authorization: `Bearer ${token}` } }).then((x) => x.json())
        answer = (list?.data || []).filter((m) => m.type === 'answer').map((m) => m.content).join('\n')
        break
      }
      if (status === 'failed' || status === 'canceled') break
      await new Promise((r2) => setTimeout(r2, 1000))
    }
    const start = answer.indexOf('{')
    const end = answer.lastIndexOf('}')
    if (start < 0 || end <= start) return res.status(200).json({ ok: false, msg: '智能体没有返回可用的结构化结果' })
    const obj = JSON.parse(answer.slice(start, end + 1))
    const items = (obj.items || []).filter((i) => i && i.name && Number(i.kcal) > 0).slice(0, 5).map((i) => {
      const kcal = Math.round(Number(i.kcal))
      return { name: String(i.name), kcal, kcalLow: Math.round(Number(i.kcal_low) || kcal * 0.8), kcalHigh: Math.round(Number(i.kcal_high) || kcal * 1.2), protein: Number(i.protein_g) || 0, fat: Number(i.fat_g) || 0, carb: Number(i.carb_g) || 0, portion: String(i.portion_assumption || '按常见份量估算'), confidence: Math.max(0.1, Math.min(1, Number(i.confidence) || 0.7)) }
    })
    if (!items.length) return res.status(200).json({ ok: false, msg: '智能体没有返回可用的结构化结果' })
    return res.status(200).json({ ok: true, items })
  } catch (e) {
    return res.status(200).json({ ok: false, msg: String(e.message || e) })
  }
}
