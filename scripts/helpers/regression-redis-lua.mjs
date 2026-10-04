export const regressionRedisPrimaryOwnerBatchLua = `
    if #KEYS < 1 or #KEYS > 64 or #ARGV ~= 3 then
      return redis.error_reply('invalid regression Redis owner batch')
    end
    local matches = {}
    for index = 1, #KEYS do
      local actual = redis.call('HGET', KEYS[index], 'sessionAttr:jdy.username')
      local matched = '0'
      if actual then
        local actual_digest = redis.sha1hex(actual)
        for owner_index = 1, 3 do
          if actual_digest == ARGV[owner_index] then
            matched = '1'
            break
          end
        end
      end
      matches[index] = matched
    end
    return table.concat(matches)
  `;

export const regressionRedisDeleteOwnedPrimaryLua = `
    local actual = redis.call('HGET', KEYS[1], 'sessionAttr:jdy.username')
    if not actual then
      return redis.call('EXISTS', KEYS[1]) == 0 and 0 or -1
    end
    local actual_digest = redis.sha1hex(actual)
    for index = 1, #ARGV do
      if actual_digest == ARGV[index] then return redis.call('DEL', KEYS[1]) end
    end
    return -1
  `;

export const regressionRedisValueDigestLua = `
    local value_type = redis.call('TYPE', KEYS[1]).ok
    if value_type == 'none' then return '' end
    if value_type == 'hash' then
      local flat = redis.call('HGETALL', KEYS[1])
      local framed = {}
      for index = 1, #flat, 2 do
        local field = flat[index]
        local value = flat[index + 1]
        table.insert(framed, string.len(field) .. ':' .. field .. string.len(value) .. ':' .. value)
      end
      table.sort(framed)
      return redis.sha1hex(value_type .. ':' .. table.concat(framed, '|'))
    end
    local dumped = redis.call('DUMP', KEYS[1])
    return redis.sha1hex(value_type .. ':' .. dumped)
  `;

export const regressionRedisRateSnapshotLua = `
    if #KEYS < 1 or #KEYS > 64 or #ARGV ~= 0 then
      return redis.error_reply('invalid regression Redis rate snapshot')
    end
    local rows = {}
    for index = 1, #KEYS do
      local counter = redis.call('GET', KEYS[index])
      if counter and string.len(counter) > 32 then
        return redis.error_reply('invalid regression Redis counter size')
      end
      local ttl = redis.call('PTTL', KEYS[index])
      rows[index] = {counter = counter or cjson.null, ttlMs = ttl}
    end
    return cjson.encode(rows)
  `;
