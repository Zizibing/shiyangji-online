/** 本地规则库兜底：把 02_扣子物料包 里的 12 个文本库建索引，提问时按字面相关度检索，
 *  用于 ① 给扣子补上下文（扣子知识库召回为空时） ② 云端不可用/额度耗尽时本地作答。
 *  只引用原文，不生成任何新数字。
 */
import fs from 'node:fs'
import path from 'node:path'

const CJK = /[\u4e00-\u9fa5]/
const MAX_CHUNK = 760

function tokens(s) {
  const out = []
  const text = String(s || '').toLowerCase()
  // 中文用二元组，英文/数字用词
  let run = ''
  for (const ch of text) {
    if (CJK.test(ch)) {
      if (run) {
        out.push(run)
        run = ''
      }
      out.push(ch)
    } else if (/[a-z0-9]/.test(ch)) {
      run += ch
      continue
    } else if (run) {
      if (run.length > 1) out.push(run)
      run = ''
    }
  }
  if (run.length > 1) out.push(run)
  const bigrams = []
  for (let i = 0; i < out.length - 1; i++) {
    const a = out[i]
    const b = out[i + 1]
    if (CJK.test(a) && CJK.test(b)) bigrams.push(a + b)
  }
  return [...new Set([...out.filter((t) => CJK.test(t)), ...bigrams, ...out.filter((t) => !CJK.test(t))])]
}

function splitDoc(docTitle, raw) {
  const lines = String(raw).replace(/\r/g, '').split('\n')
  const chunks = []
  let section = ''
  let buf = []
  const flush = () => {
    const text = buf.join('\n').trim()
    if (text.length < 24) {
      buf = []
      return
    }
    chunks.push({ title: section ? `${docTitle} · ${section}` : docTitle, text })
    buf = []
  }
  for (const line of lines) {
    const h = line.match(/^#{2,4}\s+(.*)$/)
    if (h) {
      flush()
      section = h[1].trim()
      continue
    }
    if (line.startsWith('# ')) continue
    buf.push(line)
    if (buf.join('\n').length > MAX_CHUNK) flush()
  }
  flush()
  return chunks
}

export function createKb(dir) {
  const docs = []
  let files = []
  try {
    files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.md'))
  } catch {
    return { size: 0, chunks: 0, search: () => [] }
  }
  for (const f of files) {
    const title = f.replace(/\.md$/i, '')
    try {
      const raw = fs.readFileSync(path.join(dir, f), 'utf8')
      for (const c of splitDoc(title, raw)) docs.push(c)
    } catch {
      /* 单个库读失败不影响其它 */
    }
  }
  // 预先算词频与文档频率
  const df = new Map()
  for (const d of docs) {
    d.toks = tokens(d.text + ' ' + d.title)
    d.tf = new Map()
    for (const t of d.toks) d.tf.set(t, (d.tf.get(t) || 0) + 1)
    for (const t of new Set(d.toks)) df.set(t, (df.get(t) || 0) + 1)
  }
  const N = docs.length || 1

  function search(query, k = 3) {
    const q = tokens(query)
    if (!q.length || !docs.length) return []
    const scored = []
    for (const d of docs) {
      let score = 0
      let hit = 0
      for (const t of q) {
        const tf = d.tf.get(t)
        if (!tf) continue
        const idf = Math.log(1 + N / (1 + (df.get(t) || 0)))
        score += (1 + Math.log(tf)) * idf
        hit++
      }
      if (score <= 0) continue
      // 命中的查询词越多越优先，长度长的块轻微降权
      score = score * (1 + hit / q.length) / Math.sqrt(1 + d.text.length / 700)
      scored.push({ score, chunk: d, hit })
    }
    scored.sort((a, b) => b.score - a.score)
    return scored.slice(0, k).map((s) => ({ title: s.chunk.title, text: s.chunk.text, score: Math.round(s.score * 100) / 100 }))
  }

  return { size: files.length, chunks: docs.length, search }
}

const cut = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s)

/** 摘录原文时去掉代码围栏与行首标题号，否则前端会把它当代码块整段吞掉 */
const clean = (s) =>
  String(s || '')
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s{4,}/gm, '')
    .replace(/^\|?\s*-{3,}\s*\|?\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** 拼成给模型看的参考块：只放命中规则原文，明确要求不得编造数字 */
export function kbContext(hits, limit = 1400) {
  if (!hits || !hits.length) return ''
  let out = '<rules source="本地规则库">\n'
  for (const h of hits) {
    const seg = `【${h.title}】\n${cut(clean(h.text), 520)}\n`
    if (out.length + seg.length > limit) break
    out += seg
  }
  out += '</rules>\n（以上为用户上传规则库原文摘录，回答必须遵守；库里没有的数值不要编，说明查不到并给出查询入口。）'
  return out
}

/** 云端不可用时，用规则库原文拼一条兜底回复（markdown，气泡会正常排版） */
export function kbFallback(answer, hits, reason = '') {
  const head = '✅ 这几条来自你的食养规则库：'
  if (!hits || !hits.length) {
    return `💡 这条没在你的规则库里找到对应条款。\n\n可以问得更具体一些，比如「晚餐怎么搭」「蛋白质吃多少」「外卖怎么点」。`
  }
  // 去重：首句相同即视为同一规则（不同手册常抄同一条原文），只留解释更全的那条
  const keys = new Set()
  const picked = []
  for (const h of hits) {
    if (/用途声明|数据性质|数据来源|不构成医疗|本库的定位/.test(h.text)) continue
    const first = clean(h.text).split('\n')[0].replace(/[\s*|>`#]+/g, '').slice(0, 30)
    if (keys.has(first)) continue
    keys.add(first)
    picked.push({ ...h, goodTitle: h.title.includes('·') })
  }
  let use = picked.filter((h) => h.goodTitle)
  if (!use.length) use = picked
  // 相关度太低就诚实说没命中，不要把无关条款倒给用户
  if (!use.length || use[0].score < 12) {
    return `💡 这条没在你的规则库里找到对应条款。\n\n可以问得更具体一些，比如「晚餐怎么搭」「蛋白质吃多少」「外卖怎么点」。`
  }
  const title = (s) => s.replace(/（原文[\s\S]*$/g, '').replace(/\(原文[\s\S]*$/g, '').trim()
  const body = use
    .slice(0, 2)
    .map((h, i) => `### ${i + 1} · ${title(h.title)}\n\n${clean(cut(h.text, 380))}`)
    .join('\n\n')
  return `${head}\n\n${body}\n\n---\n\n💡 想把这些条款换算成你自己的克数，直接说「按我今天的额度配一份」。`
}
