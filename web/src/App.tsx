import {
  Fragment,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ActivityIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronIcon,
  CopyIcon,
  FolderIcon,
  InfoIcon,
  KeyIcon,
  LayersIcon,
  MoonIcon,
  PanelIcon,
  PlusIcon,
  RawIcon,
  SettingsIcon,
  StopIcon,
  SunIcon,
  ThinkIcon,
  XIcon,
} from './icons'
import { AgentLogo, agentBrand } from './AgentLogo'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

interface Agent {
  name: string
  capabilities?: string[]
  check?: 'checking' | 'ok' | 'bad'
}

interface SessionSummary {
  id: string
  agent: string
  agents?: string[]
  workspace?: string
  state: 'idle' | 'running' | 'closed'
  created?: string
}

interface RoomEvent {
  seq: number
  session: string
  ts: string
  kind: string
  actor?: string
  turn?: string
  data?: JsonObject
}

interface LaneState {
  state: 'idle' | 'running' | 'error'
  since: number
}

interface OutputPart {
  kind: string
  text: string
  raw?: Json
}

interface TurnItem {
  type: 'turn'
  key: string
  seq: number
  turn: string
  agent: string
  state: 'running' | 'done' | 'failed' | 'cancelled'
  text: string
  thought: string
  activity: OutputPart[]
  answering: number
  startedAt: number
  error?: string
}

interface UserItem {
  type: 'user'
  key: string
  seq: number
  author: string
  text: string
}

interface NoticeItem {
  type: 'notice'
  key: string
  seq: number
  text: string
  tone?: 'error' | 'warn' | 'quiet'
}

type TimelineItem = TurnItem | UserItem | NoticeItem

interface ContextEntry {
  key: string
  kind: string
  pinned?: boolean
  version?: number
  value?: string
  by?: string
  items?: { text: string; by?: string }[]
}

interface PermissionOption {
  id: string
  name: string
  kind: string
}

interface Interaction {
  id: string
  agent: string
  title: string
  kind: string
  options: PermissionOption[]
  request: Json
}

interface AuthStatus {
  mode: string
  authed: boolean
  identity?: string
  author?: string
}

class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: Json) {
    super(message)
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  const text = await response.text()
  let body: Json = null
  try {
    body = text === '' ? null : JSON.parse(text) as Json
  } catch {
    body = text
  }
  if (!response.ok) {
    const message = isObject(body) && typeof body.error === 'string'
      ? body.error
      : response.statusText
    throw new ApiError(message, response.status, body)
  }
  return body as T
}

function isObject(value: Json | undefined): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function stringValue(value: Json | undefined): string {
  return typeof value === 'string' ? value : ''
}

function stringList(value: Json | undefined): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

const AGENT_COLORS = ['#748093', '#877d91', '#927f6c', '#6f8982', '#8a7478']

function agentColor(name: string, roomAgents: string[]): string {
  const index = roomAgents.indexOf(name)
  return AGENT_COLORS[(index < 0 ? 0 : index) % AGENT_COLORS.length]
}

function randomAuthor(): string {
  const stored = localStorage.getItem('oryxa.who')
  if (stored !== null && stored.trim() !== '') return stored
  const names = ['alice', 'bob', 'carol', 'dave']
  return names[Math.floor(Math.random() * names.length)]
}

function initialDark(): boolean {
  const saved = localStorage.getItem('oryxa.theme')
  if (saved === 'dark') return true
  return false
}

function initialWorkspace(): string {
  const requested = new URLSearchParams(window.location.search).get('workspace')?.trim()
  if (requested !== undefined && requested !== '') return requested
  return localStorage.getItem('oryxa.workspace')?.trim() ?? ''
}

function initialSession(): string | null {
  const stored = localStorage.getItem('oryxa.session')?.trim()
  return stored === undefined || stored === '' ? null : stored
}

function workspaceName(path: string): string {
  if (path === '') return 'All projects'
  const segments = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean)
  return segments.at(-1) ?? path
}

function workspaceChoices(sessions: SessionSummary[]): string[] {
  const paths = sessions.map((session) => session.workspace?.trim() ?? '').filter(Boolean)
  return [...new Set(paths)]
}

function AppMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`appMark${compact ? ' compact' : ''}`} aria-hidden="true">
      <span className="markLine markLineA" />
      <span className="markLine markLineB" />
      <span className="markNode markNodeNW" />
      <span className="markNode markNodeNE" />
      <span className="markNode markNodeSW" />
      <span className="markNode markNodeSE" />
      <span className="markCore" />
    </span>
  )
}

function IconButton({ label, children, ...props }: {
  label: string
  children: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className="iconButton" type="button" aria-label={label} title={label} {...props}>{children}</button>
}

function inlineText(text: string): ReactNode[] {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|https?:\/\/[^\s<]+)/g
  return text.split(pattern).filter(Boolean).map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={index}>{part.slice(1, -1)}</code>
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={index}>{part.slice(1, -1)}</em>
    }
    if (part.startsWith('http://') || part.startsWith('https://')) {
      return <a key={index} href={part} target="_blank" rel="noreferrer">{part}</a>
    }
    return <Fragment key={index}>{part}</Fragment>
  })
}

function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  const fence = /```([^\n]*)\n([\s\S]*?)```/g
  let cursor = 0
  let match: RegExpExecArray | null

  const pushProse = (source: string, key: string) => {
    const paragraphs = source.split(/\n{2,}/).filter((part) => part.trim() !== '')
    for (const [index, paragraph] of paragraphs.entries()) {
      const lines = paragraph.split('\n')
      const allList = lines.every((line) => /^\s*[-*]\s+/.test(line))
      if (allList) {
        blocks.push(<ul key={`${key}-ul-${index}`}>{lines.map((line, item) => <li key={item}>{inlineText(line.replace(/^\s*[-*]\s+/, ''))}</li>)}</ul>)
      } else {
        blocks.push(<p key={`${key}-p-${index}`}>{lines.map((line, lineIndex) => <Fragment key={lineIndex}>{inlineText(line)}{lineIndex < lines.length - 1 && <br />}</Fragment>)}</p>)
      }
    }
  }

  while ((match = fence.exec(text)) !== null) {
    pushProse(text.slice(cursor, match.index), `before-${match.index}`)
    blocks.push(
      <div className="codeBlock" key={`code-${match.index}`}>
        {match[1] !== '' && <div className="codeBanner">{match[1]}</div>}
        <pre><code>{match[2].replace(/\n$/, '')}</code></pre>
      </div>,
    )
    cursor = match.index + match[0].length
  }
  pushProse(text.slice(cursor), 'tail')
  return <div className="richText">{blocks}</div>
}

function UserMessage({ item }: { item: UserItem }) {
  return (
    <article className="userMessage flowItem">
      <div className="userMeta">{item.author}</div>
      <div className="userBubble">{item.text}</div>
    </article>
  )
}

function ActivityRow({ turn }: { turn: TurnItem }) {
  if (turn.activity.length === 0) return null
  const running = turn.state === 'running'
  return (
    <details className="activityRoot" data-state={running ? 'running' : turn.state}>
      <summary className="activityRow">
        <span className="activityLeading"><ActivityIcon size={16} /></span>
        <ChevronIcon className="activityChevron" size={14} />
        <span className="activityTitle">Agent activity</span>
        <span className="activitySeparator" />
        <span className="activitySummary">{turn.activity.length} opaque event{turn.activity.length === 1 ? '' : 's'}</span>
      </summary>
      <div className="activityBody">
        {turn.activity.map((part, index) => (
          <pre key={index}>{JSON.stringify(part.raw ?? part, null, 2)}</pre>
        ))}
      </div>
    </details>
  )
}

function ReasoningRow({ turn }: { turn: TurnItem }) {
  if (turn.thought === '') return null
  const summary = (turn.thought.trim().split('\n').filter(Boolean).at(-1) ?? 'Thinking').replace(/^\s*[-*]\s+/, '')
  return (
    <details className="activityRoot reasoningRoot" data-state={turn.state === 'running' ? 'running' : turn.state}>
      <summary className="activityRow">
        <span className="activityLeading"><ThinkIcon size={16} /></span>
        <ChevronIcon className="activityChevron" size={14} />
        <span className="activityTitle">Think</span>
        <span className="activitySeparator" />
        <span className="activitySummary" data-follow-end={turn.state === 'running' || undefined}>{inlineText(summary)}</span>
      </summary>
      <div className="reasoningBody"><RichText text={turn.thought} /></div>
    </details>
  )
}

function AgentTurn({ item, roomAgents, now }: { item: TurnItem; roomAgents: string[]; now: number }) {
  const elapsed = Math.max(0, Math.round((now - item.startedAt) / 1000))
  const color = agentColor(item.agent, roomAgents)
  const copy = () => { void navigator.clipboard?.writeText(item.text) }
  return (
    <article className="agentTurn flowItem" style={{ '--agent-color': color } as CSSProperties}>
      <div className="agentHeading">
        <span className="agentAvatar" data-brand={agentBrand(item.agent)}><AgentLogo name={item.agent} size={15} /></span>
        <span className="agentName">{item.agent}</span>
        {item.answering > 1 && <span className="agentContext">answering {item.answering} messages</span>}
      </div>
      <ReasoningRow turn={item} />
      <ActivityRow turn={item} />
      {item.text !== '' && <div className="assistantText"><RichText text={item.text} /></div>}
      {item.state === 'running' && item.text === '' && (
        <div className="turnStatus">Working<span className="turnStatusClock">{elapsed}s</span></div>
      )}
      {item.error !== undefined && <div className="turnError">{item.error}</div>}
      {item.state !== 'running' && item.text === '' && item.error === undefined && (
        <div className="emptyAnswer">No text response</div>
      )}
      {item.text !== '' && item.state !== 'running' && (
        <div className="messageActions">
          <button type="button" onClick={copy}><CopyIcon size={14} /> Copy</button>
        </div>
      )}
    </article>
  )
}

function Notice({ item }: { item: NoticeItem }) {
  return <div className="noticeRow flowItem" data-tone={item.tone ?? 'quiet'}><span />{item.text}</div>
}

function PermissionCard({ interaction, busy, onResolve }: {
  interaction: Interaction
  busy: boolean
  onResolve: (id: string, option?: string) => void
}) {
  return (
    <section className="permissionCard">
      <div className="permissionIcon"><KeyIcon size={17} /></div>
      <div className="permissionBody">
        <div className="permissionEyebrow">{interaction.agent} needs a decision</div>
        <div className="permissionTitle">{interaction.title}</div>
        <div className="permissionActions">
          {interaction.options.map((option) => (
            <button
              type="button"
              key={option.id}
              disabled={busy}
              data-kind={option.kind}
              onClick={() => onResolve(interaction.id, option.id)}
            >
              {option.name}
            </button>
          ))}
          <button type="button" disabled={busy} onClick={() => onResolve(interaction.id)}>Cancel</button>
        </div>
      </div>
    </section>
  )
}

function Composer({
  author,
  authorLocked,
  draft,
  running,
  disabled,
  interactions,
  interactionBusy,
  onAuthor,
  onDraft,
  onSend,
  onCancel,
  onResolve,
}: {
  author: string
  authorLocked: boolean
  draft: string
  running: boolean
  disabled: boolean
  interactions: Interaction[]
  interactionBusy: string | null
  onAuthor: (value: string) => void
  onDraft: (value: string) => void
  onSend: () => void
  onCancel: () => void
  onResolve: (id: string, option?: string) => void
}) {
  const textarea = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const element = textarea.current
    if (element === null) return
    element.style.height = '0px'
    element.style.height = `${String(Math.min(element.scrollHeight, 336))}px`
  }, [draft])

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      onSend()
    }
  }

  return (
    <div className="composerStack">
      {interactions.map((interaction) => (
        <PermissionCard
          key={interaction.id}
          interaction={interaction}
          busy={interactionBusy === interaction.id}
          onResolve={onResolve}
        />
      ))}
      <div className="composerRoot">
        <div className="composerCard">
          <textarea
            ref={textarea}
            value={draft}
            disabled={disabled}
            rows={1}
            placeholder="Say something to the room…"
            aria-label="Message"
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="composerRow">
            <div className="composerTools">
              <label className="authorChip" title={authorLocked ? 'Set by your organisation’s sign-in' : 'Your name in this room'}>
                <span className="authorDot" />
                <input
                  value={author}
                  readOnly={authorLocked}
                  aria-label="Your name"
                  onChange={(event) => onAuthor(event.target.value)}
                />
              </label>
              <span className="composerHint">Shift + Enter for a new line</span>
            </div>
            <div className="composerTrailing">
              {running && (
                <button className="stopButton" type="button" onClick={onCancel} aria-label="Stop all running agents" title="Stop all running agents">
                  <StopIcon size={16} />
                </button>
              )}
              <button className="sendButton" type="button" disabled={disabled || draft.trim() === ''} onClick={onSend} aria-label="Send message">
                <ArrowUpIcon size={18} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function EmptyRoom({ workspace, onCreate }: { workspace: string; onCreate: () => void }) {
  return (
    <div className="emptyRoom">
      <div className="heroGlow" />
      <AppMark />
      <h1>Bring every agent into the room.</h1>
      <p>Select one or more agents, then open a room. Everyone sees the same conversation as it unfolds.</p>
      <button className="heroCreate" type="button" onClick={onCreate}><PlusIcon size={17} /> Create multiplayer room</button>
      <div className="heroWorkspace"><FolderIcon size={14} /><span>{workspace === '' ? 'Server workspace' : workspaceName(workspace)}</span>{workspace !== '' && <small>{workspace}</small>}</div>
      <div className="emptySteps"><span>1</span> Select agents <i /> <span>2</span> New room <i /> <span>3</span> Start talking</div>
    </div>
  )
}

function ProjectSwitcher({ collapsed, workspace, workspaces, pickerBusy, pickerError, onSelect, onBrowse }: {
  collapsed: boolean
  workspace: string
  workspaces: string[]
  pickerBusy: boolean
  pickerError: string
  onSelect: (workspace: string) => void
  onBrowse: () => Promise<string | null>
}) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const root = useRef<HTMLDivElement | null>(null)
  const options = workspace !== '' && !workspaces.includes(workspace) ? [workspace, ...workspaces] : workspaces

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const pick = (path: string) => {
    onSelect(path)
    setOpen(false)
    setCustom('')
  }

  return (
    <div className="projectSwitcher" ref={root}>
      <button
        className="projectTrigger"
        type="button"
        aria-label={`Project: ${workspaceName(workspace)}`}
        aria-expanded={open}
        title={collapsed ? workspaceName(workspace) : workspace || 'Show rooms from every project'}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="projectGlyph">{workspace === '' ? <LayersIcon size={16} /> : <FolderIcon size={16} />}</span>
        {!collapsed && <span className="projectTriggerText"><small>Project</small><strong>{workspaceName(workspace)}</strong></span>}
        {!collapsed && <ChevronIcon className="projectChevron" size={14} />}
      </button>
      {open && (
        <div className="projectMenu" role="dialog" aria-label="Choose a project">
          <div className="projectMenuHead"><span>Projects</span><small>Rooms stay in their original workspace</small></div>
          <button className="projectOption" data-selected={workspace === '' || undefined} type="button" onClick={() => pick('')}>
            <span className="projectOptionIcon"><LayersIcon size={15} /></span>
            <span><strong>All projects</strong><small>Show every room</small></span>
            {workspace === '' && <CheckIcon size={14} />}
          </button>
          <div className="projectOptions">
            {options.map((path) => (
              <button className="projectOption" data-selected={workspace === path || undefined} type="button" key={path} onClick={() => pick(path)}>
                <span className="projectOptionIcon"><FolderIcon size={15} /></span>
                <span><strong>{workspaceName(path)}</strong><small>{path}</small></span>
                {workspace === path && <CheckIcon size={14} />}
              </button>
            ))}
          </div>
          <button
            className="nativeProjectPicker"
            type="button"
            disabled={pickerBusy}
            onClick={() => { void onBrowse().then((path) => { if (path !== null) pick(path) }) }}
          >
            <span><FolderIcon size={15} /></span>{pickerBusy ? 'Opening folder picker…' : 'Choose folder…'}
          </button>
          {pickerError !== '' && <div className="pickerError" role="alert">{pickerError}</div>}
          <form className="customProject" onSubmit={(event) => { event.preventDefault(); if (custom.trim() !== '') pick(custom.trim()) }}>
            <label htmlFor="custom-workspace">Or enter a server path</label>
            <div><input id="custom-workspace" value={custom} placeholder="/path/to/project" onChange={(event) => setCustom(event.target.value)} /><button type="submit" disabled={custom.trim() === ''}>Use</button></div>
          </form>
        </div>
      )}
    </div>
  )
}

function Sidebar({
  collapsed,
  agents,
  sessions,
  workspace,
  workspaces,
  pickerBusy,
  pickerError,
  selectedAgents,
  selectedSession,
  connected,
  dark,
  onCollapse,
  onToggleTheme,
  onToggleAgent,
  onSelectWorkspace,
  onBrowseWorkspace,
  onOpen,
  onCreate,
  onOpenDetails,
}: {
  collapsed: boolean
  agents: Agent[]
  sessions: SessionSummary[]
  workspace: string
  workspaces: string[]
  pickerBusy: boolean
  pickerError: string
  selectedAgents: Set<string>
  selectedSession: string | null
  connected: boolean
  dark: boolean
  onCollapse: () => void
  onToggleTheme: () => void
  onToggleAgent: (name: string) => void
  onSelectWorkspace: (workspace: string) => void
  onBrowseWorkspace: () => Promise<string | null>
  onOpen: (id: string) => void
  onCreate: () => void
  onOpenDetails: () => void
}) {
  return (
    <aside className={`sidebar${collapsed ? ' collapsed' : ''}`}>
      <div className="brandRow">
        {!collapsed && <button className="brand" type="button" onClick={onCreate}><span className="brandIdentity"><AppMark compact /><span>Oryxa</span></span></button>}
        <IconButton label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={onCollapse}>
          {collapsed ? <AppMark compact /> : <PanelIcon size={17} />}
        </IconButton>
      </div>

      <ProjectSwitcher collapsed={collapsed} workspace={workspace} workspaces={workspaces} pickerBusy={pickerBusy} pickerError={pickerError} onSelect={onSelectWorkspace} onBrowse={onBrowseWorkspace} />

      <button className="newRoom" type="button" aria-label={selectedAgents.size > 1 ? `New room with ${selectedAgents.size} agents` : 'New room'} onClick={onCreate}>
        <PlusIcon size={17} />{!collapsed && <span>{selectedAgents.size > 1 ? `Room with ${selectedAgents.size} agents` : 'New room'}</span>}
      </button>

      <div className="sidebarScroll">
        {!collapsed && <div className="sectionLabel">Agents</div>}
        <div className="sidebarList agentList">
          {agents.length === 0 && !collapsed && <div className="sidebarEmpty">No connectors loaded</div>}
          {agents.map((agent) => {
            const selected = selectedAgents.has(agent.name)
            return (
              <button
                className="sidebarItem"
                data-selected={selected || undefined}
                type="button"
                key={agent.name}
                aria-label={agent.name}
                title={collapsed ? agent.name : undefined}
                aria-pressed={selected}
                onClick={() => onToggleAgent(agent.name)}
              >
                <span className="agentGlyph" data-brand={agentBrand(agent.name)}><AgentLogo name={agent.name} size={16} /></span>
                {!collapsed && <><span className="itemLabel">{agent.name}</span><span className={`health ${agent.check ?? 'unknown'}`} />{selected && <CheckIcon size={14} />}</>}
              </button>
            )
          })}
        </div>

        {!collapsed && <div className="sectionLabel sessionsLabel">Rooms</div>}
        <div className="sidebarList">
          {sessions.length === 0 && !collapsed && <div className="sidebarEmpty">No rooms yet</div>}
          {sessions.map((session) => (
            <button
              className="sidebarItem roomItem"
              data-selected={selectedSession === session.id || undefined}
              type="button"
              key={session.id}
              aria-label={`Room ${session.id}`}
              title={collapsed ? session.id : undefined}
              onClick={() => onOpen(session.id)}
            >
              <span className="roomGlyph"><span className={`stateDot ${session.state}`} /></span>
              {!collapsed && <><span className="itemLabel"><strong>{session.id.slice(0, 8)}</strong><small>{session.agents?.join(' · ') ?? session.agent}</small></span><span className="roomState">{session.state}</span></>}
            </button>
          ))}
        </div>
      </div>

      <div className="sidebarFooter">
        <IconButton label={dark ? 'Use light theme' : 'Use dark theme'} onClick={onToggleTheme}>{dark ? <SunIcon size={17} /> : <MoonIcon size={17} />}</IconButton>
        {!collapsed && <div className="connectionState"><span className={`stateDot ${connected ? 'idle' : 'closed'}`} />{connected ? 'Connected' : 'Reconnecting'}</div>}
        <IconButton label="Room details" onClick={onOpenDetails}><SettingsIcon size={17} /></IconButton>
      </div>
    </aside>
  )
}

function DetailsPanel({
  tab,
  context,
  raw,
  debug,
  onTab,
  onClose,
}: {
  tab: 'context' | 'raw' | 'debug'
  context: ContextEntry[]
  raw: { seq: number; agent: string; kind: string; value: Json }[]
  debug: { seq: number; agent?: string; text: string; tone?: string }[]
  onTab: (tab: 'context' | 'raw' | 'debug') => void
  onClose: () => void
}) {
  return (
    <aside className="detailsPanel">
      <header className="detailsHeader">
        <div className="detailsTabs">
          {(['context', 'raw', 'debug'] as const).map((name) => <button type="button" key={name} data-active={tab === name || undefined} onClick={() => onTab(name)}>{name}</button>)}
        </div>
        <IconButton label="Close details" onClick={onClose}><XIcon size={16} /></IconButton>
      </header>
      <div className="detailsBody">
        {tab === 'context' && (
          <div className="contextList">
            {context.length === 0 && <div className="detailsEmpty"><InfoIcon />The room has no shared context yet.</div>}
            {context.map((entry) => (
              <section className="contextCard" data-pinned={entry.pinned || undefined} key={entry.key}>
                <div className="contextHead"><strong>{entry.key}</strong><span>{entry.kind}</span>{entry.pinned && <span className="pinned">pinned</span>}<span>v{entry.version ?? 0}</span></div>
                {entry.kind === 'value'
                  ? <><div className="contextValue">{entry.value}</div><small>by {entry.by ?? '?'}</small></>
                  : entry.items?.map((item, index) => <div className="contextItem" key={index}>{item.text}<small>{item.by ?? '?'}</small></div>)}
              </section>
            ))}
          </div>
        )}
        {tab === 'raw' && (
          <div className="rawList">
            {raw.length === 0 && <div className="detailsEmpty"><RawIcon />Opaque agent events appear here.</div>}
            {raw.map((item) => <pre key={`${item.seq}-${item.agent}`}><span>{item.agent} · {item.kind}</span>{JSON.stringify(item.value, null, 2)}</pre>)}
          </div>
        )}
        {tab === 'debug' && (
          <div className="debugList">
            {debug.length === 0 && <div className="detailsEmpty"><InfoIcon />Wake and context diagnostics appear here.</div>}
            {debug.map((item) => <div key={item.seq} data-tone={item.tone}><strong>{item.agent}</strong>{item.agent !== undefined && ' · '}{item.text}</div>)}
          </div>
        )}
      </div>
    </aside>
  )
}

function NewRoomModal({
  agents,
  selectedAgents,
  workspace,
  workspaces,
  pickerBusy,
  pickerError,
  busy,
  error,
  onToggleAgent,
  onWorkspace,
  onBrowseWorkspace,
  onClose,
  onCreate,
}: {
  agents: Agent[]
  selectedAgents: Set<string>
  workspace: string
  workspaces: string[]
  pickerBusy: boolean
  pickerError: string
  busy: boolean
  error: string
  onToggleAgent: (name: string) => void
  onWorkspace: (workspace: string) => void
  onBrowseWorkspace: () => Promise<string | null>
  onClose: () => void
  onCreate: () => void
}) {
  const [custom, setCustom] = useState(workspace)
  const [customMode, setCustomMode] = useState(workspace !== '' && !workspaces.includes(workspace))
  const knownWorkspace = workspace === '' || workspaces.includes(workspace)

  useEffect(() => {
    setCustom(workspace)
    setCustomMode(workspace !== '' && !workspaces.includes(workspace))
  }, [workspace, workspaces])

  return (
    <div className="modalBackdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <section className="createRoomCard" role="dialog" aria-modal="true" aria-labelledby="create-room-title">
        <header className="createRoomHead">
          <div className="createRoomIcon"><LayersIcon size={19} /></div>
          <div><small>Multiplayer</small><h2 id="create-room-title">New room</h2></div>
          <IconButton label="Close" disabled={busy} onClick={onClose}><XIcon size={17} /></IconButton>
        </header>

        <div className="createRoomBody">
          <section className="createSection">
            <div className="createLabel"><span>Agents</span><small>{selectedAgents.size} selected</small></div>
            <div className="createAgentGrid">
              {agents.map((agent) => {
                const selected = selectedAgents.has(agent.name)
                return (
                  <button className="createAgent" data-selected={selected || undefined} type="button" key={agent.name} aria-pressed={selected} onClick={() => onToggleAgent(agent.name)}>
                    <span className="agentGlyph" data-brand={agentBrand(agent.name)}><AgentLogo name={agent.name} size={17} /></span>
                    <span><strong>{agent.name}</strong><small>{agent.check === 'ok' ? 'Ready' : agent.check === 'bad' ? 'Unavailable' : agent.check === 'checking' ? 'Checking…' : 'Connector'}</small></span>
                    <span className="agentCheck">{selected && <CheckIcon size={14} />}</span>
                  </button>
                )
              })}
              {agents.length === 0 && <div className="createEmpty">No connectors are loaded on this server.</div>}
            </div>
          </section>

          <section className="createSection">
            <div className="createLabel"><span>Project workspace</span><small>Fixed for this room</small></div>
            <div className="workspaceControlRow">
              <div className="workspaceField">
                <span><FolderIcon size={17} /></span>
                <select
                  aria-label="Project workspace"
                  value={customMode || !knownWorkspace ? '__custom__' : workspace}
                  onChange={(event) => {
                    if (event.target.value === '__custom__') {
                      setCustomMode(true)
                      onWorkspace(custom.trim())
                      return
                    }
                    setCustomMode(false)
                    onWorkspace(event.target.value)
                    setCustom(event.target.value)
                  }}
                >
                  <option value="">Server workspace</option>
                  {workspaces.map((path) => <option value={path} key={path}>{workspaceName(path)} — {path}</option>)}
                  <option value="__custom__">Custom server path…</option>
                </select>
                <ChevronIcon className="workspaceSelectChevron" size={14} />
              </div>
              <button
                className="nativeWorkspaceButton"
                type="button"
                disabled={pickerBusy}
                onClick={() => {
                  void onBrowseWorkspace().then((path) => {
                    if (path === null) return
                    setCustom(path)
                    setCustomMode(true)
                    onWorkspace(path)
                  })
                }}
              >
                <FolderIcon size={15} />{pickerBusy ? 'Opening…' : 'Choose…'}
              </button>
            </div>
            {(customMode || !knownWorkspace) && (
              <div className="customWorkspaceField" data-visible>
                <input
                  autoFocus
                  value={custom}
                  placeholder="/path/to/project"
                  aria-label="Custom server workspace path"
                  onChange={(event) => { setCustom(event.target.value); onWorkspace(event.target.value.trim()) }}
                />
              </div>
            )}
            <p className="workspaceNote">This path is resolved on the Oryxa server. Coding agents can work inside it, so choose a checkout you trust.</p>
            {pickerError !== '' && <div className="pickerError modalPickerError" role="alert">{pickerError}</div>}
          </section>
          {error !== '' && <div className="createError" role="alert">{error}</div>}
        </div>

        <footer className="createRoomFooter">
          <div className="createSummary"><span>{selectedAgents.size} agent{selectedAgents.size === 1 ? '' : 's'}</span><i /> <span>{workspace === '' ? 'server workspace' : workspaceName(workspace)}</span></div>
          <div className="modalActions"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="primaryAction" type="button" disabled={busy || selectedAgents.size === 0} onClick={onCreate}>{busy ? 'Opening…' : 'Open room'}</button></div>
        </footer>
      </section>
    </div>
  )
}

function Login({ error, onLogin }: { error: string; onLogin: (token: string) => void }) {
  const [token, setToken] = useState('')
  return (
    <div className="modalBackdrop">
      <form className="loginCard" onSubmit={(event) => { event.preventDefault(); onLogin(token) }}>
        <AppMark />
        <h2>Sign in to Oryxa</h2>
        <p>This server requires its shared access token.</p>
        <input autoFocus type="password" value={token} placeholder="Server token" autoComplete="current-password" onChange={(event) => setToken(event.target.value)} />
        <button type="submit" disabled={token.trim() === ''}>Continue</button>
        <div className="formError">{error}</div>
      </form>
    </div>
  )
}

function SecretModal({ secret, onDone }: { secret: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  const copy = () => { void navigator.clipboard?.writeText(secret); setCopied(true) }
  return (
    <div className="modalBackdrop">
      <section className="secretCard">
        <div className="secretIcon"><KeyIcon /></div>
        <h2>Save this room secret</h2>
        <p>It is shown once. Anyone joining from another tab or client needs it.</p>
        <code>{secret}</code>
        <div className="modalActions"><button type="button" onClick={copy}>{copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}{copied ? 'Copied' : 'Copy secret'}</button><button className="primaryAction" type="button" onClick={onDone}>Done</button></div>
      </section>
    </div>
  )
}

export function App() {
  const [dark, setDark] = useState(initialDark)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(() => window.innerWidth > 1180)
  const [detailsTab, setDetailsTab] = useState<'context' | 'raw' | 'debug'>('context')
  const [agents, setAgents] = useState<Agent[]>([])
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [selectedAgents, setSelectedAgents] = useState<Set<string>>(new Set())
  const [selectedWorkspace, setSelectedWorkspace] = useState(initialWorkspace)
  const [selectedSession, setSelectedSession] = useState<string | null>(initialSession)
  const [room, setRoom] = useState<SessionSummary | null>(null)
  const [timeline, setTimeline] = useState<TimelineItem[]>([])
  const [lanes, setLanes] = useState<Record<string, LaneState>>({})
  const [context, setContext] = useState<ContextEntry[]>([])
  const [interactions, setInteractions] = useState<Interaction[]>([])
  const [interactionBusy, setInteractionBusy] = useState<string | null>(null)
  const [raw, setRaw] = useState<{ seq: number; agent: string; kind: string; value: Json }[]>([])
  const [debug, setDebug] = useState<{ seq: number; agent?: string; text: string; tone?: string }[]>([])
  const [author, setAuthor] = useState(randomAuthor)
  const [authorLocked, setAuthorLocked] = useState(false)
  const [draft, setDraft] = useState('')
  const [connected, setConnected] = useState(false)
  const [needsLogin, setNeedsLogin] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [secret, setSecret] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [pickerBusy, setPickerBusy] = useState(false)
  const [pickerError, setPickerError] = useState('')
  const [now, setNow] = useState(Date.now())
  const eventSource = useRef<EventSource | null>(null)
  const lastSeq = useRef(0)
  const roomAgentsRef = useRef<string[]>([])
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    document.body.toggleAttribute('data-ds-dark-theme', dark)
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [dark])

  useEffect(() => {
    if (selectedSession === null) localStorage.removeItem('oryxa.session')
    else localStorage.setItem('oryxa.session', selectedSession)
  }, [selectedSession])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const running = useMemo(() => Object.values(lanes).some((lane) => lane.state === 'running'), [lanes])
  const roomAgents = room?.agents ?? (room?.agent === undefined ? [] : [room.agent])
  const workspaces = useMemo(() => workspaceChoices(sessions), [sessions])
  const visibleSessions = useMemo(
    () => selectedWorkspace === '' ? sessions : sessions.filter((session) => session.workspace === selectedWorkspace),
    [selectedWorkspace, sessions],
  )
  roomAgentsRef.current = roomAgents

  const refreshLists = useCallback(async () => {
    try {
      const [agentResult, sessionResult] = await Promise.all([
        api<{ agents: Agent[] }>('/v1/agents'),
        api<{ sessions: SessionSummary[] }>('/v1/sessions'),
      ])
      setAgents((current) => {
        const checks = new Map(current.map((agent) => [agent.name, agent.check]))
        return (agentResult.agents ?? []).map((agent) => ({ ...agent, check: checks.get(agent.name) }))
      })
      setSessions(sessionResult.sessions ?? [])
      setConnected(true)
    } catch {
      setConnected(false)
    }
  }, [])

  const refreshContext = useCallback(async (id: string) => {
    try {
      const result = await api<{ context: ContextEntry[] }>(`/v1/sessions/${id}/context`)
      setContext(result.context ?? [])
    } catch { /* Transcript remains primary if context is temporarily unavailable. */ }
  }, [])

  const refreshInteractions = useCallback(async (id: string) => {
    try {
      const result = await api<{ interactions: Interaction[] }>(`/v1/sessions/${id}/interactions`)
      setInteractions(result.interactions ?? [])
    } catch { /* A reconnect event will retry. */ }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const status = await api<AuthStatus>('/v1/auth/status')
        if (status.mode === 'token' && !status.authed) {
          setNeedsLogin(true)
          return
        }
        if (status.identity === 'trusted' && status.author !== undefined) {
          setAuthor(status.author)
          setAuthorLocked(true)
        }
        await refreshLists()
      } catch {
        setConnected(false)
      }
    })()
    const timer = window.setInterval(() => { void refreshLists() }, 3000)
    return () => window.clearInterval(timer)
  }, [refreshLists])

  const addNotice = useCallback((event: RoomEvent, text: string, tone?: NoticeItem['tone']) => {
    setTimeline((items) => [...items, { type: 'notice', key: `event-${event.seq}`, seq: event.seq, text, tone }])
  }, [])

  const onRoomEvent = useCallback((event: RoomEvent) => {
    if (event.seq <= lastSeq.current) return
    lastSeq.current = event.seq
    const data = event.data ?? {}
    const actor = stringValue(data.agent) || event.actor || 'agent'
    const turnId = event.turn ?? `event-${event.seq}`

    switch (event.kind) {
      case 'session.created':
        break
      case 'input.submitted': {
        setTimeline((items) => [...items, {
          type: 'user', key: `event-${event.seq}`, seq: event.seq,
          author: event.actor || 'someone', text: stringValue(data.text),
        }])
        const wake = stringList(data.wake)
        const why = stringValue(data.why)
        if (why !== '') {
          setDebug((items) => [...items, {
            seq: event.seq,
            text: wake.length === 0 ? `Wake · nobody · ${why}` : `Wake · ${wake.join(', ')} · ${why}`,
            tone: wake.length < roomAgentsRef.current.length ? 'warn' : undefined,
          }])
          if (wake.length < roomAgentsRef.current.length) {
            addNotice(event, wake.length === 0 ? `No agent was woken · ${why}` : `Only ${wake.join(', ')} will answer · ${why}`, 'quiet')
          }
        }
        break
      }
      case 'input.withdrawn':
        addNotice(event, 'Queued input withdrawn')
        break
      case 'turn.started': {
        setLanes((current) => ({ ...current, [actor]: { state: 'running', since: Date.now() } }))
        const answering = Array.isArray(data.inputs) ? data.inputs.length : 1
        setTimeline((items) => [...items, {
          type: 'turn', key: `turn-${turnId}`, seq: event.seq, turn: turnId, agent: actor,
          state: 'running', text: '', thought: '', activity: [], answering,
          startedAt: Date.now(),
        }])
        if (isObject(data.context)) {
          const reads = stringList(data.context.reads)
          const chars = typeof data.context.chars === 'number' ? data.context.chars : 0
          const version = typeof data.context.version === 'number' ? data.context.version : 0
          setDebug((items) => [...items, { seq: event.seq, agent: actor, text: `Context v${version} · ${reads.length === 0 ? 'reads nothing' : `reads ${reads.join(', ')}`} · ${chars} chars` }])
        }
        break
      }
      case 'output.part': {
        const kind = stringValue(data.kind) || 'activity'
        const text = stringValue(data.text)
        const rawValue = data.raw ?? data
        setRaw((items) => [...items, { seq: event.seq, agent: actor, kind, value: rawValue }])
        setTimeline((items) => items.map((item) => {
          if (item.type !== 'turn' || item.turn !== turnId) return item
          if (kind === 'text') return { ...item, text: item.text + text }
          if (kind === 'thought') return { ...item, thought: item.thought + text }
          if (kind === 'error') return { ...item, error: text || 'Agent output error' }
          return { ...item, activity: [...item.activity, { kind, text, raw: rawValue }] }
        }))
        break
      }
      case 'turn.finished':
        setLanes((current) => ({ ...current, [actor]: { state: 'idle', since: Date.now() } }))
        setTimeline((items) => items.map((item) => item.type === 'turn' && item.turn === turnId ? { ...item, state: 'done' } : item))
        break
      case 'turn.failed': {
        const error = stringValue(data.error) || 'Turn failed'
        setLanes((current) => ({ ...current, [actor]: { state: 'error', since: Date.now() } }))
        setTimeline((items) => items.map((item) => item.type === 'turn' && item.turn === turnId ? { ...item, state: 'failed', error } : item))
        break
      }
      case 'turn.cancelled':
        setLanes((current) => ({ ...current, [actor]: { state: 'idle', since: Date.now() } }))
        setTimeline((items) => items.map((item) => item.type === 'turn' && item.turn === turnId ? { ...item, state: 'cancelled', error: 'Cancelled' } : item))
        break
      case 'turn.empty':
        setDebug((items) => [...items, { seq: event.seq, agent: actor, text: `Empty · ${stringValue(data.reason) || 'no text'}`, tone: 'warn' }])
        break
      case 'attention.requested': {
        const agents = stringList(data.agents)
        const alongside = agents.length > 0 ? ` while ${agents.join(', ')} continue` : ''
        addNotice(event, `${actor} requested you${alongside}`, 'warn')
        break
      }
      case 'reaction.rejected':
        addNotice(event, `${actor} handoff stopped: ${stringValue(data.error)}`, 'error')
        break
      case 'context.rejected':
        addNotice(event, `${actor} could not write “${stringValue(data.key)}”: ${stringValue(data.error)}`, 'error')
        break
      case 'context.appended':
      case 'context.set':
      case 'context.pinned':
      case 'context.unpinned':
        if (selectedSession !== null) void refreshContext(selectedSession)
        break
      case 'interaction.requested':
      case 'interaction.resolution_requested':
      case 'interaction.resolved':
      case 'interaction.cancel_requested':
        if (selectedSession !== null) void refreshInteractions(selectedSession)
        break
      case 'session.closed':
        addNotice(event, 'Room closed')
        break
      default:
        break
    }
  }, [addNotice, refreshContext, refreshInteractions, selectedSession])

  useEffect(() => {
    if (selectedSession === null) return
    let cancelled = false
    lastSeq.current = 0
    setTimeline([])
    setRaw([])
    setDebug([])
    setContext([])
    setInteractions([])
    setDraft('')

    void (async () => {
      try {
        const view = await api<SessionSummary>(`/v1/sessions/${selectedSession}`)
        if (cancelled) return
        setRoom(view)
        if (view.workspace !== undefined && view.workspace !== '') {
          setSelectedWorkspace(view.workspace)
          localStorage.setItem('oryxa.workspace', view.workspace)
        }
        const names = view.agents ?? [view.agent]
        roomAgentsRef.current = names
        setLanes(Object.fromEntries(names.map((name) => [name, { state: 'idle', since: Date.now() } satisfies LaneState])))
        await Promise.all([refreshContext(selectedSession), refreshInteractions(selectedSession)])
        if (cancelled) return
        const source = new EventSource(`/v1/sessions/${selectedSession}/stream?since=0`)
        eventSource.current = source
        source.onopen = () => setConnected(true)
        source.onmessage = (message) => {
          try { onRoomEvent(JSON.parse(message.data) as RoomEvent) } catch { /* Ignore malformed browser frames. */ }
        }
        source.onerror = () => setConnected(false)
      } catch {
        if (!cancelled) setRoom(null)
      }
    })()

    return () => {
      cancelled = true
      eventSource.current?.close()
      eventSource.current = null
    }
  }, [onRoomEvent, refreshContext, refreshInteractions, selectedSession])

  useEffect(() => {
    const element = scrollRef.current
    if (element === null) return
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    if (distance < 260) element.scrollTop = element.scrollHeight
  }, [timeline, interactions])

  const toggleTheme = () => {
    setDark((value) => {
      localStorage.setItem('oryxa.theme', value ? 'light' : 'dark')
      return !value
    })
  }

  const toggleAgent = (name: string) => {
    setSelectedAgents((current) => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
    setAgents((current) => current.map((agent) => agent.name === name ? { ...agent, check: 'checking' } : agent))
    void api<{ ok: boolean }>(`/v1/agents/${encodeURIComponent(name)}/check`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ probe: 'ping from the oryxa viewer' }),
    }).then((result) => {
      setAgents((current) => current.map((agent) => agent.name === name ? { ...agent, check: result.ok ? 'ok' : 'bad' } : agent))
    }).catch(() => {
      setAgents((current) => current.map((agent) => agent.name === name ? { ...agent, check: 'bad' } : agent))
    })
  }

  const setWorkspace = (workspace: string) => {
    setSelectedWorkspace(workspace)
    if (workspace === '') localStorage.removeItem('oryxa.workspace')
    else localStorage.setItem('oryxa.workspace', workspace)
  }

  const navigateWorkspace = (workspace: string) => {
    setWorkspace(workspace)
    setSelectedSession(null)
    setRoom(null)
  }

  const browseWorkspace = async (): Promise<string | null> => {
    if (pickerBusy) return null
    setPickerBusy(true)
    setPickerError('')
    try {
      const result = await api<{ path: string | null }>('/v1/workspaces/pick', {
        method: 'POST', headers: { 'X-Oryxa-UI': 'native-picker' },
      })
      return result.path
    } catch (error) {
      setPickerError(error instanceof Error ? error.message : 'The native folder picker is unavailable.')
      return null
    } finally {
      setPickerBusy(false)
    }
  }

  const openRoom = async (id: string) => {
    try {
      await api(`/v1/sessions/${id}`)
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) return
      const value = window.prompt(`Secret for ${id}:\n\nIt was shown once when the room was opened.`)
      if (value === null || value.trim() === '') return
      try {
        await api(`/v1/sessions/${id}/join`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ secret: value.trim() }),
        })
      } catch { return }
    }
    const summary = sessions.find((session) => session.id === id)
    if (summary?.workspace !== undefined && summary.workspace !== '') setWorkspace(summary.workspace)
    setSelectedSession(id)
  }

  const createRoom = async () => {
    if (selectedAgents.size === 0) return
    setCreating(true)
    setCreateError('')
    try {
      const result = await api<{ id: string; secret?: string; workspace?: string }>('/v1/sessions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agents: [...selectedAgents], workspace: selectedWorkspace }),
      })
      await refreshLists()
      if (result.workspace !== undefined && result.workspace !== '') setWorkspace(result.workspace)
      setSelectedSession(result.id)
      setCreateOpen(false)
      if (result.secret !== undefined) setSecret(result.secret)
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Could not open the room.')
    } finally {
      setCreating(false)
    }
  }

  const changeAuthor = (value: string) => {
    setAuthor(value)
    localStorage.setItem('oryxa.who', value)
  }

  const send = async () => {
    const text = draft.trim()
    if (text === '' || selectedSession === null) return
    setDraft('')
    localStorage.setItem('oryxa.who', author)
    try {
      await api(`/v1/sessions/${selectedSession}/input`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, author: author.trim() || 'anonymous' }),
      })
    } catch (error) {
      setDraft(text)
      setTimeline((items) => [...items, { type: 'notice', key: `send-${Date.now()}`, seq: Number.MAX_SAFE_INTEGER, text: `Could not send: ${error instanceof Error ? error.message : 'unknown error'}`, tone: 'error' }])
    }
  }

  const cancel = async () => {
    if (selectedSession === null) return
    const query = new URLSearchParams({ author: author.trim() || 'anonymous' })
    try { await api(`/v1/sessions/${selectedSession}/cancel?${query.toString()}`, { method: 'POST' }) } catch { /* The event stream carries any turn failure. */ }
  }

  const resolveInteraction = async (id: string, option?: string) => {
    if (selectedSession === null) return
    setInteractionBusy(id)
    try {
      await api(`/v1/sessions/${selectedSession}/interactions/${id}/resolve`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(option === undefined
          ? { author: author.trim() || 'anonymous', cancel: true }
          : { author: author.trim() || 'anonymous', option_id: option }),
      })
      await refreshInteractions(selectedSession)
    } finally {
      setInteractionBusy(null)
    }
  }

  const login = async (token: string) => {
    setLoginError('')
    try {
      await api('/v1/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
      })
      setNeedsLogin(false)
      await refreshLists()
    } catch (error) {
      setLoginError(error instanceof ApiError && error.status === 401 ? 'That token was not accepted.' : 'Sign-in failed.')
    }
  }

  const openDetails = (tab: 'context' | 'raw' | 'debug') => {
    setDetailsTab(tab)
    setDetailsOpen(true)
  }

  return (
    <div className={`appShell${sidebarCollapsed ? ' sidebarCollapsed' : ''}${detailsOpen && selectedSession !== null ? '' : ' detailsCollapsed'}`}>
      <Sidebar
        collapsed={sidebarCollapsed}
        agents={agents}
        sessions={visibleSessions}
        workspace={selectedWorkspace}
        workspaces={workspaces}
        pickerBusy={pickerBusy}
        pickerError={pickerError}
        selectedAgents={selectedAgents}
        selectedSession={selectedSession}
        connected={connected}
        dark={dark}
        onCollapse={() => setSidebarCollapsed((value) => !value)}
        onToggleTheme={toggleTheme}
        onToggleAgent={toggleAgent}
        onSelectWorkspace={navigateWorkspace}
        onBrowseWorkspace={browseWorkspace}
        onOpen={(id) => { void openRoom(id) }}
        onCreate={() => { setCreateError(''); setPickerError(''); setCreateOpen(true) }}
        onOpenDetails={() => openDetails('context')}
      />

      <main className="conversationRoot" data-phase={selectedSession === null ? 'hero' : 'active'}>
        {selectedSession !== null && room !== null && (
          <header className="roomHeader">
            <div className="roomTitle">
              <span className="roomCrumb">{workspaceName(room.workspace ?? '')}</span><span className="crumbSep">/</span><strong>{room.id.slice(0, 10)}</strong>
              <span className={`roomStatus ${running ? 'running' : room.state}`}>{running ? 'running' : room.state}</span>
            </div>
            <div className="roomActions">
              <div className="laneStrip">
                {roomAgents.map((name) => {
                  const lane = lanes[name] ?? { state: 'idle', since: 0 }
                  const elapsed = lane.state === 'running' ? Math.round((now - lane.since) / 1000) : null
                  return <span className="lanePill" data-state={lane.state} data-brand={agentBrand(name)} key={name} style={{ '--agent-color': agentColor(name, roomAgents) } as CSSProperties}><AgentLogo name={name} size={13} /><span>{name}</span><i />{elapsed !== null && <small>{elapsed}s</small>}</span>
                })}
              </div>
              <IconButton label="Shared context" onClick={() => openDetails('context')}><InfoIcon size={17} /></IconButton>
              <IconButton label="Raw agent output" onClick={() => openDetails('raw')}><RawIcon size={17} /></IconButton>
            </div>
          </header>
        )}

        {selectedSession === null ? <EmptyRoom workspace={selectedWorkspace} onCreate={() => { setCreateError(''); setPickerError(''); setCreateOpen(true) }} /> : (
          <div className="conversationScroll" ref={scrollRef}>
            <div className="chatView">
              <div className="chatColumn">
                {timeline.map((item) => {
                  if (item.type === 'user') return <UserMessage key={item.key} item={item} />
                  if (item.type === 'turn') return <AgentTurn key={item.key} item={item} roomAgents={roomAgents} now={now} />
                  return <Notice key={item.key} item={item} />
                })}
              </div>
            </div>
            <div className="composerSeat">
              <Composer
                author={author}
                authorLocked={authorLocked}
                draft={draft}
                running={running}
                disabled={room?.state === 'closed'}
                interactions={interactions}
                interactionBusy={interactionBusy}
                onAuthor={changeAuthor}
                onDraft={setDraft}
                onSend={() => { void send() }}
                onCancel={() => { void cancel() }}
                onResolve={(id, option) => { void resolveInteraction(id, option) }}
              />
            </div>
          </div>
        )}
      </main>

      {selectedSession !== null && detailsOpen && (
        <DetailsPanel tab={detailsTab} context={context} raw={raw} debug={debug} onTab={setDetailsTab} onClose={() => setDetailsOpen(false)} />
      )}
      {createOpen && (
        <NewRoomModal
          agents={agents}
          selectedAgents={selectedAgents}
          workspace={selectedWorkspace}
          workspaces={workspaces}
          pickerBusy={pickerBusy}
          pickerError={pickerError}
          busy={creating}
          error={createError}
          onToggleAgent={toggleAgent}
          onWorkspace={setWorkspace}
          onBrowseWorkspace={browseWorkspace}
          onClose={() => { if (!creating) setCreateOpen(false) }}
          onCreate={() => { void createRoom() }}
        />
      )}
      {needsLogin && <Login error={loginError} onLogin={(token) => { void login(token) }} />}
      {secret !== null && <SecretModal secret={secret} onDone={() => setSecret(null)} />}
    </div>
  )
}
