--[[ Finds a passage from Steep in the book that is open in KOReader.

KOReader's search is quick but stays within one paragraph and wants every sign to be the same, so a
plain stretch of words from the passage is searched for, and then followed word by word in both
directions for as long as the letters agree. Quotation marks, spaces and line breaks do not matter. ]]

local M = {}

local lower = string.lower
do
    local ok, Utf8Proc = pcall(require, "ffi/utf8proc")
    if ok and Utf8Proc.lowercase then
        lower = function(s)
            local fine, low = pcall(Utf8Proc.lowercase, s)
            return fine and low or s:lower()
        end
    end
end

-- Only the letters, digits and vowel signs
function M.letters(s)
    s = lower(tostring(s or ""))
    s = s:gsub("\194[\128-\191]", function(c)
        return (c == "\194\170" or c == "\194\181" or c == "\194\186") and c or ""
    end)
    s = s:gsub("\226[\128-\129][\128-\191]", "") -- quotation marks, dashes, special spaces, joiners
    s = s:gsub("\227\128[\128-\191]", ""):gsub("\239\187\191", ""):gsub("\239\191\188", "")
    s = s:gsub("\224\165[\164\165\176]", "") -- danda
    return (s:gsub("[%z\1-\47\58-\96\123-\127]", ""))
end

local SIGNS = "[%z\1-\31!-+%-/:-@%[-`{-\127]" -- all of ASCII but letters, digits, space, comma and full stop

-- Plain stretches of the passage, the most telling first, each with what stands before and after it
local function probes(text)
    local marked = text:gsub("\194[\128-\191]", "\0\0"):gsub("\226[\128-\129][\128-\191]", "\0\0\0")
        :gsub("\239\187\191", "\0\0\0"):gsub("\239\191\188", "\0\0\0"):gsub(SIGNS, "\0")
    local list = {}
    for from, run, to in marked:gmatch("()(%Z+)()") do
        local lead = #run:match("^[ ,.]*")
        run = run:sub(lead + 1):gsub("[ ,.]+$", "")
        from = from + lead
        -- Long stretches are cut at a space, to stay well inside one line of thought
        while #run > 0 do
            local piece = run
            if #piece > 70 then piece = piece:sub(1, 70):match("^(.*) ") or piece:match("^%S+") end
            list[#list + 1] = { text = piece, from = from, to = from + #piece - 1 }
            local rest = run:sub(#piece + 1)
            local gap = #rest:match("^[ ,.]*")
            from = from + #piece + gap
            run = rest:sub(gap + 1)
        end
    end
    table.sort(list, function(a, b)
        if #a.text ~= #b.text then return #a.text > #b.text end
        return a.from < b.from
    end)
    return list
end

-- Walks from a place in the book until "want" letters have been passed. Returns the new place, or nil.
local function walk(doc, from, want, back)
    if want == "" then return from end
    local got, at = "", from
    for _ = 1, 6000 do
        local to
        if back then to = doc:getPrevVisibleWordStart(at) else to = doc:getNextVisibleWordEnd(at) end
        if not to or to == at then return nil end
        local piece
        if back then piece = M.letters(doc:getTextFromXPointers(to, at)) else piece = M.letters(doc:getTextFromXPointers(at, to)) end
        if back then
            got = piece .. got
            if #got >= #want then return got:sub(-#want) == want and to or nil end
            if want:sub(-#got) ~= got and got ~= "" then return nil end
        else
            got = got .. piece
            if #got >= #want then return got:sub(1, #want) == want and to or nil end
            if want:sub(1, #got) ~= got then return nil end
        end
        at = to
    end
end

-- How well the words around a place agree with those Steep keeps around the passage
local function around(doc, from, to, before, after)
    local score = 0
    if before ~= "" then
        local at = from
        for _ = 1, 4 do at = doc:getPrevVisibleWordStart(at) or at end
        local text = at ~= from and M.letters(doc:getTextFromXPointers(at, from)) or ""
        for i = 1, math.min(#text, #before) do
            if text:sub(-i, -i) ~= before:sub(-i, -i) then break end
            score = score + 1
        end
    end
    if after ~= "" then
        local at = to
        for _ = 1, 4 do at = doc:getNextVisibleWordEnd(at) or at end
        local text = at ~= to and M.letters(doc:getTextFromXPointers(to, at)) or ""
        for i = 1, math.min(#text, #after) do
            if text:sub(i, i) ~= after:sub(i, i) then break end
            score = score + 1
        end
    end
    return score
end

local function exact(doc, text, hint, last)
    local tried = 0
    for _, probe in ipairs(probes(text)) do
        if tried >= 4 then break end
        tried = tried + 1
        local hits = doc:findAllText(probe.text, true, 0, 300, false)
        if hits and #hits > 0 then
            local before, after = M.letters(text:sub(1, probe.from - 1)), M.letters(text:sub(probe.to + 1))
            local found = {}
            for _, hit in ipairs(hits) do
                local from = walk(doc, hit.start, before, true)
                local to = from and walk(doc, hit["end"], after, false)
                if to then found[#found + 1] = { from = from, to = to } end
                if #found >= 40 then break end
            end
            if #found == 1 then return found[1].from, found[1].to end
            if #found > 1 then
                -- The same words more than once: the surroundings decide, then the order of the book.
                -- A word or two that could be anywhere is better left out than put in the wrong place.
                local best, best_score
                for _, f in ipairs(found) do
                    f.score = around(doc, f.from, f.to, M.letters(hint.prefix), M.letters(hint.suffix)) * 2
                    if last and doc:compareXPointers(last, f.from) == 1 then f.score = f.score + 1 end
                    if not best or f.score > best_score then best, best_score = f, f.score end
                end
                if best_score < 2 and #M.letters(text) < 12 then return nil end
                return best.from, best.to
            end
        end
    end
end

-- "she" is on every page: look for it together with the words around it
local function inContext(doc, text, hint, last)
    local before = hint.prefix:match("%s(.*)$") or ""
    local after = hint.suffix:match("^(.*)%s") or ""
    local ahead = M.letters(before)
    if #ahead + #M.letters(after) < 12 then return nil end
    local from, to = exact(doc, before .. text .. after, {}, last)
    if not from then return nil end
    if ahead ~= "" then
        from = walk(doc, from, ahead, false)
        from = from and doc:getNextVisibleWordStart(from)
        if not from then return nil end
    end
    to = walk(doc, from, M.letters(text), false)
    if to then return from, to end
end

-- The first or last stretch of a long passage, cut at a space
local function piece(text, size, at_end)
    if at_end then return (text:sub(-size):gsub("^%S*%s", "")) end
    return (text:sub(1, size):gsub("%s%S*$", ""))
end

--- Returns where the passage begins and ends, and its words as this book has them; or nil.
-- hint: { prefix, suffix }. last: a place that it probably comes after.
function M.find(doc, text, hint, last)
    text = tostring(text or "")
    if M.letters(text) == "" then return nil end
    hint = { prefix = tostring(hint and hint.prefix or ""), suffix = tostring(hint and hint.suffix or "") }
    local from, to
    if #M.letters(text) < 25 then from, to = inContext(doc, text, hint, last) end
    if not from then from, to = exact(doc, text, hint, last) end
    if not from and #text >= 160 then
        -- Editions differ by a word here and there: match how it begins and how it ends
        local a, a_end = exact(doc, piece(text, 80), { prefix = hint.prefix }, last)
        local b, b_end = nil, nil
        if a then b, b_end = exact(doc, piece(text, 80, true), { suffix = hint.suffix }, a_end) end
        if b and doc:compareXPointers(a_end, b) == 1 then
            local size, want = #M.letters(doc:getTextFromXPointers(a, b_end)), #M.letters(text)
            if size > want * 0.8 and size < want * 1.25 then from, to = a, b_end end
        end
    end
    if from then return from, to, doc:getTextFromXPointers(from, to) end
end

return M
