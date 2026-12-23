import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JavaScriptObfuscator from 'javascript-obfuscator'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.join(__dirname, 'dist')
const configPath = path.join(__dirname, '..', 'obfuscator.config.json')
const baseOptions = JSON.parse(fs.readFileSync(configPath, 'utf8'))

const reservedExports = [
	'^clientIdFromToken$',
	'^encryptWithKey$',
	'^decryptWithKey$',
	'^sessionKeyFromBase64$',
]

const options = {
	...baseOptions,
	reservedNames: [...(baseOptions.reservedNames || []), ...reservedExports],
}

const skip = new Set(['payload-builder.js'])
const files = fs.readdirSync(distDir).filter((name) => name.endsWith('.js') && !skip.has(name))
if (files.length === 0) {
	throw new Error('hub/dist has no JS files to obfuscate')
}

for (const name of files) {
	const filePath = path.join(distDir, name)
	const source = fs.readFileSync(filePath, 'utf8')
	const result = JavaScriptObfuscator.obfuscate(source, options)
	fs.writeFileSync(filePath, result.getObfuscatedCode())
	console.log(`obfuscated ${name} (${source.length} -> ${result.getObfuscatedCode().length} bytes)`)
}
