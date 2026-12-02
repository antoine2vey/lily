import type { OwnedConversationId } from '@lily/api/kernel/checked-ids'
import {
  ChatRepository,
  type OwnedConversation,
} from '@lily/api/repositories/chat.repository'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { ConversationNotFoundError } from '@lily/shared/ai-chat'
import { Effect } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

export const withConversationAuth = (
  conversationId: string
): Effect.Effect<
  OwnedConversation,
  ConversationNotFoundError | SqlError,
  ChatRepository | CurrentUser
> =>
  Effect.gen(function* () {
    const chatRepo = yield* ChatRepository
    const { id: userId } = yield* CurrentUser
    const conversation = yield* chatRepo.findConversationById(conversationId)
    if (!conversation || conversation.userId !== userId) {
      return yield* new ConversationNotFoundError({ id: conversationId })
    }
    return { ...conversation, id: conversation.id as OwnedConversationId }
  }).pipe(
    Effect.withSpan('withConversationAuth', {
      attributes: { 'conversation.id': conversationId },
    })
  )
