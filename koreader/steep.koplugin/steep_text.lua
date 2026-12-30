--[[ Turns an article as Steep keeps it (simple Markdown) into the pages of an EPUB.
     Follows renderArticleMarkdown() in Steep's index.html, so a passage highlighted here
     has the same words there. No KOReader modules are needed in this file. ]]

local M = {}

local ENTITIES = { ["&"] = "&amp;", ["<"] = "&lt;", [">"] = "&gt;", ['"'] = "&quot;", ["'"] = "&#39;" }

function M.escape(s)
    s = tostring(s or ""):gsub("[%z\1-\8\11\12\14-\31]", "")
    return (s:gsub("[&<>\"']", ENTITIES))
end

local function trim(s)
    return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local OPENS = "^[%s(]$"
local CLOSES = "^[%s).,!?;:]$"

-- *word* and _word_, only where the marks stand at the edges of a word
local function emphasis(s, mark)
    local m = "%" .. mark
    return (s:gsub("()" .. m .. "([^" .. m .. "\n]+)" .. m .. "()", function(from, inner, after)
        local before, next_char = s:sub(from - 1, from - 1), s:sub(after, after)
        if (from == 1 or before:match(OPENS)) and (next_char == "" or next_char:match(CLOSES)) then
            return "<em>" .. inner .. "</em>"
        end
    end))
end

function M.inline(raw)
    -- Links and code are set aside first, so the marks inside an address are left alone
    local kept = {}
    local function keep(html)
        kept[#kept + 1] = html
        return "\1" .. #kept .. "\2"
    end
    local s = M.escape(raw)
    s = s:gsub("`([^`]+)`", function(code) return keep("<code>" .. code .. "</code>") end)
    s = s:gsub("%[([^%]]+)%]%((https?://[^%s)]+)%)", function(label, address)
        return keep('<a href="' .. address .. '">') .. label .. keep("</a>")
    end)
    s = s:gsub("%*%*%*([^*]+)%*%*%*", "<strong><em>%1</em></strong>")
    s = s:gsub("%*%*([^*]+)%*%*", "<strong>%1</strong>")
    s = s:gsub("__([^_]+)__", "<strong>%1</strong>")
    s = emphasis(s, "*")
    s = emphasis(s, "_")
    -- Kept pieces can sit inside one another
    for _ = 1, 3 do
        s = s:gsub("\1(%d+)\2", function(n) return kept[tonumber(n)] end)
    end
    return s
end

-- Marks that cross one another (a link that begins inside bold text and ends outside it) would break the page
function M.balanced(html)
    local open = {}
    for slash, name, rest in html:gmatch("<(/?)(%a[%w]*)([^>]*)>") do
        if slash == "/" then
            if open[#open] ~= name then return false end
            open[#open] = nil
        elseif rest:sub(-1) ~= "/" then
            open[#open + 1] = name
        end
    end
    return #open == 0
end

local function inline(raw)
    local html = M.inline(raw)
    if M.balanced(html) then return html end
    return (html:gsub("<[^>]*>", ""))
end

--- Returns the body as XHTML, its headings and the pictures it asks for.
function M.render(content, with_images)
    local out, headings, images = {}, {}, {}
    local para, quote, code, list = {}, {}, nil, nil

    local function flush()
        if #para > 0 then
            out[#out + 1] = "<p>" .. inline(table.concat(para, " ")) .. "</p>"
            para = {}
        end
        if list then
            out[#out + 1] = "</" .. list .. ">"
            list = nil
        end
        if #quote > 0 then
            for i, q in ipairs(quote) do quote[i] = "<p>" .. inline(q) .. "</p>" end
            out[#out + 1] = "<blockquote>" .. table.concat(quote) .. "</blockquote>"
            quote = {}
        end
    end
    local function item(kind, text)
        if list ~= kind then
            flush()
            list = kind
            out[#out + 1] = "<" .. kind .. ">"
        end
        out[#out + 1] = "<li>" .. inline(text) .. "</li>"
    end

    content = tostring(content or ""):gsub("\r\n", "\n")
    for line in (content .. "\n"):gmatch("(.-)\n") do
        local t = trim(line)
        local marks, heading = t:match("^(#+)%s+(.+)$")
        local quoted = t:match("^>%s?(.*)$")
        local bullet = t:match("^[-*]%s+(.+)$") or t:match("^•%s+(.+)$")
        local numbered = t:match("^%d+[.)]%s+(.+)$")
        local alt, src = t:match("^!%[([^%]]*)%]%((https?://[^%s)]+)%)$")

        if t:sub(1, 3) == "```" then
            if code then
                out[#out + 1] = "<pre><code>" .. M.escape(table.concat(code, "\n")) .. "</code></pre>"
                code = nil
            else
                flush()
                code = {}
            end
        elseif code then
            code[#code + 1] = line
        elseif t == "" then
            flush()
        elseif #t >= 3 and (t:match("^%-+$") or t:match("^%*+$") or t:match("^_+$")) then
            flush()
            out[#out + 1] = "<hr/>"
        elseif marks and #marks <= 4 then
            flush()
            local level = math.max(2, #marks)
            local id = "h" .. (#headings + 1)
            local html = inline(heading)
            headings[#headings + 1] = { id = id, level = level, title = html:gsub("<[^>]*>", "") .. "" }
            out[#out + 1] = string.format('<h%d id="%s">%s</h%d>', level, id, html, level)
        elseif quoted then
            if #quote == 0 then flush() end
            if trim(quoted) ~= "" then quote[#quote + 1] = trim(quoted) end
        elseif bullet then
            if #para > 0 or #quote > 0 then flush() end
            item("ul", bullet)
        elseif numbered then
            if #para > 0 or #quote > 0 then flush() end
            item("ol", numbered)
        elseif src then
            flush()
            if with_images then
                images[#images + 1] = { src = src, alt = alt }
                -- The marker is replaced once it is known whether the picture could be fetched
                out[#out + 1] = "\3" .. #images .. "\4"
            end
        else
            if list or #quote > 0 then flush() end
            para[#para + 1] = t
        end
    end
    if code and #code > 0 then
        flush()
        out[#out + 1] = "<pre><code>" .. M.escape(table.concat(code, "\n")) .. "</code></pre>"
    end
    flush()
    return table.concat(out, "\n"), headings, images
end

-- Hyphenation and fonts follow the language of the page
function M.language(text)
    local hindi, latin = 0, 0
    local sample = tostring(text or ""):sub(1, 20000)
    for _ in sample:gmatch("\224[\164\165][\128-\191]") do hindi = hindi + 1 end
    for _ in sample:gmatch("%a") do latin = latin + 1 end
    return hindi > latin and "hi" or "en"
end

local PICTURES = {
    { "^\255\216\255", "jpg", "image/jpeg" },
    { "^\137PNG\r\n", "png", "image/png" },
    { "^GIF8", "gif", "image/gif" },
    { "^RIFF....WEBP", "webp", "image/webp" },
}
function M.pictureType(data)
    local head = data:sub(1, 16):gsub("%z", "\1")
    for _, p in ipairs(PICTURES) do
        if head:match(p[1]) then return p[2], p[3] end
    end
    if data:sub(1, 600):lower():find("<svg", 1, true) then return "svg", "image/svg+xml" end
end

local CSS = [[
h1 { text-align: left; font-size: 1.5em; line-height: 1.2; margin: 0 0 0.4em 0; }
h2 { text-align: left; font-size: 1.25em; margin: 1.4em 0 0.5em 0; }
h3, h4 { text-align: left; font-size: 1.1em; margin: 1.2em 0 0.4em 0; }
p { margin: 0 0 0.8em 0; text-indent: 0; }
.byline { font-size: 0.85em; margin: 0 0 2em 0; }
blockquote { margin: 1em 0 1em 1em; padding-left: 0.8em; border-left: 2px solid #888; }
pre { font-size: 0.8em; white-space: pre-wrap; }
img { max-width: 100%; }
.picture { text-align: center; margin: 1em 0; }
hr { margin: 1.5em 30%; }
]]

--- Every file of the EPUB, in order. fetch(address) returns a picture's bytes, or nil.
function M.book(article, with_images, fetch)
    local title = M.escape(article.title or "Untitled")
    local author = M.escape(article.author or "")
    local source = M.escape(article.source or "")
    local lang = M.language(article.content)
    local body, headings, images = M.render(article.content, with_images)

    local pictures = {}
    for n, img in ipairs(images) do
        local data = fetch and fetch(img.src)
        if data then
            local ext, mime = M.pictureType(data)
            if ext then
                img.name = string.format("images/p%d.%s", n, ext)
                pictures[#pictures + 1] = { name = img.name, mime = mime, data = data, id = "p" .. n }
            end
        end
    end
    body = body:gsub("\3(%d+)\4", function(n)
        local img = images[tonumber(n)]
        if not img.name then return "" end
        return string.format('<div class="picture"><img src="%s" alt="%s"/></div>', img.name, M.escape(img.alt))
    end)

    local byline = {}
    if author ~= "" then byline[#byline + 1] = author end
    if source ~= "" and source ~= author then byline[#byline + 1] = source end

    local xml = '<?xml version="1.0" encoding="utf-8"?>\n'
    local page = xml .. '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">\n'
        .. '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="' .. lang .. '">\n<head><title>' .. title
        .. '</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n<body>\n<h1 id="top">' .. title .. "</h1>\n"
        .. (#byline > 0 and '<p class="byline">' .. table.concat(byline, " · ") .. "</p>\n" or "") .. body .. "\n</body>\n</html>\n"

    local uid = "steep-" .. M.escape(article.id)
    local items = {}
    for _, p in ipairs(pictures) do
        items[#items + 1] = string.format('<item id="%s" href="%s" media-type="%s"/>', p.id, p.name, p.mime)
    end
    local opf = xml .. '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">\n'
        .. '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n<dc:identifier id="uid">' .. uid .. "</dc:identifier>\n<dc:title>"
        .. title .. "</dc:title>\n" .. (author ~= "" and "<dc:creator>" .. author .. "</dc:creator>\n" or "")
        .. "<dc:language>" .. lang .. "</dc:language>\n"
        .. (article.url and article.url ~= "" and "<dc:source>" .. M.escape(article.url) .. "</dc:source>\n" or "")
        .. '</metadata>\n<manifest>\n<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>\n'
        .. '<item id="page" href="article.xhtml" media-type="application/xhtml+xml"/>\n<item id="css" href="style.css" media-type="text/css"/>\n'
        .. table.concat(items, "\n") .. '\n</manifest>\n<spine toc="ncx"><itemref idref="page"/></spine>\n</package>\n'

    local points = {}
    local function point(id, label)
        local n = #points + 1
        points[n] = string.format('<navPoint id="n%d" playOrder="%d"><navLabel><text>%s</text></navLabel><content src="article.xhtml#%s"/></navPoint>', n, n, label, id)
    end
    point("top", title)
    for _, h in ipairs(headings) do point(h.id, h.title) end
    local ncx = xml .. '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n<head><meta name="dtb:uid" content="' .. uid
        .. '"/></head>\n<docTitle><text>' .. title .. "</text></docTitle>\n<navMap>\n" .. table.concat(points, "\n") .. "\n</navMap>\n</ncx>\n"

    local files = {
        { "mimetype", "application/epub+zip", true },
        { "META-INF/container.xml", '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
            .. '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>\n</container>\n' },
        { "OEBPS/content.opf", opf },
        { "OEBPS/toc.ncx", ncx },
        { "OEBPS/style.css", CSS },
        { "OEBPS/article.xhtml", page },
    }
    for _, p in ipairs(pictures) do files[#files + 1] = { "OEBPS/" .. p.name, p.data, true } end
    return files
end

--- The three lines of steep.txt, however they were typed.
function M.readSetup(text)
    local found = {}
    for line in (tostring(text or ""):gsub("^\239\187\191", "") .. "\n"):gmatch("(.-)\r?\n") do
        local key, value = line:match("^%s*(%a+)%s*[:=]%s*(.-)%s*$")
        if key then
            value = value:gsub("[\"'`]", ""):gsub("\226\128[\152\153\156\157]", "")
            found[key:lower()] = value
        end
    end
    local owner, repo = M.readRepo(found.repo)
    local token = found.token
    if not owner or not token or not token:match("^[%w_]+$") or #token < 20 then return nil end
    local branch = found.branch
    return { owner = owner, repo = repo, token = token, branch = branch ~= "" and branch or "main" }
end

-- "owner/name" or the address of the repository's page
function M.readRepo(text)
    text = trim(tostring(text or "")):gsub("^https?://", ""):gsub("^www%.", ""):gsub("^github%.com/", ""):gsub("/+$", ""):gsub("%.git$", "")
    return text:match("^([%w%-_.]+)/([%w%-_.]+)$")
end

return M
