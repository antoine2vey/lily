// -*- mode: Bluespec; -*-
// The Live Activity push-to-start guard for one device, in minutes.
// Each action is named after the function it mirrors. Run by
// scripts/check-models.sh. The runs at the end are replayed against the real
// worker and Postgres by live-activity-races.integration.test.ts.
//
// What the model takes for granted, beyond the constants below:
// - Stamps rise in commit order. The code stamps from the JS clock before
//   its UPDATE lands, so two writes a millisecond apart could invert.
// - Two batches race. A redelivered message runs after the attempt it
//   replaces, so a retry is a later run of one of the two.
// - APNs takes the update token a card on screen holds. It may take or reject
//   any other: the token of a card that left the device, which it took on
//   2026-12-04 (#534), or one the card replaced. iOS rotates the token of a
//   card on screen, and the app posts the new one at once: rotateToken is
//   both. rotateStartToken is the same for the push-to-start token.
// - A PushConfigError behaves like a PushSendError, so Failed stands for both.
// - An End push APNs accepts reaches the device. The End names no
//   apns-expiration, so APNs stores it for an offline phone. APNs stores one
//   push per bundle id, so a later push can displace it: END_FIRST stands for
//   that case in la_lost_post and la_confirm_mid_batch.
// - The app posts a card's update token with the activity id the start push
//   carried in its attributes. la_confirm_any_post models the shape before
//   #367, where any post confirmed the latest start.
// - The app reads a card the user swiped away as dismissed or absent, and
//   every card on screen as present. A read that misses a card on screen
//   would end its row in the reconcile. ActivityKit reads are
//   reported incomplete on a launch in the background, so the app skips the
//   end step there. Neither behavior is checked on a device here.
// - The device keeps its device token row. Logging out deletes that row and
//   both stamps with it.
module la_start {
  // "none" is 258941ed, "cooldown15" is c474de2e, "unresolved" is 0a24dd8a.
  const GUARD: str
  // LA_START_COOLDOWN in live-activity/cards.ts. 600 is the shape before
  // #367: see la_cooldown10h.
  const COOLDOWN: int
  // "startId" counts a post as the confirmation of the latest start only when
  // it carries that start's activity id. "anyPost" is the shape before #367,
  // where any post at or after the start's stamp confirmed it: see
  // la_confirm_any_post.
  const CONFIRM_BY: str
  // false reads the row, decides in memory, then stamps: the shape before #82.
  const ATOMIC: bool
  // How long a card stays on the device after its start was sent. iOS keeps
  // one up to 12h, and APNs may hold the start 1h first: see la_hard_cap_12h.
  const CARD_TTL: int
  // false keeps every registration out of a running batch. A batch runs its
  // reads, claim and send in milliseconds, and a device answers a start in
  // seconds. A relaunched app can still post inside one: see
  // la_confirm_mid_batch.
  const CONFIRM_MID_BATCH: bool
  // The app posts one update token per card. false lands the posts of every
  // card on screen together. One can be lost alone: see la_lost_post.
  const LOST_POSTS: bool
  // false delivers every End push: see la_end_delivered.
  const END_PUSH_LOST: bool
  // true ends the row whether or not the End push reaches the card: the shape
  // before #367, see la_end_first. la_lost_post and la_confirm_mid_batch set
  // it to stand for an End that APNs accepts and never delivers.
  const END_FIRST: bool
  // false is createActivity before it gave each activity its own started_at:
  // see la_stale_started_at.
  const STARTED_AT_PER_ACTIVITY: bool
  // SOFT_TTL in activity-scheduler/scheduler.ts: how long the row of a card
  // stays active after the card posted. 600 is the shape before #454, under
  // the life of a card: see la_soft_ttl_10h.
  const SOFT_TTL: int
  // What a token APNs rejects ends. "token" ends a row, start or update, only
  // while it holds that token, and takes an update row still active after
  // that for a card on screen. "cardToken" is the shape before #525: it takes
  // only a newer token of the same activity for a card on screen, and ends
  // the start row whichever token it holds, see la_end_by_card_token.
  // "activity" is the shape before #519: it also ends the update row
  // whichever token it holds, and goes on to the start path, see
  // la_end_by_activity.
  const END_REJECTED: str
  // false keeps the claim of a start APNs rejected, so the device waits out
  // the cooldown with no card: the shape before #530, see
  // la_keep_rejected_claim.
  const RELEASE_REJECTED: bool
  // false gives the update row to whichever card posts last: the shape
  // before #536, see la_row_to_last_post.
  const ROW_TO_CONFIRMED_START: bool
  const REPORT_SWIPED: bool
  const ASK_SERVER_BEFORE_SCREEN_READ: bool

  pure val UNCONFIRMED_TTL = 20160
  pure val CONFIRMED_TTL = 43200

  type Pc = Idle | UpdatePath | StartPath | Claimed
  type Stamp = { minute: int, order: int }
  type Worker = {
    pc: Pc,
    sawActivity: int,
    sawToken: int,
    sawStartToken: bool,
    startToken: int,
    sawStartSentAt: Stamp,
    sawConfirmedAt: Stamp,
    sawStartConfirmed: bool,
    startId: int,
  }
  type Card = { id: int, sentAt: int, confirmed: bool, token: int }
  type Send = Delivered | Failed | PushTokenInvalidated
  type UpdateStatus = NoRow | Active | Ended | Expired
  type ReconcileReading = NoReading | ServerHolds(int) | ScreenShows(Set[int])

  pure val WORKERS = Set("digest", "reminder")
  pure val NONE = -1
  pure val NEVER: Stamp = { minute: -1, order: -1 }

  var now: int
  var startRow: {
    active: bool,
    startedAt: int,
    lastStartSentAt: Stamp,
    lastConfirmedAt: Stamp,
    startActivity: int,
    startConfirmed: bool,
    token: int,
  }
  var updateRow: {
    status: UpdateStatus, activity: int, token: int, startedAt: int,
  }
  var cards: Set[Card]
  var nextCard: int
  var writes: int
  var workers: str -> Worker
  var firstReconcileReading: ReconcileReading

  pure def unresolved(
    sentAt: Stamp, confirmedAt: Stamp, startConfirmed: bool, t: int
  ): bool =
    if (GUARD == "none") false
    else if (GUARD == "cooldown15") sentAt != NEVER and t - sentAt.minute < 15
    else and {
      sentAt != NEVER,
      t - sentAt.minute <= COOLDOWN,
      if (CONFIRM_BY == "startId") not(startConfirmed)
      else confirmedAt.order < sentAt.order,
    }

  def stamp: Stamp = { minute: now, order: writes }

  def midBatch = WORKERS.exists(w => workers.get(w).pc != Idle)

  action init = all {
    now' = 0,
    firstReconcileReading' = NoReading,
    startRow' = {
      active: true, startedAt: 0, lastStartSentAt: NEVER, lastConfirmedAt: NEVER,
      startActivity: NONE, startConfirmed: false, token: 0,
    },
    updateRow' = { status: NoRow, activity: NONE, token: NONE, startedAt: NONE },
    cards' = Set(),
    nextCard' = 0,
    writes' = 0,
    workers' = WORKERS.mapBy(_ => {
      pc: Idle, sawActivity: NONE, sawToken: NONE, sawStartToken: false,
      startToken: NONE,
      sawStartSentAt: NEVER, sawConfirmedAt: NEVER, sawStartConfirmed: false,
      startId: NONE,
    }),
  }

  // A batch ends inside its HTTP timeouts, far under one model minute, so
  // the clock only moves between batches.
  action advanceTime(dt: int): bool = all {
    not(midBatch),
    now' = now + dt,
    firstReconcileReading' = firstReconcileReading,
    cards' = cards.filter(c => now + dt - c.sentAt <= CARD_TTL),
    startRow' = startRow, updateRow' = updateRow,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  // live-activity/cards.ts startCards: the two reads that open a batch.
  action findActivities(w: str): bool = all {
    workers.get(w).pc == Idle,
    workers' = workers.set(w, {
      pc:
        if (updateRow.status == Active) UpdatePath
        else if (startRow.active) StartPath
        else Idle,
      sawActivity: updateRow.activity,
      sawToken: updateRow.token,
      sawStartToken: startRow.active,
      startToken: startRow.token,
      sawStartSentAt: startRow.lastStartSentAt,
      sawConfirmedAt: startRow.lastConfirmedAt,
      sawStartConfirmed: startRow.startConfirmed,
      startId: NONE,
    }),
    firstReconcileReading' = firstReconcileReading,
    now' = now, startRow' = startRow, updateRow' = updateRow, cards' = cards,
    nextCard' = nextCard, writes' = writes,
  }

  // live-activity/cards.ts stillShowsCard: a failed update counts as a card
  // still shown.
  // An invalidated token ends the row that still holds it, and the batch goes
  // on to the start path unless the device posted since: the same card under
  // a newer token, or another card.
  action stillShowsCard(w: str, failed: bool, apnsAcceptsUnheldToken: bool): bool = {
    val me = workers.get(w)
    val invalidated = not(failed) and not(apnsAcceptsUnheldToken) and not(
      cards.exists(c => c.id == me.sawActivity and c.token == me.sawToken)
    )
    val sameActivity = updateRow.activity == me.sawActivity
    val sameToken = updateRow.token == me.sawToken
    val replaced = and {
      updateRow.status == Active,
      if (END_REJECTED == "token") not(sameActivity and sameToken)
      else END_REJECTED == "cardToken" and sameActivity and not(sameToken),
    }
    all {
      me.pc == UpdatePath,
      workers' = workers.set(w, {
        ...me,
        pc:
          if (invalidated and not(replaced) and me.sawStartToken) StartPath
          else Idle,
      }),
      updateRow' =
        if (
          invalidated and sameActivity
            and (sameToken or END_REJECTED == "activity")
        ) { ...updateRow, status: Ended }
        else updateRow,
      firstReconcileReading' = firstReconcileReading,
      now' = now, startRow' = startRow, cards' = cards,
      nextCard' = nextCard, writes' = writes,
    }
  }

  // activity-push-token.repository.ts claimStartTokens: one conditional
  // UPDATE checks the guard and stamps the row with the start's activity id.
  action claimStartTokens(w: str): bool = {
    val me = workers.get(w)
    val blocked =
      if (ATOMIC)
        not(startRow.active)
          or unresolved(
            startRow.lastStartSentAt, startRow.lastConfirmedAt,
            startRow.startConfirmed, now
          )
      else
        unresolved(me.sawStartSentAt, me.sawConfirmedAt, me.sawStartConfirmed, now)
    all {
      me.pc == StartPath,
      workers' = workers.set(w, {
        ...me,
        pc: if (blocked) Idle else Claimed,
        startId: if (blocked) NONE else nextCard,
      }),
      startRow' =
        if (blocked or GUARD == "none") startRow
        else {
          ...startRow,
          lastStartSentAt: stamp, startActivity: nextCard, startConfirmed: false,
        },
      nextCard' = if (blocked) nextCard else nextCard + 1,
      writes' = writes + 1,
      firstReconcileReading' = firstReconcileReading,
      now' = now, updateRow' = updateRow, cards' = cards,
    }
  }

  // live-activity/cards.ts sendStarts: the LiveActivityStart send, after the
  // stamp. A failed send keeps the stamp. A dead token retires the row that
  // still holds it and releases the claim of this start.
  action sendStarts(w: str, outcome: Send): bool = {
    val me = workers.get(w)
    val rejected = outcome == PushTokenInvalidated
    val retired =
      rejected and (END_REJECTED != "token" or startRow.token == me.startToken)
    val released =
      rejected and RELEASE_REJECTED and startRow.startActivity == me.startId
    all {
      me.pc == Claimed,
      workers' = workers.set(w, { ...me, pc: Idle }),
      cards' =
        if (outcome == Delivered)
          cards.union(
            Set({ id: me.startId, sentAt: now, confirmed: false, token: 0 })
          )
        else cards,
      nextCard' = nextCard, writes' = writes,
      startRow' = {
        ...startRow,
        active: startRow.active and not(retired),
        lastStartSentAt: if (released) NEVER else startRow.lastStartSentAt,
        startActivity: if (released) NONE else startRow.startActivity,
      },
      firstReconcileReading' = firstReconcileReading,
      now' = now, updateRow' = updateRow,
    }
  }

  // register-start-token.ts registerStartToken: the upsert reactivates the
  // row and restarts the two clocks of expireStaleStartTokens. It keeps the
  // stamps of the last start.
  action registerStartToken = all {
    not(startRow.active),
    startRow' = {
      ...startRow, active: true, startedAt: now, lastConfirmedAt: NEVER,
    },
    firstReconcileReading' = firstReconcileReading,
    now' = now, updateRow' = updateRow, cards' = cards,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  // register-start-token.ts registerStartToken on an active row: iOS hands
  // the app a new push-to-start token, and the upsert keeps both clocks.
  action rotateStartToken = all {
    startRow.active,
    CONFIRM_MID_BATCH or not(midBatch),
    startRow' = { ...startRow, token: startRow.token + 1 },
    firstReconcileReading' = firstReconcileReading,
    now' = now, updateRow' = updateRow, cards' = cards,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  // register-activity-token.ts registerActivityToken: the app runs with an
  // unlocked keychain and posts a card's update token. The device has one
  // update row, and a new activity replaces the one in it. A locked phone
  // never gets here. markStartTokenConfirmed confirms the latest start only
  // when the post carries its activity id. createActivity refuses the card of
  // another start once the device confirmed its latest one, and the app ends
  // the refused card on the device.
  action post(card: Card, alone: bool, token: int): bool = {
    val refused = and {
      ROW_TO_CONFIRMED_START,
      CONFIRM_BY == "startId",
      updateRow.status != NoRow,
      startRow.startConfirmed,
      card.id != startRow.startActivity,
    }
    val posted = cards.map(c =>
      if (c == card) { ...c, confirmed: true, token: token }
      else if (alone) c
      else { ...c, confirmed: true }
    )
    all {
      cards.contains(card),
      CONFIRM_MID_BATCH or not(midBatch),
      cards' = if (refused) posted.filter(c => c.id != card.id) else posted,
      updateRow' =
        if (refused) updateRow
        else {
          status: Active,
          activity: card.id,
          token: token,
          startedAt:
            if (updateRow.status == NoRow) now
            else if (STARTED_AT_PER_ACTIVITY and updateRow.activity != card.id) now
            else updateRow.startedAt,
        },
      startRow' = {
        ...startRow,
        lastConfirmedAt: stamp,
        startConfirmed: startRow.startConfirmed or card.id == startRow.startActivity,
      },
      writes' = writes + 1,
      firstReconcileReading' = firstReconcileReading,
      now' = now, nextCard' = nextCard, workers' = workers,
    }
  }

  action registerActivityToken(card: Card, alone: bool): bool =
    post(card, alone, card.token)

  // No server function of its own: iOS hands the app a new update token for a
  // card on screen, and the app posts it as it posts the first one.
  action rotateToken(card: Card): bool = post(card, false, card.token + 1)

  // end-activity.ts endActivity: the app ended a card and told the server.
  action endActivity(card: Card): bool = all {
    cards.contains(card),
    cards' = cards.exclude(Set(card)),
    updateRow' =
      if (updateRow.activity == card.id) { ...updateRow, status: Ended }
      else updateRow,
    firstReconcileReading' = firstReconcileReading,
    now' = now, startRow' = startRow,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  action swipeAway(card: Card): bool = all {
    cards.contains(card),
    cards' = cards.exclude(Set(card)),
    firstReconcileReading' = firstReconcileReading,
    now' = now, startRow' = startRow, updateRow' = updateRow,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  def serverHolds: int =
    if (updateRow.status == Active) updateRow.activity else NONE

  def screenShows: Set[int] = cards.map(c => c.id)

  action reconcileLiveActivityTokensFirstReading = all {
    firstReconcileReading' =
      if (not(REPORT_SWIPED)) NoReading
      else if (not(ASK_SERVER_BEFORE_SCREEN_READ)) ScreenShows(screenShows)
      else if (serverHolds == NONE) NoReading
      else ServerHolds(serverHolds),
    now' = now, startRow' = startRow, updateRow' = updateRow, cards' = cards,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  action reconcileLiveActivityTokensSecondReadingThenEnd = {
    val heldButNotShown = match firstReconcileReading {
      | NoReading => NONE
      | ServerHolds(held) => if (screenShows.contains(held)) NONE else held
      | ScreenShows(shown) =>
        if (shown.contains(serverHolds)) NONE else serverHolds
    }
    all {
      firstReconcileReading' = NoReading,
      updateRow' =
        if (heldButNotShown != NONE and serverHolds == heldButNotShown)
          { ...updateRow, status: Ended }
        else updateRow,
      now' = now, startRow' = startRow, cards' = cards,
      nextCard' = nextCard, writes' = writes, workers' = workers,
    }
  }

  // live-activity/cards.ts endCards: an empty backlog ends the cards, whichever
  // caller finds it. The row ends once APNs takes the End push, so a lost one
  // leaves the row active and the next batch updates the card.
  action endCards(endDelivered: bool): bool = all {
    updateRow.status == Active,
    updateRow' =
      if (endDelivered or END_FIRST) { ...updateRow, status: Ended }
      else updateRow,
    cards' =
      if (endDelivered) cards.filter(c => c.id != updateRow.activity)
      else cards,
    firstReconcileReading' = firstReconcileReading,
    now' = now, startRow' = startRow,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  // activity-scheduler/scheduler.ts expireStaleActivities: the soft TTL.
  action expireStaleActivities = all {
    updateRow.status == Active,
    now - updateRow.startedAt > SOFT_TTL,
    updateRow' = { ...updateRow, status: Expired },
    firstReconcileReading' = firstReconcileReading,
    now' = now, startRow' = startRow, cards' = cards,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  // activity-scheduler/scheduler.ts expireStaleStartTokens.
  action expireStaleStartTokens = all {
    startRow.active,
    if (startRow.lastConfirmedAt == NEVER) now - startRow.startedAt > UNCONFIRMED_TTL
    else now - startRow.lastConfirmedAt.minute > CONFIRMED_TTL,
    startRow' = { ...startRow, active: false },
    firstReconcileReading' = firstReconcileReading,
    now' = now, updateRow' = updateRow, cards' = cards,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  action step = any {
    nondet dt = Set(1, 15, 138, 600, 601, 20161).oneOf()
    advanceTime(dt),
    nondet w = WORKERS.oneOf()
    any {
      findActivities(w),
      nondet failed = Set(true, false).oneOf()
      nondet apnsAcceptsUnheldToken = Set(true, false).oneOf()
      stillShowsCard(w, failed, apnsAcceptsUnheldToken),
      claimStartTokens(w),
      nondet outcome = Set(Delivered, Failed, PushTokenInvalidated).oneOf()
      sendStarts(w, outcome),
    },
    registerStartToken,
    rotateStartToken,
    nondet card = cards.oneOf()
    any {
      nondet alone = (if (LOST_POSTS) Set(true, false) else Set(false)).oneOf()
      registerActivityToken(card, alone),
      rotateToken(card),
      endActivity(card),
      swipeAway(card),
    },
    nondet endDelivered = (if (END_PUSH_LOST) Set(true, false) else Set(true)).oneOf()
    endCards(endDelivered),
    // Only where each changes the state: a step that changes nothing takes
    // a sample from the traces the verdicts need.
    all {
      REPORT_SWIPED,
      not(ASK_SERVER_BEFORE_SCREEN_READ) or serverHolds != NONE,
      reconcileLiveActivityTokensFirstReading,
    },
    all {
      firstReconcileReading != NoReading,
      reconcileLiveActivityTokensSecondReadingThenEnd,
    },
    expireStaleActivities,
    expireStaleStartTokens,
  }

  // The bug in all three incidents: a second card beside one the device
  // never confirmed.
  val noDuplicateCard = cards.filter(c => not(c.confirmed)).size() <= 1

  val oneCardOnScreen = cards.size() <= 1

  // #536: once the device confirmed its latest start, an active update row
  // holds the card of that start.
  val rowHoldsConfirmedStart =
    (updateRow.status == Active and startRow.startConfirmed)
      implies updateRow.activity == startRow.startActivity

  action unchanged = all {
    firstReconcileReading' = firstReconcileReading,
    now' = now, startRow' = startRow, updateRow' = updateRow, cards' = cards,
    nextCard' = nextCard, writes' = writes, workers' = workers,
  }

  action startIfDue(w: str): bool =
    (any {
      claimStartTokens(w),
      all { workers.get(w).pc != StartPath, unchanged },
    }).then(any {
      sendStarts(w, Delivered),
      all { workers.get(w).pc != Claimed, unchanged },
    })

  action batch(w: str, apnsAcceptsUnheldToken: bool): bool =
    findActivities(w)
      .then(any {
        stillShowsCard(w, false, apnsAcceptsUnheldToken),
        all { workers.get(w).pc != UpdatePath, unchanged },
      })
      .then(startIfDue(w))

  action deliver(w: str): bool = batch(w, false)

  action sweep = any {
    expireStaleActivities,
    all {
      not(updateRow.status == Active and now - updateRow.startedAt > SOFT_TTL),
      unchanged,
    },
  }

  action confirmThenEnd =
    (nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(advanceTime(1))
      .then(nondet card = cards.oneOf() endActivity(card))

  // The 2026-09-11 incident: the overdue digest at 04:42 UTC, a locked phone
  // that never confirms, the regular reminder at 07:00 UTC.
  run digestThenReminder =
    init.then(deliver("digest")).then(advanceTime(138)).then(deliver("reminder"))

  run confirmedThenEnded =
    init.then(deliver("digest")).then(confirmThenEnd).then(deliver("reminder"))

  // A confirmation older than the cooldown must not release a later start
  // the device never confirmed.
  run confirmedLongAgo =
    init
      .then(deliver("digest"))
      .then(confirmThenEnd)
      .then(advanceTime(601))
      .then(deliver("digest"))
      .then(advanceTime(120))
      .then(deliver("reminder"))

  // #367 gap 4: when the second activity on a device inherits the first
  // one's started_at, the soft TTL expires its row at the next sweep.
  run secondActivity =
    init
      .then(deliver("digest"))
      .then(confirmThenEnd)
      .then(advanceTime(SOFT_TTL + 1))
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(sweep)
      .then(deliver("reminder"))

  // #367 gap 2: an old card posts again alone, after a newer start that the
  // device never confirmed. Two lost End pushes keep the old card on screen.
  run lostPost =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(endCards(false))
      .then(deliver("digest"))
      .then(
        nondet old = cards.filter(c => c.id == 0).oneOf()
        registerActivityToken(old, true)
      )
      .then(endCards(false))
      .then(deliver("reminder"))

  // #536: an End that APNs took never reaches card 0, and the reminder starts
  // card 1 beside it. Card 0 posts again before card 1 posts, and once more
  // after.
  run postsAcrossTwoStarts =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(endCards(false))
      .then(deliver("reminder"))
      .then(
        nondet first = cards.filter(c => c.id == 0).oneOf()
        registerActivityToken(first, true)
      )
      .expect(updateRow.status == Active and updateRow.activity == 0)
      .then(
        nondet second = cards.filter(c => c.id == 1).oneOf()
        registerActivityToken(second, true)
      )
      .then(
        nondet first = cards.filter(c => c.id == 0).oneOf()
        registerActivityToken(first, true)
      )

  // #367 gap 1: the reminder after a digest the device never confirmed lands
  // past the soft TTL, while the digest's card can still be on screen.
  run digestThenLateReminder =
    init.then(deliver("digest")).then(advanceTime(601)).then(deliver("reminder"))

  // #454: the reminder lands 10h01 after the device confirmed a card, while
  // iOS can still show that card.
  run lateReminderOnConfirmedCard =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(advanceTime(601))
      .then(sweep)
      .then(deliver("reminder"))

  // #367 gap 2: an End that APNs took never reaches a confirmed card, so its
  // row ends while iOS still shows the card. The app re-posts that card's
  // token between the digest's claim and its send, and the next End is lost
  // too. Before #454 the soft TTL ended such a row as well.
  run confirmMidBatch =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(endCards(false))
      .then(findActivities("digest"))
      .then(claimStartTokens("digest"))
      .then(
        nondet old = cards.filter(c => c.id == 0).oneOf()
        registerActivityToken(old, false)
      )
      .then(endCards(false))
      .then(deliver("reminder"))
      .then(sendStarts("digest", Delivered))

  // #367 gap 3: the End push of a confirmed card is lost, then a reminder.
  run lostEnd =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(endCards(false))
      .then(deliver("reminder"))

  // #519: a confirmed card posts a rotated token between the reminder's read
  // of the old one and the answer of APNs, which calls the old one dead.
  run rotatedToken =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(findActivities("reminder"))
      .then(nondet card = cards.oneOf() rotateToken(card))
      .then(stillShowsCard("reminder", false, false))
      .then(startIfDue("reminder"))

  // #525: the card the reminder read left the device. The digest finds its
  // token dead and starts another card, which the device confirms before APNs
  // answers the reminder.
  run newerActivity =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(nondet card = cards.oneOf() swipeAway(card))
      .then(findActivities("reminder"))
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(stillShowsCard("reminder", false, false))
      .then(startIfDue("reminder"))

  // #525: the app registers a new start token between the digest's claim and
  // the answer of APNs, which calls the old one dead.
  run rotatedStartToken =
    init
      .then(findActivities("digest"))
      .then(claimStartTokens("digest"))
      .then(rotateStartToken)
      .then(sendStarts("digest", PushTokenInvalidated))

  // #530: APNs calls the start token dead, the app registers one, and the
  // reminder runs 15 minutes later.
  run rejectedStart =
    init
      .then(findActivities("digest"))
      .then(claimStartTokens("digest"))
      .then(sendStarts("digest", PushTokenInvalidated))
      .then(registerStartToken)
      .then(advanceTime(15))
      .then(deliver("reminder"))

  // #530: the same after the app registered a start token mid-batch.
  run rejectedRotatedStart =
    rotatedStartToken.then(advanceTime(15)).then(deliver("reminder"))

  run swipedCard =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(nondet card = cards.oneOf() swipeAway(card))
      .then(batch("reminder", true))
      .expect(cards.size() == 0)
      .then(reconcileLiveActivityTokensFirstReading)
      .then(reconcileLiveActivityTokensSecondReadingThenEnd)
      .then(batch("digest", true))

  run startedMidReconcile =
    init
      .then(deliver("digest"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(nondet card = cards.oneOf() swipeAway(card))
      .then(reconcileLiveActivityTokensFirstReading)
      .then(deliver("reminder"))
      .then(nondet card = cards.oneOf() registerActivityToken(card, false))
      .then(reconcileLiveActivityTokensSecondReadingThenEnd)
      .then(deliver("digest"))
}

module la_current {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run digestThenReminderTest = digestThenReminder.expect(cards.size() == 1)
  run confirmedThenEndedTest =
    confirmedThenEnded.expect(
      cards == Set({ id: 1, sentAt: 1, confirmed: false, token: 0 })
    )
  run confirmedLongAgoTest =
    confirmedLongAgo.expect(
      cards == Set({ id: 1, sentAt: 602, confirmed: false, token: 0 })
    )
  run secondActivityTest = secondActivity.expect(oneCardOnScreen)
  run lostEndTest = lostEnd.expect(cards.size() == 1)
  run swipedCardTest = swipedCard.expect(
    cards == Set({ id: 1, sentAt: 0, confirmed: false, token: 0 })
  )
  run startedMidReconcileTest = startedMidReconcile.expect(
    cards == Set({ id: 1, sentAt: 0, confirmed: true, token: 0 })
      and updateRow.status == Active and updateRow.activity == 1
  )
}

module la_no_guard {
  import la_start(
    GUARD = "none", COOLDOWN = 600, CONFIRM_BY = "anyPost",
    ATOMIC = false, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 600, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run digestThenReminderTest = digestThenReminder.expect(cards.size() == 2)
}

module la_cooldown15 {
  import la_start(
    GUARD = "cooldown15", COOLDOWN = 600, CONFIRM_BY = "anyPost",
    ATOMIC = false, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 600, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run digestThenReminderTest = digestThenReminder.expect(cards.size() == 2)
}

module la_check_then_send {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 600, CONFIRM_BY = "anyPost",
    ATOMIC = false, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 600, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run digestThenReminderTest = digestThenReminder.expect(cards.size() == 1)
}

module la_hard_cap_12h {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 780, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run digestThenReminderTest = digestThenReminder.expect(cards.size() == 1)
  run digestThenLateReminderTest =
    digestThenLateReminder.expect(cards.size() == 1)
  run lateReminderOnConfirmedCardTest =
    lateReminderOnConfirmedCard.expect(cards.size() == 1)
}

module la_soft_ttl_10h {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 780, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 600, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run lateReminderOnConfirmedCardTest =
    lateReminderOnConfirmedCard.expect(cards.size() == 2)
}

module la_cooldown10h {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 600, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 780, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 600, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run digestThenLateReminderTest =
    digestThenLateReminder.expect(cards.size() == 2)
}

module la_confirm_mid_batch {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 780, CONFIRM_MID_BATCH = true,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run confirmMidBatchTest = confirmMidBatch.expect(noDuplicateCard)
}

module la_confirm_any_post {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "anyPost",
    ATOMIC = true, CARD_TTL = 780, CONFIRM_MID_BATCH = true,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 600, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run confirmMidBatchTest = confirmMidBatch.expect(not(noDuplicateCard))
}

module la_lost_post {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = true, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run lostPostTest = lostPost.expect(noDuplicateCard)
  run postsAcrossTwoStartsTest = postsAcrossTwoStarts.expect(
    cards == Set({ id: 1, sentAt: 0, confirmed: true, token: 0 })
      and updateRow.status == Active and updateRow.activity == 1
  )
}

module la_row_to_last_post {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = true, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = false,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run postsAcrossTwoStartsTest = postsAcrossTwoStarts.expect(
    cards.size() == 2 and not(rowHoldsConfirmedStart)
  )
}

module la_lost_post_any_post {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "anyPost",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = true, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 600, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run lostPostTest = lostPost.expect(not(noDuplicateCard))
}

module la_end_first {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = true,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 600, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run lostEndTest = lostEnd.expect(not(oneCardOnScreen))
}

module la_end_delivered {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = false, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run secondActivityTest = secondActivity.expect(oneCardOnScreen)
}

module la_stale_started_at {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = false, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = false, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run secondActivityTest = secondActivity.expect(not(oneCardOnScreen))
}

module la_rotated_token {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = true,
    LOST_POSTS = false, END_PUSH_LOST = false, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run rotatedTokenTest = rotatedToken.expect(
    cards == Set({ id: 0, sentAt: 0, confirmed: true, token: 1 })
      and updateRow.status == Active and updateRow.token == 1
  )
  run newerActivityTest = newerActivity.expect(
    cards == Set({ id: 1, sentAt: 0, confirmed: true, token: 0 })
      and updateRow.status == Active and updateRow.activity == 1
  )
  run rotatedStartTokenTest = rotatedStartToken.expect(startRow.active)
  run rejectedStartTest = rejectedStart.expect(cards.size() == 1)
  run rejectedRotatedStartTest = rejectedRotatedStart.expect(cards.size() == 1)
}

module la_keep_rejected_claim {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = true,
    LOST_POSTS = false, END_PUSH_LOST = false, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = false, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run rejectedStartTest = rejectedStart.expect(cards.size() == 0)
  run rejectedRotatedStartTest = rejectedRotatedStart.expect(cards.size() == 0)
}

module la_end_by_card_token {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = true,
    LOST_POSTS = false, END_PUSH_LOST = false, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "cardToken",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run rotatedTokenTest = rotatedToken.expect(oneCardOnScreen)
  run newerActivityTest = newerActivity.expect(not(oneCardOnScreen))
  run rotatedStartTokenTest = rotatedStartToken.expect(not(startRow.active))
}

module la_end_by_activity {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = true,
    LOST_POSTS = false, END_PUSH_LOST = false, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "activity",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run rotatedTokenTest = rotatedToken.expect(not(oneCardOnScreen))
}

module la_swipe_unreported {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = false, ASK_SERVER_BEFORE_SCREEN_READ = true
  ).*

  run swipedCardTest = swipedCard.expect(cards.size() == 0)
}

module la_screen_read_before_ask {
  import la_start(
    GUARD = "unresolved", COOLDOWN = 780, CONFIRM_BY = "startId",
    ATOMIC = true, CARD_TTL = 600, CONFIRM_MID_BATCH = false,
    LOST_POSTS = false, END_PUSH_LOST = true, END_FIRST = false,
    STARTED_AT_PER_ACTIVITY = true, SOFT_TTL = 780, END_REJECTED = "token",
    RELEASE_REJECTED = true, ROW_TO_CONFIRMED_START = true,
    REPORT_SWIPED = true, ASK_SERVER_BEFORE_SCREEN_READ = false
  ).*

  run startedMidReconcileTest =
    startedMidReconcile.expect(not(oneCardOnScreen))
}
