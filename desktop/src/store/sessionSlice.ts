import { create } from 'zustand'
import type { Session } from '../types'
import { useChatStore } from './chatSlice'
import { showToast } from '../components/Toast'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

/**
 * Outcome of a guarded write. A 409 is deliberately *not* conflated with a
 * transport error: the two need different recovery (see `persistRename`).
 *
 * - `'ok'`       — backend applied the write
 * - `'conflict'` — backend answered 409: the row moved on since we read it, our
 *                  write was refused and nothing was stored (safe to re-negotiate
 *                  the version and retry)
 * - `'error'`    — network failure, timeout, or any other status; the server
 *                  state is *unknown* (whether the write landed is not knowable
 *                  from here, so a blind retry is not the same operation)
 */
type WriteOutcome = 'ok' | 'conflict' | 'error'

/**
 * POST the full session row and classify the outcome.
 *
 * `expected_updated_at` is the optimistic-lock guard: `POST /sessions` forwards
 * it to `session_manager.upsert_session`, which refuses the write when the
 * stored `updated_at` no longer matches and surfaces it as HTTP 409. A rename
 * built on a stale local copy is therefore rejected instead of silently
 * clobbering a concurrent window's change.
 */
async function postSessionRow(body: {
  id: string
  title: string
  model: string
  workspace: string
  expected_updated_at?: string
}): Promise<WriteOutcome> {
  try {
    const res = await fetch(`${API_BASE}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.ok) return 'ok'
    if (res.status === 409) return 'conflict'
    return 'error'
  } catch {
    // fetch() rejected: connection refused / DNS / timeout. NOT a conflict.
    return 'error'
  }
}

type ServerRow = { title: string; model: string; workspace: string; updatedAt: string }

/** Read back the authoritative row for one session, or null if unreadable. */
async function fetchSessionRow(id: string): Promise<ServerRow | null> {
  try {
    const res = await fetch(`${API_BASE}/sessions`)
    if (!res.ok) return null
    const data = await res.json()
    const row = (data.sessions || []).find(
      (s: Record<string, string>) => s.id === id,
    )
    return row
      ? {
          title: row.title,
          model: row.model,
          workspace: row.workspace || '',
          updatedAt: row.updated_at,
        }
      : null
  } catch {
    return null
  }
}

/** Let the server win: replace the whole local row with what the backend holds. */
function adoptServerRow(id: string, row: ServerRow) {
  useSessionStore.setState((state) => ({
    list: state.list.map((s) =>
      s.id === id
        ? {
            ...s,
            title: row.title,
            model: row.model,
            workspace: row.workspace,
            updatedAt: row.updatedAt,
          }
        : s,
    ),
  }))
}

/** Adopt the server's version stamp so the next guarded write is based on it. */
function adoptVersion(id: string, updatedAt: string) {
  useSessionStore.setState((state) => ({
    list: state.list.map((s) => (s.id === id ? { ...s, updatedAt } : s)),
  }))
}

/** Undo the optimistic rename, but only if the local title is still ours. */
function revertRename(id: string, appliedTitle: string, serverTitle: string) {
  useSessionStore.setState((state) => ({
    list: state.list.map((s) =>
      s.id === id && s.title === appliedTitle ? { ...s, title: serverTitle } : s,
    ),
  }))
}

/**
 * Persist a rename with explicit conflict handling — a failure is never
 * swallowed (otherwise the optimistic local title would silently diverge from
 * the backend, which is worse than the pre-existing behaviour).
 *
 * 409 conflict — the backend refused the write and stored nothing, so the write
 * is safely repeatable: re-read the authoritative row, adopt its version, retry
 * **once**, and if it is refused again give up loudly (roll back the optimistic
 * update + tell the user which title actually won).
 *
 * transport error — the server state is unknown, so re-reading is not a retry
 * but a *reconciliation*: only the read-back decides what to show. Never blindly
 * replay a write whose effect we cannot observe.
 */
async function persistRename(
  id: string,
  title: string,
  baseTitle: string,
  baseVersion: string,
  model: string,
  workspace: string,
): Promise<void> {
  const outcome = await postSessionRow({
    id,
    title,
    model,
    workspace,
    expected_updated_at: baseVersion,
  })

  if (outcome === 'conflict') {
    // Refused, nothing stored → safe to re-negotiate the version and retry once.
    const server = await fetchSessionRow(id)
    if (!server) {
      // Cannot learn the current version, so we cannot retry meaningfully.
      revertRename(id, title, baseTitle)
      showToast('重命名冲突，且无法读取最新状态，已恢复原标题', 'error')
      return
    }
    const retry = await postSessionRow({
      id,
      title,
      model,
      workspace,
      expected_updated_at: server.updatedAt,
    })
    if (retry === 'ok') {
      adoptVersion(id, server.updatedAt)
      return
    }
    if (retry === 'conflict') {
      // Lost twice → stop, adopt the winner's title and report it.
      const latest = await fetchSessionRow(id)
      const winner = latest?.title ?? server.title
      revertRename(id, title, winner)
      showToast(`重命名冲突：「${winner}」是当前标题，已放弃`, 'error')
      return
    }
    // The retry hit a transport error — different failure mode, so leave the UI
    // showing the row the server last told us about.
    revertRename(id, title, server.title)
    showToast('重命名保存失败（连接异常），已恢复原标题', 'error')
    return
  }

  // `ok` and `error` both need the authoritative row before we can claim
  // anything: on success to pick up the new version stamp, on transport failure
  // to find out whether the write actually landed.
  const server = await fetchSessionRow(id)

  if (server && server.title === title) {
    // Our title is what the backend holds — adopt its version stamp.
    adoptVersion(id, server.updatedAt)
    return
  }

  if (server) {
    // The backend holds a different title: either the write never landed or
    // another window won. Either way the divergence must be resolved, not hidden.
    revertRename(id, title, server.title)
    showToast(
      outcome === 'ok'
        ? `重命名被其他窗口覆盖：「${server.title}」是当前标题`
        : `重命名未保存，已恢复为「${server.title}」`,
      'error',
    )
    return
  }

  // Could not read the row back at all (offline / backend down): we cannot
  // verify anything, so never leave an unverified optimistic title in place.
  if (outcome === 'error') {
    revertRename(id, title, baseTitle)
    showToast('重命名保存失败（连接异常），已恢复原标题', 'error')
  }
}

/**
 * Persist a session's metadata (model / workspace / title) with the same
 * optimistic-lock discipline as a rename.
 *
 * This is the path a **model switch** takes, so silently dropping a rejected
 * write here is exactly the "model selection snaps back" half of the S-9
 * symptom: the local row would keep showing the new model while the backend
 * still holds the old one.
 *
 * A conflict is retried once against the freshly read version; if it survives
 * the retry the server wins and the local row is refreshed to match it. Unlike
 * a rename, this deliberately does **not** raise a toast — switching a model is
 * not worth interrupting the user with a modal — but the override is always
 * logged, never silent. Transport failures are reconciled the same way, and
 * never thrown: callers do not await this and a backend hiccup must not nuke a
 * brand-new chat.
 */
async function persistSessionRow(
  id: string,
  title: string,
  model: string,
  workspace: string,
): Promise<void> {
  // Version we know. `undefined` omits the field entirely (legacy unguarded
  // write), which is what the create-new-local-session path needs — the backend
  // treats a guarded write for a not-yet-existing row as a plain insert anyway.
  const known = useSessionStore.getState().list.find((s) => s.id === id)
  const body = {
    id,
    title,
    model,
    workspace,
    expected_updated_at: known?.updatedAt,
  }

  const outcome = await postSessionRow(body)

  if (outcome === 'ok') {
    // Adopt the new version stamp so the *next* write is not spuriously refused.
    const server = await fetchSessionRow(id)
    if (server) adoptServerRow(id, server)
    return
  }

  if (outcome === 'conflict') {
    const server = await fetchSessionRow(id)
    if (!server) {
      console.warn(
        `[sessionSlice] persistSession ${id}: write refused (409) and the row could not be re-read; local state may now be stale`,
      )
      return
    }
    const retry = await postSessionRow({
      id,
      title,
      model,
      workspace,
      expected_updated_at: server.updatedAt,
    })
    if (retry === 'ok') {
      const latest = await fetchSessionRow(id)
      if (latest) adoptServerRow(id, latest)
      return
    }
    // Lost twice → the server wins, so the UI stops drifting from it.
    const latest = (await fetchSessionRow(id)) ?? server
    console.warn(
      `[sessionSlice] persistSession ${id}: conflict persisted, server value wins — ` +
        `local title=${JSON.stringify(title)} model=${JSON.stringify(model)} ` +
        `overridden by title=${JSON.stringify(latest.title)} model=${JSON.stringify(latest.model)}`,
    )
    adoptServerRow(id, latest)
    return
  }

  // Transport failure (or a non-409 error status): whether the write landed is
  // not knowable from here, so reconcile against the authoritative row instead
  // of replaying it. Not thrown — the callers are fire-and-forget.
  const server = await fetchSessionRow(id)
  if (server) {
    console.warn(
      `[sessionSlice] persistSession ${id}: write failed (transport); reconciled local row from the server`,
    )
    adoptServerRow(id, server)
  } else {
    console.warn(
      `[sessionSlice] persistSession ${id}: write failed (transport) and the row could not be re-read; unable to verify local state`,
    )
  }
}

/**
 * DELETE a session, undoing the local removal if the backend refused it.
 *
 * The previous `.catch(() => {})` swallowed every failure: the row disappeared
 * locally while still living on the server, so "deleted" chats reappeared after
 * a reload. Either outcome must be visible — the row is restored so the UI
 * matches the backend, and the user is told.
 */
async function deleteSessionRow(
  id: string,
  removed: Session | null,
  index: number,
): Promise<void> {
  let reason = ''
  try {
    const res = await fetch(`${API_BASE}/sessions/${id}`, { method: 'DELETE' })
    if (res.ok) return
    reason = `HTTP ${res.status}`
  } catch (e) {
    reason = `transport error: ${e instanceof Error ? e.message : String(e)}`
  }
  console.warn(
    `[sessionSlice] delete session ${id} failed (${reason}); restoring the local row`,
  )

  if (removed) {
    useSessionStore.setState((state) => {
      if (state.list.some((s) => s.id === id)) return {}
      const next = [...state.list]
      const at = index >= 0 ? Math.min(index, next.length) : next.length
      next.splice(at, 0, removed)
      return { list: next }
    })
  }
  showToast('删除失败，会话已恢复', 'error')
}

interface SessionState {
  list: Session[]
  activeId: string | null
  loaded: boolean
  setList: (list: Session[]) => void
  setActive: (id: string) => void
  addSession: (s: Session) => void
  removeSession: (id: string) => void
  renameSession: (id: string, title: string) => void
  fetchSessions: () => Promise<void>
  persistSession: (id: string, title: string, model: string, workspace?: string) => Promise<void>
}

export const useSessionStore = create<SessionState>((set) => ({
  list: [],
  activeId: null,
  loaded: false,
  setList: (list) => set({ list, loaded: true }),
  setActive: (activeId) => set({ activeId }),
  addSession: (s) => set((state) => ({ list: [s, ...state.list] })),
  removeSession: (id) => {
    const isActive = useSessionStore.getState().activeId === id
    // Snapshot the row (and where it sat) so a refused DELETE can be undone
    // without reshuffling the rest of the list.
    const snapshot = useSessionStore.getState().list
    const snapshotIndex = snapshot.findIndex((s) => s.id === id)
    const removedRow = snapshotIndex >= 0 ? snapshot[snapshotIndex] : null
    if (isActive) {
      const chatState = useChatStore.getState()
      const { [id]: _, ...rest } = chatState.messagesBySession
      useChatStore.setState({
        messagesBySession: rest,
        messages: [],
        activeSessionId: null,
        streaming: false,
        streamingSessionId: null,
        pendingToolCalls: new Map(),
      })
    }
    set((state) => ({
      list: state.list.filter((s) => s.id !== id),
      activeId: state.activeId === id ? null : state.activeId,
    }))
    // Persist the delete to the backend so it survives a reload. A failure is
    // never swallowed — see deleteSessionRow (row restored + user told).
    void deleteSessionRow(id, removedRow, snapshotIndex)
  },
  renameSession: (id, title) => {
    const before = useSessionStore.getState().list.find((s) => s.id === id)
    if (!before) return
    const baseTitle = before.title
    // The version this rename is based on. Sent as the optimistic-lock guard so
    // the backend can refuse to apply a write built on a stale copy.
    const baseVersion = before.updatedAt
    // Optimistic local update — rolled back below if the write does not stick.
    set((state) => ({
      list: state.list.map((s) => (s.id === id ? { ...s, title } : s)),
    }))
    void persistRename(id, title, baseTitle, baseVersion, before.model, before.workspace || '')
  },

  fetchSessions: async () => {
    try {
      const res = await fetch(`${API_BASE}/sessions`)
      const data = await res.json()
      const sessions: Session[] = (data.sessions || []).map((s: Record<string, string>) => ({
        id: s.id,
        title: s.title,
        model: s.model,
        workspace: s.workspace || '',
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      }))
      set({ list: sessions, loaded: true })
    } catch {
      set({ loaded: true })
    }
  },

  persistSession: async (id, title, model, workspace = '') => {
    // Guarded write with explicit conflict handling — this is the model-switch
    // path, so ignoring a refusal here is what made the model selection revert.
    // Never throws; a backend hiccup must not break the create-new-session flow.
    await persistSessionRow(id, title, model, workspace)
  },
}))
