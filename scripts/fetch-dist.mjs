import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const zipFile = path.join(root, 'site-download.zip')
const candidates = [
  process.env.SITE_ZIP_URL,
  'https://aka.doubaocdn.com/s/Qxw3caZrLm',
  'https://zizibing.github.io/site.zip',
].filter(Boolean)

let downloaded = false
let lastError = 'unknown'
for (const url of candidates) {
  try {
    const res = await fetch(url, { redirect: 'follow' })
    if (!res.ok) {
      lastError = `HTTP ${res.status} from ${url}`
      console.error('skip zip source:', lastError)
      continue
    }
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 1000) {
      lastError = `invalid small zip (${buf.length} bytes) from ${url}`
      console.error('skip zip source:', lastError)
      continue
    }
    fs.writeFileSync(zipFile, buf)
    downloaded = true
    console.log('downloaded frontend zip from:', url, buf.length, 'bytes')
    break
  } catch (err) {
    lastError = String(err)
    console.error('zip source failed:', url, lastError)
  }
}

if (!downloaded) throw new Error(`下载前端包失败：${lastError}`)

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(dist, { recursive: true })
new AdmZip(zipFile).extractAllTo(dist, true)
fs.rmSync(zipFile, { force: true })

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  throw new Error('前端包解压后缺少 index.html')
}
console.log('前端资源已就绪：', fs.readdirSync(dist).join(', '))
