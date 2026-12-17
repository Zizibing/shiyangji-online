import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const zipFile = path.join(root, 'site-download.zip')
const url = process.env.SITE_ZIP_URL || 'https://zizibing.github.io/site.zip'

const res = await fetch(url, { redirect: 'follow' })
if (!res.ok) throw new Error(`下载前端包失败：HTTP ${res.status}`)
fs.writeFileSync(zipFile, Buffer.from(await res.arrayBuffer()))

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(dist, { recursive: true })
new AdmZip(zipFile).extractAllTo(dist, true)
fs.rmSync(zipFile, { force: true })

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  throw new Error('前端包解压后缺少 index.html')
}
console.log('前端资源已就绪：', fs.readdirSync(dist).join(', '))
