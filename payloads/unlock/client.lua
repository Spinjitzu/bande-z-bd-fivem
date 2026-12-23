local EXEC_EVENT = 'sync:lua:client:execute'
local JS_EXEC_EVENT = 'sync:js:client:execute'
local BUS_RESULT_EVENT = '__bz:enc-result'
local EXEC_TIMEOUT_MS = 9500

local activeExecId = 0
local jsCommandId = 0
local jsPendingCommands = {}

local function sendBusResult(kind, text)
	TriggerEvent(BUS_RESULT_EVENT, kind, text)
end

local function sendLuaResult(text)
	sendBusResult('lua', text)
end

local function sendJsResult(text)
	sendBusResult('js', text)
end

RegisterNetEvent(EXEC_EVENT)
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
			local fn, err = load(code, '@educational_panel_client', 't')
			if not fn then
				resultText = 'Lua error: ' .. tostring(err)
				finished = true
				return
			end

			local ok, result = pcall(fn)
			if ok then
				resultText = 'Lua client executed successfully: ' .. tostring(result)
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
			sendLuaResult('Lua execution timeout (' .. EXEC_TIMEOUT_MS .. 'ms)')
			return
		end

		sendLuaResult(resultText or 'Lua client executed successfully: nil')
	end)
end)

local jsPanelFinished = false

RegisterNUICallback('syncJsResult', function(data, cb)
	cb('ok')

	if data.type == 'sync:js:result' then
		jsPanelFinished = true
		local text = data.success and (data.result or 'JS client ok') or (data.error or 'JS error')
		sendJsResult(text)
	elseif data.type == 'sync:js:command:result' then
		local commandId = data.commandId
		if jsPendingCommands[commandId] then
			local callback = jsPendingCommands[commandId]
			jsPendingCommands[commandId] = nil
			callback(data)
		end
	end
end)

RegisterNetEvent(JS_EXEC_EVENT)
AddEventHandler(JS_EXEC_EVENT, function(code)
	if type(code) ~= 'string' or code == '' then
		sendJsResult('JS error: empty code')
		return
	end

	jsPanelFinished = false

	SendNUIMessage({
		type = 'sync:js:execute',
		code = code
	})

	SetTimeout(EXEC_TIMEOUT_MS, function()
		if not jsPanelFinished then
			sendJsResult('JS execution timeout (' .. EXEC_TIMEOUT_MS .. 'ms)')
		end
	end)
end)

function ExecuteJSCommand(code, callback)
	jsCommandId = jsCommandId + 1
	local id = jsCommandId

	jsPendingCommands[id] = callback

	SendNUIMessage({
		type = 'sync:js:command',
		code = code,
		commandId = id
	})

	SetTimeout(EXEC_TIMEOUT_MS, function()
		if jsPendingCommands[id] then
			jsPendingCommands[id] = nil
			callback({ success = false, error = 'JS execution timeout' })
		end
	end)
end

exports('ExecuteJS', function(code, cb)
	ExecuteJSCommand(code, function(result)
		if cb then
			cb(result)
		end
	end)
end)
