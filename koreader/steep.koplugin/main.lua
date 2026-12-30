--[[--
Steep for KOReader.

Articles: unread articles in Steep become EPUBs on this device.
Books: EPUBs uploaded to Steep are copied to "Steep Books", in the main storage.
Finished: an article marked as finished in KOReader is archived by Steep.
Highlights: passages marked in KOReader go to the "koreader" folder of the repository Steep syncs with.
Only this plugin writes in that folder, and it writes nowhere else. Steep picks the passages up from
there and adds them to its own articles and books, so the two never overwrite each other's work.
By itself it syncs when Wi-Fi is already on. It never turns Wi-Fi on.

@module koplugin.steep
--]]--

local BookList = require("ui/widget/booklist")
local DataStorage = require("datastorage")
local Device = require("device")
local Dispatcher = require("dispatcher")
local FileManager = require("apps/filemanager/filemanager")
local InfoMessage = require("ui/widget/infomessage")
local LuaSettings = require("luasettings")
local MultiInputDialog = require("ui/widget/multiinputdialog")
local NetworkMgr = require("ui/network/manager")
local ReadHistory = require("readhistory")
local SpinWidget = require("ui/widget/spinwidget")
local Trapper = require("ui/trapper")
local UIManager = require("ui/uimanager")
local WidgetContainer = require("ui/widget/container/widgetcontainer")
local ffiUtil = require("ffi/util")
local lfs = require("libs/libkoreader-lfs")
local logger = require("logger")
local md5 = require("ffi/sha2").md5
local util = require("util")
local _ = require("gettext")
local T = ffiUtil.template

-- Loaded here because KOReader looks in the plugin's own folder only while the plugin is starting
local Api = require("steep_api")
local Text = require("steep_text")

local IMAGE_LIMIT = 4 * 1024 * 1024
local INDEX = "koreader/index.json"
local EVERY = 30 * 60 -- seconds between automatic syncs
local AFTER_FAILURE = 5 * 60

-- KOReader makes a new copy of the plugin whenever a book is opened or closed. This is shared by all of them.
local Auto = { running = false, told = {} }

local Steep = WidgetContainer:extend{
    name = "steep",
    is_doc_only = false,
}

local WHY = {
    network = _("Could not reach GitHub. Check the Wi-Fi and try again."),
    clock = _("The connection to GitHub could not be verified, so nothing was sent. This usually means the date on this device is wrong, or that the Wi-Fi needs you to sign in first."),
    access = _("GitHub refused the token. It may have expired, or it may not have read and write access to this repository's contents."),
    missing = _("Steep's library was not found. Check the repository name and branch, and that the token covers this repository."),
    busy = _("GitHub asked us to wait. Try again in a few minutes."),
    conflict = _("Something else was writing to the repository at the same moment. Try again."),
    unreadable = _("GitHub sent something that could not be read. Try again."),
    disk = _("An article could not be saved on this device. Check the free space."),
}

local function str(v) return type(v) == "string" and v or "" end
local function num(v) return type(v) == "number" and v or 0 end

function Steep:init()
    self.store = LuaSettings:open(DataStorage:getSettingsDir() .. "/steep.lua")
    -- The real path, because KOReader's own records use it
    self.folder = (ffiUtil.realpath(DataStorage:getFullDataDir() .. "/..") or ffiUtil.dirname(DataStorage:getFullDataDir())) .. "/steep"
    -- Books are kept, so they go where KOReader looks for books
    self.book_folder = Device.home_dir and (ffiUtil.realpath(Device.home_dir) or Device.home_dir) .. "/Steep Books" or self.folder .. "/Books"
    Dispatcher:registerAction("steep_sync", { category = "none", event = "SteepSync", title = _("Steep: sync"), general = true })
    Dispatcher:registerAction("steep_open", { category = "none", event = "SteepOpen", title = _("Steep: open articles"), general = true })
    Dispatcher:registerAction("steep_books", { category = "none", event = "SteepBooks", title = _("Steep: open books"), general = true })
    self.ui.menu:registerToMainMenu(self)
    Auto.instance = self
    -- Back in the file list, for instance because a book was just closed
    if not self.ui.document then self:syncSoon(3) end
end

function Steep:onCloseWidget()
    if Auto.instance == self then Auto.instance = nil end
end

function Steep:option(name, default)
    local v = self.store:readSetting(name)
    if v == nil then return default end
    return v
end

function Steep:setOption(name, value)
    self.store:saveSetting(name, value)
    self.store:flush()
end

function Steep:say(text, seconds)
    UIManager:show(InfoMessage:new{ text = text, timeout = seconds })
end

--[[ ---------- Connection ---------- ]]

-- steep.txt is copied into the settings and then removed, so the token is kept in one place only
function Steep:takeSetupFile()
    for _, folder in ipairs({ self.path or "", DataStorage:getFullDataDir() }) do
        local file = folder .. "/steep.txt"
        if folder ~= "" and lfs.attributes(file, "mode") == "file" then
            local cfg = Text.readSetup(util.readFromFile(file, "rb"))
            if cfg then
                self:setOption("connection", cfg)
                os.remove(file)
            end
        end
    end
end

function Steep:connection()
    self:takeSetupFile()
    local cfg = self:option("connection")
    if cfg and cfg.token and cfg.owner and cfg.repo then return cfg end
end

function Steep:editConnection(touchmenu_instance)
    local cfg = self:connection() or {}
    local dialog
    dialog = MultiInputDialog:new{
        title = _("Steep's GitHub repository"),
        fields = {
            { description = _("Repository"), hint = "owner/repository", text = cfg.owner and (cfg.owner .. "/" .. cfg.repo) or "" },
            { description = _("Branch"), hint = "main", text = cfg.branch or "main" },
            { description = _("Token"), hint = cfg.token and _("Saved. Leave empty to keep it.") or "github_pat_…", text = "" },
        },
        buttons = {
            {
                { text = _("Cancel"), id = "close", callback = function() UIManager:close(dialog) end },
                {
                    text = _("Save"),
                    is_enter_default = true,
                    callback = function()
                        local f = dialog:getFields()
                        local owner, repo = Text.readRepo(f[1])
                        local token = f[3]:gsub("%s", "")
                        if token == "" then token = cfg.token end
                        if not owner or not token then
                            self:say(_("Fill in the repository, as owner/repository, and the token."))
                            return
                        end
                        local branch = f[2]:gsub("%s", "")
                        self:setOption("connection", { owner = owner, repo = repo, token = token, branch = branch ~= "" and branch or "main" })
                        UIManager:close(dialog)
                        if touchmenu_instance then touchmenu_instance:updateItems() end
                    end,
                },
            },
        },
    }
    UIManager:show(dialog)
    dialog:onShowKeyboard()
end

--[[ ---------- Highlights ---------- ]]

-- "2026-12-29 21:15:00" in this device's own time
local function milliseconds(datetime)
    local y, m, d, h, i, s = str(datetime):match("^(%d+)-(%d+)-(%d+) (%d+):(%d+):(%d+)$")
    if not y then return nil end
    return os.time({ year = y, month = m, day = d, hour = h, min = i, sec = s }) * 1000
end

local function clean(s)
    return util.fixUtf8(str(s), ""):gsub("^%s+", ""):gsub("%s+$", "") .. ""
end

function Steep:passages(annotations)
    local list = {}
    for _, a in ipairs(annotations or {}) do
        local text = clean(a.text)
        -- Without a drawer it is a page bookmark
        if a.drawer and text ~= "" and str(a.datetime) ~= "" then
            local note = clean(a.note)
            list[#list + 1] = {
                k = a.datetime,
                text = text,
                note = note ~= "" and note or nil,
                color = str(a.color) ~= "" and a.color or nil,
                chapter = str(a.chapter) ~= "" and clean(a.chapter) or nil,
                page = tonumber(a.pageref) or tonumber(a.pageno) or nil,
                when = milliseconds(a.datetime),
            }
        end
    end
    return list
end

function Steep:titleAndAuthor(file, props)
    props = type(props) == "table" and props or {}
    local title = clean(props.title)
    if title == "" then
        local _, name = util.splitFilePathName(file)
        title = clean((util.splitFileNameSuffix(name)))
    end
    return title, (clean(props.authors):gsub("%s*\n%s*", ", "))
end

--- Everything highlighted or finished on this device, one entry per article or book.
-- With "only", just the files it names. The second result tells which articles are finished.
function Steep:collect(only)
    local files = self:option("files", {})
    local by_path = {}
    for id, f in pairs(files) do by_path[f.path] = id end
    local book_at = {}
    for id, f in pairs(self:option("books", {})) do book_at[f.path] = id end
    local everything = self:option("all_books", true)
    local current = self.ui.document and self.ui.document.file

    local docs, seen, finished = {}, {}, {}
    local function add(file, annotations, props, summary)
        local list = self:passages(annotations)
        local article = by_path[file]
        local done
        if article and type(summary) == "table" and summary.status == "complete" and self:option("archive_finished", true) then
            -- Differs each time an article is brought here and finished, so Steep acts on each only once
            done = str(summary.modified) .. "/" .. num(files[article].at)
            finished[article] = true
        end
        if #list == 0 and not done then return end
        local doc = { v = 1, highlights = list, finished = done }
        doc.title, doc.author = self:titleAndAuthor(file, props)
        if article then
            doc.kind, doc.article, doc.id = "article", article, "a-" .. article:gsub("[^%w%-_]", "_")
        else
            doc.kind, doc.id = "book", "b-" .. md5(file):sub(1, 16)
            doc.book = book_at[file] -- so Steep knows exactly which of its books this is
        end
        docs[#docs + 1] = doc
    end
    local function visit(file)
        if not file or seen[file] then return end
        seen[file] = true
        if not everything and not by_path[file] and not book_at[file] then return end
        if file == current and self.ui.annotation then
            -- The open book's latest highlights may not be on disk yet
            add(file, self.ui.annotation.annotations, self.ui.doc_props,
                self.ui.doc_settings and self.ui.doc_settings:readSetting("summary"))
        elseif BookList.hasBookBeenOpened(file) then
            local ok, settings = pcall(BookList.getDocSettings, file)
            if ok and settings then
                add(file, settings:readSetting("annotations"), settings:readSetting("doc_props"), settings:readSetting("summary"))
            end
        end
    end
    if only then
        for file in pairs(only) do visit(file) end
        return docs, finished
    end
    visit(current)
    for _, item in ipairs(ReadHistory.hist) do visit(item.file) end
    -- An article cleared from the history still counts
    for file in pairs(by_path) do visit(file) end
    for file in pairs(book_at) do visit(file) end
    return docs, finished
end

-- Changes whenever anything in the entry does
local function fingerprint(doc)
    local all = { doc.id, doc.title, doc.author }
    for _, h in ipairs(doc.highlights) do
        all[#all + 1] = table.concat({ h.k, h.text, h.note or "", h.color or "", h.chapter or "" }, "\30")
    end
    if doc.finished then all[#all + 1] = "finished " .. doc.finished end
    return md5(table.concat(all, "\31"))
end

-- What GitHub is known to have, so that closing a book can tell without asking whether there is anything to send
function Steep:remember(docs, only)
    local sent, dirty = self:option("sent", {}), self:option("dirty", {})
    for _, doc in ipairs(docs) do sent[doc.id] = fingerprint(doc) end
    if only then
        for file in pairs(only) do dirty[file] = nil end
    else
        dirty = {}
    end
    self.store:saveSetting("sent", sent)
    self:setOption("dirty", dirty)
end

--- Returns how many articles and books had something new, or nil and why. Then which articles are finished.
function Steep:sendHighlights(cfg, only)
    local docs, finished = self:collect(only)
    local count, why, code = self:sendDocs(cfg, docs)
    if not count then return nil, why, code end
    self:remember(docs, only)
    return count, finished
end

function Steep:sendDocs(cfg, docs)
    if #docs == 0 then return 0 end
    local index, why, code = Api.read(cfg, INDEX)
    if not index then
        if why ~= "missing" then return nil, why, code end
        index = {}
    end
    if type(index.items) ~= "table" then index.items = {} end
    index.version = 1

    local waiting = {}
    for _, doc in ipairs(docs) do
        local mark = fingerprint(doc)
        local there = index.items[doc.id]
        if type(there) ~= "table" or there.u ~= mark then waiting[#waiting + 1] = { doc = doc, mark = mark } end
    end
    if #waiting == 0 then return 0 end

    local sent, failed_why, failed_code = 0, nil, nil
    for i, w in ipairs(waiting) do
        if not self.quiet and not Trapper:info(T(_("Sending highlights to Steep: %1 of %2\n\n%3"), i, #waiting, w.doc.title)) then
            failed_why = "stopped"
            break
        end
        local ok
        ok, why, code = Api.write(cfg, "koreader/" .. w.doc.id .. ".json", w.doc, "Kobo highlights: " .. w.doc.title)
        if not ok then
            failed_why, failed_code = why, code
            break
        end
        index.items[w.doc.id] = { u = w.mark, t = w.doc.title, n = #w.doc.highlights }
        sent = sent + 1
    end
    -- The index is written last: Steep never sees an entry whose file is not there yet
    if sent > 0 then
        local ok
        ok, why, code = Api.write(cfg, INDEX, index, "Kobo highlights")
        if not ok then return nil, why, code end
    end
    if failed_why then return nil, failed_why, failed_code end
    return sent
end

--[[ ---------- Articles ---------- ]]

function Steep:fileFor(title, taken, folder)
    -- Room is left for the name of KOReader's own file beside it
    local name = clean(title):gsub("%s+", " "):gsub("^%.+", "")
    name = util.getSafeFilename(name, folder, 150, 0)
    if name == "" or name == "nil" then name = "Untitled" end
    local path = folder .. "/" .. name .. ".epub"
    local n = 2
    while taken[path] or lfs.attributes(path, "mode") do
        path = folder .. "/" .. name .. " " .. n .. ".epub"
        n = n + 1
    end
    return path
end

function Steep:makeBook(article, path, message)
    local Archiver = require("ffi/archiver")
    local with_images = self:option("images", true)
    local count, failures = 0, 0
    local function fetch(address)
        -- One site that does not answer must not hold up everything else
        if failures >= 3 then return nil end
        count = count + 1
        Trapper:info(message .. "\n\n" .. T(_("Picture %1"), count), false, true)
        local ok, data = pcall(Api.picture, address, IMAGE_LIMIT)
        if ok and data then return data end
        failures = failures + 1
    end
    local files = Text.book(article, with_images, fetch)

    -- Written under another name first, so a half-made book is never left behind
    local part = path .. ".part"
    local epub = Archiver.Writer:new{}
    if not epub:open(part, "epub") then return false end
    local fine = true
    for _, f in ipairs(files) do
        epub:setZipCompression(f[3] and "store" or "deflate")
        fine = epub:addFileFromMemory(f[1], f[2], os.time()) and fine
    end
    epub:close()
    if fine and os.rename(part, path) then return true end
    os.remove(part)
    return false
end

--- Brings in new articles and clears away archived and finished ones.
function Steep:fetchArticles(cfg, library, finished)
    local files = self:option("files", {})
    local current = self.ui.document and self.ui.document.file
    local items, by_id = {}, {}
    for _, item in ipairs(library.items) do
        if type(item) == "table" and str(item.id):match("^[%w%-_]+$") then
            by_id[item.id] = item
            if item.archived ~= true then items[#items + 1] = item end
        end
    end
    table.sort(items, function(a, b)
        if num(a.savedAt) ~= num(b.savedAt) then return num(a.savedAt) > num(b.savedAt) end
        return a.id < b.id
    end)

    -- What was here: noticed if you deleted it, removed if Steep has archived it
    local removed, here, taken = 0, 0, {}
    local known = {}
    for id in pairs(files) do known[#known + 1] = id end
    for _, id in ipairs(known) do
        local f = files[id]
        local exists = lfs.attributes(f.path, "mode") == "file"
        local item = by_id[id]
        local archived = not item or item.archived == true
        -- Finished here and told to Steep, which archives it when it next opens. Until then it is kept
        -- in the list as gone, so that it is not fetched again.
        if archived or (finished[id] and exists) then
            if not exists then
                files[id] = nil
            elseif f.path ~= current and next(by_id) and self:option("remove_archived", true) then
                FileManager:deleteFile(f.path, true)
                if not lfs.attributes(f.path, "mode") then
                    if archived then files[id] = nil else f.gone = true end
                    removed = removed + 1
                end
            end
        elseif not exists then
            f.gone = true
        else
            f.gone = nil
            here = here + 1
        end
        if files[id] then taken[f.path] = true end
    end
    self:setOption("files", files)

    local want = {}
    local limit = self:option("limit", 30)
    for _, item in ipairs(items) do
        if here + #want >= limit then break end
        if not files[item.id] then want[#want + 1] = item end
    end

    local added, skipped = 0, 0
    if #want > 0 then util.makePath(self.folder) end
    for i, item in ipairs(want) do
        local message = T(_("Getting articles from Steep: %1 of %2\n\n%3"), i, #want, clean(item.title))
        if not Trapper:info(message) then return added, removed, skipped, "stopped" end
        local article, why, code = Api.read(cfg, "articles/" .. item.id .. ".json")
        if article and str(article.content) ~= "" then
            local ready = {
                id = item.id,
                title = clean(article.title) ~= "" and clean(article.title) or "Untitled",
                author = clean(article.author),
                source = clean(article.source),
                url = clean(article.url),
                content = util.fixUtf8(article.content, ""),
            }
            local path = self:fileFor(ready.title, taken, self.folder)
            if not self:makeBook(ready, path, message) then return added, removed, skipped, "disk" end
            files[item.id] = { path = path, title = ready.title, at = os.time() }
            taken[path] = true
            self:setOption("files", files)
            added = added + 1
        elseif article or why == "missing" or why == "unreadable" then
            skipped = skipped + 1 -- saved in Steep without its text yet
        else
            return added, removed, skipped, why, code
        end
    end
    return added, removed, skipped
end

--[[ ---------- Books ---------- ]]

--- Copies EPUBs uploaded to Steep. A book is never removed from this device by the plugin.
function Steep:fetchBooks(cfg)
    if not self:option("fetch_books", true) then return 0 end
    local index, why, code = Api.read(cfg, "books/index.json")
    if not index then
        if why == "missing" then return 0 end
        return 0, why, code
    end
    local books, taken, want = self:option("books", {}), {}, {}
    local damaged = self:option("damaged", {}) -- not tried again until it changes in Steep
    for _, f in pairs(books) do taken[f.path] = true end
    for id, b in pairs(type(index.items) == "table" and index.items or {}) do
        -- f: the file itself is there. d: removed from Steep.
        if type(id) == "string" and id:match("^[%w%-_]+$") and type(b) == "table" and b.f and b.f ~= 0 and not b.d and not books[id] and damaged[id] ~= num(b.u) then
            want[#want + 1] = { id = id, title = clean(b.t), u = num(b.u) }
        end
    end
    if #want == 0 then return 0 end
    table.sort(want, function(a, b)
        if a.u ~= b.u then return a.u > b.u end
        return a.id < b.id
    end)
    util.makePath(self.book_folder)

    local added = 0
    for i, b in ipairs(want) do
        if not Trapper:info(T(_("Getting books from Steep: %1 of %2\n\n%3\n\nA large book can take a few minutes. Tap to stop after this one."), i, #want, b.title)) then
            return added, "stopped"
        end
        local path = self:fileFor(b.title, taken, self.book_folder)
        local part = path .. ".part"
        local ok
        ok, why, code = Api.download(cfg, "books/files/" .. b.id .. ".epub", part)
        if ok then
            local file = io.open(part, "rb")
            local head = file and file:read(2)
            if file then file:close() end
            if head ~= "PK" then
                os.remove(part)
                logger.warn("Steep: not an EPUB:", b.id)
                damaged[b.id] = b.u
                self:setOption("damaged", damaged)
            elseif not os.rename(part, path) then
                os.remove(part)
                return added, "disk"
            else
                books[b.id] = { path = path, title = b.title }
                taken[path] = true
                self:setOption("books", books)
                added = added + 1
            end
        elseif why ~= "missing" then
            return added, why, code
        end
    end
    return added
end

--[[ ---------- Sync ---------- ]]

function Steep:sync()
    local cfg = self:connection()
    if not cfg then
        self:say(_("Steep is not connected yet. Fill in steep.txt and copy it into the plugin's folder, or enter the details under Steep > GitHub connection."))
        return
    end
    if not self.quiet then Trapper:info(_("Connecting to Steep…")) end
    local library, why, code = Api.read(cfg, "library.json")
    if library and type(library.items) ~= "table" then library, why = nil, "unreadable" end

    local lines, problem = {}, nil
    if not library then
        problem = why
    else
        -- Highlights go first. An article is only cleared away after its passages are safe.
        local sent, finished
        sent, finished, code = self:sendHighlights(cfg)
        if not sent then
            problem = finished
        else
            if sent > 0 and not self.quiet then
                lines[#lines + 1] = sent == 1 and _("Sent to Steep from 1 title.") or T(_("Sent to Steep from %1 titles."), sent)
            end
            local added, removed, skipped, stop, stop_code = self:fetchArticles(cfg, library, finished)
            problem, code = stop, stop_code
            local new_books = 0
            if not problem then new_books, problem, code = self:fetchBooks(cfg) end
            if added > 0 then lines[#lines + 1] = added == 1 and _("1 new article.") or T(_("%1 new articles."), added) end
            if new_books > 0 then lines[#lines + 1] = new_books == 1 and _("1 new book.") or T(_("%1 new books."), new_books) end
            if removed > 0 then lines[#lines + 1] = T(_("%1 finished or archived, and removed here."), removed) end
            if skipped > 0 and not self.quiet then lines[#lines + 1] = T(_("%1 could not be read and will be tried again."), skipped) end
        end
    end
    Trapper:clear()

    if not problem or problem == "stopped" then self:setOption("last_full", os.time()) end
    if problem == "stopped" then
        lines[#lines + 1] = _("Stopped. The rest will come next time.")
    elseif problem then
        self:trouble(problem, code, lines)
    elseif #lines == 0 and not self.quiet then
        lines[1] = _("Steep is up to date.")
    end
    if #lines > 0 then self:say(table.concat(lines, "\n"), self.quiet and 4 or nil) end
    if not self.ui.document and FileManager.instance and (not self.quiet or #lines > 0) then FileManager.instance:onRefresh() end
end

-- An automatic sync speaks up only about what you can put right, and once
function Steep:trouble(problem, code, lines)
    logger.warn("Steep: sync stopped:", problem, code)
    if self.quiet then
        Auto.failed = os.time()
        if Auto.told[problem] or not (problem == "access" or problem == "missing" or problem == "disk" or problem == "clock") then return end
        Auto.told[problem] = true
    end
    lines[#lines + 1] = WHY[problem] or WHY.unreadable
end

function Steep:run(quiet, job)
    if Auto.running then return end
    Auto.running = true
    Trapper:wrap(function()
        self.quiet = quiet
        local ok, err = xpcall(job, debug.traceback)
        self.quiet = nil
        Auto.running = false
        if not ok then
            logger.err("Steep:", err)
            Trapper:clear()
            if quiet then
                Auto.failed = os.time()
            else
                self:say(_("Steep ran into a problem. Your highlights are safe on this device. The details are in KOReader's crash.log."))
            end
        end
    end)
end

function Steep:onSteepSync()
    if Auto.running then return true end
    NetworkMgr:runWhenOnline(function()
        self:run(false, function() self:sync() end)
    end)
    return true
end

--[[ ---------- By itself ---------- ]]

local function autoSync()
    if Auto.instance then Auto.instance:autoSync() end
end

function Steep:syncSoon(seconds)
    UIManager:unschedule(autoSync)
    UIManager:scheduleIn(seconds, autoSync)
end

function Steep:onNetworkConnected()
    if Auto.instance == self then self:syncSoon(3) end
end

-- Notes that a book has something new. It is sent once the book is closed, or when Wi-Fi next comes on.
function Steep:onCloseDocument()
    local file = self.ui.document and self.ui.document.file
    if not file then return end
    local ok, err = pcall(function()
        local docs, finished = self:collect({ [file] = true })
        local doc = docs[1]
        if doc and self:option("sent", {})[doc.id] ~= fingerprint(doc) then
            local dirty = self:option("dirty", {})
            dirty[file] = true
            self:setOption("dirty", dirty)
            -- A finished article makes room for the next one
            if next(finished) then self:setOption("last_full", 0) end
        end
    end)
    if not ok then logger.err("Steep:", err) end
end

local function recent(moment, seconds)
    local age = os.time() - num(moment)
    return age >= 0 and age < seconds -- a clock that was put back must not stop syncing
end

function Steep:autoSync()
    if Auto.running or not self:option("auto", true) or recent(Auto.failed, AFTER_FAILURE) then return end
    local reading = self.ui.document ~= nil
    local dirty = self:option("dirty", {})
    local full = not reading and not recent(self:option("last_full"), EVERY)
    if not full and not next(dirty) then return end
    if not (NetworkMgr:isWifiOn() and NetworkMgr:isConnected()) then return end
    local cfg = self:connection()
    if not cfg or not NetworkMgr:isOnline() then return end
    self:run(true, function()
        if full then return self:sync() end
        -- With a book open, or soon after the last sync, only what is new is sent, and nothing is shown
        local sent, why, code = self:sendHighlights(cfg, dirty)
        if sent then return end
        local lines = {}
        self:trouble(why, code, lines)
        if lines[1] then self:say(lines[1]) end
    end)
end

function Steep:onSteepOpen()
    return self:openFolder(self.folder)
end

function Steep:onSteepBooks()
    return self:openFolder(self.book_folder)
end

function Steep:openFolder(folder)
    util.makePath(folder)
    if self.ui.document then self.ui:onClose() end
    if FileManager.instance then
        FileManager.instance:reinit(folder)
    else
        FileManager:showFiles(folder)
    end
    return true
end

--[[ ---------- Menu ---------- ]]

function Steep:toggle(text, name, separator)
    return {
        text = text,
        checked_func = function() return self:option(name, true) end,
        callback = function() self:setOption(name, not self:option(name, true)) end,
        separator = separator,
    }
end

function Steep:addToMainMenu(menu_items)
    menu_items.steep = {
        text = _("Steep"),
        sorting_hint = "tools",
        sub_item_table = {
            { text = _("Sync now"), callback = function() self:onSteepSync() end },
            { text = _("Open Steep articles"), callback = function() self:onSteepOpen() end },
            { text = _("Open Steep books"), callback = function() self:onSteepBooks() end, separator = true },
            self:toggle(_("Sync by itself when Wi-Fi is on"), "auto"),
            self:toggle(_("Archive in Steep what I finish here"), "archive_finished", true),
            {
                text_func = function() return T(_("Unread articles to keep here: %1"), self:option("limit", 30)) end,
                keep_menu_open = true,
                callback = function(touchmenu_instance)
                    UIManager:show(SpinWidget:new{
                        title_text = _("Unread articles to keep here"),
                        value = self:option("limit", 30),
                        value_min = 5,
                        value_max = 200,
                        value_step = 5,
                        value_hold_step = 25,
                        callback = function(spin)
                            self:setOption("limit", spin.value)
                            if touchmenu_instance then touchmenu_instance:updateItems() end
                        end,
                    })
                end,
            },
            self:toggle(_("Include pictures"), "images"),
            self:toggle(_("Copy my Steep books here too"), "fetch_books"),
            self:toggle(_("Remove finished and archived articles"), "remove_archived"),
            self:toggle(_("Send highlights from my other books too"), "all_books", true),
            {
                text = _("Bring back what I deleted here"),
                keep_menu_open = true,
                callback = function()
                    local n = 0
                    for _, kind in ipairs({ "files", "books" }) do
                        local list = self:option(kind, {})
                        for id, f in pairs(list) do
                            if lfs.attributes(f.path, "mode") ~= "file" then
                                list[id] = nil
                                n = n + 1
                            end
                        end
                        self:setOption(kind, list)
                    end
                    self:say(n > 0 and _("Books, and articles still unread in Steep, will return at the next sync.") or _("Nothing has been deleted here."))
                end,
            },
            {
                text_func = function()
                    local cfg = self:connection()
                    return cfg and T(_("GitHub connection: %1"), cfg.owner .. "/" .. cfg.repo) or _("GitHub connection: not set")
                end,
                keep_menu_open = true,
                callback = function(touchmenu_instance) self:editConnection(touchmenu_instance) end,
            },
        },
    }
end

return Steep
