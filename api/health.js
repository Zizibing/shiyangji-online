export default function handler(req, res) {
  const live = !!(String(process.env.COZE_BOT_ID || '').trim() && String(process.env.COZE_API_TOKEN || '').trim())
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.status(200).json({ ok: true, mode: live ? 'live' : 'demo', base: String(process.env.COZE_API_BASE || 'https://api.coze.cn').replace(/\/$/, ''), bot: live ? '已配置' : '未配置' })
}
