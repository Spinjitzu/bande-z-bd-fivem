const parser = require('@babel/parser')
const traverse = require('@babel/traverse').default
const generate = require('@babel/generator').default
const t = require('@babel/types')

const KEEP_AS_IDENTIFIER = new Set([
	'globalThis',
	'undefined',
	'NaN',
	'Infinity',
	'arguments',
	'eval',
	'super',
	'this',
	'require',
	'module',
	'exports',
	'__dirname',
	'__filename',
	'__webpack_require__',
])

function parseSource(code) {
	const plugins = [
		'optionalChaining',
		'nullishCoalescingOperator',
		'classProperties',
		'classPrivateProperties',
		'classPrivateMethods',
		'dynamicImport',
		'topLevelAwait',
		'numericSeparator',
		'objectRestSpread',
	]
	const attempts = [
		{ sourceType: 'script', plugins },
		{ sourceType: 'unambiguous', plugins },
		{ sourceType: 'module', plugins },
	]
	let lastErr
	for (const opts of attempts) {
		try {
			return parser.parse(code, {
				...opts,
				errorRecovery: false,
				allowReturnOutsideFunction: true,
			})
		} catch (err) {
			lastErr = err
		}
	}
	throw lastErr
}

function globalThisMember(name) {
	return t.memberExpression(t.identifier('globalThis'), t.stringLiteral(name), true)
}

module.exports = function hideFivemGlobalsLoader(source) {
	if (this.cacheable) this.cacheable()

	const ast = parseSource(source)

	traverse(ast, {
		MemberExpression(path) {
			const node = path.node
			if (node.computed) return
			if (!t.isIdentifier(node.property)) return
			if (node.property.name === '__proto__') return
			node.computed = true
			node.property = t.stringLiteral(node.property.name)
		},
		OptionalMemberExpression(path) {
			const node = path.node
			if (node.computed) return
			if (!t.isIdentifier(node.property)) return
			node.computed = true
			node.property = t.stringLiteral(node.property.name)
		},
		Identifier(path) {
			if (!path.isReferencedIdentifier()) return
			if (KEEP_AS_IDENTIFIER.has(path.node.name)) return

			const parent = path.parentPath
			if (parent.isMetaProperty()) return
			if (parent.isLabeledStatement()) return
			if (parent.isBreakStatement() || parent.isContinueStatement()) return
			if (parent.isImportSpecifier() || parent.isExportSpecifier()) return
			if (parent.isMemberExpression() && parent.node.property === path.node && !parent.node.computed) {
				return
			}
			if (
				parent.isOptionalMemberExpression() &&
				parent.node.property === path.node &&
				!parent.node.computed
			) {
				return
			}
			if (parent.isObjectProperty() && parent.node.key === path.node && !parent.node.computed) {
				return
			}

			if (path.scope.getBinding(path.node.name)) return

			path.replaceWith(globalThisMember(path.node.name))
			path.skip()
		},
	})

	return generate(ast, {
		compact: false,
		comments: false,
		retainLines: false,
	}).code
}
