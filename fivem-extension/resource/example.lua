-- Optional: trigger socket start from another resource
-- The extension also auto-starts on onResourceStart.

RegisterCommand('educational_socket_start', function()
	TriggerEvent('__SpinSocket:onStart')
	print('[educational_socket] start event triggered')
end, true)

RegisterCommand('educational_socket_status', function()
	local ok = exports.educational_socket:isSocketReady()
	print('[educational_socket] ready=' .. tostring(ok))
end, true)
