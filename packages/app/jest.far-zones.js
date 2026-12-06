// CI and most machines sit near UTC, where a day read in the device zone
// instead of UTC still prints right. Kiritimati (UTC+14) prints it as the next
// day, and Pago Pago (UTC-11) prints a UTC midnight as the previous day. Jest
// reads the zone when a worker starts, so each zone is a run of its own.
//
// Unless an argument names the suites, the far zones rerun only the screens
// that print a care day or a picked vacation or delegation day. The whole suite twice more would add about a minute
// to CI. The filter is a path pattern because a second config or `--testMatch`
// changes the transform cache key, and the first far zone would start cold.
//
// The zones run at the same time, each on half the cores (`maxWorkers` in
// `jest.config.js`), and each prints its report once it has ended.

const { spawn } = require('node:child_process')

const FAR_ZONES = ['Pacific/Kiritimati', 'Pacific/Pago_Pago']
const CARE_DAY_SCREENS =
  'src/screens/(care|home|plant-detail|delegation-detail|delegation-create|delegation-list|vacation-mode|settings)/'

const runIn = (zone, jest, args) =>
  new Promise((resolve, reject) => {
    const report = []
    const child = spawn(process.execPath, [jest, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TZ: zone, JEST_FAR_ZONE: zone },
    })
    child.stdout.on('data', (chunk) => report.push(chunk))
    child.stderr.on('data', (chunk) => report.push(chunk))
    child.on('error', reject)
    child.on('close', (status) =>
      resolve({ zone, status, report: Buffer.concat(report) })
    )
  })

module.exports = async (globalConfig) => {
  if (process.env.JEST_FAR_ZONE || globalConfig.watch || globalConfig.watchAll)
    return

  const [, jest, ...args] = process.argv
  const namesSuites = args.some((arg) => !arg.startsWith('-'))
  const farZoneArgs = namesSuites ? args : [...args, CARE_DAY_SCREENS]

  const runs = await Promise.all(
    FAR_ZONES.map((zone) => runIn(zone, jest, farZoneArgs))
  )
  for (const { zone, report } of runs) {
    console.log(`\nJest in TZ=${zone}`)
    process.stderr.write(report)
  }
  const failed = runs.filter(({ status }) => status !== 0)
  if (failed.length > 0)
    throw new Error(
      `Jest failed in TZ=${failed.map(({ zone }) => zone).join(', ')}`
    )
}
