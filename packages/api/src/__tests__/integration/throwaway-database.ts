import pg from 'pg'

const urlOf = (adminUrl: string, databaseName: string) => {
  const url = new URL(adminUrl)
  url.pathname = `/${databaseName}`
  return url.toString()
}

/** The timeout of a hook that calls `dropDatabase`. */
export const DROP_HOOK_TIMEOUT_MS = 60_000

// Under the hook timeout, so a statement that hangs fails its hook with the
// error of the server and its session ends before the next file starts.
const STATEMENT_TIMEOUT_MS = 50_000

// Never from the database of `adminUrl`: the idle wait of `deadlocks` counts a
// session there for as long as its statement runs.
const onMaintenanceDatabase = async (adminUrl: string, statement: string) => {
  const client = new pg.Client({
    connectionString: urlOf(adminUrl, 'postgres'),
    statement_timeout: STATEMENT_TIMEOUT_MS,
  })
  await client.connect()
  try {
    await client.query(statement)
  } finally {
    await client.end()
  }
}

/** Creates `databaseName` on the server of `adminUrl` and returns its URL. */
export const createDatabase = async (
  adminUrl: string,
  databaseName: string
) => {
  await onMaintenanceDatabase(adminUrl, `CREATE DATABASE "${databaseName}"`)
  return urlOf(adminUrl, databaseName)
}

export const dropDatabase = (adminUrl: string, databaseName: string) =>
  onMaintenanceDatabase(
    adminUrl,
    `DROP DATABASE "${databaseName}" WITH (FORCE)`
  )
