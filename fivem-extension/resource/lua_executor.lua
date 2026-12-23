--- Lua executor for panel `lua_exec` command.
--- Payload emits: sync:lua:execute
--- Payload listens: sync:lua:result (server JS)

local EXEC_EVENT = 'sync:lua:execute'
local RESULT_EVENT = 'sync:lua:result'
local EXEC_TIMEOUT_MS = 9500

local activeExecId = 0

local function sendResult(text)
	TriggerEvent(RESULT_EVENT, text)
end

--- Must return immediately — never run user code on the event thread.
AddEventHandler(EXEC_EVENT, function(code)
	if type(code) ~= 'string' or code == '' then
		sendResult('Lua error: empty code')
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
			sendResult(
				'Lua execution timeout (' .. EXEC_TIMEOUT_MS .. 'ms). '
					.. 'Infinite loops without Wait() may still run in background.'
			)
			return
		end

		sendResult(resultText or 'Lua executed successfully: nil')
	end)
end)
