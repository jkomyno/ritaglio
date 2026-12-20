import { all, declaredPage } from '../readers'
import { gem } from './gem'
import { greenhouse } from './greenhouse'
import { lever } from './lever'
import { recruitee } from './recruitee'
import { smartrecruiters } from './smartrecruiters'
import { wellfound } from './wellfound'
import { workable } from './workable'

import type { Reader } from '../readers'
import type { JobBoard } from '../url'

/**
 * How Ritaglio reads each board: from its API when it has a public one, else from the posting's page. A board added
 * to `JOB_BOARDS` fails to type-check until it has a reader here.
 */
export const BOARD_READERS: { readonly [B in JobBoard]: Reader } = {
  ashby: declaredPage,
  gem,
  greenhouse,
  // The API states workplace, team, and pay. The page's `JobPosting` names the company.
  lever: all(lever, declaredPage),
  recruitee,
  smartrecruiters,
  teamtailor: declaredPage,
  wellfound,
  workable,
  workday: declaredPage,
  ycombinator: declaredPage,
}
