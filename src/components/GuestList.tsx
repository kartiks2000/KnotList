import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { ArrowLeft, BedDouble, CalendarDays, Check, ChevronDown, ChevronRight, Copy, Edit3, FileDown, FileSpreadsheet, FileText, Gift, Heart, ListChecks, LoaderCircle, LogOut, Mail, MessageCircle, Phone, Plus, Search, Settings2, Table2, Trash2, Upload, UserPlus, UserRound, Users, UtensilsCrossed, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { copyTextToClipboard } from '../lib/copyTextToClipboard'
import { normalizePublicRsvpSettings } from '../lib/publicRsvp'
import { TasksView } from './TasksView'
import { GuestDocuments, GuestIdentificationDocument, uploadGuestDocuments } from './GuestDocuments'
import { WhatsAppInvites } from './WhatsAppInvites'
import { WorkspaceNotifications } from './WorkspaceNotifications'
import { RsvpSettingsModule } from './RsvpSettingsModule'
import { GuestRsvpLink } from './GuestRsvpLink'
import { DropdownSelect } from './DropdownSelect'

type RsvpStatus = 'pending' | 'confirmed' | 'maybe' | 'declined'
type Filter = 'all' | 'invite' | 'card_only' | 'rsvp' | 'confirmed' | 'declined' | 'self_rsvp'
type ViewMode = 'cards' | 'spreadsheet'
type WorkspaceSection = 'guests' | 'lodging' | 'gifts' | 'pakwan' | 'tasks' | 'whatsapp' | 'settings'
type GiftField = 'welcome_gift_given' | 'final_gift_given'

const workspaceSectionStorageKey = (workspaceId: string) => `knotlist.workspaceSection.${workspaceId}`
const isWorkspaceSection = (value: string | null): value is WorkspaceSection =>
  value === 'guests' || value === 'lodging' || value === 'gifts' || value === 'pakwan' || value === 'tasks' || value === 'whatsapp' || value === 'settings'

export type GuestGroup = {
  id: string
  workspace_id: string
  family_name: string
  rsvp_guest_name?: string | null
  contact_name: string
  phone: string
  guest_count: number
  card_only?: boolean
  invitation_sent: boolean
  invitation_sent_at: string | null
  invitation_call_made: boolean
  last_called_at: string | null
  rsvp_status: RsvpStatus
  last_rsvp_notification_event_id?: string | null
  check_in_at: string | null
  check_out_at: string | null
  public_rsvp_checkin_date?: string | null
  public_rsvp_checkout_date?: string | null
  public_rsvp_custom_answers?: Record<string, { label: string; value: string }> | null
  self_rsvp?: boolean
  checked_in: boolean
  checked_out: boolean
  room_count: number | null
  assigned_room_numbers: string[]
  notes: string
  archived_at?: string | null
  welcome_gift_given?: boolean
  final_gift_given?: boolean
  marked_for_gifts?: boolean
  wedding_gift_description?: string | null
  return_gift_description?: string | null
  pakwan_given?: boolean
  created_at: string
  updated_at: string
}

const statusLabels: Record<RsvpStatus, string> = {
  pending: 'Awaiting RSVP',
  confirmed: 'Confirmed',
  maybe: 'Maybe',
  declined: 'Declined',
}

function rsvpLabel(guest: GuestGroup) {
  return guest.rsvp_status === 'pending' && !guest.invitation_sent
    ? 'Not invited'
    : statusLabels[guest.rsvp_status]
}

const filterLabels: Record<Filter, string> = {
  all: 'All guests',
  invite: 'To invite',
  card_only: 'Card only',
  rsvp: 'Awaiting RSVP',
  confirmed: 'Confirmed',
  declined: 'Declined',
  self_rsvp: 'Self RSVP',
}

function toLocalDateTime(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function toIso(value: string) {
  return value ? new Date(value).toISOString() : null
}

function formatDate(value: string | null) {
  if (!value) return ''
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value))
}

function formatDateOnly(value: string | null | undefined) {
  if (!value) return ''
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(year, month - 1, day))
}

type ExportTable = { title: string; headers: string[]; rows: (string | number)[][] }

function splitGuestPdfTable(table: ExportTable): ExportTable[] {
  const groups: { title: string; columns: number[] }[] = [
    { title: 'Guest and RSVP', columns: [1, 2, 3, 4, 5, 6] },
    { title: 'Gifts and Pakwan', columns: [7, 8, 9, 10, 11, 12] },
    { title: 'Invitation and calls', columns: [13, 14, 15, 16] },
    { title: 'Lodging', columns: [17, 18, 19, 20, 21, 22] },
    { title: 'Notes', columns: [23] },
  ]
  for (let start = 24; start < table.headers.length; start += 5) {
    groups.push({ title: 'Additional RSVP answers', columns: Array.from({ length: Math.min(5, table.headers.length - start) }, (_, index) => start + index) })
  }
  return groups.map(({ title, columns }) => {
    const indices = [0, ...columns]
    return { title, headers: indices.map(index => table.headers[index]), rows: table.rows.map(row => indices.map(index => row[index] ?? '')) }
  })
}

function fileSlug(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'planning-space'
}

function saveCsvExport(filename: string, table: ExportTable) {
  const escapeCell = (value: string | number) => {
    const text = String(value ?? '')
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  const content = [table.headers, ...table.rows].map(row => row.map(escapeCell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function savePdfExport(filename: string, reportTitle: string, tables: ExportTable[]) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  pdf.setProperties({ title: reportTitle })
  tables.forEach((table, index) => {
    if (index > 0) pdf.addPage()
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(15)
    pdf.text(reportTitle, 12, 13)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.text(table.title, 12, 19)
    pdf.setFontSize(8)
    pdf.text(`Exported ${new Date().toLocaleString()} · ${table.rows.length} guests`, 12, 24)
    autoTable(pdf, {
      head: [table.headers],
      body: table.rows.map(row => row.map(value => String(value ?? ''))),
      startY: 29,
      margin: { left: 12, right: 12 },
      styles: { font: 'helvetica', fontSize: 7, cellPadding: 1.5, overflow: 'linebreak' },
      headStyles: { fillColor: [83, 105, 85], textColor: 255 },
      alternateRowStyles: { fillColor: [247, 246, 242] },
      rowPageBreak: 'avoid',
    })
  })
  pdf.save(filename)
}

function ExportActions({ onCsv, onPdf, disabled = false }: { onCsv: () => void; onPdf: () => void; disabled?: boolean }) {
  return <details className="toolbar-dropdown export-actions"><summary className="export-button" aria-label="Export"><FileDown size={15} /><span>Export</span><ChevronDown size={13} /></summary><div className="toolbar-dropdown-menu" role="menu"><button type="button" role="menuitem" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onCsv() }} disabled={disabled}><FileSpreadsheet size={15} />CSV</button><button type="button" role="menuitem" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onPdf() }} disabled={disabled}><FileDown size={15} />PDF</button></div></details>
}

function ViewActions({ value, onChange, label }: { value: ViewMode; onChange: (value: ViewMode) => void; label: string }) {
  return <details className="toolbar-dropdown view-actions"><summary className="export-button" aria-label={`${label} view`}><Table2 size={15} /><span>View</span><ChevronDown size={13} /></summary><div className="toolbar-dropdown-menu" role="menu">{(['cards', 'spreadsheet'] as const).map(option => <button key={option} type="button" role="menuitemradio" aria-checked={value === option} className={value === option ? 'toolbar-option-selected' : ''} onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onChange(option) }}>{option === 'cards' ? 'Cards' : 'Spreadsheet'}</button>)}</div></details>
}

function GiftTypeActions({ value, onChange }: { value: 'welcome' | 'final'; onChange: (value: 'welcome' | 'final') => void }) {
  return <details className="toolbar-dropdown gift-type-actions"><summary className="export-button" aria-label="Gift type"><Gift size={15} /><span>{value === 'welcome' ? 'Welcome gift' : 'Final gift'}</span><ChevronDown size={13} /></summary><div className="toolbar-dropdown-menu" role="menu">{(['welcome', 'final'] as const).map(option => <button key={option} type="button" role="menuitemradio" aria-checked={value === option} className={value === option ? 'toolbar-option-selected' : ''} onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onChange(option) }}>{option === 'welcome' ? 'Welcome gift' : 'Final gift'}</button>)}</div></details>
}

export function GuestList({ workspaceId, workspaces, onWorkspaceChange, onBackToSpaces, accountEmail, onSignOut }: {
  workspaceId: string
  workspaces: { id: string; name: string }[]
  onWorkspaceChange: (workspaceId: string) => void
  onBackToSpaces: () => void
  accountEmail: string
  onSignOut: () => void
}) {
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false)
  const mobileAccountMenuRef = useRef<HTMLDivElement>(null)
  const [guests, setGuests] = useState<GuestGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [viewMode, setViewMode] = useState<ViewMode>('cards')
  const [lodgingViewMode, setLodgingViewMode] = useState<ViewMode>('spreadsheet')
  const [section, setSection] = useState<WorkspaceSection>(() => {
    const saved = window.localStorage.getItem(workspaceSectionStorageKey(workspaceId))
    return isWorkspaceSection(saved) ? saved : 'guests'
  })
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingGuest, setEditingGuest] = useState<GuestGroup | null>(null)
  const [lodgingEditingGuest, setLodgingEditingGuest] = useState<GuestGroup | null>(null)
  const [lodgingDocumentsGuest, setLodgingDocumentsGuest] = useState<GuestGroup | null>(null)
  const [detailsGuest, setDetailsGuest] = useState<GuestGroup | null>(null)
  const [toast, setToast] = useState('')
  const [canManagePeople, setCanManagePeople] = useState(false)
  const [canInviteAdmins, setCanInviteAdmins] = useState(false)
  const [canRemoveAdmins, setCanRemoveAdmins] = useState(false)
  const [canInviteLodging, setCanInviteLodging] = useState(false)
  const [canAccessGuests, setCanAccessGuests] = useState(false)
  const [canAccessLodging, setCanAccessLodging] = useState(false)
  const [canAccessGifts, setCanAccessGifts] = useState(false)
  const [canAccessTasks, setCanAccessTasks] = useState(false)
  const [canManageTasks, setCanManageTasks] = useState(false)
  const [canManageLodging, setCanManageLodging] = useState(false)
  const [canManageGifts, setCanManageGifts] = useState(false)
  const [canManageGuests, setCanManageGuests] = useState(false)
  const [deletingGuestId, setDeletingGuestId] = useState<string | null>(null)
  const [savingGiftFields, setSavingGiftFields] = useState<Set<string>>(() => new Set())
  const [savingLodgingStatuses, setSavingLodgingStatuses] = useState<Set<string>>(() => new Set())
  const [peopleOpen, setPeopleOpen] = useState(false)
  const guestLoadSequenceRef = useRef(0)
  const lastGuestFocusRefreshRef = useRef(0)

  function selectSection(next: WorkspaceSection) {
    setSection(next)
    window.localStorage.setItem(workspaceSectionStorageKey(workspaceId), next)
  }

  async function loadGuests(quiet = false) {
    if (!supabase) {
      setLoadError('Guest data is unavailable because the database connection is not configured.')
      setLoading(false)
      return
    }
    const requestSequence = ++guestLoadSequenceRef.current
    if (!quiet) {
      setLoading(true)
      setLoadError('')
    }
    try {
      const [guestRead, guestManage, lodgingRead, lodgingManage, giftsRead, giftsManage, workspaceRead, tasksManage] = await Promise.all([
        supabase.rpc('has_permission', { requested_permission: 'app_data.read', requested_workspace_id: workspaceId }),
        supabase.rpc('has_permission', { requested_permission: 'app_data.manage', requested_workspace_id: workspaceId }),
        supabase.rpc('has_permission', { requested_permission: 'lodging.read', requested_workspace_id: workspaceId }),
        supabase.rpc('has_permission', { requested_permission: 'lodging.manage', requested_workspace_id: workspaceId }),
        supabase.rpc('has_permission', { requested_permission: 'gifts.read', requested_workspace_id: workspaceId }),
        supabase.rpc('has_permission', { requested_permission: 'gifts.manage', requested_workspace_id: workspaceId }),
        supabase.rpc('has_permission', { requested_permission: 'workspace.read', requested_workspace_id: workspaceId }),
        supabase.rpc('has_permission', { requested_permission: 'tasks.manage', requested_workspace_id: workspaceId }),
      ])
      if (requestSequence !== guestLoadSequenceRef.current) return
      const canReadGuestData = !guestRead.error && guestRead.data === true
      const canManageGuestData = !guestManage.error && guestManage.data === true
      const canReadLodgingData = !lodgingRead.error && lodgingRead.data === true
      const canManageLodgingData = !lodgingManage.error && lodgingManage.data === true
      setCanAccessGuests(canReadGuestData)
      setCanManageGuests(canManageGuestData)
      setCanAccessLodging(canReadLodgingData)
      setCanAccessGifts(!giftsRead.error && giftsRead.data === true)
      // Tasks are an Admin-only module, even though other workspace roles can read workspace data.
      setCanAccessTasks(!tasksManage.error && tasksManage.data === true)
      setCanManageTasks(!tasksManage.error && tasksManage.data === true)
      setCanManageLodging(canManageLodgingData)
      setCanManageGifts(!giftsManage.error && giftsManage.data === true)

      const availableSections: WorkspaceSection[] = []
      if (canReadGuestData) availableSections.push('guests')
      if (canReadLodgingData) availableSections.push('lodging')
      if (!giftsRead.error && giftsRead.data === true) availableSections.push('gifts')
      if (canReadGuestData) availableSections.push('pakwan')
      if (!tasksManage.error && tasksManage.data === true) availableSections.push('tasks')
      if (canManageGuestData) availableSections.push('whatsapp')
      if (canManageGuestData) availableSections.push('settings')
      const savedSection = window.localStorage.getItem(workspaceSectionStorageKey(workspaceId))
      setSection(current => {
        if (isWorkspaceSection(savedSection) && availableSections.includes(savedSection)) return savedSection
        if (availableSections.includes(current)) return current
        return availableSections[0] ?? 'guests'
      })

      if (canReadGuestData) {
        const { data, error } = await supabase.from('guest_groups').select('*').eq('workspace_id', workspaceId).order('updated_at', { ascending: false }).order('family_name', { ascending: true })
        if (requestSequence !== guestLoadSequenceRef.current) return
        if (error) {
          if (!quiet) {
            setLoadError(error.message)
            setGuests([])
          } else {
            setToast('Could not refresh guest data. Check your connection.')
            window.setTimeout(() => setToast(''), 3500)
          }
        } else {
          setLoadError('')
          setGuests((data ?? []) as GuestGroup[])
        }
      } else if (canReadLodgingData) {
        const { data, error } = await supabase.rpc('get_workspace_lodging', { requested_workspace_id: workspaceId })
        if (requestSequence !== guestLoadSequenceRef.current) return
        if (error) {
          if (!quiet) {
            setLoadError(error.message)
            setGuests([])
          } else {
            setToast('Could not refresh guest data. Check your connection.')
            window.setTimeout(() => setToast(''), 3500)
          }
        } else {
          setLoadError('')
          setGuests((data ?? []) as GuestGroup[])
        }
      } else if (!workspaceRead.error && workspaceRead.data === true) {
        setGuests([])
      } else {
        if (quiet && (guestRead.error || lodgingRead.error || workspaceRead.error)) {
          setToast('Could not refresh guest data. Check your connection.')
          window.setTimeout(() => setToast(''), 3500)
        } else {
          setLoadError('You do not have access to guest or lodging details in this planning space.')
          setGuests([])
        }
      }
    } catch (error) {
      if (requestSequence === guestLoadSequenceRef.current) {
        console.error('Failed to load guests', error)
        if (!quiet) {
          setGuests([])
          setLoadError('Could not load guest data. Check your connection and try again.')
        } else {
          setToast('Could not refresh guest data. Check your connection.')
          window.setTimeout(() => setToast(''), 3500)
        }
      }
    } finally {
      if (requestSequence === guestLoadSequenceRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (!mobileAccountOpen) return
    const closeWhenOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !mobileAccountMenuRef.current?.contains(event.target)) setMobileAccountOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileAccountOpen(false)
    }
    document.addEventListener('pointerdown', closeWhenOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeWhenOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [mobileAccountOpen])

  useEffect(() => {
    const closeDropdownsOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      const target = event.target
      document.querySelectorAll<HTMLElement>('.dropdown-select[open], .toolbar-dropdown[open]').forEach(dropdown => {
        if (!dropdown.contains(target)) dropdown.removeAttribute('open')
      })
    }
    const closeDropdownsOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') document.querySelectorAll<HTMLElement>('.dropdown-select[open], .toolbar-dropdown[open]').forEach(dropdown => dropdown.removeAttribute('open'))
    }
    document.addEventListener('pointerdown', closeDropdownsOutside)
    document.addEventListener('keydown', closeDropdownsOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeDropdownsOutside)
      document.removeEventListener('keydown', closeDropdownsOnEscape)
    }
  }, [])

  useEffect(() => {
    setEditorOpen(false)
    setDetailsGuest(null)
    setLodgingDocumentsGuest(null)
    setGuests([])
    setCanAccessGuests(false)
    setCanAccessLodging(false)
    setCanAccessGifts(false)
    setCanAccessTasks(false)
    setCanManageTasks(false)
    setCanManageLodging(false)
    setCanManageGifts(false)
    setSavingGiftFields(new Set())
    const savedSection = window.localStorage.getItem(workspaceSectionStorageKey(workspaceId))
    setSection(isWorkspaceSection(savedSection) ? savedSection : 'guests')
    void loadGuests()
  }, [workspaceId])

  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState !== 'visible'
        || !['guests', 'lodging', 'gifts', 'pakwan'].includes(section)
        || loading || editorOpen || lodgingEditingGuest || detailsGuest
        || lodgingDocumentsGuest || peopleOpen || deletingGuestId
        || savingGiftFields.size > 0 || savingLodgingStatuses.size > 0) return
      const now = Date.now()
      if (now - lastGuestFocusRefreshRef.current < 1500) return
      lastGuestFocusRefreshRef.current = now
      void loadGuests(true)
    }
    window.addEventListener('focus', refreshOnReturn)
    document.addEventListener('visibilitychange', refreshOnReturn)
    return () => {
      window.removeEventListener('focus', refreshOnReturn)
      document.removeEventListener('visibilitychange', refreshOnReturn)
    }
  }, [section, loading, editorOpen, lodgingEditingGuest, detailsGuest, lodgingDocumentsGuest, peopleOpen, deletingGuestId, savingGiftFields, savingLodgingStatuses, workspaceId])

  useEffect(() => {
    let alive = true
    setCanManagePeople(false)
    setCanInviteAdmins(false)
    setCanRemoveAdmins(false)
    setCanInviteLodging(false)
    if (!supabase) return () => { alive = false }
    void Promise.all([
      supabase.rpc('has_permission', { requested_permission: 'users.manage', requested_workspace_id: workspaceId }),
      supabase.rpc('has_permission', { requested_permission: 'users.manage', requested_workspace_id: null }),
      supabase.rpc('has_permission', { requested_permission: 'lodging.members.manage', requested_workspace_id: workspaceId }),
    ]).then(([adminResult, globalAdminResult, lodgingResult]) => {
      if (!alive) return
      const adminAllowed = !adminResult.error && adminResult.data === true
      const globalAdminAllowed = !globalAdminResult.error && globalAdminResult.data === true
      const lodgingAllowed = !lodgingResult.error && lodgingResult.data === true
      setCanInviteAdmins(adminAllowed)
      setCanRemoveAdmins(globalAdminAllowed)
      setCanInviteLodging(adminAllowed || lodgingAllowed)
      setCanManagePeople(adminAllowed || lodgingAllowed)
    })
    return () => { alive = false }
  }, [workspaceId])

  const filteredGuests = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    return guests.filter(guest => {
      const matchesSearch = !needle || [guest.family_name, guest.contact_name, guest.phone, getLodgingRsvpName(guest)].some(value => value.toLocaleLowerCase().includes(needle))
      const matchesFilter = filter === 'all'
        || (filter === 'invite' && !guest.card_only && !guest.invitation_sent)
        || (filter === 'card_only' && guest.card_only === true)
        || (filter === 'rsvp' && guest.invitation_sent && guest.rsvp_status === 'pending')
        || (filter === 'confirmed' && guest.rsvp_status === 'confirmed')
        || (filter === 'declined' && guest.rsvp_status === 'declined')
        || (filter === 'self_rsvp' && guest.self_rsvp === true)
      return matchesSearch && matchesFilter
    })
  }, [guests, search, filter])

  const guestTotal = filteredGuests.reduce((total, guest) => total + guest.guest_count, 0)
  const inviteTotal = filteredGuests.filter(guest => !guest.card_only && !guest.invitation_sent).length
  const waitingTotal = filteredGuests.filter(guest => guest.invitation_sent && guest.rsvp_status === 'pending').length
  const assignedRoomTotal = filteredGuests.reduce((total, guest) => total + (guest.assigned_room_numbers ?? []).filter(room => room.trim()).length, 0)
  const allInviteTotal = guests.filter(guest => !guest.card_only && !guest.invitation_sent).length
  const allCardOnlyTotal = guests.filter(guest => guest.card_only === true).length
  const allWaitingTotal = guests.filter(guest => guest.invitation_sent && guest.rsvp_status === 'pending').length
  const allConfirmedTotal = guests.filter(guest => guest.rsvp_status === 'confirmed').length
  const allDeclinedTotal = guests.filter(guest => guest.rsvp_status === 'declined').length
  const allSelfRsvpTotal = guests.filter(guest => guest.self_rsvp).length
  const workspaceName = workspaces.find(workspace => workspace.id === workspaceId)?.name ?? 'Planning space'

  const updateGiftField = useCallback(async (guest: GuestGroup, field: GiftField, value: boolean) => {
    if (!supabase || !canManageGifts) return
    const key = `${guest.id}:${field}`
    setSavingGiftFields(current => new Set(current).add(key))
    setGuests(current => current.map(item => item.id === guest.id ? { ...item, [field]: value } : item))
    const { data, error: updateError } = await supabase.rpc('update_workspace_gift_status', {
      requested_workspace_id: workspaceId,
      requested_guest_group_id: guest.id,
      requested_gift_type: field === 'welcome_gift_given' ? 'welcome' : 'final',
      requested_given: value,
    })
    setSavingGiftFields(current => { const next = new Set(current); next.delete(key); return next })
    if (updateError || data !== true) {
      setGuests(current => current.map(item => item.id === guest.id ? { ...item, [field]: !value } : item))
      setToast('Could not save the gift status. Please try again.')
      window.setTimeout(() => setToast(''), 3500)
    } else {
      void loadGuests(true)
    }
  }, [canManageGifts, workspaceId])

  const updatePakwan = useCallback(async (guest: GuestGroup, given: boolean) => {
    if (!supabase || !canManageGuests) return
    const key = `${guest.id}:pakwan`
    setSavingGiftFields(current => new Set(current).add(key))
    setGuests(current => current.map(item => item.id === guest.id ? { ...item, pakwan_given: given } : item))
    const { data, error } = await supabase.rpc('update_workspace_pakwan_status', {
      requested_workspace_id: workspaceId,
      requested_guest_group_id: guest.id,
      requested_given: given,
    })
    setSavingGiftFields(current => { const next = new Set(current); next.delete(key); return next })
    if (error || data !== true) {
      setGuests(current => current.map(item => item.id === guest.id ? { ...item, pakwan_given: guest.pakwan_given } : item))
      setToast('Could not save the Pakwan status. Please try again.')
      window.setTimeout(() => setToast(''), 3500)
    }
  }, [canManageGuests, workspaceId])

  const updateReturnGiftDescription = useCallback(async (guest: GuestGroup, description: string) => {
    if (!supabase || !canManageGifts) return 'You do not have permission to edit gifts.'
    const { data, error } = await supabase.rpc('update_workspace_return_gift_description', {
      requested_workspace_id: workspaceId,
      requested_guest_group_id: guest.id,
      requested_description: description,
    })
    if (error) return giftSaveError(error)
    if (data !== true) return 'The database did not confirm the save. Please try again.'
    setGuests(current => current.map(item => item.id === guest.id ? { ...item, return_gift_description: description.trim() } : item))
    return null
  }, [canManageGifts, workspaceId])

  const updateLodgingStatus = useCallback(async (guest: GuestGroup, checkedIn: boolean, checkedOut: boolean) => {
    if (!supabase || !canManageLodging) return
    const key = guest.id
    setSavingLodgingStatuses(current => new Set(current).add(key))
    setGuests(current => current.map(item => item.id === key ? { ...item, checked_in: checkedIn, checked_out: checkedOut } : item))
    const { data, error } = await supabase.rpc('update_workspace_lodging_status', {
      requested_workspace_id: workspaceId,
      requested_guest_group_id: guest.id,
      requested_checked_in: checkedIn,
      requested_checked_out: checkedOut,
    })
    setSavingLodgingStatuses(current => { const next = new Set(current); next.delete(key); return next })
    const updated = Array.isArray(data) ? data[0] : data
    if (error || !updated) {
      setGuests(current => current.map(item => item.id === key ? { ...item, checked_in: guest.checked_in, checked_out: guest.checked_out } : item))
      setToast('Could not save the check-in status. Please try again.')
      window.setTimeout(() => setToast(''), 3500)
      return
    }
    setGuests(current => current.map(item => item.id === key ? { ...item, ...updated } : item))
    void loadGuests(true)
    if (updated.notification_event_id) {
      // Persisted in-app alerts are created by the status RPC; this sends best-effort browser push.
      void supabase.functions.invoke('send-lodging-push', { body: { notificationEventId: updated.notification_event_id } })
    }
  }, [canManageLodging, workspaceId])

  async function markInvitationSentFromShare(guestId: string, sentAt: string) {
    if (!supabase || !canManageGuests) return false
    const guest = guests.find(item => item.id === guestId)
    if (!guest) return false
    setGuests(current => current.map(item => item.id === guestId ? { ...item, invitation_sent: true, invitation_sent_at: sentAt } : item))
    const { data, error } = await supabase.from('guest_groups')
      .update({ invitation_sent: true, invitation_sent_at: sentAt })
      .eq('workspace_id', workspaceId)
      .eq('id', guestId)
      .select('id')
      .maybeSingle()
    if (error || !data) {
      setGuests(current => current.map(item => item.id === guestId ? { ...item, invitation_sent: guest.invitation_sent, invitation_sent_at: guest.invitation_sent_at } : item))
      return false
    }
    void loadGuests(true)
    return true
  }

  async function deleteGuest(guest: GuestGroup) {
    if (!supabase || !canManageGuests || deletingGuestId) return
    if (!window.confirm(`Move ${guest.family_name} to deleted guests? They will be hidden from the planning space and their personal RSVP link will stop working.`)) return

    setDeletingGuestId(guest.id)
    const { data, error } = await supabase.rpc('archive_guest_group', {
      requested_workspace_id: workspaceId,
      requested_guest_group_id: guest.id,
    })
    setDeletingGuestId(null)
    if (error || data !== true) {
      setToast('Could not delete guest. Check your access and try again.')
      window.setTimeout(() => setToast(''), 3500)
      return
    }
    setGuests(current => current.filter(item => item.id !== guest.id))
    setDetailsGuest(current => current?.id === guest.id ? null : current)
    setToast(`${guest.family_name} moved to deleted guests`)
    window.setTimeout(() => setToast(''), 3500)
    void loadGuests(true)
  }

  async function exportGuests(format: 'csv' | 'pdf') {
    const customFields = new Map<string, string>()
    if (supabase) {
      const { data: formSettings } = await supabase.rpc('get_workspace_public_rsvp_settings', { requested_workspace_id: workspaceId })
      for (const question of normalizePublicRsvpSettings(formSettings).customQuestions) customFields.set(question.id, question.label)
    }
    for (const guest of filteredGuests) {
      for (const [id, answer] of Object.entries(guest.public_rsvp_custom_answers ?? {})) {
        if (answer?.label && !customFields.has(id)) customFields.set(id, answer.label)
      }
    }
    if (filteredGuests.some(guest => guest.public_rsvp_custom_answers?.guest_entered_name?.value)) {
      customFields.set('guest_entered_name', 'Name entered by guest')
    }
    const headers = ['Guest name', 'Contact name', 'Phone', 'Guests', 'RSVP status', 'Self RSVP', 'Card only', 'Marked for gifts', 'Wedding gift description', 'Return gift description', 'Welcome gift given', 'Final gift given', 'Pakwan given', 'Invitation sent', 'Invitation sent at', 'Invitation call made', 'Last call at', 'Check-in', 'Check-out', 'Number of rooms', 'Allotted room numbers', 'Checked in', 'Checked out', 'Notes', ...customFields.values()]
    const rows = filteredGuests.map(guest => [guest.family_name, guest.contact_name, guest.phone, guest.guest_count, rsvpLabel(guest), guest.self_rsvp ? 'Yes' : 'No', guest.card_only ? 'Yes' : 'No', guest.marked_for_gifts ? 'Yes' : 'No', guest.wedding_gift_description ?? '', guest.return_gift_description ?? '', guest.welcome_gift_given ? 'Yes' : 'No', guest.final_gift_given ? 'Yes' : 'No', guest.pakwan_given ? 'Yes' : 'No', guest.invitation_sent ? 'Yes' : 'No', formatDate(guest.invitation_sent_at), guest.invitation_call_made ? 'Yes' : 'No', formatDate(guest.last_called_at), formatDateOnly(guest.public_rsvp_checkin_date) || formatDate(guest.check_in_at), formatDateOnly(guest.public_rsvp_checkout_date) || formatDate(guest.check_out_at), guest.room_count ?? '', (guest.assigned_room_numbers ?? []).filter(room => room.trim()).join(', '), guest.checked_in ? 'Yes' : 'No', guest.checked_out ? 'Yes' : 'No', guest.notes, ...Array.from(customFields.keys(), id => guest.public_rsvp_custom_answers?.[id]?.value ?? '')])
    const table = { title: 'Guest details', headers, rows }
    const name = `knotlist-${fileSlug(workspaceName)}-guests`
    try {
      if (format === 'csv') saveCsvExport(`${name}.csv`, table)
      else await savePdfExport(`${name}.pdf`, `${workspaceName} · Guests`, splitGuestPdfTable(table))
    } catch {
      setToast(`Could not create the ${format.toUpperCase()} export. Please try again.`)
      window.setTimeout(() => setToast(''), 3500)
    }
  }

  function showEditor(guest?: GuestGroup) {
    setDetailsGuest(null)
    setEditingGuest(guest ?? null)
    setEditorOpen(true)
  }

  function notifySaved(guest: GuestGroup, wasEditing: boolean, documentStatus = '') {
    setEditorOpen(false)
    setEditingGuest(null)
    setLodgingEditingGuest(null)
    setDetailsGuest(null)
    setToast(documentStatus || `${guest.family_name} ${wasEditing ? 'saved' : 'added'}`)
    window.setTimeout(() => setToast(''), documentStatus ? 6500 : 3000)
    void loadGuests(true)
  }

  return (
    <div className="guest-app">
      <header className="guest-topbar">
        <button type="button" className="header-spaces-button" onClick={onBackToSpaces} aria-label="Back to spaces" title="Back to spaces"><ArrowLeft size={18} /></button>
        <a className="brand guest-brand" href="#home"><span className="brand-mark"><Heart size={17} strokeWidth={1.8} /></span><span>knotlist</span></a>
        <label className="workspace-picker-label" htmlFor="workspace-select">Planning space</label>
        <div className="workspace-picker-wrap">{workspaces.length > 1 ? <DropdownSelect value={workspaceId} onChange={onWorkspaceChange} ariaLabel="Planning space" className="workspace-menu" options={workspaces.map(workspace => ({ value: workspace.id, label: workspace.name }))} /> : <span className="workspace-static-name">{workspaces[0]?.name}</span>}</div>
        <div className="account-area"><WorkspaceNotifications workspaceId={workspaceId} />{canManagePeople && <button className="manage-people-button" onClick={() => setPeopleOpen(true)} aria-label="Manage people in this planning space" title="Manage people"><UserPlus size={16} /><span>People</span></button>}<span className="desktop-account-email">{accountEmail}</span><button className="account-signout desktop-account-signout" onClick={onSignOut}>Sign out</button><div className="mobile-account-menu" ref={mobileAccountMenuRef}><button type="button" className="mobile-account-button" aria-label="Account menu" aria-expanded={mobileAccountOpen} onClick={() => setMobileAccountOpen(value => !value)}><UserRound size={19} /></button>{mobileAccountOpen && <div className="mobile-account-popover"><div className="mobile-account-email">{accountEmail}</div>{canManageGuests && <button type="button" onClick={() => { setMobileAccountOpen(false); selectSection('settings') }}><Settings2 size={16} /><span>Settings</span></button>}{canManagePeople && <button type="button" onClick={() => { setMobileAccountOpen(false); setPeopleOpen(true) }}><UserPlus size={16} /><span>Invite people</span></button>}<button type="button" className="mobile-account-signout" onClick={onSignOut}><LogOut size={16} /><span>Sign out</span></button></div>}</div></div>
      </header>

      <div className="planning-workspace-layout">
        <aside className="planning-sidebar" aria-label="Planning space navigation">
          <button className="back-to-spaces" onClick={onBackToSpaces}><ArrowLeft size={16} /><span>All spaces</span></button>
          <div className="sidebar-space-name">{workspaces.find(workspace => workspace.id === workspaceId)?.name}</div>
          <span className="sidebar-label">PLAN</span>
          <nav className="workspace-section-nav" aria-label="Sections">
            {canAccessGuests && <button className={section === 'guests' ? 'section-selected' : ''} aria-current={section === 'guests' ? 'page' : undefined} onClick={() => selectSection('guests')}><Users size={17} /><span>Guests</span></button>}
            {canAccessLodging && <button className={section === 'lodging' ? 'section-selected' : ''} aria-current={section === 'lodging' ? 'page' : undefined} onClick={() => selectSection('lodging')}><BedDouble size={17} /><span>Lodging</span></button>}
            {canAccessGifts && <button className={section === 'gifts' ? 'section-selected' : ''} aria-current={section === 'gifts' ? 'page' : undefined} onClick={() => selectSection('gifts')}><Gift size={17} /><span>Gifts</span></button>}
            {canAccessGuests && <button className={section === 'pakwan' ? 'section-selected' : ''} aria-current={section === 'pakwan' ? 'page' : undefined} onClick={() => selectSection('pakwan')}><UtensilsCrossed size={17} /><span>Pakwan</span></button>}
            {canAccessTasks && <button className={section === 'tasks' ? 'section-selected' : ''} aria-current={section === 'tasks' ? 'page' : undefined} onClick={() => selectSection('tasks')}><ListChecks size={17} /><span>Tasks</span></button>}
            {canManageGuests && <button className={section === 'whatsapp' ? 'section-selected' : ''} aria-current={section === 'whatsapp' ? 'page' : undefined} onClick={() => selectSection('whatsapp')}><MessageCircle size={17} /><span>Invite</span></button>}
            {canManageGuests && <button className={section === 'settings' ? 'section-selected' : ''} aria-current={section === 'settings' ? 'page' : undefined} onClick={() => selectSection('settings')}><Settings2 size={17} /><span>Settings</span></button>}
          </nav>
        </aside>

      <main className={`guest-main ${section === 'guests' && viewMode === 'spreadsheet' ? 'spreadsheet-main' : ''} ${section === 'whatsapp' ? 'whatsapp-main' : ''} ${section === 'settings' ? 'settings-main' : ''}`}>
        {section === 'guests' && canAccessGuests ? <>
        <div className="guest-heading-row"><div><h1>Guests</h1></div><div className="guest-heading-actions"><div className="data-toolbar-controls">{!loading && !loadError && guests.length > 0 && <><ViewActions value={viewMode} onChange={setViewMode} label="Guest list" /><ExportActions onCsv={() => void exportGuests('csv')} onPdf={() => void exportGuests('pdf')} disabled={filteredGuests.length === 0} /></>}</div><button className="primary-button add-family-button" onClick={() => showEditor()}><Plus size={18} /> Add guest</button></div></div>
        <section className="guest-summary" aria-label="Guest list summary"><div><Users size={16} /><strong>{filteredGuests.length}</strong><span>{filteredGuests.length === 1 ? 'guest' : 'guests'}</span></div><span className="summary-divider" /><div><strong>{guestTotal}</strong><span>headcount</span></div><span className="summary-divider" /><div><strong>{inviteTotal}</strong><span>to invite</span></div><span className="summary-divider" /><div><strong>{waitingTotal}</strong><span>awaiting RSVP</span></div><span className="summary-divider" /><div><strong>{assignedRoomTotal}</strong><span>rooms assigned</span></div></section>

        <div className="guest-toolbar"><label className="guest-search"><Search size={18} /><input aria-label="Search guests or contacts" placeholder="Search guests or contacts" value={search} onChange={event => setSearch(event.target.value)} /></label><button className="mobile-add-button" onClick={() => showEditor()} aria-label="Add guest"><Plus size={18} /><span>Add</span></button></div>

        <nav className="guest-filters" aria-label="Filter guest list">{(Object.keys(filterLabels) as Filter[]).map(key => <button key={key} className={`filter-chip ${filter === key ? 'filter-active' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{filterLabels[key]}{key === 'invite' && allInviteTotal > 0 && <span className="filter-count">{allInviteTotal}</span>}{key === 'card_only' && allCardOnlyTotal > 0 && <span className="filter-count">{allCardOnlyTotal}</span>}{key === 'rsvp' && allWaitingTotal > 0 && <span className="filter-count">{allWaitingTotal}</span>}{key === 'confirmed' && allConfirmedTotal > 0 && <span className="filter-count">{allConfirmedTotal}</span>}{key === 'declined' && allDeclinedTotal > 0 && <span className="filter-count">{allDeclinedTotal}</span>}{key === 'self_rsvp' && allSelfRsvpTotal > 0 && <span className="filter-count">{allSelfRsvpTotal}</span>}</button>)}</nav>

        {!loading && !loadError && guests.length > 0 && <div className="guest-view-row"><span>{filteredGuests.length} {filteredGuests.length === 1 ? 'guest' : 'guests'}</span></div>}

        <div className="guest-data-scroll">
          {loading ? <div className="guest-loading"><LoaderCircle className="spin" size={22} /> Loading guests…</div> : loadError ? <div className="guest-state error-state"><h2>Couldn’t load the guest list</h2><p>{loadError.includes('schema cache') || loadError.includes('guest_groups') ? 'The guest-list database setup hasn’t been applied yet. Ask your project admin to apply the guest-list migration.' : 'Check your connection or workspace access, then try again.'}</p><button className="secondary-button" onClick={() => void loadGuests()}>Try again</button></div> : guests.length === 0 ? <div className="guest-state"><div className="empty-mark"><Users size={23} /></div><h2>Start with one guest</h2><p>Add a guest you’re inviting. You can fill in invitation, RSVP, and stay details now or later.</p><button className="primary-button" onClick={() => showEditor()}><Plus size={17} /> Add your first guest</button></div> : filteredGuests.length === 0 ? <div className="guest-state compact-state"><h2>No guests match this view</h2><p>Try a different search or filter.</p><button className="text-button" onClick={() => { setSearch(''); setFilter('all') }}>Clear search and filters</button></div> : viewMode === 'spreadsheet' ? <GuestSpreadsheet key={workspaceId} guests={filteredGuests} canDelete={canManageGuests} deletingGuestId={deletingGuestId} onDelete={guest => void deleteGuest(guest)} onOpen={guest => setDetailsGuest(guest)} onEdit={guest => showEditor(guest)} /> : <section className="guest-list" aria-label="Guests you are inviting">{filteredGuests.map(guest => <GuestCard key={guest.id} guest={guest} workspaceId={workspaceId} canDelete={canManageGuests} deleting={deletingGuestId === guest.id} onDelete={() => void deleteGuest(guest)} onOpen={() => setDetailsGuest(guest)} onEdit={() => showEditor(guest)} />)}</section>}
          <footer className="guest-footer">Your guest list is shared with people who have access to this planning space.</footer>
        </div>
        </> : section === 'lodging' && canAccessLodging ? <LodgingView guests={guests} workspaceName={workspaceName} loading={loading} loadError={loadError} viewMode={lodgingViewMode} onViewModeChange={setLodgingViewMode} canEdit={canManageLodging} savingStatuses={savingLodgingStatuses} onStatusChange={updateLodgingStatus} onRetry={() => void loadGuests()} onEdit={setLodgingEditingGuest} onViewDocuments={setLodgingDocumentsGuest} /> : section === 'gifts' && canAccessGifts ? <GiftTracker guests={guests} workspaceName={workspaceName} loading={loading} loadError={loadError} canEdit={canManageGifts} savingGiftFields={savingGiftFields} onRetry={() => void loadGuests()} onToggle={updateGiftField} onReturnDescriptionSave={updateReturnGiftDescription} /> : section === 'pakwan' && canAccessGuests ? <PakwanView guests={guests} workspaceName={workspaceName} loading={loading} loadError={loadError} onRetry={() => void loadGuests()} canEdit={canManageGuests} savingFields={savingGiftFields} onToggle={updatePakwan} /> : section === 'tasks' && canAccessTasks ? <TasksView workspaceId={workspaceId} canManage={canManageTasks} /> : section === 'whatsapp' && canManageGuests ? <WhatsAppInvites workspaceId={workspaceId} workspaceName={workspaceName} guests={guests} onMarkInvitationSent={markInvitationSentFromShare} /> : section === 'settings' && canManageGuests ? <RsvpSettingsModule workspaceId={workspaceId} workspaceName={workspaceName} /> : <div className="guest-loading"><LoaderCircle className="spin" size={22} />{loading ? 'Loading workspace access…' : loadError || 'No sections are available for your access level.'}</div>}
      </main>
      <nav className="mobile-workspace-nav" aria-label="Planning space sections">{canAccessGuests && <button className={section === 'guests' ? 'section-selected' : ''} aria-current={section === 'guests' ? 'page' : undefined} onClick={() => selectSection('guests')}><Users size={18} /><span>Guests</span></button>}{canAccessLodging && <button className={section === 'lodging' ? 'section-selected' : ''} aria-current={section === 'lodging' ? 'page' : undefined} onClick={() => selectSection('lodging')}><BedDouble size={18} /><span>Lodging</span></button>}{canAccessGifts && <button className={section === 'gifts' ? 'section-selected' : ''} aria-current={section === 'gifts' ? 'page' : undefined} onClick={() => selectSection('gifts')}><Gift size={18} /><span>Gifts</span></button>}{canAccessGuests && <button className={section === 'pakwan' ? 'section-selected' : ''} aria-current={section === 'pakwan' ? 'page' : undefined} onClick={() => selectSection('pakwan')}><UtensilsCrossed size={18} /><span>Pakwan</span></button>}{canAccessTasks && <button className={section === 'tasks' ? 'section-selected' : ''} aria-current={section === 'tasks' ? 'page' : undefined} onClick={() => selectSection('tasks')}><ListChecks size={18} /><span>Tasks</span></button>}{canManageGuests && <button className={section === 'whatsapp' ? 'section-selected' : ''} aria-current={section === 'whatsapp' ? 'page' : undefined} onClick={() => selectSection('whatsapp')}><MessageCircle size={18} /><span>Invite</span></button>}</nav>
      </div>

      {editorOpen && <GuestEditor key={editingGuest?.id ?? 'new'} workspaceId={workspaceId} guest={editingGuest} onClose={() => setEditorOpen(false)} onSaved={(guest, documentStatus) => notifySaved(guest, Boolean(editingGuest), documentStatus)} />}
      {lodgingEditingGuest && <LodgingEditor key={lodgingEditingGuest.id} workspaceId={workspaceId} guest={lodgingEditingGuest} onClose={() => setLodgingEditingGuest(null)} onSaved={guest => notifySaved(guest, true)} />}
      {detailsGuest && <GuestDetails workspaceId={workspaceId} guest={detailsGuest} canDelete={canManageGuests} deleting={deletingGuestId === detailsGuest.id} onDelete={() => void deleteGuest(detailsGuest)} onClose={() => setDetailsGuest(null)} onEdit={() => showEditor(detailsGuest)} />}
      {lodgingDocumentsGuest && <LodgingDocumentsDialog workspaceId={workspaceId} guest={lodgingDocumentsGuest} onClose={() => setLodgingDocumentsGuest(null)} />}
      {peopleOpen && canManagePeople && <WorkspacePeopleDialog workspaceId={workspaceId} workspaceName={workspaces.find(workspace => workspace.id === workspaceId)?.name ?? 'Planning space'} canInviteAdmins={canInviteAdmins} canInviteLodging={canInviteLodging} canRemoveAdmins={canRemoveAdmins} onClose={() => setPeopleOpen(false)} />}
      {toast && <div className="toast-message" role="status"><Check size={17} /> {toast}</div>}
    </div>
  )
}

type WorkspacePerson = {
  id: string
  email: string
  display_name: string
  email_confirmed_at: string | null
  role_key: string
  role_name: string
}

type InviteRoleKey = 'admin' | 'lodging_manager'

function giftSaveError(error: { code?: string; message?: string }): string {
  if (error.code === 'PGRST202' || error.code === 'PGRST204' || error.code === '42883' || error.code === '42703') {
    return 'Gift saving is not set up yet. Apply the gift description migration in Supabase and try again.'
  }
  if (error.code === '42501' || error.code === '28000') return 'You do not have permission to edit gifts in this planning space.'
  if (error.code === 'P0002') return 'This guest could not be found. Refresh the guest list and try again.'
  return `Could not save the description${error.code ? ` (${error.code})` : ''}. Please try again.`
}

function GiftTracker({ guests, workspaceName, loading, loadError, canEdit, savingGiftFields, onRetry, onToggle, onReturnDescriptionSave }: {
  guests: GuestGroup[]
  workspaceName: string
  loading: boolean
  loadError: string
  canEdit: boolean
  savingGiftFields: Set<string>
  onRetry: () => void
  onToggle: (guest: GuestGroup, field: GiftField, value: boolean) => void
  onReturnDescriptionSave: (guest: GuestGroup, description: string) => Promise<string | null>
}) {
  const [module, setModule] = useState<'welcome' | 'final'>('welcome')
  const [search, setSearch] = useState('')
  const [giftFilter, setGiftFilter] = useState<'all' | 'given' | 'not_given'>('all')
  const [exportError, setExportError] = useState('')
  const field: GiftField = module === 'welcome' ? 'welcome_gift_given' : 'final_gift_given'
  const title = module === 'welcome' ? 'Welcome gift' : 'Final gift'
  const eligibleGuests = useMemo(() => guests.filter(guest => guest.rsvp_status === 'confirmed' && guest.marked_for_gifts === true), [guests])
  const givenCount = eligibleGuests.filter(guest => guest[field] === true).length
  const notGivenCount = eligibleGuests.length - givenCount
  const visibleGuests = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    return eligibleGuests.filter(guest => {
      const matchesSearch = !needle || guest.family_name.toLocaleLowerCase().includes(needle)
      const matchesFilter = giftFilter === 'all' || (giftFilter === 'given' ? guest[field] === true : guest[field] !== true)
      return matchesSearch && matchesFilter
    })
  }, [eligibleGuests, search, giftFilter, field])

  async function exportGift(format: 'csv' | 'pdf') {
    const headers = ['Guest name', `${title} given`, 'Return gift description']
    const rows = visibleGuests.map(guest => [guest.family_name, guest[field] === true ? 'Yes' : 'No', guest.return_gift_description ?? ''])
    const table = { title, headers, rows }
    const name = `knotlist-${fileSlug(workspaceName)}-${fileSlug(title)}`
    setExportError('')
    try {
      if (format === 'csv') saveCsvExport(`${name}.csv`, table)
      else await savePdfExport(`${name}.pdf`, `${workspaceName} · ${title}`, [table])
    } catch {
      setExportError(`Could not create the ${format.toUpperCase()} export. Please try again.`)
    }
  }

  return <>
    <div className="gift-heading"><h1>Gifts</h1><div className="gift-heading-actions"><GiftTypeActions value={module} onChange={value => { setModule(value); setGiftFilter('all') }} /><ExportActions onCsv={() => void exportGift('csv')} onPdf={() => void exportGift('pdf')} disabled={visibleGuests.length === 0} /></div></div>
    <section className="gift-module-panel" role="tabpanel">
      <div className="gift-module-summary"><div><h2>{title}</h2></div><span>{givenCount} of {eligibleGuests.length} given</span></div>
      <label className="guest-search gift-search"><Search size={17} /><input aria-label={`Search guests for ${title.toLowerCase()}`} placeholder="Search guests" value={search} onChange={event => setSearch(event.target.value)} />{search && <button type="button" className="search-clear" aria-label="Clear search" onClick={() => setSearch('')}><X size={15} /></button>}</label>
      <nav className="gift-filters" aria-label={`Filter ${title.toLowerCase()} status`}>
        <button className={`filter-chip ${giftFilter === 'all' ? 'filter-active' : ''}`} aria-pressed={giftFilter === 'all'} onClick={() => setGiftFilter('all')}>All <span className="filter-count">{eligibleGuests.length}</span></button>
        <button className={`filter-chip ${giftFilter === 'given' ? 'filter-active' : ''}`} aria-pressed={giftFilter === 'given'} onClick={() => setGiftFilter('given')}>Given <span className="filter-count">{givenCount}</span></button>
        <button className={`filter-chip ${giftFilter === 'not_given' ? 'filter-active' : ''}`} aria-pressed={giftFilter === 'not_given'} onClick={() => setGiftFilter('not_given')}>Not given <span className="filter-count">{notGivenCount}</span></button>
      </nav>
      <div className="gift-list-toolbar"><span className="gift-visible-count">Showing {visibleGuests.length} {visibleGuests.length === 1 ? 'guest' : 'guests'}</span></div>
      {exportError && <p className="export-error" role="alert">{exportError}</p>}
      <div className="gift-table-scroll">
        {loading ? <div className="guest-loading"><LoaderCircle className="spin" size={22} />Loading gifts…</div>
          : loadError ? <div className="guest-state error-state"><h2>Couldn’t load gift tracking</h2><p>Check your connection or workspace access, then try again.</p><button className="secondary-button" onClick={onRetry}>Try again</button></div>
            : eligibleGuests.length === 0 ? <div className="guest-state"><div className="empty-mark"><Gift size={23} /></div><h2>No guests to track</h2><p>Only confirmed guests marked for gifts appear here.</p></div>
              : visibleGuests.length === 0 ? <div className="guest-state compact-state"><h2>No guests match this view</h2><p>Try another name or gift status.</p><button className="text-button" onClick={() => { setSearch(''); setGiftFilter('all') }}>Clear search and filters</button></div>
                : <table className="gift-table"><thead><tr><th scope="col">Guest</th><th scope="col">{title} given</th><th scope="col">Return gift description</th></tr></thead><tbody>{visibleGuests.map(guest => {
                const key = `${guest.id}:${field}`
                const saving = savingGiftFields.has(key)
                return <GiftRow key={guest.id} guest={guest} field={field} title={title} canEdit={canEdit} saving={saving} onToggle={onToggle} onReturnDescriptionSave={onReturnDescriptionSave} />
              })}</tbody></table>}
      </div>
    </section>
  </>
}

function PakwanView({ guests, workspaceName, loading, loadError, onRetry, canEdit, savingFields, onToggle }: {
  guests: GuestGroup[]
  workspaceName: string
  loading: boolean
  loadError: string
  onRetry: () => void
  canEdit: boolean
  savingFields: Set<string>
  onToggle: (guest: GuestGroup, given: boolean) => void
}) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'given' | 'not_given'>('all')
  const [exportError, setExportError] = useState('')
  const confirmedGuests = useMemo(() => guests.filter(guest => guest.rsvp_status === 'confirmed'), [guests])
  const visibleGuests = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    return confirmedGuests.filter(guest => (!needle || guest.family_name.toLocaleLowerCase().includes(needle)) && (filter === 'all' || (filter === 'given' ? guest.pakwan_given === true : guest.pakwan_given !== true)))
  }, [confirmedGuests, search, filter])
  const givenCount = confirmedGuests.filter(guest => guest.pakwan_given === true).length
  const notGivenCount = confirmedGuests.length - givenCount

  async function exportPakwan(format: 'csv' | 'pdf') {
    const headers = ['Guest name', 'Guests', 'Pakwan given']
    const rows = visibleGuests.map(guest => [guest.family_name, guest.guest_count, guest.pakwan_given ? 'Yes' : 'No'])
    const table = { title: 'Pakwan', headers, rows }
    const name = `knotlist-${fileSlug(workspaceName)}-pakwan`
    setExportError('')
    try {
      if (format === 'csv') saveCsvExport(`${name}.csv`, table)
      else await savePdfExport(`${name}.pdf`, `${workspaceName} · Pakwan`, [table])
    } catch {
      setExportError(`Could not create the ${format.toUpperCase()} export. Please try again.`)
    }
  }

  return <>
    <div className="gift-heading"><h1>Pakwan</h1><div className="gift-heading-actions"><ExportActions onCsv={() => void exportPakwan('csv')} onPdf={() => void exportPakwan('pdf')} disabled={visibleGuests.length === 0} /></div></div>
    <section className="gift-module-panel" role="tabpanel">
      <div className="gift-module-summary"><div><h2>Pakwan</h2></div><span>{givenCount} of {confirmedGuests.length} given</span></div>
      <label className="guest-search gift-search"><Search size={17} /><input aria-label="Search confirmed guests for pakwan" placeholder="Search guests" value={search} onChange={event => setSearch(event.target.value)} />{search && <button type="button" className="search-clear" aria-label="Clear search" onClick={() => setSearch('')}><X size={15} /></button>}</label>
      <nav className="gift-filters" aria-label="Filter Pakwan status">
        {([['all', 'All', confirmedGuests.length], ['given', 'Given', givenCount], ['not_given', 'Not given', notGivenCount]] as const).map(([key, label, count]) => <button key={key} className={`filter-chip ${filter === key ? 'filter-active' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} <span className="filter-count">{count}</span></button>)}
      </nav>
      <div className="gift-list-toolbar"><span className="gift-visible-count">Showing {visibleGuests.length} {visibleGuests.length === 1 ? 'guest' : 'guests'}</span></div>
      {exportError && <p className="export-error" role="alert">{exportError}</p>}
      <div className="gift-table-scroll">
        {loading ? <div className="guest-loading"><LoaderCircle className="spin" size={22} />Loading pakwan…</div>
          : loadError ? <div className="guest-state error-state"><h2>Couldn’t load pakwan</h2><p>Check your connection or workspace access, then try again.</p><button className="secondary-button" onClick={onRetry}>Try again</button></div>
            : confirmedGuests.length === 0 ? <div className="guest-state"><div className="empty-mark"><UtensilsCrossed size={23} /></div><h2>No confirmed guests</h2><p>Confirmed guests appear here for Pakwan.</p></div>
              : visibleGuests.length === 0 ? <div className="guest-state compact-state"><h2>No guests match this view</h2><p>Try another name or status.</p><button className="text-button" onClick={() => { setSearch(''); setFilter('all') }}>Clear search and filters</button></div>
                : <table className="gift-table"><thead><tr><th scope="col">Guest</th><th scope="col">Pakwan given</th></tr></thead><tbody>{visibleGuests.map(guest => <tr key={guest.id}><th scope="row">{guest.family_name}</th><td><label className="gift-checkbox"><input type="checkbox" checked={guest.pakwan_given === true} disabled={!canEdit || savingFields.has(`${guest.id}:pakwan`)} aria-label={`Pakwan given to ${guest.family_name}`} onChange={event => onToggle(guest, event.target.checked)} /><span className="sr-only">{guest.pakwan_given ? 'Given' : 'Not given'}</span></label></td></tr>)}</tbody></table>}
      </div>
    </section>
  </>
}

const GiftRow = memo(function GiftRow({ guest, field, title, canEdit, saving, onToggle, onReturnDescriptionSave }: {
  guest: GuestGroup
  field: GiftField
  title: string
  canEdit: boolean
  saving: boolean
  onToggle: (guest: GuestGroup, field: GiftField, value: boolean) => void
  onReturnDescriptionSave: (guest: GuestGroup, description: string) => Promise<string | null>
}) {
  return <tr><th scope="row">{guest.family_name}</th><td><label className="gift-checkbox"><input type="checkbox" checked={guest[field] === true} disabled={!canEdit || saving} aria-label={`${title} given to ${guest.family_name}`} onChange={event => onToggle(guest, field, event.target.checked)} /><span className="sr-only">{saving ? 'Saving' : guest[field] ? 'Given' : 'Not given'}</span></label></td><td><GiftDescriptionCell label="Return gift description" value={guest.return_gift_description ?? ''} canEdit={canEdit} onSave={value => onReturnDescriptionSave(guest, value)} /></td></tr>
})

function GiftDescriptionCell({ label, value, canEdit, onSave }: {
  label: string
  value: string
  canEdit: boolean
  onSave: (value: string) => Promise<string | null>
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function saveDescription() {
    setBusy(true)
    const saveError = await onSave(draft)
    setBusy(false)
    setError(saveError)
    if (!saveError) setEditing(false)
  }
  return editing ? <div className="gift-description-editor"><textarea aria-label={label} value={draft} maxLength={500} onChange={event => setDraft(event.target.value)} /><div><button type="button" className="text-button" disabled={busy} onClick={() => void saveDescription()}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="text-button" disabled={busy} onClick={() => { setEditing(false); setError(null) }}>Cancel</button></div>{error && <span role="alert">{error}</span>}</div> : <button type="button" className="gift-description-button" disabled={!canEdit} aria-label={`${label}: ${value || 'Empty'}`} onClick={() => { setDraft(value); setEditing(true) }}>{value || (canEdit ? 'Add description' : '—')}{canEdit && <Edit3 size={13} />}</button>
}

const LodgingSpreadsheetRow = memo(function LodgingSpreadsheetRow({ guest, canEdit, saving, onStatusChange, onEdit, onViewDocuments }: {
  guest: GuestGroup
  canEdit: boolean
  saving: boolean
  onStatusChange: (guest: GuestGroup, checkedIn: boolean, checkedOut: boolean) => void
  onEdit: (guest: GuestGroup) => void
  onViewDocuments: (guest: GuestGroup) => void
}) {
  return <tr><th scope="row"><button type="button" className="lodging-guest-name" onClick={() => onViewDocuments(guest)} aria-label={`View documents for ${guest.family_name}`}>{guest.family_name}</button></th><td>{getLodgingRsvpName(guest)}</td><td>{guest.guest_count}</td><td>{guest.room_count ?? <span className="sheet-muted">Not set</span>}</td><td>{guest.assigned_room_numbers?.filter(room => room.trim()).join(', ') || <span className="sheet-muted">Not allotted</span>}</td><td><label className="lodging-status-checkbox"><input type="checkbox" checked={guest.checked_in} disabled={!canEdit || saving} aria-label={`Mark ${guest.family_name} checked in`} onChange={event => onStatusChange(guest, event.target.checked, event.target.checked ? guest.checked_out : false)} /><span>{guest.checked_in ? 'Yes' : ''}</span></label></td><td><label className="lodging-status-checkbox"><input type="checkbox" checked={guest.checked_out} disabled={!canEdit || !guest.checked_in || saving} aria-label={`Mark ${guest.family_name} checked out`} onChange={event => onStatusChange(guest, guest.checked_in, event.target.checked)} /><span>{guest.checked_out ? 'Yes' : ''}</span></label></td><td className="lodging-action"><span className="lodging-row-actions"><button className="sheet-edit-button" aria-label={`View documents for ${guest.family_name}`} title="View documents" onClick={() => onViewDocuments(guest)}><FileText size={16} /></button>{canEdit && <button className="sheet-edit-button" aria-label={`Edit lodging for ${guest.family_name}`} title="Edit lodging" onClick={() => onEdit(guest)}><Edit3 size={16} /></button>}</span></td></tr>
})

function getLodgingRsvpName(guest: GuestGroup): string {
  return guest.public_rsvp_custom_answers?.guest_entered_name?.value?.trim()
    || guest.rsvp_guest_name?.trim()
    || ''
}

const LodgingCard = memo(function LodgingCard({ guest, canEdit, saving, onStatusChange, onEdit, onViewDocuments }: {
  guest: GuestGroup
  canEdit: boolean
  saving: boolean
  onStatusChange: (guest: GuestGroup, checkedIn: boolean, checkedOut: boolean) => void
  onEdit: (guest: GuestGroup) => void
  onViewDocuments: (guest: GuestGroup) => void
}) {
  return <article className="lodging-card" key={guest.id}><div className="lodging-card-heading"><div><button type="button" className="lodging-guest-name lodging-card-guest-name" onClick={() => onViewDocuments(guest)} aria-label={`View documents for ${guest.family_name}`}>{guest.family_name}</button><span>{guest.guest_count} {guest.guest_count === 1 ? 'guest' : 'guests'}</span></div><div className="lodging-card-actions"><button className="lodging-card-edit" aria-label={`View documents for ${guest.family_name}`} title="View documents" onClick={() => onViewDocuments(guest)}><FileText size={17} /></button>{canEdit && <button className="lodging-card-edit" aria-label={`Edit lodging for ${guest.family_name}`} title="Edit lodging" onClick={() => onEdit(guest)}><Edit3 size={17} /></button>}</div></div>{getLodgingRsvpName(guest) && <div className="lodging-card-rsvp-name"><small>Name</small><strong>{getLodgingRsvpName(guest)}</strong></div>}<div className="lodging-card-roomline"><span><small>Rooms</small><strong>{guest.room_count ?? '—'}</strong></span><span className="lodging-card-roomnumbers"><small>Room numbers</small><strong>{guest.assigned_room_numbers?.filter(room => room.trim()).join(', ') || 'Not allotted'}</strong></span></div><div className="lodging-card-statuses"><label className="lodging-status-checkbox"><input type="checkbox" checked={guest.checked_in} disabled={!canEdit || saving} aria-label={`Mark ${guest.family_name} checked in`} onChange={event => onStatusChange(guest, event.target.checked, event.target.checked ? guest.checked_out : false)} /><span>Checked in{guest.checked_in ? ' · Yes' : ''}</span></label><label className="lodging-status-checkbox"><input type="checkbox" checked={guest.checked_out} disabled={!canEdit || !guest.checked_in || saving} aria-label={`Mark ${guest.family_name} checked out`} onChange={event => onStatusChange(guest, guest.checked_in, event.target.checked)} /><span>Checked out{guest.checked_out ? ' · Yes' : ''}</span></label></div></article>
})

function LodgingView({ guests, workspaceName, loading, loadError, viewMode, onViewModeChange, canEdit, savingStatuses, onStatusChange, onRetry, onEdit, onViewDocuments }: {
  guests: GuestGroup[]
  workspaceName: string
  loading: boolean
  loadError: string
  viewMode: ViewMode
  onViewModeChange: (viewMode: ViewMode) => void
  canEdit: boolean
  savingStatuses: Set<string>
  onStatusChange: (guest: GuestGroup, checkedIn: boolean, checkedOut: boolean) => void
  onRetry: () => void
  onEdit: (guest: GuestGroup) => void
  onViewDocuments: (guest: GuestGroup) => void
}) {
  const [lodgingFilter, setLodgingFilter] = useState<'all' | 'allocated' | 'unallocated' | 'checked-in' | 'checked-out'>('all')
  const [search, setSearch] = useState('')
  const [exportError, setExportError] = useState('')
  const eligibleGuests = useMemo(() => guests.filter(guest => guest.rsvp_status === 'confirmed' && guest.card_only !== true), [guests])
  const hasAssignedRooms = (guest: GuestGroup) => (guest.assigned_room_numbers ?? []).some(room => room.trim().length > 0)
  const allocatedGuests = eligibleGuests.filter(hasAssignedRooms).length
  const unallocatedGuests = eligibleGuests.length - allocatedGuests
  const checkedInGuests = eligibleGuests.filter(guest => guest.checked_in).length
  const checkedOutGuests = eligibleGuests.filter(guest => guest.checked_out).length
  const visibleGuests = useMemo(() => {
    const searchTerm = search.trim().toLocaleLowerCase()
    return eligibleGuests.filter(guest => {
      const hasAssignedRooms = (guest.assigned_room_numbers ?? []).some(room => room.trim().length > 0)
      const matchesFilter = lodgingFilter === 'all'
        || (lodgingFilter === 'allocated' && hasAssignedRooms)
        || (lodgingFilter === 'unallocated' && !hasAssignedRooms)
        || (lodgingFilter === 'checked-in' && guest.checked_in)
        || (lodgingFilter === 'checked-out' && guest.checked_out)
      const matchesSearch = !searchTerm || guest.family_name.toLocaleLowerCase().includes(searchTerm) || getLodgingRsvpName(guest).toLocaleLowerCase().includes(searchTerm) || guest.assigned_room_numbers.some(room => room.toLocaleLowerCase().includes(searchTerm))
      return matchesFilter && matchesSearch
    })
  }, [eligibleGuests, lodgingFilter, search])
  const guestTotal = visibleGuests.reduce((count, guest) => count + guest.guest_count, 0)
  const roomTotal = visibleGuests.reduce((count, guest) => count + (guest.room_count ?? 0), 0)

  async function exportLodging(format: 'csv' | 'pdf') {
    const headers = ['Guest', 'Name', 'Number of guests', 'Total rooms', 'Allotted room numbers', 'Checked in', 'Checked out']
    const rows = visibleGuests.map(guest => [guest.family_name, getLodgingRsvpName(guest), guest.guest_count, guest.room_count ?? '', guest.assigned_room_numbers.filter(room => room.trim()).join(', '), guest.checked_in ? 'Yes' : 'No', guest.checked_out ? 'Yes' : 'No'])
    const table = { title: 'Lodging assignments', headers, rows }
    const name = `knotlist-${fileSlug(workspaceName)}-lodging`
    setExportError('')
    try {
      if (format === 'csv') saveCsvExport(`${name}.csv`, table)
      else await savePdfExport(`${name}.pdf`, `${workspaceName} · Lodging`, [table])
    } catch {
      setExportError(`Could not create the ${format.toUpperCase()} export. Please try again.`)
    }
  }

  return <>
    <div className="lodging-heading"><div className="lodging-title-row"><h1>Lodging</h1>{eligibleGuests.length > 0 && <div className="data-toolbar-controls"><ViewActions value={viewMode} onChange={onViewModeChange} label="Lodging" /><ExportActions onCsv={() => void exportLodging('csv')} onPdf={() => void exportLodging('pdf')} disabled={visibleGuests.length === 0} /></div>}</div><div className="lodging-summary"><strong>{guestTotal}</strong><span>headcount</span><i /><strong>{roomTotal}</strong><span>total rooms</span></div></div>
    {!loading && !loadError && eligibleGuests.length > 0 && <label className="lodging-search"><Search size={17} /><span className="sr-only">Search guests, RSVP names, or room numbers</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search guests, RSVP names, or room numbers" /><button type="button" onClick={() => setSearch('')} aria-label="Clear lodging search" title="Clear search" disabled={!search}><X size={15} /></button></label>}
    {!loading && !loadError && eligibleGuests.length > 0 && <div className="lodging-controls"><div className="lodging-filters" role="group" aria-label="Filter lodging guests"><button className={`filter-chip ${lodgingFilter === 'all' ? 'filter-active' : ''}`} aria-pressed={lodgingFilter === 'all'} onClick={() => setLodgingFilter('all')}>All <span className="filter-count">{eligibleGuests.length}</span></button><button className={`filter-chip ${lodgingFilter === 'allocated' ? 'filter-active' : ''}`} aria-pressed={lodgingFilter === 'allocated'} onClick={() => setLodgingFilter('allocated')}>Allocated <span className="filter-count">{allocatedGuests}</span></button><button className={`filter-chip ${lodgingFilter === 'unallocated' ? 'filter-active' : ''}`} aria-pressed={lodgingFilter === 'unallocated'} onClick={() => setLodgingFilter('unallocated')}>Unallocated <span className="filter-count">{unallocatedGuests}</span></button><button className={`filter-chip ${lodgingFilter === 'checked-in' ? 'filter-active' : ''}`} aria-pressed={lodgingFilter === 'checked-in'} onClick={() => setLodgingFilter('checked-in')}>Checked in <span className="filter-count">{checkedInGuests}</span></button><button className={`filter-chip ${lodgingFilter === 'checked-out' ? 'filter-active' : ''}`} aria-pressed={lodgingFilter === 'checked-out'} onClick={() => setLodgingFilter('checked-out')}>Checked out <span className="filter-count">{checkedOutGuests}</span></button></div></div>}
    {exportError && <p className="export-error" role="alert">{exportError}</p>}
    <div className={`lodging-data-scroll ${viewMode === 'cards' ? 'lodging-cards-mode' : ''}`}>
      {loading ? <div className="guest-loading"><LoaderCircle className="spin" size={22} /> Loading lodging…</div>
        : loadError ? <div className="guest-state error-state"><h2>Couldn’t load lodging</h2><p>Check your connection or workspace access, then try again.</p><button className="secondary-button" onClick={onRetry}>Try again</button></div>
          : eligibleGuests.length === 0 ? <div className="guest-state"><div className="empty-mark"><BedDouble size={23} /></div><h2>No confirmed guests for lodging</h2><p>Only confirmed guests who are not marked “Card only” appear here.</p></div>
            : visibleGuests.length === 0 ? <div className="guest-state compact-state"><h2>No guests match this view</h2><p>Try another name, room number, or lodging filter.</p><button className="text-button" onClick={() => { setSearch(''); setLodgingFilter('all') }}>Clear search and filters</button></div>
              : viewMode === 'spreadsheet' ? <><div className="lodging-table-scroll" role="region" aria-label="Lodging spreadsheet" tabIndex={0}><table className="lodging-table"><thead><tr><th>Guest</th><th>Name</th><th>Guests</th><th>Total rooms</th><th>Allotted room numbers</th><th>Checked in</th><th>Checked out</th><th className="lodging-action-heading"><span className="sr-only">Guest actions</span></th></tr></thead><tbody>{visibleGuests.map(guest => <LodgingSpreadsheetRow key={guest.id} guest={guest} canEdit={canEdit} saving={savingStatuses.has(guest.id)} onStatusChange={onStatusChange} onEdit={onEdit} onViewDocuments={onViewDocuments} />)}</tbody></table></div><p className="spreadsheet-hint lodging-spreadsheet-hint">Scroll sideways to see more columns.</p></>
              : <section className="lodging-card-list" aria-label="Lodging cards">{visibleGuests.map(guest => <LodgingCard key={guest.id} guest={guest} canEdit={canEdit} saving={savingStatuses.has(guest.id)} onStatusChange={onStatusChange} onEdit={onEdit} onViewDocuments={onViewDocuments} />)}</section>}
    </div>
  </>
}

function LodgingEditor({ workspaceId, guest, onClose, onSaved }: {
  workspaceId: string
  guest: GuestGroup
  onClose: () => void
  onSaved: (guest: GuestGroup) => void
}) {
  const [roomCount, setRoomCount] = useState(guest.room_count == null ? '' : String(guest.room_count))
  const [roomNumbers, setRoomNumbers] = useState<string[]>(guest.assigned_room_numbers ?? [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setError('')
    const { data, error: saveError } = await supabase.rpc('update_workspace_lodging', {
      requested_workspace_id: workspaceId,
      requested_guest_group_id: guest.id,
      requested_guest_count: guest.guest_count,
      requested_room_count: roomCount === '' ? null : Number(roomCount),
      requested_room_numbers: roomNumbers.map(room => room.trim()).filter(Boolean),
      requested_checked_in: guest.checked_in,
      requested_checked_out: guest.checked_out,
    })
    setSaving(false)
    if (saveError) {
      setError('Could not update these lodging details. Check your access and try again.')
      return
    }
    const updated = Array.isArray(data) ? data[0] : data
    if (!updated) {
      setError('Could not find this guest in the selected planning space.')
      return
    }
    onSaved({ ...guest, ...updated } as GuestGroup)
  }

  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose() }}><section className="guest-dialog lodging-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="lodging-editor-title"><header className="dialog-header"><div><span className="guest-eyebrow">{guest.family_name}</span><h2 id="lodging-editor-title">Update lodging</h2></div><button className="dialog-close" onClick={onClose} aria-label="Close" disabled={saving}><X size={20} /></button></header><form className="guest-form lodging-editor-form" onSubmit={save}>
    <label className="form-field lodging-readonly-field"><span className="lodging-readonly-label"><span>Number of guests</span><span className="lodging-readonly-badge">Read-only</span></span><input type="number" value={guest.guest_count} readOnly aria-readonly="true" aria-label="Number of guests, read-only" /></label>
    <label className="form-field">Total rooms<input type="number" inputMode="numeric" min="0" max="100" value={roomCount} onChange={event => setRoomCount(event.target.value)} placeholder="Not set" /></label>
    <div className="assigned-rooms-editor"><div className="assigned-rooms-heading">Allotted room numbers</div>{roomNumbers.length === 0 && <p className="room-assignment-hint">No room numbers allotted.</p>}{roomNumbers.map((room, index) => <div className="assigned-room-row" key={index}><label className="sr-only" htmlFor={`lodging-room-${guest.id}-${index}`}>Allotted room number {index + 1}</label><input id={`lodging-room-${guest.id}-${index}`} value={room} maxLength={30} onChange={event => setRoomNumbers(current => current.map((value, roomIndex) => roomIndex === index ? event.target.value : value))} placeholder={`Room number ${index + 1}`} /><button type="button" className="remove-room-button" onClick={() => setRoomNumbers(current => current.filter((_, roomIndex) => roomIndex !== index))} aria-label={`Remove room ${room || index + 1}`}><X size={17} /></button></div>)}<button type="button" className="add-room-button" onClick={() => setRoomNumbers(current => [...current, ''])}><Plus size={15} /> Add room number</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}<div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={saving}>Cancel</button><button className="primary-button" disabled={saving}>{saving ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}{saving ? 'Saving…' : 'Save changes'}</button></div>
    </form></section></div>
}

function WorkspacePeopleDialog({ workspaceId, workspaceName, canInviteAdmins, canInviteLodging, canRemoveAdmins, onClose }: {
  workspaceId: string
  workspaceName: string
  canInviteAdmins: boolean
  canInviteLodging: boolean
  canRemoveAdmins: boolean
  onClose: () => void
}) {
  const [members, setMembers] = useState<WorkspacePerson[]>([])
  const [membersLoading, setMembersLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [removingMemberId, setRemovingMemberId] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const inviteRoles: { key: InviteRoleKey; name: string }[] = [
    ...(canInviteAdmins ? [{ key: 'admin' as const, name: 'Admin' }] : []),
    ...(canInviteLodging ? [{ key: 'lodging_manager' as const, name: 'Lodging' }] : []),
  ]
  const [roleKey, setRoleKey] = useState<InviteRoleKey>(canInviteAdmins ? 'admin' : 'lodging_manager')
  const selectedRoleName = inviteRoles.find(role => role.key === roleKey)?.name ?? inviteRoles[0]?.name ?? 'Lodging'

  useEffect(() => {
    if (!inviteRoles.some(role => role.key === roleKey) && inviteRoles[0]) setRoleKey(inviteRoles[0].key)
  }, [canInviteAdmins, canInviteLodging, roleKey])

  async function loadMembers() {
    if (!supabase) return
    setMembersLoading(true)
    setError('')
    const { data: membershipRows, error: membershipError } = await supabase
      .from('workspace_memberships')
      .select('id, user_id, role_id')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: true })
    if (membershipError) {
      setError('Could not load people. Apply the workspace invitation migration and try again.')
      setMembersLoading(false)
      return
    }

    const rows = membershipRows ?? []
    const userIds = [...new Set(rows.map(row => row.user_id))]
    const roleIds = [...new Set(rows.map(row => row.role_id))]
    const [profilesResult, rolesResult] = await Promise.all([
      userIds.length ? supabase.from('profiles').select('id, email, display_name, email_confirmed_at').in('id', userIds) : Promise.resolve({ data: [], error: null }),
      roleIds.length ? supabase.from('roles').select('id, key, name').in('id', roleIds) : Promise.resolve({ data: [], error: null }),
    ])
    if (profilesResult.error || rolesResult.error) {
      setError('Could not load member details. Check that the workspace invitation migration is applied.')
      setMembersLoading(false)
      return
    }
    const profiles = profilesResult.data ?? []
    const roles = rolesResult.data ?? []
    setMembers(rows.map(row => {
      const profile = profiles.find(item => item.id === row.user_id)
      const role = roles.find(item => item.id === row.role_id)
      return {
        id: row.id,
        email: profile?.email ?? '',
        display_name: profile?.display_name ?? '',
        email_confirmed_at: profile?.email_confirmed_at ?? null,
        role_key: role?.key ?? '',
        role_name: role?.name ?? 'Member',
      }
    }))
    setMembersLoading(false)
  }

  useEffect(() => { void loadMembers() }, [workspaceId])

  async function invitePerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setSubmitting(true)
    setError('')
    setMessage('')
    const { data, error: inviteError } = await supabase.functions.invoke('invite-workspace-admin', {
      body: { workspaceId, email: email.trim(), roleKey },
    })
    if (inviteError) {
      let detail = inviteError.message
      const context = (inviteError as { context?: unknown }).context
      if (context instanceof Response) {
        const body = await context.clone().json().catch(() => null) as { error?: string } | null
        if (body?.error) detail = body.error
      }
      setError(detail || 'Could not send the invitation. Try again.')
      setSubmitting(false)
      return
    }
    setEmail('')
    const accessLabel = roleKey === 'lodging_manager' ? 'Lodging' : 'Admin'
    setMessage(data?.status === 'added'
      ? `This person already had an account. ${accessLabel} access was added; they can sign in to open the planning space.`
      : data?.status === 'pending_confirmation'
        ? `${accessLabel} access is ready and will work after this person confirms their existing account.`
        : 'Invitation sent. They can create their account from the email.')
    setSubmitting(false)
    await loadMembers()
  }

  async function removeMember(person: WorkspacePerson) {
    const canRemove = person.role_key === 'lodging_manager' ? canInviteAdmins : person.role_key === 'admin' && canRemoveAdmins
    if (!supabase || !canRemove || removingMemberId) return
    const personLabel = person.display_name || person.email || 'this person'
    const roleLabel = person.role_key === 'lodging_manager' ? 'Lodging access' : 'Admin access'
    if (!window.confirm(`Remove ${roleLabel} for ${personLabel} from ${workspaceName}? They will lose that access to this planning space.`)) return
    setRemovingMemberId(person.id)
    setError('')
    setMessage('')
    const { error: removeError } = await supabase.from('workspace_memberships').delete().eq('id', person.id).eq('workspace_id', workspaceId)
    setRemovingMemberId('')
    if (removeError) {
      setError(`Could not remove ${roleLabel.toLowerCase()}. Check your access and try again.`)
      return
    }
    setMembers(current => current.filter(member => member.id !== person.id))
    setMessage(`${personLabel} no longer has ${roleLabel.toLowerCase()} in this planning space.`)
  }

  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="guest-dialog people-dialog" role="dialog" aria-modal="true" aria-labelledby="people-dialog-title"><header className="dialog-header"><div><span className="guest-eyebrow">PLANNING SPACE ACCESS</span><h2 id="people-dialog-title">People</h2><p className="people-workspace-name">{workspaceName}</p></div><button className="dialog-close" onClick={onClose} aria-label="Close"><X size={20} /></button></header><div className="people-dialog-body"><form className="people-invite-form" onSubmit={invitePerson}><label className="form-field">Email address<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="person@example.com" maxLength={254} required /></label><div className="people-role-line"><span>Access level</span>{inviteRoles.length > 1 ? <DropdownSelect ariaLabel="Access level" value={roleKey} onChange={value => setRoleKey(value as InviteRoleKey)} className="people-role-menu" options={inviteRoles.map(role => ({ value: role.key, label: role.name }))} /> : <strong>{selectedRoleName}</strong>}</div><p className="people-help">{roleKey === 'lodging_manager' ? 'This gives access to guest counts, room totals, and allotted room numbers in this planning space. It does not include guest contacts, invitations, replies, or notes.' : 'This adds Admin access to this planning space only.'} New users receive an invite email; existing accounts are added directly.</p>{error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-message" role="status">{message}</p>}<button className="primary-button" disabled={submitting || inviteRoles.length === 0}>{submitting ? <LoaderCircle className="spin" size={17} /> : <Mail size={16} />}{submitting ? 'Sending…' : `Invite ${selectedRoleName}`}</button></form><div className="people-list-heading"><h3>People with access</h3><span>{members.length}</span></div>{membersLoading ? <div className="people-loading"><LoaderCircle className="spin" size={18} /> Loading people…</div> : error && members.length === 0 ? null : members.length === 0 ? <p className="people-empty">No one has access yet.</p> : <ul className="people-list">{members.map(person => <li key={person.id}><span className="people-avatar"><Users size={16} /></span><span className="people-identity"><strong>{person.display_name || person.email || 'Workspace member'}</strong>{person.display_name && person.email && <small>{person.email}</small>}</span><span className="people-role"><strong>{person.role_name}</strong><small>{person.email_confirmed_at ? 'Active' : 'Invite pending'}</small></span>{((canInviteAdmins && person.role_key === 'lodging_manager') || (canRemoveAdmins && person.role_key === 'admin')) && <button type="button" className="people-remove-button" aria-label={`Remove ${person.display_name || person.email || person.role_name} from this planning space`} title="Remove from this space" disabled={removingMemberId === person.id} onClick={() => void removeMember(person)}>{removingMemberId === person.id ? <LoaderCircle className="spin" size={16} /> : <Trash2 size={15} />}</button>}</li>)}</ul>}</div><footer className="dialog-actions people-dialog-actions"><button className="secondary-button" onClick={onClose}>Done</button></footer></section></div>
}

const GuestCard = memo(function GuestCard({ guest, workspaceId, canDelete, deleting, onDelete, onOpen, onEdit }: { guest: GuestGroup; workspaceId: string; canDelete: boolean; deleting: boolean; onDelete: () => void; onOpen: () => void; onEdit: () => void }) {
  const [copyingLink, setCopyingLink] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)
  const stay = guest.public_rsvp_checkin_date || guest.public_rsvp_checkout_date
    ? [guest.public_rsvp_checkin_date && `Check-in ${formatDateOnly(guest.public_rsvp_checkin_date)}`, guest.public_rsvp_checkout_date && `Check-out ${formatDateOnly(guest.public_rsvp_checkout_date)}`].filter(Boolean).join(' · ')
    : guest.check_in_at && guest.check_out_at
    ? `${formatDate(guest.check_in_at)} – ${formatDate(guest.check_out_at)}`
    : guest.check_in_at ? `Arrives ${formatDate(guest.check_in_at)}` : ''
  const roomDetails = [
    guest.room_count === null ? '' : `${guest.room_count} ${guest.room_count === 1 ? 'room' : 'rooms'}`,
    guest.assigned_room_numbers.length ? guest.assigned_room_numbers.join(', ') : '',
  ].filter(Boolean).join(' · ')

  async function copyPersonalRsvpLink() {
    if (!supabase || copyingLink) return
    setCopyingLink(true)
    try {
      const { data, error } = await supabase.rpc('get_or_create_guest_rsvp_link', {
        requested_workspace_id: workspaceId,
        requested_guest_group_id: guest.id,
        rotate_link: false,
      })
      if (error || typeof data !== 'string') throw error ?? new Error('RSVP link unavailable')
      await copyTextToClipboard(`${window.location.origin}/#rsvp/${data}`)
      setLinkCopied(true)
      window.setTimeout(() => setLinkCopied(false), 2200)
    } catch {
      window.alert('Could not copy this guest’s RSVP link. Open guest details to try again.')
    } finally {
      setCopyingLink(false)
    }
  }
  return (
    <article className="guest-card">
      <button className="guest-card-main" onClick={onOpen} aria-label={`View ${guest.family_name}`}>
        <div className="guest-card-title"><div><h2>{guest.family_name}</h2>{getLodgingRsvpName(guest) && <span className="guest-rsvp-name">RSVP name: {getLodgingRsvpName(guest)}</span>}{guest.contact_name && <span className="guest-contact">{guest.contact_name}{guest.phone ? ` · ${guest.phone}` : ''}</span>}</div><ChevronRight size={18} /></div>
        <div className="guest-card-meta"><span className="expected-count"><Users size={15} />{guest.guest_count} {guest.guest_count === 1 ? 'guest' : 'guests'}</span><span className={`rsvp-pill ${guest.rsvp_status === 'pending' && !guest.invitation_sent ? 'rsvp-not-invited' : `rsvp-${guest.rsvp_status}`}`}>{rsvpLabel(guest)}</span>{guest.card_only && <span className="card-only-tag">Card only</span>}{guest.marked_for_gifts && <span className="self-rsvp-tag">Marked for gifts</span>}{guest.self_rsvp && <span className="self-rsvp-tag">Self RSVP</span>}</div>
        <div className="guest-card-status"><span className={guest.invitation_sent ? 'state-done' : 'state-todo'}><Mail size={14} />Invite {guest.invitation_sent ? `sent${guest.invitation_sent_at ? ` · ${formatDate(guest.invitation_sent_at)}` : ''}` : 'not sent'}</span><span className={guest.invitation_call_made ? 'state-done' : 'state-todo'}><Phone size={14} />Call {guest.invitation_call_made ? `made${guest.last_called_at ? ` · ${formatDate(guest.last_called_at)}` : ''}` : 'not made'}</span></div>
        {(stay || roomDetails) && <div className="guest-stay"><CalendarDays size={15} /><span>{stay || 'Stay dates not added'}</span>{roomDetails && <span className="room-count">{roomDetails}</span>}</div>}
      </button>
      <div className="guest-card-actions"><button className="guest-card-edit" onClick={onEdit}><Edit3 size={15} /><span>Edit</span></button>{canDelete && <><button type="button" className="guest-card-copy-link" onClick={() => void copyPersonalRsvpLink()} disabled={copyingLink} aria-label={`Copy ${guest.family_name}’s personal RSVP link`} title={linkCopied ? 'Personal RSVP link copied' : 'Copy personal RSVP link'}>{copyingLink ? <LoaderCircle className="spin" size={15} /> : linkCopied ? <Check size={15} /> : <Copy size={15} />}</button><button className="guest-card-delete" onClick={onDelete} disabled={deleting} aria-label={`Delete ${guest.family_name}`} title="Delete guest"><Trash2 size={15} /></button></>}</div>
    </article>
  )
}, (previous, next) => previous.guest === next.guest
  && previous.workspaceId === next.workspaceId
  && previous.canDelete === next.canDelete
  && previous.deleting === next.deleting)

const GuestSpreadsheet = memo(function GuestSpreadsheet({ guests, canDelete, deletingGuestId, onDelete, onOpen, onEdit }: {
  guests: GuestGroup[]
  canDelete: boolean
  deletingGuestId: string | null
  onDelete: (guest: GuestGroup) => void
  onOpen: (guest: GuestGroup) => void
  onEdit: (guest: GuestGroup) => void
}) {
  return (
    <div className="spreadsheet-panel">
      <div className="spreadsheet-scroll" role="region" aria-label="Guest spreadsheet" tabIndex={0}>
        <table className={`guest-spreadsheet ${canDelete ? 'has-delete-actions' : ''}`}>
          <thead><tr><th className="sticky-family">Guest</th><th>Guests</th><th>RSVP</th><th>Invitation sent</th><th>Last call</th><th>Check-in</th><th>Check-out</th><th>Number of rooms</th><th>Room numbers</th><th className="sheet-action-heading"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{guests.map(guest => <tr key={guest.id}><th scope="row" className="sticky-family"><button className="sheet-family-button" onClick={() => onOpen(guest)}>{guest.family_name}<small>{guest.contact_name || guest.phone || 'View details'}</small>{guest.marked_for_gifts && <span className="self-rsvp-tag">Marked for gifts</span>}{guest.self_rsvp && <span className="self-rsvp-tag">Self RSVP</span>}</button></th><td>{guest.guest_count}</td><td><span className={`rsvp-pill ${guest.rsvp_status === 'pending' && !guest.invitation_sent ? 'rsvp-not-invited' : `rsvp-${guest.rsvp_status}`}`}>{rsvpLabel(guest)}</span></td><td>{guest.invitation_sent ? <span className="sheet-complete"><Check size={14} />{formatDate(guest.invitation_sent_at)}</span> : <span className="sheet-muted">Not sent</span>}</td><td>{guest.invitation_call_made ? <span className="sheet-complete"><Phone size={14} />{formatDate(guest.last_called_at)}</span> : <span className="sheet-muted">Not called</span>}</td><td>{guest.public_rsvp_checkin_date ? formatDateOnly(guest.public_rsvp_checkin_date) : formatDate(guest.check_in_at) || '—'}</td><td>{formatDateOnly(guest.public_rsvp_checkout_date) || formatDate(guest.check_out_at) || '—'}</td><td>{guest.room_count ?? '—'}</td><td>{guest.assigned_room_numbers.join(', ') || '—'}</td><td className="sheet-action"><span className="sheet-row-actions"><button className="sheet-edit-button" aria-label={`Edit ${guest.family_name}`} title="Edit guest" onClick={() => onEdit(guest)}><Edit3 size={16} /></button>{canDelete && <button className="sheet-delete-button" aria-label={`Delete ${guest.family_name}`} title="Delete guest" disabled={deletingGuestId === guest.id} onClick={() => onDelete(guest)}><Trash2 size={15} /></button>}</span></td></tr>)}</tbody>
        </table>
      </div>
      <p className="spreadsheet-hint">Scroll sideways to see more columns.</p>
    </div>
  )
}, (previous, next) => previous.guests === next.guests
  && previous.canDelete === next.canDelete
  && previous.deletingGuestId === next.deletingGuestId)

function GuestEditor({ workspaceId, guest, onClose, onSaved }: {
  workspaceId: string
  guest: GuestGroup | null
  onClose: () => void
  onSaved: (guest: GuestGroup, documentStatus?: string) => void
}) {
  const [guestName, setGuestName] = useState(guest?.family_name ?? '')
  const [contactName, setContactName] = useState(guest?.contact_name ?? '')
  const [phone, setPhone] = useState(guest?.phone ?? '')
  const [guestCount, setGuestCount] = useState(String(guest?.guest_count ?? 1))
  const [cardOnly, setCardOnly] = useState(guest?.card_only ?? false)
  const [markedForGifts, setMarkedForGifts] = useState(guest?.marked_for_gifts ?? false)
  const [weddingGiftDescription, setWeddingGiftDescription] = useState(guest?.wedding_gift_description ?? '')
  const [returnGiftDescription, setReturnGiftDescription] = useState(guest?.return_gift_description ?? '')
  const [invitationSent, setInvitationSent] = useState(guest?.invitation_sent ?? false)
  const [callMade, setCallMade] = useState(guest?.invitation_call_made ?? false)
  const [lastCalledAt, setLastCalledAt] = useState(guest?.last_called_at ?? '')
  const [rsvpStatus, setRsvpStatus] = useState<RsvpStatus>(guest?.rsvp_status ?? 'pending')
  const [checkIn, setCheckIn] = useState(toLocalDateTime(guest?.check_in_at ?? null))
  const [checkOut, setCheckOut] = useState(toLocalDateTime(guest?.check_out_at ?? null))
  const [roomCount, setRoomCount] = useState(guest?.room_count == null ? '' : String(guest.room_count))
  const [assignedRooms, setAssignedRooms] = useState<string[]>(guest?.assigned_room_numbers ?? [])
  const [notes, setNotes] = useState(guest?.notes ?? '')
  const [documentFiles, setDocumentFiles] = useState<File[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  function selectDocuments(event: ChangeEvent<HTMLInputElement>) {
    setDocumentFiles(Array.from(event.target.files ?? []))
    event.target.value = ''
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setError('')
    let savedGuest: GuestGroup | null = null
    try {
      const payload = {
      workspace_id: workspaceId,
      family_name: guestName.trim(),
      contact_name: contactName.trim(),
      phone: phone.trim(),
      guest_count: rsvpStatus === 'declined' ? 0 : Number(guestCount),
      card_only: cardOnly,
      marked_for_gifts: markedForGifts,
      wedding_gift_description: weddingGiftDescription.trim(),
      return_gift_description: returnGiftDescription.trim(),
      invitation_sent: invitationSent,
      invitation_sent_at: invitationSent ? (guest?.invitation_sent_at ?? new Date().toISOString()) : null,
      invitation_call_made: callMade,
      last_called_at: callMade ? (lastCalledAt || new Date().toISOString()) : null,
      rsvp_status: rsvpStatus,
      check_in_at: toIso(checkIn),
      check_out_at: toIso(checkOut),
      room_count: roomCount === '' ? null : Number(roomCount),
      assigned_room_numbers: assignedRooms.map(room => room.trim()).filter(Boolean),
      notes: notes.trim(),
      updated_by: (await supabase.auth.getUser()).data.user?.id ?? null,
      }
      const result = guest
        ? await supabase.from('guest_groups').update(payload).eq('workspace_id', workspaceId).eq('id', guest.id).select().single()
        : await supabase.from('guest_groups').insert(payload).select().single()
      if (result.error) {
        const message = result.error.message
        setError((result.error.code === 'PGRST204' || result.error.code === '42703') && (message.includes('wedding_gift_description') || message.includes('return_gift_description') || message.includes('marked_for_gifts'))
          ? 'Gift fields are not set up in the database yet. Ask your admin to apply the guest gift migrations, then try again.'
          : message.includes('guest_groups_checkout_after_checkin')
          ? 'Check-out needs to be after check-in.'
          : message.toLowerCase().includes('row-level security') || message.toLowerCase().includes('permission')
            ? 'You don’t have permission to save this guest. Ask your workspace admin for access.'
            : 'Couldn’t save this guest. Check your connection and try again.')
        return
      }
      const savedRecord = result.data as GuestGroup
      savedGuest = savedRecord
      if (guest && guest.rsvp_status !== savedRecord.rsvp_status && savedRecord.rsvp_status !== 'pending' && savedRecord.last_rsvp_notification_event_id) {
        void supabase.functions.invoke('send-lodging-push', { body: { notificationEventId: savedRecord.last_rsvp_notification_event_id } })
      }
      let documentStatus = ''
      if (documentFiles.length > 0) {
        const { uploadedCount, error: uploadError } = await uploadGuestDocuments(workspaceId, savedRecord.id, documentFiles)
        if (uploadError) {
          documentStatus = uploadedCount
            ? `${savedRecord.family_name} saved; ${uploadedCount} ${uploadedCount === 1 ? 'document was' : 'documents were'} uploaded. ${uploadError}`
            : `${savedRecord.family_name} saved, but the documents could not be uploaded: ${uploadError}`
        }
      }
      if (!guest && !documentStatus) documentStatus = 'Guest added. Their personal RSVP link will be ready in guest details.'
      onSaved(savedRecord, documentStatus)
    } catch (saveError) {
      console.error('Failed to save guest', saveError)
      if (savedGuest) {
        onSaved(savedGuest, `${savedGuest.family_name} saved, but a follow-up step did not finish. Check their documents in guest details.`)
      } else {
        setError('Couldn’t save this guest. Check your connection and try again.')
      }
    } finally {
      setSaving(false)
    }
  }

  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="guest-dialog editor-dialog" role="dialog" aria-modal="true" aria-labelledby="guest-editor-title"><header className="dialog-header"><div><span className="guest-eyebrow">GUEST DETAILS</span><h2 id="guest-editor-title">{guest ? 'Edit guest' : 'Add a guest'}</h2></div><button className="dialog-close" onClick={onClose} aria-label="Close"><X size={20} /></button></header><form className="guest-form" onSubmit={save}>
    <fieldset className="form-section"><legend>Guest</legend><label className="form-field">Guest name <span className="required-mark">*</span><input autoFocus value={guestName} onChange={event => setGuestName(event.target.value)} placeholder="e.g. Patel guest" maxLength={140} required /></label><div className="form-two-col"><label className="form-field">Main contact <span className="optional-label">Optional</span><input value={contactName} onChange={event => setContactName(event.target.value)} placeholder="Contact name" maxLength={120} /></label><label className="form-field">Phone number <span className="optional-label">Optional</span><input type="tel" autoComplete="tel" value={phone} onChange={event => setPhone(event.target.value)} placeholder="Phone number" maxLength={40} /></label></div><label className="form-field short-field">Number of guests<input type="number" inputMode="numeric" min="0" max="500" value={rsvpStatus === 'declined' ? '0' : guestCount} onChange={event => setGuestCount(event.target.value)} required disabled={rsvpStatus === 'declined'} /><small className="field-hint">{rsvpStatus === 'declined' ? 'Declined RSVPs have a headcount of 0.' : 'Start with your estimate. Update this number as replies come in.'}</small></label></fieldset>
    <fieldset className="form-section"><legend>Invitation and reply</legend><label className="check-row"><input type="checkbox" checked={cardOnly} onChange={event => setCardOnly(event.target.checked)} /><span><strong>Card only</strong><small>They’ll receive a printed card and won’t appear in “To invite”.</small></span></label><label className="check-row"><input type="checkbox" checked={markedForGifts} onChange={event => setMarkedForGifts(event.target.checked)} /><span><strong>Marked for gifts</strong><small>They appear in gift tracking once their RSVP is confirmed.</small></span></label>{markedForGifts && <><label className="form-field">Return gift description <span className="optional-label">Optional</span><textarea value={returnGiftDescription} onChange={event => setReturnGiftDescription(event.target.value)} maxLength={500} placeholder="What will we give this guest?" rows={3} /></label></>}<label className="check-row"><input type="checkbox" checked={invitationSent} onChange={event => setInvitationSent(event.target.checked)} /><span><strong>Invitation sent</strong><small>Mark this when their invitation has been sent.</small></span></label><div className="call-status-control"><label className="check-row"><input type="checkbox" checked={callMade} onChange={event => setCallMade(event.target.checked)} /><span><strong>Call made</strong><small>{lastCalledAt ? `Last called ${formatDate(lastCalledAt)}.` : 'Mark this after calling.'}</small></span></label>{guest && callMade && <button type="button" className="record-call-button" onClick={() => setLastCalledAt(new Date().toISOString())}>Record another call</button>}</div><div className="form-field rsvp-select-field"><span>RSVP status</span><DropdownSelect value={rsvpStatus} onChange={value => { const nextStatus = value as RsvpStatus; setRsvpStatus(nextStatus); if (nextStatus === 'declined') setGuestCount('0'); else if (rsvpStatus === 'declined' && Number(guestCount) === 0) setGuestCount('1') }} ariaLabel="RSVP status" className="form-dropdown-select" options={[{ value: 'pending', label: 'No reply yet' }, { value: 'confirmed', label: 'Confirmed' }, { value: 'maybe', label: 'Not sure yet' }, { value: 'declined', label: 'Declined' }]} /></div></fieldset>
    <fieldset className="form-section"><legend>Stay details <span className="optional-label">Optional</span></legend><div className="form-two-col"><label className="form-field">Check-in date and time<input type="datetime-local" value={checkIn} onChange={event => setCheckIn(event.target.value)} /></label><label className="form-field">Check-out date and time<input type="datetime-local" value={checkOut} onChange={event => setCheckOut(event.target.value)} /></label></div><label className="form-field short-field">Number of rooms<input type="number" inputMode="numeric" min="0" max="100" value={roomCount} onChange={event => setRoomCount(event.target.value)} placeholder="Leave blank if not sure" /></label><div className="assigned-rooms-editor"><div className="assigned-rooms-heading">Room numbers assigned <span className="optional-label">Optional</span></div>{assignedRooms.length === 0 && <p className="room-assignment-hint">Add room numbers once the hotel assigns them.</p>}{assignedRooms.map((room, index) => <div className="assigned-room-row" key={index}><label className="sr-only" htmlFor={`assigned-room-${index}`}>Room number {index + 1}</label><input id={`assigned-room-${index}`} value={room} maxLength={30} onChange={event => setAssignedRooms(current => current.map((value, roomIndex) => roomIndex === index ? event.target.value : value))} placeholder={`Room ${index + 1} number`} /><button type="button" className="remove-room-button" onClick={() => setAssignedRooms(current => current.filter((_, roomIndex) => roomIndex !== index))} aria-label={`Remove room ${room || index + 1}`}><X size={17} /></button></div>)}<button type="button" className="add-room-button" onClick={() => setAssignedRooms(current => [...current, ''])}><Plus size={15} /> Add a room number</button></div></fieldset>
    <label className="form-field guest-gift-description-field">Wedding gift description <span className="optional-label">Optional</span><textarea value={weddingGiftDescription} onChange={event => setWeddingGiftDescription(event.target.value)} maxLength={500} placeholder="What did this guest give?" rows={3} /></label>
    <label className="form-field notes-field">Note <span className="optional-label">Optional</span><textarea value={notes} onChange={event => setNotes(event.target.value)} rows={2} maxLength={1000} placeholder="Anything helpful to remember" /></label>
    <section className="guest-create-documents" aria-label="Documents"><div><strong>Documents</strong><small>Optional · PDFs or images, up to 2 MB each</small></div><label className="guest-document-upload"><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif" multiple onChange={selectDocuments} /><span><Upload size={15} />Choose files</span></label>{documentFiles.length > 0 && <p>{documentFiles.length === 1 ? documentFiles[0].name : `${documentFiles.length} files selected`}</p>}</section>
    {error && <p className="form-error" role="alert">{error}</p>}<div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={saving}>Cancel</button><button className="primary-button" disabled={saving}>{saving ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}{guest ? 'Save changes' : 'Save guest'}</button></div>
    </form></section></div>
}

function GuestDetails({ workspaceId, guest, canDelete, deleting, onDelete, onClose, onEdit }: { workspaceId: string; guest: GuestGroup; canDelete: boolean; deleting: boolean; onDelete: () => void; onClose: () => void; onEdit: () => void }) {
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="guest-dialog detail-dialog" role="dialog" aria-modal="true" aria-labelledby="guest-detail-title"><header className="dialog-header"><div><span className="guest-eyebrow">GUEST DETAILS</span><h2 id="guest-detail-title">{guest.family_name}</h2></div><button className="dialog-close" onClick={onClose} aria-label="Close"><X size={20} /></button></header><div className="detail-body"><div className="detail-highlight"><Users size={18} /><strong>{guest.guest_count} {guest.guest_count === 1 ? 'guest' : 'guests'}</strong><span className={`rsvp-pill ${guest.rsvp_status === 'pending' && !guest.invitation_sent ? 'rsvp-not-invited' : `rsvp-${guest.rsvp_status}`}`}>{rsvpLabel(guest)}</span>{guest.card_only && <span className="card-only-tag">Card only</span>}{guest.marked_for_gifts && <span className="self-rsvp-tag">Marked for gifts</span>}{guest.self_rsvp && <span className="self-rsvp-tag">Self RSVP</span>}</div><dl className="detail-list"><DetailLine label="Marked for gifts" value={guest.marked_for_gifts ? 'Yes' : 'No'} /><DetailLine label="Wedding gift description" value={guest.wedding_gift_description || 'Not added'} />{guest.marked_for_gifts && <DetailLine label="Return gift description" value={guest.return_gift_description || 'Not added'} />}<DetailLine label="Main contact" value={guest.contact_name || guest.family_name} /><DetailLine label="Phone number" value={guest.phone || 'Not added'} /><DetailLine label="Invitation" value={guest.invitation_sent ? `Sent${guest.invitation_sent_at ? ` · ${formatDate(guest.invitation_sent_at)}` : ''}` : 'Not sent'} /><DetailLine label="Invitation call" value={guest.invitation_call_made ? `Made${guest.last_called_at ? ` · ${formatDate(guest.last_called_at)}` : ''}` : 'Not made'} /><DetailLine label="Check-in" value={formatDateOnly(guest.public_rsvp_checkin_date) || formatDate(guest.check_in_at) || 'Not added'} /><DetailLine label="Check-out" value={formatDateOnly(guest.public_rsvp_checkout_date) || formatDate(guest.check_out_at) || 'Not added'} /><DetailLine label="Number of rooms" value={guest.room_count === null ? 'Not added' : String(guest.room_count)} /><DetailLine label="Room numbers assigned" value={guest.assigned_room_numbers.join(', ') || 'Not assigned'} />{Object.entries(guest.public_rsvp_custom_answers ?? {}).filter(([, answer]) => answer?.value).map(([id, answer]) => <DetailLine key={id} label={answer.label || 'Additional RSVP answer'} value={answer.value} />)}<DetailLine label="Note" value={guest.notes || 'None'} /></dl>{canDelete && <GuestRsvpLink workspaceId={workspaceId} guestId={guest.id} guestName={guest.family_name} />} {canDelete && <GuestIdentificationDocument workspaceId={workspaceId} guestId={guest.id} />}<GuestDocuments workspaceId={workspaceId} guestId={guest.id} canManage={canDelete} /></div><footer className="dialog-actions detail-actions"><button className="secondary-button" onClick={onClose}>Close</button><button className="primary-button" onClick={onEdit}><Edit3 size={16} /> Edit guest</button>{canDelete && <button className="danger-button danger-icon-button" onClick={onDelete} disabled={deleting} aria-label="Delete guest" title="Delete guest"><Trash2 size={15} /></button>}</footer></section></div>
}

function LodgingDocumentsDialog({ workspaceId, guest, onClose }: { workspaceId: string; guest: GuestGroup; onClose: () => void }) {
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="guest-dialog lodging-documents-dialog" role="dialog" aria-modal="true" aria-labelledby="lodging-documents-title"><header className="dialog-header"><div><span className="guest-eyebrow">LODGING DOCUMENTS</span><h2 id="lodging-documents-title">{guest.family_name}</h2></div><button className="dialog-close" onClick={onClose} aria-label="Close"><X size={20} /></button></header><div className="detail-body"><GuestDocuments workspaceId={workspaceId} guestId={guest.id} canManage={false} includeIdentification /></div><footer className="dialog-actions detail-actions"><button className="secondary-button" onClick={onClose}>Close</button></footer></section></div>
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return <div className="detail-line"><dt>{label}</dt><dd>{value}</dd></div>
}
