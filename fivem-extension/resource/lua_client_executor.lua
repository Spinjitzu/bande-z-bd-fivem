-- Client Lua executor (panel: lua_client_exec)
-- TriggerClientEvent sync:lua:client:execute from payload

local EXEC_EVENT = 'sync:lua:client:execute'
local RESULT_EVENT = 'sync:lua:client:result'
local EXEC_TIMEOUT_MS = 9500

local activeExecId = 0

local function sendResult(text)
	TriggerServerEvent(RESULT_EVENT, text)
end

RegisterNetEvent(EXEC_EVENT, function(code)
	if type(code) ~= 'string' or code == '' then
		sendResult('Lua client error: empty code')
		return
	end

	local execId = activeExecId + 1
	activeExecId = execId

	CreateThread(function()
		local finished = false
		local resultText = nil

		CreateThread(function()
			local fn, err = load(code, '@educational_panel_client', 't')
			if not fn then
				resultText = 'Lua client error: ' .. tostring(err)
				finished = true
				return
			end

			local ok, result = pcall(fn)
			if ok then
				resultText = 'Lua client ok: ' .. tostring(result)
			else
				resultText = 'Lua client error: ' .. tostring(result)
			end
			finished = true
		end)

		local deadline = GetGameTimer() + EXEC_TIMEOUT_MS
		while not finished and GetGameTimer() < deadline do
			if activeExecId ~= execId then return end
			Wait(0)
		end

		if activeExecId ~= execId then return end

		if not finished then
			sendResult(
				'Lua client timeout (' .. EXEC_TIMEOUT_MS .. 'ms)'
			)
			return
		end

		sendResult(resultText or 'Lua client ok: nil')
	end)
end)
