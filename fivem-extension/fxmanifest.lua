fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'educational_socket'
author 'Spin'
description 'Secure Socket.IO client for panel communication'
version '1.0.0'

-- Built bundle (run npm run build first)
server_script 'dist/payload.js'

dependencies {
	'/onesync',
}
