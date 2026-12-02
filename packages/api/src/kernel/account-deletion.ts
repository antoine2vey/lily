/**
 * A soft deletion keeps the account row for the grace period. A hard one
 * deletes it, and every notification of the account with it. So a hard
 * deletion locks no notification of the account before it deletes the
 * account: a delivery move holds the account, then waits for that row, and
 * the delete of the account would wait for the move.
 */
export type AccountDeletion = 'soft' | 'hard'
