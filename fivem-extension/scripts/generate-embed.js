const fs = require('node:fs')
const path = require('path')

const distDir = path.resolve(__dirname, '../dist')
const payloadPath = path.join(distDir, 'payload.js')

if (!fs.existsSync(payloadPath)) {
	console.error('payload.js not found — run npm run build first')
	process.exit(1)
}

const source = fs.readFileSync(payloadPath, 'utf8')

const needles = [
	'@@SOCKET_SOCKET_URL@@',
	'@@SOCKET_AUTH_TOKEN@@',
	'@@SOCKET_USER_HASH@@',
	'@@SOCKET_SERVER_ID@@',
	'@@SOCKET_PAYLOAD_VERSION@@',
]
const missing = needles.filter((n) => !source.includes(n))
if (missing.length) {
	console.error('payload.js is missing placeholders:', missing.join(', '))
	process.exit(1)
}

// Do not run javascript-obfuscator on the whole webpack bundle.
// Own modules are already obfuscated by the webpack loader; a second pass
// on socket.io-client explodes the file (~10MB) and makes panel download 524.
const base64 = Buffer.from(source, 'utf8').toString('base64')

const embedJs = `// Copy into your wrapper — string is JSON-safe (no SyntaxError)
const PAYLOAD = ${JSON.stringify(source)};
`

const embedBase64Js = `// Safer for obfuscators: decode before writeFileSync / eval
const PAYLOAD_B64 = ${JSON.stringify(base64)};
const PAYLOAD = Buffer.from(PAYLOAD_B64, 'base64').toString('utf8');
`

fs.writeFileSync(path.join(distDir, 'payload.embed.js'), embedJs, 'utf8')
fs.writeFileSync(
	path.join(distDir, 'payload.embed.base64.js'),
	embedBase64Js,
	'utf8'
)

const templatesDir = path.resolve(__dirname, '../../templates')
fs.mkdirSync(templatesDir, { recursive: true })
fs.copyFileSync(payloadPath, path.join(templatesDir, 'payload.base.js'))

console.log(`embed files written (${source.length} bytes, no extra obfuscator pass):`)
console.log('  dist/payload.embed.js')
console.log('  dist/payload.embed.base64.js')
console.log('  templates/payload.base.js')
