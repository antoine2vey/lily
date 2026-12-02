import pg from 'pg'

const urlOf = (adminUrl: string, databaseName: string) => {
  const url = new URL(adminUrl)
  url.pathname = `/${databaseName}`
  return url.toString()
}

const asAdmin = async (adminUrl: string, statement: string) => {
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  await admin.query(statement)
  await admin.end()
}

/** Creates `databaseName` on the server of `adminUrl` and returns its URL. */
export const createDatabase = async (
  adminUrl: string,
  databaseName: string
) => {
  await asAdmin(adminUrl, `CREATE DATABASE "${databaseName}"`)
  return urlOf(adminUrl, databaseName)
}

export const dropDatabase = (adminUrl: string, databaseName: string) =>
  asAdmin(adminUrl, `DROP DATABASE "${databaseName}" WITH (FORCE)`)
