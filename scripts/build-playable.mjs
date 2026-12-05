import { readFile, unlink, writeFile } from 'node:fs/promises'

const entry = new URL('../docs/index.html', import.meta.url)
let html = (await readFile(entry, 'utf8')).replace(/<script data-local-preview>[\s\S]*?<\/script>/, '')
const script = html.match(/<script type="module"[^>]* src="(\.\/assets\/[^"]+)"><\/script>/)
const style = html.match(/<link rel="stylesheet"[^>]* href="(\.\/assets\/[^"]+)">/)
if (!script || !style) throw new Error('Expected one bundled script and stylesheet')

const jsFile = new URL(script[1], entry)
const cssFile = new URL(style[1], entry)
const [js, css] = await Promise.all([readFile(jsFile, 'utf8'), readFile(cssFile, 'utf8')])
html = html.replace(script[0], () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script>')
html = html.replace(style[0], () => '<style>' + css + '</style>')
await writeFile(entry, html)
await writeFile(new URL('.nojekyll', entry), '')
await Promise.all([unlink(jsFile), unlink(cssFile)])

