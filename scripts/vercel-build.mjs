import fs from 'node:fs'
import './fetch-dist.mjs'
fs.cpSync('dist', 'public', { recursive: true, force: true })
console.log('Vercel build: dist copied to public')
