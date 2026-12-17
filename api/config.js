const cfg = () => ({
  botId: String(process.env.COZE_BOT_ID || '').trim(),
  token: String(process.env.COZE_API_TOKEN || '').trim(),
})

export default function handler(req, res) {
  const c = cfg()
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.status(200).json({ configured: !!(c.botId && c.token), assistantName: '苗苗管家' })
}
