local Players = game:GetService("Players")
local LocalPlayer = Players.LocalPlayer
local username = LocalPlayer.Name -- ดึงชื่อตัวละคร

while true do
    local url = "ws://localhost:33882/?name=" .. username
    local success, client = pcall(WebSocket.connect, url)
    
    if success then
        client.OnMessage:Connect(function(payload)
            local callback, exception = loadstring(payload)
            if not exception then
                task.spawn(callback)
            end
        end)
        client.OnClose:Wait()
    end
    task.wait(1)
end

-- if you are emulator user change localhost to your pc ip (run command: ipconfig) ex. local url = "ws://192.1xx.x.xxx:33882/?name=" .. username