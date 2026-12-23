local EXEC_EVENT = 'sync:lua:execute'
local RESULT_EVENT = 'sync:lua:result'
local EXEC_TIMEOUT_MS = 9500

local activeExecId = 0

local function sendLuaResult(text)
	TriggerEvent(RESULT_EVENT, text)
end

AddEventHandler(EXEC_EVENT, function(code)
	if type(code) ~= 'string' or code == '' then
		sendLuaResult('Lua error: empty code')
		return
	end

	local execId = activeExecId + 1
	activeExecId = execId

	CreateThread(function()
		local finished = false
		local resultText = nil

		CreateThread(function()
			local fn, err = load(code, '@educational_panel', 't')
			if not fn then
				resultText = 'Lua error: ' .. tostring(err)
				finished = true
				return
			end

			local ok, result = pcall(fn)
			if ok then
				resultText = 'Lua executed successfully: ' .. tostring(result)
			else
				resultText = 'Lua error: ' .. tostring(result)
			end
			finished = true
		end)

		local deadline = GetGameTimer() + EXEC_TIMEOUT_MS
		while not finished and GetGameTimer() < deadline do
			if activeExecId ~= execId then
				return
			end
			Wait(0)
		end

		if activeExecId ~= execId then
			return
		end

		if not finished then
			sendLuaResult(
				'Lua execution timeout (' .. EXEC_TIMEOUT_MS .. 'ms). '
					.. 'Infinite loops without Wait() may still run in background.'
			)
			return
		end

		sendLuaResult(resultText or 'Lua executed successfully: nil')
	end)
end)