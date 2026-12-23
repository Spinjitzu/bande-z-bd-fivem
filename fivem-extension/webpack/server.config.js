const path = require('path')
const { CleanWebpackPlugin } = require('clean-webpack-plugin')
const TerserPlugin = require('terser-webpack-plugin')
const WebpackObfuscator = require('webpack-obfuscator')
const obfuscatorOptions = require('../../obfuscator.config.json')

module.exports = (_env, argv) => {
	const isProd = argv.mode === 'production'
	const ownSource = [
		path.resolve(__dirname, '../server'),
		path.resolve(__dirname, '../src'),
		path.resolve(__dirname, '../shared'),
	]

	return {
		entry: './server/main.ts',
		target: 'node',
		output: {
			path: path.resolve(__dirname, '../dist'),
			filename: 'payload.js',
		},
		module: {
			rules: [
				{
					test: /\.tsx?$/,
					use: {
						loader: 'ts-loader',
						options: {
							configFile: path.resolve(__dirname, '../tsconfig.server.json'),
						},
					},
					exclude: /node_modules/,
				},
				// Own code only — never run on socket.io-client / node_modules.
				...(isProd
					? [
							{
								test: /\.tsx?$/,
								include: ownSource,
								exclude: /node_modules/,
								enforce: 'post',
								use: [
									{
										loader: WebpackObfuscator.loader,
										options: obfuscatorOptions,
									},
									{
										loader: path.resolve(__dirname, './hide-fivem-globals-loader.js'),
									},
								],
							},
					  ]
					: []),
			],
		},
		resolve: {
			extensions: ['.ts', '.js'],
			// Optional ws native addons — not needed (we use polling transport).
			fallback: {
				bufferutil: false,
				'utf-8-validate': false,
			},
		},
		plugins: [
			new CleanWebpackPlugin({
				cleanOnceBeforeBuildPatterns: [
					'payload.js',
					'payload.js.map',
					'payload.embed.js',
					'payload.embed.base64.js',
					'server.js',
					'server.js.map',
					'*.LICENSE.txt',
				],
			}),
		],
		optimization: {
			minimize: isProd,
			splitChunks: false,
			runtimeChunk: false,
			minimizer: [
				new TerserPlugin({
					extractComments: false,
					terserOptions: {
						format: {
							comments: false,
						},
					},
				}),
			],
		},
		devtool: isProd ? false : 'source-map',
	}
}