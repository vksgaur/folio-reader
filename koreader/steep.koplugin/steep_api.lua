--[[ Reads and writes files in the GitHub repository that Steep syncs with. ]]

local https = require("ssl.https")
local http = require("socket.http")
local ltn12 = require("ltn12")
local rapidjson = require("rapidjson")
local sha2 = require("ffi/sha2")
local socket = require("socket")
local socketutil = require("socketutil")

local here = debug.getinfo(1, "S").source:match("^@(.*)/[^/]*$") or "."

local M = {
    HOST = "api.github.com",
    PORT = 443,
    CERTIFICATES = here .. "/cacert.pem",
}

-- Does this certificate belong to the host we asked for?
local function names(cert, host)
    local san = (cert:extensions() or {})["2.5.29.17"]
    for _, name in ipairs(san and san.dNSName or {}) do
        name = name:lower()
        if name == host then return true end
        if name:sub(1, 2) == "*." and host:match("^[^.]+(%..+)$") == name:sub(2) then return true end
    end
    return false
end

-- KOReader does not check certificates by default. This connection carries a token, so it must.
local function secureSocket()
    local conn = https.tcp({
        protocol = "any",
        options = { "all", "no_sslv2", "no_sslv3", "no_tlsv1" },
        verify = "peer",
        cafile = M.CERTIFICATES,
    })()
    local connect = conn.connect
    function conn:connect(host, port)
        local ok = connect(self, host, port)
        local cert = self:getpeercertificate()
        if not cert or not names(cert, host) then
            self:close()
            socket.try(nil, "certificate verify failed: wrong host")
        end
        return ok
    end
    return conn
end

--- Returns the reply's text, or nil and a reason: network, clock, access, missing, conflict, busy.
function M.call(cfg, method, path, body, accept, file)
    local parts = {}
    for part in path:gmatch("[^/]+") do
        parts[#parts + 1] = part:gsub("[^%w%-_.~]", function(c) return string.format("%%%02X", c:byte()) end) .. ""
    end
    local address = string.format("https://%s:%d/repos/%s/%s/contents/%s", M.HOST, M.PORT, cfg.owner, cfg.repo, table.concat(parts, "/"))
    if method == "GET" then
        address = address .. "?ref=" .. cfg.branch:gsub("[^%w%-_.~]", function(c) return string.format("%%%02X", c:byte()) end)
    end
    local reply = {}
    -- A whole book can take minutes on slow Wi-Fi
    socketutil:set_timeout(socketutil.LARGE_BLOCK_TIMEOUT, file and 15 * 60 or socketutil.FILE_TOTAL_TIMEOUT)
    local ok, code, headers = http.request({
        url = address,
        method = method,
        create = secureSocket,
        redirect = false, -- the token goes to GitHub and nowhere else
        sink = file and socketutil.file_sink(file) or socketutil.table_sink(reply),
        source = body and ltn12.source.string(body) or nil,
        headers = {
            ["Authorization"] = "Bearer " .. cfg.token,
            ["Accept"] = accept or "application/vnd.github+json",
            ["X-GitHub-Api-Version"] = "2022-11-28",
            ["User-Agent"] = "Steep-KOReader",
            ["Content-Type"] = body and "application/json" or nil,
            ["Content-Length"] = body and #body or nil,
        },
    })
    socketutil:reset_timeout()
    if not ok or type(code) ~= "number" then
        code = tostring(code)
        return nil, code:find("certificate", 1, true) and "clock" or code:find("No space", 1, true) and "disk" or "network", code
    end
    if code == 200 or code == 201 then return table.concat(reply) end
    if code == 404 then return nil, "missing", code end
    if code == 409 or code == 422 then return nil, "conflict", code end
    if code == 429 or code >= 500 or (code == 403 and headers and headers["x-ratelimit-remaining"] == "0") then return nil, "busy", code end
    return nil, "access", code
end

M.encode = rapidjson.encode

local function decode(text)
    local ok, data = pcall(rapidjson.decode, text)
    if ok and type(data) == "table" then return data end
    return nil, "unreadable"
end

function M.read(cfg, path)
    -- "raw" also works for files over 1 MB, which GitHub otherwise returns empty
    local text, why, code = M.call(cfg, "GET", path, nil, "application/vnd.github.raw+json")
    if not text then return nil, why, code end
    return decode(text)
end

M.decode = decode

--- Saves a file from the repository straight to this device, without holding it in memory.
function M.download(cfg, path, to)
    local file = io.open(to, "wb")
    if not file then return nil, "disk" end
    local ok, why, code = M.call(cfg, "GET", path, nil, "application/vnd.github.raw+json", file)
    if io.type(file) == "file" then file:close() end
    if not ok then
        os.remove(to)
        return nil, why, code
    end
    return true
end

function M.write(cfg, path, data, message)
    local why, code
    for _ = 1, 3 do
        local info, about
        info, why, code = M.call(cfg, "GET", path, nil, "application/vnd.github.object+json")
        if info then
            about = decode(info)
            if not about or type(about.sha) ~= "string" then return nil, "unreadable" end
        elseif why ~= "missing" then
            return nil, why, code
        end
        local ok
        ok, why, code = M.call(cfg, "PUT", path, rapidjson.encode({
            message = message,
            branch = cfg.branch,
            sha = about and about.sha or nil,
            content = sha2.bin_to_base64(rapidjson.encode(data)),
        }))
        if ok then return true end
        if why ~= "conflict" then break end
    end
    return nil, why, code
end

--- A picture from anywhere on the web. Nothing private is sent.
function M.picture(address, limit)
    local parts, size = {}, 0
    socketutil:set_timeout(5, 20)
    local collect = socketutil.table_sink(parts)
    local ok, code = http.request({
        url = address,
        method = "GET",
        sink = function(chunk, err)
            if chunk then
                size = size + #chunk
                if size > limit then return nil, "too large" end
            end
            return collect(chunk, err)
        end,
    })
    socketutil:reset_timeout()
    if ok and code == 200 and size > 0 then return table.concat(parts) end
end

return M
