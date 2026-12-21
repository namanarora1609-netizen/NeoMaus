// Natural-language → schedule parser.
// "run this every day at 9am" → cron "0 9 * * *"
// "every 5 minutes" → interval 300s. Returns null when nothing parses.
const WEEKDAYS = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
}

function to24h(hour: string | number | undefined, min: string | number | undefined, ampm?: string) {
  let h = Number(hour)
  const m = Number(min ?? 0)
  if (ampm === 'am' && h === 12) h = 0
  if (ampm === 'pm' && h !== 12) h += 12
  if (h < 0 || h > 23 || m < 0 || m > 59) return null
  return [h, m]
}

const AT_TIME = String.raw`(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b`

export function parseNaturalSchedule(text: string) {
  const t = String(text ?? '').toLowerCase().replace(/[!.]/g, ' ').replace(/\s+/g, ' ').trim()

  // every N seconds / minutes / hours (intervals; seconds handy for tests)
  let m = t.match(/every\s+(\d+)\s*-(?:\s*)?(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/)
  if (!m) m = t.match(/every\s+(\d+)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/)
  if (m) {
    const n = Number(m[1])
    const u = m[2][0]
    const secs = u === 's' ? n : u === 'm' ? n * 60 : n * 3600
    if (n > 0 && secs >= 1) return { kind: 'interval', spec: String(secs), label: `every ${n} ${m[2]}` }
  }
  if (/\b(every|each)\s+(hour|hr)\b|\bhourly\b/.test(t)) {
    return { kind: 'cron', spec: '0 * * * *', label: 'every hour' }
  }

  // every <weekday> at HH(:MM)? (am|pm)?
  m = t.match(new RegExp(String.raw`\b(?:every|each)\s+(${Object.keys(WEEKDAYS).join('|')})\s+${AT_TIME}`))
  if (m) {
    const hm = to24h(m[2], m[3], m[4])
    if (hm) {
      return {
        kind: 'cron',
        spec: `${hm[1]} ${hm[0]} * * ${WEEKDAYS[m[1] as keyof typeof WEEKDAYS]}`,
        label: `every ${m[1]} at ${String(hm[0]).padStart(2, '0')}:${String(hm[1]).padStart(2, '0')}`,
      }
    }
  }

  // every day / daily / each day at HH(:MM)? (am|pm)?  (also "at 9am every day")
  m = t.match(new RegExp(String.raw`\b(?:every\s*day|daily|each\s*day|everyday)\s+${AT_TIME}`)) ||
      t.match(new RegExp(String.raw`${AT_TIME}\s+(?:every\s*day|daily|everyday)`))
  if (m) {
    const hm = to24h(m[1], m[2], m[3])
    if (hm) {
      return {
        kind: 'cron',
        spec: `${hm[1]} ${hm[0]} * * *`,
        label: `every day at ${String(hm[0]).padStart(2, '0')}:${String(hm[1]).padStart(2, '0')}`,
      }
    }
  }

  // bare weekday: "every monday" → 9am default
  m = t.match(new RegExp(String.raw`\b(?:every|each)\s+(${Object.keys(WEEKDAYS).join('|')})\b`))
  if (m) return { kind: 'cron', spec: `0 9 * * ${WEEKDAYS[m[1] as keyof typeof WEEKDAYS]}`, label: `every ${m[1]} at 09:00` }

  return null
}

/** Loose validation for a hand-entered cron expression (5 fields). */
export function looksLikeCron(spec?: string) {
  const fields = String(spec ?? '').trim().split(/\s+/)
  if (fields.length !== 5) return false
  const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]
  return fields.every((f: string, i: number) =>
    f.split(',').every((part) => {
      const [range, step] = part.split('/')
      if (step !== undefined && !/^\d+$/.test(step)) return false
      if (range === '*') return true
      const seg = range.split('-')
      const a = Number(seg[0])
      const b = seg[1] !== undefined ? Number(seg[1]) : a
      return Number.isInteger(a) && Number.isInteger(b) && a >= ranges[i][0] && b <= ranges[i][1] && a <= b
    })
  )
}
