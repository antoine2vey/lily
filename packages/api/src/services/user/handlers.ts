import type { Api } from '@lily/api/api'
import { withInfraErrorsAsDefect } from '@lily/api/services/helpers/error-handling'
import {
  settingsReply,
  settingsWithinGrant,
} from '@lily/api/services/user/connection-settings'
import { deleteAccount } from '@lily/api/services/user/endpoints/delete-account'
import { getUserSettings } from '@lily/api/services/user/endpoints/get-user-settings'
import { updateUserSettings } from '@lily/api/services/user/endpoints/update-user-settings'
import { uploadAvatar } from '@lily/api/services/user/endpoints/upload-avatar'
import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'

export const UsersApiLive = (api: Api) =>
  HttpApiBuilder.group(api, 'users', (handlers) =>
    handlers
      .handle('getUserSettings', () =>
        getUserSettings.pipe(withInfraErrorsAsDefect)
      )
      .handle('updateUserSettings', ({ payload }) =>
        settingsWithinGrant(payload).pipe(
          Effect.flatMap(updateUserSettings),
          Effect.flatMap((stored) => settingsReply(payload, stored)),
          withInfraErrorsAsDefect
        )
      )
      .handle('uploadAvatar', ({ payload: { files } }) =>
        uploadAvatar(files).pipe(withInfraErrorsAsDefect)
      )
      .handle('deleteAccount', () =>
        deleteAccount().pipe(withInfraErrorsAsDefect)
      )
  )
