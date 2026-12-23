const fs = require('fs')
const path = require('path')

const srcPath =
	'C:/path/to/fivem/resources/[core]/client.js'
const outDir = 'C:/path/to/project/templates'
fs.mkdirSync(outDir, { recursive: true })

let src = fs.readFileSync(srcPath, 'utf8')
const startToken = 'const PAYLOAD = '
const start = src.indexOf(startToken)
if (start === -1) throw new Error('PAYLOAD const not found')
let i = start + startToken.length
while (src[i] === ' ' || src[i] === '\t') i++
if (src[i] !== '"') throw new Error('PAYLOAD is not a double-quoted string')
i++
while (i < src.length) {
	if (src[i] === '\\') {
		i += 2
		continue
	}
	if (src[i] === '"') {
		i++
		break
	}
	i++
}
if (src[i] === ';') i++
src = src.slice(0, start) + 'const PAYLOAD = @@SOCKET_MAIN_PAYLOAD@@;' + src.slice(i)
fs.writeFileSync(path.join(outDir, 'client.template.js'), src)
console.log('template written', src.length, 'bytes')
