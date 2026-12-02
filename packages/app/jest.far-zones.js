// CI and most machines sit near UTC, where a day read in the device zone
// instead of UTC still prints right. Kiritimati (UTC+14) prints it as the next
// day, and Pago Pago (UTC-11) prints a UTC midnight as the previous day. Jest
// reads the zone when a worker starts, so each zone is a run of its own.
//
// Unless an argument names the suites, the far zones rerun only the screens
// that print a care day or a picked vacation or delegation day. The whole suite twice more would add about a minute
// to CI. The filter is a path pattern because a second config or `--testMatch`
// changes the transform cache key, and the first far zone would start cold.

const { spawnSync } = require('node:child_process')

const FAR_ZONES = ['Pacific/Kiritimati', 'Pacific/Pago_Pago']
const CARE_DAY_SCREENS =
  'src/screens/(care|home|plant-detail|delegation-detail|delegation-create|delegation-list|vacation-mode|settings)/'

module.exports = (globalConfig) => {
  if (process.env.JEST_FAR_ZONE || globalConfig.watch || globalConfig.watchAll)
    return

  const [, jest, ...args] = process.argv
  const namesSuites = args.some((arg) => !arg.startsWith('-'))
  const farZoneArgs = namesSuites ? args : [...args, CARE_DAY_SCREENS]

  for (const zone of FAR_ZONES) {
    console.log(`\nJest in TZ=${zone}`)
    const { status } = spawnSync(process.execPath, [jest, ...farZoneArgs], {
      stdio: 'inherit',
      env: { ...process.env, TZ: zone, JEST_FAR_ZONE: zone },
    })
    if (status !== 0) throw new Error(`Jest failed in TZ=${zone}`)
  }
}
